import {
  CadEntity,
  CameraState,
  DesignProject,
  Point,
} from './types';

export interface SnapResult {
  point: Point;
  type: 'none' | 'grid' | 'endpoint' | 'midpoint' | 'center';
}

export function worldToScreen(
  wx: number,
  wy: number,
  camera: CameraState,
  width: number,
  height: number
): Point {
  return {
    x: width * 0.5 + (wx - camera.centerX) * camera.pixelsPerMeter,
    y: height * 0.5 - (wy - camera.centerY) * camera.pixelsPerMeter,
  };
}

export function screenToWorld(
  sx: number,
  sy: number,
  camera: CameraState,
  width: number,
  height: number
): Point {
  return {
    x: camera.centerX + (sx - width * 0.5) / camera.pixelsPerMeter,
    y: camera.centerY - (sy - height * 0.5) / camera.pixelsPerMeter,
  };
}

export function distToSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-10) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

export function applyOrtho(anchor: Point, target: Point): Point {
  const dx = Math.abs(target.x - anchor.x);
  const dy = Math.abs(target.y - anchor.y);
  if (dx >= dy) {
    return { x: target.x, y: anchor.y };
  }
  return { x: anchor.x, y: target.y };
}

export function snapPoint(
  raw: Point,
  entities: CadEntity[],
  options: {
    gridSnap: boolean;
    gridSpacingM: number;
    osnap: boolean;
    osnapRadiusM: number;
    excludeId?: string;
    anchor?: Point | null;
    orthoMode?: boolean;
  }
): SnapResult {
  // 1. OSNAP (endpoints, midpoints, centers) takes priority
  if (options.osnap) {
    let bestDist = options.osnapRadiusM;
    let best: SnapResult | null = null;

    const consider = (x: number, y: number, type: SnapResult['type']) => {
      const d = Math.hypot(raw.x - x, raw.y - y);
      if (d < bestDist) {
        bestDist = d;
        best = { point: { x, y }, type };
      }
    };

    for (const e of entities) {
      if (!e.visible || e.id === options.excludeId) continue;
      if (e.kind === 'wall' || e.kind === 'opening' || e.kind === 'dimension') {
        consider(e.x1, e.y1, 'endpoint');
        consider(e.x2, e.y2, 'endpoint');
        consider((e.x1 + e.x2) * 0.5, (e.y1 + e.y2) * 0.5, 'midpoint');
      } else if (e.kind === 'block' || e.kind === 'source' || e.kind === 'detector') {
        consider(e.x, e.y, 'center');
      }
    }

    if (best) return best;
  }

  let point: Point = { x: raw.x, y: raw.y };
  let type: SnapResult['type'] = 'none';

  if (options.gridSnap && options.gridSpacingM > 0) {
    const s = options.gridSpacingM;
    point = {
      x: Math.round(point.x / s) * s,
      y: Math.round(point.y / s) * s,
    };
    type = 'grid';
  }

  if (options.orthoMode && options.anchor) {
    point = applyOrtho(options.anchor, point);
  }

  return { point, type };
}

export function hitTestEntities(
  wx: number,
  wy: number,
  entities: CadEntity[],
  toleranceM: number,
  visibleLayers: Set<string>
): CadEntity | null {
  // Check top-most interactive entities first: sources, detectors, openings, blocks, walls, dimensions, labels
  const priorityOrder: CadEntity['kind'][] = [
    'source',
    'detector',
    'opening',
    'block',
    'wall',
    'dimension',
    'label',
  ];

  const layerForKind: Record<CadEntity['kind'], string> = {
    wall: 'walls',
    block: 'blocks',
    opening: 'openings',
    source: 'sources',
    detector: 'detectors',
    dimension: 'dimensions',
    label: 'labels',
  };

  for (const kind of priorityOrder) {
    if (!visibleLayers.has(layerForKind[kind])) continue;
    for (let i = entities.length - 1; i >= 0; i--) {
      const e = entities[i];
      if (!e.visible || e.kind !== kind) continue;

      if (e.kind === 'source' || e.kind === 'detector') {
        if (Math.hypot(wx - e.x, wy - e.y) <= Math.max(toleranceM * 1.6, 0.32)) {
          return e;
        }
      } else if (e.kind === 'wall' || e.kind === 'opening') {
        const halfThick = Math.max(e.thicknessCm / 200, toleranceM);
        if (distToSegment(wx, wy, e.x1, e.y1, e.x2, e.y2) <= halfThick + toleranceM * 0.4) {
          return e;
        }
      } else if (e.kind === 'block') {
        if (e.shape === 'circle') {
          if (Math.hypot(wx - e.x, wy - e.y) <= e.width * 0.5 + toleranceM * 0.5) {
            return e;
          }
        } else {
          const rad = (-e.rotationDeg * Math.PI) / 180;
          const cos = Math.cos(rad);
          const sin = Math.sin(rad);
          const rx = wx - e.x;
          const ry = wy - e.y;
          const lx = rx * cos - ry * sin;
          const ly = rx * sin + ry * cos;
          if (
            Math.abs(lx) <= e.width * 0.5 + toleranceM * 0.4 &&
            Math.abs(ly) <= e.height * 0.5 + toleranceM * 0.4
          ) {
            return e;
          }
        }
      } else if (e.kind === 'dimension') {
        const dx = e.x2 - e.x1;
        const dy = e.y2 - e.y1;
        const len = Math.hypot(dx, dy);
        if (len > 1e-4) {
          const nx = -dy / len;
          const ny = dx / len;
          if (
            distToSegment(
              wx,
              wy,
              e.x1 + nx * e.offsetM,
              e.y1 + ny * e.offsetM,
              e.x2 + nx * e.offsetM,
              e.y2 + ny * e.offsetM
            ) <= Math.max(toleranceM, 0.22)
          ) {
            return e;
          }
        }
      } else if (e.kind === 'label') {
        if (Math.hypot(wx - e.x, wy - e.y) <= Math.max(toleranceM * 2.4, 0.55)) {
          return e;
        }
      }
    }
  }
  return null;
}

export interface BoundingBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function computeBoundingBox(entities: CadEntity[]): BoundingBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const include = (x: number, y: number) => {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };

  for (const e of entities) {
    if (!e.visible) continue;
    if (e.kind === 'wall' || e.kind === 'opening' || e.kind === 'dimension') {
      include(e.x1, e.y1);
      include(e.x2, e.y2);
    } else if (e.kind === 'block') {
      include(e.x - e.width * 0.5, e.y - e.height * 0.5);
      include(e.x + e.width * 0.5, e.y + e.height * 0.5);
    } else {
      include(e.x, e.y);
    }
  }

  if (!Number.isFinite(minX)) {
    return { minX: -5, minY: -4, maxX: 5, maxY: 4 };
  }
  return { minX, minY, maxX, maxY };
}

export function computeZoomExtentsCamera(
  entities: CadEntity[],
  viewportW: number,
  viewportH: number,
  paddingFactor = 1.25
): CameraState {
  const box = computeBoundingBox(entities);
  const worldW = Math.max(2, box.maxX - box.minX);
  const worldH = Math.max(2, box.maxY - box.minY);
  const ppmX = viewportW / (worldW * paddingFactor);
  const ppmY = viewportH / (worldH * paddingFactor);
  return {
    centerX: (box.minX + box.maxX) * 0.5,
    centerY: (box.minY + box.maxY) * 0.5,
    pixelsPerMeter: Math.max(12, Math.min(260, Math.min(ppmX, ppmY))),
  };
}

export function translateEntity(e: CadEntity, dx: number, dy: number): CadEntity {
  if (e.kind === 'wall' || e.kind === 'opening' || e.kind === 'dimension') {
    return {
      ...e,
      x1: e.x1 + dx,
      y1: e.y1 + dy,
      x2: e.x2 + dx,
      y2: e.y2 + dy,
    };
  }
  return {
    ...e,
    x: e.x + dx,
    y: e.y + dy,
  };
}

export function createId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 8)}${Date.now().toString(36).slice(-3)}`;
}

export function projectPointOntoSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): { t: number; point: Point; dist: number } {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-10) {
    return { t: 0, point: { x: x1, y: y1 }, dist: Math.hypot(px - x1, py - y1) };
  }
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  const qx = x1 + t * dx;
  const qy = y1 + t * dy;
  return { t, point: { x: qx, y: qy }, dist: Math.hypot(px - qx, py - qy) };
}

/**
 * Returns intersection parameter t along segment AB if segment AB crosses segment CD.
 */
export function segmentIntersectionT(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number
): number | null {
  const rx = bx - ax;
  const ry = by - ay;
  const sx = dx - cx;
  const sy = dy - cy;
  const denom = rx * sy - ry * sx;
  if (Math.abs(denom) < 1e-9) return null;
  const t = ((cx - ax) * sy - (cy - ay) * sx) / denom;
  const u = ((cx - ax) * ry - (cy - ay) * rx) / denom;
  if (t > 0.005 && t < 0.995 && u >= 0 && u <= 1) {
    return t;
  }
  return null;
}

/**
 * Splits a wall, opening, or dimension cleanly into two editable segments at the nearest point.
 */
export function splitLinearEntityAtPoint(
  entity: CadEntity,
  splitPoint: Point,
  minSegLenM = 0.08
): [CadEntity, CadEntity] | null {
  if (entity.kind !== 'wall' && entity.kind !== 'opening' && entity.kind !== 'dimension') {
    return null;
  }
  const len = Math.hypot(entity.x2 - entity.x1, entity.y2 - entity.y1);
  if (len < minSegLenM * 2) return null;
  const proj = projectPointOntoSegment(
    splitPoint.x,
    splitPoint.y,
    entity.x1,
    entity.y1,
    entity.x2,
    entity.y2
  );
  const d1 = proj.t * len;
  const d2 = (1 - proj.t) * len;
  if (d1 < minSegLenM || d2 < minSegLenM) return null;

  const baseName = entity.name.replace(/\s+\([AB]\)$/, '');
  const partA: CadEntity = {
    ...entity,
    x2: Number(proj.point.x.toFixed(3)),
    y2: Number(proj.point.y.toFixed(3)),
    name: `${baseName} (A)`,
  };
  const partB: CadEntity = {
    ...entity,
    id: createId(entity.kind),
    x1: Number(proj.point.x.toFixed(3)),
    y1: Number(proj.point.y.toFixed(3)),
    name: `${baseName} (B)`,
  };
  return [partA, partB];
}

/**
 * Scissors a clean gap/notch of width `gapWidthM` out of a wall, opening, or dimension.
 * Returns 0, 1, or 2 remaining segments.
 */
export function cutLinearEntityGap(
  entity: CadEntity,
  centerPoint: Point,
  gapWidthM = 1.0,
  minSegLenM = 0.08
): CadEntity[] | null {
  if (entity.kind !== 'wall' && entity.kind !== 'opening' && entity.kind !== 'dimension') {
    return null;
  }
  const dx = entity.x2 - entity.x1;
  const dy = entity.y2 - entity.y1;
  const len = Math.hypot(dx, dy);
  if (len < 1e-4) return null;
  const proj = projectPointOntoSegment(
    centerPoint.x,
    centerPoint.y,
    entity.x1,
    entity.y1,
    entity.x2,
    entity.y2
  );
  const halfGap = Math.max(0.05, gapWidthM * 0.5);
  const centerDist = proj.t * len;
  const startCut = Math.max(0, centerDist - halfGap);
  const endCut = Math.min(len, centerDist + halfGap);
  const ux = dx / len;
  const uy = dy / len;

  const baseName = entity.name.replace(/\s+\([AB]\)$/, '');
  const pieces: CadEntity[] = [];

  if (startCut >= minSegLenM) {
    pieces.push({
      ...entity,
      x2: Number((entity.x1 + ux * startCut).toFixed(3)),
      y2: Number((entity.y1 + uy * startCut).toFixed(3)),
      name: len - endCut >= minSegLenM ? `${baseName} (A)` : entity.name,
    });
  }
  if (len - endCut >= minSegLenM) {
    pieces.push({
      ...entity,
      id: pieces.length > 0 ? createId(entity.kind) : entity.id,
      x1: Number((entity.x1 + ux * endCut).toFixed(3)),
      y1: Number((entity.y1 + uy * endCut).toFixed(3)),
      name: pieces.length > 0 ? `${baseName} (B)` : entity.name,
    });
  }
  return pieces;
}

/**
 * Checks whether a scissor cut-line segment crosses an entity and returns replacement pieces
 * (for linear entities: 2 split halves; for point/box entities crossed by the line: empty array to erase it),
 * or null if untouched.
 */
export function cutEntityByLine(
  entity: CadEntity,
  cutA: Point,
  cutB: Point,
  minSegLenM = 0.08
): CadEntity[] | null {
  if (entity.kind === 'wall' || entity.kind === 'opening' || entity.kind === 'dimension') {
    const t = segmentIntersectionT(
      entity.x1,
      entity.y1,
      entity.x2,
      entity.y2,
      cutA.x,
      cutA.y,
      cutB.x,
      cutB.y
    );
    if (t === null) return null;
    const hitPt = {
      x: entity.x1 + (entity.x2 - entity.x1) * t,
      y: entity.y1 + (entity.y2 - entity.y1) * t,
    };
    const split = splitLinearEntityAtPoint(entity, hitPt, minSegLenM);
    return split ? [split[0], split[1]] : null;
  }

  // Point / block entities: remove if the scissor line passes right across them
  const hitRadius =
    entity.kind === 'block'
      ? Math.max(0.18, Math.min(entity.width, entity.height) * 0.45)
      : 0.3;
  const dist = distToSegment(entity.x, entity.y, cutA.x, cutA.y, cutB.x, cutB.y);
  if (dist <= hitRadius) {
    return [];
  }
  return null;
}

/**
 * Generates an AutoCAD-compatible ASCII DXF (R12/AC1009 compatible) file containing
 * all walls (as double-line polygons), blocks, openings, sources, detectors, and text labels.
 */
export function exportToDxf(project: DesignProject): string {
  const lines: string[] = [];
  const push = (code: number, val: string | number) => {
    lines.push(String(code), String(val));
  };

  push(0, 'SECTION');
  push(2, 'HEADER');
  push(9, '$ACADVER');
  push(1, 'AC1009');
  push(0, 'ENDSEC');

  // Layer table
  push(0, 'SECTION');
  push(2, 'TABLES');
  push(0, 'TABLE');
  push(2, 'LAYER');
  push(70, project.layers.length);
  const dxfColor: Record<string, number> = {
    walls: 7,
    blocks: 30,
    openings: 4,
    sources: 2,
    detectors: 3,
    dimensions: 8,
    labels: 7,
  };
  for (const l of project.layers) {
    if (['heatmap', 'contours', 'rays', 'grid'].includes(l.id)) continue;
    push(0, 'LAYER');
    push(2, l.id.toUpperCase());
    push(70, 0);
    push(62, dxfColor[l.id] ?? 7);
    push(6, 'CONTINUOUS');
  }
  push(0, 'ENDTAB');
  push(0, 'ENDSEC');

  push(0, 'SECTION');
  push(2, 'ENTITIES');

  const addLine = (layer: string, x1: number, y1: number, x2: number, y2: number) => {
    push(0, 'LINE');
    push(8, layer);
    push(10, x1.toFixed(4));
    push(20, y1.toFixed(4));
    push(30, '0.0');
    push(11, x2.toFixed(4));
    push(21, y2.toFixed(4));
    push(31, '0.0');
  };

  const addText = (layer: string, x: number, y: number, text: string, h = 0.22) => {
    push(0, 'TEXT');
    push(8, layer);
    push(10, x.toFixed(4));
    push(20, y.toFixed(4));
    push(30, '0.0');
    push(40, h.toFixed(3));
    push(1, text);
  };

  const addCircle = (layer: string, cx: number, cy: number, r: number) => {
    push(0, 'CIRCLE');
    push(8, layer);
    push(10, cx.toFixed(4));
    push(20, cy.toFixed(4));
    push(30, '0.0');
    push(40, r.toFixed(4));
  };

  for (const e of project.entities) {
    if (!e.visible) continue;
    if (e.kind === 'wall' || e.kind === 'opening') {
      const layer = e.kind === 'wall' ? 'WALLS' : 'OPENINGS';
      const dx = e.x2 - e.x1;
      const dy = e.y2 - e.y1;
      const len = Math.hypot(dx, dy);
      if (len < 1e-4) continue;
      const nx = (-dy / len) * (e.thicknessCm / 200);
      const ny = (dx / len) * (e.thicknessCm / 200);
      addLine(layer, e.x1 + nx, e.y1 + ny, e.x2 + nx, e.y2 + ny);
      addLine(layer, e.x1 - nx, e.y1 - ny, e.x2 - nx, e.y2 - ny);
      addLine(layer, e.x1 + nx, e.y1 + ny, e.x1 - nx, e.y1 - ny);
      addLine(layer, e.x2 + nx, e.y2 + ny, e.x2 - nx, e.y2 - ny);
      addText('LABELS', (e.x1 + e.x2) * 0.5, (e.y1 + e.y2) * 0.5, e.name, 0.16);
    } else if (e.kind === 'block') {
      if (e.shape === 'circle') {
        addCircle('BLOCKS', e.x, e.y, e.width * 0.5);
      } else {
        const hw = e.width * 0.5;
        const hh = e.height * 0.5;
        const rad = (e.rotationDeg * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        const corners = [
          [-hw, -hh],
          [hw, -hh],
          [hw, hh],
          [-hw, hh],
        ].map(([lx, ly]) => ({
          x: e.x + lx * cos - ly * sin,
          y: e.y + lx * sin + ly * cos,
        }));
        for (let i = 0; i < 4; i++) {
          const a = corners[i];
          const b = corners[(i + 1) % 4];
          addLine('BLOCKS', a.x, a.y, b.x, b.y);
        }
      }
      addText('LABELS', e.x, e.y, e.name, 0.18);
    } else if (e.kind === 'source') {
      addCircle('SOURCES', e.x, e.y, 0.25);
      addText('SOURCES', e.x + 0.3, e.y + 0.1, e.name, 0.18);
    } else if (e.kind === 'detector') {
      addCircle('DETECTORS', e.x, e.y, 0.2);
      addText('DETECTORS', e.x + 0.25, e.y + 0.1, e.name, 0.16);
    } else if (e.kind === 'dimension') {
      addLine('DIMENSIONS', e.x1, e.y1, e.x2, e.y2);
      addText(
        'DIMENSIONS',
        (e.x1 + e.x2) * 0.5,
        (e.y1 + e.y2) * 0.5 + 0.15,
        `${Math.hypot(e.x2 - e.x1, e.y2 - e.y1).toFixed(2)} m`,
        0.18
      );
    } else if (e.kind === 'label') {
      addText('LABELS', e.x, e.y, e.text, 0.25);
    }
  }

  push(0, 'ENDSEC');
  push(0, 'EOF');
  return lines.join('\n');
}
