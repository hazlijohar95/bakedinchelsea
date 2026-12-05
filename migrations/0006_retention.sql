-- When the retention job removed a record's personal data. The row stays, so day capacity, sales history and the
-- order a custom request became still add up.
ALTER TABLE orders ADD COLUMN redacted_at TEXT;
ALTER TABLE custom_requests ADD COLUMN redacted_at TEXT;
