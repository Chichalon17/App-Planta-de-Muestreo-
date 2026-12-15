import uuid

from conftest import login


async def falla(client, h, nombre, cat=None):
    rows = (await client.get("/api/fallas", headers=h)).json()
    return next(f for f in rows if f["nombre"] == nombre and (cat is None or f["categoria"] == cat))


def act(t, payload, cid=None):
    return {"client_id": cid or str(uuid.uuid4()), "type": t, "payload": payload}


async def sync(client, h, *actions):
    r = await client.post("/api/sync", headers=h, json={"actions": list(actions)})
    assert r.status_code == 200, r.text
    return r.json()["results"]


async def test_catalogo_inicial(client, h):
    rows = (await client.get("/api/fallas", headers=h["juan"])).json()
    assert len(rows) == 28
    elec1 = [f["nombre"] for f in rows if f["categoria"] == "electrico" and f["fase"] == 1]
    assert "Motor de banda en fallo" in elec1 and "Vibroking 4 en las tolvas" in elec1
    assert all(f["fase"] == 0 for f in rows if f["categoria"] == "operativo")


async def test_login_por_cedula_y_roles(client, h, db):
    from app.services import users as users_svc
    await users_svc.create_user(db, "maria", "María", "maria123", "trabajador", cedula="2811503920003K")
    await login(client, "281-150392-0003K", "maria123")
    assert (await client.get("/api/users", headers=h["juan"])).status_code == 403
    assert (await client.get("/api/users", headers=h["admin"])).status_code == 200


async def test_registrar_paro_calcula_minutos(client, h):
    f = await falla(client, h["juan"], "Motor de banda en fallo")
    pid = str(uuid.uuid4())
    res = await sync(client, h["juan"], act("paro_create", {"paro_client_id": pid, "falla_id": f["id"], "detalle": "Banda 3",
        "fecha_inicio": "2026-12-10", "hora_inicio": "22:40", "hora_fin": "01:10", "fecha_fin": "2026-12-11",
        "comentario": "Se quemó el térmico"}))
    assert res[0]["status"] == "applied", res
    p = (await client.get("/api/paros?desde=2026-12-01", headers=h["admin"])).json()[0]
    assert p["minutos"] == 150 and p["categoria"] == "electrico" and p["fase"] == 1 and p["detalle"] == "Banda 3"
    assert p["usuario"] == "Juan"


async def test_validaciones(client, h):
    f = await falla(client, h["juan"], "Caja de reducción")
    base = {"falla_id": f["id"], "fecha_inicio": "2026-12-10", "hora_inicio": "08:00", "hora_fin": "09:00"}
    res = await sync(client, h["juan"],
                     act("paro_create", base),                                          # falta banda
                     act("paro_create", {**base, "detalle": "Banda 9"}),                # banda inválida
                     act("paro_create", {**base, "detalle": "Banda 2", "hora_fin": "07:00"}),  # fin antes
                     act("paro_create", {**base, "detalle": "Banda 2", "fecha_inicio": "2099-01-01"}))
    assert [r["status"] for r in res] == ["rejected"] * 4
    otra = await falla(client, h["juan"], "Otra", "operativo")
    res = await sync(client, h["juan"], act("paro_create", {"falla_id": otra["id"], "fecha_inicio": "2026-12-10",
                                                             "hora_inicio": "08:00", "hora_fin": "08:30"}))
    assert res[0]["status"] == "rejected" and "comentario" in res[0]["message"]


async def test_en_curso_terminar_editar_borrar_y_permisos(client, h):
    f = await falla(client, h["juan"], "Falta de camiones")
    pid = str(uuid.uuid4())
    await sync(client, h["juan"], act("paro_create", {"paro_client_id": pid, "falla_id": f["id"],
                                                       "fecha_inicio": "2026-12-10", "hora_inicio": "10:00"}))
    p = (await client.get("/api/paros", headers=h["juan"])).json()[0]
    assert p["minutos"] is None and p["hora_fin"] is None
    # otro trabajador no puede tocarlo
    res = await sync(client, h["pedro"], act("paro_update", {"paro_client_id": pid, "changes": {"hora_fin": "11:00"}}))
    assert res[0]["status"] == "rejected"
    # el dueño lo termina
    res = await sync(client, h["juan"], act("paro_update", {"paro_client_id": pid, "changes": {"fecha_fin": "2026-12-10", "hora_fin": "11:05"}}))
    assert res[0]["status"] == "applied", res
    assert (await client.get("/api/paros", headers=h["juan"])).json()[0]["minutos"] == 65
    # el encargado puede borrar
    res = await sync(client, h["enc"], act("paro_delete", {"paro_client_id": pid}))
    assert res[0]["status"] == "applied"
    assert (await client.get("/api/paros", headers=h["juan"])).json() == []


async def test_reenvio_no_duplica(client, h):
    f = await falla(client, h["juan"], "Sello")
    a = act("paro_create", {"paro_client_id": "p-1", "falla_id": f["id"], "fecha_inicio": "2026-12-10",
                            "hora_inicio": "08:00", "hora_fin": "08:20"})
    await sync(client, h["juan"], a)
    res = await sync(client, h["juan"], a, act("paro_create", a["payload"]))  # mismo envío y mismo paro con otra acción
    assert res[0]["status"] == "duplicate" and res[1]["status"] == "applied"
    assert len((await client.get("/api/paros", headers=h["juan"])).json()) == 1


async def test_admin_agrega_y_oculta_fallas(client, h):
    r = await client.post("/api/fallas", headers=h["admin"], json={"categoria": "electrico", "fase": 2, "nombre": "Sensor de nivel"})
    assert r.status_code == 201, r.text
    assert (await client.post("/api/fallas", headers=h["juan"], json={"categoria": "electrico", "fase": 2, "nombre": "X1"})).status_code == 403
    assert (await client.post("/api/fallas", headers=h["admin"], json={"categoria": "operativo", "fase": 1, "nombre": "X2"})).status_code == 422
    fid = r.json()["id"]
    await client.patch(f"/api/fallas/{fid}", headers=h["admin"], json={"active": 0})
    assert all(f["id"] != fid for f in (await client.get("/api/fallas", headers=h["juan"])).json())


async def test_snapshot(client, h):
    s = (await client.get("/api/sync/snapshot", headers=h["juan"])).json()
    assert {"fallas", "cargos", "paros", "desde"} <= set(s)
    assert len(s["cargos"]) == 7
