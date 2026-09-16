// NFTX holdings → leaderboard points. Bundles the pure pieces (no network) with
// the same esbuild pattern as tests/ipfs.test.cjs.
const { execSync } = require('node:child_process');
const { test } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const root = path.join(__dirname, '..');
execSync(
  'npx esbuild src/nftxApi.ts --bundle --platform=node --format=cjs --outfile=tests/_nftxApi.cjs',
  { cwd: root, stdio: 'pipe' },
);
execSync(
  'npx esbuild src/utils/leaderboardHoldingsScore.ts --bundle --platform=node --format=cjs --outfile=tests/_holdingsScore.cjs',
  { cwd: root, stdio: 'pipe' },
);
const { summarizeNftxHoldings } = require('./_nftxApi.cjs');
const { computeHoldingsLeaderboardScore } = require('./_holdingsScore.cjs');

const emptyInventory = {
  lawbsters: [], lawbstarz: [], halloween_lawbsters: [], pixelawbs: [],
  asciilawbs: [], lawbstation: [], lawbnexus: [], lawb_lore: [],
};

test('whole PXLAWB and pooled pixels count; dust does not', () => {
  const s = summarizeNftxHoldings([0.27, 2.9], [{ tokenAmount: 4.34 }, { tokenAmount: 0.6 }]);
  assert.strictEqual(s.pxlawb, 3.17);
  assert.strictEqual(s.lpPixels, 4);
  assert.strictEqual(s.positions, 2);
  // floor(3.17) + 4
  assert.strictEqual(s.pixelEquivalents, 7);
});

test('empty and negative inputs are safe', () => {
  const s = summarizeNftxHoldings([NaN, -1], []);
  assert.deepStrictEqual(s, { pxlawb: 0, lpPixels: 0, positions: 0, pixelEquivalents: 0 });
});

test('a pixel in the NFTX market scores like a pixel in the wallet (tier 3)', () => {
  const walletPixel = computeHoldingsLeaderboardScore({ ...emptyInventory, pixelawbs: ['1'] }, 0);
  const marketPixel = computeHoldingsLeaderboardScore(emptyInventory, 0, 1);
  assert.strictEqual(walletPixel, marketPixel);
  assert.strictEqual(computeHoldingsLeaderboardScore(emptyInventory, 5, 3), 5 + 3 * walletPixel);
  // omitted third argument keeps the old behaviour
  assert.strictEqual(computeHoldingsLeaderboardScore(emptyInventory, 5), 5);
});
