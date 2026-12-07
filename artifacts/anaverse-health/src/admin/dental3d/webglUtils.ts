import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

let cachedSoftwareGl: boolean | null = null;

/**
 * Detects software WebGL renderers (SwiftShader, llvmpipe, WARP) from the GPU renderer string.
 * Used strictly for rendering cost tuning (pixel ratio, AA, shadows, frame pacing),
 * never to alter scene objects, geometry, layout, or UI.
 */
export function detectSoftwareGl(): boolean {
  if (cachedSoftwareGl !== null) return cachedSoftwareGl;
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) {
      cachedSoftwareGl = true;
      return true;
    }
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    cachedSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    return cachedSoftwareGl;
  } catch {
    cachedSoftwareGl = true;
    return true;
  }
}

/**
 * Configures a studio-grade WebGLRenderer with ACESFilmicToneMapping and software-GL budget guard.
 */
export function createClinicalRenderer(
  container: HTMLElement,
  isSoftwareGl: boolean,
): THREE.WebGLRenderer {
  const renderer = new THREE.WebGLRenderer({
    antialias: !isSoftwareGl,
    alpha: false,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: false,
  });

  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.92;
  renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = !isSoftwareGl;
  // PCFSoftShadowMap r180+ da olib tashlangan; PCFShadowMap — to'g'ridan-to'g'ri o'rinbosar
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const width = Math.max(container.clientWidth, 1);
  const height = Math.max(container.clientHeight, 1);
  renderer.setSize(width, height, false);
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  renderer.domElement.style.display = 'block';

  return renderer;
}

/**
 * Generates a zero-dependency procedural studio environment map.
 * Uses a solid-colored sky + ambient occlusion for basic PBR lighting
 * when HDR environment maps cannot be loaded.
 */
/**
 * Generates a zero-dependency procedural studio environment map.
 * Creates a solid-color ambient environment for PBR lighting
 * when HDR environment textures cannot be loaded.
 */
/**
 * Generates a zero-dependency procedural studio environment map.
 * Creates a simple equirectangular environment from a solid color
 * as a fallback when HDR environment textures cannot be loaded.
 */
export function createStudioEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  // Three.js r137+ da RGBFormat olib tashlangan — WebGL2 bilan faqat sized
  // internal format (RGBA8) ishlaydi. DataTexture (RGBA + UnsignedByteType)
  // orqali to'g'ri kanallar yuboramiz. Equirectangular mapping — PMREM uchun.
  const size = 1;
  const data = new Uint8Array([255, 255, 255, 255]); // 1x1 oq piksel (RGBA)
  const colorTex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  colorTex.mapping = THREE.EquirectangularReflectionMapping;
  colorTex.colorSpace = THREE.SRGBColorSpace;
  colorTex.needsUpdate = true;
  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  const envTex = pmremGenerator.fromEquirectangular(colorTex).texture;
  pmremGenerator.dispose();
  colorTex.dispose();
  return envTex;
}

export interface ProceduralDentalTextures {
  enamelBump: THREE.CanvasTexture;
  enamelRoughness: THREE.CanvasTexture;
  cementumBump: THREE.CanvasTexture;
  gingivaAlbedo: THREE.CanvasTexture;
  gingivaBump: THREE.CanvasTexture;
  dispose: () => void;
}

/**
 * Procedurally synthesizes subtle organic micro-textures:
 * - Enamel perikymata (horizontal growth lines & micro-specular undulation)
 * - Root cementum vertical fibrous grain
 * - Gingiva orange-peel stippling
 */
export function createDentalTextures(maxAnisotropy: number): ProceduralDentalTextures {
  // 1. Enamel Perikymata Bump Map (linear data texture)
  const enamelCanvas = document.createElement('canvas');
  enamelCanvas.width = 256;
  enamelCanvas.height = 256;
  const eCtx = enamelCanvas.getContext('2d')!;
  eCtx.fillStyle = '#808080';
  eCtx.fillRect(0, 0, 256, 256);

  // Subtle horizontal perikymata striations
  for (let y = 0; y < 256; y++) {
    const wave =
      Math.sin((y / 256) * Math.PI * 28) * 10 +
      Math.sin((y / 256) * Math.PI * 64 + 1.3) * 4;
    const v = Math.max(0, Math.min(255, Math.round(128 + wave)));
    eCtx.fillStyle = `rgb(${v},${v},${v})`;
    eCtx.fillRect(0, y, 256, 1);
  }
  // Fine micro-grain across enamel
  const eImg = eCtx.getImageData(0, 0, 256, 256);
  for (let i = 0; i < eImg.data.length; i += 4) {
    const px = (i / 4) % 256;
    const py = Math.floor(i / 4 / 256);
    const n = Math.sin(px * 12.9898 + py * 78.233) * 43758.5453;
    const frac = n - Math.floor(n);
    const delta = (frac - 0.5) * 14;
    const val = Math.max(0, Math.min(255, eImg.data[i] + delta));
    eImg.data[i] = val;
    eImg.data[i + 1] = val;
    eImg.data[i + 2] = val;
  }
  eCtx.putImageData(eImg, 0, 0);

  const enamelBump = new THREE.CanvasTexture(enamelCanvas);
  enamelBump.wrapS = THREE.RepeatWrapping;
  enamelBump.wrapT = THREE.RepeatWrapping;
  enamelBump.repeat.set(2, 2);
  enamelBump.anisotropy = Math.min(maxAnisotropy, 8);

  // 2. Enamel Roughness variation map (smooth polished crown, slightly higher near cervical margin)
  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = 128;
  roughCanvas.height = 128;
  const rCtx = roughCanvas.getContext('2d')!;
  const rGrad = rCtx.createLinearGradient(0, 0, 0, 128);
  rGrad.addColorStop(0.0, 'rgb(62,62,62)'); // cervical slightly less glossy
  rGrad.addColorStop(0.35, 'rgb(36,36,36)'); // luminous middle enamel
  rGrad.addColorStop(1.0, 'rgb(30,30,30)'); // glossy incisal/occlusal
  rCtx.fillStyle = rGrad;
  rCtx.fillRect(0, 0, 128, 128);

  const enamelRoughness = new THREE.CanvasTexture(roughCanvas);
  enamelRoughness.wrapS = THREE.RepeatWrapping;
  enamelRoughness.wrapT = THREE.ClampToEdgeWrapping;
  enamelRoughness.anisotropy = Math.min(maxAnisotropy, 4);

  // 3. Root Cementum Fibrous Bump Map (vertical longitudinal striations)
  const cemCanvas = document.createElement('canvas');
  cemCanvas.width = 256;
  cemCanvas.height = 256;
  const cCtx = cemCanvas.getContext('2d')!;
  cCtx.fillStyle = '#808080';
  cCtx.fillRect(0, 0, 256, 256);

  for (let x = 0; x < 256; x++) {
    const streak =
      Math.sin((x / 256) * Math.PI * 36) * 14 +
      Math.cos((x / 256) * Math.PI * 82 + 0.7) * 7;
    const v = Math.max(0, Math.min(255, Math.round(128 + streak)));
    cCtx.fillStyle = `rgb(${v},${v},${v})`;
    cCtx.fillRect(x, 0, 1, 256);
  }
  const cImg = cCtx.getImageData(0, 0, 256, 256);
  for (let i = 0; i < cImg.data.length; i += 4) {
    const px = (i / 4) % 256;
    const py = Math.floor(i / 4 / 256);
    const n = Math.sin(px * 91.7 + py * 37.2) * 19583.23;
    const frac = n - Math.floor(n);
    const val = Math.max(0, Math.min(255, cImg.data[i] + (frac - 0.5) * 26));
    cImg.data[i] = val;
    cImg.data[i + 1] = val;
    cImg.data[i + 2] = val;
  }
  cCtx.putImageData(cImg, 0, 0);

  const cementumBump = new THREE.CanvasTexture(cemCanvas);
  cementumBump.wrapS = THREE.RepeatWrapping;
  cementumBump.wrapT = THREE.RepeatWrapping;
  cementumBump.repeat.set(2, 3);
  cementumBump.anisotropy = Math.min(maxAnisotropy, 8);

  // 4. Gingiva Realistic Red Vascular Oral Mucosa Albedo Map (SRGBColorSpace)
  const gAlbCanvas = document.createElement('canvas');
  gAlbCanvas.width = 512;
  gAlbCanvas.height = 256;
  const gaCtx = gAlbCanvas.getContext('2d')!;

  // Och qizil (bright light-red) sog'lom milk gradienti — yorqin, ochiq ranglar
  const baseGrad = gaCtx.createLinearGradient(0, 0, 0, 256);
  baseGrad.addColorStop(0.0, '#f3969f'); // buccal attached gingiva — och qizil
  baseGrad.addColorStop(0.22, '#ec838e'); // sal to'qroq lekin ochiq
  baseGrad.addColorStop(0.36, '#e97b87'); // apical zona — biroz to'qroq och qizil
  baseGrad.addColorStop(0.54, '#ef8d97'); // palatal/lingval
  baseGrad.addColorStop(0.76, '#f7b1b9'); // milk marjoni/papilla — eng ochiq pushti-qizil
  baseGrad.addColorStop(0.92, '#f29aa3'); // scalloped collar
  baseGrad.addColorStop(1.0, '#f3969f');
  gaCtx.fillStyle = baseGrad;
  gaCtx.fillRect(0, 0, 512, 256);

  // Subtle organic mucosal vascular mottling
  for (let i = 0; i < 420; i++) {
    const rx = ((Math.sin(i * 19.13 + 3.1) * 43758.5453) % 1 + 1) % 1;
    const ry = ((Math.sin(i * 53.71 + 1.7) * 24634.6345) % 1 + 1) % 1;
    const rad = 6 + (((i * 13) % 18) / 18) * 18;
    const x = rx * 512;
    const y = ry * 256;
    const darker = i % 2 === 0;
    const mGrad = gaCtx.createRadialGradient(x, y, 0, x, y, rad);
    mGrad.addColorStop(0, darker ? 'rgba(210, 110, 122, 0.12)' : 'rgba(255, 190, 198, 0.12)');
    mGrad.addColorStop(1, 'rgba(240, 150, 160, 0)');
    gaCtx.fillStyle = mGrad;
    gaCtx.beginPath();
    gaCtx.arc(x, y, rad, 0, Math.PI * 2);
    gaCtx.fill();
  }

  // Fine branching oral mucosal micro-capillaries concentrated in the deeper alveolar zone
  gaCtx.lineCap = 'round';
  for (let c = 0; c < 65; c++) {
    const startX = (((Math.sin(c * 41.3) * 12345.67) % 1) + 1) % 1 * 512;
    const startY = 38 + ((((Math.sin(c * 87.9) * 54321.12) % 1) + 1) % 1) * 90;
    gaCtx.strokeStyle = c % 3 === 0 ? 'rgba(220, 120, 132, 0.16)' : 'rgba(235, 150, 160, 0.12)';
    gaCtx.lineWidth = 0.65 + (c % 3) * 0.28;
    gaCtx.beginPath();
    let cx = startX;
    let cy = startY;
    gaCtx.moveTo(cx, cy);
    for (let seg = 0; seg < 6; seg++) {
      cx += Math.sin(c * 2.1 + seg * 1.4) * 7.5;
      cy += 4.5 + Math.cos(c * 1.3 + seg) * 3.0;
      gaCtx.lineTo(cx, cy);
    }
    gaCtx.stroke();
  }

  const gingivaAlbedo = new THREE.CanvasTexture(gAlbCanvas);
  gingivaAlbedo.colorSpace = THREE.SRGBColorSpace;
  gingivaAlbedo.wrapS = THREE.RepeatWrapping;
  gingivaAlbedo.wrapT = THREE.RepeatWrapping;
  gingivaAlbedo.repeat.set(3, 1);
  gingivaAlbedo.anisotropy = Math.min(maxAnisotropy, 8);

  // 5. Gingiva Orange-Peel Stippling Bump Map (linear data texture)
  const gingCanvas = document.createElement('canvas');
  gingCanvas.width = 256;
  gingCanvas.height = 256;
  const gCtx = gingCanvas.getContext('2d')!;
  gCtx.fillStyle = '#808080';
  gCtx.fillRect(0, 0, 256, 256);

  for (let i = 0; i < 820; i++) {
    const rx = ((Math.sin(i * 12.9898) * 43758.5453) % 1 + 1) % 1;
    const ry = ((Math.sin(i * 78.233) * 24634.6345) % 1 + 1) % 1;
    const rad = 1.4 + (((i * 7) % 10) / 10) * 2.1;
    const x = rx * 256;
    const y = ry * 256;
    const grad = gCtx.createRadialGradient(x, y, 0, x, y, rad);
    grad.addColorStop(0, 'rgba(84,84,84,0.52)');
    grad.addColorStop(1, 'rgba(128,128,128,0)');
    gCtx.fillStyle = grad;
    gCtx.beginPath();
    gCtx.arc(x, y, rad, 0, Math.PI * 2);
    gCtx.fill();
  }

  const gingivaBump = new THREE.CanvasTexture(gingCanvas);
  gingivaBump.wrapS = THREE.RepeatWrapping;
  gingivaBump.wrapT = THREE.RepeatWrapping;
  gingivaBump.repeat.set(6, 2);
  gingivaBump.anisotropy = Math.min(maxAnisotropy, 4);

  return {
    enamelBump,
    enamelRoughness,
    cementumBump,
    gingivaAlbedo,
    gingivaBump,
    dispose: () => {
      enamelBump.dispose();
      enamelRoughness.dispose();
      cementumBump.dispose();
      gingivaAlbedo.dispose();
      gingivaBump.dispose();
    },
  };
}

/**
 * Software-WebGL-safe on-demand render scheduler.
 * Coalesces multiple render triggers into a single frame and waits on a WebGL2 fence sync
 * when running under software WebGL so the main thread and browser never stall.
 */
export class OnDemandRenderController {
  private renderer: THREE.WebGLRenderer;
  private isSoftwareGl: boolean;
  private onFrame: (dt: number) => boolean; // returns true if continuous animation still active
  private busy = false;
  private dirty = false;
  private disposed = false;
  private rafId = 0;
  private timerId = 0;
  private lastTime = performance.now();

  constructor(
    renderer: THREE.WebGLRenderer,
    isSoftwareGl: boolean,
    onFrame: (dt: number) => boolean,
  ) {
    this.renderer = renderer;
    this.isSoftwareGl = isSoftwareGl;
    this.onFrame = onFrame;
  }

  public requestRender(): void {
    if (this.disposed) return;
    if (this.busy) {
      this.dirty = true;
      return;
    }
    this.busy = true;
    this.rafId = window.requestAnimationFrame(() => {
      this.rafId = 0;
      if (this.disposed) return;
      this.dirty = false;

      const now = performance.now();
      const dt = Math.min(0.1, Math.max(0.001, (now - this.lastTime) / 1000));
      this.lastTime = now;

      const keepAnimating = this.onFrame(dt);

      const finish = () => {
        if (this.disposed) return;
        this.busy = false;
        if (this.dirty || keepAnimating) {
          this.requestRender();
        }
      };

      if (this.isSoftwareGl) {
        this.afterDraw(finish);
      } else {
        finish();
      }
    });
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext();
    if (typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext) {
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (this.disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const status = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
        if (status === gl.UNSIGNALED) {
          this.timerId = window.setTimeout(poll, 6);
        } else {
          if (sync) gl.deleteSync(sync);
          this.timerId = window.setTimeout(cb, 65);
        }
      };
      this.timerId = window.setTimeout(poll, 6);
    } else {
      this.timerId = window.setTimeout(cb, 65);
    }
  }

  public dispose(): void {
    this.disposed = true;
    if (this.rafId) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    if (this.timerId) {
      window.clearTimeout(this.timerId);
      this.timerId = 0;
    }
  }
}
