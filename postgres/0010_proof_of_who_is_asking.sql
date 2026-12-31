-- Limits and records that tell the owner of an email apart from someone who has only typed it.

-- Which network asked for a code, hashed as on orders, so one network can't use up an address's codes or the day's. And
-- the waitlist signup made in the same browser, which is the one the code confirms.
ALTER TABLE account_codes
  ADD COLUMN client_key TEXT,
  ADD COLUMN signup_id TEXT;
CREATE INDEX account_codes_by_network ON account_codes (client_key, sent_at);

-- A birthday someone removed: its month, and the first day it could have earned double points. Without it, removing a
-- birthday and saving another would move the treat to whenever they order next. Kept for a year.
CREATE TABLE removed_birthdays (
  email_key TEXT PRIMARY KEY,
  month INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
  counts_from TEXT NOT NULL, -- a date
  removed_at TEXT NOT NULL
);

-- As in 0006_points.sql, but only money moves the day a balance runs out. A checkout that is opened and never paid for
-- used to renew it, so a balance could be kept for ever for nothing.
CREATE OR REPLACE FUNCTION settle_points() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  earned INTEGER := 0;
  spent INTEGER := NEW.points_spent;
  lasts TEXT;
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
  lasts := points_last_until(NEW.updated_at);
  IF NEW.paid_at IS NULL AND earned = 0 THEN
    lasts := COALESCE((SELECT MAX(l.expires_at) FROM points_ledger l WHERE l.email_key = NEW.email_key), lasts);
  ELSIF TG_OP = 'UPDATE' AND OLD.paid_at IS NULL THEN
    -- Paid now, so the points it took when checkout opened count as used.
    UPDATE points_ledger SET expires_at = lasts
    WHERE order_id = NEW.id AND kind = 'spent' AND points < 0 AND expires_at < lasts;
  END IF;
  INSERT INTO points_ledger (email_key, kind, points, order_id, actor, at, expires_at)
  SELECT NEW.email_key, due.kind, due.points - due.written, NEW.id, 'system', NEW.updated_at, lasts
  FROM (
    SELECT want.kind, want.points, COALESCE((SELECT SUM(l.points) FROM points_ledger l
      WHERE l.order_id = NEW.id AND l.kind = want.kind), 0)::int AS written
    FROM (VALUES ('earned', earned), ('spent', -spent)) AS want (kind, points)
  ) AS due
  WHERE due.points <> due.written;
  RETURN NULL;
END;
$$;
