"""Acceso a datos: un protocolo único con dos implementaciones.

- D1Database: Cloudflare D1 (producción en Workers).
- SqliteDatabase: sqlite3 (pruebas y servidor local de respaldo).
Los servicios solo usan fetch_all / fetch_one / execute / batch.
"""
from __future__ import annotations

import sqlite3
from typing import Any, Protocol, Sequence

Stmt = tuple[str, Sequence[Any]]


class Database(Protocol):
    async def fetch_all(self, sql: str, params: Sequence[Any] = ()) -> list[dict]: ...
    async def fetch_one(self, sql: str, params: Sequence[Any] = ()) -> dict | None: ...
    async def execute(self, sql: str, params: Sequence[Any] = ()) -> int: ...
    async def batch(self, statements: list[Stmt]) -> None: ...


def sql_literal(v) -> str:
    """Convierte un valor de Python en un literal SQL seguro para SQLite."""
    if v is None:
        return "NULL"
    if isinstance(v, bool):
        return "1" if v else "0"
    if isinstance(v, int):
        return str(v)
    if isinstance(v, float):
        if v != v or v in (float("inf"), float("-inf")):
            raise ValueError("número inválido")
        return repr(v)
    if isinstance(v, str):
        return "'" + v.replace("\x00", "").replace("'", "''") + "'"
    raise TypeError(f"Tipo no soportado en SQL: {type(v).__name__}")


def inline_params(sql: str, params: Sequence[Any]) -> str:
    """Reemplaza cada ? por su literal. Los ? dentro de comillas no se tocan."""
    out, it, quote = [], iter(params), None
    for ch in sql:
        if quote:
            out.append(ch)
            if ch == quote:
                quote = None
        elif ch in ("'", '"'):
            quote = ch
            out.append(ch)
        elif ch == "?":
            try:
                out.append(sql_literal(next(it)))
            except StopIteration:
                raise ValueError("Faltan parámetros para la consulta") from None
        else:
            out.append(ch)
    if next(it, _END) is not _END:
        raise ValueError("Sobran parámetros para la consulta")
    return "".join(out)


_END = object()


class SqliteDatabase:
    def __init__(self, path: str = ":memory:"):
        self.conn = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
        self.conn.row_factory = sqlite3.Row
        self.conn.execute("PRAGMA foreign_keys = ON")

    async def apply_schema(self, sql: str) -> None:
        self.conn.executescript(sql)

    async def fetch_all(self, sql, params=()):
        return [dict(r) for r in self.conn.execute(sql, tuple(params)).fetchall()]

    async def fetch_one(self, sql, params=()):
        r = self.conn.execute(sql, tuple(params)).fetchone()
        return dict(r) if r else None

    async def execute(self, sql, params=()):
        cur = self.conn.execute(sql, tuple(params))
        return cur.lastrowid

    async def batch(self, statements):
        cur = self.conn.cursor()
        cur.execute("BEGIN")
        try:
            for sql, params in statements:
                cur.execute(inline_params(sql, params))  # mismo camino que en D1
            cur.execute("COMMIT")
        except Exception:
            cur.execute("ROLLBACK")
            raise


class D1Database:  # pragma: no cover - solo corre dentro de Cloudflare Workers
    def __init__(self, binding):
        self.binding = binding

    def _prepare(self, sql, params):
        from pyodide.ffi import jsnull  # type: ignore

        stmt = self.binding.prepare(sql)
        if params:
            stmt = stmt.bind(*[jsnull if p is None else p for p in params])
        return stmt

    @staticmethod
    def _rows(result) -> list[dict]:
        rows = result.results
        rows = rows.to_py() if hasattr(rows, "to_py") else rows
        return [dict(r) for r in rows]

    async def fetch_all(self, sql, params=()):
        return self._rows(await self._prepare(sql, params).all())

    async def fetch_one(self, sql, params=()):
        rows = await self.fetch_all(sql, params)
        return rows[0] if rows else None

    async def execute(self, sql, params=()):
        res = await self._prepare(sql, params).run()
        meta = res.meta.to_py() if hasattr(res.meta, "to_py") else res.meta
        return meta.get("last_row_id")

    async def batch(self, statements):
        # D1.batch() desde Python Workers falla ("borrowed proxy was automatically
        # destroyed"). Se ejecutan en orden con run(), el mismo camino probado del
        # resto de la app. Las validaciones se hacen antes, así que no deberían
        # quedar operaciones a medias.
        for sql, params in statements:
            await self.execute(sql, params)
