'use client';

/**
 * Live phone-call feed for the cockpit (Requirement 27.17). Two sources, merged by callId and seq:
 * - the Call_Topic on the mirror node (NEXT_PUBLIC_CALL_TOPIC_ID), polled about every 1.5 s:
 *   the public, verifiable record;
 * - the Phone_Call_Service's SSE stream (NEXT_PUBLIC_PHONE_EVENTS_URL), when set: the same events
 *   a few seconds before consensus, so the transcript keeps pace with the voice.
 */
import { fetchMessages } from '@soft-landing/core';
import { useEffect, useMemo, useState } from 'react';
import { applyCallMessage, applyStreamFrame, EMPTY_FEED, latestCall, type CallFeed, type CallView } from './callFeed';

export interface PhoneFeedConfig {
  callTopicId: string | null;
  eventsUrl: string | null;
  mirrorUrl: string;
}

const TOPIC = /^0\.0\.\d{1,12}$/;

export function phoneFeedConfig(mirrorUrl: string): PhoneFeedConfig {
  const topic = process.env.NEXT_PUBLIC_CALL_TOPIC_ID?.trim() ?? '';
  const events = process.env.NEXT_PUBLIC_PHONE_EVENTS_URL?.trim().replace(/\/+$/, '') ?? '';
  return {
    callTopicId: TOPIC.test(topic) ? topic : null,
    eventsUrl: /^https:\/\//.test(events) ? events : null,
    mirrorUrl,
  };
}

/** Only read the last 30 minutes of the Call_Topic on load: older calls are not live. */
const LOOKBACK_S = 30 * 60;

export function usePhoneCall(cfg: PhoneFeedConfig, loanId: string | null): { call: CallView | null; error: string | null; sources: string[] } {
  const [feed, setFeed] = useState<CallFeed>(EMPTY_FEED);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!cfg.callTopicId) return;
    const topic = cfg.callTopicId;
    let cancelled = false;
    let cursor = `${Math.floor(Date.now() / 1000) - LOOKBACK_S}.000000000`;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const r = await fetchMessages(topic, cursor, { baseUrl: cfg.mirrorUrl });
        if (cancelled) return;
        if (r.lastTimestamp) cursor = r.lastTimestamp;
        const calls = r.messages.filter((m) => m.message.type === 'call');
        if (calls.length) {
          setFeed((f) => calls.reduce<CallFeed>((acc, m) => (m.message.type === 'call' ? applyCallMessage(acc, m.message, m.hashscanUrl) : acc), f));
        }
        setError(null);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'mirror node unavailable');
      }
      if (!cancelled) timer = setTimeout(poll, 1500);
    };
    void poll();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [cfg.callTopicId, cfg.mirrorUrl]);

  useEffect(() => {
    if (!cfg.eventsUrl || typeof EventSource === 'undefined') return;
    const es = new EventSource(`${cfg.eventsUrl}/events`);
    es.onmessage = (e: MessageEvent<string>) => setFeed((f) => applyStreamFrame(f, e.data));
    return () => es.close();
  }, [cfg.eventsUrl]);

  const call = useMemo(() => latestCall(feed, loanId), [feed, loanId]);
  const sources = [cfg.callTopicId ? 'HCS' : null, cfg.eventsUrl ? 'live stream' : null].filter((s): s is string => s !== null);
  return { call, error, sources };
}
