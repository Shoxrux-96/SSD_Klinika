export type ArchType = 'upper' | 'lower';

export type SideType = 'right' | 'left';

export type DentitionMode = 'adult' | 'child';

export type QuadrantNumber = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

export type ToothPositionIndex = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

export type ToothClass =
  | 'central_incisor'
  | 'lateral_incisor'
  | 'canine'
  | 'first_premolar'
  | 'second_premolar'
  | 'first_molar'
  | 'second_molar'
  | 'third_molar';

export type AdultFdiToothId =
  | 11 | 12 | 13 | 14 | 15 | 16 | 17 | 18
  | 21 | 22 | 23 | 24 | 25 | 26 | 27 | 28
  | 31 | 32 | 33 | 34 | 35 | 36 | 37 | 38
  | 41 | 42 | 43 | 44 | 45 | 46 | 47 | 48;

export type ChildFdiToothId =
  | 51 | 52 | 53 | 54 | 55
  | 61 | 62 | 63 | 64 | 65
  | 71 | 72 | 73 | 74 | 75
  | 81 | 82 | 83 | 84 | 85;

export type FdiToothId = AdultFdiToothId | ChildFdiToothId;

export interface ToothDimensionsMm {
  /** Mesiodistal width of the crown in millimeters */
  crownWidth: number;
  /** Labiolingual / buccolingual thickness of the crown in millimeters */
  crownDepth: number;
  /** Cervico-incisal / cervico-occlusal crown height in millimeters */
  crownHeight: number;
  /** Root length from CEJ to apex in millimeters */
  rootLength: number;
}

export interface ToothRecord {
  fdi: FdiToothId;
  dentition: DentitionMode;
  quadrant: QuadrantNumber;
  positionIndex: ToothPositionIndex;
  arch: ArchType;
  side: SideType;
  toothClass: ToothClass;
  /** Full Uzbek anatomical name (e.g., "Yuqori o‘ng birinchi katta oziq tish") */
  uzFullName: string;
  /** Short Uzbek class name (e.g., "Birinchi katta oziq tish") */
  uzShortName: string;
  /** Quadrant name in Uzbek */
  uzQuadrant: string;
  /** International English anatomical name */
  enName: string;
  /** Latin anatomical nomenclature */
  latinName: string;
  /** Anatomical number of roots */
  rootCount: number;
  /** Anatomical number of cusps (0 for incisors) */
  cuspCount: number;
  /** Typical eruption age range (years for permanent, months for primary) */
  eruptionAge: string;
  /** Real human average anatomical dimensions in mm */
  dimensions: ToothDimensionsMm;
  /** Clinical anatomical summary in Uzbek */
  anatomySummary: string;
  /** Root description in Uzbek */
  rootDescription: string;
}

export type JawVisibilityMode = 'both' | 'upper' | 'lower';

export type GingivaMode = 'roots' | 'translucent' | 'clinical';

export type ArchCameraPreset = 'front' | 'upper_occlusal' | 'lower_occlusal' | 'right' | 'left';

export type InspectorCameraPreset = 'buccal' | 'lingual' | 'occlusal' | 'mesial' | 'apical';

export interface ToothTransform {
  fdi: FdiToothId;
  /** Position in 3D world space (in scene units, where 1 unit = 10 mm) */
  position: [number, number, number];
  /** Euler XYZ rotation in radians aligning buccal face outward */
  rotation: [number, number, number];
  /** Unit vector pointing along eruption direction (toward occlusal plane) */
  eruptionDir: [number, number, number];
}
