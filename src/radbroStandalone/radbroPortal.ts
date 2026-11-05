/**
 * Radbro.fun portal integration — postMessage only (the game runs inside their
 * sandboxed iframe; no storage or same-origin API access). Two messages matter:
 *  - `radbro:game-ready`: describes the game so the portal page frames it
 *    correctly. Posted on load and again whenever the page asks via
 *    `radbro:game-ready-request`.
 *  - `radbro:game-result`: one per finished run; drives the page's
 *    plays/clears counter and, for wallet-connected players, the portal's
 *    durable best-score save and "Best run" leaderboard.
 * Their side caps score at 999999 and accepts statuses run/clear/gameover.
 */

const GAME_SLUG = 'reef-run';

const READY_PAYLOAD = {
  type: 'radbro:game-ready',
  game: GAME_SLUG,
  title: 'Reef Run',
  objective:
    'Collect as much ocean trash as you can before your air runs out or you hit the reef.',
  hint: 'Trash is the mission — air tanks refill oxygen, peptides patch your armor.',
  controls: [
    'A/D or arrows change lanes',
    'W speeds up, S slows down',
    'C picks swimmer',
    'M toggles sound',
    'Touch: tap sides, swipe for speed',
  ],
  viewport: { width: 1280, height: 720 },
} as const;

function embedded(): boolean {
  try {
    return typeof window !== 'undefined' && window.parent !== window;
  } catch {
    return false;
  }
}

function post(message: unknown): void {
  try {
    window.parent.postMessage(message, '*');
  } catch {
    /* portal messaging is best-effort — never let it touch the game */
  }
}

/** Announce the game to the portal; re-announce whenever it asks. Returns cleanup. */
export function announceGameReady(): () => void {
  if (!embedded()) return () => {};
  post(READY_PAYLOAD);
  const onMessage = (ev: MessageEvent): void => {
    const type = (ev.data as { type?: unknown } | null)?.type;
    if (type === 'radbro:game-ready-request') post(READY_PAYLOAD);
  };
  window.addEventListener('message', onMessage);
  return () => window.removeEventListener('message', onMessage);
}

/**
 * Portal save channel — the one way to keep anything between visits (no storage in the
 * sandbox). Handled by the portal page's script, though absent from their written docs
 * as of 2026-11: the page answers `radbro:game-save-load` / `radbro:game-save-write`
 * with `radbro:game-save-response`, backed by one save per signed-in player per game
 * (payload: plain object, JSON <= 128 KB).
 */
const SAVE_KEY = 'progress';

export interface PortalSaveReply {
  ok: boolean;
  /** false = the player isn't signed in on the portal, so nothing can be kept. */
  authenticated: boolean;
  /** The server copy as the portal returned it (carries `revision` plus our payload). */
  save: unknown;
}

let saveSeq = 0;

/** One request/response round trip. Resolves null when nothing answers (not framed, old page). */
function saveRequest(
  type: 'radbro:game-save-load' | 'radbro:game-save-write',
  extra: Record<string, unknown>,
  timeoutMs: number,
): Promise<PortalSaveReply | null> {
  if (!embedded()) return Promise.resolve(null);
  saveSeq += 1;
  const requestId = `rr-${Date.now().toString(36)}-${saveSeq}`;
  return new Promise((resolve) => {
    const finish = (reply: PortalSaveReply | null): void => {
      window.clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      resolve(reply);
    };
    const onMessage = (ev: MessageEvent): void => {
      if (ev.source !== window.parent) return;
      const d = ev.data as
        | { type?: unknown; requestId?: unknown; ok?: unknown; authenticated?: unknown; save?: unknown }
        | null;
      if (!d || d.type !== 'radbro:game-save-response' || d.requestId !== requestId) return;
      finish({ ok: d.ok === true, authenticated: d.authenticated !== false, save: d.save ?? null });
    };
    const timer = window.setTimeout(() => finish(null), timeoutMs);
    window.addEventListener('message', onMessage);
    post({ type, game: GAME_SLUG, key: SAVE_KEY, requestId, ...extra });
  });
}

export function loadPortalSave(): Promise<PortalSaveReply | null> {
  return saveRequest('radbro:game-save-load', {}, 8000);
}

export function writePortalSave(
  payload: Record<string, unknown>,
  revision?: number,
): Promise<PortalSaveReply | null> {
  return saveRequest(
    'radbro:game-save-write',
    { payload, ...(revision !== undefined ? { revision } : {}) },
    12000,
  );
}

/** True when framed by a parent page (the portal). */
export function isEmbedded(): boolean {
  return embedded();
}

/** Report a finished run. Endless runner: every run ends in `gameover`; score = survival seconds. */
export function reportRunResult(survivalSec: number): void {
  if (!embedded()) return;
  post({
    type: 'radbro:game-result',
    game: GAME_SLUG,
    status: 'gameover',
    score: Math.max(0, Math.min(999999, Math.round(survivalSec))),
  });
}
