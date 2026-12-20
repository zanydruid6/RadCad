import { useMemo, useState } from 'react';
import {
  Activity,
  Calculator,
  Copy,
  Crosshair,
  Eye,
  EyeOff,
  FileText,
  Layers,
  Lock,
  RotateCw,
  Scissors,
  Search,
  ShieldCheck,
  Trash2,
  Unlock,
} from 'lucide-react';
import { ENERGY_ORDER, ENERGY_PRESETS, MATERIAL_ORDER, MATERIALS } from '../cad/materials';
import {
  computeHvlCm,
  computeLeadEquivalentMm,
  computeMaterialTakeoff,
  computeRequiredThicknessCm,
  computeTvlCm,
  formatDose,
  formatLength,
  formatMass,
  formatUsd,
} from '../cad/physics';
import {
  CadEntity,
  ColormapId,
  DesignProject,
  DetectorReading,
  DoseUnit,
  EnergyKey,
  LayerId,
  MaterialId,
  RenderSettings,
  ZoneType,
} from '../cad/types';

export type RightTab = 'properties' | 'layers' | 'report';

interface RightPanelProps {
  project: DesignProject;
  selectedEntity: CadEntity | null;
  detectorReadings: DetectorReading[];
  activeTab: RightTab;
  onChangeTab: (tab: RightTab) => void;
  onUpdateEntity: (id: string, patch: Partial<CadEntity>) => void;
  onDeleteEntity: (id: string) => void;
  onDuplicateEntity: (id: string) => void;
  onRotateEntity90: (id: string) => void;
  onCenterEntity: (id: string) => void;
  onSplitEntity: (id: string) => void;
  onAutoShield: () => void;
  onOpenReport: () => void;
  onOpenAnalysis: (tab?: 'ncrp' | 'compare' | 'decay') => void;
  onSelectEntity: (id: string | null) => void;
  onFocusEntity: (id: string) => void;
  onUpdateProjectMeta: (patch: Partial<Pick<DesignProject, 'name' | 'projectCode' | 'author' | 'facility' | 'revision'>>) => void;
  onUpdateSettings: (patch: Partial<RenderSettings>) => void;
  onToggleLayerVisible: (id: LayerId) => void;
  onToggleLayerLocked: (id: LayerId) => void;
}

export function RightPanel({
  project,
  selectedEntity,
  detectorReadings,
  activeTab,
  onChangeTab,
  onUpdateEntity,
  onDeleteEntity,
  onDuplicateEntity,
  onRotateEntity90,
  onCenterEntity,
  onSplitEntity,
  onAutoShield,
  onOpenReport,
  onOpenAnalysis,
  onSelectEntity,
  onFocusEntity,
  onUpdateProjectMeta,
  onUpdateSettings,
  onToggleLayerVisible,
  onToggleLayerLocked,
}: RightPanelProps) {
  const [search, setSearch] = useState('');

  // Quick shielding thickness calculator state
  const firstSource = project.entities.find((e) => e.kind === 'source');
  const [calcEnergy, setCalcEnergy] = useState<EnergyKey>(
    firstSource && firstSource.kind === 'source' ? firstSource.energyKey : 'xray_120'
  );
  const [calcMat, setCalcMat] = useState<MaterialId>('lead');
  const [calcDose1m, setCalcDose1m] = useState<number>(
    firstSource && firstSource.kind === 'source' ? firstSource.doseRateAt1mUSvH : 2500
  );
  const [calcDist, setCalcDist] = useState<number>(3.0);
  const [calcLimit, setCalcLimit] = useState<number>(0.5);

  const calcResult = useMemo(
    () =>
      computeRequiredThicknessCm({
        doseRateAt1mUSvH: calcDose1m,
        distanceM: calcDist,
        targetLimitUSvH: calcLimit,
        materialId: calcMat,
        energyKey: calcEnergy,
        useBuildup: project.settings.useBuildup,
      }),
    [calcDose1m, calcDist, calcLimit, calcMat, calcEnergy, project.settings.useBuildup]
  );

  const takeoff = useMemo(() => computeMaterialTakeoff(project.entities), [project.entities]);
  const totalMassKg = takeoff.reduce((acc, r) => acc + r.estimatedMassKg, 0);
  const totalCostUsd = takeoff.reduce((acc, r) => acc + r.estimatedCostUsd, 0);
  const exceedCount = detectorReadings.filter((r) => r.status === 'exceed').length;

  const refEnergy: EnergyKey =
    firstSource && firstSource.kind === 'source' ? firstSource.energyKey : 'xray_120';

  const filteredEntities = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return project.entities;
    return project.entities.filter(
      (e) =>
        e.name.toLowerCase().includes(q) ||
        e.kind.toLowerCase().includes(q) ||
        (e.kind === 'label' && e.text.toLowerCase().includes(q))
    );
  }, [project.entities, search]);

  return (
    <aside className="flex flex-col w-full md:w-80 lg:w-[332px] shrink-0 bg-[var(--surface-panel)] border-t md:border-t-0 md:border-l border-[var(--border-hairline)] overflow-hidden">
      {/* Tabs */}
      <div className="flex items-center border-b border-[var(--border-hairline)] shrink-0">
        {(
          [
            { id: 'properties', label: 'Properties' },
            { id: 'layers', label: 'Layers & List' },
            { id: 'report', label: 'Report & BOM' },
          ] as Array<{ id: RightTab; label: string }>
        ).map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onChangeTab(tab.id)}
              aria-selected={active}
              className={`flex-1 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
                active
                  ? 'border-sky-500 text-sky-400 bg-[var(--surface-panel-alt)]/50'
                  : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Scrollable tab body */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
        {activeTab === 'properties' && selectedEntity && (
          <div className="space-y-4">
            {/* Entity header & actions */}
            <div className="flex items-start justify-between gap-2 pb-3 border-b border-[var(--border-hairline)]">
              <div className="min-w-0">
                <div className="text-[11px] font-medium text-sky-400 capitalize">
                  {selectedEntity.kind === 'opening'
                    ? selectedEntity.openingType === 'window'
                      ? 'Viewing Window'
                      : 'Shielded Door'
                    : selectedEntity.kind}
                </div>
                <div className="text-sm font-semibold text-[var(--text-primary)] truncate">
                  {selectedEntity.name}
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => onDuplicateEntity(selectedEntity.id)}
                  aria-label="Duplicate selected element"
                  title="Duplicate (Ctrl+D)"
                  className="p-1.5 rounded border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-panel-alt)]"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteEntity(selectedEntity.id)}
                  aria-label="Delete selected element"
                  title="Delete (Del)"
                  className="p-1.5 rounded border border-[var(--border-hairline)] text-red-400 hover:bg-red-500/15"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Common Design Name & Notes */}
            <div className="space-y-2.5">
              <Field label="Design Name">
                <input
                  type="text"
                  value={selectedEntity.name}
                  onChange={(e) => onUpdateEntity(selectedEntity.id, { name: e.target.value })}
                  className={inputCls}
                />
              </Field>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    onUpdateEntity(selectedEntity.id, { visible: !selectedEntity.visible })
                  }
                  className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 text-xs rounded border border-[var(--border-hairline)] ${
                    selectedEntity.visible
                      ? 'text-[var(--text-primary)] bg-[var(--surface-panel-alt)]'
                      : 'text-[var(--text-muted)]'
                  }`}
                >
                  {selectedEntity.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                  {selectedEntity.visible ? 'Visible' : 'Hidden'}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateEntity(selectedEntity.id, { locked: !selectedEntity.locked })
                  }
                  className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 text-xs rounded border border-[var(--border-hairline)] ${
                    selectedEntity.locked
                      ? 'text-amber-400 border-amber-500/50 bg-amber-500/10'
                      : 'text-[var(--text-primary)] bg-[var(--surface-panel-alt)]'
                  }`}
                >
                  {selectedEntity.locked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                  {selectedEntity.locked ? 'Locked' : 'Unlocked'}
                </button>
              </div>
              <div className="flex items-center gap-2">
                {selectedEntity.kind !== 'detector' && selectedEntity.kind !== 'label' && (
                  <button
                    type="button"
                    disabled={selectedEntity.locked}
                    onClick={() => onRotateEntity90(selectedEntity.id)}
                    className="flex-1 flex items-center justify-center gap-1.5 py-1.5 text-xs rounded border border-[var(--border-hairline)] bg-[var(--surface-panel-alt)] text-[var(--text-primary)] hover:border-sky-500/60 disabled:opacity-40"
                  >
                    <RotateCw className="w-3.5 h-3.5 text-sky-400" />
                    Rotate 90°
                  </button>
                )}
                <button
                  type="button"
                  disabled={selectedEntity.locked}
                  onClick={() => onCenterEntity(selectedEntity.id)}
                  className="flex-1 flex items-center justify-center gap-1.5 py-1.5 text-xs rounded border border-[var(--border-hairline)] bg-[var(--surface-panel-alt)] text-[var(--text-primary)] hover:border-sky-500/60 disabled:opacity-40"
                >
                  <Crosshair className="w-3.5 h-3.5 text-sky-400" />
                  Center Origin
                </button>
              </div>
              {(selectedEntity.kind === 'wall' ||
                selectedEntity.kind === 'opening' ||
                selectedEntity.kind === 'dimension') && (
                <button
                  type="button"
                  disabled={selectedEntity.locked}
                  onClick={() => onSplitEntity(selectedEntity.id)}
                  className="w-full flex items-center justify-center gap-1.5 py-1.5 text-xs rounded border border-red-500/40 bg-red-500/10 text-red-400 hover:bg-red-500/20 disabled:opacity-40"
                >
                  <Scissors className="w-3.5 h-3.5" />
                  Split in Half
                </button>
              )}
            </div>

            {/* Wall / Opening Properties */}
            {(selectedEntity.kind === 'wall' || selectedEntity.kind === 'opening') && (
              <div className="space-y-2.5 pt-3 border-t border-[var(--border-hairline)]">
                {selectedEntity.kind === 'opening' && (
                  <Field label="Opening Type">
                    <select
                      value={selectedEntity.openingType}
                      onChange={(e) =>
                        onUpdateEntity(selectedEntity.id, {
                          openingType: e.target.value as 'door' | 'window',
                        })
                      }
                      className={inputCls}
                    >
                      <option value="window">Lead Glass Window</option>
                      <option value="door">Shielded Door</option>
                    </select>
                  </Field>
                )}

                <Field label="Shield Material">
                  <select
                    value={selectedEntity.materialId}
                    onChange={(e) =>
                      onUpdateEntity(selectedEntity.id, {
                        materialId: e.target.value as MaterialId,
                      })
                    }
                    className={inputCls}
                  >
                    {MATERIAL_ORDER.map((id) => (
                      <option key={id} value={id}>
                        {MATERIALS[id].name}
                      </option>
                    ))}
                  </select>
                </Field>

                <div className="grid grid-cols-2 gap-2">
                  <Field label="Thickness (cm)">
                    <input
                      type="number"
                      min={0.05}
                      max={300}
                      step={selectedEntity.materialId === 'lead' ? 0.05 : 1}
                      value={selectedEntity.thicknessCm}
                      onChange={(e) =>
                        onUpdateEntity(selectedEntity.id, {
                          thicknessCm: Math.max(0.05, Number(e.target.value) || 0.05),
                        })
                      }
                      className={`${inputCls} font-mono tabular-nums`}
                    />
                  </Field>
                  <Field label="Height (m)">
                    <input
                      type="number"
                      min={0.2}
                      max={15}
                      step={0.1}
                      value={selectedEntity.heightM}
                      onChange={(e) =>
                        onUpdateEntity(selectedEntity.id, {
                          heightM: Math.max(0.2, Number(e.target.value) || 0.2),
                        })
                      }
                      className={`${inputCls} font-mono tabular-nums`}
                    />
                  </Field>
                </div>

                {/* Quick thickness slider */}
                <input
                  type="range"
                  min={selectedEntity.materialId === 'lead' ? 0.1 : 1}
                  max={selectedEntity.materialId === 'lead' ? 10 : 120}
                  step={selectedEntity.materialId === 'lead' ? 0.05 : 1}
                  value={selectedEntity.thicknessCm}
                  aria-label="Adjust shield thickness"
                  onChange={(e) =>
                    onUpdateEntity(selectedEntity.id, { thicknessCm: Number(e.target.value) })
                  }
                  className="w-full"
                />

                {/* Coordinates */}
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <Field label="Start X (m)">
                    <input
                      type="number"
                      step={0.1}
                      value={Number(selectedEntity.x1.toFixed(2))}
                      onChange={(e) =>
                        onUpdateEntity(selectedEntity.id, { x1: Number(e.target.value) || 0 })
                      }
                      className={`${inputCls} font-mono tabular-nums`}
                    />
                  </Field>
                  <Field label="Start Y (m)">
                    <input
                      type="number"
                      step={0.1}
                      value={Number(selectedEntity.y1.toFixed(2))}
                      onChange={(e) =>
                        onUpdateEntity(selectedEntity.id, { y1: Number(e.target.value) || 0 })
                      }
                      className={`${inputCls} font-mono tabular-nums`}
                    />
                  </Field>
                  <Field label="End X (m)">
                    <input
                      type="number"
                      step={0.1}
                      value={Number(selectedEntity.x2.toFixed(2))}
                      onChange={(e) =>
                        onUpdateEntity(selectedEntity.id, { x2: Number(e.target.value) || 0 })
                      }
                      className={`${inputCls} font-mono tabular-nums`}
                    />
                  </Field>
                  <Field label="End Y (m)">
                    <input
                      type="number"
                      step={0.1}
                      value={Number(selectedEntity.y2.toFixed(2))}
                      onChange={(e) =>
                        onUpdateEntity(selectedEntity.id, { y2: Number(e.target.value) || 0 })
                      }
                      className={`${inputCls} font-mono tabular-nums`}
                    />
                  </Field>
                </div>

                {/* Live Calculated Shielding Specs */}
                <div className="pt-3 border-t border-[var(--border-hairline)] grid grid-cols-2 gap-2 text-xs">
                  <MetricCell
                    label="Length"
                    value={formatLength(
                      Math.hypot(
                        selectedEntity.x2 - selectedEntity.x1,
                        selectedEntity.y2 - selectedEntity.y1
                      ),
                      project.settings.lengthUnit
                    )}
                  />
                  <MetricCell
                    label={`Pb eq (${ENERGY_PRESETS[refEnergy].shortLabel})`}
                    value={`${computeLeadEquivalentMm(
                      selectedEntity.materialId,
                      selectedEntity.thicknessCm,
                      refEnergy
                    ).toFixed(1)} mm`}
                  />
                  <MetricCell
                    label="HVL Count"
                    value={`${(
                      selectedEntity.thicknessCm /
                      computeHvlCm(selectedEntity.materialId, refEnergy)
                    ).toFixed(2)}`}
                  />
                  <MetricCell
                    label="Est. Mass"
                    value={formatMass(
                      Math.hypot(
                        selectedEntity.x2 - selectedEntity.x1,
                        selectedEntity.y2 - selectedEntity.y1
                      ) *
                        (selectedEntity.thicknessCm / 100) *
                        selectedEntity.heightM *
                        MATERIALS[selectedEntity.materialId].densityGcm3 *
                        1000
                    )}
                  />
                </div>
              </div>
            )}

            {/* Block Properties */}
            {selectedEntity.kind === 'block' && (
              <div className="space-y-2.5 pt-3 border-t border-[var(--border-hairline)]">
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Shape">
                    <select
                      value={selectedEntity.shape}
                      onChange={(e) =>
                        onUpdateEntity(selectedEntity.id, {
                          shape: e.target.value as 'rect' | 'circle',
                        })
                      }
                      className={inputCls}
                    >
                      <option value="rect">Rectangle</option>
                      <option value="circle">Cylinder</option>
                    </select>
                  </Field>
                  <Field label="Material">
                    <select
                      value={selectedEntity.materialId}
                      onChange={(e) =>
                        onUpdateEntity(selectedEntity.id, {
                          materialId: e.target.value as MaterialId,
                        })
                      }
                      className={inputCls}
                    >
                      {MATERIAL_ORDER.map((id) => (
                        <option key={id} value={id}>
                          {MATERIALS[id].shortName}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <Field label={selectedEntity.shape === 'circle' ? 'Diameter (m)' : 'Width (m)'}>
                    <input
                      type="number"
                      min={0.05}
                      step={0.05}
                      value={Number(selectedEntity.width.toFixed(2))}
                      onChange={(e) => {
                        const val = Math.max(0.05, Number(e.target.value) || 0.05);
                        onUpdateEntity(
                          selectedEntity.id,
                          selectedEntity.shape === 'circle'
                            ? { width: val, height: val }
                            : { width: val }
                        );
                      }}
                      className={`${inputCls} font-mono tabular-nums`}
                    />
                  </Field>
                  <Field label="Depth (m)">
                    <input
                      type="number"
                      min={0.05}
                      step={0.05}
                      disabled={selectedEntity.shape === 'circle'}
                      value={Number(selectedEntity.height.toFixed(2))}
                      onChange={(e) =>
                        onUpdateEntity(selectedEntity.id, {
                          height: Math.max(0.05, Number(e.target.value) || 0.05),
                        })
                      }
                      className={`${inputCls} font-mono tabular-nums disabled:opacity-50`}
                    />
                  </Field>
                  <Field label="Rotation (°)">
                    <input
                      type="number"
                      step={5}
                      value={selectedEntity.rotationDeg}
                      onChange={(e) =>
                        onUpdateEntity(selectedEntity.id, {
                          rotationDeg: Number(e.target.value) || 0,
                        })
                      }
                      className={`${inputCls} font-mono tabular-nums`}
                    />
                  </Field>
                  <Field label="Height (m)">
                    <input
                      type="number"
                      min={0.1}
                      step={0.1}
                      value={selectedEntity.elevationM}
                      onChange={(e) =>
                        onUpdateEntity(selectedEntity.id, {
                          elevationM: Math.max(0.1, Number(e.target.value) || 0.1),
                        })
                      }
                      className={`${inputCls} font-mono tabular-nums`}
                    />
                  </Field>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <Field label="Center X (m)">
                    <input
                      type="number"
                      step={0.1}
                      value={Number(selectedEntity.x.toFixed(2))}
                      onChange={(e) =>
                        onUpdateEntity(selectedEntity.id, { x: Number(e.target.value) || 0 })
                      }
                      className={`${inputCls} font-mono tabular-nums`}
                    />
                  </Field>
                  <Field label="Center Y (m)">
                    <input
                      type="number"
                      step={0.1}
                      value={Number(selectedEntity.y.toFixed(2))}
                      onChange={(e) =>
                        onUpdateEntity(selectedEntity.id, { y: Number(e.target.value) || 0 })
                      }
                      className={`${inputCls} font-mono tabular-nums`}
                    />
                  </Field>
                </div>
              </div>
            )}

            {/* Source Properties */}
            {selectedEntity.kind === 'source' && (
              <div className="space-y-2.5 pt-3 border-t border-[var(--border-hairline)]">
                <Field label="Radiation Type / Isotope">
                  <select
                    value={selectedEntity.energyKey}
                    onChange={(e) => {
                      const key = e.target.value as EnergyKey;
                      const preset = ENERGY_PRESETS[key];
                      onUpdateEntity(selectedEntity.id, {
                        energyKey: key,
                        doseRateAt1mUSvH: preset.defaultDoseAt1mUSvH,
                        activityLabel: preset.defaultActivityLabel,
                      });
                    }}
                    className={inputCls}
                  >
                    {ENERGY_ORDER.map((k) => (
                      <option key={k} value={k}>
                        {ENERGY_PRESETS[k].label}
                      </option>
                    ))}
                  </select>
                </Field>

                <Field label="Output @ 1m (µSv/h)">
                  <input
                    type="number"
                    min={1}
                    step={50}
                    value={selectedEntity.doseRateAt1mUSvH}
                    onChange={(e) =>
                      onUpdateEntity(selectedEntity.id, {
                        doseRateAt1mUSvH: Math.max(1, Number(e.target.value) || 1),
                      })
                    }
                    className={`${inputCls} font-mono tabular-nums`}
                  />
                </Field>

                <Field label="Activity / Rating Note">
                  <input
                    type="text"
                    value={selectedEntity.activityLabel}
                    onChange={(e) =>
                      onUpdateEntity(selectedEntity.id, { activityLabel: e.target.value })
                    }
                    className={inputCls}
                  />
                </Field>

                <div className="grid grid-cols-2 gap-2">
                  <Field label="Pos X (m)">
                    <input
                      type="number"
                      step={0.1}
                      value={Number(selectedEntity.x.toFixed(2))}
                      onChange={(e) =>
                        onUpdateEntity(selectedEntity.id, { x: Number(e.target.value) || 0 })
                      }
                      className={`${inputCls} font-mono tabular-nums`}
                    />
                  </Field>
                  <Field label="Pos Y (m)">
                    <input
                      type="number"
                      step={0.1}
                      value={Number(selectedEntity.y.toFixed(2))}
                      onChange={(e) =>
                        onUpdateEntity(selectedEntity.id, { y: Number(e.target.value) || 0 })
                      }
                      className={`${inputCls} font-mono tabular-nums`}
                    />
                  </Field>
                </div>

                <label className="flex items-center justify-between pt-2 text-xs text-[var(--text-primary)]">
                  <span>Collimated Directional Beam</span>
                  <input
                    type="checkbox"
                    checked={selectedEntity.collimated}
                    onChange={(e) =>
                      onUpdateEntity(selectedEntity.id, { collimated: e.target.checked })
                    }
                    className="w-4 h-4 accent-sky-500"
                  />
                </label>

                {selectedEntity.collimated && (
                  <div className="space-y-2.5 pl-1 pt-1">
                    <Field label={`Beam Aim Angle (${selectedEntity.beamAngleDeg}°)`}>
                      <input
                        type="range"
                        min={-180}
                        max={180}
                        step={5}
                        value={selectedEntity.beamAngleDeg}
                        onChange={(e) =>
                          onUpdateEntity(selectedEntity.id, {
                            beamAngleDeg: Number(e.target.value),
                          })
                        }
                        className="w-full"
                      />
                    </Field>
                    <Field label={`Cone Spread (${selectedEntity.beamSpreadDeg}°)`}>
                      <input
                        type="range"
                        min={10}
                        max={180}
                        step={5}
                        value={selectedEntity.beamSpreadDeg}
                        onChange={(e) =>
                          onUpdateEntity(selectedEntity.id, {
                            beamSpreadDeg: Number(e.target.value),
                          })
                        }
                        className="w-full"
                      />
                    </Field>
                    <Field label={`Head Leakage (${(selectedEntity.leakageFactor * 100).toFixed(1)}%)`}>
                      <input
                        type="range"
                        min={0.001}
                        max={0.15}
                        step={0.001}
                        value={selectedEntity.leakageFactor}
                        onChange={(e) =>
                          onUpdateEntity(selectedEntity.id, {
                            leakageFactor: Number(e.target.value),
                          })
                        }
                        className="w-full"
                      />
                    </Field>
                  </div>
                )}

                <p className="text-[11px] leading-relaxed text-[var(--text-muted)] pt-1">
                  {ENERGY_PRESETS[selectedEntity.energyKey].description}
                </p>
              </div>
            )}

            {/* Detector Properties */}
            {selectedEntity.kind === 'detector' && (() => {
              const reading = detectorReadings.find((r) => r.detector.id === selectedEntity.id);
              return (
                <div className="space-y-2.5 pt-3 border-t border-[var(--border-hairline)]">
                  {reading && (
                    <div
                      className={`p-2.5 rounded border text-xs ${
                        reading.status === 'exceed'
                          ? 'border-red-500/50 bg-red-500/10'
                          : reading.status === 'warning'
                            ? 'border-amber-500/50 bg-amber-500/10'
                            : 'border-emerald-500/50 bg-emerald-500/10'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-[var(--text-secondary)]">Measured Dose</span>
                        <span
                          className={`font-semibold ${
                            reading.status === 'exceed'
                              ? 'text-red-400'
                              : reading.status === 'warning'
                                ? 'text-amber-400'
                                : 'text-emerald-400'
                          }`}
                        >
                          {reading.status === 'exceed'
                            ? 'EXCEED'
                            : reading.status === 'warning'
                              ? 'NEAR LIMIT'
                              : 'PASS'}
                        </span>
                      </div>
                      <div className="mt-1 text-lg font-mono font-semibold tabular-nums text-[var(--text-primary)]">
                        {formatDose(reading.doseUSvH, project.settings.doseUnit)}
                      </div>
                      <div className="text-[10px] font-mono text-[var(--text-muted)]">
                        Margin: {reading.marginPct.toFixed(1)}% vs limit
                      </div>
                    </div>
                  )}

                  <Field label="Area Classification">
                    <select
                      value={selectedEntity.zone}
                      onChange={(e) => {
                        const zone = e.target.value as ZoneType;
                        const defaultLimit =
                          zone === 'public' ? 0.5 : zone === 'supervised' ? 1.5 : 2.5;
                        onUpdateEntity(selectedEntity.id, { zone, limitUSvH: defaultLimit });
                      }}
                      className={inputCls}
                    >
                      <option value="public">Public Area (0.5 µSv/h)</option>
                      <option value="supervised">Supervised Area (1.5 µSv/h)</option>
                      <option value="controlled">Controlled Area (2.5 µSv/h)</option>
                    </select>
                  </Field>

                  <Field label="Dose Limit (µSv/h)">
                    <input
                      type="number"
                      min={0.01}
                      step={0.1}
                      value={selectedEntity.limitUSvH}
                      onChange={(e) =>
                        onUpdateEntity(selectedEntity.id, {
                          limitUSvH: Math.max(0.01, Number(e.target.value) || 0.01),
                        })
                      }
                      className={`${inputCls} font-mono tabular-nums`}
                    />
                  </Field>

                  <div className="grid grid-cols-2 gap-2">
                    <Field label="Pos X (m)">
                      <input
                        type="number"
                        step={0.1}
                        value={Number(selectedEntity.x.toFixed(2))}
                        onChange={(e) =>
                          onUpdateEntity(selectedEntity.id, { x: Number(e.target.value) || 0 })
                        }
                        className={`${inputCls} font-mono tabular-nums`}
                      />
                    </Field>
                    <Field label="Pos Y (m)">
                      <input
                        type="number"
                        step={0.1}
                        value={Number(selectedEntity.y.toFixed(2))}
                        onChange={(e) =>
                          onUpdateEntity(selectedEntity.id, { y: Number(e.target.value) || 0 })
                        }
                        className={`${inputCls} font-mono tabular-nums`}
                      />
                    </Field>
                  </div>
                </div>
              );
            })()}

            {/* Label Properties */}
            {selectedEntity.kind === 'label' && (
              <div className="space-y-2.5 pt-3 border-t border-[var(--border-hairline)]">
                <Field label="Display Text">
                  <input
                    type="text"
                    value={selectedEntity.text}
                    onChange={(e) => onUpdateEntity(selectedEntity.id, { text: e.target.value })}
                    className={inputCls}
                  />
                </Field>
                <Field label="Subtext">
                  <input
                    type="text"
                    value={selectedEntity.subtext || ''}
                    onChange={(e) =>
                      onUpdateEntity(selectedEntity.id, { subtext: e.target.value })
                    }
                    className={inputCls}
                  />
                </Field>
                <Field label={`Font Size (${selectedEntity.fontSizePx}px)`}>
                  <input
                    type="range"
                    min={9}
                    max={24}
                    step={1}
                    value={selectedEntity.fontSizePx}
                    onChange={(e) =>
                      onUpdateEntity(selectedEntity.id, { fontSizePx: Number(e.target.value) })
                    }
                    className="w-full"
                  />
                </Field>
              </div>
            )}

            {/* Dimension Properties */}
            {selectedEntity.kind === 'dimension' && (
              <div className="space-y-2.5 pt-3 border-t border-[var(--border-hairline)]">
                <Field label={`Offset Distance (${selectedEntity.offsetM.toFixed(2)} m)`}>
                  <input
                    type="range"
                    min={-3}
                    max={3}
                    step={0.1}
                    value={selectedEntity.offsetM}
                    onChange={(e) =>
                      onUpdateEntity(selectedEntity.id, { offsetM: Number(e.target.value) })
                    }
                    className="w-full"
                  />
                </Field>
              </div>
            )}

            <button
              type="button"
              onClick={() => onSelectEntity(null)}
              className="w-full py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-hairline)] rounded"
            >
              Deselect (View Design Settings)
            </button>
          </div>
        )}

        {/* Global Design & Heatmap Settings when nothing is selected */}
        {activeTab === 'properties' && !selectedEntity && (
          <div className="space-y-4">
            <section className="space-y-2.5 pb-4 border-b border-[var(--border-hairline)]">
              <h3 className="text-xs font-semibold text-[var(--text-primary)]">Design Metadata</h3>
              <Field label="Design Title">
                <input
                  type="text"
                  value={project.name}
                  onChange={(e) => onUpdateProjectMeta({ name: e.target.value })}
                  className={inputCls}
                />
              </Field>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Drawing Code">
                  <input
                    type="text"
                    value={project.projectCode}
                    onChange={(e) => onUpdateProjectMeta({ projectCode: e.target.value })}
                    className={`${inputCls} font-mono`}
                  />
                </Field>
                <Field label="Revision">
                  <input
                    type="text"
                    value={project.revision}
                    onChange={(e) => onUpdateProjectMeta({ revision: e.target.value })}
                    className={`${inputCls} font-mono`}
                  />
                </Field>
              </div>
              <Field label="Facility / Room">
                <input
                  type="text"
                  value={project.facility}
                  onChange={(e) => onUpdateProjectMeta({ facility: e.target.value })}
                  className={inputCls}
                />
              </Field>
              <Field label="Designed By">
                <input
                  type="text"
                  value={project.author}
                  onChange={(e) => onUpdateProjectMeta({ author: e.target.value })}
                  className={inputCls}
                />
              </Field>
            </section>

            <section className="space-y-2.5 pb-4 border-b border-[var(--border-hairline)]">
              <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                Radiation Visualization
              </h3>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Dose Unit">
                  <select
                    value={project.settings.doseUnit}
                    onChange={(e) =>
                      onUpdateSettings({ doseUnit: e.target.value as DoseUnit })
                    }
                    className={inputCls}
                  >
                    <option value="uSv/h">µSv/h</option>
                    <option value="mSv/h">mSv/h</option>
                    <option value="mR/h">mR/h</option>
                  </select>
                </Field>
                <Field label="Color Map">
                  <select
                    value={project.settings.colormap}
                    onChange={(e) =>
                      onUpdateSettings({ colormap: e.target.value as ColormapId })
                    }
                    className={inputCls}
                  >
                    <option value="thermal">Thermal</option>
                    <option value="viridis">Viridis</option>
                    <option value="amber">Amber</option>
                    <option value="cobalt">Cobalt</option>
                  </select>
                </Field>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <Field label="Min Scale (µSv/h)">
                  <input
                    type="number"
                    min={0.001}
                    step={0.05}
                    value={project.settings.minDoseUSvH}
                    onChange={(e) =>
                      onUpdateSettings({
                        minDoseUSvH: Math.max(0.001, Number(e.target.value) || 0.05),
                      })
                    }
                    className={`${inputCls} font-mono tabular-nums`}
                  />
                </Field>
                <Field label="Max Scale (µSv/h)">
                  <input
                    type="number"
                    min={1}
                    step={100}
                    value={project.settings.maxDoseUSvH}
                    onChange={(e) =>
                      onUpdateSettings({
                        maxDoseUSvH: Math.max(1, Number(e.target.value) || 1000),
                      })
                    }
                    className={`${inputCls} font-mono tabular-nums`}
                  />
                </Field>
              </div>

              <Field label={`Heatmap Opacity (${Math.round(project.settings.heatmapOpacity * 100)}%)`}>
                <input
                  type="range"
                  min={0.15}
                  max={1}
                  step={0.05}
                  value={project.settings.heatmapOpacity}
                  onChange={(e) =>
                    onUpdateSettings({ heatmapOpacity: Number(e.target.value) })
                  }
                  className="w-full"
                />
              </Field>

              <div className="space-y-2 pt-1">
                <ToggleRow
                  label="Logarithmic Dose Scale"
                  checked={project.settings.logScale}
                  onChange={(v) => onUpdateSettings({ logScale: v })}
                />
                <ToggleRow
                  label="Scatter Buildup Factor"
                  checked={project.settings.useBuildup}
                  onChange={(v) => onUpdateSettings({ useBuildup: v })}
                />
                <ToggleRow
                  label="Animate Photon Rays"
                  checked={project.settings.animateRays}
                  onChange={(v) => onUpdateSettings({ animateRays: v })}
                />
                <ToggleRow
                  label="Show Entity Name Labels"
                  checked={project.settings.showLabelsOnEntities}
                  onChange={(v) => onUpdateSettings({ showLabelsOnEntities: v })}
                />
                <ToggleRow
                  label="CAD Hatch Patterns"
                  checked={project.settings.showHatchPatterns}
                  onChange={(v) => onUpdateSettings({ showHatchPatterns: v })}
                />
              </div>
            </section>

            <section className="space-y-2">
              <h3 className="text-xs font-semibold text-[var(--text-primary)]">Drafting Grid</h3>
              <Field label="Grid Spacing (m)">
                <select
                  value={project.settings.gridSpacingM}
                  onChange={(e) =>
                    onUpdateSettings({ gridSpacingM: Number(e.target.value) })
                  }
                  className={inputCls}
                >
                  <option value={0.25}>0.25 m</option>
                  <option value={0.5}>0.50 m</option>
                  <option value={1.0}>1.00 m</option>
                </select>
              </Field>
            </section>
          </div>
        )}

        {/* Layers & Searchable Object List */}
        {activeTab === 'layers' && (
          <div className="space-y-4">
            <section className="space-y-1.5">
              <h3 className="text-xs font-semibold text-[var(--text-primary)] mb-2">
                AutoCAD Layers
              </h3>
              <div className="divide-y divide-[var(--border-hairline)] border border-[var(--border-hairline)] rounded overflow-hidden">
                {project.layers.map((layer) => (
                  <div
                    key={layer.id}
                    className="flex items-center justify-between px-2.5 py-1.5 bg-[var(--surface-panel-alt)]/30 hover:bg-[var(--surface-panel-alt)] text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-sm shrink-0"
                        style={{ backgroundColor: layer.color }}
                      />
                      <span className="truncate text-[var(--text-primary)]">{layer.name}</span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => onToggleLayerVisible(layer.id)}
                        aria-label={`${layer.visible ? 'Hide' : 'Show'} ${layer.name} layer`}
                        className="p-1 rounded hover:bg-[var(--surface-input)] text-[var(--text-secondary)]"
                      >
                        {layer.visible ? (
                          <Eye className="w-3.5 h-3.5 text-sky-400" />
                        ) : (
                          <EyeOff className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => onToggleLayerLocked(layer.id)}
                        aria-label={`${layer.locked ? 'Unlock' : 'Lock'} ${layer.name} layer`}
                        className="p-1 rounded hover:bg-[var(--surface-input)] text-[var(--text-secondary)]"
                      >
                        {layer.locked ? (
                          <Lock className="w-3.5 h-3.5 text-amber-400" />
                        ) : (
                          <Unlock className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                        )}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            <section className="space-y-2 pt-2 border-t border-[var(--border-hairline)]">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                  Design Elements ({project.entities.length})
                </h3>
              </div>
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter by name or type..."
                  aria-label="Filter design elements"
                  className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded border border-[var(--border-hairline)] bg-[var(--surface-input)] text-[var(--text-primary)] focus:border-sky-500 focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                {filteredEntities.map((e) => {
                  const selected = selectedEntity?.id === e.id;
                  const layerId: LayerId =
                    e.kind === 'wall'
                      ? 'walls'
                      : e.kind === 'opening'
                        ? 'openings'
                        : e.kind === 'block'
                          ? 'blocks'
                          : e.kind === 'source'
                            ? 'sources'
                            : e.kind === 'detector'
                              ? 'detectors'
                              : e.kind === 'dimension'
                                ? 'dimensions'
                                : 'labels';
                  const dotColor =
                    project.layers.find((l) => l.id === layerId)?.color || '#94a3b8';
                  return (
                    <div
                      key={e.id}
                      className={`group w-full flex items-center justify-between gap-1 px-2 py-1 rounded border text-xs transition-colors ${
                        selected
                          ? 'border-sky-500 bg-sky-500/10 text-[var(--text-primary)]'
                          : 'border-transparent hover:border-[var(--border-hairline)] hover:bg-[var(--surface-panel-alt)] text-[var(--text-secondary)]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onSelectEntity(e.id);
                          onFocusEntity(e.id);
                          onChangeTab('properties');
                        }}
                        className="flex-1 min-w-0 flex items-center justify-between gap-2 text-left py-0.5"
                      >
                        <span className="flex items-center gap-1.5 min-w-0">
                          <span
                            className="w-1.5 h-1.5 rounded-full shrink-0"
                            style={{ backgroundColor: dotColor }}
                            aria-hidden="true"
                          />
                          <span className="truncate font-medium text-[var(--text-primary)]">
                            {e.name}
                          </span>
                        </span>
                        <span className="text-[10px] font-mono text-[var(--text-muted)] shrink-0">
                          {e.kind}
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={e.locked}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          onDeleteEntity(e.id);
                        }}
                        aria-label={`Remove ${e.name}`}
                        title={e.locked ? 'Locked — unlock to remove' : `Remove ${e.name}`}
                        className="p-1 rounded text-[var(--text-muted)] hover:text-red-400 hover:bg-red-500/15 disabled:opacity-30 shrink-0 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
                {filteredEntities.length === 0 && (
                  <p className="text-xs text-[var(--text-muted)] py-3 text-center">
                    No matching elements found.
                  </p>
                )}
              </div>
            </section>
          </div>
        )}

        {/* Compliance Report, Material BOM & Thickness Calculator */}
        {activeTab === 'report' && (
          <div className="space-y-3.5">
            <div className="space-y-1.5">
              <button
                type="button"
                onClick={onOpenReport}
                className="w-full flex items-center justify-center gap-2 py-2 px-3 text-xs font-semibold rounded bg-sky-500 hover:bg-sky-400 text-white transition-colors"
              >
                <FileText className="w-3.5 h-3.5" />
                Generate Report (PDF / CSV / TXT)
              </button>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => onOpenAnalysis('ncrp')}
                  className="flex items-center justify-center gap-1.5 py-1.5 px-2 text-[11px] font-medium rounded border border-[var(--border-hairline)] bg-[var(--surface-panel-alt)] hover:border-emerald-500/60 text-[var(--text-primary)] transition-colors whitespace-nowrap"
                >
                  <Activity className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  NCRP 147 Dose
                </button>
                <button
                  type="button"
                  onClick={() => onOpenAnalysis('compare')}
                  className="flex items-center justify-center gap-1.5 py-1.5 px-2 text-[11px] font-medium rounded border border-[var(--border-hairline)] bg-[var(--surface-panel-alt)] hover:border-sky-500/60 text-[var(--text-primary)] transition-colors whitespace-nowrap"
                >
                  <Layers className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  Compare Materials
                </button>
              </div>
            </div>

            {/* Detector Compliance */}
            <section className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                  Detector Compliance
                </h3>
                <span className="text-[10px] font-mono text-[var(--text-muted)]">
                  {detectorReadings.filter((r) => r.status === 'pass').length}/
                  {detectorReadings.length} pass
                </span>
              </div>

              {exceedCount > 0 && (
                <button
                  type="button"
                  onClick={onAutoShield}
                  className="w-full flex items-center justify-center gap-1.5 py-1.5 px-2.5 text-xs font-semibold rounded border border-amber-500/60 bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 transition-colors"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Auto-Shield (Fix {exceedCount})
                </button>
              )}

              {detectorReadings.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)] py-2">
                  Place Survey Detectors (D) around rooms to check compliance against dose limits.
                </p>
              ) : (
                <div className="border border-[var(--border-hairline)] rounded overflow-hidden">
                  <table className="w-full text-[11px] border-collapse">
                    <thead>
                      <tr className="bg-[var(--surface-panel-alt)] text-[var(--text-secondary)] border-b border-[var(--border-hairline)]">
                        <th className="text-left px-2 py-1 font-medium">Detector</th>
                        <th className="text-right px-2 py-1 font-medium">Dose</th>
                        <th className="text-right px-2 py-1 font-medium">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-hairline)]">
                      {detectorReadings.map((r) => (
                        <tr
                          key={r.detector.id}
                          onClick={() => {
                            onSelectEntity(r.detector.id);
                            onFocusEntity(r.detector.id);
                          }}
                          className="cursor-pointer hover:bg-[var(--surface-panel-alt)]/70"
                        >
                          <td className="px-2 py-1 text-[var(--text-primary)]">
                            <div className="font-medium truncate max-w-[125px]">
                              {r.detector.name}
                            </div>
                            <div className="text-[9.5px] text-[var(--text-muted)]">
                              Limit {formatDose(r.detector.limitUSvH, project.settings.doseUnit)}
                            </div>
                          </td>
                          <td className="px-2 py-1 text-right font-mono tabular-nums text-[var(--text-primary)]">
                            {formatDose(r.doseUSvH, project.settings.doseUnit)}
                          </td>
                          <td
                            className={`px-2 py-1 text-right font-mono font-semibold ${
                              r.status === 'exceed'
                                ? 'text-red-400'
                                : r.status === 'warning'
                                  ? 'text-amber-400'
                                  : 'text-emerald-400'
                            }`}
                          >
                            {r.status === 'exceed'
                              ? 'EXCEED'
                              : r.status === 'warning'
                                ? 'NEAR'
                                : 'PASS'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Material Takeoff / BOM */}
            <section className="space-y-1.5 pt-2.5 border-t border-[var(--border-hairline)]">
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                  Material Takeoff (BOM)
                </h3>
                <span className="text-[10px] font-mono text-[var(--text-muted)] tabular-nums">
                  {formatMass(totalMassKg)} · {formatUsd(totalCostUsd)}
                </span>
              </div>
              <div className="border border-[var(--border-hairline)] rounded overflow-hidden">
                <table className="w-full text-[11px] border-collapse">
                  <thead>
                    <tr className="bg-[var(--surface-panel-alt)] text-[var(--text-secondary)] border-b border-[var(--border-hairline)]">
                      <th className="text-left px-2 py-1 font-medium">Material</th>
                      <th className="text-right px-2 py-1 font-medium">Mass</th>
                      <th className="text-right px-2 py-1 font-medium">Est. Cost</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)]">
                    {takeoff.map((row) => (
                      <tr key={row.materialId}>
                        <td className="px-2 py-1 text-[var(--text-primary)]">
                          <div className="font-medium">{MATERIALS[row.materialId].shortName}</div>
                          <div className="text-[9.5px] text-[var(--text-muted)]">
                            {row.count} pcs · {row.totalVolumeM3.toFixed(2)} m³
                          </div>
                        </td>
                        <td className="px-2 py-1 text-right font-mono tabular-nums text-[var(--text-secondary)]">
                          {formatMass(row.estimatedMassKg)}
                        </td>
                        <td className="px-2 py-1 text-right font-mono tabular-nums text-[var(--text-primary)]">
                          {formatUsd(row.estimatedCostUsd)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Quick Required Thickness Calculator */}
            <section className="space-y-2 pt-2.5 border-t border-[var(--border-hairline)]">
              <div className="flex items-center gap-1.5">
                <Calculator className="w-3.5 h-3.5 text-sky-400" />
                <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                  Shield Thickness Calculator
                </h3>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <Field label="Energy / Source">
                  <select
                    value={calcEnergy}
                    onChange={(e) => setCalcEnergy(e.target.value as EnergyKey)}
                    className={inputCls}
                  >
                    {ENERGY_ORDER.map((k) => (
                      <option key={k} value={k}>
                        {ENERGY_PRESETS[k].shortLabel}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Material">
                  <select
                    value={calcMat}
                    onChange={(e) => setCalcMat(e.target.value as MaterialId)}
                    className={inputCls}
                  >
                    {MATERIAL_ORDER.map((m) => (
                      <option key={m} value={m}>
                        {MATERIALS[m].shortName}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <Field label="µSv/h @1m">
                  <input
                    type="number"
                    min={1}
                    value={calcDose1m}
                    onChange={(e) => setCalcDose1m(Math.max(1, Number(e.target.value) || 1))}
                    className={`${inputCls} font-mono tabular-nums`}
                  />
                </Field>
                <Field label="Dist (m)">
                  <input
                    type="number"
                    min={0.2}
                    step={0.5}
                    value={calcDist}
                    onChange={(e) => setCalcDist(Math.max(0.2, Number(e.target.value) || 0.2))}
                    className={`${inputCls} font-mono tabular-nums`}
                  />
                </Field>
                <Field label="Limit">
                  <input
                    type="number"
                    min={0.01}
                    step={0.1}
                    value={calcLimit}
                    onChange={(e) => setCalcLimit(Math.max(0.01, Number(e.target.value) || 0.01))}
                    className={`${inputCls} font-mono tabular-nums`}
                  />
                </Field>
              </div>

              <div className="p-2.5 rounded border border-sky-500/40 bg-sky-500/10 space-y-1">
                <div className="flex items-baseline justify-between">
                  <span className="text-[11px] text-[var(--text-secondary)]">
                    Required Thickness
                  </span>
                  <span className="text-base font-mono font-semibold tabular-nums text-sky-400">
                    {calcResult.requiredThicknessCm.toFixed(2)} cm
                  </span>
                </div>
                <div className="flex items-center justify-between text-[10px] font-mono text-[var(--text-muted)] tabular-nums">
                  <span>HVL: {computeHvlCm(calcMat, calcEnergy).toFixed(2)} cm</span>
                  <span>TVL: {computeTvlCm(calcMat, calcEnergy).toFixed(2)} cm</span>
                  <span>{calcResult.tvlCount.toFixed(1)} TVLs</span>
                </div>
              </div>
            </section>
          </div>
        )}
      </div>
    </aside>
  );
}

const inputCls =
  'w-full px-2 py-1 text-xs rounded border border-[var(--border-hairline)] bg-[var(--surface-input)] text-[var(--text-primary)] focus:border-sky-500 focus:outline-none';

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[10px] font-medium text-[var(--text-secondary)]">{label}</span>
      {children}
    </label>
  );
}

function MetricCell({ label, value }: { label: string; value: string }) {
  return (
    <div className="p-2 rounded bg-[var(--surface-panel-alt)] border border-[var(--border-hairline)]">
      <div className="text-[10px] text-[var(--text-muted)]">{label}</div>
      <div className="font-mono font-semibold tabular-nums text-[var(--text-primary)]">
        {value}
      </div>
    </div>
  );
}

function ToggleRow({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex items-center justify-between text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer">
      <span>{label}</span>
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="w-3.5 h-3.5 accent-sky-500"
      />
    </label>
  );
}
