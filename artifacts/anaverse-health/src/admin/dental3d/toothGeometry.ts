import * as THREE from 'three';
import {
  computeDentalArchTransforms,
  MM_TO_UNIT,
  sampleGingivaRidgePoints,
} from './archLayout';
import { getTeethByArch } from './dentalData';
import type { DentalMaterialSet } from './materials';
import type { ArchType, DentitionMode, ToothRecord } from './types';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Smooth 2D Gaussian lobe for sculpting anatomical cusps & pits */
function gauss2(x: number, z: number, cx: number, cz: number, sx: number, sz: number): number {
  const dx = (x - cx) / sx;
  const dz = (z - cz) / sz;
  return Math.exp(-0.5 * (dx * dx + dz * dz));
}

/**
 * Computes the anatomical crown occlusal/incisal relief and axial wall contour
 * for any of the 16 distinct human permanent tooth morphologies (8 classes x 2 arches).
 *
 * Normalized inputs:
 *  - uDistal in [-1, 1]: -1 = Mesial, +1 = Distal
 *  - uBuccal in [-1, 1]: -1 = Lingual/Palatal, +1 = Buccal/Labial
 *  - rNorm in [0, 1]: radial distance from tooth axis (0 = center of occlusal table, 1 = outer perimeter)
 *
 * Returns { heightFactor, fissureDepth }:
 *  - heightFactor: relative elevation along occlusal direction (typically 0.78..1.05)
 *  - fissureDepth: 0..1 intensity of anatomical occlusal fissure (used for subtle micro-shading)
 */
function evaluateOcclusalAnatomy(
  tooth: ToothRecord,
  uDistal: number,
  uBuccal: number,
  rNorm: number,
): { heightFactor: number; fissureDepth: number } {
  const isUpper = tooth.arch === 'upper';
  const tc = tooth.toothClass;

  // 1. INCISORS (Central & Lateral, Upper & Lower): Chisel blade edge
  if (tc === 'central_incisor' || tc === 'lateral_incisor') {
    const isLateral = tc === 'lateral_incisor';
    // Distoincisal corner rounds gently off (more pronounced on upper lateral incisor)
    const distalCornerDrop =
      uDistal > 0.2
        ? Math.pow((uDistal - 0.2) / 0.8, 2.2) * (isUpper ? (isLateral ? 0.16 : 0.065) : 0.05)
        : 0;
    const mesialCornerDrop =
      uDistal < -0.55
        ? Math.pow((-uDistal - 0.55) / 0.45, 2.2) * (isUpper && isLateral ? 0.06 : 0.025)
        : 0;
    // Slight lingual bevel on incisal edge
    const edgeRidge = Math.exp(-Math.pow((uBuccal - (isUpper ? 0.12 : -0.05)) / 0.36, 2)) * 0.05;
    // Subtle anatomical mamelon ripples on incisal edge
    const mamelon = Math.cos(uDistal * Math.PI * 2.5) * 0.008 * (1 - Math.abs(uBuccal) * 0.5);
    return {
      heightFactor: 0.96 + edgeRidge + mamelon - distalCornerDrop - mesialCornerDrop,
      fissureDepth: 0,
    };
  }

  // 2. CANINE (Upper & Lower): Pointed cusp tip (slightly mesial of center) with mesial & distal cusp slopes
  if (tc === 'canine') {
    const tipX = -0.08; // anatomical cusp tip is slightly mesial
    const dx = uDistal - tipX;
    const slope = dx < 0 ? Math.abs(dx) * 0.24 : Math.abs(dx) * 0.31; // distal slope is longer/steeper
    const ridge = Math.exp(-Math.pow((uBuccal - 0.08) / 0.45, 2)) * 0.06;
    const tipPeak = gauss2(uDistal, uBuccal, tipX, 0.08, 0.35, 0.35) * 0.09;
    return {
      heightFactor: 0.95 + ridge + tipPeak - slope,
      fissureDepth: 0,
    };
  }

  // 3. FIRST PREMOLAR (Upper: 2 prominent cusps B & P; Lower: dominant B cusp + small L cusp)
  if (tc === 'first_premolar') {
    if (isUpper) {
      const buccalCusp = gauss2(uDistal, uBuccal, -0.04, 0.62, 0.52, 0.38) * 0.26;
      const palatalCusp = gauss2(uDistal, uBuccal, -0.08, -0.58, 0.48, 0.36) * 0.21;
      const mesialRidge = gauss2(uDistal, uBuccal, -0.82, 0.0, 0.24, 0.65) * 0.09;
      const distalRidge = gauss2(uDistal, uBuccal, 0.82, 0.0, 0.24, 0.65) * 0.09;
      const centralGroove =
        Math.exp(-Math.pow((uBuccal + 0.03) / 0.14, 2)) *
        smoothstep(0.92, 0.55, Math.abs(uDistal)) *
        0.16;
      const pits =
        (gauss2(uDistal, uBuccal, -0.52, -0.03, 0.16, 0.18) +
          gauss2(uDistal, uBuccal, 0.52, -0.03, 0.16, 0.18)) *
        0.07;

      const fissure = clamp((centralGroove + pits) * 3.8, 0, 1) * smoothstep(0.95, 0.4, rNorm);
      return {
        heightFactor: 0.84 + buccalCusp + palatalCusp + mesialRidge + distalRidge - centralGroove - pits,
        fissureDepth: fissure,
      };
    } else {
      // Lower 1st Premolar: tall buccal cusp slightly tilted lingually, noticeably smaller lingual cusp
      const buccalCusp = gauss2(uDistal, uBuccal, -0.04, 0.46, 0.52, 0.42) * 0.31;
      const lingualCusp = gauss2(uDistal, uBuccal, -0.08, -0.62, 0.4, 0.32) * 0.13;
      const transverseRidge = gauss2(uDistal, uBuccal, -0.04, 0.0, 0.25, 0.45) * 0.05;
      const mesialFossa = gauss2(uDistal, uBuccal, -0.46, -0.18, 0.2, 0.22) * 0.11;
      const distalFossa = gauss2(uDistal, uBuccal, 0.48, -0.14, 0.22, 0.24) * 0.12;
      const fissure = clamp((mesialFossa + distalFossa) * 4.5, 0, 1) * smoothstep(0.92, 0.35, rNorm);
      return {
        heightFactor: 0.78 + buccalCusp + lingualCusp + transverseRidge - mesialFossa - distalFossa,
        fissureDepth: fissure,
      };
    }
  }

  // 4. SECOND PREMOLAR (Upper: balanced 2-cusp oval; Lower: 3-cusp Y-groove)
  if (tc === 'second_premolar') {
    if (isUpper) {
      const buccalCusp = gauss2(uDistal, uBuccal, 0.0, 0.58, 0.54, 0.4) * 0.22;
      const palatalCusp = gauss2(uDistal, uBuccal, -0.04, -0.56, 0.52, 0.38) * 0.2;
      const marginal =
        (gauss2(uDistal, uBuccal, -0.82, 0.0, 0.24, 0.68) +
          gauss2(uDistal, uBuccal, 0.82, 0.0, 0.24, 0.68)) *
        0.09;
      const groove =
        Math.exp(-Math.pow(uBuccal / 0.15, 2)) * smoothstep(0.84, 0.45, Math.abs(uDistal)) * 0.14;
      const fissure = clamp(groove * 4.2, 0, 1) * smoothstep(0.92, 0.35, rNorm);
      return {
        heightFactor: 0.85 + buccalCusp + palatalCusp + marginal - groove,
        fissureDepth: fissure,
      };
    } else {
      // Lower 2nd Premolar: 1 large buccal cusp + 2 lingual cusps (mesiolingual > distolingual) + Y-groove
      const bCusp = gauss2(uDistal, uBuccal, 0.0, 0.54, 0.58, 0.4) * 0.25;
      const mlCusp = gauss2(uDistal, uBuccal, -0.44, -0.56, 0.42, 0.36) * 0.19;
      const dlCusp = gauss2(uDistal, uBuccal, 0.48, -0.56, 0.38, 0.34) * 0.15;
      const centralGroove =
        Math.exp(-Math.pow((uBuccal + 0.04) / 0.14, 2)) * smoothstep(0.85, 0.4, Math.abs(uDistal)) * 0.14;
      const lingualGroove =
        Math.exp(-Math.pow((uDistal - 0.05) / 0.14, 2)) *
        smoothstep(0.05, -0.25, uBuccal) *
        smoothstep(-0.92, -0.45, uBuccal) *
        0.12;
      const fissure = clamp((centralGroove + lingualGroove) * 4.2, 0, 1) * smoothstep(0.95, 0.35, rNorm);
      return {
        heightFactor: 0.82 + bCusp + mlCusp + dlCusp - centralGroove - lingualGroove,
        fissureDepth: fissure,
      };
    }
  }

  // 5. FIRST MOLAR (Upper: 4 cusps + oblique ridge; Lower: 5 cusps pentagonal)
  if (tc === 'first_molar') {
    if (isUpper) {
      // 4 major cusps: MB, DB, large MP, smaller DP
      const mb = gauss2(uDistal, uBuccal, -0.46, 0.56, 0.44, 0.38) * 0.24;
      const db = gauss2(uDistal, uBuccal, 0.48, 0.52, 0.4, 0.36) * 0.22;
      const mp = gauss2(uDistal, uBuccal, -0.36, -0.54, 0.5, 0.42) * 0.26;
      const dp = gauss2(uDistal, uBuccal, 0.56, -0.56, 0.36, 0.34) * 0.18;
      // Oblique ridge running from MP (-0.36, -0.54) to DB (+0.48, +0.52)
      const obliqueDist = Math.abs(uBuccal - 1.15 * uDistal - 0.02);
      const obliqueRidge =
        Math.exp(-Math.pow(obliqueDist / 0.22, 2)) * smoothstep(0.75, 0.2, rNorm) * 0.075;
      // Central fossa & developmental grooves
      const centralFossa = gauss2(uDistal, uBuccal, -0.06, 0.04, 0.24, 0.22) * 0.16;
      const distalFossa = gauss2(uDistal, uBuccal, 0.44, -0.14, 0.22, 0.2) * 0.13;
      const mdGroove =
        Math.exp(-Math.pow((uBuccal - 0.02) / 0.12, 2)) * smoothstep(0.88, 0.5, Math.abs(uDistal)) * 0.11;
      const buccalGroove =
        Math.exp(-Math.pow((uDistal - 0.04) / 0.13, 2)) * smoothstep(-0.05, 0.3, uBuccal) * 0.12;
      const palatalGroove =
        Math.exp(-Math.pow((uDistal - 0.22) / 0.13, 2)) * smoothstep(0.0, -0.35, uBuccal) * 0.12;

      const grooveSum = centralFossa + distalFossa + mdGroove + buccalGroove + palatalGroove;
      const fissure = clamp(grooveSum * 3.1, 0, 1) * smoothstep(0.96, 0.4, rNorm);
      return {
        heightFactor: 0.82 + mb + db + mp + dp + obliqueRidge - grooveSum * 0.72,
        fissureDepth: fissure,
      };
    } else {
      // Lower 1st Molar: 5 authentic cusps (MB, DB, Distal on buccal; ML, DL on lingual)
      const mb = gauss2(uDistal, uBuccal, -0.56, 0.54, 0.38, 0.38) * 0.23;
      const db = gauss2(uDistal, uBuccal, 0.08, 0.58, 0.36, 0.36) * 0.22;
      const dCusp = gauss2(uDistal, uBuccal, 0.68, 0.36, 0.3, 0.32) * 0.17;
      const ml = gauss2(uDistal, uBuccal, -0.46, -0.56, 0.44, 0.38) * 0.25;
      const dl = gauss2(uDistal, uBuccal, 0.46, -0.54, 0.42, 0.38) * 0.23;

      const centralGroove =
        Math.exp(-Math.pow((uBuccal + 0.02) / 0.12, 2)) * smoothstep(0.9, 0.48, Math.abs(uDistal)) * 0.15;
      const mbGroove =
        Math.exp(-Math.pow((uDistal + 0.22) / 0.12, 2)) * smoothstep(-0.05, 0.35, uBuccal) * 0.12;
      const dbGroove =
        Math.exp(-Math.pow((uDistal - 0.42) / 0.12, 2)) * smoothstep(-0.05, 0.35, uBuccal) * 0.11;
      const lingGroove =
        Math.exp(-Math.pow((uDistal - 0.02) / 0.13, 2)) * smoothstep(0.05, -0.35, uBuccal) * 0.13;
      const centralFossa = gauss2(uDistal, uBuccal, -0.04, 0.0, 0.24, 0.22) * 0.13;

      const grooveSum = centralGroove + mbGroove + dbGroove + lingGroove + centralFossa;
      const fissure = clamp(grooveSum * 3.1, 0, 1) * smoothstep(0.96, 0.4, rNorm);
      return {
        heightFactor: 0.81 + mb + db + dCusp + ml + dl - grooveSum * 0.72,
        fissureDepth: fissure,
      };
    }
  }

  // 6. SECOND MOLAR (Upper: 4 cusps rhomboidal; Lower: 4 cusps symmetrical cruciform '+')
  if (tc === 'second_molar') {
    if (isUpper) {
      const mb = gauss2(uDistal, uBuccal, -0.46, 0.56, 0.44, 0.38) * 0.24;
      const db = gauss2(uDistal, uBuccal, 0.46, 0.5, 0.38, 0.36) * 0.21;
      const mp = gauss2(uDistal, uBuccal, -0.34, -0.54, 0.52, 0.42) * 0.25;
      const dp = gauss2(uDistal, uBuccal, 0.54, -0.54, 0.32, 0.32) * 0.15;
      const mdGroove =
        Math.exp(-Math.pow(uBuccal / 0.13, 2)) * smoothstep(0.88, 0.45, Math.abs(uDistal)) * 0.14;
      const crossGroove =
        Math.exp(-Math.pow((uDistal - 0.06) / 0.14, 2)) * smoothstep(0.92, 0.4, Math.abs(uBuccal)) * 0.13;
      const centralPit = gauss2(uDistal, uBuccal, 0.02, 0.0, 0.24, 0.22) * 0.12;
      const grooveSum = mdGroove + crossGroove + centralPit;
      const fissure = clamp(grooveSum * 3.4, 0, 1) * smoothstep(0.95, 0.38, rNorm);
      return {
        heightFactor: 0.82 + mb + db + mp + dp - grooveSum * 0.74,
        fissureDepth: fissure,
      };
    } else {
      // Lower 2nd Molar: iconic 4-cusp symmetrical cruciform '+' pattern
      const mb = gauss2(uDistal, uBuccal, -0.48, 0.52, 0.42, 0.38) * 0.23;
      const db = gauss2(uDistal, uBuccal, 0.48, 0.52, 0.42, 0.38) * 0.22;
      const ml = gauss2(uDistal, uBuccal, -0.48, -0.52, 0.42, 0.38) * 0.24;
      const dl = gauss2(uDistal, uBuccal, 0.48, -0.52, 0.42, 0.38) * 0.22;
      const mdGroove =
        Math.exp(-Math.pow(uBuccal / 0.13, 2)) * smoothstep(0.9, 0.45, Math.abs(uDistal)) * 0.15;
      const blGroove =
        Math.exp(-Math.pow(uDistal / 0.13, 2)) * smoothstep(0.9, 0.45, Math.abs(uBuccal)) * 0.15;
      const centerPit = gauss2(uDistal, uBuccal, 0.0, 0.0, 0.22, 0.22) * 0.12;
      const grooveSum = mdGroove + blGroove + centerPit;
      const fissure = clamp(grooveSum * 3.3, 0, 1) * smoothstep(0.96, 0.38, rNorm);
      return {
        heightFactor: 0.81 + mb + db + ml + dl - grooveSum * 0.75,
        fissureDepth: fissure,
      };
    }
  }

  // 7. THIRD MOLAR / WISDOM TOOTH (Upper: heart-shaped 3-cusp; Lower: bulbous rounded 4-cusp)
  if (isUpper) {
    const mb = gauss2(uDistal, uBuccal, -0.46, 0.5, 0.44, 0.38) * 0.21;
    const db = gauss2(uDistal, uBuccal, 0.44, 0.48, 0.4, 0.36) * 0.19;
    const pCusp = gauss2(uDistal, uBuccal, -0.06, -0.52, 0.58, 0.42) * 0.23;
    const fossa = gauss2(uDistal, uBuccal, 0.0, 0.04, 0.28, 0.24) * 0.15;
    const groove =
      Math.exp(-Math.pow((uBuccal - 0.06) / 0.15, 2)) * smoothstep(0.84, 0.35, Math.abs(uDistal)) * 0.11;
    const fissure = clamp((fossa + groove) * 3.5, 0, 1) * smoothstep(0.92, 0.35, rNorm);
    return {
      heightFactor: 0.83 + mb + db + pCusp - (fossa + groove) * 0.75,
      fissureDepth: fissure,
    };
  } else {
    const mb = gauss2(uDistal, uBuccal, -0.46, 0.48, 0.42, 0.38) * 0.2;
    const db = gauss2(uDistal, uBuccal, 0.46, 0.48, 0.42, 0.38) * 0.19;
    const ml = gauss2(uDistal, uBuccal, -0.46, -0.48, 0.42, 0.38) * 0.21;
    const dl = gauss2(uDistal, uBuccal, 0.46, -0.48, 0.42, 0.38) * 0.19;
    const mdGroove =
      Math.exp(-Math.pow(uBuccal / 0.15, 2)) * smoothstep(0.86, 0.4, Math.abs(uDistal)) * 0.13;
    const blGroove =
      Math.exp(-Math.pow(uDistal / 0.15, 2)) * smoothstep(0.86, 0.4, Math.abs(uBuccal)) * 0.12;
    const grooveSum = mdGroove + blGroove;
    const fissure = clamp(grooveSum * 3.5, 0, 1) * smoothstep(0.92, 0.35, rNorm);
    return {
      heightFactor: 0.82 + mb + db + ml + dl - grooveSum * 0.72,
      fissureDepth: fissure,
    };
  }
}

/**
 * Evaluates cross-section superellipse/anatomical radius modifier at angle theta & axial height tWall in [0,1].
 */
function evaluateCrownCrossSection(
  tooth: ToothRecord,
  cosT: number,
  sinT: number,
  tWall: number,
  sideSign: number,
): { rx: number; rz: number } {
  const isUpper = tooth.arch === 'upper';
  const tc = tooth.toothClass;
  const uDistal = cosT * sideSign; // -1 mesial, +1 distal
  const uBuccal = sinT; // +1 buccal/labial, -1 lingual/palatal

  // Base half-dimensions in scene units
  const halfW = tooth.dimensions.crownWidth * 0.5 * MM_TO_UNIT;
  const halfD = tooth.dimensions.crownDepth * 0.5 * MM_TO_UNIT;

  // Cervical constriction at CEJ (tWall = 0) expanding cleanly to height of contour (tWall ~ 0.38-0.55)
  const cervicalNarrowX = tc === 'central_incisor' || tc === 'lateral_incisor' ? 0.72 : 0.77;
  const cervicalNarrowZ = 0.82;

  let widthProfile =
    cervicalNarrowX + (1 - cervicalNarrowX) * Math.sin(clamp(tWall, 0, 1) * Math.PI * 0.68);
  let depthProfile =
    cervicalNarrowZ + (1 - cervicalNarrowZ) * Math.sin(clamp(tWall, 0, 1) * Math.PI * 0.78);

  // Tooth-class specific silhouette shaping!
  if (tc === 'central_incisor' || tc === 'lateral_incisor') {
    // Incisors flare widest near incisal third and taper dramatically labiolingually into a sharp chisel blade
    widthProfile = 0.70 + 0.33 * smoothstep(0.0, 0.72, tWall) - 0.04 * smoothstep(0.85, 1.0, tWall);
    // Labiolingual thickness: thick cervical cingulum tapering into thin incisal blade
    const cingulumBulge = uBuccal < 0 ? Math.exp(-Math.pow((tWall - 0.25) / 0.19, 2)) * 0.22 : 0;
    const lingualFossa =
      uBuccal < -0.15
        ? -Math.exp(-Math.pow((tWall - 0.65) / 0.22, 2)) *
          Math.exp(-Math.pow(uDistal / 0.55, 2)) *
          (isUpper ? 0.24 : 0.12)
        : 0;
    const bladeTaper = 1.0 - 0.74 * smoothstep(0.28, 1.0, tWall);
    // Labial subtle developmental grooves
    const labialLobe =
      uBuccal > 0.2 ? Math.cos(uDistal * Math.PI * 2.4) * 0.025 * smoothstep(0.2, 0.8, tWall) : 0;

    depthProfile = clamp(bladeTaper + cingulumBulge + lingualFossa + labialLobe, 0.16, 1.12);

    // Subtle squareness near incisal corners (superellipse boost)
    const sq = 1 + 0.07 * Math.pow(Math.abs(cosT * sinT), 1.4) * smoothstep(0.3, 0.85, tWall);
    return { rx: halfW * widthProfile * sq, rz: halfD * depthProfile };
  }

  if (tc === 'canine') {
    // Pentagonal/diamond labial silhouette: widest at junction of middle & incisal third, then tapering toward cusp tip
    widthProfile = 0.74 + 0.29 * Math.sin(clamp(tWall, 0, 1) * Math.PI * 0.74);
    // Prominent labial vertical ridge along center (+Z) & strong lingual cingulum
    const labialRidge =
      uBuccal > 0 ? Math.exp(-Math.pow(uDistal / 0.45, 2)) * 0.13 * Math.sin(tWall * Math.PI * 0.85) : 0;
    const cingulum = uBuccal < 0 ? Math.exp(-Math.pow((tWall - 0.26) / 0.2, 2)) * 0.2 : 0;
    const tipTaper = 1.0 - 0.56 * smoothstep(0.42, 1.0, tWall);
    depthProfile = clamp(tipTaper + labialRidge + cingulum, 0.26, 1.16);
    return { rx: halfW * widthProfile, rz: halfD * depthProfile };
  }

  if (tc === 'first_premolar' || tc === 'second_premolar') {
    // Ovoid-hexagonal crown with bulbous cervical third and slight occlusal convergence
    widthProfile = 0.76 + 0.26 * Math.sin(clamp(tWall, 0, 1) * Math.PI * 0.72);
    depthProfile = 0.82 + 0.21 * Math.sin(clamp(tWall, 0, 1) * Math.PI * 0.68);
    // Upper premolars slightly narrower palatally; lower premolars slightly rounder
    const lingualConverge = uBuccal < 0 ? 1.0 - 0.09 * Math.abs(uBuccal) : 1.0;
    const hexFactor = 1.0 + 0.06 * Math.pow(Math.abs(cosT * sinT), 1.5);
    return {
      rx: halfW * widthProfile * lingualConverge * hexFactor,
      rz: halfD * depthProfile * hexFactor,
    };
  }

  // MOLARS (1st, 2nd, 3rd): broad squarish-rhomboidal bulbous crowns with buccal/lingual axial grooves
  widthProfile = 0.78 + 0.24 * Math.sin(clamp(tWall, 0, 1) * Math.PI * 0.72);
  depthProfile = 0.82 + 0.20 * Math.sin(clamp(tWall, 0, 1) * Math.PI * 0.70);

  // Squircle rounding (molars are rounded rectangular/rhomboidal, never circular cylinders!)
  const superR = Math.pow(Math.pow(Math.abs(cosT), 3.2) + Math.pow(Math.abs(sinT), 3.2), -1 / 3.2);
  const squircleBlend = 1.0 + (superR - 1.0) * (tc === 'third_molar' ? 0.35 : 0.62);

  // Buccal and lingual developmental axial grooves indenting the mid-wall
  const axialGroove =
    -Math.exp(-Math.pow((uDistal - (isUpper ? 0.04 : -0.02)) / 0.16, 2)) *
    Math.abs(uBuccal) *
    0.045 *
    smoothstep(0.25, 0.85, tWall);

  // Subtle Cusp of Carabelli bump on Upper 1st Molar mesiopalatal surface
  const carabelli =
    isUpper && tc === 'first_molar' && uBuccal < -0.3 && uDistal < -0.1
      ? gauss2(uDistal, uBuccal, -0.55, -0.78, 0.32, 0.25) *
        Math.exp(-Math.pow((tWall - 0.55) / 0.24, 2)) *
        0.07
      : 0;

  // Heart-shaped distal narrowing on upper 3rd molar
  const distalTaper =
    tc === 'third_molar' && uDistal > 0 ? 1.0 - 0.12 * uDistal : 1.0;

  return {
    rx: halfW * widthProfile * squircleBlend * distalTaper,
    rz: halfD * depthProfile * squircleBlend * (1 + axialGroove + carabelli),
  };
}

/**
 * Generates a high-fidelity watertight BufferGeometry for an anatomical human tooth crown,
 * complete with sculpted occlusal cusps/fossae, lingual cingulum, scalloped CEJ,
 * smooth outward normals, and natural enamel optical vertex coloring.
 */
function createAnatomicalCrownGeometry(tooth: ToothRecord): THREE.BufferGeometry {
  const isUpper = tooth.arch === 'upper';
  const yDir = isUpper ? -1 : 1; // Crown extends toward -Y for upper teeth, +Y for lower teeth
  const sideSign = tooth.side === 'left' ? 1 : -1;

  const crownH = tooth.dimensions.crownHeight * MM_TO_UNIT;
  const radialSegs = 40;
  const wallRings = 16; // CEJ (0) to occlusal crest (1)
  const capRings = 10; // Occlusal crest (1) smoothly inward across cusps & fossae to center (0)
  const totalRings = wallRings + capRings; // 0..totalRings

  const ringStride = radialSegs + 1;
  const vertCount = (totalRings + 1) * ringStride;
  const positions = new Float32Array(vertCount * 3);
  const colors = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);

  // Photorealistic VITA optical enamel palette:
  // Primary (milk) teeth are naturally slightly whiter/milkier than permanent adult teeth
  const isChild = tooth.dentition === 'child';
  const cervicalColor = new THREE.Color(isChild ? '#ddd3bd' : '#cfc0a1'); // warm cervical undertone near CEJ
  const bodyColor = new THREE.Color(isChild ? '#f2eee4' : '#ebe5d8'); // natural pearly-ivory / milk-white enamel body
  const incisalColor = new THREE.Color(isChild ? '#e2e9f0' : '#d7e0ea'); // subtle opalescent translucency at incisal tips
  const fissureColor = new THREE.Color('#8e7556'); // crisp anatomical micro-occlusion inside occlusal grooves
  const tmpColor = new THREE.Color();

  // Slight rhomboidal shear for upper 1st & 2nd molars
  const rhomboidShear =
    isUpper && (tooth.toothClass === 'first_molar' || tooth.toothClass === 'second_molar')
      ? 0.085
      : 0;

  let vIdx = 0;
  for (let r = 0; r <= totalRings; r++) {
    const isWall = r <= wallRings;
    const tWall = isWall ? r / wallRings : 1.0;
    const tCap = isWall ? 0.0 : (r - wallRings) / capRings; // 0 at outer cusp rim -> 1 at center

    // Radial factor: 1 along axial wall, smoothly closing to 0.001 at occlusal center
    const rScale = isWall ? 1.0 : Math.cos(tCap * Math.PI * 0.5);
    const rEffective = Math.max(rScale, 0.002);

    for (let s = 0; s <= radialSegs; s++) {
      const u = s / radialSegs;
      const theta = u * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      // Base anatomical cross section
      const sec = evaluateCrownCrossSection(tooth, cosT, sinT, isWall ? tWall : 1.0, sideSign);

      let x = cosT * sec.rx * rEffective;
      let z = sinT * sec.rz * rEffective;

      // Apply subtle maxillary molar rhomboidal shear
      if (rhomboidShear > 0) {
        x += z * rhomboidShear * sideSign * smoothstep(0.15, 0.85, tWall);
      }

      // Normalized coordinates for occlusal relief evaluation
      const uDistal = cosT * sideSign * rEffective;
      const uBuccal = sinT * rEffective;

      // Scalloped CEJ curvature (dips slightly apically on buccal/lingual, rises interproximally)
      const cejScallop =
        (sinT * sinT - cosT * cosT) *
        (tooth.positionIndex <= 3 ? 0.065 : 0.03) *
        crownH *
        (1 - tWall);

      const occlusal = evaluateOcclusalAnatomy(tooth, uDistal, uBuccal, rEffective);

      let yLocal: number;
      if (isWall) {
        // Tuck r=0 slightly inward & apically so CEJ forms a watertight anatomical collar around root neck
        if (r === 0) {
          x *= 0.88;
          z *= 0.88;
          yLocal = (-cejScallop - 0.055 * crownH) * yDir;
        } else {
          // Smooth shoulder rounding near occlusal crest (tWall approaching 1)
          const rimHeight =
            crownH * (0.8 + (occlusal.heightFactor - 0.8) * smoothstep(0.52, 1.0, tWall));
          const wallCurve = Math.pow(tWall, 0.94);
          yLocal = (-cejScallop + wallCurve * (rimHeight + cejScallop)) * yDir;

          // Slight inward bevel at top of axial wall so cusp rims look naturally rounded
          const bevelIn = 1.0 - 0.08 * smoothstep(0.82, 1.0, tWall);
          x *= bevelIn;
          z *= bevelIn;
        }
      } else {
        // Occlusal/incisal top surface spanning across cusps, ridges, and central fossa
        // Smooth bevel at rim (tCap near 0) into full occlusal height-field
        const rimTransition = smoothstep(0.0, 0.2, tCap);
        const edgeRimH = crownH * (0.8 + (occlusal.heightFactor - 0.8));
        const tableH = crownH * (0.8 + (occlusal.heightFactor - 0.8) * 1.24);
        const capRise =
          Math.sin(tCap * Math.PI * 0.5) * 0.035 * crownH * (tooth.positionIndex <= 3 ? 1 : 0);
        const h = THREE.MathUtils.lerp(edgeRimH, tableH, rimTransition) + capRise;
        yLocal = h * yDir;

        // Match the 0.92 rim bevel seamlessly
        x *= 0.92;
        z *= 0.92;
      }

      positions[vIdx * 3] = x;
      positions[vIdx * 3 + 1] = yLocal;
      positions[vIdx * 3 + 2] = z;

      // Natural optical enamel vertex color gradient
      const heightRatio = clamp(Math.abs(yLocal) / crownH, 0, 1);
      if (heightRatio < 0.36) {
        tmpColor.copy(cervicalColor).lerp(bodyColor, smoothstep(0.0, 0.36, heightRatio));
      } else {
        tmpColor.copy(bodyColor).lerp(incisalColor, smoothstep(0.66, 1.0, heightRatio) * 0.55);
      }

      // Crisp anatomical shading inside molar/premolar occlusal grooves & central fossae
      if (!isWall && occlusal.fissureDepth > 0.01) {
        const shadeAmt = occlusal.fissureDepth * smoothstep(0.04, 0.32, tCap) * 0.72;
        tmpColor.lerp(fissureColor, shadeAmt);
      }

      colors[vIdx * 3] = tmpColor.r;
      colors[vIdx * 3 + 1] = tmpColor.g;
      colors[vIdx * 3 + 2] = tmpColor.b;

      uvs[vIdx * 2] = u;
      uvs[vIdx * 2 + 1] = r / totalRings;
      vIdx++;
    }
  }

  // Build outward-facing triangle indices respecting yDir handedness!
  const indices: number[] = [];
  for (let r = 0; r < totalRings; r++) {
    for (let s = 0; s < radialSegs; s++) {
      const a = r * ringStride + s;
      const b = a + 1;
      const c = (r + 1) * ringStride + s;
      const d = c + 1;

      if (yDir > 0) {
        // Lower tooth: r increases toward +Y; theta sweeps +X -> +Z (clockwise seen from +Y)
        // Outward normal is (c - a) x (b - a) -> needs (a, c, b) and (b, c, d)
        indices.push(a, c, b);
        indices.push(b, c, d);
      } else {
        // Upper tooth: r increases toward -Y; reverse winding so normals still face strictly OUTWARD!
        indices.push(a, b, c);
        indices.push(b, d, c);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

interface RootBranchSpec {
  /** Base offset at CEJ in scene units (x in distal-signed units, z in buccal units) */
  baseX: number;
  baseZ: number;
  /** Midpoint offset (controls furcation spread & curvature) */
  midX: number;
  midZ: number;
  /** Apex offset at tip */
  apexX: number;
  apexZ: number;
  /** Root length in scene units */
  length: number;
  /** Base elliptical semi-radii (X mesiodistal, Z buccolingual) */
  radX: number;
  radZ: number;
  /** Slight longitudinal proximal depression factor */
  grooveFactor?: number;
}

/**
 * Builds a single organic tapered anatomical root branch along a smooth quadratic Bezier centerline,
 * with closed rounded apex and natural warm cementum vertex-color gradient.
 */
function createSingleRootBranchGeometry(
  spec: RootBranchSpec,
  yRootDir: number, // +1 for upper teeth (roots go up), -1 for lower teeth (roots go down)
  sideSign: number,
): THREE.BufferGeometry {
  const radialSegs = 22;
  const lengthSegs = 16;
  const ringStride = radialSegs + 1;
  const vertCount = (lengthSegs + 1) * ringStride;

  const positions = new Float32Array(vertCount * 3);
  const colors = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);

  const cervicalCem = new THREE.Color('#d8c399'); // natural warm cervical cementum
  const midCem = new THREE.Color('#cca970'); // authentic warm dentin-ochre root body
  const apexCem = new THREE.Color('#b68b52'); // richer warm apical cementum
  const tmpColor = new THREE.Color();

  // Start securely tucked inside the crown cervical base so CEJ has zero gap from any angle
  const startY = -0.14 * yRootDir;
  const p0 = new THREE.Vector3(spec.baseX * sideSign, startY, spec.baseZ);
  const p1 = new THREE.Vector3(spec.midX * sideSign, spec.length * 0.52 * yRootDir, spec.midZ);
  const p2 = new THREE.Vector3(spec.apexX * sideSign, spec.length * yRootDir, spec.apexZ);

  const curve = new THREE.QuadraticBezierCurve3(p0, p1, p2);
  const point = new THREE.Vector3();

  let vIdx = 0;
  for (let i = 0; i <= lengthSegs; i++) {
    const t = i / lengthSegs;
    curve.getPoint(t, point);

    // Organic root taper: sturdy cervical trunk tapering smoothly to a gently rounded apical tip
    let taper: number;
    if (t < 0.85) {
      taper = 1.0 - 0.72 * Math.pow(t / 0.85, 1.18);
    } else {
      // Smooth rounded apex dome closure
      const capT = (t - 0.85) / 0.15;
      taper = 0.28 * Math.cos(capT * Math.PI * 0.5);
    }
    taper = Math.max(taper, 0.004);

    for (let s = 0; s <= radialSegs; s++) {
      const u = s / radialSegs;
      const theta = u * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      // Subtle proximal root developmental depression (hourglass cross-section on flattened roots)
      const groove =
        spec.grooveFactor && t > 0.15 && t < 0.82
          ? 1.0 - spec.grooveFactor * Math.sin(((t - 0.15) / 0.67) * Math.PI) * (cosT * cosT)
          : 1.0;

      const rx = spec.radX * taper * groove;
      const rz = spec.radZ * taper;

      positions[vIdx * 3] = point.x + cosT * rx;
      positions[vIdx * 3 + 1] = point.y;
      positions[vIdx * 3 + 2] = point.z + sinT * rz;

      // Color gradient along root
      if (t < 0.5) {
        tmpColor.copy(cervicalCem).lerp(midCem, t * 2);
      } else {
        tmpColor.copy(midCem).lerp(apexCem, (t - 0.5) * 2);
      }
      colors[vIdx * 3] = tmpColor.r;
      colors[vIdx * 3 + 1] = tmpColor.g;
      colors[vIdx * 3 + 2] = tmpColor.b;

      uvs[vIdx * 2] = u;
      uvs[vIdx * 2 + 1] = t;
      vIdx++;
    }
  }

  const indices: number[] = [];
  for (let i = 0; i < lengthSegs; i++) {
    for (let s = 0; s < radialSegs; s++) {
      const a = i * ringStride + s;
      const b = a + 1;
      const c = (i + 1) * ringStride + s;
      const d = c + 1;

      if (yRootDir > 0) {
        // Upper roots advance toward +Y
        indices.push(a, c, b);
        indices.push(b, c, d);
      } else {
        // Lower roots advance toward -Y
        indices.push(a, b, c);
        indices.push(b, d, c);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Generates the exact anatomical root configuration (trunk + 1, 2, or 3 curved roots)
 * for every FDI tooth matching real human anatomy and the reference clinical chart.
 */
function getToothRootSpecs(tooth: ToothRecord): RootBranchSpec[] {
  const isUpper = tooth.arch === 'upper';
  const tc = tooth.toothClass;
  const halfW = tooth.dimensions.crownWidth * 0.5 * MM_TO_UNIT;
  const halfD = tooth.dimensions.crownDepth * 0.5 * MM_TO_UNIT;
  const rootL = tooth.dimensions.rootLength * MM_TO_UNIT;

  // 1. SINGLE-ROOTED TEETH (Incisors, Canines, Upper 2nd Premolar, Lower Premolars)
  if (tooth.rootCount === 1) {
    const distalCurve = tc === 'canine' ? 0.1 : tc === 'lateral_incisor' ? 0.11 : 0.07;
    return [
      {
        baseX: 0,
        baseZ: 0,
        midX: distalCurve * 0.25,
        midZ: isUpper ? -0.02 : 0.01,
        apexX: distalCurve,
        apexZ: isUpper ? -0.05 : 0.02,
        length: rootL,
        radX: halfW * 0.68,
        radZ: halfD * 0.76,
        grooveFactor: tc === 'central_incisor' ? 0.04 : 0.14,
      },
    ];
  }

  // 2. UPPER FIRST PREMOLAR (14, 24): Root trunk + bifurcated Buccal (+Z) & Palatal (-Z) roots!
  if (isUpper && tc === 'first_premolar') {
    return [
      // Cervical trunk collar
      {
        baseX: 0,
        baseZ: 0,
        midX: 0.02,
        midZ: 0,
        apexX: 0.04,
        apexZ: 0,
        length: rootL * 0.42,
        radX: halfW * 0.72,
        radZ: halfD * 0.78,
        grooveFactor: 0.18,
      },
      // Buccal root (+Z)
      {
        baseX: 0,
        baseZ: halfD * 0.2,
        midX: 0.03,
        midZ: halfD * 0.48,
        apexX: 0.11,
        apexZ: halfD * 0.52,
        length: rootL,
        radX: halfW * 0.44,
        radZ: halfD * 0.38,
      },
      // Palatal root (-Z)
      {
        baseX: 0,
        baseZ: -halfD * 0.2,
        midX: 0.02,
        midZ: -halfD * 0.46,
        apexX: 0.09,
        apexZ: -halfD * 0.48,
        length: rootL * 0.94,
        radX: halfW * 0.42,
        radZ: halfD * 0.36,
      },
    ];
  }

  // 3. UPPER MOLARS (Permanent 16-18/26-28 & Primary 54-55/64-65): Root trunk + 3 roots (Palatal, MB, DB)
  if (isUpper && tooth.rootCount === 3) {
    const isChild = tooth.dentition === 'child';
    // Primary deciduous molars have notably shorter root trunks and wider, more slender flared roots
    const spread = isChild
      ? 1.18
      : tc === 'first_molar'
        ? 1.0
        : tc === 'second_molar'
          ? 0.78
          : 0.46;
    const distalSweep = isChild ? 0.08 : tc === 'third_molar' ? 0.28 : tc === 'second_molar' ? 0.18 : 0.1;
    const radScale = isChild ? 0.84 : 1.0;

    return [
      // Broad root trunk (shorter in primary molars to clear permanent premolar bud)
      {
        baseX: 0,
        baseZ: 0,
        midX: 0.02,
        midZ: 0,
        apexX: 0.04,
        apexZ: 0,
        length: rootL * (isChild ? 0.22 : 0.34),
        radX: halfW * 0.76,
        radZ: halfD * 0.78,
      },
      // Strong Palatal root (-Z, longest & flaring palatally)
      {
        baseX: -0.02,
        baseZ: -halfD * 0.22,
        midX: distalSweep * 0.35,
        midZ: -halfD * (0.48 + 0.22 * spread),
        apexX: distalSweep * 0.8,
        apexZ: -halfD * (0.56 + 0.34 * spread),
        length: rootL * 1.05,
        radX: halfW * 0.38 * radScale,
        radZ: halfD * 0.36 * radScale,
      },
      // Mesiobuccal root (mesial -X, buccal +Z, broad & curved distally)
      {
        baseX: -halfW * 0.32,
        baseZ: halfD * 0.22,
        midX: -halfW * (0.48 * spread + 0.14),
        midZ: halfD * (0.46 + 0.18 * spread),
        apexX: -halfW * (0.28 * spread) + distalSweep,
        apexZ: halfD * (0.42 + 0.2 * spread),
        length: rootL * 0.96,
        radX: halfW * 0.34 * radScale,
        radZ: halfD * 0.38 * radScale,
      },
      // Distobuccal root (distal +X, buccal +Z, slender)
      {
        baseX: halfW * 0.3,
        baseZ: halfD * 0.2,
        midX: halfW * (0.44 * spread + 0.16) + distalSweep * 0.3,
        midZ: halfD * (0.42 + 0.14 * spread),
        apexX: halfW * (0.42 * spread + 0.12) + distalSweep * 1.15,
        apexZ: halfD * (0.36 + 0.16 * spread),
        length: rootL * 0.9,
        radX: halfW * 0.3 * radScale,
        radZ: halfD * 0.32 * radScale,
      },
    ];
  }

  // 4. LOWER MOLARS (Permanent 36-38/46-48 & Primary 74-75/84-85): Root trunk + 2 Mesial & Distal roots
  const isChild = tooth.dentition === 'child';
  const spread = isChild
    ? 1.18
    : tc === 'first_molar'
      ? 1.0
      : tc === 'second_molar'
        ? 0.72
        : 0.42;
  const distalCurve = isChild ? 0.1 : tc === 'third_molar' ? 0.34 : tc === 'second_molar' ? 0.22 : 0.16;

  return [
    // Root trunk
    {
      baseX: 0,
      baseZ: 0,
      midX: 0.03,
      midZ: 0,
      apexX: 0.06,
      apexZ: 0,
      length: rootL * (isChild ? 0.22 : 0.34),
      radX: halfW * 0.78,
      radZ: halfD * 0.76,
    },
    // Mesial root (broad buccolingually, gently arches mesially then curves distally at apex)
    {
      baseX: -halfW * 0.34,
      baseZ: 0,
      midX: -halfW * (0.56 * spread + 0.12),
      midZ: 0,
      apexX: -halfW * (0.32 * spread) + distalCurve * 0.85,
      apexZ: 0,
      length: rootL * 1.0,
      radX: halfW * 0.34,
      radZ: halfD * 0.66,
      grooveFactor: 0.16,
    },
    // Distal root (sweeps distally)
    {
      baseX: halfW * 0.34,
      baseZ: 0,
      midX: halfW * (0.48 * spread + 0.12) + distalCurve * 0.35,
      midZ: 0,
      apexX: halfW * (0.44 * spread + 0.1) + distalCurve * 1.2,
      apexZ: 0,
      length: rootL * 0.94,
      radX: halfW * 0.33,
      radZ: halfD * 0.6,
    },
  ];
}

export interface ToothMeshBundle {
  group: THREE.Group;
  crownMesh: THREE.Mesh;
  rootMeshes: THREE.Mesh[];
  fdi: number;
}

// Module-level geometry cache keyed by FDI ID so the exact same sculpted anatomical geometry
// is shared between the Main Arch Viewport and the Right Single-Tooth Inspector!
const crownGeometryCache = new Map<number, THREE.BufferGeometry>();
const rootGeometriesCache = new Map<number, THREE.BufferGeometry[]>();

export function getOrCreateToothGeometries(tooth: ToothRecord): {
  crownGeometry: THREE.BufferGeometry;
  rootGeometries: THREE.BufferGeometry[];
} {
  let crownGeometry = crownGeometryCache.get(tooth.fdi);
  if (!crownGeometry) {
    crownGeometry = createAnatomicalCrownGeometry(tooth);
    crownGeometryCache.set(tooth.fdi, crownGeometry);
  }

  let rootGeometries = rootGeometriesCache.get(tooth.fdi);
  if (!rootGeometries) {
    const yRootDir = tooth.arch === 'upper' ? 1 : -1;
    const sideSign = tooth.side === 'left' ? 1 : -1;
    const specs = getToothRootSpecs(tooth);
    rootGeometries = specs.map((spec) => createSingleRootBranchGeometry(spec, yRootDir, sideSign));
    rootGeometriesCache.set(tooth.fdi, rootGeometries);
  }

  return { crownGeometry, rootGeometries };
}

/**
 * Builds a complete multi-part anatomical THREE.Group for a single FDI tooth
 * (sculpted enamel crown + cervical/root trunk + multi-branch anatomical roots).
 */
export function buildToothGroup(
  tooth: ToothRecord,
  materials: DentalMaterialSet,
  castShadow: boolean,
): ToothMeshBundle {
  const { crownGeometry, rootGeometries } = getOrCreateToothGeometries(tooth);

  const group = new THREE.Group();
  group.name = `tooth_${tooth.fdi}`;
  group.userData.fdi = tooth.fdi;
  group.userData.arch = tooth.arch;

  const crownMesh = new THREE.Mesh(crownGeometry, materials.enamelDefault);
  crownMesh.name = `tooth_${tooth.fdi}_crown`;
  crownMesh.userData.fdi = tooth.fdi;
  crownMesh.userData.part = 'crown';
  crownMesh.castShadow = castShadow;
  crownMesh.receiveShadow = castShadow;
  group.add(crownMesh);

  const rootMeshes: THREE.Mesh[] = [];
  rootGeometries.forEach((rGeo, idx) => {
    const rootMesh = new THREE.Mesh(rGeo, materials.cementumDefault);
    rootMesh.name = `tooth_${tooth.fdi}_root_${idx + 1}`;
    rootMesh.userData.fdi = tooth.fdi;
    rootMesh.userData.part = 'root';
    rootMesh.castShadow = castShadow;
    rootMesh.receiveShadow = castShadow;
    group.add(rootMesh);
    rootMeshes.push(rootMesh);
  });

  return { group, crownMesh, rootMeshes, fdi: tooth.fdi };
}

function sinPhiFactor(phi: number): number {
  const s = Math.sin(phi);
  return s < 0 ? 0.84 + 0.16 * (1 + s) : 1.0 + 0.14 * s;
}

/**
 * Builds a high-resolution, anatomically sculpted maxillary or mandibular oral gingiva arch:
 * - Hugs every tooth's exact CEJ cervical neck with scalloped gingival margins
 * - Forms raised triangular interdental papillae between adjacent teeth
 * - Sculpts subtle buccal alveolar root eminences (juga alveolaria) over each root
 * - Smoothly caps both posterior retromolar ends so no hollow opening is visible from any 360° angle
 * - Applies multi-zone vascular red vertex shading (coral margin -> rose-red attached gingiva -> deep crimson mucosa)
 */
export function createGingivaArchGeometry(
  arch: ArchType,
  jawSeparation: number,
  dentition: DentitionMode = 'adult',
): THREE.BufferGeometry {
  const isChild = dentition === 'child';
  const samples = sampleGingivaRidgePoints(arch, jawSeparation, isChild ? 44 : 56, dentition);
  const isUpper = arch === 'upper';
  const yApicalDir = isUpper ? 1 : -1;

  // Gather exact 3D cervical positions of all teeth in this arch for anatomical festooning & root eminences
  const archTeeth = getTeethByArch(arch, dentition);
  const allTransforms = computeDentalArchTransforms(jawSeparation, dentition);
  const toothAnchors = archTeeth.map((t) => {
    const tf = allTransforms[t.fdi];
    return {
      x: tf.position[0],
      y: tf.position[1],
      z: tf.position[2],
      halfW: t.dimensions.crownWidth * 0.5 * MM_TO_UNIT,
      halfD: t.dimensions.crownDepth * 0.5 * MM_TO_UNIT,
      rootLen: t.dimensions.rootLength * MM_TO_UNIT,
      isCanine: t.toothClass === 'canine',
    };
  });

  const profileSegs = 28;
  const ringStride = profileSegs + 1;
  // Add 2 extra end-cap rings (start and end closing to radius ~0.005) for watertight solid geometry
  const totalRings = samples.length + 2;
  const vertCount = totalRings * ringStride;

  const positions = new Float32Array(vertCount * 3);
  const colors = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);

  // Och qizil (light-red) vertex ranglari — yorqin, ochiq milk (tekstura ustiga ko'paytiriladi)
  const marginTone = new THREE.Color('#ffe7ea'); // eng ochiq pushti-qizil erkin marjon
  const attachedTone = new THREE.Color('#ffd3d8'); // sog'lom och pushti-qizil biriktirilgan milk
  const mucosaTone = new THREE.Color('#f7acb3'); // och qizil vestibulyar mukoza (asosiy yuza)
  const creviceTone = new THREE.Color('#ef9ca5'); // interdental papilla soyasi — biroz to'qroq och qizil
  // Milk ring: bright opalescent ring at the cervical tooth-gum boundary
  const milkRingTone = new THREE.Color('#ffffff'); // bright ivory milk ring
  const milkRingBorder = new THREE.Color('#fff0e0'); // warm ivory border
  const tmpColor = new THREE.Color();

  let vIdx = 0;
  for (let ring = 0; ring < totalRings; ring++) {
    const isStartCap = ring === 0;
    const isEndCap = ring === totalRings - 1;
    const sIdx = clamp(ring - 1, 0, samples.length - 1);
    const p = samples[sIdx];
    const uAlong = sIdx / (samples.length - 1);

    // Compute exact proximity to nearest tooth cervical center along the arch
    let minDistNorm = 10;
    let nearestTooth = toothAnchors[0];
    for (const ta of toothAnchors) {
      const dist = Math.hypot(p.x - ta.x, p.z - ta.z);
      const norm = dist / Math.max(ta.halfW, 0.22);
      if (norm < minDistNorm) {
        minDistNorm = norm;
        nearestTooth = ta;
      }
    }

    // toothCenterFactor = 1 directly at tooth buccal/lingual zenith, 0 in the interdental embrasure between two teeth
    const toothCenterFactor = Math.exp(-Math.pow(minDistNorm / 0.68, 2));
    const papillaFactor = 1.0 - toothCenterFactor; // peaks between adjacent teeth!

    // Smooth tapering near retromolar pads, and watertight closure at ring 0 & last ring
    const endCapEnv = Math.sin(clamp(uAlong, 0, 1) * Math.PI);
    const endScale = isStartCap || isEndCap ? 0.01 : 0.36 + 0.64 * Math.pow(endCapEnv, 0.22);

    const posteriorFactor = Math.abs(uAlong - 0.5) * 2;
    const minHalfThick = isChild ? 0.34 : 0.44;
    const halfThick =
      (Math.max(nearestTooth.halfD * 1.18, minHalfThick) + posteriorFactor * (isChild ? 0.08 : 0.1)) *
      endScale;

    // Ensure alveolar vault height comfortably encloses all roots (17mm adult canine / 13.5mm primary canine)
    const minCover = isChild ? 1.24 : 1.55;
    const requiredRootCover = Math.max(nearestTooth.rootLen + (isChild ? 0.24 : 0.28), minCover);
    const ridgeHeight =
      requiredRootCover * (0.98 - posteriorFactor * 0.08) * (isStartCap || isEndCap ? 0.15 : 1.0);

    // Anchor cervical gingival base directly to the nearest tooth's exact CEJ Y!
    const cejY = nearestTooth.y;

    for (let j = 0; j <= profileSegs; j++) {
      const v = j / profileSegs;
      const phi = v * Math.PI * 2; // 0 = buccal, PI/2 = apical vault, PI = palatal/lingual, 3PI/2 = cervical tooth margin
      const cosP = Math.cos(phi);
      const sinP = Math.sin(phi);

      const isBuccal = cosP > 0;
      const isCervicalEdge = sinP < -0.1;

      // Buccal alveolar root eminence (juga alveolaria): gentle vertical ridge bulging over each tooth root,
      // especially prominent over canines!
      const eminenceBand = Math.exp(-Math.pow((sinP - 0.15) / 0.55, 2));
      const eminenceAmp = nearestTooth.isCanine ? 0.11 : 0.065;
      const rootEminence = isBuccal
        ? toothCenterFactor * eminenceBand * cosP * eminenceAmp * endScale
        : 0;

      // Interdental depression (soft vertical sluiceway between roots on buccal face)
      const interdentalGroove = isBuccal
        ? -papillaFactor * eminenceBand * cosP * 0.032 * endScale
        : 0;

      // Snug free gingival collar hugs tooth CEJ closely, expands smoothly into alveolar mucosa
      const cervicalSnug = sinPhiFactor(phi);
      const radial = cosP * halfThick * cervicalSnug + rootEminence + interdentalGroove;

      // Scalloped cervical festooning:
      // - At tooth midline (toothCenterFactor=1): gingival margin sits neatly at CEJ with slight -0.06 collar hug
      // - Between teeth (papillaFactor=1): interdental papilla rises +0.20 occlusally into the embrasure!
      const papillaRise = isCervicalEdge
        ? (papillaFactor * 0.22 - toothCenterFactor * 0.05) * Math.pow(Math.max(0, -sinP), 1.35)
        : 0;

      // Base vertical sweep from cervical margin (-0.12 slight crown overlap) up to apical mucosa vault
      const rawVertical = (sinP * 0.5 + 0.5) * ridgeHeight - 0.14;
      const verticalOffset = rawVertical - papillaRise;

      const x = p.x + p.outwardX * radial;
      const z = p.z + p.outwardZ * radial;
      const y = cejY + verticalOffset * yApicalDir;

      positions[vIdx * 3] = x;
      positions[vIdx * 3 + 1] = y;
      positions[vIdx * 3 + 2] = z;

      // Anatomical mucosal color zones
      const apicalRatio = clamp((sinP + 1) * 0.5, 0, 1); // 0 = cervical margin, 1 = deep apical mucosa
      // Milk ring: bright opalescent band at the very cervical margin (first 10% of cervical region)
      const isMilkRingZone = apicalRatio < 0.08 && isCervicalEdge;
      if (isMilkRingZone) {
        const milkProgress = smoothstep(0, 0.08, apicalRatio);
        tmpColor.copy(milkRingBorder).lerp(milkRingTone, milkProgress * 0.7);
      } else if (apicalRatio < 0.38) {
        tmpColor.copy(marginTone).lerp(attachedTone, smoothstep(0.0, 0.38, apicalRatio));
      } else {
        tmpColor.copy(attachedTone).lerp(mucosaTone, smoothstep(0.38, 0.92, apicalRatio));
      }

      // Subtle crevice depth in interdental valleys
      if (papillaFactor > 0.25 && apicalRatio < 0.55) {
        tmpColor.lerp(creviceTone, papillaFactor * 0.28 * (1 - apicalRatio));
      }

      colors[vIdx * 3] = tmpColor.r;
      colors[vIdx * 3 + 1] = tmpColor.g;
      colors[vIdx * 3 + 2] = tmpColor.b;

      uvs[vIdx * 2] = uAlong * 4.5;
      uvs[vIdx * 2 + 1] = v;
      vIdx++;
    }
  }

  const indices: number[] = [];
  for (let i = 0; i < totalRings - 1; i++) {
    for (let j = 0; j < profileSegs; j++) {
      const a = i * ringStride + j;
      const b = a + 1;
      const c = (i + 1) * ringStride + j;
      const d = c + 1;

      if (isUpper) {
        indices.push(a, c, b);
        indices.push(b, c, d);
      } else {
        indices.push(a, b, c);
        indices.push(b, d, c);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

