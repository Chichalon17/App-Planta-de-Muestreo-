"""Contraseñas y tokens solo con la biblioteca estándar (sin extensiones en C)."""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import time

PBKDF2_ITERATIONS = 20_000  # bajo para el límite de CPU de Workers; cada hash guarda sus propias iteraciones


class InvalidToken(Exception):
    pass


def _b64(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).decode().rstrip("=")


def _unb64(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


async def _pbkdf2(pw: bytes, salt: bytes, iterations: int) -> bytes:
    """PBKDF2-HMAC-SHA256. En Cloudflare usa WebCrypto (nativo); fuera, hashlib. Mismo resultado."""
    try:
        from js import Object, Uint8Array, crypto  # type: ignore
        from pyodide.ffi import to_js  # type: ignore
    except ImportError:
        return hashlib.pbkdf2_hmac("sha256", pw, salt, iterations)
    key = await crypto.subtle.importKey("raw", to_js(pw), "PBKDF2", False, to_js(["deriveBits"]))
    params = to_js({"name": "PBKDF2", "hash": "SHA-256", "salt": to_js(salt), "iterations": iterations},
                   dict_converter=Object.fromEntries)
    bits = await crypto.subtle.deriveBits(params, key, 256)
    return bytes(Uint8Array.new(bits).to_py())


def hash_password_sync(pw: str, iterations: int = PBKDF2_ITERATIONS) -> str:
    salt = os.urandom(16)
    dk = hashlib.pbkdf2_hmac("sha256", pw.encode(), salt, iterations)
    return f"pbkdf2_sha256${iterations}${_b64(salt)}${_b64(dk)}"


async def hash_password(pw: str, iterations: int = PBKDF2_ITERATIONS) -> str:
    salt = os.urandom(16)
    dk = await _pbkdf2(pw.encode(), salt, iterations)
    return f"pbkdf2_sha256${iterations}${_b64(salt)}${_b64(dk)}"


async def verify_password(pw: str, stored: str) -> bool:
    try:
        algo, it, salt, dk = stored.split("$")
        if algo != "pbkdf2_sha256":
            return False
        calc = await _pbkdf2(pw.encode(), _unb64(salt), int(it))
        return hmac.compare_digest(calc, _unb64(dk))
    except (ValueError, TypeError):
        return False


def create_token(user_id: int, role: str, token_version: int, secret: str, ttl_days: int = 30) -> str:
    payload = {"uid": user_id, "role": role, "tv": token_version, "exp": int(time.time()) + ttl_days * 86400}
    body = _b64(json.dumps(payload, separators=(",", ":")).encode())
    sig = _b64(hmac.new(secret.encode(), body.encode(), hashlib.sha256).digest())
    return f"{body}.{sig}"


def decode_token(token: str, secret: str) -> dict:
    try:
        body, sig = token.split(".")
    except ValueError:
        raise InvalidToken("formato")
    good = _b64(hmac.new(secret.encode(), body.encode(), hashlib.sha256).digest())
    if not hmac.compare_digest(sig, good):
        raise InvalidToken("firma")
    payload = json.loads(_unb64(body))
    if payload.get("exp", 0) < time.time():
        raise InvalidToken("vencido")
    return payload
