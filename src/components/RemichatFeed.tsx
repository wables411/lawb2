import React, { useEffect, useRef, useState } from 'react';
import { REMICHAT_URL, REMILIA_ORIGIN } from '../config/remiliaNet';
import { useIdentity } from '../hooks/useIdentity';
import { IdentityStrip } from './IdentityStrip';

/**
 * RemiliaNET global chat, read-only. Renders the droplet-published mirror
 * (elo-indexer/remichat.mjs -> https://chess.lawb.xyz/remichat.json): one small
 * static file, CDN-cacheable, refreshed once a minute while the tab is open —
 * the same discipline as the Tides rail. No RemiliaNET credential ever reaches
 * the browser; posting is a later step (user-delegated `chat.write`).
 */

export interface RemichatMessage {
  id: string;
  handle: string;
  display_name: string;
  avatar_url: string | null;
  text: string;
  created_at: number;
}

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
  }, [messages?.length]);

  return (
    <>
      <div className="chat-messages remichat-messages" style={{ fontSize: isMobile ? 13 : 12 }}>
        {messages === null && !error && <div className="chat-loading">Loading RemiliaNET chat…</div>}
        {error && messages === null && (
          <div className="chat-error">Remichat mirror unreachable right now.</div>
        )}
        {messages?.length === 0 && <div className="chat-loading">Quiet in there.</div>}
        {messages?.map((m) => (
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
          <span>
            You&apos;re <strong>@{id.link.handle}</strong> · posting from here is coming ·{' '}
            <a href={`${REMILIA_ORIGIN}/`} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'underline' }}>
              post on remilia.net
            </a>
          </span>
        ) : (
          <>
            <span style={{ flex: '1 1 140px' }}>Live from RemiliaNET · read-only here</span>
            <IdentityStrip variant="inline" upTo="remilia" isMobile={isMobile} />
          </>
        )}
      </div>
    </>
  );
};

export default RemichatFeed;
