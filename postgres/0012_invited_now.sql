-- Inviting someone from the waitlist to pre-order now, without waiting for early access (docs/waitlist.md, "How an
-- invitation works").

-- When Marina let this invitation in. Null: it waits for early access to open, like everyone else's.
ALTER TABLE priority_list ADD COLUMN opened_at TEXT;
