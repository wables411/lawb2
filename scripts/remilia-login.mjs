/**
 * One-time interactive RemiliaNET login for the announcer account.
 *
 * POST /global-chat/messages only accepts a user-delegated token, so the chat
 * announcer needs a long-lived refresh token belonging to whichever RemiliaNET
 * account should appear as the poster. This runs the Authorization Code + PKCE
 * flow on your own machine and prints that refresh token; put it on the droplet
 * as REMILIA_REFRESH_TOKEN (see elo-indexer/remiliaAnnounce.mjs).
 *
 *   REMILIA_CLIENT_ID=<login client id> node scripts/remilia-login.mjs
 *
 * Requires http://localhost:5173/remilia-callback.html to be registered as a
 * redirect URI on the application, and the login client to hold
 * `remilia:chat.write`. Sign in as the account that should do the posting.
 *
 * The printed token is a credential: it is not written to disk here, and it
 * belongs in the droplet's env file (chmod 600), not in the repo.
 */
import { createServer } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';

const CLIENT_ID = process.env.REMILIA_CLIENT_ID;
const PORT = Number(process.env.REMILIA_LOGIN_PORT || 5173);
const REDIRECT_URI = `http://localhost:${PORT}/remilia-callback.html`;
const ISSUER = 'https://www.remilia.net/oidc/realms/remilia';
const SCOPES = process.env.REMILIA_LOGIN_SCOPES || 'openid remilia:chat.write offline_access';

if (!CLIENT_ID) {
  console.error('Set REMILIA_CLIENT_ID (developer portal -> your login application).');
  process.exit(1);
}

const base64url = (buf) =>
  buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const verifier = base64url(randomBytes(32));
const challenge = base64url(createHash('sha256').update(verifier).digest());
const state = base64url(randomBytes(16));

const authorizeUrl = `${ISSUER}/protocol/openid-connect/auth?${new URLSearchParams({
  response_type: 'code',
  client_id: CLIENT_ID,
  redirect_uri: REDIRECT_URI,
  scope: SCOPES,
  state,
  code_challenge: challenge,
  code_challenge_method: 'S256',
}).toString()}`;

async function exchange(code) {
  const res = await fetch(`${ISSUER}/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: CLIENT_ID,
      code,
      code_verifier: verifier,
      redirect_uri: REDIRECT_URI,
    }).toString(),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`token exchange failed: ${res.status} ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  if (!url.pathname.startsWith('/remilia-callback')) {
    res.writeHead(404).end('not here');
    return;
  }
  const respond = (msg) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(`<meta charset="utf-8"><p style="font:14px monospace">${msg}</p>`);
  };

  if (url.searchParams.get('error')) {
    respond('declined — check the terminal');
    console.error('authorization declined:', url.searchParams.get('error'));
    server.close();
    process.exitCode = 1;
    return;
  }
  if (url.searchParams.get('state') !== state) {
    respond('state mismatch — start over');
    return;
  }
  const code = url.searchParams.get('code');
  if (!code) {
    respond('no code in callback');
    return;
  }

  try {
    const token = await exchange(code);
    respond('linked. you can close this tab.');
    console.log('\nscopes granted :', token.scope);
    console.log('access expires :', token.expires_in, 'seconds');
    if (!token.refresh_token) {
      console.error(
        '\nNo refresh_token returned. The application needs the `offline_access` scope for the ' +
          'announcer to keep posting without a human re-logging in.',
      );
      process.exitCode = 1;
    } else {
      console.log('\nREMILIA_REFRESH_TOKEN=' + token.refresh_token);
      console.log('\nPut that in the droplet env (chmod 600). Do not commit it.');
    }
  } catch (err) {
    respond('exchange failed — check the terminal');
    console.error(err.message);
    process.exitCode = 1;
  } finally {
    server.close();
  }
});

server.listen(PORT, () => {
  console.log(`listening on ${REDIRECT_URI}`);
  console.log('\nOpen this URL, signed in as the account that should post:\n');
  console.log(authorizeUrl + '\n');
});
