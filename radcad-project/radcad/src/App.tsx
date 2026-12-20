import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PanelRightClose, PanelRightOpen } from 'lucide-react';
import {
  computeZoomExtentsCamera,
  createId,
  cutEntityByLine,
  cutLinearEntityGap,
  exportToDxf,
  splitLinearEntityAtPoint,
  translateEntity,
} from './cad/geometry';
import { MATERIALS } from './cad/materials';
import {
  compileScene,
  computeAutoShieldUpgrades,
  computeMaterialTakeoff,
  evaluateDetectors,
  formatDose,
  formatMass,
  formatUsd,
} from './cad/physics';
import { TEMPLATES } from './cad/templates';
import {
  CadEntity,
  CameraState,
  DesignProject,
  LayerId,
  MaterialId,
  Point,
  RenderSettings,
  ToolId,
} from './cad/types';
import { CadCanvas } from './components/CadCanvas';
import { CommandBar } from './components/CommandBar';
import { AnalysisTab, DoseAnalysisModal } from './components/DoseAnalysisModal';
import { ImportDxfModal } from './components/ImportDxfModal';
import { PrintSheetModal } from './components/PrintSheetModal';
import { ProjectModal } from './components/ProjectModal';
import { RightPanel, RightTab } from './components/RightPanel';
import { ToolRail } from './components/ToolRail';
import { TopBar } from './components/TopBar';
import { Viewport3D } from './components/Viewport3D';
import { ViewportHud } from './components/ViewportHud';

const STORAGE_ACTIVE = 'radcad_active_design_v1';
const STORAGE_LIBRARY = 'radcad_saved_designs_v1';

function loadInitialProject(): DesignProject {
  try {
    const raw = localStorage.getItem(STORAGE_ACTIVE);
    if (raw) {
      const parsed = JSON.parse(raw) as DesignProject;
      if (parsed && Array.isArray(parsed.entities) && Array.isArray(parsed.layers) && parsed.settings) {
        return parsed;
      }
    }
  } catch {
    // Fallback to default template
  }
  return TEMPLATES[0].build();
}

function loadLibrary(): DesignProject[] {
  try {
    const raw = localStorage.getItem(STORAGE_LIBRARY);
    if (raw) {
      const arr = JSON.parse(raw) as DesignProject[];
      if (Array.isArray(arr)) return arr;
    }
  } catch {
    // Ignore storage errors
  }
  return [];
}

function downloadBlob(content: Blob | string, filename: string, mime = 'text/plain;charset=utf-8') {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function safeFileSlug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'radcad-design';
}

export default function App() {
  const [project, setProject] = useState<DesignProject>(() => loadInitialProject());
  const [savedProjects, setSavedProjects] = useState<DesignProject[]>(() => loadLibrary());
  const [past, setPast] = useState<DesignProject[]>([]);
  const [future, setFuture] = useState<DesignProject[]>([]);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeTool, setActiveTool] = useState<ToolId>('select');
  const [activeTab, setActiveTab] = useState<RightTab>('properties');
  const [activeMaterialId, setActiveMaterialId] = useState<MaterialId>('lead');
  const [activeThicknessCm, setActiveThicknessCm] = useState<number>(0.4);
  const [activeBlockShape, setActiveBlockShape] = useState<'rect' | 'circle'>('rect');
  const [activeOpeningType, setActiveOpeningType] = useState<'door' | 'window'>('window');

  const [viewMode, setViewMode] = useState<'2d' | '3d'>('2d');
  const [projectsOpen, setProjectsOpen] = useState(false);
  const [importDxfOpen, setImportDxfOpen] = useState(false);
  const [scissorMode, setScissorMode] = useState<'split' | 'gap' | 'line'>('split');
  const [scissorGapM, setScissorGapM] = useState<number>(1.2);
  const [printOpen, setPrintOpen] = useState(false);
  const [printSnapshotUrl, setPrintSnapshotUrl] = useState<string | null>(null);
  const [analysisOpen, setAnalysisOpen] = useState(false);
  const [analysisTab, setAnalysisTab] = useState<AnalysisTab>('ncrp');
  const [rightOpenMobile, setRightOpenMobile] = useState(false);
  const [saveFlash, setSaveFlash] = useState(false);
  const [lastMessage, setLastMessage] = useState('Ready — Select an element or draw a wall (W).');

  const [cursorWorld, setCursorWorld] = useState<Point | null>(null);
  const [cursorDoseUSvH, setCursorDoseUSvH] = useState<number | null>(null);

  const viewportSizeRef = useRef({ width: 960, height: 640 });
  const exportCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [camera, setCamera] = useState<CameraState>(() =>
    computeZoomExtentsCamera(project.entities, 960, 640, 1.48)
  );
  const initializedFitRef = useRef(false);

  // Sync light/dark class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (project.settings.theme === 'light') {
      root.classList.add('light-theme');
      root.classList.remove('dark');
    } else {
      root.classList.remove('light-theme');
      root.classList.add('dark');
    }
  }, [project.settings.theme]);

  // Persist active project to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_ACTIVE, JSON.stringify(project));
    } catch {
      // Ignore quota errors
    }
  }, [project]);

  // Compile physics scene & detector readings
  const scene = useMemo(
    () => compileScene(project.entities, project.layers),
    [project.entities, project.layers]
  );

  const detectorReadings = useMemo(
    () => evaluateDetectors(scene, project.settings.useBuildup),
    [scene, project.settings.useBuildup]
  );

  const exceedCount = detectorReadings.filter((r) => r.status === 'exceed').length;

  const selectedEntity = useMemo(
    () => project.entities.find((e) => e.id === selectedId) || null,
    [project.entities, selectedId]
  );

  const pushHistory = useCallback((snapshot: DesignProject) => {
    setPast((prev) => [...prev.slice(-39), snapshot]);
    setFuture([]);
  }, []);

  const commitChange = useCallback(
    (updater: (prev: DesignProject) => DesignProject) => {
      setProject((prev) => {
        pushHistory(prev);
        const next = updater(prev);
        return { ...next, updatedAt: new Date().toISOString() };
      });
    },
    [pushHistory]
  );

  const handleUndo = useCallback(() => {
    setPast((prevPast) => {
      if (prevPast.length === 0) return prevPast;
      const previous = prevPast[prevPast.length - 1];
      setFuture((f) => [project, ...f.slice(0, 39)]);
      setProject(previous);
      setLastMessage('Undo');
      return prevPast.slice(0, -1);
    });
  }, [project]);

  const handleRedo = useCallback(() => {
    setFuture((prevFuture) => {
      if (prevFuture.length === 0) return prevFuture;
      const next = prevFuture[0];
      setPast((p) => [...p.slice(-39), project]);
      setProject(next);
      setLastMessage('Redo');
      return prevFuture.slice(1);
    });
  }, [project]);

  const handleSaveToLibrary = useCallback(() => {
    const stamped = { ...project, updatedAt: new Date().toISOString() };
    setProject(stamped);
    setSavedProjects((prev) => {
      const idx = prev.findIndex((p) => p.id === stamped.id);
      const next =
        idx >= 0
          ? prev.map((p, i) => (i === idx ? stamped : p))
          : [stamped, ...prev];
      try {
        localStorage.setItem(STORAGE_LIBRARY, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
    setSaveFlash(true);
    setLastMessage(`Saved "${stamped.name}" to local library.`);
    setTimeout(() => setSaveFlash(false), 1600);
  }, [project]);

  const handleLoadProject = useCallback((next: DesignProject) => {
    setPast([]);
    setFuture([]);
    setSelectedId(null);
    setProject(next);
    const { width, height } = viewportSizeRef.current;
    setCamera(computeZoomExtentsCamera(next.entities, width, height, 1.48));
    setLastMessage(`Loaded "${next.name}"`);
  }, []);

  const handleDeleteSaved = useCallback((id: string) => {
    setSavedProjects((prev) => {
      const next = prev.filter((p) => p.id !== id);
      try {
        localStorage.setItem(STORAGE_LIBRARY, JSON.stringify(next));
      } catch {
        // Ignore
      }
      return next;
    });
  }, []);

  const handleAddEntity = useCallback(
    (entity: CadEntity) => {
      commitChange((prev) => ({
        ...prev,
        entities: [...prev.entities, entity],
      }));
    },
    [commitChange]
  );

  const handleUpdateEntity = useCallback(
    (id: string, patch: Partial<CadEntity>) => {
      commitChange((prev) => ({
        ...prev,
        entities: prev.entities.map((e) => (e.id === id ? ({ ...e, ...patch } as CadEntity) : e)),
      }));
    },
    [commitChange]
  );

  const handleUpdateEntityLive = useCallback((id: string, patch: Partial<CadEntity>) => {
    setProject((prev) => ({
      ...prev,
      entities: prev.entities.map((e) => (e.id === id ? ({ ...e, ...patch } as CadEntity) : e)),
    }));
  }, []);

  const handleCommitLiveHistory = useCallback(() => {
    pushHistory(project);
  }, [pushHistory, project]);

  const handleDeleteEntity = useCallback(
    (id: string) => {
      const target = project.entities.find((e) => e.id === id);
      commitChange((prev) => ({
        ...prev,
        entities: prev.entities.filter((e) => e.id !== id),
      }));
      if (selectedId === id) setSelectedId(null);
      if (target) setLastMessage(`Deleted "${target.name}"`);
    },
    [commitChange, project.entities, selectedId]
  );

  const handleClearAll = useCallback(() => {
    if (project.entities.length === 0) {
      setLastMessage('Drawing is already empty.');
      return;
    }
    const count = project.entities.length;
    commitChange((prev) => ({ ...prev, entities: [] }));
    setSelectedId(null);
    setActiveTool('select');
    setLastMessage(`Cleared all ${count} element(s). Press Ctrl+Z to undo.`);
  }, [commitChange, project.entities.length]);

  const handleDuplicateEntity = useCallback(
    (id: string) => {
      const target = project.entities.find((e) => e.id === id);
      if (!target) return;
      const copy = translateEntity({ ...target, id: createId(target.kind), name: `${target.name} Copy` }, 0.5, -0.5);
      commitChange((prev) => ({
        ...prev,
        entities: [...prev.entities, copy],
      }));
      setSelectedId(copy.id);
      setLastMessage(`Duplicated "${target.name}"`);
    },
    [commitChange, project.entities]
  );

  const handleRotateEntity90 = useCallback(
    (id: string) => {
      const target = project.entities.find((e) => e.id === id);
      if (!target || target.locked) return;
      if (target.kind === 'wall' || target.kind === 'opening' || target.kind === 'dimension') {
        const cx = (target.x1 + target.x2) * 0.5;
        const cy = (target.y1 + target.y2) * 0.5;
        const dx1 = target.x1 - cx;
        const dy1 = target.y1 - cy;
        const dx2 = target.x2 - cx;
        const dy2 = target.y2 - cy;
        commitChange((prev) => ({
          ...prev,
          entities: prev.entities.map((e) =>
            e.id === id
              ? ({ ...e, x1: cx - dy1, y1: cy + dx1, x2: cx - dy2, y2: cy + dx2 } as CadEntity)
              : e
          ),
        }));
        setLastMessage(`Rotated "${target.name}" 90°.`);
      } else if (target.kind === 'block') {
        commitChange((prev) => ({
          ...prev,
          entities: prev.entities.map((e) =>
            e.id === id && e.kind === 'block'
              ? { ...e, rotationDeg: ((e.rotationDeg + 90) % 360) }
              : e
          ),
        }));
        setLastMessage(`Rotated "${target.name}" 90°.`);
      } else if (target.kind === 'source') {
        commitChange((prev) => ({
          ...prev,
          entities: prev.entities.map((e) =>
            e.id === id && e.kind === 'source'
              ? { ...e, beamAngleDeg: ((e.beamAngleDeg + 90 + 180) % 360) - 180 }
              : e
          ),
        }));
        setLastMessage(`Rotated beam for "${target.name}" 90°.`);
      }
    },
    [commitChange, project.entities]
  );

  const handleMirrorEntityX = useCallback(
    (id: string) => {
      const target = project.entities.find((e) => e.id === id);
      if (!target || target.locked) return;
      if (target.kind === 'wall' || target.kind === 'opening' || target.kind === 'dimension') {
        commitChange((prev) => ({
          ...prev,
          entities: prev.entities.map((e) =>
            e.id === id && (e.kind === 'wall' || e.kind === 'opening' || e.kind === 'dimension')
              ? ({ ...e, x1: -e.x1, x2: -e.x2 } as CadEntity)
              : e
          ),
        }));
      } else {
        commitChange((prev) => ({
          ...prev,
          entities: prev.entities.map((e) =>
            e.id === id && e.kind !== 'wall' && e.kind !== 'opening' && e.kind !== 'dimension'
              ? ({ ...e, x: -e.x } as CadEntity)
              : e
          ),
        }));
      }
      setLastMessage(`Mirrored "${target.name}" across X=0.`);
    },
    [commitChange, project.entities]
  );

  const handleCenterEntity = useCallback(
    (id: string) => {
      const target = project.entities.find((e) => e.id === id);
      if (!target || target.locked) return;
      if (target.kind === 'wall' || target.kind === 'opening' || target.kind === 'dimension') {
        const cx = (target.x1 + target.x2) * 0.5;
        const cy = (target.y1 + target.y2) * 0.5;
        commitChange((prev) => ({
          ...prev,
          entities: prev.entities.map((e) =>
            e.id === id ? translateEntity(e, -cx, -cy) : e
          ),
        }));
      } else {
        const tx = target.x;
        const ty = target.y;
        commitChange((prev) => ({
          ...prev,
          entities: prev.entities.map((e) =>
            e.id === id ? translateEntity(e, -tx, -ty) : e
          ),
        }));
      }
      setLastMessage(`Centered "${target.name}" on origin (0, 0).`);
    },
    [commitChange, project.entities]
  );

  const handleAutoShield = useCallback(() => {
    const result = computeAutoShieldUpgrades(
      project.entities,
      project.layers,
      project.settings.useBuildup
    );
    if (result.upgrades.length === 0) {
      setLastMessage(
        result.unresolvedDetectorNames.length > 0
          ? `Auto-Shield: no unlocked barrier blocks ${result.unresolvedDetectorNames.join(', ')}.`
          : 'Auto-Shield: all detectors already comply.'
      );
      return;
    }
    commitChange((prev) => ({ ...prev, entities: result.updatedEntities }));
    const summary = result.upgrades
      .map((u) => `${u.entityName} ${u.previousThicknessCm}→${u.newThicknessCm}cm`)
      .join(', ');
    setLastMessage(
      `Auto-Shield upgraded ${result.upgrades.length} barrier(s): ${summary}${
        result.unresolvedDetectorNames.length > 0
          ? ` (${result.unresolvedDetectorNames.length} still exceed)`
          : ' — all passing!'
      }`
    );
  }, [commitChange, project.entities, project.layers, project.settings.useBuildup]);

  const handleApplyDxfImport = useCallback(
    (entities: CadEntity[], mode: 'replace' | 'merge', fileName: string) => {
      if (entities.length === 0) return;
      const baseTitle = fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
      const { width, height } = viewportSizeRef.current;
      let nextEntities: CadEntity[] = entities;
      commitChange((prev) => {
        nextEntities = mode === 'merge' ? [...prev.entities, ...entities] : entities;
        return {
          ...prev,
          name: mode === 'replace' && baseTitle ? baseTitle : prev.name,
          entities: nextEntities,
        };
      });
      setSelectedId(null);
      setViewMode('2d');
      setActiveTool('select');
      setCamera(computeZoomExtentsCamera(nextEntities, width, height, 1.45));
      setLastMessage(
        `${mode === 'merge' ? 'Added' : 'Imported'} ${entities.length} editable element(s) from "${fileName}".`
      );
    },
    [commitChange]
  );

  const handleScissorClick = useCallback(
    (entityId: string, world: Point) => {
      const target = project.entities.find((e) => e.id === entityId);
      if (!target) return;
      if (target.locked) {
        setLastMessage(`"${target.name}" is locked — unlock it first to scissor.`);
        return;
      }

      if (target.kind === 'wall' || target.kind === 'opening' || target.kind === 'dimension') {
        if (scissorMode === 'gap') {
          const pieces = cutLinearEntityGap(target, world, scissorGapM);
          if (!pieces) return;
          commitChange((prev) => ({
            ...prev,
            entities: prev.entities.flatMap((e) => (e.id === entityId ? pieces : [e])),
          }));
          setSelectedId(pieces[0]?.id ?? null);
          setLastMessage(
            pieces.length === 0
              ? `Scissored out "${target.name}".`
              : `Cut ${scissorGapM.toFixed(1)} m gap in "${target.name}".`
          );
        } else {
          const split = splitLinearEntityAtPoint(target, world);
          if (!split) {
            setLastMessage('Move cursor slightly away from the wall endpoint to split.');
            return;
          }
          commitChange((prev) => ({
            ...prev,
            entities: prev.entities.flatMap((e) => (e.id === entityId ? [split[0], split[1]] : [e])),
          }));
          setSelectedId(split[0].id);
          setLastMessage(`Split "${target.name}" into two parts.`);
        }
      } else {
        commitChange((prev) => ({
          ...prev,
          entities: prev.entities.filter((e) => e.id !== entityId),
        }));
        if (selectedId === entityId) setSelectedId(null);
        setLastMessage(`Scissored out "${target.name}".`);
      }
    },
    [commitChange, project.entities, scissorGapM, scissorMode, selectedId]
  );

  const handleScissorLine = useCallback(
    (start: Point, end: Point) => {
      const visibleIds = new Set(project.layers.filter((l) => l.visible && !l.locked).map((l) => l.id));
      let cutCount = 0;
      const layerForKind = (kind: CadEntity['kind']): LayerId => {
        if (kind === 'wall') return 'walls';
        if (kind === 'opening') return 'openings';
        if (kind === 'block') return 'blocks';
        if (kind === 'source') return 'sources';
        if (kind === 'detector') return 'detectors';
        if (kind === 'dimension') return 'dimensions';
        return 'labels';
      };

      const nextEntities: CadEntity[] = [];
      for (const e of project.entities) {
        if (!e.visible || e.locked || !visibleIds.has(layerForKind(e.kind))) {
          nextEntities.push(e);
          continue;
        }
        const replacement = cutEntityByLine(e, start, end);
        if (replacement === null) {
          nextEntities.push(e);
        } else {
          cutCount++;
          nextEntities.push(...replacement);
        }
      }

      if (cutCount === 0) {
        setLastMessage('Scissor line did not cross any unlocked elements.');
        return;
      }

      commitChange((prev) => ({ ...prev, entities: nextEntities }));
      setSelectedId(null);
      setLastMessage(`Scissored ${cutCount} element(s) along cut line.`);
    },
    [commitChange, project.entities, project.layers]
  );

  const handleSplitEntityHalf = useCallback(
    (id: string) => {
      const target = project.entities.find((e) => e.id === id);
      if (!target || target.locked) return;
      if (target.kind !== 'wall' && target.kind !== 'opening' && target.kind !== 'dimension') return;
      const mid = { x: (target.x1 + target.x2) * 0.5, y: (target.y1 + target.y2) * 0.5 };
      const split = splitLinearEntityAtPoint(target, mid);
      if (!split) {
        setLastMessage(`"${target.name}" is too short to split.`);
        return;
      }
      commitChange((prev) => ({
        ...prev,
        entities: prev.entities.flatMap((e) => (e.id === id ? [split[0], split[1]] : [e])),
      }));
      setSelectedId(split[0].id);
      setLastMessage(`Split "${target.name}" in half.`);
    },
    [commitChange, project.entities]
  );

  const handleOpenPrintSheet = useCallback(() => {
    try {
      const url = exportCanvasRef.current?.toDataURL('image/png') || null;
      setPrintSnapshotUrl(url);
    } catch {
      setPrintSnapshotUrl(null);
    }
    setPrintOpen(true);
    setLastMessage('Opened Engineering Drawing Sheet preview.');
  }, []);

  const handleOpenAnalysis = useCallback((tab: AnalysisTab = 'ncrp') => {
    setAnalysisTab(tab);
    setAnalysisOpen(true);
    setLastMessage(
      tab === 'compare'
        ? 'Opened 9-material shielding cost & weight optimizer.'
        : tab === 'decay'
          ? 'Opened isotope decay & inverse-square safe distance calculator.'
          : 'Opened NCRP 147 annual dose & occupancy analysis.'
    );
  }, []);

  const handleFocusEntity = useCallback(
    (id: string) => {
      const e = project.entities.find((it) => it.id === id);
      if (!e) return;
      if (e.kind === 'wall' || e.kind === 'opening' || e.kind === 'dimension') {
        setCamera((c) => ({
          ...c,
          centerX: (e.x1 + e.x2) * 0.5,
          centerY: (e.y1 + e.y2) * 0.5,
        }));
      } else {
        setCamera((c) => ({ ...c, centerX: e.x, centerY: e.y }));
      }
    },
    [project.entities]
  );

  const handleUpdateSettings = useCallback((patch: Partial<RenderSettings>) => {
    setProject((prev) => ({
      ...prev,
      settings: { ...prev.settings, ...patch },
    }));
  }, []);

  const handleToggleLayerVisible = useCallback((id: LayerId) => {
    setProject((prev) => ({
      ...prev,
      layers: prev.layers.map((l) => (l.id === id ? { ...l, visible: !l.visible } : l)),
    }));
  }, []);

  const handleToggleLayerLocked = useCallback((id: LayerId) => {
    setProject((prev) => ({
      ...prev,
      layers: prev.layers.map((l) => (l.id === id ? { ...l, locked: !l.locked } : l)),
    }));
  }, []);

  const handleZoomExtents = useCallback(() => {
    const { width, height } = viewportSizeRef.current;
    setCamera(computeZoomExtentsCamera(project.entities, width, height, 1.48));
    setLastMessage('Zoom Extents');
  }, [project.entities]);

  const handleResizeViewport = useCallback(
    (w: number, h: number) => {
      viewportSizeRef.current = { width: w, height: h };
      if (!initializedFitRef.current && w > 240 && h > 240) {
        initializedFitRef.current = true;
        setCamera(computeZoomExtentsCamera(project.entities, w, h, 1.48));
      }
    },
    [project.entities]
  );

  // Material quick-default thickness helper
  const handleSelectMaterial = useCallback((m: MaterialId) => {
    setActiveMaterialId(m);
    if (m === 'lead') setActiveThicknessCm(0.4);
    else if (m === 'tungsten') setActiveThicknessCm(2.5);
    else if (m === 'lead_glass') setActiveThicknessCm(1.2);
    else if (m === 'steel') setActiveThicknessCm(5);
    else if (m === 'concrete') setActiveThicknessCm(25);
    else if (m === 'barite_concrete') setActiveThicknessCm(35);
    else setActiveThicknessCm(30);
  }, []);

  // AutoCAD Command Line dispatcher
  const handleExecuteCommand = useCallback(
    (raw: string) => {
      const cmd = raw.trim().toUpperCase();
      if (cmd === 'WALL' || cmd === 'W' || cmd === 'LINE' || cmd === 'L') {
        setActiveTool('wall');
        setLastMessage('WALL tool active — pick start & end points.');
      } else if (cmd === 'BLOCK' || cmd === 'BOX' || cmd === 'B' || cmd === 'REC') {
        setActiveTool('block');
        setLastMessage('BLOCK tool active — click opposite corners.');
      } else if (cmd === 'DOOR' || cmd === 'D1') {
        setActiveOpeningType('door');
        setActiveTool('opening');
        setLastMessage('DOOR tool active — place along a wall.');
      } else if (cmd === 'WINDOW' || cmd === 'WIN' || cmd === 'G') {
        setActiveOpeningType('window');
        setActiveTool('opening');
        setLastMessage('WINDOW tool active — place lead glass along a wall.');
      } else if (cmd === 'SOURCE' || cmd === 'SRC' || cmd === 'S') {
        setActiveTool('source');
        setLastMessage('SOURCE tool active — click canvas to place.');
      } else if (cmd === 'DETECTOR' || cmd === 'DET' || cmd === 'PROBE' || cmd === 'D') {
        setActiveTool('detector');
        setLastMessage('DETECTOR tool active — click canvas to place.');
      } else if (cmd === 'DIM' || cmd === 'DIMENSION' || cmd === 'M') {
        setActiveTool('dimension');
        setLastMessage('DIMENSION tool active — pick two points.');
      } else if (cmd === 'TEXT' || cmd === 'LABEL' || cmd === 'T') {
        setActiveTool('label');
        setLastMessage('LABEL tool active — click to place text.');
      } else if (cmd === 'MEASURE' || cmd === 'DIST' || cmd === 'INSPECT' || cmd === 'I') {
        setActiveTool('measure');
        setLastMessage('MEASURE active — pick two points to inspect attenuation.');
      } else if (cmd === 'SELECT' || cmd === 'ESC' || cmd === 'V') {
        setActiveTool('select');
        setLastMessage('SELECT mode.');
      } else if (cmd === 'PAN' || cmd === 'P' || cmd === 'H') {
        setActiveTool('pan');
        setLastMessage('PAN mode.');
      } else if (cmd.startsWith('ZOOM') || cmd === 'Z' || cmd === 'ZE') {
        handleZoomExtents();
      } else if (cmd === 'UNDO' || cmd === 'U') {
        handleUndo();
      } else if (cmd === 'REDO') {
        handleRedo();
      } else if (cmd === 'ORTHO') {
        handleUpdateSettings({ orthoMode: !project.settings.orthoMode });
        setLastMessage(`ORTHO ${!project.settings.orthoMode ? 'ON' : 'OFF'}`);
      } else if (cmd === 'SNAP') {
        handleUpdateSettings({ gridSnap: !project.settings.gridSnap });
        setLastMessage(`SNAP ${!project.settings.gridSnap ? 'ON' : 'OFF'}`);
      } else if (cmd === 'OSNAP') {
        handleUpdateSettings({ osnap: !project.settings.osnap });
        setLastMessage(`OSNAP ${!project.settings.osnap ? 'ON' : 'OFF'}`);
      } else if (cmd === 'GRID') {
        handleToggleLayerVisible('grid');
        setLastMessage('Toggled GRID layer.');
      } else if (cmd === 'HEATMAP') {
        handleToggleLayerVisible('heatmap');
        setLastMessage('Toggled HEATMAP layer.');
      } else if (cmd === 'RAYS') {
        handleToggleLayerVisible('rays');
        setLastMessage('Toggled RAYS layer.');
      } else if (cmd === 'CONTOURS') {
        handleToggleLayerVisible('contours');
        setLastMessage('Toggled CONTOURS layer.');
      } else if (cmd === 'SAVE') {
        handleSaveToLibrary();
      } else if (cmd === 'NEW' || cmd === 'TEMPLATES' || cmd === 'OPEN') {
        setProjectsOpen(true);
        setLastMessage('Opened design templates.');
      } else if (cmd === 'DELETE' || cmd === 'ERASE' || cmd === 'DEL') {
        if (selectedId) handleDeleteEntity(selectedId);
        else setLastMessage('Select an object first to delete.');
      } else if (cmd === 'LIST' || cmd === 'LAYERS') {
        setActiveTab('layers');
        setRightOpenMobile(true);
        setLastMessage(`Showing ${project.entities.length} design elements.`);
      } else if (cmd === 'BOM') {
        setActiveTab('report');
        setRightOpenMobile(true);
        setLastMessage('Opened Compliance Report & BOM tab.');
      } else if (cmd === 'REPORT' || cmd === 'RPT' || cmd === 'DATAEXTRACTION' || cmd === 'DATAEXT' || cmd === 'PRINT' || cmd === 'PDF' || cmd === 'SHEET') {
        handleOpenPrintSheet();
      } else if (cmd === 'AUTOSHIELD' || cmd === 'OPTIMIZE' || cmd === 'FIX') {
        handleAutoShield();
      } else if (cmd === '3D' || cmd === 'VIEW3D' || cmd === 'ISO') {
        setViewMode('3d');
        setLastMessage('Switched to 3D cutaway view.');
      } else if (cmd === '2D' || cmd === 'PLAN' || cmd === 'TOP') {
        setViewMode('2d');
        setLastMessage('Switched to 2D CAD plan view.');
      } else if (cmd === 'ROTATE' || cmd === 'RO') {
        if (selectedId) handleRotateEntity90(selectedId);
        else setLastMessage('Select an object first to rotate.');
      } else if (cmd === 'MIRROR' || cmd === 'MI') {
        if (selectedId) handleMirrorEntityX(selectedId);
        else setLastMessage('Select an object first to mirror.');
      } else if (cmd === 'COPY' || cmd === 'CO') {
        if (selectedId) handleDuplicateEntity(selectedId);
        else setLastMessage('Select an object first to copy.');
      } else if (
        cmd === 'SCISSOR' ||
        cmd === 'CUT' ||
        cmd === 'TRIM' ||
        cmd === 'TR' ||
        cmd === 'BREAK' ||
        cmd === 'BR' ||
        cmd === 'SNIP'
      ) {
        setViewMode('2d');
        setActiveTool('scissor');
        setLastMessage('SCISSOR active — click to split/cut or switch to Gap/Line mode.');
      } else if (cmd === 'ERASE' || cmd === 'REMOVE' || cmd === 'E') {
        setViewMode('2d');
        setActiveTool('erase');
        setLastMessage('ERASE active — click any element to remove it (Ctrl+Z to undo).');
      } else if (cmd === 'IMPORT' || cmd === 'DXF' || cmd === 'INSERT') {
        setImportDxfOpen(true);
        setLastMessage('Opened AutoCAD DXF importer.');
      } else if (cmd === 'ANALYZE' || cmd === 'ANALYSIS' || cmd === 'NCRP' || cmd === 'OCCUPANCY') {
        handleOpenAnalysis('ncrp');
      } else if (cmd === 'COMPARE' || cmd === 'COST' || cmd === 'MATERIALS') {
        handleOpenAnalysis('compare');
      } else if (cmd === 'DECAY' || cmd === 'HALFLIFE' || cmd === 'DISTANCE') {
        handleOpenAnalysis('decay');
      } else if (cmd === 'HELP' || cmd === '?') {
        setLastMessage(
          'Commands: WALL, BLOCK, DOOR, WINDOW, SOURCE, DETECTOR, SCISSOR, ERASE, IMPORT, ANALYZE, COMPARE, DECAY, DIM, MEASURE, 3D, 2D, AUTOSHIELD, REPORT, BOM, ROTATE, MIRROR, COPY, SAVE'
        );
      } else {
        setLastMessage(`Unknown command "${raw}". Type HELP for list.`);
      }
    },
    [
      handleAutoShield,
      handleDeleteEntity,
      handleDuplicateEntity,
      handleMirrorEntityX,
      handleOpenAnalysis,
      handleOpenPrintSheet,
      handleRedo,
      handleRotateEntity90,
      handleSaveToLibrary,
      handleToggleLayerVisible,
      handleUndo,
      handleUpdateSettings,
      handleZoomExtents,
      project.entities.length,
      project.settings.gridSnap,
      project.settings.orthoMode,
      project.settings.osnap,
      selectedId,
    ]
  );

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSaveToLibrary();
        return;
      }

      if (isTyping) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
        return;
      }
      if (
        ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'z')
      ) {
        e.preventDefault();
        handleRedo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd' && selectedId) {
        e.preventDefault();
        handleDuplicateEntity(selectedId);
        return;
      }

      if (e.key === 'Escape') {
        setActiveTool('select');
        setSelectedId(null);
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedId) {
          e.preventDefault();
          handleDeleteEntity(selectedId);
        }
      } else if (e.key === 'F3') {
        e.preventDefault();
        handleUpdateSettings({ osnap: !project.settings.osnap });
      } else if (e.key === 'F7') {
        e.preventDefault();
        handleToggleLayerVisible('grid');
      } else if (e.key === 'F8') {
        e.preventDefault();
        handleUpdateSettings({ orthoMode: !project.settings.orthoMode });
      } else if (e.key === 'F9') {
        e.preventDefault();
        handleUpdateSettings({ gridSnap: !project.settings.gridSnap });
      } else if (e.key.toLowerCase() === 'v') setActiveTool('select');
      else if (e.key.toLowerCase() === 'w') setActiveTool('wall');
      else if (e.key.toLowerCase() === 'b') setActiveTool('block');
      else if (e.key.toLowerCase() === 'g') setActiveTool('opening');
      else if (e.key.toLowerCase() === 's') setActiveTool('source');
      else if (e.key.toLowerCase() === 'd') setActiveTool('detector');
      else if (e.key.toLowerCase() === 'm') setActiveTool('dimension');
      else if (e.key.toLowerCase() === 't') setActiveTool('label');
      else if (e.key.toLowerCase() === 'i') setActiveTool('measure');
      else if (e.key.toLowerCase() === 'x') setActiveTool('scissor');
      else if (e.key.toLowerCase() === 'e') setActiveTool('erase');
      else if (e.key.toLowerCase() === 'h') setActiveTool('pan');
      else if (e.key.toLowerCase() === 'z') handleZoomExtents();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    handleDeleteEntity,
    handleDuplicateEntity,
    handleRedo,
    handleSaveToLibrary,
    handleToggleLayerVisible,
    handleUndo,
    handleUpdateSettings,
    handleZoomExtents,
    project.settings.gridSnap,
    project.settings.orthoMode,
    project.settings.osnap,
    selectedId,
  ]);

  // Exporters
  const handleExportDxf = () => {
    downloadBlob(exportToDxf(project), `${safeFileSlug(project.name)}.dxf`, 'application/dxf');
    setLastMessage('Exported AutoCAD DXF drawing.');
  };

  const handleExportJson = () => {
    downloadBlob(
      JSON.stringify(project, null, 2),
      `${safeFileSlug(project.name)}.json`,
      'application/json'
    );
    setLastMessage('Exported JSON project backup.');
  };

  const handleExportPng = () => {
    const canvas = exportCanvasRef.current;
    if (!canvas) return;
    canvas.toBlob((blob) => {
      if (blob) {
        downloadBlob(blob, `${safeFileSlug(project.name)}.png`, 'image/png');
        setLastMessage('Exported PNG viewport snapshot.');
      }
    });
  };

  const handleExportCsv = () => {
    const takeoff = computeMaterialTakeoff(project.entities);
    const lines: string[] = [
      `Design,${JSON.stringify(project.name)}`,
      `Code,${JSON.stringify(project.projectCode)}`,
      `Revision,${JSON.stringify(project.revision)}`,
      `Facility,${JSON.stringify(project.facility)}`,
      '',
      'Detector Compliance',
      'Detector Name,Zone,Measured (uSv/h),Limit (uSv/h),Margin (%),Status',
      ...detectorReadings.map(
        (r) =>
          `${JSON.stringify(r.detector.name)},${r.detector.zone},${r.doseUSvH.toFixed(4)},${r.detector.limitUSvH},${r.marginPct.toFixed(1)},${r.status.toUpperCase()}`
      ),
      '',
      'Material Takeoff (BOM)',
      'Material,Count,Length (m),Volume (m3),Estimated Mass (kg),Est Cost (USD)',
      ...takeoff.map(
        (t) =>
          `${JSON.stringify(t.materialName)},${t.count},${t.totalLengthM.toFixed(2)},${t.totalVolumeM3.toFixed(3)},${t.estimatedMassKg.toFixed(1)},${t.estimatedCostUsd.toFixed(0)}`
      ),
    ];
    downloadBlob(lines.join('\n'), `${safeFileSlug(project.name)}-report.csv`, 'text/csv;charset=utf-8');
    setLastMessage('Exported Dose & BOM CSV report.');
  };

  const handleExportTxt = () => {
    const takeoff = computeMaterialTakeoff(project.entities);
    const totalMass = takeoff.reduce((s, r) => s + r.estimatedMassKg, 0);
    const totalCost = takeoff.reduce((s, r) => s + r.estimatedCostUsd, 0);
    const barriers = project.entities.filter(
      (e) => e.kind === 'wall' || e.kind === 'opening' || e.kind === 'block'
    );
    const out: string[] = [
      '====================================================================',
      `RADCAD RADIATION SHIELDING REPORT`,
      '====================================================================',
      `Design Name : ${project.name}`,
      `Drawing No  : ${project.projectCode}  (Rev ${project.revision})`,
      `Facility    : ${project.facility}`,
      `Author      : ${project.author}`,
      `Date        : ${new Date().toISOString().slice(0, 10)}`,
      '',
      '--- DETECTOR COMPLIANCE ---',
      ...detectorReadings.map(
        (r) =>
          `  ${r.detector.name.padEnd(26)} | ${r.detector.zone.padEnd(10)} | ${formatDose(r.doseUSvH, project.settings.doseUnit).padStart(14)} / ${formatDose(r.detector.limitUSvH, project.settings.doseUnit).padEnd(12)} | ${r.status.toUpperCase()}`
      ),
      '',
      `--- MATERIAL TAKEOFF (BOM) — Total ${formatMass(totalMass)} / ${formatUsd(totalCost)} ---`,
      ...takeoff.map(
        (t) =>
          `  ${t.materialName.padEnd(28)} | Qty ${String(t.count).padStart(2)} | ${t.totalVolumeM3.toFixed(2).padStart(6)} m3 | ${formatMass(t.estimatedMassKg).padStart(8)} | ${formatUsd(t.estimatedCostUsd).padStart(7)}`
      ),
      '',
      `--- BARRIER SCHEDULE (${barriers.length} items) ---`,
      ...barriers.map((e) => {
        const mat = MATERIALS[e.materialId].shortName;
        if (e.kind === 'wall' || e.kind === 'opening') {
          const len = Math.hypot(e.x2 - e.x1, e.y2 - e.y1);
          return `  ${e.name.padEnd(28)} | ${e.kind.padEnd(7)} | ${mat.padEnd(10)} | ${e.thicknessCm} cm x ${e.heightM.toFixed(1)} m | L=${len.toFixed(2)} m`;
        }
        return `  ${e.name.padEnd(28)} | block   | ${mat.padEnd(10)} | ${e.width.toFixed(2)}x${e.height.toFixed(2)}x${e.elevationM.toFixed(1)} m`;
      }),
    ];
    downloadBlob(out.join('\n'), `${safeFileSlug(project.name)}-report.txt`, 'text/plain;charset=utf-8');
    setLastMessage('Exported formatted TXT engineering report.');
  };

  const heatmapVisible = project.layers.find((l) => l.id === 'heatmap')?.visible ?? true;
  const contoursVisible = project.layers.find((l) => l.id === 'contours')?.visible ?? true;
  const raysVisible = project.layers.find((l) => l.id === 'rays')?.visible ?? true;
  const gridVisible = project.layers.find((l) => l.id === 'grid')?.visible ?? true;

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-[var(--surface-canvas)] text-[var(--text-primary)]">
      <TopBar
        designName={project.name}
        revision={project.revision}
        onChangeDesignName={(name) => setProject((p) => ({ ...p, name }))}
        onOpenProjects={() => setProjectsOpen(true)}
        onImportDxf={() => setImportDxfOpen(true)}
        onSaveProject={handleSaveToLibrary}
        canUndo={past.length > 0}
        canRedo={future.length > 0}
        onUndo={handleUndo}
        onRedo={handleRedo}
        lengthUnit={project.settings.lengthUnit}
        onChangeLengthUnit={(u) => handleUpdateSettings({ lengthUnit: u })}
        theme={project.settings.theme}
        onToggleTheme={() =>
          handleUpdateSettings({ theme: project.settings.theme === 'dark' ? 'light' : 'dark' })
        }
        onExportDxf={handleExportDxf}
        onExportPng={handleExportPng}
        onExportCsv={handleExportCsv}
        onOpenAnalysis={() => handleOpenAnalysis('ncrp')}
        onPrintSheet={handleOpenPrintSheet}
        onExportJson={handleExportJson}
        saveFlash={saveFlash}
      />

      <main className="flex-1 min-h-0 flex flex-col md:flex-row relative overflow-hidden">
        <ToolRail
          activeTool={activeTool}
          onSelectTool={(t) => {
            setActiveTool(t);
            if (viewMode === '3d' && t !== 'select' && t !== 'pan') {
              setViewMode('2d');
              setLastMessage(`Switched to 2D CAD view for ${t} tool.`);
            }
          }}
          activeMaterialId={activeMaterialId}
          onChangeMaterial={handleSelectMaterial}
          activeThicknessCm={activeThicknessCm}
          onChangeThickness={setActiveThicknessCm}
          activeBlockShape={activeBlockShape}
          onChangeBlockShape={setActiveBlockShape}
          activeOpeningType={activeOpeningType}
          onChangeOpeningType={setActiveOpeningType}
          scissorMode={scissorMode}
          onChangeScissorMode={setScissorMode}
          scissorGapM={scissorGapM}
          onChangeScissorGapM={setScissorGapM}
          onClearAll={handleClearAll}
        />

        {/* Central CAD Viewport (2D Plan / 3D Cutaway) */}
        <div className="relative flex-1 min-w-0 min-h-0 flex">
          {/* 2D / 3D View Switcher */}
          <div className="absolute top-2.5 left-2.5 z-20 flex items-center p-0.5 rounded border border-[var(--border-hairline)] bg-[var(--surface-panel)] shadow-md">
            {(['2d', '3d'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => {
                  setViewMode(mode);
                  setLastMessage(
                    mode === '3d' ? 'Switched to 3D cutaway view.' : 'Switched to 2D CAD plan view.'
                  );
                }}
                aria-pressed={viewMode === mode}
                className={`px-2.5 py-1 text-[11px] font-mono font-semibold rounded transition-colors ${
                  viewMode === mode
                    ? 'bg-sky-500 text-white'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {mode.toUpperCase()}
              </button>
            ))}
          </div>

          {viewMode === '2d' ? (
            <>
              <CadCanvas
                project={project}
                scene={scene}
                detectorReadings={detectorReadings}
                camera={camera}
                onChangeCamera={setCamera}
                selectedId={selectedId}
                onSelectId={setSelectedId}
                activeTool={activeTool}
                activeMaterialId={activeMaterialId}
                activeThicknessCm={activeThicknessCm}
                activeBlockShape={activeBlockShape}
                activeOpeningType={activeOpeningType}
                onAddEntity={handleAddEntity}
                onUpdateEntityLive={handleUpdateEntityLive}
                onCommitHistory={handleCommitLiveHistory}
                onCursorInfo={(w, d) => {
                  setCursorWorld(w);
                  setCursorDoseUSvH(d);
                }}
                onStatusMessage={setLastMessage}
                exportCanvasRef={exportCanvasRef}
                onResizeViewport={handleResizeViewport}
                scissorMode={scissorMode}
                scissorGapM={scissorGapM}
                onScissorClick={handleScissorClick}
                onScissorLine={handleScissorLine}
                onEraseEntity={handleDeleteEntity}
              />

              <ViewportHud
                heatmapVisible={heatmapVisible}
                contoursVisible={contoursVisible}
                raysVisible={raysVisible}
                onToggleLayer={handleToggleLayerVisible}
                onZoomIn={() =>
                  setCamera((c) => ({ ...c, pixelsPerMeter: Math.min(400, c.pixelsPerMeter * 1.2) }))
                }
                onZoomOut={() =>
                  setCamera((c) => ({ ...c, pixelsPerMeter: Math.max(10, c.pixelsPerMeter * 0.82) }))
                }
                onZoomExtents={handleZoomExtents}
                colormap={project.settings.colormap}
                minDoseUSvH={project.settings.minDoseUSvH}
                maxDoseUSvH={project.settings.maxDoseUSvH}
                doseUnit={project.settings.doseUnit}
                logScale={project.settings.logScale}
                exceedCount={exceedCount}
                detectorCount={detectorReadings.length}
              />
            </>
          ) : (
            <Viewport3D
              project={project}
              scene={scene}
              detectorReadings={detectorReadings}
              selectedId={selectedId}
              onSelectId={setSelectedId}
              exportCanvasRef={exportCanvasRef}
            />
          )}

          {/* Mobile inspector toggle button */}
          <button
            type="button"
            onClick={() => setRightOpenMobile((v) => !v)}
            aria-label={rightOpenMobile ? 'Close inspector panel' : 'Open inspector panel'}
            className="md:hidden absolute bottom-3 right-3 z-20 flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded border border-[var(--border-hairline)] bg-[var(--surface-panel)] shadow-lg text-[var(--text-primary)]"
          >
            {rightOpenMobile ? (
              <>
                <PanelRightClose className="w-4 h-4" />
                Close
              </>
            ) : (
              <>
                <PanelRightOpen className="w-4 h-4" />
                Inspector
              </>
            )}
          </button>
        </div>

        {/* Right Docked Inspector / Layers / BOM Panel */}
        <div
          className={`${
            rightOpenMobile ? 'flex max-h-[52vh]' : 'hidden'
          } md:flex md:max-h-none shrink-0`}
        >
          <RightPanel
            project={project}
            selectedEntity={selectedEntity}
            detectorReadings={detectorReadings}
            activeTab={activeTab}
            onChangeTab={setActiveTab}
            onUpdateEntity={handleUpdateEntity}
            onDeleteEntity={handleDeleteEntity}
            onDuplicateEntity={handleDuplicateEntity}
            onRotateEntity90={handleRotateEntity90}
            onCenterEntity={handleCenterEntity}
            onSplitEntity={handleSplitEntityHalf}
            onAutoShield={handleAutoShield}
            onOpenReport={handleOpenPrintSheet}
            onOpenAnalysis={handleOpenAnalysis}
            onSelectEntity={setSelectedId}
            onFocusEntity={handleFocusEntity}
            onUpdateProjectMeta={(patch) =>
              setProject((prev) => ({ ...prev, ...patch, updatedAt: new Date().toISOString() }))
            }
            onUpdateSettings={handleUpdateSettings}
            onToggleLayerVisible={handleToggleLayerVisible}
            onToggleLayerLocked={handleToggleLayerLocked}
          />
        </div>
      </main>

      <CommandBar
        cursorWorld={cursorWorld}
        cursorDoseUSvH={cursorDoseUSvH}
        lengthUnit={project.settings.lengthUnit}
        doseUnit={project.settings.doseUnit}
        gridVisible={gridVisible}
        gridSnap={project.settings.gridSnap}
        orthoMode={project.settings.orthoMode}
        osnap={project.settings.osnap}
        onToggleGrid={() => handleToggleLayerVisible('grid')}
        onToggleSnap={() => handleUpdateSettings({ gridSnap: !project.settings.gridSnap })}
        onToggleOrtho={() => handleUpdateSettings({ orthoMode: !project.settings.orthoMode })}
        onToggleOsnap={() => handleUpdateSettings({ osnap: !project.settings.osnap })}
        lastMessage={lastMessage}
        onExecuteCommand={handleExecuteCommand}
      />

      <ProjectModal
        open={projectsOpen}
        onClose={() => setProjectsOpen(false)}
        savedProjects={savedProjects}
        currentProjectId={project.id}
        onLoadProject={handleLoadProject}
        onDeleteSaved={handleDeleteSaved}
        onImportJson={handleLoadProject}
        onOpenImportDxf={() => setImportDxfOpen(true)}
      />

      <ImportDxfModal
        open={importDxfOpen}
        onClose={() => setImportDxfOpen(false)}
        onApply={handleApplyDxfImport}
      />

      <PrintSheetModal
        open={printOpen}
        onClose={() => setPrintOpen(false)}
        project={project}
        detectorReadings={detectorReadings}
        snapshotUrl={printSnapshotUrl}
        onExportCsv={handleExportCsv}
        onExportTxt={handleExportTxt}
      />

      <DoseAnalysisModal
        open={analysisOpen}
        onClose={() => setAnalysisOpen(false)}
        initialTab={analysisTab}
        project={project}
        detectorReadings={detectorReadings}
        onAutoShield={handleAutoShield}
      />
    </div>
  );
}
