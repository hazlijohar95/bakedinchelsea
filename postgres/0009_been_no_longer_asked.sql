-- The waitlist stopped asking "Have you tried our cakes before?". Answers given before then stay; '' is not asked.
ALTER TABLE waitlist_entries DROP CONSTRAINT waitlist_entries_been_check;
ALTER TABLE waitlist_entries ADD CONSTRAINT waitlist_entries_been_check
  CHECK (been IN ('popup', 'cake', 'both', 'new', ''));
