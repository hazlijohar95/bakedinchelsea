-- The priority list: people who signed up at a pop-up table to be served first next time. Anyone on it may pre-order
-- in the next pop-up's early window, once. See docs/popups.md, "The priority list".
CREATE TABLE priority_list (
  id TEXT PRIMARY KEY,
  position INTEGER NOT NULL, -- serving order: the number on the sign-up sheet
  name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '', -- normalised (+60...), '' when not given
  email TEXT NOT NULL DEFAULT '',
  email_key TEXT NOT NULL DEFAULT '', -- matched like a pass's email_key, '' when no email
  note TEXT NOT NULL DEFAULT '', -- Marina's note, such as what to check on the paper sheet
  created_at TEXT NOT NULL
);

CREATE INDEX priority_by_phone ON priority_list (phone) WHERE phone <> '';
CREATE INDEX priority_by_email_key ON priority_list (email_key) WHERE email_key <> '';

-- The entry whose early access a pass used. Not a foreign key: the pass keeps the fact that it came in early on the
-- list after the entry is removed, so the passport never counts it as its own early pass.
ALTER TABLE orders ADD COLUMN priority_id TEXT;

CREATE INDEX orders_by_priority ON orders (priority_id) WHERE priority_id IS NOT NULL;
