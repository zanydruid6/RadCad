import {
  distToSegment,
  projectPointOntoSegment,
  segmentIntersectionT,
  SnapResult,
  worldToScreen,
} from './geometry';
import { ENERGY_PRESETS, MATERIALS } from './materials';
import {
  CompiledScene,
  displayDoseUnit,
  evaluateDoseAtPoint,
  formatDoseValueOnly,
  formatLength,
  isLayerVisible,
  traceSourceToPoint,
} from './physics';
import {
  CadEntity,
  CameraState,
  ColormapId,
  DesignProject,
  DetectorReading,
  Point,
  ToolId,
} from './types';

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

type RGB = [number, number, number];

function sampleStops(t: number, stops: Array<[number, RGB]>): RGB {
  const x = clamp01(t);
  for (let i = 0; i < stops.length - 1; i++) {
    const [t0, c0] = stops[i];
    const [t1, c1] = stops[i + 1];
    if (x >= t0 && x <= t1) {
      const f = (x - t0) / Math.max(1e-6, t1 - t0);
      return [
        Math.round(lerp(c0[0], c1[0], f)),
        Math.round(lerp(c0[1], c1[1], f)),
        Math.round(lerp(c0[2], c1[2], f)),
      ];
    }
  }
  return stops[stops.length - 1][1];
}

const COLORMAPS: Record<ColormapId, Array<[number, RGB]>> = {
  thermal: [
    [0.0, [10, 18, 36]],
    [0.18, [16, 62, 108]],
    [0.36, [18, 128, 126]],
    [0.54, [110, 182, 72]],
    [0.72, [242, 178, 34]],
    [0.88, [232, 76, 38]],
    [1.0, [255, 232, 200]],
  ],
  viridis: [
    [0.0, [68, 1, 84]],
    [0.25, [59, 82, 139]],
    [0.5, [33, 145, 140]],
    [0.75, [94, 201, 98]],
    [1.0, [253, 231, 37]],
  ],
  amber: [
    [0.0, [18, 22, 30]],
    [0.25, [34, 58, 78]],
    [0.5, [138, 100, 26]],
    [0.75, [234, 126, 22]],
    [1.0, [255, 225, 148]],
  ],
  cobalt: [
    [0.0, [12, 20, 38]],
    [0.3, [20, 82, 168]],
    [0.6, [14, 165, 233]],
    [0.82, [168, 85, 247]],
    [1.0, [244, 114, 182]],
  ],
};

export function sampleColormap(t: number, mapId: ColormapId): RGB {
  return sampleStops(t, COLORMAPS[mapId] || COLORMAPS.thermal);
}

export interface CachedRayPath {
  originX: number;
  originY: number;
  cos: number;
  sin: number;
  maxDistPx: number;
  phaseOffset: number;
  /** Sampled attenuation strengths along the ray for fast photon pulse lookup */
  samples: number[];
}

export interface HeatmapCache {
  key: string;
  canvas: HTMLCanvasElement;
  contourCanvas: HTMLCanvasElement;
  rayCanvas: HTMLCanvasElement;
  pulseRays: CachedRayPath[];
  cols: number;
  rows: number;
  grid: Float32Array;
}

export function createHeatmapCache(
  width: number,
  height: number,
  camera: CameraState,
  scene: CompiledScene,
  project: DesignProject,
  stepPx: number
): HeatmapCache {
  const cols = Math.max(20, Math.ceil(width / stepPx) + 1);
  const rows = Math.max(20, Math.ceil(height / stepPx) + 1);
  const grid = new Float32Array(cols * rows);

  const canvas = document.createElement('canvas');
  canvas.width = cols;
  canvas.height = rows;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(cols, rows);
  const data = img.data;

  const { minDoseUSvH, maxDoseUSvH, logScale, colormap, useBuildup, contourLevelsUSvH } =
    project.settings;
  const safeMin = Math.max(1e-4, minDoseUSvH);
  const safeMax = Math.max(safeMin * 1.1, maxDoseUSvH);
  const logMin = Math.log10(safeMin);
  const logMax = Math.log10(safeMax);
  const logSpan = Math.max(0.1, logMax - logMin);

  const invPpm = 1 / camera.pixelsPerMeter;
  const halfW = width * 0.5;
  const halfH = height * 0.5;

  const hasSources = scene.sources.length > 0;

  for (let r = 0; r < rows; r++) {
    const sy = r * stepPx;
    const wy = camera.centerY - (sy - halfH) * invPpm;
    for (let c = 0; c < cols; c++) {
      const sx = c * stepPx;
      const wx = camera.centerX + (sx - halfW) * invPpm;
      const dose = hasSources ? evaluateDoseAtPoint(wx, wy, scene, useBuildup, false).totalUSvH : 0;
      const idx = r * cols + c;
      grid[idx] = dose;

      const p = idx * 4;
      if (dose <= 0 || !hasSources) {
        data[p] = 0;
        data[p + 1] = 0;
        data[p + 2] = 0;
        data[p + 3] = 0;
        continue;
      }

      const norm = logScale
        ? clamp01((Math.log10(Math.max(1e-6, dose)) - logMin) / logSpan)
        : clamp01((dose - safeMin) / (safeMax - safeMin));

      const [red, grn, blu] = sampleColormap(norm, colormap);
      // Fade very low background doses softly so CAD grid stays sharp
      const alphaFactor = norm < 0.06 ? norm / 0.06 : 1;
      data[p] = red;
      data[p + 1] = grn;
      data[p + 2] = blu;
      data[p + 3] = Math.round(255 * clamp01(0.18 + 0.82 * norm) * alphaFactor);
    }
  }
  ctx.putImageData(img, 0, 0);

  // Build crisp isodose contour lines via marching squares
  const contourCanvas = document.createElement('canvas');
  contourCanvas.width = width;
  contourCanvas.height = height;
  const cCtx = contourCanvas.getContext('2d')!;
  if (hasSources && contourLevelsUSvH.length > 0) {
    const isLight = project.settings.theme === 'light';
    cCtx.lineWidth = 1.25;
    cCtx.font = '500 10px "Roboto Mono", monospace';
    cCtx.textBaseline = 'middle';

    const levels = [...contourLevelsUSvH].sort((a, b) => a - b);
    levels.forEach((level, li) => {
      const frac = levels.length > 1 ? li / (levels.length - 1) : 0.5;
      const stroke = isLight
        ? `rgba(15, 23, 42, ${0.42 + frac * 0.4})`
        : `rgba(255, 245, 210, ${0.38 + frac * 0.45})`;
      cCtx.strokeStyle = stroke;
      cCtx.fillStyle = isLight ? '#0f172a' : '#fef3c7';
      cCtx.beginPath();

      let labelPlaced = false;
      for (let r = 0; r < rows - 1; r++) {
        for (let c = 0; c < cols - 1; c++) {
          const v0 = grid[r * cols + c];
          const v1 = grid[r * cols + c + 1];
          const v2 = grid[(r + 1) * cols + c + 1];
          const v3 = grid[(r + 1) * cols + c];

          const b0 = v0 >= level ? 1 : 0;
          const b1 = v1 >= level ? 2 : 0;
          const b2 = v2 >= level ? 4 : 0;
          const b3 = v3 >= level ? 8 : 0;
          const mask = b0 | b1 | b2 | b3;
          if (mask === 0 || mask === 15) continue;

          const x = c * stepPx;
          const y = r * stepPx;
          const interp = (va: number, vb: number) => {
            const denom = vb - va;
            if (Math.abs(denom) < 1e-9) return 0.5;
            return clamp01((level - va) / denom);
          };

          const top: [number, number] = [x + interp(v0, v1) * stepPx, y];
          const right: [number, number] = [x + stepPx, y + interp(v1, v2) * stepPx];
          const bottom: [number, number] = [x + interp(v3, v2) * stepPx, y + stepPx];
          const left: [number, number] = [x, y + interp(v0, v3) * stepPx];

          const seg = (a: [number, number], b: [number, number]) => {
            cCtx.moveTo(a[0], a[1]);
            cCtx.lineTo(b[0], b[1]);
            if (!labelPlaced && r > 4 && r < rows - 5 && c > 4 && c < cols - 5 && (r + c) % 11 === 0) {
              labelPlaced = true;
              const txt = `${formatDoseValueOnly(level, project.settings.doseUnit)}`;
              cCtx.save();
              cCtx.fillStyle = isLight ? 'rgba(255,255,255,0.82)' : 'rgba(11,15,21,0.78)';
              const tw = cCtx.measureText(txt).width;
              cCtx.fillRect(a[0] - 2, a[1] - 7, tw + 4, 14);
              cCtx.fillStyle = isLight ? '#0f172a' : '#fef08a';
              cCtx.fillText(txt, a[0], a[1]);
              cCtx.restore();
            }
          };

          switch (mask) {
            case 1: case 14: seg(left, top); break;
            case 2: case 13: seg(top, right); break;
            case 3: case 12: seg(left, right); break;
            case 4: case 11: seg(right, bottom); break;
            case 5: seg(left, bottom); seg(top, right); break;
            case 6: case 9: seg(top, bottom); break;
            case 7: case 8: seg(left, bottom); break;
            case 10: seg(left, top); seg(right, bottom); break;
          }
        }
      }
      cCtx.stroke();
    });
  }

  // Build cached static ray-tracing canvas + pulse lookup table so animation frames do zero intersections
  const rayCanvas = document.createElement('canvas');
  rayCanvas.width = width;
  rayCanvas.height = height;
  const rCtx = rayCanvas.getContext('2d')!;
  const pulseRays: CachedRayPath[] = [];

  if (hasSources) {
    const isLight = project.settings.theme === 'light';
    const count = Math.max(8, Math.min(96, project.settings.rayCount));
    const maxDistM = Math.max(width, height) / camera.pixelsPerMeter * 0.72;
    const steps = 20;

    for (const s of scene.sources) {
      const origin = worldToScreen(s.x, s.y, camera, width, height);
      const startDeg = s.collimated ? s.beamAngleDeg - s.beamSpreadDeg * 0.5 : 0;
      const spanDeg = s.collimated ? s.beamSpreadDeg : 360;
      const rays = s.collimated ? Math.max(9, Math.round(count * 0.45)) : count;

      for (let i = 0; i < rays; i++) {
        const deg = startDeg + (spanDeg * i) / (s.collimated ? Math.max(1, rays - 1) : rays);
        const rad = (deg * Math.PI) / 180;
        const cosR = Math.cos(rad);
        const sinR = Math.sin(rad);

        let prevX = origin.x;
        let prevY = origin.y;
        const samples: number[] = [];

        for (let k = 1; k <= steps; k++) {
          const d = (maxDistM * k) / steps;
          const px = s.x + cosR * d;
          const py = s.y + sinR * d;
          const res = traceSourceToPoint(s, px, py, scene, useBuildup, false);
          const sc = worldToScreen(px, py, camera, width, height);
          const strength = clamp01(res.attenuationFactor);
          samples.push(strength);

          if (strength > 0.02) {
            rCtx.beginPath();
            rCtx.moveTo(prevX, prevY);
            rCtx.lineTo(sc.x, sc.y);
            rCtx.strokeStyle = isLight
              ? `rgba(217, 119, 6, ${Math.min(0.45, strength * 0.4)})`
              : `rgba(251, 191, 36, ${Math.min(0.32, strength * 0.28)})`;
            rCtx.lineWidth = strength > 0.35 ? 1.2 : 0.7;
            rCtx.stroke();
          }
          prevX = sc.x;
          prevY = sc.y;
          if (strength < 0.02) break;
        }

        pulseRays.push({
          originX: origin.x,
          originY: origin.y,
          cos: cosR,
          sin: -sinR, // screen Y is inverted relative to world Y
          maxDistPx: maxDistM * camera.pixelsPerMeter,
          phaseOffset: (i * 0.37) % 1,
          samples,
        });
      }
    }
  }

  return {
    key: '',
    canvas,
    contourCanvas,
    rayCanvas,
    pulseRays,
    cols,
    rows,
    grid,
  };
}

function drawHatchPattern(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  hatch: string,
  color: string
) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 0.9;

  if (hatch === 'diagonal') {
    const step = 8;
    ctx.beginPath();
    for (let x = -h; x < w + h; x += step) {
      ctx.moveTo(x, -h * 0.5);
      ctx.lineTo(x + h, h * 0.5);
    }
    ctx.stroke();
  } else if (hatch === 'cross') {
    const step = 9;
    ctx.beginPath();
    for (let x = -h; x < w + h; x += step) {
      ctx.moveTo(x, -h * 0.5);
      ctx.lineTo(x + h, h * 0.5);
      ctx.moveTo(x + h, -h * 0.5);
      ctx.lineTo(x, h * 0.5);
    }
    ctx.stroke();
  } else if (hatch === 'concrete') {
    // Architectural aggregate dots/triangles
    const step = 12;
    for (let x = 2; x < w; x += step) {
      for (let y = -h * 0.5 + 3; y < h * 0.5; y += step) {
        const jx = ((x * 13 + Math.round(y) * 7) % 5) - 2;
        const jy = ((x * 7 + Math.round(y) * 19) % 5) - 2;
        ctx.fillRect(x + jx, y + jy, 1.4, 1.4);
      }
    }
  } else if (hatch === 'dots') {
    const step = 8;
    for (let x = 3; x < w; x += step) {
      for (let y = -h * 0.5 + 3; y < h * 0.5; y += step) {
        ctx.beginPath();
        ctx.arc(x, y, 1.0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (hatch === 'glass') {
    const step = 18;
    ctx.beginPath();
    for (let x = 4; x < w; x += step) {
      ctx.moveTo(x, -h * 0.35);
      ctx.lineTo(x + 6, h * 0.35);
    }
    ctx.stroke();
  }
  ctx.restore();
}

function drawTrefoil(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string, bg: string) {
  ctx.save();
  ctx.translate(x, y);
  // Outer disc
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = bg;
  ctx.stroke();

  // Three trefoil sectors
  ctx.fillStyle = bg;
  for (let i = 0; i < 3; i++) {
    const start = (i * 120 - 30) * (Math.PI / 180);
    const end = start + (60 * Math.PI) / 180;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, r * 0.8, start, end);
    ctx.closePath();
    ctx.fill();
  }

  // Center ring + dot
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.28, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.17, 0, Math.PI * 2);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.restore();
}

export interface RenderFrameParams {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  camera: CameraState;
  project: DesignProject;
  scene: CompiledScene;
  detectorReadings: DetectorReading[];
  heatmapCache: HeatmapCache | null;
  selectedId: string | null;
  hoveredId: string | null;
  activeTool: ToolId;
  cursorScreen: Point | null;
  cursorWorld: Point | null;
  snapResult: SnapResult | null;
  draftStart: Point | null;
  draftCurrent: Point | null;
  measureStart: Point | null;
  measureEnd: Point | null;
  timeSec: number;
  activeMaterialId: keyof typeof MATERIALS;
  activeThicknessCm: number;
  activeBlockShape: 'rect' | 'circle';
  activeOpeningType: 'door' | 'window';
  scissorMode?: 'split' | 'gap' | 'line';
  scissorGapM?: number;
  scissorStart?: Point | null;
  scissorEnd?: Point | null;
}

export function renderCadViewport(p: RenderFrameParams): void {
  const { ctx, width, height, camera, project, scene } = p;
  const isLight = project.settings.theme === 'light';
  const bg = isLight ? '#f4f7fb' : '#0b0f16';

  ctx.save();
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  // 1. Heatmap layer (below grid lines for crisp AutoCAD precision)
  const showHeatmap = isLayerVisible(project.layers, 'heatmap');
  if (showHeatmap && p.heatmapCache && scene.sources.length > 0) {
    ctx.save();
    ctx.globalAlpha = project.settings.heatmapOpacity;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(p.heatmapCache.canvas, 0, 0, width, height);
    ctx.restore();
  }

  // 2. Drafting Grid & Origin Axes
  if (isLayerVisible(project.layers, 'grid')) {
    drawGrid(ctx, width, height, camera, project.settings.gridSpacingM, isLight);
  }

  // 3. Isodose Contour Lines
  if (isLayerVisible(project.layers, 'contours') && p.heatmapCache && scene.sources.length > 0) {
    ctx.save();
    ctx.drawImage(p.heatmapCache.contourCanvas, 0, 0, width, height);
    ctx.restore();
  }

  // 4. Ray Tracing overlay (cached static rays + lightweight animated photon pulses)
  if (isLayerVisible(project.layers, 'rays') && p.heatmapCache && scene.sources.length > 0) {
    drawRayTraces(ctx, p.heatmapCache, project, p.timeSec);
  }

  // 5. Collimated Source Beam Cones
  if (isLayerVisible(project.layers, 'sources')) {
    for (const s of scene.sources) {
      if (!s.collimated) continue;
      const sc = worldToScreen(s.x, s.y, camera, width, height);
      const coneLenPx = 12 * camera.pixelsPerMeter;
      const a0 = (-(s.beamAngleDeg + s.beamSpreadDeg * 0.5) * Math.PI) / 180;
      const a1 = (-(s.beamAngleDeg - s.beamSpreadDeg * 0.5) * Math.PI) / 180;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(sc.x, sc.y);
      ctx.arc(sc.x, sc.y, coneLenPx, a0, a1);
      ctx.closePath();
      ctx.fillStyle = isLight ? 'rgba(217, 119, 6, 0.08)' : 'rgba(245, 158, 11, 0.08)';
      ctx.fill();
      ctx.setLineDash([6, 5]);
      ctx.strokeStyle = isLight ? 'rgba(180, 83, 9, 0.6)' : 'rgba(251, 191, 36, 0.6)';
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(sc.x, sc.y);
      ctx.lineTo(sc.x + Math.cos(a0) * coneLenPx, sc.y + Math.sin(a0) * coneLenPx);
      ctx.moveTo(sc.x, sc.y);
      ctx.lineTo(sc.x + Math.cos(a1) * coneLenPx, sc.y + Math.sin(a1) * coneLenPx);
      ctx.stroke();
      ctx.restore();
    }
  }

  // 6. Walls
  if (isLayerVisible(project.layers, 'walls')) {
    for (const e of project.entities) {
      if (!e.visible || e.kind !== 'wall') continue;
      drawWallLike(ctx, e, width, height, camera, project, e.id === p.selectedId, e.id === p.hoveredId);
    }
  }

  // 7. Blocks
  if (isLayerVisible(project.layers, 'blocks')) {
    for (const e of project.entities) {
      if (!e.visible || e.kind !== 'block') continue;
      drawBlock(ctx, e, width, height, camera, project, e.id === p.selectedId, e.id === p.hoveredId);
    }
  }

  // 8. Openings (doors & lead glass windows)
  if (isLayerVisible(project.layers, 'openings')) {
    for (const e of project.entities) {
      if (!e.visible || e.kind !== 'opening') continue;
      drawOpening(ctx, e, width, height, camera, project, e.id === p.selectedId, e.id === p.hoveredId);
    }
  }

  // 9. Dimensions
  if (isLayerVisible(project.layers, 'dimensions')) {
    for (const e of project.entities) {
      if (!e.visible || e.kind !== 'dimension') continue;
      drawDimension(ctx, e, width, height, camera, project, e.id === p.selectedId, e.id === p.hoveredId);
    }
  }

  // 10. Room Labels
  if (isLayerVisible(project.layers, 'labels')) {
    for (const e of project.entities) {
      if (!e.visible || e.kind !== 'label') continue;
      drawLabel(ctx, e, width, height, camera, isLight, e.id === p.selectedId, e.id === p.hoveredId);
    }
  }

  // 11. Radiation Sources
  if (isLayerVisible(project.layers, 'sources')) {
    for (const s of scene.sources) {
      drawSource(ctx, s, width, height, camera, project, s.id === p.selectedId, s.id === p.hoveredId, p.timeSec);
    }
  }

  // 12. Survey Detectors
  if (isLayerVisible(project.layers, 'detectors')) {
    for (const r of p.detectorReadings) {
      drawDetector(ctx, r, width, height, camera, project, r.detector.id === p.selectedId, r.detector.id === p.hoveredId);
    }
  }

  // 13. Active draft rubber-band preview
  if (p.draftStart && p.draftCurrent) {
    drawDraftPreview(ctx, p);
  }

  // 14. Active Measure inspection line
  if (p.measureStart && p.measureEnd) {
    drawMeasureOverlay(ctx, p.measureStart, p.measureEnd, width, height, camera, project);
  }

  // 14b. Active Scissor / Erase preview (hover X/gap marker or dragged cut line)
  if (p.activeTool === 'scissor' || p.activeTool === 'erase') {
    drawScissorOverlay(ctx, p);
  }

  // 15. Selected entity grip handles
  if (p.selectedId) {
    const sel = project.entities.find((e) => e.id === p.selectedId);
    if (sel && sel.visible && !sel.locked) {
      drawGrips(ctx, sel, width, height, camera);
    }
  }

  // 16. OSNAP marker & AutoCAD Crosshair
  if (p.snapResult && p.snapResult.type !== 'none' && p.snapResult.type !== 'grid' && p.activeTool !== 'pan') {
    const sp = worldToScreen(p.snapResult.point.x, p.snapResult.point.y, camera, width, height);
    ctx.save();
    ctx.strokeStyle = '#22c55e';
    ctx.lineWidth = 2;
    if (p.snapResult.type === 'endpoint') {
      ctx.strokeRect(sp.x - 6, sp.y - 6, 12, 12);
    } else if (p.snapResult.type === 'midpoint') {
      ctx.beginPath();
      ctx.moveTo(sp.x, sp.y - 7);
      ctx.lineTo(sp.x + 7, sp.y + 6);
      ctx.lineTo(sp.x - 7, sp.y + 6);
      ctx.closePath();
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, 6, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  if (p.cursorScreen && p.activeTool !== 'pan') {
    ctx.save();
    const isDanger = p.activeTool === 'scissor' || p.activeTool === 'erase';
    ctx.strokeStyle = isDanger
      ? 'rgba(239,68,68,0.36)'
      : isLight
        ? 'rgba(15,23,42,0.22)'
        : 'rgba(226,232,240,0.20)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, Math.round(p.cursorScreen.y) + 0.5);
    ctx.lineTo(width, Math.round(p.cursorScreen.y) + 0.5);
    ctx.moveTo(Math.round(p.cursorScreen.x) + 0.5, 0);
    ctx.lineTo(Math.round(p.cursorScreen.x) + 0.5, height);
    ctx.stroke();

    // Small AutoCAD pickbox at cursor center
    ctx.strokeStyle = isDanger ? '#ef4444' : isLight ? '#0f172a' : '#e2e8f0';
    ctx.strokeRect(p.cursorScreen.x - 4, p.cursorScreen.y - 4, 8, 8);
    ctx.restore();
  }

  ctx.restore();
}

function drawGrid(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  camera: CameraState,
  spacingM: number,
  isLight: boolean
) {
  const step = Math.max(0.25, spacingM);
  const pxPerStep = step * camera.pixelsPerMeter;
  const drawMinor = pxPerStep >= 14;
  const majorStep = pxPerStep < 22 ? step * 4 : step * 2;

  const minX = camera.centerX - width * 0.5 / camera.pixelsPerMeter;
  const maxX = camera.centerX + width * 0.5 / camera.pixelsPerMeter;
  const minY = camera.centerY - height * 0.5 / camera.pixelsPerMeter;
  const maxY = camera.centerY + height * 0.5 / camera.pixelsPerMeter;

  ctx.save();
  if (drawMinor) {
    ctx.strokeStyle = isLight ? 'rgba(15,23,42,0.06)' : 'rgba(148,163,184,0.07)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    const startX = Math.floor(minX / step) * step;
    for (let x = startX; x <= maxX; x += step) {
      const sx = Math.round(width * 0.5 + (x - camera.centerX) * camera.pixelsPerMeter) + 0.5;
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, height);
    }
    const startY = Math.floor(minY / step) * step;
    for (let y = startY; y <= maxY; y += step) {
      const sy = Math.round(height * 0.5 - (y - camera.centerY) * camera.pixelsPerMeter) + 0.5;
      ctx.moveTo(0, sy);
      ctx.lineTo(width, sy);
    }
    ctx.stroke();
  }

  // Major lines
  ctx.strokeStyle = isLight ? 'rgba(15,23,42,0.12)' : 'rgba(148,163,184,0.14)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  const sMajorX = Math.floor(minX / majorStep) * majorStep;
  for (let x = sMajorX; x <= maxX; x += majorStep) {
    const sx = Math.round(width * 0.5 + (x - camera.centerX) * camera.pixelsPerMeter) + 0.5;
    ctx.moveTo(sx, 0);
    ctx.lineTo(sx, height);
  }
  const sMajorY = Math.floor(minY / majorStep) * majorStep;
  for (let y = sMajorY; y <= maxY; y += majorStep) {
    const sy = Math.round(height * 0.5 - (y - camera.centerY) * camera.pixelsPerMeter) + 0.5;
    ctx.moveTo(0, sy);
    ctx.lineTo(width, sy);
  }
  ctx.stroke();

  // Origin axes (AutoCAD X red, Y green muted)
  const origin = worldToScreen(0, 0, camera, width, height);
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = isLight ? 'rgba(220,38,38,0.45)' : 'rgba(248,113,113,0.4)';
  ctx.beginPath();
  ctx.moveTo(0, Math.round(origin.y) + 0.5);
  ctx.lineTo(width, Math.round(origin.y) + 0.5);
  ctx.stroke();

  ctx.strokeStyle = isLight ? 'rgba(22,163,74,0.45)' : 'rgba(74,222,128,0.4)';
  ctx.beginPath();
  ctx.moveTo(Math.round(origin.x) + 0.5, 0);
  ctx.lineTo(Math.round(origin.x) + 0.5, height);
  ctx.stroke();

  // Small coordinate tick labels along bottom & left edges
  ctx.fillStyle = isLight ? 'rgba(51,65,85,0.6)' : 'rgba(148,163,184,0.5)';
  ctx.font = '500 10px "Roboto Mono", monospace';
  for (let x = sMajorX; x <= maxX; x += majorStep) {
    const sx = width * 0.5 + (x - camera.centerX) * camera.pixelsPerMeter;
    if (sx > 36 && sx < width - 24) {
      ctx.fillText(`${Number(x.toFixed(1))}`, sx + 3, 14);
    }
  }
  for (let y = sMajorY; y <= maxY; y += majorStep) {
    const sy = height * 0.5 - (y - camera.centerY) * camera.pixelsPerMeter;
    if (sy > 26 && sy < height - 24) {
      ctx.fillText(`${Number(y.toFixed(1))}`, 6, sy - 3);
    }
  }
  ctx.restore();
}

function drawRayTraces(
  ctx: CanvasRenderingContext2D,
  cache: HeatmapCache,
  project: DesignProject,
  timeSec: number
) {
  ctx.save();
  ctx.drawImage(cache.rayCanvas, 0, 0);

  if (project.settings.animateRays && cache.pulseRays.length > 0) {
    const isLight = project.settings.theme === 'light';
    const steps = 20;
    for (let i = 0; i < cache.pulseRays.length; i++) {
      const ray = cache.pulseRays[i];
      if (ray.samples.length === 0) continue;
      const phase = (timeSec * 0.45 + ray.phaseOffset) % 1;
      const frac = 0.04 + phase * 0.72;
      const idx = Math.min(ray.samples.length - 1, Math.floor(frac * steps));
      const strength = ray.samples[idx];
      if (strength > 0.04) {
        const distPx = frac * ray.maxDistPx;
        const px = ray.originX + ray.cos * distPx;
        const py = ray.originY + ray.sin * distPx;
        ctx.beginPath();
        ctx.arc(px, py, 1.9, 0, Math.PI * 2);
        ctx.fillStyle = isLight
          ? `rgba(234, 88, 12, ${Math.min(0.8, strength * 0.85)})`
          : `rgba(253, 224, 71, ${Math.min(0.85, strength * 0.9)})`;
        ctx.fill();
      }
    }
  }
  ctx.restore();
}

function drawWallLike(
  ctx: CanvasRenderingContext2D,
  e: Extract<CadEntity, { kind: 'wall' }>,
  width: number,
  height: number,
  camera: CameraState,
  project: DesignProject,
  selected: boolean,
  hovered: boolean
) {
  const isLight = project.settings.theme === 'light';
  const mat = MATERIALS[e.materialId];
  const a = worldToScreen(e.x1, e.y1, camera, width, height);
  const b = worldToScreen(e.x2, e.y2, camera, width, height);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenPx = Math.hypot(dx, dy);
  if (lenPx < 1) return;
  const angle = Math.atan2(dy, dx);
  const thickPx = Math.max(6, (e.thicknessCm / 100) * camera.pixelsPerMeter);

  ctx.save();
  ctx.translate(a.x, a.y);
  ctx.rotate(angle);

  ctx.fillStyle = e.color || (isLight ? mat.fillLight : mat.fillDark);
  ctx.fillRect(0, -thickPx * 0.5, lenPx, thickPx);

  if (project.settings.showHatchPatterns && thickPx >= 6) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, -thickPx * 0.5, lenPx, thickPx);
    ctx.clip();
    drawHatchPattern(
      ctx,
      lenPx,
      thickPx,
      mat.hatch,
      isLight ? 'rgba(15,23,42,0.22)' : 'rgba(226,232,240,0.20)'
    );
    ctx.restore();
  }

  ctx.lineWidth = selected ? 2.4 : hovered ? 1.8 : 1.3;
  ctx.strokeStyle = selected
    ? '#0ea5e9'
    : hovered
      ? '#38bdf8'
      : isLight
        ? mat.strokeLight
        : mat.strokeDark;
  ctx.strokeRect(0, -thickPx * 0.5, lenPx, thickPx);
  ctx.restore();

  if (project.settings.showLabelsOnEntities && lenPx > 50) {
    const mx = (a.x + b.x) * 0.5;
    const my = (a.y + b.y) * 0.5;
    const nx = -dy / lenPx;
    const ny = dx / lenPx;
    const offset = thickPx * 0.5 + 11;
    let rot = angle;
    if (rot > Math.PI * 0.5 || rot < -Math.PI * 0.5) rot += Math.PI;
    ctx.save();
    ctx.translate(mx + nx * offset, my + ny * offset);
    ctx.rotate(rot);
    ctx.font = '500 10px "Roboto Condensed", "Arial Narrow", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const fullLabel = `${e.name} · ${e.thicknessCm}cm ${mat.symbol}`;
    const compactLabel = `${e.thicknessCm}cm ${mat.symbol}`;
    const useFull = selected || hovered || ctx.measureText(fullLabel).width <= lenPx - 8;
    const label = useFull ? fullLabel : compactLabel;
    const tw = ctx.measureText(label).width;
    ctx.fillStyle = isLight ? 'rgba(255,255,255,0.88)' : 'rgba(11,15,22,0.84)';
    ctx.fillRect(-tw * 0.5 - 3, -7, tw + 6, 14);
    ctx.fillStyle = selected ? '#0ea5e9' : isLight ? '#0f172a' : '#dbe5f0';
    ctx.fillText(label, 0, 0);
    ctx.restore();
  }
}

function drawOpening(
  ctx: CanvasRenderingContext2D,
  e: Extract<CadEntity, { kind: 'opening' }>,
  width: number,
  height: number,
  camera: CameraState,
  project: DesignProject,
  selected: boolean,
  hovered: boolean
) {
  const isLight = project.settings.theme === 'light';
  const mat = MATERIALS[e.materialId];
  const a = worldToScreen(e.x1, e.y1, camera, width, height);
  const b = worldToScreen(e.x2, e.y2, camera, width, height);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenPx = Math.hypot(dx, dy);
  if (lenPx < 1) return;
  const angle = Math.atan2(dy, dx);
  const thickPx = Math.max(8, (e.thicknessCm / 100) * camera.pixelsPerMeter);

  ctx.save();
  ctx.translate(a.x, a.y);
  ctx.rotate(angle);

  // Clear cut slot behind host wall so opening visually reads as an embedded element
  ctx.fillStyle = isLight ? '#e0f2fe' : '#0f2838';
  ctx.fillRect(0, -thickPx * 0.5 - 2, lenPx, thickPx + 4);

  if (e.openingType === 'window') {
    ctx.fillStyle = isLight ? mat.fillLight : mat.fillDark;
    ctx.fillRect(0, -thickPx * 0.5, lenPx, thickPx);
    // Double glazing center line
    ctx.strokeStyle = selected ? '#0ea5e9' : '#38bdf8';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(0, -1.5);
    ctx.lineTo(lenPx, -1.5);
    ctx.moveTo(0, 1.5);
    ctx.lineTo(lenPx, 1.5);
    ctx.stroke();
  } else {
    // Shielded door leaf + architectural swing arc
    ctx.fillStyle = isLight ? mat.fillLight : '#334155';
    ctx.fillRect(0, -thickPx * 0.5, lenPx, thickPx);
    ctx.strokeStyle = selected ? '#0ea5e9' : '#38bdf8';
    ctx.lineWidth = 1.2;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.arc(0, 0, Math.min(lenPx, 52), 0, Math.PI * 0.5);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  ctx.strokeStyle = selected ? '#0ea5e9' : hovered ? '#7dd3fc' : '#38bdf8';
  ctx.lineWidth = selected ? 2.4 : 1.5;
  ctx.strokeRect(0, -thickPx * 0.5, lenPx, thickPx);
  ctx.restore();

  if (project.settings.showLabelsOnEntities) {
    const mx = (a.x + b.x) * 0.5;
    const my = (a.y + b.y) * 0.5 - thickPx * 0.5 - 12;
    ctx.save();
    ctx.font = '500 10px "Roboto Condensed", "Arial Narrow", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const text = `${e.name} (${e.thicknessCm}cm)`;
    const tw = ctx.measureText(text).width;
    ctx.fillStyle = isLight ? 'rgba(255,255,255,0.9)' : 'rgba(11,15,22,0.85)';
    ctx.fillRect(mx - tw * 0.5 - 3, my - 7, tw + 6, 14);
    ctx.fillStyle = isLight ? '#0369a1' : '#7dd3fc';
    ctx.fillText(text, mx, my);
    ctx.restore();
  }
}

function drawBlock(
  ctx: CanvasRenderingContext2D,
  e: Extract<CadEntity, { kind: 'block' }>,
  width: number,
  height: number,
  camera: CameraState,
  project: DesignProject,
  selected: boolean,
  hovered: boolean
) {
  const isLight = project.settings.theme === 'light';
  const mat = MATERIALS[e.materialId];
  const sc = worldToScreen(e.x, e.y, camera, width, height);
  const wPx = Math.max(8, e.width * camera.pixelsPerMeter);
  const hPx = Math.max(8, e.height * camera.pixelsPerMeter);

  ctx.save();
  ctx.translate(sc.x, sc.y);
  ctx.rotate((-e.rotationDeg * Math.PI) / 180);

  if (e.shape === 'circle') {
    ctx.beginPath();
    ctx.arc(0, 0, wPx * 0.5, 0, Math.PI * 2);
    ctx.fillStyle = e.color || (isLight ? mat.fillLight : mat.fillDark);
    ctx.fill();
    ctx.lineWidth = selected ? 2.4 : hovered ? 1.8 : 1.4;
    ctx.strokeStyle = selected ? '#0ea5e9' : hovered ? '#38bdf8' : isLight ? mat.strokeLight : mat.strokeDark;
    ctx.stroke();
  } else {
    ctx.fillStyle = e.color || (isLight ? mat.fillLight : mat.fillDark);
    ctx.fillRect(-wPx * 0.5, -hPx * 0.5, wPx, hPx);
    if (project.settings.showHatchPatterns) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(-wPx * 0.5, -hPx * 0.5, wPx, hPx);
      ctx.clip();
      ctx.translate(-wPx * 0.5, 0);
      drawHatchPattern(
        ctx,
        wPx,
        hPx,
        mat.hatch,
        isLight ? 'rgba(15,23,42,0.2)' : 'rgba(226,232,240,0.2)'
      );
      ctx.restore();
    }
    ctx.lineWidth = selected ? 2.4 : hovered ? 1.8 : 1.4;
    ctx.strokeStyle = selected ? '#0ea5e9' : hovered ? '#38bdf8' : isLight ? mat.strokeLight : mat.strokeDark;
    ctx.strokeRect(-wPx * 0.5, -hPx * 0.5, wPx, hPx);
  }
  ctx.restore();

  if (project.settings.showLabelsOnEntities) {
    ctx.save();
    ctx.font = '500 10px "Roboto Condensed", "Arial Narrow", sans-serif';
    ctx.textAlign = 'center';
    const label = `${e.name} (${mat.symbol})`;
    const tw = ctx.measureText(label).width;
    const ly = sc.y + hPx * 0.5 + 13;
    ctx.fillStyle = isLight ? 'rgba(255,255,255,0.86)' : 'rgba(11,15,22,0.82)';
    ctx.fillRect(sc.x - tw * 0.5 - 3, ly - 7, tw + 6, 14);
    ctx.fillStyle = selected ? '#0ea5e9' : isLight ? '#0f172a' : '#e2e8f0';
    ctx.fillText(label, sc.x, ly + 3);
    ctx.restore();
  }
}

function drawSource(
  ctx: CanvasRenderingContext2D,
  s: Extract<CadEntity, { kind: 'source' }>,
  width: number,
  height: number,
  camera: CameraState,
  project: DesignProject,
  selected: boolean,
  hovered: boolean,
  timeSec: number
) {
  const isLight = project.settings.theme === 'light';
  const sc = worldToScreen(s.x, s.y, camera, width, height);
  const pulse = 1 + Math.sin(timeSec * 3.2) * 0.08;

  ctx.save();
  // Subtle selection / hover ring
  if (selected || hovered) {
    ctx.beginPath();
    ctx.arc(sc.x, sc.y, 20, 0, Math.PI * 2);
    ctx.strokeStyle = selected ? '#0ea5e9' : '#fbbf24';
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 3]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Outer calibrated halo
  ctx.beginPath();
  ctx.arc(sc.x, sc.y, 16 * pulse, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(245, 158, 11, 0.20)';
  ctx.fill();

  drawTrefoil(ctx, sc.x, sc.y, 12, '#f59e0b', '#0f172a');

  // Direction arrow if collimated
  if (s.collimated) {
    const rad = (-s.beamAngleDeg * Math.PI) / 180;
    const ax = sc.x + Math.cos(rad) * 26;
    const ay = sc.y + Math.sin(rad) * 26;
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(sc.x + Math.cos(rad) * 14, sc.y + Math.sin(rad) * 14);
    ctx.lineTo(ax, ay);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(ax, ay, 3.2, 0, Math.PI * 2);
    ctx.fillStyle = '#fbbf24';
    ctx.fill();
  }

  if (project.settings.showLabelsOnEntities) {
    const preset = ENERGY_PRESETS[s.energyKey];
    const unitLabel = displayDoseUnit(project.settings.doseUnit);
    const text = `${s.name}`;
    const sub = `${preset.shortLabel} · ${formatDoseValueOnly(s.doseRateAt1mUSvH, project.settings.doseUnit)} ${unitLabel} @1m`;
    ctx.font = '600 10.5px "Roboto Condensed", "Arial Narrow", sans-serif';
    const w1 = ctx.measureText(text).width;
    ctx.font = '500 9.5px "Roboto Mono", monospace';
    const w2 = ctx.measureText(sub).width;
    const boxW = Math.max(w1, w2) + 10;
    const bx = sc.x - boxW * 0.5;
    const by = sc.y - 46;
    ctx.fillStyle = isLight ? 'rgba(255,255,255,0.92)' : 'rgba(15,20,28,0.88)';
    ctx.fillRect(bx, by, boxW, 28);
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 1;
    ctx.strokeRect(bx, by, boxW, 28);
    ctx.fillStyle = isLight ? '#0f172a' : '#fef3c7';
    ctx.font = '600 10.5px "Roboto Condensed", "Arial Narrow", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(text, sc.x, by + 11);
    ctx.fillStyle = isLight ? '#b45309' : '#fbbf24';
    ctx.font = '500 9.5px "Roboto Mono", monospace';
    ctx.fillText(sub, sc.x, by + 23);
  }
  ctx.restore();
}

function drawDetector(
  ctx: CanvasRenderingContext2D,
  reading: DetectorReading,
  width: number,
  height: number,
  camera: CameraState,
  project: DesignProject,
  selected: boolean,
  hovered: boolean
) {
  const { detector: d, doseUSvH, status } = reading;
  const isLight = project.settings.theme === 'light';
  const sc = worldToScreen(d.x, d.y, camera, width, height);
  const color = status === 'exceed' ? '#ef4444' : status === 'warning' ? '#f59e0b' : '#22c55e';
  const statusGlyph = status === 'exceed' ? '✕' : status === 'warning' ? '!' : '✓';

  ctx.save();
  if (selected || hovered) {
    ctx.beginPath();
    ctx.arc(sc.x, sc.y, 16, 0, Math.PI * 2);
    ctx.strokeStyle = '#0ea5e9';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  // Diamond survey probe glyph
  ctx.translate(sc.x, sc.y);
  ctx.beginPath();
  ctx.moveTo(0, -10);
  ctx.lineTo(10, 0);
  ctx.lineTo(0, 10);
  ctx.lineTo(-10, 0);
  ctx.closePath();
  ctx.fillStyle = isLight ? '#ffffff' : '#0f172a';
  ctx.fill();
  ctx.lineWidth = 2.2;
  ctx.strokeStyle = color;
  ctx.stroke();

  ctx.fillStyle = color;
  ctx.font = '700 10px "Roboto Condensed", "Arial Narrow", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(statusGlyph, 0, 0.5);
  ctx.restore();

  // Readout callout next to detector (auto-flip left if close to right canvas edge)
  const unitLabel = displayDoseUnit(project.settings.doseUnit);
  const line1 = `${d.name}`;
  const line2 = `${formatDoseValueOnly(doseUSvH, project.settings.doseUnit)} ${unitLabel} (${status === 'exceed' ? 'EXCEED' : status === 'warning' ? 'NEAR' : 'PASS'})`;
  ctx.save();
  ctx.font = '600 10px "Roboto Condensed", "Arial Narrow", sans-serif';
  const w1 = ctx.measureText(line1).width;
  ctx.font = '600 9.5px "Roboto Mono", monospace';
  const w2 = ctx.measureText(line2).width;
  const bw = Math.max(w1, w2) + 10;
  let bx = sc.x + 14;
  if (bx + bw > width - 10) {
    bx = sc.x - 14 - bw;
  }
  bx = Math.max(10, Math.min(width - bw - 10, bx));
  const by = Math.max(10, Math.min(height - 38, sc.y - 14));

  ctx.fillStyle = isLight ? 'rgba(255,255,255,0.92)' : 'rgba(13,18,26,0.9)';
  ctx.fillRect(bx, by, bw, 28);
  ctx.strokeStyle = selected ? '#0ea5e9' : color;
  ctx.lineWidth = selected ? 1.8 : 1;
  ctx.strokeRect(bx, by, bw, 28);

  ctx.textAlign = 'left';
  ctx.fillStyle = isLight ? '#0f172a' : '#f1f5f9';
  ctx.font = '600 10px "Roboto Condensed", "Arial Narrow", sans-serif';
  ctx.fillText(line1, bx + 5, by + 11);
  ctx.fillStyle = color;
  ctx.font = '600 9.5px "Roboto Mono", monospace';
  ctx.fillText(line2, bx + 5, by + 23);
  ctx.restore();
}

function drawDimension(
  ctx: CanvasRenderingContext2D,
  e: Extract<CadEntity, { kind: 'dimension' }>,
  width: number,
  height: number,
  camera: CameraState,
  project: DesignProject,
  selected: boolean,
  hovered: boolean
) {
  const isLight = project.settings.theme === 'light';
  const dx = e.x2 - e.x1;
  const dy = e.y2 - e.y1;
  const lenM = Math.hypot(dx, dy);
  if (lenM < 1e-4) return;
  const nx = -dy / lenM;
  const ny = dx / lenM;

  const p1 = worldToScreen(e.x1, e.y1, camera, width, height);
  const p2 = worldToScreen(e.x2, e.y2, camera, width, height);
  const d1 = worldToScreen(e.x1 + nx * e.offsetM, e.y1 + ny * e.offsetM, camera, width, height);
  const d2 = worldToScreen(e.x2 + nx * e.offsetM, e.y2 + ny * e.offsetM, camera, width, height);

  const color = selected ? '#0ea5e9' : hovered ? '#38bdf8' : isLight ? '#334155' : '#94a3b8';

  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = selected ? 1.6 : 1;
  // Extension lines
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.moveTo(p1.x, p1.y);
  ctx.lineTo(d1.x, d1.y);
  ctx.moveTo(p2.x, p2.y);
  ctx.lineTo(d2.x, d2.y);
  ctx.stroke();
  ctx.setLineDash([]);

  // Main dimension line
  ctx.beginPath();
  ctx.moveTo(d1.x, d1.y);
  ctx.lineTo(d2.x, d2.y);
  ctx.stroke();

  // Architectural 45° tick marks
  const tick = 5;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(d1.x - tick, d1.y + tick);
  ctx.lineTo(d1.x + tick, d1.y - tick);
  ctx.moveTo(d2.x - tick, d2.y + tick);
  ctx.lineTo(d2.x + tick, d2.y - tick);
  ctx.stroke();

  // Text measurement
  const mx = (d1.x + d2.x) * 0.5;
  const my = (d1.y + d2.y) * 0.5;
  const label = formatLength(lenM, project.settings.lengthUnit);
  ctx.font = '600 10.5px "Roboto Mono", monospace';
  const tw = ctx.measureText(label).width;
  ctx.fillStyle = isLight ? 'rgba(244,247,251,0.9)' : 'rgba(11,15,22,0.88)';
  ctx.fillRect(mx - tw * 0.5 - 4, my - 8, tw + 8, 16);
  ctx.fillStyle = selected ? '#0ea5e9' : isLight ? '#0f172a' : '#e2e8f0';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, mx, my);
  ctx.restore();
}

function drawLabel(
  ctx: CanvasRenderingContext2D,
  e: Extract<CadEntity, { kind: 'label' }>,
  width: number,
  height: number,
  camera: CameraState,
  isLight: boolean,
  selected: boolean,
  hovered: boolean
) {
  const sc = worldToScreen(e.x, e.y, camera, width, height);
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `600 ${e.fontSizePx}px "Roboto Condensed", "Arial Narrow", sans-serif`;
  const w1 = ctx.measureText(e.text).width;
  ctx.font = '500 10px "Roboto Mono", monospace';
  const w2 = e.subtext ? ctx.measureText(e.subtext).width : 0;
  const bw = Math.max(w1, w2) + 12;
  const bh = e.subtext ? e.fontSizePx + 20 : e.fontSizePx + 10;

  if (selected || hovered) {
    ctx.strokeStyle = '#0ea5e9';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 3]);
    ctx.strokeRect(sc.x - bw * 0.5, sc.y - bh * 0.5, bw, bh);
    ctx.setLineDash([]);
  }

  ctx.fillStyle = isLight ? 'rgba(255,255,255,0.75)' : 'rgba(11,15,22,0.68)';
  ctx.fillRect(sc.x - bw * 0.5, sc.y - bh * 0.5, bw, bh);

  ctx.fillStyle = e.color || (isLight ? '#0f172a' : '#f1f5f9');
  ctx.font = `600 ${e.fontSizePx}px "Roboto Condensed", "Arial Narrow", sans-serif`;
  ctx.fillText(e.text, sc.x, e.subtext ? sc.y - 6 : sc.y);
  if (e.subtext) {
    ctx.fillStyle = isLight ? '#475569' : '#94a3b8';
    ctx.font = '500 10px "Roboto Mono", monospace';
    ctx.fillText(e.subtext, sc.x, sc.y + 9);
  }
  ctx.restore();
}

function drawDraftPreview(ctx: CanvasRenderingContext2D, p: RenderFrameParams) {
  const { draftStart, draftCurrent, camera, width, height, activeTool, project } = p;
  if (!draftStart || !draftCurrent) return;
  const a = worldToScreen(draftStart.x, draftStart.y, camera, width, height);
  const b = worldToScreen(draftCurrent.x, draftCurrent.y, camera, width, height);
  const lenM = Math.hypot(draftCurrent.x - draftStart.x, draftCurrent.y - draftStart.y);

  ctx.save();
  ctx.strokeStyle = '#0ea5e9';
  ctx.fillStyle = 'rgba(14,165,233,0.16)';
  ctx.lineWidth = 2;

  if (activeTool === 'wall' || activeTool === 'opening') {
    const thickPx = Math.max(6, (p.activeThicknessCm / 100) * camera.pixelsPerMeter);
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    const lenPx = Math.hypot(b.x - a.x, b.y - a.y);
    ctx.save();
    ctx.translate(a.x, a.y);
    ctx.rotate(angle);
    ctx.fillRect(0, -thickPx * 0.5, lenPx, thickPx);
    ctx.strokeRect(0, -thickPx * 0.5, lenPx, thickPx);
    ctx.restore();
  } else if (activeTool === 'block') {
    if (p.activeBlockShape === 'circle') {
      const r = Math.hypot(b.x - a.x, b.y - a.y);
      ctx.beginPath();
      ctx.arc(a.x, a.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.fillRect(
        Math.min(a.x, b.x),
        Math.min(a.y, b.y),
        Math.abs(b.x - a.x),
        Math.abs(b.y - a.y)
      );
      ctx.strokeRect(
        Math.min(a.x, b.x),
        Math.min(a.y, b.y),
        Math.abs(b.x - a.x),
        Math.abs(b.y - a.y)
      );
    }
  } else {
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Live rubber-band length readout
  const mx = (a.x + b.x) * 0.5;
  const my = (a.y + b.y) * 0.5 - 16;
  const label = formatLength(lenM, project.settings.lengthUnit);
  ctx.font = '600 11px "Roboto Mono", monospace';
  const tw = ctx.measureText(label).width;
  ctx.fillStyle = 'rgba(11,15,22,0.9)';
  ctx.fillRect(mx - tw * 0.5 - 5, my - 9, tw + 10, 18);
  ctx.strokeStyle = '#0ea5e9';
  ctx.lineWidth = 1;
  ctx.strokeRect(mx - tw * 0.5 - 5, my - 9, tw + 10, 18);
  ctx.fillStyle = '#38bdf8';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, mx, my);
  ctx.restore();
}

function drawMeasureOverlay(
  ctx: CanvasRenderingContext2D,
  start: Point,
  end: Point,
  width: number,
  height: number,
  camera: CameraState,
  project: DesignProject
) {
  const a = worldToScreen(start.x, start.y, camera, width, height);
  const b = worldToScreen(end.x, end.y, camera, width, height);
  const distM = Math.hypot(end.x - start.x, end.y - start.y);

  ctx.save();
  ctx.strokeStyle = '#22d3ee';
  ctx.lineWidth = 1.8;
  ctx.setLineDash([6, 4]);
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = '#22d3ee';
  ctx.beginPath();
  ctx.arc(a.x, a.y, 4, 0, Math.PI * 2);
  ctx.arc(b.x, b.y, 4, 0, Math.PI * 2);
  ctx.fill();

  const label = `Δ ${formatLength(distM, project.settings.lengthUnit)}`;
  const mx = (a.x + b.x) * 0.5;
  const my = (a.y + b.y) * 0.5 - 14;
  ctx.font = '600 11px "Roboto Mono", monospace';
  const tw = ctx.measureText(label).width;
  ctx.fillStyle = 'rgba(11,15,22,0.92)';
  ctx.fillRect(mx - tw * 0.5 - 5, my - 9, tw + 10, 18);
  ctx.strokeStyle = '#22d3ee';
  ctx.lineWidth = 1;
  ctx.strokeRect(mx - tw * 0.5 - 5, my - 9, tw + 10, 18);
  ctx.fillStyle = '#67e8f9';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, mx, my);
  ctx.restore();
}

function drawScissorOverlay(ctx: CanvasRenderingContext2D, p: RenderFrameParams) {
  const { width, height, camera, project, hoveredId, cursorWorld, scissorMode, scissorGapM, scissorStart, scissorEnd } = p;
  ctx.save();

  // Dragged cut-line mode with exact intersection dots
  if (scissorStart && scissorEnd) {
    const a = worldToScreen(scissorStart.x, scissorStart.y, camera, width, height);
    const b = worldToScreen(scissorEnd.x, scissorEnd.y, camera, width, height);
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 2;
    ctx.setLineDash([7, 4]);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.setLineDash([]);

    for (const e of project.entities) {
      if (!e.visible || e.locked) continue;
      if (e.kind === 'wall' || e.kind === 'opening' || e.kind === 'dimension') {
        const t = segmentIntersectionT(e.x1, e.y1, e.x2, e.y2, scissorStart.x, scissorStart.y, scissorEnd.x, scissorEnd.y);
        if (t !== null) {
          const hx = e.x1 + (e.x2 - e.x1) * t;
          const hy = e.y1 + (e.y2 - e.y1) * t;
          const sp = worldToScreen(hx, hy, camera, width, height);
          ctx.fillStyle = '#ef4444';
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(sp.x, sp.y, 5.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }
    }
    ctx.restore();
    return;
  }

  // Hover preview for erase / split / gap modes
  if (p.activeTool === 'erase' && hoveredId && cursorWorld) {
    const target = project.entities.find((e) => e.id === hoveredId);
    if (target && !target.locked) {
      if (target.kind === 'wall' || target.kind === 'opening' || target.kind === 'dimension') {
        const pA = worldToScreen(target.x1, target.y1, camera, width, height);
        const pB = worldToScreen(target.x2, target.y2, camera, width, height);
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = Math.max(6, ((target.kind === 'dimension' ? 8 : target.thicknessCm) / 100) * camera.pixelsPerMeter + 6);
        ctx.globalAlpha = 0.45;
        ctx.beginPath();
        ctx.moveTo(pA.x, pA.y);
        ctx.lineTo(pB.x, pB.y);
        ctx.stroke();
        ctx.globalAlpha = 1;
        const mx = (pA.x + pB.x) * 0.5;
        const my = (pA.y + pB.y) * 0.5;
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(mx - 9, my - 9);
        ctx.lineTo(mx + 9, my + 9);
        ctx.moveTo(mx + 9, my - 9);
        ctx.lineTo(mx - 9, my + 9);
        ctx.stroke();
      } else {
        const sp = worldToScreen(target.x, target.y, camera, width, height);
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 17, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(sp.x - 9, sp.y - 9);
        ctx.lineTo(sp.x + 9, sp.y + 9);
        ctx.moveTo(sp.x + 9, sp.y - 9);
        ctx.lineTo(sp.x - 9, sp.y + 9);
        ctx.stroke();
      }
    }
    ctx.restore();
    return;
  }

  if (hoveredId && cursorWorld && (scissorMode === 'split' || scissorMode === 'gap')) {
    const target = project.entities.find((e) => e.id === hoveredId);
    if (target && !target.locked) {
      if (target.kind === 'wall' || target.kind === 'opening' || target.kind === 'dimension') {
        const dx = target.x2 - target.x1;
        const dy = target.y2 - target.y1;
        const len = Math.hypot(dx, dy);
        const proj = projectPointOntoSegment(cursorWorld.x, cursorWorld.y, target.x1, target.y1, target.x2, target.y2);
        if (scissorMode === 'gap' && len > 0.1) {
          const half = Math.max(0.05, (scissorGapM ?? 1.2) * 0.5);
          const dCenter = proj.t * len;
          const s0 = Math.max(0, dCenter - half);
          const s1 = Math.min(len, dCenter + half);
          const ux = dx / len;
          const uy = dy / len;
          const pA = worldToScreen(target.x1 + ux * s0, target.y1 + uy * s0, camera, width, height);
          const pB = worldToScreen(target.x1 + ux * s1, target.y1 + uy * s1, camera, width, height);
          ctx.strokeStyle = '#ef4444';
          ctx.lineWidth = Math.max(8, ((target.kind === 'dimension' ? 12 : target.thicknessCm) / 100) * camera.pixelsPerMeter + 6);
          ctx.globalAlpha = 0.45;
          ctx.beginPath();
          ctx.moveTo(pA.x, pA.y);
          ctx.lineTo(pB.x, pB.y);
          ctx.stroke();
          ctx.globalAlpha = 1;
          ctx.lineWidth = 2;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.moveTo(pA.x, pA.y);
          ctx.lineTo(pB.x, pB.y);
          ctx.stroke();
          ctx.setLineDash([]);
        } else {
          const sp = worldToScreen(proj.point.x, proj.point.y, camera, width, height);
          ctx.strokeStyle = '#ef4444';
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          ctx.moveTo(sp.x - 7, sp.y - 7);
          ctx.lineTo(sp.x + 7, sp.y + 7);
          ctx.moveTo(sp.x + 7, sp.y - 7);
          ctx.lineTo(sp.x - 7, sp.y + 7);
          ctx.stroke();
        }
      } else {
        const sp = worldToScreen(target.x, target.y, camera, width, height);
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 16, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(sp.x - 8, sp.y - 8);
        ctx.lineTo(sp.x + 8, sp.y + 8);
        ctx.moveTo(sp.x + 8, sp.y - 8);
        ctx.lineTo(sp.x - 8, sp.y + 8);
        ctx.stroke();
      }
    }
  }
  ctx.restore();
}

function drawGrips(
  ctx: CanvasRenderingContext2D,
  entity: CadEntity,
  width: number,
  height: number,
  camera: CameraState
) {
  ctx.save();
  const drawGrip = (wx: number, wy: number) => {
    const s = worldToScreen(wx, wy, camera, width, height);
    ctx.fillStyle = '#0ea5e9';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.fillRect(s.x - 4.5, s.y - 4.5, 9, 9);
    ctx.strokeRect(s.x - 4.5, s.y - 4.5, 9, 9);
  };

  if (entity.kind === 'wall' || entity.kind === 'opening' || entity.kind === 'dimension') {
    drawGrip(entity.x1, entity.y1);
    drawGrip(entity.x2, entity.y2);
  } else {
    drawGrip(entity.x, entity.y);
  }
  ctx.restore();
}

export function getEntityHandleAt(
  wx: number,
  wy: number,
  entity: CadEntity,
  toleranceM: number
): 'p1' | 'p2' | 'move' | null {
  if (entity.locked) return null;
  if (entity.kind === 'wall' || entity.kind === 'opening' || entity.kind === 'dimension') {
    if (Math.hypot(wx - entity.x1, wy - entity.y1) <= toleranceM * 1.4) return 'p1';
    if (Math.hypot(wx - entity.x2, wy - entity.y2) <= toleranceM * 1.4) return 'p2';
    const d = distToSegment(wx, wy, entity.x1, entity.y1, entity.x2, entity.y2);
    const half = entity.kind === 'dimension' ? 0.25 : Math.max(entity.thicknessCm / 200, toleranceM);
    if (d <= half + toleranceM * 0.5) return 'move';
    return null;
  }
  if (Math.hypot(wx - entity.x, wy - entity.y) <= Math.max(toleranceM * 1.8, 0.35)) {
    return 'move';
  }
  return null;
}
