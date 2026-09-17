import { dlog } from './utils/devLog';
/**
 * Wallet -> Firebase Auth sign-in (client side).
 *
 * Database rules only accept writes to leaderboard/profiles/usernames/
 * wallet_links entries whose key equals auth.uid, so before any wallet-keyed
 * write the connected wallet must prove ownership once: sign a short login
 * message, exchange it at /api/wallet-auth for a Firebase custom token, and
 * signInWithCustomToken. The session persists in the browser, so users are
 * only prompted to sign again after it expires or on a new device.
 *
 * EVM and Solana wallets get independent auth sessions (separate Firebase app
 * instances — see getFirebaseAppForKey) so both can stay signed in at once.
 */
import { database, getFirebaseAppForKey } from './firebaseApp';
import { normalizeLeaderboardPathKey } from './firebaseLeaderboard';

export type WalletChain = 'evm' | 'solana';

/** Sign function supplied by the caller: gets the login message, returns the signature string (EVM hex / Solana base58). */
export type WalletMessageSigner = (message: string) => Promise<string>;

export function buildWalletLoginMessage(pathKey: string): string {
  return [
    'lawb.xyz wallet login',
    `address: ${pathKey}`,
    `issued: ${new Date().toISOString()}`,
    '',
    'This signature only proves wallet ownership to save your scores and profile.',
    'It costs nothing and sends no transaction.',
  ].join('\n');
}

const inFlight = new Map<string, Promise<boolean>>();

// ---------------------------------------------------------------- status feed
// The identity strip needs to know *why* a wallet is not signed in (prompt still
// open vs. user declined vs. exchange failed), not just whether it is. Every
// transition in ensureWalletDbAuth publishes here; a persisted session found on
// boot publishes 'signed' via onAuthStateChanged.
export type WalletAuthStatus = 'unknown' | 'none' | 'signing' | 'signed' | 'declined' | 'failed';

const statusByKey = new Map<string, WalletAuthStatus>();
const statusListeners = new Set<() => void>();
const watchedApps = new Set<string>();

function publishStatus(pathKey: string, status: WalletAuthStatus): void {
  if (statusByKey.get(pathKey) === status) return;
  statusByKey.set(pathKey, status);
  for (const l of statusListeners) l();
}

export function getWalletAuthStatus(pathKey: string | null | undefined): WalletAuthStatus {
  return pathKey ? (statusByKey.get(pathKey) ?? 'unknown') : 'unknown';
}

export function subscribeWalletAuth(listener: () => void): () => void {
  statusListeners.add(listener);
  return () => {
    statusListeners.delete(listener);
  };
}

/** Wallet-rejected-the-signature vs. everything else (network, exchange, missing signer). */
function isUserDeclined(err: unknown): boolean {
  const e = err as { name?: string; code?: number | string; message?: string; cause?: { code?: number } };
  if (!e) return false;
  if (e.code === 4001 || e.cause?.code === 4001) return true;
  if (/UserRejected|UserDenied/i.test(String(e.name ?? ''))) return true;
  return /reject|denied|declin|cancel/i.test(String(e.message ?? ''));
}

/**
 * Resolve the current status for a wallet key without prompting: 'signed' when a
 * (possibly persisted) Firebase session matches, otherwise 'none'. Also attaches a
 * one-time auth-state watcher per app instance so a session restored later flips
 * the status on its own.
 */
export async function primeWalletAuthStatus(pathKey: string): Promise<WalletAuthStatus> {
  if (!database) {
    publishStatus(pathKey, 'failed');
    return 'failed';
  }
  try {
    const { getAuth, onAuthStateChanged } = await import('firebase/auth');
    const app = getFirebaseAppForKey(pathKey);
    const auth = getAuth(app);
    if (!watchedApps.has(app.name)) {
      watchedApps.add(app.name);
      onAuthStateChanged(auth, (user) => {
        if (user?.uid) {
          publishStatus(user.uid, 'signed');
        }
      });
    }
    // Firebase restores a persisted session asynchronously; give it a beat before
    // declaring 'none' so the strip doesn't flash "sign in" at returning users.
    for (let i = 0; i < 6; i++) {
      if (auth.currentUser?.uid === pathKey) {
        publishStatus(pathKey, 'signed');
        return 'signed';
      }
      const inflight = inFlight.has(pathKey);
      if (inflight) return getWalletAuthStatus(pathKey);
      await new Promise((r) => setTimeout(r, 150));
    }
    const current = getWalletAuthStatus(pathKey);
    if (current === 'unknown') publishStatus(pathKey, 'none');
    return getWalletAuthStatus(pathKey);
  } catch {
    publishStatus(pathKey, 'failed');
    return 'failed';
  }
}

/** True if this wallet key already has a live Firebase auth session. */
export async function isWalletDbAuthed(pathKey: string): Promise<boolean> {
  if (!database) return false;
  const { getAuth } = await import('firebase/auth');
  return getAuth(getFirebaseAppForKey(pathKey)).currentUser?.uid === pathKey;
}

/**
 * Wait for this wallet's auth session to appear (the sign-in prompt may still be
 * open when a caller wants to write). Resolves false on timeout — callers should
 * then degrade to read-only behavior rather than attempt a write the rules reject.
 */
export async function waitForWalletDbAuth(address: string, timeoutMs = 8000): Promise<boolean> {
  const pathKey = normalizeLeaderboardPathKey(address);
  if (!pathKey) return false;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isWalletDbAuthed(pathKey)) return true;
    await new Promise((r) => setTimeout(r, 400));
  }
  return isWalletDbAuthed(pathKey);
}

/**
 * Ensure this wallet has a Firebase auth session, prompting a signature if needed.
 * Resolves true when signed in, false when unavailable/declined (writes will then
 * be rejected by database rules and callers' existing error paths handle it).
 */
export async function ensureWalletDbAuth(
  address: string,
  chain: WalletChain,
  signMessage: WalletMessageSigner,
): Promise<boolean> {
  if (!database) return false; // Firebase not configured (local dev) — nothing to do
  const pathKey = normalizeLeaderboardPathKey(address);
  if (!pathKey) return false;

  const existing = inFlight.get(pathKey);
  if (existing) return existing;

  const task = (async () => {
    try {
      const { getAuth, signInWithCustomToken } = await import('firebase/auth');
      const auth = getAuth(getFirebaseAppForKey(pathKey));
      if (auth.currentUser?.uid === pathKey) {
        publishStatus(pathKey, 'signed');
        return true;
      }

      publishStatus(pathKey, 'signing');
      const message = buildWalletLoginMessage(pathKey);
      const signature = await signMessage(message);

      const res = await fetch('/.netlify/functions/wallet-auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address: pathKey, chain, message, signature }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        console.warn('[walletAuth] token exchange failed:', res.status, err?.error);
        publishStatus(pathKey, 'failed');
        return false;
      }
      const { token } = await res.json();
      await signInWithCustomToken(auth, token);
      dlog('[walletAuth] signed in for', pathKey.slice(0, 8) + '…');
      publishStatus(pathKey, 'signed');
      return true;
    } catch (err) {
      // User declined the signature or network hiccup — writes stay read-only.
      console.warn('[walletAuth] sign-in skipped:', (err as Error)?.message);
      publishStatus(pathKey, isUserDeclined(err) ? 'declined' : 'failed');
      return false;
    } finally {
      inFlight.delete(pathKey);
    }
  })();

  inFlight.set(pathKey, task);
  return task;
}

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

/** Encode bytes as base58 (for Solana signature transport). */
export function base58Encode(bytes: Uint8Array): string {
  let num = 0n;
  for (const b of bytes) num = (num << 8n) + BigInt(b);
  let out = '';
  while (num > 0n) {
    out = BASE58_ALPHABET[Number(num % 58n)] + out;
    num /= 58n;
  }
  for (const b of bytes) {
    if (b === 0) out = '1' + out;
    else break;
  }
  return out;
}
