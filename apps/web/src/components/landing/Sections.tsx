import Link from 'next/link';
import type { ReactNode } from 'react';
import { AGENT_COUNT, DEC3_SOURCE, PROOF_LINKS } from '@/lib/proof';
import styles from './Sections.module.css';

const external = { target: '_blank', rel: 'noopener noreferrer' } as const;

export function SectionHead({
  index,
  eyebrow,
  title,
  lede,
  id,
}: {
  index: string;
  eyebrow: string;
  title: ReactNode;
  lede?: ReactNode;
  id: string;
}) {
  return (
    <header className={`reveal ${styles.head}`}>
      <p className={styles.eyebrow}>
        <span className={styles.index}>{index}</span>
        <span className={styles.rule} aria-hidden="true" />
        {eyebrow}
      </p>
      <h2 id={id} className={styles.title}>
        {title}
      </h2>
      {lede ? <p className={styles.lede}>{lede}</p> : null}
    </header>
  );
}

/* ---------- 01 The problem ---------- */
export function ProblemSection() {
  return (
    <section className={`container ${styles.section}`} aria-labelledby="problem-title">
      <SectionHead
        index="01"
        eyebrow="The problem"
        id="problem-title"
        title={
          <>
            On Dec 3, <span className={styles.danger}>$171M</span> of loans hit the ground in two hours.{' '}
            <span className={styles.muted}>Nobody asked the borrowers.</span>
          </>
        }
      />
      <div className={styles.problemGrid}>
        <ul className={styles.facts}>
          <li className={`reveal ${styles.fact}`}>
            <span className={styles.factValue}>$92.1M</span>
            <span className={styles.factText}>liquidated in one Morpho cbBTC/USDC market on Base.</span>
          </li>
          <li className={`reveal ${styles.fact}`}>
            <span className={styles.factValue}>$5.31B → $6.35B</span>
            <span className={styles.factText}>of debt sat below health factor 1.1 within five hours.</span>
          </li>
          <li className={`reveal ${styles.fact}`}>
            <span className={styles.factValue}>$5.45B</span>
            <span className={styles.factText}>
              six hours later: many loans came close, then recovered. Those could have been rescued.
            </span>
          </li>
          <li className={styles.factSource}>
            Source:{' '}
            <a href={DEC3_SOURCE} {...external}>
              Blockster, citing Sentora<span className="visually-hidden"> (opens in a new tab)</span>
            </a>{' '}
            · <Link href="/crash">Recount it from public chain logs</Link>
          </li>
        </ul>

        <figure className={`reveal ${styles.flow}`}>
          <figcaption className={styles.flowCaption}>Where the liquidation bonus goes</figcaption>
          <div className={styles.flowRow}>
            <p className={styles.flowName}>Fixed-bonus liquidation</p>
            <div className={styles.bar} data-tone="danger" aria-hidden="true">
              <span style={{ width: '100%' }} />
            </div>
            <p className={styles.flowNote}>The liquidator keeps the whole fixed bonus. The borrower gets no warning and no say.</p>
          </div>
          <div className={styles.flowRow}>
            <p className={styles.flowName}>Soft Landing rescue</p>
            <div className={styles.bar} data-tone="safe" aria-hidden="true">
              <span style={{ width: '6%' }} />
              <i style={{ width: '94%' }} />
            </div>
            <p className={styles.flowNote}>
              Agents compete on the fee in a sealed round. The borrower keeps the rest, and says yes first.
            </p>
          </div>
          <p className={styles.flowFoot}>Shapes, not to scale. Sourced, protocol-by-protocol detail is in the comparison below.</p>
        </figure>
      </div>
    </section>
  );
}

/* ---------- 02 How it works ---------- */
const STEPS = [
  {
    n: '1',
    title: 'Mayday',
    body: 'A watcher sees your health factor cross 1.05. It opens a 30-second rescue round on Hedera and your agent calls your phone.',
    tag: 'HF < 1.05 · phone rings',
    art: 'mayday',
  },
  {
    n: '2',
    title: 'Sealed bids',
    body: 'Rescuer agents post their fee encrypted to the round’s drand beacon. Nobody can read a bid early, not even us. At zero, every bid decrypts.',
    tag: 'drand tlock · HCS',
    art: 'sealed',
  },
  {
    n: '3',
    title: 'Land it',
    body: 'You say “land it” and confirm. The cheapest valid rescue settles inside your on-chain mandate. If nobody rescues, a sealed liquidation refunds the unused bonus.',
    tag: 'voice consent · mandate',
    art: 'land',
  },
] as const;

function StepArt({ kind }: { kind: (typeof STEPS)[number]['art'] }) {
  if (kind === 'mayday') {
    return (
      <div className={styles.artMayday} aria-hidden="true">
        <span className={styles.ring} />
        <span className={styles.ring} />
        <span className={styles.phone}>
          <svg viewBox="0 0 24 24" width="22" height="22">
            <path
              d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.46.57 3.58a1 1 0 0 1-.25 1z"
              fill="currentColor"
            />
          </svg>
        </span>
        <span className={styles.hfTag}>HF 1.031</span>
      </div>
    );
  }
  if (kind === 'sealed') {
    return (
      <div className={styles.artSealed} aria-hidden="true">
        {['q8Zk1/xT+e4LmR0aPw', 'Vb7+Hn3QeYc9/dTs2K', 'Lr0uXf5=Gq1sWm8NhA'].map((c, i) => (
          <span key={c} className={styles.cipherLine} style={{ ['--r' as string]: i }}>
            {c}
          </span>
        ))}
        <span className={styles.lock}>sealed until the round ends</span>
      </div>
    );
  }
  return (
    <div className={styles.artLand} aria-hidden="true">
      <span className={styles.wave}>
        {Array.from({ length: 14 }, (_, i) => (
          <i key={i} style={{ ['--b' as string]: i }} />
        ))}
      </span>
      <span className={styles.said}>“Land it.”</span>
      <span className={styles.check}>✓ settled</span>
    </div>
  );
}

export function HowItWorks() {
  return (
    <section className={`container ${styles.section}`} aria-labelledby="how-title">
      <SectionHead
        index="02"
        eyebrow="How it works"
        id="how-title"
        title={
          <>
            Three steps from <span className={styles.danger}>free fall</span> to <span className={styles.safe}>soft landing.</span>
          </>
        }
      />
      <ol className={styles.steps}>
        {STEPS.map((s) => (
          <li key={s.n} className={`reveal ${styles.stepCard}`}>
            <StepArt kind={s.art} />
            <div className={styles.stepBody}>
              <p className={styles.stepN}>
                <span>Step {s.n}</span>
                <span className={styles.stepTag}>{s.tag}</span>
              </p>
              <h3 className={styles.stepTitle}>{s.title}</h3>
              <p className={styles.stepText}>{s.body}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

/* ---------- 03 Live cockpit frame ---------- */
export function CockpitFrame({ children }: { children: ReactNode }) {
  return (
    <section className={`container ${styles.section}`} aria-label="Live cockpit">
      <SectionHead
        index="03"
        eyebrow="Live on Hedera testnet"
        id="cockpit-section-title"
        title={
          <>
            Do not take our word for it. <span className={styles.muted}>Crash one yourself.</span>
          </>
        }
        lede="Judge mode opens a real test loan on Hedera testnet, funded by the project. Crash its simulated price and watch real agents bid on it. Every step links to HashScan."
      />
      <div id="cockpit" className={styles.device}>
        <div className={styles.deviceBar} aria-hidden="true">
          <span className={styles.lights}>
            <i />
            <i />
            <i />
          </span>
          <span className={styles.deviceUrl}>cockpit · hedera testnet · chain 296</span>
          <span className={styles.deviceLive}>
            <i /> live
          </span>
        </div>
        <div className={styles.deviceBody}>{children}</div>
      </div>
    </section>
  );
}

/* ---------- 04 Proof strip ---------- */
export function ProofStrip() {
  return (
    <section className={`container ${styles.section}`} aria-labelledby="proof-title">
      <SectionHead
        index="04"
        eyebrow="Proof, not promises"
        id="proof-title"
        title={
          <>
            Every bid, decision and settlement is <span className={styles.safe}>public.</span>
          </>
        }
        lede={`Contracts and Hedera Consensus Service topics on testnet, ${AGENT_COUNT} agents with ERC-8004 identities. Open any of them on HashScan.`}
      />
      <ul className={styles.proof}>
        {PROOF_LINKS.map((p) => (
          <li key={p.href}>
            <a className={styles.proofCard} href={p.href} {...external}>
              <span className={styles.proofTech}>{p.tech}</span>
              <span className={styles.proofLabel}>{p.label}</span>
              <span className={styles.proofId}>{p.id}</span>
              <span className={styles.proofGo} aria-hidden="true">
                ↗
              </span>
              <span className="visually-hidden"> on HashScan (opens in a new tab)</span>
            </a>
          </li>
        ))}
        <li>
          <a className={styles.proofCard} href="https://drand.love/docs/timelock-encryption" {...external}>
            <span className={styles.proofTech}>drand</span>
            <span className={styles.proofLabel}>Quicknet timelock</span>
            <span className={styles.proofId}>3 s rounds</span>
            <span className={styles.proofGo} aria-hidden="true">
              ↗
            </span>
            <span className="visually-hidden"> (opens in a new tab)</span>
          </a>
        </li>
        <li>
          <Link className={styles.proofCard} href="/agents">
            <span className={styles.proofTech}>ENS</span>
            <span className={styles.proofLabel}>Agent fleet names</span>
            <span className={styles.proofId}>Sepolia records: pending</span>
            <span className={styles.proofGo} aria-hidden="true">
              →
            </span>
          </Link>
        </li>
        <li>
          <Link className={styles.proofCard} href="/tachi">
            <span className={styles.proofTech}>Tachi</span>
            <span className={styles.proofLabel}>Guarded rescue vault</span>
            <span className={styles.proofId}>Signet deploy: pending</span>
            <span className={styles.proofGo} aria-hidden="true">
              →
            </span>
          </Link>
        </li>
      </ul>
    </section>
  );
}

/* ---------- CTA ---------- */
const CTA_GLYPHS =
  'q8Zk1/xT+e4LmR0aPwVb7+Hn3QeYc9/dTs2KLr0uXf5=Gq1sWm8NhAe7Pz2/Kc+Jw4Ro9TbXy1MdQs6uFv3+Ln0hGi8ZaY5rC2eW/oB7kS4tN1pDx9U';

export function CtaSection() {
  return (
    <section className={`container ${styles.ctaWrap}`} aria-labelledby="cta-title">
      <div className={styles.cta} data-surface="night">
        <div className={styles.ctaGlyphs} aria-hidden="true">
          {Array.from({ length: 9 }, (_, r) => (
            <span key={r} style={{ ['--r' as string]: r }}>
              {CTA_GLYPHS.slice(r * 7) + CTA_GLYPHS.slice(0, r * 7)}
            </span>
          ))}
        </div>
        <div className={styles.ctaCanopy} aria-hidden="true" />
        <div className={styles.ctaInner}>
          <p className={styles.ctaKicker}>For judges, borrowers and lending protocols</p>
          <h2 id="cta-title" className={styles.ctaTitle}>
            Crash a loan.
            <br />
            <span className={styles.softly}>Watch it land.</span>
          </h2>
          <p className={styles.ctaLede}>Two minutes, no wallet needed, Hedera testnet only. The project funds the test loan.</p>
          <div className={styles.ctaActions}>
            <Link href="/judge" className="btn" data-tone="safe" data-size="lg" data-ui="btn">
              Open judge mode <span className="btnArrow" aria-hidden="true">→</span>
            </Link>
            <Link href="/replay" className="btn" data-tone="glass" data-size="lg" data-ui="btn">
              Watch a recorded rescue
            </Link>
          </div>
          <p className={styles.ctaMeta}>
            <span>30 s sealed rounds</span>
            <span>drand quicknet</span>
            <span>Voice consent</span>
            <span>HashScan for every step</span>
          </p>
        </div>
      </div>
    </section>
  );
}
