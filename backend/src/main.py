"""Punto de entrada del Worker de Cloudflare (Python Workers + FastAPI + D1)."""
from workers import asgi  # type: ignore

from app.main import create_app

app = create_app()  # db y secreto salen de request.scope["env"] (bindings DB y JWT_SECRET)

Default = asgi.entrypoint(app)
