"""Fotos de los paros. El teléfono las reduce (JPEG ~1280 px) antes de enviarlas."""
from __future__ import annotations

import base64
import re

from ..errors import AppError, now_iso
from .paros import STAFF, get_paro, puede_registrar

MAX_BYTES = 1_200_000      # por foto, ya reducida
MAX_POR_PARO = 6
DATA_RE = re.compile(r"^data:image/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$")


async def add_foto(db, user: dict, data: dict, client_id: str) -> int:
    puede_registrar(user)
    if not client_id:
        raise AppError(422, "Falta el identificador de la foto")
    prev = await db.fetch_one("SELECT id FROM paro_fotos WHERE client_id = ?", (client_id,))
    if prev:
        return prev["id"]
    p = await get_paro(db, data.get("paro_client_id") or "")
    if not p or p["deleted"]:
        raise AppError(404, "El paro de la foto no existe o fue borrado")
    if user["role"] not in STAFF and p["user_id"] != user["id"]:
        raise AppError(403, "Solo podés agregar fotos a los paros que registraste vos")
    m = DATA_RE.match(data.get("data") or "")
    if not m:
        raise AppError(422, "La foto no es una imagen válida")
    size = len(base64.b64decode(m.group(2), validate=True))
    if size > MAX_BYTES:
        raise AppError(422, "La foto es demasiado grande")
    n = (await db.fetch_one("SELECT COUNT(*) AS n FROM paro_fotos WHERE paro_client_id = ? AND deleted = 0", (p["client_id"],)))["n"]
    if n >= MAX_POR_PARO:
        raise AppError(422, f"Cada paro puede tener hasta {MAX_POR_PARO} fotos")
    # execute() (no batch): en D1 la imagen va como parámetro, no dentro del texto SQL
    return await db.execute(
        "INSERT INTO paro_fotos (client_id, paro_client_id, data, bytes, user_id, created_at) VALUES (?,?,?,?,?,?)",
        (client_id, p["client_id"], data["data"], size, user["id"], now_iso()))


async def delete_foto(db, user: dict, client_id: str):
    puede_registrar(user)
    f = await db.fetch_one("SELECT * FROM paro_fotos WHERE client_id = ? AND deleted = 0", (client_id or "",))
    if not f:
        raise AppError(404, "Esa foto no existe o ya fue borrada")
    if user["role"] not in STAFF and f["user_id"] != user["id"]:
        raise AppError(403, "Solo podés borrar las fotos que subiste vos")
    await db.execute("UPDATE paro_fotos SET deleted = 1 WHERE id = ?", (f["id"],))


async def get_foto(db, client_id: str) -> dict:
    f = await db.fetch_one("SELECT client_id, paro_client_id, data, created_at FROM paro_fotos WHERE client_id = ? AND deleted = 0",
                           (client_id,))
    if not f:
        raise AppError(404, "Foto no encontrada")
    return f
