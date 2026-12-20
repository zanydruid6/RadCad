import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { ChevronDown, ChevronUp, Grid3x3, Radiation, Sparkles } from 'lucide-react';
import { computeBoundingBox } from '../cad/geometry';
import { MATERIALS } from '../cad/materials';
import {
  CompiledScene,
  evaluateDoseAtPoint,
  intersectBlock,
  intersectThickSegment,
} from '../cad/physics';
import { sampleColormap } from '../cad/renderer';
import {
  CadEntity,
  DesignProject,
  DetectorReading,
  MaterialId,
} from '../cad/types';

interface Viewport3DProps {
  project: DesignProject;
  scene: CompiledScene;
  detectorReadings: DetectorReading[];
  selectedId: string | null;
  onSelectId: (id: string | null) => void;
  exportCanvasRef: React.MutableRefObject<HTMLCanvasElement | null>;
}

type CamPreset = 'iso' | 'top' | 'front';

const MATERIAL_PBR: Record<
  MaterialId,
  { color: number; roughness: number; metalness: number; opacity?: number }
> = {
  lead: { color: 0x526174, roughness: 0.42, metalness: 0.72 },
  concrete: { color: 0x9aa3ad, roughness: 0.9, metalness: 0.04 },
  barite_concrete: { color: 0x8d8f86, roughness: 0.92, metalness: 0.05 },
  steel: { color: 0x6b7c8f, roughness: 0.32, metalness: 0.85 },
  tungsten: { color: 0x454f5d, roughness: 0.28, metalness: 0.88 },
  borated_hdpe: { color: 0x2d6a8e, roughness: 0.52, metalness: 0.06 },
  lead_glass: { color: 0xf5d47a, roughness: 0.14, metalness: 0.05, opacity: 0.48 },
  water: { color: 0x38bdf8, roughness: 0.18, metalness: 0.05, opacity: 0.42 },
  drywall: { color: 0xd6d9de, roughness: 0.86, metalness: 0.02 },
};

function detectSoftwareGl(renderer: THREE.WebGLRenderer): boolean {
  try {
    const gl = renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (ext) {
      const info = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '');
      if (/SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(info)) return true;
    }
    const base = String(gl.getParameter(gl.RENDERER) || '');
    if (/SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(base)) return true;
  } catch {
    // Default hardware path
  }
  return false;
}

function disposeObjectTree(root: THREE.Object3D) {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) {
      mesh.geometry.dispose();
    }
    const mat = mesh.material;
    if (mat) {
      if (Array.isArray(mat)) {
        mat.forEach((m) => {
          const std = m as THREE.MeshStandardMaterial;
          if (std.map) std.map.dispose();
          m.dispose();
        });
      } else {
        const std = mat as THREE.MeshStandardMaterial;
        if (std.map) std.map.dispose();
        mat.dispose();
      }
    }
  });
}

function clearGroup(group: THREE.Group) {
  while (group.children.length > 0) {
    const child = group.children[0];
    group.remove(child);
    disposeObjectTree(child);
  }
}

export function Viewport3D({
  project,
  scene: cadScene,
  detectorReadings,
  selectedId,
  onSelectId,
  exportCanvasRef,
}: Viewport3DProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const [cutawayHeightM, setCutawayHeightM] = useState(2.2);
  const [showFloorDose, setShowFloorDose] = useState(true);
  const [showBeams, setShowBeams] = useState(true);
  const [showGrid, setShowGrid] = useState(true);
  const [dockOpen, setDockOpen] = useState(true);
  const [activePreset, setActivePreset] = useState<CamPreset>('iso');

  const propsRef = useRef({
    project,
    cadScene,
    detectorReadings,
    selectedId,
    onSelectId,
    cutawayHeightM,
    showFloorDose,
    showBeams,
    showGrid,
  });
  propsRef.current = {
    project,
    cadScene,
    detectorReadings,
    selectedId,
    onSelectId,
    cutawayHeightM,
    showFloorDose,
    showBeams,
    showGrid,
  };

  const apiRef = useRef<{
    rebuildScene: () => void;
    applyTheme: () => void;
    setPreset: (preset: CamPreset) => void;
    requestRender: () => void;
  } | null>(null);

  // Initialize Three.js renderer once
  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    const width = Math.max(240, mount.clientWidth);
    const height = Math.max(240, mount.clientHeight);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    const isSoftwareGl = detectSoftwareGl(renderer);
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.02;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    renderer.domElement.setAttribute('data-testid', 'cad-canvas-3d');
    mount.appendChild(renderer.domElement);
    exportCanvasRef.current = renderer.domElement;

    const threeScene = new THREE.Scene();

    // Neutral architectural RoomEnvironment on every device for crisp metal/concrete reflections
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    const envTarget = pmrem.fromScene(new RoomEnvironment(), 0.04);
    threeScene.environment = envTarget.texture;
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 200);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.minDistance = 2.0;
    controls.maxDistance = 65;

    // Warm key + cool sky/ground fill
    const hemi = new THREE.HemisphereLight(0xcbe0f5, 0x2c3645, 0.85);
    threeScene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff1dc, 1.55);
    keyLight.position.set(12, 18, 10);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.near = 2;
      keyLight.shadow.camera.far = 60;
      const s = 14;
      keyLight.shadow.camera.left = -s;
      keyLight.shadow.camera.right = s;
      keyLight.shadow.camera.top = s;
      keyLight.shadow.camera.bottom = -s;
      keyLight.shadow.bias = -0.0005;
    }
    threeScene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x88b8ea, 0.48);
    rimLight.position.set(-10, 9, -12);
    threeScene.add(rimLight);

    const contentGroup = new THREE.Group();
    threeScene.add(contentGroup);

    const floorGroup = new THREE.Group();
    threeScene.add(floorGroup);

    const pickables: Array<{ mesh: THREE.Object3D; entityId: string }> = [];

    // Reusable scratch vectors for zero-GC updates
    const targetCamPos = new THREE.Vector3();
    const targetLookAt = new THREE.Vector3();
    let camAnimActive = false;

    const getSceneCenterAndRadius = () => {
      const box = computeBoundingBox(propsRef.current.project.entities);
      const cx = (box.minX + box.maxX) * 0.5;
      const cz = -((box.minY + box.maxY) * 0.5); // 2D +Y -> 3D -Z
      const span = Math.max(4, box.maxX - box.minX, box.maxY - box.minY);
      return { cx, cz, span, box };
    };

    const applyTheme = () => {
      const isLight = propsRef.current.project.settings.theme === 'light';
      const bgHex = isLight ? 0xe6edf4 : 0x0d131c;
      threeScene.background = new THREE.Color(bgHex);
      threeScene.fog = new THREE.Fog(bgHex, 24, 85);
      hemi.color.setHex(isLight ? 0xffffff : 0xcbe0f5);
      hemi.groundColor.setHex(isLight ? 0x94a3b8 : 0x222c38);
      hemi.intensity = isLight ? 0.95 : 0.78;
    };

    const setPreset = (preset: CamPreset, instant = false) => {
      const { cx, cz, span } = getSceneCenterAndRadius();
      const d = span * 1.15;
      if (preset === 'top') {
        targetCamPos.set(cx, Math.max(8, d * 1.25), cz + 0.01);
      } else if (preset === 'front') {
        targetCamPos.set(cx, Math.max(3.5, d * 0.42), cz + d * 1.12);
      } else {
        targetCamPos.set(cx + d * 0.78, Math.max(5.5, d * 0.72), cz + d * 0.85);
      }
      targetLookAt.set(cx, 0.8, cz);
      if (instant || isSoftwareGl) {
        camera.position.copy(targetCamPos);
        controls.target.copy(targetLookAt);
        controls.update();
        camAnimActive = false;
      } else {
        camAnimActive = true;
      }
      requestRender();
    };

    // On-demand render + WebGL fenceSync readiness on software WebGL
    let rafId = 0;
    let renderRequested = false;
    let lastTs = performance.now();
    let syncTimer: number | null = null;
    let disposed = false;

    const afterDraw = () => {
      if (!isSoftwareGl || disposed) return;
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (!gl || typeof gl.fenceSync !== 'function') return;
      try {
        const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        if (!fence) return;
        const poll = () => {
          if (disposed) {
            try {
              gl.deleteSync(fence);
            } catch {
              // ignore
            }
            return;
          }
          const status = gl.clientWaitSync(fence, 0, 0);
          if (status === gl.TIMEOUT_EXPIRED) {
            syncTimer = window.setTimeout(poll, 16);
          } else {
            try {
              gl.deleteSync(fence);
            } catch {
              // ignore
            }
            syncTimer = null;
          }
        };
        if (syncTimer !== null) window.clearTimeout(syncTimer);
        syncTimer = window.setTimeout(poll, 8);
      } catch {
        // Fallback if WebGL1
      }
    };

    const tick = (ts: number) => {
      rafId = 0;
      if (disposed) return;
      const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
      lastTs = ts;
      renderRequested = false;

      let needMore = false;
      if (camAnimActive) {
        camera.position.x = THREE.MathUtils.damp(camera.position.x, targetCamPos.x, 7, dt);
        camera.position.y = THREE.MathUtils.damp(camera.position.y, targetCamPos.y, 7, dt);
        camera.position.z = THREE.MathUtils.damp(camera.position.z, targetCamPos.z, 7, dt);
        controls.target.x = THREE.MathUtils.damp(controls.target.x, targetLookAt.x, 7, dt);
        controls.target.y = THREE.MathUtils.damp(controls.target.y, targetLookAt.y, 7, dt);
        controls.target.z = THREE.MathUtils.damp(controls.target.z, targetLookAt.z, 7, dt);
        if (
          camera.position.distanceToSquared(targetCamPos) < 0.005 &&
          controls.target.distanceToSquared(targetLookAt) < 0.005
        ) {
          camAnimActive = false;
        } else {
          needMore = true;
        }
      }

      if (controls.update()) {
        needMore = true;
      }

      renderer.render(threeScene, camera);
      afterDraw();

      if (needMore) {
        requestRender();
      }
    };

    const requestRender = () => {
      if (disposed || renderRequested) return;
      renderRequested = true;
      rafId = requestAnimationFrame(tick);
    };

    const onControlsStart = () => {
      camAnimActive = false;
    };
    controls.addEventListener('start', onControlsStart);
    controls.addEventListener('change', requestRender);

    const buildFloorHeatmapTexture = (
      minX: number,
      maxX: number,
      minY: number,
      maxY: number
    ): THREE.CanvasTexture => {
      const { project: proj, cadScene: compiled } = propsRef.current;
      const res = 128;
      const off = document.createElement('canvas');
      off.width = res;
      off.height = res;
      const ctx = off.getContext('2d')!;
      const img = ctx.createImageData(res, res);
      const data = img.data;

      const { colormap, logScale, minDoseUSvH, maxDoseUSvH, useBuildup } = proj.settings;
      const logMin = Math.log10(Math.max(1e-4, minDoseUSvH));
      const logMax = Math.log10(Math.max(logMin + 0.1, maxDoseUSvH));
      const isLight = proj.settings.theme === 'light';

      for (let py = 0; py < res; py++) {
        // Flip V so canvas top matches world +Y (-Z in 3D)
        const ty = 1 - py / (res - 1);
        const wy = minY + ty * (maxY - minY);
        for (let px = 0; px < res; px++) {
          const tx = px / (res - 1);
          const wx = minX + tx * (maxX - minX);
          const dose =
            compiled.sources.length > 0
              ? evaluateDoseAtPoint(wx, wy, compiled, useBuildup, false).totalUSvH
              : 0;
          let t = 0;
          if (dose > 0) {
            if (logScale) {
              t = (Math.log10(Math.max(1e-4, dose)) - logMin) / Math.max(1e-4, logMax - logMin);
            } else {
              t = (dose - minDoseUSvH) / Math.max(1e-4, maxDoseUSvH - minDoseUSvH);
            }
          }
          t = Math.max(0, Math.min(1, t));
          const [r, g, b] = sampleColormap(t, colormap);
          const idx = (py * res + px) * 4;
          data[idx] = r;
          data[idx + 1] = g;
          data[idx + 2] = b;
          const alpha = compiled.sources.length === 0 ? 0 : isLight ? 185 : 210;
          data[idx + 3] = Math.round(alpha * (0.28 + 0.72 * t));
        }
      }

      ctx.putImageData(img, 0, 0);
      const tex = new THREE.CanvasTexture(off);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
      tex.needsUpdate = true;
      return tex;
    };

    const rebuildScene = () => {
      clearGroup(contentGroup);
      clearGroup(floorGroup);
      pickables.length = 0;

      const {
        project: proj,
        cadScene: compiled,
        detectorReadings: readings,
        selectedId: selId,
        cutawayHeightM: cutH,
        showFloorDose: floorDoseOn,
        showBeams: beamsOn,
        showGrid: gridOn,
      } = propsRef.current;

      const isLight = proj.settings.theme === 'light';
      const { cx, cz, span, box } = getSceneCenterAndRadius();
      const pad = Math.max(2.5, span * 0.35);
      const minX = box.minX - pad;
      const maxX = box.maxX + pad;
      const minY = box.minY - pad;
      const maxY = box.maxY + pad;
      const floorW = maxX - minX;
      const floorD = maxY - minY;
      const floorCx = (minX + maxX) * 0.5;
      const floorCz = -((minY + maxY) * 0.5);

      // Base structural floor slab
      const slabGeo = new THREE.BoxGeometry(floorW, 0.14, floorD);
      const slabMat = new THREE.MeshStandardMaterial({
        color: isLight ? 0xdbe3ec : 0x17202c,
        roughness: 0.92,
        metalness: 0.05,
      });
      const slab = new THREE.Mesh(slabGeo, slabMat);
      slab.position.set(floorCx, -0.07, floorCz);
      slab.receiveShadow = true;
      floorGroup.add(slab);

      // Draped dose heatmap plane
      if (floorDoseOn) {
        const heatTex = buildFloorHeatmapTexture(minX, maxX, minY, maxY);
        const heatGeo = new THREE.PlaneGeometry(floorW - 0.04, floorD - 0.04);
        const heatMat = new THREE.MeshBasicMaterial({
          map: heatTex,
          transparent: true,
          opacity: 0.88,
          depthWrite: false,
        });
        const heatMesh = new THREE.Mesh(heatGeo, heatMat);
        heatMesh.rotation.x = -Math.PI / 2;
        heatMesh.position.set(floorCx, 0.006, floorCz);
        floorGroup.add(heatMesh);
      }

      // Drafting grid
      if (gridOn) {
        const gridSize = Math.ceil(Math.max(floorW, floorD));
        const divisions = Math.min(60, Math.max(8, Math.round(gridSize / Math.max(0.5, proj.settings.gridSpacingM))));
        const grid = new THREE.GridHelper(
          gridSize,
          divisions,
          isLight ? 0x64748b : 0x334155,
          isLight ? 0x94a3b8 : 0x1e293b
        );
        grid.position.set(cx, 0.012, cz);
        const gm = grid.material as THREE.Material;
        gm.transparent = true;
        gm.opacity = isLight ? 0.35 : 0.42;
        floorGroup.add(grid);
      }

      const registerPickable = (mesh: THREE.Object3D, entity: CadEntity) => {
        mesh.userData.entityId = entity.id;
        pickables.push({ mesh, entityId: entity.id });
      };

      // Walls
      for (const wObs of compiled.walls) {
        const w = wObs.entity;
        const len = wObs.lengthM;
        const thickM = Math.max(0.03, w.thicknessCm / 100);
        const h = Math.max(0.15, Math.min(w.heightM, cutH));
        const midX = (w.x1 + w.x2) * 0.5;
        const midZ = -((w.y1 + w.y2) * 0.5);
        const angle = Math.atan2(w.y2 - w.y1, w.x2 - w.x1);
        const pbr = MATERIAL_PBR[w.materialId];
        const isSel = w.id === selId;

        const group = new THREE.Group();
        group.position.set(midX, 0, midZ);
        group.rotation.y = angle;

        const bodyGeo = new THREE.BoxGeometry(len, h, thickM);
        const bodyMat = new THREE.MeshStandardMaterial({
          color: isSel ? 0x38bdf8 : pbr.color,
          roughness: pbr.roughness,
          metalness: pbr.metalness,
        });
        const bodyMesh = new THREE.Mesh(bodyGeo, bodyMat);
        bodyMesh.position.y = h * 0.5;
        bodyMesh.castShadow = true;
        bodyMesh.receiveShadow = true;
        group.add(bodyMesh);
        registerPickable(bodyMesh, w);

        // Crisp cutaway cap strip along top
        const capGeo = new THREE.BoxGeometry(len + 0.008, 0.028, thickM + 0.012);
        const capMat = isSel
          ? new THREE.MeshStandardMaterial({
              color: 0x38bdf8,
              emissive: 0x0284c7,
              emissiveIntensity: 0.35,
              roughness: 0.4,
              metalness: 0.2,
            })
          : new THREE.MeshStandardMaterial({
              color: new THREE.Color(
                isLight ? MATERIALS[w.materialId].strokeLight : MATERIALS[w.materialId].strokeDark
              ).getHex(),
              roughness: 0.55,
              metalness: 0.2,
            });
        const capMesh = new THREE.Mesh(capGeo, capMat);
        capMesh.position.y = h + 0.014;
        group.add(capMesh);

        contentGroup.add(group);
      }

      // Openings (doors / lead-glass windows)
      for (const oObs of compiled.openings) {
        const op = oObs.entity;
        if (op.kind !== 'opening') continue;
        const len = oObs.lengthM;
        const thickM = Math.max(0.06, op.thicknessCm / 100);
        const h = Math.max(0.2, Math.min(op.heightM, cutH));
        const midX = (op.x1 + op.x2) * 0.5;
        const midZ = -((op.y1 + op.y2) * 0.5);
        const angle = Math.atan2(op.y2 - op.y1, op.x2 - op.x1);
        const isSel = op.id === selId;
        const isWindow = op.openingType === 'window';

        const group = new THREE.Group();
        group.position.set(midX, 0, midZ);
        group.rotation.y = angle;

        if (isWindow) {
          // Sill base + translucent amber lead glass panel
          const sillH = Math.min(0.85, h * 0.45);
          const sillGeo = new THREE.BoxGeometry(len, sillH, thickM + 0.08);
          const sillMat = new THREE.MeshStandardMaterial({
            color: 0x334155,
            roughness: 0.5,
            metalness: 0.65,
          });
          const sill = new THREE.Mesh(sillGeo, sillMat);
          sill.position.y = sillH * 0.5;
          group.add(sill);

          const glassH = Math.max(0.15, h - sillH);
          const glassGeo = new THREE.BoxGeometry(len - 0.04, glassH, Math.max(0.03, thickM));
          const glassMat = new THREE.MeshStandardMaterial({
            color: isSel ? 0x38bdf8 : 0xf6c95e,
            roughness: 0.14,
            metalness: 0.08,
            transparent: true,
            opacity: 0.52,
            depthWrite: false,
          });
          const glass = new THREE.Mesh(glassGeo, glassMat);
          glass.position.y = sillH + glassH * 0.5;
          group.add(glass);
          registerPickable(glass, op);
        } else {
          // Shielded door leaf + frame bar
          const doorGeo = new THREE.BoxGeometry(len, h, thickM + 0.05);
          const doorMat = new THREE.MeshStandardMaterial({
            color: isSel ? 0x38bdf8 : 0x475569,
            roughness: 0.36,
            metalness: 0.78,
          });
          const door = new THREE.Mesh(doorGeo, doorMat);
          door.position.y = h * 0.5;
          door.castShadow = true;
          group.add(door);
          registerPickable(door, op);

          // Handle accent bar
          const handleGeo = new THREE.BoxGeometry(0.12, 0.04, thickM + 0.12);
          const handleMat = new THREE.MeshStandardMaterial({
            color: 0xf59e0b,
            roughness: 0.35,
            metalness: 0.6,
          });
          const handle = new THREE.Mesh(handleGeo, handleMat);
          handle.position.set(len * 0.32, Math.min(1.0, h * 0.52), 0);
          group.add(handle);
        }

        contentGroup.add(group);
      }

      // Blocks & Cylinders
      for (const b of compiled.blocks) {
        const h = Math.max(0.15, Math.min(b.elevationM, cutH));
        const pbr = MATERIAL_PBR[b.materialId];
        const isSel = b.id === selId;
        const mat = new THREE.MeshStandardMaterial({
          color: isSel ? 0x38bdf8 : pbr.color,
          roughness: pbr.roughness,
          metalness: pbr.metalness,
          transparent: Boolean(pbr.opacity),
          opacity: pbr.opacity ?? 1,
          depthWrite: !pbr.opacity,
        });
        const geo =
          b.shape === 'circle'
            ? new THREE.CylinderGeometry(b.width * 0.5, b.width * 0.5, h, 24)
            : new THREE.BoxGeometry(b.width, h, b.height);
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(b.x, h * 0.5, -b.y);
        mesh.rotation.y = (b.rotationDeg * Math.PI) / 180;
        mesh.castShadow = !pbr.opacity;
        mesh.receiveShadow = true;
        contentGroup.add(mesh);
        registerPickable(mesh, b);
      }

      // Radiation Sources (pedestal + housing + beacon + collimated beam cone)
      for (const s of compiled.sources) {
        const isSel = s.id === selId;
        const group = new THREE.Group();
        group.position.set(s.x, 0, -s.y);

        const baseGeo = new THREE.CylinderGeometry(0.28, 0.34, 0.08, 20);
        const baseMat = new THREE.MeshStandardMaterial({
          color: 0x334155,
          roughness: 0.45,
          metalness: 0.72,
        });
        const base = new THREE.Mesh(baseGeo, baseMat);
        base.position.y = 0.04;
        group.add(base);

        const postH = Math.min(1.15, cutH * 0.55);
        const postGeo = new THREE.CylinderGeometry(0.055, 0.075, postH, 12);
        const post = new THREE.Mesh(postGeo, baseMat);
        post.position.y = 0.08 + postH * 0.5;
        group.add(post);

        const headGeo = new THREE.CylinderGeometry(0.18, 0.22, 0.26, 16);
        const headMat = new THREE.MeshStandardMaterial({
          color: isSel ? 0x38bdf8 : 0x1e293b,
          roughness: 0.35,
          metalness: 0.78,
        });
        const head = new THREE.Mesh(headGeo, headMat);
        head.position.y = 0.08 + postH + 0.11;
        head.castShadow = true;
        group.add(head);
        registerPickable(head, s);

        const orbGeo = new THREE.SphereGeometry(0.12, 16, 16);
        const orbMat = new THREE.MeshStandardMaterial({
          color: 0xfbbf24,
          emissive: 0xf59e0b,
          emissiveIntensity: 0.9,
          roughness: 0.2,
          metalness: 0.1,
        });
        const orb = new THREE.Mesh(orbGeo, orbMat);
        orb.position.y = 0.08 + postH + 0.26;
        group.add(orb);
        registerPickable(orb, s);

        // Collimated beam cone — clip length to first intersected barrier along centerline so it doesn't poke through walls
        if (beamsOn && s.collimated) {
          const maxConeLen = Math.min(8, Math.max(3.5, span * 0.55));
          const rad = (s.beamAngleDeg * Math.PI) / 180;
          const endX = s.x + Math.cos(rad) * maxConeLen;
          const endY = s.y + Math.sin(rad) * maxConeLen;
          let coneLen = maxConeLen;
          for (const wObs of compiled.walls) {
            const hit = intersectThickSegment(s.x, s.y, endX, endY, wObs);
            if (hit && hit.t0 > 0.02) {
              coneLen = Math.min(coneLen, hit.t0 * maxConeLen + 0.04);
            }
          }
          for (const blk of compiled.blocks) {
            const hit = intersectBlock(s.x, s.y, endX, endY, blk);
            if (hit && hit.t0 > 0.02) {
              coneLen = Math.min(coneLen, hit.t0 * maxConeLen + 0.08);
            }
          }
          coneLen = Math.max(0.5, coneLen);

          const halfSpreadRad = ((Math.min(110, s.beamSpreadDeg) * 0.5) * Math.PI) / 180;
          const endRadius = Math.tan(halfSpreadRad) * coneLen;
          const coneGeo = new THREE.ConeGeometry(endRadius, coneLen, 28, 1, true);
          // Point apex at origin and extend along +X before rotating by beamAngleDeg
          coneGeo.translate(0, -coneLen * 0.5, 0);
          coneGeo.rotateZ(Math.PI / 2);
          const coneMat = new THREE.MeshBasicMaterial({
            color: 0xf59e0b,
            transparent: true,
            opacity: 0.2,
            side: THREE.DoubleSide,
            depthWrite: false,
          });
          const cone = new THREE.Mesh(coneGeo, coneMat);
          cone.position.y = 0.08 + postH + 0.11;
          cone.rotation.y = rad;
          group.add(cone);
        }

        contentGroup.add(group);
      }

      // Survey Detectors (stand + housing + pass/warn/exceed cap)
      for (const r of readings) {
        const d = r.detector;
        const isSel = d.id === selId;
        const statusColor =
          r.status === 'exceed'
            ? 0xef4444
            : r.status === 'warning'
              ? 0xf59e0b
              : 0x10b981;

        const group = new THREE.Group();
        group.position.set(d.x, 0, -d.y);

        const footGeo = new THREE.CylinderGeometry(0.18, 0.22, 0.06, 16);
        const metalMat = new THREE.MeshStandardMaterial({
          color: 0x475569,
          roughness: 0.42,
          metalness: 0.72,
        });
        const foot = new THREE.Mesh(footGeo, metalMat);
        foot.position.y = 0.03;
        group.add(foot);

        const stemH = Math.min(1.05, cutH * 0.5);
        const stemGeo = new THREE.CylinderGeometry(0.035, 0.04, stemH, 10);
        const stem = new THREE.Mesh(stemGeo, metalMat);
        stem.position.y = 0.06 + stemH * 0.5;
        group.add(stem);

        const probeGeo = new THREE.BoxGeometry(0.24, 0.22, 0.2);
        const probeMat = new THREE.MeshStandardMaterial({
          color: isSel ? 0x38bdf8 : 0x1e293b,
          roughness: 0.38,
          metalness: 0.55,
        });
        const probe = new THREE.Mesh(probeGeo, probeMat);
        probe.position.y = 0.06 + stemH + 0.1;
        group.add(probe);
        registerPickable(probe, d);

        const capGeo = new THREE.CylinderGeometry(0.11, 0.11, 0.07, 16);
        const capMat = new THREE.MeshStandardMaterial({
          color: statusColor,
          emissive: statusColor,
          emissiveIntensity: 0.65,
          roughness: 0.25,
          metalness: 0.15,
        });
        const cap = new THREE.Mesh(capGeo, capMat);
        cap.position.y = 0.06 + stemH + 0.24;
        group.add(cap);
        registerPickable(cap, d);

        // Floor ring indicator
        const ringGeo = new THREE.RingGeometry(0.26, 0.33, 28);
        const ringMat = new THREE.MeshBasicMaterial({
          color: statusColor,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.72,
          depthWrite: false,
        });
        const ring = new THREE.Mesh(ringGeo, ringMat);
        ring.rotation.x = -Math.PI / 2;
        ring.position.y = 0.018;
        group.add(ring);

        contentGroup.add(group);
      }

      requestRender();
    };

    // Click-to-select via raycaster (ignore orbit drags)
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    let downX = 0;
    let downY = 0;

    const onPointerDown = (e: PointerEvent) => {
      downX = e.clientX;
      downY = e.clientY;
    };
    const onPointerUp = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 6) return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObjects(
        pickables.map((p) => p.mesh),
        false
      );
      if (hits.length > 0) {
        const eid = hits[0].object.userData.entityId as string | undefined;
        propsRef.current.onSelectId(eid || null);
      } else {
        propsRef.current.onSelectId(null);
      }
    };
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect || rect.width < 10 || rect.height < 10) return;
      camera.aspect = rect.width / rect.height;
      camera.updateProjectionMatrix();
      renderer.setSize(rect.width, rect.height, false);
      requestRender();
    });
    ro.observe(mount);

    apiRef.current = {
      rebuildScene,
      applyTheme,
      setPreset: (preset) => setPreset(preset, false),
      requestRender,
    };

    applyTheme();
    rebuildScene();
    setPreset('iso', true);

    return () => {
      disposed = true;
      ro.disconnect();
      if (rafId) cancelAnimationFrame(rafId);
      if (syncTimer !== null) window.clearTimeout(syncTimer);
      controls.removeEventListener('start', onControlsStart);
      controls.removeEventListener('change', requestRender);
      controls.dispose();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      clearGroup(contentGroup);
      clearGroup(floorGroup);
      threeScene.environment = null;
      envTarget.dispose();
      renderer.dispose();
      if (mount.contains(renderer.domElement)) {
        mount.removeChild(renderer.domElement);
      }
      apiRef.current = null;
    };
  }, [exportCanvasRef]);

  // Rebuild geometry & floor dose texture whenever scene/controls change
  useEffect(() => {
    apiRef.current?.applyTheme();
    apiRef.current?.rebuildScene();
  }, [project, cadScene, detectorReadings, selectedId, cutawayHeightM, showFloorDose, showBeams, showGrid]);

  const handlePreset = (p: CamPreset) => {
    setActivePreset(p);
    apiRef.current?.setPreset(p);
  };

  return (
    <div className="relative flex-1 min-w-0 min-h-0 overflow-hidden bg-[var(--surface-canvas)]">
      <div ref={mountRef} className="w-full h-full" />

      {/* Single collapsible bottom-center control dock (solid surface, no backdrop-blur over WebGL) */}
      <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center max-w-[96%]">
        {dockOpen ? (
          <div className="flex items-center flex-nowrap gap-2 px-3 py-1.5 rounded border border-[var(--border-hairline)] bg-[var(--surface-panel)] shadow-lg text-xs whitespace-nowrap overflow-x-auto max-w-full">
            <label className="flex items-center gap-1.5 shrink-0">
              <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                Cutaway
              </span>
              <input
                type="range"
                min={0.5}
                max={4.0}
                step={0.1}
                value={cutawayHeightM}
                onChange={(e) => setCutawayHeightM(Number(e.target.value))}
                aria-label="3D cutaway wall height"
                className="w-20"
              />
              <span className="font-mono text-[11px] tabular-nums text-[var(--text-primary)] w-8 text-right">
                {cutawayHeightM.toFixed(1)}m
              </span>
            </label>

            <div className="h-4 w-px bg-[var(--border-hairline)] shrink-0" />

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setShowFloorDose((v) => !v)}
                aria-pressed={showFloorDose}
                className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium transition-colors ${
                  showFloorDose
                    ? 'bg-amber-500/20 text-amber-400'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Radiation className="w-3.5 h-3.5" />
                Dose
              </button>
              <button
                type="button"
                onClick={() => setShowBeams((v) => !v)}
                aria-pressed={showBeams}
                className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium transition-colors ${
                  showBeams
                    ? 'bg-sky-500/20 text-sky-400'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                Beams
              </button>
              <button
                type="button"
                onClick={() => setShowGrid((v) => !v)}
                aria-pressed={showGrid}
                className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium transition-colors ${
                  showGrid
                    ? 'bg-sky-500/20 text-sky-400'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Grid3x3 className="w-3.5 h-3.5" />
                Grid
              </button>
            </div>

            <div className="h-4 w-px bg-[var(--border-hairline)] shrink-0" />

            <div className="flex items-center gap-1 shrink-0">
              {(['iso', 'top', 'front'] as CamPreset[]).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => handlePreset(p)}
                  className={`px-2 py-1 rounded text-[11px] font-medium capitalize transition-colors ${
                    activePreset === p
                      ? 'bg-sky-500 text-white'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-panel-alt)]'
                  }`}
                >
                  {p === 'iso' ? 'Iso' : p === 'top' ? 'Top' : 'Front'}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setDockOpen(false)}
              aria-label="Collapse 3D controls"
              title="Hide 3D Controls"
              className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] shrink-0"
            >
              <ChevronDown className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setDockOpen(true)}
            aria-label="Expand 3D controls"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded border border-[var(--border-hairline)] bg-[var(--surface-panel)] shadow-lg text-xs font-medium text-[var(--text-primary)] hover:border-sky-500/60"
          >
            <ChevronUp className="w-3.5 h-3.5 text-sky-400" />
            3D Controls
          </button>
        )}
      </div>
    </div>
  );
}
