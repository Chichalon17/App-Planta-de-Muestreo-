"""Aplica en orden la cola de acciones hechas sin conexión. Idempotente por client_id."""
from __future__ import annotations

import json
from datetime import datetime, timedelta

from ..errors import AppError, now_iso
from . import camiones, fotos, inicios, paros

ACCIONES = ("paro_create", "paro_update", "paro_delete", "camion_create", "camion_update", "camion_delete",
            "inicio_create", "inicio_update", "inicio_delete", "foto_add", "foto_delete")  # el servicio revisa dueño o rol
DIAS_SNAPSHOT = 62


async def _apply(db, user, t, p, cid, nuevos, reanudados):
    if t == "paro_create":
        pcid = p.get("paro_client_id") or cid
        ya = await paros.get_paro(db, pcid) if pcid else None
        server_id = await paros.create_paro(db, user, p, pcid)
        if not ya:
            nuevos.append(pcid)
        return {"server_id": server_id}
    if t == "paro_update":
        pcid = p.get("paro_client_id")
        antes = await paros.get_paro(db, pcid) if pcid else None
        await paros.update_paro(db, user, pcid, p.get("changes") or {})
        if antes and not antes.get("hora_fin") and (p.get("changes") or {}).get("hora_fin") and pcid not in nuevos:
            reanudados.append(pcid)  # se terminó un paro que estaba en curso
        return {}
    if t == "paro_delete":
        await paros.delete_paro(db, user, p.get("paro_client_id")); return {}
    if t == "camion_create":
        return {"server_id": await camiones.create(db, user, p, p.get("camion_client_id") or cid)}
    if t == "camion_update":
        await camiones.update(db, user, p.get("camion_client_id"), p.get("changes") or {}); return {}
    if t == "camion_delete":
        await camiones.delete(db, user, p.get("camion_client_id")); return {}
    if t == "inicio_create":
        return {"server_id": await inicios.create(db, user, p, p.get("inicio_client_id") or cid)}
    if t == "inicio_update":
        await inicios.update(db, user, p.get("inicio_client_id"), p.get("changes") or {}); return {}
    if t == "inicio_delete":
        await inicios.delete(db, user, p.get("inicio_client_id")); return {}
    if t == "foto_add":
        return {"server_id": await fotos.add_foto(db, user, p, p.get("foto_client_id") or cid)}
    if t == "foto_delete":
        await fotos.delete_foto(db, user, p.get("foto_client_id")); return {}
    raise AppError(422, f"Acción desconocida: {t}")


async def apply_actions(db, user: dict, actions: list[dict], nuevos: list | None = None,
                        reanudados: list | None = None) -> list[dict]:
    """nuevos: paros creados ahora; reanudados: paros en curso que se terminaron ahora (para avisar a supervisores y jefes)."""
    nuevos = [] if nuevos is None else nuevos
    reanudados = [] if reanudados is None else reanudados
    results = []
    for a in actions:
        cid, t, p = a.get("client_id"), a.get("type"), a.get("payload") or {}
        if not cid:
            results.append({"client_id": None, "status": "rejected", "message": "Falta client_id"}); continue
        prev = await db.fetch_one("SELECT result FROM paro_sync_log WHERE client_id = ?", (cid,))
        if prev:
            res = json.loads(prev["result"]); res["status"] = "duplicate"; results.append(res); continue
        if t not in ACCIONES:
            res = {"client_id": cid, "status": "rejected", "message": f"Acción desconocida: {t}"}
        else:
            try:
                res = {"client_id": cid, "status": "applied", "message": None, **(await _apply(db, user, t, p, cid, nuevos, reanudados) or {})}
            except AppError as e:
                res = {"client_id": cid, "status": "rejected", "message": e.message}
            except Exception as e:  # nunca bloquear la cola por una acción rota
                res = {"client_id": cid, "status": "rejected", "message": f"Error inesperado: {type(e).__name__}: {e}"[:300]}
        await db.execute("INSERT INTO paro_sync_log (client_id, user_id, result, created_at) VALUES (?,?,?,?)",
                         (cid, user["id"], json.dumps(res, ensure_ascii=False), now_iso()))
        results.append(res)
    return results


async def snapshot(db, user: dict) -> dict:
    desde = (datetime.now(paros.NICARAGUA) - timedelta(days=DIAS_SNAPSHOT)).strftime("%Y-%m-%d")
    return {
        "fallas": await paros.list_fallas(db),
        "cargos": await db.fetch_all("SELECT * FROM cargos WHERE active = 1 ORDER BY name"),
        "paros": await paros.list_paros(db, desde=desde),
        "camiones": await camiones.list_dias(db, desde=desde),
        "inicios": await inicios.list_dias(db, desde=desde),
        "desde": desde,
        "snapshot_at": now_iso(),
    }
