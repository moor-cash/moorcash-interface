import kernel from '@moor/shielded/scan-kernel.wasm';

import { loadParents } from './roots';
import { createServer } from './server';

// Made once as the Worker starts, which has a time of its own, and not in the few milliseconds of a run.
// Cloudflare reads every export of this file as a way into the Worker, so it exports the server and nothing else.
export default createServer(loadParents(kernel));
