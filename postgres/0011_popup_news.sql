-- Telling everyone who asked to hear about later pop-ups about the next one (docs/popups.md, "Telling everyone who asked").

-- Marina's own words in that email too.
ALTER TABLE email_notes DROP CONSTRAINT email_notes_audience_check;
ALTER TABLE email_notes ADD CONSTRAINT email_notes_audience_check CHECK (audience IN ('list', 'waitlist', 'news'));

-- The secret in someone's link that stops these emails without signing in. Made with the first one they are sent, and
-- the same in every one after, so an old email's link still works.
CREATE TABLE news_links (
  email_key TEXT PRIMARY KEY, -- whose: the person key accounts use
  id TEXT NOT NULL UNIQUE
);
