-- App de paros de la planta de muestreo (HEMCO).
-- Base de datos propia en Cloudflare D1 ("paros-hemco"), separada de la del inventario.
-- Usuarios, roles, cargos y cédula con la misma estructura que la app de inventario.

CREATE TABLE IF NOT EXISTS cargos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  active INTEGER NOT NULL DEFAULT 1
);
INSERT OR IGNORE INTO cargos (name) VALUES
  ('Eléctrico C'), ('Eléctrico B'), ('Eléctrico A'), ('Instrumentista'), ('Programador'), ('Supervisor'), ('Jefe');

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  full_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','encargado','trabajador')),
  active INTEGER NOT NULL DEFAULT 1,
  token_version INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  cargo_id INTEGER REFERENCES cargos(id),
  cedula TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_cedula ON users(cedula);

-- Catálogo de fallas: categoría -> fase -> falla. El detalle dice qué hay que elegir
-- (qué banda, qué muestreador...) y si es obligatorio.
CREATE TABLE IF NOT EXISTS paro_fallas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  categoria TEXT NOT NULL CHECK (categoria IN ('electrico','mecanico','operativo')),
  fase INTEGER NOT NULL DEFAULT 0 CHECK (fase IN (0, 1, 2)),  -- 0 = no aplica (operativas)
  nombre TEXT NOT NULL,
  detalle_tipo TEXT CHECK (detalle_tipo IN ('banda','muestreador')),  -- NULL = sin detalle
  detalle_requerido INTEGER NOT NULL DEFAULT 0,
  orden INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  UNIQUE (categoria, fase, nombre)
);

-- Cada paro registrado. client_id lo crea el teléfono, así se puede registrar sin señal.
CREATE TABLE IF NOT EXISTS paros (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id TEXT NOT NULL UNIQUE,
  falla_id INTEGER NOT NULL REFERENCES paro_fallas(id),
  categoria TEXT NOT NULL,
  fase INTEGER NOT NULL DEFAULT 0,
  falla TEXT NOT NULL,                 -- nombre de la falla al momento de registrar
  detalle TEXT,                        -- ej. "Banda 3", "Muestreador 2"
  fecha_inicio TEXT NOT NULL,          -- AAAA-MM-DD (hora de Nicaragua)
  hora_inicio TEXT NOT NULL,           -- HH:MM
  fecha_fin TEXT,                      -- NULL mientras el paro sigue en curso
  hora_fin TEXT,
  minutos INTEGER,                     -- calculado por el servidor
  comentario TEXT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by INTEGER REFERENCES users(id),
  deleted INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_paros_fecha ON paros(fecha_inicio);
CREATE INDEX IF NOT EXISTS idx_paros_user ON paros(user_id);

-- Registro de acciones enviadas desde el teléfono (evita duplicar si se reenvían)
CREATE TABLE IF NOT EXISTS paro_sync_log (
  client_id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  result TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Catálogo inicial, en palabras de César. "Otra" pide explicar en el comentario.
INSERT OR IGNORE INTO paro_fallas (categoria, fase, nombre, detalle_tipo, detalle_requerido, orden) VALUES
  ('electrico', 1, 'Motor de banda en fallo', 'banda', 1, 10),
  ('electrico', 1, 'Motor de muestreador en fallo', 'muestreador', 1, 20),
  ('electrico', 1, 'Motor de la zaranda en fallo', NULL, 0, 30),
  ('electrico', 1, 'Motor de trituradora en fallo', NULL, 0, 40),
  ('electrico', 1, 'Vibroking 4 en las tolvas', NULL, 0, 50),
  ('electrico', 2, 'Resistencia del divisor rotatorio', NULL, 0, 10),
  ('electrico', 2, 'Controladores de temperatura', NULL, 0, 20),
  ('electrico', 2, 'Falla de breaker del divisor empacador', NULL, 0, 30),
  ('mecanico', 1, 'Caja de reducción', 'banda', 1, 10),
  ('mecanico', 1, 'Raspador en mal estado', 'banda', 0, 20),
  ('mecanico', 1, 'Rodo en mal estado', 'banda', 0, 30),
  ('mecanico', 1, 'Banda desentrada', 'banda', 0, 40),
  ('mecanico', 1, 'Cadena de muestreador rota', 'muestreador', 0, 50),
  ('mecanico', 2, 'Rodos de arrastre', NULL, 0, 10),
  ('mecanico', 2, 'Sello', NULL, 0, 20),
  ('mecanico', 2, 'Cuchilla de corte', NULL, 0, 30),
  ('mecanico', 2, 'Resortes de sartenes', NULL, 0, 40),
  ('mecanico', 2, 'Plástico con empalme defectuoso', NULL, 0, 50),
  ('mecanico', 2, 'Cambio de plástico', NULL, 0, 60),
  ('operativo', 0, 'Falta de camiones', NULL, 0, 10),
  ('operativo', 0, 'Falta de volquetes', NULL, 0, 20),
  ('operativo', 0, 'Muestreadores pegados por mucho mineral', 'muestreador', 0, 30),
  ('operativo', 0, 'Error en el etiquetado', NULL, 0, 40),
  ('electrico', 1, 'Otra', NULL, 0, 99),
  ('electrico', 2, 'Otra', NULL, 0, 99),
  ('mecanico', 1, 'Otra', NULL, 0, 99),
  ('mecanico', 2, 'Otra', NULL, 0, 99),
  ('operativo', 0, 'Otra', NULL, 0, 99);
