import test from 'node:test';
import assert from 'node:assert/strict';
import { exportToDxf } from './geometry';
import { isBinaryDwgBuffer, parseDxfToEntities } from './dxfImport';
import { TEMPLATES } from './templates';

test('parseDxfToEntities parses LINE, LWPOLYLINE, CIRCLE, ARC, and TEXT', () => {
  const sampleDxf = [
    '0', 'SECTION',
    '2', 'HEADER',
    '9', '$INSUNITS',
    '70', '6',
    '0', 'ENDSEC',
    '0', 'SECTION',
    '2', 'ENTITIES',
    '0', 'LINE',
    '8', 'LEAD_WALLS',
    '10', '0', '20', '0',
    '11', '6', '21', '0',
    '0', 'LWPOLYLINE',
    '8', 'CONCRETE',
    '70', '1',
    '10', '0', '20', '0',
    '10', '4', '20', '0',
    '10', '4', '20', '3',
    '10', '0', '20', '3',
    '0', 'CIRCLE',
    '8', 'SOURCES',
    '10', '2', '20', '1.5',
    '40', '0.3',
    '0', 'CIRCLE',
    '8', 'BLOCKS',
    '10', '3', '20', '1.5',
    '40', '0.5',
    '0', 'TEXT',
    '8', 'LABELS',
    '10', '2', '20', '2',
    '40', '0.25',
    '1', 'VAULT ROOM',
    '0', 'ENDSEC',
    '0', 'EOF',
  ].join('\n');

  const res = parseDxfToEntities(sampleDxf, { unitMode: 'auto', centerOnOrigin: true });
  assert.equal(res.stats.detectedUnit, 'm');
  assert.equal(res.stats.walls, 5); // 1 line + 4 closed lwpolyline sides
  assert.equal(res.stats.sources, 1);
  assert.equal(res.stats.blocks, 1);
  assert.equal(res.stats.labels, 1);
  const leadWall = res.entities.find((e) => e.kind === 'wall' && e.materialId === 'lead');
  assert.ok(leadWall, 'should infer lead material from LEAD_WALLS layer');
});

test('parseDxfToEntities round-trips RadCAD exportToDxf output', () => {
  const project = TEMPLATES[0].build();
  const dxf = exportToDxf(project);
  const res = parseDxfToEntities(dxf, { unitMode: 'm' });
  assert.ok(res.entities.length >= 10);
  assert.ok(res.stats.walls >= 4);
  assert.ok(res.stats.labels >= 1);
});

test('parseDxfToEntities scales millimeter DXF drawings to meters', () => {
  const mmDxf = [
    '0', 'SECTION',
    '2', 'HEADER',
    '9', '$INSUNITS',
    '70', '4',
    '0', 'ENDSEC',
    '0', 'SECTION',
    '2', 'ENTITIES',
    '0', 'LINE',
    '8', 'WALL',
    '10', '0', '20', '0',
    '11', '8000', '21', '0',
    '0', 'ENDSEC',
    '0', 'EOF',
  ].join('\n');
  const res = parseDxfToEntities(mmDxf, { unitMode: 'auto' });
  assert.equal(res.stats.detectedUnit, 'mm');
  const wall = res.entities[0];
  assert.equal(wall.kind, 'wall');
  if (wall.kind === 'wall') {
    assert.ok(Math.abs(Math.hypot(wall.x2 - wall.x1, wall.y2 - wall.y1) - 8) < 1e-3);
  }
});

test('isBinaryDwgBuffer detects binary DWG signatures', () => {
  assert.equal(isBinaryDwgBuffer('AC1027\x00\x00binary'), true);
  assert.equal(isBinaryDwgBuffer('  0\nSECTION\n'), false);
});
