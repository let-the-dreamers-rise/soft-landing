/**
 * Keeps the running bidders equal to the ENS fleet (Requirements 20.6, 20.8).
 *
 * ENS is the source of truth for who may bid: when the Fleet_Manager prunes an agent from the
 * `softlanding.eth` subtree, the next {@link FleetSync.apply} stops that agent, and a newly spawned
 * subname starts bidding as soon as its key is available. Agents are keyed by ENS name.
 */
import type { BidderAgent } from './agents/bidder.js';
import type { LedgerEntryInput } from './agents/ledger.js';
import type { AgentConfig } from './config.js';

export type Poster = { accountId: string; post(entry: LedgerEntryInput): Promise<unknown> };

export type FleetMember = { bidder: BidderAgent; poster?: Poster };

export class FleetSync {
  private readonly members = new Map<string, { config: AgentConfig; member: FleetMember }>();

  /**
   * @param make - builds (but does not start) a bidder for an agent.
   * @param posters - the earnings watcher's map of agent address to ledger poster, kept in step.
   */
  constructor(
    private readonly make: (a: AgentConfig) => FleetMember,
    readonly posters: Map<string, Poster> = new Map(),
    private readonly log?: (event: string, data: Record<string, unknown>) => void,
  ) {}

  private key(a: AgentConfig): string {
    return a.profile.ensName.toLowerCase();
  }

  /** Makes the running set equal to `active`. Returns what changed. */
  apply(active: readonly AgentConfig[]): { started: string[]; stopped: string[] } {
    const want = new Map(active.map((a) => [this.key(a), a]));
    const stopped: string[] = [];
    const started: string[] = [];
    for (const [k, { config, member }] of this.members) {
      // A changed strategy in ENS (same name) restarts the agent with the new strategy.
      const next = want.get(k);
      if (next && JSON.stringify(next.profile.strategy) === JSON.stringify(config.profile.strategy) && next.address === config.address) continue;
      member.bidder.stop();
      this.posters.delete(config.address.toLowerCase());
      this.members.delete(k);
      stopped.push(config.profile.ensName);
    }
    for (const [k, a] of want) {
      if (this.members.has(k)) continue;
      const member = this.make(a);
      member.bidder.start();
      if (member.poster) this.posters.set(a.address.toLowerCase(), member.poster);
      this.members.set(k, { config: a, member });
      started.push(a.profile.ensName);
    }
    if (started.length || stopped.length) this.log?.('fleet.sync', { started, stopped });
    return { started, stopped };
  }

  get bidders(): BidderAgent[] {
    return [...this.members.values()].map((m) => m.member.bidder);
  }

  get names(): string[] {
    return [...this.members.values()].map((m) => m.config.profile.ensName);
  }

  stopAll(): void {
    for (const { member } of this.members.values()) member.bidder.stop();
    this.members.clear();
    this.posters.clear();
  }
}
