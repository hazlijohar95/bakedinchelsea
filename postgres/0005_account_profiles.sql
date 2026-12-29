-- What a customer has saved in their account: the details that fill in their next order, and whether they want to hear
-- about pop-ups. An account needs no row here. Without one its details are those of its latest order or signup.

CREATE TABLE account_profiles (
  email_key TEXT PRIMARY KEY,
  email TEXT NOT NULL, -- the mailbox they signed in with
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  updates INTEGER NOT NULL DEFAULT 0 CHECK (updates IN (0, 1)), -- agreed to hear about future pop-ups
  updated_at TEXT NOT NULL
);
