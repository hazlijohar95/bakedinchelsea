-- Who opened an unpaid checkout, as a hash of their network, so one visitor can't hold many collection days at once.
-- Cleared as soon as the order leaves pending_payment.
ALTER TABLE orders ADD COLUMN client_key TEXT;

CREATE INDEX orders_pending_by_client ON orders (client_key) WHERE status = 'pending_payment';
CREATE INDEX orders_pending_by_email ON orders (email) WHERE status = 'pending_payment';
