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


# ---------- diciembre: roles de solo ver, camiones por turno y fotos ----------
FOTO = "data:image/jpeg;base64," + __import__("base64").b64encode(b"\xff\xd8\xff\xe0" + b"x" * 2000).decode()


async def _sync(client, hh, *actions):
    r = await client.post("/api/sync", headers=hh, json={"actions": [
        {"client_id": str(uuid.uuid4()), "type": t, "payload": p} for t, p in actions]})
    assert r.status_code == 200, r.text
    return r.json()["results"]


async def test_supervisor_y_jefe_solo_ven(client, h, db):
    for u, role in (("sup", "supervisor"), ("jefa", "jefe")):
        r = await client.post("/api/users", headers=h["admin"], json={"username": u, "full_name": u.title(), "password": "clave123", "role": role})
        assert r.status_code == 201, r.text
    hs = await login(client, "sup", "clave123")
    falla = (await client.get("/api/fallas", headers=hs)).json()[0]
    res = await _sync(client, hs, ("paro_create", {"paro_client_id": "p-sup", "falla_id": falla["id"], "detalle": "Banda 1",
                                                   "fecha_inicio": "2026-12-01", "hora_inicio": "08:00", "fecha_fin": "2026-12-01", "hora_fin": "08:30"}),
                      ("turno_create", {"turno_client_id": "t-sup", "fecha": "2026-12-01", "turno": "dia", "camiones": 10}))
    assert [x["status"] for x in res] == ["rejected", "rejected"]
    assert "solo puede ver" in res[0]["message"]
    snap = (await client.get("/api/sync/snapshot", headers=hs)).json()
    assert "turnos" in snap and "paros" in snap


async def test_camiones_por_turno(client, h):
    res = await _sync(client, h["juan"],
                      ("turno_create", {"turno_client_id": "t1", "fecha": "2026-12-10", "turno": "dia", "camiones": 42}),
                      ("turno_create", {"turno_client_id": "t2", "fecha": "2026-12-10", "turno": "dia", "camiones": 5}),
                      ("turno_create", {"turno_client_id": "t3", "fecha": "2026-12-10", "turno": "noche", "camiones": 30}),
                      ("turno_create", {"turno_client_id": "t4", "fecha": "2026-12-10", "turno": "tarde", "camiones": 1}))
    assert [x["status"] for x in res] == ["applied", "rejected", "applied", "rejected"]
    assert "Ya se registraron" in res[1]["message"]
    # Pedro no puede cambiar el de Juan; el encargado sí
    res = await _sync(client, h["pedro"], ("turno_update", {"turno_client_id": "t1", "changes": {"camiones": 1}}))
    assert res[0]["status"] == "rejected"
    res = await _sync(client, h["enc"], ("turno_update", {"turno_client_id": "t1", "changes": {"camiones": 44}}))
    assert res[0]["status"] == "applied"
    ts = (await client.get("/api/turnos?desde=2026-12-01", headers=h["juan"])).json()
    assert sorted((t["turno"], t["camiones"]) for t in ts) == [("dia", 44), ("noche", 30)]
    res = await _sync(client, h["juan"], ("turno_delete", {"turno_client_id": "t3"}))
    assert res[0]["status"] == "applied"
    # Borrado, ya se puede volver a registrar ese turno
    res = await _sync(client, h["juan"], ("turno_create", {"turno_client_id": "t5", "fecha": "2026-12-10", "turno": "noche", "camiones": 31}))
    assert res[0]["status"] == "applied"


async def test_fotos_de_paro(client, h):
    falla = (await client.get("/api/fallas", headers=h["juan"])).json()[0]
    res = await _sync(client, h["juan"],
                      ("paro_create", {"paro_client_id": "p-foto", "falla_id": falla["id"], "detalle": "Banda 2",
                                       "fecha_inicio": "2026-12-10", "hora_inicio": "08:00"}),
                      ("foto_add", {"foto_client_id": "f1", "paro_client_id": "p-foto", "data": FOTO}),
                      ("foto_add", {"foto_client_id": "f2", "paro_client_id": "p-foto", "data": "no-es-imagen"}),
                      ("foto_add", {"foto_client_id": "f3", "paro_client_id": "no-existe", "data": FOTO}))
    assert [x["status"] for x in res] == ["applied", "applied", "rejected", "rejected"]
    paros_ = (await client.get("/api/paros?desde=2026-12-01", headers=h["juan"])).json()
    assert next(p for p in paros_ if p["client_id"] == "p-foto")["fotos"] == ["f1"]
    r = await client.get("/api/fotos/f1", headers=h["pedro"])
    assert r.status_code == 200 and r.json()["data"] == FOTO
    res = await _sync(client, h["pedro"], ("foto_delete", {"foto_client_id": "f1"}))
    assert res[0]["status"] == "rejected"
    res = await _sync(client, h["juan"], ("foto_delete", {"foto_client_id": "f1"}))
    assert res[0]["status"] == "applied"
    assert (await client.get("/api/fotos/f1", headers=h["juan"])).status_code == 404


async def test_notificacion_de_cada_paro(db, seed):
    import json as _json

    import httpx
    import pytest
    http_ece = pytest.importorskip("http_ece")  # solo para descifrar en la prueba
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import ec

    from app import webpush
    from app.main import create_app

    enviados, estado = [], {"status": 201}

    async def sender(url, headers, body):
        enviados.append((url, headers, body))
        return estado["status"]

    app = create_app(db=db, secret="test-secret", push_sender=sender)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="https://paros.example.dev") as c:
        ha = await login(c, "admin", "admin123")
        assert (await c.post("/api/users", headers=ha, json={"username": "sup", "full_name": "Sup", "password": "clave123", "role": "supervisor"})).status_code == 201
        hs, hj = await login(c, "sup", "clave123"), await login(c, "juan", "juan123")
        clave = (await c.get("/api/push/clave", headers=hs)).json()["clave"]
        assert len(webpush.b64u_dec(clave)) == 65
        assert (await c.get("/api/push/clave", headers=hj)).status_code == 403  # trabajador no recibe

        ua = ec.generate_private_key(ec.SECP256R1())
        pub = webpush.b64u(ua.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint))
        auth = b"0123456789abcdef"
        sub = {"endpoint": "https://fcm.googleapis.com/fcm/send/abc123", "p256dh": pub, "auth": webpush.b64u(auth)}
        bad = await c.post("/api/push/suscribir", headers=hs, json={**sub, "endpoint": "https://evil.example.com/x"})
        assert bad.status_code == 422
        assert (await c.post("/api/push/suscribir", headers=hj, json=sub)).status_code == 403
        assert (await c.post("/api/push/suscribir", headers=hs, json=sub)).status_code == 200
        assert (await c.post("/api/push/estado", headers=hs, json={"endpoint": sub["endpoint"]})).json()["activa"] is True

        falla = next(f for f in (await c.get("/api/fallas", headers=hj)).json() if f["detalle_tipo"] == "banda")
        paro = {"paro_client_id": "p-aviso", "falla_id": falla["id"], "detalle": "Banda 3", "fecha_inicio": "2026-12-16", "hora_inicio": "14:05"}
        res = await _sync(c, hj, ("paro_create", paro))
        assert res[0]["status"] == "applied"
        assert len(enviados) == 1
        url, headers, body = enviados[0]
        assert url == sub["endpoint"] and headers["Content-Encoding"] == "aes128gcm"
        assert "aud" in _json.loads(webpush.b64u_dec(headers["Authorization"].split("t=")[1].split(".")[1]))
        msg = _json.loads(http_ece.decrypt(body, private_key=ua, auth_secret=auth, version="aes128gcm"))
        assert msg["title"].startswith("Paro ") and "Banda 3" in msg["body"] and "Juan" in msg["body"] and "en curso" in msg["body"]

        # Reenviar el mismo paro no vuelve a avisar
        await _sync(c, hj, ("paro_create", paro))
        assert len(enviados) == 1
        # Prueba manual
        assert (await c.post("/api/push/probar", headers=hs)).json()["enviadas"] == 1
        # Si el servicio dice que ya no existe (410), se borra la suscripción
        estado["status"] = 410
        await _sync(c, hj, ("paro_create", {**paro, "paro_client_id": "p-aviso-2", "hora_inicio": "15:00"}))
        assert (await c.post("/api/push/estado", headers=hs, json={"endpoint": sub["endpoint"]})).json()["activa"] is False
