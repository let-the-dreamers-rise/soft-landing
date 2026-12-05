import { decodeHcsMessage } from '@soft-landing/core';
import { describe, expect, it } from 'vitest';
import { HcsLedgerSink, toLedgerMessage } from './hcsLedger.js';
import type { QuoteSaleEntry } from './types.js';

const ENTRY: QuoteSaleEntry = {
  agent: '0.0.7001',
  action: 'rescue_quote_sale',
  revenue: '10000000',
  costs: '0',
  txRef: '0.0.5001@1700000000.000000001',
  payer: '0.0.9999',
  flag: 'external',
  loanId: '7',
  quoteId: 'steady-7-1',
};

describe('HcsLedgerSink', () => {
  it('posts the payer, amount, tx reference and flag to the configured topic', async () => {
    const sent: [string, string][] = [];
    const sink = new HcsLedgerSink('0.0.4242', async (t, m) => {
      sent.push([t, m]);
    });
    await sink.post(ENTRY);
    expect(sent).toHaveLength(1);
    expect(sent[0]![0]).toBe('0.0.4242');
    expect(JSON.parse(sent[0]![1])).toEqual(toLedgerMessage(ENTRY));
    expect(JSON.parse(sent[0]![1])).toMatchObject({ payer: '0.0.9999', revenueKind: 'external', revenue: '10000000', txRef: ENTRY.txRef });
    // Readers using the shared schema accept it.
    expect(decodeHcsMessage(sent[0]![1]).ok).toBe(true);
  });

  it('rejects a malformed topic id', () => {
    expect(() => new HcsLedgerSink('topic', async () => {})).toThrow();
  });
});
