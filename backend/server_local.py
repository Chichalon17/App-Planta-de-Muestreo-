"""Servidor de respaldo sin Cloudflare: FastAPI + SQLite en un archivo.
Uso: pip install fastapi uvicorn && JWT_SECRET=algo-largo python server_local.py
"""
import asyncio
import os
import sys
from pathlib import Path

import uvicorn

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE / "src"))
from app.db import SqliteDatabase  # noqa: E402
from app.main import create_app  # noqa: E402

path = os.environ.get("DB_PATH", str(HERE / "paros.db"))
nueva = not Path(path).exists()
db = SqliteDatabase(path)
if nueva:
    for f in sorted((HERE / "migrations").glob("*.sql")):
        asyncio.run(db.apply_schema(f.read_text(encoding="utf-8")))
app = create_app(db=db, secret=os.environ.get("JWT_SECRET", "cambiar-este-secreto"))

if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=int(os.environ.get("PORT", 8000)))
