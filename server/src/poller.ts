import { cpus } from 'node:os';
import type { RawProcess } from './types.js';
import type { PlatformPoller } from './platform/types.js';
import { createWin32Poller } from './platform/win32.js';
import { createLinuxPoller } from './platform/linux.js';
import { createDarwinPoller } from './platform/darwin.js';

const CORES = cpus().length || 1;

export interface PolledProcess extends RawProcess {
  cpuPercent: number | null;
}

export function createPlatformPoller(platform: NodeJS.Platform = process.platform): PlatformPoller {
  switch (platform) {
    case 'win32':
      return createWin32Poller();
    case 'linux':
      return createLinuxPoller();
    case 'darwin':
      return createDarwinPoller();
    default:
      throw new Error(
        `agmon: plataforma "${platform}" não suportada (apenas win32, linux e darwin).`,
      );
  }
}

export class ProcessPoller {
  private platformPoller: PlatformPoller;
  private prevCpu = new Map<string, { cpuMs: number; at: number }>();
  private polling = false;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private intervalMs: number,
    private onSnapshot: (procs: PolledProcess[]) => void,
  ) {
    this.platformPoller = createPlatformPoller();
  }

  start(): void {
    void this.pollOnce();
    this.timer = setInterval(() => void this.pollOnce(), this.intervalMs);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async pollOnce(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    try {
      const raw = await this.platformPoller.query();
      this.onSnapshot(this.withCpuPercent(raw));
    } catch (err) {
      console.error('[poller] poll failed:', (err as Error).message);
    } finally {
      this.polling = false;
    }
  }

  private withCpuPercent(procs: RawProcess[]): PolledProcess[] {
    const now = Date.now();
    const next = new Map<string, { cpuMs: number; at: number }>();
    const result = procs.map((p) => {
      let cpuPercent: number | null = null;
      if (p.cpuMs != null && p.created != null) {
        const key = `${p.pid}:${p.created}`;
        const prev = this.prevCpu.get(key);
        next.set(key, { cpuMs: p.cpuMs, at: now });
        if (prev && now > prev.at) {
          const deltaMs = p.cpuMs - prev.cpuMs;
          cpuPercent = Math.max(0, (deltaMs / (now - prev.at) / CORES) * 100);
        }
      }
      return { ...p, cpuPercent };
    });
    this.prevCpu = next;
    return result;
  }
}
