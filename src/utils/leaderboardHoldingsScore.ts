import { LEADERBOARD_HOLDINGS_TIERS, LEADERBOARD_TOKEN_BONUS } from '../config/leaderboardHoldings';
import type { NFTInventory } from './nftInventory';

function bigMin(a: bigint, b: bigint): bigint {
  return a < b ? a : b;
}

/** Weighted NFT holdings for leaderboard `points_breakdown.holdings`. */
export function computeWeightedNftHoldingsPoints(inventory: NFTInventory): number {
  const t = LEADERBOARD_HOLDINGS_TIERS;
  let sum = 0;
  sum += (inventory.lawbsters?.length ?? 0) * t.tier1;
  sum += (inventory.lawbstarz?.length ?? 0) * t.tier1;
  sum += (inventory.lawbstation?.length ?? 0) * t.tier2;
  sum += (inventory.halloween_lawbsters?.length ?? 0) * t.tier2;
  sum += (inventory.lawbnexus?.length ?? 0) * t.tier3;
  sum += (inventory.asciilawbs?.length ?? 0) * t.tier3;
  sum += (inventory.pixelawbs?.length ?? 0) * t.tier3;
  sum += (inventory.lawb_lore?.length ?? 0) * t.tier4;
  return sum;
}

/**
 * Base-chain LAWB + CLAWB (raw wei) → bonus holdings points.
 * Each "slot" is worth tier2 multiplier; capped per token type.
 */
export function computeTokenHoldingsBonusPoints(totalLawbRaw: bigint, totalClawbRaw: bigint): number {
  const { lawbPerEquivSlot, clawbPerEquivSlot, maxEquivSlotsPerToken } = LEADERBOARD_TOKEN_BONUS;
  const equivLawb = bigMin(totalLawbRaw / lawbPerEquivSlot, maxEquivSlotsPerToken);
  const equivClawb = bigMin(totalClawbRaw / clawbPerEquivSlot, maxEquivSlotsPerToken);
  const slots = equivLawb + equivClawb;
  return Number(LEADERBOARD_HOLDINGS_TIERS.tier2) * Number(slots);
}

/**
 * Full value written to leaderboard points_breakdown.holdings via setHoldingsPoints.
 * `nftxPixelEquivalents` = whole PXLAWB held + whole pixels sitting in the wallet's
 * NFTX LP positions (see nftxApi.summarizeNftxHoldings): a pixel deposited into the
 * floor market keeps earning exactly what it earned in the wallet (tier 3), so
 * providing liquidity never costs a player points.
 */
export function computeHoldingsLeaderboardScore(
  inventory: NFTInventory,
  tokenBonusPoints: number,
  nftxPixelEquivalents = 0,
): number {
  const nft = computeWeightedNftHoldingsPoints(inventory);
  const bonus = Math.max(0, Math.floor(tokenBonusPoints));
  const nftx = Math.max(0, Math.floor(nftxPixelEquivalents)) * LEADERBOARD_HOLDINGS_TIERS.tier3;
  return nft + bonus + nftx;
}
