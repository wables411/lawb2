/**
 * Verified wallet <-> RemiliaNET links.
 *
 * The link lives in its own admin-only RTDB node rather than inside
 * `profiles/<wallet>`: the profile node is client-writable as a whole object,
 * so anything stored there could be forged by a `set()` that includes it.
 * `remilia_links` is `.write: false` for every client — only
 * functions/remilia-auth.js (admin SDK, which bypasses rules) writes it, which
 * is what makes `verified` mean anything.
 *
 *   remilia_links/<walletKey>  -> RemiliaLink
 *   remilia_handles/<handle>   -> { wallet, linked_at }   (one handle, one wallet)
 */
import { ref, get } from 'firebase/database';
import { database } from './firebaseApp';

export interface RemiliaLink {
  handle: string;
  display_name: string;
  pfp_url: string | null;
  social_credit: number;
  achievements_count: number;
  /** Keycloak subject — stable even if the user renames their handle. */
  sub: string;
  verified: true;
  linked_at: number;
  updated_at: number;
}

/** Fired when a points write is refused because the wallet has no verified link. */
export const REMILIA_GATE_EVENT = 'lawb:remilia-gate-blocked';

const CACHE_TTL_MS = 60_000;
/** How long a failed read counts as "no link" before it is tried again. */
const FAIL_TTL_MS = 20_000;
const warned = new Set<string>();
const cache = new Map<string, { at: number; link: RemiliaLink | null }>();
const inFlight = new Map<string, Promise<RemiliaLink | null>>();

function isLink(value: unknown): value is RemiliaLink {
  const v = value as RemiliaLink | null;
  return !!v && typeof v.handle === 'string' && v.verified === true;
}

/**
 * Verified link for an already-normalized wallet key (EVM lowercased, Solana base58),
 * or null. Cached briefly — this is read on every points write when the gate is on.
 */
export async function getRemiliaLink(walletKey: string): Promise<RemiliaLink | null> {
  if (!walletKey || !database) return null;

  const hit = cache.get(walletKey);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.link;

  const pending = inFlight.get(walletKey);
  if (pending) return pending;

  const task = (async () => {
    try {
      const snap = await get(ref(database!, `remilia_links/${walletKey}`));
      const link = snap.exists() && isLink(snap.val()) ? (snap.val() as RemiliaLink) : null;
      cache.set(walletKey, { at: Date.now(), link });
      return link;
    } catch (err) {
      // A denied/failed read means "no link" for the UI, and must not be retried by
      // every strip on every render: cache the null briefly (rules not deployed yet,
      // offline, etc.). One warning per wallet, not one per component.
      if (!warned.has(walletKey)) {
        warned.add(walletKey);
        console.warn('[remilia] link read failed:', (err as Error)?.message);
      }
      cache.set(walletKey, { at: Date.now() - CACHE_TTL_MS + FAIL_TTL_MS, link: null });
      return null;
    } finally {
      inFlight.delete(walletKey);
    }
  })();

  inFlight.set(walletKey, task);
  return task;
}

export async function hasVerifiedRemiliaLink(walletKey: string): Promise<boolean> {
  return (await getRemiliaLink(walletKey)) !== null;
}

/** Drop the cached link for a wallet (after linking/unlinking, so the UI updates at once). */
export function invalidateRemiliaLink(walletKey: string): void {
  cache.delete(walletKey);
}

/** Let the UI prompt for a link when a points write was refused. */
export function announceRemiliaGateBlock(walletKey: string, source: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent(REMILIA_GATE_EVENT, { detail: { walletKey, source } }),
  );
}
