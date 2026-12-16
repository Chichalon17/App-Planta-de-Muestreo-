"""Notificaciones de cada paro nuevo a supervisores y jefes (y al administrador, para probar).

Usa Web Push estándar: funciona en Chrome de Android, en el iPhone con la app agregada a la
pantalla de inicio (iOS 16.4 o más nuevo) y en navegadores de PC. No necesita cuentas externas.
"""
from __future__ import annotations

import asyncio
from urllib.parse import urlsplit

from .. import webpush
from ..errors import AppError, now_iso

RECIBEN = ("encargado", "supervisor", "jefe", "superintendente", "admin")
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


def hora12(h: str | None) -> str:
    """"22:30" -> "10:30 p. m." """
    if not h:
        return ""
    hh, mm = (int(x) for x in h.split(":")[:2])
    return f"{(hh + 11) % 12 + 1}:{mm:02d} {'a. m.' if hh < 12 else 'p. m.'}"


def _que(p: dict) -> str:
    falla = p["falla"]
    if len(falla) > 1 and falla[1].islower():
        falla = falla[0].lower() + falla[1:]
    return falla + (f" ({p['detalle']})" if p.get("detalle") else "")


def _dur(m) -> str:
    m = int(m or 0)
    h, r = divmod(m, 60)
    return f"{h} h {r} min" if h and r else f"{h} h" if h else f"{r} min"


def _mensaje(p: dict) -> dict:
    """Aviso casual de que la planta paró (si ya se registró terminado, dice también cuándo reanudó)."""
    cuerpo = f"Por {_que(p)} a las {hora12(p['hora_inicio'])}"
    if p.get("hora_fin"):
        cuerpo += f". Reanudó a las {hora12(p['hora_fin'])} ({_dur(p.get('minutos'))})"
    return {"title": "Planta de muestreo paró", "body": cuerpo, "tag": f"paro-{p['client_id']}", "url": "./"}


def _mensaje_reanuda(p: dict) -> dict:
    return {"title": f"Planta de muestreo reanuda operación a las {hora12(p['hora_fin'])}",
            "body": f"El paro por {_que(p)} duró {_dur(p.get('minutos'))}",
            "tag": f"reanuda-{p['client_id']}", "url": "./"}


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


async def _paros(db, ids: list[str]) -> list[dict]:
    if not ids:
        return []
    marcas = ",".join("?" * len(ids))
    return await db.fetch_all(
        f"SELECT p.* FROM paros p WHERE p.deleted = 0 AND p.client_id IN ({marcas}) ORDER BY p.fecha_inicio, p.hora_inicio",
        list(ids))


async def avisar_paros(db, sender, autor: dict, paro_ids: list[str], sub_claim: str,
                       reanudados: list[str] | None = None) -> int:
    """Avisa a supervisores, jefes y administrador (menos a quien lo registró) cuando la planta para y cuando reanuda."""
    if sender is None or not (paro_ids or reanudados):
        return 0
    mensajes = [_mensaje(p) for p in await _paros(db, paro_ids)]
    mensajes += [_mensaje_reanuda(p) for p in await _paros(db, reanudados or []) if p.get("hora_fin")]
    if not mensajes:
        return 0
    roles = ",".join("?" * len(RECIBEN))
    subs = await db.fetch_all(
        "SELECT s.* FROM push_suscripciones s JOIN users u ON u.id = s.user_id "
        f"WHERE u.active = 1 AND u.role IN ({roles}) AND s.user_id <> ? AND s.fallos < 20", [*RECIBEN, autor["id"]])
    if len(mensajes) > 3:
        # Si llegan muchos juntos (por ejemplo al volver la señal) va un solo aviso
        lineas = [f"{m['title']}: {m['body']}" for m in mensajes[:4]]
        mensajes = [{"title": f"{len(mensajes)} avisos de la planta de muestreo",
                     "body": "\n".join(lineas) + (f"\ny {len(mensajes) - 4} más" if len(mensajes) > 4 else ""),
                     "tag": "paros-varios", "url": "./"}]
    enviados = 0
    for m in mensajes:
        enviados += await _enviar_a(db, sender, subs, m, sub_claim)
    return enviados


async def probar(db, sender, user: dict, sub_claim: str) -> int:
    puede_recibir(user)
    subs = await db.fetch_all("SELECT * FROM push_suscripciones WHERE user_id = ?", (user["id"],))
    if not subs:
        raise AppError(409, "Activá las notificaciones en este teléfono primero")
    return await _enviar_a(db, sender, subs, {"title": "Notificación de prueba", "body": "Así te van a llegar los avisos de cada paro.",
                                               "tag": "prueba", "url": "./"}, sub_claim)
