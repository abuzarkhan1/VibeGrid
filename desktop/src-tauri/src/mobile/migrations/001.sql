CREATE TABLE host (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  host_id TEXT NOT NULL,
  secret BLOB NOT NULL,
  origin TEXT,
  port INTEGER NOT NULL DEFAULT 8443,
  enabled INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE devices (
  id TEXT PRIMARY KEY,
  key TEXT NOT NULL,
  label TEXT NOT NULL,
  created INTEGER NOT NULL,
  seen INTEGER NOT NULL,
  revoked INTEGER,
  grant_version INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE grants (
  device TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  project TEXT NOT NULL,
  capability TEXT NOT NULL,
  UNIQUE (device, project, capability)
);
CREATE TABLE receipts (
  device TEXT NOT NULL,
  action TEXT NOT NULL,
  payload_digest TEXT NOT NULL,
  state TEXT NOT NULL,
  result_ids TEXT NOT NULL,
  project TEXT NOT NULL,
  expires INTEGER NOT NULL,
  UNIQUE (device, action)
);
CREATE INDEX receipts_expires ON receipts (expires);
CREATE TABLE audit (
  time INTEGER NOT NULL,
  device TEXT NOT NULL,
  project TEXT NOT NULL,
  operation TEXT NOT NULL,
  result TEXT NOT NULL
);
CREATE INDEX audit_time ON audit (time);
