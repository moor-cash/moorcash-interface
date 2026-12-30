// Looks for the account's transactions among everyone's, several of these at once, while a long scan runs. Started by
// localPool.ts.
import { serveNoteFinder } from '@moor/shielded/note-finder-worker';

import { scanKernel } from './scanKernel';

serveNoteFinder(self, scanKernel);
