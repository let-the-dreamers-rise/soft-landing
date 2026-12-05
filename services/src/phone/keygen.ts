/**
 * `pnpm --filter @soft-landing/services phone:keygen`: a fresh key for the Phone_Agent.
 * The Phone_Agent signs only as the Agent_Delegate of loans that name this address, within the
 * on-chain Rescue_Mandate. Put the key in PHONE_AGENT_PRIVATE_KEY (services) and the address in
 * PHONE_AGENT_ADDRESS (web, for judge loans). Judge mode sends it testnet HBAR for gas.
 */
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

const key = generatePrivateKey();
const { address } = privateKeyToAccount(key);
console.info('New Phone_Agent key (Hedera testnet only). Keep the key out of git.');
console.info(`  PHONE_AGENT_PRIVATE_KEY=${key}`);
console.info(`  PHONE_AGENT_ADDRESS=${address}`);
