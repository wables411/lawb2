/**
 * "Sign in with RemiliaNET" (client side).
 *
 * Authorization Code + PKCE in a popup. The popup lands on the static
 * /remilia-callback.html, which posts the code back here; the code, the PKCE
 * verifier and a Firebase ID token proving the wallet session then go to
 * /.netlify/functions/remilia-auth, which does the token exchange, reads
 * /api/v1/me and writes the verified link with the admin SDK.
 *
 * Why the exchange is server-side even though the client is public: the link
 * has to be written to an admin-only node (see remiliaLink.ts), the function
 * needs the RemiliaNET identity to do that, and this way no RemiliaNET token
 * ever lands in browser storage.
 */
import {
  REMILIA_AUTHORIZE_URL,
  REMILIA_CLIENT_ID,
  REMILIA_SCOPES,
  remiliaCallbackUrl,
} from './config/remiliaNet';
import { getFirebaseAppForKey } from './firebaseApp';
import { invalidateRemiliaLink, type RemiliaLink } from './remiliaLink';

const POPUP_TIMEOUT_MS = 3 * 60 * 1000;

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

/**
 * Run the full link flow for a normalized wallet key. Resolves with the stored
 * link. Throws {@link RemiliaLinkError} with a code the UI can show verbatim.
 *
 * Must be called from a user gesture — browsers block popups otherwise.
 */
export async function linkRemiliaAccount(walletKey: string): Promise<RemiliaLink> {
  if (!REMILIA_CLIENT_ID) {
    throw new RemiliaLinkError('not_configured', 'RemiliaNET login is not configured yet.');
  }

  const idToken = await getWalletIdToken(walletKey);
  if (!idToken) {
    throw new RemiliaLinkError(
      'wallet_not_authed',
      'Sign the wallet login message first, then link RemiliaNET.',
    );
  }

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

  const popup = window.open(authorizeUrl, 'remilia-login', 'width=520,height=720,noopener=no');
  if (!popup) {
    throw new RemiliaLinkError('popup_blocked', 'Allow popups for lawb.xyz to sign in.');
  }

  const code = await awaitAuthorizationCode(popup, state);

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

  const body = (await res.json().catch(() => ({}))) as { link?: RemiliaLink; error?: string };
  if (!res.ok || !body.link) {
    throw new RemiliaLinkError(body.error || 'link_failed', linkErrorMessage(body.error, res.status));
  }

  invalidateRemiliaLink(walletKey);
  return body.link;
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
