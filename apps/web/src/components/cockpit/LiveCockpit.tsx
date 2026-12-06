'use client';

/**
 * The live cockpit on Hedera testnet: Judge_Mode controls, the Altimeter, the sealed bid feed, the
 * Saved_Counter and the Call_Screen, all fed by the pool (polled every 2 s) and the Bid_Topic
 * (mirror node, about 1 s). No demo data on this path: when the deployment is not configured the
 * cockpit says so and links to the labelled demo and the recorded replay.
 */
import { collateralValue, openBid, savingsEstimate } from '@soft-landing/core';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPublicClient, http } from 'viem';
import { CallAlertsToggle, CallScreen } from '@/components/call';
import { Altimeter, BidFeed, SavedCounter, type BidView } from '@/components/instruments';
import { hederaTestnet, HASHSCAN_TESTNET_URL } from '@/lib/chain';
import { resolveBids, latestMaydayForLoan } from '@/lib/data/bidStream';
import { useBidStream, useLoan, useStreamMaydaySource } from '@/lib/data/hooks';
import { POOL_MAX_BONUS_BPS, readLoanView, toLoanSnapshot, wadToNumber, type LoanView, type ReadClient, type RoundView } from '@/lib/data/poolReader';
import { useEnsNames } from '@/lib/agents/useAgentEconomy';
import { findLiquidationSettlement, findRescueSettlement, type LiquidationSettlement } from '@/lib/data/settlement';
import { deploymentFromEnv } from '@/lib/deployment';
import { createLiveExecutor, txUrl } from '@/lib/live/executor';
import { getJudgeSession, getServerJudgeSession, subscribeJudgeSession } from '@/lib/live/judgeSession';
import { delegateSender, walletSender } from '@/lib/live/signers';
import { appendFrame, RECORDING_VERSION, type RecordedFrame, type Recording } from '@/lib/replay/recording';
import { phoneFeedConfig, usePhoneCall } from '@/lib/phone/usePhoneCall';
import { JudgePanel } from './JudgePanel';
import { PhoneCallPanel } from './PhoneCallPanel';
import { MarketStrip, marketLabels } from './MarketStrip';
import styles from './Cockpit.module.css';

interface Settled {
  roundKey: string;
  txHash: `0x${string}`;
  repay: bigint;
  feeBps: number;
}

interface SavedState {
  amount: number;
  txHash: string;
}

function useUrlLoanId(): string | null {
  return useSyncExternalStore(
    () => () => {},
    () => {
      const v = new URLSearchParams(window.location.search).get('loan');
      return v && /^\d{1,18}$/.test(v) ? v : null;
    },
    () => null,
  );
}

export function LiveCockpit() {
  const depResult = useMemo(() => deploymentFromEnv(), []);
  const dep = depResult.ok ? depResult.deployment : null;
  const session = useSyncExternalStore(subscribeJudgeSession, getJudgeSession, getServerJudgeSession);
  const urlLoan = useUrlLoanId();
  const loanId = urlLoan ?? session?.loanId ?? dep?.defaultLoanId ?? null;

  const { view, error: poolError } = useLoan(dep, loanId);
  const { stream, error: streamError } = useBidStream(dep);
  const maydaySource = useStreamMaydaySource(stream, loanId);
  // Agent names from the ENS fleet on Sepolia (Requirement 20.6); short addresses when unknown.
  const names = useEnsNames();
  const feedName = useCallback((a: string) => names.ensName(a) ?? `0x${a.slice(2, 6)}…${a.slice(-4)}`, [names]);
  const voiceName = useCallback((a: string) => names.label(a) ?? `Rescuer ${a.slice(2, 6)}`, [names]);

  // Keep the last round we saw: the pool clears openRoundId once a round settles or closes.
  const [lastRound, setLastRound] = useState<{ round: RoundView; view: LoanView } | null>(null);
  const currentRound = view?.round ?? null;
  if (currentRound && (lastRound?.round.id !== currentRound.id || lastRound.round.phase !== currentRound.phase || lastRound.view !== view)) {
    setLastRound({ round: currentRound, view: view! });
  }
  const shownRound = currentRound ?? lastRound?.round ?? null;
  const mayday = loanId ? latestMaydayForLoan(stream, loanId) : null;
  const roundId = shownRound?.id ?? mayday?.call.roundId ?? null;
  const shownRoundId = shownRound?.id ?? null;
  const endSec = shownRound?.endTime ?? mayday?.call.endTime ?? null;
  const records = useMemo(() => (roundId ? (stream.bids.get(roundId) ?? []) : []), [stream, roundId]);

  // Resolve bids: sealed before zero, decrypted in this browser at zero, verified against the commitments.
  const [bids, setBids] = useState<BidView[]>([]);
  const [revealTick, setRevealTick] = useState(0);
  useEffect(() => {
    let cancelled = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    void resolveBids(records, { round: shownRound, endTimeSec: endSec, nowMs: Date.now(), agentName: feedName }).then((next) => {
      if (cancelled) return;
      setBids(next);
      const ended = endSec !== null && Date.now() >= endSec * 1000;
      if (ended && next.some((b) => b.state === 'sealed')) retry = setTimeout(() => setRevealTick((n) => n + 1), 1000);
    });
    return () => {
      cancelled = true;
      if (retry) clearTimeout(retry);
    };
  }, [records, shownRound, endSec, revealTick, feedName]);

  const onPeek = useCallback(async () => {
    const first = records[0];
    if (!first) throw new Error('No sealed bid has landed yet');
    // A real tlock decryption against drand quicknet: before zero it fails with "Too early".
    await openBid(first.ciphertext);
    setRevealTick((n) => n + 1);
  }, [records]);

  // Settlement: from this device's accept, or from the mirror node when someone else settled.
  const [settlement, setSettlement] = useState<Settled | null>(null);
  // A new round clears the previous round's result.
  if (settlement && currentRound && currentRound.phase === 'bidding' && settlement.roundKey !== currentRound.id) {
    setSettlement(null);
  }
  const saved = useMemo<SavedState | null>(() => {
    if (!settlement) return null;
    const debtBefore = lastRound?.view.debt ?? view?.debt ?? 0n;
    const amount = wadToNumber(savingsEstimate(debtBefore, settlement.repay, BigInt(settlement.feeBps), BigInt(POOL_MAX_BONUS_BPS)));
    return { amount, txHash: settlement.txHash };
  }, [settlement, lastRound, view]);
  const roundGone = Boolean(lastRound && currentRound?.id !== lastRound.round.id);
  const lookupKey = dep && lastRound && roundGone && lastRound.round.kind === 'rescue' && !settlement ? lastRound.round.id : null;

  // Liquidation fallback: the Borrower_Refund is paid in the settlement tx (Req 15.5, 15.8).
  const [liquidation, setLiquidation] = useState<(LiquidationSettlement & { roundKey: string }) | null>(null);
  if (liquidation && currentRound && currentRound.id !== liquidation.roundKey && currentRound.phase === 'bidding') setLiquidation(null);
  const liqKey = dep && lastRound && roundGone && lastRound.round.kind === 'liquidation' && !liquidation ? lastRound.round.id : null;
  useEffect(() => {
    if (!dep || !liqKey) return;
    let cancelled = false;
    let attempts = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = async () => {
      attempts += 1;
      try {
        const s = await findLiquidationSettlement(dep.mirrorUrl, dep.pool, BigInt(liqKey));
        if (cancelled) return;
        if (s) return setLiquidation({ ...s, roundKey: liqKey });
      } catch {
        // mirror node lag: try again
      }
      if (!cancelled && attempts < 10) timer = setTimeout(look, 3000);
    };
    void look();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [dep, liqKey]);
  const refundValue = liquidation && view ? wadToNumber(collateralValue(liquidation.borrowerRefund, view.price)) : 0;
  useEffect(() => {
    if (!dep || !lookupKey) return;
    let cancelled = false;
    let attempts = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = async () => {
      attempts += 1;
      try {
        const s = await findRescueSettlement(dep.mirrorUrl, dep.pool, BigInt(lookupKey));
        if (cancelled) return;
        if (s) return setSettlement((prev) => prev ?? { roundKey: lookupKey, txHash: s.txHash, repay: s.repay, feeBps: s.feeBps });
      } catch {
        // mirror node lag or outage: try again
      }
      if (!cancelled && attempts < 10) timer = setTimeout(look, 3000);
    };
    void look();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [dep, lookupKey]);

  // Voice agent wiring.
  const client = useMemo<ReadClient | null>(
    () => (dep ? (createPublicClient({ chain: hederaTestnet, transport: http(dep.rpcUrl) }) as unknown as ReadClient) : null),
    [dep],
  );
  const sealedCount = records.length;
  const liqSnapshot = useMemo(
    () => (liquidation ? { roundId: liquidation.roundKey, discountBps: liquidation.discountBps, refund: liquidation.borrowerRefund, backstop: liquidation.backstop } : undefined),
    [liquidation],
  );
  const snapshot = useMemo(() => (view ? { ...toLoanSnapshot(view, { sealedCount, agentName: voiceName }), ...(liqSnapshot ? { liquidation: liqSnapshot } : {}) } : null), [view, sealedCount, liqSnapshot, voiceName]);
  const readSnapshot = useCallback(async () => {
    if (!dep || !client || !loanId) throw new Error('No loan');
    const fresh = await readLoanView(client, dep, loanId);
    const count = fresh.round ? (stream.bids.get(fresh.round.id)?.length ?? fresh.round.bidCount) : 0;
    return { ...toLoanSnapshot(fresh, { sealedCount: count, agentName: voiceName }), ...(liqSnapshot ? { liquidation: liqSnapshot } : {}) };
  }, [dep, client, loanId, stream, liqSnapshot, voiceName]);
  const executor = useMemo(() => {
    if (!dep || !loanId) return null;
    const delegateKey = session && session.loanId === loanId ? session.delegateKey : null;
    return createLiveExecutor({
      loanId,
      delegate: delegateKey ? delegateSender(delegateKey, dep.pool, dep.rpcUrl) : null,
      wallet: () => walletSender(dep.pool, dep.rpcUrl),
      readSnapshot,
      onSettled: (s) => setSettlement((prev) => prev ?? { roundKey: shownRoundId ?? `tx:${s.txHash}`, txHash: s.txHash, repay: s.repay, feeBps: s.feeBps }),
    });
  }, [dep, loanId, session, readSnapshot, shownRoundId]);

  // The real phone call (Req 27.17): transcript from the Call_Topic and the phone service's stream.
  const phoneCfg = useMemo(() => phoneFeedConfig(dep?.mirrorUrl ?? 'https://testnet.mirrornode.hedera.com'), [dep]);
  const phoneLoan = Boolean(session?.phoneAgent && session.loanId === loanId);
  const phoneCall = usePhoneCall(phoneCfg, loanId);
  const showPhone = phoneLoan || phoneCfg.callTopicId !== null || phoneCfg.eventsUrl !== null;

  // Recording for the Recorded replay.
  const [frames, setFrames] = useState<RecordedFrame[]>([]);
  const startedAt = useRef<number | null>(null);
  const [recordedRound, setRecordedRound] = useState<string | null>(null);
  useEffect(() => {
    if (!view) return;
    const now = Date.now();
    const id = setTimeout(() => {
      startedAt.current ??= now;
      const t0 = startedAt.current;
      setFrames((fs) =>
        appendFrame(fs, {
          t: now - t0,
          hf: wadToNumber(view.hf),
          price: wadToNumber(view.price),
          simulated: view.priceSimulated,
          crash: view.crashActive,
          phase: view.round?.phase ?? 'none',
          endT: endSec === null ? null : endSec * 1000 - t0,
          bids,
        }),
      );
      if (roundId) setRecordedRound(roundId);
    }, 0);
    return () => clearTimeout(id);
  }, [view, bids, endSec, roundId]);

  const download = useCallback(() => {
    if (!dep || !loanId || !saved) return;
    const rec: Recording = {
      v: RECORDING_VERSION,
      recordedAt: new Date().toISOString(),
      network: 'hedera-testnet',
      loanId,
      roundId: recordedRound,
      bidTopicId: dep.bidTopicId,
      drandRound: shownRound?.drandRound ?? mayday?.call.drandRound ?? null,
      frames,
      settlement: { txHash: saved.txHash, url: txUrl(saved.txHash), savedTusd: saved.amount },
    };
    const blob = new Blob([JSON.stringify(rec, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `soft-landing-replay-loan-${loanId}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }, [dep, loanId, saved, recordedRound, shownRound, mayday, frames]);

  if (!dep) {
    return (
      <section className={styles.cockpit} aria-labelledby="cockpit-title">
        <header className={styles.head}>
          <p className="label">Live cockpit · Hedera testnet</p>
          <h2 id="cockpit-title" className={styles.title}>
            Not connected to a deployment yet
          </h2>
          <p className={styles.lede}>
            This build has no pool, feed or Bid_Topic configured ({depResult.ok ? '' : depResult.missing.join(', ')}), so it
            shows no numbers rather than made-up ones.
          </p>
        </header>
        <div className={styles.links}>
          <Link className={styles.secondary} href="/lab/instruments">
            Watch the design demo (demo data)
          </Link>
          <Link className={styles.secondary} href="/replay">
            Recorded replay
          </Link>
        </div>
      </section>
    );
  }

  const labels = marketLabels(view);
  const hf = view ? wadToNumber(view.hf) : Number.POSITIVE_INFINITY;
  const status = poolError ?? streamError;

  return (
    <section className={styles.cockpit} aria-labelledby="cockpit-title">
      <header className={styles.head}>
        <p className="label">Live cockpit · Hedera testnet</p>
        <h2 id="cockpit-title" className={styles.title}>
          {loanId ? `Loan #${loanId}` : 'Get a test loan and crash it'}
        </h2>
        {status ? (
          <p className={styles.warn} role="status">
            Data delayed: {status}
          </p>
        ) : null}
      </header>

      <div className={styles.grid}>
        <div className={styles.left}>
          <JudgePanel session={session} loanId={loanId} view={view} />
          <MarketStrip price={view?.price ?? null} labels={labels} />
          {view ? (
            <Altimeter
              hf={hf}
              simulated={labels.simulatedPrice ? true : undefined}
              caption={`${(Number(view.collateral / 10n ** 14n) / 1e4).toLocaleString('en-US')} tBTC collateral · ${wadToNumber(view.debt).toLocaleString('en-US', { maximumFractionDigits: 0 })} tUSD debt · LT 0.80`}
            />
          ) : (
            <p className={styles.empty}>
              {loanId ? `Reading loan #${loanId} from the pool on Hedera testnet…` : 'No loan yet. Get a test loan to see its health factor as altitude.'}
            </p>
          )}
          <CallAlertsToggle />
          {view && liquidation ? (
            <SavedCounter
              label="Refunded"
              amount={refundValue}
              settled
              estimate
              estimateDetail="The tBTC refund is exact (from the settlement event). Its tUSD value uses the current simulated price."
              prefix=""
              unit="tUSD"
              txUrl={txUrl(liquidation.txHash)}
              txId={liquidation.txHash}
              caption={
                liquidation.backstop
                  ? 'Backstop liquidation at the full 10% bonus: no valid sealed bid, so no refund.'
                  : `Sealed liquidation at ${(liquidation.discountBps / 100).toFixed(2)}%: ${(Number(liquidation.borrowerRefund / 10n ** 12n) / 1e6).toLocaleString('en-US')} tBTC of unused bonus returned to you in the same transaction.`
              }
            />
          ) : view ? (
            <SavedCounter
              amount={saved?.amount ?? 0}
              settled={saved !== null}
              estimate
              prefix=""
              unit="tUSD"
              txUrl={saved ? txUrl(saved.txHash) : undefined}
              txId={saved?.txHash}
              caption="Estimate: the 10% fixed bonus a standard liquidation would take on this debt, minus the rescue fee paid."
            />
          ) : null}
          {saved && frames.length > 1 ? (
            <button type="button" className={styles.ghost} onClick={download}>
              Download this run as a recorded replay
            </button>
          ) : null}
        </div>
        <div className={styles.right}>
          {showPhone ? (
            <PhoneCallPanel call={phoneCall.call} sources={phoneCall.sources} error={phoneCall.error} callTopicId={phoneCfg.callTopicId} phoneLoan={phoneLoan} />
          ) : null}
          <BidFeed
            className={styles.feed}
            bids={bids}
            endTime={endSec === null ? null : endSec * 1000}
            drandRound={shownRound?.drandRound ?? mayday?.call.drandRound}
            onPeek={onPeek}
            onRoundEnd={() => setRevealTick((n) => n + 1)}
            topicId={dep.bidTopicId}
            topicUrl={`${HASHSCAN_TESTNET_URL}/topic/${dep.bidTopicId}`}
            minSlots={3}
          />
        </div>
      </div>

      {/* A phone loan's agent talks on the real phone, so the browser call screen stays quiet. */}
      {executor && !phoneLoan ? <CallScreen maydaySource={maydaySource} snapshot={snapshot} readSnapshot={readSnapshot} executor={executor} /> : null}
    </section>
  );
}
