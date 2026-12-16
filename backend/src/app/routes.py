"""Todos los endpoints de la API (/api/...). Validan, verifican rol y llaman a los servicios."""
from __future__ import annotations

from typing import Literal, Optional

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from .deps import current_user, get_db, get_secret, require_roles
from .errors import AppError, now_iso
from .security import create_token, verify_password
from .services import fotos, paros, sync, turnos
from .services import users as users_svc

router = APIRouter(prefix="/api")
ADMIN = require_roles("admin")


def public_user(u):
    return {k: u.get(k) for k in ("id", "username", "full_name", "role", "cargo_id", "cedula")}


# ---------- auth ----------
class LoginIn(BaseModel):
    username: str
    password: str


@router.get("/health")
async def health():
    return {"ok": True}


@router.get("/diag")
async def diag(db=Depends(get_db)):
    """Diagnóstico sin datos sensibles: ¿responde la base?"""
    out = {}
    try:
        out["fallas"] = (await db.fetch_one("SELECT COUNT(*) AS n FROM paro_fallas"))["n"]
        out["paros"] = (await db.fetch_one("SELECT COUNT(*) AS n FROM paros WHERE deleted = 0"))["n"]
        out["admins"] = (await db.fetch_one("SELECT COUNT(*) AS n FROM users WHERE role='admin'"))["n"]
    except Exception as e:  # noqa: BLE001
        out["db_error"] = f"{type(e).__name__}: {e}"[:300]
    return out


@router.post("/auth/login")
async def login(body: LoginIn, db=Depends(get_db), secret=Depends(get_secret)):
    u = await users_svc.get_by_username(db, body.username)
    if not u or not u["active"] or not await verify_password(body.password, u["password_hash"]):
        raise AppError(401, "Usuario o contraseña incorrectos")
    return {"token": create_token(u["id"], u["role"], u["token_version"], secret), "user": public_user(u)}


@router.get("/auth/me")
async def me(user=Depends(current_user)):
    return public_user(user)


# ---------- usuarios (igual que la app de inventario) ----------
class UserIn(BaseModel):
    username: str = Field(min_length=2)
    full_name: str = Field(min_length=2)
    password: str = Field(min_length=6)
    role: Literal["admin", "encargado", "trabajador", "supervisor", "jefe"]
    cargo_id: Optional[int] = None
    cedula: Optional[str] = None


class UserPatch(BaseModel):
    full_name: Optional[str] = None
    role: Optional[Literal["admin", "encargado", "trabajador", "supervisor", "jefe"]] = None
    active: Optional[int] = None
    cargo_id: Optional[int] = None  # 0 = quitar cargo
    cedula: Optional[str] = None    # "" = quitar cédula


class PasswordIn(BaseModel):
    new_password: str = Field(min_length=6)


@router.get("/users")
async def users_list(_=Depends(ADMIN), db=Depends(get_db)):
    return await users_svc.list_users(db)


@router.post("/users", status_code=201)
async def users_create(body: UserIn, _=Depends(ADMIN), db=Depends(get_db)):
    return {"id": await users_svc.create_user(db, body.username, body.full_name, body.password, body.role,
                                                   body.cargo_id, body.cedula)}


@router.patch("/users/{uid}")
async def users_update(uid: int, body: UserPatch, _=Depends(ADMIN), db=Depends(get_db)):
    await users_svc.update_user(db, uid, body.full_name, body.role, body.active, body.cargo_id, body.cedula)
    return {"ok": True}


@router.post("/users/{uid}/reset-password")
async def users_reset(uid: int, body: PasswordIn, _=Depends(ADMIN), db=Depends(get_db)):
    await users_svc.reset_password(db, uid, body.new_password)
    return {"ok": True}


# ---------- cargos ----------
class NameIn(BaseModel):
    name: str


class NamePatch(BaseModel):
    name: Optional[str] = None
    active: Optional[int] = None


@router.get("/cargos")
async def cargos_list(include_inactive: int = 0, user=Depends(current_user), db=Depends(get_db)):
    where = "" if (include_inactive and user["role"] == "admin") else "WHERE active = 1"
    return await db.fetch_all(f"SELECT * FROM cargos {where} ORDER BY name")


@router.post("/cargos", status_code=201)
async def cargos_create(body: NameIn, _=Depends(ADMIN), db=Depends(get_db)):
    name = body.name.strip()
    if len(name) < 2:
        raise AppError(422, "Escribí un nombre")
    if await db.fetch_one("SELECT id FROM cargos WHERE name = ?", (name,)):
        raise AppError(409, "Ya existe")
    return {"id": await db.execute("INSERT INTO cargos (name) VALUES (?)", (name,))}


@router.patch("/cargos/{rid}")
async def cargos_update(rid: int, body: NamePatch, _=Depends(ADMIN), db=Depends(get_db)):
    if not await db.fetch_one("SELECT id FROM cargos WHERE id = ?", (rid,)):
        raise AppError(404, "No encontrado")
    if body.name is not None and await db.fetch_one("SELECT id FROM cargos WHERE name = ? AND id <> ?", (body.name.strip(), rid)):
        raise AppError(409, "Ya existe")
    await db.execute("UPDATE cargos SET name = COALESCE(?, name), active = COALESCE(?, active) WHERE id = ?",
                     (body.name.strip() if body.name else None, body.active, rid))
    return {"ok": True}


# ---------- catálogo de fallas ----------
class FallaIn(BaseModel):
    categoria: Literal["electrico", "mecanico", "operativo"]
    fase: int = 0
    nombre: str
    detalle_tipo: Optional[Literal["banda", "muestreador"]] = None
    detalle_requerido: int = 0


class FallaPatch(BaseModel):
    nombre: Optional[str] = None
    active: Optional[int] = None


@router.get("/fallas")
async def fallas_list(include_inactive: int = 0, user=Depends(current_user), db=Depends(get_db)):
    return await paros.list_fallas(db, bool(include_inactive) and user["role"] == "admin")


@router.post("/fallas", status_code=201)
async def fallas_create(body: FallaIn, _=Depends(ADMIN), db=Depends(get_db)):
    return {"id": await paros.create_falla(db, body.categoria, body.fase, body.nombre, body.detalle_tipo, body.detalle_requerido)}


@router.patch("/fallas/{fid}")
async def fallas_update(fid: int, body: FallaPatch, _=Depends(ADMIN), db=Depends(get_db)):
    await paros.update_falla(db, fid, body.nombre, body.active)
    return {"ok": True}


# ---------- paros ----------
@router.get("/paros")
async def paros_list(desde: Optional[str] = None, hasta: Optional[str] = None, _=Depends(current_user), db=Depends(get_db)):
    return await paros.list_paros(db, desde, hasta)


# ---------- camiones por turno y fotos ----------
@router.get("/turnos")
async def turnos_list(desde: Optional[str] = None, hasta: Optional[str] = None, _=Depends(current_user), db=Depends(get_db)):
    return await turnos.list_turnos(db, desde, hasta)


@router.get("/fotos/{client_id}")
async def foto_get(client_id: str, _=Depends(current_user), db=Depends(get_db)):
    return await fotos.get_foto(db, client_id)


# ---------- sincronización sin conexión ----------
class Action(BaseModel):
    client_id: str
    type: str
    created_at: Optional[str] = None
    payload: dict = {}


class SyncIn(BaseModel):
    actions: list[Action]


@router.post("/sync")
async def sync_post(body: SyncIn, user=Depends(current_user), db=Depends(get_db)):
    results = await sync.apply_actions(db, user, [a.model_dump() for a in body.actions])
    return {"results": results, "snapshot_at": now_iso()}


@router.get("/sync/snapshot")
async def sync_snapshot(user=Depends(current_user), db=Depends(get_db)):
    return await sync.snapshot(db, user)
