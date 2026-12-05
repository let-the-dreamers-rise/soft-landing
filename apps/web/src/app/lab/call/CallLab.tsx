'use client';

/**
 * Call lab: a harness to try the whole call on a phone with demo data.
 * Nothing here touches the chain. The executor is a labelled demo that logs
 * every effect and applies it to the demo loan with the real hfMath.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CallAlertsToggle, CallScreen, type CallPhase } from '@/components/call';
import { SimulatedLabel } from '@/components/SimulatedLabel';
import { formatBps, formatHf, formatToken, formatUsd, secondsLeft } from '@/lib/voice/format';
import { createManualMaydaySource } from '@/lib/voice/mayday';
import { createLlmPhraser, templatePhraser } from '@/lib/voice/phrase';
import type { CallEffect, CallExecutor, ExecutionResult, IncomingCall } from '@/lib/voice/types';
import { DEMO, applyRescue, applyTopUp, demoClock, demoSnapshot, initialDemo, type DemoState } from './demoLoan';
import styles from './lab.module.css';

interface LogEntry {
  id: number;
  at: number;
  title: string;
  detail: string;
  tone: 'effect' | 'ok' | 'fail';
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function describe(effect: CallEffect): string {
  return JSON.stringify(effect, (_k, v: unknown) => (typeof v === 'bigint' ? `${v.toString()}n` : v), 2);
}

export function CallLab() {
  const [demo, setDemo] = useState<DemoState>(initialDemo);
  const demoRef = useRef(demo);
  const [now, setNow] = useState(() => Date.now());
  const [useLlm, setUseLlm] = useState(true);
  const [failNext, setFailNext] = useState(false);
  const failRef = useRef(failNext);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [phase, setPhase] = useState<CallPhase>('idle');
  const logId = useRef(1);

  useEffect(() => {
    demoRef.current = demo;
  }, [demo]);
  useEffect(() => {
    failRef.current = failNext;
  }, [failNext]);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, []);

  const clock = demoClock(demo, now);
  const clockKey = `${clock.phase}:${clock.sealedCount}:${clock.started}`;
  // Recompute only when something the agent can see changes, not every tick.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const snapshot = useMemo(() => demoSnapshot(demo, Date.now()), [demo, clockKey]);

  // The demo publishes its Mayday through the same MaydaySource interface the HCS poller implements.
  const maydaySource = useMemo(() => createManualMaydaySource(), []);
  const published = useRef<string | null>(null);
  useEffect(() => {
    if (demo.maydayAt === null || !clock.started || !snapshot.round) return;
    const call: IncomingCall = {
      id: `demo-${demo.maydayAt}`,
      loanId: DEMO.loanId,
      roundId: snapshot.round.id ?? 'demo',
      endTime: snapshot.round.endTime,
      drandRound: snapshot.round.drandRound,
    };
    if (published.current === call.id) return;
    published.current = call.id;
    maydaySource.emit(call);
  }, [demo.maydayAt, clock.started, snapshot.round, maydaySource]);

  const addLog = useCallback((title: string, detail: string, tone: LogEntry['tone']) => {
    const id = logId.current++;
    setLog((l) => [{ id, at: Date.now(), title, detail, tone }, ...l].slice(0, 40));
  }, []);

  const phraser = useMemo(() => (useLlm ? createLlmPhraser() : templatePhraser), [useLlm]);

  const executor: CallExecutor = useMemo(
    () => ({
      async execute(effect) {
        await sleep(1200);
        if (failRef.current) {
          setFailNext(false);
          const result: ExecutionResult = { ok: false, reason: 'execution reverted: HFBelowTarget (demo failure)', simulated: true };
          addLog('Demo executor: failed', result.reason, 'fail');
          return result;
        }
        let next = demoRef.current;
        if (effect.intent.type === 'add_collateral' && effect.amountWei !== null) {
          next = applyTopUp(next, effect.amountWei, true);
        } else if (effect.intent.type === 'land_it') {
          next = applyRescue(next);
        }
        demoRef.current = next;
        setDemo(next);
        const txId = `demo-${Date.now().toString(36)}`;
        addLog('Demo executor: done', `${effect.intent.type} · ${txId} (not on chain)`, 'ok');
        return { ok: true, txId, simulated: true, snapshot: demoSnapshot(next, Date.now()) };
      },
      async requestWalletSignature(effect) {
        await sleep(1500);
        let next = demoRef.current;
        if (effect.intent.type === 'add_collateral' && effect.amountWei !== null) {
          next = applyTopUp(next, effect.amountWei, false);
        }
        demoRef.current = next;
        setDemo(next);
        const txId = `demo-wallet-${Date.now().toString(36)}`;
        addLog('Demo wallet: signed', `${effect.intent.type} · ${txId} (not on chain)`, 'ok');
        return { ok: true, txId, simulated: true, snapshot: demoSnapshot(next, Date.now()) };
      },
    }),
    [addLog],
  );

  const readSnapshot = useCallback(async () => demoSnapshot(demoRef.current, Date.now()), []);

  const mayday = (delayMs: number) => {
    const next: DemoState = { ...initialDemo(), maydayAt: Date.now() + delayMs };
    demoRef.current = next;
    setDemo(next);
    addLog('Mayday scheduled', delayMs ? `rings in ${delayMs / 1000} s` : 'rings now', 'effect');
  };

  const reset = () => {
    const next = initialDemo();
    demoRef.current = next;
    setDemo(next);
    setLog([]);
  };

  const round = snapshot.round;
  const left = round ? secondsLeft(round.endTime, now) : 0;
  const pendingRing = demo.maydayAt !== null && now < demo.maydayAt;

  return (
    <div className={`container ${styles.lab}`}>
      <header className={styles.head}>
        <p className="label">Lab · Call_Screen</p>
        <h1 className={styles.title}>The call that saves your loan</h1>
        <p className={styles.lede}>
          Try the incoming call and the voice agent end to end on this device. Arm alerts, trigger a Mayday, answer, and
          talk: &ldquo;why is my loan in danger&rdquo;, &ldquo;what are the bids&rdquo;, then &ldquo;land it&rdquo; and
          &ldquo;confirm&rdquo;.
        </p>
        <SimulatedLabel detail="Every number on this page is demo data and no transaction is sent. The live cockpit uses Hedera testnet data.">
          Demo data · design preview
        </SimulatedLabel>
      </header>

      <ol className={styles.steps}>
        <li className={styles.step}>
          <span className={styles.stepNo}>1</span>
          <div className={styles.stepBody}>
            <h2 className={styles.stepTitle}>Arm call alerts</h2>
            <CallAlertsToggle />
          </div>
        </li>
        <li className={styles.step}>
          <span className={styles.stepNo}>2</span>
          <div className={styles.stepBody}>
            <h2 className={styles.stepTitle}>Simulate a Mayday</h2>
            <p className={styles.muted}>Price drops from {formatUsd(DEMO.priceBefore)} to {formatUsd(DEMO.priceCrash)}; a 30 s sealed round opens and three demo rescuers bid.</p>
            <div className={styles.row}>
              <button type="button" className={styles.primary} onClick={() => mayday(0)} disabled={phase === 'active'}>
                Simulate Mayday
              </button>
              <button type="button" className={styles.secondary} onClick={() => mayday(5000)} disabled={phase === 'active'}>
                Ring in 5 s
              </button>
              <button type="button" className={styles.ghost} onClick={reset} disabled={phase === 'active'}>
                Reset
              </button>
            </div>
            {pendingRing ? <p className={styles.muted}>Ringing in {Math.ceil((demo.maydayAt! - now) / 1000)} s. Put the phone down.</p> : null}
          </div>
        </li>
        <li className={styles.step}>
          <span className={styles.stepNo}>3</span>
          <div className={styles.stepBody}>
            <h2 className={styles.stepTitle}>Options</h2>
            <label className={styles.toggle}>
              <input type="checkbox" checked={useLlm} onChange={(e) => setUseLlm(e.target.checked)} />
              <span>LLM phrasing via /api/llm (falls back to templates)</span>
            </label>
            <label className={styles.toggle}>
              <input type="checkbox" checked={failNext} onChange={(e) => setFailNext(e.target.checked)} />
              <span>Fail the next transaction</span>
            </label>
          </div>
        </li>
      </ol>

      <section className={styles.grid} aria-label="Demo state">
        <div className={styles.panel}>
          <p className="label">Demo loan #{DEMO.loanId}</p>
          <dl className={styles.stats}>
            <div>
              <dt>Health factor</dt>
              <dd className="tnum">{formatHf(snapshot.hf)}</dd>
            </div>
            <div>
              <dt>Price</dt>
              <dd className="tnum">{formatUsd(snapshot.price)}</dd>
            </div>
            <div>
              <dt>Collateral</dt>
              <dd className="tnum">{formatToken(snapshot.collateral)} tBTC</dd>
            </div>
            <div>
              <dt>Debt</dt>
              <dd className="tnum">{formatUsd(snapshot.debt)}</dd>
            </div>
            <div>
              <dt>Round</dt>
              <dd className="tnum">
                {round ? `${round.phase}${round.phase === 'bidding' ? ` · ${left}s` : ''} · ${round.sealedCount} sealed` : 'none'}
              </dd>
            </div>
            <div>
              <dt>Winner</dt>
              <dd>{snapshot.winner ? `${snapshot.winner.agentName} · ${formatBps(snapshot.winner.feeBps)}%` : '–'}</dd>
            </div>
            <div>
              <dt>Voice limit</dt>
              <dd className="tnum">{formatToken(DEMO.perCommandTopUp)} tBTC per command</dd>
            </div>
            <div>
              <dt>Reserve left</dt>
              <dd className="tnum">{formatToken(snapshot.mandate.reserveRemaining)} tBTC</dd>
            </div>
          </dl>
          <p className={styles.muted}>
            Try &ldquo;add 0.25 tBTC&rdquo; (within the limit) and &ldquo;add 2 tBTC&rdquo; (needs a wallet signature).
            The reveal window is shortened to 5 s here.
          </p>
        </div>
        <div className={styles.panel}>
          <p className="label">Effects log · demo executor</p>
          {log.length === 0 ? (
            <p className={styles.muted}>Effects from the conversation appear here. Only the Intent_Parser and Mandate_Guard create them.</p>
          ) : (
            <ol className={styles.log}>
              {log.map((e) => (
                <li key={e.id} className={styles.logItem} data-tone={e.tone}>
                  <p className={styles.logTitle}>
                    <span className="tnum">{new Date(e.at).toLocaleTimeString([], { hour12: false })}</span> {e.title}
                  </p>
                  <pre className={styles.logDetail}>{e.detail}</pre>
                </li>
              ))}
            </ol>
          )}
        </div>
      </section>

      <CallScreen
        // A fresh call per Mayday, so every take starts with an empty transcript.
        key={demo.maydayAt ?? 'idle'}
        maydaySource={maydaySource}
        snapshot={snapshot}
        readSnapshot={readSnapshot}
        executor={executor}
        phraser={phraser}
        onEffect={(effect) => addLog(`Effect: ${effect.type}`, describe(effect), 'effect')}
        onPhaseChange={setPhase}
      />
    </div>
  );
}
