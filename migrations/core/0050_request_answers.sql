-- What a visitor chose to write in a request form that asks for it. Null when the page
-- did not ask, or the visitor left it out. Part of the request like its address.
ALTER TABLE lead_receipts ADD COLUMN question TEXT;
ALTER TABLE lead_receipts ADD COLUMN telephone TEXT;
-- How often the same form came again with another address, question or number. An answer
-- that waits for a yes rests on this count, so it is asked for again after such a change.
ALTER TABLE lead_receipts ADD COLUMN resent INTEGER NOT NULL DEFAULT 0;

-- Also for an older Worker, which erases and expires requests without knowing these columns.
CREATE TRIGGER lead_answers_erase AFTER UPDATE OF erased_at ON lead_receipts
WHEN NEW.erased_at IS NOT NULL AND (NEW.question IS NOT NULL OR NEW.telephone IS NOT NULL)
BEGIN
  UPDATE lead_receipts SET question=NULL,telephone=NULL WHERE id=NEW.id;
END;
