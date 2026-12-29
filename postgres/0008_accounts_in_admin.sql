-- Whose a record is: the person key accounts and the admin's customers are matched on. It reads an address as emailKey()
-- in worker/domain/popup.js does, and a test holds the two together. Null once retention has blanked the address.
CREATE FUNCTION person_key(address TEXT) RETURNS TEXT LANGUAGE sql IMMUTABLE
  RETURN CASE
    WHEN trim(address) = '' THEN NULL
    WHEN split_part(lower(trim(address)), '@', 2) IN ('gmail.com', 'googlemail.com')
      THEN replace(split_part(split_part(lower(trim(address)), '@', 1), '+', 1), '.', '') || '@gmail.com'
    ELSE split_part(split_part(lower(trim(address)), '@', 1), '+', 1) || '@' || split_part(lower(trim(address)), '@', 2)
  END;

-- Orders and custom requests keep the key beside the address. The database writes it, so no insert can leave it out or
-- get it wrong, and a person's records are found by index rather than by working the key out for every row.
CREATE FUNCTION set_email_key() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.email_key := person_key(NEW.email);
  RETURN NEW;
END;
$$;

ALTER TABLE custom_requests ADD COLUMN email_key TEXT;
UPDATE custom_requests SET email_key = person_key(email);
UPDATE orders SET email_key = person_key(email) WHERE email_key IS DISTINCT FROM person_key(email);
CREATE INDEX custom_requests_by_email_key ON custom_requests (email_key) WHERE email_key IS NOT NULL;

CREATE TRIGGER orders_email_key BEFORE INSERT OR UPDATE OF email, email_key ON orders
  FOR EACH ROW EXECUTE FUNCTION set_email_key();
CREATE TRIGGER custom_requests_email_key BEFORE INSERT OR UPDATE OF email, email_key ON custom_requests
  FOR EACH ROW EXECUTE FUNCTION set_email_key();

-- Accounts that have been signed in to. Everyone with a record has an account; a row here means they have opened it.
CREATE TABLE accounts (
  email_key TEXT PRIMARY KEY,
  id TEXT NOT NULL UNIQUE DEFAULT gen_random_uuid()::text, -- their page's address in the admin, so no email is in a link
  email TEXT NOT NULL, -- the mailbox they signed in with
  created_at TEXT NOT NULL, -- first signed in
  seen_at TEXT NOT NULL -- last visit while signed in, to within a day
);

-- Everyone who signed in before this table, from what they left: a device's sign-in ends 180 days after its last visit
-- (SESSION_TTL_MS), and only someone signed in could save details or a date. The dates are the nearest known.
INSERT INTO accounts (email_key, email, created_at, seen_at)
SELECT email_key, (array_agg(email ORDER BY at DESC))[1], MIN(at), MAX(at) FROM (
  SELECT email_key, email, to_char((instant(expires_at) - INTERVAL '180 days') AT TIME ZONE 'UTC',
    'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS at FROM account_sessions
  UNION ALL SELECT email_key, email, used_at FROM account_codes WHERE used_at IS NOT NULL
  UNION ALL SELECT email_key, email, updated_at FROM account_profiles
  UNION ALL SELECT email_key, email, created_at FROM occasions
) AS signs GROUP BY email_key;

-- Who saved these details last: 'customer', or the admin who put them right.
ALTER TABLE account_profiles ADD COLUMN updated_by TEXT NOT NULL DEFAULT 'customer';
