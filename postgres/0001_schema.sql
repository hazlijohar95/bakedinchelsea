-- Moments and dates are ISO text, as the Worker writes and compares them. Some carry the Malaysia offset and some end in
-- Z, so queries compare those through instant().
CREATE FUNCTION instant(moment TEXT) RETURNS TIMESTAMPTZ LANGUAGE sql STABLE
  RETURN NULLIF(moment, '')::TIMESTAMPTZ;

CREATE TABLE products (
  slug TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  tagline TEXT NOT NULL,
  description TEXT NOT NULL,
  collection TEXT NOT NULL CHECK (collection IN ('chocolate', 'fruit', 'caramel')),
  images TEXT NOT NULL, -- JSON array of asset stems, cover first
  inside TEXT NOT NULL,
  allergens TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE product_prices (
  slug TEXT NOT NULL REFERENCES products (slug) ON DELETE CASCADE,
  size TEXT NOT NULL CHECK (size IN ('8in', '9in')),
  price_sen INTEGER NOT NULL CHECK (price_sen > 0),
  PRIMARY KEY (slug, size)
);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Capacity for one collection day, overriding the weekly default. 0 closes the day.
CREATE TABLE day_overrides (
  date TEXT PRIMARY KEY,
  capacity INTEGER CHECK (capacity >= 0),
  note TEXT NOT NULL DEFAULT ''
);

-- Only Marina's decisions are stored: draft, published or cancelled. Open, sold out, closed, live and done follow from
-- the clock and the stock. See docs/popups.md.
CREATE TABLE popups (
  id TEXT PRIMARY KEY, -- also the page address: /popups/<id>
  status TEXT NOT NULL CHECK (status IN ('draft', 'published', 'cancelled')),
  title TEXT NOT NULL,
  venue TEXT NOT NULL,
  area TEXT NOT NULL,
  maps_query TEXT NOT NULL DEFAULT '',
  starts_at TEXT NOT NULL, -- ISO instants with the Malaysia offset
  ends_at TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '[]', -- JSON [{ icon, text }]
  partners TEXT NOT NULL DEFAULT '[]', -- JSON [{ icon, label, handle, url }]
  cover TEXT NOT NULL DEFAULT '',
  price_sen INTEGER NOT NULL CHECK (price_sen > 0),
  per_person_max INTEGER NOT NULL CHECK (per_person_max > 0),
  walkin_reserve INTEGER NOT NULL DEFAULT 0 CHECK (walkin_reserve >= 0),
  opens_at TEXT, -- null: pre-orders open when published
  cutoff_at TEXT, -- null: pre-orders close at the start
  early_hours INTEGER NOT NULL DEFAULT 24 CHECK (early_hours >= 0),
  window_minutes INTEGER NOT NULL DEFAULT 0 CHECK (window_minutes IN (0, 15, 20)),
  window_capacity INTEGER NOT NULL DEFAULT 0 CHECK (window_capacity >= 0),
  published_at TEXT,
  cancelled_at TEXT,
  changed_at TEXT, -- when the time or place last changed after passes were sold
  revision INTEGER NOT NULL DEFAULT 0, -- bumped with changed_at, so each change sends its own notice
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  save_token TEXT -- random per save; the flavour rows in the same batch are written only if the save's checks passed
);

-- Slices cut of each flavour. A pass's order lines name the flavour by slug.
CREATE TABLE popup_flavours (
  popup_id TEXT NOT NULL REFERENCES popups (id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  stock INTEGER NOT NULL CHECK (stock >= 0),
  sort INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (popup_id, slug)
);

CREATE TABLE custom_requests (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('new', 'quoted', 'declined')),
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT NOT NULL,
  wanted_date TEXT NOT NULL,
  servings TEXT NOT NULL,
  flavour TEXT NOT NULL,
  design TEXT NOT NULL,
  budget TEXT NOT NULL,
  created_at TEXT NOT NULL,
  redacted_at TEXT -- when retention blanked it
);

-- Cake orders, custom quotes and pop-up passes: `kind` says which.
CREATE TABLE orders (
  id TEXT PRIMARY KEY,
  access_key TEXT NOT NULL,
  status TEXT NOT NULL CHECK (
    status IN ('pending_payment', 'paid', 'baking', 'ready', 'collected', 'expired', 'cancelled')
  ),
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  pickup_date TEXT NOT NULL,
  pickup_slot TEXT NOT NULL,
  cakes INTEGER NOT NULL CHECK (cakes > 0),
  total_sen INTEGER NOT NULL CHECK (total_sen > 0),
  hold_until TEXT, -- a pending order stops counting against its day after this
  payment_id TEXT UNIQUE,
  payment_url TEXT,
  request_id TEXT REFERENCES custom_requests (id),
  paid_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  client_key TEXT, -- hash of the visitor's network while the checkout is unpaid
  payment_closed_at TEXT, -- CHIP says this purchase can never be paid
  redacted_at TEXT, -- when retention blanked it
  kind TEXT NOT NULL DEFAULT 'menu' CHECK (kind IN ('menu', 'custom', 'popup')),
  popup_id TEXT REFERENCES popups (id),
  email_key TEXT, -- the buyer's email as matched for per-person limits and the passport
  pickup_slot_label TEXT,
  admin_note TEXT NOT NULL DEFAULT '',
  closed_reason TEXT CHECK (closed_reason IN ('no_show')),
  refunded_at TEXT,
  priority_id TEXT -- the priority-list place a pass used
);

CREATE TABLE order_items (
  order_id TEXT NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  line INTEGER NOT NULL,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  size TEXT NOT NULL,
  size_label TEXT NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0),
  message TEXT NOT NULL DEFAULT '',
  unit_price_sen INTEGER NOT NULL CHECK (unit_price_sen > 0),
  PRIMARY KEY (order_id, line)
);

CREATE TABLE order_events (
  seq BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, -- the order things happened in
  order_id TEXT NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  status TEXT NOT NULL,
  actor TEXT NOT NULL -- 'customer', 'payment', 'system' or an admin email
);

-- Slices that left the table without a pass: walk-in sales, and replacements for a damaged slice on a pass. One row per
-- slice. The id is made on the door device, so a retried offline sync records nothing twice.
CREATE TABLE popup_tally (
  id TEXT PRIMARY KEY,
  popup_id TEXT NOT NULL REFERENCES popups (id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('walkin', 'replacement')),
  order_id TEXT REFERENCES orders (id), -- the pass a replacement went to
  at TEXT NOT NULL,
  actor TEXT NOT NULL
);

-- What each door tap on a pass did, keyed by the id the device gave it. A device that lost the reply sends the same tap
-- again, and gets the first answer back instead of a "second hand-over".
CREATE TABLE popup_door_taps (
  id TEXT PRIMARY KEY,
  popup_id TEXT NOT NULL REFERENCES popups (id) ON DELETE CASCADE,
  order_id TEXT NOT NULL,
  outcome TEXT NOT NULL,
  collected_at TEXT
);

CREATE TABLE priority_list (
  id TEXT PRIMARY KEY,
  position INTEGER NOT NULL, -- serving order: the number on the sign-up sheet
  name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '', -- normalised (+60...), '' when not given
  email TEXT NOT NULL DEFAULT '',
  email_key TEXT NOT NULL DEFAULT '', -- matched like a pass's email_key, '' when no email
  note TEXT NOT NULL DEFAULT '', -- Marina's note, such as what to check on the paper sheet
  created_at TEXT NOT NULL,
  popup_id TEXT, -- an invitation counts only at this pop-up; null counts at the next one
  waitlist_entry_id TEXT -- the signup an invitation went to; null for a hand-written place
);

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

-- Every message is recorded here before it goes, so it goes at most once.
CREATE TABLE notifications (
  kind TEXT NOT NULL,
  ref TEXT NOT NULL, -- order id, custom request id, or the date for Marina's digest
  recipient TEXT NOT NULL, -- an email address, or 'telegram'
  sent_at TEXT NOT NULL,
  PRIMARY KEY (kind, ref, recipient)
);

CREATE TABLE login_tokens (
  token_hash TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);

CREATE TABLE sessions (
  id_hash TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX orders_by_day ON orders (pickup_date, status);
CREATE INDEX orders_by_created ON orders (created_at);
CREATE INDEX order_events_by_order ON order_events (order_id, at);
CREATE INDEX orders_pending_by_client ON orders (client_key) WHERE status = 'pending_payment';
CREATE INDEX orders_pending_by_email ON orders (email) WHERE status = 'pending_payment';
CREATE INDEX popup_tally_by_popup ON popup_tally (popup_id, slug);
CREATE INDEX orders_by_popup ON orders (popup_id, status) WHERE popup_id IS NOT NULL;
CREATE INDEX orders_by_email_key ON orders (email_key) WHERE email_key IS NOT NULL;
CREATE INDEX orders_by_request ON orders (request_id) WHERE request_id IS NOT NULL;
CREATE INDEX orders_by_status ON orders (status, pickup_date);
CREATE INDEX priority_by_phone ON priority_list (phone) WHERE phone <> '';
CREATE INDEX priority_by_email_key ON priority_list (email_key) WHERE email_key <> '';
CREATE INDEX orders_by_priority ON orders (priority_id) WHERE priority_id IS NOT NULL;
CREATE INDEX waitlist_entries_by_list ON waitlist_entries (waitlist_id, created_at);
CREATE INDEX waitlist_entries_by_phone ON waitlist_entries (phone);
CREATE INDEX waitlist_entries_by_referrer ON waitlist_entries (referred_by) WHERE referred_by IS NOT NULL;
CREATE UNIQUE INDEX priority_by_waitlist_entry ON priority_list (waitlist_entry_id) WHERE waitlist_entry_id IS NOT NULL;
CREATE INDEX orders_by_phone ON orders (phone) WHERE kind = 'popup';
