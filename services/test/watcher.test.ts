import { describe, expect, it } from 'vitest';
import { WAD, type MaydayMessage } from '@soft-landing/core';
import { MemoryBus } from '../src/bus.js';
import { Watcher, watcherAction } from '../src/watcher.js';
import { FakePool } from './fakePool.js';

describe('watcherAction', () => {
  const open = { debt: 1n, openRoundId: 0n };
  it('opens a rescue in [1, 1.05) and a liquidation below 1', () => {
    expect(watcherAction(open, WAD)).toBe('rescue');
    expect(watcherAction(open, (1049n * WAD) / 1000n)).toBe('rescue');
    expect(watcherAction(open, (105n * WAD) / 100n)).toBe('none');
    expect(watcherAction(open, WAD - 1n)).toBe('liquidation');
  });
  it('does nothing for a repaid loan or one with an open round', () => {
    expect(watcherAction({ debt: 0n, openRoundId: 0n }, WAD)).toBe('none');
    expect(watcherAction({ debt: 1n, openRoundId: 3n }, WAD)).toBe('none');
  });
});

describe('Watcher.tick', () => {
  it('opens a rescue round and publishes a Mayday with the round fields', async () => {
    const pool = new FakePool();
    const bus = new MemoryBus({ now: () => pool.now });
    const healthy = pool.addLoan(10n ** 18n, 30_000n * WAD); // HF 1.6
    const band = pool.addLoan(10n ** 18n, 46_000n * WAD); // HF ~1.043
    const deep = pool.addLoan(10n ** 18n, 50_000n * WAD); // HF 0.96
    const w = new Watcher({ pool: pool as never, bus });

    const events = await w.tick();
    const opened = events.filter((e) => e.kind === 'opened');
    expect(opened).toHaveLength(2);
    expect(pool.loans.get(healthy)!.openRoundId).toBe(0n);

    const maydays = bus.messages.map((m) => m.message as MaydayMessage);
    const rescue = maydays.find((m) => m.kind === 'rescue')!;
    const r = await pool.getRound(BigInt(rescue.roundId));
    expect(rescue).toMatchObject({ type: 'mayday', loanId: band.toString(), endTime: r.endTime, drandRound: r.drandRound });
    expect(maydays.find((m) => m.kind === 'liquidation')!.loanId).toBe(deep.toString());

    // A second pass does not reopen or re-announce.
    expect((await w.tick()).filter((e) => e.kind === 'opened')).toHaveLength(0);
    expect(bus.messages).toHaveLength(2);
  });

  it('reports a failing loan without stopping the others', async () => {
    const pool = new FakePool();
    const bus = new MemoryBus({ now: () => pool.now });
    pool.addLoan(10n ** 18n, 46_000n * WAD);
    pool.addLoan(10n ** 18n, 46_000n * WAD);
    const orig = pool.openRescueRound.bind(pool);
    let first = true;
    pool.openRescueRound = async (id: bigint) => {
      if (first) {
        first = false;
        throw new Error('relay timeout');
      }
      return orig(id);
    };
    const events = await new Watcher({ pool: pool as never, bus }).tick();
    expect(events.map((e) => e.kind).sort()).toEqual(['error', 'opened']);
  });
});
