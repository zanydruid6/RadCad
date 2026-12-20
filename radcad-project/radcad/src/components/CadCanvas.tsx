import { useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import {
  applyOrtho,
  createId,
  hitTestEntities,
  screenToWorld,
  snapPoint,
  SnapResult,
  translateEntity,
} from '../cad/geometry';
import { MATERIALS } from '../cad/materials';
import {
  CompiledScene,
  evaluateDoseAtPoint,
  formatDose,
  formatLength,
  sampleDoseProfile,
  traceSourceToPoint,
} from '../cad/physics';
import {
  createHeatmapCache,
  getEntityHandleAt,
  HeatmapCache,
  renderCadViewport,
} from '../cad/renderer';
import {
  CadEntity,
  CameraState,
  DesignProject,
  DetectorReading,
  MaterialId,
  Point,
  ToolId,
} from '../cad/types';

interface CadCanvasProps {
  project: DesignProject;
  scene: CompiledScene;
  detectorReadings: DetectorReading[];
  camera: CameraState;
  onChangeCamera: (cam: CameraState) => void;
  selectedId: string | null;
  onSelectId: (id: string | null) => void;
  activeTool: ToolId;
  activeMaterialId: MaterialId;
  activeThicknessCm: number;
  activeBlockShape: 'rect' | 'circle';
  activeOpeningType: 'door' | 'window';
  onAddEntity: (entity: CadEntity) => void;
  onUpdateEntityLive: (id: string, patch: Partial<CadEntity>) => void;
  onCommitHistory: () => void;
  onCursorInfo: (world: Point | null, doseUSvH: number | null) => void;
  onStatusMessage: (msg: string) => void;
  exportCanvasRef: React.MutableRefObject<HTMLCanvasElement | null>;
  onResizeViewport: (w: number, h: number) => void;
  scissorMode: 'split' | 'gap' | 'line';
  scissorGapM: number;
  onScissorClick: (entityId: string, world: Point) => void;
  onScissorLine: (start: Point, end: Point) => void;
  onEraseEntity: (entityId: string) => void;
}

type DragState =
  | { mode: 'pan'; startScreen: Point; startCam: CameraState }
  | {
      mode: 'entity';
      entityId: string;
      handle: 'p1' | 'p2' | 'move';
      startWorld: Point;
      orig: CadEntity;
      moved: boolean;
    };

export function CadCanvas({
  project,
  scene,
  detectorReadings,
  camera,
  onChangeCamera,
  selectedId,
  onSelectId,
  activeTool,
  activeMaterialId,
  activeThicknessCm,
  activeBlockShape,
  activeOpeningType,
  onAddEntity,
  onUpdateEntityLive,
  onCommitHistory,
  onCursorInfo,
  onStatusMessage,
  exportCanvasRef,
  onResizeViewport,
  scissorMode,
  scissorGapM,
  onScissorClick,
  onScissorLine,
  onEraseEntity,
}: CadCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 960, height: 600 });
  const [cursorScreen, setCursorScreen] = useState<Point | null>(null);
  const [cursorWorld, setCursorWorld] = useState<Point | null>(null);
  const [snapResult, setSnapResult] = useState<SnapResult | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [draftStart, setDraftStart] = useState<Point | null>(null);
  const [draftCurrent, setDraftCurrent] = useState<Point | null>(null);
  const [lengthBuffer, setLengthBuffer] = useState<string>('');
  const [measureStart, setMeasureStart] = useState<Point | null>(null);
  const [measureEnd, setMeasureEnd] = useState<Point | null>(null);
  const [measureLocked, setMeasureLocked] = useState(false);
  const [scissorStart, setScissorStart] = useState<Point | null>(null);
  const [scissorEnd, setScissorEnd] = useState<Point | null>(null);

  const dragRef = useRef<DragState | null>(null);
  const heatmapRef = useRef<HeatmapCache | null>(null);
  const timeRef = useRef(0);
  const stateRef = useRef({
    project,
    scene,
    detectorReadings,
    camera,
    selectedId,
    hoveredId,
    activeTool,
    cursorScreen,
    cursorWorld,
    snapResult,
    draftStart,
    draftCurrent,
    measureStart,
    measureEnd,
    scissorMode,
    scissorGapM,
    scissorStart,
    scissorEnd,
    activeMaterialId,
    activeThicknessCm,
    activeBlockShape,
    activeOpeningType,
    size,
  });

  stateRef.current = {
    project,
    scene,
    detectorReadings,
    camera,
    selectedId,
    hoveredId,
    activeTool,
    cursorScreen,
    cursorWorld,
    snapResult,
    draftStart,
    draftCurrent,
    measureStart,
    measureEnd,
    scissorMode,
    scissorGapM,
    scissorStart,
    scissorEnd,
    activeMaterialId,
    activeThicknessCm,
    activeBlockShape,
    activeOpeningType,
    size,
  };

  useEffect(() => {
    exportCanvasRef.current = canvasRef.current;
  }, [exportCanvasRef]);

  // Reset active draft when switching tools
  useEffect(() => {
    setDraftStart(null);
    setDraftCurrent(null);
    setLengthBuffer('');
    setScissorStart(null);
    setScissorEnd(null);
    if (activeTool !== 'measure') {
      setMeasureStart(null);
      setMeasureEnd(null);
      setMeasureLocked(false);
    }
  }, [activeTool]);

  // Direct numeric length input while drafting wall/opening/dimension (AutoCAD-style)
  useEffect(() => {
    if (!draftStart) return;
    if (activeTool !== 'wall' && activeTool !== 'opening' && activeTool !== 'dimension') return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if ((e.key >= '0' && e.key <= '9') || e.key === '.') {
        e.preventDefault();
        setLengthBuffer((prev) => (e.key === '.' && prev.includes('.') ? prev : prev + e.key));
      } else if (e.key === 'Backspace' && lengthBuffer.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        setLengthBuffer((prev) => prev.slice(0, -1));
      } else if (e.key === 'Escape') {
        setLengthBuffer('');
        setDraftStart(null);
        setDraftCurrent(null);
      } else if (e.key === 'Enter' && lengthBuffer.length > 0) {
        e.preventDefault();
        const rawLen = parseFloat(lengthBuffer);
        if (!Number.isFinite(rawLen) || rawLen <= 0.05) {
          setLengthBuffer('');
          return;
        }
        const unit = project.settings.lengthUnit;
        const lenM = unit === 'cm' ? rawLen / 100 : unit === 'ft' ? rawLen / 3.28084 : rawLen;
        const aim = draftCurrent || { x: draftStart.x + 1, y: draftStart.y };
        const dx = aim.x - draftStart.x;
        const dy = aim.y - draftStart.y;
        const ang = Math.hypot(dx, dy) > 1e-4 ? Math.atan2(dy, dx) : 0;
        const endPt: Point = {
          x: draftStart.x + Math.cos(ang) * lenM,
          y: draftStart.y + Math.sin(ang) * lenM,
        };
        if (activeTool === 'wall') {
          const count = project.entities.filter((it) => it.kind === 'wall').length + 1;
          const entity: CadEntity = {
            id: createId('wall'),
            kind: 'wall',
            name: `${MATERIALS[activeMaterialId].shortName} Wall ${count}`,
            x1: draftStart.x,
            y1: draftStart.y,
            x2: endPt.x,
            y2: endPt.y,
            thicknessCm: activeThicknessCm,
            heightM: 3.0,
            materialId: activeMaterialId,
            visible: true,
            locked: false,
          };
          onAddEntity(entity);
          onSelectId(entity.id);
          onStatusMessage(`Created ${entity.name} (${formatLength(lenM, unit)})`);
        } else if (activeTool === 'opening') {
          const count = project.entities.filter((it) => it.kind === 'opening').length + 1;
          const entity: CadEntity = {
            id: createId('op'),
            kind: 'opening',
            name: `${activeOpeningType === 'window' ? 'Window W' : 'Door D'}-${count}`,
            x1: draftStart.x,
            y1: draftStart.y,
            x2: endPt.x,
            y2: endPt.y,
            thicknessCm: activeOpeningType === 'window' ? 1.2 : Math.max(0.3, activeThicknessCm),
            heightM: activeOpeningType === 'window' ? 1.2 : 2.2,
            materialId: activeOpeningType === 'window' ? 'lead_glass' : activeMaterialId,
            openingType: activeOpeningType,
            visible: true,
            locked: false,
          };
          onAddEntity(entity);
          onSelectId(entity.id);
          onStatusMessage(`Inserted ${entity.name} (${formatLength(lenM, unit)})`);
        } else if (activeTool === 'dimension') {
          const count = project.entities.filter((it) => it.kind === 'dimension').length + 1;
          const entity: CadEntity = {
            id: createId('dim'),
            kind: 'dimension',
            name: `Dim ${count}`,
            x1: draftStart.x,
            y1: draftStart.y,
            x2: endPt.x,
            y2: endPt.y,
            offsetM: 0.75,
            visible: true,
            locked: false,
          };
          onAddEntity(entity);
          onSelectId(entity.id);
          onStatusMessage(`Added dimension (${formatLength(lenM, unit)})`);
        }
        setLengthBuffer('');
        setDraftStart(null);
        setDraftCurrent(null);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [
    draftStart,
    draftCurrent,
    activeTool,
    lengthBuffer,
    activeMaterialId,
    activeThicknessCm,
    activeOpeningType,
    project.entities,
    project.settings.lengthUnit,
    onAddEntity,
    onSelectId,
    onStatusMessage,
  ]);

  // Observe container resize
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      const w = Math.max(200, Math.round(rect.width));
      const h = Math.max(200, Math.round(rect.height));
      setSize({ width: w, height: h });
      onResizeViewport(w, h);
    });
    ro.observe(el);
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      setSize({ width: Math.round(rect.width), height: Math.round(rect.height) });
      onResizeViewport(Math.round(rect.width), Math.round(rect.height));
    }
    return () => ro.disconnect();
  }, [onResizeViewport]);

  // Build deterministic key for heatmap cache invalidation
  const heatmapKey = useMemo(() => {
    const { settings } = project;
    const geomSig = project.entities
      .filter((e) => e.visible && (e.kind === 'wall' || e.kind === 'block' || e.kind === 'opening' || e.kind === 'source'))
      .map((e) => {
        if (e.kind === 'wall' || e.kind === 'opening') {
          return `${e.id}:${e.x1.toFixed(2)},${e.y1.toFixed(2)},${e.x2.toFixed(2)},${e.y2.toFixed(2)},${e.thicknessCm},${e.materialId}`;
        }
        if (e.kind === 'block') {
          return `${e.id}:${e.x.toFixed(2)},${e.y.toFixed(2)},${e.width.toFixed(2)},${e.height.toFixed(2)},${e.rotationDeg},${e.materialId},${e.shape}`;
        }
        if (e.kind === 'source') {
          return `${e.id}:${e.x.toFixed(2)},${e.y.toFixed(2)},${e.energyKey},${e.doseRateAt1mUSvH},${e.collimated},${e.beamAngleDeg},${e.beamSpreadDeg},${e.leakageFactor}`;
        }
        return '';
      })
      .join('|');
    const visSig = project.layers
      .filter((l) => ['walls', 'blocks', 'openings', 'sources', 'heatmap', 'contours', 'rays'].includes(l.id))
      .map((l) => (l.visible ? '1' : '0'))
      .join('');
    return `${size.width}x${size.height}|${camera.centerX.toFixed(2)},${camera.centerY.toFixed(2)},${camera.pixelsPerMeter.toFixed(1)}|${settings.colormap},${settings.logScale},${settings.minDoseUSvH},${settings.maxDoseUSvH},${settings.useBuildup},${settings.theme},${settings.doseUnit},${settings.rayCount}|${visSig}|${geomSig}`;
  }, [project, size, camera]);

  // Recompute heatmap cache only when geometry/camera/settings change
  useEffect(() => {
    const heatmapOn = project.layers.find((l) => l.id === 'heatmap')?.visible ?? true;
    const contoursOn = project.layers.find((l) => l.id === 'contours')?.visible ?? true;
    const raysOn = project.layers.find((l) => l.id === 'rays')?.visible ?? true;
    if (!heatmapOn && !contoursOn && !raysOn) {
      heatmapRef.current = null;
      return;
    }
    const stepPx = size.width > 1100 ? 10 : 9;
    const cache = createHeatmapCache(size.width, size.height, camera, scene, project, stepPx);
    cache.key = heatmapKey;
    heatmapRef.current = cache;
  }, [heatmapKey, size.width, size.height, camera, scene, project]);

  // Single animation / render loop mounted once
  useEffect(() => {
    let rafId = 0;
    let lastTs = performance.now();

    const draw = (ts: number) => {
      const dt = Math.min(0.1, (ts - lastTs) / 1000);
      lastTs = ts;
      const st = stateRef.current;
      if (st.project.settings.animateRays) {
        timeRef.current += dt;
      }

      const canvas = canvasRef.current;
      if (canvas) {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const tw = Math.round(st.size.width * dpr);
        const th = Math.round(st.size.height * dpr);
        if (canvas.width !== tw || canvas.height !== th) {
          canvas.width = tw;
          canvas.height = th;
        }
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          renderCadViewport({
            ctx,
            width: st.size.width,
            height: st.size.height,
            camera: st.camera,
            project: st.project,
            scene: st.scene,
            detectorReadings: st.detectorReadings,
            heatmapCache: heatmapRef.current,
            selectedId: st.selectedId,
            hoveredId: st.hoveredId,
            activeTool: st.activeTool,
            cursorScreen: st.cursorScreen,
            cursorWorld: st.cursorWorld,
            snapResult: st.snapResult,
            draftStart: st.draftStart,
            draftCurrent: st.draftCurrent,
            measureStart: st.measureStart,
            measureEnd: st.measureEnd,
            scissorMode: st.scissorMode,
            scissorGapM: st.scissorGapM,
            scissorStart: st.scissorStart,
            scissorEnd: st.scissorEnd,
            timeSec: timeRef.current,
            activeMaterialId: st.activeMaterialId,
            activeThicknessCm: st.activeThicknessCm,
            activeBlockShape: st.activeBlockShape,
            activeOpeningType: st.activeOpeningType,
          });
        }
      }

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const visibleLayerSet = useMemo(() => {
    const s = new Set<string>();
    for (const l of project.layers) {
      if (l.visible && !l.locked) s.add(l.id);
    }
    return s;
  }, [project.layers]);

  const computeSnap = (rawWorld: Point, anchor: Point | null, shiftKey: boolean, excludeId?: string) => {
    return snapPoint(rawWorld, project.entities, {
      gridSnap: project.settings.gridSnap,
      gridSpacingM: project.settings.gridSpacingM,
      osnap: project.settings.osnap,
      osnapRadiusM: 14 / camera.pixelsPerMeter,
      excludeId,
      anchor,
      orthoMode: project.settings.orthoMode || shiftKey,
    });
  };

  const getPointerWorld = (e: React.PointerEvent<HTMLCanvasElement>): { screen: Point; world: Point } => {
    const rect = e.currentTarget.getBoundingClientRect();
    const screen = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    const world = screenToWorld(screen.x, screen.y, camera, size.width, size.height);
    return { screen, world };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const { screen, world } = getPointerWorld(e);

    // Middle mouse or Pan tool pans camera
    if (e.button === 1 || activeTool === 'pan') {
      dragRef.current = { mode: 'pan', startScreen: screen, startCam: { ...camera } };
      return;
    }

    if (e.button !== 0) return;

    const tolM = 10 / camera.pixelsPerMeter;

    if (activeTool === 'select') {
      // Check selected entity grip handle first
      if (selectedId) {
        const sel = project.entities.find((item) => item.id === selectedId);
        if (sel && sel.visible && !sel.locked) {
          const handle = getEntityHandleAt(world.x, world.y, sel, tolM);
          if (handle) {
            dragRef.current = {
              mode: 'entity',
              entityId: sel.id,
              handle,
              startWorld: world,
              orig: { ...sel },
              moved: false,
            };
            return;
          }
        }
      }

      const hit = hitTestEntities(world.x, world.y, project.entities, tolM, visibleLayerSet);
      if (hit) {
        onSelectId(hit.id);
        if (!hit.locked) {
          const handle = getEntityHandleAt(world.x, world.y, hit, tolM) || 'move';
          dragRef.current = {
            mode: 'entity',
            entityId: hit.id,
            handle,
            startWorld: world,
            orig: { ...hit },
            moved: false,
          };
        }
      } else {
        onSelectId(null);
        // Dragging empty canvas pans smoothly like AutoCAD
        dragRef.current = { mode: 'pan', startScreen: screen, startCam: { ...camera } };
      }
      return;
    }

    if (activeTool === 'erase') {
      const hit = hitTestEntities(world.x, world.y, project.entities, Math.max(tolM, 0.16), visibleLayerSet);
      if (hit) {
        if (hit.locked) {
          onStatusMessage(`"${hit.name}" is locked — unlock it first to remove.`);
        } else {
          onEraseEntity(hit.id);
        }
      } else {
        onStatusMessage('Erase: click directly on an element to remove it.');
      }
      return;
    }

    if (activeTool === 'scissor') {
      if (scissorMode === 'line') {
        setScissorStart(world);
        setScissorEnd(world);
        return;
      }
      const hit = hitTestEntities(world.x, world.y, project.entities, Math.max(tolM, 0.16), visibleLayerSet);
      if (hit) {
        onScissorClick(hit.id, world);
      } else {
        onStatusMessage('Scissor: click directly on a wall, opening, block, source, detector, or label.');
      }
      return;
    }

    const snap = computeSnap(world, draftStart, e.shiftKey);
    const pt = snap.point;

    if (activeTool === 'source') {
      const count = project.entities.filter((it) => it.kind === 'source').length + 1;
      const entity: CadEntity = {
        id: createId('src'),
        kind: 'source',
        name: `Source S-${count}`,
        x: pt.x,
        y: pt.y,
        energyKey: 'xray_120',
        doseRateAt1mUSvH: 2500,
        activityLabel: '120 kVp · 50 mA avg',
        collimated: false,
        beamAngleDeg: 0,
        beamSpreadDeg: 45,
        leakageFactor: 0.015,
        visible: true,
        locked: false,
      };
      onAddEntity(entity);
      onSelectId(entity.id);
      onStatusMessage(`Placed ${entity.name}`);
      return;
    }

    if (activeTool === 'detector') {
      const count = project.entities.filter((it) => it.kind === 'detector').length + 1;
      const entity: CadEntity = {
        id: createId('det'),
        kind: 'detector',
        name: `Detector D-${count}`,
        x: pt.x,
        y: pt.y,
        zone: 'public',
        limitUSvH: 0.5,
        visible: true,
        locked: false,
      };
      onAddEntity(entity);
      onSelectId(entity.id);
      onStatusMessage(`Placed ${entity.name}`);
      return;
    }

    if (activeTool === 'label') {
      const count = project.entities.filter((it) => it.kind === 'label').length + 1;
      const entity: CadEntity = {
        id: createId('lbl'),
        kind: 'label',
        name: `Zone Label ${count}`,
        x: pt.x,
        y: pt.y,
        text: `ZONE ${count}`,
        subtext: 'Edit text in Properties',
        fontSizePx: 12,
        visible: true,
        locked: false,
      };
      onAddEntity(entity);
      onSelectId(entity.id);
      onStatusMessage(`Placed label "${entity.text}"`);
      return;
    }

    if (activeTool === 'measure') {
      if (!measureStart || measureLocked) {
        setMeasureStart(pt);
        setMeasureEnd(pt);
        setMeasureLocked(false);
      } else {
        setMeasureEnd(pt);
        setMeasureLocked(true);
      }
      return;
    }

    // Two-click tools: wall, opening, block, dimension
    if (!draftStart) {
      setDraftStart(pt);
      setDraftCurrent(pt);
      onStatusMessage(`Specify second point for ${activeTool}...`);
      return;
    }

    const finalEnd = project.settings.orthoMode || e.shiftKey ? applyOrtho(draftStart, pt) : pt;
    const lenM = Math.hypot(finalEnd.x - draftStart.x, finalEnd.y - draftStart.y);
    if (lenM < 0.08) {
      setDraftStart(null);
      setDraftCurrent(null);
      return;
    }

    if (activeTool === 'wall') {
      const count = project.entities.filter((it) => it.kind === 'wall').length + 1;
      const entity: CadEntity = {
        id: createId('wall'),
        kind: 'wall',
        name: `${MATERIALS[activeMaterialId].shortName} Wall ${count}`,
        x1: draftStart.x,
        y1: draftStart.y,
        x2: finalEnd.x,
        y2: finalEnd.y,
        thicknessCm: activeThicknessCm,
        heightM: 3.0,
        materialId: activeMaterialId,
        visible: true,
        locked: false,
      };
      onAddEntity(entity);
      onSelectId(entity.id);
      onStatusMessage(`Created ${entity.name} (${lenM.toFixed(2)} m)`);
    } else if (activeTool === 'opening') {
      const count = project.entities.filter((it) => it.kind === 'opening').length + 1;
      const entity: CadEntity = {
        id: createId('op'),
        kind: 'opening',
        name: `${activeOpeningType === 'window' ? 'Window W' : 'Door D'}-${count}`,
        x1: draftStart.x,
        y1: draftStart.y,
        x2: finalEnd.x,
        y2: finalEnd.y,
        thicknessCm: activeOpeningType === 'window' ? 1.2 : Math.max(0.3, activeThicknessCm),
        heightM: activeOpeningType === 'window' ? 1.2 : 2.2,
        materialId: activeOpeningType === 'window' ? 'lead_glass' : activeMaterialId,
        openingType: activeOpeningType,
        visible: true,
        locked: false,
      };
      onAddEntity(entity);
      onSelectId(entity.id);
      onStatusMessage(`Inserted ${entity.name}`);
    } else if (activeTool === 'block') {
      const count = project.entities.filter((it) => it.kind === 'block').length + 1;
      const isCircle = activeBlockShape === 'circle';
      const w = isCircle ? Math.max(0.2, lenM * 2) : Math.max(0.15, Math.abs(finalEnd.x - draftStart.x));
      const h = isCircle ? w : Math.max(0.15, Math.abs(finalEnd.y - draftStart.y));
      const cx = isCircle ? draftStart.x : (draftStart.x + finalEnd.x) * 0.5;
      const cy = isCircle ? draftStart.y : (draftStart.y + finalEnd.y) * 0.5;
      const entity: CadEntity = {
        id: createId('blk'),
        kind: 'block',
        name: `${MATERIALS[activeMaterialId].shortName} ${isCircle ? 'Cylinder' : 'Block'} ${count}`,
        x: cx,
        y: cy,
        width: w,
        height: h,
        rotationDeg: 0,
        elevationM: 2.0,
        materialId: activeMaterialId,
        shape: activeBlockShape,
        visible: true,
        locked: false,
      };
      onAddEntity(entity);
      onSelectId(entity.id);
      onStatusMessage(`Added ${entity.name}`);
    } else if (activeTool === 'dimension') {
      const count = project.entities.filter((it) => it.kind === 'dimension').length + 1;
      const entity: CadEntity = {
        id: createId('dim'),
        kind: 'dimension',
        name: `Dim ${count}`,
        x1: draftStart.x,
        y1: draftStart.y,
        x2: finalEnd.x,
        y2: finalEnd.y,
        offsetM: 0.75,
        visible: true,
        locked: false,
      };
      onAddEntity(entity);
      onSelectId(entity.id);
      onStatusMessage(`Added dimension (${lenM.toFixed(2)} m)`);
    }

    setDraftStart(null);
    setDraftCurrent(null);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { screen, world } = getPointerWorld(e);
    setCursorScreen(screen);

    const drag = dragRef.current;
    if (drag) {
      if (drag.mode === 'pan') {
        const dx = screen.x - drag.startScreen.x;
        const dy = screen.y - drag.startScreen.y;
        onChangeCamera({
          ...drag.startCam,
          centerX: drag.startCam.centerX - dx / drag.startCam.pixelsPerMeter,
          centerY: drag.startCam.centerY + dy / drag.startCam.pixelsPerMeter,
        });
        return;
      }

      if (drag.mode === 'entity') {
        drag.moved = true;
        const snap = computeSnap(world, null, e.shiftKey, drag.entityId);
        const pt = snap.point;
        setSnapResult(snap);

        if (
          drag.orig.kind === 'wall' ||
          drag.orig.kind === 'opening' ||
          drag.orig.kind === 'dimension'
        ) {
          if (drag.handle === 'p1') {
            const p1 = project.settings.orthoMode || e.shiftKey
              ? applyOrtho({ x: drag.orig.x2, y: drag.orig.y2 }, pt)
              : pt;
            onUpdateEntityLive(drag.entityId, { x1: p1.x, y1: p1.y });
          } else if (drag.handle === 'p2') {
            const p2 = project.settings.orthoMode || e.shiftKey
              ? applyOrtho({ x: drag.orig.x1, y: drag.orig.y1 }, pt)
              : pt;
            onUpdateEntityLive(drag.entityId, { x2: p2.x, y: p2.y });
          } else {
            const dx = world.x - drag.startWorld.x;
            const dy = world.y - drag.startWorld.y;
            const moved = translateEntity(drag.orig, dx, dy);
            if (moved.kind === 'wall' || moved.kind === 'opening' || moved.kind === 'dimension') {
              onUpdateEntityLive(drag.entityId, {
                x1: moved.x1,
                y1: moved.y1,
                x2: moved.x2,
                y2: moved.y2,
              });
            }
          }
        } else {
          onUpdateEntityLive(drag.entityId, { x: pt.x, y: pt.y });
        }
        return;
      }
    }

    if (activeTool === 'scissor' && scissorStart) {
      setScissorEnd(world);
      setCursorWorld(world);
      return;
    }

    const snap = computeSnap(world, draftStart, e.shiftKey);
    setSnapResult(snap);
    setCursorWorld(activeTool === 'scissor' ? world : snap.point);

    if (draftStart) {
      setDraftCurrent(
        project.settings.orthoMode || e.shiftKey ? applyOrtho(draftStart, snap.point) : snap.point
      );
    }
    if (activeTool === 'measure' && measureStart && !measureLocked) {
      setMeasureEnd(snap.point);
    }

    // Hover highlight
    if (activeTool === 'select' || activeTool === 'scissor' || activeTool === 'erase') {
      const hit = hitTestEntities(
        world.x,
        world.y,
        project.entities,
        Math.max(10 / camera.pixelsPerMeter, activeTool === 'scissor' || activeTool === 'erase' ? 0.16 : 0),
        visibleLayerSet
      );
      setHoveredId(hit ? hit.id : null);
    } else {
      setHoveredId(null);
    }

    // Live dose rate under cursor
    const dose = scene.sources.length > 0
      ? evaluateDoseAtPoint(world.x, world.y, scene, project.settings.useBuildup, false).totalUSvH
      : 0;
    onCursorInfo(snap.point, dose);
  };

  const handlePointerUp = () => {
    if (activeTool === 'scissor' && scissorStart && scissorEnd) {
      if (Math.hypot(scissorEnd.x - scissorStart.x, scissorEnd.y - scissorStart.y) > 0.08) {
        onScissorLine(scissorStart, scissorEnd);
      }
      setScissorStart(null);
      setScissorEnd(null);
    }
    const drag = dragRef.current;
    if (drag?.mode === 'entity' && drag.moved) {
      onCommitHistory();
    }
    dragRef.current = null;
  };

  const handlePointerLeave = () => {
    setCursorScreen(null);
    setCursorWorld(null);
    setSnapResult(null);
    onCursorInfo(null, null);
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const before = screenToWorld(sx, sy, camera, size.width, size.height);
    const factor = e.deltaY < 0 ? 1.14 : 0.88;
    const nextPpm = Math.max(10, Math.min(400, camera.pixelsPerMeter * factor));
    const centerX = before.x - (sx - size.width * 0.5) / nextPpm;
    const centerY = before.y + (sy - size.height * 0.5) / nextPpm;
    onChangeCamera({ centerX, centerY, pixelsPerMeter: nextPpm });
  };

  const measureBreakdown = useMemo(() => {
    if (!measureStart || !measureEnd) return null;
    const distM = Math.hypot(measureEnd.x - measureStart.x, measureEnd.y - measureStart.y);
    if (distM < 0.05) return null;
    const src = scene.sources[0];
    if (!src) return { distM, trace: null };
    // Create a virtual source at measureStart using first source's energy/rating to inspect path attenuation
    const virtual = { ...src, x: measureStart.x, y: measureStart.y, collimated: false };
    const trace = traceSourceToPoint(
      virtual,
      measureEnd.x,
      measureEnd.y,
      scene,
      project.settings.useBuildup,
      true
    );
    const profile = sampleDoseProfile(measureStart, measureEnd, src, scene, project.settings.useBuildup, 48);
    return { distM, trace, profile };
  }, [measureStart, measureEnd, scene, project.settings.useBuildup]);

  return (
    <div ref={containerRef} className="relative flex-1 min-w-0 min-h-0 overflow-hidden bg-[var(--surface-canvas)]">
      <canvas
        ref={canvasRef}
        data-testid="cad-canvas"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerLeave}
        onWheel={handleWheel}
        onContextMenu={(e) => {
          e.preventDefault();
          setDraftStart(null);
          setDraftCurrent(null);
          setScissorStart(null);
          setScissorEnd(null);
          setLengthBuffer('');
        }}
        className={`block w-full h-full touch-none ${
          activeTool === 'pan' ? 'cursor-grab active:cursor-grabbing' : 'cursor-none'
        }`}
      />

      {/* Direct numeric length input HUD while drafting */}
      {draftStart &&
        (activeTool === 'wall' || activeTool === 'opening' || activeTool === 'dimension') && (
          <div className="pointer-events-none absolute top-14 left-3 z-20 px-2.5 py-1.5 rounded border border-sky-500/60 bg-[var(--surface-panel)] text-xs shadow-lg font-mono">
            <span className="text-[var(--text-secondary)] mr-2">Length ({project.settings.lengthUnit}):</span>
            <span className="text-sky-400 font-semibold">
              {lengthBuffer || 'Type value + Enter'}
            </span>
          </div>
        )}

      {/* Measure Path Attenuation Inspector Popup */}
      {activeTool === 'measure' && measureBreakdown && (
        <div className="absolute top-3 left-3 w-72 p-3 rounded border border-cyan-500/50 bg-[var(--surface-panel)]/95 shadow-xl text-xs space-y-2 z-20">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-cyan-400">Path Attenuation Inspector</span>
            <button
              type="button"
              onClick={() => {
                setMeasureStart(null);
                setMeasureEnd(null);
                setMeasureLocked(false);
              }}
              aria-label="Clear measurement"
              className="p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="flex items-center justify-between font-mono tabular-nums">
            <span className="text-[var(--text-secondary)]">Distance</span>
            <span className="text-[var(--text-primary)] font-semibold">
              {formatLength(measureBreakdown.distM, project.settings.lengthUnit)}
            </span>
          </div>
          {measureBreakdown.trace && (
            <>
              <div className="flex items-center justify-between font-mono tabular-nums">
                <span className="text-[var(--text-secondary)]">Pb Equivalent</span>
                <span className="text-amber-400 font-semibold">
                  {measureBreakdown.trace.leadEqMm.toFixed(1)} mm Pb
                </span>
              </div>
              <div className="flex items-center justify-between font-mono tabular-nums">
                <span className="text-[var(--text-secondary)]">Transmission</span>
                <span className="text-[var(--text-primary)]">
                  {(measureBreakdown.trace.attenuationFactor * 100).toFixed(3)}%
                </span>
              </div>
              <div className="flex items-center justify-between font-mono tabular-nums">
                <span className="text-[var(--text-secondary)]">Dose if Source Here</span>
                <span className="text-emerald-400">
                  {formatDose(measureBreakdown.trace.shieldedUSvH, project.settings.doseUnit)}
                </span>
              </div>
              {measureBreakdown.profile && measureBreakdown.profile.length > 2 && (() => {
                const prof = measureBreakdown.profile;
                const logs = prof.map((pt) => Math.log10(Math.max(1e-4, pt.doseUSvH)));
                const minL = Math.min(...logs, Math.log10(0.1));
                const maxL = Math.max(...logs, Math.log10(10));
                const spanL = Math.max(0.5, maxL - minL);
                const W = 248;
                const H = 68;
                const pts = prof
                  .map((pt, idx) => {
                    const x = (pt.distM / measureBreakdown.distM) * W;
                    const y = H - 6 - ((logs[idx] - minL) / spanL) * (H - 12);
                    return `${x.toFixed(1)},${y.toFixed(1)}`;
                  })
                  .join(' ');
                const limitY = H - 6 - ((Math.log10(0.5) - minL) / spanL) * (H - 12);
                return (
                  <div className="pt-1.5 border-t border-[var(--border-hairline)] space-y-1">
                    <div className="flex items-center justify-between text-[10px] text-[var(--text-muted)]">
                      <span>Attenuation Profile (log scale)</span>
                      <span className="font-mono text-red-400/90">0.5 limit</span>
                    </div>
                    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-[68px] rounded bg-[var(--surface-input)] border border-[var(--border-hairline)]">
                      {prof.map((pt, idx) =>
                        pt.inBarrier ? (
                          <rect
                            key={`b_${idx}`}
                            x={(idx / prof.length) * W}
                            y={0}
                            width={W / prof.length + 0.5}
                            height={H}
                            fill="rgba(14,165,233,0.14)"
                          />
                        ) : null
                      )}
                      {limitY >= 2 && limitY <= H - 2 && (
                        <line x1={0} y1={limitY} x2={W} y2={limitY} stroke="#ef4444" strokeDasharray="3 2" strokeWidth="1" opacity="0.8" />
                      )}
                      <polyline fill="none" stroke="#22d3ee" strokeWidth="1.8" points={pts} />
                    </svg>
                  </div>
                );
              })()}
              {measureBreakdown.trace.segments.length > 0 ? (
                <div className="pt-1.5 border-t border-[var(--border-hairline)] space-y-1">
                  <div className="text-[10px] text-[var(--text-muted)]">Barriers Crossed</div>
                  {measureBreakdown.trace.segments.map((seg, i) => (
                    <div key={`${seg.entityId}_${i}`} className="flex items-center justify-between text-[11px]">
                      <span className="truncate text-[var(--text-primary)]">{seg.entityName}</span>
                      <span className="font-mono text-[var(--text-secondary)] shrink-0 ml-2">
                        {seg.pathLengthCm.toFixed(1)} cm
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-[11px] text-[var(--text-muted)]">
                  No shielding barriers intersected.
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
