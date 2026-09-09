/**
 * RemiliaNET public profile reads (no token, no registration).
 *
 * GET /api/v1/users/{handle} is the one endpoint that is fully public and
 * CORS-open, so profile cards can be rendered straight from the browser.
 * Responses are cached in sessionStorage — a profile card can be mounted in
 * several places at once and none of this is worth a second round trip.
 */
import { REMILIA_API_BASE, REMILIA_ORIGIN } from './config/remiliaNet';

export interface RemiliaAchievement {
  id: number;
  title: string;
  description: string;
  /** Share of RemiliaNET users holding it (0-1) — the API's own rarity number. */
  ownershipPercentage?: number;
}

export interface RemiliaPublicProfile {
  handle: string;
  displayName: string;
  pfpUrl: string | null;
  bio: string;
  location: string;
  socialCredit: number;
  friendCount: number;
  pokes: number;
  beetles: number;
  achievementsCount: number;
  achievements: RemiliaAchievement[];
}

/** RemiliaNET handles: what the API accepts as a `{username}` path segment. */
export const REMILIA_HANDLE_RE = /^[A-Za-z0-9_.-]{1,32}$/;

export function isValidRemiliaHandle(handle: string): boolean {
  return REMILIA_HANDLE_RE.test(handle.trim());
}

/**
 * Pfp URLs come back absolute for default avatars (pfp.remilia.net) and
 * relative for NFT avatars (`/imgproxy/...`). Give both a usable src.
 */
export function remiliaImageUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  const url = raw.trim();
  if (url.startsWith('http://') || url.startsWith('https://')) return url;
  if (url.startsWith('/')) return `${REMILIA_ORIGIN}${url}`;
  return null;
}

const CACHE_TTL_MS = 10 * 60 * 1000;
const cacheKey = (handle: string) => `lawb_remilia_profile_${handle.toLowerCase()}`;
const inFlight = new Map<string, Promise<RemiliaPublicProfile | null>>();

function readCache(handle: string): RemiliaPublicProfile | null | undefined {
  try {
    const raw = sessionStorage.getItem(cacheKey(handle));
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as { at: number; profile: RemiliaPublicProfile | null };
    if (Date.now() - parsed.at > CACHE_TTL_MS) return undefined;
    return parsed.profile;
  } catch {
    return undefined;
  }
}

function writeCache(handle: string, profile: RemiliaPublicProfile | null): void {
  try {
    sessionStorage.setItem(cacheKey(handle), JSON.stringify({ at: Date.now(), profile }));
  } catch {
    /* private mode / quota — the in-flight map still dedupes this session */
  }
}

function parseProfile(handle: string, payload: any): RemiliaPublicProfile | null {
  const user = payload?.user;
  if (!user || typeof user !== 'object') return null;
  const achievements: RemiliaAchievement[] = Array.isArray(user.allAchievements)
    ? user.allAchievements
        .filter((a: any) => a && typeof a.title === 'string')
        .map((a: any) => ({
          id: Number(a.id) || 0,
          title: String(a.title),
          description: typeof a.description === 'string' ? a.description : '',
          ownershipPercentage:
            typeof a.ownershipPercentage === 'number' ? a.ownershipPercentage : undefined,
        }))
    : [];

  return {
    handle: typeof user.username === 'string' ? user.username : handle,
    displayName:
      typeof user.displayName === 'string' && user.displayName.trim()
        ? user.displayName
        : typeof user.username === 'string'
          ? user.username
          : handle,
    pfpUrl: remiliaImageUrl(user.pfpUrl),
    bio: typeof user.bio === 'string' ? user.bio : '',
    location: typeof user.location === 'string' ? user.location : '',
    socialCredit: typeof user.socialCredit === 'number' ? user.socialCredit : 0,
    friendCount: typeof user.friendCount === 'number' ? user.friendCount : 0,
    pokes: typeof user.pokes === 'number' ? user.pokes : 0,
    beetles: typeof user.beetles === 'number' ? user.beetles : 0,
    achievementsCount:
      typeof user.achievementsCount === 'number' ? user.achievementsCount : achievements.length,
    achievements,
  };
}

/** Public profile for a handle, or null when it does not exist / the API is unreachable. */
export async function fetchRemiliaPublicProfile(
  rawHandle: string,
): Promise<RemiliaPublicProfile | null> {
  const handle = rawHandle.trim();
  if (!isValidRemiliaHandle(handle)) return null;

  const cached = readCache(handle);
  if (cached !== undefined) return cached;

  const pending = inFlight.get(handle.toLowerCase());
  if (pending) return pending;

  const task = (async () => {
    try {
      const res = await fetch(`${REMILIA_API_BASE}/users/${encodeURIComponent(handle)}`, {
        headers: { Accept: 'application/json' },
      });
      if (res.status === 404) {
        writeCache(handle, null);
        return null;
      }
      if (!res.ok) return null; // transient — do not cache a server hiccup as "no such user"
      const profile = parseProfile(handle, await res.json());
      writeCache(handle, profile);
      return profile;
    } catch {
      return null;
    } finally {
      inFlight.delete(handle.toLowerCase());
    }
  })();

  inFlight.set(handle.toLowerCase(), task);
  return task;
}
