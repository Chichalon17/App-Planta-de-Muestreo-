"""Paros de la planta de muestreo: catálogo de fallas y registro de paros con sus minutos."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

from ..errors import AppError, now_iso

CATEGORIAS = ("electrico", "mecanico", "operativo")
CAT_NOMBRE = {"electrico": "Eléctrico", "mecanico": "Mecánico", "operativo": "Operativo"}
DETALLES = {
    "banda": [f"Banda {i}" for i in range(1, 9)],
    "muestreador": [f"Muestreador {i}" for i in range(1, 4)],
}
NICARAGUA = timezone(timedelta(hours=-6))  # sin horario de verano
MAX_MINUTOS = 7 * 24 * 60
STAFF = ("admin",)  # puede corregir o borrar registros de otros
SOLO_VER = ("encargado", "supervisor", "jefe", "superintendente")  # no registran; solo ven (César, 16-dic-2026)


def puede_registrar(user: dict):
    if user["role"] in SOLO_VER:
        raise AppError(403, "Tu usuario solo puede ver (no registra)")


# ---------- catálogo de fallas ----------
async def list_fallas(db, include_inactive: bool = False):
    where = "" if include_inactive else "WHERE active = 1"
    return await db.fetch_all(f"SELECT * FROM paro_fallas {where} ORDER BY categoria, fase, orden, nombre")


def _check_falla_fields(categoria, fase, detalle_tipo):
    if categoria not in CATEGORIAS:
        raise AppError(422, "Categoría inválida")
    if categoria == "operativo" and fase != 0:
        raise AppError(422, "Las fallas operativas no llevan fase")
    if categoria != "operativo" and fase not in (1, 2):
        raise AppError(422, "La fase debe ser 1 o 2")
    if detalle_tipo not in (None, *DETALLES):
        raise AppError(422, "Tipo de detalle inválido")


async def create_falla(db, categoria, fase, nombre, detalle_tipo=None, detalle_requerido=0) -> int:
    nombre = (nombre or "").strip()
    if len(nombre) < 2:
        raise AppError(422, "Escribí el nombre de la falla")
    fase = int(fase or 0)
    _check_falla_fields(categoria, fase, detalle_tipo)
    if await db.fetch_one("SELECT id FROM paro_fallas WHERE categoria = ? AND fase = ? AND nombre = ? COLLATE NOCASE",
                          (categoria, fase, nombre)):
        raise AppError(409, "Esa falla ya existe en esa categoría y fase")
    orden = (await db.fetch_one("SELECT COALESCE(MAX(orden), 0) AS m FROM paro_fallas WHERE categoria = ? AND fase = ? AND nombre <> 'Otra'",
                                (categoria, fase)))["m"] + 10
    return await db.execute(
        "INSERT INTO paro_fallas (categoria, fase, nombre, detalle_tipo, detalle_requerido, orden) VALUES (?,?,?,?,?,?)",
        (categoria, fase, nombre, detalle_tipo, 1 if (detalle_tipo and detalle_requerido) else 0, orden))


async def update_falla(db, fid: int, nombre=None, active=None):
    if not await db.fetch_one("SELECT id FROM paro_fallas WHERE id = ?", (fid,)):
        raise AppError(404, "Falla no encontrada")
    if nombre is not None and len(nombre.strip()) < 2:
        raise AppError(422, "Escribí el nombre de la falla")
    await db.execute("UPDATE paro_fallas SET nombre = COALESCE(?, nombre), active = COALESCE(?, active) WHERE id = ?",
                     (nombre.strip() if nombre else None, active, fid))


# ---------- paros ----------
def _dt(fecha, hora, campo):
    try:
        return datetime.strptime(f"{fecha} {hora}", "%Y-%m-%d %H:%M")
    except (TypeError, ValueError):
        raise AppError(422, f"{campo} inválida") from None


def calc_minutos(fecha_inicio, hora_inicio, fecha_fin, hora_fin):
    """Minutos entre inicio y fin. Si falta el fin, el paro sigue en curso (None)."""
    ini = _dt(fecha_inicio, hora_inicio, "Fecha u hora de inicio")
    ahora = datetime.now(NICARAGUA).replace(tzinfo=None)
    if ini > ahora + timedelta(minutes=15):
        raise AppError(422, "El inicio del paro no puede ser en el futuro")
    if not (fecha_fin or hora_fin):
        return None
    if not hora_fin:
        raise AppError(422, "Falta la hora de fin")
    fin = _dt(fecha_fin or fecha_inicio, hora_fin, "Fecha u hora de fin")
    if fin <= ini:
        raise AppError(422, "La hora de fin tiene que ser después de la de inicio")
    if fin > ahora + timedelta(minutes=15):
        raise AppError(422, "La hora de fin no puede ser en el futuro")
    mins = int((fin - ini).total_seconds() // 60)
    if mins > MAX_MINUTOS:
        raise AppError(422, "El paro dura más de 7 días; revisá las fechas")
    return mins


async def _validate(db, d: dict) -> dict:
    falla = await db.fetch_one("SELECT * FROM paro_fallas WHERE id = ?", (d.get("falla_id"),))
    if not falla:
        raise AppError(422, "Elegí una falla de la lista")
    detalle = (d.get("detalle") or "").strip() or None
    if falla["detalle_tipo"]:
        if detalle and detalle not in DETALLES[falla["detalle_tipo"]]:
            raise AppError(422, "El detalle elegido no es válido")
        if falla["detalle_requerido"] and not detalle:
            raise AppError(422, f"Elegí {'la banda' if falla['detalle_tipo'] == 'banda' else 'el muestreador'}")
    else:
        detalle = None
    comentario = (d.get("comentario") or "").strip() or None
    if falla["nombre"] == "Otra" and not comentario:
        raise AppError(422, "Con \"Otra\" escribí en el comentario qué pasó")
    fecha_fin = d.get("fecha_fin") or None
    hora_fin = d.get("hora_fin") or None
    if hora_fin and not fecha_fin:
        fecha_fin = d.get("fecha_inicio")
    mins = calc_minutos(d.get("fecha_inicio"), d.get("hora_inicio"), fecha_fin, hora_fin)
    return {"falla_id": falla["id"], "categoria": falla["categoria"], "fase": falla["fase"], "falla": falla["nombre"],
            "detalle": detalle, "fecha_inicio": d["fecha_inicio"], "hora_inicio": d["hora_inicio"],
            "fecha_fin": fecha_fin if hora_fin else None, "hora_fin": hora_fin, "minutos": mins,
            "comentario": comentario[:1000] if comentario else None}


async def get_paro(db, client_id: str):
    return await db.fetch_one("SELECT * FROM paros WHERE client_id = ?", (client_id,))


async def create_paro(db, user: dict, data: dict, client_id: str) -> int:
    puede_registrar(user)
    if not client_id:
        raise AppError(422, "Falta el identificador del paro")
    prev = await get_paro(db, client_id)
    if prev:
        return prev["id"]  # ya llegó antes (reenvío sin señal)
    v = await _validate(db, data)
    now = now_iso()
    return await db.execute(
        "INSERT INTO paros (client_id, falla_id, categoria, fase, falla, detalle, fecha_inicio, hora_inicio, fecha_fin, hora_fin, "
        "minutos, comentario, user_id, created_at, updated_at, updated_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (client_id, v["falla_id"], v["categoria"], v["fase"], v["falla"], v["detalle"], v["fecha_inicio"], v["hora_inicio"],
         v["fecha_fin"], v["hora_fin"], v["minutos"], v["comentario"], user["id"], now, now, user["id"]))


async def _own_or_staff(db, user, client_id):
    puede_registrar(user)
    p = await get_paro(db, client_id)
    if not p or p["deleted"]:
        raise AppError(404, "Ese paro no existe o fue borrado")
    if user["role"] not in STAFF and p["user_id"] != user["id"]:
        raise AppError(403, "Solo podés cambiar los paros que registraste vos")
    return p


async def update_paro(db, user: dict, client_id: str, data: dict):
    p = await _own_or_staff(db, user, client_id)
    merged = {k: p[k] for k in ("falla_id", "detalle", "fecha_inicio", "hora_inicio", "fecha_fin", "hora_fin", "comentario")}
    merged.update({k: v for k, v in data.items() if k in merged})
    v = await _validate(db, merged)
    await db.execute(
        "UPDATE paros SET falla_id=?, categoria=?, fase=?, falla=?, detalle=?, fecha_inicio=?, hora_inicio=?, fecha_fin=?, "
        "hora_fin=?, minutos=?, comentario=?, updated_at=?, updated_by=? WHERE id=?",
        (v["falla_id"], v["categoria"], v["fase"], v["falla"], v["detalle"], v["fecha_inicio"], v["hora_inicio"],
         v["fecha_fin"], v["hora_fin"], v["minutos"], v["comentario"], now_iso(), user["id"], p["id"]))


MINUTOS_PARA_BORRAR = 5  # César (16-dic-2026): pasado este tiempo desde que se guardó, el paro ya no se borra


def _minutos_desde(iso: str) -> float:
    creado = datetime.strptime(iso, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
    return (datetime.now(timezone.utc) - creado).total_seconds() / 60


async def delete_paro(db, user: dict, client_id: str):
    p = await _own_or_staff(db, user, client_id)
    if _minutos_desde(p["created_at"]) > MINUTOS_PARA_BORRAR:
        raise AppError(403, f"Un paro solo se puede borrar en los primeros {MINUTOS_PARA_BORRAR} minutos después de registrarlo; si algo está mal, editalo")
    await db.execute("UPDATE paros SET deleted = 1, updated_at = ?, updated_by = ? WHERE id = ?", (now_iso(), user["id"], p["id"]))


async def list_paros(db, desde=None, hasta=None, limit: int = 5000):
    """Paros no borrados. Los que siguen en curso salen siempre."""
    where, params = ["p.deleted = 0"], []
    if desde:
        where.append("(p.fecha_inicio >= ? OR p.hora_fin IS NULL)"); params.append(desde)
    if hasta:
        where.append("p.fecha_inicio <= ?"); params.append(hasta)
    params.append(int(limit))
    rows = await db.fetch_all(
        "SELECT p.id, p.client_id, p.falla_id, p.categoria, p.fase, p.falla, p.detalle, p.fecha_inicio, p.hora_inicio, "
        "p.fecha_fin, p.hora_fin, p.minutos, p.comentario, p.user_id, u.full_name AS usuario, p.created_at, p.updated_at "
        f"FROM paros p JOIN users u ON u.id = p.user_id WHERE {' AND '.join(where)} "
        "ORDER BY p.fecha_inicio DESC, p.hora_inicio DESC, p.id DESC LIMIT ?", params)
    # Fotos de cada paro (solo su identificador; la imagen se pide aparte)
    fotos: dict[str, list] = {}
    if rows:
        f_where = where[:]  # mismos filtros, sobre la tabla de paros
        for r in await db.fetch_all(
                "SELECT f.client_id, f.paro_client_id FROM paro_fotos f JOIN paros p ON p.client_id = f.paro_client_id "
                f"WHERE f.deleted = 0 AND {' AND '.join(f_where)} ORDER BY f.id", params[:-1]):
            fotos.setdefault(r["paro_client_id"], []).append(r["client_id"])
    for r in rows:
        r["fotos"] = fotos.get(r["client_id"], [])
    return rows
