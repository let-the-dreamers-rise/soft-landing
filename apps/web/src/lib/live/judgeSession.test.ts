import { describe, expect, it } from 'vitest';
import { parseSession } from './judgeSession';

const good = {
  loanId: '42',
  delegateAddress: '0x00000000000000000000000000000000000000d1',
  delegateKey: `0x${'11'.repeat(32)}`,
  createdAt: 5,
  txs: [{ label: 'Open loan', hash: '0xab', url: 'https://hashscan.io/testnet/transaction/0xab' }, { label: 1 }],
};

describe('judge session', () => {
  it('round-trips a valid session and drops malformed tx entries', () => {
    const s = parseSession(JSON.stringify(good));
    expect(s).toMatchObject({ loanId: '42', delegateAddress: good.delegateAddress, delegateKey: good.delegateKey, createdAt: 5 });
    expect(s?.txs).toHaveLength(1);
  });

  it('rejects corrupt or tampered entries', () => {
    expect(parseSession(null)).toBeNull();
    expect(parseSession('{')).toBeNull();
    expect(parseSession(JSON.stringify({ ...good, loanId: '1;x' }))).toBeNull();
    expect(parseSession(JSON.stringify({ ...good, delegateKey: '0x12' }))).toBeNull();
    expect(parseSession(JSON.stringify({ ...good, delegateAddress: 'bob' }))).toBeNull();
  });

  it('a phone loan has no session key and is marked phoneAgent (Req 27)', () => {
    const s = parseSession(JSON.stringify({ ...good, delegateKey: null, phoneAgent: true }));
    expect(s).toMatchObject({ loanId: '42', delegateKey: null, phoneAgent: true });
    expect(parseSession(JSON.stringify({ ...good, delegateKey: null }))).toBeNull();
    expect(parseSession(JSON.stringify(good))?.phoneAgent).toBe(false);
  });
});
