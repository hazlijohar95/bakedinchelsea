-- Who can order from a pop-up, and how many people a waitlist takes (docs/popups.md, "Who can order", and
-- docs/waitlist.md, "The limit"). Pop-ups and waitlists from before keep working as they did.

-- 1: only people Marina lets in, from `opens_at` until pre-orders close. 0: everyone, from `opens_at`, with early
-- access `early_hours` before it.
ALTER TABLE popups ADD COLUMN invite_only INTEGER NOT NULL DEFAULT 0 CHECK (invite_only IN (0, 1));

-- The waitlist closes itself once this many people have joined. Null: only its closing time does.
ALTER TABLE waitlists ADD COLUMN entry_limit INTEGER CHECK (entry_limit > 0);
