-- Diciembre 2026, pedido de César: que a supervisores y jefes les llegue una notificación de cada paro.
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
