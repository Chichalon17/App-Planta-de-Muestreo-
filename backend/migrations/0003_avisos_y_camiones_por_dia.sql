-- Diciembre 2026, pedidos de César:
--  1) Que a supervisores y jefes les llegue una notificación de cada paro.
--  2) Camiones procesados por día (no por turno).
-- Solo agrega tablas nuevas; no toca las que ya existen.

-- Ajustes internos del servidor (por ejemplo la llave con que firma las notificaciones)
CREATE TABLE IF NOT EXISTS ajustes (
  clave TEXT PRIMARY KEY,
  valor TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Teléfonos o navegadores donde cada usuario activó las notificaciones
CREATE TABLE IF NOT EXISTS push_suscripciones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  dispositivo TEXT,
  created_at TEXT NOT NULL,
  ultimo_ok TEXT,
  fallos INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_push_user ON push_suscripciones(user_id);

-- Camiones procesados por día (César, 16-dic: se cuentan por día, no por turno).
-- Un registro por fecha con la hora en que paró la planta. Reemplaza a la tabla "turnos",
-- que queda vacía y sin uso (no se borra).
CREATE TABLE IF NOT EXISTS camiones_dia (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id TEXT NOT NULL UNIQUE,
  fecha TEXT NOT NULL,
  hora_paro TEXT NOT NULL,
  camiones INTEGER NOT NULL CHECK (camiones >= 0),
  comentario TEXT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by INTEGER REFERENCES users(id),
  deleted INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_camiones_dia_fecha ON camiones_dia(fecha) WHERE deleted = 0;
