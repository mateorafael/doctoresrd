-- DoctoresRD own e-CFs (subscription payments). D1 database drd-ecf / drd-ecf-demo. Applied idempotently at runtime too.
CREATE TABLE IF NOT EXISTS ecf_docs (
  id TEXT PRIMARY KEY,
  payment_id TEXT NOT NULL UNIQUE,
  owner_type TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  environment TEXT NOT NULL,            -- testecf | certecf | ecf | demo
  simulated INTEGER NOT NULL DEFAULT 0, -- 1 = simulated HandyPay confirmation (admin test path)
  ecf_type TEXT NOT NULL,               -- 31 | 32
  encf TEXT NOT NULL UNIQUE,
  emisor_rnc TEXT NOT NULL,
  emisor_name TEXT NOT NULL,
  buyer_tax_id TEXT,
  buyer_name TEXT,
  buyer_email TEXT,
  description TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1,
  currency TEXT NOT NULL,               -- USD (charged)
  rate REAL NOT NULL,                   -- USD→DOP used
  orig_net_cents INTEGER NOT NULL,
  orig_itbis_cents INTEGER NOT NULL,
  orig_total_cents INTEGER NOT NULL,
  net_cents INTEGER NOT NULL,           -- DOP
  itbis_cents INTEGER NOT NULL,         -- DOP
  total_cents INTEGER NOT NULL,         -- DOP
  period_start TEXT, period_end TEXT,
  issued_at TEXT NOT NULL,
  signed_at TEXT,
  security_code TEXT,
  qr_url TEXT,
  signed_xml TEXT,
  signed_rfce_xml TEXT,
  status TEXT NOT NULL,                 -- en_cola | firmado | enviado | aceptado | aceptado_condicional | rechazado
  track_id TEXT,
  dgii_message TEXT,
  last_error TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER NOT NULL DEFAULT 0,
  lease_token TEXT,
  lease_until INTEGER NOT NULL DEFAULT 0,
  pdf_key TEXT,
  pdf_bytes INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ecf_docs_owner ON ecf_docs (owner_type, owner_id, issued_at);
CREATE INDEX IF NOT EXISTS ecf_docs_issued ON ecf_docs (issued_at);
CREATE INDEX IF NOT EXISTS ecf_docs_due ON ecf_docs (status, next_attempt_at);
CREATE TABLE IF NOT EXISTS ecf_sequences (
  environment TEXT NOT NULL,
  ecf_type TEXT NOT NULL,
  next INTEGER NOT NULL,
  PRIMARY KEY (environment, ecf_type)
);
