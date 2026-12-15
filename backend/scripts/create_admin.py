"""Imprime el SQL para crear el primer administrador.
Uso: python scripts/create_admin.py usuario "Nombre Completo" contraseña > admin.sql
     npx wrangler d1 execute paros-hemco --remote --file admin.sql
"""
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from app.security import hash_password_sync as hash_password  # noqa: E402

user, name, pw = sys.argv[1:4]
if len(pw) < 6:
    sys.exit("La contraseña debe tener al menos 6 caracteres")
now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
esc = lambda s: s.replace("'", "''")
print(f"INSERT INTO users (username, full_name, password_hash, role, created_at) VALUES "
      f"('{esc(user)}', '{esc(name)}', '{hash_password(pw)}', 'admin', '{now}');")
