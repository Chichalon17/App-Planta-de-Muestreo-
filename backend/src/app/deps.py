from __future__ import annotations

from fastapi import Depends, Request

from .db import D1Database
from .errors import AppError
from .security import InvalidToken, decode_token
from .services import users as users_svc


def get_db(request: Request):
    db = getattr(request.app.state, "db", None)
    if db is not None:
        return db
    return D1Database(request.scope["env"].DB)  # Cloudflare Worker


def get_secret(request: Request) -> str:
    secret = getattr(request.app.state, "secret", None)
    if secret:
        return secret
    return str(request.scope["env"].JWT_SECRET)


async def current_user(request: Request, db=Depends(get_db), secret: str = Depends(get_secret)) -> dict:
    auth = request.headers.get("authorization", "")
    if not auth.lower().startswith("bearer "):
        raise AppError(401, "Iniciá sesión")
    try:
        payload = decode_token(auth[7:], secret)
    except InvalidToken:
        raise AppError(401, "Tu sesión venció, iniciá sesión de nuevo")
    user = await users_svc.get_by_id(db, payload["uid"])
    if not user or not user["active"] or user["token_version"] != payload["tv"]:
        raise AppError(401, "Tu sesión venció, iniciá sesión de nuevo")
    return user


def require_roles(*roles: str):
    async def dep(user=Depends(current_user)):
        if user["role"] not in roles:
            raise AppError(403, "No tenés permiso para esta acción")
        return user
    return dep
