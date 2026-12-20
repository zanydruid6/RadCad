import { MATERIAL_ORDER, MATERIALS } from './materials';
import {
  AttenuationSegment,
  AutoShieldUpgrade,
  BlockEntity,
  CadEntity,
  DetectorEntity,
  DetectorReading,
  DoseUnit,
  EnergyKey,
  LayerConfig,
  LengthUnit,
  MaterialId,
  MaterialTakeoffRow,
  OpeningEntity,
  PointDoseBreakdown,
  RayTraceResult,
  SourceEntity,
  WallEntity,
} from './types';

export interface WallObstacle {
  entity: WallEntity | OpeningEntity;
  ax: number;
  ay: number;
  bx: number;
  by: number;
  ux: number; // unit tangent x
  uy: number; // unit tangent y
  nx: number; // unit normal x
  ny: number; // unit normal y
  lengthM: number;
  halfThickM: number;
}

export interface CompiledScene {
  sources: SourceEntity[];
  walls: WallObstacle[];
  openings: WallObstacle[];
  blocks: BlockEntity[];
  detectors: DetectorEntity[];
}

export function isLayerVisible(layers: LayerConfig[], id: LayerConfig['id']): boolean {
  const layer = layers.find((l) => l.id === id);
  return layer ? layer.visible : true;
}

export function compileScene(entities: CadEntity[], layers: LayerConfig[]): CompiledScene {
  const wallsOn = isLayerVisible(layers, 'walls');
  const openingsOn = isLayerVisible(layers, 'openings');
  const blocksOn = isLayerVisible(layers, 'blocks');
  const sourcesOn = isLayerVisible(layers, 'sources');
  const detectorsOn = isLayerVisible(layers, 'detectors');

  const sources: SourceEntity[] = [];
  const walls: WallObstacle[] = [];
  const openings: WallObstacle[] = [];
  const blocks: BlockEntity[] = [];
  const detectors: DetectorEntity[] = [];

  for (const e of entities) {
    if (!e.visible) continue;
    if (e.kind === 'source' && sourcesOn) {
      sources.push(e);
    } else if (e.kind === 'detector' && detectorsOn) {
      detectors.push(e);
    } else if (e.kind === 'block' && blocksOn) {
      blocks.push(e);
    } else if (e.kind === 'wall' && wallsOn) {
      const obs = buildLineObstacle(e);
      if (obs) walls.push(obs);
    } else if (e.kind === 'opening' && openingsOn) {
      const obs = buildLineObstacle(e);
      if (obs) openings.push(obs);
    }
  }

  return { sources, walls, openings, blocks, detectors };
}

function buildLineObstacle(entity: WallEntity | OpeningEntity): WallObstacle | null {
  const dx = entity.x2 - entity.x1;
  const dy = entity.y2 - entity.y1;
  const len = Math.hypot(dx, dy);
  if (len < 1e-4) return null;
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;
  const halfThickM = Math.max(0.0005, (entity.thicknessCm / 100) * 0.5);
  return {
    entity,
    ax: entity.x1,
    ay: entity.y1,
    bx: entity.x2,
    by: entity.y2,
    ux,
    uy,
    nx,
    ny,
    lengthM: len,
    halfThickM,
  };
}

/**
 * Ray-segment intersection in 2D.
 * Ray: P(t) = (sx, sy) + t * (dx, dy), t in [0, 1]
 * Returns hit interval [t0, t1] where the ray traverses the thick slab of the wall/opening,
 * or null if it misses.
 */
export function intersectThickSegment(
  sx: number,
  sy: number,
  tx: number,
  ty: number,
  obs: WallObstacle
): { t0: number; t1: number; pathM: number } | null {
  const dx = tx - sx;
  const dy = ty - sy;
  const rayLen = Math.hypot(dx, dy);
  if (rayLen < 1e-6) return null;

  // Transform ray start and delta into obstacle local frame:
  // u along [0, obs.lengthM], v along [-halfThickM, +halfThickM]
  const ox = sx - obs.ax;
  const oy = sy - obs.ay;

  const u0 = ox * obs.ux + oy * obs.uy;
  const v0 = ox * obs.nx + oy * obs.ny;
  const du = dx * obs.ux + dy * obs.uy;
  const dv = dx * obs.nx + dy * obs.ny;

  let tMin = 0;
  let tMax = 1;

  // Clip against u in [0, lengthM]
  if (Math.abs(du) < 1e-9) {
    if (u0 < 0 || u0 > obs.lengthM) return null;
  } else {
    let ta = (0 - u0) / du;
    let tb = (obs.lengthM - u0) / du;
    if (ta > tb) {
      const tmp = ta;
      ta = tb;
      tb = tmp;
    }
    tMin = Math.max(tMin, ta);
    tMax = Math.min(tMax, tb);
    if (tMin > tMax) return null;
  }

  // Clip against v in [-halfThickM, +halfThickM]
  if (Math.abs(dv) < 1e-9) {
    if (v0 < -obs.halfThickM || v0 > obs.halfThickM) return null;
  } else {
    let ta = (-obs.halfThickM - v0) / dv;
    let tb = (obs.halfThickM - v0) / dv;
    if (ta > tb) {
      const tmp = ta;
      ta = tb;
      tb = tmp;
    }
    tMin = Math.max(tMin, ta);
    tMax = Math.min(tMax, tb);
    if (tMin > tMax) return null;
  }

  const dt = tMax - tMin;
  if (dt <= 1e-6) return null;

  return {
    t0: tMin,
    t1: tMax,
    pathM: dt * rayLen,
  };
}

/**
 * Ray intersection with rotated rectangle or circle block.
 */
export function intersectBlock(
  sx: number,
  sy: number,
  tx: number,
  ty: number,
  block: BlockEntity
): { t0: number; t1: number; pathM: number } | null {
  const dx = tx - sx;
  const dy = ty - sy;
  const rayLen = Math.hypot(dx, dy);
  if (rayLen < 1e-6) return null;

  if (block.shape === 'circle') {
    const r = Math.max(0.01, block.width * 0.5);
    const fx = sx - block.x;
    const fy = sy - block.y;
    const a = dx * dx + dy * dy;
    const b = 2 * (fx * dx + fy * dy);
    const c = fx * fx + fy * fy - r * r;
    const disc = b * b - 4 * a * c;
    if (disc < 0) return null;
    const sqrtD = Math.sqrt(disc);
    const t0 = Math.max(0, (-b - sqrtD) / (2 * a));
    const t1 = Math.min(1, (-b + sqrtD) / (2 * a));
    if (t1 - t0 <= 1e-6) return null;
    return { t0, t1, pathM: (t1 - t0) * rayLen };
  }

  // Rotated box: transform ray into block's local coordinates
  const rad = (-block.rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  const rx0 = sx - block.x;
  const ry0 = sy - block.y;
  const lx0 = rx0 * cos - ry0 * sin;
  const ly0 = rx0 * sin + ry0 * cos;

  const ldx = dx * cos - dy * sin;
  const ldy = dx * sin + dy * cos;

  const hw = Math.max(0.005, block.width * 0.5);
  const hh = Math.max(0.005, block.height * 0.5);

  let tMin = 0;
  let tMax = 1;

  if (Math.abs(ldx) < 1e-9) {
    if (lx0 < -hw || lx0 > hw) return null;
  } else {
    let ta = (-hw - lx0) / ldx;
    let tb = (hw - lx0) / ldx;
    if (ta > tb) {
      const tmp = ta;
      ta = tb;
      tb = tmp;
    }
    tMin = Math.max(tMin, ta);
    tMax = Math.min(tMax, tb);
    if (tMin > tMax) return null;
  }

  if (Math.abs(ldy) < 1e-9) {
    if (ly0 < -hh || ly0 > hh) return null;
  } else {
    let ta = (-hh - ly0) / ldy;
    let tb = (hh - ly0) / ldy;
    if (ta > tb) {
      const tmp = ta;
      ta = tb;
      tb = tmp;
    }
    tMin = Math.max(tMin, ta);
    tMax = Math.min(tMax, tb);
    if (tMin > tMax) return null;
  }

  const dt = tMax - tMin;
  if (dt <= 1e-6) return null;

  return {
    t0: tMin,
    t1: tMax,
    pathM: dt * rayLen,
  };
}

/**
 * Checks if a ray midpoint along a wall hit is actually inside a placed door/window opening.
 * Openings override the host wall at the crossing location so lead-glass windows and
 * lead-lined doors behave realistically without manually splitting walls.
 */
function hitMidpointOverlapsOpening(
  sx: number,
  sy: number,
  tx: number,
  ty: number,
  tMid: number,
  openings: WallObstacle[]
): boolean {
  const px = sx + (tx - sx) * tMid;
  const py = sy + (ty - sy) * tMid;
  for (const op of openings) {
    const ox = px - op.ax;
    const oy = py - op.ay;
    const u = ox * op.ux + oy * op.uy;
    const v = Math.abs(ox * op.nx + oy * op.ny);
    // Tolerance captures opening embedded inside a thicker wall (e.g. concrete wall 30cm, glass 2cm)
    if (u >= 0 && u <= op.lengthM && v <= Math.max(op.halfThickM + 0.35, 0.45)) {
      return true;
    }
  }
  return false;
}

export function isPointInBeam(
  source: SourceEntity,
  px: number,
  py: number
): boolean {
  if (!source.collimated) return true;
  const dx = px - source.x;
  const dy = py - source.y;
  if (dx * dx + dy * dy < 1e-8) return true;
  const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
  let diff = angle - source.beamAngleDeg;
  while (diff > 180) diff -= 360;
  while (diff < -180) diff += 360;
  return Math.abs(diff) <= source.beamSpreadDeg * 0.5;
}

export function traceSourceToPoint(
  source: SourceEntity,
  tx: number,
  ty: number,
  scene: CompiledScene,
  useBuildup: boolean,
  collectSegments = true
): RayTraceResult {
  const distM = Math.hypot(tx - source.x, ty - source.y);
  const clampedDistM = Math.max(0.15, distM);
  const inBeam = isPointInBeam(source, tx, ty);
  const beamFactor = inBeam ? 1 : Math.max(0.0001, Math.min(1, source.leakageFactor));
  const unshieldedUSvH = (source.doseRateAt1mUSvH * beamFactor) / (clampedDistM * clampedDistM);

  const energy = source.energyKey;
  let totalMfp = 0;
  let weightedBuildup = 0;
  const segments: AttenuationSegment[] = [];

  // Process openings first
  for (const op of scene.openings) {
    const hit = intersectThickSegment(source.x, source.y, tx, ty, op);
    if (!hit) continue;
    const mat = MATERIALS[op.entity.materialId];
    const pathCm = hit.pathM * 100;
    const mu = mat.muPerCm[energy];
    const mfp = mu * pathCm;
    totalMfp += mfp;
    weightedBuildup += mfp * mat.buildupK[energy];
    if (collectSegments) {
      segments.push({
        entityId: op.entity.id,
        entityName: op.entity.name,
        entityKind: 'opening',
        materialId: op.entity.materialId,
        pathLengthCm: pathCm,
        muPerCm: mu,
        mfp,
      });
    }
  }

  // Process walls (skipping segments that cross through an opening)
  for (const w of scene.walls) {
    const hit = intersectThickSegment(source.x, source.y, tx, ty, w);
    if (!hit) continue;
    const tMid = (hit.t0 + hit.t1) * 0.5;
    if (scene.openings.length > 0 && hitMidpointOverlapsOpening(source.x, source.y, tx, ty, tMid, scene.openings)) {
      continue;
    }
    const mat = MATERIALS[w.entity.materialId];
    const pathCm = hit.pathM * 100;
    const mu = mat.muPerCm[energy];
    const mfp = mu * pathCm;
    totalMfp += mfp;
    weightedBuildup += mfp * mat.buildupK[energy];
    if (collectSegments) {
      segments.push({
        entityId: w.entity.id,
        entityName: w.entity.name,
        entityKind: 'wall',
        materialId: w.entity.materialId,
        pathLengthCm: pathCm,
        muPerCm: mu,
        mfp,
      });
    }
  }

  // Process blocks
  for (const b of scene.blocks) {
    const hit = intersectBlock(source.x, source.y, tx, ty, b);
    if (!hit) continue;
    const mat = MATERIALS[b.materialId];
    const pathCm = hit.pathM * 100;
    const mu = mat.muPerCm[energy];
    const mfp = mu * pathCm;
    totalMfp += mfp;
    weightedBuildup += mfp * mat.buildupK[energy];
    if (collectSegments) {
      segments.push({
        entityId: b.id,
        entityName: b.name,
        entityKind: 'block',
        materialId: b.materialId,
        pathLengthCm: pathCm,
        muPerCm: mu,
        mfp,
      });
    }
  }

  let attenuationFactor = Math.exp(-Math.min(40, totalMfp));
  if (useBuildup && totalMfp > 0) {
    const buildup = 1 + Math.min(25, weightedBuildup);
    attenuationFactor = Math.min(1, attenuationFactor * buildup);
  }

  const shieldedUSvH = unshieldedUSvH * attenuationFactor;
  const leadMu = MATERIALS.lead.muPerCm[energy];
  const leadEqMm = leadMu > 0 ? (totalMfp / leadMu) * 10 : 0;

  return {
    sourceId: source.id,
    sourceName: source.name,
    distanceM: distM,
    unshieldedUSvH,
    shieldedUSvH,
    attenuationFactor,
    totalMfp,
    leadEqMm,
    segments,
    inBeam,
  };
}

export function evaluateDoseAtPoint(
  x: number,
  y: number,
  scene: CompiledScene,
  useBuildup: boolean,
  collectSegments = false
): PointDoseBreakdown {
  let totalUSvH = 0;
  const traces: RayTraceResult[] = [];
  for (const s of scene.sources) {
    const r = traceSourceToPoint(s, x, y, scene, useBuildup, collectSegments);
    totalUSvH += r.shieldedUSvH;
    if (collectSegments) traces.push(r);
  }
  return { totalUSvH, traces };
}

export function evaluateDetectors(
  scene: CompiledScene,
  useBuildup: boolean
): DetectorReading[] {
  return scene.detectors.map((detector) => {
    const breakdown = evaluateDoseAtPoint(detector.x, detector.y, scene, useBuildup, true);
    const doseUSvH = breakdown.totalUSvH;
    const limit = Math.max(0.0001, detector.limitUSvH);
    const ratio = doseUSvH / limit;
    let status: DetectorReading['status'] = 'pass';
    if (ratio > 1) status = 'exceed';
    else if (ratio >= 0.75) status = 'warning';
    const marginPct = ((limit - doseUSvH) / limit) * 100;
    return {
      detector,
      doseUSvH,
      status,
      marginPct,
      traces: breakdown.traces,
    };
  });
}

export function computeHvlCm(materialId: MaterialId, energyKey: EnergyKey): number {
  const mu = MATERIALS[materialId].muPerCm[energyKey];
  if (mu <= 0) return Infinity;
  return Math.LN2 / mu;
}

export function computeTvlCm(materialId: MaterialId, energyKey: EnergyKey): number {
  const mu = MATERIALS[materialId].muPerCm[energyKey];
  if (mu <= 0) return Infinity;
  return Math.LN10 / mu;
}

export function computeLeadEquivalentMm(
  materialId: MaterialId,
  thicknessCm: number,
  energyKey: EnergyKey
): number {
  const muMat = MATERIALS[materialId].muPerCm[energyKey];
  const muPb = MATERIALS.lead.muPerCm[energyKey];
  if (muPb <= 0) return 0;
  return ((muMat * thicknessCm) / muPb) * 10;
}

/**
 * Computes required barrier thickness (cm) to reduce doseRateAt1mUSvH at distanceM down to targetLimitUSvH.
 */
export function computeRequiredThicknessCm(params: {
  doseRateAt1mUSvH: number;
  distanceM: number;
  targetLimitUSvH: number;
  materialId: MaterialId;
  energyKey: EnergyKey;
  useBuildup?: boolean;
}): {
  requiredThicknessCm: number;
  unshieldedAtTargetUSvH: number;
  requiredTransmission: number;
  hvlCount: number;
  tvlCount: number;
} {
  const dist = Math.max(0.15, params.distanceM);
  const unshielded = params.doseRateAt1mUSvH / (dist * dist);
  const target = Math.max(1e-6, params.targetLimitUSvH);
  const transmission = target / Math.max(1e-9, unshielded);

  if (transmission >= 1) {
    return {
      requiredThicknessCm: 0,
      unshieldedAtTargetUSvH: unshielded,
      requiredTransmission: 1,
      hvlCount: 0,
      tvlCount: 0,
    };
  }

  const mat = MATERIALS[params.materialId];
  const mu = mat.muPerCm[params.energyKey];
  const k = mat.buildupK[params.energyKey];

  let mfp = -Math.log(transmission);
  if (params.useBuildup && k > 0) {
    // Fixed-point iteration solving (1 + k * mfp) * exp(-mfp) = transmission
    for (let i = 0; i < 16; i++) {
      mfp = Math.max(0, Math.log((1 + k * mfp) / transmission));
    }
  }

  const requiredThicknessCm = mu > 0 ? mfp / mu : 0;
  return {
    requiredThicknessCm,
    unshieldedAtTargetUSvH: unshielded,
    requiredTransmission: transmission,
    hvlCount: requiredThicknessCm / computeHvlCm(params.materialId, params.energyKey),
    tvlCount: requiredThicknessCm / computeTvlCm(params.materialId, params.energyKey),
  };
}

export function computeMaterialTakeoff(entities: CadEntity[]): MaterialTakeoffRow[] {
  const map = new Map<MaterialId, MaterialTakeoffRow>();

  const ensureRow = (id: MaterialId): MaterialTakeoffRow => {
    let row = map.get(id);
    if (!row) {
      row = {
        materialId: id,
        materialName: MATERIALS[id].name,
        count: 0,
        totalLengthM: 0,
        totalVolumeM3: 0,
        estimatedMassKg: 0,
        estimatedCostUsd: 0,
      };
      map.set(id, row);
    }
    return row;
  };

  for (const e of entities) {
    if (e.kind === 'wall' || e.kind === 'opening') {
      const len = Math.hypot(e.x2 - e.x1, e.y2 - e.y1);
      const thickM = e.thicknessCm / 100;
      const vol = len * thickM * e.heightM;
      const densityKgM3 = MATERIALS[e.materialId].densityGcm3 * 1000;
      const mass = vol * densityKgM3;
      const row = ensureRow(e.materialId);
      row.count += 1;
      row.totalLengthM += len;
      row.totalVolumeM3 += vol;
      row.estimatedMassKg += mass;
      row.estimatedCostUsd += mass * MATERIALS[e.materialId].costPerKgUsd;
    } else if (e.kind === 'block') {
      const area = e.shape === 'circle'
        ? Math.PI * (e.width * 0.5) * (e.width * 0.5)
        : e.width * e.height;
      const vol = area * e.elevationM;
      const densityKgM3 = MATERIALS[e.materialId].densityGcm3 * 1000;
      const mass = vol * densityKgM3;
      const row = ensureRow(e.materialId);
      row.count += 1;
      row.totalVolumeM3 += vol;
      row.estimatedMassKg += mass;
      row.estimatedCostUsd += mass * MATERIALS[e.materialId].costPerKgUsd;
    }
  }

  return Array.from(map.values()).sort((a, b) => b.estimatedMassKg - a.estimatedMassKg);
}

/**
 * Automatically computes minimal thickness increases on walls/openings so that
 * every currently exceeding detector drops below its regulatory limit (with 15% safety margin).
 */
export function computeAutoShieldUpgrades(
  entities: CadEntity[],
  layers: LayerConfig[],
  useBuildup: boolean,
  safetyMargin = 0.85
): {
  updatedEntities: CadEntity[];
  upgrades: AutoShieldUpgrade[];
  unresolvedDetectorNames: string[];
} {
  const working = entities.map((e) => ({ ...e })) as CadEntity[];
  const upgradeMap = new Map<string, { prev: number; next: number; name: string; detectors: Set<string> }>();
  const entityIndex = new Map<string, number>();
  working.forEach((e, i) => entityIndex.set(e.id, i));

  for (let pass = 0; pass < 12; pass++) {
    const scene = compileScene(working, layers);
    const readings = evaluateDetectors(scene, useBuildup);
    const failing = readings.filter((r) => r.status === 'exceed');
    if (failing.length === 0) {
      break;
    }

    let anyChanged = false;
    for (const reading of failing) {
      const targetDose = reading.detector.limitUSvH * safetyMargin;
      // Pick the dominant contributing source trace
      const worstTrace = [...reading.traces].sort((a, b) => b.shieldedUSvH - a.shieldedUSvH)[0];
      if (!worstTrace || worstTrace.shieldedUSvH <= 0) continue;

      const source = scene.sources.find((s) => s.id === worstTrace.sourceId);
      if (!source) continue;

      // Pick the thickest wall or opening crossed along that path (prefer unlocked walls/openings)
      const candidates = worstTrace.segments
        .filter((seg) => seg.entityKind === 'wall' || seg.entityKind === 'opening')
        .filter((seg) => {
          const idx = entityIndex.get(seg.entityId);
          return idx !== undefined && !working[idx].locked;
        })
        .sort((a, b) => b.mfp - a.mfp);

      const best = candidates[0];
      if (!best) continue;

      const idx = entityIndex.get(best.entityId)!;
      const barrier = working[idx] as WallEntity | OpeningEntity;
      const mu = MATERIALS[barrier.materialId].muPerCm[source.energyKey];
      if (mu <= 0) continue;

      const ratio = worstTrace.shieldedUSvH / Math.max(1e-6, targetDose);
      if (ratio <= 1) continue;

      const extraMfp = Math.log(ratio) * (useBuildup ? 1.12 : 1.0);
      const extraCm = extraMfp / mu;
      const roundStep = barrier.materialId === 'lead' || barrier.materialId === 'tungsten' ? 0.05 : 1;
      const bumpCm = Math.max(roundStep, Math.ceil(extraCm / roundStep) * roundStep);
      const nextThickness = Math.min(300, Number((barrier.thicknessCm + bumpCm).toFixed(2)));

      if (nextThickness > barrier.thicknessCm) {
        const existing = upgradeMap.get(barrier.id);
        if (existing) {
          existing.next = nextThickness;
          existing.detectors.add(reading.detector.name);
        } else {
          upgradeMap.set(barrier.id, {
            prev: barrier.thicknessCm,
            next: nextThickness,
            name: barrier.name,
            detectors: new Set([reading.detector.name]),
          });
        }
        barrier.thicknessCm = nextThickness;
        anyChanged = true;
      }
    }

    if (!anyChanged) break;
  }

  const finalReadings = evaluateDetectors(compileScene(working, layers), useBuildup);
  const unresolvedDetectorNames = finalReadings
    .filter((r) => r.status === 'exceed')
    .map((r) => r.detector.name);

  const upgrades: AutoShieldUpgrade[] = Array.from(upgradeMap.entries()).map(([id, info]) => ({
    entityId: id,
    entityName: info.name,
    previousThicknessCm: info.prev,
    newThicknessCm: info.next,
    detectorNames: Array.from(info.detectors),
  }));

  return { updatedEntities: working, upgrades, unresolvedDetectorNames };
}

export function formatUsd(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return '$0';
  if (amount >= 1000000) return `$${(amount / 1000000).toFixed(2)}M`;
  if (amount >= 1000) return `$${(amount / 1000).toFixed(1)}k`;
  return `$${Math.round(amount).toLocaleString()}`;
}

export function displayDoseUnit(unit: DoseUnit): string {
  return unit === 'uSv/h' ? 'µSv/h' : unit;
}

export function formatDose(uSvH: number, unit: DoseUnit): string {
  const label = displayDoseUnit(unit);
  if (!Number.isFinite(uSvH)) return '—';
  let value = uSvH;
  if (unit === 'mSv/h') value = uSvH / 1000;
  else if (unit === 'mR/h') value = uSvH / 10; // ~1 mR/h ≈ 10 uSv/h

  if (value === 0) return `0 ${label}`;
  if (value < 0.001) return `${value.toExponential(1)} ${label}`;
  if (value < 0.1) return `${value.toFixed(3)} ${label}`;
  if (value < 10) return `${value.toFixed(2)} ${label}`;
  if (value < 1000) return `${value.toFixed(1)} ${label}`;
  if (value < 100000) return `${Math.round(value).toLocaleString()} ${label}`;
  return `${value.toExponential(2)} ${label}`;
}

export function formatDoseValueOnly(uSvH: number, unit: DoseUnit): string {
  if (!Number.isFinite(uSvH)) return '—';
  let value = uSvH;
  if (unit === 'mSv/h') value = uSvH / 1000;
  else if (unit === 'mR/h') value = uSvH / 10;
  if (value === 0) return '0';
  if (value < 0.001) return value.toExponential(1);
  if (value < 0.1) return value.toFixed(3);
  if (value < 10) return value.toFixed(2);
  if (value < 1000) return value.toFixed(1);
  if (value < 100000) return Math.round(value).toLocaleString();
  return value.toExponential(2);
}

export function formatLength(meters: number, unit: LengthUnit): string {
  if (unit === 'cm') return `${(meters * 100).toFixed(1)} cm`;
  if (unit === 'ft') return `${(meters * 3.28084).toFixed(2)} ft`;
  return `${meters.toFixed(2)} m`;
}

export function formatMass(kg: number): string {
  if (kg >= 1000) return `${(kg / 1000).toFixed(2)} t`;
  if (kg >= 10) return `${kg.toFixed(0)} kg`;
  return `${kg.toFixed(1)} kg`;
}

export interface OccupancyPreset {
  id: string;
  label: string;
  factor: number;
  note: string;
}

/** Standard NCRP Report No. 147 suggested occupancy factors (T) */
export const OCCUPANCY_PRESETS: OccupancyPreset[] = [
  { id: 'full', label: 'Full / Office (1.0)', factor: 1.0, note: 'Workstations, control rooms, reception' },
  { id: 'partial', label: 'Patient / Exam (0.5)', factor: 0.5, note: 'Adjacent exam or treatment rooms' },
  { id: 'corridor', label: 'Corridor (0.2)', factor: 0.2, note: 'Hallways, staff rooms, lounges' },
  { id: 'stair', label: 'Transient (0.05)', factor: 0.05, note: 'Stairwells, restrooms, storage' },
  { id: 'outdoor', label: 'Outdoor (0.025)', factor: 0.025, note: 'Unattended outdoor areas, parking' },
];

/** Converts instantaneous dose rate (µSv/h) to effective annual dose (mSv/year). */
export function computeAnnualDoseMSv(
  doseUSvH: number,
  occupancyFactor: number,
  useFactor = 1.0,
  hoursPerWeek = 40,
  weeksPerYear = 50
): number {
  const safeDose = Math.max(0, doseUSvH);
  const t = Math.max(0, Math.min(1, occupancyFactor));
  const u = Math.max(0, Math.min(1, useFactor));
  const hoursYr = Math.max(0, hoursPerWeek) * Math.max(0, weeksPerYear);
  return (safeDose * t * u * hoursYr) / 1000;
}

export interface MaterialComparisonRow {
  materialId: MaterialId;
  materialName: string;
  shortName: string;
  symbol: string;
  requiredThicknessCm: number;
  hvlCm: number;
  tvlCm: number;
  massPerM2Kg: number;
  costPerM2Usd: number;
  isLightest: boolean;
  isCheapest: boolean;
  isThinnest: boolean;
}

/** Compares all shielding materials side-by-side for a target attenuation requirement. */
export function compareMaterialsForTarget(params: {
  energyKey: EnergyKey;
  doseRateAt1mUSvH: number;
  distanceM: number;
  targetLimitUSvH: number;
  useBuildup: boolean;
}): MaterialComparisonRow[] {
  const rows: MaterialComparisonRow[] = MATERIAL_ORDER.map((materialId) => {
    const mat = MATERIALS[materialId];
    const req = computeRequiredThicknessCm({
      doseRateAt1mUSvH: params.doseRateAt1mUSvH,
      distanceM: params.distanceM,
      targetLimitUSvH: params.targetLimitUSvH,
      materialId,
      energyKey: params.energyKey,
      useBuildup: params.useBuildup,
    });
    const thickCm = req.requiredThicknessCm;
    // mass/m² = (thickness_m * 1 m²) * density (kg/m³ = g/cm³ * 1000) = thickCm * 10 * densityGcm3
    const massPerM2Kg = thickCm * 10 * mat.densityGcm3;
    const costPerM2Usd = massPerM2Kg * mat.costPerKgUsd;
    return {
      materialId,
      materialName: mat.name,
      shortName: mat.shortName,
      symbol: mat.symbol,
      requiredThicknessCm: thickCm,
      hvlCm: computeHvlCm(materialId, params.energyKey),
      tvlCm: computeTvlCm(materialId, params.energyKey),
      massPerM2Kg,
      costPerM2Usd,
      isLightest: false,
      isCheapest: false,
      isThinnest: false,
    };
  });

  if (rows.length > 0) {
    const minMass = Math.min(...rows.map((r) => r.massPerM2Kg));
    const minCost = Math.min(...rows.map((r) => r.costPerM2Usd));
    const minThick = Math.min(...rows.map((r) => r.requiredThicknessCm));
    for (const r of rows) {
      if (Math.abs(r.massPerM2Kg - minMass) < 1e-6) r.isLightest = true;
      if (Math.abs(r.costPerM2Usd - minCost) < 1e-6) r.isCheapest = true;
      if (Math.abs(r.requiredThicknessCm - minThick) < 1e-6) r.isThinnest = true;
    }
  }
  return rows.sort((a, b) => a.costPerM2Usd - b.costPerM2Usd);
}

export interface DoseProfileSample {
  distM: number;
  doseUSvH: number;
  inBarrier: boolean;
}

/** Samples dose rate along a cross-section line from a virtual source at `start` to `end`. */
export function sampleDoseProfile(
  start: { x: number; y: number },
  end: { x: number; y: number },
  sourceTemplate: SourceEntity,
  scene: CompiledScene,
  useBuildup: boolean,
  numSamples = 56
): DoseProfileSample[] {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const totalDist = Math.hypot(dx, dy);
  if (totalDist < 0.05) return [];

  const virtual: SourceEntity = { ...sourceTemplate, x: start.x, y: start.y, collimated: false };
  const samples: DoseProfileSample[] = [];
  const count = Math.max(12, numSamples);
  for (let i = 1; i <= count; i++) {
    const frac = i / count;
    const px = start.x + dx * frac;
    const py = start.y + dy * frac;
    const trace = traceSourceToPoint(virtual, px, py, scene, useBuildup, false);
    const distM = frac * totalDist;
    samples.push({
      distM,
      doseUSvH: trace.shieldedUSvH,
      inBarrier: trace.totalMfp > 1e-6,
    });
  }
  return samples;
}

/** Radioactive decay remaining fraction: (1/2)^(t / T½). */
export function computeDecayFraction(halfLifeHours: number, elapsedHours: number): number {
  if (!Number.isFinite(halfLifeHours) || halfLifeHours <= 0) return 1;
  if (!Number.isFinite(elapsedHours) || elapsedHours <= 0) return 1;
  return Math.pow(0.5, elapsedHours / halfLifeHours);
}

/** Unshielded inverse-square distance (m) required to meet target dose limit (µSv/h). */
export function computeSafeDistanceM(doseRateAt1mUSvH: number, targetLimitUSvH: number): number {
  if (!Number.isFinite(doseRateAt1mUSvH) || doseRateAt1mUSvH <= 0) return 0;
  if (!Number.isFinite(targetLimitUSvH) || targetLimitUSvH <= 0) return Infinity;
  return Math.sqrt(doseRateAt1mUSvH / targetLimitUSvH);
}

