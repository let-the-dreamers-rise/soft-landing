'use client';

/**
 * The agent economy, live: Leaderboard from the Agent_Ledger only (Requirements 18.2, 18.3, 18.7),
 * the fleet resolved from Sepolia ENS (20.5, 20.7) with Agent_Identity links (25.2), Fleet_Manager
 * prune and spawn events (20.9), and the decision audit for recent rounds (25.9).
 */
import { useMemo } from 'react';
import { DecisionPanel, type DecisionPanelProps } from './DecisionPanel';
import { useAgentEconomy } from '@/lib/agents/useAgentEconomy';
import { accountUrl, agentIndex, displayName, ENS_APP_SEPOLIA, formatUsdMicros, HASHSCAN, identityLink, SEPOLIA_ETHERSCAN } from '@/lib/agents/view';
import styles from './agents.module.css';

function NotDeployed({ what, env }: { what: string; env: string }) {
  return (
    <p className={styles.empty}>
      {what} is not deployed yet. Set <code>{env}</code> after running the setup scripts in <code>services/scripts</code>.
    </p>
  );
}

export function AgentsBoard() {
  return <AgentsBoardView {...useAgentEconomy()} />;
}

export type AgentsBoardData = ReturnType<typeof useAgentEconomy> & { openRecord?: DecisionPanelProps['openRecord'] };

/** Presentational board; the lab page renders it with labelled fixture data. */
export function AgentsBoardView({ cfg, ledger, decisions, fleet, leaderboard, rounds, events, openRecord }: AgentsBoardData) {
  const index = useMemo(() => agentIndex(fleet.agents), [fleet.agents]);

  return (
    <div className={styles.board}>
      {/* ---------- Fleet ---------- */}
      <section className={styles.section} aria-labelledby="fleet-title">
        <header className={styles.sectionHead}>
          <p className="label">Discovered from ENS on Sepolia</p>
          <h2 id="fleet-title" className={styles.sectionTitle}>
            The fleet
          </h2>
          <p className={styles.lede}>
            No agent list lives in our config. The Watcher, the Voice_Agent and this page read the active agents from{' '}
            {cfg.ensRoot ? (
              <a href={`${ENS_APP_SEPOLIA}/rescuers.${cfg.ensRoot}`} target="_blank" rel="noreferrer">
                rescuers.{cfg.ensRoot}
              </a>
            ) : (
              <code>rescuers.&lt;root&gt;.eth</code>
            )}{' '}
            and their ENSIP-26, ENSIP-25 and ENSIP-31 records.
          </p>
          {fleet.cached && fleet.loaded && (
            <p className={styles.cached} role="status">
              Cached ENS data{fleet.resolvedAt ? `, resolved ${new Date(fleet.resolvedAt).toISOString().slice(0, 16).replace('T', ' ')} UTC` : ', never resolved'}. Sepolia did not answer:{' '}
              {fleet.error}
            </p>
          )}
        </header>
        {!cfg.ensRoot ? (
          <NotDeployed what="The ENS fleet" env="NEXT_PUBLIC_ENS_ROOT" />
        ) : (
          <ul className={styles.fleet}>
            {fleet.agents.map((a) => {
              const id = identityLink(a.context, cfg.identityRegistry);
              return (
                <li key={a.ensName} className={styles.agentCard} data-role={a.role}>
                  <p className="label">{a.role === 'rescuer' ? 'Rescuer' : 'Liquidator'}</p>
                  <a className={styles.ens} href={`${ENS_APP_SEPOLIA}/${a.ensName}`} target="_blank" rel="noreferrer">
                    <span className={styles.ensLabel}>{a.name}</span>
                    <span className={styles.ensParent}>{a.ensName.slice(a.name.length)}</span>
                  </a>
                  <p className={styles.strategy}>{a.strategy.description}</p>
                  <dl className={styles.facts}>
                    <div>
                      <dt className="label">Fee bounds</dt>
                      <dd className="tnum">
                        {a.strategy.bounds.minBps}–{a.strategy.bounds.maxBps} bps
                      </dd>
                    </div>
                    <div>
                      <dt className="label">Hedera account</dt>
                      <dd>
                        <a href={accountUrl(a.accountId)} target="_blank" rel="noreferrer" className="tnum">
                          {a.accountId}
                        </a>
                      </dd>
                    </div>
                    <div>
                      <dt className="label">Agent_Identity</dt>
                      <dd>
                        {id ? (
                          <a href={id.url} target="_blank" rel="noreferrer">
                            {id.label}
                          </a>
                        ) : (
                          'not registered'
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt className="label">Paid in</dt>
                      <dd>{a.context.payment.asset === 'HBAR' ? 'HBAR' : a.context.payment.asset} on Hedera testnet</dd>
                    </div>
                  </dl>
                </li>
              );
            })}
            {fleet.loaded && fleet.agents.length === 0 && <li className={styles.empty}>No agents resolved from ENS.</li>}
            {!fleet.loaded && <li className={styles.empty}>Resolving ENS on Sepolia…</li>}
          </ul>
        )}
      </section>

      {/* ---------- Leaderboard ---------- */}
      <section className={styles.section} aria-labelledby="board-title">
        <header className={styles.sectionHead}>
          <p className="label">From the Agent_Ledger on HCS only</p>
          <h2 id="board-title" className={styles.sectionTitle}>
            Who is making money
          </h2>
          <p className={styles.lede}>
            Net profit is External_Revenue minus every cost the agent paid: gas, x402 data, LLM inference. Revenue paid by our own
            accounts is shown apart as Builder-funded and never counts toward the rank.
            {cfg.ledgerTopic && (
              <>
                {' '}
                <a href={`${HASHSCAN}/topic/${cfg.ledgerTopic}`} target="_blank" rel="noreferrer">
                  Agent_Ledger {cfg.ledgerTopic}
                </a>
              </>
            )}
          </p>
        </header>
        {!cfg.ledgerTopic ? (
          <NotDeployed what="The Agent_Ledger" env="NEXT_PUBLIC_LEDGER_TOPIC_ID" />
        ) : (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">#</th>
                  <th scope="col">Agent</th>
                  <th scope="col" className={styles.num}>
                    Net profit
                  </th>
                  <th scope="col" className={styles.num}>
                    External revenue
                  </th>
                  <th scope="col" className={styles.num}>
                    Costs
                  </th>
                  <th scope="col" className={styles.num}>
                    Builder-funded
                  </th>
                  <th scope="col">Ledger</th>
                </tr>
              </thead>
              <tbody>
                {leaderboard.map((row, i) => (
                  <tr key={row.agent}>
                    <td className={`tnum ${styles.rank}`}>{i + 1}</td>
                    <th scope="row">
                      <a href={accountUrl(row.agent)} target="_blank" rel="noreferrer">
                        {displayName(row.agent, index)}
                      </a>
                    </th>
                    <td data-label="Net profit" className={`tnum ${styles.num}`} data-sign={row.netProfit < 0n ? 'neg' : 'pos'}>
                      {formatUsdMicros(row.netProfit, { sign: true })}
                    </td>
                    <td data-label="External revenue" className={`tnum ${styles.num}`}>{formatUsdMicros(row.externalRevenue)}</td>
                    <td data-label="Costs" className={`tnum ${styles.num}`}>{formatUsdMicros(row.costs)}</td>
                    <td data-label="Builder-funded" className={`tnum ${styles.num} ${styles.builder}`}>
                      {formatUsdMicros(row.builderFundedRevenue)} <span className={styles.builderTag}>Builder-funded</span>
                    </td>
                    <td data-label="Ledger">
                      {row.links.slice(-3).map((l, k) => (
                        <a key={l} href={l} target="_blank" rel="noreferrer" className={styles.ledgerLink}>
                          #{row.links.length - Math.min(3, row.links.length) + k + 1}
                        </a>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {ledger.loaded && leaderboard.length === 0 && <p className={styles.empty}>No ledger entries yet.</p>}
            {ledger.error && <p className={styles.invalid}>Mirror node: {ledger.error}</p>}
          </div>
        )}
      </section>

      {/* ---------- Decisions ---------- */}
      <section className={styles.section} aria-labelledby="audit-title">
        <header className={styles.sectionHead}>
          <p className="label">Decision_Topic, sealed with drand</p>
          <h2 id="audit-title" className={styles.sectionTitle}>
            Every decision, unreadable until zero
          </h2>
          <p className={styles.lede}>
            Each rescuer posts its reasoning sealed to the same drand round as its bid. Nobody, including our own Settler and
            Voice_Agent, can read it early. When the round unlocks, your browser decrypts every record.
          </p>
        </header>
        {!cfg.decisionTopic ? (
          <NotDeployed what="The Decision_Topic" env="NEXT_PUBLIC_DECISION_TOPIC_ID" />
        ) : rounds.length === 0 ? (
          <p className={styles.empty}>{decisions.loaded ? 'No decisions posted yet.' : 'Reading the Decision_Topic…'}</p>
        ) : (
          rounds.slice(0, 3).map((r) => <DecisionPanel key={r.roundId} roundId={r.roundId} drandRound={r.drandRound} items={r.items} index={index} {...(openRecord ? { openRecord } : {})} />)
        )}
      </section>

      {/* ---------- Evolution ---------- */}
      <section className={styles.section} aria-labelledby="evolution-title">
        <header className={styles.sectionHead}>
          <p className="label">Fleet_Manager</p>
          <h2 id="evolution-title" className={styles.sectionTitle}>
            Losing agents are replaced
          </h2>
          <p className={styles.lede}>
            Any rescuer whose net profit over its last 10 rounds is below zero loses its ENS name. A new agent with a changed
            strategy takes its place.
          </p>
        </header>
        {events.length === 0 ? (
          <p className={styles.empty}>No prune or spawn events yet.</p>
        ) : (
          <ol className={styles.events}>
            {events.map((e) => (
              <li key={e.sequenceNumber} data-event={e.message.event}>
                <span className={styles.eventKind}>{e.message.event === 'prune' ? 'Pruned' : 'Spawned'}</span>
                <span className={styles.ens}>{e.message.ens}</span>
                <span className="tnum">{e.message.event === 'prune' ? formatUsdMicros(BigInt(e.message.netProfit)) : e.message.strategy}</span>
                <a href={e.hashscanUrl} target="_blank" rel="noreferrer">
                  HCS
                </a>
                {e.message.txRef.startsWith('0x') && (
                  <a href={`${SEPOLIA_ETHERSCAN}/tx/${e.message.txRef}`} target="_blank" rel="noreferrer">
                    Sepolia tx
                  </a>
                )}
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
