/**
 * RemiliaNET integration config (docs.remilia.net).
 *
 * Two surfaces, only one of which is used here:
 *  - Public reads: GET /api/v1/users/{handle} needs no token and answers
 *    `access-control-allow-origin: *`, so the browser can call it directly.
 *  - Login client: OAuth2 Authorization Code + PKCE against the Keycloak realm.
 *    A login client is PUBLIC — the client id is the only credential and is meant
 *    to ship in the frontend bundle. The code->token exchange still happens in
 *    functions/remilia-auth.js so the wallet<->handle link is written with the
 *    admin SDK (a client could otherwise forge one) and no token is persisted.
 *
 * Note: remilia.net serves `frame-ancestors 'self'`, so lawb.xyz can never frame
 * the auth server — no hidden-iframe silent renew. Login is a popup redirect.
 */

function getViteEnvValue(name: string): string {
  if (typeof import.meta === 'undefined' || !import.meta.env) return '';
  const value = import.meta.env[name as keyof ImportMetaEnv];
  return typeof value === 'string' ? value.trim() : '';
}

function readBooleanFlag(name: string, fallback: boolean): boolean {
  const raw = getViteEnvValue(name).toLowerCase();
  if (!raw) return fallback;
  return raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on';
}

export const REMILIA_ORIGIN = 'https://www.remilia.net';
export const REMILIA_API_BASE = `${REMILIA_ORIGIN}/api/v1`;
export const REMILIA_ISSUER = `${REMILIA_ORIGIN}/oidc/realms/remilia`;
export const REMILIA_AUTHORIZE_URL = `${REMILIA_ISSUER}/protocol/openid-connect/auth`;

/** Static page that receives the OAuth redirect in the popup — register this URI verbatim in the dev portal. */
export const REMILIA_CALLBACK_PATH = '/remilia-callback.html';

/** Login client id from the developer portal. Empty until it is set — login UI stays hidden. */
export const REMILIA_CLIENT_ID = getViteEnvValue('VITE_REMILIA_CLIENT_ID');
export const REMILIA_LOGIN_ENABLED = REMILIA_CLIENT_ID !== '';

/**
 * When true, leaderboard points can only be earned by a wallet with a verified
 * RemiliaNET link. Off until enough players have linked — flipping it on also
 * wants the matching database rule (see docs/REMILIANET_INTEGRATION.md).
 */
export const REMILIA_LEADERBOARD_GATE = readBooleanFlag('VITE_REMILIA_LEADERBOARD_GATE', false);

/**
 * `openid` alone is enough for GET /me, which is all the link needs.
 * Extra scopes (remilia:stats.read, remilia:beetle.read, …) can be appended via
 * env once they are approved on the application, without a code change.
 */
export const REMILIA_SCOPES = ['openid', getViteEnvValue('VITE_REMILIA_EXTRA_SCOPES')]
  .filter(Boolean)
  .join(' ');

/**
 * Read-only mirror of RemiliaNET global chat, published by the droplet
 * (elo-indexer/remichat.mjs) — static JSON, CDN-cached, no credential in the browser.
 */
export const REMICHAT_URL = getViteEnvValue('VITE_REMICHAT_URL') || 'https://chess.lawb.xyz/remichat.json';

export function remiliaCallbackUrl(): string {
  return `${window.location.origin}${REMILIA_CALLBACK_PATH}`;
}
