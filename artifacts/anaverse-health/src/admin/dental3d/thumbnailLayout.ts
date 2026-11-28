import { MM_TO_UNIT } from './archLayout';
import type { ToothRecord } from './types';

/**
 * Pure camera & framing layout specification for rendering proportional,
 * photorealistic 3D tooth card thumbnails across all 32 adult and 20 child FDI teeth.
 */
export interface ToothThumbnailCameraSpec {
  /** Orthographic camera half-height in scene units (shared per dentition for true relative scale) */
  orthoHalfHeight: number;
  /** Orthographic camera half-width in scene units */
  orthoHalfWidth: number;
  /** Vertical look-at center Y in tooth local space (aligns CEJ line cleanly across each arch) */
  targetY: number;
  /** Slight anatomical yaw angle (radians) to showcase 3D volume and root furcations */
  yawRad: number;
  /** Slight vertical pitch angle (radians) to reveal subtle incisal/occlusal depth */
  pitchRad: number;
  /** Distance from target along camera viewing ray */
  distance: number;
}

// Max permanent tooth total length is ~27.0 mm (maxillary canine: 10.0mm crown + 17.0mm root).
// Max primary tooth total length is ~20.0 mm (primary maxillary canine: 6.5mm crown + 13.5mm root).
export const THUMBNAIL_REFERENCE_HEIGHT_MM = 29.8;
export const THUMBNAIL_CHILD_REFERENCE_HEIGHT_MM = 22.8;
export const THUMBNAIL_ASPECT_RATIO = 2 / 3; // width / height (e.g., 148x222)

/**
 * Computes deterministic studio camera framing for a single FDI tooth card thumbnail.
 */
export function computeThumbnailCameraSpec(tooth: ToothRecord): ToothThumbnailCameraSpec {
  const isChild = tooth.dentition === 'child';
  const refHeightMm = isChild ? THUMBNAIL_CHILD_REFERENCE_HEIGHT_MM : THUMBNAIL_REFERENCE_HEIGHT_MM;
  const halfHeight = (refHeightMm * MM_TO_UNIT) / 2;
  const halfWidth = halfHeight * THUMBNAIL_ASPECT_RATIO;

  const isUpper = tooth.arch === 'upper';
  const sideSign = tooth.side === 'left' ? 1 : -1;

  // Position targetY so the CEJ (local y = 0) aligns smoothly across the upper and lower rows
  const targetY = isChild ? (isUpper ? 0.34 : -0.3) : isUpper ? 0.31 : -0.27;

  // Subtle 3/4 studio yaw mirrored symmetrically across left/right quadrants
  let yawDeg = 12;
  if (tooth.toothClass === 'first_premolar' && isUpper) {
    // Reveal both buccal and palatal roots cleanly
    yawDeg = 25;
  } else if (
    tooth.toothClass === 'first_molar' ||
    tooth.toothClass === 'second_molar' ||
    tooth.toothClass === 'third_molar'
  ) {
    yawDeg = isUpper ? 16 : 13;
  } else if (tooth.toothClass === 'canine') {
    yawDeg = 14;
  }

  const yawRad = ((yawDeg * Math.PI) / 180) * sideSign;
  const pitchRad = ((isUpper ? -8 : 8) * Math.PI) / 180;

  return {
    orthoHalfHeight: halfHeight,
    orthoHalfWidth: halfWidth,
    targetY,
    yawRad,
    pitchRad,
    distance: 6.5,
  };
}
