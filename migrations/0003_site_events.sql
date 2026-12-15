CREATE TABLE IF NOT EXISTS shipsite_events(id TEXT PRIMARY KEY,name TEXT NOT NULL,path TEXT,props TEXT,sid TEXT,created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_events_created ON shipsite_events(created_at);
