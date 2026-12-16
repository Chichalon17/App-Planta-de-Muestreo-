-- César (16-dic-2026): nuevo rol "superintendente", con los mismos permisos que jefe
-- (ve el historial de paros y las gráficas, exporta, recibe avisos; no registra).
-- SQLite no deja cambiar un CHECK: se rehace la tabla de usuarios igual que en 0002,
-- conservando todos los usuarios con su mismo id, clave y datos.
PRAGMA defer_foreign_keys = true;

CREATE TABLE users_nueva (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  full_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','encargado','trabajador','supervisor','jefe','superintendente')),
  active INTEGER NOT NULL DEFAULT 1,
  token_version INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  cargo_id INTEGER REFERENCES cargos(id),
  cedula TEXT
);
INSERT INTO users_nueva (id, username, full_name, password_hash, role, active, token_version, created_at, cargo_id, cedula)
  SELECT id, username, full_name, password_hash, role, active, token_version, created_at, cargo_id, cedula FROM users;
DROP TABLE users;
ALTER TABLE users_nueva RENAME TO users;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_cedula ON users(cedula);

PRAGMA defer_foreign_keys = false;
