/**
 * The signed-in user's RemiliaNET session (user-delegated token), per wallet.
 *
 * Kept in sessionStorage: it survives reloads, dies with the tab, and is never
 * written anywhere persistent or sent to lawb's own servers. Everything that
 * acts AS the user on RemiliaNET (chat posting today; stats, pokes, friends
 * later) gets its bearer token from getRemiliaAccessToken().
 *
 * Refresh follows docs.remilia.net/guide/refresh-tokens: one refresh at a time,
 * a rotated refresh token replaces the old one, `invalid_grant` clears the
 * session (the user reconnects), a transient failure keeps it.
 */
import { REMILIA_CLIENT_ID, REMILIA_ISSUER } from './config/remiliaNet';

export const REMILIA_SESSION_EVENT = 'lawb:remilia-session-changed';
export const REMILIA_TOKEN_URL = `${REMILIA_ISSUER}/protocol/openid-connect/token`;

/** Refresh this long before the access token actually expires. */
const EXPIRY_SKEW_MS = 30_000;

export interface RemiliaSession {
  accessToken: string;
  refreshToken: string | null;
  /** Epoch ms. */
  expiresAt: number;
  /** Granted scopes from the token response; null when the response named none. */
  scopes: string[] | null;
}

/** Token-endpoint (or remilia-auth function) payload → session. Null when unusable. */
export function parseTokenResponse(raw: unknown, now = Date.now()): RemiliaSession | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.access_token !== 'string' || r.access_token === '') return null;
  const expiresIn = Number(r.expires_in);
  return {
    accessToken: r.access_token,
    refreshToken: typeof r.refresh_token === 'string' && r.refresh_token ? r.refresh_token : null,
    expiresAt: now + (expiresIn > 0 ? expiresIn : 300) * 1000,
    scopes: typeof r.scope === 'string' ? r.scope.split(/\s+/).filter(Boolean) : null,
  };
}

export function isSessionFresh(s: RemiliaSession, now = Date.now()): boolean {
  return s.expiresAt - EXPIRY_SKEW_MS > now;
}

/** true / false when the grant is known, null when the token response listed no scopes. */
export function sessionGrants(s: RemiliaSession | null, scope: string): boolean | null {
  if (!s) return false;
  if (!s.scopes) return null;
  return s.scopes.includes(scope);
}

const storageKey = (walletKey: string) => `lawb_remilia_session_${walletKey}`;
const memory = new Map<string, RemiliaSession>(); // fallback when sessionStorage is unavailable

function announce(walletKey: string): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(REMILIA_SESSION_EVENT, { detail: { walletKey } }));
  }
}

export function readRemiliaSession(walletKey: string | null | undefined): RemiliaSession | null {
  if (!walletKey) return null;
  try {
    const raw = sessionStorage.getItem(storageKey(walletKey));
    if (raw) {
      const s = JSON.parse(raw) as RemiliaSession;
      if (s && typeof s.accessToken === 'string' && typeof s.expiresAt === 'number') return s;
    }
  } catch {
    /* fall through to memory */
  }
  return memory.get(walletKey) ?? null;
}

function writeSession(walletKey: string, s: RemiliaSession): void {
  memory.set(walletKey, s);
  try {
    sessionStorage.setItem(storageKey(walletKey), JSON.stringify(s));
  } catch {
    /* private mode — memory copy still serves this page */
  }
}

/** Store the session returned by a completed sign-in. */
export function saveRemiliaSession(walletKey: string, raw: unknown): RemiliaSession | null {
  const s = parseTokenResponse(raw);
  if (!s) return null;
  generation.set(walletKey, (generation.get(walletKey) ?? 0) + 1); // outruns any refresh in flight
  writeSession(walletKey, s);
  announce(walletKey);
  return s;
}

export function clearRemiliaSession(walletKey: string | null | undefined): void {
  if (!walletKey) return;
  generation.set(walletKey, (generation.get(walletKey) ?? 0) + 1);
  memory.delete(walletKey);
  try {
    sessionStorage.removeItem(storageKey(walletKey));
  } catch {
    /* ignore */
  }
  announce(walletKey);
}

// A clear (unlink / new sign-in) bumps the generation so a refresh that was
// already in flight cannot write its result back afterwards.
const generation = new Map<string, number>();
const refreshing = new Map<string, Promise<RemiliaSession | null>>();

function refresh(walletKey: string, current: RemiliaSession): Promise<RemiliaSession | null> {
  const pending = refreshing.get(walletKey);
  if (pending) return pending;
  const gen = generation.get(walletKey) ?? 0;

  const task = (async (): Promise<RemiliaSession | null> => {
    if (!current.refreshToken || !REMILIA_CLIENT_ID) {
      clearRemiliaSession(walletKey);
      return null;
    }
    let res: Response;
    try {
      res = await fetch(REMILIA_TOKEN_URL, {
        method: 'POST',
        credentials: 'omit',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          client_id: REMILIA_CLIENT_ID,
          refresh_token: current.refreshToken,
        }),
      });
    } catch {
      return null; // offline — keep the stored session, try again later
    }
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if ((generation.get(walletKey) ?? 0) !== gen) return null; // signed out meanwhile
    if (!res.ok) {
      if (res.status === 400 || res.status === 401) clearRemiliaSession(walletKey); // invalid_grant
      return null;
    }
    const next = parseTokenResponse(body);
    if (!next) return null;
    // Keycloak may or may not rotate the refresh token / repeat the scope.
    next.refreshToken ??= current.refreshToken;
    next.scopes ??= current.scopes;
    writeSession(walletKey, next);
    announce(walletKey);
    return next;
  })().finally(() => refreshing.delete(walletKey));

  refreshing.set(walletKey, task);
  return task;
}

/**
 * A bearer token for the wallet's RemiliaNET session, refreshed when needed.
 * Null means there is no usable session — the user has to reconnect.
 * `force` skips the freshness check (use after the API answered 401).
 */
export async function getRemiliaAccessToken(walletKey: string | null | undefined, force = false): Promise<string | null> {
  if (!walletKey) return null;
  const current = readRemiliaSession(walletKey);
  if (!current) return null;
  if (!force && isSessionFresh(current)) return current.accessToken;
  const next = await refresh(walletKey, current);
  return next ? next.accessToken : null;
}
