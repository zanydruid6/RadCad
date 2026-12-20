import { createId } from './geometry';
import { CadEntity, MaterialId } from './types';

export type DxfUnitMode = 'auto' | 'm' | 'cm' | 'mm' | 'ft' | 'in';

export interface DxfImportStats {
  walls: number;
  openings: number;
  blocks: number;
  sources: number;
  detectors: number;
  labels: number;
  skipped: number;
  detectedUnit: Exclude<DxfUnitMode, 'auto'>;
  scaleApplied: number;
  layersFound: string[];
}

export interface DxfImportResult {
  entities: CadEntity[];
  stats: DxfImportStats;
  warning?: string;
}

interface RawPair {
  code: number;
  value: string;
}

function unitScaleToMeters(unit: Exclude<DxfUnitMode, 'auto'>): number {
  switch (unit) {
    case 'mm':
      return 0.001;
    case 'cm':
      return 0.01;
    case 'in':
      return 0.0254;
    case 'ft':
      return 0.3048;
    case 'm':
    default:
      return 1;
  }
}

function parseInsUnits(codeVal: number): Exclude<DxfUnitMode, 'auto'> | null {
  switch (codeVal) {
    case 1:
      return 'in';
    case 2:
      return 'ft';
    case 4:
      return 'mm';
    case 5:
      return 'cm';
    case 6:
      return 'm';
    default:
      return null;
  }
}

function cleanDxfText(raw: string): string {
  return raw
    .replace(/\\P/g, ' ')
    .replace(/\\[A-Za-z][^;]*;/g, '')
    .replace(/[{}]/g, '')
    .replace(/%%[cC]/g, 'Ø')
    .replace(/%%[dD]/g, '°')
    .replace(/%%[pP]/g, '±')
    .trim();
}

function inferMaterial(layer: string): { materialId: MaterialId; thicknessCm: number } {
  const l = layer.toUpperCase();
  if (l.includes('LEAD_GLASS') || l.includes('GLASS') || l.includes('WIN')) {
    return { materialId: 'lead_glass', thicknessCm: 1.2 };
  }
  if (l.includes('LEAD') || l.includes('PB')) {
    return { materialId: 'lead', thicknessCm: 0.4 };
  }
  if (l.includes('STEEL') || l.includes('FE')) {
    return { materialId: 'steel', thicknessCm: 5 };
  }
  if (l.includes('TUNG')) {
    return { materialId: 'tungsten', thicknessCm: 2.5 };
  }
  if (l.includes('HDPE') || l.includes('BORAT') || l.includes('NEUT')) {
    return { materialId: 'borated_hdpe', thicknessCm: 30 };
  }
  if (l.includes('BARITE')) {
    return { materialId: 'barite_concrete', thicknessCm: 35 };
  }
  if (l.includes('DRYWALL') || l.includes('GYPSUM')) {
    return { materialId: 'drywall', thicknessCm: 12 };
  }
  return { materialId: 'concrete', thicknessCm: 20 };
}

function detectUnitFromSpan(maxSpan: number): Exclude<DxfUnitMode, 'auto'> {
  if (maxSpan > 2000) return 'mm';
  if (maxSpan > 150) return 'cm';
  return 'm';
}

export function isBinaryDwgBuffer(headerText: string): boolean {
  return /^AC10\d{2}/.test(headerText.slice(0, 6));
}

/**
 * Parses an ASCII AutoCAD DXF string into editable RadCAD entities.
 * Supports LINE, LWPOLYLINE, POLYLINE/VERTEX, CIRCLE, ARC, TEXT, and MTEXT.
 */
export function parseDxfToEntities(
  dxfContent: string,
  options?: {
    unitMode?: DxfUnitMode;
    centerOnOrigin?: boolean;
    defaultThicknessCm?: number;
    defaultMaterialId?: MaterialId;
    maxEntities?: number;
  }
): DxfImportResult {
  const unitMode = options?.unitMode ?? 'auto';
  const centerOnOrigin = options?.centerOnOrigin ?? true;
  const maxEntities = options?.maxEntities ?? 500;

  const lines = dxfContent.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const pairs: RawPair[] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number.parseInt(lines[i].trim(), 10);
    if (!Number.isFinite(code)) continue;
    pairs.push({ code, value: lines[i + 1].trim() });
  }

  // First pass: check $INSUNITS in HEADER if present
  let insUnits: Exclude<DxfUnitMode, 'auto'> | null = null;
  let inHeader = false;
  let lastVar = '';
  for (const p of pairs) {
    if (p.code === 0 && p.value === 'SECTION') continue;
    if (p.code === 2 && p.value === 'HEADER') {
      inHeader = true;
      continue;
    }
    if (inHeader && p.code === 0 && p.value === 'ENDSEC') {
      inHeader = false;
      continue;
    }
    if (!inHeader) continue;
    if (p.code === 9) {
      lastVar = p.value.toUpperCase();
    } else if (lastVar === '$INSUNITS' && p.code === 70) {
      insUnits = parseInsUnits(Number.parseInt(p.value, 10));
      lastVar = '';
    }
  }

  // Second pass: extract raw entities from ENTITIES section (or entire file if headerless)
  const hasEntitiesSection = pairs.some((p) => p.code === 2 && p.value.toUpperCase() === 'ENTITIES');
  let inEntities = !hasEntitiesSection;

  type RawGeom =
    | { type: 'line'; layer: string; x1: number; y1: number; x2: number; y2: number }
    | { type: 'circle'; layer: string; cx: number; cy: number; r: number }
    | { type: 'text'; layer: string; x: number; y: number; text: string; h: number };

  const rawGeoms: RawGeom[] = [];
  const layerSet = new Set<string>();
  let skipped = 0;

  let i = 0;
  while (i < pairs.length) {
    const p = pairs[i];
    if (p.code === 2 && p.value.toUpperCase() === 'ENTITIES') {
      inEntities = true;
      i++;
      continue;
    }
    if (inEntities && hasEntitiesSection && p.code === 0 && p.value.toUpperCase() === 'ENDSEC') {
      inEntities = false;
      i++;
      continue;
    }
    if (!inEntities || p.code !== 0) {
      i++;
      continue;
    }

    const kind = p.value.toUpperCase();
    i++;

    const props: RawPair[] = [];
    while (i < pairs.length && pairs[i].code !== 0) {
      props.push(pairs[i]);
      i++;
    }

    const getStr = (code: number, fallback = '') =>
      props.find((pr) => pr.code === code)?.value ?? fallback;
    const getNum = (code: number, fallback = 0) => {
      const v = props.find((pr) => pr.code === code)?.value;
      const n = v !== undefined ? Number.parseFloat(v) : NaN;
      return Number.isFinite(n) ? n : fallback;
    };

    const layer = getStr(8, '0');
    if (layer) layerSet.add(layer);

    if (kind === 'LINE') {
      const x1 = getNum(10);
      const y1 = getNum(20);
      const x2 = getNum(11);
      const y2 = getNum(21);
      if (Math.hypot(x2 - x1, y2 - y1) > 1e-5) {
        rawGeoms.push({ type: 'line', layer, x1, y1, x2, y2 });
      }
    } else if (kind === 'LWPOLYLINE') {
      const flags = Math.round(getNum(70, 0));
      const closed = (flags & 1) !== 0;
      const verts: Array<{ x: number; y: number }> = [];
      let curX: number | null = null;
      for (const pr of props) {
        if (pr.code === 10) {
          curX = Number.parseFloat(pr.value);
        } else if (pr.code === 20 && curX !== null) {
          const cy = Number.parseFloat(pr.value);
          if (Number.isFinite(curX) && Number.isFinite(cy)) {
            verts.push({ x: curX, y: cy });
          }
          curX = null;
        }
      }
      for (let v = 0; v < verts.length - 1; v++) {
        const a = verts[v];
        const b = verts[v + 1];
        if (Math.hypot(b.x - a.x, b.y - a.y) > 1e-5) {
          rawGeoms.push({ type: 'line', layer, x1: a.x, y1: a.y, x2: b.x, y2: b.y });
        }
      }
      if (closed && verts.length > 2) {
        const a = verts[verts.length - 1];
        const b = verts[0];
        if (Math.hypot(b.x - a.x, b.y - a.y) > 1e-5) {
          rawGeoms.push({ type: 'line', layer, x1: a.x, y1: a.y, x2: b.x, y2: b.y });
        }
      }
    } else if (kind === 'POLYLINE') {
      const flags = Math.round(getNum(70, 0));
      const closed = (flags & 1) !== 0;
      const verts: Array<{ x: number; y: number }> = [];
      while (i < pairs.length) {
        const sub = pairs[i];
        if (sub.code === 0 && sub.value.toUpperCase() === 'SEQEND') {
          i++;
          while (i < pairs.length && pairs[i].code !== 0) i++;
          break;
        }
        if (sub.code === 0 && sub.value.toUpperCase() === 'VERTEX') {
          i++;
          let vx = 0;
          let vy = 0;
          while (i < pairs.length && pairs[i].code !== 0) {
            if (pairs[i].code === 10) vx = Number.parseFloat(pairs[i].value) || 0;
            if (pairs[i].code === 20) vy = Number.parseFloat(pairs[i].value) || 0;
            i++;
          }
          verts.push({ x: vx, y: vy });
        } else {
          break;
        }
      }
      for (let v = 0; v < verts.length - 1; v++) {
        const a = verts[v];
        const b = verts[v + 1];
        if (Math.hypot(b.x - a.x, b.y - a.y) > 1e-5) {
          rawGeoms.push({ type: 'line', layer, x1: a.x, y1: a.y, x2: b.x, y2: b.y });
        }
      }
      if (closed && verts.length > 2) {
        const a = verts[verts.length - 1];
        const b = verts[0];
        if (Math.hypot(b.x - a.x, b.y - a.y) > 1e-5) {
          rawGeoms.push({ type: 'line', layer, x1: a.x, y1: a.y, x2: b.x, y2: b.y });
        }
      }
    } else if (kind === 'CIRCLE') {
      const cx = getNum(10);
      const cy = getNum(20);
      const r = Math.abs(getNum(40));
      if (r > 1e-4) {
        rawGeoms.push({ type: 'circle', layer, cx, cy, r });
      }
    } else if (kind === 'ARC') {
      const cx = getNum(10);
      const cy = getNum(20);
      const r = Math.abs(getNum(40));
      const a0 = (getNum(50, 0) * Math.PI) / 180;
      let a1 = (getNum(51, 90) * Math.PI) / 180;
      if (a1 <= a0) a1 += Math.PI * 2;
      const segs = Math.max(4, Math.min(14, Math.round(((a1 - a0) / (Math.PI * 2)) * 20)));
      for (let s = 0; s < segs; s++) {
        const t0 = a0 + ((a1 - a0) * s) / segs;
        const t1 = a0 + ((a1 - a0) * (s + 1)) / segs;
        rawGeoms.push({
          type: 'line',
          layer,
          x1: cx + Math.cos(t0) * r,
          y1: cy + Math.sin(t0) * r,
          x2: cx + Math.cos(t1) * r,
          y2: cy + Math.sin(t1) * r,
        });
      }
    } else if (kind === 'TEXT' || kind === 'MTEXT') {
      const x = getNum(10);
      const y = getNum(20);
      const h = Math.abs(getNum(40, 0.22));
      const rawTxt =
        kind === 'MTEXT'
          ? props
              .filter((pr) => pr.code === 1 || pr.code === 3)
              .map((pr) => pr.value)
              .join('')
          : getStr(1);
      const text = cleanDxfText(rawTxt);
      if (text) {
        rawGeoms.push({ type: 'text', layer, x, y, text, h });
      }
    } else {
      skipped++;
    }
  }

  // Compute raw bounds to auto-detect units & optionally center at origin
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
  for (const g of rawGeoms) {
    if (g.type === 'line') {
      include(g.x1, g.y1);
      include(g.x2, g.y2);
    } else if (g.type === 'circle') {
      include(g.cx - g.r, g.cy - g.r);
      include(g.cx + g.r, g.cy + g.r);
    } else {
      include(g.x, g.y);
    }
  }

  const maxSpan = Number.isFinite(minX) ? Math.max(maxX - minX, maxY - minY) : 10;
  const detectedUnit: Exclude<DxfUnitMode, 'auto'> =
    unitMode === 'auto' ? insUnits || detectUnitFromSpan(maxSpan) : unitMode;
  const scale = unitScaleToMeters(detectedUnit);
  const offsetX = centerOnOrigin && Number.isFinite(minX) ? (minX + maxX) * 0.5 : 0;
  const offsetY = centerOnOrigin && Number.isFinite(minY) ? (minY + maxY) * 0.5 : 0;

  const toM = (x: number, y: number) => ({
    x: Number(((x - offsetX) * scale).toFixed(3)),
    y: Number(((y - offsetY) * scale).toFixed(3)),
  });

  const entities: CadEntity[] = [];
  const stats: DxfImportStats = {
    walls: 0,
    openings: 0,
    blocks: 0,
    sources: 0,
    detectors: 0,
    labels: 0,
    skipped,
    detectedUnit,
    scaleApplied: scale,
    layersFound: Array.from(layerSet),
  };

  let truncated = false;
  for (const g of rawGeoms) {
    if (entities.length >= maxEntities) {
      truncated = true;
      break;
    }

    const upperLayer = g.layer.toUpperCase();
    const inferred = inferMaterial(g.layer);
    const matId = options?.defaultMaterialId ?? inferred.materialId;
    const thickCm = options?.defaultThicknessCm ?? inferred.thicknessCm;

    if (g.type === 'line') {
      const a = toM(g.x1, g.y1);
      const b = toM(g.x2, g.y2);
      const lenM = Math.hypot(b.x - a.x, b.y - a.y);
      if (lenM < 0.04) continue;

      if (upperLayer.includes('DOOR') || upperLayer.includes('OPENING') || upperLayer.includes('WIN') || upperLayer.includes('GLASS')) {
        stats.openings++;
        const isWin = upperLayer.includes('WIN') || upperLayer.includes('GLASS');
        entities.push({
          id: createId('op'),
          kind: 'opening',
          name: `${isWin ? 'DXF Window' : 'DXF Door'} ${stats.openings}`,
          x1: a.x,
          y1: a.y,
          x2: b.x,
          y2: b.y,
          thicknessCm: isWin ? 1.2 : 0.4,
          heightM: isWin ? 1.2 : 2.2,
          materialId: isWin ? 'lead_glass' : 'lead',
          openingType: isWin ? 'window' : 'door',
          visible: true,
          locked: false,
        });
      } else {
        stats.walls++;
        entities.push({
          id: createId('wall'),
          kind: 'wall',
          name: `${g.layer && g.layer !== '0' ? g.layer : 'DXF'} Wall ${stats.walls}`,
          x1: a.x,
          y1: a.y,
          x2: b.x,
          y2: b.y,
          thicknessCm: thickCm,
          heightM: 3.0,
          materialId: matId,
          visible: true,
          locked: false,
        });
      }
    } else if (g.type === 'circle') {
      const c = toM(g.cx, g.cy);
      const radiusM = Math.max(0.1, g.r * scale);
      if (upperLayer.includes('SOURCE') || upperLayer.includes('SRC')) {
        stats.sources++;
        entities.push({
          id: createId('src'),
          kind: 'source',
          name: `DXF Source S-${stats.sources}`,
          x: c.x,
          y: c.y,
          energyKey: 'xray_120',
          doseRateAt1mUSvH: 2500,
          activityLabel: 'Imported from DXF',
          collimated: false,
          beamAngleDeg: 0,
          beamSpreadDeg: 45,
          leakageFactor: 0.015,
          visible: true,
          locked: false,
        });
      } else if (upperLayer.includes('DETECTOR') || upperLayer.includes('DET') || upperLayer.includes('PROBE')) {
        stats.detectors++;
        entities.push({
          id: createId('det'),
          kind: 'detector',
          name: `DXF Detector D-${stats.detectors}`,
          x: c.x,
          y: c.y,
          zone: 'public',
          limitUSvH: 0.5,
          visible: true,
          locked: false,
        });
      } else {
        stats.blocks++;
        entities.push({
          id: createId('blk'),
          kind: 'block',
          name: `DXF Cylinder ${stats.blocks}`,
          x: c.x,
          y: c.y,
          width: Number((radiusM * 2).toFixed(3)),
          height: Number((radiusM * 2).toFixed(3)),
          rotationDeg: 0,
          elevationM: 2.0,
          materialId: matId,
          shape: 'circle',
          visible: true,
          locked: false,
        });
      }
    } else if (g.type === 'text') {
      const pos = toM(g.x, g.y);
      stats.labels++;
      entities.push({
        id: createId('lbl'),
        kind: 'label',
        name: `DXF Label ${stats.labels}`,
        x: pos.x,
        y: pos.y,
        text: g.text,
        fontSizePx: Math.max(9, Math.min(20, Math.round(g.h * scale * 48) || 12)),
        visible: true,
        locked: false,
      });
    }
  }

  return {
    entities,
    stats,
    warning: truncated
      ? `Imported the first ${maxEntities} entities for smooth performance.`
      : undefined,
  };
}
