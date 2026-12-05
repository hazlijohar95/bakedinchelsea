-- Menu: Marina edits names, copy, prices and availability in the admin.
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
  size TEXT NOT NULL CHECK (size IN ('6in', '8in')),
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
  capacity INTEGER NOT NULL CHECK (capacity >= 0),
  note TEXT NOT NULL DEFAULT ''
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
  created_at TEXT NOT NULL
);

CREATE TABLE orders (
  id TEXT PRIMARY KEY,
  access_key TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('menu', 'custom')),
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
  updated_at TEXT NOT NULL
);

CREATE INDEX orders_by_day ON orders (pickup_date, status);
CREATE INDEX orders_by_created ON orders (created_at);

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
  order_id TEXT NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  status TEXT NOT NULL,
  actor TEXT NOT NULL -- 'customer', 'payment', 'system' or an admin email
);

CREATE INDEX order_events_by_order ON order_events (order_id, at);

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
