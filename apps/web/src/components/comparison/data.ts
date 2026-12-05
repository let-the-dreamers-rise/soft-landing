/**
 * One typed source of truth for "What today's liquidations fail to do" (Requirement 23.3, 23.4).
 * docs/COMPARISON.md mirrors this file; change both together.
 *
 * Rules for every entry:
 * - Every cell cites at least one source from its row. Primary docs first (protocol docs, governance).
 * - Paraphrase, never quote. If a source does not say it, the cell says "Not documented".
 * - Marks describe the outcome for the borrower, not whether the design is good overall.
 */

/** Date the external facts below were last checked against their sources. */
export const CHECKED_ON = '2026-12-05';
export const CHECKED_ON_LABEL = 'Dec 5, 2026';

/** Outcome for the borrower. `undocumented` means no source we found says either way. */
export type Verdict = 'yes' | 'partial' | 'no' | 'undocumented';

export type CriterionKey = 'value' | 'warned' | 'consent' | 'refund' | 'competition';

export interface Criterion {
  key: CriterionKey;
  /** Column heading. */
  label: string;
  /** The question the column answers. */
  question: string;
}

export interface Source {
  id: string;
  /** Publisher and title, as a reader would search for it. */
  label: string;
  /** Public URL. Absent only for files in this repository. */
  href?: string;
  /** Repository path, for Soft Landing's own sources. */
  repoPath?: string;
}

export interface Cell {
  verdict: Verdict;
  /** Two to four words, shown in the mark. */
  short: string;
  /** One or two plain sentences. */
  detail: string;
  /** Ids of sources in the same row that support this cell. */
  sources: string[];
}

export interface ComparisonRow {
  id: string;
  system: string;
  /** Protocols that use this design. */
  examples: string;
  cells: Record<CriterionKey, Cell>;
  /** Fair credit: what this design does well. */
  doesWell: string;
  /** Status or limits a reader should know (for example a paused market or testnet only). */
  caveat?: string;
  /** Ids of sources in the same row that support `doesWell` and `caveat`. */
  noteSources: string[];
  sources: Source[];
  /** Soft Landing's own row. */
  highlight?: boolean;
}

export const CRITERIA: readonly Criterion[] = [
  { key: 'value', label: 'Who keeps the value', question: 'Who keeps the liquidation value?' },
  { key: 'warned', label: 'Warned', question: 'Is the borrower warned?' },
  { key: 'consent', label: 'Consent', question: 'Does the borrower consent?' },
  { key: 'refund', label: 'Refund', question: 'Is unused bonus refunded to the borrower?' },
  { key: 'competition', label: 'Price competition', question: 'Do liquidators compete on price?' },
];

export const VERDICT_LABEL: Record<Verdict, string> = {
  yes: 'Good for the borrower',
  partial: 'Partly',
  no: 'Not for the borrower',
  undocumented: 'Not documented',
};

// ---------------------------------------------------------------------------
// Sources
// ---------------------------------------------------------------------------

const AAVE_V3_DOCS: Source = {
  id: 'aave-v3-docs',
  label: 'Aave docs: Aave V3 overview',
  href: 'https://aave.com/docs/aave-v3/overview',
};
const AAVE_HELP: Source = {
  id: 'aave-help',
  label: 'Aave Help: Health factor and liquidations',
  href: 'https://aave.com/help/borrowing/liquidations',
};
const AAVE_V4_ENGINE: Source = {
  id: 'aave-v4-engine',
  label: "Aave Labs, Aave governance forum: Overview of Aave V4's liquidation engine (Dec 2025)",
  href: 'https://governance.aave.com/t/overview-of-aave-v4-s-liquidation-engine/23531',
};
const AAVE_LPF: Source = {
  id: 'aave-lpf',
  label: 'LlamaRisk, Aave governance forum: Liquidation Protocol Fee ARFC, Ethereum Core (Aug 2026)',
  href: 'https://governance.aave.com/t/arfc-liquidation-protocol-fee-increase-for-wbtc-weth-and-wsteth-on-aave-v3-ethereum-core/25470',
};
const BONZO_HUB: Source = {
  id: 'bonzo-hub',
  label: 'Bonzo docs: Bonzo Finance overview (Aave v2 on Hedera)',
  href: 'https://docs.bonzo.finance/hub',
};
const BONZO_LIQ: Source = {
  id: 'bonzo-liq',
  label: 'Bonzo docs: Liquidations',
  href: 'https://docs.bonzo.finance/hub/get-started/liquidations',
};
const BONZO_INCIDENT: Source = {
  id: 'bonzo-incident',
  label: 'Bonzo blog: Bonzo Lend incident report (Jul 2026)',
  href: 'https://bonzo.finance/blog/bonzo-lend-incident-report-oracle-provider-exploit',
};
const BONZO_RECOVERY: Source = {
  id: 'bonzo-recovery',
  label: 'Bonzo blog: Recovery portal launch (Nov 2026)',
  href: 'https://bonzo.finance/blog/bonzo-lend-recovery-portal-launch',
};
const MORPHO_PRELIQ_REPO: Source = {
  id: 'morpho-preliq-repo',
  label: 'Morpho on GitHub: pre-liquidation contracts README',
  href: 'https://github.com/morpho-org/pre-liquidation',
};
const MORPHO_PRELIQ_BLOG: Source = {
  id: 'morpho-preliq-blog',
  label: 'Morpho blog: Introducing pre-liquidations',
  href: 'https://morpho.org/blog/introducing-pre-liquidations-enhanced-loan-management-on-morpho/',
};
const MORPHO_LIQ: Source = {
  id: 'morpho-liq',
  label: 'Morpho docs: Liquidation',
  href: 'https://docs.morpho.org/learn/concepts/liquidation/',
};
const SVR_DOCS: Source = {
  id: 'svr-docs',
  label: 'Chainlink docs: Smart Value Recapture (SVR) feeds',
  href: 'https://docs.chain.link/data-feeds/svr-feeds',
};
const SVR_AAVE: Source = {
  id: 'svr-aave',
  label: 'TokenLogic, Aave governance forum: SVR expansion ARFC (Jul 2026)',
  href: 'https://governance.aave.com/t/arfc-svr-expansion-next-phase-of-multi-network-expansion/25332',
};
const EULER_LIQ: Source = {
  id: 'euler-liq',
  label: 'Euler docs: Liquidations',
  href: 'https://docs.euler.finance/learn/liquidations/',
};
const AAVE_V4_DOCS: Source = {
  id: 'aave-v4-docs',
  label: 'Aave docs: Aave V4 liquidations',
  href: 'https://aave.com/docs/aave-v4/positions/liquidations',
};
const SL_POOL: Source = {
  id: 'sl-pool',
  label: 'Soft Landing: LendingPool contract',
  repoPath: 'contracts/src/LendingPool.sol',
};
const SL_SPEC: Source = {
  id: 'sl-spec',
  label: 'Soft Landing spec: Requirements 3, 4, 8, 9, 15 and 23',
  repoPath: '.kiro/specs/soft-landing/requirements.md',
};

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

export const COMPARISON_ROWS: readonly ComparisonRow[] = [
  {
    id: 'fixed-bonus',
    system: 'Fixed-bonus liquidation',
    examples: 'Aave V3, Bonzo (Aave v2 fork on Hedera)',
    cells: {
      value: {
        verdict: 'no',
        short: 'Liquidator',
        detail:
          'The liquidator repays debt and takes collateral at a fixed per-asset discount. On Aave V3 Ethereum Core, a protocol fee of usually 10% of that bonus (20% for USDC and DAI) goes to the Aave treasury.',
        sources: ['aave-v3-docs', 'aave-lpf', 'bonzo-liq'],
      },
      warned: {
        verdict: 'no',
        short: 'No',
        detail:
          "The protocol has no warning step: any account may liquidate once the health factor is below 1. Bonzo's docs point borrowers to third-party alert tools such as HAL.",
        sources: ['aave-v3-docs', 'bonzo-liq'],
      },
      consent: {
        verdict: 'no',
        short: 'No',
        detail: 'Liquidation is permissionless. The borrower is not asked.',
        sources: ['aave-v3-docs', 'bonzo-liq'],
      },
      refund: {
        verdict: 'no',
        short: 'No',
        detail:
          'The whole bonus stays with the liquidator. Aave V3 lets a liquidator repay up to 50% of the debt (100% at health factor 0.95 or below, or on positions under $2,000) even when less would restore the loan. Bonzo allows up to 50%.',
        sources: ['aave-help', 'aave-v4-engine', 'bonzo-liq'],
      },
      competition: {
        verdict: 'no',
        short: 'Speed, not price',
        detail:
          "The bonus is fixed, so liquidators race to be first with high-priority transactions. Bonzo's docs describe the same bot race and note that Hedera's fair transaction ordering limits MEV.",
        sources: ['aave-help', 'bonzo-liq', 'bonzo-hub'],
      },
    },
    doesWell:
      'Simple and well tested. Aave Labs describes it as effective at protecting the protocol from bad debt, which is the job it was built for.',
    caveat:
      'Bonzo Lend has been paused since a third-party oracle exploit on July 11, 2026. Its recovery portal opened on November 12, 2026.',
    noteSources: ['aave-v4-engine', 'bonzo-hub', 'bonzo-incident', 'bonzo-recovery'],
    sources: [AAVE_V3_DOCS, AAVE_HELP, AAVE_V4_ENGINE, AAVE_LPF, BONZO_HUB, BONZO_LIQ, BONZO_INCIDENT, BONZO_RECOVERY],
  },
  {
    id: 'morpho-pre-liquidation',
    system: 'Pre-liquidation',
    examples: 'Morpho',
    cells: {
      value: {
        verdict: 'no',
        short: 'Liquidator',
        detail:
          'The liquidator receives the incentive factor the borrower chose in advance. The borrower pays less only if they picked a lower incentive than the market default.',
        sources: ['morpho-preliq-repo', 'morpho-preliq-blog'],
      },
      warned: {
        verdict: 'no',
        short: 'No',
        detail:
          'No warning step is documented. The protection is that a smaller liquidation starts earlier, at the borrower-set pre-liquidation LTV, before the market cliff.',
        sources: ['morpho-preliq-repo'],
      },
      consent: {
        verdict: 'yes',
        short: 'In advance',
        detail:
          'Yes, once: the borrower authorises a contract with fixed parameters. Each later pre-liquidation runs without asking.',
        sources: ['morpho-preliq-blog', 'morpho-preliq-repo'],
      },
      refund: {
        verdict: 'no',
        short: 'No',
        detail: 'Nothing is refunded. The liquidator keeps the pre-set incentive.',
        sources: ['morpho-preliq-repo'],
      },
      competition: {
        verdict: 'partial',
        short: 'Only if set up',
        detail:
          'There is no bidding. With fixed parameters, liquidators race at the borrower-set incentive, first come, first served. If the borrower sets a rising incentive (preLIF1 < preLIF2), it works like a quasi-Dutch auction.',
        sources: ['morpho-preliq-repo', 'morpho-liq'],
      },
    },
    doesWell:
      'Puts the borrower in charge of the terms: lower penalties, partial deleveraging and health-based incentives, with any oracle including SVR. Audited by Spearbit and ABDK, key properties formally verified with Certora, and falls back to the normal liquidation if no one acts.',
    noteSources: ['morpho-preliq-blog', 'morpho-preliq-repo'],
    sources: [MORPHO_PRELIQ_REPO, MORPHO_PRELIQ_BLOG, MORPHO_LIQ],
  },
  {
    id: 'chainlink-svr',
    system: 'Oracle value recapture',
    examples: 'Chainlink SVR, used by Aave',
    cells: {
      value: {
        verdict: 'no',
        short: 'Liquidator, protocol, oracle',
        detail:
          'Searchers bid for the right to liquidate right after a price update. On Aave the winning bid is split 65% to the Aave DAO and 35% to Chainlink (on Ethereum, 10% of each winning bid first goes to the block builder), and the liquidator keeps the bonus minus its bid.',
        sources: ['svr-docs', 'svr-aave'],
      },
      warned: {
        verdict: 'no',
        short: 'No',
        detail: 'SVR changes who captures the liquidation, not when it happens. No borrower warning is part of it.',
        sources: ['svr-docs'],
      },
      consent: {
        verdict: 'no',
        short: 'No',
        detail:
          'The protocol chooses the feed (on Base and Ink, SVR is on by default and protocols can opt out). The borrower is not asked.',
        sources: ['svr-docs'],
      },
      refund: {
        verdict: 'no',
        short: 'No',
        detail: 'Recaptured value goes to the protocol and to Chainlink. None goes to the liquidated borrower.',
        sources: ['svr-docs', 'svr-aave'],
      },
      competition: {
        verdict: 'yes',
        short: 'Auction',
        detail:
          'Yes. Searchers bid through Flashbots MEV-Share on Ethereum or Atlas on Base, Arbitrum, BNB Chain and other chains, and the highest payment wins.',
        sources: ['svr-docs'],
      },
    },
    doesWell:
      "Wins back value that used to leak to block builders. Aave's SVR markets processed about $877.6M of liquidations and recaptured $21.3M, $13.9M of it for the Aave DAO, with about 89% recapture on Base and Arbitrum. Falls back to the standard feed if the private route fails.",
    noteSources: ['svr-aave', 'svr-docs'],
    sources: [SVR_DOCS, SVR_AAVE],
  },
  {
    id: 'dutch-auction',
    system: 'Dutch-auction liquidation',
    examples: 'Euler; Aave V4 uses a similar health-based bonus',
    cells: {
      value: {
        verdict: 'no',
        short: 'Liquidator',
        detail:
          'The liquidator takes collateral at a discount that starts at zero and grows as health worsens, up to a cap set for each vault.',
        sources: ['euler-liq'],
      },
      warned: {
        verdict: 'no',
        short: 'No',
        detail:
          'No warning step is documented. An optional cool-off time delays liquidation after the last successful status check; it does not notify the borrower.',
        sources: ['euler-liq'],
      },
      consent: {
        verdict: 'no',
        short: 'No',
        detail: 'Any liquidator may act once the account is eligible. The borrower is not asked.',
        sources: ['euler-liq'],
      },
      refund: {
        verdict: 'partial',
        short: 'No, but a smaller penalty',
        detail:
          'Nothing is refunded. Because the discount starts at zero, a loan liquidated just past the threshold loses less than under a fixed bonus.',
        sources: ['euler-liq'],
      },
      competition: {
        verdict: 'yes',
        short: 'Falling-price auction',
        detail:
          'Yes, implicitly: the first liquidator to accept the current discount wins, so competition finds the lowest bonus the market will take.',
        sources: ['euler-liq'],
      },
    },
    doesWell:
      'Stops overpaying liquidators for loans that are only slightly unhealthy. Aave V4, live on Ethereum since March 30, 2026, moved the same way: a bonus that rises as health falls, and repayment only up to a target health factor.',
    noteSources: ['euler-liq', 'aave-v4-engine', 'aave-v4-docs', 'svr-aave'],
    sources: [EULER_LIQ, AAVE_V4_ENGINE, AAVE_V4_DOCS, SVR_AAVE],
  },
  {
    id: 'soft-landing',
    system: 'Rescue auction',
    examples: 'Soft Landing (this project)',
    highlight: true,
    cells: {
      value: {
        verdict: 'yes',
        short: 'Borrower and cheapest bidder',
        detail:
          "Above health factor 1, the winning rescuer earns its bid fee, capped by the borrower's mandate below the 10% maximum bonus. Below 1, the liquidator keeps its bid discount and the rest of the bonus goes to the borrower.",
        sources: ['sl-spec', 'sl-pool'],
      },
      warned: {
        verdict: 'yes',
        short: 'Phone call',
        detail:
          "When health factor drops below 1.05, a Mayday opens a 30-second rescue round and the borrower's voice agent calls them.",
        sources: ['sl-spec', 'sl-pool'],
      },
      consent: {
        verdict: 'yes',
        short: 'Spoken "land it"',
        detail:
          'The borrower says "land it" within the consent window, or sets auto-accept in their on-chain mandate in advance. The voice agent can never exceed the mandate.',
        sources: ['sl-spec', 'sl-pool'],
      },
      refund: {
        verdict: 'yes',
        short: 'Yes',
        detail:
          'By design: in a liquidation auction, the maximum bonus minus the winning discount is paid back to the borrower. This path is specified (Requirement 15) and not yet in the contract.',
        sources: ['sl-spec'],
      },
      competition: {
        verdict: 'yes',
        short: 'Sealed-bid auction',
        detail:
          'Rescuer agents post bids sealed with drand timelock encryption. Nobody can read them before the round ends, and the lowest valid fee wins.',
        sources: ['sl-spec'],
      },
    },
    doesWell:
      'Gives the borrower a warning, a choice and the leftover value, with prices set by competition. A configurable protocol fee (off by default, capped at 20%) applies to rescue fees and refunds, never to principal.',
    caveat:
      'Hedera testnet only and unaudited, with a labelled simulated price feed. Rescue rounds and the protocol fee are in the contract; the liquidation auction and refund are specified but not yet built. It has not run at mainnet scale.',
    noteSources: ['sl-pool', 'sl-spec'],
    sources: [SL_SPEC, SL_POOL],
  },
];
