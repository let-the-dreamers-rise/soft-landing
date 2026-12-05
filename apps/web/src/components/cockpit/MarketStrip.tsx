import { CrashSimulationBanner } from '@/components/CrashSimulationBanner';
import { SimulatedBadge } from '@/components/SimulatedBadge';
import { formatUsd } from '@/lib/voice/format';
import styles from './Cockpit.module.css';

export interface MarketLabels {
  /** "Simulated price" beside every price and HF for this market (Req 2.5). */
  simulatedPrice: boolean;
  /** "Crash simulation" while Crash_Simulation_Mode runs (Req 2.6). */
  crash: boolean;
}

/** Which labels a market needs. A market without a live-oracle flag counts as simulated (fail safe). */
export function marketLabels(view: { priceSimulated?: boolean; crashActive?: boolean } | null): MarketLabels {
  if (!view) return { simulatedPrice: false, crash: false };
  return { simulatedPrice: view.priceSimulated !== false, crash: view.crashActive === true };
}

/** Price readout for the market with its labels. */
export function MarketStrip({ price, labels, pair = 'tBTC / tUSD' }: { price: bigint | null; labels: MarketLabels; pair?: string }) {
  return (
    <div className={styles.market}>
      <div className={styles.marketRow}>
        <span className="label">{pair}</span>
        <span className={`${styles.marketPrice} tnum`}>{price === null ? '—' : formatUsd(price)}</span>
        {labels.simulatedPrice ? <SimulatedBadge subject="price" /> : null}
      </div>
      <CrashSimulationBanner active={labels.crash} reserveSpace />
    </div>
  );
}
