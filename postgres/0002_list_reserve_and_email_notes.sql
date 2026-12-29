-- Slices kept for the priority list until pre-orders open to everyone. Then whatever it hasn't taken is anyone's.
ALTER TABLE popups ADD COLUMN list_reserve INTEGER NOT NULL DEFAULT 0 CHECK (list_reserve >= 0);

-- Marina's own words, added to a pop-up's emails to the priority list or to people invited from the waitlist.
CREATE TABLE email_notes (
  popup_id TEXT NOT NULL REFERENCES popups (id) ON DELETE CASCADE,
  audience TEXT NOT NULL CHECK (audience IN ('list', 'waitlist')),
  note TEXT NOT NULL,
  PRIMARY KEY (popup_id, audience)
);
