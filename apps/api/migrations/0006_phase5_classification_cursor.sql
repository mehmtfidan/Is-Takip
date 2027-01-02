ALTER TABLE email_messages ADD COLUMN classified_at TEXT;
ALTER TABLE email_messages ADD COLUMN body_application_confirmation INTEGER NOT NULL DEFAULT 0;
