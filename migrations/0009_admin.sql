-- The collection time as the customer booked it. Settings can rename or drop a time later; the order keeps what was
-- promised. Null on orders placed before this column: those read the label from settings.
ALTER TABLE orders ADD COLUMN pickup_slot_label TEXT;

-- Marina's own note on an order, never shown to the customer. Blanked with the other personal data by retention.
ALTER TABLE orders ADD COLUMN admin_note TEXT NOT NULL DEFAULT '';

-- Why a cancelled order closed, when it wasn't an ordinary cancel. 'no_show': baked and ready, never collected.
-- A new status would mean swapping the status column and rebuilding every index on it; a reason column touches none.
ALTER TABLE orders ADD COLUMN closed_reason TEXT CHECK (closed_reason IN ('no_show'));

-- When Marina recorded refunding a cancelled order's payment in CHIP.
ALTER TABLE orders ADD COLUMN refunded_at TEXT;

CREATE INDEX orders_by_request ON orders (request_id) WHERE request_id IS NOT NULL;
CREATE INDEX orders_by_status ON orders (status, pickup_date);

-- A day can carry a note without pinning its capacity: null capacity follows the weekly default. Nothing references
-- this table, so it is rebuilt rather than swapped.
CREATE TABLE day_overrides_new (
  date TEXT PRIMARY KEY,
  capacity INTEGER CHECK (capacity >= 0),
  note TEXT NOT NULL DEFAULT ''
);
INSERT INTO day_overrides_new (date, capacity, note) SELECT date, capacity, note FROM day_overrides;
DROP TABLE day_overrides;
ALTER TABLE day_overrides_new RENAME TO day_overrides;
