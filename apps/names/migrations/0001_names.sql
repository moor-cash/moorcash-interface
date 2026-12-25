-- Every name ever taken. `look` is what a person could take the name for (usernameLook), so two names that read alike
-- cannot both be registered. Names are
-- set for good; one that Moor had to take down is 'blocked' and keeps its row, so nobody takes it again.
CREATE TABLE names (
  name TEXT PRIMARY KEY,
  look TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'blocked'))
) STRICT;

-- One row per address that uses a name: a tag of the address, never the address. The id orders the public list and is
-- never reused, so a page of the list keeps its place when an entry leaves it.
CREATE TABLE records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL REFERENCES names (name),
  chain INTEGER NOT NULL,
  tag TEXT NOT NULL UNIQUE,
  signature TEXT NOT NULL,
  UNIQUE (name, chain)
) STRICT;

-- One row while sign-ups are closed (scripts/manage.mjs).
CREATE TABLE closed (
  id INTEGER PRIMARY KEY CHECK (id = 1)
) STRICT;
