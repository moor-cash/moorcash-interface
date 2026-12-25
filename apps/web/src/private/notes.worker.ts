// Looks for the account's notes among the pool's outputs, several of these at once, while a long scan runs. Started by
// localPool.ts.
import { serveNoteFinder } from '@moor/shielded/note-finder-worker';

serveNoteFinder(self);
