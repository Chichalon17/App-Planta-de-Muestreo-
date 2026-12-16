"""Camiones procesados por día: al final del día se anota a qué hora paró la planta y cuántos camiones se procesaron."""
from __future__ import annotations

import re

from ..errors import AppError, now_iso
from .paros import STAFF, puede_registrar

FECHA_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
HORA_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
MAX_CAMIONES = 5000


def _validate(d: dict) -> dict:
    fecha, hora = d.get("fecha") or "", d.get("hora_paro") or ""
    if not FECHA_RE.match(fecha):
        raise AppError(422, "Poné la fecha")
    if not HORA_RE.match(hora):
        raise AppError(422, "Poné la hora en que paró la planta")
    try:
        camiones = int(d.get("camiones"))
    except (TypeError, ValueError):
        raise AppError(422, "Poné cuántos camiones se procesaron") from None
    if camiones < 0 or camiones > MAX_CAMIONES:
        raise AppError(422, "Revisá la cantidad de camiones")
    comentario = (d.get("comentario") or "").strip() or None
    return {"fecha": fecha, "hora_paro": hora, "camiones": camiones, "comentario": comentario[:1000] if comentario else None}


async def _ocupado(db, fecha, excepto=None):
    r = await db.fetch_one("SELECT client_id FROM camiones_dia WHERE fecha = ? AND deleted = 0", (fecha,))
    if r and r["client_id"] != excepto:
        raise AppError(409, f"Ya se anotaron los camiones del {fecha[8:]}/{fecha[5:7]}; editá ese registro")


async def create(db, user: dict, data: dict, client_id: str) -> int:
    puede_registrar(user)
    if not client_id:
        raise AppError(422, "Falta el identificador del registro")
    prev = await db.fetch_one("SELECT id FROM camiones_dia WHERE client_id = ?", (client_id,))
    if prev:
        return prev["id"]
    v = _validate(data)
    await _ocupado(db, v["fecha"])
    now = now_iso()
    return await db.execute(
        "INSERT INTO camiones_dia (client_id, fecha, hora_paro, camiones, comentario, user_id, created_at, updated_at, updated_by) "
        "VALUES (?,?,?,?,?,?,?,?,?)",
        (client_id, v["fecha"], v["hora_paro"], v["camiones"], v["comentario"], user["id"], now, now, user["id"]))


async def _own_or_staff(db, user, client_id):
    puede_registrar(user)
    t = await db.fetch_one("SELECT * FROM camiones_dia WHERE client_id = ?", (client_id or "",))
    if not t or t["deleted"]:
        raise AppError(404, "Ese registro de camiones no existe o fue borrado")
    if user["role"] not in STAFF and t["user_id"] != user["id"]:
        raise AppError(403, "Solo podés cambiar los registros que hiciste vos")
    return t


async def update(db, user: dict, client_id: str, data: dict):
    t = await _own_or_staff(db, user, client_id)
    merged = {k: t[k] for k in ("fecha", "hora_paro", "camiones", "comentario")}
    merged.update({k: v for k, v in data.items() if k in merged})
    v = _validate(merged)
    await _ocupado(db, v["fecha"], excepto=client_id)
    await db.execute("UPDATE camiones_dia SET fecha=?, hora_paro=?, camiones=?, comentario=?, updated_at=?, updated_by=? WHERE id=?",
                     (v["fecha"], v["hora_paro"], v["camiones"], v["comentario"], now_iso(), user["id"], t["id"]))


async def delete(db, user: dict, client_id: str):
    t = await _own_or_staff(db, user, client_id)
    await db.execute("UPDATE camiones_dia SET deleted = 1, updated_at = ?, updated_by = ? WHERE id = ?", (now_iso(), user["id"], t["id"]))


async def list_dias(db, desde=None, hasta=None):
    where, params = ["c.deleted = 0"], []
    if desde:
        where.append("c.fecha >= ?"); params.append(desde)
    if hasta:
        where.append("c.fecha <= ?"); params.append(hasta)
    return await db.fetch_all(
        "SELECT c.id, c.client_id, c.fecha, c.hora_paro, c.camiones, c.comentario, c.user_id, u.full_name AS usuario, c.created_at, "
        "(SELECT i.hora FROM inicios_dia i WHERE i.fecha = c.fecha AND i.deleted = 0) AS hora_inicio "
        f"FROM camiones_dia c JOIN users u ON u.id = c.user_id WHERE {' AND '.join(where)} ORDER BY c.fecha DESC", params)
