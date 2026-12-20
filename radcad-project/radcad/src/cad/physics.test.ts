import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compareMaterialsForTarget,
  compileScene,
  computeAnnualDoseMSv,
  computeAutoShieldUpgrades,
  computeDecayFraction,
  computeHvlCm,
  computeLeadEquivalentMm,
  computeMaterialTakeoff,
  computeRequiredThicknessCm,
  computeSafeDistanceM,
  computeTvlCm,
  evaluateDetectors,
  evaluateDoseAtPoint,
  intersectBlock,
  isPointInBeam,
  sampleDoseProfile,
  traceSourceToPoint,
} from './physics';
import { DEFAULT_LAYERS } from './materials';
import { CadEntity, SourceEntity } from './types';

function baseSource(overrides: Partial<SourceEntity> = {}): SourceEntity {
  return {
    id: 's1',
    kind: 'source',
    name: 'Test Cs-137',
    x: 0,
    y: 0,
    energyKey: 'cs137_662',
    doseRateAt1mUSvH: 1000,
    activityLabel: 'test',
    collimated: false,
    beamAngleDeg: 0,
    beamSpreadDeg: 360,
    leakageFactor: 0.01,
    visible: true,
    locked: false,
    ...overrides,
  };
}

test('inverse square law halves twice at 2m distance', () => {
  const scene = compileScene([baseSource()], DEFAULT_LAYERS);
  const d1 = evaluateDoseAtPoint(1, 0, scene, false).totalUSvH;
  const d2 = evaluateDoseAtPoint(2, 0, scene, false).totalUSvH;
  const d4 = evaluateDoseAtPoint(4, 0, scene, false).totalUSvH;

  assert.ok(Math.abs(d1 - 1000) < 0.01);
  assert.ok(Math.abs(d2 - 250) < 0.01);
  assert.ok(Math.abs(d4 - 62.5) < 0.01);
});

test('Beer-Lambert attenuation through 1 HVL of Lead reduces dose by 50% (no buildup)', () => {
  const hvlCm = computeHvlCm('lead', 'cs137_662');
  const entities: CadEntity[] = [
    baseSource(),
    {
      id: 'w1',
      kind: 'wall',
      name: 'Lead HVL Wall',
      x1: 1,
      y1: -2,
      x2: 1,
      y2: 2,
      thicknessCm: hvlCm,
      heightM: 2,
      materialId: 'lead',
      visible: true,
      locked: false,
    },
  ];
  const scene = compileScene(entities, DEFAULT_LAYERS);
  const res = traceSourceToPoint(entities[0] as SourceEntity, 2, 0, scene, false);

  assert.equal(res.segments.length, 1);
  assert.ok(Math.abs(res.attenuationFactor - 0.5) < 0.01, `expected ~0.5, got ${res.attenuationFactor}`);
  assert.ok(Math.abs(res.shieldedUSvH - 125) < 2, `expected ~125 uSv/h, got ${res.shieldedUSvH}`);
});

test('TVL is ln(10)/ln(2) times HVL', () => {
  const hvl = computeHvlCm('concrete', 'co60_1250');
  const tvl = computeTvlCm('concrete', 'co60_1250');
  assert.ok(Math.abs(tvl / hvl - Math.log(10) / Math.log(2)) < 0.001);
});

test('opening overrides wall attenuation at crossing point', () => {
  const entities: CadEntity[] = [
    baseSource({ energyKey: 'xray_120', doseRateAt1mUSvH: 2000 }),
    {
      id: 'w1',
      kind: 'wall',
      name: 'Thick Concrete Wall',
      x1: 2,
      y1: -3,
      x2: 2,
      y2: 3,
      thicknessCm: 40,
      heightM: 3,
      materialId: 'concrete',
      visible: true,
      locked: false,
    },
    {
      id: 'op1',
      kind: 'opening',
      name: 'Lead Glass Window',
      x1: 2,
      y1: -0.8,
      x2: 2,
      y2: 0.8,
      thicknessCm: 0.5,
      heightM: 1.2,
      materialId: 'lead_glass',
      openingType: 'window',
      visible: true,
      locked: false,
    },
  ];
  const scene = compileScene(entities, DEFAULT_LAYERS);
  const throughWindow = traceSourceToPoint(entities[0] as SourceEntity, 4, 0, scene, false);
  const throughWall = traceSourceToPoint(entities[0] as SourceEntity, 4, 2, scene, false);

  assert.equal(throughWindow.segments.length, 1);
  assert.equal(throughWindow.segments[0].entityKind, 'opening');
  assert.equal(throughWall.segments.length, 1);
  assert.equal(throughWall.segments[0].entityKind, 'wall');
});

test('collimation cone reduces off-axis dose to leakage factor', () => {
  const src = baseSource({
    collimated: true,
    beamAngleDeg: 0,
    beamSpreadDeg: 40,
    leakageFactor: 0.01,
  });
  assert.equal(isPointInBeam(src, 3, 0), true);
  assert.equal(isPointInBeam(src, 0, 3), false);

  const scene = compileScene([src], DEFAULT_LAYERS);
  const inCone = evaluateDoseAtPoint(2, 0, scene, false).totalUSvH;
  const outCone = evaluateDoseAtPoint(0, 2, scene, false).totalUSvH;
  assert.ok(Math.abs(outCone / inCone - 0.01) < 0.001);
});

test('circle and rotated rect block intersections compute valid path length', () => {
  const hitCircle = intersectBlock(0, 0, 4, 0, {
    id: 'b1',
    kind: 'block',
    name: 'Drum',
    x: 2,
    y: 0,
    width: 1.0,
    height: 1.0,
    rotationDeg: 0,
    elevationM: 1.5,
    materialId: 'steel',
    shape: 'circle',
    visible: true,
    locked: false,
  });
  assert.ok(hitCircle && Math.abs(hitCircle.pathM - 1.0) < 0.01);

  const hitRect = intersectBlock(0, 0, 4, 0, {
    id: 'b2',
    kind: 'block',
    name: 'Slab',
    x: 2,
    y: 0,
    width: 0.4,
    height: 2.0,
    rotationDeg: 0,
    elevationM: 1.5,
    materialId: 'lead',
    shape: 'rect',
    visible: true,
    locked: false,
  });
  assert.ok(hitRect && Math.abs(hitRect.pathM - 0.4) < 0.01);
});

test('computeRequiredThicknessCm returns thickness that meets target limit', () => {
  const res = computeRequiredThicknessCm({
    doseRateAt1mUSvH: 10000,
    distanceM: 2,
    targetLimitUSvH: 2.5,
    materialId: 'lead',
    energyKey: 'cs137_662',
    useBuildup: false,
  });
  assert.ok(res.requiredThicknessCm > 0);
  assert.ok(res.tvlCount > 2.9 && res.tvlCount < 3.1, `expected ~3 TVLs, got ${res.tvlCount}`);

  // Verify using lead equivalent
  const pbEq = computeLeadEquivalentMm('lead', res.requiredThicknessCm, 'cs137_662');
  assert.ok(Math.abs(pbEq - res.requiredThicknessCm * 10) < 0.01);
});

test('detector compliance flags pass / warning / exceed accurately', () => {
  const entities: CadEntity[] = [
    baseSource({ doseRateAt1mUSvH: 100 }),
    { id: 'd_fail', kind: 'detector', name: 'Hot', x: 1, y: 0, zone: 'public', limitUSvH: 10, visible: true, locked: false },
    { id: 'd_pass', kind: 'detector', name: 'Safe', x: 10, y: 0, zone: 'public', limitUSvH: 10, visible: true, locked: false },
  ];
  const scene = compileScene(entities, DEFAULT_LAYERS);
  const readings = evaluateDetectors(scene, false);
  const hot = readings.find((r) => r.detector.id === 'd_fail')!;
  const safe = readings.find((r) => r.detector.id === 'd_pass')!;
  assert.equal(hot.status, 'exceed');
  assert.equal(safe.status, 'pass');
});

test('material takeoff sums volume and mass correctly', () => {
  const entities: CadEntity[] = [
    {
      id: 'w1',
      kind: 'wall',
      name: 'Wall',
      x1: 0,
      y1: 0,
      x2: 2,
      y2: 0,
      thicknessCm: 50,
      heightM: 2,
      materialId: 'water', // 1000 kg/m3
      visible: true,
      locked: false,
    },
  ];
  const rows = computeMaterialTakeoff(entities);
  assert.equal(rows.length, 1);
  assert.ok(Math.abs(rows[0].totalVolumeM3 - 2.0) < 0.01);
  assert.ok(Math.abs(rows[0].estimatedMassKg - 2000) < 1);
  assert.ok(rows[0].estimatedCostUsd > 0);
});

test('computeAutoShieldUpgrades thickens primary wall until failing detector passes', () => {
  const entities: CadEntity[] = [
    baseSource({ energyKey: 'xray_120', doseRateAt1mUSvH: 2500 }),
    {
      id: 'w_thin',
      kind: 'wall',
      name: 'Thin Lead Wall',
      x1: 1.5,
      y1: -2,
      x2: 1.5,
      y2: 2,
      thicknessCm: 0.05,
      heightM: 2.8,
      materialId: 'lead',
      visible: true,
      locked: false,
    },
    {
      id: 'd_out',
      kind: 'detector',
      name: 'Public Outside',
      x: 3.0,
      y: 0,
      zone: 'public',
      limitUSvH: 0.5,
      visible: true,
      locked: false,
    },
  ];
  const before = evaluateDetectors(compileScene(entities, DEFAULT_LAYERS), true);
  assert.equal(before[0].status, 'exceed');

  const res = computeAutoShieldUpgrades(entities, DEFAULT_LAYERS, true);
  assert.equal(res.upgrades.length, 1);
  assert.equal(res.upgrades[0].entityId, 'w_thin');
  assert.ok(res.upgrades[0].newThicknessCm > 0.05);
  assert.equal(res.unresolvedDetectorNames.length, 0);

  const after = evaluateDetectors(compileScene(res.updatedEntities, DEFAULT_LAYERS), true);
  assert.equal(after[0].status, 'pass');
});

test('computeAnnualDoseMSv scales linearly with occupancy, use factor, and workload', () => {
  const annual = computeAnnualDoseMSv(0.5, 1.0, 1.0, 40, 50); // 2000 hrs * 0.5 uSv/h = 1000 uSv = 1 mSv
  assert.ok(Math.abs(annual - 1.0) < 0.001);
  const corridor = computeAnnualDoseMSv(0.5, 0.2, 0.5, 40, 50);
  assert.ok(Math.abs(corridor - 0.1) < 0.001);
});

test('compareMaterialsForTarget ranks all 9 materials and flags optimal options', () => {
  const rows = compareMaterialsForTarget({
    energyKey: 'xray_120',
    doseRateAt1mUSvH: 2500,
    distanceM: 3,
    targetLimitUSvH: 0.5,
    useBuildup: true,
  });
  assert.equal(rows.length, 9);
  assert.ok(rows.some((r) => r.isCheapest));
  assert.ok(rows.some((r) => r.isLightest));
  assert.ok(rows.some((r) => r.isThinnest));
  assert.ok(rows[0].costPerM2Usd <= rows[rows.length - 1].costPerM2Usd);
});

test('sampleDoseProfile drops across a shielding barrier', () => {
  const entities: CadEntity[] = [
    baseSource({ energyKey: 'xray_120', doseRateAt1mUSvH: 2500 }),
    {
      id: 'w1',
      kind: 'wall',
      name: 'Mid Shield',
      x1: 2,
      y1: -2,
      x2: 2,
      y2: 2,
      thicknessCm: 0.4,
      heightM: 3,
      materialId: 'lead',
      visible: true,
      locked: false,
    },
  ];
  const scene = compileScene(entities, DEFAULT_LAYERS);
  const samples = sampleDoseProfile({ x: 0, y: 0 }, { x: 4, y: 0 }, entities[0] as SourceEntity, scene, false, 40);
  assert.equal(samples.length, 40);
  assert.equal(samples[0].inBarrier, false);
  assert.equal(samples[samples.length - 1].inBarrier, true);
  assert.ok(samples[samples.length - 1].doseUSvH < samples[0].doseUSvH * 0.01);
});

test('decay fraction and inverse-square safe distance calculate accurately', () => {
  assert.ok(Math.abs(computeDecayFraction(6, 6) - 0.5) < 0.0001);
  assert.ok(Math.abs(computeDecayFraction(6, 12) - 0.25) < 0.0001);
  assert.ok(Math.abs(computeSafeDistanceM(1000, 10) - 10) < 0.0001);
});

