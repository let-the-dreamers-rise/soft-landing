import type { ReactNode } from 'react';
import styles from './Slot.module.css';

interface SlotProps {
  /** Instrument index shown in the corner, e.g. "01". */
  index: string;
  eyebrow: string;
  title: string;
  description?: ReactNode;
  /** Short status for the empty state, e.g. "No round open". */
  status: string;
  children?: ReactNode;
  className?: string;
  /** Landmark id so later tasks can mount live instruments here. */
  id?: string;
}

/**
 * Instrument panel frame. In this scaffold it holds an honest empty state; the altimeter,
 * bid feed and comparison table mount into the same frame in later tasks.
 */
export function Slot({ index, eyebrow, title, description, status, children, className, id }: SlotProps) {
  const headingId = id ? `${id}-title` : undefined;
  return (
    <section id={id} aria-labelledby={headingId} className={className ? `${styles.slot} ${className}` : styles.slot}>
      <span className={styles.corner} data-pos="tl" aria-hidden="true" />
      <span className={styles.corner} data-pos="tr" aria-hidden="true" />
      <span className={styles.corner} data-pos="bl" aria-hidden="true" />
      <span className={styles.corner} data-pos="br" aria-hidden="true" />
      <header className={styles.head}>
        <p className="label">
          <span className={styles.index}>{index}</span> {eyebrow}
        </p>
        <p className={styles.status}>
          <span className={styles.statusDot} aria-hidden="true" />
          {status}
        </p>
      </header>
      <h2 id={headingId} className={styles.title}>
        {title}
      </h2>
      {description ? <p className={styles.description}>{description}</p> : null}
      <div className={styles.body}>{children}</div>
    </section>
  );
}
