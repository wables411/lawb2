// Identity strip state machine + error→button mapping + redirect-return parsing.
// Pure module, bundled the same way as tests/ipfs.test.cjs.
const { execSync } = require('node:child_process');
const { test } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

execSync(
  'npx esbuild src/identity.ts --bundle --platform=node --format=cjs --outfile=tests/_identity.cjs',
  { cwd: path.join(__dirname, '..'), stdio: 'pipe' },
);
const { deriveIdentity, describeLinkError, resolveRedirectReturn, shortWallet } = require('./_identity.cjs');

const base = {
  walletConnected: true,
  walletLabel: '0x9387…1090',
  authStatus: 'signed',
  remiliaEnabled: true,
  primaryKnown: true,
  isPrimary: true,
  link: 'none',
  busy: false,
};

test('no wallet: only the first step is actionable, the rest are locked', () => {
  const m = deriveIdentity({ ...base, walletConnected: false, authStatus: 'unknown', link: 'unknown' });
  assert.deepStrictEqual(m.steps.map((s) => s.state), ['todo', 'locked', 'locked']);
  assert.strictEqual(m.next.action, 'connect');
  assert.strictEqual(m.complete, false);
});

test('click-before-signature: RemiliaNET stays locked while the signature is pending', () => {
  const m = deriveIdentity({ ...base, authStatus: 'signing' });
  assert.strictEqual(m.steps[1].state, 'pending');
  assert.strictEqual(m.steps[2].state, 'locked');
  assert.strictEqual(m.next.key, 'signed');
  assert.strictEqual(m.next.action, 'none');
});

test('declined signature becomes a "tap to sign" button, not an error', () => {
  const m = deriveIdentity({ ...base, authStatus: 'declined' });
  assert.strictEqual(m.next.action, 'signIn');
  assert.match(m.next.cta, /Tap to sign/);
});

test('secondary wallet: RemiliaNET step says switch wallet instead of offering a failing link', () => {
  const m = deriveIdentity({ ...base, isPrimary: false, primaryLabel: '0x9387…1090' });
  assert.strictEqual(m.next.key, 'remilia');
  assert.strictEqual(m.next.action, 'switchWallet');
  assert.match(m.next.cta, /0x9387…1090/);
});

test('linked handle completes the strip', () => {
  const m = deriveIdentity({ ...base, link: 'linked', linkedHandle: 'wables' });
  assert.strictEqual(m.complete, true);
  assert.strictEqual(m.doneCount, 3);
  assert.match(m.steps[2].label, /@wables/);
});

test('remilia disabled: two steps only', () => {
  const m = deriveIdentity({ ...base, remiliaEnabled: false });
  assert.strictEqual(m.steps.length, 2);
  assert.strictEqual(m.complete, true);
});

test('every link error maps to a sentence and, where possible, a button', () => {
  for (const code of ['popup_blocked', 'timeout', 'handle_taken', 'wallet_not_authed', 'use_primary', 'exchange_failed', 'whatever']) {
    const v = describeLinkError(code);
    assert.ok(v.message.length > 0, code);
    assert.ok(v.cta, `${code} should have a button`);
  }
  assert.strictEqual(describeLinkError('handle_taken').action, 'openProfile');
  assert.strictEqual(describeLinkError('popup_closed').silent, true);
  assert.strictEqual(describeLinkError('not_configured').cta, undefined);
});

test('redirect return: state must match, pending must be fresh', () => {
  const pending = JSON.stringify({ verifier: 'v', state: 's1', walletKey: '0xabc', redirectUri: 'https://lawb.xyz/remilia-callback.html', at: 1000 });
  assert.deepStrictEqual(resolveRedirectReturn(pending, null, 2000), { kind: 'none' });
  assert.strictEqual(resolveRedirectReturn(null, JSON.stringify({ code: 'c', state: 's1' }), 2000).kind, 'stale');
  assert.strictEqual(resolveRedirectReturn(pending, JSON.stringify({ code: 'c', state: 'other' }), 2000).kind, 'error');
  assert.deepStrictEqual(resolveRedirectReturn(pending, JSON.stringify({ error: 'access_denied' }), 2000), { kind: 'error', code: 'access_denied' });
  const ok = resolveRedirectReturn(pending, JSON.stringify({ code: 'c', state: 's1' }), 2000);
  assert.strictEqual(ok.kind, 'ready');
  assert.strictEqual(ok.code, 'c');
  assert.strictEqual(resolveRedirectReturn(pending, JSON.stringify({ code: 'c', state: 's1' }), 1000 + 16 * 60 * 1000).kind, 'stale');
  assert.strictEqual(resolveRedirectReturn('not json', JSON.stringify({ code: 'c', state: 's1' }), 2000).kind, 'stale');
});

test('shortWallet', () => {
  assert.strictEqual(shortWallet('0x9387b5a08d050427f74cc9949d811eb6eaee1090'), '0x9387…1090');
  assert.strictEqual(shortWallet(''), '');
});
