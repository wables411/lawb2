/**
 * Saved progress for the standalone build: lifetime haul + best dive.
 *
 * Same shape as lawb.xyz's `profiles/<wallet>/reef_run_stats` (ReefRunProfileStats), so
 * the satchel reads identically on both. Where it lives depends on where the game runs:
 *  - framed by the portal, player signed in  -> the portal save channel (radbroPortal.ts)
 *  - framed, player signed out               -> this session only (sandbox has no storage)
 *  - opened directly (not framed)            -> localStorage, best-effort
 *
 * Runs that haven't reached a store yet stay in `pending` and ride along with the next
 * successful sync, so signing in mid-session keeps what was hauled before.
 */

import type { ReefRunProfileStats } from '../firebaseProfiles';
import { isEmbedded, loadPortalSave, writePortalSave } from './radbroPortal';

export type ReefProgress = ReefRunProfileStats;

export interface RunHaul {
  characterId: string;
  survivalSec: number;
  coins: number;
  trash: number;
  cheese: number;
  peptides: number;
  trashByKind?: Partial<Record<string, number>>;
}

/**
 * Where progress is being kept right now:
 *  local      — localStorage (or nowhere, if the browser blocks it)
 *  portal     — the signed-in player's portal save
 *  signed-out — framed by the portal but the player isn't signed in
 *  blocked    — the portal holds a save we can't read; never overwrite it
 */
export type ProgressSync = 'local' | 'portal' | 'signed-out' | 'blocked';

const SAVE_VERSION = 1;
const LOCAL_KEY = 'radbroReefRunProgress';
/** Pre-progress builds kept only the best dive, under this key. */
const LEGACY_BEST_KEY = 'radbroReefRunBest';

const count = (v: unknown): number => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

function countMap(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!v || typeof v !== 'object') return out;
  for (const [k, n] of Object.entries(v as Record<string, unknown>)) {
    if (count(n) > 0) out[k] = count(n);
  }
  return out;
}

/** Coerce whatever came back from a store into a well-formed stats object. */
function sanitize(raw: unknown): ReefProgress {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const byKind = countMap(r.trash_by_kind);
  return {
    cheese_collected: count(r.cheese_collected),
    peptides_collected: count(r.peptides_collected),
    coins_collected: count(r.coins_collected),
    trash_collected: count(r.trash_collected),
    best_trash_run: count(r.best_trash_run),
    ...(Object.keys(byKind).length ? { trash_by_kind: byKind } : {}),
    longest_run_seconds: count(r.longest_run_seconds),
    character_runs: countMap(r.character_runs),
    favored_character: typeof r.favored_character === 'string' ? r.favored_character : null,
  };
}

/** Fold one finished run into the totals — mirrors firebaseProfiles.updateReefRunStats. */
export function mergeRun(current: ReefProgress | null, run: RunHaul): ReefProgress {
  const cur = current ?? sanitize(null);
  const characterRuns = { ...cur.character_runs };
  characterRuns[run.characterId] = (characterRuns[run.characterId] || 0) + 1;
  let favored: string | null = cur.favored_character || null;
  let favoredCount = favored ? characterRuns[favored] || 0 : -1;
  for (const [cid, n] of Object.entries(characterRuns)) {
    if (n > favoredCount) {
      favored = cid;
      favoredCount = n;
    }
  }
  const trashThisRun = count(run.trash);
  const trashByKind = { ...(cur.trash_by_kind ?? {}) };
  for (const [variant, n] of Object.entries(run.trashByKind ?? {})) {
    if (count(n) > 0) trashByKind[variant] = (trashByKind[variant] ?? 0) + count(n);
  }
  return {
    cheese_collected: cur.cheese_collected + count(run.cheese),
    peptides_collected: cur.peptides_collected + count(run.peptides),
    coins_collected: cur.coins_collected + count(run.coins),
    trash_collected: (cur.trash_collected ?? 0) + trashThisRun,
    best_trash_run: Math.max(cur.best_trash_run ?? 0, trashThisRun),
    ...(Object.keys(trashByKind).length ? { trash_by_kind: trashByKind } : {}),
    longest_run_seconds: Math.max(cur.longest_run_seconds, count(run.survivalSec)),
    character_runs: characterRuns,
    favored_character: favored,
  };
}

const isOurs = (v: unknown): v is { v: number; stats: unknown } =>
  !!v && typeof v === 'object' && (v as { v?: unknown }).v === SAVE_VERSION && 'stats' in v;

/**
 * Pull our stats out of the portal's save record. null = empty slot (safe to write);
 * undefined = the slot holds something that isn't ours, so leave it alone.
 * The record's field names aren't documented, so look one level deep rather than
 * trusting a single name.
 */
function statsFromSave(save: unknown): ReefProgress | null | undefined {
  if (save == null) return null;
  if (typeof save !== 'object') return undefined;
  const fields = Object.values(save as Record<string, unknown>);
  for (const candidate of [save, ...fields]) {
    if (isOurs(candidate)) return sanitize(candidate.stats);
  }
  return fields.some((f) => f && typeof f === 'object') ? undefined : null;
}

function revisionOf(save: unknown): number | undefined {
  const rev = (save as { revision?: unknown } | null)?.revision;
  return typeof rev === 'number' && Number.isInteger(rev) && rev >= 0 ? rev : undefined;
}

function readLocal(): ReefProgress | null {
  try {
    const raw = window.localStorage.getItem(LOCAL_KEY);
    if (raw) return sanitize(JSON.parse(raw));
    const legacyBest = count(window.localStorage.getItem(LEGACY_BEST_KEY));
    return legacyBest > 0 ? { ...sanitize(null), longest_run_seconds: legacyBest } : null;
  } catch {
    return null;
  }
}

function writeLocal(stats: ReefProgress): void {
  try {
    window.localStorage.setItem(LOCAL_KEY, JSON.stringify(stats));
  } catch {
    /* sandboxed iframe without storage — nothing to keep it in */
  }
}

export interface ProgressStore {
  /** Totals including runs that haven't reached a store yet. */
  current(): ReefProgress | null;
  sync(): ProgressSync;
  /** Initial read. Safe to call once on mount. */
  load(): Promise<void>;
  /** Record a finished run and try to persist it. */
  addRun(run: RunHaul): Promise<void>;
}

export function createProgressStore(onChange: () => void): ProgressStore {
  let base: ReefProgress | null = null;
  let pending: RunHaul[] = [];
  let mode: ProgressSync = 'local';
  let revision: number | undefined;
  /** Serializes store traffic so two fast game-overs can't interleave a load and a write. */
  let queue: Promise<void> = Promise.resolve();

  const current = (): ReefProgress | null => (pending.length ? pending.reduce(mergeRun, base) : base);

  const pullPortal = async (): Promise<void> => {
    const reply = await loadPortalSave();
    if (!reply) {
      mode = 'local';
      return;
    }
    if (!reply.authenticated) {
      mode = 'signed-out';
      return;
    }
    if (!reply.ok) return;
    const stats = statsFromSave(reply.save);
    if (stats === undefined) {
      mode = 'blocked';
      return;
    }
    base = stats;
    revision = revisionOf(reply.save);
    mode = 'portal';
  };

  /** Returns true when everything in `pending` at call time landed on the portal. */
  const pushPortal = async (): Promise<boolean> => {
    const sent = pending.length;
    const target = current();
    if (!target) return true;
    const reply = await writePortalSave({ v: SAVE_VERSION, stats: target }, revision);
    if (!reply) return false;
    if (!reply.authenticated) {
      mode = 'signed-out';
      return false;
    }
    if (!reply.ok) return false;
    base = target;
    pending = pending.slice(sent);
    revision = revisionOf(reply.save) ?? revision;
    return true;
  };

  const persist = async (): Promise<void> => {
    if (!isEmbedded()) {
      base = current();
      pending = [];
      if (base) writeLocal(base);
      return;
    }
    // Not on the portal store yet (first load failed, or the player has since signed in).
    if (mode !== 'portal') await pullPortal();
    if (mode !== 'portal') return;
    if (await pushPortal()) return;
    // Rejected while signed in: most likely another tab saved first. Rebase and retry once.
    if (mode !== 'portal') return;
    await pullPortal();
    if (mode === 'portal') await pushPortal();
  };

  const enqueue = (job: () => Promise<void>): Promise<void> => {
    queue = queue.then(job).catch(() => {}).then(onChange);
    return queue;
  };

  return {
    current,
    sync: () => mode,
    load: () =>
      enqueue(async () => {
        if (isEmbedded()) await pullPortal();
        else base = readLocal();
      }),
    addRun: (run) => {
      pending.push(run);
      onChange();
      return enqueue(persist);
    },
  };
}
