/**
 * Rescuer names for the phone agent, from the ENS Agent_Fleet_Subtree on Sepolia (Requirement 20.6).
 *
 * The phone agent says the winning rescuer by its ENS subname label ("undercutter", from
 * `undercutter.rescuers.softlanding.eth`). Names are refreshed every minute; on a Sepolia failure the
 * last resolved set stays in use. `RESCUER_NAMES` from env only fills gaps for addresses ENS does not
 * list, so ENS stays the source of truth.
 */
import { resolveFleet, type EnsReader } from '@soft-landing/core';

export class EnsNameBook {
  private fromEns = new Map<string, string>();
  private timer: ReturnType<typeof setInterval> | undefined;
  lastError: string | null = null;
  resolvedAt: string | null = null;

  constructor(
    private readonly reader: EnsReader,
    private readonly root: string,
    private readonly fallback: Map<string, string> = new Map(),
  ) {}

  /** Resolves both subtrees once. Keeps the previous names if Sepolia fails. */
  async refresh(): Promise<void> {
    try {
      const [r, l] = await Promise.all([resolveFleet(this.reader, this.root, 'rescuer'), resolveFleet(this.reader, this.root, 'liquidator')]);
      const next = new Map<string, string>();
      for (const a of [...r, ...l]) if (a.evmAddress) next.set(a.evmAddress.toLowerCase(), a.name);
      this.fromEns = next;
      this.lastError = null;
      this.resolvedAt = new Date().toISOString();
    } catch (e) {
      this.lastError = (e as Error).message;
    }
  }

  /** The name map the snapshot reader uses: ENS first, env only for addresses ENS does not list. */
  get names(): Map<string, string> {
    return new Map([...this.fallback, ...this.fromEns]);
  }

  start(intervalMs = 60_000): void {
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }
}
