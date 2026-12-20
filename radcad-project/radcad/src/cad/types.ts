export type EnergyKey =
  | 'xray_80'
  | 'xray_120'
  | 'xray_150'
  | 'tc99m_140'
  | 'ir192_380'
  | 'f18_511'
  | 'cs137_662'
  | 'co60_1250'
  | 'neutron_2m';

export type MaterialId =
  | 'lead'
  | 'concrete'
  | 'barite_concrete'
  | 'steel'
  | 'tungsten'
  | 'borated_hdpe'
  | 'lead_glass'
  | 'water'
  | 'drywall';

export type LengthUnit = 'm' | 'cm' | 'ft';
export type DoseUnit = 'uSv/h' | 'mSv/h' | 'mR/h';
export type ColormapId = 'thermal' | 'viridis' | 'amber' | 'cobalt';

export type ToolId =
  | 'select'
  | 'wall'
  | 'block'
  | 'opening'
  | 'source'
  | 'detector'
  | 'dimension'
  | 'label'
  | 'measure'
  | 'scissor'
  | 'erase'
  | 'pan';

export type LayerId =
  | 'walls'
  | 'blocks'
  | 'openings'
  | 'sources'
  | 'detectors'
  | 'dimensions'
  | 'labels'
  | 'heatmap'
  | 'contours'
  | 'rays'
  | 'grid';

export interface LayerConfig {
  id: LayerId;
  name: string;
  visible: boolean;
  locked: boolean;
  color: string;
}

export interface Point {
  x: number; // meters
  y: number; // meters
}

export interface BaseEntity {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  notes?: string;
}

export interface WallEntity extends BaseEntity {
  kind: 'wall';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  thicknessCm: number;
  heightM: number;
  materialId: MaterialId;
  color?: string;
}

export interface BlockEntity extends BaseEntity {
  kind: 'block';
  x: number; // center x (m)
  y: number; // center y (m)
  width: number; // m
  height: number; // m
  rotationDeg: number;
  elevationM: number;
  materialId: MaterialId;
  shape: 'rect' | 'circle';
  color?: string;
}

export interface OpeningEntity extends BaseEntity {
  kind: 'opening';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  thicknessCm: number; // material equivalent thickness of door/glass
  materialId: MaterialId;
  openingType: 'door' | 'window';
  heightM: number;
  color?: string;
}

export interface SourceEntity extends BaseEntity {
  kind: 'source';
  x: number;
  y: number;
  energyKey: EnergyKey;
  /** Equivalent unshielded dose rate at 1 meter in uSv/h (derived from activity or entered directly) */
  doseRateAt1mUSvH: number;
  /** Optional nominal activity display (e.g. GBq for isotopes, mA*s/min equivalent for X-ray) */
  activityLabel: string;
  collimated: boolean;
  beamAngleDeg: number; // 0 = +X, 90 = +Y
  beamSpreadDeg: number; // full cone angle
  leakageFactor: number; // fraction of unshielded dose leaking outside beam cone (0.001 - 0.1)
}

export type ZoneType = 'controlled' | 'supervised' | 'public';

export interface DetectorEntity extends BaseEntity {
  kind: 'detector';
  x: number;
  y: number;
  zone: ZoneType;
  limitUSvH: number;
}

export interface DimensionEntity extends BaseEntity {
  kind: 'dimension';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  offsetM: number; // perpendicular offset for dim line
}

export interface LabelEntity extends BaseEntity {
  kind: 'label';
  x: number;
  y: number;
  text: string;
  subtext?: string;
  fontSizePx: number;
  color?: string;
}

export type CadEntity =
  | WallEntity
  | BlockEntity
  | OpeningEntity
  | SourceEntity
  | DetectorEntity
  | DimensionEntity
  | LabelEntity;

export interface RenderSettings {
  heatmapOpacity: number;
  colormap: ColormapId;
  logScale: boolean;
  minDoseUSvH: number;
  maxDoseUSvH: number;
  useBuildup: boolean;
  contourLevelsUSvH: number[];
  showLabelsOnEntities: boolean;
  showHatchPatterns: boolean;
  rayCount: number;
  animateRays: boolean;
  gridSpacingM: number;
  gridSnap: boolean;
  orthoMode: boolean;
  osnap: boolean;
  lengthUnit: LengthUnit;
  doseUnit: DoseUnit;
  theme: 'dark' | 'light';
}

export interface DesignProject {
  id: string;
  name: string;
  projectCode: string;
  author: string;
  facility: string;
  revision: string;
  updatedAt: string;
  entities: CadEntity[];
  layers: LayerConfig[];
  settings: RenderSettings;
}

export interface CameraState {
  centerX: number; // world meters at viewport center
  centerY: number; // world meters at viewport center
  pixelsPerMeter: number;
}

export interface AttenuationSegment {
  entityId: string;
  entityName: string;
  entityKind: 'wall' | 'block' | 'opening';
  materialId: MaterialId;
  pathLengthCm: number;
  muPerCm: number;
  mfp: number; // mu * x (mean free paths)
}

export interface RayTraceResult {
  sourceId: string;
  sourceName: string;
  distanceM: number;
  unshieldedUSvH: number;
  shieldedUSvH: number;
  attenuationFactor: number;
  totalMfp: number;
  leadEqMm: number;
  segments: AttenuationSegment[];
  inBeam: boolean;
}

export interface PointDoseBreakdown {
  totalUSvH: number;
  traces: RayTraceResult[];
}

export interface DetectorReading {
  detector: DetectorEntity;
  doseUSvH: number;
  status: 'pass' | 'warning' | 'exceed';
  marginPct: number;
  traces: RayTraceResult[];
}

export interface MaterialTakeoffRow {
  materialId: MaterialId;
  materialName: string;
  count: number;
  totalLengthM: number;
  totalVolumeM3: number;
  estimatedMassKg: number;
  estimatedCostUsd: number;
}

export interface AutoShieldUpgrade {
  entityId: string;
  entityName: string;
  previousThicknessCm: number;
  newThicknessCm: number;
  detectorNames: string[];
}
