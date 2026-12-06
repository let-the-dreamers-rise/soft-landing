/**
 * Crash_Replay (Requirement 17): the real Dec 3, 2026 crash, from public chain logs.
 *
 * Data: apps/web/src/data/crashReplay.json, produced by `pnpm --filter @soft-landing/services
 * crash:replay` with read-only eth_getLogs calls. Every chain figure shows its contract and block
 * range; every Sentora figure links the Blockster article; any value priced with an oracle that was
 * not read at the liquidation block carries an "Estimate" label.
 */
import data from '@/data/crashReplay.json';
import styles from './CrashReplay.module.css';

type Summary = {
  key: string;
  label: string;
  chain: 'base' | 'ethereum' | 'arbitrum';
  contract: string;
  fromBlock: number;
  toBlock: number;
  count: number;
  totalUsd: number;
  estimate: boolean;
  pricingNote: string;
  topTxs: { url: string; repaidUsd: number; timestamp: number }[];
};

type Replay = {
  generatedAt: string;
  method: string;
  window: { startUtc: string; endUtc: string };
  summaries: Summary[];
  dayTotals: { protocol: 'morpho' | 'aave-v3'; count: number; totalUsd: number }[];
  sentora: { source: string; liquidatedTwoHoursUsd: number; morphoCbbtcUsdcUsd: number; hfBelow11: { fromUsd: number; peakUsd: number; backToUsd: number } };
};

const EXPLORER: Record<Summary['chain'], string> = { base: 'https://basescan.org', ethereum: 'https://etherscan.io', arbitrum: 'https://arbiscan.io' };

function usd(v: number): string {
  if (v >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `$${(v / 1e6).toFixed(1)}M`;
  if (v >= 1e3) return `$${(v / 1e3).toFixed(0)}K`;
  return `$${v.toFixed(0)}`;
}

function utc(iso: string): string {
  return `${iso.slice(11, 16)} UTC`;
}

export function CrashReplay() {
  const replay = data as Replay;
  const s = replay.sentora;
  const chainTotal = replay.summaries.reduce((a, x) => a + x.totalUsd, 0);
  const chainCount = replay.summaries.reduce((a, x) => a + x.count, 0);
  const anyEstimate = replay.summaries.some((x) => x.estimate && x.count > 0);
  const morphoDay = replay.dayTotals?.find((d) => d.protocol === 'morpho');
  const txs = replay.summaries.flatMap((x) => x.topTxs.map((t) => ({ ...t, label: x.label }))).sort((a, b) => b.repaidUsd - a.repaidUsd).slice(0, 8);

  return (
    <section className={styles.replay} aria-labelledby="crash-title">
      <header className={styles.head}>
        <p className="label">Dec 3, 2026 · replayed from public chain logs</p>
        <h2 id="crash-title" className={styles.title}>
          Two hours. <span className={styles.danger}>{chainCount.toLocaleString('en-US')} liquidations</span> we can count on chain.
        </h2>
        <p className={styles.lede}>
          Between {utc(replay.window.startUtc)} and {utc(replay.window.endUtc)} on Dec 3, the busiest two hours of the crash, these
          contracts liquidated <span className={`tnum ${styles.strong}`}>{usd(chainTotal)}</span> of debt
          {anyEstimate && <span className={styles.estimate}>Estimate</span>}. Every one was a standard liquidation: the
          protocol’s bonus went to the liquidator, and no borrower was asked first.
        </p>
      </header>

      <div className={styles.grid}>
        {replay.summaries.map((x) => (
          <article key={x.key} className={styles.card} data-empty={x.count === 0}>
            <p className="label">{x.label}</p>
            <p className={styles.big}>
              <span className="tnum">{x.count.toLocaleString('en-US')}</span>
              <span className={styles.unit}>liquidations</span>
            </p>
            <p className={styles.total}>
              <span className="tnum">{usd(x.totalUsd)}</span> debt repaid
              {x.estimate && <span className={styles.estimate}>Estimate</span>}
            </p>
            <p className={styles.source}>
              <a href={`${EXPLORER[x.chain]}/address/${x.contract}`} target="_blank" rel="noreferrer">
                {x.contract.slice(0, 6)}…{x.contract.slice(-4)}
              </a>{' '}
              · blocks{' '}
              <a href={`${EXPLORER[x.chain]}/block/${x.fromBlock}`} target="_blank" rel="noreferrer" className="tnum">
                {x.fromBlock.toLocaleString('en-US')}
              </a>
              –
              <a href={`${EXPLORER[x.chain]}/block/${x.toBlock}`} target="_blank" rel="noreferrer" className="tnum">
                {x.toBlock.toLocaleString('en-US')}
              </a>
            </p>
            <p className={styles.note}>{x.pricingNote}</p>
          </article>
        ))}
      </div>

      {morphoDay && (
        <p className={styles.day}>
          <span className="label">Whole day, on chain</span>
          <strong className="tnum">{usd(morphoDay.totalUsd)}</strong>
          <span>
            repaid in {morphoDay.count.toLocaleString('en-US')} liquidations in Morpho cbBTC/USDC on Base over Dec 3 (UTC). Sentora
            reported $92.1M for this market.
          </span>
        </p>
      )}

      <div className={styles.split}>
        <div className={styles.txs}>
          <p className="label">Largest liquidations in the window</p>
          <ol>
            {txs.map((t, i) => (
              <li key={`${t.url}-${i}`}>
                <a href={t.url} target="_blank" rel="noreferrer">
                  <span className="tnum">{usd(t.repaidUsd)}</span>
                  <span className={styles.txMeta}>
                    {t.label} · {new Date(t.timestamp * 1000).toISOString().slice(11, 19)} UTC
                  </span>
                </a>
              </li>
            ))}
          </ol>
        </div>
        <aside className={styles.sentora}>
          <p className="label">Sentora’s count across DeFi lending</p>
          <dl>
            <div>
              <dt className="tnum">{usd(s.liquidatedTwoHoursUsd)}</dt>
              <dd>liquidated in two hours</dd>
            </div>
            <div>
              <dt className="tnum">{usd(s.morphoCbbtcUsdcUsd)}</dt>
              <dd>in Morpho cbBTC/USDC on Base alone</dd>
            </div>
            <div>
              <dt className="tnum">
                {usd(s.hfBelow11.fromUsd)} → {usd(s.hfBelow11.peakUsd)}
              </dt>
              <dd>of debt below health factor 1.1 in five hours, back to {usd(s.hfBelow11.backToUsd)} within six</dd>
            </div>
          </dl>
          <a href={s.source} target="_blank" rel="noreferrer" className={styles.sourceLink}>
            Source: Blockster, citing Sentora data
          </a>
        </aside>
      </div>
      <p className={styles.method}>
        {replay.method} Our chain figures cover the contracts listed; Sentora’s cover more markets and a different time window,
        so the two do not have to match.
      </p>
    </section>
  );
}
