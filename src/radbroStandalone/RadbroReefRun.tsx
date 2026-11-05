import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArcadeThreeBackground, type ArcadePlayInputHandle } from '../pages/ArcadeThreeBackground';
import { ARCADE_CHARACTERS, type ArcadeCharacterId } from '../pages/arcade/arcadeAssetConfig';
import type { ReefRunHudPayload } from '../pages/arcade/arcadeDifficulty';
import type { ArcadeRunHudState, RunEndReason } from '../pages/arcade/arcadePickupKinds';
import type { ArcadeBootProgress, ArcadeGameScreen } from '../pages/arcade/ArcadeSceneController';
import { reefSfx } from '../pages/arcade/arcadeSounds';
import { CHARACTER_STATS, starsRow } from '../pages/arcade/arcadeCharacterStats';
import { TRASH_VARIANTS } from '../pages/arcade/arcadeTrashVariants';
import { announceGameReady, reportRunResult } from './radbroPortal';
import { createProgressStore, type ProgressSync, type ReefProgress } from './radbroProgress';
import {
  loadReefLang,
  saveReefLang,
  REEF_STRINGS,
  SATCHEL_ITEM_NAMES,
  type ReefLang,
  type ReefStrings,
} from '../pages/arcade/reefLang';
import '../pages/reefArcadeMenu.css';
import './radbroStandalone.css';

/**
 * RADBRO REEF RUN — the standalone radbro.fun build.
 *
 * Same Three.js engine as lawb.xyz/arcade, but: radbro-only roster, no wallet, no Firebase,
 * no router — best dive and lifetime haul are kept through the portal's save channel (see
 * radbroProgress.ts; the portal serves this inside a sandboxed iframe with no storage of its
 * own). Everything ships in one ZIP with relative paths, so it runs from any static path.
 */

/** Full trio — radbro leads the bill on radbro.fun, but everyone's playable. */
const SWIMMERS: { id: ArcadeCharacterId; name: string; color: string }[] = [
  { id: 'radbro', name: 'RADBRO', color: '#e8a0bf' },
  { id: 'clawb', name: 'CLAWB', color: '#ff6b35' },
  { id: 'milady', name: 'MILADY', color: '#9eddcf' },
];

/** Satchel item strips ship beside index.html (see build-radbro-zip.mjs) — relative, like every asset. */
const SATCHEL_STRIP_BASE = 'satchel';

function runEndSummary(reason: RunEndReason, t: ReefStrings): string {
  switch (reason) {
    case 'oxygen':
      return t.reasonOxygen;
    case 'crush':
      return t.reasonCrush;
    case 'wrecked':
      return t.reasonWrecked;
    default:
      return t.swimAgain;
  }
}

/** Menu click blip — the menus were silent before. Also nudges the mobile audio unlock. */
function uiClick(): void {
  reefSfx.resume();
  reefSfx.play('ui');
}

function prefersTouchInput(): boolean {
  if (typeof window === 'undefined') return false;
  const narrow = Math.min(window.innerWidth, window.innerHeight) <= 900;
  const touchCapable =
    window.matchMedia?.('(pointer: coarse)').matches ||
    window.matchMedia?.('(hover: none)').matches ||
    navigator.maxTouchPoints > 0;
  return Boolean(narrow || touchCapable);
}

type Panel = 'menu' | 'brief' | 'howto' | 'satchel' | null;

export default function RadbroReefRun() {
  const [sceneReady, setSceneReady] = useState(false);
  const [bootProgress, setBootProgress] = useState<ArcadeBootProgress>({
    loaded: 0,
    total: 3,
    label: 'Waking the reef',
  });
  const [bootError, setBootError] = useState<string | null>(null);
  const [gameScreen, setGameScreen] = useState<ArcadeGameScreen>('menu');
  const [panel, setPanel] = useState<Panel>('menu');
  const [runHud, setRunHud] = useState<ReefRunHudPayload | null>(null);
  const [runStatsHud, setRunStatsHud] = useState<ArcadeRunHudState | null>(null);
  const [lastRunEndReason, setLastRunEndReason] = useState<RunEndReason | null>(null);
  const [lastSurvival, setLastSurvival] = useState(0);
  const [progress, setProgress] = useState<ReefProgress | null>(null);
  const [progressSync, setProgressSync] = useState<ProgressSync>('local');
  const progressStore = useRef<ReturnType<typeof createProgressStore> | null>(null);
  if (!progressStore.current) {
    progressStore.current = createProgressStore(() => {
      setProgress(progressStore.current?.current() ?? null);
      setProgressSync(progressStore.current?.sync() ?? 'local');
    });
  }
  const best = progress?.longest_run_seconds ?? 0;
  /** Satchel dive log: which item's field notes are open (hover or tap). */
  const [logFocus, setLogFocus] = useState<string | null>(null);
  const [swimmerId, setSwimmerId] = useState<ArcadeCharacterId>('radbro');
  const swimmerRef = useRef<ArcadeCharacterId>(swimmerId);
  swimmerRef.current = swimmerId;
  const [sfxMuted, setSfxMuted] = useState<boolean>(() => reefSfx.isMuted());
  const toggleSfx = useCallback(() => {
    setSfxMuted((prev) => {
      reefSfx.setMuted(!prev);
      // Unmuting should confirm itself audibly.
      if (prev) {
        reefSfx.resume();
        reefSfx.play('ui');
      }
      return !prev;
    });
  }, []);
  const [lang, setLang] = useState<ReefLang>(() => loadReefLang());
  const toggleLang = useCallback(() => {
    setLang((prev) => {
      const next: ReefLang = prev === 'en' ? 'zh' : 'en';
      saveReefLang(next);
      return next;
    });
  }, []);
  const t = REEF_STRINGS[lang];
  const [briefSeen, setBriefSeen] = useState(false);
  const [touchUi] = useState<boolean>(prefersTouchInput);
  const [tapFlash, setTapFlash] = useState<-1 | 0 | 1>(0);
  const [throttleMode, setThrottleMode] = useState<-1 | 0 | 1>(0);

  const inputRef = useRef<ArcadePlayInputHandle | null>(null);
  const gestureRef = useRef<{ pointerId: number; startY: number } | null>(null);
  const tapFlashTimer = useRef<number | null>(null);

  const launchRun = useCallback(() => {
    setLastRunEndReason(null);
    setRunStatsHud(null);
    setRunHud(null);
    setThrottleMode(0);
    inputRef.current?.clearVirtualThrottle();
    setPanel(null);
    setGameScreen('play');
  }, []);

  const beginRun = useCallback(() => {
    if (!sceneReady) return;
    uiClick();
    if (!briefSeen) {
      setPanel('brief');
      return;
    }
    launchRun();
  }, [sceneReady, briefSeen, launchRun]);

  const diveFromBrief = useCallback(() => {
    uiClick();
    setBriefSeen(true);
    launchRun();
  }, [launchRun]);

  // Tell the radbro.fun portal page who we are (framed inside their iframe).
  useEffect(() => announceGameReady(), []);

  // Saved progress: one read on mount; every game over folds the run in and syncs.
  useEffect(() => {
    void progressStore.current?.load();
  }, []);

  const goMenu = useCallback(() => {
    setGameScreen('menu');
    setPanel('menu');
  }, []);

  const openSelect = useCallback(() => {
    if (!sceneReady) return;
    uiClick();
    setPanel(null);
    setGameScreen('select');
  }, [sceneReady]);

  const cycleSwimmer = useCallback((delta: -1 | 1) => {
    setSwimmerId((prev) => {
      const i = SWIMMERS.findIndex((c) => c.id === prev);
      return SWIMMERS[(i + delta + SWIMMERS.length) % SWIMMERS.length]!.id;
    });
  }, []);

  const onGameOver = useCallback(
    (survivalSec: number, reason: RunEndReason, finalHud?: ArcadeRunHudState) => {
      reportRunResult(survivalSec);
      setLastSurvival(survivalSec);
      setLastRunEndReason(reason);
      if (finalHud) setRunStatsHud(finalHud);
      void progressStore.current?.addRun({
        characterId: swimmerRef.current,
        survivalSec,
        coins: finalHud?.coins ?? 0,
        trash: finalHud?.trash ?? 0,
        cheese: finalHud?.cheeseCollected ?? 0,
        peptides: finalHud?.peptidesCollected ?? 0,
        trashByKind: finalHud?.trashByKind,
      });
      setGameScreen('gameover');
    },
    [],
  );

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const k = ev.key.toLowerCase();
      if (k === 'm') {
        ev.preventDefault();
        toggleSfx();
        return;
      }
      if (panel === 'brief') {
        if (ev.key === 'Enter' || ev.key === ' ' || k === '1') {
          ev.preventDefault();
          diveFromBrief();
        } else if (ev.key === 'Escape') {
          ev.preventDefault();
          goMenu();
        }
        return;
      }
      if (panel === 'howto' || panel === 'satchel') {
        if (ev.key === 'Enter' || ev.key === ' ' || ev.key === 'Escape') {
          ev.preventDefault();
          setPanel(gameScreen === 'gameover' ? null : 'menu');
        }
        return;
      }
      if (gameScreen === 'select') {
        if (ev.key === 'ArrowLeft' || k === 'a') {
          ev.preventDefault();
          cycleSwimmer(-1);
        } else if (ev.key === 'ArrowRight' || k === 'd') {
          ev.preventDefault();
          cycleSwimmer(1);
        } else if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          beginRun();
        } else if (ev.key === 'Backspace' || ev.key === 'Escape') {
          ev.preventDefault();
          goMenu();
        }
        return;
      }
      if (panel === 'menu' || gameScreen === 'gameover') {
        if (ev.key === 'Enter' || ev.key === ' ' || k === '1') {
          ev.preventDefault();
          beginRun();
        } else if (k === 'c' || k === '2') {
          ev.preventDefault();
          openSelect();
        } else if (k === 'h' || k === '3') {
          ev.preventDefault();
          setPanel('howto');
        } else if (k === 's' || k === '4') {
          ev.preventDefault();
          setPanel('satchel');
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [panel, gameScreen, beginRun, diveFromBrief, toggleSfx, goMenu, openSelect, cycleSwimmer]);

  const onTouchDown = useCallback(
    (ev: React.PointerEvent<HTMLDivElement>) => {
      if (!touchUi || gameScreen !== 'play' || ev.pointerType === 'mouse') return;
      ev.preventDefault();
      ev.currentTarget.setPointerCapture?.(ev.pointerId);
      gestureRef.current = { pointerId: ev.pointerId, startY: ev.clientY };
      const dir: -1 | 1 = ev.clientX < window.innerWidth * 0.5 ? -1 : 1;
      inputRef.current?.nudgeLane(dir);
      setTapFlash(dir);
      if (tapFlashTimer.current !== null) window.clearTimeout(tapFlashTimer.current);
      tapFlashTimer.current = window.setTimeout(() => setTapFlash(0), 190);
      setThrottleMode(0);
    },
    [touchUi, gameScreen],
  );

  const onTouchMove = useCallback((ev: React.PointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (!g || g.pointerId !== ev.pointerId) return;
    ev.preventDefault();
    const dy = ev.clientY - g.startY;
    const mode: -1 | 0 | 1 = dy <= -28 ? 1 : dy >= 28 ? -1 : 0;
    setThrottleMode((prev) => {
      if (prev !== mode) {
        inputRef.current?.setVirtualThrottle({ forward: mode > 0, backward: mode < 0 });
      }
      return mode;
    });
  }, []);

  const onTouchEnd = useCallback((ev: React.PointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (!g || g.pointerId !== ev.pointerId) return;
    ev.preventDefault();
    gestureRef.current = null;
    setThrottleMode(0);
    inputRef.current?.clearVirtualThrottle();
  }, []);

  const bootPct = Math.min(100, Math.round((100 * bootProgress.loaded) / Math.max(1, bootProgress.total)));

  return (
    <div
      className={`ra-root rr-standalone rr-screen-${gameScreen}`}
      role="application"
      aria-label="Radbro Reef Run"
    >
      <ArcadeThreeBackground
        ref={inputRef}
        phase="menu"
        gameScreen={gameScreen}
        selectedCharacterId={swimmerId}
        characters={ARCADE_CHARACTERS}
        onPickCharacter={setSwimmerId}
        onGameOver={onGameOver}
        onRunDifficulty={setRunHud}
        onRunHud={setRunStatsHud}
        onEngineReady={() => setSceneReady(true)}
        onBootProgress={setBootProgress}
        onBootError={(err) => setBootError(err instanceof Error ? err.message : String(err))}
      />

      {!sceneReady && (
        <div className="rr-boot" aria-live="polite">
          <p className="rr-boot-title">RADBRO REEF RUN</p>
          <div className="rr-boot-bar">
            <div className="rr-boot-fill" style={{ width: `${bootPct}%` }} />
          </div>
          <p className="rr-boot-label">{bootProgress.label}…</p>
        </div>
      )}
      {bootError && (
        <div className="ra-gameover-layer">
          <div className="ra-gameover-panel">
            <h2 className="ra-gameover-title">{t.loadFailed}</h2>
            <p className="ra-gameover-sub">{bootError}</p>
            <div className="ra-gameover-actions">
              <button type="button" className="ra-btn" onClick={() => window.location.reload()}>
                {t.reload}
              </button>
            </div>
          </div>
        </div>
      )}

      {sceneReady && panel === 'menu' && gameScreen === 'menu' && (
        <div className="rr-menu-layer">
          <div className="rr-menu-panel">
            <p className="rr-menu-kicker">{t.presents}</p>
            <h1 className="rr-menu-title">RADBRO REEF RUN</h1>
            <p className="rr-menu-sub">{t.menuTagline}</p>
            {best > 0 && <p className="rr-menu-best">{t.bestDive} · {best}s</p>}
            <div className="ra-gameover-actions">
              <button type="button" className="ra-btn" onClick={beginRun} disabled={!sceneReady}>
                ▶ {t.startRun}
              </button>
              <button type="button" className="ra-btn ra-btn-secondary" onClick={openSelect} disabled={!sceneReady}>
                {t.swimmer} · {SWIMMERS.find((c) => c.id === swimmerId)?.name ?? 'RADBRO'}
              </button>
              <button
                type="button"
                className="ra-btn ra-btn-secondary"
                onClick={() => {
                  uiClick();
                  setPanel('satchel');
                }}
              >
                {t.deviceSatchel}
              </button>
              <button
                type="button"
                className="ra-btn ra-btn-secondary"
                onClick={() => {
                  uiClick();
                  setPanel('howto');
                }}
              >
                {t.howTo}
              </button>
            </div>
            <p className="ra-brief-hint">{t.saMenuHint}</p>
          </div>
        </div>
      )}

      {sceneReady && (
        <>
          <button
            type="button"
            className="rr-sound-btn"
            onClick={toggleSfx}
            aria-label={sfxMuted ? 'Unmute sound' : 'Mute sound'}
            title="Sound (M)"
          >
            {sfxMuted ? '🔇' : '🔊'}
          </button>
          <button
            type="button"
            className="rr-sound-btn rr-lang-btn"
            onClick={toggleLang}
            aria-label="Switch language"
            title="EN / 中文"
          >
            {lang === 'en' ? '中' : 'EN'}
          </button>
        </>
      )}

      {sceneReady && gameScreen === 'select' && panel === null && (
        <div className="ra-select-layer">
          <div className="ra-select-panel">
            <h2 className="ra-select-title">{t.selectTitle}</h2>
            <p className="ra-select-hint">{t.selectHint}</p>
            <div className="ra-stat-block rr-select-stats">
              {(() => {
                const s = CHARACTER_STATS[swimmerId];
                return (
                  <>
                    <div>{starsRow('Speed', s.speed)}</div>
                    {swimmerId === 'clawb' ? (
                      <div>Breath (O₂) ★★★★★ — lawbster lungs (unlimited underwater)</div>
                    ) : (
                      <div>{starsRow('Breath (O₂)', s.oxygen)}</div>
                    )}
                    <div>{starsRow('Armor', s.armor)}</div>
                    <p className="rr-select-note">
                      {swimmerId === 'clawb' ? (
                        <>
                          Clawb does not use the O₂ meter — dodge coral and protect armor. Milady &amp; Radbro rely on
                          timed O₂ tanks (tighter spacing at depth) plus bonus pickups.
                        </>
                      ) : (
                        <>
                          O₂ tanks spawn on a timer (spacing widens as depth increases) and randomly from the pickup
                          table — collect them to keep swimming.
                        </>
                      )}
                    </p>
                  </>
                );
              })()}
            </div>
            <div className="ra-select-chips">
              {SWIMMERS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className={`ra-chip ${swimmerId === c.id ? 'ra-chip-active' : ''}`}
                  onClick={() => {
                    uiClick();
                    setSwimmerId(c.id);
                  }}
                >
                  <span className="ra-chip-dot" style={{ background: c.color }} aria-hidden />
                  {c.name}
                </button>
              ))}
            </div>
            <div className="ra-select-actions">
              <button type="button" className="ra-btn" onClick={beginRun}>
                {t.confirm}
              </button>
              <button
                type="button"
                className="ra-btn ra-btn-secondary"
                onClick={() => {
                  uiClick();
                  goMenu();
                }}
              >
                {t.back}
              </button>
            </div>
          </div>
        </div>
      )}

      {panel === 'satchel' && (
        <div className="ra-gameover-layer" role="dialog" aria-label={t.deviceSatchel}>
          <div className="ra-panel rw-console-page rr-satchel-panel">
            <h2>
              {t.deviceSatchel}
              {lang === 'en' && <span className="rw-zh"> · 潜水背包</span>}
            </h2>
            {(() => {
              const names = SATCHEL_ITEM_NAMES[lang];
              const byKind = progress?.trash_by_kind ?? {};
              const supplies: { key: string; latin?: string; strip: string; count: number }[] = [
                { key: 'trash', strip: `${SATCHEL_STRIP_BASE}/strip_trash.webp`, count: progress?.trash_collected ?? 0 },
                { key: 'coin', strip: `${SATCHEL_STRIP_BASE}/strip_coin.webp`, count: progress?.coins_collected ?? 0 },
                { key: 'cheese', strip: `${SATCHEL_STRIP_BASE}/strip_cheese.webp`, count: progress?.cheese_collected ?? 0 },
                { key: 'peptides', strip: `${SATCHEL_STRIP_BASE}/strip_peptides.webp`, count: progress?.peptides_collected ?? 0 },
              ];
              const specimens = TRASH_VARIANTS.map((v) => ({
                key: v.id,
                latin: v.latin,
                strip: `${SATCHEL_STRIP_BASE}/strip_trash_${v.id}.webp`,
                count: byKind[v.id] ?? 0,
              }));
              const hauled = [...supplies, ...specimens].some((e) => e.count > 0);
              const focused = [...supplies, ...specimens].find((e) => e.key === logFocus && e.count > 0) ?? null;
              const slot = (e: { key: string; strip: string; count: number }) => (
                <button
                  key={e.key}
                  type="button"
                  className={`rw-slot rw-slot-btn${logFocus === e.key ? ' rw-slot-focus' : ''}`}
                  onClick={() => {
                    uiClick();
                    setLogFocus(e.key);
                  }}
                  onMouseEnter={() => setLogFocus(e.key)}
                  aria-label={names[e.key] ?? e.key}
                >
                  <span className="rw-sprite" style={{ backgroundImage: `url(${e.strip})` }} role="img" aria-hidden />
                  <span>{e.count}</span>
                </button>
              );
              return (
                <div className="rr-satchel-body">
                  {progressSync === 'signed-out' && <p className="rw-satchel-note">{t.saSatchelSignIn}</p>}
                  {!hauled ? (
                    <div className="rw-satchel">
                      <p className="rw-satchel-note">{t.deviceSatchelEmpty}</p>
                    </div>
                  ) : (
                    <>
                      <div className="rw-satchel">{supplies.map(slot)}</div>
                      <div className="rw-log-sub">
                        {t.satchelJunkLog}
                        {lang === 'en' && <span className="rw-zh">· 垃圾图鉴</span>}
                        <span className="rw-drawer-hint">{touchUi ? t.satchelLogHintTouch : t.satchelLogHint}</span>
                      </div>
                      <div className="rw-satchel rw-junklog">
                        {specimens.map((e) =>
                          e.count > 0 ? (
                            slot(e)
                          ) : (
                            <div key={e.key} className="rw-slot rw-slot-locked" title={t.satchelUndiscovered}>
                              <span>?</span>
                            </div>
                          ),
                        )}
                      </div>
                      {focused && (
                        <div className="rw-lognote" aria-live="polite">
                          <span
                            className="rw-sprite rw-sprite-lg"
                            style={{ backgroundImage: `url(${focused.strip})` }}
                            role="img"
                            aria-label={names[focused.key] ?? focused.key}
                          />
                          <div className="rw-lognote-text">
                            <b>{names[focused.key] ?? focused.key}</b>
                            {focused.latin ? <i>{focused.latin}</i> : null}
                            <span>
                              ×{focused.count} {t.satchelHauled}
                            </span>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            })()}
            <div className="ra-gameover-actions">
              <button
                type="button"
                className="ra-btn"
                onClick={() => {
                  uiClick();
                  setPanel(gameScreen === 'gameover' ? null : 'menu');
                }}
              >
                {t.ok}
              </button>
            </div>
          </div>
        </div>
      )}

      {panel === 'brief' && (
        <div className="ra-gameover-layer" role="dialog" aria-label="Mission brief">
          <div className="ra-gameover-panel ra-brief-panel">
            <h2 className="ra-gameover-title">{t.briefTitle}</h2>
            <div className="ra-brief-body">
              <p>{t.briefP1}</p>
              <p>{t.briefP2}</p>
            </div>
            <div className="ra-gameover-actions">
              <button type="button" className="ra-btn" onClick={diveFromBrief}>
                {t.dive}
              </button>
              <button
                type="button"
                className="ra-btn ra-btn-secondary"
                onClick={() => {
                  uiClick();
                  goMenu();
                }}
              >
                {t.back}
              </button>
            </div>
            <p className="ra-brief-hint">{t.briefHint}</p>
          </div>
        </div>
      )}

      {panel === 'howto' && (
        <div className="ra-gameover-layer" role="dialog" aria-label="How to play">
          <div className="ra-gameover-panel ra-brief-panel">
            <h2 className="ra-gameover-title">{t.howtoTitle}</h2>
            <div className="ra-brief-body">
              <p>
                <strong>{t.howtoMission}</strong> — {t.howtoMissionBody}
              </p>
              <p>
                <strong>{t.howtoSteer}</strong> — {t.howtoSteerBody}
              </p>
              <p>
                <strong>{t.howtoSurvive}</strong> — {t.howtoSurviveBody}
              </p>
              <p>
                <strong>{t.howtoGrab}</strong> — {t.howtoGrabBody}
              </p>
            </div>
            <div className="ra-gameover-actions">
              <button
                type="button"
                className="ra-btn"
                onClick={() => {
                  uiClick();
                  setPanel(gameScreen === 'gameover' ? null : 'menu');
                }}
              >
                {t.ok}
              </button>
            </div>
          </div>
        </div>
      )}

      {gameScreen === 'play' && (
        <div className="ra-play-hud" aria-live="polite">
          <div className="ra-play-hud-top">
            <div className="ra-play-hud-depth-col">
              <p className="ra-play-hud-brand">RADBRO REEF RUN</p>
              {runHud && (
                <p className="rr-hud-depth">
                  {t.depth} <span className="ra-play-depth-roman">{runHud.roman}</span> ·{' '}
                  {Math.floor(runHud.survivalSec)}s · {runHud.speedMultiplier.toFixed(2)}×
                </p>
              )}
            </div>
            {runStatsHud && (
              <div className="rr-hud-stats">
                <div className="rr-hud-meter" title="Oxygen">
                  <span>O₂</span>
                  {runStatsHud.oxygenInfinite ? (
                    <span className="rr-hud-inf">{t.lawbsterLungs}</span>
                  ) : (
                    <div className="rr-hud-bar">
                      <div
                        className="rr-hud-fill rr-hud-fill-o2"
                        style={{
                          width: `${Math.min(100, (100 * runStatsHud.oxygen) / Math.max(1, runStatsHud.oxygenMax))}%`,
                        }}
                      />
                    </div>
                  )}
                </div>
                <div className="rr-hud-meter" title="Armor">
                  <span>ARM</span>
                  <div className="rr-hud-bar">
                    <div
                      className="rr-hud-fill rr-hud-fill-arm"
                      style={{
                        width: `${Math.min(100, (100 * runStatsHud.armor) / Math.max(1, runStatsHud.armorMax))}%`,
                      }}
                    />
                  </div>
                </div>
                <p className="ra-play-stat-line">
                  <span key={`c${runStatsHud.coins}`} className="ra-play-stat-chip ra-chip-pop" title="Coins">
                    {runStatsHud.coins}c
                  </span>
                  <span key={`t${runStatsHud.trash}`} className="ra-play-stat-chip ra-chip-pop" title="Trash">
                    {runStatsHud.trash}t
                  </span>
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {gameScreen === 'play' && touchUi && (
        <div
          className="ra-touch-surface"
          role="application"
          aria-label="Touch play area: tap left or right to move lanes, hold and swipe up or down to control speed"
          onPointerDown={onTouchDown}
          onPointerMove={onTouchMove}
          onPointerUp={onTouchEnd}
          onPointerCancel={onTouchEnd}
        >
          <div
            className={`ra-touch-side ra-touch-side-left${tapFlash === -1 ? ' ra-touch-side-flash' : ''}`}
            aria-hidden
          >
            {t.tapLeft}
          </div>
          <div
            className={`ra-touch-side ra-touch-side-right${tapFlash === 1 ? ' ra-touch-side-flash' : ''}`}
            aria-hidden
          >
            {t.tapRight}
          </div>
          <div className="ra-touch-throttle" aria-hidden>
            {throttleMode > 0 ? t.boost : throttleMode < 0 ? t.slow : t.cruise}
          </div>
        </div>
      )}

      {gameScreen === 'gameover' && panel === null && (
        <div className="ra-gameover-layer">
          <div className="ra-gameover-panel">
            <h2 className="ra-gameover-title">{t.gameOver}</h2>
            <p className="ra-gameover-depth">
              {Math.floor(lastSurvival)}s {t.dived}
              {best > 0 && <span className="ra-gameover-time"> · {t.best} {best}s</span>}
            </p>
            <p className="ra-gameover-sub">
              {lastRunEndReason ? runEndSummary(lastRunEndReason, t) : t.swimAgain}
            </p>
            {runStatsHud && (
              <p className="ra-gameover-sub">
                🗑 <strong>{t.thankYou.replace('{n}', String(runStatsHud.trash))}</strong>
                <br />
                <span style={{ opacity: 0.85 }}>{runStatsHud.coins} {t.coins}</span>
              </p>
            )}
            {progressSync === 'signed-out' && <p className="ra-brief-hint">{t.saSatchelSignIn}</p>}
            <div className="ra-gameover-actions">
              <button type="button" className="ra-btn" onClick={beginRun}>
                {t.retry}
              </button>
              <button
                type="button"
                className="ra-btn ra-btn-secondary"
                onClick={() => {
                  uiClick();
                  setGameScreen('menu');
                  setPanel('menu');
                }}
              >
                {t.mainMenu}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
