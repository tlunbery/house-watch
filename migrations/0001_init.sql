CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE houses (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, address TEXT NOT NULL DEFAULT '',
  owner_name TEXT NOT NULL DEFAULT '', owner_phone TEXT NOT NULL DEFAULT '',
  access_notes TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
  archived INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
CREATE TABLE time_entries (
  id INTEGER PRIMARY KEY, house_id INTEGER NOT NULL REFERENCES houses(id),
  start_at TEXT NOT NULL, end_at TEXT, note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);
CREATE INDEX time_entries_house ON time_entries(house_id, start_at);
CREATE TABLE photos (
  id INTEGER PRIMARY KEY, entry_id INTEGER NOT NULL REFERENCES time_entries(id) ON DELETE CASCADE,
  r2_key TEXT NOT NULL, content_type TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE tasks (
  id INTEGER PRIMARY KEY, house_id INTEGER NOT NULL REFERENCES houses(id),
  title TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '',
  start_date TEXT NOT NULL, time_of_day TEXT NOT NULL DEFAULT '09:00',
  repeat_kind TEXT NOT NULL DEFAULT 'none', repeat_every INTEGER NOT NULL DEFAULT 1,
  repeat_weekdays TEXT NOT NULL DEFAULT '', remind TEXT NOT NULL DEFAULT 'morning',
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
CREATE TABLE occurrences (
  id INTEGER PRIMARY KEY, task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  due_date TEXT NOT NULL, due_at TEXT NOT NULL, remind_at TEXT,
  reminded_at TEXT, done_at TEXT, UNIQUE(task_id, due_date));
CREATE INDEX occurrences_open ON occurrences(done_at, due_at);
CREATE INDEX occurrences_remind ON occurrences(reminded_at, remind_at);
CREATE TABLE push_subscriptions (
  endpoint TEXT PRIMARY KEY, p256dh TEXT NOT NULL, auth TEXT NOT NULL, created_at TEXT NOT NULL);
