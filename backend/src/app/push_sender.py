"""Cómo se mandan las notificaciones por HTTP: en Cloudflare con fetch(), en pruebas con lo que se inyecte."""
from __future__ import annotations

from fastapi import Request


async def _worker_fetch(url: str, headers: dict, body: bytes) -> int:
    from js import Object, Uint8Array, fetch  # type: ignore
    from pyodide.ffi import to_js  # type: ignore
    data = Uint8Array.new(len(body))
    data.assign(body)
    opts = to_js({"method": "POST", "headers": to_js(headers, dict_converter=Object.fromEntries), "body": data},
                 dict_converter=Object.fromEntries)
    resp = await fetch(url, opts)
    return int(resp.status)


async def _httpx_post(url: str, headers: dict, body: bytes) -> int:
    import httpx
    async with httpx.AsyncClient(timeout=10) as c:
        return (await c.post(url, headers=headers, content=body)).status_code


def get_push_sender(request: Request):
    s = getattr(request.app.state, "push_sender", None)
    if s is not None:
        return s
    if "env" in request.scope:  # Cloudflare Worker
        return _worker_fetch
    return _httpx_post  # servidor local de respaldo
