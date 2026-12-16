-- Retry bookkeeping for reminders whose delivery failed.
ALTER TABLE occurrences ADD COLUMN remind_attempts INTEGER NOT NULL DEFAULT 0;

-- Failed sign-in attempts, for lockout.
CREATE TABLE login_failures (id INTEGER PRIMARY KEY, at TEXT NOT NULL);
CREATE INDEX login_failures_at ON login_failures(at);

-- Photo ids must never be reused: phones cache /api/photos/:id for a year.
CREATE TABLE photos_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT, entry_id INTEGER NOT NULL REFERENCES time_entries(id) ON DELETE CASCADE,
  r2_key TEXT NOT NULL, content_type TEXT NOT NULL, created_at TEXT NOT NULL);
INSERT INTO photos_new (id, entry_id, r2_key, content_type, created_at) SELECT id, entry_id, r2_key, content_type, created_at FROM photos;
DROP TABLE photos;
ALTER TABLE photos_new RENAME TO photos;
