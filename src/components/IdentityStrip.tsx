import React, { useEffect, useState } from 'react';
import { useIdentity } from '../hooks/useIdentity';
import type { IdentityStep, IdentityStepKey } from '../identity';
import { playIconClickSound } from '../utils/sound';
import {
  linuxNotesButtonStyle,
  linuxNotesSectionStyle,
  linuxNotesSubtleTextStyle,
} from './linuxNotesTheme';

/**
 * The three green dots: ● Wallet → ● Signed in → ● RemiliaNET.
 *
 * One component, three shapes:
 *  - `compact` — taskbar: the dots plus the next step as a small button.
 *  - `full`    — profile / setup card: one row per step with its button and hint.
 *  - `inline`  — inside another control (market gate, chat footer): only the next
 *                step's button, and nothing at all once the steps up to `upTo` are green.
 *
 * Every failure renders as a sentence plus the button that fixes it; nothing here
 * ever shows a raw error code. Click SFX per the RemiliaNET design notes.
 */

const GREEN = '#3fb950';
const GREY = '#9a9a94';
const AMBER = '#d6b04a';
const ORDER: IdentityStepKey[] = ['wallet', 'signed', 'remilia'];

const Dot: React.FC<{ step: IdentityStep; size?: number }> = ({ step, size = 9 }) => {
  const color = step.state === 'done' ? GREEN : step.state === 'pending' ? AMBER : GREY;
  return (
    <span
      aria-label={`${step.label}: ${step.state}`}
      title={`${step.label} — ${step.state === 'done' ? 'done' : step.cta}`}
      style={{
        display: 'inline-block',
        width: size,
        height: size,
        borderRadius: '50%',
        background: color,
        boxShadow: step.state === 'done' ? `0 0 0 2px rgba(63,185,80,0.25)` : 'inset 0 0 0 1px rgba(0,0,0,0.25)',
        animation: step.state === 'pending' ? 'lawbIdentityPulse 1.2s ease-in-out infinite' : undefined,
        flex: '0 0 auto',
      }}
    />
  );
};

const KEYFRAMES = `@keyframes lawbIdentityPulse{0%,100%{opacity:1}50%{opacity:.35}}`;

export interface IdentityStripProps {
  variant?: 'compact' | 'full' | 'inline';
  /** For `inline`: render nothing once every step up to and including this one is done. */
  upTo?: IdentityStepKey;
  isMobile?: boolean;
  /** Full variant only: heading text. */
  title?: string;
}

export const IdentityStrip: React.FC<IdentityStripProps> = ({ variant = 'compact', upTo = 'remilia', isMobile = false, title }) => {
  const id = useIdentity();
  const shown = id.steps.filter((s) => ORDER.indexOf(s.key) <= ORDER.indexOf(upTo));
  const next = shown.find((s) => s.state !== 'done') ?? null;
  const complete = next === null;

  const click = (action: IdentityStep['action']) => {
    playIconClickSound();
    id.act(action);
  };

  const errorBlock = id.error && !id.error.silent && (
    <div
      role="alert"
      style={{
        marginTop: 6,
        padding: '6px 8px',
        borderRadius: 8,
        background: '#fff3f0',
        border: '1px solid #e8b4a8',
        color: '#7a2e1f',
        fontSize: isMobile ? 12 : 11,
        display: 'flex',
        gap: 8,
        alignItems: 'center',
        flexWrap: 'wrap',
      }}
    >
      <span style={{ flex: '1 1 160px' }}>{id.error.message}</span>
      {id.error.cta && id.error.action !== 'none' && (
        <button type="button" style={linuxNotesButtonStyle(isMobile)} onClick={() => click(id.error!.action)}>
          {id.error.cta}
        </button>
      )}
      <button type="button" onClick={id.dismissError} aria-label="Dismiss" style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#7a2e1f' }}>
        ×
      </button>
    </div>
  );

  if (variant === 'inline') {
    if (complete && !id.error) return null;
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        {next && (
          <button
            type="button"
            style={linuxNotesButtonStyle(isMobile)}
            disabled={next.action === 'none'}
            onClick={() => click(next.action)}
            title={next.hint}
          >
            {next.cta}
          </button>
        )}
        {errorBlock}
      </div>
    );
  }

  if (variant === 'compact') {
    return (
      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }} data-identity-strip="compact">
        <style>{KEYFRAMES}</style>
        <span style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
          {shown.map((s) => (
            <Dot key={s.key} step={s} size={8} />
          ))}
        </span>
        {next ? (
          <button
            type="button"
            onClick={() => click(next.action)}
            disabled={next.action === 'none'}
            title={next.hint ?? next.cta}
            style={{
              background: next.action === 'none' ? 'transparent' : 'rgba(255,255,255,0.10)',
              border: `1px solid ${next.action === 'none' ? 'transparent' : 'rgba(255,255,255,0.25)'}`,
              borderRadius: 6,
              color: '#e2e8f0',
              fontSize: 11,
              padding: '2px 7px',
              cursor: next.action === 'none' ? 'default' : 'pointer',
              whiteSpace: 'nowrap',
            }}
          >
            {next.cta}
          </button>
        ) : (
          <span style={{ fontSize: 11, color: '#9fd8ad' }} title="Wallet connected, signed in, RemiliaNET linked">
            {id.link?.handle ? `@${id.link.handle}` : 'all set'}
          </span>
        )}
      </div>
    );
  }

  // full
  return (
    <div style={{ ...linuxNotesSectionStyle(isMobile), marginBottom: 16, width: '100%', maxWidth: 600 }} data-identity-strip="full">
      <style>{KEYFRAMES}</style>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8, gap: 8 }}>
        <div style={{ fontWeight: 650, fontSize: isMobile ? 14 : 13 }}>
          <span style={{ color: '#6f6f6a', fontWeight: 500, marginRight: 6 }}>身份</span>
          {title ?? 'Your setup'}
        </div>
        <span style={linuxNotesSubtleTextStyle(isMobile)}>
          {id.doneCount} of {shown.length} done
        </span>
      </div>
      <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
        {shown.map((s) => {
          const isNext = next?.key === s.key;
          return (
            <li
              key={s.key}
              style={{
                display: 'grid',
                gridTemplateColumns: '14px minmax(0,1fr) auto',
                gap: 8,
                alignItems: 'center',
                padding: '6px 8px',
                borderRadius: 8,
                background: isNext ? '#fffbea' : 'transparent',
                border: isNext ? '1px solid #f0dfa0' : '1px solid transparent',
                opacity: s.state === 'locked' ? 0.55 : 1,
              }}
            >
              <Dot step={s} size={11} />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: isMobile ? 13 : 12, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.label}</div>
                {isNext && s.hint && <div style={{ ...linuxNotesSubtleTextStyle(isMobile), marginTop: 2 }}>{s.hint}</div>}
              </div>
              {s.state === 'done' ? (
                <span style={{ color: GREEN, fontWeight: 700, fontSize: 12 }}>✓</span>
              ) : isNext ? (
                <button type="button" style={linuxNotesButtonStyle(isMobile)} disabled={s.action === 'none'} onClick={() => click(s.action)}>
                  {s.cta}
                </button>
              ) : null}
            </li>
          );
        })}
      </ol>
      {errorBlock}
    </div>
  );
};

const CARD_DISMISSED_KEY = 'lawb_identity_card_dismissed';
const CARD_COMPLETE_KEY = 'lawb_identity_complete';

/**
 * First-visit helper: a small card with the full strip that lives until the three
 * dots are green (then never again) or the visitor closes it (then not this session).
 */
export const IdentitySetupCard: React.FC<{ isMobile?: boolean }> = ({ isMobile = false }) => {
  const id = useIdentity();
  const [hidden, setHidden] = useState<boolean>(() => {
    try {
      return localStorage.getItem(CARD_COMPLETE_KEY) === '1' || sessionStorage.getItem(CARD_DISMISSED_KEY) === '1';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    if (id.complete && id.walletKey) {
      try {
        localStorage.setItem(CARD_COMPLETE_KEY, '1');
      } catch {
        /* ignore */
      }
      setHidden(true);
    }
  }, [id.complete, id.walletKey]);

  if (hidden) return null;

  const dismiss = () => {
    try {
      sessionStorage.setItem(CARD_DISMISSED_KEY, '1');
    } catch {
      /* ignore */
    }
    setHidden(true);
  };

  return (
    <div
      style={{
        position: 'fixed',
        left: isMobile ? 8 : 12,
        right: isMobile ? 8 : 'auto',
        bottom: isMobile ? 64 : 56,
        width: isMobile ? 'auto' : 340,
        zIndex: 1500,
        filter: 'drop-shadow(0 6px 16px rgba(0,0,0,0.25))',
      }}
      data-identity-card
    >
      <div style={{ position: 'relative' }}>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Close setup card"
          style={{ position: 'absolute', top: 6, right: 8, zIndex: 1, background: 'none', border: 'none', cursor: 'pointer', fontSize: 16, color: '#6f6f6a' }}
        >
          ×
        </button>
        <IdentityStrip variant="full" isMobile={isMobile} title="2 minutes to set up" />
      </div>
    </div>
  );
};

export default IdentityStrip;
