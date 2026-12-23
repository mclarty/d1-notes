-- D1 Notes schema. Private note bodies are stored only as ciphertext.

CREATE TABLE owner (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  webauthn_user_id TEXT NOT NULL,
  master_public_key TEXT NOT NULL,
  recovery_wrapped_private_key TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE passkeys (
  id TEXT PRIMARY KEY,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL DEFAULT 0,
  device_type TEXT,
  backed_up INTEGER NOT NULL DEFAULT 0,
  transports TEXT,
  name TEXT,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER
);

CREATE TABLE webauthn_challenges (
  id TEXT PRIMARY KEY,
  challenge TEXT NOT NULL,
  purpose TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);

CREATE TABLE collections (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  public_enabled INTEGER NOT NULL DEFAULT 0,
  wrapped_dek TEXT NOT NULL,
  public_key TEXT NOT NULL,
  wrapped_private_key TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE notes (
  id TEXT PRIMARY KEY,
  collection_id TEXT NOT NULL,
  ciphertext TEXT NOT NULL,
  iv TEXT NOT NULL,
  envelope TEXT NOT NULL,
  short_slug TEXT UNIQUE,
  is_public INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (collection_id) REFERENCES collections(id)
);

CREATE TABLE attachments (
  id TEXT PRIMARY KEY,
  note_id TEXT,
  collection_id TEXT NOT NULL,
  r2_key TEXT NOT NULL,
  filename_ciphertext TEXT NOT NULL,
  filename_iv TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  iv TEXT NOT NULL,
  envelope TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (collection_id) REFERENCES collections(id)
);

CREATE TABLE public_notes (
  note_id TEXT PRIMARY KEY,
  collection_id TEXT NOT NULL,
  short_slug TEXT NOT NULL,
  title TEXT NOT NULL,
  markdown TEXT NOT NULL,
  html TEXT NOT NULL,
  excerpt TEXT NOT NULL DEFAULT '',
  published_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (note_id) REFERENCES notes(id),
  FOREIGN KEY (collection_id) REFERENCES collections(id)
);

CREATE UNIQUE INDEX idx_public_notes_slug ON public_notes(short_slug);
CREATE INDEX idx_public_notes_collection ON public_notes(collection_id, published_at DESC);
CREATE INDEX idx_notes_collection ON notes(collection_id, updated_at DESC);

CREATE TABLE public_attachments (
  id TEXT PRIMARY KEY,
  note_id TEXT NOT NULL,
  r2_key TEXT NOT NULL,
  filename TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  FOREIGN KEY (note_id) REFERENCES notes(id)
);

CREATE TABLE api_tokens (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  scopes TEXT NOT NULL,
  collection_ids TEXT,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  revoked_at INTEGER
);

CREATE TABLE prf_wraps (
  credential_id TEXT PRIMARY KEY,
  wrapped_private_key TEXT NOT NULL,
  salt TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE pending_shares (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  payload TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX idx_sessions_token ON sessions(token_hash);
CREATE INDEX idx_challenges_expires ON webauthn_challenges(expires_at);
CREATE INDEX idx_tokens_hash ON api_tokens(token_hash);
