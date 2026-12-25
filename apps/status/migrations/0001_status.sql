-- One row per part: its state and its last days, as history.ts writes them.
CREATE TABLE parts (
  part TEXT PRIMARY KEY,
  history TEXT NOT NULL
) WITHOUT ROWID;

-- Times are in milliseconds. One that has not ended is still going on.
CREATE TABLE incidents (
  id INTEGER PRIMARY KEY,
  part TEXT NOT NULL,
  started INTEGER NOT NULL,
  ended INTEGER
);
CREATE INDEX incidents_by_part ON incidents (part, ended);
