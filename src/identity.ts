/**
 * Identity on lawb.xyz is three steps, always in this order:
 *
 *   ● Wallet  →  ● Signed in  →  ● RemiliaNET
 *
 * 1. Wallet     — a wallet is connected (AppKit). Nothing else exists without it.
 * 2. Signed in  — that wallet signed the free login message once, so the site can
 *                 save scores/profile (Firebase session keyed by the wallet).
 * 3. RemiliaNET — the wallet's *primary* profile carries a verified RemiliaNET
 *                 handle (admin-written link). Only ever offered from the primary
 *                 wallet; a linked secondary wallet is told to switch instead of
 *                 being shown a failing button.
 *
 * This module is the pure part: derive the strip from raw inputs, and map every
 * failure code to a message *and the button that fixes it*. No React, no network,
 * so it is unit-tested directly (tests/identity.test.cjs).
 */
import type { WalletAuthStatus } from './firebaseWalletAuth';

export type IdentityStepKey = 'wallet' | 'signed' | 'remilia';
export type IdentityStepState = 'done' | 'todo' | 'pending' | 'locked';
export type IdentityAction =
  | 'connect'
  | 'signIn'
  | 'linkRemilia'
  | 'switchWallet'
  | 'openProfile'
  | 'retry'
  | 'none';

export interface IdentityStep {
  key: IdentityStepKey;
  /** Short name shown next to the dot. */
  label: string;
  state: IdentityStepState;
  /** Button text when this is the next thing to do (todo) or what is happening (pending). */
  cta: string;
  /** One line of plain-language context under the button, optional. */
  hint?: string;
  action: IdentityAction;
}

export interface IdentityInput {
  walletConnected: boolean;
  /** Short display of the connected wallet, for labels. */
  walletLabel?: string;
  authStatus: WalletAuthStatus;
  /** False hides the RemiliaNET step entirely (login client not configured). */
  remiliaEnabled: boolean;
  /** True once we know which wallet is the profile's primary. */
  primaryKnown: boolean;
  /** Connected wallet IS the primary (or has no linked group). */
  isPrimary: boolean;
  /** Short display of the primary wallet, for the "use your main wallet" hint. */
  primaryLabel?: string;
  link: 'unknown' | 'linked' | 'none';
  linkedHandle?: string;
  /** A link/sign-in action is in flight. */
  busy: boolean;
}

export interface IdentityModel {
  steps: IdentityStep[];
  /** The first step that is not done, or null when everything is green. */
  next: IdentityStep | null;
  complete: boolean;
  /** How many of the shown steps are done — for "2 of 3" style summaries. */
  doneCount: number;
}

export function deriveIdentity(i: IdentityInput): IdentityModel {
  const steps: IdentityStep[] = [];

  steps.push(
    i.walletConnected
      ? { key: 'wallet', label: i.walletLabel ? `Wallet ${i.walletLabel}` : 'Wallet', state: 'done', cta: 'Connected', action: 'none' }
      : { key: 'wallet', label: 'Wallet', state: 'todo', cta: 'Connect wallet', hint: 'MetaMask, Rainbow, Phantom — any of them.', action: 'connect' },
  );

  if (!i.walletConnected) {
    steps.push({ key: 'signed', label: 'Signed in', state: 'locked', cta: 'Sign in (free)', action: 'signIn' });
  } else {
    switch (i.authStatus) {
      case 'signed':
        steps.push({ key: 'signed', label: 'Signed in', state: 'done', cta: 'Signed in', action: 'none' });
        break;
      case 'signing':
        steps.push({ key: 'signed', label: 'Signed in', state: 'pending', cta: 'Finishing sign-in…', hint: 'Approve the message in your wallet. It is free — no gas, no transaction.', action: 'none' });
        break;
      case 'declined':
        steps.push({ key: 'signed', label: 'Signed in', state: 'todo', cta: 'Tap to sign (free)', hint: 'The signature was cancelled. It only proves the wallet is yours — nothing is sent.', action: 'signIn' });
        break;
      case 'failed':
        steps.push({ key: 'signed', label: 'Signed in', state: 'todo', cta: 'Retry sign-in', hint: 'Sign-in did not go through. Try once more.', action: 'signIn' });
        break;
      case 'none':
        steps.push({ key: 'signed', label: 'Signed in', state: 'todo', cta: 'Sign in (free)', hint: 'One signature so your scores and profile can be saved.', action: 'signIn' });
        break;
      default:
        steps.push({ key: 'signed', label: 'Signed in', state: 'pending', cta: 'Checking…', action: 'none' });
    }
  }

  if (i.remiliaEnabled) {
    const signed = i.walletConnected && i.authStatus === 'signed';
    if (!signed) {
      steps.push({ key: 'remilia', label: 'RemiliaNET', state: 'locked', cta: 'Sign in with RemiliaNET', action: 'linkRemilia' });
    } else if (i.link === 'linked') {
      steps.push({ key: 'remilia', label: i.linkedHandle ? `RemiliaNET @${i.linkedHandle}` : 'RemiliaNET', state: 'done', cta: 'Linked', action: 'none' });
    } else if (!i.primaryKnown || i.link === 'unknown') {
      steps.push({ key: 'remilia', label: 'RemiliaNET', state: 'pending', cta: 'Checking…', action: 'none' });
    } else if (!i.isPrimary) {
      steps.push({
        key: 'remilia',
        label: 'RemiliaNET',
        state: 'todo',
        cta: i.primaryLabel ? `Use main wallet ${i.primaryLabel}` : 'Use your main wallet',
        hint: 'RemiliaNET links to your main wallet. Switch to it, then sign in.',
        action: 'switchWallet',
      });
    } else if (i.busy) {
      steps.push({ key: 'remilia', label: 'RemiliaNET', state: 'pending', cta: 'Signing in…', hint: 'Finish in the RemiliaNET window.', action: 'none' });
    } else {
      steps.push({
        key: 'remilia',
        label: 'RemiliaNET',
        state: 'todo',
        cta: 'Sign in with RemiliaNET',
        hint: 'Shows your handle and pfp here and counts you in for points.',
        action: 'linkRemilia',
      });
    }
  }

  const next = steps.find((s) => s.state !== 'done') ?? null;
  const doneCount = steps.filter((s) => s.state === 'done').length;
  return { steps, next, complete: next === null, doneCount };
}

export interface IdentityErrorView {
  message: string;
  /** Button text; omitted when there is nothing to press. */
  cta?: string;
  action: IdentityAction;
  /** True for "the user changed their mind" — show nothing at all. */
  silent?: boolean;
}

/** Every RemiliaNET link failure, as a sentence plus the button that fixes it. */
export function describeLinkError(code: string | undefined): IdentityErrorView {
  switch (code) {
    case 'popup_closed':
      return { message: '', action: 'none', silent: true };
    case 'popup_blocked':
      return { message: 'Your browser blocked the sign-in window.', cta: 'Open sign-in', action: 'retry' };
    case 'timeout':
      return { message: 'That took too long.', cta: 'Try again', action: 'retry' };
    case 'handle_taken':
      return {
        message: 'That RemiliaNET account is already on another wallet. Link the two wallets under one profile, then sign in from the main one.',
        cta: 'Link wallets',
        action: 'openProfile',
      };
    case 'wallet_not_authed':
    case 'invalid_wallet_session':
      return { message: 'Sign in with your wallet first — it is free.', cta: 'Sign in', action: 'signIn' };
    case 'use_primary':
      return { message: 'RemiliaNET links to your main wallet.', cta: 'Switch wallet', action: 'switchWallet' };
    case 'not_configured':
      return { message: 'RemiliaNET sign-in is not available yet.', action: 'none' };
    case 'state_mismatch':
    case 'no_code':
    case 'exchange_failed':
      return { message: 'RemiliaNET did not finish the sign-in.', cta: 'Try again', action: 'retry' };
    case 'rate_limited':
      return { message: 'Too many tries. Wait a minute.', action: 'none' };
    default:
      return { message: 'Something went wrong.', cta: 'Try again', action: 'retry' };
  }
}

/** `0x9387…1090` / `7xKX…9Ab2` for buttons and hints. */
export function shortWallet(addr: string | null | undefined): string {
  if (!addr) return '';
  return addr.length > 12 ? `${addr.slice(0, 6)}…${addr.slice(-4)}` : addr;
}

// ---------------------------------------------------------------- redirect mode
// When the sign-in cannot use a popup (installed PWA, popup blocked), the page
// itself goes to RemiliaNET and comes back. What we need to survive the round
// trip is stored here; these helpers are pure so the parsing is testable.

export const REMILIA_PENDING_KEY = 'lawb_remilia_pending';
export const REMILIA_RETURN_KEY = 'lawb_remilia_return';
/** A pending redirect older than this is stale (user wandered off) and is dropped. */
export const REMILIA_PENDING_MAX_AGE_MS = 15 * 60 * 1000;

export interface RemiliaPending {
  verifier: string;
  state: string;
  walletKey: string;
  redirectUri: string;
  at: number;
}

export interface RemiliaReturn {
  code?: string | null;
  state?: string | null;
  error?: string | null;
}

export type RedirectResolution =
  | { kind: 'none' }
  | { kind: 'stale' }
  | { kind: 'error'; code: string }
  | { kind: 'ready'; pending: RemiliaPending; code: string };

/** Decide what a page load should do with whatever the callback page left behind. */
export function resolveRedirectReturn(
  pendingRaw: string | null,
  returnRaw: string | null,
  now = Date.now(),
): RedirectResolution {
  if (!returnRaw) return { kind: 'none' };
  let ret: RemiliaReturn;
  let pending: RemiliaPending | null = null;
  try {
    ret = JSON.parse(returnRaw) as RemiliaReturn;
    pending = pendingRaw ? (JSON.parse(pendingRaw) as RemiliaPending) : null;
  } catch {
    return { kind: 'stale' };
  }
  if (!pending || !pending.verifier || !pending.state || !pending.walletKey) return { kind: 'stale' };
  if (now - Number(pending.at || 0) > REMILIA_PENDING_MAX_AGE_MS) return { kind: 'stale' };
  if (ret.error) return { kind: 'error', code: String(ret.error) };
  if (ret.state !== pending.state) return { kind: 'error', code: 'state_mismatch' };
  if (!ret.code) return { kind: 'error', code: 'no_code' };
  return { kind: 'ready', pending, code: ret.code };
}
