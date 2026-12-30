-- The short list of each pool (ADR-0071), and how far it has been read. Bytes are base64: D1 hands a blob over as an
-- array of numbers, which is three times as long and slow to turn back.
CREATE TABLE lists (
  -- chain.edition: a list that has to be made anew gets a new name, since its files are cached for good.
  name TEXT PRIMARY KEY,
  -- Where the last log that was taken in stands.
  block INTEGER NOT NULL,
  log INTEGER NOT NULL,
  -- The first block to read next, and how many at a time.
  next_block INTEGER NOT NULL,
  span INTEGER NOT NULL,
  -- The group being filled, and what is needed for its root.
  open TEXT NOT NULL,
  nodes TEXT NOT NULL,
  -- Which transactions are in it, 40 bytes each, for a chain whose old ones a device cannot search for; empty elsewhere.
  names TEXT NOT NULL DEFAULT '',
  -- The last block up to which every transaction is in the list.
  read_to INTEGER,
  groups INTEGER NOT NULL DEFAULT 0,
  -- The last the relayer has signed.
  signed_groups INTEGER NOT NULL DEFAULT 0,
  digest TEXT,
  signature TEXT,
  -- For the status page: when it last got to the newest settled block, and what is in the way.
  current_at INTEGER,
  problem TEXT
) STRICT;

CREATE TABLE groups (
  name TEXT NOT NULL,
  number INTEGER NOT NULL,
  root TEXT NOT NULL,
  -- The hash of its piece up to this group.
  piece TEXT NOT NULL,
  names TEXT,
  -- Last, so that the columns before it are read without it.
  rows TEXT NOT NULL,
  PRIMARY KEY (name, number)
) STRICT;

-- The hashes of the pieces that have all their sixteen groups.
CREATE TABLE pieces (
  name TEXT NOT NULL,
  number INTEGER NOT NULL,
  hash TEXT NOT NULL,
  PRIMARY KEY (name, number)
) STRICT, WITHOUT ROWID;
