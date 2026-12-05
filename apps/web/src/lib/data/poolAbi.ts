/**
 * The read-only slice of the Lending_Pool and SimulatedFeed ABIs the cockpit uses.
 * Mirrors contracts/src/LendingPool.sol and SimulatedFeed.sol (struct field order matters).
 */
const mandate = {
  type: 'tuple',
  name: 'mandate',
  components: [
    { name: 'maxRescueFeeBps', type: 'uint16' },
    { name: 'targetHF', type: 'uint256' },
    { name: 'autoAccept', type: 'bool' },
    { name: 'autoAcceptHF', type: 'uint256' },
    { name: 'delegate', type: 'address' },
    { name: 'perCommandTopUp', type: 'uint256' },
  ],
} as const;

export const poolReadAbi = [
  {
    type: 'function',
    name: 'getLoan',
    stateMutability: 'view',
    inputs: [{ name: 'loanId', type: 'uint256' }],
    outputs: [
      {
        type: 'tuple',
        name: '',
        components: [
          { name: 'borrower', type: 'address' },
          { name: 'collateral', type: 'uint256' },
          { name: 'debt', type: 'uint256' },
          mandate,
          { name: 'reserve', type: 'uint256' },
          { name: 'openRoundId', type: 'uint256' },
        ],
      },
    ],
  },
  {
    type: 'function',
    name: 'healthFactor',
    stateMutability: 'view',
    inputs: [{ name: 'loanId', type: 'uint256' }],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'getRound',
    stateMutability: 'view',
    inputs: [{ name: 'roundId', type: 'uint256' }],
    outputs: [
      {
        type: 'tuple',
        name: '',
        components: [
          { name: 'loanId', type: 'uint256' },
          { name: 'kind', type: 'uint8' },
          { name: 'state', type: 'uint8' },
          { name: 'finalized', type: 'bool' },
          { name: 'bidCount', type: 'uint8' },
          { name: 'winner', type: 'uint8' },
          { name: 'maxFeeBps', type: 'uint16' },
          { name: 'openedAt', type: 'uint64' },
          { name: 'endTime', type: 'uint64' },
          { name: 'revealEnd', type: 'uint64' },
          { name: 'consentEnd', type: 'uint64' },
          { name: 'drandRound', type: 'uint64' },
          { name: 'targetHF', type: 'uint256' },
        ],
      },
    ],
  },
  {
    type: 'function',
    name: 'getBids',
    stateMutability: 'view',
    inputs: [{ name: 'roundId', type: 'uint256' }],
    outputs: [
      {
        type: 'tuple[]',
        name: 'bids',
        components: [
          { name: 'bidder', type: 'address' },
          { name: 'committedAt', type: 'uint64' },
          { name: 'feeBps', type: 'uint16' },
          { name: 'status', type: 'uint8' },
          { name: 'commitment', type: 'bytes32' },
        ],
      },
    ],
  },
  {
    type: 'function',
    name: 'roundPhase',
    stateMutability: 'view',
    inputs: [{ name: 'roundId', type: 'uint256' }],
    outputs: [{ name: '', type: 'uint8' }],
  },
  {
    type: 'function',
    name: 'winningBid',
    stateMutability: 'view',
    inputs: [{ name: 'roundId', type: 'uint256' }],
    outputs: [
      { name: 'found', type: 'bool' },
      { name: 'index', type: 'uint8' },
      { name: 'bidder', type: 'address' },
      { name: 'feeBps', type: 'uint16' },
    ],
  },
] as const;

export const feedReadAbi = [
  {
    type: 'function',
    name: 'latestPrice',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: 'priceWad', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'isSimulated',
    stateMutability: 'pure',
    inputs: [],
    outputs: [{ name: '', type: 'bool' }],
  },
  {
    type: 'function',
    name: 'crashActive',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'bool' }],
  },
] as const;
