'use client';

import { motion, useReducedMotion, useSpring, useTransform } from 'framer-motion';
import { useEffect, useState, type ReactNode } from 'react';
import { SimulatedBadge } from '@/components/SimulatedBadge';
import { SimulatedLabel } from '@/components/SimulatedLabel';
import { formatHf, hfZone, LIQUIDATION_LINE, RESCUE_LINE, scaleFraction, truncateTo, type HfZone } from './format';
import { RollingNumber } from './RollingNumber';
import styles from './Altimeter.module.css';

/** Largest value the 1-integer-digit drum can show; anything above reads "9.999+". */
const READOUT_MAX = 9.999;

export interface AltimeterProps {
  /** Current Health_Factor (1.0 = liquidation). Pass Infinity for a loan with no debt. */
  hf: number;
  /**
   * Labels the readout as simulated (Requirements 2.5, 21.1). `true` shows the "Simulated price"
   * SimulatedBadge; a string shows a SimulatedLabel with that text instead.
   */
  simulated?: boolean | string;
  /** Hover and screen-reader text for the SimulatedLabel. */
  simulatedDetail?: string;
  /** Rescue_Threshold band. Default 1.05. */
  rescueLine?: number;
  /** Liquidation band. Default 1.00. */
  liquidationLine?: number;
  /** Bottom of the tape. Default 0.90. */
  min?: number;
  /** Top of the tape. Default 1.40. */
  max?: number;
  /** Instrument title. Default "Health factor". */
  label?: string;
  /** Small line under the readout, for example the loan id and market. */
  caption?: ReactNode;
  className?: string;
}

const ZONE_COPY: Record<HfZone, { chip: string; detail: (r: string, l: string) => string }> = {
  safe: { chip: 'Safe', detail: (r) => `Above the ${r} rescue line` },
  mayday: { chip: 'MAYDAY', detail: (r) => `Below ${r}: a rescue round can open` },
  critical: { chip: 'Liquidatable', detail: (_r, l) => `Below ${l}: liquidation auction can open` },
};

/**
 * Cockpit altimeter where altitude is the loan's Health_Factor (Requirement 12.1). A vertical tape
 * with the rescue line (amber) and liquidation line (red), a needle on a critically damped spring,
 * and a drum readout. Every moving part uses transform or opacity only (Requirement 14.3).
 */
export function Altimeter({
  hf,
  simulated,
  simulatedDetail,
  rescueLine = RESCUE_LINE,
  liquidationLine = LIQUIDATION_LINE,
  min = 0.9,
  max = 1.4,
  label = 'Health factor',
  caption,
  className,
}: AltimeterProps) {
  const reduceMotion = useReducedMotion();
  const zone = hfZone(hf, rescueLine, liquidationLine);
  const overRange = !(hf <= READOUT_MAX);
  const target = overRange ? READOUT_MAX : Math.max(0, truncateTo(hf, 3));

  // Critically damped (ratio ~1.08): glides to each new reading with no overshoot, so the needle
  // never dips across a band line that the loan did not actually cross.
  const value = useSpring(target, { stiffness: 70, damping: 18, mass: 1, restDelta: 0.0002 });
  useEffect(() => {
    if (reduceMotion) value.jump(target);
    else value.set(target);
  }, [target, reduceMotion, value]);

  // Needle: the layer is as tall as the tape, so a percentage translate is a fraction of the tape.
  const needleY = useTransform(value, (v) => `${(1 - scaleFraction(v, min, max)) * 100}%`);
  // Lit column: a window slides down to the needle while its contents slide back up and stay put.
  const windowY = needleY;
  const contentY = useTransform(value, (v) => `${-(1 - scaleFraction(v, min, max)) * 100}%`);

  // Trend from the previous reading (React's "store the previous prop in state" pattern).
  const [prevHf, setPrevHf] = useState(hf);
  const [trend, setTrend] = useState<'down' | 'up' | 'flat'>('flat');
  if (hf !== prevHf) {
    setTrend(hf < prevHf ? 'down' : hf > prevHf ? 'up' : 'flat');
    setPrevHf(hf);
  }

  const rescueText = rescueLine.toFixed(2);
  const liqText = liquidationLine.toFixed(2);
  const copy = ZONE_COPY[zone];
  const readable = Number.isFinite(hf) ? formatHf(hf) : 'no debt';
  const pos = (v: number) => `${(1 - scaleFraction(v, min, max)) * 100}%`;

  const ticks = [];
  const steps = Math.round((max - min) / 0.01);
  for (let k = 0; k <= steps; k += 1) {
    const v = Math.round((min + k * 0.01) * 100) / 100;
    const major = Math.round(v * 100) % 10 === 0;
    const mid = !major && Math.round(v * 100) % 5 === 0;
    ticks.push(<span key={k} className={styles.tick} data-size={major ? 'major' : mid ? 'mid' : 'minor'} style={{ top: pos(v) }} />);
  }
  const labels: { v: number; tone?: 'amber' | 'red' }[] = [];
  for (let v = Math.ceil(min * 10) / 10; v <= max + 1e-9; v = Math.round((v + 0.1) * 10) / 10) {
    if (Math.abs(v - liquidationLine) < 0.025 || Math.abs(v - rescueLine) < 0.025) continue;
    labels.push({ v });
  }
  labels.push({ v: liquidationLine, tone: 'red' }, { v: rescueLine, tone: 'amber' });

  const bands = (
    <>
      <span className={styles.band} data-band="critical" style={{ top: pos(liquidationLine), bottom: 0 }} />
      <span className={styles.band} data-band="mayday" style={{ top: pos(rescueLine), bottom: `${scaleFraction(liquidationLine, min, max) * 100}%` }} />
      <span className={styles.band} data-band="safe" style={{ top: 0, bottom: `${scaleFraction(rescueLine, min, max) * 100}%` }} />
    </>
  );

  return (
    <section className={className ? `${styles.panel} ${className}` : styles.panel} data-zone={zone} aria-label="Altimeter">
      <span className={styles.alarm} data-tone="amber" aria-hidden="true" />
      <span className={styles.alarm} data-tone="red" aria-hidden="true" />

      <div
        className={styles.tape}
        role="meter"
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={Number.isFinite(hf) ? Math.min(max, Math.max(min, truncateTo(hf, 3))) : max}
        aria-valuetext={`${label} ${readable}. ${copy.chip === 'MAYDAY' ? 'Mayday' : copy.chip}: ${copy.detail(rescueText, liqText)}.`}
      >
        <div className={styles.scale} aria-hidden="true">
          {labels.map(({ v, tone }) => (
            <span key={v} className={styles.scaleLabel} data-tone={tone} style={{ top: pos(v) }}>
              {v.toFixed(2)}
            </span>
          ))}
        </div>
        <div className={styles.bar} aria-hidden="true">
          <div className={styles.clip}>
            <div className={styles.bands}>{bands}</div>
            <motion.div className={styles.litWindow} style={{ y: windowY }}>
              <motion.div className={styles.litContent} style={{ y: contentY }}>
                {bands}
              </motion.div>
            </motion.div>
          </div>
          {ticks}
          <span className={styles.line} data-tone="amber" style={{ top: pos(rescueLine) }} />
          <span className={styles.line} data-tone="red" style={{ top: pos(liquidationLine) }} />
          <motion.div className={styles.needleLayer} style={{ y: needleY }}>
            <span className={styles.needle} />
          </motion.div>
        </div>
      </div>

      <div className={styles.readout}>
        <div className={styles.head}>
          <span className="label">{label}</span>
          <span className={styles.trend} data-trend={trend} aria-hidden="true">
            <svg viewBox="0 0 10 10" className={styles.trendIcon}>
              <path d="M5 8.5 1.5 3h7Z" fill="currentColor" />
            </svg>
            {trend === 'down' ? 'Descending' : trend === 'up' ? 'Climbing' : 'Level'}
          </span>
        </div>

        <p className={styles.value}>
          <RollingNumber value={value} integerDigits={1} decimals={3} dimLeadingZeros={false} className={styles.drum} />
          <span className={styles.plus} data-on={overRange} aria-hidden="true">
            +
          </span>
          <span className="visually-hidden">{readable}</span>
        </p>

        <div className={styles.statusRow}>
          <span className={styles.chip} role="status">
            <span className={styles.chipDot} aria-hidden="true" />
            {copy.chip}
          </span>
          {simulated === true ? <SimulatedBadge subject="hf" detail={simulatedDetail} /> : null}
          {typeof simulated === 'string' && simulated ? <SimulatedLabel detail={simulatedDetail}>{simulated}</SimulatedLabel> : null}
        </div>
        <p className={styles.detail}>{copy.detail(rescueText, liqText)}</p>

        <dl className={styles.legend}>
          <div>
            <dt>
              <span className={styles.swatch} data-tone="amber" aria-hidden="true" />
              Rescue line
            </dt>
            <dd className="tnum">{rescueText}</dd>
          </div>
          <div>
            <dt>
              <span className={styles.swatch} data-tone="red" aria-hidden="true" />
              Liquidation
            </dt>
            <dd className="tnum">{liqText}</dd>
          </div>
        </dl>
        {caption ? <p className={styles.caption}>{caption}</p> : null}
      </div>
    </section>
  );
}
