-- Instance branding/preferences and short-lived device enrollment invites.
-- Existing deployments with an owner row skip first-run setup; missing settings fall back to defaults.

CREATE TABLE instance_settings (
  id TEXT PRIMARY KEY,
  app_name TEXT NOT NULL,
  date_format TEXT NOT NULL DEFAULT 'iso',
  theme TEXT NOT NULL DEFAULT 'system',
  public_notes_enabled INTEGER NOT NULL DEFAULT 1,
  default_collection_name TEXT NOT NULL DEFAULT 'Notes',
  updated_at INTEGER NOT NULL
);

CREATE TABLE device_enrollments (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  wrapped_master_key TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  revoked_at INTEGER
);

CREATE INDEX idx_device_enrollments_expires ON device_enrollments(expires_at);
