// Read-only client for the NFTX v4 API (docs-v4.nftx.io/api-reference). Public,
// keyless, CORS-open — the browser calls it directly, so nothing here costs
// Netlify or Firebase bandwidth. Every read is memoized for a short TTL per
// session: the market card, profile section and leaderboard badge share one
// fetch each instead of hammering their indexer.
import {
  NFTX_API_BASE,
  NFTX_CULT_POOL_ID,
  NFTX_LOCKER,
  NFTX_PIXELAWBS_COLLECTION,
} from './config/nftx';

const TTL_MS = 60_000;
const cache = new Map<string, { at: number; promise: Promise<unknown> }>();

async function cached<T>(key: string, load: () => Promise<T>, ttl = TTL_MS): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.promise as Promise<T>;
  const promise = load().catch((e) => {
    cache.delete(key);
    throw e;
  });
  cache.set(key, { at: Date.now(), promise });
  return promise;
}

async function getJson<T>(path: string): Promise<T> {
  // Hard timeout: these reads sit on the profile-load path, and a hung indexer
  // must degrade to "no NFTX data" rather than a profile that never renders.
  const res = await fetch(`${NFTX_API_BASE}${path}`, {
    headers: { accept: 'application/json' },
    signal: typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(8_000) : undefined,
  });
  if (!res.ok) throw new Error(`NFTX API ${res.status} for ${path}`);
  return (await res.json()) as T;
}

const weiToEth = (wei: string | number | null | undefined): number =>
  wei == null ? 0 : Number(wei) / 1e18;

export interface NftxCollectionStats {
  /** Spot price of one PXLAWB in ETH (== the pixel floor). */
  floorEth: number;
  floorUsd: number | null;
  vaultSize: number;
  /** NFT holders of the collection (not token holders). */
  holders: number;
  tokenHolders: number;
  instantSells: number;
  buys: number;
  tvlEth: number;
  updatedAt: string | null;
}

interface CollectionRecord {
  floorPrice?: string;
  tokenPrice?: string;
  tokenPriceUsd?: number | string;
  vaultSize?: string | number;
  holders?: number | string;
  tokenHolders?: number | string;
  instantSellsTotal?: number | string;
  buysTotal?: number | string;
  tvl?: string;
  updatedAt?: string;
}

export function getNftxCollectionStats(): Promise<NftxCollectionStats> {
  return cached('collection', async () => {
    const d = await getJson<CollectionRecord>(`/collections/${NFTX_PIXELAWBS_COLLECTION}`);
    const usd = d.tokenPriceUsd == null ? null : Number(d.tokenPriceUsd);
    return {
      floorEth: weiToEth(d.tokenPrice ?? d.floorPrice),
      floorUsd: Number.isFinite(usd as number) ? usd : null,
      vaultSize: Number(d.vaultSize ?? 0),
      holders: Number(d.holders ?? 0),
      tokenHolders: Number(d.tokenHolders ?? 0),
      instantSells: Number(d.instantSellsTotal ?? 0),
      buys: Number(d.buysTotal ?? 0),
      tvlEth: weiToEth(d.tvl),
      updatedAt: d.updatedAt ?? null,
    };
  });
}

export interface NftxPool {
  poolId: string;
  canonical: boolean;
  pairSymbol: string;
  /** Price of one PXLAWB in ETH terms (the API converts non-ETH pairs). */
  priceEth: number;
  /** Price of one PXLAWB in the pair token's own units. */
  pricePair: number;
  liquidity: string;
  lpFeePips: number;
}

export interface NftxPoolsSnapshot {
  ethUsd: number | null;
  spotEth: number;
  pools: NftxPool[];
  /** Positive when the CULT pool prices a pixel below the canonical flETH pool. */
  cultDiscountPct: number | null;
}

interface PoolsRecord {
  ethUsd?: string;
  spot?: { ethWei?: string };
  data?: Array<{
    poolId: string;
    canonical: boolean;
    pairToken?: { symbol?: string };
    price?: { pairPerToken?: string; ethWei?: string };
    liquidity?: string;
    lpFeePips?: number;
  }>;
}

/**
 * CULT priced in ETH from CoinGecko's public simple-price endpoint (CORS-open;
 * GeckoTerminal is not). The NFTX pools endpoint intermittently returns
 * `price.ethWei: null` for the CULT flex pool, so the ETH-terms price is derived:
 * CULT-per-pixel × CULT/ETH. Cached 5 min; null on any failure (chip just hides).
 */
function getCultEthPrice(): Promise<number | null> {
  return cached('cultEth', async () => {
    try {
      const res = await fetch(
        'https://api.coingecko.com/api/v3/simple/price?ids=milady-cult-coin&vs_currencies=eth',
        { headers: { accept: 'application/json' } },
      );
      if (!res.ok) return null;
      const j = (await res.json()) as { 'milady-cult-coin'?: { eth?: number } };
      const n = Number(j['milady-cult-coin']?.eth);
      return Number.isFinite(n) && n > 0 ? n : null;
    } catch {
      return null;
    }
  }, 5 * 60_000);
}

export function getNftxPools(): Promise<NftxPoolsSnapshot> {
  return cached('pools', async () => {
    const d = await getJson<PoolsRecord>(`/collections/${NFTX_PIXELAWBS_COLLECTION}/pools`);
    const ethUsdRaw = d.ethUsd == null ? null : Number(d.ethUsd);
    const ethUsdNum = Number.isFinite(ethUsdRaw as number) && (ethUsdRaw as number) > 0 ? (ethUsdRaw as number) : null;
    const pools: NftxPool[] = (d.data ?? []).map((p) => ({
      poolId: p.poolId,
      canonical: !!p.canonical,
      pairSymbol: p.pairToken?.symbol ?? '?',
      priceEth: weiToEth(p.price?.ethWei),
      pricePair: weiToEth(p.price?.pairPerToken),
      liquidity: p.liquidity ?? '0',
      lpFeePips: Number(p.lpFeePips ?? 0),
    }));
    const spotEth = weiToEth(d.spot?.ethWei);
    const cult = pools.find((p) => p.poolId === NFTX_CULT_POOL_ID) ?? pools.find((p) => p.pairSymbol === 'CULT');
    if (cult && !(cult.priceEth > 0) && cult.pricePair > 0) {
      const cultEth = await getCultEthPrice();
      if (cultEth) cult.priceEth = cult.pricePair * cultEth;
    }
    // The canonical row's own price field is unreliable on the API today (it echoes the
    // single-sided initialisation price); the collection spot is the live quote.
    const cultDiscountPct =
      cult && cult.priceEth > 0 && spotEth > 0 ? ((spotEth - cult.priceEth) / spotEth) * 100 : null;
    return { ethUsd: ethUsdNum, spotEth, pools, cultDiscountPct };
  });
}

export interface NftxToken {
  tokenId: string;
  image: string | null;
  name: string | null;
}

interface TokensRecord {
  data?: Array<{ tokenId: string; metadata?: { imageUrl?: string | null; thumbnailUrl?: string | null; name?: string | null } | null }>;
}

/** Pixels owned by `owner` per the NFTX indexer (pass the Locker to list the vault). */
export function getNftxTokensByOwner(owner: string, limit = 24): Promise<NftxToken[]> {
  const key = `tokens:${owner.toLowerCase()}:${limit}`;
  return cached(key, async () => {
    const d = await getJson<TokensRecord>(
      `/collections/${NFTX_PIXELAWBS_COLLECTION}/tokens?owner=${owner}&limit=${limit}`,
    );
    return (d.data ?? []).map((t) => ({
      tokenId: String(t.tokenId),
      image: t.metadata?.thumbnailUrl || t.metadata?.imageUrl || null,
      name: t.metadata?.name ?? null,
    }));
  }, 20_000);
}

export const getNftxVaultTokens = (limit = 24) => getNftxTokensByOwner(NFTX_LOCKER, limit);

/** Drop the memoized wallet/vault token lists after a trade so the grids refresh. */
export function invalidateNftxTokenLists(): void {
  for (const k of [...cache.keys()]) if (k.startsWith('tokens:') || k === 'collection' || k === 'pools') cache.delete(k);
}

export interface NftxLpPosition {
  positionId: string;
  pairSymbol: string;
  canonical: boolean;
  inRange: boolean;
  /** PXLAWB currently held by the position (whole pixels are `Math.floor`). */
  tokenAmount: number;
  ethAmount: number;
  valueEth: number;
  feeValueEth: number;
}

interface PositionsRecord {
  data?: Array<{
    positionId: string;
    collection?: string;
    hookKind?: string;
    inRange?: boolean;
    pairToken?: { symbol?: string };
    tokenAmount?: string;
    ethAmount?: string;
    valueEth?: string;
    feeValueEth?: string;
  }>;
}

export function getNftxUserPositions(address: string): Promise<NftxLpPosition[]> {
  return cached(`positions:${address.toLowerCase()}`, async () => {
    const d = await getJson<PositionsRecord>(`/users/${address}/liquidity-positions`);
    return (d.data ?? [])
      .filter((p) => (p.collection ?? '').toLowerCase() === NFTX_PIXELAWBS_COLLECTION.toLowerCase())
      .map((p) => ({
        positionId: String(p.positionId),
        pairSymbol: p.pairToken?.symbol ?? '?',
        canonical: p.hookKind === 'nftx-v4',
        inRange: !!p.inRange,
        tokenAmount: weiToEth(p.tokenAmount),
        ethAmount: weiToEth(p.ethAmount),
        valueEth: weiToEth(p.valueEth),
        feeValueEth: weiToEth(p.feeValueEth),
      }));
  });
}

interface BalancesRecord {
  data?: Array<{ collection?: string; balance?: string }>;
}

/** PXLAWB balance for a wallet, in whole-token units (e.g. 0.27). */
export function getNftxUserPxlawbBalance(address: string): Promise<number> {
  return cached(`balance:${address.toLowerCase()}`, async () => {
    const d = await getJson<BalancesRecord>(`/users/${address}/token-balances`);
    const row = (d.data ?? []).find(
      (b) => (b.collection ?? '').toLowerCase() === NFTX_PIXELAWBS_COLLECTION.toLowerCase(),
    );
    return weiToEth(row?.balance);
  });
}

/** What the leaderboard/profile count as "pixels in the NFTX market" for a wallet group. */
export interface NftxHoldingsSummary {
  /** Sum of PXLAWB held in wallets (whole-token units). */
  pxlawb: number;
  /** Whole pixels represented by the PXLAWB side of LP positions. */
  lpPixels: number;
  positions: number;
  /** floor(pxlawb) + lpPixels — each counts like a held Pixelawbster for holdings points. */
  pixelEquivalents: number;
}

/** Pure aggregation, separated so it can be unit-tested without the network. */
export function summarizeNftxHoldings(
  balances: readonly number[],
  positions: readonly Pick<NftxLpPosition, 'tokenAmount'>[],
): NftxHoldingsSummary {
  const pxlawb = balances.reduce((s, b) => s + (Number.isFinite(b) ? Math.max(0, b) : 0), 0);
  const lpPixels = positions.reduce((s, p) => s + Math.floor(Math.max(0, p.tokenAmount)), 0);
  return {
    pxlawb: Math.round(pxlawb * 100) / 100,
    lpPixels,
    positions: positions.length,
    pixelEquivalents: Math.floor(pxlawb) + lpPixels,
  };
}

/**
 * NFTX holdings across a profile's EVM wallets. Never throws: an unreachable
 * indexer yields zeros so the holdings refresh still completes (the points
 * simply don't include the market side until the next refresh).
 */
export async function fetchNftxHoldingsSummary(evmAddresses: readonly string[]): Promise<NftxHoldingsSummary> {
  const wallets = evmAddresses.filter((a) => /^0x[0-9a-fA-F]{40}$/.test(a));
  if (wallets.length === 0) return summarizeNftxHoldings([], []);
  const [balances, positions] = await Promise.all([
    Promise.all(wallets.map((w) => getNftxUserPxlawbBalance(w).catch(() => 0))),
    Promise.all(wallets.map((w) => getNftxUserPositions(w).catch(() => [] as NftxLpPosition[]))),
  ]);
  return summarizeNftxHoldings(balances, positions.flat());
}
