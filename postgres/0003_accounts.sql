-- Signing in to a customer's account with a code sent to their email. An account is every record with the same email
-- key (worker/db/customers.js), so there is nothing else to store: only codes on their way, and devices signed in.

CREATE TABLE account_codes (
  id_hash TEXT PRIMARY KEY, -- of the secret kept in the browser that asked: the code works only there
  code_hash TEXT NOT NULL, -- of the secret and the code together
  email TEXT NOT NULL, -- where it was sent
  email_key TEXT NOT NULL,
  tries INTEGER NOT NULL DEFAULT 0,
  sent_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);

CREATE TABLE account_sessions (
  id_hash TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  email_key TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX account_codes_by_email ON account_codes (email_key, sent_at);
