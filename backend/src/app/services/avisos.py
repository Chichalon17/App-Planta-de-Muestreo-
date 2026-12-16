"""Notificaciones de cada paro nuevo a supervisores y jefes (y al administrador, para probar).

Usa Web Push estándar: funciona en Chrome de Android, en el iPhone con la app agregada a la
pantalla de inicio (iOS 16.4 o más nuevo) y en navegadores de PC. No necesita cuentas externas.
"""
from __future__ import annotations

import asyncio
from urllib.parse import urlsplit

from .. import webpush
from ..errors import AppError, now_iso

RECIBEN = ("supervisor", "jefe", "admin")
CATEGORIAS = {"electrico": "eléctrico", "mecanico": "mecánico", "operativo": "operativo"}
# Solo se envía a los servicios de notificaciones conocidos (nunca a cualquier dirección)
HOSTS = ("fcm.googleapis.com", "android.googleapis.com")
SUFIJOS = (".push.apple.com", ".push.services.mozilla.com", ".notify.windows.com")
MAX_SUBS_POR_USUARIO = 10


def _host_ok(endpoint: str) -> bool:
    u = urlsplit(endpoint)
    h = (u.hostname or "").lower()
    return u.scheme == "https" and (h in HOSTS or h == "updates.push.services.mozilla.com" or h.endswith(SUFIJOS))


async def vapid(db) -> dict:
    """Llave con que el servidor firma los avisos. Se crea sola la primera vez y queda en la base."""
    rows = {r["clave"]: r["valor"] for r in await db.fetch_all(
        "SELECT clave, valor FROM ajustes WHERE clave IN ('vapid_privada', 'vapid_publica')")}
    if len(rows) < 2:
        d, pub = await webpush.motor().new_vapid()
        now = now_iso()
        await db.execute("INSERT OR IGNORE INTO ajustes (clave, valor, created_at) VALUES ('vapid_privada', ?, ?)", (d, now))
        await db.execute("INSERT OR IGNORE INTO ajustes (clave, valor, created_at) VALUES ('vapid_publica', ?, ?)", (pub, now))
        rows = {r["clave"]: r["valor"] for r in await db.fetch_all(
            "SELECT clave, valor FROM ajustes WHERE clave IN ('vapid_privada', 'vapid_publica')")}
    return {"d": rows["vapid_privada"], "pub": rows["vapid_publica"]}


async def vapid_public(db) -> str:
    return (await vapid(db))["pub"]


def puede_recibir(user: dict):
    if user["role"] not in RECIBEN:
        raise AppError(403, "Las notificaciones de paros son para supervisores y jefes")


async def suscribir(db, user: dict, endpoint: str, p256dh: str, auth: str, dispositivo: str | None):
    puede_recibir(user)
    if not _host_ok(endpoint or ""):
        raise AppError(422, "Este navegador no es compatible con las notificaciones")
    try:
        webpush.pub_from_bytes(webpush.b64u_dec(p256dh))
        if len(webpush.b64u_dec(auth)) != 16:
            raise ValueError
    except Exception:  # noqa: BLE001
        raise AppError(422, "Los datos de la suscripción no son válidos") from None
    n = await db.fetch_one("SELECT COUNT(*) AS n FROM push_suscripciones WHERE user_id = ? AND endpoint <> ?", (user["id"], endpoint))
    if n["n"] >= MAX_SUBS_POR_USUARIO:  # se quita la más vieja
        await db.execute("DELETE FROM push_suscripciones WHERE id = (SELECT id FROM push_suscripciones WHERE user_id = ? "
                         "ORDER BY id LIMIT 1)", (user["id"],))
    await db.execute(
        "INSERT INTO push_suscripciones (user_id, endpoint, p256dh, auth, dispositivo, created_at) VALUES (?,?,?,?,?,?) "
        "ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, "
        "dispositivo = excluded.dispositivo, fallos = 0",
        (user["id"], endpoint, p256dh, auth, (dispositivo or "")[:120] or None, now_iso()))


async def desuscribir(db, user: dict, endpoint: str):
    await db.execute("DELETE FROM push_suscripciones WHERE endpoint = ? AND user_id = ?", (endpoint, user["id"]))


async def estado(db, user: dict, endpoint: str | None) -> dict:
    activa = False
    if endpoint:
        activa = bool(await db.fetch_one("SELECT id FROM push_suscripciones WHERE endpoint = ? AND user_id = ?",
                                         (endpoint, user["id"])))
    total = await db.fetch_one("SELECT COUNT(*) AS n FROM push_suscripciones WHERE user_id = ?", (user["id"],))
    return {"activa": activa, "dispositivos": total["n"], "puede": user["role"] in RECIBEN}


def _mensaje(p: dict) -> dict:
    tipo = CATEGORIAS.get(p["categoria"], p["categoria"])
    titulo = f"Paro {tipo}" + (f" · Fase {p['fase']}" if p.get("fase") else "")
    falla = p["falla"] + (f" · {p['detalle']}" if p.get("detalle") else "")
    if p.get("hora_fin"):
        cuando = f"{p['hora_inicio']} a {p['hora_fin']} ({p.get('minutos') or 0} min)"
    else:
        cuando = f"Desde las {p['hora_inicio']}, sigue en curso"
    fecha = f"{p['fecha_inicio'][8:]}/{p['fecha_inicio'][5:7]}"
    return {"title": titulo, "body": f"{falla}\n{fecha} · {cuando}\nReportó: {p.get('usuario') or ''}",
            "tag": f"paro-{p['client_id']}", "url": "./"}


async def _enviar_a(db, sender, subs: list[dict], payload: dict, sub_claim: str) -> int:
    if not subs:
        return 0
    llave = await vapid(db)

    async def uno(s):
        try:
            url, headers, body = await webpush.build_request(s, llave, payload, sub_claim)
            status = await asyncio.wait_for(sender(url, headers, body), timeout=10)
        except Exception:  # noqa: BLE001
            status = 0
        return s, status

    ok = 0
    for s, status in await asyncio.gather(*(uno(s) for s in subs)):
        if 200 <= status < 300:
            ok += 1
            await db.execute("UPDATE push_suscripciones SET ultimo_ok = ?, fallos = 0 WHERE id = ?", (now_iso(), s["id"]))
        elif status in (404, 410):  # el teléfono ya no la usa
            await db.execute("DELETE FROM push_suscripciones WHERE id = ?", (s["id"],))
        else:
            await db.execute("UPDATE push_suscripciones SET fallos = fallos + 1 WHERE id = ?", (s["id"],))
    return ok


async def avisar_paros(db, sender, autor: dict, paro_ids: list[str], sub_claim: str) -> int:
    """Avisa de los paros nuevos a supervisores, jefes y administrador (menos a quien lo registró)."""
    if not paro_ids or sender is None:
        return 0
    marcas = ",".join("?" * len(paro_ids))
    paros_ = await db.fetch_all(
        "SELECT p.*, u.full_name AS usuario FROM paros p JOIN users u ON u.id = p.user_id "
        f"WHERE p.deleted = 0 AND p.client_id IN ({marcas}) ORDER BY p.fecha_inicio, p.hora_inicio", list(paro_ids))
    if not paros_:
        return 0
    roles = ",".join("?" * len(RECIBEN))
    subs = await db.fetch_all(
        "SELECT s.* FROM push_suscripciones s JOIN users u ON u.id = s.user_id "
        f"WHERE u.active = 1 AND u.role IN ({roles}) AND s.user_id <> ? AND s.fallos < 20", [*RECIBEN, autor["id"]])
    if len(paros_) <= 3:
        enviados = 0
        for p in paros_:
            enviados += await _enviar_a(db, sender, subs, _mensaje(p), sub_claim)
        return enviados
    # Si llegan muchos juntos (por ejemplo al volver la señal) va un solo aviso
    lineas = [f"{CATEGORIAS.get(p['categoria'], '')}: {p['falla']} {p['hora_inicio']}" for p in paros_[:4]]
    payload = {"title": f"{len(paros_)} paros nuevos", "body": "\n".join(lineas) + (f"\ny {len(paros_) - 4} más" if len(paros_) > 4 else ""),
               "tag": "paros-varios", "url": "./"}
    return await _enviar_a(db, sender, subs, payload, sub_claim)


async def probar(db, sender, user: dict, sub_claim: str) -> int:
    puede_recibir(user)
    subs = await db.fetch_all("SELECT * FROM push_suscripciones WHERE user_id = ?", (user["id"],))
    if not subs:
        raise AppError(409, "Activá las notificaciones en este teléfono primero")
    return await _enviar_a(db, sender, subs, {"title": "Notificación de prueba", "body": "Así te van a llegar los avisos de cada paro.",
                                               "tag": "prueba", "url": "./"}, sub_claim)
