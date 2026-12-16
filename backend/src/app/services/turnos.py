"""Camiones procesados por turno: se registran al terminar cada turno."""
from __future__ import annotations

import re

from ..errors import AppError, now_iso
from .paros import STAFF, puede_registrar

TURNOS = {"dia": "Día", "noche": "Noche"}
FECHA_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
MAX_CAMIONES = 2000


def _validate(d: dict) -> dict:
    fecha, turno = d.get("fecha") or "", d.get("turno") or ""
    if not FECHA_RE.match(fecha):
        raise AppError(422, "Poné la fecha del turno")
    if turno not in TURNOS:
        raise AppError(422, "Elegí el turno (día o noche)")
    try:
        camiones = int(d.get("camiones"))
    except (TypeError, ValueError):
        raise AppError(422, "Poné cuántos camiones se procesaron") from None
    if camiones < 0 or camiones > MAX_CAMIONES:
        raise AppError(422, "Revisá la cantidad de camiones")
    comentario = (d.get("comentario") or "").strip() or None
    return {"fecha": fecha, "turno": turno, "camiones": camiones, "comentario": comentario[:1000] if comentario else None}


async def _ocupado(db, fecha, turno, excepto=None):
    r = await db.fetch_one("SELECT client_id FROM turnos WHERE fecha = ? AND turno = ? AND deleted = 0", (fecha, turno))
    if r and r["client_id"] != excepto:
        raise AppError(409, f"Ya se registraron los camiones del turno de {TURNOS[turno].lower()} del {fecha[8:]}/{fecha[5:7]}; editá ese registro")


async def create_turno(db, user: dict, data: dict, client_id: str) -> int:
    puede_registrar(user)
    if not client_id:
        raise AppError(422, "Falta el identificador del turno")
    prev = await db.fetch_one("SELECT id FROM turnos WHERE client_id = ?", (client_id,))
    if prev:
        return prev["id"]
    v = _validate(data)
    await _ocupado(db, v["fecha"], v["turno"])
    now = now_iso()
    return await db.execute(
        "INSERT INTO turnos (client_id, fecha, turno, camiones, comentario, user_id, created_at, updated_at, updated_by) "
        "VALUES (?,?,?,?,?,?,?,?,?)",
        (client_id, v["fecha"], v["turno"], v["camiones"], v["comentario"], user["id"], now, now, user["id"]))


async def _own_or_staff(db, user, client_id):
    puede_registrar(user)
    t = await db.fetch_one("SELECT * FROM turnos WHERE client_id = ?", (client_id or "",))
    if not t or t["deleted"]:
        raise AppError(404, "Ese registro de turno no existe o fue borrado")
    if user["role"] not in STAFF and t["user_id"] != user["id"]:
        raise AppError(403, "Solo podés cambiar los turnos que registraste vos")
    return t


async def update_turno(db, user: dict, client_id: str, data: dict):
    t = await _own_or_staff(db, user, client_id)
    merged = {k: t[k] for k in ("fecha", "turno", "camiones", "comentario")}
    merged.update({k: v for k, v in data.items() if k in merged})
    v = _validate(merged)
    await _ocupado(db, v["fecha"], v["turno"], excepto=client_id)
    await db.execute("UPDATE turnos SET fecha=?, turno=?, camiones=?, comentario=?, updated_at=?, updated_by=? WHERE id=?",
                     (v["fecha"], v["turno"], v["camiones"], v["comentario"], now_iso(), user["id"], t["id"]))


async def delete_turno(db, user: dict, client_id: str):
    t = await _own_or_staff(db, user, client_id)
    await db.execute("UPDATE turnos SET deleted = 1, updated_at = ?, updated_by = ? WHERE id = ?", (now_iso(), user["id"], t["id"]))


async def list_turnos(db, desde=None, hasta=None):
    where, params = ["t.deleted = 0"], []
    if desde:
        where.append("t.fecha >= ?"); params.append(desde)
    if hasta:
        where.append("t.fecha <= ?"); params.append(hasta)
    return await db.fetch_all(
        "SELECT t.id, t.client_id, t.fecha, t.turno, t.camiones, t.comentario, t.user_id, u.full_name AS usuario, t.created_at "
        f"FROM turnos t JOIN users u ON u.id = t.user_id WHERE {' AND '.join(where)} ORDER BY t.fecha DESC, t.turno", params)
