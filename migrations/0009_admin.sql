-- The collection time as the customer booked it. Settings can rename or drop a time later; the order keeps what was
-- promised. Existing orders get today's label for their slot (or the default label when settings were never saved),
-- since that is the time they were told. Pop-up passes keep null: their slot is a hand-over window, not a time.
ALTER TABLE orders ADD COLUMN pickup_slot_label TEXT;
UPDATE orders SET pickup_slot_label = COALESCE(
  (SELECT json_extract(j.value, '$.label')
     FROM settings s, json_each(CASE WHEN json_valid(s.value) THEN s.value ELSE '{}' END, '$.slots') j
     WHERE s.key = 'shop' AND json_extract(j.value, '$.id') = orders.pickup_slot),
  CASE pickup_slot WHEN '11-13' THEN '11am–1pm' WHEN '14-16' THEN '2–4pm' WHEN '16-18' THEN '4–6pm' END
)
WHERE kind <> 'popup';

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
