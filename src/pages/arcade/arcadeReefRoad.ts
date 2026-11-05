import * as THREE from 'three';
import {
  cloneCoralSceneryVariants,
  cloneSceneryPropVisual,
  type SceneryPropKind,
} from './arcadeGlbProps';
import { REEF_FLOOR_Y, createFishGeometry, createKelpTexture } from './arcadeReefScenery';

/**
 * The "sunken road" — Reef Run's play scene as ONE authored place instead of a tube with
 * props sprinkled beside it (flagged: see config/reefScene.ts).
 *
 * The swimmer follows a pale sand road along the bottom of a reef canyon. The banks rise on
 * both sides and carry the reef (rock heads with coral and seagrass at their feet, kelp
 * behind, boulders on the ridge), so nothing decorative ever stands on the road — whatever
 * is on the road is gameplay. The landmark models the game already ships are composed into
 * five set pieces along the course, placed the way such things are really placed: lions
 * keeping the road below a gate, a wreck with its cargo spilled, a colonnade lining the
 * road, a shrine and a pagoda on terraces above it.
 *
 * The course is a fixed 420-unit loop of three 140-unit segments that leapfrog past the
 * camera. Everything inside a segment is static, so a frame costs three group moves.
 *
 * The layer sits in SCENE space, like the hazards, the pickups and the swimmer. (The old
 * tube's `pathRoot` sways and bobs; anything parented there slides under the hazards.)
 *
 * PURE RENDER LAYER, same contract as arcadeReefScenery.ts: never touches gameplay,
 * collision, or the seeded gameplay RNG (layout uses its own fixed-seed generator), and
 * every model is cloned from templates the game already downloads.
 */

const FLOOR_Y = REEF_FLOOR_Y;
const TAU = Math.PI * 2;

const SEG_LEN = 140;
const SEG_COUNT = 3;
const COURSE_LEN = SEG_LEN * SEG_COUNT;
/** Chunks per segment: props are instanced per chunk so off-screen stretches cost nothing. */
const CHUNKS = 8;
const CHUNK_LEN = SEG_LEN / CHUNKS;
/** Course distance 0 sits here (just behind the camera) when a run starts. */
const START_Z = 20;
/** Fog hides everything past this; behind the camera past the other. */
const VIEW_Z_FAR = -66;
const VIEW_Z_NEAR = 16;

/** Lanes reach x = ±2.76 at the outer obstacle edge; the flat road is comfortably wider. */
const ROAD_HALF = 3.6;
const TERRAIN_HALF_W = 36;
/** How far out from the road edge a bank takes to reach its full height. */
const BANK_RUN = 11;

/** Set pieces, by course distance. Evenly spaced; the first is in view when a run starts. */
const BEAT_GATE = 62;
const BEAT_WRECK = 146;
const BEAT_COLONNADE = 230;
const BEAT_SHRINE = 314;
const BEAT_PAGODA = 398;
const BEATS = [BEAT_GATE, BEAT_WRECK, BEAT_COLONNADE, BEAT_SHRINE, BEAT_PAGODA] as const;

/** Flat terraces cut into the banks for the buildings that stand above the road. */
const GATE_PAD = { s: BEAT_GATE, x: -12, r: 8.5, h: 1.7 };
const SHRINE_PAD = { s: BEAT_SHRINE, x: 10.5, r: 6.5, h: 1.5 };
const PAGODA_PAD = { s: BEAT_PAGODA, x: 12.5, r: 7.5, h: 2.1 };
const PADS = [GATE_PAD, SHRINE_PAD, PAGODA_PAD] as const;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function smoother(x: number): number {
  const t = Math.min(1, Math.max(0, x));
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/** Shortest signed distance along the looping course. */
function courseDelta(a: number, b: number): number {
  let d = (a - b) % COURSE_LEN;
  if (d > COURSE_LEN / 2) d -= COURSE_LEN;
  if (d < -COURSE_LEN / 2) d += COURSE_LEN;
  return d;
}

/** Sine that closes over one lap for integer `k`, so the terrain has no seam. */
function lap(s: number, k: number, phase: number): number {
  return Math.sin((s / COURSE_LEN) * TAU * k + phase);
}

/** Half-width of the flat road: wanders a little, opens out where a set piece stands. */
function roadEdge(side: 1 | -1, s: number): number {
  const p = side > 0 ? 0.4 : 2.6;
  let e = ROAD_HALF + 0.3 * lap(s, 5, p) + 0.2 * lap(s, 11, p * 1.7) + 0.08 * lap(s, 23, p + 1.3);
  for (const beat of BEATS) {
    const d = courseDelta(s, beat) / 11;
    e += 1.5 * Math.exp(-d * d);
  }
  return e;
}

function bankHeight(side: 1 | -1, s: number): number {
  const p = side > 0 ? 0.9 : 3.7;
  return 5.4 + 1.3 * lap(s, 3, p) + 0.8 * lap(s, 7, p * 1.9);
}

/** Height of the ground above the road at course distance `s` (0 on the road itself). */
function groundHeight(x: number, s: number): number {
  const side: 1 | -1 = x >= 0 ? 1 : -1;
  const d = Math.abs(x) - roadEdge(side, s);
  if (d <= 0) return 0;
  const rise = smoother(d / BANK_RUN);
  // Past the crest the ground keeps climbing gently so the canyon closes instead of ending.
  const beyond = Math.max(0, d - BANK_RUN) * 0.16;
  // Lumpy reef mass on the slope; fades in from the road edge so the shoulder stays clean.
  const lump =
    (0.55 * Math.sin(x * 0.8 + 2.2 * lap(s, 9, 0.3)) * lap(s, 13, x * 0.2) +
      0.3 * lap(s, 29, x * 1.6)) *
    Math.min(1, d / 3.5);
  let h = bankHeight(side, s) * rise + beyond + lump;
  for (const pad of PADS) {
    if (pad.x > 0 !== side > 0) continue;
    const r = Math.hypot(x - pad.x, courseDelta(s, pad.s)) / pad.r;
    if (r < 1) h = THREE.MathUtils.lerp(pad.h, h, smoother(r));
  }
  return Math.max(0, h);
}

function groundY(x: number, s: number): number {
  return FLOOR_Y + groundHeight(x, s);
}

/** Fine sand grain + faint ripple bands; near-white so the terrain's vertex colors carry the hue. */
function createGroundDetailTexture(): THREE.CanvasTexture {
  const N = 256;
  const c = document.createElement('canvas');
  c.width = N;
  c.height = N;
  const g = c.getContext('2d');
  if (g) {
    const rnd = mulberry32(7);
    const img = g.createImageData(N, N);
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const u = x / N;
        const v = y / N;
        const ripple = 7 * Math.sin(TAU * (v * 9 + 0.18 * Math.sin(TAU * u * 2)));
        const grain = (rnd() - 0.5) * 34;
        const speck = rnd() < 0.012 ? -70 : 0;
        const val = Math.max(0, Math.min(255, 226 + ripple + grain + speck));
        const i = (y * N + x) * 4;
        img.data[i] = val;
        img.data[i + 1] = val;
        img.data[i + 2] = val;
        img.data[i + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

/**
 * Tileable water-caustic network (the well-known iterated-trig turbulence, evaluated once
 * on the CPU). The terrain shader samples it twice at different scales and keeps the
 * darker of the two, which is what makes the light look like it is moving on the sand.
 */
function createCausticTexture(): THREE.CanvasTexture {
  const N = 256;
  const c = document.createElement('canvas');
  c.width = N;
  c.height = N;
  const g = c.getContext('2d');
  if (g) {
    const img = g.createImageData(N, N);
    const T = 3.7;
    const inten = 0.005;
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const px = (x / N) * TAU - 250;
        const py = (y / N) * TAU - 250;
        let ix = px;
        let iy = py;
        let acc = 1;
        for (let n = 0; n < 5; n++) {
          const t = T * (1 - 3.5 / (n + 1));
          const nx = px + Math.cos(t - ix) + Math.sin(t + iy);
          const ny = py + Math.sin(t - iy) + Math.cos(t + ix);
          ix = nx;
          iy = ny;
          acc += 1 / Math.hypot(px / (Math.sin(ix + t) / inten), py / (Math.cos(iy + t) / inten));
        }
        acc /= 5;
        const val = Math.round(255 * Math.min(1, Math.pow(Math.abs(1.17 - Math.pow(acc, 1.4)), 8)));
        const i = (y * N + x) * 4;
        img.data[i] = val;
        img.data[i + 1] = val;
        img.data[i + 2] = val;
        img.data[i + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

/** Soft vertical shaft, bright at the top, feathered at the sides. */
function createRayTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 256;
  const g = c.getContext('2d');
  if (g) {
    // Fades out at BOTH ends: a shaft whose top edge is visible reads as a pane of glass.
    const v = g.createLinearGradient(0, 0, 0, 256);
    v.addColorStop(0, 'rgba(214,242,255,0)');
    v.addColorStop(0.22, 'rgba(214,242,255,0.85)');
    v.addColorStop(0.65, 'rgba(180,228,250,0.26)');
    v.addColorStop(1, 'rgba(180,228,250,0)');
    g.fillStyle = v;
    g.fillRect(0, 0, 64, 256);
    g.globalCompositeOperation = 'destination-in';
    const h = g.createLinearGradient(0, 0, 64, 0);
    h.addColorStop(0, 'rgba(0,0,0,0)');
    h.addColorStop(0.3, 'rgba(0,0,0,0.55)');
    h.addColorStop(0.5, 'rgba(0,0,0,1)');
    h.addColorStop(0.7, 'rgba(0,0,0,0.55)');
    h.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = h;
    g.fillRect(0, 0, 64, 256);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** What an InstancedMesh needs from a unit-fitted (max extent 1, centered) model clone. */
type InstSource = {
  geo: THREE.BufferGeometry;
  mat: THREE.Material | THREE.Material[];
  /** Mesh transform inside the fitted clone. */
  base: THREE.Matrix4;
  /** Height of the unit-fitted model. */
  height: number;
  /** True when the geometry is centered on its origin (fitted clones); false when its base is at y = 0. */
  centered: boolean;
  tris: number;
};

function instSourceFrom(root: THREE.Object3D | null): InstSource | null {
  if (!root) return null;
  root.updateMatrixWorld(true);
  let found: THREE.Mesh | null = null;
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!found && m.isMesh) found = m;
  });
  const mesh = found as THREE.Mesh | null;
  if (!mesh) return null;
  const box = new THREE.Box3().setFromObject(root);
  const geo = mesh.geometry;
  const tris = (geo.index ? geo.index.count : geo.getAttribute('position').count) / 3;
  return {
    geo,
    mat: mesh.material,
    base: mesh.matrixWorld.clone(),
    height: box.getSize(new THREE.Vector3()).y,
    centered: true,
    tris,
  };
}

type Placement = {
  x: number;
  /** Course distance. */
  s: number;
  extent: number;
  /** Fraction of the model's height buried in the ground. */
  sink: number;
  yaw: number;
  tilt: number;
};

type InstKind = 'rock' | 'coralA' | 'coralB' | 'seagrass' | 'boulder' | 'kelp';

type Chunk = {
  group: THREE.Group;
  /** Local z range inside the segment (near edge; far edge is near - CHUNK_LEN). */
  zNear: number;
};

type Segment = {
  group: THREE.Group;
  index: number;
  chunks: Chunk[];
};

type FishSchool = { y: number; z: number; dir: 1 | -1; speed: number; phase: number; n: number };

export class ReefRoadLayer {
  readonly group = new THREE.Group();

  private readonly segments: Segment[] = [];
  /** Distance swum along the course this run. */
  private scroll = 0;

  private readonly sources: Partial<Record<InstKind, InstSource>> = {};
  private groundTex: THREE.CanvasTexture | null = null;
  private causticTex: THREE.CanvasTexture | null = null;
  private kelpTex: THREE.CanvasTexture | null = null;
  private rayTex: THREE.CanvasTexture | null = null;
  private readonly kelpTime = { value: 0 };

  private dome: THREE.Mesh | null = null;
  private domeUniforms: { uHorizon: { value: THREE.Color } } | null = null;
  private readonly rays: THREE.Mesh[] = [];
  private fishMesh: THREE.InstancedMesh | null = null;
  private readonly schools: FishSchool[] = [];
  private readonly fishDummy = new THREE.Object3D();
  private bubbles: THREE.Points | null = null;
  private bubbleSpeeds: Float32Array | null = null;

  private readonly _camLocal = new THREE.Vector3();

  /** Everything created here (not GLB-template resources) for disposal. */
  private readonly ownedGeos: THREE.BufferGeometry[] = [];
  private readonly ownedMats: THREE.Material[] = [];

  constructor(private readonly lowPower: boolean) {
    this.buildSources();
    for (let i = 0; i < SEG_COUNT; i++) this.buildSegment(i);
    this.buildSetPieces();
    this.buildDome();
    this.buildLight();
    this.buildRays();
    this.buildFish();
    if (!lowPower) this.buildBubbles();
    this.reset();
    this.group.visible = false;
  }

  /** Put the course back at its start (called when a run begins). */
  reset(): void {
    this.scroll = 0;
    this.placeSegments();
  }

  // ───────────────────────────── build ─────────────────────────────

  private buildSources(): void {
    const rock = instSourceFrom(cloneSceneryPropVisual('reefRock', 1));
    if (rock) this.sources.rock = rock;
    const grass = instSourceFrom(cloneSceneryPropVisual('seagrass', 1));
    if (grass) this.sources.seagrass = grass;
    // Corals: the two lightest templates only — one of the shipped corals is 400k+
    // triangles, fine as a single hazard but not repeated along a whole bank.
    const corals = cloneCoralSceneryVariants(1)
      .map(instSourceFrom)
      .filter((s): s is InstSource => !!s && s.tris <= 80_000)
      .sort((a, b) => a.tris - b.tris);
    if (corals[0]) this.sources.coralA = corals[0];
    if (corals[1] && corals[1].tris <= 12_000) this.sources.coralB = corals[1];

    // Kerb stones: a cheap rounded rock, lumped by the fixed-seed generator.
    const rnd = mulberry32(31);
    const boulderGeo = new THREE.IcosahedronGeometry(0.5, 1);
    const pos = boulderGeo.getAttribute('position') as THREE.BufferAttribute;
    const seen = new Map<string, number>();
    for (let i = 0; i < pos.count; i++) {
      const key = `${pos.getX(i).toFixed(3)},${pos.getY(i).toFixed(3)},${pos.getZ(i).toFixed(3)}`;
      let k = seen.get(key);
      if (k === undefined) {
        k = 0.78 + rnd() * 0.44;
        seen.set(key, k);
      }
      pos.setXYZ(i, pos.getX(i) * k, pos.getY(i) * k * 0.8, pos.getZ(i) * k);
    }
    boulderGeo.computeVertexNormals();
    const boulderMat = new THREE.MeshStandardMaterial({ color: 0x8e9484, roughness: 0.95 });
    this.ownedGeos.push(boulderGeo);
    this.ownedMats.push(boulderMat);
    this.sources.boulder = {
      geo: boulderGeo,
      mat: boulderMat,
      base: new THREE.Matrix4(),
      height: 0.8,
      centered: true,
      tris: 80,
    };

    // Kelp: two crossed blades in one geometry, swayed in the vertex shader.
    this.kelpTex = createKelpTexture();
    const blade = new THREE.PlaneGeometry(0.55, 3.2);
    blade.translate(0, 1.6, 0);
    const cross = blade.clone().rotateY(Math.PI / 2);
    const kelpGeo = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'uv'] as const) {
      const a = blade.getAttribute(name) as THREE.BufferAttribute;
      const b = cross.getAttribute(name) as THREE.BufferAttribute;
      const merged = new Float32Array(a.array.length + b.array.length);
      merged.set(a.array as Float32Array, 0);
      merged.set(b.array as Float32Array, a.array.length);
      kelpGeo.setAttribute(name, new THREE.BufferAttribute(merged, a.itemSize));
    }
    const ia = Array.from(blade.getIndex()!.array);
    kelpGeo.setIndex([...ia, ...ia.map((i) => i + blade.getAttribute('position').count)]);
    blade.dispose();
    cross.dispose();
    const kelpMat = new THREE.MeshLambertMaterial({
      color: 0x7aa894,
      map: this.kelpTex,
      alphaTest: 0.3,
      side: THREE.DoubleSide,
    });
    const kelpTime = this.kelpTime;
    kelpMat.onBeforeCompile = (shader) => {
      shader.uniforms.uKelpTime = kelpTime;
      shader.vertexShader = `uniform float uKelpTime;\n${shader.vertexShader}`.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
          float kelpPhase = instanceMatrix[3].x * 1.7 + instanceMatrix[3].z * 0.9;
        #else
          float kelpPhase = 0.0;
        #endif
        transformed.x += sin(uKelpTime * 1.1 + kelpPhase) * 0.26 * uv.y * uv.y;`,
      );
    };
    this.ownedGeos.push(kelpGeo);
    this.ownedMats.push(kelpMat);
    this.sources.kelp = {
      geo: kelpGeo,
      mat: kelpMat,
      base: new THREE.Matrix4(),
      height: 3.2,
      centered: false,
      tris: 4,
    };
  }

  private buildSegment(index: number): void {
    const s0 = index * SEG_LEN;
    const group = new THREE.Group();
    const seg: Segment = { group, index, chunks: [] };

    group.add(this.buildTerrain(s0));

    const rnd = mulberry32(1000 + index * 97);
    const rr = (a: number, b: number): number => a + rnd() * (b - a);
    const lists: Record<InstKind, Placement[]> = {
      rock: [],
      coralA: [],
      coralB: [],
      seagrass: [],
      boulder: [],
      kelp: [],
    };
    const density = this.lowPower ? 0.45 : 1;
    const nearBeat = (s: number, span: number): boolean =>
      BEATS.some((b) => Math.abs(courseDelta(s, b)) < span);
    const coral = (): InstKind => (this.sources.coralB && rnd() < 0.5 ? 'coralB' : 'coralA');

    for (const side of [1, -1] as const) {
      // Reef heads in two staggered rows up the bank: the low row frames the road,
      // the high row carries the bigger rock, the taller coral and the kelp behind it.
      let s = s0 + rr(1, 4);
      let low = rnd() < 0.5;
      while (s < s0 + SEG_LEN - 1) {
        const edge = roadEdge(side, s);
        if (rnd() <= density) {
          if (low) {
            // Shoulders stay clear around a set piece so its own models read on their own.
            if (!nearBeat(s, 11)) {
              const x = side * (edge + rr(1.5, 2.3));
              lists.rock.push({ x, s, extent: rr(1.6, 2.4), sink: 0.34, yaw: rr(0, TAU), tilt: rr(-0.1, 0.1) });
              const nCoral = rnd() < 0.55 ? 2 : 1;
              for (let k = 0; k < nCoral; k++) {
                const a = rr(0, TAU);
                const r = rr(0.7, 1.15);
                lists[coral()].push({
                  x: x + Math.cos(a) * r,
                  s: s + Math.sin(a) * r,
                  extent: rr(0.9, 1.5),
                  sink: 0.14,
                  yaw: rr(0, TAU),
                  tilt: rr(-0.12, 0.12),
                });
              }
              for (let k = 0; k < 1; k++) {
                lists.seagrass.push({
                  x: x - side * rr(0.25, 0.7),
                  s: s + rr(-1.3, 1.3),
                  extent: rr(1.1, 1.7),
                  sink: 0.1,
                  yaw: rr(0, TAU),
                  tilt: 0,
                });
              }
            }
          } else {
            const x = side * (edge + rr(4.2, 6.6));
            lists.rock.push({ x, s, extent: rr(2.7, 3.9), sink: 0.36, yaw: rr(0, TAU), tilt: rr(-0.12, 0.12) });
            for (let k = 0; k < 1; k++) {
              const a = rr(0, TAU);
              lists[coral()].push({
                x: x + Math.cos(a) * rr(1.1, 1.7),
                s: s + Math.sin(a) * rr(1.1, 1.7),
                extent: rr(1.5, 2.4),
                sink: 0.14,
                yaw: rr(0, TAU),
                tilt: rr(-0.12, 0.12),
              });
            }
            const kx = x + side * rr(1.4, 2.6);
            const blades = this.lowPower ? 5 : 10;
            for (let k = 0; k < blades; k++) {
              lists.kelp.push({
                x: kx + rr(-1.3, 1.3),
                s: s + rr(-1.5, 1.5),
                extent: rr(0.9, 2.1),
                sink: 0.02,
                yaw: rr(0, TAU),
                tilt: 0,
              });
            }
          }
        }
        low = !low;
        s += rr(4.8, 7.2);
      }

      // Ridge line: the biggest rock along the crest so the canyon has a skyline.
      let sr = s0 + rr(0, 5);
      while (sr < s0 + SEG_LEN) {
        const x = side * (roadEdge(side, sr) + rr(9, 15));
        lists.rock.push({ x, s: sr, extent: rr(4.5, 7.5), sink: 0.38, yaw: rr(0, TAU), tilt: rr(-0.15, 0.15) });
        sr += rr(18, 28) / density;
      }
    }

    // Kerb: a broken line of stones down both edges. It is what makes the sand read as a
    // road, and it draws the lanes' outer limit without painting anything on the ground.
    for (const side of [1, -1] as const) {
      let sk = s0 + rr(0, 1);
      while (sk < s0 + SEG_LEN) {
        if (rnd() < 0.86) {
          lists.boulder.push({
            x: side * (roadEdge(side, sk) + rr(-0.05, 0.35)),
            s: sk,
            extent: rr(0.2, 0.52),
            sink: 0.34,
            yaw: rr(0, TAU),
            tilt: rr(-0.3, 0.3),
          });
        }
        sk += rr(0.4, 1.0) / (this.lowPower ? 0.5 : 1);
      }
    }

    for (let ci = 0; ci < CHUNKS; ci++) {
      const chunkGroup = new THREE.Group();
      const zNear = -ci * CHUNK_LEN;
      for (const kind of Object.keys(lists) as InstKind[]) {
        const src = this.sources[kind];
        if (!src) continue;
        const items = lists[kind].filter((p) => {
          const z = -(p.s - s0);
          return z <= zNear && z > zNear - CHUNK_LEN;
        });
        if (items.length === 0) continue;
        chunkGroup.add(this.buildInstances(src, items, s0));
      }
      group.add(chunkGroup);
      seg.chunks.push({ group: chunkGroup, zNear });
    }

    this.segments.push(seg);
    this.group.add(group);
  }

  private buildInstances(src: InstSource, items: Placement[], s0: number): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(src.geo, src.mat, items.length);
    const m = new THREE.Matrix4();
    const lift = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const pos = new THREE.Vector3();
    const scl = new THREE.Vector3();
    items.forEach((p, i) => {
      pos.set(p.x, groundY(p.x, p.s), -(p.s - s0));
      e.set(p.tilt, p.yaw, p.tilt * 0.6, 'YXZ');
      q.setFromEuler(e);
      scl.setScalar(p.extent);
      m.compose(pos, q, scl);
      lift.makeTranslation(0, src.height * ((src.centered ? 0.5 : 0) - p.sink), 0);
      m.multiply(lift).multiply(src.base);
      mesh.setMatrixAt(i, m);
    });
    mesh.instanceMatrix.needsUpdate = true;
    // Culled per chunk by `placeSegments`; the per-mesh sphere would only cover instance 0.
    mesh.frustumCulled = false;
    return mesh;
  }

  private buildTerrain(s0: number): THREE.Mesh {
    const nx = this.lowPower ? 44 : 72;
    const nz = this.lowPower ? 50 : 100;
    const vx = nx + 1;
    const vz = nz + 1;
    const position = new Float32Array(vx * vz * 3);
    const normal = new Float32Array(vx * vz * 3);
    const color = new Float32Array(vx * vz * 3);
    const uv = new Float32Array(vx * vz * 2);
    const index: number[] = [];

    const road = new THREE.Color(0xc9bd93);
    const shoulder = new THREE.Color(0x8f9173);
    const rock = new THREE.Color(0x4f6862);
    const crest = new THREE.Color(0x3a5560);
    const col = new THREE.Color();
    const n = new THREE.Vector3();

    for (let j = 0; j < vz; j++) {
      const s = s0 + (j / nz) * SEG_LEN;
      for (let i = 0; i < vx; i++) {
        // Denser columns toward the road, where the edge and the lumps need resolving.
        const u = (i / nx) * 2 - 1;
        const x = Math.sign(u) * Math.pow(Math.abs(u), 1.5) * TERRAIN_HALF_W;
        const h = groundHeight(x, s);
        const k = j * vx + i;
        position[k * 3] = x;
        position[k * 3 + 1] = FLOOR_Y + h;
        position[k * 3 + 2] = -(s - s0);

        // Analytic normal from the height field: identical on both sides of a segment
        // seam, so the join never shows as a lighting line.
        const e = 0.35;
        const dhdx = (groundHeight(x + e, s) - groundHeight(x - e, s)) / (2 * e);
        const dhds = (groundHeight(x, s + e) - groundHeight(x, s - e)) / (2 * e);
        n.set(-dhdx, 1, dhds).normalize();
        normal[k * 3] = n.x;
        normal[k * 3 + 1] = n.y;
        normal[k * 3 + 2] = n.z;

        const side: 1 | -1 = x >= 0 ? 1 : -1;
        const d = Math.abs(x) - roadEdge(side, s);
        const mottle = 0.5 + 0.5 * Math.sin(x * 1.3 + 3 * lap(s, 17, x * 0.4));
        if (d <= 0) {
          col.copy(road).multiplyScalar(0.93 + 0.07 * mottle);
        } else {
          col.copy(road).lerp(shoulder, smoother(d / 1.6));
          col.lerp(rock, smoother((d - 0.8) / 4.5));
          col.lerp(crest, smoother((d - 6) / 9));
          col.multiplyScalar(0.86 + 0.14 * mottle);
        }
        color[k * 3] = col.r;
        color[k * 3 + 1] = col.g;
        color[k * 3 + 2] = col.b;

        uv[k * 2] = x / 7;
        uv[k * 2 + 1] = s / 7;
      }
    }
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        const a = j * vx + i;
        const b = a + 1;
        const c = a + vx;
        const d = c + 1;
        index.push(a, b, c, b, d, c);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(color, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(index);
    this.ownedGeos.push(geo);

    if (!this.groundTex) this.groundTex = createGroundDetailTexture();
    if (!this.causticTex) {
      this.causticTex = createCausticTexture();
      // 1.2 x (course length / uv scale) is a whole number, so the pattern closes over a lap.
      this.causticTex.repeat.set(1.2, 1.2);
    }
    let mat = this.terrainMat;
    if (!mat) {
      mat = new THREE.MeshStandardMaterial({
        map: this.groundTex,
        vertexColors: true,
        roughness: 0.96,
        metalness: 0,
        // Caustics ride the emissive channel so the fog swallows them with the ground.
        emissive: 0xbfeeff,
        emissiveMap: this.causticTex,
        emissiveIntensity: 0.8,
      });
      const shift = this.causticShift;
      mat.onBeforeCompile = (shader) => {
        shader.uniforms.uCausticShift = shift;
        shader.fragmentShader = `uniform vec4 uCausticShift;\n${shader.fragmentShader}`.replace(
          '#include <emissivemap_fragment>',
          `#ifdef USE_EMISSIVEMAP
            float causticA = texture2D( emissiveMap, vEmissiveMapUv + uCausticShift.xy ).r;
            float causticB = texture2D( emissiveMap, vEmissiveMapUv * 1.31 + uCausticShift.zw ).r;
            totalEmissiveRadiance *= min( causticA, causticB );
          #endif`,
        );
      };
      this.terrainMat = mat;
      this.ownedMats.push(mat);
    }
    return new THREE.Mesh(geo, mat);
  }

  private terrainMat: THREE.MeshStandardMaterial | null = null;
  /** xy / zw: drift of the two caustic samples (they slide against each other). */
  private readonly causticShift = { value: new THREE.Vector4() };

  /** Seat one landmark model on the ground at a course position. */
  private place(
    kind: SceneryPropKind,
    extent: number,
    opts: { x: number; s: number; sink?: number; yaw?: number; tiltX?: number; tiltZ?: number },
  ): THREE.Object3D | null {
    const clone = cloneSceneryPropVisual(kind, extent);
    if (!clone) return null;
    const holder = new THREE.Group();
    holder.add(clone);
    const height = new THREE.Box3().setFromObject(clone).getSize(new THREE.Vector3()).y;
    clone.position.y += height * (0.5 - (opts.sink ?? 0.06));
    this.seat(holder, opts.x, opts.s);
    holder.rotation.set(opts.tiltX ?? 0, opts.yaw ?? 0, opts.tiltZ ?? 0, 'YXZ');
    return holder;
  }

  /** Parent `holder` to the segment that owns course distance `s`, standing on the ground. */
  private seat(holder: THREE.Object3D, x: number, s: number): void {
    const seg = this.segments[Math.floor((((s % COURSE_LEN) + COURSE_LEN) % COURSE_LEN) / SEG_LEN)]!;
    holder.position.set(x, groundY(x, s), -(s - seg.index * SEG_LEN));
    seg.group.add(holder);
  }

  private buildSetPieces(): void {
    const full = !this.lowPower;

    // 1 — The precinct gate. Two lions keep the road; the great gate stands on a terrace
    // just past them, turned to face whoever comes down it. (Neither gate model can span
    // the lanes: this one's centre bay only clears them at a size where its textures
    // smear, and the torii carries a small inner gate between its posts.)
    this.place('guardianLion', 3.1, { x: -5.5, s: BEAT_GATE - 9, yaw: 0.22 });
    this.place('guardianLion', 3.1, { x: 5.5, s: BEAT_GATE - 9, yaw: -0.22 });
    this.place('paifangGate', 15.5, { x: GATE_PAD.x, s: BEAT_GATE + 1, sink: 0.03, yaw: Math.PI / 2 - 0.4 });

    // 2 — The wreck, bow run up the left bank, cargo spilled toward the road.
    this.place('shipwreck', 11, { x: -10.5, s: BEAT_WRECK, sink: 0.22, yaw: 0.95, tiltZ: 0.2 });
    if (full) {
      this.place('anchor', 2.9, { x: -6.1, s: BEAT_WRECK - 6, sink: 0.12, yaw: 0.7, tiltZ: 0.35 });
      this.place('treasureChest', 1.8, { x: -5.6, s: BEAT_WRECK + 2, sink: 0.1, yaw: 0.5 });
      this.place('arcadeCabinet', 2.3, { x: -6.8, s: BEAT_WRECK + 7, sink: 0.14, yaw: 1.0, tiltZ: -0.3 });
    }

    // 3 — The colonnade: ruined columns line both shoulders; the great head lies beyond.
    const columns = full ? [-12, -2, 8] : [-6, 6];
    for (const ds of columns) {
      this.place('ruinColumns', 4.6, { x: -6.0, s: BEAT_COLONNADE + ds, sink: 0.08, yaw: Math.PI / 2 });
      this.place('ruinColumns', 4.6, { x: 6.0, s: BEAT_COLONNADE + ds, sink: 0.08, yaw: -Math.PI / 2 });
    }
    this.place('statueHead', 5.4, {
      x: 10.5,
      s: BEAT_COLONNADE + 4,
      sink: 0.3,
      yaw: -0.9,
      tiltZ: 0.22,
    });

    // 4 — The shrine: a torii on a terrace above the road, facing it, with the dragon at
    // the foot of the bank.
    this.place('toriiGate', 9.5, { x: SHRINE_PAD.x, s: BEAT_SHRINE, sink: 0.03, yaw: -Math.PI / 2 + 0.25 });
    if (full) this.place('dragonStatue', 3.6, { x: 5.9, s: BEAT_SHRINE - 7, yaw: -0.4 });

    // 5 — The pagoda on its terrace above the road; a junk lies foundered across from it.
    this.place('pagoda', 13, { x: PAGODA_PAD.x, s: BEAT_PAGODA, sink: 0.04, yaw: -0.5 });
    if (full) {
      this.place('junkShip', 10.5, { x: -11, s: BEAT_PAGODA - 9, sink: 0.24, yaw: -0.7, tiltZ: -0.2 });
    }
  }

  /**
   * Stone statue of a character rig (same hand-off as the old scenery layer). They stand
   * as a facing pair where the colonnade ends. Geometry is SHARED with the live character;
   * pass its stone material once via `ownedMat` so it is released on dispose.
   */
  addStatue(statue: THREE.Object3D, ownedMat: THREE.Material | null): void {
    if (ownedMat) this.ownedMats.push(ownedMat);
    const side: 1 | -1 = this.statueCount % 2 === 0 ? -1 : 1;
    this.statueCount += 1;
    const holder = new THREE.Group();
    holder.add(statue);
    statue.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(statue);
    if (!box.isEmpty()) {
      const c = box.getCenter(new THREE.Vector3());
      const half = box.getSize(new THREE.Vector3()).y / 2;
      statue.position.sub(c);
      statue.position.y += half - 0.3;
    }
    holder.scale.setScalar(1.9);
    this.seat(holder, side * 6.0, BEAT_COLONNADE + 19);
    // Character rigs face +Z at yaw 0 — toward the approaching swimmer — turned a little inward.
    holder.rotation.y = -side * 0.3;
  }

  private statueCount = 0;

  private buildDome(): void {
    const geo = new THREE.SphereGeometry(150, 24, 16);
    const uniforms = {
      uHorizon: { value: new THREE.Color(0x0d4763) },
      uZenith: { value: new THREE.Color(0x2f93ad) },
      uNadir: { value: new THREE.Color(0x03121d) },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms,
      side: THREE.BackSide,
      depthTest: false,
      depthWrite: false,
      fog: false,
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      // Horizon is exactly the fog colour, so the ground dissolves into the water with no
      // visible end; it lightens toward the surface and deepens below.
      fragmentShader: `
        uniform vec3 uHorizon;
        uniform vec3 uZenith;
        uniform vec3 uNadir;
        varying vec3 vDir;
        void main() {
          float y = normalize(vDir).y;
          vec3 c = y >= 0.0
            ? mix(uHorizon, uZenith, smoothstep(0.03, 0.6, y))
            : mix(uHorizon, uNadir, smoothstep(0.0, 0.6, -y));
          gl_FragColor = vec4(c, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.ownedGeos.push(geo);
    this.ownedMats.push(mat);
    const dome = new THREE.Mesh(geo, mat);
    dome.renderOrder = -10;
    dome.frustumCulled = false;
    this.dome = dome;
    this.domeUniforms = uniforms;
    this.group.add(dome);
  }

  private buildLight(): void {
    // Sun from above and behind the camera: the faces the player actually sees are the lit
    // ones, and the far side of every rock falls away into shade.
    const sun = new THREE.DirectionalLight(0xfff0d8, 4.2);
    sun.position.set(5, 16, 18);
    sun.target.position.set(0, 0, -12);
    const sky = new THREE.HemisphereLight(0xa9e2f0, 0x0e3a4a, 2.0);
    this.group.add(sun, sun.target, sky);
  }

  private buildRays(): void {
    if (this.lowPower) return;
    this.rayTex = createRayTexture();
    const rnd = mulberry32(55);
    const defs: Array<[number, number, number, number]> = [
      // x, z, lean, width
      [-9, -16, 0.2, 5],
      [7.5, -24, -0.16, 6.5],
      [-5, -34, 0.26, 4.5],
      [11, -40, -0.22, 7],
      [-12, -48, 0.18, 6],
      [3, -56, -0.12, 5],
    ];
    for (const [x, z, lean, w] of defs) {
      const mat = new THREE.MeshBasicMaterial({
        map: this.rayTex,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        opacity: 0.13,
        side: THREE.DoubleSide,
        fog: false,
      });
      const geo = new THREE.PlaneGeometry(w, 44);
      this.ownedGeos.push(geo);
      this.ownedMats.push(mat);
      const ray = new THREE.Mesh(geo, mat);
      ray.position.set(x, 17, z);
      ray.rotation.z = lean;
      ray.userData.phase = rnd() * TAU;
      ray.userData.x = x;
      this.rays.push(ray);
      this.group.add(ray);
    }
  }

  private buildFish(): void {
    const schools = this.lowPower ? 2 : 4;
    const per = this.lowPower ? 5 : 7;
    const geo = createFishGeometry();
    const mat = new THREE.MeshBasicMaterial({
      color: 0xa9dcec,
      transparent: true,
      opacity: 0.6,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.ownedGeos.push(geo);
    this.ownedMats.push(mat);
    this.fishMesh = new THREE.InstancedMesh(geo, mat, schools * per);
    this.fishMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.fishMesh.frustumCulled = false;
    const rnd = mulberry32(77);
    for (let i = 0; i < schools; i++) {
      this.schools.push({
        y: 2.2 + rnd() * 4.5,
        z: -22 - rnd() * 34,
        dir: rnd() < 0.5 ? -1 : 1,
        speed: 1.6 + rnd() * 1.4,
        phase: rnd() * 60,
        n: per,
      });
    }
    this.group.add(this.fishMesh);
  }

  private buildBubbles(): void {
    const n = 70;
    const rnd = mulberry32(91);
    const pos = new Float32Array(n * 3);
    this.bubbleSpeeds = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = (rnd() < 0.5 ? -1 : 1) * (4.5 + rnd() * 7);
      pos[i * 3 + 1] = FLOOR_Y + rnd() * 8;
      pos[i * 3 + 2] = -46 + rnd() * 50;
      this.bubbleSpeeds[i] = 0.5 + rnd() * 0.8;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xd8f2fc,
      size: 0.06,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
    });
    this.ownedGeos.push(geo);
    this.ownedMats.push(mat);
    this.bubbles = new THREE.Points(geo, mat);
    this.group.add(this.bubbles);
  }

  // ───────────────────────────── per frame ─────────────────────────────

  private placeSegments(): void {
    for (const seg of this.segments) {
      // Origin (the segment's near edge) wraps once the whole segment is behind the camera.
      const top = VIEW_Z_NEAR + 14 + SEG_LEN;
      let z = START_Z - seg.index * SEG_LEN + this.scroll;
      z = top - ((((top - z) % COURSE_LEN) + COURSE_LEN) % COURSE_LEN);
      seg.group.position.z = z;
      let any = false;
      for (const ch of seg.chunks) {
        const near = z + ch.zNear;
        const vis = near - CHUNK_LEN < VIEW_Z_NEAR && near > VIEW_Z_FAR;
        ch.group.visible = vis;
        any = any || vis;
      }
      seg.group.visible = any;
    }
  }

  /**
   * Advance the scene. `groundSpeed` is how fast the ground comes at the swimmer in world
   * units/sec — the controller passes the hazards' own pace mid-run so they stay planted,
   * and 0 whenever the hazards are not moving (menus, the game-over panel).
   * `fogColor` is the scene fog's current colour; `camera` positions the backdrop.
   */
  update(
    dt: number,
    t: number,
    groundSpeed: number,
    camera: THREE.Camera,
    fogColor: THREE.Color,
  ): void {
    const zVel = groundSpeed;
    this.scroll += zVel * dt;
    this.placeSegments();

    this.kelpTime.value = t;
    this.causticShift.value.set(t * 0.021, t * 0.013, -t * 0.017, t * 0.024);

    if (this.dome && this.domeUniforms) {
      this.group.worldToLocal(this._camLocal.copy(camera.position));
      this.dome.position.copy(this._camLocal);
      this.domeUniforms.uHorizon.value.copy(fogColor);
    }

    for (const ray of this.rays) {
      // Shafts slide past slower than the ground (they are far above it) and breathe.
      ray.position.z += zVel * dt * 0.35;
      if (ray.position.z > -6) ray.position.z -= 56;
      const fade = THREE.MathUtils.smoothstep(ray.position.z, -62, -44);
      const breathe = 0.75 + 0.25 * Math.sin(t * 0.5 + (ray.userData.phase as number));
      (ray.material as THREE.MeshBasicMaterial).opacity = 0.13 * fade * breathe;
    }

    if (this.fishMesh) {
      let k = 0;
      for (const sc of this.schools) {
        const travel = (t * sc.speed + sc.phase) % 60;
        const lead = (travel - 30) * sc.dir;
        for (let i = 0; i < sc.n; i++) {
          // A loose wedge behind the lead fish.
          const row = Math.ceil(i / 2);
          const wing = i === 0 ? 0 : i % 2 === 0 ? 1 : -1;
          this.fishDummy.position.set(
            lead - sc.dir * row * 0.85,
            sc.y + wing * row * 0.28 + Math.sin(t * 0.8 + sc.phase + i) * 0.12,
            sc.z + wing * row * 0.45,
          );
          this.fishDummy.rotation.set(0, 0, Math.sin(t * 2.2 + sc.phase + i) * 0.07);
          this.fishDummy.scale.set(0.8 * sc.dir, 0.8, 0.8);
          this.fishDummy.updateMatrix();
          this.fishMesh.setMatrixAt(k++, this.fishDummy.matrix);
        }
      }
      this.fishMesh.instanceMatrix.needsUpdate = true;
    }

    if (this.bubbles && this.bubbleSpeeds) {
      const attr = this.bubbles.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = attr.array as Float32Array;
      for (let i = 0; i < this.bubbleSpeeds.length; i++) {
        let y = arr[i * 3 + 1]! + this.bubbleSpeeds[i]! * dt;
        if (y > 8) y = FLOOR_Y;
        arr[i * 3 + 1] = y;
        arr[i * 3 + 2] = arr[i * 3 + 2]! + zVel * dt * 0.25;
        if (arr[i * 3 + 2]! > 6) arr[i * 3 + 2] = -46;
      }
      attr.needsUpdate = true;
    }
  }

  setVisible(v: boolean): void {
    this.group.visible = v;
  }

  dispose(): void {
    // Model clones and instanced models share GLB template resources; only what this
    // layer created itself is disposed here.
    this.group.removeFromParent();
    for (const g of this.ownedGeos) g.dispose();
    for (const m of this.ownedMats) m.dispose();
    this.groundTex?.dispose();
    this.causticTex?.dispose();
    this.kelpTex?.dispose();
    this.rayTex?.dispose();
    this.fishMesh?.dispose();
  }
}
