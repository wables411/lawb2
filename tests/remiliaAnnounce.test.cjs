const test = require('node:test');
const assert = require('node:assert');

const load = () => import('../elo-indexer/remiliaAnnounce.mjs');

const NOW = 1_800_000_000;
const CULT = '0x0000000000c5dc95539589fbd24be07c6c14eca4';
const MILADY = '0x5af0d9827e0c53e4799bb226655a1de152a425a5';

const created = (over = {}) => ({
  type: 'created',
  code: '0xabc123def456',
  white: '0x1111111111111111111111111111111111111111',
  kind: 1,
  token: CULT,
  wager: '250000000000000000000000',
  ts: NOW - 600,
  blockNumber: 100,
  logIndex: 0,
  ...over,
});

test('open CULT match is selected', async () => {
  const { selectOpenWagerMatches } = await load();
  const open = selectOpenWagerMatches({ ethereum: [created()] }, NOW, 6 * 3600);
  assert.strictEqual(open.length, 1);
  assert.strictEqual(open[0].chain, 'ethereum');
});

test('joined and ended matches are not open', async () => {
  const { selectOpenWagerMatches } = await load();
  const joined = { type: 'joined', code: '0xabc123def456', ts: NOW - 300, blockNumber: 101, logIndex: 0 };
  assert.strictEqual(
    selectOpenWagerMatches({ ethereum: [created(), joined] }, NOW, 6 * 3600).length,
    0,
  );
  const ended = { type: 'ended', code: '0xabc123def456', ts: NOW - 100, blockNumber: 102, logIndex: 0 };
  assert.strictEqual(
    selectOpenWagerMatches({ ethereum: [created(), ended] }, NOW, 6 * 3600).length,
    0,
  );
});

test('native and non-CULT ERC20 stakes stay quiet, Remilia NFTs do not', async () => {
  const { selectOpenWagerMatches } = await load();
  const native = created({ kind: 0, token: '0x' + '0'.repeat(40) });
  const dmt = created({ kind: 1, token: '0x8b0e6f19ee57089f7649a455d89d7bc6314d04e8' });
  const nft = created({ kind: 2, token: MILADY, wager: '1' });
  const open = selectOpenWagerMatches({ ethereum: [native], arbitrum: [dmt], base: [nft] }, NOW, 6 * 3600);
  assert.deepStrictEqual(open.map((m) => m.kind), [2]);
});

// lawb's own collections are not news in RemiliaNET's chat. Everything else on
// the chess allowlist is (the allowlist is curated on-chain) — see LAWB_NATIVE_NFTS.
test('lawb-native NFT stakes are never announced', async () => {
  const { selectOpenWagerMatches } = await load();
  const lawbsters = created({ kind: 2, token: '0x0ef7ba09c38624b8e9cc4985790a2f5dbfc1dc42', wager: '1' });
  const asciiLawbs = created({ kind: 2, token: '0x13c33121f8a73e22ac6aa4a135132f5ac7f221b2', wager: '1' });
  const erc1155Lawb = created({ kind: 3, token: '0xd7922cd333da5ab3758c95f774b092a7b13a5449', wager: '2' });
  const open = selectOpenWagerMatches(
    { ethereum: [lawbsters], base: [asciiLawbs, erc1155Lawb] },
    NOW,
    6 * 3600,
  );
  assert.deepStrictEqual(open, []);
});

test('Remilia collections announce, including ones with no hardcoded entry', async () => {
  const { selectOpenWagerMatches, announcementText } = await load();
  const radbro = created({ kind: 2, token: '0xabcdb5710b88f456fed1e99025379e2969f29610', wager: '1' });
  const kemonokaki = created({ kind: 2, token: '0xee7d1b184be8185adc7052635329152a4d0cdefa', wager: '1' });
  const open = selectOpenWagerMatches({ ethereum: [radbro], base: [kemonokaki] }, NOW, 6 * 3600);
  assert.strictEqual(open.length, 2);

  const byToken = Object.fromEntries(open.map((m) => [m.token, m]));
  // Override wins over whatever name() says.
  assert.match(
    announcementText(byToken['0xabcdb5710b88f456fed1e99025379e2969f29610'], 'Radbro Webring V2'),
    /a Radbro per side, Ethereum/,
  );
  // No entry anywhere: the on-chain name carries the line.
  assert.match(
    announcementText(byToken['0xee7d1b184be8185adc7052635329152a4d0cdefa'], 'Kemonokaki'),
    /a Kemonokaki per side, Base/,
  );
  // …and an unreadable name() still produces a sane line.
  assert.match(
    announcementText(byToken['0xee7d1b184be8185adc7052635329152a4d0cdefa'], null),
    /an NFT per side, Base/,
  );
});

test('stale matches are dropped', async () => {
  const { selectOpenWagerMatches } = await load();
  const old = created({ ts: NOW - 48 * 3600 });
  assert.strictEqual(selectOpenWagerMatches({ ethereum: [old] }, NOW, 6 * 3600).length, 0);
});

test('a re-created code replaces the earlier open match', async () => {
  const { selectOpenWagerMatches } = await load();
  const first = created({ wager: '1000000000000000000' });
  const second = created({ wager: '5000000000000000000', ts: NOW - 60, blockNumber: 200 });
  const open = selectOpenWagerMatches({ ethereum: [first, second] }, NOW, 6 * 3600);
  assert.strictEqual(open.length, 1);
  assert.strictEqual(open[0].wager, '5000000000000000000');
});

test('announcement text names the stake, chain and code', async () => {
  const { announcementText, selectOpenWagerMatches } = await load();
  const [cult] = selectOpenWagerMatches({ ethereum: [created()] }, NOW, 6 * 3600);
  assert.strictEqual(
    announcementText(cult),
    'open chess match on lawb.xyz — 250,000 CULT per side, Ethereum. code abc123def456 — join at https://lawb.xyz/chess',
  );

  const [nft] = selectOpenWagerMatches(
    { base: [created({ kind: 2, token: MILADY, wager: '1' })] },
    NOW,
    6 * 3600,
  );
  assert.match(announcementText(nft), /a Milady per side, Base/);

  // An unmapped collection can't reach the chat, but the text must not read
  // "undefined" if one ever does.
  assert.match(
    announcementText({ chain: 'base', kind: 2, token: '0x' + 'a'.repeat(40), wager: '1', code: '0xabc123def456' }),
    /an NFT per side/,
  );
});

test('amount formatting keeps whole stakes clean', async () => {
  const { formatTokenAmount } = await load();
  assert.strictEqual(formatTokenAmount('250000000000000000000000'), '250,000');
  assert.strictEqual(formatTokenAmount('1500000000000000000'), '1.5');
  assert.strictEqual(formatTokenAmount('0'), '0');
});

test('announce is inert without REMILIA_ANNOUNCE', async () => {
  const { announceOpenMatches } = await load();
  delete process.env.REMILIA_ANNOUNCE;
  const posted = await announceOpenMatches({ ethereum: [created()] }, __dirname, {});
  assert.deepStrictEqual(posted, []);
});
