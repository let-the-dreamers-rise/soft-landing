// Task 1.2 spike. Run: pnpm --filter @soft-landing/services spike
// Probes each sponsor technology and prints a JSON report. Steps that need credentials report
// "blocked: missing X"; nothing is faked. Copy the output into SPIKE.md.
import './env.js';
import { Client, PrivateKey } from '@hiero-ledger/sdk';
import {
  MIRROR_NODE_TESTNET,
  createTopic,
  fetchMessages,
  hashscanTxUrl,
  openBid,
  roundForEndTime,
  sealBid,
  submitMessage,
} from '@soft-landing/core';

type Step = { name: string; status: 'ok' | 'blocked' | 'failed'; detail: string };
const steps: Step[] = [];
const add = (name: string, status: Step['status'], detail: string) => {
  steps.push({ name, status, detail });
  console.log(`[${status}] ${name}: ${detail}`);
};

async function tlockStep() {
  try {
    const end = Math.floor(Date.now() / 1000) + 6;
    const round = roundForEndTime(end);
    const payload = ('0x' + 'ab'.repeat(130)) as `0x${string}`;
    const ct = await sealBid(payload, round);
    add('tlock seal', 'ok', `sealed to drand quicknet round ${round}, ciphertext ${ct.length} chars`);
    const wait = Math.max(0, end - Math.floor(Date.now() / 1000)) + 6;
    await new Promise((r) => setTimeout(r, wait * 1000));
    const opened = await openBid(ct);
    add('tlock open', 'ok', `decrypted ${opened.length} bytes after the round published`);
  } catch (e) {
    add('tlock round-trip', 'failed', (e as Error).message);
  }
}

async function pythStep() {
  try {
    const r = await fetch(
      'https://hermes.pyth.network/v2/updates/price/latest?ids[]=e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43',
    );
    if (r.status === 401 || r.status === 403) {
      add('Pyth Hermes', 'blocked', `HTTP ${r.status}: Hermes needs an API key. Using SimulatedFeed (labelled).`);
    } else if (!r.ok) {
      add('Pyth Hermes', 'failed', `HTTP ${r.status}`);
    } else {
      add('Pyth Hermes', 'ok', 'reachable without a key');
    }
  } catch (e) {
    add('Pyth Hermes', 'failed', (e as Error).message);
  }
}

async function rpcStep() {
  try {
    const url = process.env['HEDERA_RPC_URL'] ?? 'https://testnet.hashio.io/api';
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }),
    });
    const j = (await r.json()) as { result?: string };
    add('hashio RPC', j.result === '0x128' ? 'ok' : 'failed', `eth_chainId = ${j.result}`);
  } catch (e) {
    add('hashio RPC', 'failed', (e as Error).message);
  }
}

async function hcsStep() {
  const id = process.env['OPERATOR_ID'];
  const key = process.env['OPERATOR_KEY'];
  if (!id || !key) {
    add('HCS topic + message + mirror read', 'blocked', 'blocked: missing OPERATOR_ID / OPERATOR_KEY in .env');
    return;
  }
  try {
    const client = Client.forTestnet().setOperator(id, PrivateKey.fromStringDer(key));
    const topic = await createTopic(client, 'soft-landing spike');
    add('HCS createTopic', 'ok', `${topic.topicId} ${topic.hashscanUrl}`);
    const sent = await submitMessage(client, topic.topicId, {
      type: 'ledger', v: 1, agent: id, action: 'spike', revenue: '0', costs: '0', txRef: 'spike',
    });
    add('HCS submit', 'ok', hashscanTxUrl(sent.transactionId));
    await new Promise((r) => setTimeout(r, 6000));
    const got = await fetchMessages(topic.topicId, undefined, { baseUrl: MIRROR_NODE_TESTNET });
    add('Mirror read-back', got.messages.length > 0 ? 'ok' : 'failed', `${got.messages.length} message(s)`);
    client.close();
  } catch (e) {
    add('HCS', 'failed', (e as Error).message);
  }
}

await Promise.all([rpcStep(), pythStep()]);
await tlockStep();
await hcsStep();
if (!process.env['EVM_PRIVATE_KEY']) {
  add('Foundry hello deploy on 296', 'blocked', 'blocked: missing EVM_PRIVATE_KEY in .env (run contracts/script/Deploy.s.sol once set)');
}
console.log(JSON.stringify(steps, null, 2));
