ALTER TABLE email_messages ADD COLUMN message_type TEXT;
ALTER TABLE email_messages ADD COLUMN confidence INTEGER;
ALTER TABLE email_messages ADD COLUMN suggested_status TEXT;
ALTER TABLE email_messages ADD COLUMN evidence TEXT;
ALTER TABLE email_messages ADD COLUMN company TEXT;
ALTER TABLE email_messages ADD COLUMN role TEXT;
ALTER TABLE email_messages ADD COLUMN application_id TEXT;
