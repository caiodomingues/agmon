import type { RawProcess } from '../types.js';

export interface PlatformPoller {
  query(): Promise<RawProcess[]>;
}
