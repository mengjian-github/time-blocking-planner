CREATE TABLE IF NOT EXISTS sync_devices(user_id TEXT NOT NULL,id TEXT NOT NULL,name TEXT NOT NULL,public_key TEXT NOT NULL,wrapped_data_key TEXT,created_at TEXT NOT NULL,last_seen_at TEXT,PRIMARY KEY(user_id,id));
CREATE TABLE IF NOT EXISTS sync_snapshots(user_id TEXT NOT NULL,snapshot_id TEXT NOT NULL,r2_key TEXT UNIQUE NOT NULL,version INTEGER NOT NULL,bytes INTEGER NOT NULL,body_hash TEXT NOT NULL,created_at TEXT NOT NULL,expires_at TEXT,PRIMARY KEY(user_id,snapshot_id));
CREATE INDEX IF NOT EXISTS snapshots_history ON sync_snapshots(user_id,created_at);
CREATE INDEX IF NOT EXISTS snapshots_expiry ON sync_snapshots(expires_at);
CREATE TABLE IF NOT EXISTS sync_current(user_id TEXT PRIMARY KEY,snapshot_id TEXT NOT NULL,version INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS calendar_connections(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,provider TEXT NOT NULL,provider_account_id TEXT NOT NULL,refresh_token TEXT NOT NULL,scope TEXT NOT NULL,status TEXT NOT NULL,last_synced_at TEXT,created_at TEXT NOT NULL,UNIQUE(user_id,provider,provider_account_id));
CREATE INDEX IF NOT EXISTS calendar_user ON calendar_connections(user_id,status);
