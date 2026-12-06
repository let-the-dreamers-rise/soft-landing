import { describe, expect, it } from 'vitest';
import { DEFAULT_STRATEGIES, agentRecords, type AgentProfile, type EnsReader } from '@soft-landing/core';
import { EnsNameBook } from '../../src/phone/ensNames.js';
import { spokenAgentName } from '../../src/phone/live.js';

const ROOT = 'softlanding.eth';
const A = '0x00000000000000000000000000000000000000a1';
const B = '0x00000000000000000000000000000000000000b2';
const agent = (name: string, evm: string): AgentProfile => ({ name, role: 'rescuer', accountId: '0.0.1', evmAddress: evm, ensName: `${name}.rescuers.${ROOT}`, strategy: DEFAULT_STRATEGIES[0]!, endpoint: '' });

function reader(agents: AgentProfile[], fail = { on: false }): EnsReader {
  return {
    async getEnsText({ name, key }) {
      if (fail.on) throw new Error('sepolia down');
      if (name === `rescuers.${ROOT}` && key === 'agent-fleet') return agents.map((a) => a.name).join(',');
      if (name === `liquidators.${ROOT}`) return null;
      const a = agents.find((x) => x.ensName === name);
      if (!a) return null;
      return agentRecords(a, { agentLedgerTopic: '0.0.1', decisionTopic: '0.0.2' }).texts.find(([k]) => k === key)?.[1] ?? null;
    },
  };
}

describe('EnsNameBook (phone agent names from ENS, Requirement 20.6)', () => {
  it('says the ENS subname label, prefers ENS over env, keeps the last set on failure', async () => {
    const fail = { on: false };
    const book = new EnsNameBook(reader([agent('undercutter', A)], fail), ROOT, new Map([[A, 'Old env name'], [B, 'Env only']]));
    await book.refresh();
    expect(spokenAgentName(book.names, A)).toBe('undercutter');
    expect(spokenAgentName(book.names, B)).toBe('Env only');
    fail.on = true;
    await book.refresh();
    expect(book.lastError).toMatch(/sepolia down/);
    expect(spokenAgentName(book.names, A)).toBe('undercutter');
  });
  it('drops a pruned agent at the next refresh', async () => {
    let fleet = [agent('undercutter', A), agent('patient', B)];
    const r: EnsReader = { getEnsText: (q) => reader(fleet).getEnsText(q) };
    const book = new EnsNameBook(r, ROOT);
    await book.refresh();
    expect(book.names.get(B)).toBe('patient');
    fleet = [agent('undercutter', A)];
    await book.refresh();
    expect(book.names.has(B)).toBe(false);
  });
});
