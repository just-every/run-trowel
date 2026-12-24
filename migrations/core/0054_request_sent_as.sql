-- Which address an open request form was sent with, as a digest that only the same form can repeat. The form's own key
-- is never stored, so this confirms nobody's address. It stays when the request is erased or expires: the same form
-- still brings nobody back, and an address the visitor corrects on it still arrives. Where it equals the id, the
-- request is such a correction. Null for a request that an older Worker took.
ALTER TABLE lead_receipts ADD COLUMN sent_as TEXT;
