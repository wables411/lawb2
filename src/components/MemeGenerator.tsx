import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createUseStyles } from 'react-jss';
import { layoutWithLines, prepareWithSegments } from '@chenglou/pretext';
import { getAlchemyNFTsForCollection, getCollectionNFTs, getOpenSeaNFTs, getOpenSeaSolanaNFTs, getOpenSeaSolanaNFTsByOwner } from '../mint';
import { NFT_COLLECTIONS as COLLECTION_CONFIG } from '../config/nftCollections';
import type { NFT } from '../mint';
import { v4 as uuidv4 } from 'uuid';
import { ipfsToHttp } from '../utils/ipfs';
import { useConnectionDisplay } from '../hooks/useConnectionDisplay';
import { drawPixelSplats, FACE, gunshot, planShots, warAudio, type Splat } from './memeWartime';

/**
 * Meme Generator. Structure follows the standard meme maker (imgflip):
 *   picture (kept at its own shape) | pick a picture from thumbnails,
 *   one row per text box (text, fill colour, outline colour, settings),
 *   every text box and sticker is dragged / resized / turned on the picture.
 *
 * - The meme lives in its own pixel space (1080 wide, height from the picture).
 *   The on-screen canvas is that same canvas scaled by CSS, so Save/Share export
 *   exactly what is on screen, at any window size.
 * - Layout follows the size of the window it sits in (desktop popup, resized
 *   popup, phone or tablet sheet), not the browser viewport.
 * - Only Win98 parts: grey face, outset buttons, inset fields, group boxes,
 *   status bar. JSS rule names avoid "icon", "piece", "popup", "square":
 *   ThemeToggle.css has [class*=...] catch-alls for those.
 */

const COARSE = '@media (pointer: coarse)';
const FONT = "'MS Sans Serif', Arial, sans-serif";

const useStyles = createUseStyles({
  root: {
    '--mg-face': '#c0c0c0',
    '--mg-work': '#808080',
    '--mg-field': '#ffffff',
    '--mg-ink': '#000000',
    '--mg-hi': '#ffffff',
    '--mg-lo': '#808080',
    '--mg-sel': '#000080',
    position: 'relative',
    display: 'flex',
    flexDirection: 'column',
    flex: 1,
    width: '100%',
    height: '100%',
    minHeight: 0,
    boxSizing: 'border-box',
    overflow: 'hidden',
    background: 'var(--mg-face)',
    color: 'var(--mg-ink)',
    fontFamily: FONT,
    fontSize: 12,
    lineHeight: 1.25,
    '& *': { boxSizing: 'border-box' },
    [COARSE]: { fontSize: 15 },
    '.lawb-app-dark-mode &': {
      '--mg-face': '#000000',
      '--mg-work': '#000000',
      '--mg-field': '#000000',
      '--mg-ink': '#00ff00',
      '--mg-hi': '#00ff00',
      '--mg-lo': '#00ff00',
      '--mg-sel': '#00ff00',
    },
  },
  main: {
    display: 'flex',
    flex: 1,
    minHeight: 0,
    minWidth: 0,
  },
  workArea: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    // Handles may hang over the picture's edge, never over the controls.
    overflow: 'hidden',
    background: 'var(--mg-work)',
    border: '2px inset var(--mg-hi)',
  },
  stage: {
    position: 'relative',
    flexShrink: 0,
    background: '#000',
    userSelect: 'none',
    WebkitUserSelect: 'none',
    WebkitTouchCallout: 'none',
  },
  canvas: {
    display: 'block',
    width: '100% !important',
    height: '100% !important',
    maxWidth: 'none !important',
  },
  layerBox: {
    position: 'absolute',
    cursor: 'move',
    touchAction: 'none',
  },
  layerBoxOn: {
    outline: '1px dashed #fff',
    boxShadow: '0 0 0 1px #000',
  },
  grip: {
    position: 'absolute',
    width: 16,
    height: 16,
    padding: 0,
    background: '#fff !important',
    border: '1px solid #000 !important',
    borderRadius: 0,
    minWidth: '0 !important',
    minHeight: '0 !important',
    color: '#000 !important',
    fontFamily: FONT,
    fontSize: 12,
    lineHeight: '14px',
    textAlign: 'center',
    touchAction: 'none',
    [COARSE]: { width: 30, height: 30, fontSize: 18, lineHeight: '28px' },
  },
  panel: {
    display: 'flex',
    flexDirection: 'column',
    flex: 1,
    minWidth: 0,
    minHeight: 0,
  },
  scroller: {
    flex: 1,
    minHeight: 0,
    overflowY: 'auto',
    overflowX: 'hidden',
    WebkitOverflowScrolling: 'touch',
    padding: 8,
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
  },
  group: {
    margin: 0,
    padding: '6px 8px 8px',
    minWidth: 0,
    border: '2px groove var(--mg-hi)',
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
    '& legend': { padding: '0 4px', fontWeight: 'bold' },
  },
  row: {
    display: 'flex',
    gap: 6,
    alignItems: 'center',
    minWidth: 0,
  },
  button: {
    flex: 1,
    minWidth: 0,
    minHeight: 26,
    padding: '2px 10px',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    background: 'var(--mg-face)',
    color: 'var(--mg-ink)',
    border: '2px outset var(--mg-hi)',
    borderRadius: 0,
    fontFamily: FONT,
    fontSize: 'inherit',
    fontWeight: 'bold',
    textAlign: 'center',
    whiteSpace: 'nowrap',
    cursor: 'pointer',
    touchAction: 'manipulation',
    '&:active': { borderStyle: 'inset' },
    '&:disabled': { color: 'var(--mg-lo)', cursor: 'default' },
    [COARSE]: { minHeight: 42 },
  },
  fit: { flex: 'none' },
  field: {
    flex: 1,
    minWidth: 0,
    width: '100%',
    minHeight: 26,
    padding: '2px 4px',
    background: 'var(--mg-field)',
    color: 'var(--mg-ink)',
    border: '2px inset var(--mg-hi)',
    borderRadius: 0,
    fontFamily: FONT,
    fontSize: 'inherit',
    // 16px stops iOS Safari zooming the page when a field takes focus.
    [COARSE]: { minHeight: 42, fontSize: 16 },
  },
  swatch: {
    flex: 'none',
    width: 28,
    height: 26,
    padding: 0,
    background: 'var(--mg-field)',
    border: '2px inset var(--mg-hi)',
    borderRadius: 0,
    cursor: 'pointer',
    '&::-webkit-color-swatch-wrapper': { padding: 2 },
    '&::-webkit-color-swatch': { border: '1px solid #000', borderRadius: 0 },
    '&::-moz-color-swatch': { border: '1px solid #000', borderRadius: 0 },
    [COARSE]: { width: 42, height: 42 },
  },
  gear: {
    flex: 'none',
    width: 30,
    padding: 0,
    [COARSE]: { width: 44 },
  },
  textRow: {
    padding: 2,
    border: '1px solid transparent',
  },
  textRowOn: {
    border: '1px dotted var(--mg-sel)',
  },
  settings: {
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
    padding: '6px 2px 4px',
  },
  slider: {
    flex: 1,
    minWidth: 0,
    height: 24,
    margin: 0,
    [COARSE]: { height: 36 },
  },
  sizeValue: {
    width: 28,
    textAlign: 'right',
    fontVariantNumeric: 'tabular-nums',
  },
  check: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    minHeight: 24,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    '& input': { width: 14, height: 14, margin: 0 },
    [COARSE]: {
      minHeight: 40,
      '& input': { width: 22, height: 22 },
    },
  },
  tiles: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(52px, 1fr))',
    gap: 4,
    gridAutoRows: 'max-content',
    alignContent: 'start',
    maxHeight: 118,
    overflowY: 'auto',
    padding: 2,
    background: 'var(--mg-field)',
    border: '2px inset var(--mg-hi)',
    [COARSE]: { gridTemplateColumns: 'repeat(auto-fill, minmax(60px, 1fr))', maxHeight: 138 },
  },
  tile: {
    position: 'relative',
    aspectRatio: '1',
    minWidth: 0,
    padding: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    background: 'var(--mg-face)',
    color: 'var(--mg-ink)',
    border: '1px solid var(--mg-lo)',
    borderRadius: 0,
    fontFamily: FONT,
    fontSize: 11,
    fontWeight: 'bold',
    overflow: 'hidden',
    cursor: 'pointer',
    touchAction: 'manipulation',
    // Out of flow, so the tile's size comes from its column alone and stays square.
    '& img': {
      position: 'absolute',
      inset: 0,
      display: 'block',
      width: '100%',
      height: '100%',
      margin: 0,
      objectFit: 'cover',
      pointerEvents: 'none',
    },
  },
  tileOn: {
    outline: '2px solid var(--mg-sel)',
    outlineOffset: -2,
  },
  tileNote: {
    gridColumn: '1 / -1',
    padding: '10px 6px',
    textAlign: 'center',
  },
  actions: {
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
    flexShrink: 0,
    padding: 8,
    borderTop: '1px solid var(--mg-lo)',
    boxShadow: 'inset 0 1px 0 var(--mg-hi)',
  },
  infoBar: {
    display: 'flex',
    gap: 2,
    flexShrink: 0,
    padding: 2,
    borderTop: '1px solid var(--mg-lo)',
  },
  infoCell: {
    minWidth: 0,
    minHeight: 20,
    padding: '2px 6px',
    border: '1px inset var(--mg-hi)',
    display: 'flex',
    alignItems: 'center',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    [COARSE]: { minHeight: 26, fontSize: 13 },
  },
  hidden: { display: 'none' },
  // Blood and gunfire over the whole window; never takes a click.
  warLayer: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: '100% !important',
    height: '100% !important',
    maxWidth: 'none !important',
    pointerEvents: 'none',
    zIndex: 20,
  },
  warTile: {
    color: '#b00000 !important',
    fontSize: 10,
    letterSpacing: 0,
    '&:disabled': { cursor: 'default', opacity: 0.6 },
  },
});

// EVM collections resolve through the Alchemy proxy (same as the gallery): its CDN
// copies are the only image source that reliably loads — ipfs.io / scatter.art
// rate-limit browsers with 429s.
const NFT_COLLECTIONS = [
  { id: 'lawbsters', name: 'Lawbsters', api: 'opensea', slug: 'lawbsters', chain: 'ethereum', contract: COLLECTION_CONFIG.lawbsters },
  { id: 'lawbstarz', name: 'Lawbstarz', api: 'opensea', slug: 'lawbstarz', chain: 'ethereum', contract: COLLECTION_CONFIG.lawbstarz },
  { id: 'pixelawbs', name: 'Pixelawbsters', api: 'scatter', slug: 'pixelawbs', contract: COLLECTION_CONFIG.pixelawbs },
  { id: 'halloween', name: 'Halloween Lawbsters', api: 'opensea', slug: 'a-lawbster-halloween', chain: 'base', contract: COLLECTION_CONFIG.halloween_lawbsters },
  { id: 'asciilawbs', name: 'ASCII Lawbsters', api: 'opensea', slug: 'asciilawbs', chain: 'base', contract: COLLECTION_CONFIG.asciilawbs },
  // Solana collections
  { id: 'lawbstation', name: 'Lawbstation', api: 'opensea-solana', slug: 'lawbstation', chain: 'solana' },
  { id: 'nexus', name: 'Nexus', api: 'opensea-solana', slug: 'lawbnexus', chain: 'solana' },
];
const MINE = 'mine';

const STOCK_STICKERS = [
  '/images/sticker1.png',
  '/images/sticker2.png',
  '/images/sticker3.png',
  '/images/sticker4.png',
  '/images/sticker5.png',
];

const MAX_STICKERS = 8;
const MAX_TEXTS = 8;
/** Meme pixel space: always this wide; the height comes from the picture. */
const MEME_W = 1080;
const MIN_H = 360;
const MAX_H = 2400;
/** Text sizes run 10..100 as tuned on a 400px preview; K carries them into meme pixels. */
const K = MEME_W / 400;
const LINE = 1.12;
const SHARE_TEXT = 'there is no meme i lawb you';
/** Wartime blood is drawn in blocks this big: the same as the Pixelate effect on the meme, */
const WAR_BLOCK = Math.round(4 * K);
/** and this many CSS px on the window around it. */
const PAGE_BLOCK = 5;

type FontId = 'impact' | 'arial';
const FONTS: Record<FontId, { label: string; css: string; weight: string }> = {
  impact: { label: 'Impact', css: 'Impact, Anton, Haettenschweiler, "Arial Narrow Bold", sans-serif', weight: '' },
  arial: { label: 'Arial', css: 'Arial, Helvetica, sans-serif', weight: 'bold ' },
};

interface TextLayer {
  id: string;
  kind: 'text';
  label: string;
  text: string;
  /** centre and box, as fractions of the meme's width / height */
  cx: number;
  cy: number;
  w: number;
  h: number;
  rot: number;
  /** largest size (10..100); long text shrinks to stay inside the box */
  size: number;
  fill: string;
  stroke: string;
  caps: boolean;
  font: FontId;
  valign: 'top' | 'middle' | 'bottom';
}

interface StickerLayer {
  id: string;
  kind: 'sticker';
  src: string;
  cx: number;
  cy: number;
  /** width as a fraction of the meme's width; height follows the image */
  w: number;
  rot: number;
}

type Layer = TextLayer | StickerLayer;

interface Thumb {
  key: string;
  thumb: string;
  full: string;
}

const newText = (label: string, patch: Partial<TextLayer>): TextLayer => ({
  id: uuidv4(),
  kind: 'text',
  label,
  text: '',
  cx: 0.5,
  cy: 0.5,
  w: 0.6,
  h: 0.2,
  rot: 0,
  size: 50,
  fill: '#ffffff',
  stroke: '#000000',
  caps: true,
  font: 'impact',
  valign: 'middle',
  ...patch,
});

const defaultTexts = (): TextLayer[] => [
  newText('Top text', { cy: 0.13, w: 0.96, h: 0.22, valign: 'top' }),
  newText('Bottom text', { cy: 0.87, w: 0.96, h: 0.22, valign: 'bottom' }),
];

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

const fallbackWrapWords = (text: string, maxWidth: number, ctx: CanvasRenderingContext2D): string[] => {
  const words = text.trim().split(/\s+/);
  if (!words.length || !words[0]) return [];
  const lines: string[] = [];
  let currentLine = words[0];
  for (let i = 1; i < words.length; i++) {
    const testLine = `${currentLine} ${words[i]}`;
    if (ctx.measureText(testLine).width < maxWidth) {
      currentLine = testLine;
    } else {
      lines.push(currentLine);
      currentLine = words[i];
    }
  }
  if (currentLine) lines.push(currentLine);
  return lines;
};

const wrapTextWithPretext = (text: string, font: string, maxWidth: number, fallbackCtx: CanvasRenderingContext2D): string[] => {
  const normalized = text.trim();
  if (!normalized) return [];
  try {
    const prepared = prepareWithSegments(normalized, font);
    const { lines } = layoutWithLines(prepared, maxWidth, 1);
    const wrapped = lines.map((line) => line.text.trim()).filter((line) => line.length > 0);
    if (wrapped.length > 0) return wrapped;
  } catch {
    // Fall through to plain word wrap on any layout issue.
  }
  return fallbackWrapWords(normalized, maxWidth, fallbackCtx);
};

/** Largest size (up to the layer's own) at which the text fits its box. */
function fitText(ctx: CanvasRenderingContext2D, layer: TextLayer, boxW: number, boxH: number) {
  const text = layer.caps ? layer.text.toUpperCase() : layer.text;
  const { css, weight } = FONTS[layer.font];
  const attempt = (size: number) => {
    const font = `${weight}${size}px ${css}`;
    ctx.font = font;
    const lines = wrapTextWithPretext(text, font, boxW, ctx);
    const fits = lines.length * size * LINE <= boxH && lines.every((line) => ctx.measureText(line).width <= boxW);
    return { size, font, lines, fits };
  };
  let hi = Math.max(8, Math.round(layer.size * K));
  let best = attempt(hi);
  if (best.fits) return best;
  let lo = 8;
  best = attempt(lo);
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    const t = attempt(mid);
    if (t.fits) {
      lo = mid;
      best = t;
    } else {
      hi = mid;
    }
  }
  return best;
}

/**
 * The canvas needs CORS-clean pixels and none of the NFT image hosts send them
 * (ipfs.io / scatter.art also 429 browsers), so every remote image is fetched
 * through our own same-origin proxy (functions/image-proxy.js). Local uploads
 * (blob:/data:) are drawn directly.
 */
function proxied(url: string): string {
  if (/^(blob:|data:|\/)/.test(url)) return url;
  return `/.netlify/functions/image-proxy?url=${encodeURIComponent(url)}`;
}

/** Alchemy's CDN resizes on request: ask for what we show, not the multi-MB original. */
function sized(url: string, px: number): string {
  const m = url.match(/^https:\/\/nft2-cdn\.alchemy\.com\/(?!cdn-cgi\/)(.+)$/);
  return m ? `https://nft2-cdn.alchemy.com/cdn-cgi/image/width=${px},height=${px},fit=scale-down/${m[1]}` : url;
}

function rawNftImageUrl(nft: Partial<NFT> & Record<string, any>): string | null {
  // Prefer a CDN copy (Alchemy hands back image_url) over the raw ipfs:// in `image`.
  const direct = nft.image_url || nft.image_url_shrunk || nft.image || nft.old_image_url;
  if (typeof direct === 'string' && direct.trim()) return ipfsToHttp(direct.trim());

  // Some providers embed image only in stringified metadata.
  const rawMeta = nft.metadata;
  if (typeof rawMeta === 'string' && rawMeta.trim()) {
    try {
      const parsed = JSON.parse(rawMeta);
      const metaImage = parsed?.image || parsed?.image_url || parsed?.imageUrl;
      if (typeof metaImage === 'string' && metaImage.trim()) return ipfsToHttp(metaImage.trim());
    } catch {
      // ignore malformed metadata payloads
    }
  }
  return null;
}

function toThumbs(nfts: NFT[] | undefined | null): Thumb[] {
  const out: Thumb[] = [];
  const seen = new Set<string>();
  for (const nft of nfts || []) {
    const raw = rawNftImageUrl(nft as any);
    if (!raw || seen.has(raw)) continue;
    seen.add(raw);
    out.push({ key: raw, thumb: sized(raw, 120), full: proxied(sized(raw, MEME_W)) });
  }
  return out;
}

function applyDeepFry(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const imageData = ctx.getImageData(0, 0, w, h);
  const data = imageData.data;
  const saturation = 1.8;
  const sharpness = 1.3;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const avg = (r + g + b) / 3;
    // Boost saturation with a warm bias, then brighten. Uint8ClampedArray clamps.
    data[i] = Math.min(255, avg + (r - avg) * saturation) * sharpness;
    data[i + 1] = Math.min(255, avg + (g - avg) * saturation * 0.7) * sharpness;
    data[i + 2] = Math.min(255, avg + (b - avg) * saturation * 0.4) * sharpness;
  }
  ctx.putImageData(imageData, 0, 0);
}

function applyPixelate(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const block = Math.round(4 * K);
  const imageData = ctx.getImageData(0, 0, w, h);
  const px = new Uint32Array(imageData.data.buffer);
  for (let y = 0; y < h; y += block) {
    for (let x = 0; x < w; x += block) {
      const c = px[y * w + x];
      const yEnd = Math.min(h, y + block);
      const xEnd = Math.min(w, x + block);
      for (let py = y; py < yEnd; py++) px.fill(c, py * w + x, py * w + xEnd);
    }
  }
  ctx.putImageData(imageData, 0, 0);
}

function applyGrain(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const imageData = ctx.getImageData(0, 0, w, h);
  const data = imageData.data;
  for (let i = 0; i < data.length; i += 4) {
    const noise = (Math.random() - 0.5) * 50;
    data[i] += noise;
    data[i + 1] += noise;
    data[i + 2] += noise;
  }
  ctx.putImageData(imageData, 0, 0);
}

/** Phones without Impact (Android) get Anton, its open look-alike, instead of a plain sans. */
let memeFontReady: Promise<void> | null = null;
function ensureMemeFont(): Promise<void> {
  if (memeFontReady) return memeFontReady;
  memeFontReady = (async () => {
    try {
      const ctx = document.createElement('canvas').getContext('2d');
      if (!ctx) return;
      const probe = 'MEME lawb 123';
      ctx.font = '40px monospace';
      const base = ctx.measureText(probe).width;
      ctx.font = '40px Impact, monospace';
      if (ctx.measureText(probe).width !== base) return; // Impact is installed
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = 'https://fonts.googleapis.com/css2?family=Anton&display=swap';
      document.head.appendChild(link);
      await new Promise((resolve) => {
        link.onload = resolve;
        link.onerror = resolve;
      });
      await (document as any).fonts?.load?.('40px Anton');
    } catch {
      // a plain sans is still readable
    }
  })();
  return memeFontReady;
}

function MemeGenerator() {
  const classes = useStyles();
  const connectionDisplay = useConnectionDisplay();
  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const mainRef = useRef<HTMLDivElement>(null);
  const bloodRef = useRef<HTMLCanvasElement>(null);
  const fxRef = useRef<HTMLCanvasElement>(null);

  const [box, setBox] = useState({ w: 0, h: 0 });
  const [status, setStatus] = useState('');

  // picture
  const [source, setSource] = useState(NFT_COLLECTIONS[0].id);
  const [thumbs, setThumbs] = useState<Thumb[]>([]);
  const [nextPage, setNextPage] = useState<string | undefined>();
  const [loadingList, setLoadingList] = useState(false);
  const [listNote, setListNote] = useState('');
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [pickedKey, setPickedKey] = useState<string | null>(null);
  const [baseImg, setBaseImg] = useState<HTMLImageElement | null>(null);
  const [loadingImg, setLoadingImg] = useState(false);
  const [turns, setTurns] = useState(0);

  // text boxes + stickers
  const [layers, setLayers] = useState<Layer[]>(defaultTexts);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [openSettings, setOpenSettings] = useState<string | null>(null);
  const stickerImgs = useRef(new Map<string, HTMLImageElement>());
  const [tick, setTick] = useState(0);

  // effects
  const [deepFry, setDeepFry] = useState(false);
  const [pixelate, setPixelate] = useState(false);
  const [grain, setGrain] = useState(false);

  const [showShare, setShowShare] = useState(false);

  // wartime: splats baked into the meme, and splats on the window around it
  const [memeSplats, setMemeSplats] = useState<Splat[]>([]);
  const pageSplats = useRef<Splat[]>([]);
  const [firing, setFiring] = useState(false);
  const stopWar = useRef<(() => void) | null>(null);

  const texts = layers.filter((l): l is TextLayer => l.kind === 'text');
  const stickerCount = layers.length - texts.length;

  // ---- layout: follow the size of the window we sit in ----
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      setBox((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const visible = box.w > 0 && box.h > 0;
  const coarse = typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(pointer: coarse)').matches;

  // meme pixel space
  const srcW = baseImg ? (turns % 2 ? baseImg.naturalHeight : baseImg.naturalWidth) : 1;
  const srcH = baseImg ? (turns % 2 ? baseImg.naturalWidth : baseImg.naturalHeight) : 1;
  const memeH = baseImg ? clamp(Math.round((MEME_W * srcH) / srcW), MIN_H, MAX_H) : MEME_W;

  const infoH = coarse ? 32 : 26;
  const pad = coarse ? 18 : 12;
  const panelW = clamp(Math.round(box.w * 0.44), 300, 400);
  const mainH = Math.max(0, box.h - infoH);
  // Tall layout: the controls get the room they need, the picture gets the rest
  // (never less than 46% of the height, never taller than the window is wide).
  const stackH = clamp(mainH - (coarse ? 640 : 560), Math.round(mainH * 0.46), Math.max(150, box.w));
  // Picture beside the controls or above them: whichever shows a square picture
  // larger in this window. Decided on a square so it does not flip per picture.
  const side = box.w >= 560 && Math.min(box.w - panelW, mainH) >= Math.min(box.w, stackH);
  const workW = side ? box.w - panelW : box.w;
  const workH = side ? mainH : stackH;
  const scale = Math.max(0.02, Math.min((workW - pad * 2 - 4) / MEME_W, (workH - pad * 2 - 4) / memeH));
  const stageW = Math.floor(MEME_W * scale);
  const stageH = Math.floor(memeH * scale);

  // ---- fonts ----
  useEffect(() => {
    if (!visible) return;
    let dead = false;
    void ensureMemeFont().then(() => {
      if (!dead) setTick((t) => t + 1);
    });
    return () => {
      dead = true;
    };
  }, [visible]);

  // ---- the picture list (only once the window is actually open) ----
  const walletKey = connectionDisplay.connected ? `${connectionDisplay.namespace}:${connectionDisplay.address}` : '';
  useEffect(() => {
    if (!visible) return;
    let dead = false;
    setThumbs([]);
    setNextPage(undefined);
    setListNote('');
    setLoadingList(true);
    (async () => {
      let nfts: NFT[] = [];
      let pageKey: string | undefined;
      if (source === MINE) {
        const owner = connectionDisplay.address;
        if (!connectionDisplay.connected || !owner) {
          if (!dead) setListNote('Connect your wallet to see your NFTs here.');
          return;
        }
        if (connectionDisplay.namespace === 'solana') {
          const resp = await getOpenSeaSolanaNFTsByOwner(owner, 200);
          nfts = resp.data.filter((nft) => {
            const collection = String(nft.collection_id || '').toLowerCase();
            return collection === 'lawbstation' || collection === 'lawbnexus';
          });
        } else {
          for (const collection of NFT_COLLECTIONS.filter((c) => c.api !== 'opensea-solana')) {
            try {
              const resp =
                collection.api === 'opensea'
                  ? await getOpenSeaNFTs(collection.slug, 40, owner)
                  : await getCollectionNFTs(collection.slug, 1, 40, owner);
              nfts.push(...resp.data);
            } catch (err) {
              console.warn('[MemeGenerator] Failed to fetch owned NFTs for', collection.slug, err);
            }
          }
        }
        if (!dead && !nfts.length) setListNote('No Lawb NFTs found in this wallet.');
      } else {
        const collection = NFT_COLLECTIONS.find((c) => c.id === source) || NFT_COLLECTIONS[0];
        const contract = (collection as { contract?: { address: string; chainId: number } }).contract;
        if (contract) {
          const resp = await getAlchemyNFTsForCollection(contract.address, 50, contract.chainId);
          nfts = resp.data;
          pageKey = resp.pageKey;
        } else if (collection.api === 'opensea-solana') {
          nfts = (await getOpenSeaSolanaNFTs(collection.slug, 50)).data;
        } else {
          nfts = (await getCollectionNFTs(collection.slug, 1, 50)).data;
        }
        if (!dead && !nfts.length) setListNote(`Nothing to show from ${collection.name} right now.`);
      }
      if (dead) return;
      setThumbs(toThumbs(nfts));
      setNextPage(pageKey);
    })()
      .catch((err) => {
        console.error('[MemeGenerator] Error fetching NFTs:', err);
        if (!dead) setListNote('Could not load these right now. Try again in a moment.');
      })
      .finally(() => {
        if (!dead) setLoadingList(false);
      });
    return () => {
      dead = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, source, source === MINE ? walletKey : '']);

  const loadMore = async () => {
    const collection = NFT_COLLECTIONS.find((c) => c.id === source);
    const contract = (collection as { contract?: { address: string; chainId: number } } | undefined)?.contract;
    if (!contract || !nextPage || loadingList) return;
    setLoadingList(true);
    try {
      const resp = await getAlchemyNFTsForCollection(contract.address, 50, contract.chainId, nextPage);
      setThumbs((prev) => {
        const have = new Set(prev.map((t) => t.key));
        return [...prev, ...toThumbs(resp.data).filter((t) => !have.has(t.key))];
      });
      setNextPage(resp.pageKey);
    } catch (err) {
      console.error('[MemeGenerator] Error fetching more NFTs:', err);
      setStatus('Could not load more right now.');
    } finally {
      setLoadingList(false);
    }
  };

  const pickThumb = (t: Thumb) => {
    setPickedKey(t.key);
    setImageUrl(t.full);
    setTurns(0);
  };

  const pickRandom = () => {
    if (!thumbs.length) return;
    const pool = thumbs.length > 1 ? thumbs.filter((t) => t.key !== pickedKey) : thumbs;
    pickThumb(pool[Math.floor(Math.random() * pool.length)]);
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setPickedKey(null);
      setImageUrl(URL.createObjectURL(file));
      setTurns(0);
    }
    e.target.value = '';
  };

  useEffect(() => {
    if (!imageUrl) {
      setBaseImg(null);
      setLoadingImg(false);
      return;
    }
    let dead = false;
    const img = new window.Image();
    img.crossOrigin = 'anonymous';
    setLoadingImg(true);
    img.onload = () => {
      if (dead) return;
      setBaseImg(img);
      setLoadingImg(false);
      setStatus('');
    };
    img.onerror = () => {
      if (dead) return;
      setLoadingImg(false);
      setStatus('That picture did not load. Try another one.');
    };
    img.src = imageUrl;
    return () => {
      dead = true;
    };
  }, [imageUrl]);

  // ---- layers ----
  const patchLayer = (id: string, patch: Partial<TextLayer> | Partial<StickerLayer>) =>
    setLayers((prev) => prev.map((l) => (l.id === id ? ({ ...l, ...patch } as Layer) : l)));

  const removeLayer = (id: string) => {
    setLayers((prev) => prev.filter((l) => l.id !== id));
    setSelectedId((cur) => (cur === id ? null : cur));
    setOpenSettings((cur) => (cur === id ? null : cur));
  };

  const addText = () => {
    if (texts.length >= MAX_TEXTS) return;
    const used = new Set(texts.map((t) => t.label));
    let n = texts.length + 1;
    while (used.has(`Text #${n}`)) n++;
    const layer = newText(`Text #${n}`, { cy: 0.5 + ((layers.length % 4) - 1.5) * 0.06 });
    setLayers((prev) => [...prev, layer]);
    setSelectedId(layer.id);
  };

  const stickerAspect = (src: string) => {
    const img = stickerImgs.current.get(src);
    return img && img.naturalWidth ? img.naturalHeight / img.naturalWidth : 1;
  };

  const addSticker = (src: string) => {
    if (stickerCount >= MAX_STICKERS) {
      setStatus(`${MAX_STICKERS} stickers max. Remove one first.`);
      return;
    }
    if (!stickerImgs.current.has(src)) {
      const img = new window.Image();
      img.onload = () => setTick((t) => t + 1);
      img.src = src;
      stickerImgs.current.set(src, img);
    }
    const layer: StickerLayer = { id: uuidv4(), kind: 'sticker', src, cx: 0.5 + ((layers.length % 4) - 1.5) * 0.06, cy: 0.5, w: 0.25, rot: 0 };
    setLayers((prev) => [...prev, layer]);
    setSelectedId(layer.id);
    setStatus(baseImg ? 'Drag it. Handles turn and resize.' : 'Stickers show once you pick a picture.');
  };

  const handleStickerUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) addSticker(URL.createObjectURL(file));
    e.target.value = '';
  };

  /** A layer's box in meme pixels. */
  const rectOf = (l: Layer) => {
    const w = l.w * MEME_W;
    const h = l.kind === 'text' ? l.h * memeH : w * stickerAspect(l.src);
    return { cx: l.cx * MEME_W, cy: l.cy * memeH, w, h };
  };

  // ---- drawing (synchronous: every image is already loaded) ----
  const draw = useCallback(
    (canvas: HTMLCanvasElement) => {
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;
      const W = canvas.width;
      const H = canvas.height;
      ctx.clearRect(0, 0, W, H);

      if (!baseImg) {
        ctx.fillStyle = '#8b0000';
        ctx.fillRect(0, 0, W, H);
        const size = Math.floor(W * 0.06);
        const font = `${size}px ${FONTS.impact.css}`;
        ctx.font = font;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineJoin = 'round';
        ctx.lineWidth = size * 0.12;
        ctx.strokeStyle = '#000';
        ctx.fillStyle = '#fff';
        const lines = wrapTextWithPretext('ADD IMAGE OR SELECT RANDOM LAWB FROM COLLECTIONS', font, W - 40 * K, ctx);
        const top = (H - lines.length * size * 1.2) / 2;
        lines.forEach((line, i) => {
          const y = top + (i + 0.5) * size * 1.2;
          ctx.strokeText(line, W / 2, y);
          ctx.fillText(line, W / 2, y);
        });
        drawPixelSplats(ctx, memeSplats.map((s) => ({ ...s, x: s.x * W, y: s.y * H, r: s.r * W })), W, H, WAR_BLOCK);
        return;
      }

      // Picture: its own shape, turned in quarter steps; cropped only at the extremes.
      const odd = turns % 2 === 1;
      const dw = odd ? H : W;
      const dh = odd ? W : H;
      const iw = baseImg.naturalWidth;
      const ih = baseImg.naturalHeight;
      const cropW = Math.min(iw, (ih * dw) / dh);
      const cropH = Math.min(ih, (iw * dh) / dw);
      ctx.save();
      ctx.translate(W / 2, H / 2);
      ctx.rotate((turns * Math.PI) / 2);
      ctx.drawImage(baseImg, (iw - cropW) / 2, (ih - cropH) / 2, cropW, cropH, -dw / 2, -dh / 2, dw, dh);
      ctx.restore();

      for (const layer of layers) {
        const w = layer.w * W;
        ctx.save();
        ctx.translate(layer.cx * W, layer.cy * H);
        ctx.rotate((layer.rot * Math.PI) / 180);
        if (layer.kind === 'sticker') {
          const img = stickerImgs.current.get(layer.src);
          if (img && img.complete && img.naturalWidth) {
            const h = (w * img.naturalHeight) / img.naturalWidth;
            ctx.drawImage(img, -w / 2, -h / 2, w, h);
          }
        } else if (layer.text.trim()) {
          const h = layer.h * H;
          const { size, font, lines } = fitText(ctx, layer, w, h);
          const blockH = lines.length * size * LINE;
          const top = layer.valign === 'top' ? -h / 2 : layer.valign === 'bottom' ? h / 2 - blockH : -blockH / 2;
          ctx.font = font;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.lineJoin = 'round';
          ctx.lineWidth = Math.max(3, size * 0.13);
          ctx.strokeStyle = layer.stroke;
          ctx.fillStyle = layer.fill;
          lines.forEach((line, i) => {
            const y = top + (i + 0.5) * size * LINE;
            ctx.strokeText(line, 0, y);
            ctx.fillText(line, 0, y);
          });
        }
        ctx.restore();
      }

      // wartime hits land on top of the picture, its text and its stickers
      drawPixelSplats(ctx, memeSplats.map((s) => ({ ...s, x: s.x * W, y: s.y * H, r: s.r * W })), W, H, WAR_BLOCK);

      try {
        if (deepFry) applyDeepFry(ctx, W, H);
        if (pixelate) applyPixelate(ctx, W, H);
        if (grain) applyGrain(ctx, W, H);
      } catch (error: unknown) {
        console.warn('[MemeGenerator] effects need CORS-clean pixels', error);
      }
    },
    // tick: a sticker image or the meme font finished loading
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [baseImg, turns, layers, memeSplats, deepFry, pixelate, grain, tick]
  );

  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      if (canvasRef.current) draw(canvasRef.current);
    });
    return () => cancelAnimationFrame(raf);
  }, [draw, memeH]);

  // ---- wartime ----
  const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;
  const warW = Math.max(1, Math.round(box.w * dpr));
  const warH = Math.max(1, Math.round(box.h * dpr));

  const paintPage = () => {
    const ctx = bloodRef.current?.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.save();
    // the window's blood never covers the meme: the meme is the shooter
    const rr = rootRef.current?.getBoundingClientRect();
    const sr = stageRef.current?.getBoundingClientRect();
    if (rr && sr && rr.width && rr.height && sr.width) {
      const kx = box.w / rr.width;
      const ky = box.h / rr.height;
      ctx.beginPath();
      ctx.rect(0, 0, box.w, box.h);
      ctx.rect((sr.left - rr.left) * kx, (sr.top - rr.top) * ky, sr.width * kx, sr.height * ky);
      ctx.clip('evenodd');
    }
    drawPixelSplats(ctx, pageSplats.current.map((s) => ({ ...s, x: s.x * box.w, y: s.y * box.h })), box.w, box.h, PAGE_BLOCK);
    ctx.restore();
  };

  // the window's blood follows the window's size (a new size clears the canvas)
  useEffect(() => {
    paintPage();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [warW, warH]);

  useEffect(() => () => stopWar.current?.(), []);

  const fireWartime = () => {
    const root = rootRef.current;
    const fxCtx = fxRef.current?.getContext('2d');
    if (firing || !root || !fxCtx || !bloodRef.current) return;
    setFiring(true);
    setSelectedId(null);
    setStatus('');
    const ac = warAudio();
    const W = box.w;
    const H = box.h;
    const rr = root.getBoundingClientRect();
    const sr = stageRef.current?.getBoundingClientRect();
    // rects in window px (the root may be CSS-scaled; work in its own px)
    const sx = rr.width ? W / rr.width : 1;
    const sy = rr.height ? H / rr.height : 1;
    const target = sr && sr.width > 0 ? { x: (sr.left - rr.left) * sx, y: (sr.top - rr.top) * sy, w: sr.width * sx, h: sr.height * sy } : null;
    const shots = planShots(W, H, target);
    // every shot lands off the meme: the less room around it, the smaller the splats
    const pageShrink = target ? clamp(Math.sqrt(1 - (target.w * target.h) / (W * H)) * 1.1, 0.55, 1) : 1;
    const end = shots[shots.length - 1].t + 700;
    const still = !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const muzzle = { x: W * 0.86, y: H + 20 };
    const cross = { x: W / 2, y: H * 0.6 };
    const marks: { x: number; y: number; at: number }[] = [];
    let next = 0;
    let shake = 0;
    let hurt = 0;
    let raf = 0;
    const t0 = performance.now();

    const hit = (x: number, y: number, at: number) => {
      if (ac) gunshot(ac);
      shake = 9;
      hurt = Math.min(0.55, hurt + 0.12);
      marks.push({ x, y, at });
      const seed = Math.floor(Math.random() * 2 ** 31);
      // the window takes the hit; the meme is the shooter and gets the back-spatter
      const s = { x: x / W, y: y / H, r: Math.min(W, H) * (0.035 + Math.random() * 0.045) * pageShrink, seed };
      pageSplats.current.push(s);
      paintPage();
      if (target && Math.random() < 0.55) {
        const r = 0.04 + Math.random() * 0.05;
        let mx = 0.06 + Math.random() * 0.88;
        let my = 0.06 + Math.random() * 0.88;
        // keep the face clear: spatter near it is pushed out past its edge
        let ex = (mx - FACE.cx) / FACE.rx;
        let ey = (my - FACE.cy) / FACE.ry;
        const d = Math.hypot(ex, ey);
        const need = 1 + (1.1 * r) / Math.min(FACE.rx, FACE.ry);
        if (d < need) {
          if (d < 0.01) {
            const a = Math.random() * Math.PI * 2;
            ex = Math.cos(a);
            ey = Math.sin(a);
          }
          const k = need / Math.max(0.01, Math.hypot(ex, ey));
          mx = clamp(FACE.cx + ex * k * FACE.rx, 0, 1);
          my = clamp(FACE.cy + ey * k * FACE.ry, 0, 1);
        }
        // it flies from where the shot landed toward the shooter
        const hx = (x - target.x) / target.w;
        const hy = (y - target.y) / target.h;
        const above = my < FACE.cy && Math.abs(mx - FACE.cx) < FACE.rx + r;
        const sp: Splat = { x: mx, y: my, r, seed: seed ^ 0x5f3759df, dir: Math.atan2(my - hy, mx - hx), drips: !above, kind: 'spatter' };
        setMemeSplats((prev) => [...prev, sp]);
      }
    };

    const clearFx = () => {
      fxCtx.setTransform(1, 0, 0, 1, 0, 0);
      fxCtx.clearRect(0, 0, fxCtx.canvas.width, fxCtx.canvas.height);
      if (mainRef.current) mainRef.current.style.transform = '';
    };

    const frame = (now: number) => {
      const el = now - t0;
      while (next < shots.length && shots[next].t <= el) {
        hit(shots[next].x, shots[next].y, el);
        next++;
      }
      const aim = shots[Math.min(next, shots.length - 1)];
      cross.x += (aim.x - cross.x) * 0.45;
      cross.y += (aim.y - cross.y) * 0.45;

      fxCtx.setTransform(1, 0, 0, 1, 0, 0);
      fxCtx.clearRect(0, 0, fxCtx.canvas.width, fxCtx.canvas.height);
      fxCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // taking fire: red at the edges
      if (hurt > 0.01) {
        const v = fxCtx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.25, W / 2, H / 2, Math.max(W, H) * 0.75);
        v.addColorStop(0, 'rgba(160,0,0,0)');
        v.addColorStop(1, `rgba(160,0,0,${hurt})`);
        fxCtx.fillStyle = v;
        fxCtx.fillRect(0, 0, W, H);
      }

      const last = marks[marks.length - 1];
      if (last && el - last.at < 60) {
        // tracer + muzzle flash
        fxCtx.strokeStyle = 'rgba(255,230,140,0.9)';
        fxCtx.lineWidth = 2;
        fxCtx.beginPath();
        fxCtx.moveTo(muzzle.x, muzzle.y);
        fxCtx.lineTo(last.x, last.y);
        fxCtx.stroke();
        const f = fxCtx.createRadialGradient(muzzle.x, muzzle.y - 20, 0, muzzle.x, muzzle.y - 20, Math.min(W, H) * 0.22);
        f.addColorStop(0, 'rgba(255,255,220,0.95)');
        f.addColorStop(0.3, 'rgba(255,190,60,0.7)');
        f.addColorStop(1, 'rgba(255,120,0,0)');
        fxCtx.fillStyle = f;
        fxCtx.fillRect(0, 0, W, H);
      }

      // hitmarkers
      for (const m of marks) {
        const age = el - m.at;
        if (age > 220) continue;
        fxCtx.globalAlpha = 1 - age / 220;
        fxCtx.strokeStyle = '#fff';
        fxCtx.lineWidth = 2;
        for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
          fxCtx.beginPath();
          fxCtx.moveTo(m.x + dx * 5, m.y + dy * 5);
          fxCtx.lineTo(m.x + dx * 11, m.y + dy * 11);
          fxCtx.stroke();
        }
        fxCtx.globalAlpha = 1;
      }

      // crosshair
      if (next < shots.length) {
        const gap = 7 + shake * 1.2;
        fxCtx.lineCap = 'square';
        for (const [w, c] of [[4, '#000'], [2, '#ff2020']] as const) {
          fxCtx.lineWidth = w;
          fxCtx.strokeStyle = c;
          fxCtx.beginPath();
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            fxCtx.moveTo(cross.x + dx * gap, cross.y + dy * gap);
            fxCtx.lineTo(cross.x + dx * (gap + 10), cross.y + dy * (gap + 10));
          }
          fxCtx.stroke();
        }
      }

      if (mainRef.current && !still) {
        mainRef.current.style.transform = shake > 0.3 ? `translate(${(Math.random() - 0.5) * shake}px, ${(Math.random() - 0.5) * shake}px)` : '';
      }
      shake *= 0.82;
      hurt *= 0.96;

      if (el < end) {
        raf = requestAnimationFrame(frame);
      } else {
        stopWar.current = null;
        clearFx();
        setFiring(false);
        setStatus('Reset cleans up the mess.');
      }
    };
    stopWar.current = () => {
      cancelAnimationFrame(raf);
      stopWar.current = null;
      clearFx();
      setFiring(false);
    };
    raf = requestAnimationFrame(frame);
  };

  const clearWar = () => {
    stopWar.current?.();
    pageSplats.current = [];
    setMemeSplats([]);
    const ctx = bloodRef.current?.getContext('2d');
    if (ctx) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    }
  };

  // ---- dragging on the picture: one pointer path for mouse, touch and pen ----
  const toMeme = (clientX: number, clientY: number) => {
    const rect = stageRef.current!.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) / rect.width) * MEME_W,
      y: ((clientY - rect.top) / rect.height) * memeH,
    };
  };

  const beginDrag = (e: React.PointerEvent<HTMLElement>, onMove: (pt: { x: number; y: number }) => void) => {
    e.preventDefault();
    e.stopPropagation();
    const el = e.currentTarget;
    const pointerId = e.pointerId;
    try {
      el.setPointerCapture(pointerId);
    } catch {
      /* capture is a nicety */
    }
    const move = (ev: PointerEvent) => {
      if (ev.pointerId === pointerId) onMove(toMeme(ev.clientX, ev.clientY));
    };
    const end = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  };

  const startMove = (e: React.PointerEvent<HTMLElement>, l: Layer) => {
    setSelectedId(l.id);
    const start = toMeme(e.clientX, e.clientY);
    beginDrag(e, (pt) =>
      patchLayer(l.id, {
        cx: clamp(l.cx + (pt.x - start.x) / MEME_W, 0, 1),
        cy: clamp(l.cy + (pt.y - start.y) / memeH, 0, 1),
      })
    );
  };

  const startRotate = (e: React.PointerEvent<HTMLElement>, l: Layer) => {
    const r = rectOf(l);
    const angleOf = (pt: { x: number; y: number }) => (Math.atan2(pt.y - r.cy, pt.x - r.cx) * 180) / Math.PI;
    const startAngle = angleOf(toMeme(e.clientX, e.clientY));
    beginDrag(e, (pt) => {
      const rot = l.rot + angleOf(pt) - startAngle;
      const norm = ((rot % 360) + 540) % 360 - 180;
      patchLayer(l.id, { rot: Math.abs(norm) < 3 ? 0 : norm }); // snaps level
    });
  };

  const startResize = (e: React.PointerEvent<HTMLElement>, l: Layer) => {
    const r = rectOf(l);
    const start = toMeme(e.clientX, e.clientY);
    const startDist = Math.max(1, Math.hypot(start.x - r.cx, start.y - r.cy));
    const a = (-l.rot * Math.PI) / 180;
    beginDrag(e, (pt) => {
      const dx = pt.x - r.cx;
      const dy = pt.y - r.cy;
      if (l.kind === 'sticker') {
        patchLayer(l.id, { w: clamp((l.w * Math.hypot(dx, dy)) / startDist, 0.04, 2) });
      } else {
        // the box grows about its centre, along its own (turned) axes
        const lx = Math.abs(dx * Math.cos(a) - dy * Math.sin(a));
        const ly = Math.abs(dx * Math.sin(a) + dy * Math.cos(a));
        patchLayer(l.id, { w: clamp((2 * lx) / MEME_W, 0.1, 1.5), h: clamp((2 * ly) / memeH, 0.05, 1.5) });
      }
    });
  };

  // ---- save / share ----
  const getMemeBlob = (): Promise<Blob | null> =>
    new Promise((resolve) => {
      const canvas = canvasRef.current;
      if (!canvas || !baseImg) return resolve(null);
      try {
        canvas.toBlob((blob) => resolve(blob), 'image/png');
      } catch {
        resolve(null);
      }
    });

  const needImage = () => setStatus('Pick a picture first.');

  const handleSave = async () => {
    const blob = await getMemeBlob();
    if (!blob) return needImage();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.download = 'meme.png';
    link.href = url;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    setStatus(`Saved meme.png (${MEME_W} x ${memeH}).`);
  };

  /** true = the native share sheet took it (or the user closed it). */
  const shareNative = async (blob: Blob): Promise<boolean> => {
    const file = new File([blob], 'meme.png', { type: 'image/png' });
    const nav: any = navigator;
    if (!(nav.share && nav.canShare && nav.canShare({ files: [file] }))) return false;
    try {
      await nav.share({ title: 'Lawb Meme', text: SHARE_TEXT, files: [file] });
      return true;
    } catch (e) {
      return (e as DOMException)?.name === 'AbortError';
    }
  };

  /** Share: the phone's own share sheet with the image attached; elsewhere, the four sites. */
  const handleShareButton = async () => {
    const blob = await getMemeBlob();
    if (!blob) return needImage();
    if (await shareNative(blob)) return;
    setShowShare((v) => !v);
  };

  const handleShare = async (platform: 'x' | 'telegram' | 'base' | 'farcaster') => {
    const blob = await getMemeBlob();
    if (!blob) return needImage();
    try {
      await navigator.clipboard?.writeText(SHARE_TEXT);
    } catch {
      // ignore clipboard errors
    }
    const blobUrl = URL.createObjectURL(blob);
    window.open(blobUrl, '_blank');
    setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);

    const text = encodeURIComponent(SHARE_TEXT);
    const target = {
      x: { url: `https://twitter.com/intent/tweet?text=${text}`, where: 'the X composer' },
      telegram: { url: `https://t.me/share/url?url=${encodeURIComponent(window.location.href)}&text=${text}`, where: 'Telegram' },
      base: { url: 'https://www.base.org/', where: 'your Base-connected app' },
      farcaster: { url: `https://warpcast.com/~/compose?text=${text}`, where: 'Farcaster' },
    }[platform];
    window.open(target.url, '_blank');
    setStatus(`Text copied, image opened in a new tab. Attach it in ${target.where}.`);
  };

  const handleReset = () => {
    setImageUrl(null);
    setPickedKey(null);
    setTurns(0);
    setLayers(defaultTexts());
    setSelectedId(null);
    setOpenSettings(null);
    setDeepFry(false);
    setPixelate(false);
    setGrain(false);
    setShowShare(false);
    clearWar();
    setStatus('');
  };

  const busy = loadingImg;
  const gripOffset = coarse ? -15 : -8;
  const canLoadMore = !!nextPage && source !== MINE;

  return (
    <div className={classes.root} ref={rootRef}>
      <div ref={mainRef} className={classes.main} style={{ flexDirection: side ? 'row' : 'column' }}>
        <div className={classes.workArea} style={{ width: workW, height: side ? undefined : workH, alignSelf: side ? 'stretch' : undefined }}>
          <div
            ref={stageRef}
            className={classes.stage}
            style={{ width: stageW, height: stageH }}
            onPointerDown={() => setSelectedId(null)}
            onContextMenu={(e) => e.preventDefault()}
          >
            <canvas ref={canvasRef} width={MEME_W} height={memeH} className={classes.canvas} />
            {baseImg &&
              layers.map((layer) => {
                const on = selectedId === layer.id;
                const empty = layer.kind === 'text' && !layer.text.trim();
                if (empty && !on) return null;
                const r = rectOf(layer);
                return (
                  <div
                    key={layer.id}
                    className={`${classes.layerBox} ${on ? classes.layerBoxOn : ''}`}
                    style={{
                      left: `${layer.cx * 100}%`,
                      top: `${layer.cy * 100}%`,
                      width: `${(r.w / MEME_W) * 100}%`,
                      height: `${(r.h / memeH) * 100}%`,
                      transform: `translate(-50%, -50%) rotate(${layer.rot}deg)`,
                      zIndex: on ? 3 : 2,
                    }}
                    onPointerDown={(e) => startMove(e, layer)}
                  >
                    {on && (
                      <>
                        <button
                          type="button"
                          className={classes.grip}
                          style={{ left: gripOffset, top: gripOffset, cursor: 'pointer' }}
                          title="Remove"
                          aria-label="Remove"
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            removeLayer(layer.id);
                          }}
                        >
                          ×
                        </button>
                        <button
                          type="button"
                          className={classes.grip}
                          style={{ right: gripOffset, top: gripOffset, cursor: 'grab', borderRadius: '50%' }}
                          title="Turn"
                          aria-label="Turn"
                          onPointerDown={(e) => startRotate(e, layer)}
                        />
                        <button
                          type="button"
                          className={classes.grip}
                          style={{ right: gripOffset, bottom: gripOffset, cursor: 'nwse-resize' }}
                          title="Resize"
                          aria-label="Resize"
                          onPointerDown={(e) => startResize(e, layer)}
                        />
                      </>
                    )}
                  </div>
                );
              })}
          </div>
        </div>

        <div className={classes.panel} style={side ? { width: panelW, flex: 'none' } : undefined}>
          <div className={classes.scroller}>
            <fieldset className={classes.group}>
              <legend>Picture</legend>
              <div className={classes.row}>
                <select className={classes.field} value={source} aria-label="Pictures from" onChange={(e) => setSource(e.target.value)}>
                  {NFT_COLLECTIONS.map((col) => (
                    <option key={col.id} value={col.id}>
                      {col.name}
                    </option>
                  ))}
                  <option value={MINE}>My NFTs</option>
                </select>
                <label className={`${classes.button} ${classes.fit}`}>
                  Upload
                  <input type="file" accept="image/*" className={classes.hidden} onChange={handleImageUpload} />
                </label>
                <button type="button" className={`${classes.button} ${classes.fit}`} disabled={!baseImg} onClick={() => setTurns((t) => (t + 1) % 4)}>
                  Rotate
                </button>
              </div>
              <div className={classes.tiles} style={side && box.h >= 560 ? { maxHeight: 176 } : undefined}>
                {thumbs.length > 0 && (
                  <button type="button" className={classes.tile} onClick={pickRandom}>
                    Random
                  </button>
                )}
                {thumbs.map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    className={`${classes.tile} ${pickedKey === t.key ? classes.tileOn : ''}`}
                    title="Use this picture"
                    onClick={() => pickThumb(t)}
                  >
                    <img
                      src={t.thumb}
                      alt=""
                      loading="lazy"
                      draggable={false}
                      onError={(e) => {
                        const tile = e.currentTarget.parentElement;
                        if (tile) tile.style.display = 'none';
                      }}
                    />
                  </button>
                ))}
                {canLoadMore && !loadingList && (
                  <button type="button" className={classes.tile} onClick={() => void loadMore()}>
                    More
                  </button>
                )}
                {loadingList && <div className={classes.tileNote}>Loading...</div>}
                {!loadingList && !thumbs.length && <div className={classes.tileNote}>{listNote || ' '}</div>}
              </div>
            </fieldset>

            <fieldset className={classes.group}>
              <legend>Text</legend>
              {texts.map((t) => (
                <div key={t.id} className={`${classes.textRow} ${selectedId === t.id ? classes.textRowOn : ''}`}>
                  <div className={classes.row}>
                    <input
                      className={classes.field}
                      style={t.caps ? { textTransform: 'uppercase' } : undefined}
                      type="text"
                      value={t.text}
                      placeholder={t.label}
                      aria-label={t.label}
                      enterKeyHint="done"
                      onFocus={() => setSelectedId(t.id)}
                      onChange={(e) => patchLayer(t.id, { text: e.target.value })}
                    />
                    <input
                      className={classes.swatch}
                      type="color"
                      value={t.fill}
                      title="Text colour"
                      aria-label={`${t.label} colour`}
                      onChange={(e) => patchLayer(t.id, { fill: e.target.value })}
                    />
                    <input
                      className={classes.swatch}
                      type="color"
                      value={t.stroke}
                      title="Outline colour"
                      aria-label={`${t.label} outline colour`}
                      onChange={(e) => patchLayer(t.id, { stroke: e.target.value })}
                    />
                    <button
                      type="button"
                      className={`${classes.button} ${classes.gear}`}
                      title="Text settings"
                      aria-label={`${t.label} settings`}
                      aria-expanded={openSettings === t.id}
                      onClick={() => {
                        setSelectedId(t.id);
                        setOpenSettings((cur) => (cur === t.id ? null : t.id));
                      }}
                    >
                      ...
                    </button>
                  </div>
                  {openSettings === t.id && (
                    <div className={classes.settings}>
                      <div className={classes.row}>
                        <span>Size</span>
                        <input
                          className={classes.slider}
                          type="range"
                          min={10}
                          max={100}
                          value={t.size}
                          aria-label={`${t.label} size`}
                          onChange={(e) => patchLayer(t.id, { size: Number(e.target.value) })}
                        />
                        <span className={classes.sizeValue}>{t.size}</span>
                      </div>
                      <div className={classes.row}>
                        <select
                          className={classes.field}
                          value={t.font}
                          aria-label={`${t.label} font`}
                          onChange={(e) => patchLayer(t.id, { font: e.target.value as FontId })}
                        >
                          {(Object.keys(FONTS) as FontId[]).map((f) => (
                            <option key={f} value={f}>
                              {FONTS[f].label}
                            </option>
                          ))}
                        </select>
                        <label className={classes.check}>
                          <input type="checkbox" checked={t.caps} onChange={(e) => patchLayer(t.id, { caps: e.target.checked })} />
                          ALL CAPS
                        </label>
                        <button type="button" className={`${classes.button} ${classes.fit}`} onClick={() => removeLayer(t.id)}>
                          Remove
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))}
              <div className={classes.row}>
                <button type="button" className={classes.button} disabled={texts.length >= MAX_TEXTS} onClick={addText}>
                  Add Text
                </button>
              </div>
            </fieldset>

            <fieldset className={classes.group}>
              <legend>Stickers</legend>
              <div className={classes.tiles}>
                {STOCK_STICKERS.map((src, i) => (
                  <button key={src} type="button" className={classes.tile} title={`Add sticker ${i + 1}`} onClick={() => addSticker(src)}>
                    <img src={src} alt={`sticker ${i + 1}`} draggable={false} style={{ objectFit: 'contain' }} />
                  </button>
                ))}
                <label className={classes.tile}>
                  Upload
                  <input type="file" accept="image/*" className={classes.hidden} onChange={handleStickerUpload} />
                </label>
                <button type="button" className={`${classes.tile} ${classes.warTile}`} title="Wartime" disabled={firing} onClick={fireWartime}>
                  WARTIME
                </button>
              </div>
            </fieldset>

            <fieldset className={classes.group}>
              <legend>Effects</legend>
              <div className={classes.row} style={{ flexWrap: 'wrap', columnGap: 16 }}>
                <label className={classes.check}>
                  <input type="checkbox" checked={deepFry} onChange={(e) => setDeepFry(e.target.checked)} />
                  Deep Fry
                </label>
                <label className={classes.check}>
                  <input type="checkbox" checked={pixelate} onChange={(e) => setPixelate(e.target.checked)} />
                  Pixelate
                </label>
                <label className={classes.check}>
                  <input type="checkbox" checked={grain} onChange={(e) => setGrain(e.target.checked)} />
                  Grain
                </label>
              </div>
            </fieldset>
          </div>

          <div className={classes.actions}>
            {showShare && (
              <div className={classes.row}>
                <button type="button" className={classes.button} onClick={() => void handleShare('x')}>X.com</button>
                <button type="button" className={classes.button} onClick={() => void handleShare('telegram')}>Telegram</button>
                <button type="button" className={classes.button} onClick={() => void handleShare('base')}>Base</button>
                <button type="button" className={classes.button} onClick={() => void handleShare('farcaster')}>Farcaster</button>
              </div>
            )}
            <div className={classes.row}>
              <button type="button" className={classes.button} onClick={() => void handleSave()}>Save Image</button>
              <button type="button" className={classes.button} aria-expanded={showShare} onClick={() => void handleShareButton()}>Share</button>
              <button type="button" className={`${classes.button} ${classes.fit}`} onClick={handleReset}>Reset</button>
            </div>
          </div>
        </div>
      </div>

      <div className={classes.infoBar}>
        <div className={classes.infoCell} style={{ flex: 1 }} role="status">
          {busy ? 'Loading picture...' : status || (baseImg ? ' ' : 'Pick a picture to start.')}
        </div>
        <div className={classes.infoCell} style={{ flex: 'none' }}>
          <a href="https://memedepot.com/d/lawb" target="_blank" rel="noopener noreferrer" style={{ color: 'inherit', padding: 0, minHeight: 0, lineHeight: 'inherit', fontSize: 'inherit' }}>
            Meme Depot
          </a>
        </div>
      </div>

      <canvas ref={bloodRef} width={warW} height={warH} className={classes.warLayer} aria-hidden="true" />
      <canvas ref={fxRef} width={warW} height={warH} className={classes.warLayer} aria-hidden="true" />
    </div>
  );
}

export default MemeGenerator;
