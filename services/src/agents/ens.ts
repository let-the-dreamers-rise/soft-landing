/**
 * ENS agent fleet: the pure record and discovery code lives in @soft-landing/core (agentFleet.ts)
 * so the Cockpit_UI resolves agents the same way. This file adds the on-disk cache of the last good
 * resolution used by the Watcher and the Voice_Agent (Requirement 20.7).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { resolveFleet, type AgentRole, type EnsReader, type FleetSnapshot } from '@soft-landing/core';

export * from '@soft-landing/core';

/** Keeps the last good resolution, on disk, so a restart during a Sepolia outage still has a set. */
export class FleetDirectory {
  private last: Omit<FleetSnapshot, 'cached' | 'error'> | null = null;
  constructor(
    private readonly reader: EnsReader,
    private readonly root: string,
    private readonly role: AgentRole,
    private readonly cacheFile?: string,
    private readonly now: () => Date = () => new Date(),
  ) {
    if (cacheFile) {
      try {
        this.last = JSON.parse(readFileSync(cacheFile, 'utf8')) as Omit<FleetSnapshot, 'cached' | 'error'>;
      } catch {
        this.last = null;
      }
    }
  }

  async get(): Promise<FleetSnapshot> {
    try {
      const agents = await resolveFleet(this.reader, this.root, this.role);
      this.last = { agents, resolvedAt: this.now().toISOString() };
      if (this.cacheFile) {
        mkdirSync(dirname(this.cacheFile), { recursive: true });
        writeFileSync(this.cacheFile, JSON.stringify(this.last));
      }
      return { ...this.last, cached: false };
    } catch (e) {
      const error = (e as Error).message;
      if (this.last) return { ...this.last, cached: true, error };
      return { agents: [], resolvedAt: '', cached: true, error };
    }
  }
}
