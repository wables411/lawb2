import { database, getFirebaseDatabaseForKey } from './firebaseApp';
import { ref, set, update, get, query, orderByChild, limitToLast } from 'firebase/database';
import { getAddress } from 'viem';
import { REMILIA_LEADERBOARD_GATE } from './config/remiliaNet';
import { announceRemiliaGateBlock, hasVerifiedRemiliaLink } from './remiliaLink';

// Helper function to check if database is available.
// Pass the wallet path key for WRITES: rules require auth.uid === key, and
// Solana keys authenticate on a separate app instance (see firebaseApp).
export const getDatabaseOrThrow = (pathKey?: string) => {
  if (!database) {
    throw new Error('[FIREBASE] Database not initialized');
  }
  return pathKey ? getFirebaseDatabaseForKey(pathKey) : database;
};

export interface PointsBreakdown {
  chess: number;
  reef_run: number;
  stream: number;
  games: number;
  holdings: number;
  /** One-time bonus when the wallet is first seen via Reown / WalletConnect (see `claimWalletConnectLeaderboardBonus`). */
  wallet_connect: number;
  [key: string]: number; // extensible for future sources
}

/** Points granted once per leaderboard key on first qualifying wallet connection. */
export const WALLET_CONNECT_LEADERBOARD_BONUS = 10;

function emptyPointsBreakdown(): PointsBreakdown {
  return {
    chess: 0,
    reef_run: 0,
    stream: 0,
    games: 0,
    holdings: 0,
    wallet_connect: 0,
  };
}

/**
 * Points gate: with {@link REMILIA_LEADERBOARD_GATE} on, only wallets carrying a
 * verified RemiliaNET link can earn. Existing balances are never touched — this
 * blocks new writes, it does not subtract. Every award path funnels through here.
 *
 * This is the client half; the enforcing half is the database rule on
 * `leaderboard/$wallet` (see docs/REMILIANET_INTEGRATION.md). Client-side it
 * exists so a blocked player gets a prompt instead of a permission-denied error.
 */
export async function canEarnLeaderboardPoints(key: string, source: string): Promise<boolean> {
  if (!REMILIA_LEADERBOARD_GATE) return true;
  if (await hasVerifiedRemiliaLink(key)) return true;
  console.warn(`[LEADERBOARD] ${source} points held: ${formatAddress(key)} has no RemiliaNET link`);
  announceRemiliaGateBlock(key, source);
  return false;
}

/** RTDB `leaderboard/{key}` path segment: EVM lowercased, Solana base58 as stored. */
export function normalizeLeaderboardPathKey(addr: string): string | null {
  const t = addr.trim();
  if (!t) return null;
  if (t === '0x0000000000000000000000000000000000000000') return null;
  if (t.startsWith('0x')) return t.toLowerCase();
  // Solana base58 (length varies; avoid obvious non-address strings)
  if (/^[1-9A-HJ-NP-Za-km-z]{32,48}$/.test(t)) return t;
  return null;
}

/** Sum points and per-source breakdown across multiple RTDB rows (e.g. EVM primary + Solana linked). */
export function mergeLeaderboardEntriesForDisplay(
  entries: (LeaderboardEntry | null)[],
): LeaderboardEntry | null {
  const rows = entries.filter((e): e is LeaderboardEntry => e != null);
  if (rows.length === 0) return null;

  const mergedBreakdown = emptyPointsBreakdown();

  for (const e of rows) {
    const pb = e.points_breakdown;
    if (pb && typeof pb === 'object') {
      for (const k of Object.keys(pb)) {
        const kk = k as keyof PointsBreakdown;
        const v = pb[kk];
        if (typeof v === 'number') {
          const prev = typeof mergedBreakdown[kk] === 'number' ? mergedBreakdown[kk]! : 0;
          mergedBreakdown[kk] = prev + v;
        }
      }
    } else {
      mergedBreakdown.chess = (mergedBreakdown.chess || 0) + (e.points || 0);
    }
  }

  const totalPoints = Object.values(mergedBreakdown).reduce(
    (sum, v) => sum + (typeof v === 'number' ? v : 0),
    0,
  );

  const first = rows[0]!;
  const nftxRows = rows.map((e) => e.nftx).filter((n): n is NftxLeaderboardBadge => !!n);
  const nftx: NftxLeaderboardBadge | undefined =
    nftxRows.length > 0
      ? {
          pxlawb: Math.round(nftxRows.reduce((t, n) => t + (n.pxlawb || 0), 0) * 100) / 100,
          lp_pixels: nftxRows.reduce((t, n) => t + (n.lp_pixels || 0), 0),
          positions: nftxRows.reduce((t, n) => t + (n.positions || 0), 0),
          updated_at: nftxRows.map((n) => n.updated_at).sort().pop()!,
        }
      : undefined;
  return {
    username: first.username,
    chain_type: first.chain_type,
    wins: rows.reduce((s, e) => s + (e.wins || 0), 0),
    losses: rows.reduce((s, e) => s + (e.losses || 0), 0),
    draws: rows.reduce((s, e) => s + (e.draws || 0), 0),
    total_games: rows.reduce((s, e) => s + (e.total_games || 0), 0),
    points: totalPoints,
    points_breakdown: mergedBreakdown,
    ...(nftx ? { nftx } : {}),
    created_at: first.created_at,
    updated_at: new Date().toISOString(),
  };
}

/** Wallet's stake in the Pixelawbsters NFTX market, refreshed with holdings (nftxApi). */
export interface NftxLeaderboardBadge {
  /** PXLAWB held across the wallet group (whole-token units, 2 dp). */
  pxlawb: number;
  /** Whole pixels sitting in the group's LP positions. */
  lp_pixels: number;
  positions: number;
  updated_at: string;
}

export interface LeaderboardEntry {
  username: string; // wallet address
  chain_type: string;
  wins: number;
  losses: number;
  draws: number;
  total_games: number;
  points: number;           // ecosystem total (sum of breakdown)
  points_breakdown?: PointsBreakdown;
  nftx?: NftxLeaderboardBadge;
  created_at: string;
  updated_at: string;
}

// Format wallet address for display (e.g., "0x1234...5678")
export const formatAddress = (address: string): string => {
  if (!address || address.length < 10) return address;
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
};

/**
 * RTDB keys are case-sensitive. Legacy chess rows may live under EIP-55 checksummed paths
 * (`0x5bBA…E429`) while the app writes normalized lowercase (`0x5bba…e429`). Read both and merge
 * so profile totals match what you see if you open either path in the Firebase console.
 */
export const getUserLeaderboardEntry = async (walletAddress: string): Promise<LeaderboardEntry | null> => {
  try {
    if (!walletAddress) {
      console.error('[LEADERBOARD] No wallet address provided');
      return null;
    }

    const key = normalizeLeaderboardPathKey(walletAddress);
    if (!key) {
      return null;
    }

    const db = getDatabaseOrThrow();
    const variants: LeaderboardEntry[] = [];

    const snapLower = await get(ref(db, `leaderboard/${key}`));
    if (snapLower.exists()) {
      variants.push(snapLower.val() as LeaderboardEntry);
    }

    if (key.startsWith('0x')) {
      try {
        const checksummed = getAddress(key as `0x${string}`);
        if (checksummed !== key) {
          const snapCs = await get(ref(db, `leaderboard/${checksummed}`));
          if (snapCs.exists()) {
            variants.push(snapCs.val() as LeaderboardEntry);
          }
        }
      } catch {
        /* invalid hex */
      }
    }

    if (variants.length === 0) {
      return null;
    }

    if (variants.length === 1) {
      const e = variants[0]!;
      return { ...e, username: key };
    }

    const merged = mergeLeaderboardEntriesForDisplay(variants);
    if (!merged) {
      return null;
    }
    merged.username = key;
    return merged;
  } catch (error) {
    console.error('[LEADERBOARD] Error getting user entry:', error);
    return null;
  }
};

// Update or create a leaderboard entry
export const updateLeaderboardEntry = async (
  walletAddress: string, 
  result: 'win' | 'loss' | 'draw'
): Promise<boolean> => {
  try {
    if (!walletAddress) {
      console.error('[LEADERBOARD] No wallet address provided');
      return false;
    }

    const key = normalizeLeaderboardPathKey(walletAddress);
    if (!key) {
      console.warn('[LEADERBOARD] Skipping leaderboard update — invalid or zero address');
      return false;
    }

    if (!(await canEarnLeaderboardPoints(key, 'chess'))) return false;

    const now = new Date().toISOString();
    const database = getDatabaseOrThrow(key);
    const entryRef = ref(database, `leaderboard/${key}`);

    // Get existing entry
    const snapshot = await get(entryRef);
    const existingEntry = snapshot.exists() ? snapshot.val() as LeaderboardEntry : null;
    
    // Calculate new values
    const chessPoints = result === 'win' ? 3 : result === 'draw' ? 1 : 0;

    // Migrate existing entries: treat all legacy points as chess
    const breakdown: PointsBreakdown = existingEntry?.points_breakdown || {
      chess: existingEntry?.points || 0,
      reef_run: 0,
      stream: 0,
      games: 0,
      holdings: 0,
      wallet_connect: 0,
    };
    if (breakdown.wallet_connect === undefined) breakdown.wallet_connect = 0;
    breakdown.chess = (breakdown.chess || 0) + chessPoints;

    const totalPoints = Object.values(breakdown).reduce(
      (sum, v) => sum + (typeof v === 'number' ? v : 0),
      0,
    );

    const updatedEntry: LeaderboardEntry = {
      username: key,
      chain_type: 'sanko',
      wins: (existingEntry?.wins || 0) + (result === 'win' ? 1 : 0),
      losses: (existingEntry?.losses || 0) + (result === 'loss' ? 1 : 0),
      draws: (existingEntry?.draws || 0) + (result === 'draw' ? 1 : 0),
      total_games: (existingEntry?.total_games || 0) + 1,
      points: totalPoints,
      points_breakdown: breakdown,
      created_at: existingEntry?.created_at || now,
      updated_at: now
    };

    // Update the entry
    await set(entryRef, updatedEntry);
    
    console.log('[LEADERBOARD] Successfully updated entry for:', formatAddress(key), 'Result:', result);
    return true;
  } catch (error) {
    console.error('[LEADERBOARD] Error updating leaderboard entry:', error);
    return false;
  }
};

// Update both players' scores when a game ends
// NOTE: deliberately NO updateBothPlayersScores here. Database rules only let a
// client write its OWN wallet's entry (auth.uid === key), so each chess client
// records its own result on game end — one client can no longer write (or forge)
// its opponent's stats.

const LEADERBOARD_QUERY_CAP = 250;

/**
 * Top entries by points using a single indexed query (avoids downloading the entire `leaderboard` tree).
 * Requires `.indexOn": ["points"]` on `leaderboard` in Firebase rules (see database.rules.json).
 */
export const getTopLeaderboardEntries = async (limit: number = 20): Promise<LeaderboardEntry[]> => {
  try {
    const db = getDatabaseOrThrow();
    const leaderboardRef = ref(db, 'leaderboard');
    const capped = Math.min(Math.max(1, limit), LEADERBOARD_QUERY_CAP);
    const q = query(leaderboardRef, orderByChild('points'), limitToLast(capped));
    const snapshot = await get(q);

    if (!snapshot.exists()) {
      return [];
    }

    const entries: LeaderboardEntry[] = [];
    snapshot.forEach((childSnapshot) => {
      const entry = childSnapshot.val() as LeaderboardEntry;
      if (entry && typeof entry.points === 'number') {
        entries.push(entry);
      }
    });

    entries.sort((a, b) => {
      if (b.points !== a.points) {
        return b.points - a.points;
      }
      if (b.wins !== a.wins) {
        return b.wins - a.wins;
      }
      return a.total_games - b.total_games;
    });

    return entries.slice(0, limit);
  } catch (error: unknown) {
    console.error(
      '[LEADERBOARD] Error getting top entries (is `.indexOn: ["points"]` deployed on `leaderboard`?):',
      error,
    );
    return [];
  }
};

/**
 * Award {@link WALLET_CONNECT_LEADERBOARD_BONUS} once per normalized wallet key (EVM lowercased, Solana base58).
 * Idempotent: skips if `points_breakdown.wallet_connect` is already &gt; 0 or session lock shows a completed claim.
 */
export const claimWalletConnectLeaderboardBonus = async (
  walletAddress: string,
): Promise<{ claimed: boolean; skipped?: string }> => {
  try {
    if (!database) {
      return { claimed: false, skipped: 'no_database' };
    }
    const key = normalizeLeaderboardPathKey(walletAddress);
    if (!key) {
      return { claimed: false, skipped: 'invalid_address' };
    }

    const sessionKey = `lawb_wcb_lb_${key}`;
    if (typeof sessionStorage !== 'undefined') {
      const s = sessionStorage.getItem(sessionKey);
      if (s === 'done') {
        return { claimed: false, skipped: 'session_done' };
      }
      if (s === 'pending') {
        return { claimed: false, skipped: 'session_pending' };
      }
      sessionStorage.setItem(sessionKey, 'pending');
    }

    try {
      const existing = await getUserLeaderboardEntry(key);
      const breakdown = existing?.points_breakdown;
      const priorConnect = breakdown?.wallet_connect ?? 0;
      if (priorConnect > 0) {
        if (typeof sessionStorage !== 'undefined') {
          sessionStorage.setItem(sessionKey, 'done');
        }
        return { claimed: false, skipped: 'already_claimed' };
      }

      const ok = await addEcosystemPoints(key, 'wallet_connect', WALLET_CONNECT_LEADERBOARD_BONUS);
      if (typeof sessionStorage !== 'undefined') {
        if (ok) {
          sessionStorage.setItem(sessionKey, 'done');
        } else {
          sessionStorage.removeItem(sessionKey);
        }
      }
      return { claimed: ok, skipped: ok ? undefined : 'write_failed' };
    } catch (e) {
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.removeItem(sessionKey);
      }
      throw e;
    }
  } catch (e) {
    console.error('[LEADERBOARD] claimWalletConnectLeaderboardBonus:', e);
    return { claimed: false, skipped: 'error' };
  }
};

// Get leaderboard entry by rank (1-based)
export const getLeaderboardEntryByRank = async (rank: number): Promise<LeaderboardEntry | null> => {
  try {
    const entries = await getTopLeaderboardEntries(rank);
    return entries[rank - 1] || null;
  } catch (error) {
    console.error('[LEADERBOARD] Error getting entry by rank:', error);
    return null;
  }
};

// Rank among top LEADERBOARD_QUERY_CAP by points; null if outside that window or unranked
export const getUserRank = async (walletAddress: string): Promise<number | null> => {
  try {
    if (!walletAddress) return null;

    const key = normalizeLeaderboardPathKey(walletAddress);
    if (!key) return null;

    const entries = await getTopLeaderboardEntries(LEADERBOARD_QUERY_CAP);
    const userIndex = entries.findIndex((entry) => {
      const u = entry.username;
      if (!u) return false;
      if (u.startsWith('0x') && key.startsWith('0x')) {
        return u.toLowerCase() === key.toLowerCase();
      }
      return u === key;
    });

    return userIndex >= 0 ? userIndex + 1 : null;
  } catch (error) {
    console.error('[LEADERBOARD] Error getting user rank:', error);
    return null;
  }
};

// Add ecosystem points from any source (stream, games, holdings, etc.)
export const addEcosystemPoints = async (
  walletAddress: string,
  source: keyof PointsBreakdown,
  amount: number
): Promise<boolean> => {
  try {
    if (!walletAddress || amount <= 0) return false;

    const key = normalizeLeaderboardPathKey(walletAddress);
    if (!key) return false;

    if (!(await canEarnLeaderboardPoints(key, String(source)))) return false;

    const now = new Date().toISOString();
    const database = getDatabaseOrThrow(key);
    const entryRef = ref(database, `leaderboard/${key}`);

    const snapshot = await get(entryRef);
    const existingEntry = snapshot.exists() ? snapshot.val() as LeaderboardEntry : null;

    const breakdown: PointsBreakdown = existingEntry?.points_breakdown || {
      chess: existingEntry?.points || 0,
      reef_run: 0,
      stream: 0,
      games: 0,
      holdings: 0,
      wallet_connect: 0,
    };
    if (breakdown.wallet_connect === undefined) breakdown.wallet_connect = 0;
    breakdown[source] = (breakdown[source] || 0) + amount;

    const totalPoints = Object.values(breakdown).reduce(
      (sum, v) => sum + (typeof v === 'number' ? v : 0),
      0,
    );

    if (existingEntry) {
      await update(entryRef, {
        points: totalPoints,
        points_breakdown: breakdown,
        updated_at: now,
      });
    } else {
      await set(entryRef, {
        username: key,
        chain_type: 'base',
        wins: 0,
        losses: 0,
        draws: 0,
        total_games: 0,
        points: totalPoints,
        points_breakdown: breakdown,
        created_at: now,
        updated_at: now,
      });
    }

    console.log(`[LEADERBOARD] +${amount} ${source} points for ${formatAddress(key)} (total: ${totalPoints})`);
    return true;
  } catch (error) {
    console.error('[LEADERBOARD] Error adding ecosystem points:', error);
    return false;
  }
};

// Set holdings points to an absolute value (idempotent sync).
export const setHoldingsPoints = async (
  walletAddress: string,
  holdingsPoints: number,
  nftx?: { pxlawb: number; lpPixels: number; positions: number },
): Promise<boolean> => {
  try {
    if (!walletAddress || holdingsPoints < 0) return false;

    const key = normalizeLeaderboardPathKey(walletAddress);
    if (!key) return false;

    if (!(await canEarnLeaderboardPoints(key, 'holdings'))) return false;

    const now = new Date().toISOString();
    const dbRef = getDatabaseOrThrow(key);
    const entryRef = ref(dbRef, `leaderboard/${key}`);

    const snapshot = await get(entryRef);
    const existingEntry = snapshot.exists() ? snapshot.val() as LeaderboardEntry : null;

    const breakdown: PointsBreakdown = existingEntry?.points_breakdown || {
      chess: existingEntry?.points || 0,
      reef_run: 0,
      stream: 0,
      games: 0,
      holdings: 0,
      wallet_connect: 0,
    };
    if (breakdown.wallet_connect === undefined) breakdown.wallet_connect = 0;
    breakdown.holdings = holdingsPoints;

    const totalPoints = Object.values(breakdown).reduce(
      (sum, v) => sum + (typeof v === 'number' ? v : 0),
      0
    );

    // Badge for the leaderboard rows; only ever written alongside a holdings refresh so
    // it can't drift from the points it explains. Omitted (not cleared) when unknown.
    const nftxBadge: NftxLeaderboardBadge | undefined = nftx
      ? { pxlawb: nftx.pxlawb, lp_pixels: nftx.lpPixels, positions: nftx.positions, updated_at: now }
      : undefined;

    if (existingEntry) {
      await update(entryRef, {
        points: totalPoints,
        points_breakdown: breakdown,
        updated_at: now,
        ...(nftxBadge ? { nftx: nftxBadge } : {}),
      });
    } else {
      await set(entryRef, {
        username: key,
        chain_type: key.startsWith('0x') ? 'base' : 'solana',
        wins: 0,
        losses: 0,
        draws: 0,
        total_games: 0,
        points: totalPoints,
        points_breakdown: breakdown,
        ...(nftxBadge ? { nftx: nftxBadge } : {}),
        created_at: now,
        updated_at: now,
      });
    }

    console.log(`[LEADERBOARD] holdings points synced for ${formatAddress(key)} => ${holdingsPoints}`);
    return true;
  } catch (error) {
    console.error('[LEADERBOARD] Error setting holdings points:', error);
    return false;
  }
};

// Get a user's points breakdown
export const getUserPointsBreakdown = async (walletAddress: string): Promise<PointsBreakdown | null> => {
  try {
    const entry = await getUserLeaderboardEntry(walletAddress);
    if (!entry) return null;
    return (
      entry.points_breakdown || {
        chess: entry.points || 0,
        reef_run: 0,
        stream: 0,
        games: 0,
        holdings: 0,
        wallet_connect: 0,
      }
    );
  } catch (error) {
    console.error('[LEADERBOARD] Error getting points breakdown:', error);
    return null;
  }
};

// Reset a user's leaderboard entry (for testing/admin purposes)
export const resetUserLeaderboard = async (walletAddress: string): Promise<boolean> => {
  try {
    if (!walletAddress) return false;

    const key = normalizeLeaderboardPathKey(walletAddress);
    if (!key) return false;

    const now = new Date().toISOString();
    const database = getDatabaseOrThrow(key);
    const entryRef = ref(database, `leaderboard/${key}`);

    const resetEntry: LeaderboardEntry = {
      username: key,
      chain_type: 'sanko',
      wins: 0,
      losses: 0,
      draws: 0,
      total_games: 0,
      points: 0,
      points_breakdown: emptyPointsBreakdown(),
      created_at: now,
      updated_at: now
    };

    await set(entryRef, resetEntry);
    console.log('[LEADERBOARD] Reset leaderboard for:', formatAddress(walletAddress));
    return true;
  } catch (error) {
    console.error('[LEADERBOARD] Error resetting user leaderboard:', error);
    return false;
  }
};

/**
 * Legacy janitor, now a no-op: rules reject writes whose auth.uid doesn't match
 * the entry key, so a zero-address entry can neither be created nor deleted from
 * the client. The historical entry (if any) was removed once via the admin CLI.
 */
export const removeZeroAddressEntry = async (): Promise<boolean> => true;
