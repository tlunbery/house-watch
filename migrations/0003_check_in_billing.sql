-- Check-ins are time_entries with a price; payments and expenses are per house.
ALTER TABLE time_entries ADD COLUMN amount_cents INTEGER NOT NULL DEFAULT 0;

CREATE TABLE payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  house_id INTEGER NOT NULL REFERENCES houses(id),
  amount_cents INTEGER NOT NULL,
  paid_at TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX payments_house ON payments(house_id);

CREATE TABLE expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  house_id INTEGER NOT NULL REFERENCES houses(id),
  description TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  spent_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX expenses_house ON expenses(house_id);
