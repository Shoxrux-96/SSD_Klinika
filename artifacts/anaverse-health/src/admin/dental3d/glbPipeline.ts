import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MM_TO_UNIT } from './archLayout';
import type { FdiToothId, ToothRecord } from './types';

/**
 * Exports any THREE.Object3D (a single tooth group or the complete 32-tooth dental arch)
 * as a standard binary .glb file for interoperability with clinical CAD/CAM software
 * (Exocad, 3Shape, Blender, Meshmixer).
 */
export async function exportObjectToGlb(
  object: THREE.Object3D,
  filename: string,
): Promise<void> {
  const exporter = new GLTFExporter();
  const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
    exporter.parse(
      object,
      (result) => {
        if (result instanceof ArrayBuffer) {
          resolve(result);
        } else {
          const json = JSON.stringify(result);
          resolve(new TextEncoder().encode(json).buffer);
        }
      },
      (err) => reject(err),
      { binary: true },
    );
  });

  const blob = new Blob([buffer], { type: 'model/gltf-binary' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename.endsWith('.glb') ? filename : `${filename}.glb`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Loads a user-supplied clinical .glb / .gltf tooth model file, normalizes its scale & origin
 * to match the anatomical FDI tooth's real-world millimeter height, and attaches FDI userData
 * so raycasting, selection, and 360° inspection continue working seamlessly.
 */
export async function loadCustomToothGlbFile(
  file: File,
  tooth: ToothRecord,
): Promise<THREE.Group> {
  const buffer = await file.arrayBuffer();
  const loader = new GLTFLoader();

  const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
    loader.parse(
      buffer,
      '',
      (parsed) => resolve(parsed),
      (err) => reject(err),
    );
  });

  const wrapper = new THREE.Group();
  wrapper.name = `tooth_${tooth.fdi}_custom_glb`;
  wrapper.userData.fdi = tooth.fdi;
  wrapper.userData.arch = tooth.arch;
  wrapper.userData.isCustomGlb = true;

  const model = gltf.scene;
  const box = new THREE.Box3().setFromObject(model);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  // Normalize total height to real anatomical (crownHeight + rootLength) in scene units
  const targetHeight = (tooth.dimensions.crownHeight + tooth.dimensions.rootLength) * MM_TO_UNIT;
  const currentMax = Math.max(size.y, size.x, size.z, 0.001);
  const scale = targetHeight / currentMax;

  model.position.sub(center);
  model.scale.setScalar(scale);

  // Align CEJ vertically near local y = 0
  const yShift =
    tooth.arch === 'upper'
      ? (tooth.dimensions.rootLength - tooth.dimensions.crownHeight) * 0.5 * MM_TO_UNIT
      : (tooth.dimensions.crownHeight - tooth.dimensions.rootLength) * 0.5 * MM_TO_UNIT;
  model.position.y += yShift;

  model.traverse((child) => {
    child.userData.fdi = tooth.fdi;
    if ((child as THREE.Mesh).isMesh) {
      const mesh = child as THREE.Mesh;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
    }
  });

  wrapper.add(model);
  return wrapper;
}

/**
 * Registry of optional user-imported custom GLB models keyed by FDI tooth number.
 */
export type CustomGlbRegistry = Partial<Record<FdiToothId, THREE.Group>>;
