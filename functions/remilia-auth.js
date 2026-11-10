/**
 * RemiliaNET link <-> wallet bridge.
 *
 * POST { action: 'link', code, code_verifier, redirect_uri, firebase_id_token }
 *  - Verifies the Firebase ID token: its uid IS the wallet key (minted by
 *    wallet-auth.js only after a real signature), so the caller provably owns
 *    the wallet the link is written under.
 *  - Exchanges the PKCE code for a RemiliaNET access token. The login client is
 *    public: there is no client secret, the verifier is the proof.
 *  - Reads GET /api/v1/me and stores the identity in an admin-only node.
 *
 * POST { action: 'unlink', firebase_id_token }
 *  - Removes the link and frees the handle.
 *
 * Written with the admin SDK on purpose: `remilia_links` is `.write: false` for
 * every client, which is the only reason `verified: true` can be trusted (and
 * why it can gate leaderboard writes). The RemiliaNET tokens are never stored
 * here; they go back to the signing-in browser only (see sessionFromTokens).
 *
 * Env:
 *   REMILIA_CLIENT_ID              login client id from the developer portal
 *   FIREBASE_SERVICE_ACCOUNT_JSON, FIREBASE_DATABASE_URL   (already configured)
 */
const admin = require('firebase-admin');

const REMILIA_ORIGIN = 'https://www.remilia.net';
const REMILIA_TOKEN_URL = `${REMILIA_ORIGIN}/oidc/realms/remilia/protocol/openid-connect/token`;
const REMILIA_ME_URL = `${REMILIA_ORIGIN}/api/v1/me`;

// Light per-IP rate limit (in-memory per lambda instance), same shape as wallet-auth.
const ipHits = new Map();
const RATE_WINDOW_MS = 60 * 1000;
const RATE_MAX = 20;

function rateLimited(ip) {
  const now = Date.now();
  const hits = (ipHits.get(ip) || []).filter((t) => now - t < RATE_WINDOW_MS);
  hits.push(now);
  ipHits.set(ip, hits);
  return hits.length > RATE_MAX;
}

let app = null;
function getAdmin() {
  if (app) return app;
  const serviceJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  const dbUrl = process.env.FIREBASE_DATABASE_URL;
  if (!serviceJson || !dbUrl) {
    throw new Error('Missing FIREBASE_SERVICE_ACCOUNT_JSON / FIREBASE_DATABASE_URL');
  }
  app = admin.apps.length
    ? admin.apps[0]
    : admin.initializeApp({
        credential: admin.credential.cert(JSON.parse(serviceJson)),
        databaseURL: dbUrl,
      });
  return app;
}

function json(statusCode, body) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    body: JSON.stringify(body),
  };
}

/** RTDB keys reject . $ # [ ] / — handles are alphanumeric-ish but do allow dots. */
function handleKey(handle) {
  return String(handle).toLowerCase().replace(/\./g, '_');
}

/** Pfp URLs are absolute for default avatars and relative for NFT ones. Mirrors src/remiliaNet.ts. */
function absolutePfpUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const url = raw.trim();
  if (url.startsWith('http://') || url.startsWith('https://')) return url;
  if (url.startsWith('/')) return `${REMILIA_ORIGIN}${url}`;
  return null;
}

async function verifyWallet(idToken) {
  if (typeof idToken !== 'string' || idToken.length < 20) return null;
  try {
    const decoded = await getAdmin().auth().verifyIdToken(idToken);
    return decoded && decoded.uid ? decoded.uid : null;
  } catch (err) {
    console.warn('[remilia-auth] bad firebase id token:', err && err.message);
    return null;
  }
}

async function exchangeCode({ code, codeVerifier, redirectUri, clientId }) {
  const res = await fetch(REMILIA_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: clientId,
      code,
      code_verifier: codeVerifier,
      redirect_uri: redirectUri,
    }).toString(),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    console.warn('[remilia-auth] token exchange failed:', res.status, detail.slice(0, 300));
    return null;
  }
  const body = await res.json().catch(() => null);
  return body && body.access_token ? body : null;
}

/**
 * The user's own RemiliaNET session, handed back to the browser that just signed
 * in. The login client is public — the browser could have run this exchange
 * itself — so this exposes nothing a direct exchange would not. It is never
 * stored server-side; the browser keeps it for the tab session and uses it for
 * user-delegated calls (chat posting, …) straight against remilia.net.
 */
function sessionFromTokens(tokens) {
  return {
    access_token: tokens.access_token,
    refresh_token: typeof tokens.refresh_token === 'string' ? tokens.refresh_token : null,
    expires_in: Number(tokens.expires_in) > 0 ? Number(tokens.expires_in) : 300,
    scope: typeof tokens.scope === 'string' ? tokens.scope : null,
  };
}

async function fetchMe(accessToken) {
  const res = await fetch(REMILIA_ME_URL, {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
  });
  if (!res.ok) {
    console.warn('[remilia-auth] /me failed:', res.status);
    return null;
  }
  // /me returns the profile bare — no `data` envelope (docs.remilia.net/api/endpoints).
  const body = await res.json().catch(() => null);
  const user = body && body.user;
  if (!user || typeof user.username !== 'string') return null;
  return {
    handle: user.username,
    display_name:
      typeof user.displayName === 'string' && user.displayName.trim()
        ? user.displayName
        : user.username,
    pfp_url: absolutePfpUrl(user.pfpUrl),
    social_credit: typeof user.socialCredit === 'number' ? user.socialCredit : 0,
    achievements_count: typeof user.achievementsCount === 'number' ? user.achievementsCount : 0,
  };
}

async function doLink(db, wallet, payload) {
  const clientId = process.env.REMILIA_CLIENT_ID;
  if (!clientId) return json(503, { error: 'not_configured' });

  const { code, code_verifier: codeVerifier, redirect_uri: redirectUri } = payload;
  if (!code || !codeVerifier || !redirectUri) {
    return json(400, { error: 'invalid_request' });
  }

  const tokens = await exchangeCode({ code, codeVerifier, redirectUri, clientId });
  if (!tokens) return json(502, { error: 'exchange_failed' });

  const identity = await fetchMe(tokens.access_token);
  if (!identity) return json(502, { error: 'profile_unavailable' });

  const hKey = handleKey(identity.handle);
  const holderSnap = await db.ref(`remilia_handles/${hKey}`).get();
  const holder = holderSnap.exists() ? holderSnap.val() : null;
  if (holder && holder.wallet && holder.wallet !== wallet) {
    return json(409, { error: 'handle_taken' });
  }

  const now = Date.now();
  const existingSnap = await db.ref(`remilia_links/${wallet}`).get();
  const existing = existingSnap.exists() ? existingSnap.val() : null;

  const link = {
    handle: identity.handle,
    display_name: identity.display_name,
    pfp_url: identity.pfp_url,
    social_credit: identity.social_credit,
    achievements_count: identity.achievements_count,
    sub: hKey,
    verified: true,
    linked_at: existing && existing.linked_at ? existing.linked_at : now,
    updated_at: now,
  };

  const updates = {
    [`remilia_links/${wallet}`]: link,
    [`remilia_handles/${hKey}`]: { wallet, linked_at: link.linked_at },
  };
  // Renamed handle: release the old reservation so it is not orphaned.
  if (existing && existing.sub && existing.sub !== hKey) {
    updates[`remilia_handles/${existing.sub}`] = null;
  }

  await db.ref().update(updates);
  console.log('[remilia-auth] linked', identity.handle, '->', wallet.slice(0, 10) + '…');
  return json(200, { link, session: sessionFromTokens(tokens) });
}

async function doUnlink(db, wallet) {
  const snap = await db.ref(`remilia_links/${wallet}`).get();
  const existing = snap.exists() ? snap.val() : null;
  const updates = { [`remilia_links/${wallet}`]: null };
  if (existing && existing.sub) {
    const holderSnap = await db.ref(`remilia_handles/${existing.sub}`).get();
    const holder = holderSnap.exists() ? holderSnap.val() : null;
    // Only release the handle if it still points at this wallet.
    if (holder && holder.wallet === wallet) {
      updates[`remilia_handles/${existing.sub}`] = null;
    }
  }
  await db.ref().update(updates);
  return json(200, { unlinked: true });
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return json(405, { error: 'POST only' });

  const ip =
    (event.headers &&
      (event.headers['x-nf-client-connection-ip'] || event.headers['client-ip'])) ||
    'unknown';
  if (rateLimited(ip)) return json(429, { error: 'rate_limited' });

  let payload;
  try {
    payload = JSON.parse(event.body || '{}');
  } catch {
    return json(400, { error: 'invalid_request' });
  }

  const wallet = await verifyWallet(payload.firebase_id_token);
  if (!wallet) return json(401, { error: 'invalid_wallet_session' });

  try {
    const db = getAdmin().database();
    if (payload.action === 'unlink') return await doUnlink(db, wallet);
    if (payload.action === 'link') return await doLink(db, wallet, payload);
    return json(400, { error: 'invalid_request' });
  } catch (err) {
    console.error('[remilia-auth] failed:', err && err.message);
    return json(500, { error: 'internal_error' });
  }
};
