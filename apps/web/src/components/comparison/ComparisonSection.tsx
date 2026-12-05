import {
  CHECKED_ON,
  CHECKED_ON_LABEL,
  COMPARISON_ROWS,
  CRITERIA,
  VERDICT_LABEL,
  type ComparisonRow,
  type Source,
  type Verdict,
} from './data';
import styles from './ComparisonSection.module.css';

interface NumberedSource extends Source {
  n: number;
}

/** Numbers every source once, in order of first appearance, so cells and the list share numbers. */
function numberSources(rows: readonly ComparisonRow[]): Map<string, NumberedSource> {
  const numbered = new Map<string, NumberedSource>();
  for (const row of rows) {
    for (const source of row.sources) {
      if (!numbered.has(source.id)) numbered.set(source.id, { ...source, n: numbered.size + 1 });
    }
  }
  return numbered;
}

function VerdictIcon({ verdict }: { verdict: Verdict }) {
  return (
    <svg className={styles.icon} viewBox="0 0 12 12" aria-hidden="true">
      {verdict === 'yes' ? <path d="M2.5 6.4 5 8.8 9.6 3.4" /> : null}
      {verdict === 'no' ? <path d="M3.2 3.2 8.8 8.8M8.8 3.2 3.2 8.8" /> : null}
      {verdict === 'partial' ? <path d="M2.8 6h6.4" /> : null}
      {verdict === 'undocumented' ? <circle cx="6" cy="6" r="3.2" /> : null}
    </svg>
  );
}

function SourceRefs({ ids, sources }: { ids: string[]; sources: Map<string, NumberedSource> }) {
  return (
    <span className={styles.refs}>
      {ids.map((id) => {
        const source = sources.get(id);
        if (!source) return null;
        const external = Boolean(source.href);
        return (
          <sup key={id}>
            <a
              href={source.href ?? `#cmp-src-${source.n}`}
              {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
              aria-label={`Source ${source.n}: ${source.label}${external ? ' (opens in a new tab)' : ''}`}
            >
              {source.n}
            </a>
          </sup>
        );
      })}
    </span>
  );
}

/**
 * "What today's liquidations fail to do" (Requirement 23.4). One semantic table rendered from
 * ./data.ts: a table at desktop widths, stacked cards below 72rem with no horizontal scroll.
 * Explicit ARIA roles keep table semantics when the cards switch table elements to block layout.
 */
export function ComparisonSection() {
  const sources = numberSources(COMPARISON_ROWS);

  return (
    <section id="compare" className={styles.section} aria-labelledby="compare-title">
      <header className={styles.head}>
        <p className="label">
          <span className={styles.index}>03</span> Why it matters
        </p>
        <h2 id="compare-title" className={styles.title}>
          What today&rsquo;s liquidations fail to do
        </h2>
        <p className={styles.lede}>
          Five ways lending protocols handle a loan near liquidation, asked five questions from the borrower&rsquo;s
          side. Every answer cites its source.
        </p>
      </header>

      <div className={styles.panel}>
        <div className={styles.meta}>
          <ul className={styles.legend} aria-label="Legend: marks show the outcome for the borrower">
            {(['yes', 'partial', 'no'] as const).map((v) => (
              <li key={v} className={styles.legendItem} data-verdict={v}>
                <VerdictIcon verdict={v} />
                {VERDICT_LABEL[v]}
              </li>
            ))}
          </ul>
          <p className={styles.checked}>
            Sources checked <time dateTime={CHECKED_ON}>{CHECKED_ON_LABEL}</time>
          </p>
        </div>

        <table className={styles.table} role="table">
          <caption className="visually-hidden">
            Comparison of liquidation designs: who keeps the liquidation value, whether the borrower is warned, whether
            the borrower consents, whether unused bonus is refunded, and whether liquidators compete on price.
          </caption>
          <thead className={styles.thead} role="rowgroup">
            <tr role="row">
              <th scope="col" role="columnheader" className={styles.colSystem}>
                Design
              </th>
              {CRITERIA.map((c) => (
                <th key={c.key} scope="col" role="columnheader" className={styles[`col_${c.key}`]}>
                  <abbr title={c.question} className={styles.colAbbr}>
                    {c.label}
                  </abbr>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className={styles.tbody} role="rowgroup">
            {COMPARISON_ROWS.map((row) => (
              <tr
                key={row.id}
                role="row"
                className={row.highlight ? `${styles.row} ${styles.highlight}` : styles.row}
                data-row={row.id}
              >
                <th scope="row" role="rowheader" className={styles.system}>
                  {row.highlight ? <span className={styles.ours}>Ours</span> : null}
                  <span className={styles.systemName}>{row.system}</span>
                  <span className={styles.examples}>{row.examples}</span>
                </th>
                {CRITERIA.map((c) => {
                  const cell = row.cells[c.key];
                  return (
                    <td key={c.key} role="cell" className={styles.cell} data-verdict={cell.verdict}>
                      <span className={styles.cellLabel}>{c.question}</span>
                      <span className={styles.mark}>
                        <VerdictIcon verdict={cell.verdict} />
                        <span>{cell.short}</span>
                        <span className="visually-hidden"> ({VERDICT_LABEL[cell.verdict]})</span>
                      </span>
                      <span className={styles.detail}>
                        {cell.detail}
                        <SourceRefs ids={cell.sources} sources={sources} />
                      </span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className={styles.footer}>
        <section className={styles.notes} aria-labelledby="compare-credit-title">
          <h3 id="compare-credit-title" className={styles.subTitle}>
            What each does well
          </h3>
          <ul className={styles.noteList}>
            {COMPARISON_ROWS.map((row) => (
              <li key={row.id} className={row.highlight ? `${styles.note} ${styles.noteOurs}` : styles.note}>
                <p className={styles.noteName}>
                  {row.system} <span className={styles.noteExamples}>({row.examples})</span>
                </p>
                <p className={styles.noteText}>
                  {row.doesWell}
                  {row.caveat ? null : <SourceRefs ids={row.noteSources} sources={sources} />}
                </p>
                {row.caveat ? (
                  <p className={styles.caveat}>
                    {row.caveat}
                    <SourceRefs ids={row.noteSources} sources={sources} />
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        </section>

        <section className={styles.sources} aria-labelledby="compare-sources-title">
          <h3 id="compare-sources-title" className={styles.subTitle}>
            Sources
          </h3>
          <ol className={styles.sourceList}>
            {[...sources.values()].map((s) => (
              <li key={s.id} id={`cmp-src-${s.n}`} className={styles.sourceItem}>
                <span className={`tnum ${styles.sourceN}`}>{s.n}</span>
                {s.href ? (
                  <a href={s.href} target="_blank" rel="noopener noreferrer">
                    {s.label}
                    <span aria-hidden="true"> ↗</span>
                    <span className="visually-hidden"> (opens in a new tab)</span>
                  </a>
                ) : (
                  <span>
                    {s.label}, <code className={styles.path}>{s.repoPath}</code> in this repository
                  </span>
                )}
              </li>
            ))}
          </ol>
        </section>
      </div>
    </section>
  );
}
