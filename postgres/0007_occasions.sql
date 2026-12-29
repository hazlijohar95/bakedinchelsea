-- Days that come round every year, which a customer asked to be reminded of in time to order a cake
-- (docs/accounts.md). No year is kept, so nobody's age is.

CREATE TABLE occasions (
  id TEXT PRIMARY KEY, -- a secret: the link in a reminder removes the day without signing in
  email_key TEXT NOT NULL, -- whose: the person key accounts use
  email TEXT NOT NULL, -- the mailbox they signed in with, which the reminder goes to
  label TEXT NOT NULL, -- "Mum's birthday"
  month INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
  day INTEGER NOT NULL CHECK (day BETWEEN 1 AND 31),
  own INTEGER NOT NULL DEFAULT 0 CHECK (own IN (0, 1)), -- the customer's own birthday
  created_at TEXT NOT NULL
);
CREATE INDEX occasions_person ON occasions (email_key);
CREATE UNIQUE INDEX occasions_own ON occasions (email_key) WHERE own = 1;
