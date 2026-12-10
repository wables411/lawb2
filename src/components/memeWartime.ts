/**
 * "Wartime" for the Meme Generator: a strafing run across the window.
 * Blood splats + bullet holes (drawn procedurally, seeded so a splat redraws
 * identically every frame) and a synthesized machine gun (Web Audio, no files).
 */

export interface Splat {
  /** centre, as fractions of the surface's width / height */
  x: number;
  y: number;
  /** size: meme splats in fractions of the meme width, page splats in CSS px */
  r: number;
  seed: number;
  /** spray direction (radians); random when absent */
  dir?: number;
  /** false: no drips (it sits above the face) */
  drips?: boolean;
  /** 'spatter': blood thrown back onto the shooter (no hole); default: a bullet impact */
  kind?: 'hit' | 'spatter';
}

/** Where a portrait's face usually sits, in fractions of the meme; shots stay out of it. */
export const FACE = { cx: 0.525, cy: 0.33, rx: 0.17, ry: 0.22 };

export interface Shot {
  /** ms from the trigger pull */
  t: number;
  x: number;
  y: number;
}

export function mulberry32(a: number) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DARK = '#4a0000';
const MID = '#8a0006';
const WET = '#c0000e';

/** One bullet impact: a blood splat with spray, drips and the hole itself. */
export function drawSplat(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, seed: number, sprayDir?: number, withDrips = true, spatter = false) {
  const rand = mulberry32(seed);
  const randomDir = rand() * Math.PI * 2;
  const dir = sprayDir ?? randomDir;
  ctx.save();
  ctx.translate(x, y);

  if (spatter) {
    drawSpatter(ctx, r, dir, rand, withDrips);
    ctx.restore();
    return;
  }

  // spray flung mostly one way, a few strays all round
  ctx.fillStyle = MID;
  const drops = 16 + Math.floor(rand() * 16);
  for (let i = 0; i < drops; i++) {
    const a = dir + (rand() - 0.5) * (rand() < 0.75 ? 1.2 : Math.PI * 2);
    const d = r * (0.85 + rand() * 2.5);
    const s = Math.max(0.6, r * (0.025 + rand() * 0.1) * Math.max(0.3, 1.5 - d / (r * 3)));
    ctx.beginPath();
    ctx.ellipse(Math.cos(a) * d, Math.sin(a) * d, s * (1 + rand() * 1.8), s, a, 0, Math.PI * 2);
    ctx.fill();
  }

  // streaks
  ctx.strokeStyle = MID;
  ctx.lineCap = 'round';
  const streaks = 3 + Math.floor(rand() * 4);
  for (let i = 0; i < streaks; i++) {
    const a = dir + (rand() - 0.5) * 1;
    const d0 = r * 0.5;
    const d1 = r * (1.3 + rand() * 1.6);
    ctx.lineWidth = Math.max(1, r * (0.03 + rand() * 0.07));
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * d0, Math.sin(a) * d0);
    ctx.lineTo(Math.cos(a) * d1, Math.sin(a) * d1);
    ctx.stroke();
  }

  // main pool: a lumpy blob with spikes leaning the spray's way
  const n = 20;
  const pts: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    let k = 0.55 + rand() * 0.35;
    const toward = Math.cos(a - dir);
    if (rand() < 0.25 + 0.3 * Math.max(0, toward)) k += 0.3 + rand() * 0.7 * (1 + Math.max(0, toward));
    pts.push([Math.cos(a) * r * k, Math.sin(a) * r * k]);
  }
  const grad = ctx.createRadialGradient(-r * 0.2, -r * 0.2, r * 0.05, 0, 0, r * 1.3);
  grad.addColorStop(0, WET);
  grad.addColorStop(0.55, MID);
  grad.addColorStop(1, DARK);
  ctx.fillStyle = grad;
  ctx.beginPath();
  const mid = (i: number) => {
    const p = pts[i % n];
    const q = pts[(i + 1) % n];
    return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  };
  const m0 = mid(n - 1);
  ctx.moveTo(m0[0], m0[1]);
  for (let i = 0; i < n; i++) {
    const m = mid(i);
    ctx.quadraticCurveTo(pts[i][0], pts[i][1], m[0], m[1]);
  }
  ctx.fill();

  // drips running down
  ctx.fillStyle = MID;
  const drips = withDrips ? 1 + Math.floor(rand() * 3) : 0;
  for (let i = 0; i < drips; i++) {
    const dx = (rand() - 0.5) * r;
    const len = r * (0.7 + rand() * 2.4);
    const w = r * (0.07 + rand() * 0.09);
    ctx.beginPath();
    ctx.moveTo(dx - w / 2, 0);
    ctx.lineTo(dx - w * 0.35, len);
    ctx.lineTo(dx + w * 0.35, len);
    ctx.lineTo(dx + w / 2, 0);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(dx, len, w * 0.7, 0, Math.PI * 2);
    ctx.fill();
  }

  // the hole
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.beginPath();
  ctx.arc(0, 0, Math.max(1.6, r * 0.24), 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#0a0000';
  ctx.beginPath();
  ctx.arc(0, 0, Math.max(1, r * 0.15), 0, Math.PI * 2);
  ctx.fill();

  // wet shine
  ctx.fillStyle = 'rgba(255,255,255,0.28)';
  ctx.beginPath();
  ctx.ellipse(-r * 0.32, -r * 0.34, r * 0.13, r * 0.055, -0.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** Back-spatter: a mist of droplets, a few drops and streaks flying along `dir`. No hole, no pool. */
function drawSpatter(ctx: CanvasRenderingContext2D, r: number, dir: number, rand: () => number, withDrips: boolean) {
  ctx.fillStyle = MID;
  const mist = 30 + Math.floor(rand() * 30);
  for (let i = 0; i < mist; i++) {
    const a = dir + (rand() - 0.5) * (rand() < 0.7 ? 1.4 : Math.PI * 2);
    const d = r * Math.pow(rand(), 0.7) * 2.2;
    const s = Math.max(0.5, r * (0.02 + rand() * 0.07));
    ctx.beginPath();
    ctx.ellipse(Math.cos(a) * d, Math.sin(a) * d, s * (1 + rand() * 2), s, a, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = MID;
  ctx.lineCap = 'round';
  const streaks = 4 + Math.floor(rand() * 5);
  for (let i = 0; i < streaks; i++) {
    const a = dir + (rand() - 0.5) * 0.8;
    const d0 = r * rand() * 0.6;
    const d1 = d0 + r * (0.6 + rand() * 1.2);
    ctx.lineWidth = Math.max(1, r * (0.03 + rand() * 0.05));
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * d0, Math.sin(a) * d0);
    ctx.lineTo(Math.cos(a) * d1, Math.sin(a) * d1);
    ctx.stroke();
  }
  const drops = 2 + Math.floor(rand() * 4);
  for (let i = 0; i < drops; i++) {
    const a = dir + (rand() - 0.5) * 1.6;
    const d = r * rand() * 1.2;
    const dx = Math.cos(a) * d;
    const dy = Math.sin(a) * d;
    const s = r * (0.1 + rand() * 0.2);
    ctx.fillStyle = rand() < 0.5 ? MID : WET;
    ctx.beginPath();
    ctx.ellipse(dx, dy, s * (1 + rand() * 0.6), s, a, 0, Math.PI * 2);
    ctx.fill();
    if (withDrips && rand() < 0.55) {
      const len = r * (0.4 + rand() * 1.4);
      const w = s * 0.6;
      ctx.fillStyle = MID;
      ctx.fillRect(dx - w / 2, dy, w, len);
      ctx.beginPath();
      ctx.arc(dx, dy + len, w * 0.7, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

/**
 * Draws splats (positions and sizes in the surface's px) at 1/block resolution,
 * hard-edged, then blows them up without smoothing: chunky pixel blood.
 */
export function drawPixelSplats(ctx: CanvasRenderingContext2D, splats: Splat[], W: number, H: number, block: number) {
  if (!splats.length) return;
  const lw = Math.max(1, Math.ceil(W / block));
  const lh = Math.max(1, Math.ceil(H / block));
  const off = document.createElement('canvas');
  off.width = lw;
  off.height = lh;
  const o = off.getContext('2d');
  if (!o) return;
  for (const s of splats) drawSplat(o, s.x / block, s.y / block, s.r / block, s.seed, s.dir, s.drips !== false, s.kind === 'spatter');
  const img = o.getImageData(0, 0, lw, lh);
  const d = img.data;
  for (let i = 3; i < d.length; i += 4) d[i] = d[i] >= 90 ? 255 : 0;
  o.putImageData(img, 0, 0);
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(off, 0, 0, lw * block, lh * block);
  ctx.restore();
}

/**
 * Three bursts: a strafe across the window, a spray around it, a strafe back. The meme is
 * the shooter, so no shot lands on it: one that would lands elsewhere in the window.
 * Coordinates in the window's CSS px; `target` is the meme's box in the same px.
 */
export function planShots(W: number, H: number, target: { x: number; y: number; w: number; h: number } | null): Shot[] {
  const shots: Shot[] = [];
  const RATE = 72;
  let t = 120;
  const jitter = (v: number) => v + (Math.random() - 0.5) * Math.min(W, H) * 0.08;

  for (let i = 0; i < 13; i++, t += RATE) {
    const f = i / 12;
    shots.push({ t, x: jitter(W * (0.04 + 0.92 * f)), y: jitter(H * (0.18 + 0.22 * Math.sin(f * Math.PI * 2.2))) });
  }
  t += 300;
  let px = 0.75;
  let py = 0.7;
  for (let i = 0; i < 16; i++, t += RATE) {
    px = Math.min(0.95, Math.max(0.05, px + (Math.random() - 0.5) * 0.35));
    py = Math.min(0.95, Math.max(0.05, py + (Math.random() - 0.5) * 0.35));
    shots.push({ t, x: W * px, y: H * py });
  }
  t += 300;
  for (let i = 0; i < 15; i++, t += RATE) {
    const f = i / 14;
    shots.push({ t, x: jitter(W * (0.96 - 0.92 * f)), y: H * (0.08 + 0.86 * Math.random()) });
  }
  const M = 14;
  const inside = (x: number, y: number) =>
    !!target && x > target.x - M && x < target.x + target.w + M && y > target.y - M && y < target.y + target.h + M;
  // a shot that would land on the meme goes somewhere else in the window instead
  const off = (s: Shot): Shot => {
    if (!inside(s.x, s.y)) return s;
    for (let i = 0; i < 40; i++) {
      const x = 4 + Math.random() * (W - 8);
      const y = 4 + Math.random() * (H - 8);
      if (!inside(x, y)) return { t: s.t, x, y };
    }
    return s;
  };
  return shots.map((s) => off({ ...s, x: Math.min(W - 4, Math.max(4, s.x)), y: Math.min(H - 4, Math.max(4, s.y)) }));
}

// ---- sound ----
let audio: AudioContext | null = null;
let master: GainNode | null = null;
let noise: AudioBuffer | null = null;

/** Call from the click itself, so phones let the sound start. */
export function warAudio(): AudioContext | null {
  try {
    if (!audio) {
      const C: typeof AudioContext | undefined = window.AudioContext || (window as any).webkitAudioContext;
      if (!C) return null;
      audio = new C();
      const comp = audio.createDynamicsCompressor();
      comp.connect(audio.destination);
      master = audio.createGain();
      master.gain.value = 0.6;
      master.connect(comp);
      noise = audio.createBuffer(1, Math.floor(audio.sampleRate * 0.5), audio.sampleRate);
      const d = noise.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    // iPhone: Web Audio follows the ringer switch unless the session is 'playback' (Safari 16.4+),
    // same as Reef Run's sounds.
    try {
      const session = (navigator as unknown as { audioSession?: { type: string } }).audioSession;
      if (session) session.type = 'playback';
    } catch {
      // older browsers
    }
    if (audio.state === 'suspended') void audio.resume();
    // Silent blip inside the tap: iOS needs a sound started in the gesture, resume() alone is not enough.
    const blip = audio.createBufferSource();
    blip.buffer = audio.createBuffer(1, 1, audio.sampleRate);
    blip.connect(audio.destination);
    blip.start(0);
    return audio;
  } catch {
    return null;
  }
}

export function gunshot(ac: AudioContext) {
  if (!master || !noise) return;
  const t = ac.currentTime;

  // the crack: noise through a closing lowpass
  const src = ac.createBufferSource();
  src.buffer = noise;
  src.playbackRate.value = 0.8 + Math.random() * 0.4;
  const lp = ac.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.setValueAtTime(7000, t);
  lp.frequency.exponentialRampToValueAtTime(450, t + 0.16);
  const g = ac.createGain();
  g.gain.setValueAtTime(1, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
  src.connect(lp).connect(g).connect(master);
  src.start(t, Math.random() * 0.2);
  src.stop(t + 0.25);

  // the thump
  const o = ac.createOscillator();
  o.type = 'sine';
  o.frequency.setValueAtTime(170, t);
  o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
  const og = ac.createGain();
  og.gain.setValueAtTime(1, t);
  og.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
  o.connect(og).connect(master);
  o.start(t);
  o.stop(t + 0.16);

  // a spent casing now and then
  if (Math.random() < 0.3) {
    const ts = t + 0.25 + Math.random() * 0.35;
    const s = ac.createOscillator();
    s.type = 'triangle';
    s.frequency.setValueAtTime(3200 + Math.random() * 1800, ts);
    const sg = ac.createGain();
    sg.gain.setValueAtTime(0.0001, t);
    sg.gain.setValueAtTime(0.07, ts);
    sg.gain.exponentialRampToValueAtTime(0.0001, ts + 0.09);
    s.connect(sg).connect(master);
    s.start(ts);
    s.stop(ts + 0.1);
  }
}
