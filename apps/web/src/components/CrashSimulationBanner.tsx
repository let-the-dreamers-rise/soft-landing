import styles from './CrashSimulationBanner.module.css';

export const CRASH_SIMULATION_TEXT = 'Crash simulation';

const DEFAULT_DETAIL = 'Scripted price drop on the owner-updated SimulatedFeed on Hedera testnet. Not a market move.';

export interface CrashSimulationBannerProps {
  /** True while Crash_Simulation_Mode runs (SimulatedFeed.crashActive(), or a demo crash path). */
  active: boolean;
  /** 'banner' is a full-width strip with the explanation; 'inline' is a pill for tight rows. */
  variant?: 'banner' | 'inline';
  /**
   * Keep the element in the layout while inactive (hidden with opacity) so the page does not jump
   * when the crash starts. Use it where the hero sequence is filmed.
   */
  reserveSpace?: boolean;
  /** Replaces the explanation text. */
  detail?: string;
  className?: string;
}

/**
 * "Crash simulation" label for the duration of a scripted crash (Requirement 2.6). The status
 * region is always mounted so screen readers announce the label when a crash starts. The stripes
 * animate with transform only and stop under prefers-reduced-motion.
 */
export function CrashSimulationBanner({
  active,
  variant = 'banner',
  reserveSpace = false,
  detail = DEFAULT_DETAIL,
  className,
}: CrashSimulationBannerProps) {
  const show = active || reserveSpace;
  const regionClass = [styles.region, variant === 'inline' ? styles.regionInline : '', className ?? ''].filter(Boolean).join(' ');
  return (
    <div className={regionClass} role="status" aria-live="polite">
      {show ? (
        <div
          className={styles.banner}
          data-variant={variant}
          data-active={active ? 'true' : 'false'}
          aria-hidden={active ? undefined : true}
          title={detail}
        >
          <span className={styles.stripes} aria-hidden="true" />
          <span className={styles.beacon} aria-hidden="true" />
          <span className={styles.title}>{CRASH_SIMULATION_TEXT}</span>
          {variant === 'banner' ? <span className={styles.detail}>{detail}</span> : <span className="visually-hidden">. {detail}</span>}
        </div>
      ) : null}
    </div>
  );
}
