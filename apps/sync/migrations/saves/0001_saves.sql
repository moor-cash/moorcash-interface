-- Sealed saves (ADR-0071). Nothing here tells whose one is or what is in it.
CREATE TABLE saves (
  id TEXT PRIMARY KEY,
  -- The day it was last written or opened, counted from 1970; within a month of it, not to the day.
  used INTEGER NOT NULL,
  sealed TEXT NOT NULL
) STRICT;
CREATE INDEX saves_by_use ON saves (used);
