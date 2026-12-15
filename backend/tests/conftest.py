from pathlib import Path

import httpx
import pytest

from app.db import SqliteDatabase
from app.main import create_app
from app.services import users as users_svc

MIG = Path(__file__).resolve().parents[1] / "migrations"


@pytest.fixture
async def db():
    d = SqliteDatabase()
    for f in sorted(MIG.glob("*.sql")):
        await d.apply_schema(f.read_text(encoding="utf-8"))
    return d


@pytest.fixture
async def client(db):
    app = create_app(db=db, secret="test-secret")
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as c:
        yield c


@pytest.fixture
async def seed(db):
    ids = {}
    for u, name, pw, role in [("admin", "Admin", "admin123", "admin"), ("enc", "Encargado", "enc123", "encargado"),
                              ("juan", "Juan", "juan123", "trabajador"), ("pedro", "Pedro", "pedro123", "trabajador")]:
        ids[u] = await users_svc.create_user(db, u, name, pw, role)
    return ids


async def login(client, u, pw):
    r = await client.post("/api/auth/login", json={"username": u, "password": pw})
    assert r.status_code == 200, r.text
    return {"Authorization": "Bearer " + r.json()["token"]}


@pytest.fixture
async def h(client, seed):
    return {"admin": await login(client, "admin", "admin123"), "enc": await login(client, "enc", "enc123"),
            "juan": await login(client, "juan", "juan123"), "pedro": await login(client, "pedro", "pedro123")}
