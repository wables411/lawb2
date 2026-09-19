// Always-moving page background — a port of mossmossmoss.quest's bg.js (2026-09-18), which
// itself uses the halftone knobs remilia.net exposes. One still image is pushed through a
// halftone screen: three rotated dot grids (one per colour channel) whose spacing breathes
// and whose grid is bent by a slow noise field, so the picture never sits still even though
// the source is a single photo. The pointer nudges the image for a little parallax.
// Plain WebGL, no library. Falls back to a slow CSS drift without WebGL.

import React, { useEffect, useRef } from 'react';

// Same knobs remilia.net exposes; moss tuned them a touch softer for a photo background.
const LOOK = {
  textureScale: 1.15,
  radius: 1.3,
  patternScale: 2.0,
  brightness: 1.15,
  blending: 0.6,
  noiseIntensity: 0.04,
  rotateR: 0.26,
  rotateG: 0.61,
  rotateB: 1.05,
} as const;

const VERT = `
attribute vec2 position;
varying vec2 vUv;
void main() {
  vUv = position * 0.5 + 0.5;
  gl_Position = vec4(position, 0.0, 1.0);
}`;

const FRAG = `
precision mediump float;
uniform sampler2D tDiffuse;
uniform float time;
uniform vec2 textureOffset;
uniform vec2 coverScale;
uniform float textureScale;
uniform vec2 resolution;
uniform float radius;
uniform float rotateR;
uniform float rotateG;
uniform float rotateB;
uniform float patternScale;
uniform float brightness;
uniform float noiseIntensity;
uniform float blending;
varying vec2 vUv;

float fastRand(vec2 co) {
  return fract(sin(dot(co, vec2(12.9898, 78.233))) * 43758.5453);
}

float fastNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(fastRand(i), fastRand(i + vec2(1.0, 0.0)), f.x),
    mix(fastRand(i + vec2(0.0, 1.0)), fastRand(i + vec2(1.0, 1.0)), f.x),
    f.y);
}

vec2 rotateCoord(vec2 coord, float angle) {
  float s = sin(angle);
  float c = cos(angle);
  return vec2(coord.x * c - coord.y * s, coord.x * s + coord.y * c);
}

float dotScreen(vec2 coord, float angle, float spacing, float intensity) {
  vec2 deformed = coord + vec2(fastNoise(coord * 1.5 + time * 0.08)) * 0.06;
  vec2 scaled = rotateCoord(deformed, angle) * spacing * patternScale;
  vec2 grid = mod(scaled, 2.0) - 1.0;
  float pulse = 1.0 + sin(time * 0.4) * 0.04;
  float size = 0.48 * pulse;
  return step(length(grid), size * (1.0 + intensity));
}

void main() {
  vec2 uv = (vUv - 0.5) * coverScale / textureScale + 0.5 + textureOffset;
  vec3 color = texture2D(tDiffuse, uv).rgb * brightness;

  vec2 coord = vUv * resolution * 0.02;
  vec3 pattern = vec3(
    dotScreen(coord, rotateR, 50.0 / radius, color.r),
    dotScreen(coord, rotateG, 50.0 / radius, color.g),
    dotScreen(coord, rotateB, 50.0 / radius, color.b));
  vec3 finalColor = mix(color, pattern, blending);

  if (noiseIntensity > 0.001) {
    float n = fastNoise(vUv * 800.0 + time * 0.8);
    finalColor = mix(finalColor, vec3(n), noiseIntensity * 0.8);
  }
  gl_FragColor = vec4(finalColor, 1.0);
}`;

const FALLBACK_KEYFRAMES = `
@keyframes lawb-bg-drift {
  from { background-position: 45% 50%; background-size: 105% auto; }
  to { background-position: 55% 50%; background-size: 118% auto; }
}`;

export interface HalftoneBackgroundProps {
  /** landscape photo, ~1600–2000px wide works best */
  src: string;
  /** stacking slot; the page content must sit above it */
  zIndex?: number;
}

/**
 * Fixed, full-viewport halftone background. Mount once per page; content goes above it
 * (position: relative + a higher z-index).
 */
const HalftoneBackground: React.FC<HalftoneBackgroundProps> = ({ src, zIndex = 0 }) => {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const wrap = canvas.parentElement as HTMLElement;
    const cssFallback = () => {
      canvas.style.display = 'none';
      wrap.style.backgroundImage = `url(${src})`;
      wrap.style.backgroundPosition = 'center';
      wrap.style.backgroundSize = 'cover';
      wrap.style.backgroundRepeat = 'no-repeat';
      if (!reduceMotion) wrap.style.animation = 'lawb-bg-drift 60s ease-in-out infinite alternate';
      return () => { wrap.style.animation = ''; wrap.style.backgroundImage = ''; canvas.style.display = ''; };
    };

    const gl = canvas.getContext('webgl', { alpha: false, antialias: false, preserveDrawingBuffer: false });
    if (!gl) return cssFallback();

    const compile = (type: number, source: string) => {
      const shader = gl.createShader(type);
      if (!shader) throw new Error('no shader');
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        throw new Error(`${type === gl.VERTEX_SHADER ? 'vertex' : 'fragment'} compile failed: ${gl.getShaderInfoLog(shader) || '(no log)'} lost=${gl.isContextLost()} err=${gl.getError()}`);
      }
      return shader;
    };
    let program: WebGLProgram;
    try {
      const p = gl.createProgram();
      if (!p) throw new Error('no program');
      gl.attachShader(p, compile(gl.VERTEX_SHADER, VERT));
      gl.attachShader(p, compile(gl.FRAGMENT_SHADER, FRAG));
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || 'link failed');
      program = p;
    } catch (error) {
      console.warn('[halftone] shader failed, using CSS fallback:', error);
      return cssFallback();
    }
    gl.useProgram(program);

    const quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, 'position');
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);

    const u: Record<string, WebGLUniformLocation | null> = {};
    ['tDiffuse', 'time', 'textureOffset', 'coverScale', 'textureScale', 'resolution',
      'radius', 'rotateR', 'rotateG', 'rotateB', 'patternScale', 'brightness', 'noiseIntensity', 'blending']
      .forEach((name) => { u[name] = gl.getUniformLocation(program, name); });
    gl.uniform1i(u.tDiffuse, 0);
    (Object.entries(LOOK) as [string, number][]).forEach(([k, v]) => gl.uniform1f(u[k], v));

    let aspect = 1;
    let ready = false;
    let width = 1;
    let height = 1;
    const updateCover = () => {
      const canvasAspect = width / height;
      const sx = canvasAspect > aspect ? 1 : canvasAspect / aspect;
      const sy = canvasAspect > aspect ? aspect / canvasAspect : 1;
      gl.uniform2f(u.coverScale, sx, sy);
    };
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      width = Math.max(1, Math.floor(canvas.clientWidth));
      height = Math.max(1, Math.floor(canvas.clientHeight));
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(u.resolution, width, height); // CSS pixels keep the dot size the same on retina
      updateCover();
    };
    window.addEventListener('resize', resize);

    // parallax
    let targetX = 0, targetY = 0, offsetX = 0, offsetY = 0;
    const nudge = (x: number, y: number) => {
      targetX = (x / window.innerWidth - 0.5) * 0.04;
      targetY = (0.5 - y / window.innerHeight) * 0.04;
    };
    const onMouse = (e: MouseEvent) => nudge(e.clientX, e.clientY);
    const onTouch = (e: TouchEvent) => { if (e.touches[0]) nudge(e.touches[0].clientX, e.touches[0].clientY); };
    window.addEventListener('mousemove', onMouse, { passive: true });
    window.addEventListener('touchmove', onTouch, { passive: true });

    // render loop
    let time = 0;
    let last = 0;
    let running = true;
    let raf = 0;
    const frame = (now: number) => {
      if (!running) return;
      raf = requestAnimationFrame(frame);
      if (now - last < 16.6) return;
      last = now;
      if (!reduceMotion) time += 0.01;
      offsetX += (targetX - offsetX) * 0.05;
      offsetY += (targetY - offsetY) * 0.05;
      gl.uniform1f(u.time, time);
      gl.uniform2f(u.textureOffset, offsetX, offsetY);
      if (ready) gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };
    const onVisibility = () => {
      running = !document.hidden;
      if (running) raf = requestAnimationFrame(frame);
    };
    document.addEventListener('visibilitychange', onVisibility);

    let disposed = false;
    const img = new Image();
    img.onload = () => {
      if (disposed) return;
      const tex = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      aspect = img.width / img.height;
      ready = true;
      updateCover();
    };
    img.onerror = () => console.warn('[halftone] could not load', src);
    img.src = src;

    resize();
    raf = requestAnimationFrame(frame);

    return () => {
      disposed = true;
      running = false;
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      window.removeEventListener('mousemove', onMouse);
      window.removeEventListener('touchmove', onTouch);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [src]);

  return (
    <div aria-hidden="true" style={{ position: 'fixed', inset: 0, zIndex, backgroundColor: '#0b120a' }}>
      <style>{FALLBACK_KEYFRAMES}</style>
      <canvas ref={ref} style={{ display: 'block', width: '100%', height: '100%' }} />
    </div>
  );
};

export default HalftoneBackground;
