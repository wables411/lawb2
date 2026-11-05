import * as THREE from 'three';

/**
 * Moving-pixel pass for the Reef Run play view (flagged: config/reefScene.ts).
 *
 * The site's settled background treatment, applied to the live 3D view: render the scene
 * small, then draw it to the screen through an ordered (Bayer) dither, one threshold
 * pattern per colour channel, with the pattern's offset re-rolled about eleven times a
 * second so the pixels never sit still. Everything in frame — characters, coral, ruins,
 * sand — lands in the same few colour steps, which is what makes mixed-source models read
 * as one picture. The DOM HUD sits above the canvas and stays crisp.
 */

/** Height of the low-res buffer in pixels (width follows the canvas aspect). */
const BUFFER_HEIGHT = 300;
/** Colour steps per channel after dithering. */
const LEVELS = 6;
/** How often the dither offset re-rolls. */
const REROLL_HZ = 11;

export class ReefDitherPass {
  private readonly target: THREE.WebGLRenderTarget;
  private readonly quadScene = new THREE.Scene();
  private readonly quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly material: THREE.ShaderMaterial;
  private readonly geometry = new THREE.PlaneGeometry(2, 2);
  private readonly size = new THREE.Vector2();
  private lastRoll = -1;

  constructor() {
    this.target = new THREE.WebGLRenderTarget(4, 4, {
      type: THREE.HalfFloatType,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: true,
    });
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        tScene: { value: this.target.texture },
        uRes: { value: new THREE.Vector2(4, 4) },
        uOffset: { value: new THREE.Vector2() },
        uLevels: { value: LEVELS },
      },
      depthTest: false,
      depthWrite: false,
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }`,
      // The buffer holds linear light; tone-map and encode first, then quantise in display
      // space, where equal steps look equal.
      fragmentShader: `
        uniform sampler2D tScene;
        uniform vec2 uRes;
        uniform vec2 uOffset;
        uniform float uLevels;
        varying vec2 vUv;
        float bayer4(vec2 p) {
          vec2 q = mod(floor(p), 4.0);
          float i = q.x + q.y * 4.0;
          float v = 0.0;
          if (i < 0.5) v = 0.0; else if (i < 1.5) v = 8.0; else if (i < 2.5) v = 2.0; else if (i < 3.5) v = 10.0;
          else if (i < 4.5) v = 12.0; else if (i < 5.5) v = 4.0; else if (i < 6.5) v = 14.0; else if (i < 7.5) v = 6.0;
          else if (i < 8.5) v = 3.0; else if (i < 9.5) v = 11.0; else if (i < 10.5) v = 1.0; else if (i < 11.5) v = 9.0;
          else if (i < 12.5) v = 15.0; else if (i < 13.5) v = 7.0; else if (i < 14.5) v = 13.0; else v = 5.0;
          return (v + 0.5) / 16.0;
        }
        void main() {
          gl_FragColor = vec4(texture2D(tScene, vUv).rgb, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          vec2 px = vUv * uRes + uOffset;
          vec3 threshold = vec3(bayer4(px), bayer4(px + vec2(2.0, 1.0)), bayer4(px + vec2(1.0, 3.0)));
          float steps = uLevels - 1.0;
          gl_FragColor.rgb = floor(gl_FragColor.rgb * steps + threshold) / steps;
        }`,
    });
    const quad = new THREE.Mesh(this.geometry, this.material);
    quad.frustumCulled = false;
    this.quadScene.add(quad);
  }

  /** Draw `scene` to the screen through the dither. `t` is the scene clock in seconds. */
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, t: number): void {
    renderer.getDrawingBufferSize(this.size);
    const h = Math.min(BUFFER_HEIGHT, Math.max(1, Math.round(this.size.y)));
    const w = Math.max(1, Math.round((h * this.size.x) / Math.max(1, this.size.y)));
    if (this.target.width !== w || this.target.height !== h) {
      this.target.setSize(w, h);
      (this.material.uniforms.uRes!.value as THREE.Vector2).set(w, h);
    }
    const roll = Math.floor(t * REROLL_HZ);
    if (roll !== this.lastRoll) {
      this.lastRoll = roll;
      (this.material.uniforms.uOffset!.value as THREE.Vector2).set(
        Math.floor(Math.random() * 4),
        Math.floor(Math.random() * 4),
      );
    }
    renderer.setRenderTarget(this.target);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    renderer.render(this.quadScene, this.quadCamera);
  }

  dispose(): void {
    this.target.dispose();
    this.material.dispose();
    this.geometry.dispose();
  }
}
