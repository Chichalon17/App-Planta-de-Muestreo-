-- Diciembre 2026, pedido de César:
--  1) Roles "supervisor" y "jefe": solo ven las gráficas de paros y de camiones.
--  2) Camiones procesados por turno (se registran al terminar el turno).
--  3) Fotos de cada paro.

-- 1) Ampliar los roles. SQLite no deja cambiar un CHECK: se rehace la tabla
--    conservando todos los usuarios con su mismo id (los paros los siguen apuntando).
PRAGMA defer_foreign_keys = true;

CREATE TABLE users_nueva (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  full_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','encargado','trabajador','supervisor','jefe')),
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

-- 2) Camiones procesados en cada turno (un registro por fecha y turno)
CREATE TABLE IF NOT EXISTS turnos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id TEXT NOT NULL UNIQUE,
  fecha TEXT NOT NULL,                                  -- AAAA-MM-DD del día en que empezó el turno
  turno TEXT NOT NULL CHECK (turno IN ('dia','noche')),
  camiones INTEGER NOT NULL CHECK (camiones >= 0),
  comentario TEXT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by INTEGER REFERENCES users(id),
  deleted INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_turnos_unico ON turnos(fecha, turno) WHERE deleted = 0;
CREATE INDEX IF NOT EXISTS idx_turnos_fecha ON turnos(fecha);

-- 3) Fotos de los paros (JPEG reducido en el teléfono, guardado como texto base64)
CREATE TABLE IF NOT EXISTS paro_fotos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id TEXT NOT NULL UNIQUE,
  paro_client_id TEXT NOT NULL,
  data TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_fotos_paro ON paro_fotos(paro_client_id);
