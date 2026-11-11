// RemiliaNET user session + chat posting: token parsing, refresh, failure mapping.
// Bundled the same way as tests/identity.test.cjs; fetch and sessionStorage are stubbed.
const { execSync } = require('node:child_process');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

execSync(
  'npx esbuild tests/_remiliaChat.entry.ts --bundle --platform=node --format=cjs --outfile=tests/_remiliaChat.cjs ' +
    '--define:import.meta.env={\\"VITE_REMILIA_CLIENT_ID\\":\\"tpa-test\\"} --log-level=error',
  { cwd: path.join(__dirname, '..'), stdio: 'pipe' },
);

const store = new Map();
globalThis.sessionStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

const {
  parseTokenResponse,
  isSessionFresh,
  sessionGrants,
  saveRemiliaSession,
  readRemiliaSession,
  clearRemiliaSession,
  getRemiliaAccessToken,
  classifyPostFailure,
  toRemichatMessage,
  postRemichatMessage,
  RemichatPostError,
} = require('./_remiliaChat.cjs');

const W = '0xabc';
let calls;
function stubFetch(handler) {
  calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    const { status, body } = handler(String(url), init, calls.length);
    return { ok: status >= 200 && status < 300, status, json: async () => body };
  };
}
const msg = { id: 58575, author: { handle: 'rj', display_name: 'RJ', avatar_url: 'https://x/y' }, text: 'gm', created_at: 1 };

beforeEach(() => {
  store.clear();
  clearRemiliaSession(W);
});

test('parseTokenResponse: scopes split, missing scope stays unknown, no token is null', () => {
  const s = parseTokenResponse({ access_token: 'a', refresh_token: 'r', expires_in: 60, scope: 'openid remilia:chat.write' }, 1000);
  assert.deepStrictEqual(s, { accessToken: 'a', refreshToken: 'r', expiresAt: 61000, scopes: ['openid', 'remilia:chat.write'] });
  assert.strictEqual(parseTokenResponse({ access_token: 'a' }).scopes, null);
  assert.strictEqual(parseTokenResponse({ refresh_token: 'r' }), null);
  assert.strictEqual(parseTokenResponse(null), null);
});

test('sessionGrants: true / false when known, null when the response named no scopes', () => {
  assert.strictEqual(sessionGrants(parseTokenResponse({ access_token: 'a', scope: 'openid remilia:chat.write' }), 'remilia:chat.write'), true);
  assert.strictEqual(sessionGrants(parseTokenResponse({ access_token: 'a', scope: 'openid' }), 'remilia:chat.write'), false);
  assert.strictEqual(sessionGrants(parseTokenResponse({ access_token: 'a' }), 'remilia:chat.write'), null);
  assert.strictEqual(sessionGrants(null, 'remilia:chat.write'), false);
});

test('fresh session: token returned with no network call', async () => {
  stubFetch(() => ({ status: 500, body: null }));
  saveRemiliaSession(W, { access_token: 'a1', refresh_token: 'r1', expires_in: 300 });
  assert.strictEqual(await getRemiliaAccessToken(W), 'a1');
  assert.strictEqual(calls.length, 0);
});

test('expired session: one refresh for concurrent callers, rotated refresh token saved', async () => {
  saveRemiliaSession(W, { access_token: 'a1', refresh_token: 'r1', expires_in: 300, scope: 'openid remilia:chat.write' });
  const s = readRemiliaSession(W);
  store.set('lawb_remilia_session_' + W, JSON.stringify({ ...s, expiresAt: Date.now() - 1 }));
  assert.strictEqual(isSessionFresh(readRemiliaSession(W)), false);
  stubFetch(() => ({ status: 200, body: { access_token: 'a2', refresh_token: 'r2', expires_in: 300 } }));
  const [x, y] = await Promise.all([getRemiliaAccessToken(W), getRemiliaAccessToken(W)]);
  assert.deepStrictEqual([x, y], ['a2', 'a2']);
  assert.strictEqual(calls.length, 1);
  assert.match(String(calls[0].init.body), /grant_type=refresh_token&client_id=tpa-test&refresh_token=r1/);
  const after = readRemiliaSession(W);
  assert.strictEqual(after.refreshToken, 'r2');
  assert.deepStrictEqual(after.scopes, ['openid', 'remilia:chat.write']); // carried over when the refresh omits it
});

test('refresh invalid_grant clears the session; a network failure keeps it', async () => {
  const expire = () => store.set('lawb_remilia_session_' + W, JSON.stringify({ ...readRemiliaSession(W), expiresAt: 0 }));
  saveRemiliaSession(W, { access_token: 'a1', refresh_token: 'r1', expires_in: 300 });
  expire();
  globalThis.fetch = async () => { throw new Error('offline'); };
  assert.strictEqual(await getRemiliaAccessToken(W), null);
  assert.ok(readRemiliaSession(W), 'kept after a transient failure');
  stubFetch(() => ({ status: 400, body: { error: 'invalid_grant' } }));
  assert.strictEqual(await getRemiliaAccessToken(W), null);
  assert.strictEqual(readRemiliaSession(W), null);
});

test('classifyPostFailure maps the documented errors', () => {
  assert.strictEqual(classifyPostFailure(401, 'invalid_token'), 'reconnect');
  assert.strictEqual(classifyPostFailure(403, 'insufficient_scope'), 'no_scope');
  assert.strictEqual(classifyPostFailure(403, 'forbidden'), 'forbidden');
  assert.strictEqual(classifyPostFailure(403, 'requires_user'), 'reconnect');
  assert.strictEqual(classifyPostFailure(429, 'rate_limited'), 'slow_down');
  assert.strictEqual(classifyPostFailure(400, 'invalid_request'), 'invalid');
  assert.strictEqual(classifyPostFailure(502, undefined), 'failed');
});

test('toRemichatMessage flattens the API shape to the mirror shape', () => {
  assert.deepStrictEqual(toRemichatMessage(msg), { id: '58575', handle: 'rj', display_name: 'RJ', avatar_url: 'https://x/y', text: 'gm', created_at: 1 });
  assert.strictEqual(
    toRemichatMessage({ ...msg, author: { ...msg.author, avatar_url: '/imgproxy/a/b.png@webp' } }).avatar_url,
    'https://www.remilia.net/imgproxy/a/b.png@webp',
  );
  assert.strictEqual(toRemichatMessage({}), null);
});

test('post: bearer + JSON body to the chat endpoint, returns the created message', async () => {
  saveRemiliaSession(W, { access_token: 'a1', refresh_token: 'r1', expires_in: 300 });
  stubFetch(() => ({ status: 201, body: { data: msg } }));
  const out = await postRemichatMessage(W, '  gm  ');
  assert.strictEqual(out.id, '58575');
  assert.strictEqual(calls[0].url, 'https://www.remilia.net/api/v1/global-chat/messages');
  assert.strictEqual(calls[0].init.headers.Authorization, 'Bearer a1');
  assert.strictEqual(calls[0].init.credentials, 'omit');
  assert.deepStrictEqual(JSON.parse(calls[0].init.body), { text: 'gm' });
});

test('post: a 401 refreshes once and retries with the new token', async () => {
  saveRemiliaSession(W, { access_token: 'a1', refresh_token: 'r1', expires_in: 300 });
  stubFetch((url, init) => {
    if (url.includes('/token')) return { status: 200, body: { access_token: 'a2', expires_in: 300 } };
    return init.headers.Authorization === 'Bearer a2' ? { status: 201, body: { data: msg } } : { status: 401, body: { error: { code: 'invalid_token' } } };
  });
  assert.strictEqual((await postRemichatMessage(W, 'gm')).id, '58575');
  assert.strictEqual(calls.length, 3);
});

test('post: no session → reconnect; missing scope → no_scope and the session is kept', async () => {
  stubFetch(() => ({ status: 500, body: null }));
  await assert.rejects(postRemichatMessage(W, 'gm'), (e) => e instanceof RemichatPostError && e.code === 'reconnect');
  assert.strictEqual(calls.length, 0);
  saveRemiliaSession(W, { access_token: 'a1', refresh_token: 'r1', expires_in: 300 });
  stubFetch(() => ({ status: 403, body: { error: { code: 'insufficient_scope' } } }));
  await assert.rejects(postRemichatMessage(W, 'gm'), (e) => e.code === 'no_scope');
  assert.ok(readRemiliaSession(W));
  await assert.rejects(postRemichatMessage(W, '   '), (e) => e.code === 'invalid');
});
