-- The waitlist: people who ask to be invited to the next pop-up, with their answers. Marina reads them, ranks them
-- and invites the ones she picks; an invitation is a priority-list place for that one pop-up, so the pop-up's guarded
-- checkout gives invitees the early window with no second purchase path. See docs/waitlist.md.

-- One waitlist per drop. Open and closed follow from the clock; only Marina's choices are stored.
CREATE TABLE waitlists (
  id TEXT PRIMARY KEY, -- "waitlist-01"
  title TEXT NOT NULL, -- what the page calls the drop: "Pop-up №2"
  opens_at TEXT NOT NULL, -- ISO instants with the Malaysia offset
  closes_at TEXT NOT NULL,
  popup_id TEXT REFERENCES popups (id) ON DELETE SET NULL, -- the pop-up invitations are for, once she has made it
  flavours TEXT NOT NULL DEFAULT '[]', -- JSON [name]: the choices for "what would you come for"; [] offers the menu
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- One row per person per waitlist. Answers are stored as codes from worker/domain/waitlist.js, so the words on the
-- page can change without rewriting the data.
CREATE TABLE waitlist_entries (
  id TEXT PRIMARY KEY,
  waitlist_id TEXT NOT NULL REFERENCES waitlists (id) ON DELETE CASCADE,
  code TEXT NOT NULL UNIQUE, -- in their share link, /waitlist?ref=CODE. Public: it opens nothing.
  access_key TEXT NOT NULL, -- secret in their confirm and invitation links
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  email_key TEXT NOT NULL, -- matched like a pass's email_key: one signup per person per waitlist
  phone TEXT NOT NULL, -- normalised, +60...
  been TEXT NOT NULL CHECK (been IN ('popup', 'cake', 'both', 'new')),
  flavours TEXT NOT NULL DEFAULT '[]', -- JSON [name], as offered when they joined
  slices INTEGER NOT NULL CHECK (slices BETWEEN 1 AND 4), -- 4 means "4 or more"
  why TEXT NOT NULL DEFAULT '', -- their answer to "why should we save you a slice?"
  source TEXT NOT NULL DEFAULT '', -- how they found us, a code or ''
  updates INTEGER NOT NULL DEFAULT 0 CHECK (updates IN (0, 1)), -- agreed to hear about future pop-ups
  referred_by TEXT, -- the entry whose share link brought them, same waitlist
  landing TEXT NOT NULL DEFAULT '', -- utm source / medium / campaign of the link they arrived by
  client_key TEXT, -- hashed network, to spot one network signing up many people
  confirmed_at TEXT, -- they opened the link in the confirmation email
  pick INTEGER NOT NULL DEFAULT 0 CHECK (pick IN (-1, 0, 1)), -- Marina: 1 shortlisted, -1 not this time
  note TEXT NOT NULL DEFAULT '', -- Marina's note, never shown to them
  declined_at TEXT, -- Marina sent "not this time"; the cron emails it
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (waitlist_id, email_key)
);

CREATE INDEX waitlist_entries_by_list ON waitlist_entries (waitlist_id, created_at);
CREATE INDEX waitlist_entries_by_phone ON waitlist_entries (phone);
CREATE INDEX waitlist_entries_by_referrer ON waitlist_entries (referred_by) WHERE referred_by IS NOT NULL;

-- An invitation is a priority-list place that only counts at one pop-up. A hand-written entry keeps popup_id null and
-- counts at the next pop-up, as before.
ALTER TABLE priority_list ADD COLUMN popup_id TEXT;
ALTER TABLE priority_list ADD COLUMN waitlist_entry_id TEXT;

CREATE UNIQUE INDEX priority_by_waitlist_entry ON priority_list (waitlist_entry_id) WHERE waitlist_entry_id IS NOT NULL;
CREATE INDEX orders_by_phone ON orders (phone) WHERE kind = 'popup';

-- The second pop-up's waitlist: open from Christmas Day until the end of 7 January, Malaysia time.
INSERT INTO waitlists (id, title, opens_at, closes_at, created_at, updated_at)
VALUES ('waitlist-01', 'Pop-up №2', '2026-12-25T00:00:00+08:00', '2027-01-07T23:59:00+08:00',
  '2026-12-19T00:00:00+08:00', '2026-12-19T00:00:00+08:00');
