import styles from './Odometer.module.css';

const DIGITS = '0123456789';

/**
 * Rolling digits: each digit is a 0 to 9 strip moved with a transform (GPU only), so the counter
 * rolls up without layout work. Columns follow the final value's mask, so nothing shifts.
 */
export function Odometer({ value, final, prefix = '' }: { value: number; final: number; prefix?: string }) {
  const mask = Math.round(final).toLocaleString('en-US');
  const digitCount = mask.replace(/\D/g, '').length;
  const current = String(Math.max(0, Math.round(value))).padStart(digitCount, '0').slice(-digitCount);
  let d = 0;
  let leading = true;
  return (
    <span className={styles.odo}>
      <span className="visually-hidden">
        {prefix}
        {Math.round(value).toLocaleString('en-US')}
      </span>
      <span className={styles.cols} aria-hidden="true">
        {prefix ? <span className={styles.sym}>{prefix}</span> : null}
        {mask.split('').map((ch, i) => {
          if (!/\d/.test(ch)) {
            return (
              <span key={i} className={styles.sym} data-dim={leading ? 'true' : undefined}>
                {ch}
              </span>
            );
          }
          const digit = Number(current[d]);
          d += 1;
          if (digit !== 0 || d === digitCount) leading = false;
          return (
            <span key={i} className={styles.col} data-dim={leading ? 'true' : undefined} style={{ ['--d' as string]: digit, ['--i' as string]: i }}>
              <span className={styles.strip}>
                {DIGITS.split('').map((n) => (
                  <span key={n}>{n}</span>
                ))}
              </span>
            </span>
          );
        })}
      </span>
    </span>
  );
}
