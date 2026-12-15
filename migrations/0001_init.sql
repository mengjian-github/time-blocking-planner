-- Time Blocking Planner: the site's own tables (contact inbox, events,
-- sign-in sessions, device sync, calendar links, rate limiting).

CREATE TABLE IF NOT EXISTS shipsite_contact_messages (
  id TEXT PRIMARY KEY,
  path TEXT,
  payload TEXT,
  created_at TEXT
);

CREATE TABLE IF NOT EXISTS shipsite_events (
  id TEXT PRIMARY KEY,
  name TEXT,
  path TEXT,
  props TEXT,
  sid TEXT,
  created_at TEXT
);

CREATE TABLE IF NOT EXISTS shipsite_users (
  sub TEXT PRIMARY KEY,
  email TEXT,
  plan TEXT DEFAULT 'free',
  plan_status TEXT DEFAULT 'active',
  plan_period_end TEXT,
  created_at TEXT
);

CREATE TABLE IF NOT EXISTS shipsite_sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT,
  user_sub TEXT,
  user_email TEXT,
  expires_at TEXT
);

CREATE TABLE IF NOT EXISTS shipsite_devices (
  id TEXT PRIMARY KEY,
  user_sub TEXT,
  name TEXT,
  last_seen TEXT,
  created_at TEXT
);

CREATE TABLE IF NOT EXISTS shipsite_snapshots (
  user_sub TEXT,
  device_id TEXT,
  snapshot_id TEXT,
  rev INTEGER,
  r2_key TEXT,
  data_hash TEXT,
  created_at TEXT,
  PRIMARY KEY (user_sub, snapshot_id)
);

CREATE TABLE IF NOT EXISTS shipsite_calendar_connections (
  id TEXT PRIMARY KEY,
  user_sub TEXT,
  provider TEXT,
  calendar_id TEXT,
  status TEXT,
  created_at TEXT
);

CREATE TABLE IF NOT EXISTS shipsite_oauth_states (
  state TEXT PRIMARY KEY,
  return_to TEXT,
  created_at TEXT
);

CREATE TABLE IF NOT EXISTS shipsite_rate_limits (
  ip TEXT,
  route TEXT,
  window_start TEXT,
  count INTEGER,
  PRIMARY KEY (ip, route, window_start)
);

CREATE INDEX IF NOT EXISTS idx_sessions_token ON shipsite_sessions (token_hash);
CREATE INDEX IF NOT EXISTS idx_events_created ON shipsite_events (created_at);
