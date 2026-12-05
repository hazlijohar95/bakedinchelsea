-- Pop-ups move from site/content.js into D1, with pre-orders. A pass is an order with kind 'popup', so payment,
-- lost-callback recovery, hold expiry and retention work for it unchanged. See docs/popups.md.

-- Only Marina's decisions are stored: draft, published or cancelled. Open, sold out, closed, live and done follow
-- from the clock and the stock.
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

-- Slices that left the table without a pass: walk-in sales, and replacements for a damaged slice on a pass.
-- One row per slice. The id is made on the door device, so a retried offline sync records nothing twice.
CREATE TABLE popup_tally (
  id TEXT PRIMARY KEY,
  popup_id TEXT NOT NULL REFERENCES popups (id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('walkin', 'replacement')),
  order_id TEXT REFERENCES orders (id), -- the pass a replacement went to
  at TEXT NOT NULL,
  actor TEXT NOT NULL
);

CREATE INDEX popup_tally_by_popup ON popup_tally (popup_id, slug);

-- What each door tap on a pass did, keyed by the id the device gave it. A device that lost the reply sends the same
-- tap again, and gets the first answer back instead of a "second hand-over".
CREATE TABLE popup_door_taps (
  id TEXT PRIMARY KEY,
  popup_id TEXT NOT NULL REFERENCES popups (id) ON DELETE CASCADE,
  order_id TEXT NOT NULL,
  outcome TEXT NOT NULL,
  collected_at TEXT
);

-- `kind` has a column CHECK that SQLite can't alter. Rebuilding orders would drop it, and with foreign keys on that
-- cascades into order_items, order_events and anything else pointing at orders. Swapping the column touches none
-- of them.
ALTER TABLE orders RENAME COLUMN kind TO kind_before_popups;
ALTER TABLE orders ADD COLUMN kind TEXT NOT NULL DEFAULT 'menu' CHECK (kind IN ('menu', 'custom', 'popup'));
UPDATE orders SET kind = kind_before_popups;
ALTER TABLE orders DROP COLUMN kind_before_popups;

ALTER TABLE orders ADD COLUMN popup_id TEXT REFERENCES popups (id);
-- The buyer's email as matched for per-person limits and the passport. Blanked with the email by retention.
ALTER TABLE orders ADD COLUMN email_key TEXT;

CREATE INDEX orders_by_popup ON orders (popup_id, status) WHERE popup_id IS NOT NULL;
CREATE INDEX orders_by_email_key ON orders (email_key) WHERE email_key IS NOT NULL;

-- The pop-up that lived in site/content.js. It took no pre-orders, so it has no flavours.
INSERT INTO popups (id, status, title, venue, area, maps_query, starts_at, ends_at, notes, partners, price_sen,
  per_person_max, published_at, created_at, updated_at)
VALUES (
  'popup-01', 'published', 'Pop-up №1', 'Paolo Paolo @ The Five', 'Damansara Heights, Kuala Lumpur',
  'Paolo Paolo The Five Damansara Heights Kuala Lumpur', '2026-12-05T15:00:00+08:00', '2026-12-05T17:00:00+08:00',
  '[{"icon":"slice","text":"Slices only"},{"icon":"calendar","text":"No pre-orders"}]',
  '[{"icon":"coffee","label":"Coffee by","handle":"collective.my","url":"https://www.instagram.com/collective.my"},{"icon":"gelato","label":"Gelato by","handle":"paolopaologelato","url":"https://www.instagram.com/paolopaologelato"}]',
  3000, 2, '2026-11-20T00:00:00+08:00', '2026-11-20T00:00:00+08:00', '2026-11-20T00:00:00+08:00'
);
