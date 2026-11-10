/**
 * "Sign in with RemiliaNET" (client side).
 *
 * Authorization Code + PKCE. Two transports, picked automatically:
 *
 *  - popup (default): the popup lands on the static /remilia-callback.html, which
 *    posts the code back to this window.
 *  - redirect: used when a popup cannot work — installed PWA (no window.opener
 *    in the popup) or the browser blocked it. The page itself goes to RemiliaNET;
 *    the callback page stores the code in localStorage and sends the user back to
 *    /, where completeRemiliaRedirect() finishes the exchange on boot.
 *
 * The popup is opened *synchronously* at the top of linkRemiliaAccount, before
 * any await, so it stays inside the click gesture (Safari/iOS block anything
 * opened after an async hop). Everything async happens after, then the popup is
 * navigated.
 *
 * The code, the PKCE verifier and a Firebase ID token proving the wallet session
 * go to /.netlify/functions/remilia-auth, which does the token exchange, reads
 * /api/v1/me and writes the verified link with the admin SDK. The function hands
 * the user's RemiliaNET session back; it lives in sessionStorage for this tab only
 * (remiliaSession.ts) and is what lets the user post to chat from here.
 */
import {
  REMILIA_AUTHORIZE_URL,
  REMILIA_CLIENT_ID,
  REMILIA_SCOPES,
  remiliaCallbackUrl,
} from './config/remiliaNet';
import { getFirebaseAppForKey } from './firebaseApp';
import { waitForWalletDbAuth } from './firebaseWalletAuth';
import {
  REMILIA_PENDING_KEY,
  REMILIA_RETURN_KEY,
  resolveRedirectReturn,
  type RemiliaPending,
} from './identity';
import { invalidateRemiliaLink, type RemiliaLink } from './remiliaLink';
import { clearRemiliaSession, saveRemiliaSession } from './remiliaSession';

const POPUP_TIMEOUT_MS = 3 * 60 * 1000;
const POPUP_FEATURES = 'width=520,height=720,noopener=no';

function randomUrlSafe(bytes = 32): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return base64UrlEncode(buf);
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64UrlEncode(new Uint8Array(digest));
}

/** Firebase ID token for this wallet's auth session — proof the caller controls the wallet. */
async function getWalletIdToken(walletKey: string): Promise<string | null> {
  try {
    const { getAuth } = await import('firebase/auth');
    const user = getAuth(getFirebaseAppForKey(walletKey)).currentUser;
    if (!user || user.uid !== walletKey) return null;
    return await user.getIdToken();
  } catch {
    return null;
  }
}

export class RemiliaLinkError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/** Installed-to-home-screen / standalone display: popups lose their opener there. */
export function isStandaloneDisplay(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    nav.standalone === true ||
    (typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches)
  );
}

/** Wait for the callback page's postMessage, keeping an eye on a popup the user may just close. */
function awaitAuthorizationCode(popup: Window, state: string): Promise<string> {
  return new Promise((resolve, reject) => {
    let settled = false;

    const cleanup = () => {
      settled = true;
      window.removeEventListener('message', onMessage);
      clearInterval(closedPoll);
      clearTimeout(timeout);
    };

    const onMessage = (event: MessageEvent) => {
      if (settled) return;
      if (event.origin !== window.location.origin) return;
      const data = event.data as { source?: string; code?: string; state?: string; error?: string };
      if (!data || data.source !== 'remilia-oauth') return;
      if (data.state !== state) return; // stale popup or CSRF attempt — ignore
      cleanup();
      if (data.error) {
        reject(new RemiliaLinkError(data.error, `RemiliaNET declined the request (${data.error}).`));
      } else if (data.code) {
        resolve(data.code);
      } else {
        reject(new RemiliaLinkError('no_code', 'RemiliaNET returned no authorization code.'));
      }
    };

    const closedPoll = window.setInterval(() => {
      if (!settled && popup.closed) {
        cleanup();
        reject(new RemiliaLinkError('popup_closed', 'Sign-in window was closed.'));
      }
    }, 500);

    const timeout = window.setTimeout(() => {
      if (settled) return;
      cleanup();
      try {
        popup.close();
      } catch {
        /* already gone */
      }
      reject(new RemiliaLinkError('timeout', 'Sign-in timed out.'));
    }, POPUP_TIMEOUT_MS);

    window.addEventListener('message', onMessage);
  });
}

async function exchangeCode(
  code: string,
  verifier: string,
  redirectUri: string,
  idToken: string,
  walletKey: string,
): Promise<RemiliaLink> {
  const res = await fetch('/.netlify/functions/remilia-auth', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'link',
      code,
      code_verifier: verifier,
      redirect_uri: redirectUri,
      firebase_id_token: idToken,
    }),
  });
  const body = (await res.json().catch(() => ({}))) as { link?: RemiliaLink; session?: unknown; error?: string };
  if (!res.ok || !body.link) {
    throw new RemiliaLinkError(body.error || 'link_failed', linkErrorMessage(body.error, res.status));
  }
  // The user's own RemiliaNET session — tab-scoped, used for posting to chat.
  if (body.session) saveRemiliaSession(walletKey, body.session);
  invalidateRemiliaLink(walletKey);
  return body.link;
}

export type LinkMode = 'auto' | 'popup' | 'redirect';

/**
 * Run the full link flow for a normalized wallet key. Resolves with the stored
 * link. Throws {@link RemiliaLinkError} with a code the UI maps to a button
 * (identity.describeLinkError).
 *
 * Call it synchronously from the click handler (no await before it) so the popup
 * opens inside the gesture. In redirect mode the returned promise never settles —
 * the page navigates away and completeRemiliaRedirect() finishes on return.
 */
export async function linkRemiliaAccount(walletKey: string, mode: LinkMode = 'auto'): Promise<RemiliaLink> {
  if (!REMILIA_CLIENT_ID) {
    throw new RemiliaLinkError('not_configured', 'RemiliaNET login is not configured yet.');
  }

  // 1. Open the window NOW, before any await, or Safari/iOS will block it.
  let popup: Window | null = null;
  let useRedirect = mode === 'redirect' || (mode === 'auto' && isStandaloneDisplay());
  if (!useRedirect) {
    popup = window.open('', 'remilia-login', POPUP_FEATURES);
    if (!popup) useRedirect = true; // blocked → fall back to the redirect transport
  }

  const closePopup = () => {
    try {
      popup?.close();
    } catch {
      /* ignore */
    }
  };

  // 2. Proof of wallet ownership.
  const idToken = await getWalletIdToken(walletKey);
  if (!idToken) {
    closePopup();
    throw new RemiliaLinkError('wallet_not_authed', 'Sign in with your wallet first.');
  }

  // 3. PKCE + authorize URL.
  const verifier = randomUrlSafe();
  const state = randomUrlSafe(16);
  const redirectUri = remiliaCallbackUrl();
  const authorizeUrl = `${REMILIA_AUTHORIZE_URL}?${new URLSearchParams({
    response_type: 'code',
    client_id: REMILIA_CLIENT_ID,
    redirect_uri: redirectUri,
    scope: REMILIA_SCOPES,
    state,
    code_challenge: await pkceChallenge(verifier),
    code_challenge_method: 'S256',
  }).toString()}`;

  if (useRedirect) {
    const pending: RemiliaPending = { verifier, state, walletKey, redirectUri, at: Date.now() };
    try {
      localStorage.setItem(REMILIA_PENDING_KEY, JSON.stringify(pending));
      localStorage.removeItem(REMILIA_RETURN_KEY);
    } catch {
      throw new RemiliaLinkError('popup_blocked', 'Allow popups for lawb.xyz to sign in.');
    }
    window.location.assign(authorizeUrl);
    return new Promise<RemiliaLink>(() => undefined); // navigating away
  }

  // 4. Popup transport.
  try {
    popup!.location.replace(authorizeUrl);
  } catch {
    // Cross-origin navigation of an about:blank window can throw in odd embeds — fall back.
    closePopup();
    return linkRemiliaAccount(walletKey, 'redirect');
  }
  const code = await awaitAuthorizationCode(popup!, state);
  return exchangeCode(code, verifier, redirectUri, idToken, walletKey);
}

/**
 * Finish a redirect-mode sign-in after the page comes back. Resolves null when
 * there is nothing pending; throws RemiliaLinkError when the round trip failed.
 * One-shot: the stored state is cleared whatever the outcome.
 */
export async function completeRemiliaRedirect(): Promise<RemiliaLink | null> {
  let pendingRaw: string | null = null;
  let returnRaw: string | null = null;
  try {
    pendingRaw = localStorage.getItem(REMILIA_PENDING_KEY);
    returnRaw = localStorage.getItem(REMILIA_RETURN_KEY);
  } catch {
    return null;
  }
  const r = resolveRedirectReturn(pendingRaw, returnRaw);
  if (r.kind === 'none') return null;
  try {
    localStorage.removeItem(REMILIA_PENDING_KEY);
    localStorage.removeItem(REMILIA_RETURN_KEY);
  } catch {
    /* ignore */
  }
  if (r.kind === 'stale') return null;
  if (r.kind === 'error') throw new RemiliaLinkError(r.code, `RemiliaNET declined the request (${r.code}).`);

  // The wallet's Firebase session persists across the navigation, but restores
  // asynchronously — give it a moment before asking for the ID token.
  await waitForWalletDbAuth(r.pending.walletKey, 8000);
  const idToken = await getWalletIdToken(r.pending.walletKey);
  if (!idToken) {
    throw new RemiliaLinkError('wallet_not_authed', 'Sign in with your wallet first.');
  }
  return exchangeCode(r.code, r.pending.verifier, r.pending.redirectUri, idToken, r.pending.walletKey);
}

/** Remove this wallet's verified link (and free the handle for another wallet). */
export async function unlinkRemiliaAccount(walletKey: string): Promise<void> {
  const idToken = await getWalletIdToken(walletKey);
  if (!idToken) {
    throw new RemiliaLinkError('wallet_not_authed', 'Wallet session expired — reconnect and retry.');
  }
  const res = await fetch('/.netlify/functions/remilia-auth', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'unlink', firebase_id_token: idToken }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new RemiliaLinkError(body.error || 'unlink_failed', 'Could not unlink — try again.');
  }
  clearRemiliaSession(walletKey);
  invalidateRemiliaLink(walletKey);
}

function linkErrorMessage(code: string | undefined, status: number): string {
  switch (code) {
    case 'handle_taken':
      return 'That RemiliaNET account is already linked to another wallet.';
    case 'invalid_wallet_session':
      return 'Wallet session expired — reconnect your wallet and retry.';
    case 'exchange_failed':
      return 'RemiliaNET rejected the sign-in. Try again.';
    default:
      return `Linking failed (${code || status}).`;
  }
}
