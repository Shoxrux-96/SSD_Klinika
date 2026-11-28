import * as THREE from 'three';
import { getTeethByDentition } from './dentalData';
import { createDentalMaterials, type DentalMaterialSet } from './materials';
import { computeThumbnailCameraSpec } from './thumbnailLayout';
import { buildToothGroup } from './toothGeometry';
import type { DentitionMode, FdiToothId, ToothRecord } from './types';
import { createDentalTextures, createStudioEnvironment, detectSoftwareGl } from './webglUtils';

export type ToothThumbnailMap = Partial<Record<FdiToothId, string>>;

const THUMBNAIL_WIDTH = 148;
const THUMBNAIL_HEIGHT = 222;

// Module-level cache of photorealistic 3D PNG data URLs keyed by FDI ID (covers all 52 teeth)
const baseThumbnailCache = new Map<FdiToothId, string>();
const inFlightByDentition: Partial<Record<DentitionMode, Promise<ToothThumbnailMap>>> = {};

interface StudioRig {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.OrthographicCamera;
  envMap: THREE.Texture;
  textures: ReturnType<typeof createDentalTextures>;
  materials: DentalMaterialSet;
  dispose: () => void;
}

/**
 * Creates a temporary isolated offscreen Three.js PBR studio rig used solely to render
 * high-resolution transparent PNG snapshots of anatomical 3D teeth.
 * Disposed immediately after snapshots are captured so zero extra WebGL contexts remain active.
 */
function createOffscreenThumbnailRig(): StudioRig {
  const isSoftwareGl = detectSoftwareGl();

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: true,
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.96;
  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT, false);

  const scene = new THREE.Scene();
  const envMap = createStudioEnvironment(renderer);
  scene.environment = envMap;

  // Calibrated 3-point dental studio lighting for unmistakable 3D form, enamel luster, and root depth
  const hemiLight = new THREE.HemisphereLight(0xf6f9ff, 0x3b352d, 0.62);
  scene.add(hemiLight);

  const keyLight = new THREE.DirectionalLight(0xfffaf2, 1.62);
  keyLight.position.set(3.2, 4.6, 6.2);
  scene.add(keyLight);

  const fillLight = new THREE.DirectionalLight(0xd9e8ff, 0.66);
  fillLight.position.set(-4.5, -1.2, 4.2);
  scene.add(fillLight);

  const rimLight = new THREE.DirectionalLight(0xffffff, 0.85);
  rimLight.position.set(-1.4, 2.2, -5.8);
  scene.add(rimLight);

  const textures = createDentalTextures(renderer.capabilities.getMaxAnisotropy());
  const materials = createDentalMaterials(textures);

  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 30);

  const dispose = () => {
    materials.dispose();
    textures.dispose();
    envMap.dispose();
    const gl = renderer.getContext();
    renderer.dispose();
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  };

  return { renderer, scene, camera, envMap, textures, materials, dispose };
}

function renderToothSnapshotWithRig(
  rig: StudioRig,
  tooth: ToothRecord,
  customModel?: THREE.Group,
): string {
  const spec = computeThumbnailCameraSpec(tooth);

  rig.camera.left = -spec.orthoHalfWidth;
  rig.camera.right = spec.orthoHalfWidth;
  rig.camera.top = spec.orthoHalfHeight;
  rig.camera.bottom = -spec.orthoHalfHeight;
  rig.camera.updateProjectionMatrix();

  const cosPitch = Math.cos(spec.pitchRad);
  const camX = Math.sin(spec.yawRad) * cosPitch * spec.distance;
  const camY = spec.targetY + Math.sin(spec.pitchRad) * spec.distance;
  const camZ = Math.cos(spec.yawRad) * cosPitch * spec.distance;
  rig.camera.position.set(camX, camY, camZ);
  rig.camera.lookAt(0, spec.targetY, 0);

  const toothObj: THREE.Object3D = customModel
    ? customModel.clone(true)
    : buildToothGroup(tooth, rig.materials, false).group;

  rig.scene.add(toothObj);
  rig.renderer.render(rig.scene, rig.camera);
  const dataUrl = rig.renderer.domElement.toDataURL('image/png');
  rig.scene.remove(toothObj);

  return dataUrl;
}

/**
 * Generates (or returns cached) photorealistic 3D studio PNG renders for all teeth
 * in the requested dentition ('adult' 32 teeth or 'child' 20 primary teeth).
 */
export function generateToothThumbnailsForDentition(
  dentition: DentitionMode,
): Promise<ToothThumbnailMap> {
  const teeth = getTeethByDentition(dentition);
  const allCached = teeth.every((t) => baseThumbnailCache.has(t.fdi));

  if (allCached) {
    const out: ToothThumbnailMap = {};
    for (const t of teeth) {
      out[t.fdi] = baseThumbnailCache.get(t.fdi);
    }
    return Promise.resolve(out);
  }

  const existing = inFlightByDentition[dentition];
  if (existing) {
    return existing;
  }

  const promise = new Promise<ToothThumbnailMap>((resolve) => {
    window.requestAnimationFrame(() => {
      let rig: StudioRig | null = null;
      const result: ToothThumbnailMap = {};
      try {
        rig = createOffscreenThumbnailRig();
        for (const tooth of teeth) {
          const cached = baseThumbnailCache.get(tooth.fdi);
          if (cached) {
            result[tooth.fdi] = cached;
            continue;
          }
          const url = renderToothSnapshotWithRig(rig, tooth);
          baseThumbnailCache.set(tooth.fdi, url);
          result[tooth.fdi] = url;
        }
      } catch (err) {
        console.error('3D tish kartasi rasmlarini yaratishda xatolik:', err);
      } finally {
        rig?.dispose();
        delete inFlightByDentition[dentition];
      }
      resolve(result);
    });
  });

  inFlightByDentition[dentition] = promise;
  return promise;
}

/**
 * Renders a single custom-uploaded GLB tooth model into a matching 3D card thumbnail
 * so user-imported GLBs immediately update inside the FDI tooth selection chart.
 */
export function renderCustomToothThumbnail(
  tooth: ToothRecord,
  customModel: THREE.Group,
): string | null {
  let rig: StudioRig | null = null;
  try {
    rig = createOffscreenThumbnailRig();
    return renderToothSnapshotWithRig(rig, tooth, customModel);
  } catch (err) {
    console.error('Maxsus GLB tish kartasi rasmini yaratishda xatolik:', err);
    return null;
  } finally {
    rig?.dispose();
  }
}
