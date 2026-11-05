import * as THREE from 'three';
import { ARCADE_ASSET_BASE, isArcadeAssetOmitted } from './arcadeAssetConfig';
import { createArcadeGltfLoader } from './arcadeGltfLoader';
import { createPrimitivePickupMesh, PICKUP_VISUAL_SCALE } from './arcadePickupMesh';
import type { PickupKind } from './arcadePickupKinds';
import { fitReefObstacleVisual } from './arcadePropPlacement';
import { TRASH_VARIANTS, type TrashVariantId } from './arcadeTrashVariants';

const loader = createArcadeGltfLoader();

const PICKUP_GLB: Partial<Record<PickupKind, string>> = {
  air_tank: `${ARCADE_ASSET_BASE}/reef-o2-tank.glb`,
  cheese: `${ARCADE_ASSET_BASE}/cheese.glb`,
  coin: `${ARCADE_ASSET_BASE}/coin.glb`,
  jellyfish: `${ARCADE_ASSET_BASE}/jellyfish.glb`,
  mine: `${ARCADE_ASSET_BASE}/reef-mine.glb`,
  peptides: `${ARCADE_ASSET_BASE}/peptides.glb`,
  pufferfish: `${ARCADE_ASSET_BASE}/puffer-fish.glb`,
};

/**
 * Trash variants: each gets its own target max axis (new GLBs vary a lot in authored scale).
 * Keyed by canonical id from `arcadeTrashVariants.ts` so the controller can request a
 * SPECIFIC variant (dive-log tallies) — an omitted/failed GLB falls back to any loaded one.
 */
const TRASH_EXTENT: Record<TrashVariantId, number> = {
  trash1: 0.72,
  trash2: 0.72,
  cube: 0.62,
  // Remilia-flavored ocean trash (Meshy round 3, ~70-165 KB each) — trash is the mission.
  cigpack: 0.64,
  energycan: 0.58,
  vape: 0.66,
  bag: 0.76,
  crt: 0.74,
};

const CORAL_GLB_VARIANTS = [
  `${ARCADE_ASSET_BASE}/coral1.glb`,
  `${ARCADE_ASSET_BASE}/coral2.glb`,
  `${ARCADE_ASSET_BASE}/coral3.glb`,
] as const;

/** Background-only reef dressing GLBs (Meshy-generated, meshopt+webp, ~80-250 KB each). */
const SCENERY_GLB = {
  seagrass: `${ARCADE_ASSET_BASE}/seagrass.glb`,
  reefRock: `${ARCADE_ASSET_BASE}/reef-rock.glb`,
  shipwreck: `${ARCADE_ASSET_BASE}/shipwreck-bow.glb`,
  anchor: `${ARCADE_ASSET_BASE}/anchor.glb`,
  ruinColumns: `${ARCADE_ASSET_BASE}/ruin-columns.glb`,
  statueHead: `${ARCADE_ASSET_BASE}/statue-head.glb`,
  arcadeCabinet: `${ARCADE_ASSET_BASE}/arcade-cabinet.glb`,
  toriiGate: `${ARCADE_ASSET_BASE}/torii-gate.glb`,
  treasureChest: `${ARCADE_ASSET_BASE}/treasure-chest.glb`,
  // Chinese showcase set (owner: "more stylized" — sunken Chinese ruins among the landmarks).
  guardianLion: `${ARCADE_ASSET_BASE}/guardian-lion.glb`,
  pagoda: `${ARCADE_ASSET_BASE}/pagoda.glb`,
  paifangGate: `${ARCADE_ASSET_BASE}/paifang-gate.glb`,
  junkShip: `${ARCADE_ASSET_BASE}/junk-ship.glb`,
  dragonStatue: `${ARCADE_ASSET_BASE}/dragon-statue.glb`,
} as const;
export type SceneryPropKind = keyof typeof SCENERY_GLB;

const pickupTemplates: Partial<Record<PickupKind, THREE.Object3D>> = {};
type TrashProp = { id: TrashVariantId; tpl: THREE.Object3D; maxExtent: number };
let trashProps: TrashProp[] = [];
let coralTemplates: THREE.Object3D[] = [];
const sceneryPropTemplates: Partial<Record<SceneryPropKind, THREE.Object3D>> = {};

let templatesLoadPromise: Promise<void> | null = null;
let coralVariantCursor = 0;

export function textureHasImage(tex: THREE.Texture | null | undefined): boolean {
  if (!tex) return false;
  const img = (tex as THREE.Texture & { image?: unknown }).image as
    | { width?: number; height?: number; data?: ArrayLike<number> }
    | undefined;
  if (!img) return false;
  if (typeof img.width === 'number' && img.width > 0) return true;
  if (typeof img.height === 'number' && img.height > 0) return true;
  if (img.data && typeof (img.data as { length?: number }).length === 'number') {
    return ((img.data as { length: number }).length ?? 0) > 0;
  }
  return false;
}

/**
 * Texture-slot keys that appear across MeshStandardMaterial / MeshPhysicalMaterial /
 * MeshPhongMaterial / MeshLambertMaterial / MeshBasicMaterial. Any of these can hold a
 * broken `Texture` (image missing) that the renderer will warn about every frame.
 */
const MATERIAL_TEXTURE_KEYS = [
  'map',
  'normalMap',
  'bumpMap',
  'displacementMap',
  'roughnessMap',
  'metalnessMap',
  'emissiveMap',
  'aoMap',
  'alphaMap',
  'lightMap',
  'specularMap',
  'envMap',
  'gradientMap',
  'clearcoatMap',
  'clearcoatNormalMap',
  'clearcoatRoughnessMap',
  'sheenColorMap',
  'sheenRoughnessMap',
  'transmissionMap',
  'thicknessMap',
  'specularIntensityMap',
  'specularColorMap',
  'iridescenceMap',
  'iridescenceThicknessMap',
  'anisotropyMap',
] as const;

const COLOR_TEXTURE_KEYS = new Set([
  'map',
  'emissiveMap',
  'specularColorMap',
  'sheenColorMap',
]);

/**
 * Strip every broken texture reference (texture exists but has no image data) from a
 * loaded scene graph — regardless of material type. Invoke once, right after the
 * loader resolves, to prevent `THREE.WebGLRenderer: Texture marked for update but no
 * image data found.` from firing every frame. Also promotes color textures to sRGB so
 * the asset reads correctly.
 */
export function sanitizeSceneMaterials(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      if (!mat) continue;
      const any = mat as unknown as Record<string, THREE.Texture | null | undefined>;
      for (const key of MATERIAL_TEXTURE_KEYS) {
        const tex = any[key];
        if (!tex) continue;
        if (!textureHasImage(tex)) {
          any[key] = null;
          continue;
        }
        if (COLOR_TEXTURE_KEYS.has(key)) {
          tex.colorSpace = THREE.SRGBColorSpace;
        }
      }
      (mat as THREE.Material).needsUpdate = true;
    }
  });
}

/** Back-compat alias retained for existing GLB template callers. */
function sanitizeGlbTemplateMaterials(root: THREE.Object3D): void {
  sanitizeSceneMaterials(root);
  // GLB templates additionally get a white albedo reset so the scaled scene reads uniformly.
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      const sm = mat as THREE.MeshStandardMaterial | undefined;
      if (sm?.isMeshStandardMaterial) sm.color.set(0xffffff);
    }
  });
}

async function loadSceneQuiet(url: string): Promise<THREE.Object3D | null> {
  try {
    const gltf = await loader.loadAsync(url);
    return gltf.scene;
  } catch (e) {
    console.warn('[Arcade] GLB load failed:', url, e);
    return null;
  }
}

/** Preload reef pickups + coral obstacle GLBs from `public/arcade-assets/`. Safe to call multiple times. */
export function loadArcadePropGlbTemplates(): Promise<void> {
  if (!templatesLoadPromise) {
    templatesLoadPromise = (async () => {
      const jobs: Promise<void>[] = [];
      for (const [kind, url] of Object.entries(PICKUP_GLB) as [PickupKind, string][]) {
        jobs.push(
          loadSceneQuiet(url).then((sc) => {
            if (!sc) return;
            sanitizeGlbTemplateMaterials(sc);
            pickupTemplates[kind] = sc;
          }),
        );
      }
      jobs.push(
        (async () => {
          const loaded = await Promise.all(
            TRASH_VARIANTS.filter(
              ({ glb }) => !isArcadeAssetOmitted(`${ARCADE_ASSET_BASE}/${glb}`),
            ).map(({ id, glb }) =>
              loadSceneQuiet(`${ARCADE_ASSET_BASE}/${glb}`).then((sc) => {
                if (!sc) return null;
                sanitizeGlbTemplateMaterials(sc);
                return { id, tpl: sc, maxExtent: TRASH_EXTENT[id] } as TrashProp;
              }),
            ),
          );
          trashProps = loaded.filter((x): x is TrashProp => x !== null);
        })(),
      );
      jobs.push(
        (async () => {
          const loaded = await Promise.all(
            CORAL_GLB_VARIANTS.filter((url) => !isArcadeAssetOmitted(url)).map((url) =>
              loadSceneQuiet(url),
            ),
          );
          coralTemplates = loaded.filter((x): x is THREE.Object3D => x !== null);
          coralTemplates.forEach((tpl) => sanitizeGlbTemplateMaterials(tpl));
        })(),
      );
      for (const [kind, url] of Object.entries(SCENERY_GLB) as [SceneryPropKind, string][]) {
        if (isArcadeAssetOmitted(url)) continue;
        jobs.push(
          loadSceneQuiet(url).then((sc) => {
            if (!sc) return;
            sanitizeGlbTemplateMaterials(sc);
            sceneryPropTemplates[kind] = sc;
          }),
        );
      }
      await Promise.all(jobs);
    })();
  }
  return templatesLoadPromise;
}

/**
 * Largest axis after uniform fit (`fitReefObstacleVisual`), before `PICKUP_VISUAL_SCALE`.
 * Tuned for current `public/arcade-assets/*.glb` reef props (~1.32 m lane width; read at ~0.7–1.0 m).
 */
const PICKUP_MAX_EXTENT: Partial<Record<PickupKind, number>> = {
  air_tank: 0.86,
  cheese: 0.68,
  coin: 0.52,
  jellyfish: 1.02,
  mine: 0.96,
  peptides: 0.78,
  pufferfish: 0.98,
  trash: 0.7,
};

/** Coral obstacle: match `OBSTACLE_BOX_*` (~2.05 Y, 2.2 Z) so the mesh reads like the gameplay column. */
const CORAL_MAX_EXTENT = 2.14;

/**
 * Spawn-ready pickup root (GLB clone + scale, or primitive mesh).
 * For trash, `trashVariant` selects the canonical variant (dive-log determinism);
 * if that GLB is omitted/failed, any loaded trash template stands in visually —
 * the TALLY still credits the requested variant. No variant → random loaded one.
 */
export function clonePickupVisual(kind: PickupKind, trashVariant?: TrashVariantId): THREE.Object3D {
  let tpl: THREE.Object3D | undefined;
  let extentOverride: number | undefined;
  if (kind === 'trash') {
    if (trashProps.length > 0) {
      const pick =
        (trashVariant ? trashProps.find((p) => p.id === trashVariant) : undefined) ??
        trashProps[Math.floor(Math.random() * trashProps.length)]!;
      tpl = pick.tpl;
      extentOverride = pick.maxExtent;
    }
  } else {
    tpl = pickupTemplates[kind];
  }

  if (tpl) {
    const root = tpl.clone(true);
    /**
     * GLB instances share geometry/material/texture references from cached templates.
     * Cleanup must NOT dispose those shared GPU resources per instance.
     */
    root.userData.arcadeKeepSharedResources = true;
    root.userData.pickupKind = kind;
    const mx = extentOverride ?? PICKUP_MAX_EXTENT[kind] ?? 0.65;
    fitReefObstacleVisual(root, { maxExtent: mx });
    const s = PICKUP_VISUAL_SCALE[kind] ?? 1.15;
    root.scale.multiplyScalar(s);
    return root;
  }

  return createPrimitivePickupMesh(kind);
}

/**
 * Dimmed coral templates for background scenery (lazy-built from the obstacle templates).
 * Materials are cloned ONCE per template and darkened so passing reef dressing never reads
 * as a hazard; every scenery clone then shares these materials (module-cached, never disposed —
 * same lifetime policy as the obstacle templates).
 */
let coralSceneryTemplates: THREE.Object3D[] | null = null;

function buildCoralSceneryTemplates(): THREE.Object3D[] {
  return coralTemplates.map((tpl) => {
    const dark = tpl.clone(true);
    dark.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const cloned = mats.map((m) => {
        const c = (m as THREE.Material).clone() as THREE.MeshStandardMaterial;
        if (c.isMeshStandardMaterial) {
          c.color.multiplyScalar(0.52).lerp(new THREE.Color(0x1d4a58), 0.28);
          if (c.emissive) c.emissive.multiplyScalar(0.3);
        }
        return c;
      });
      mesh.material = Array.isArray(mesh.material) ? cloned : cloned[0]!;
    });
    return dark;
  });
}

/**
 * Background-scenery coral (dimmed), fit to `maxExtent`, or `null` if coral GLBs did not load.
 * Clones share the darkened template resources — callers must NOT dispose them per instance.
 */
export function cloneCoralSceneryVisual(maxExtent: number): THREE.Object3D | null {
  if (coralTemplates.length === 0) return null;
  if (!coralSceneryTemplates) coralSceneryTemplates = buildCoralSceneryTemplates();
  const pick = coralSceneryTemplates[Math.floor(Math.random() * coralSceneryTemplates.length)]!;
  const root = pick.clone(true);
  root.userData.arcadeKeepSharedResources = true;
  fitReefObstacleVisual(root, { maxExtent });
  return root;
}

/**
 * One fitted clone of EVERY dimmed scenery-coral template (not a random pick), for callers
 * that instance a specific coral. Same sharing rules as `cloneCoralSceneryVisual`.
 */
export function cloneCoralSceneryVariants(maxExtent: number): THREE.Object3D[] {
  if (coralTemplates.length === 0) return [];
  if (!coralSceneryTemplates) coralSceneryTemplates = buildCoralSceneryTemplates();
  return coralSceneryTemplates.map((tpl) => {
    const root = tpl.clone(true);
    root.userData.arcadeKeepSharedResources = true;
    fitReefObstacleVisual(root, { maxExtent });
    return root;
  });
}

/**
 * Background-scenery prop clone (seagrass/reef rock/shipwreck/anchor), fit to `maxExtent`,
 * or `null` if that GLB did not load. Clones share template resources — never dispose per instance.
 */
export function cloneSceneryPropVisual(kind: SceneryPropKind, maxExtent: number): THREE.Object3D | null {
  const tpl = sceneryPropTemplates[kind];
  if (!tpl) return null;
  const root = tpl.clone(true);
  root.userData.arcadeKeepSharedResources = true;
  fitReefObstacleVisual(root, { maxExtent });
  return root;
}

/** Coral obstacle mesh/group, or `null` if coral GLBs did not load (caller uses box fallback). */
export function cloneCoralObstacleVisual(): THREE.Object3D | null {
  if (coralTemplates.length === 0) return null;
  const pick = coralTemplates[coralVariantCursor % coralTemplates.length]!;
  coralVariantCursor += 1;
  const root = pick.clone(true);
  // Coral instances also share template resources; dispose only the Object3D tree.
  root.userData.arcadeKeepSharedResources = true;
  fitReefObstacleVisual(root, { maxExtent: CORAL_MAX_EXTENT });
  return root;
}
