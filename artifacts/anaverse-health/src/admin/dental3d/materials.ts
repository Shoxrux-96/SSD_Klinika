import * as THREE from 'three';
import type { ProceduralDentalTextures } from './webglUtils';

export interface DentalMaterialSet {
  enamelDefault: THREE.MeshPhysicalMaterial;
  enamelHovered: THREE.MeshPhysicalMaterial;
  enamelSelected: THREE.MeshPhysicalMaterial;
  cementumDefault: THREE.MeshPhysicalMaterial;
  cementumHovered: THREE.MeshPhysicalMaterial;
  cementumSelected: THREE.MeshPhysicalMaterial;
  gingivaClinical: THREE.MeshPhysicalMaterial;
  gingivaTranslucent: THREE.MeshPhysicalMaterial;
  dispose: () => void;
}

/**
 * Creates physically-based clinical dental materials calibrated for ACESFilmicToneMapping
 * and RoomEnvironment reflections:
 * - Enamel: natural hydroxyapatite optical gloss (ior 1.62, clearcoat 0.92, roughness 0.16)
 *   with vertexColors enabled for warm cervical-to-opalescent-incisal translucency & fissure shading.
 * - Cementum / Root Dentin: warm matte-satin dentin (roughness 0.54, clearcoat 0.10),
 *   creating crisp physical roughness contrast (>= 0.35 delta) against glossy enamel.
 * - Gingiva: wet mucosal coral-rose (roughness 0.34, clearcoat 0.62) in opaque or translucent X-ray mode.
 */
/**
 * Creates physically-based clinical dental materials calibrated for ACESFilmicToneMapping
 * and RoomEnvironment reflections:
 * - Enamel: natural hydroxyapatite optical gloss (ior 1.62, clearcoat 0.92, roughness 0.16)
 *   with vertexColors enabled for warm cervical-to-opalescent-incisal translucency & fissure shading.
 * - Cementum / Root Dentin: warm matte-satin dentin (roughness 0.54, clearcoat 0.10),
 *   creating crisp physical roughness contrast (>= 0.35 delta) against glossy enamel.
 * - Gingiva: wet mucosal coral-rose (roughness 0.34, clearcoat 0.62) in opaque or translucent X-ray mode.
 */
export function createDentalMaterials(textures: ProceduralDentalTextures): DentalMaterialSet {
  // Enamel: bright natural hydroxyapatite with warm ivory body shade and opalescent translucency gradient
  const enamelBaseConfig: THREE.MeshPhysicalMaterialParameters = {
    color: new THREE.Color('#ffffff'), // bright ivory body shade as base (vertex colors override for incisal effect)
    vertexColors: true,
    roughness: 0.12, // slightly rougher for natural enamel diffusion
    roughnessMap: textures.enamelRoughness,
    metalness: 0.0,
    ior: 1.63, // hydroxyapatite IOR for proper subsurface scattering
    reflectivity: 0.70,
    clearcoat: 0.94, // strong clear coat for enamel prismatic shine
    clearcoatRoughness: 0.08,
    bumpMap: textures.enamelBump,
    bumpScale: 0.0055,
    envMapIntensity: 0.50,
    sheen: 0.10,
    sheenRoughness: 0.45,
    sheenColor: new THREE.Color('#f0e8e0'), // bright white sheen
  };

  const enamelDefault = new THREE.MeshPhysicalMaterial(enamelBaseConfig);

  const enamelHovered = new THREE.MeshPhysicalMaterial({
    ...enamelBaseConfig,
    emissive: new THREE.Color('#0d6efd'), // subtle blue-ish shadow for depth
    emissiveIntensity: 0.14,
    clearcoat: 0.96, // increased clearcoat for hovered state
  });

  const enamelSelected = new THREE.MeshPhysicalMaterial({
    ...enamelBaseConfig,
    color: new THREE.Color('#fff0e0'), // selected state with warm glow
    emissive: new THREE.Color('#ff6b6b'),
    emissiveIntensity: 0.22,
    clearcoat: 0.98,
    clearcoatRoughness: 0.06,
  });

  // Cementum / Root Dentin: bright warm matte-satin dentin with authentic ochre gradient
  const cementumBaseConfig: THREE.MeshPhysicalMaterialParameters = {
    color: new THREE.Color('#fdf6ec'), // bright warm ivory body color (vertex colors for cervical-apical gradient)
    vertexColors: true,
    roughness: 0.48, // matte-satin dentin surface
    metalness: 0.01, // slight metalness for aged dentin appearance
    ior: 1.49, // dentin IOR
    clearcoat: 0.12, // slight clearcoat for dull dentin contrast
    clearcoatRoughness: 0.45, 
    bumpMap: textures.cementumBump,
    bumpScale: 0.012,
    envMapIntensity: 0.35,
  };

  const cementumDefault = new THREE.MeshPhysicalMaterial(cementumBaseConfig);

  const cementumHovered = new THREE.MeshPhysicalMaterial({
    ...cementumBaseConfig,
    emissive: new THREE.Color('#0d6efd'),
    emissiveIntensity: 0.10,
  });

  const cementumSelected = new THREE.MeshPhysicalMaterial({
    ...cementumBaseConfig,
    emissive: new THREE.Color('#2563eb'),
    emissiveIntensity: 0.20,
  });

  // Gingiva: yorqin och qizil (bright light-red) nam milk — tekstura to'liq yorqin ko'rinadi
  const gingivaClinical = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#ffffff'), // oq baza — och qizil albedo tekstura yorqin chiqadi
    map: textures.gingivaAlbedo,
    vertexColors: true,
    roughness: 0.30, // slightly smoother wet mucosal surface
    metalness: 0.0,
    ior: 1.42,
    clearcoat: 0.65, // stronger clearcoat for vivid wet look
    clearcoatRoughness: 0.12,
    bumpMap: textures.gingivaBump,
    bumpScale: 0.015,
    envMapIntensity: 0.45,
    sheen: 0.40,
    sheenRoughness: 0.42,
    sheenColor: new THREE.Color('#ff6b6b'), // vivid coral sheen for vitality
  });

  const gingivaTranslucent = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#ffe0ec'), // same coral-rose base for translucency
    map: textures.gingivaAlbedo,
    vertexColors: true,
    roughness: 0.36,
    metalness: 0.0,
    clearcoat: 0.48,
    clearcoatRoughness: 0.22,
    transparent: true,
    opacity: 0.42, // more natural translucency for gum tissue
    depthWrite: false,
    side: THREE.FrontSide,
    envMapIntensity: 0.48,
  });

  return {
    enamelDefault,
    enamelHovered,
    enamelSelected,
    cementumDefault,
    cementumHovered,
    cementumSelected,
    gingivaClinical,
    gingivaTranslucent,
    dispose: () => {
      enamelDefault.dispose();
      enamelHovered.dispose();
      enamelSelected.dispose();
      cementumDefault.dispose();
      cementumHovered.dispose();
      cementumSelected.dispose();
      gingivaClinical.dispose();
      gingivaTranslucent.dispose();
    },
  };
}

