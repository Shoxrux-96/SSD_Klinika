import { getTeethByDentition } from './dentalData';
import type { ArchType, DentitionMode, FdiToothId, ToothRecord, ToothTransform } from './types';

/**
 * Scale factor from anatomical millimeters to 3D scene units.
 * 10 mm = 1.0 scene unit, keeping adult dental arch ~6.5 units wide and pediatric arch ~4.8 units wide.
 */
export const MM_TO_UNIT = 0.1;

/**
 * Evaluates a natural human parabolic-catenary dental arch curve for half-arch parameter arcDistMm >= 0.
 * Supports both permanent adult (32 teeth) and primary pediatric (20 teeth) arch geometry.
 * Returns { x, z } in millimeters where:
 *  - x > 0 is patient's left (+X in viewer space)
 *  - z > 0 is anterior (+Z toward viewer)
 *  - z decreases posteriorly into the mouth
 */
export function sampleArchCurveMm(
  arch: ArchType,
  arcDistMm: number,
  dentition: DentitionMode = 'adult',
): {
  x: number;
  z: number;
  tangentX: number;
  tangentZ: number;
} {
  const isChild = dentition === 'child';

  // Pediatric primary arches are naturally semicircular/ovoid and narrower (~22% smaller)
  const archHalfWidth = isChild
    ? arch === 'upper'
      ? 21.0
      : 19.2
    : arch === 'upper'
      ? 27.5
      : 25.2;
  const posteriorFlare = isChild ? (arch === 'upper' ? 2.6 : 2.3) : arch === 'upper' ? 4.2 : 3.8;
  const anteriorZ = isChild
    ? arch === 'upper'
      ? 18.8
      : 17.3
    : arch === 'upper'
      ? 24.5
      : 22.6;
  const depthScale = isChild
    ? arch === 'upper'
      ? 21.5
      : 20.4
    : arch === 'upper'
      ? 28.5
      : 27.2;

  // Smooth human U-shaped parabolic-exponential dental arch
  const evalPoint = (u: number) => {
    const x = archHalfWidth * (1 - Math.exp(-u * 1.55)) + posteriorFlare * u;
    const z = anteriorZ - depthScale * Math.pow(u, 1.42);
    return { x, z };
  };

  // Integrate arc length numerically up to u = 2.1
  const steps = 220;
  const maxU = 2.1;
  let accum = 0;
  let prev = evalPoint(0);
  let targetU = 0;

  if (arcDistMm > 0) {
    for (let i = 1; i <= steps; i++) {
      const u = (i / steps) * maxU;
      const cur = evalPoint(u);
      const seg = Math.hypot(cur.x - prev.x, cur.z - prev.z);
      if (accum + seg >= arcDistMm) {
        const frac = seg > 1e-6 ? (arcDistMm - accum) / seg : 0;
        targetU = ((i - 1 + frac) / steps) * maxU;
        break;
      }
      accum += seg;
      prev = cur;
      targetU = u;
    }
  }

  const p = evalPoint(targetU);
  const du = 0.005;
  const pPrev = evalPoint(Math.max(0, targetU - du));
  const pNext = evalPoint(Math.min(maxU, targetU + du));
  const dx = pNext.x - pPrev.x;
  const dz = pNext.z - pPrev.z;
  const len = Math.hypot(dx, dz) || 1;

  return {
    x: p.x,
    z: p.z,
    tangentX: dx / len,
    tangentZ: dz / len,
  };
}

/**
 * Computes the cumulative arc distances along one quadrant (positions 1..8 for adult, 1..5 for child)
 * so neighboring crowns sit snugly with realistic interproximal contact spacing.
 */
export function computeQuadrantArcDistancesMm(
  arch: ArchType,
  dentition: DentitionMode = 'adult',
): Record<number, number> {
  const quadrantTeeth = getTeethByDentition(dentition)
    .filter((t) => t.arch === arch && t.side === 'left')
    .sort((a, b) => a.positionIndex - b.positionIndex);

  // Primary pediatric dentition naturally features subtle physiological spacing between anterior teeth
  const gapMm = dentition === 'child' ? 0.56 : 0.42;
  const midlineGapMm = dentition === 'child' ? 0.48 : 0.35;
  const result: Record<number, number> = {};

  let cursor = midlineGapMm * 0.5;
  for (const tooth of quadrantTeeth) {
    const halfW = tooth.dimensions.crownWidth * 0.5;
    cursor += halfW;
    result[tooth.positionIndex] = cursor;
    cursor += halfW + gapMm;
  }

  return result;
}

/**
 * Computes realistic 3D world-space transforms for all teeth in the requested dentition
 * (32 permanent teeth for 'adult', 20 primary teeth for 'child').
 */
export function computeDentalArchTransforms(
  jawSeparation = 0.32,
  dentition: DentitionMode = 'adult',
): Record<FdiToothId, ToothTransform> {
  const teeth = getTeethByDentition(dentition);
  const upperArc = computeQuadrantArcDistancesMm('upper', dentition);
  const lowerArc = computeQuadrantArcDistancesMm('lower', dentition);
  const isChild = dentition === 'child';

  const baseHalfGap = isChild ? 0.12 : 0.14;
  const extraHalfGap = jawSeparation * (isChild ? 0.72 : 0.85);

  const transforms = {} as Record<FdiToothId, ToothTransform>;

  for (const tooth of teeth) {
    const isUpper = tooth.arch === 'upper';
    const isRight = tooth.side === 'right'; // Patient's right -> viewer's left (-X)
    const signX = isRight ? -1 : 1;

    const arcDist = (isUpper ? upperArc : lowerArc)[tooth.positionIndex];
    const sample = sampleArchCurveMm(tooth.arch, arcDist, dentition);

    const normalXLeft = -sample.tangentZ;
    const normalZLeft = sample.tangentX;

    const worldX = sample.x * signX * MM_TO_UNIT;
    const worldZ = sample.z * MM_TO_UNIT;
    const outwardX = normalXLeft * signX;
    const outwardZ = normalZLeft;

    const rotY = Math.atan2(outwardX, outwardZ);

    // Adult arch has a natural Curve of Spee; primary pediatric arch has a flatter occlusal plane
    const speeOffsetMm =
      !isChild && tooth.positionIndex >= 4
        ? Math.sin(((tooth.positionIndex - 3) / 5) * Math.PI) * (isUpper ? -0.65 : -0.5)
        : 0;

    const crownH = tooth.dimensions.crownHeight * MM_TO_UNIT;
    const speeUnit = speeOffsetMm * MM_TO_UNIT;

    const incisalStepMm =
      isUpper && tooth.positionIndex === 2
        ? isChild
          ? 0.35
          : 0.6
        : isUpper && tooth.positionIndex === 3
          ? isChild
            ? -0.15
            : -0.25
          : 0;
    const incisalStepUnit = incisalStepMm * MM_TO_UNIT;

    const worldY = isUpper
      ? baseHalfGap + extraHalfGap + crownH + speeUnit + incisalStepUnit
      : -(baseHalfGap + extraHalfGap + crownH) + speeUnit;

    // Primary teeth stand slightly more upright than permanent teeth
    const torqueScale = isChild ? 0.65 : 1.0;
    const torqueX =
      (isUpper
        ? tooth.positionIndex <= 2
          ? 0.13
          : tooth.positionIndex === 3
            ? 0.08
            : 0.02
        : tooth.positionIndex <= 2
          ? -0.09
          : -0.03) * torqueScale;

    const angulationZ = (isUpper ? -1 : 1) * signX * (tooth.positionIndex <= 3 ? 0.035 : 0.02);

    transforms[tooth.fdi] = {
      fdi: tooth.fdi,
      position: [worldX, worldY, worldZ],
      rotation: [torqueX, rotY, angulationZ],
      eruptionDir: [0, isUpper ? -1 : 1, 0],
    };
  }

  return transforms;
}

/**
 * Generates smooth centerline points for sculpting the maxillary or mandibular gingiva ridge.
 */
export function sampleGingivaRidgePoints(
  arch: ArchType,
  jawSeparation: number,
  samplesPerSide = 24,
  dentition: DentitionMode = 'adult',
): Array<{ x: number; y: number; z: number; outwardX: number; outwardZ: number }> {
  const arcMap = computeQuadrantArcDistancesMm(arch, dentition);
  const isChild = dentition === 'child';
  const lastPos = isChild ? 5 : 8;
  const maxArc = arcMap[lastPos] + (isChild ? 4.8 : 5.8);
  const isUpper = arch === 'upper';
  const baseHalfGap = isChild ? 0.12 : 0.14;
  const extraHalfGap = jawSeparation * (isChild ? 0.72 : 0.85);
  const avgCrownH = isChild ? (isUpper ? 0.58 : 0.54) : isUpper ? 0.85 : 0.82;
  const baseY = isUpper
    ? baseHalfGap + extraHalfGap + avgCrownH
    : -(baseHalfGap + extraHalfGap + avgCrownH);

  const pts: Array<{ x: number; y: number; z: number; outwardX: number; outwardZ: number }> = [];

  for (let i = -samplesPerSide; i <= samplesPerSide; i++) {
    const frac = Math.abs(i) / samplesPerSide;
    const signX = i < 0 ? -1 : 1;
    const sample = sampleArchCurveMm(arch, frac * maxArc, dentition);
    const outwardX = -sample.tangentZ * signX;
    const outwardZ = sample.tangentX;

    const anteriorArchLift = (1 - frac) * (isChild ? 0.08 : 0.12) * (isUpper ? 1 : -1);
    const y = baseY + anteriorArchLift + (isUpper ? 0.2 : -0.2);

    pts.push({
      x: sample.x * signX * MM_TO_UNIT,
      y,
      z: sample.z * MM_TO_UNIT,
      outwardX,
      outwardZ,
    });
  }

  return pts;
}

export function getToothOrderInArch(tooth: ToothRecord): number {
  return tooth.positionIndex;
}
