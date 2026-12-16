"""Inicio del día: a qué hora empieza a operar la planta de muestreo."""
from __future__ import annotations

from ..errors import AppError, now_iso
from .camiones import FECHA_RE, HORA_RE
from .paros import STAFF, puede_registrar


def _validate(d: dict) -> dict:
    fecha, hora = d.get("fecha") or "", d.get("hora") or ""
    if not FECHA_RE.match(fecha):
        raise AppError(422, "Poné la fecha")
    if not HORA_RE.match(hora):
        raise AppError(422, "Poné la hora en que inició la planta")
    return {"fecha": fecha, "hora": hora}


async def _ocupado(db, fecha, excepto=None):
    r = await db.fetch_one("SELECT client_id FROM inicios_dia WHERE fecha = ? AND deleted = 0", (fecha,))
    if r and r["client_id"] != excepto:
        raise AppError(409, f"Ya se anotó el inicio del {fecha[8:]}/{fecha[5:7]}; editá ese registro")


async def create(db, user: dict, data: dict, client_id: str) -> int:
    puede_registrar(user)
    if not client_id:
        raise AppError(422, "Falta el identificador del registro")
    prev = await db.fetch_one("SELECT id FROM inicios_dia WHERE client_id = ?", (client_id,))
    if prev:
        return prev["id"]
    v = _validate(data)
    await _ocupado(db, v["fecha"])
    now = now_iso()
    return await db.execute(
        "INSERT INTO inicios_dia (client_id, fecha, hora, user_id, created_at, updated_at, updated_by) VALUES (?,?,?,?,?,?,?)",
        (client_id, v["fecha"], v["hora"], user["id"], now, now, user["id"]))


async def _own_or_staff(db, user, client_id):
    puede_registrar(user)
    t = await db.fetch_one("SELECT * FROM inicios_dia WHERE client_id = ?", (client_id or "",))
    if not t or t["deleted"]:
        raise AppError(404, "Ese inicio del día no existe o fue borrado")
    if user["role"] not in STAFF and t["user_id"] != user["id"]:
        raise AppError(403, "Solo podés cambiar los registros que hiciste vos")
    return t


async def update(db, user: dict, client_id: str, data: dict):
    t = await _own_or_staff(db, user, client_id)
    merged = {"fecha": t["fecha"], "hora": t["hora"]}
    merged.update({k: v for k, v in data.items() if k in merged})
    v = _validate(merged)
    await _ocupado(db, v["fecha"], excepto=client_id)
    await db.execute("UPDATE inicios_dia SET fecha=?, hora=?, updated_at=?, updated_by=? WHERE id=?",
                     (v["fecha"], v["hora"], now_iso(), user["id"], t["id"]))


async def delete(db, user: dict, client_id: str):
    t = await _own_or_staff(db, user, client_id)
    await db.execute("UPDATE inicios_dia SET deleted = 1, updated_at = ?, updated_by = ? WHERE id = ?", (now_iso(), user["id"], t["id"]))


async def list_dias(db, desde=None, hasta=None):
    where, params = ["i.deleted = 0"], []
    if desde:
        where.append("i.fecha >= ?"); params.append(desde)
    if hasta:
        where.append("i.fecha <= ?"); params.append(hasta)
    return await db.fetch_all(
        "SELECT i.id, i.client_id, i.fecha, i.hora, i.user_id, u.full_name AS usuario, i.created_at "
        f"FROM inicios_dia i JOIN users u ON u.id = i.user_id WHERE {' AND '.join(where)} ORDER BY i.fecha DESC", params)
