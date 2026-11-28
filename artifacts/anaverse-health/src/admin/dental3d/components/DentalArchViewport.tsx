import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  ChevronDown,
  ChevronUp,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { computeDentalArchTransforms } from '../archLayout';
import { ALL_DENTAL_TEETH, ALL_TEETH, CHILD_TEETH, getToothByFdi } from '../dentalData';
import type { CustomGlbRegistry } from '../glbPipeline';
import { exportObjectToGlb } from '../glbPipeline';
import { createDentalMaterials, type DentalMaterialSet } from '../materials';
import {
  buildToothGroup,
  createGingivaArchGeometry,
  type ToothMeshBundle,
} from '../toothGeometry';
import type {
  ArchCameraPreset,
  DentitionMode,
  FdiToothId,
  GingivaMode,
  JawVisibilityMode,
} from '../types';
import {
  createClinicalRenderer,
  createDentalTextures,
  createStudioEnvironment,
  detectSoftwareGl,
  OnDemandRenderController,
} from '../webglUtils';

export interface DentalArchViewportHandle {
  exportArchGlb: () => Promise<void>;
  setCameraPreset: (preset: ArchCameraPreset) => void;
}

interface DentalArchViewportProps {
  dentition: DentitionMode;
  selectedFdi: FdiToothId;
  hoveredFdi: FdiToothId | null;
  jawVisibility: JawVisibilityMode;
  gingivaMode: GingivaMode;
  jawSeparation: number;
  customGlbRegistry: CustomGlbRegistry;
  onSelectTooth: (fdi: FdiToothId) => void;
  onHoverTooth: (fdi: FdiToothId | null) => void;
  onChangeJawVisibility: (mode: JawVisibilityMode) => void;
  onChangeGingivaMode: (mode: GingivaMode) => void;
  onChangeJawSeparation: (val: number) => void;
}

const ARCH_CAMERA_PRESETS: Record<
  ArchCameraPreset,
  { pos: [number, number, number]; target: [number, number, number] }
> = {
  front: { pos: [0, 0.25, 13.8], target: [0, -0.35, -0.4] },
  upper_occlusal: { pos: [0, -10.2, 3.6], target: [0, 0.9, -0.5] },
  lower_occlusal: { pos: [0, 10.2, 3.6], target: [0, -0.9, -0.5] },
  right: { pos: [-12.6, 0.4, 2.4], target: [0, -0.25, -0.4] },
  left: { pos: [12.6, 0.4, 2.4], target: [0, -0.25, -0.4] },
};

// Scratch math helpers pre-allocated outside render loop (zero GC)
const _ndc = new THREE.Vector2();
const _targetPos = new THREE.Vector3();
const _targetLook = new THREE.Vector3();

export const DentalArchViewport = React.forwardRef<
  DentalArchViewportHandle,
  DentalArchViewportProps
>(function DentalArchViewport(props, ref) {
  const {
    dentition,
    selectedFdi,
    hoveredFdi,
    jawVisibility,
    gingivaMode,
    jawSeparation,
    customGlbRegistry,
    onSelectTooth,
    onHoverTooth,
    onChangeJawVisibility,
    onChangeGingivaMode,
    onChangeJawSeparation,
  } = props;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const [dockCollapsed, setDockCollapsed] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false,
  );
  const [activePreset, setActivePreset] = useState<ArchCameraPreset>('front');
  const [webglError, setWebglError] = useState(false);
  const [tooltip, setTooltip] = useState<{
    fdi: FdiToothId;
    x: number;
    y: number;
  } | null>(null);

  // Store latest callbacks & reactive state in refs so WebGL scene mounts once and never resets
  const callbacksRef = useRef({ onSelectTooth, onHoverTooth });
  callbacksRef.current = { onSelectTooth, onHoverTooth };

  const stateRef = useRef({
    dentition,
    selectedFdi,
    hoveredFdi,
    jawVisibility,
    gingivaMode,
    jawSeparation,
    customGlbRegistry,
  });
  stateRef.current = {
    dentition,
    selectedFdi,
    hoveredFdi,
    jawVisibility,
    gingivaMode,
    jawSeparation,
    customGlbRegistry,
  };

  // Scene imperative refs for syncing React state -> Three.js without re-creating renderer
  const sceneApiRef = useRef<{
    requestRender: () => void;
    applyVisualState: () => void;
    rebuildCustomGlbSlot: (fdi: FdiToothId) => void;
    transitionCamera: (preset: ArchCameraPreset) => void;
    zoomBy: (factor: number) => void;
    exportArch: () => Promise<void>;
  } | null>(null);

  useImperativeHandle(ref, () => ({
    exportArchGlb: async () => {
      if (sceneApiRef.current) {
        await sceneApiRef.current.exportArch();
      }
    },
    setCameraPreset: (preset: ArchCameraPreset) => {
      setActivePreset(preset);
      sceneApiRef.current?.transitionCamera(preset);
    },
  }));

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareGl();
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = createClinicalRenderer(container, isSoftwareGl);
    } catch {
      setWebglError(true);
      return;
    }

    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const bgHex = 0x111722;
    scene.background = new THREE.Color(bgHex);
    scene.fog = new THREE.FogExp2(bgHex, 0.022);

    const envMap = createStudioEnvironment(renderer);
    scene.environment = envMap;

    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);
    const aspect = width / height;
    const camera = new THREE.PerspectiveCamera(34, aspect, 0.1, 100);
    const computeFramedPos = (
      basePos: [number, number, number],
      target: [number, number, number],
      asp: number,
      mode: DentitionMode = stateRef.current.dentition,
    ) => {
      const aspectPull = asp < 1.05 ? Math.min(1.85, 1.08 / Math.max(asp, 0.52)) : 1.0;
      const dentitionScale = mode === 'child' ? 0.78 : 1.0;
      const pull = aspectPull * dentitionScale;
      return new THREE.Vector3(
        target[0] + (basePos[0] - target[0]) * pull,
        target[1] + (basePos[1] - target[1]) * pull,
        target[2] + (basePos[2] - target[2]) * pull,
      );
    };
    const initPos = computeFramedPos(
      ARCH_CAMERA_PRESETS.front.pos,
      ARCH_CAMERA_PRESETS.front.target,
      aspect,
      stateRef.current.dentition,
    );
    camera.position.copy(initPos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(...ARCH_CAMERA_PRESETS.front.target);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.07;
    controls.enablePan = true;
    controls.minDistance = 4.6;
    controls.maxDistance = 26;
    controls.rotateSpeed = 0.85;
    controls.zoomSpeed = 0.9;
    controls.update();

    // Calibrated 3-point clinical dental studio lighting (warm key + cool hemi fill + crisp rim)
    const hemiLight = new THREE.HemisphereLight(0xd2e4ff, 0x222a3a, 0.56);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff1dc, 1.48);
    keyLight.position.set(6.5, 8.0, 8.5);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.near = 1;
      keyLight.shadow.camera.far = 28;
      const d = 6.2;
      keyLight.shadow.camera.left = -d;
      keyLight.shadow.camera.right = d;
      keyLight.shadow.camera.top = d;
      keyLight.shadow.camera.bottom = -d;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
    }
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xb8d4f8, 0.55);
    fillLight.position.set(-8.0, 2.5, 4.5);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0xe6f1ff, 0.88);
    rimLight.position.set(0.0, 6.0, -10.0);
    scene.add(rimLight);

    const lowerFill = new THREE.DirectionalLight(0xc9dcf5, 0.36);
    lowerFill.position.set(0, -7.5, 4.0);
    scene.add(lowerFill);

    // Subtle radial contact shadow grounding plane beneath lower jaw
    const shadowCanvas = document.createElement('canvas');
    shadowCanvas.width = 256;
    shadowCanvas.height = 256;
    const sCtx = shadowCanvas.getContext('2d')!;
    const sGrad = sCtx.createRadialGradient(128, 128, 12, 128, 128, 124);
    sGrad.addColorStop(0, 'rgba(3, 6, 12, 0.52)');
    sGrad.addColorStop(0.55, 'rgba(3, 6, 12, 0.22)');
    sGrad.addColorStop(1, 'rgba(3, 6, 12, 0)');
    sCtx.fillStyle = sGrad;
    sCtx.fillRect(0, 0, 256, 256);
    const contactShadowTex = new THREE.CanvasTexture(shadowCanvas);
    const contactShadowGeo = new THREE.PlaneGeometry(11.5, 9.5);
    const contactShadowMat = new THREE.MeshBasicMaterial({
      map: contactShadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.7,
    });
    const contactShadow = new THREE.Mesh(contactShadowGeo, contactShadowMat);
    contactShadow.rotation.x = -Math.PI / 2;
    contactShadow.position.set(0, -3.55, -0.4);
    scene.add(contactShadow);

    // Materials & procedural enamel/cementum/gingiva textures
    const textures = createDentalTextures(renderer.capabilities.getMaxAnisotropy());
    const materials: DentalMaterialSet = createDentalMaterials(textures);

    // Root container group holding both Adult (32) and Child (20) dental arches
    const archRoot = new THREE.Group();
    archRoot.name = 'dental_arch_root';
    scene.add(archRoot);

    const adultArchGroup = new THREE.Group();
    adultArchGroup.name = 'dental_arch_adult_32';
    archRoot.add(adultArchGroup);

    const adultUpperJawGroup = new THREE.Group();
    adultUpperJawGroup.name = 'adult_maxilla_upper_jaw';
    adultArchGroup.add(adultUpperJawGroup);

    const adultLowerJawGroup = new THREE.Group();
    adultLowerJawGroup.name = 'adult_mandible_lower_jaw';
    adultArchGroup.add(adultLowerJawGroup);

    const childArchGroup = new THREE.Group();
    childArchGroup.name = 'dental_arch_child_20';
    archRoot.add(childArchGroup);

    const childUpperJawGroup = new THREE.Group();
    childUpperJawGroup.name = 'child_maxilla_upper_jaw';
    childArchGroup.add(childUpperJawGroup);

    const childLowerJawGroup = new THREE.Group();
    childLowerJawGroup.name = 'child_mandible_lower_jaw';
    childArchGroup.add(childLowerJawGroup);

    // Build all 52 distinct anatomical tooth groups (32 permanent + 20 primary)
    const toothBundles = new Map<FdiToothId, ToothMeshBundle>();
    const toothSlotHolders = new Map<FdiToothId, THREE.Group>();
    const currentLift = new Map<FdiToothId, number>();
    const adultRaycastTargets: THREE.Object3D[] = [];
    const childRaycastTargets: THREE.Object3D[] = [];

    const initialAdultTransforms = computeDentalArchTransforms(stateRef.current.jawSeparation, 'adult');
    const initialChildTransforms = computeDentalArchTransforms(stateRef.current.jawSeparation, 'child');

    for (const tooth of ALL_DENTAL_TEETH) {
      const isChildTooth = tooth.dentition === 'child';
      const slot = new THREE.Group();
      slot.name = `slot_${tooth.fdi}`;
      const tf = (isChildTooth ? initialChildTransforms : initialAdultTransforms)[tooth.fdi];
      slot.position.set(...tf.position);
      slot.rotation.set(...tf.rotation);

      const bundle = buildToothGroup(tooth, materials, !isSoftwareGl);
      slot.add(bundle.group);

      if (isChildTooth) {
        if (tooth.arch === 'upper') {
          childUpperJawGroup.add(slot);
        } else {
          childLowerJawGroup.add(slot);
        }
        childRaycastTargets.push(bundle.crownMesh, ...bundle.rootMeshes);
      } else {
        if (tooth.arch === 'upper') {
          adultUpperJawGroup.add(slot);
        } else {
          adultLowerJawGroup.add(slot);
        }
        adultRaycastTargets.push(bundle.crownMesh, ...bundle.rootMeshes);
      }

      toothBundles.set(tooth.fdi, bundle);
      toothSlotHolders.set(tooth.fdi, slot);
      currentLift.set(tooth.fdi, tooth.fdi === stateRef.current.selectedFdi ? (isChildTooth ? 0.28 : 0.34) : 0);
    }

    // Build sculpted maxillary and mandibular red gingiva meshes for both Adult and Child arches
    const adultUpperGingivaGeo = createGingivaArchGeometry('upper', 0, 'adult');
    const adultLowerGingivaGeo = createGingivaArchGeometry('lower', 0, 'adult');
    const childUpperGingivaGeo = createGingivaArchGeometry('upper', 0, 'child');
    const childLowerGingivaGeo = createGingivaArchGeometry('lower', 0, 'child');

    const adultUpperGingivaMesh = new THREE.Mesh(adultUpperGingivaGeo, materials.gingivaClinical);
    adultUpperGingivaMesh.name = 'adult_upper_gingiva';
    adultUpperGingivaMesh.receiveShadow = !isSoftwareGl;
    adultUpperJawGroup.add(adultUpperGingivaMesh);

    const adultLowerGingivaMesh = new THREE.Mesh(adultLowerGingivaGeo, materials.gingivaClinical);
    adultLowerGingivaMesh.name = 'adult_lower_gingiva';
    adultLowerGingivaMesh.receiveShadow = !isSoftwareGl;
    adultLowerJawGroup.add(adultLowerGingivaMesh);

    const childUpperGingivaMesh = new THREE.Mesh(childUpperGingivaGeo, materials.gingivaClinical);
    childUpperGingivaMesh.name = 'child_upper_gingiva';
    childUpperGingivaMesh.receiveShadow = !isSoftwareGl;
    childUpperJawGroup.add(childUpperGingivaMesh);

    const childLowerGingivaMesh = new THREE.Mesh(childLowerGingivaGeo, materials.gingivaClinical);
    childLowerGingivaMesh.name = 'child_lower_gingiva';
    childLowerGingivaMesh.receiveShadow = !isSoftwareGl;
    childLowerJawGroup.add(childLowerGingivaMesh);

    // Animation transition state (all damped smoothly in render loop)
    let animJawSeparation = stateRef.current.jawSeparation;
    let camTransitionActive = false;

    const applyVisualState = () => {
      const {
        dentition: activeDentition,
        selectedFdi: sel,
        hoveredFdi: hov,
        jawVisibility: jawVis,
        gingivaMode: gMode,
      } = stateRef.current;

      const isChildMode = activeDentition === 'child';
      adultArchGroup.visible = !isChildMode;
      childArchGroup.visible = isChildMode;

      const showUpper = jawVis === 'both' || jawVis === 'upper';
      const showLower = jawVis === 'both' || jawVis === 'lower';
      adultUpperJawGroup.visible = showUpper;
      adultLowerJawGroup.visible = showLower;
      childUpperJawGroup.visible = showUpper;
      childLowerJawGroup.visible = showLower;

      const showGingiva = gMode !== 'roots';
      const gMat =
        gMode === 'clinical' ? materials.gingivaClinical : materials.gingivaTranslucent;
      for (const gMesh of [
        adultUpperGingivaMesh,
        adultLowerGingivaMesh,
        childUpperGingivaMesh,
        childLowerGingivaMesh,
      ]) {
        gMesh.visible = showGingiva;
        gMesh.material = gMat;
      }

      const activeTeeth = isChildMode ? CHILD_TEETH : ALL_TEETH;
      for (const tooth of activeTeeth) {
        const bundle = toothBundles.get(tooth.fdi);
        if (!bundle) continue;
        const isSel = tooth.fdi === sel;
        const isHov = tooth.fdi === hov;

        const crownMat = isSel
          ? materials.enamelSelected
          : isHov
            ? materials.enamelHovered
            : materials.enamelDefault;
        const rootMat = isSel
          ? materials.cementumSelected
          : isHov
            ? materials.cementumHovered
            : materials.cementumDefault;

        bundle.crownMesh.material = crownMat;
        for (const rMesh of bundle.rootMeshes) {
          rMesh.material = rootMat;
        }
      }
    };

    const updateJawPositions = (sep: number) => {
      const activeDentition = stateRef.current.dentition;
      const isChildMode = activeDentition === 'child';
      const activeTeeth = isChildMode ? CHILD_TEETH : ALL_TEETH;
      const transforms = computeDentalArchTransforms(sep, activeDentition);
      const { selectedFdi: sel } = stateRef.current;

      for (const tooth of activeTeeth) {
        const slot = toothSlotHolders.get(tooth.fdi);
        if (!slot) continue;
        const tf = transforms[tooth.fdi];
        const lift = currentLift.get(tooth.fdi) || 0;
        const yDir = tooth.arch === 'upper' ? -1 : 1; // Selected tooth lifts slightly toward occlusal space (non-deforming!)
        const zPull = tooth.fdi === sel ? lift * 0.42 : 0;

        slot.position.set(
          tf.position[0],
          tf.position[1] + yDir * lift,
          tf.position[2] + zPull,
        );
        slot.rotation.set(...tf.rotation);
      }

      // Shift gingiva arches symmetrically with jaw separation
      const adultDeltaY = sep * 0.85;
      adultUpperGingivaMesh.position.y = adultDeltaY;
      adultLowerGingivaMesh.position.y = -adultDeltaY;

      const childDeltaY = sep * 0.72;
      childUpperGingivaMesh.position.y = childDeltaY;
      childLowerGingivaMesh.position.y = -childDeltaY;
    };

    const rebuildCustomGlbSlot = (fdi: FdiToothId) => {
      const slot = toothSlotHolders.get(fdi);
      const customModel = stateRef.current.customGlbRegistry[fdi];
      const bundle = toothBundles.get(fdi);
      if (!slot || !bundle) return;

      // Remove previous custom overlay if present
      const existingCustom = slot.getObjectByName(`custom_glb_instance_${fdi}`);
      if (existingCustom) {
        slot.remove(existingCustom);
      }

      if (customModel) {
        bundle.group.visible = false;
        const clone = customModel.clone(true);
        clone.name = `custom_glb_instance_${fdi}`;
        clone.traverse((child) => {
          child.userData.fdi = fdi;
        });
        slot.add(clone);
      } else {
        bundle.group.visible = true;
      }
    };

    applyVisualState();
    updateJawPositions(animJawSeparation);

    // Pre-warm shaders on GPU devices (skipped on software WebGL per threejs skill)
    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    const renderController = new OnDemandRenderController(renderer, isSoftwareGl, (dt) => {
      let stillMoving = false;

      // 1. Smoothly damp jaw separation
      const targetSep = stateRef.current.jawSeparation;
      if (Math.abs(animJawSeparation - targetSep) > 0.002) {
        animJawSeparation = isSoftwareGl
          ? targetSep
          : THREE.MathUtils.damp(animJawSeparation, targetSep, 10, dt);
        stillMoving = !isSoftwareGl;
      } else {
        animJawSeparation = targetSep;
      }

      // 2. Smoothly damp selected tooth lift (anatomical shape untouched!)
      const activeDentition = stateRef.current.dentition;
      const activeTeeth = activeDentition === 'child' ? CHILD_TEETH : ALL_TEETH;
      const liftAmp = activeDentition === 'child' ? 0.28 : 0.34;
      const selFdi = stateRef.current.selectedFdi;
      for (const tooth of activeTeeth) {
        const cur = currentLift.get(tooth.fdi) || 0;
        const target = tooth.fdi === selFdi ? liftAmp : 0;
        if (Math.abs(cur - target) > 0.002) {
          const next = isSoftwareGl ? target : THREE.MathUtils.damp(cur, target, 11, dt);
          currentLift.set(tooth.fdi, next);
          if (!isSoftwareGl) stillMoving = true;
        } else {
          currentLift.set(tooth.fdi, target);
        }
      }
      updateJawPositions(animJawSeparation);

      // 3. Smoothly damp camera preset transition
      if (camTransitionActive) {
        if (isSoftwareGl) {
          camera.position.copy(_targetPos);
          controls.target.copy(_targetLook);
          camTransitionActive = false;
        } else {
          const alpha = 1 - Math.exp(-8.5 * dt);
          camera.position.lerp(_targetPos, alpha);
          controls.target.lerp(_targetLook, alpha);
          if (
            camera.position.distanceTo(_targetPos) < 0.025 &&
            controls.target.distanceTo(_targetLook) < 0.015
          ) {
            camera.position.copy(_targetPos);
            controls.target.copy(_targetLook);
            camTransitionActive = false;
          } else {
            stillMoving = true;
          }
        }
      }

      const controlsChanged = controls.update();
      if (controlsChanged && !isSoftwareGl) {
        stillMoving = true;
      }

      renderer.render(scene, camera);
      return stillMoving;
    });

    // Cancel camera preset glide as soon as user starts manual OrbitControls drag/zoom
    const onControlsStart = () => {
      camTransitionActive = false;
    };
    const onControlsChange = () => {
      renderController.requestRender();
    };
    controls.addEventListener('start', onControlsStart);
    controls.addEventListener('change', onControlsChange);

    // Raycasting for tooth hover & click selection
    const raycaster = new THREE.Raycaster();
    let lastHoverCheck = 0;
    let pointerDownPos = { x: 0, y: 0 };

    const pickToothAtClient = (clientX: number, clientY: number): FdiToothId | null => {
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      _ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      _ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(_ndc, camera);

      // Filter only visible arch meshes for active dentition (adult 11-48 or child 51-85)
      const { jawVisibility: jawVis, dentition: activeDentition } = stateRef.current;
      const pool = activeDentition === 'child' ? childRaycastTargets : adultRaycastTargets;
      const activeTargets = pool.filter((obj) => {
        const fdi = obj.userData.fdi as FdiToothId | undefined;
        if (!fdi) return false;
        const rec = getToothByFdi(fdi);
        if (!rec) return false;
        const isUpper = rec.arch === 'upper';
        if (jawVis === 'upper' && !isUpper) return false;
        if (jawVis === 'lower' && isUpper) return false;
        return true;
      });

      const hits = raycaster.intersectObjects(activeTargets, false);
      if (hits.length > 0) {
        const fdi = hits[0].object.userData.fdi as FdiToothId | undefined;
        if (fdi) return fdi;
      }
      return null;
    };

    const onPointerDown = (e: PointerEvent) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
    };

    const onPointerUp = (e: PointerEvent) => {
      const moved = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
      if (moved > 6) return; // user orbited/panned, do not trigger click selection
      const hitFdi = pickToothAtClient(e.clientX, e.clientY);
      if (hitFdi) {
        callbacksRef.current.onSelectTooth(hitFdi);
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const now = performance.now();
      if (now - lastHoverCheck < 40) return; // throttled to <= 25Hz
      lastHoverCheck = now;

      const hitFdi = pickToothAtClient(e.clientX, e.clientY);
      if (hitFdi !== stateRef.current.hoveredFdi) {
        callbacksRef.current.onHoverTooth(hitFdi);
      }

      if (hitFdi) {
        renderer.domElement.style.cursor = 'pointer';
        const rect = container.getBoundingClientRect();
        setTooltip({
          fdi: hitFdi,
          x: e.clientX - rect.left,
          y: e.clientY - rect.top,
        });
      } else {
        renderer.domElement.style.cursor = 'grab';
        setTooltip(null);
      }
    };

    const onPointerLeave = () => {
      renderer.domElement.style.cursor = 'grab';
      setTooltip(null);
      if (stateRef.current.hoveredFdi !== null) {
        callbacksRef.current.onHoverTooth(null);
      }
    };

    const onContextLost = (e: Event) => {
      e.preventDefault();
    };
    const onContextRestored = () => {
      renderController.requestRender();
    };

    renderer.domElement.style.cursor = 'grab';
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerleave', onPointerLeave);
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    // ResizeObserver for crisp container sizing & portrait framing
    let lastAspect = aspect;
    const resizeObserver = new ResizeObserver(() => {
      const w = Math.max(container.clientWidth, 1);
      const h = Math.max(container.clientHeight, 1);
      const nextAspect = w / h;
      camera.aspect = nextAspect;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      if ((lastAspect >= 1.0 && nextAspect < 1.0) || (lastAspect < 1.0 && nextAspect >= 1.0)) {
        const cfg = ARCH_CAMERA_PRESETS.front;
        camera.position.copy(computeFramedPos(cfg.pos, cfg.target, nextAspect));
        controls.target.set(...cfg.target);
        controls.update();
      }
      lastAspect = nextAspect;
      renderController.requestRender();
    });
    resizeObserver.observe(container);

    // Expose imperative hooks for React prop sync
    sceneApiRef.current = {
      requestRender: () => renderController.requestRender(),
      applyVisualState: () => {
        applyVisualState();
        renderController.requestRender();
      },
      rebuildCustomGlbSlot: (fdi: FdiToothId) => {
        rebuildCustomGlbSlot(fdi);
        renderController.requestRender();
      },
      transitionCamera: (preset: ArchCameraPreset) => {
        const cfg = ARCH_CAMERA_PRESETS[preset];
        const curAsp = Math.max(container.clientWidth, 1) / Math.max(container.clientHeight, 1);
        _targetPos.copy(computeFramedPos(cfg.pos, cfg.target, curAsp));
        _targetLook.set(...cfg.target);
        camTransitionActive = true;
        renderController.requestRender();
      },
      zoomBy: (factor: number) => {
        camTransitionActive = false;
        const offset = camera.position.clone().sub(controls.target);
        const newLen = THREE.MathUtils.clamp(
          offset.length() * factor,
          controls.minDistance,
          controls.maxDistance,
        );
        offset.setLength(newLen);
        camera.position.copy(controls.target).add(offset);
        controls.update();
        renderController.requestRender();
      },
      exportArch: async () => {
        const isChildMode = stateRef.current.dentition === 'child';
        await exportObjectToGlb(
          isChildMode ? childArchGroup : adultArchGroup,
          isChildMode ? 'dentatlas_20_sut_tishi_modeli.glb' : 'dentatlas_32_tish_modeli.glb',
        );
      },
    };

    renderController.requestRender();

    return () => {
      sceneApiRef.current = null;
      renderController.dispose();
      resizeObserver.disconnect();
      controls.removeEventListener('start', onControlsStart);
      controls.removeEventListener('change', onControlsChange);
      controls.dispose();

      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);

      adultUpperGingivaGeo.dispose();
      adultLowerGingivaGeo.dispose();
      childUpperGingivaGeo.dispose();
      childLowerGingivaGeo.dispose();
      contactShadowGeo.dispose();
      contactShadowMat.dispose();
      contactShadowTex.dispose();
      materials.dispose();
      textures.dispose();
      envMap.dispose();
      renderer.dispose();

      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  // Sync React state changes into the existing WebGL scene (never recreating canvas)
  useEffect(() => {
    sceneApiRef.current?.applyVisualState();
  }, [dentition, selectedFdi, hoveredFdi, jawVisibility, gingivaMode, jawSeparation]);

  // Reframe camera smoothly when switching between Adult (32) and Child (20) arches
  const prevDentitionRef = useRef<DentitionMode>(dentition);
  useEffect(() => {
    if (prevDentitionRef.current !== dentition) {
      prevDentitionRef.current = dentition;
      setActivePreset('front');
      sceneApiRef.current?.transitionCamera('front');
    }
  }, [dentition]);

  useEffect(() => {
    const keys = Object.keys(customGlbRegistry).map(Number) as FdiToothId[];
    for (const fdi of keys) {
      sceneApiRef.current?.rebuildCustomGlbSlot(fdi);
    }
  }, [customGlbRegistry]);

  const hoveredTooth = tooltip ? getToothByFdi(tooltip.fdi) : null;

  const handlePresetClick = (preset: ArchCameraPreset) => {
    setActivePreset(preset);
    sceneApiRef.current?.transitionCamera(preset);
  };

  return (
    <div
      className="relative w-full h-full min-h-[340px] bg-[#111722] overflow-hidden select-none"
      data-testid="arch-3d-viewport"
      data-dentition={dentition}
      data-selected-fdi={selectedFdi}
      data-jaw-visibility={jawVisibility}
      data-gingiva-mode={gingivaMode}
    >
      {/* Isolated WebGL canvas mount — sibling HUD never causes unmount */}
      <div ref={containerRef} className="w-full h-full" />

      {webglError && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#111722] p-6 text-center">
          <div className="max-w-sm space-y-2">
            <p className="text-sm font-semibold text-slate-100">
              WebGL 3D kontekstini ishga tushirib bo‘lmadi
            </p>
            <p className="text-xs text-slate-400">
              Brauzeringizda WebGL qo‘llab-quvvatlanishini tekshiring yoki sahifani yangilang.
            </p>
          </div>
        </div>
      )}

      {/* Minimal top-left clinical orientation caption */}
      <div className="pointer-events-none absolute top-3.5 left-4 z-10 flex items-center gap-2 text-xs text-slate-300/90 max-w-[calc(100%-140px)]">
        <span className="whitespace-nowrap font-semibold text-slate-100">
          {dentition === 'child' ? '20 ta sut tishi modeli (Bolalar)' : '32 ta doimiy tish modeli'}
        </span>
        <span aria-hidden="true" className="hidden sm:inline text-slate-500">
          ·
        </span>
        <span className="hidden sm:inline truncate text-slate-400">
          Aylantirish uchun torting, tanlash uchun bosing
        </span>
      </div>

      {/* Top-right compact zoom & reset controls (solid rgba, zero backdrop-filter) */}
      <div className="absolute top-3 right-3.5 z-10 flex items-center gap-1 rounded-lg border border-white/10 bg-[#151c29]/95 p-1">
        <button
          type="button"
          onClick={() => sceneApiRef.current?.zoomBy(0.84)}
          aria-label="Jag‘ modelini yaqinlashtirish"
          title="Yaqinlashtirish"
          className="flex h-8 w-8 items-center justify-center rounded-md text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
        >
          <ZoomIn className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => sceneApiRef.current?.zoomBy(1.18)}
          aria-label="Jag‘ modelini uzoqlashtirish"
          title="Uzoqlashtirish"
          className="flex h-8 w-8 items-center justify-center rounded-md text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
        >
          <ZoomOut className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => handlePresetClick('front')}
          aria-label="Asosiy ko‘rinishga qaytarish"
          title="Asosiy ko‘rinish"
          className="flex h-8 w-8 items-center justify-center rounded-md text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Hover tooltip showing exact FDI number & tooth name */}
      {tooltip && hoveredTooth && (
        <div
          className="pointer-events-none absolute z-20 rounded-lg border border-blue-500/40 bg-[#131a27]/95 px-2.5 py-1.5 shadow-lg"
          style={{
            left: Math.min(Math.max(tooltip.x + 14, 12), (containerRef.current?.clientWidth || 400) - 210),
            top: Math.max(tooltip.y - 46, 12),
          }}
        >
          <div className="flex items-center gap-2 whitespace-nowrap">
            <span className="font-mono text-xs font-semibold tabular-nums text-blue-400">
              FDI {hoveredTooth.fdi}
            </span>
            <span aria-hidden="true" className="text-slate-600">
              ·
            </span>
            <span className="text-xs font-medium text-slate-100">
              {hoveredTooth.uzShortName}
            </span>
          </div>
        </div>
      )}

      {/* Collapsible Unified Single-Row Bottom Control Dock (no backdrop-filter over WebGL) */}
      <div className="absolute bottom-2.5 left-1/2 z-10 flex w-full max-w-[min(860px,96%)] -translate-x-1/2 flex-col items-center">
        <button
          type="button"
          onClick={() => setDockCollapsed((prev) => !prev)}
          aria-expanded={!dockCollapsed}
          aria-label={dockCollapsed ? '3D boshqaruv panelini ochish' : '3D boshqaruv panelini yashirish'}
          className="mb-0.5 flex items-center gap-1 rounded-t-md border border-b-0 border-white/10 bg-[#151c29]/95 px-2.5 py-0.5 text-[11px] font-medium text-slate-300 transition-colors hover:text-white"
        >
          {dockCollapsed ? (
            <>
              <ChevronUp className="h-3 w-3" />
              <span>Boshqaruv</span>
            </>
          ) : (
            <>
              <ChevronDown className="h-3 w-3" />
              <span>Yashirish</span>
            </>
          )}
        </button>

        {!dockCollapsed && (
          <div className="flex w-full flex-wrap xl:flex-nowrap items-center justify-center xl:justify-between gap-1.5 rounded-xl border border-white/10 bg-[#151c29]/95 px-2.5 py-1.5 shadow-xl">
            {/* Jaw Filter */}
            <div className="flex items-center gap-0.5 rounded-lg bg-[#0d1118] p-0.5" role="group" aria-label="Jag‘ tanlash">
              {(
                [
                  ['both', 'Barchasi'],
                  ['upper', 'Yuqori'],
                  ['lower', 'Pastki'],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => onChangeJawVisibility(mode)}
                  aria-pressed={jawVisibility === mode}
                  className={`whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                    jawVisibility === mode
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* Gingiva / Red Oral Mucosa ON/OFF Toggle + Style */}
            <div className="flex items-center gap-1" role="group" aria-label="Milk qatlami boshqaruvi">
              <button
                type="button"
                onClick={() =>
                  onChangeGingivaMode(gingivaMode === 'roots' ? 'clinical' : 'roots')
                }
                aria-pressed={gingivaMode !== 'roots'}
                data-testid="toggle-gingiva-btn"
                className={`whitespace-nowrap rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors border ${
                  gingivaMode !== 'roots'
                    ? 'border-rose-500/50 bg-rose-600/90 text-white hover:bg-rose-500'
                    : 'border-white/10 bg-[#0d1118] text-slate-300 hover:bg-white/10 hover:text-white'
                }`}
              >
                {gingivaMode !== 'roots' ? 'Milk: Yoqilgan' : 'Milk: O‘chirilgan'}
              </button>

              {gingivaMode !== 'roots' && (
                <div className="flex items-center gap-0.5 rounded-lg bg-[#0d1118] p-0.5">
                  <button
                    type="button"
                    onClick={() => onChangeGingivaMode('clinical')}
                    aria-pressed={gingivaMode === 'clinical'}
                    className={`whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                      gingivaMode === 'clinical'
                        ? 'bg-slate-700 text-white'
                        : 'text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    Realistik
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeGingivaMode('translucent')}
                    aria-pressed={gingivaMode === 'translucent'}
                    className={`whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                      gingivaMode === 'translucent'
                        ? 'bg-slate-700 text-white'
                        : 'text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    Shaffof
                  </button>
                </div>
              )}
            </div>

            {/* Camera Angle Presets */}
            <div className="flex items-center gap-0.5 rounded-lg bg-[#0d1118] p-0.5" role="group" aria-label="Kamera burchagi">
              {(
                [
                  ['front', 'Oldindan'],
                  ['upper_occlusal', 'Yuqoridan'],
                  ['lower_occlusal', 'Pastdan'],
                  ['right', 'Yon'],
                ] as const
              ).map(([preset, label]) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => handlePresetClick(preset)}
                  aria-pressed={activePreset === preset}
                  className={`whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                    activePreset === preset
                      ? 'bg-slate-700 text-white'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* Jaw Opening Slider */}
            <label className="flex items-center gap-1.5 text-[11px] text-slate-300 shrink-0">
              <span className="whitespace-nowrap text-slate-400">Oraliq</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.02}
                value={jawSeparation}
                onChange={(e) => onChangeJawSeparation(parseFloat(e.target.value))}
                aria-label="Jag‘lar oralig‘i"
                className="clinical-slider w-16"
              />
            </label>
          </div>
        )}
      </div>
    </div>
  );
});
