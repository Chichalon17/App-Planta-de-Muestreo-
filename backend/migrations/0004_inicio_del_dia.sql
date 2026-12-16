-- César (16-dic-2026): registrar a qué hora inicia a operar la planta cada día y avisar por WhatsApp.
-- Solo agrega una tabla nueva; no toca las existentes.
CREATE TABLE IF NOT EXISTS inicios_dia (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id TEXT NOT NULL UNIQUE,
  fecha TEXT NOT NULL,
  hora TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by INTEGER,
  deleted INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_inicios_dia_fecha ON inicios_dia(fecha) WHERE deleted = 0;
