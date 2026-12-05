-- When the payment check last saw a purchase that can never be paid (cancelled, expired or refunded at CHIP).
-- Those orders drop out of the check, so only live purchases are polled and a paid order can't be crowded out.
ALTER TABLE orders ADD COLUMN payment_closed_at TEXT;
