import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyOrtho,
  computeBoundingBox,
  cutEntityByLine,
  cutLinearEntityGap,
  exportToDxf,
  hitTestEntities,
  screenToWorld,
  snapPoint,
  splitLinearEntityAtPoint,
  worldToScreen,
} from './geometry';
import { TEMPLATES } from './templates';

test('worldToScreen and screenToWorld round-trip accurately', () => {
  const cam = { centerX: 1.5, centerY: -0.5, pixelsPerMeter: 80 };
  const s = worldToScreen(3.2, 1.8, cam, 1280, 720);
  const w = screenToWorld(s.x, s.y, cam, 1280, 720);
  assert.ok(Math.abs(w.x - 3.2) < 1e-6);
  assert.ok(Math.abs(w.y - 1.8) < 1e-6);
});

test('applyOrtho locks to dominant axis', () => {
  assert.deepEqual(applyOrtho({ x: 0, y: 0 }, { x: 4, y: 1 }), { x: 4, y: 0 });
  assert.deepEqual(applyOrtho({ x: 0, y: 0 }, { x: 0.5, y: 3 }), { x: 0, y: 3 });
});

test('snapPoint prefers OSNAP endpoints over grid', () => {
  const project = TEMPLATES[0].build();
  // North wall has endpoint (-4.5, 3.0)
  const snap = snapPoint(
    { x: -4.42, y: 2.95 },
    project.entities,
    {
      gridSnap: true,
      gridSpacingM: 0.5,
      osnap: true,
      osnapRadiusM: 0.35,
    }
  );
  assert.equal(snap.type, 'endpoint');
  assert.ok(Math.abs(snap.point.x - -4.5) < 1e-6);
  assert.ok(Math.abs(snap.point.y - 3.0) < 1e-6);
});

test('hitTestEntities prioritizes sources and detectors over walls', () => {
  const project = TEMPLATES[0].build();
  const visible = new Set(['walls', 'blocks', 'openings', 'sources', 'detectors', 'dimensions', 'labels']);
  const hit = hitTestEntities(0.5, 0.4, project.entities, 0.2, visible);
  assert.equal(hit?.kind, 'source');
});

test('computeBoundingBox covers all visible geometry', () => {
  const project = TEMPLATES[0].build();
  const box = computeBoundingBox(project.entities);
  assert.ok(box.minX <= -4.5);
  assert.ok(box.maxX >= 4.5);
  assert.ok(box.minY <= -3.0);
  assert.ok(box.maxY >= 3.0);
});

test('exportToDxf emits valid DXF sections and entity names', () => {
  const project = TEMPLATES[0].build();
  const dxf = exportToDxf(project);
  assert.ok(dxf.includes('SECTION'));
  assert.ok(dxf.includes('ENTITIES'));
  assert.ok(dxf.includes('North Primary Wall'));
  assert.ok(dxf.includes('EOF'));
});

test('splitLinearEntityAtPoint splits a wall cleanly into two halves', () => {
  const wall = TEMPLATES[0].build().entities.find((e) => e.kind === 'wall');
  assert.ok(wall && wall.kind === 'wall');
  const mid = { x: (wall.x1 + wall.x2) * 0.5, y: (wall.y1 + wall.y2) * 0.5 };
  const split = splitLinearEntityAtPoint(wall, mid);
  assert.ok(split);
  const [a, b] = split;
  assert.equal(a.kind, 'wall');
  assert.equal(b.kind, 'wall');
  assert.notEqual(a.id, b.id);
  if (a.kind === 'wall' && b.kind === 'wall') {
    assert.ok(Math.abs(a.x2 - mid.x) < 0.01);
    assert.ok(Math.abs(b.x1 - mid.x) < 0.01);
  }
});

test('cutLinearEntityGap removes a centered doorway gap from a wall', () => {
  const wall = {
    id: 'w_test',
    kind: 'wall' as const,
    name: 'Test Wall',
    x1: 0,
    y1: 0,
    x2: 6,
    y2: 0,
    thicknessCm: 20,
    heightM: 3,
    materialId: 'concrete' as const,
    visible: true,
    locked: false,
  };
  const pieces = cutLinearEntityGap(wall, { x: 3, y: 0 }, 1.2);
  assert.ok(pieces && pieces.length === 2);
  const [left, right] = pieces;
  if (left.kind === 'wall' && right.kind === 'wall') {
    assert.ok(Math.abs(left.x2 - 2.4) < 0.01);
    assert.ok(Math.abs(right.x1 - 3.6) < 0.01);
  }
});

test('cutEntityByLine splits crossed walls and erases crossed blocks', () => {
  const wall = {
    id: 'w_cut',
    kind: 'wall' as const,
    name: 'Cut Wall',
    x1: -3,
    y1: 0,
    x2: 3,
    y2: 0,
    thicknessCm: 20,
    heightM: 3,
    materialId: 'concrete' as const,
    visible: true,
    locked: false,
  };
  const wallPieces = cutEntityByLine(wall, { x: 0, y: -2 }, { x: 0, y: 2 });
  assert.ok(wallPieces && wallPieces.length === 2);

  const block = {
    id: 'b_cut',
    kind: 'block' as const,
    name: 'Shield Block',
    x: 0,
    y: 0,
    width: 1,
    height: 1,
    rotationDeg: 0,
    elevationM: 2,
    materialId: 'steel' as const,
    shape: 'rect' as const,
    visible: true,
    locked: false,
  };
  const blockPieces = cutEntityByLine(block, { x: -2, y: 0 }, { x: 2, y: 0 });
  assert.deepEqual(blockPieces, []);
});
