CREATE TABLE email_messages (
  id TEXT PRIMARY KEY,
  mail_account_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  provider_message_id TEXT NOT NULL,
  provider_thread_id TEXT,
  sender TEXT,
  recipients TEXT,
  subject TEXT,
  internal_date TEXT,
  snippet TEXT,
  folder TEXT NOT NULL,
  labels TEXT,
  review_status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  UNIQUE(mail_account_id, provider_message_id),
  FOREIGN KEY (mail_account_id) REFERENCES mail_accounts(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE sync_runs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  mail_account_id TEXT NOT NULL,
  range_start TEXT NOT NULL,
  range_end TEXT NOT NULL,
  found_count INTEGER NOT NULL DEFAULT 0,
  stored_count INTEGER NOT NULL DEFAULT 0,
  duplicate_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  error TEXT,
  started_at TEXT NOT NULL,
  completed_at TEXT,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (mail_account_id) REFERENCES mail_accounts(id) ON DELETE CASCADE
);

ALTER TABLE sync_state ADD COLUMN scan_cursor TEXT;

CREATE INDEX idx_email_messages_account ON email_messages(mail_account_id);
CREATE INDEX idx_email_messages_user ON email_messages(user_id);
CREATE INDEX idx_sync_runs_account ON sync_runs(mail_account_id);
