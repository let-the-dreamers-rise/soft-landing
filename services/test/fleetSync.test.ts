import { describe, expect, it } from 'vitest';
import { DEFAULT_STRATEGIES } from '@soft-landing/core';
import type { AgentConfig } from '../src/config.js';
import { FleetSync } from '../src/fleetSync.js';

const agent = (name: string, n: number, baseBps = 25): AgentConfig => {
  const address = `0x${n.toString(16).padStart(40, '0')}` as `0x${string}`;
  return { name, role: 'rescuer', accountId: `0.0.${n}`, key: `0x${'1'.repeat(64)}`, address, profile: { name, role: 'rescuer', accountId: `0.0.${n}`, evmAddress: address, ensName: `${name}.rescuers.softlanding.eth`, strategy: { ...DEFAULT_STRATEGIES[0]!, baseBps }, endpoint: '' } };
};

function harness() {
  const running = new Set<string>();
  const sync = new FleetSync((a) => ({
    bidder: { start: () => running.add(a.name), stop: () => running.delete(a.name) } as never,
    poster: { accountId: a.accountId, post: async () => {} },
  }));
  return { sync, running };
}

describe('FleetSync: ENS is the live source of truth for who may bid', () => {
  it('stops a pruned agent and starts its spawned replacement', () => {
    const { sync, running } = harness();
    sync.apply([agent('undercutter', 1), agent('patient', 2)]);
    expect([...running].sort()).toEqual(['patient', 'undercutter']);
    expect(sync.posters.size).toBe(2);
    const r = sync.apply([agent('patient', 2), agent('undercutter-g1', 3)]);
    expect(r).toEqual({ started: ['undercutter-g1.rescuers.softlanding.eth'], stopped: ['undercutter.rescuers.softlanding.eth'] });
    expect([...running].sort()).toEqual(['patient', 'undercutter-g1']);
    expect(sync.posters.has(agent('undercutter', 1).address.toLowerCase())).toBe(false);
  });
  it('restarts an agent whose ENS strategy changed, and leaves unchanged agents alone', () => {
    const { sync } = harness();
    sync.apply([agent('patient', 2, 90)]);
    expect(sync.apply([agent('patient', 2, 90)])).toEqual({ started: [], stopped: [] });
    expect(sync.apply([agent('patient', 2, 120)])).toEqual({ started: ['patient.rescuers.softlanding.eth'], stopped: ['patient.rescuers.softlanding.eth'] });
  });
  it('an empty fleet stops everyone', () => {
    const { sync, running } = harness();
    sync.apply([agent('a', 1)]);
    sync.apply([]);
    expect(running.size).toBe(0);
  });
});
