-- Loyalty points (docs/points.md). An order carries what it promised when it was placed: the points spent on it and
-- what they took off, and the points it earns once collected. The ledger is what happened, one row a change, never
-- edited: a person's balance is the sum of their rows.

ALTER TABLE orders
  ADD COLUMN points_spent INTEGER NOT NULL DEFAULT 0 CHECK (points_spent >= 0),
  ADD COLUMN discount_sen INTEGER NOT NULL DEFAULT 0 CHECK (discount_sen >= 0), -- total_sen is what's left to pay
  ADD COLUMN points_earn INTEGER NOT NULL DEFAULT 0 CHECK (points_earn >= 0);

-- 0 when Marina closed the order without a refund, so that null only ever means "refunded, amount not known".
ALTER TABLE orders DROP CONSTRAINT orders_refunded_sen_check;
ALTER TABLE orders ADD CONSTRAINT orders_refunded_sen_check CHECK (refunded_sen >= 0);
UPDATE orders o SET refunded_sen = 0
WHERE o.refunded_at IS NOT NULL AND o.refunded_sen IS NULL
  AND EXISTS (SELECT 1 FROM order_events e WHERE e.order_id = o.id AND e.status = 'kept');

CREATE TABLE points_ledger (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email_key TEXT NOT NULL, -- whose: the person key accounts use
  kind TEXT NOT NULL CHECK (kind IN ('earned', 'spent', 'adjusted', 'expired')),
  points INTEGER NOT NULL CHECK (points <> 0), -- more or fewer
  order_id TEXT REFERENCES orders (id) ON DELETE CASCADE,
  reason TEXT NOT NULL DEFAULT '', -- Marina's, on an adjustment
  actor TEXT NOT NULL,
  ref TEXT UNIQUE, -- an adjustment's own id, so sending the form twice counts once
  at TEXT NOT NULL,
  expires_at TEXT NOT NULL, -- the whole balance lasts until the latest of these
  CHECK ((kind IN ('earned', 'spent')) = (order_id IS NOT NULL))
);
CREATE INDEX points_ledger_person ON points_ledger (email_key);
CREATE INDEX points_ledger_order ON points_ledger (order_id);

-- When points last touched at a moment run out: the months in Settings after it, 12 until Marina chooses, 0 for never.
CREATE FUNCTION points_last_until(moment TEXT) RETURNS TEXT LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN rule.months = 0 THEN '9999-12-31T00:00:00.000Z'
    ELSE to_char((instant(moment) AT TIME ZONE 'UTC') + make_interval(months => rule.months), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END
  FROM (SELECT COALESCE((SELECT (CASE WHEN value IS JSON THEN value::jsonb END -> 'points' ->> 'expiryMonths')::int
    FROM settings WHERE key = 'shop'), 12) AS months) AS rule
$$;

-- Keeps the ledger true to an order however the order changes: at the counter, at a pop-up's door, by the cron or by a
-- refund. It works out what the order should have earned and spent by now and writes only the difference, so a change
-- that is repeated writes nothing and one that is undone is put back.
CREATE FUNCTION settle_points() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  earned INTEGER := 0;
  spent INTEGER := NEW.points_spent;
BEGIN
  IF NEW.email_key IS NULL OR (NEW.points_earn = 0 AND NEW.points_spent = 0) THEN
    RETURN NULL;
  END IF;
  IF NEW.status = 'collected' THEN
    earned := NEW.points_earn;
  ELSIF NEW.status = 'expired' OR (NEW.status = 'cancelled' AND NEW.paid_at IS NULL) THEN
    spent := 0; -- never paid for
  ELSIF NEW.status = 'cancelled' AND NEW.refunded_at IS NOT NULL THEN
    -- The share of the points that matches the share of the money. All of them when the amount isn't known.
    spent := NEW.points_spent - floor(NEW.points_spent::numeric
      * LEAST(COALESCE(NEW.refunded_sen, NEW.total_sen), NEW.total_sen) / NEW.total_sen)::int;
  END IF;
  INSERT INTO points_ledger (email_key, kind, points, order_id, actor, at, expires_at)
  SELECT NEW.email_key, due.kind, due.points - due.written, NEW.id, 'system', NEW.updated_at, points_last_until(NEW.updated_at)
  FROM (
    SELECT want.kind, want.points, COALESCE((SELECT SUM(l.points) FROM points_ledger l
      WHERE l.order_id = NEW.id AND l.kind = want.kind), 0)::int AS written
    FROM (VALUES ('earned', earned), ('spent', -spent)) AS want (kind, points)
  ) AS due
  WHERE due.points <> due.written;
  RETURN NULL;
END;
$$;
CREATE TRIGGER orders_settle_points AFTER INSERT OR UPDATE OF status, refunded_at, refunded_sen ON orders
  FOR EACH ROW EXECUTE FUNCTION settle_points();
