from __future__ import annotations

import re

from ..errors import AppError, now_iso
from ..security import hash_password

ROLES = ("admin", "encargado", "trabajador", "supervisor", "jefe", "superintendente")
CEDULA_RE = re.compile(r"^\d{3}-\d{6}-\d{4}[A-Z]$")


def normalize_cedula(ced):
    """Acepta con o sin guiones; devuelve 'xxx-xxxxxx-xxxxL' o None."""
    if not ced or not str(ced).strip():
        return None
    raw = re.sub(r"[^0-9A-Za-z]", "", str(ced)).upper()
    if len(raw) == 14:
        raw = f"{raw[:3]}-{raw[3:9]}-{raw[9:]}"
    if not CEDULA_RE.match(raw):
        raise AppError(422, "Cédula inválida: debe ser xxx-xxxxxx-xxxxL (la última es una letra)")
    return raw


async def _check_cedula(db, ced, uid=None):
    if ced and await db.fetch_one("SELECT id FROM users WHERE cedula = ? AND id <> ?", (ced, uid or -1)):
        raise AppError(409, "Esa cédula ya está registrada en otro usuario")


async def _check_cargo(db, cargo_id):
    if cargo_id and not await db.fetch_one("SELECT id FROM cargos WHERE id = ?", (cargo_id,)):
        raise AppError(422, "Cargo inválido")


async def get_by_username(db, username: str):
    """Busca por usuario o por cédula."""
    u = username.strip()
    row = await db.fetch_one("SELECT * FROM users WHERE username = ?", (u,))
    if row:
        return row
    try:
        ced = normalize_cedula(u)
    except AppError:
        return None
    return await db.fetch_one("SELECT * FROM users WHERE cedula = ?", (ced,)) if ced else None


async def get_by_id(db, uid: int):
    return await db.fetch_one("SELECT * FROM users WHERE id = ?", (uid,))


async def list_users(db):
    return await db.fetch_all(
        "SELECT u.id, u.username, u.full_name, u.role, u.active, u.created_at, u.cedula, u.cargo_id, c.name AS cargo "
        "FROM users u LEFT JOIN cargos c ON c.id = u.cargo_id WHERE u.username <> 'sistema' ORDER BY u.active DESC, u.full_name")


async def create_user(db, username: str, full_name: str, password: str, role: str, cargo_id=None, cedula=None) -> int:
    cedula = normalize_cedula(cedula)
    await _check_cedula(db, cedula)
    await _check_cargo(db, cargo_id)
    if role not in ROLES:
        raise AppError(422, "Rol inválido")
    if len(password) < 6:
        raise AppError(422, "La contraseña debe tener al menos 6 caracteres")
    if await get_by_username(db, username):
        raise AppError(409, "Ese usuario ya existe")
    return await db.execute(
        "INSERT INTO users (username, full_name, password_hash, role, cargo_id, cedula, created_at) VALUES (?,?,?,?,?,?,?)",
        (username.strip(), full_name.strip(), await hash_password(password), role, cargo_id, cedula, now_iso()),
    )


async def update_user(db, uid: int, full_name=None, role=None, active=None, cargo_id=None, cedula=None):
    u = await get_by_id(db, uid)
    if not u:
        raise AppError(404, "Usuario no encontrado")
    if cedula is not None:
        ced = normalize_cedula(cedula)
        await _check_cedula(db, ced, uid)
        await db.execute("UPDATE users SET cedula = ? WHERE id = ?", (ced, uid))
    if cargo_id is not None:
        await _check_cargo(db, cargo_id)
        await db.execute("UPDATE users SET cargo_id = ? WHERE id = ?", (cargo_id or None, uid))
    if role is not None and role not in ROLES:
        raise AppError(422, "Rol inválido")
    bump = 1 if (active == 0 or (role and role != u["role"])) else 0
    await db.execute(
        "UPDATE users SET full_name = COALESCE(?, full_name), role = COALESCE(?, role), "
        "active = COALESCE(?, active), token_version = token_version + ? WHERE id = ?",
        (full_name, role, active, bump, uid),
    )


async def reset_password(db, uid: int, new_password: str):
    if len(new_password) < 6:
        raise AppError(422, "La contraseña debe tener al menos 6 caracteres")
    if not await get_by_id(db, uid):
        raise AppError(404, "Usuario no encontrado")
    await db.execute("UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?",
                     (await hash_password(new_password), uid))
