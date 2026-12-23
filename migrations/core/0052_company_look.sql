-- How the company's pages look: a colour, a logo and photos. The newest version counts for page versions
-- made from now on. A page version keeps the look it was made with inside itself.
CREATE TABLE tw_looks (
  version INTEGER PRIMARY KEY CHECK(version>0),
  body TEXT NOT NULL CHECK(json_valid(body)),
  saved_at TEXT NOT NULL,
  actor TEXT NOT NULL
);

-- A picture without anything a camera wrote beside it. The id is the SHA-256 of the picture itself, so the page
-- that names it cannot show another. As base64 text, which stays below the size a D1 row can hold.
CREATE TABLE tw_pictures (
  id TEXT PRIMARY KEY CHECK(length(id)=64),
  type TEXT NOT NULL CHECK(type IN ('image/png','image/jpeg','image/webp')),
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  bytes INTEGER NOT NULL,
  data TEXT,
  added_at TEXT NOT NULL,
  actor TEXT NOT NULL,
  -- Set when a page with it is first published. Before that only the signed-in owner sees it.
  public_at TEXT,
  -- Deleted for good. The row stays, so that an older page version is not restored without its picture.
  erased_at TEXT,
  CHECK((data IS NULL)=(erased_at IS NOT NULL))
);
