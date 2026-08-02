import type { RawProcess } from '../types.js';

/** One full process-table read for the host OS. */
export interface PlatformPoller {
  query(): Promise<RawProcess[]>;
}
