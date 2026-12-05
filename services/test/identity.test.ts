import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { hexToString } from 'viem';
import { validateHcsMessage } from '@soft-landing/core';
import { agentHcs14Data, base58, dataUri, hcs14Canonical, hcs14Uaid, identityMessage, identityMetadata, registrationFile } from '../src/agents/identity.js';
import { DEFAULT_STRATEGIES, type AgentProfile } from '../src/agents/types.js';

const agent: AgentProfile = { name: 'undercutter', role: 'rescuer', accountId: '0.0.5001', ensName: 'undercutter.rescuers.softlanding.eth', strategy: DEFAULT_STRATEGIES[0]!, endpoint: 'https://svc.example/quote/undercutter' };

describe('HCS-14 UAID (Requirement 25.1)', () => {
  it('base58 matches known vectors', () => {
    expect(base58(new Uint8Array([0, 0, 1]))).toBe('112');
    expect(base58(new TextEncoder().encode('hello world'))).toBe('StV1DL6CwTryKyV');
  });
  it('canonicalises per HCS-14: lowercase registry/protocol, trimmed strings, sorted keys and skills', () => {
    const c = hcs14Canonical({ registry: ' HOL ', name: ' Bot ', version: '1.0', protocol: 'A2A', nativeId: 'x', skills: [19, 0, 17] });
    expect(c).toBe('{"name":"Bot","nativeId":"x","protocol":"a2a","registry":"hol","skills":[0,17,19],"version":"1.0"}');
    expect(() => hcs14Canonical({ registry: 'r', name: 'n', version: '1', protocol: 'p', nativeId: 'x', skills: [50] })).toThrow(RangeError);
  });
  it('builds the uaid from SHA-384 of the canonical JSON with ordered parameters', () => {
    const data = agentHcs14Data(agent);
    const uaid = hcs14Uaid(data, { uid: '1' });
    const hash = base58(new Uint8Array(createHash('sha384').update(hcs14Canonical(data)).digest()));
    expect(uaid).toBe(`uaid:aid:${hash};uid=1;registry=soft-landing;proto=rest;nativeId=hedera:testnet:0.0.5001`);
    expect(hcs14Uaid(data, { uid: '1' })).toBe(uaid);
  });
});

describe('ERC-8004 registration and identity message', () => {
  it('records account, ENS name, endpoint and uaid', () => {
    const meta = identityMetadata(agent, 'uaid:aid:abc;uid=1');
    expect(Object.fromEntries(meta.map((m) => [m.metadataKey, hexToString(m.metadataValue)]))).toEqual({
      hederaAccount: '0.0.5001', ensName: agent.ensName, quoteEndpoint: agent.endpoint, uaid: 'uaid:aid:abc;uid=1',
    });
    const file = registrationFile(agent, '0x8004A169FB4a3325136EB29fA0ceB6D2e539a432', 3n);
    expect(file['registrations']).toEqual([{ agentId: 3, agentRegistry: 'eip155:296:0x8004A169FB4a3325136EB29fA0ceB6D2e539a432' }]);
    expect(dataUri(file).startsWith('data:application/json;base64,')).toBe(true);
    expect(validateHcsMessage(identityMessage(agent, 'uaid:aid:abc;uid=1')).ok).toBe(true);
  });
});
