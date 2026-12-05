'use client';

import { motion, useTransform, type MotionValue } from 'framer-motion';
import { Fragment } from 'react';
import { drumPositions } from './format';
import styles from './RollingNumber.module.css';

const CELLS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '0'];
/** Each drum holds 11 cells (0 to 9, then 0 again for the wrap), so one digit is 100/11 percent of its height. */
const CELL_PCT = 100 / CELLS.length;
const DIM = 0.2;

export interface RollingNumberProps {
  /** Animated value. The caller owns the motion (spring, tween or jump); this only renders it. */
  value: MotionValue<number>;
  integerDigits: number;
  decimals: number;
  /** Thousands separators. */
  group?: boolean;
  /** Leading zeros sit at low opacity and brighten as the value reaches them, so width never changes. */
  dimLeadingZeros?: boolean;
  className?: string;
}

/**
 * Mechanical drum counter. Every column is a fixed-width window over a strip of digits that moves
 * with translateY only, so a rolling number never reflows its line and never repaints text.
 * Decorative: callers provide the accessible value as text.
 */
export function RollingNumber({
  value,
  integerDigits,
  decimals,
  group = false,
  dimLeadingZeros = true,
  className,
}: RollingNumberProps) {
  const columns = integerDigits + decimals;
  const nodes = [];
  for (let i = 0; i < columns; i += 1) {
    const intIndexFromRight = integerDigits - 1 - i; // 0 for the units column, negative for decimals
    if (i === integerDigits && decimals > 0) {
      nodes.push(
        <span key="point" className={styles.sep}>
          .
        </span>,
      );
    }
    const lead = dimLeadingZeros && intIndexFromRight > 0 ? 10 ** intIndexFromRight : 0;
    nodes.push(
      <Fragment key={i}>
        <Drum value={value} index={i} integerDigits={integerDigits} decimals={decimals} leadThreshold={lead} />
        {group && intIndexFromRight > 0 && intIndexFromRight % 3 === 0 ? (
          <Separator value={value} threshold={dimLeadingZeros ? 10 ** intIndexFromRight : 0} />
        ) : null}
      </Fragment>,
    );
  }
  return (
    <span className={className ? `${styles.number} ${className}` : styles.number} aria-hidden="true">
      {nodes}
    </span>
  );
}

interface DrumProps {
  value: MotionValue<number>;
  index: number;
  integerDigits: number;
  decimals: number;
  leadThreshold: number;
}

function Drum({ value, index, integerDigits, decimals, leadThreshold }: DrumProps) {
  const y = useTransform(value, (v) => `${-(drumPositions(v, integerDigits, decimals)[index] ?? 0) * CELL_PCT}%`);
  const opacity = useTransform(value, (v) => leadOpacity(v, leadThreshold));
  return (
    <motion.span className={styles.window} style={{ opacity }}>
      <motion.span className={styles.strip} style={{ y }}>
        {CELLS.map((d, k) => (
          <span key={k} className={styles.cell}>
            {d}
          </span>
        ))}
      </motion.span>
    </motion.span>
  );
}

function Separator({ value, threshold }: { value: MotionValue<number>; threshold: number }) {
  const opacity = useTransform(value, (v) => leadOpacity(v, threshold));
  return (
    <motion.span className={styles.sep} style={{ opacity }}>
      ,
    </motion.span>
  );
}

/** Brightens a leading column over the last tenth before the value reaches it. */
function leadOpacity(v: number, threshold: number): number {
  if (threshold <= 0 || v >= threshold) return 1;
  const from = threshold * 0.9;
  if (v <= from) return DIM;
  return DIM + ((v - from) / (threshold - from)) * (1 - DIM);
}
