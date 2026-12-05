-- One row per message sent. Written before sending, so a retried request or an overlapping cron run sends nothing twice.
CREATE TABLE notifications (
  kind TEXT NOT NULL,
  ref TEXT NOT NULL, -- order id, custom request id, or the date for Marina's digest
  recipient TEXT NOT NULL, -- an email address, or 'telegram'
  sent_at TEXT NOT NULL,
  PRIMARY KEY (kind, ref, recipient)
);
