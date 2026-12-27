// One of the threads that share a proof. Started by prover.worker.ts.
import { serveJobs } from '@moor/shielded/groth16-kernel';

serveJobs(self);
