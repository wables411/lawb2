// Reef Run's rebuilt world (the "sunken road") and its moving-pixel look. ON by default as of
// 2026-11-05 (owner's call). `?scene=1` brings the old tube scene back for one session, and
// `?dither=0` shows the new world without the pixel pass; VITE_REEF_SCENE_V2=false /
// VITE_REEF_SCENE_DITHER=false do the same for a whole build.

function readViteEnv(name: string): string {
  if (typeof import.meta === 'undefined' || !import.meta.env) return '';
  const value = import.meta.env[name as keyof ImportMetaEnv];
  return typeof value === 'string' ? value.trim() : '';
}

function readBooleanFlag(name: string, fallback: boolean): boolean {
  const raw = readViteEnv(name).toLowerCase();
  if (!raw) return fallback;
  return raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on';
}

const search = typeof window !== 'undefined' ? window.location.search : '';

/** The authored "sunken road" world replaces the tube + scattered props on every screen. */
export const REEF_SCENE_V2 =
  readBooleanFlag('VITE_REEF_SCENE_V2', true) && !/[?&]scene=1(&|$)/.test(search);

/** Low-res ordered-dither pass over the 3D view on every screen (only with the new world). */
export const REEF_SCENE_DITHER =
  REEF_SCENE_V2 &&
  readBooleanFlag('VITE_REEF_SCENE_DITHER', true) &&
  !/[?&]dither=0(&|$)/.test(search);
