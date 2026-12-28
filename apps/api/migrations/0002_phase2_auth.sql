CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE invites (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  invited_at TEXT NOT NULL,
  accepted_at TEXT
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

ALTER TABLE applications ADD COLUMN user_id TEXT;
ALTER TABLE application_events ADD COLUMN user_id TEXT;
ALTER TABLE reminders ADD COLUMN user_id TEXT;

CREATE INDEX idx_applications_user ON applications(user_id);
CREATE INDEX idx_application_events_user ON application_events(user_id);
CREATE INDEX idx_reminders_user ON reminders(user_id);
CREATE INDEX idx_sessions_user ON sessions(user_id);
