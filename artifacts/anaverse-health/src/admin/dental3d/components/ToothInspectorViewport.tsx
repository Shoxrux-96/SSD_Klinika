import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  Download,
  Pause,
  Play,
  RotateCcw,
  Upload,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { getToothByFdi } from '../dentalData';
import type { CustomGlbRegistry } from '../glbPipeline';
import { exportObjectToGlb, loadCustomToothGlbFile } from '../glbPipeline';
import { createDentalMaterials } from '../materials';
import { buildToothGroup } from '../toothGeometry';
import type { FdiToothId, InspectorCameraPreset } from '../types';
import {
  createClinicalRenderer,
  createDentalTextures,
  createStudioEnvironment,
  detectSoftwareGl,
  OnDemandRenderController,
} from '../webglUtils';

interface ToothInspectorViewportProps {
  selectedFdi: FdiToothId;
  customGlbRegistry: CustomGlbRegistry;
  onImportCustomGlb: (fdi: FdiToothId, model: THREE.Group) => void;
  onResetCustomGlb: (fdi: FdiToothId) => void;
}

const INSPECTOR_PRESETS: Record<
  InspectorCameraPreset,
  { label: string; dir: [number, number, number] }
> = {
  buccal: { label: 'Vestibulyar', dir: [0.22, 0.14, 1.0] },
  lingual: { label: 'Lingval', dir: [-0.2, 0.14, -1.0] },
  occlusal: { label: 'Chaynash', dir: [0.0, 1.0, 0.18] },
  mesial: { label: 'Yon (Proksimal)', dir: [1.0, 0.12, 0.15] },
  apical: { label: 'Ildiz', dir: [0.12, -1.0, 0.25] },
};

const _camGoal = new THREE.Vector3();
const _zeroVec = new THREE.Vector3(0, 0, 0);

export const ToothInspectorViewport: React.FC<ToothInspectorViewportProps> = ({
  selectedFdi,
  customGlbRegistry,
  onImportCustomGlb,
  onResetCustomGlb,
}) => {
  const tooth = getToothByFdi(selectedFdi);
  const hasCustomGlb = Boolean(customGlbRegistry[selectedFdi]);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [autoRotate, setAutoRotate] = useState(false);
  const [activePreset, setActivePreset] = useState<InspectorCameraPreset>('buccal');
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [webglError, setWebglError] = useState(false);

  const stateRef = useRef({ selectedFdi, autoRotate, customGlbRegistry });
  stateRef.current = { selectedFdi, autoRotate, customGlbRegistry };

  const inspectorApiRef = useRef<{
    loadTooth: (fdi: FdiToothId) => void;
    setPreset: (preset: InspectorCameraPreset) => void;
    zoomBy: (factor: number) => void;
    setAutoRotate: (enabled: boolean) => void;
    exportCurrentGlb: () => Promise<void>;
  } | null>(null);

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
    const bgHex = 0x0f1520;
    scene.background = new THREE.Color(bgHex);
    scene.fog = new THREE.FogExp2(bgHex, 0.035);

    const envMap = createStudioEnvironment(renderer);
    scene.environment = envMap;

    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);
    const camera = new THREE.PerspectiveCamera(32, width / height, 0.05, 50);
    camera.position.set(0.95, 0.55, 4.1);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 0, 0);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.07;
    controls.enablePan = false;
    controls.minDistance = 1.9;
    controls.maxDistance = 8.5;
    controls.rotateSpeed = 0.9;
    controls.zoomSpeed = 0.95;
    controls.autoRotate = false;
    controls.autoRotateSpeed = 1.8;
    controls.update();

    // Calibrated macro clinical inspection lighting rig (highlights cusps & fissures without clipping)
    const hemi = new THREE.HemisphereLight(0xd5e6ff, 0x202838, 0.54);
    scene.add(hemi);

    const key = new THREE.DirectionalLight(0xfff1dc, 1.52);
    key.position.set(3.8, 4.8, 4.4);
    if (!isSoftwareGl) {
      key.castShadow = true;
      key.shadow.mapSize.set(1024, 1024);
      key.shadow.camera.near = 0.5;
      key.shadow.camera.far = 16;
      const d = 2.4;
      key.shadow.camera.left = -d;
      key.shadow.camera.right = d;
      key.shadow.camera.top = d;
      key.shadow.camera.bottom = -d;
      key.shadow.bias = -0.0005;
      key.shadow.normalBias = 0.015;
    }
    scene.add(key);

    const fill = new THREE.DirectionalLight(0xb8d4f8, 0.58);
    fill.position.set(-4.5, 1.6, 2.8);
    scene.add(fill);

    const rim = new THREE.DirectionalLight(0xe8f2ff, 1.05);
    rim.position.set(0, 3.0, -5.0);
    scene.add(rim);

    const underFill = new THREE.DirectionalLight(0xc8dcf6, 0.36);
    underFill.position.set(0, -4.5, 2.2);
    scene.add(underFill);

    // Subtle clinical turntable pedestal ring underneath the floating tooth for spatial scale
    const ringGeo = new THREE.RingGeometry(0.92, 0.96, 64);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x3b82f6,
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
    });
    const scaleRing = new THREE.Mesh(ringGeo, ringMat);
    scaleRing.rotation.x = -Math.PI / 2;
    scaleRing.position.y = -1.48;
    scene.add(scaleRing);

    const shadowCanvas = document.createElement('canvas');
    shadowCanvas.width = 128;
    shadowCanvas.height = 128;
    const sCtx = shadowCanvas.getContext('2d')!;
    const sGrad = sCtx.createRadialGradient(64, 64, 4, 64, 64, 60);
    sGrad.addColorStop(0, 'rgba(2, 6, 14, 0.55)');
    sGrad.addColorStop(1, 'rgba(2, 6, 14, 0)');
    sCtx.fillStyle = sGrad;
    sCtx.fillRect(0, 0, 128, 128);
    const contactTex = new THREE.CanvasTexture(shadowCanvas);
    const contactGeo = new THREE.PlaneGeometry(2.4, 2.4);
    const contactMat = new THREE.MeshBasicMaterial({
      map: contactTex,
      transparent: true,
      depthWrite: false,
    });
    const contactMesh = new THREE.Mesh(contactGeo, contactMat);
    contactMesh.rotation.x = -Math.PI / 2;
    contactMesh.position.y = -1.5;
    scene.add(contactMesh);

    const textures = createDentalTextures(renderer.capabilities.getMaxAnisotropy());
    const materials = createDentalMaterials(textures);

    const toothStage = new THREE.Group();
    toothStage.name = 'inspected_tooth_stage';
    scene.add(toothStage);

    let currentToothRoot: THREE.Object3D | null = null;
    let currentFitDistance = 4.6;
    let camTransitionActive = false;

    const mountToothInInspector = (fdi: FdiToothId) => {
      if (currentToothRoot) {
        toothStage.remove(currentToothRoot);
        currentToothRoot = null;
      }

      const record = getToothByFdi(fdi);
      const customGlb = stateRef.current.customGlbRegistry[fdi];

      let modelRoot: THREE.Group;
      if (customGlb) {
        modelRoot = customGlb.clone(true);
      } else {
        // Reuses exact same cached anatomical geometry from arch so shape NEVER changes on selection!
        const bundle = buildToothGroup(record, materials, !isSoftwareGl);
        modelRoot = bundle.group;
      }

      // Compute exact bounding box & sphere to center cleanly and frame with generous margin
      modelRoot.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(modelRoot);
      const center = new THREE.Vector3();
      const size = new THREE.Vector3();
      const sphere = new THREE.Sphere();
      box.getCenter(center);
      box.getSize(size);
      box.getBoundingSphere(sphere);

      currentFitDistance = THREE.MathUtils.clamp(sphere.radius * 3.85, 3.25, 5.6);

      const wrapper = new THREE.Group();
      wrapper.name = `inspector_tooth_${fdi}`;
      modelRoot.position.sub(center);
      wrapper.add(modelRoot);

      // Position scale ring right beneath the centered tooth
      const halfH = Math.max(size.y * 0.5, 0.62);
      scaleRing.position.y = -halfH - 0.24;
      contactMesh.position.y = -halfH - 0.26;

      toothStage.add(wrapper);
      currentToothRoot = wrapper;
    };

    const setCameraForPreset = (preset: InspectorCameraPreset, instant = false) => {
      const record = getToothByFdi(stateRef.current.selectedFdi);
      const dir = [...INSPECTOR_PRESETS[preset].dir] as [number, number, number];
      // For occlusal view, look directly at the chewing cusps with a gentle sculptural angle
      if (preset === 'occlusal') {
        dir[0] = 0.14;
        dir[1] = record.arch === 'upper' ? -1.0 : 1.0;
        dir[2] = 0.28;
      } else if (preset === 'apical') {
        dir[1] = record.arch === 'upper' ? 1.0 : -1.0;
      }

      const dist = preset === 'occlusal' ? currentFitDistance * 0.84 : currentFitDistance;
      const v = new THREE.Vector3(...dir).normalize().multiplyScalar(dist);
      _camGoal.copy(v);

      if (instant || isSoftwareGl) {
        camera.position.copy(_camGoal);
        controls.target.copy(_zeroVec);
        controls.update();
        camTransitionActive = false;
      } else {
        camTransitionActive = true;
      }
    };

    mountToothInInspector(stateRef.current.selectedFdi);
    setCameraForPreset('buccal', true);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    const renderController = new OnDemandRenderController(renderer, isSoftwareGl, (dt) => {
      let stillMoving = false;

      if (camTransitionActive) {
        const alpha = 1 - Math.exp(-9 * dt);
        camera.position.lerp(_camGoal, alpha);
        controls.target.lerp(_zeroVec, alpha);
        if (camera.position.distanceTo(_camGoal) < 0.02) {
          camera.position.copy(_camGoal);
          controls.target.copy(_zeroVec);
          camTransitionActive = false;
        } else {
          stillMoving = true;
        }
      }

      if (stateRef.current.autoRotate) {
        const rotAngle = dt * 0.9;
        const x = camera.position.x;
        const z = camera.position.z;
        camera.position.x = x * Math.cos(rotAngle) - z * Math.sin(rotAngle);
        camera.position.z = x * Math.sin(rotAngle) + z * Math.cos(rotAngle);
        camera.lookAt(controls.target);
        stillMoving = true;
      }

      const changed = controls.update();
      if (changed && !isSoftwareGl) {
        stillMoving = true;
      }

      renderer.render(scene, camera);
      return stillMoving;
    });

    const onControlsStart = () => {
      camTransitionActive = false;
    };
    const onControlsChange = () => {
      renderController.requestRender();
    };
    controls.addEventListener('start', onControlsStart);
    controls.addEventListener('change', onControlsChange);

    const onContextLost = (e: Event) => e.preventDefault();
    const onContextRestored = () => renderController.requestRender();
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);
    renderer.domElement.style.cursor = 'grab';

    const resizeObserver = new ResizeObserver(() => {
      const w = Math.max(container.clientWidth, 1);
      const h = Math.max(container.clientHeight, 1);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      renderController.requestRender();
    });
    resizeObserver.observe(container);

    inspectorApiRef.current = {
      loadTooth: (fdi: FdiToothId) => {
        mountToothInInspector(fdi);
        setCameraForPreset('buccal', false);
        renderController.requestRender();
      },
      setPreset: (preset: InspectorCameraPreset) => {
        setCameraForPreset(preset, false);
        renderController.requestRender();
      },
      zoomBy: (factor: number) => {
        camTransitionActive = false;
        const offset = camera.position.clone().sub(controls.target);
        const len = THREE.MathUtils.clamp(
          offset.length() * factor,
          controls.minDistance,
          controls.maxDistance,
        );
        offset.setLength(len);
        camera.position.copy(controls.target).add(offset);
        controls.update();
        renderController.requestRender();
      },
      setAutoRotate: (enabled: boolean) => {
        if (enabled) {
          camTransitionActive = false;
        }
        renderController.requestRender();
      },
      exportCurrentGlb: async () => {
        if (!currentToothRoot) return;
        await exportObjectToGlb(currentToothRoot, `tooth_fdi_${stateRef.current.selectedFdi}.glb`);
      },
    };

    renderController.requestRender();

    return () => {
      inspectorApiRef.current = null;
      renderController.dispose();
      resizeObserver.disconnect();
      controls.removeEventListener('start', onControlsStart);
      controls.removeEventListener('change', onControlsChange);
      controls.dispose();
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);

      ringGeo.dispose();
      ringMat.dispose();
      contactGeo.dispose();
      contactMat.dispose();
      contactTex.dispose();
      materials.dispose();
      textures.dispose();
      envMap.dispose();
      renderer.dispose();

      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  // Load new selected tooth or updated custom GLB cleanly into existing inspector canvas
  useEffect(() => {
    setActivePreset('buccal');
    inspectorApiRef.current?.loadTooth(selectedFdi);
  }, [selectedFdi, customGlbRegistry]);

  useEffect(() => {
    inspectorApiRef.current?.setAutoRotate(autoRotate);
  }, [autoRotate]);

  const handlePresetClick = (preset: InspectorCameraPreset) => {
    setAutoRotate(false);
    setActivePreset(preset);
    inspectorApiRef.current?.setPreset(preset);
  };

  const handleExportGlb = async () => {
    if (!inspectorApiRef.current) return;
    setExportStatus('Tayyorlanmoqda...');
    try {
      await inspectorApiRef.current.exportCurrentGlb();
      setExportStatus(`tooth_fdi_${selectedFdi}.glb yuklandi`);
      window.setTimeout(() => setExportStatus(null), 2600);
    } catch {
      setExportStatus('Eksportda xatolik yuz berdi');
      window.setTimeout(() => setExportStatus(null), 3000);
    }
  };

  const handleFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const model = await loadCustomToothGlbFile(file, tooth);
      onImportCustomGlb(selectedFdi, model);
      setExportStatus(`${file.name} biriktirildi`);
      window.setTimeout(() => setExportStatus(null), 2600);
    } catch {
      setExportStatus('GLB faylni o‘qib bo‘lmadi');
      window.setTimeout(() => setExportStatus(null), 3000);
    }
  };

  return (
    <aside
      className="flex h-full flex-col bg-[#121824] border-l border-white/[0.08]"
      aria-label="Tanlangan tish 3D tekshiruv oynasi"
      data-testid="tooth-inspector-panel"
    >
      {/* Selected Tooth Header — Clean unboxed metadata, tabular FDI code */}
      <div className="border-b border-white/[0.08] px-5 py-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
              <span
                className={
                  tooth.dentition === 'child'
                    ? 'font-medium text-sky-300'
                    : 'font-medium text-slate-300'
                }
              >
                {tooth.dentition === 'child' ? 'Sut tishi (Bolalar)' : 'Doimiy tish (Kattalar)'}
              </span>
              <span aria-hidden="true">·</span>
              <span>{tooth.uzQuadrant}</span>
              <span aria-hidden="true">·</span>
              <span>{tooth.eruptionAge}</span>
            </div>
            <h2 className="mt-1 text-base font-semibold leading-snug text-slate-50">
              {tooth.uzFullName}
            </h2>
            <p className="mt-0.5 text-xs text-slate-400 truncate">
              {tooth.enName} <span aria-hidden="true">/</span> <span className="italic">{tooth.latinName}</span>
            </p>
          </div>
          <div className="shrink-0 text-right">
            <div className="text-[11px] font-medium text-slate-400">FDI raqami</div>
            <div
              className="font-mono text-2xl font-semibold leading-none tracking-tight tabular-nums text-blue-400"
              data-testid="inspector-fdi-number"
            >
              {tooth.fdi}
            </div>
          </div>
        </div>
      </div>

      {/* Dedicated Large 360° Single-Tooth 3D Viewport */}
      <div
        className="relative flex-1 min-h-[290px] bg-[#0f1520] overflow-hidden select-none"
        data-testid="inspector-3d-viewport"
      >
        <div ref={containerRef} className="w-full h-full" />

        {webglError && (
          <div className="absolute inset-0 flex items-center justify-center p-4 text-center text-xs text-slate-400">
            3D tekshiruv oynasini ko‘rsatib bo‘lmadi.
          </div>
        )}

        {/* Top-left subtle 360° cue */}
        <div className="pointer-events-none absolute top-3 left-3.5 text-[11px] font-medium text-slate-400">
          360° alohida tekshiruv {hasCustomGlb ? '· Maxsus GLB' : ''}
        </div>

        {/* Top-right 3D inspection toolbar */}
        <div className="absolute top-2.5 right-3 z-10 flex items-center gap-1 rounded-lg border border-white/10 bg-[#151c29]/95 p-1">
          <button
            type="button"
            onClick={() => setAutoRotate((prev) => !prev)}
            aria-label={autoRotate ? 'Avto-aylantirishni to‘xtatish' : 'Avto-aylantirishni yoqish'}
            aria-pressed={autoRotate}
            title="360° avto-aylantirish"
            className={`flex h-8 w-8 items-center justify-center rounded-md transition-colors ${
              autoRotate
                ? 'bg-blue-600 text-white'
                : 'text-slate-300 hover:bg-white/10 hover:text-white'
            }`}
          >
            {autoRotate ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => inspectorApiRef.current?.zoomBy(0.84)}
            aria-label="Tishni yaqinlashtirish"
            title="Yaqinlashtirish"
            className="flex h-8 w-8 items-center justify-center rounded-md text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
          >
            <ZoomIn className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => inspectorApiRef.current?.zoomBy(1.18)}
            aria-label="Tishni uzoqlashtirish"
            title="Uzoqlashtirish"
            className="flex h-8 w-8 items-center justify-center rounded-md text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
          >
            <ZoomOut className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => handlePresetClick('buccal')}
            aria-label="Tish ko‘rinishini tiklash"
            title="Tiklash"
            className="flex h-8 w-8 items-center justify-center rounded-md text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Bottom anatomical surface camera presets */}
        <div
          className="absolute bottom-2.5 left-1/2 z-10 flex max-w-[94%] -translate-x-1/2 items-center gap-0.5 overflow-x-auto rounded-lg border border-white/10 bg-[#151c29]/95 p-1"
          role="group"
          aria-label="Anatomik tomonlar"
        >
          {(Object.keys(INSPECTOR_PRESETS) as InspectorCameraPreset[]).map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => handlePresetClick(preset)}
              aria-pressed={activePreset === preset}
              className={`whitespace-nowrap rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                activePreset === preset
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-300 hover:bg-white/5 hover:text-white'
              }`}
            >
              {INSPECTOR_PRESETS[preset].label}
            </button>
          ))}
        </div>
      </div>

      {/* Clinical Anatomical Spec Sheet — Clean hairline dividers, tabular numbers, zero nested cards */}
      <div className="border-t border-white/[0.08] px-5 py-4 space-y-3.5">
        <div className="grid grid-cols-4 gap-3 border-b border-white/[0.06] pb-3.5">
          <div>
            <div className="text-[11px] text-slate-400">Toj eni</div>
            <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-slate-100">
              {tooth.dimensions.crownWidth.toFixed(1)} mm
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">Toj bo‘yi</div>
            <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-slate-100">
              {tooth.dimensions.crownHeight.toFixed(1)} mm
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">Ildiz uzunligi</div>
            <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-slate-100">
              {tooth.dimensions.rootLength.toFixed(1)} mm
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">Ildiz / Do‘mboq</div>
            <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-slate-100">
              {tooth.rootCount} / {tooth.cuspCount > 0 ? tooth.cuspCount : '—'}
            </div>
          </div>
        </div>

        <div className="space-y-1.5 text-xs leading-relaxed text-slate-300">
          <p>{tooth.anatomySummary}</p>
          <p className="text-slate-400">
            <span className="font-medium text-slate-300">Ildiz tuzilishi:</span> {tooth.rootDescription}
          </p>
        </div>

        {/* Real GLB Export / Custom GLB Import Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleExportGlb}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-blue-500"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Tish GLB eksport</span>
            </button>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-white/[0.08]"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>GLB yuklash</span>
            </button>

            {hasCustomGlb && (
              <button
                type="button"
                onClick={() => onResetCustomGlb(selectedFdi)}
                className="whitespace-nowrap rounded-lg px-2 py-1.5 text-xs font-medium text-slate-400 transition-colors hover:text-slate-200"
              >
                Asl model
              </button>
            )}

            <input
              ref={fileInputRef}
              type="file"
              accept=".glb,.gltf"
              onChange={handleFileImport}
              className="hidden"
              aria-label="Maxsus GLB tish modelini yuklash"
            />
          </div>

          {exportStatus && (
            <span className="text-[11px] font-medium text-blue-400">{exportStatus}</span>
          )}
        </div>
      </div>
    </aside>
  );
};
