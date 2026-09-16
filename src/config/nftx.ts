/**
 * NFTX v4 — Pixelawbsters floor market (Ethereum mainnet).
 *
 * The owner launched the collection vault on 2026-09-16: every pixel deposited into
 * the Locker mints one PXLAWB, redeemable 1:1, priced by a Uniswap V4 pool. Two pools
 * exist — the canonical PXLAWB/flETH pool (all NFT buys/sells route here) and a
 * PXLAWB/CULT flex pool opened by portionclub.eth. Docs: https://docs-v4.nftx.io
 *
 * The read API is public and CORS-open (verified: the ACAO header reflects any
 * origin), so the browser calls it directly — none of this touches Netlify or
 * Firebase bandwidth. Trades go through @flayerlabs/nftx-v4-sdk against the wallet.
 */
import { NFT_COLLECTIONS } from './nftCollections';

export const NFTX_CHAIN_ID = 1;
export const NFTX_API_BASE = 'https://nftx-v4-api-production.up.railway.app/v1/ethereum';

/** Pixelawbsters ERC-721 (same address the mint/inventory code already uses). */
export const NFTX_PIXELAWBS_COLLECTION = NFT_COLLECTIONS.pixelawbs.address as `0x${string}`;
/** PXLAWB — the collection token (18 decimals, 1.0 == one pixel). */
export const NFTX_PXLAWB_TOKEN = '0x16088508ddaB9Eb0A0ab8A16BdA23994B186D720' as const;
/** NFTX v4 Locker — custodies vaulted pixels (docs-v4.nftx.io/contracts/addresses). */
export const NFTX_LOCKER = '0xb4C5b5235b98114E9DC227b54e088C11680b2385' as const;
/** Milady Cult Coin — pair token of the flex pool. */
export const NFTX_CULT_TOKEN = '0x0000000000c5dc95539589fbD24BE07c6C14eCa4' as const;

export const NFTX_CANONICAL_POOL_ID =
  '0xbe9a04984a2acd37b9623c1266aef9a57d92d43237b6707d182c178e94a51a75' as const;
export const NFTX_CULT_POOL_ID =
  '0xb14182f794558ba2ec78f8b33b5f279a63730813505edd904923aee4ffe971e7' as const;

const NFTX_COLLECTION_PAGE = 'https://nftx.io/ethereum/collections/pixelawbsters';
export const NFTX_LINKS = {
  collection: NFTX_COLLECTION_PAGE,
  buy: `${NFTX_COLLECTION_PAGE}/buy`,
  sell: `${NFTX_COLLECTION_PAGE}/sell`,
  pools: `${NFTX_COLLECTION_PAGE}/pools`,
  activity: `${NFTX_COLLECTION_PAGE}/activity`,
  docs: 'https://docs-v4.nftx.io',
} as const;

/** Pixelawbsters public mint window closed on-chain (invite `end` = 1787801520). */
export const PIXELAWBS_MINT_ENDED_AT = '2026-08-27';
/** Final minted count when the window closed (totalSupply read 2026-09-14). */
export const PIXELAWBS_FINAL_SUPPLY = 1153;
