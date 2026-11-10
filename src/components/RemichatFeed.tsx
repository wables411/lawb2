import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { REMICHAT_URL, REMILIA_ORIGIN } from '../config/remiliaNet';
import { useIdentity } from '../hooks/useIdentity';
import {
  describePostError,
  postRemichatMessage,
  REMICHAT_COOLDOWN_MS,
  REMICHAT_MAX_CHARS,
  REMILIA_CHAT_WRITE_SCOPE,
  RemichatPostError,
  type RemichatMessage,
  type RemichatPostCode,
} from '../remiliaChat';
import { readRemiliaSession, REMILIA_SESSION_EVENT, sessionGrants } from '../remiliaSession';
import { IdentityStrip } from './IdentityStrip';

/**
 * RemiliaNET global chat.
 *
 * Reading: the droplet-published mirror (elo-indexer/remichat.mjs ->
 * https://chess.lawb.xyz/remichat.json) — one small static file, CDN-cacheable,
 * refreshed once a minute while the tab is open, same discipline as the Tides
 * rail. Works for everyone, signed in or not.
 *
 * Posting: a signed-in RemiliaNET user posts straight to remilia.net with their
 * own session (remiliaChat.ts). The reply the API returns is shown at once; the
 * mirror catches up within a minute or so and the two are merged by id.
 */

export type { RemichatMessage };

interface RemichatPayload {
  generated_at?: string;
  messages?: RemichatMessage[];
}

const REFRESH_MS = 60_000;

function timeLabel(ms: number): string {
  if (!ms) return '';
  const d = new Date(ms);
  const now = Date.now();
  const diff = now - ms;
  if (diff < 60_000) return 'now';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h`;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

const RemichatFeed: React.FC<{ isMobile?: boolean }> = ({ isMobile = false }) => {
  const [messages, setMessages] = useState<RemichatMessage[] | null>(null);
  const [error, setError] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const id = useIdentity();

  // --- posting -------------------------------------------------------------
  const sessionKey = id.primaryKey;
  const [session, setSession] = useState(() => readRemiliaSession(sessionKey));
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [cooling, setCooling] = useState(false);
  const [postError, setPostError] = useState<RemichatPostCode | null>(null);
  /** Own posts the mirror has not picked up yet. */
  const [mine, setMine] = useState<RemichatMessage[]>([]);

  useEffect(() => {
    const sync = () => {
      const next = readRemiliaSession(sessionKey);
      setSession(next);
      if (next) setPostError(null); // a fresh sign-in may carry a different grant
    };
    sync();
    window.addEventListener(REMILIA_SESSION_EVENT, sync);
    return () => window.removeEventListener(REMILIA_SESSION_EVENT, sync);
  }, [sessionKey]);

  const canWrite = sessionGrants(session, REMILIA_CHAT_WRITE_SCOPE); // null = grant unknown, let the API decide

  const submit = useCallback(() => {
    const text = draft.trim();
    if (!text || !sessionKey || sending || cooling) return;
    setSending(true);
    setPostError(null);
    postRemichatMessage(sessionKey, text)
      .then((posted) => {
        setDraft('');
        setMine((prev) => [...prev, posted]);
        setCooling(true);
        window.setTimeout(() => setCooling(false), REMICHAT_COOLDOWN_MS);
      })
      .catch((e: unknown) => setPostError(e instanceof RemichatPostError ? e.code : 'failed'))
      .finally(() => setSending(false));
  }, [draft, sessionKey, sending, cooling]);

  const shown = useMemo(() => {
    if (!messages) return messages;
    const seen = new Set(messages.map((m) => m.id));
    const pending = mine.filter((m) => !seen.has(m.id));
    return pending.length ? [...messages, ...pending] : messages;
  }, [messages, mine]);

  useEffect(() => {
    let cancelled = false;
    const ctl = new AbortController();
    const load = async () => {
      try {
        const res = await fetch(REMICHAT_URL, { signal: ctl.signal });
        if (!res.ok) throw new Error(String(res.status));
        const json = (await res.json()) as RemichatPayload;
        if (!cancelled) {
          setMessages(Array.isArray(json.messages) ? json.messages : []);
          setError(false);
        }
      } catch {
        if (!cancelled) setError(true);
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), REFRESH_MS);
    return () => {
      cancelled = true;
      ctl.abort();
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [shown?.length]);

  return (
    <>
      <div className="chat-messages remichat-messages" style={{ fontSize: isMobile ? 13 : 12 }}>
        {messages === null && !error && <div className="chat-loading">Loading RemiliaNET chat…</div>}
        {error && messages === null && (
          <div className="chat-error">Remichat mirror unreachable right now.</div>
        )}
        {shown?.length === 0 && <div className="chat-loading">Quiet in there.</div>}
        {shown?.map((m) => (
          <div key={m.id} className="chat-message remichat-message" style={{ display: 'flex', gap: 8, alignItems: 'flex-start', padding: '4px 0' }}>
            {m.avatar_url ? (
              <img
                src={m.avatar_url}
                alt=""
                width={24}
                height={24}
                loading="lazy"
                style={{ width: 24, height: 24, borderRadius: 6, imageRendering: 'pixelated', flex: '0 0 auto', marginTop: 2 }}
              />
            ) : (
              <span style={{ width: 24, height: 24, borderRadius: 6, background: '#dfe8ff', flex: '0 0 auto' }} />
            )}
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: isMobile ? 11 : 10.5, color: '#4a3f8a', fontWeight: 700 }}>
                <a
                  href={`${REMILIA_ORIGIN}/@${encodeURIComponent(m.handle)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ color: 'inherit', textDecoration: 'none' }}
                >
                  {m.display_name || m.handle || 'anon'}
                </a>
                <span style={{ color: '#888', fontWeight: 400, marginLeft: 6 }}>{timeLabel(m.created_at)}</span>
              </div>
              <div style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{m.text}</div>
            </div>
          </div>
        ))}
        <div ref={bottomRef} />
      </div>
      <div className="chat-input-area" style={{ padding: '8px 10px', fontSize: isMobile ? 12 : 11, color: '#333', flexWrap: 'wrap' }}>
        {id.complete && id.link ? (
          session && canWrite !== false && postError !== 'no_scope' && postError !== 'reconnect' ? (
            <>
              <input
                className="chat-input"
                type="text"
                value={draft}
                maxLength={REMICHAT_MAX_CHARS}
                disabled={sending}
                placeholder={`Message RemiliaNET as @${id.link.handle}`}
                aria-label="Message RemiliaNET chat"
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    submit();
                  }
                }}
              />
              <button className="chat-send-btn" onClick={submit} disabled={sending || cooling || !draft.trim()}>
                {sending ? 'Sending…' : 'Send'}
              </button>
              {postError && (
                <div role="alert" style={{ flex: '1 0 100%', color: '#a00000' }}>
                  {describePostError(postError).message}
                </div>
              )}
            </>
          ) : session && (canWrite === false || postError === 'no_scope') ? (
            <span>
              You&apos;re <strong>@{id.link.handle}</strong> · {describePostError('no_scope').message}{' '}
              <a href={`${REMILIA_ORIGIN}/`} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'underline' }}>
                Post on remilia.net
              </a>
            </span>
          ) : (
            <>
              <span style={{ flex: '1 1 140px' }}>
                {id.error?.message ||
                  (postError === 'reconnect'
                    ? describePostError('reconnect').message
                    : <>You&apos;re <strong>@{id.link.handle}</strong></>)}
              </span>
              {id.error?.cta ? (
                <button className="chat-send-btn" onClick={() => id.act(id.error!.action)}>
                  {id.error.cta}
                </button>
              ) : (
                <button
                  className="chat-send-btn"
                  disabled={id.busy}
                  onClick={() => {
                    setPostError(null);
                    id.act('linkRemilia'); // straight from the click: the popup must open inside the gesture
                  }}
                >
                  {id.busy ? 'Signing in…' : 'Reconnect to post'}
                </button>
              )}
            </>
          )
        ) : (
          <>
            <span style={{ flex: '1 1 140px' }}>Live from RemiliaNET · sign in to post</span>
            <IdentityStrip variant="inline" upTo="remilia" isMobile={isMobile} />
          </>
        )}
      </div>
    </>
  );
};

export default RemichatFeed;
