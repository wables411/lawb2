/**
 * Announce open wager chess matches in RemiliaNET global chat.
 *
 * Runs inside the ELO indexer (same droplet cron, same event cache) because that
 * process already has every GameCreated/GameJoined/GameEnded event decoded — an
 * open match is just a `created` with no `joined` and no `ended` yet. No extra
 * RPC calls, no client-side polling, no Firebase reads.
 *
 * Scope: CULT and NFT stakes only, per the announcement's purpose. Native/DMT
 * matches stay quiet.
 *
 * POST /global-chat/messages needs a USER-delegated token (`remilia:chat.write`)
 * — an app-only client-credentials token is rejected with 403 requires_user. So
 * the announcer posts as one designated RemiliaNET account: log in once with
 * scripts/remilia-login.mjs, keep the refresh token on the droplet, and the
 * access token is minted per run. Rotated refresh tokens are persisted.
 *
 * Everything here is inert unless REMILIA_ANNOUNCE=1 and credentials exist.
 *
 * Env:
 *   REMILIA_ANNOUNCE=1                enable posting
 *   REMILIA_CLIENT_ID                 login client id (public)
 *   REMILIA_REFRESH_TOKEN             seed token from scripts/remilia-login.mjs
 *   REMILIA_ANNOUNCE_MAX_AGE_H=6      never announce a match older than this
 *   REMILIA_ANNOUNCE_MAX_PER_RUN=3    spam brake
 */
import { readFileSync, writeFileSync, existsSync, chmodSync } from 'node:fs';
import { join } from 'node:path';

const REMILIA_ORIGIN = 'https://www.remilia.net';
const TOKEN_URL = `${REMILIA_ORIGIN}/oidc/realms/remilia/protocol/openid-connect/token`;
const CHAT_URL = `${REMILIA_ORIGIN}/api/v1/global-chat/messages`;

/** WagerKind in onchain-chess/src/LawbChess.sol. */
const KIND_ERC20 = 1;
const KIND_ERC721 = 2;
const KIND_ERC1155 = 3;

/** $CULT — src/config/lawbChessOnchain.ts (duplicated: the indexer deploys alone). */
const CULT_ADDRESS = '0x0000000000c5dc95539589fbd24be07c6c14eca4';

/**
 * Which NFT stakes are news in RemiliaNET's chat: everything Remilia, nothing
 * lawb-native. Expressed as a denylist of our own collections, not an allowlist
 * of theirs, and that inversion is deliberate.
 *
 * RemiliaNET has ~51 projects (remistats.net/communities; corroborated by
 * sampling 160 public profiles for distinct `pfp.project` slugs, 2026-08-11).
 * There is no endpoint mapping them to contract addresses, and resolving them
 * through the Remilia wiki produced wrong answers on a third of the roster —
 * fuzzy titles collide, so Schizoposters resolves to Radbro's contract and 32
 * projects have no address on the wiki at all. A hardcoded table of 51 would be
 * quietly wrong.
 *
 * It also isn't needed. Only collections on the chess contract's on-chain
 * allowlist can be staked at all (LAWBCHESS_ONCHAIN_SPEC §16.1), and that list
 * is curated by hand. So: announce every allowlisted NFT except the ones that
 * are ours. The day a Remilia collection is allowlisted for wagering it
 * announces itself, with no table to update and no address to get wrong.
 *
 * Source of truth for these six: src/config/lawbChessOnchain.ts.
 */
const LAWB_NATIVE_NFTS = new Set([
  '0x0ef7ba09c38624b8e9cc4985790a2f5dbfc1dc42', // Lawbsters
  '0xd7922cd333da5ab3758c95f774b092a7b13a5449', // Lawbstarz
  '0x2d278e95b2fc67d4b27a276807e24e479d9707f6', // Pixelawbsters
  '0x8ab6733f8f8702c233f3582ec2a2750d3fc63a97', // A Lawbster Halloween
  '0x13c33121f8a73e22ac6aa4a135132f5ac7f221b2', // ASCII Lawbs
  '0xf6f260643f5f666c0828cef6b016f9cba3718d4c', // Frequent Flyers
]);

/**
 * Names for collections whose `name()` read is unavailable or unhelpful. Only a
 * display nicety — membership above is what decides whether a line is posted.
 */
const NFT_LABEL_OVERRIDES = {
  '0x5af0d9827e0c53e4799bb226655a1de152a425a5': 'Milady', // name() is "Milady Maker"
  '0xabcdb5710b88f456fed1e99025379e2969f29610': 'Radbro',
};

const CHAIN_LABELS = { ethereum: 'Ethereum', arbitrum: 'Arbitrum', base: 'Base' };

/** 18-decimal amount as a plain integer string with thousands separators (stakes are whole-ish). */
export function formatTokenAmount(wei, decimals = 18) {
  const v = BigInt(wei);
  const base = 10n ** BigInt(decimals);
  const whole = v / base;
  const frac = v % base;
  const wholeStr = whole.toLocaleString('en-US');
  if (frac === 0n) return wholeStr;
  const fracStr = frac.toString().padStart(decimals, '0').slice(0, 2).replace(/0+$/, '');
  return fracStr ? `${wholeStr}.${fracStr}` : wholeStr;
}

/**
 * Matches that are created, unjoined and unended — i.e. still waiting for an
 * opponent — restricted to CULT and Remilia-NFT stakes. Newest first.
 */
export function selectOpenWagerMatches(eventsByChain, nowSec, maxAgeSec) {
  const open = new Map(); // `${chain}:${code}` -> match (codes are reusable; latest create wins)
  const merged = [];
  for (const [chainKey, events] of Object.entries(eventsByChain)) {
    for (const ev of events) merged.push({ ...ev, chainKey });
  }
  merged.sort((x, y) => x.ts - y.ts || x.blockNumber - y.blockNumber || x.logIndex - y.logIndex);

  for (const ev of merged) {
    const key = `${ev.chainKey}:${ev.code}`;
    if (ev.type === 'created') {
      open.set(key, {
        key,
        chain: ev.chainKey,
        code: ev.code,
        white: ev.white,
        kind: ev.kind,
        token: (ev.token || '').toLowerCase(),
        wager: ev.wager,
        createdAt: ev.ts,
      });
    } else if (ev.type === 'joined' || ev.type === 'ended') {
      open.delete(key);
    }
  }

  return [...open.values()]
    .filter((m) => {
      if (nowSec - m.createdAt > maxAgeSec) return false;
      if (m.kind === KIND_ERC721 || m.kind === KIND_ERC1155) {
        return !LAWB_NATIVE_NFTS.has(m.token);
      }
      return m.kind === KIND_ERC20 && m.token === CULT_ADDRESS;
    })
    .sort((a, b) => b.createdAt - a.createdAt);
}

/**
 * The chat line for one open match. Plain text — global chat is not a place for
 * markup. `resolvedName` is the collection's on-chain name() when the caller
 * managed to read it; an override wins, and "an NFT" is the honest fallback.
 */
export function announcementText(match, resolvedName) {
  const chain = CHAIN_LABELS[match.chain] || match.chain;
  let stake;
  if (match.kind === KIND_ERC20) {
    stake = `${formatTokenAmount(match.wager)} CULT`;
  } else {
    const label = NFT_LABEL_OVERRIDES[match.token] || resolvedName || null;
    stake =
      match.kind === KIND_ERC1155 && match.wager !== '1'
        ? `${match.wager}x ${label || 'NFT'}`
        : label
          ? `a ${label}`
          : 'an NFT';
  }
  return `open chess match on lawb.xyz — ${stake} per side, ${chain}. code ${match.code.slice(2)} — join at https://lawb.xyz/chess`;
}

// ------------------------------------------------------------------- state
function statePath(stateDir) {
  return join(stateDir, 'remilia-announced.json');
}

export function loadAnnounceState(stateDir) {
  const p = statePath(stateDir);
  if (!existsSync(p)) return { announced: {}, refreshToken: null };
  try {
    const s = JSON.parse(readFileSync(p, 'utf8'));
    // Spread first: `names` (the collection-label cache), `lastOkAt` and
    // `lastError` must survive a load/save cycle or the heartbeat erases itself.
    return { ...s, announced: s.announced || {}, refreshToken: s.refreshToken || null };
  } catch {
    return { announced: {}, refreshToken: null };
  }
}

function saveAnnounceState(stateDir, state) {
  const p = statePath(stateDir);
  // Prune: a match older than a week can never be announced again anyway.
  const cutoff = Date.now() / 1000 - 7 * 24 * 3600;
  const announced = Object.fromEntries(
    Object.entries(state.announced).filter(([, at]) => at > cutoff),
  );
  writeFileSync(p, JSON.stringify({ ...state, announced }, null, 2));
  try {
    chmodSync(p, 0o600); // holds a refresh token
  } catch {
    /* non-POSIX filesystem */
  }
}

// ------------------------------------------------------------------ posting
async function mintAccessToken(clientId, refreshToken) {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: clientId,
      refresh_token: refreshToken,
    }).toString(),
  });
  if (!res.ok) {
    throw new Error(`refresh failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
  }
  const body = await res.json();
  if (!body.access_token) throw new Error('refresh returned no access_token');
  return { accessToken: body.access_token, refreshToken: body.refresh_token || refreshToken };
}

async function postGlobalChat(text, accessToken) {
  const res = await fetch(CHAT_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ text }),
  });
  if (res.status === 201 || res.ok) return true;
  const detail = (await res.text()).slice(0, 200);
  // 403 forbidden = muted or not permitted; 429 = posting faster than 1 per 2s.
  throw new Error(`chat post failed: ${res.status} ${detail}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Collection names for the message text. `resolveNftName(chainKey, address)` is
 * injected by the indexer (it owns the RPC pool); results are cached in the state
 * file forever, since a collection's name() never changes.
 */
async function labelsFor(candidates, state, resolveNftName) {
  const labels = new Map();
  if (!resolveNftName) return labels;
  state.names = state.names || {};
  for (const m of candidates) {
    if (m.kind === KIND_ERC20) continue;
    if (m.token in state.names) {
      labels.set(m.token, state.names[m.token]);
      continue;
    }
    try {
      const name = await resolveNftName(m.chain, m.token);
      state.names[m.token] = name || null; // cache misses too — do not retry every run
      labels.set(m.token, name || null);
    } catch {
      labels.set(m.token, null); // not cached: a flaky RPC deserves another try
    }
  }
  return labels;
}

/**
 * Announce anything newly open. Never throws into the indexer's critical path —
 * a chat outage must not stop ELO from publishing.
 *
 * @returns {Promise<string[]>} the lines posted (or that would be, in dry run)
 */
export async function announceOpenMatches(
  eventsByChain,
  stateDir,
  { dryRun = false, resolveNftName = null } = {},
) {
  const enabled = process.env.REMILIA_ANNOUNCE === '1';
  const clientId = process.env.REMILIA_CLIENT_ID;
  const maxAgeSec = Number(process.env.REMILIA_ANNOUNCE_MAX_AGE_H || 6) * 3600;
  const maxPerRun = Number(process.env.REMILIA_ANNOUNCE_MAX_PER_RUN || 3);

  if (!enabled && !dryRun) return [];

  const state = loadAnnounceState(stateDir);
  const nowSec = Math.floor(Date.now() / 1000);
  const candidates = selectOpenWagerMatches(eventsByChain, nowSec, maxAgeSec)
    .filter((m) => !state.announced[m.key])
    .slice(0, maxPerRun);

  if (candidates.length === 0) return [];

  const labels = await labelsFor(candidates, state, resolveNftName);
  const lines = candidates.map((m) => announcementText(m, labels.get(m.token)));
  if (dryRun) {
    console.log(`[remilia] would announce ${lines.length}:`);
    for (const l of lines) console.log('  ' + l);
    return lines;
  }

  const seedRefresh = state.refreshToken || process.env.REMILIA_REFRESH_TOKEN;
  if (!clientId || !seedRefresh) {
    console.warn('[remilia] announce enabled but REMILIA_CLIENT_ID / REMILIA_REFRESH_TOKEN missing');
    return [];
  }

  const posted = [];
  try {
    const { accessToken, refreshToken } = await mintAccessToken(clientId, seedRefresh);
    state.refreshToken = refreshToken;
    saveAnnounceState(stateDir, state); // persist rotation before spending the token

    for (const match of candidates) {
      const text = announcementText(match, labels.get(match.token));
      await postGlobalChat(text, accessToken);
      state.announced[match.key] = nowSec;
      posted.push(text);
      saveAnnounceState(stateDir, state); // one at a time: a crash must not re-announce
      await sleep(2500); // documented limit is one message per 2s
    }
    state.lastOkAt = nowSec;
    delete state.lastError;
    saveAnnounceState(stateDir, state);
    console.log(`[remilia] announced ${posted.length} open match(es)`);
  } catch (err) {
    // Loud on purpose. The failure mode that matters is silent: a refresh token
    // that aged out stops every future announcement, and nothing else notices.
    // `lastError`/`lastOkAt` in the state file are the thing to check when the
    // chat goes quiet — a refresh failure means re-running scripts/remilia-login.mjs.
    const fatalAuth = /refresh failed/.test(err.message);
    state.lastError = { at: nowSec, message: err.message.slice(0, 300), fatalAuth };
    saveAnnounceState(stateDir, state);
    console.error(
      fatalAuth
        ? '[remilia] ANNOUNCER DOWN — token refresh rejected; re-run scripts/remilia-login.mjs: ' + err.message
        : '[remilia] announce failed: ' + err.message,
    );
  }
  return posted;
}
