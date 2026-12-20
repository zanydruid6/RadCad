import { useEffect, useMemo, useState } from 'react';
import { Activity, Clock, Layers, ShieldCheck, X } from 'lucide-react';
import { ENERGY_ORDER, ENERGY_PRESETS } from '../cad/materials';
import {
  compareMaterialsForTarget,
  computeAnnualDoseMSv,
  computeDecayFraction,
  computeSafeDistanceM,
  formatDose,
  formatUsd,
  OCCUPANCY_PRESETS,
} from '../cad/physics';
import { DesignProject, DetectorReading, EnergyKey } from '../cad/types';

export type AnalysisTab = 'ncrp' | 'compare' | 'decay';

interface DoseAnalysisModalProps {
  open: boolean;
  onClose: () => void;
  initialTab?: AnalysisTab;
  project: DesignProject;
  detectorReadings: DetectorReading[];
  onAutoShield: () => void;
}

function formatHalfLife(hours: number): string {
  if (hours >= 365 * 24) return `${(hours / (365.25 * 24)).toFixed(2)} yr`;
  if (hours >= 48) return `${(hours / 24).toFixed(1)} d`;
  return `${hours.toFixed(2)} h`;
}

export function DoseAnalysisModal({
  open,
  onClose,
  initialTab = 'ncrp',
  project,
  detectorReadings,
  onAutoShield,
}: DoseAnalysisModalProps) {
  const [tab, setTab] = useState<AnalysisTab>(initialTab);
  useEffect(() => {
    if (open) setTab(initialTab);
  }, [open, initialTab]);
  const [hoursPerWeek, setHoursPerWeek] = useState(40);
  const [useFactor, setUseFactor] = useState(1.0);
  const [occOverrides, setOccOverrides] = useState<Record<string, number>>({});

  const firstSource = project.entities.find((e) => e.kind === 'source');
  const defaultEnergy: EnergyKey =
    firstSource && firstSource.kind === 'source' ? firstSource.energyKey : 'xray_120';
  const defaultDose1m =
    firstSource && firstSource.kind === 'source' ? firstSource.doseRateAt1mUSvH : 2500;

  const [cmpEnergy, setCmpEnergy] = useState<EnergyKey>(defaultEnergy);
  const [cmpDose1m, setCmpDose1m] = useState<number>(defaultDose1m);
  const [cmpDist, setCmpDist] = useState<number>(3.0);
  const [cmpLimit, setCmpLimit] = useState<number>(0.5);

  const isotopeKeys = ENERGY_ORDER.filter((k) => Boolean(ENERGY_PRESETS[k].halfLifeHours));
  const [isoKey, setIsoKey] = useState<EnergyKey>(
    isotopeKeys.includes(defaultEnergy) ? defaultEnergy : 'tc99m_140'
  );
  const [isoDose1m, setIsoDose1m] = useState<number>(
    isotopeKeys.includes(defaultEnergy) ? defaultDose1m : ENERGY_PRESETS.tc99m_140.defaultDoseAt1mUSvH
  );
  const [elapsedHours, setElapsedHours] = useState<number>(6);
  const [safeTargetUSvH, setSafeTargetUSvH] = useState<number>(0.5);

  // Compute NCRP 147 annual dose table
  const annualRows = useMemo(() => {
    return detectorReadings.map((r) => {
      const defaultOcc =
        r.detector.zone === 'controlled' ? 1.0 : r.detector.zone === 'supervised' ? 0.5 : 0.2;
      const occ = occOverrides[r.detector.id] ?? defaultOcc;
      const annualMSv = computeAnnualDoseMSv(r.doseUSvH, occ, useFactor, hoursPerWeek, 50);
      const limitMSvYr = r.detector.zone === 'controlled' ? 20.0 : r.detector.zone === 'supervised' ? 6.0 : 1.0;
      const pct = (annualMSv / limitMSvYr) * 100;
      const status = annualMSv > limitMSvYr ? 'exceed' : annualMSv > limitMSvYr * 0.75 ? 'warning' : 'pass';
      return { reading: r, occ, annualMSv, limitMSvYr, pct, status };
    });
  }, [detectorReadings, occOverrides, useFactor, hoursPerWeek]);

  const maxAnnualMSv = annualRows.reduce((m, r) => Math.max(m, r.annualMSv), 0);
  const anyAnnualFail = annualRows.some((r) => r.status === 'exceed');
  const instantFailCount = detectorReadings.filter((r) => r.status === 'exceed').length;

  // Material comparison rows
  const cmpRows = useMemo(
    () =>
      compareMaterialsForTarget({
        energyKey: cmpEnergy,
        doseRateAt1mUSvH: cmpDose1m,
        distanceM: cmpDist,
        targetLimitUSvH: cmpLimit,
        useBuildup: project.settings.useBuildup,
      }),
    [cmpEnergy, cmpDose1m, cmpDist, cmpLimit, project.settings.useBuildup]
  );
  const maxCost = Math.max(1, ...cmpRows.map((r) => r.costPerM2Usd));

  // Decay & Distance calculations
  const isoPreset = ENERGY_PRESETS[isoKey];
  const halfLifeH = isoPreset.halfLifeHours ?? 6.0;
  const decayFrac = computeDecayFraction(halfLifeH, elapsedHours);
  const decayedDose1m = isoDose1m * decayFrac;
  const safeDistNowM = computeSafeDistanceM(isoDose1m, safeTargetUSvH);
  const safeDistLaterM = computeSafeDistanceM(decayedDose1m, safeTargetUSvH);

  // Build SVG decay curve points over 5 half-lives
  const decayPlot = useMemo(() => {
    const maxH = Math.max(halfLifeH * 5, elapsedHours * 1.15);
    const W = 540;
    const H = 150;
    const padL = 44;
    const padR = 16;
    const padT = 14;
    const padB = 26;
    const innerW = W - padL - padR;
    const innerH = H - padT - padB;
    const pts: string[] = [];
    for (let i = 0; i <= 50; i++) {
      const t = (i / 50) * maxH;
      const f = computeDecayFraction(halfLifeH, t);
      const x = padL + (t / maxH) * innerW;
      const y = padT + (1 - f) * innerH;
      pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
    }
    const markerX = padL + Math.min(1, elapsedHours / maxH) * innerW;
    const markerY = padT + (1 - decayFrac) * innerH;
    return { W, H, padL, padR, padT, padB, innerW, innerH, maxH, polyline: pts.join(' '), markerX, markerY };
  }, [halfLifeH, elapsedHours, decayFrac]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Shielding Analysis Workbench"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[88vh] flex flex-col rounded-md border border-[var(--border-hairline)] bg-[var(--surface-panel)] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-[var(--border-hairline)] shrink-0">
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)] tracking-tight">
              Shielding Analysis Suite
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              NCRP 147 annual dose modeling, multi-material cost optimization, and isotope decay workbench.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close analysis modal"
            className="p-1.5 rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-panel-alt)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex items-center border-b border-[var(--border-hairline)] bg-[var(--surface-panel-alt)]/40 px-3 shrink-0">
          {([
            { id: 'ncrp', label: 'NCRP 147 Annual Dose', icon: Activity },
            { id: 'compare', label: 'Material Cost & Weight Optimizer', icon: Layers },
            { id: 'decay', label: 'Isotope Decay & Distance Law', icon: Clock },
          ] as Array<{ id: AnalysisTab; label: string; icon: typeof Activity }>).map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`flex items-center gap-2 px-4 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
                  active
                    ? 'border-sky-500 text-sky-400 bg-[var(--surface-panel)]'
                    : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {tab === 'ncrp' && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-3 rounded border border-[var(--border-hairline)] bg-[var(--surface-input)] space-y-1">
                  <div className="text-[11px] font-medium text-[var(--text-muted)]">
                    Weekly Workload (hr/wk)
                  </div>
                  <input
                    type="number"
                    min={1}
                    max={168}
                    step={5}
                    value={hoursPerWeek}
                    onChange={(e) => setHoursPerWeek(Math.max(1, Math.min(168, Number(e.target.value) || 40)))}
                    className="w-full px-2 py-1 text-sm font-mono tabular-nums rounded border border-[var(--border-hairline)] bg-[var(--surface-panel)] text-[var(--text-primary)]"
                  />
                </div>
                <div className="p-3 rounded border border-[var(--border-hairline)] bg-[var(--surface-input)] space-y-1">
                  <div className="text-[11px] font-medium text-[var(--text-muted)]">
                    Beam Use Factor (U)
                  </div>
                  <select
                    value={useFactor}
                    onChange={(e) => setUseFactor(Number(e.target.value))}
                    className="w-full px-2 py-1.5 text-xs font-mono rounded border border-[var(--border-hairline)] bg-[var(--surface-panel)] text-[var(--text-primary)]"
                  >
                    <option value={1.0}>1.0 — Primary / Continuous</option>
                    <option value={0.5}>0.5 — High Duty</option>
                    <option value={0.25}>0.25 — Standard Wall (NCRP)</option>
                    <option value={0.125}>0.125 — Intermittent</option>
                  </select>
                </div>
                <div className="p-3 rounded border border-[var(--border-hairline)] bg-[var(--surface-input)] flex flex-col justify-between">
                  <div className="text-[11px] font-medium text-[var(--text-muted)]">
                    Peak Projected Annual Dose
                  </div>
                  <div className="flex items-baseline justify-between gap-2">
                    <span
                      className={`text-lg font-mono font-bold tabular-nums ${
                        anyAnnualFail ? 'text-red-400' : 'text-emerald-400'
                      }`}
                    >
                      {maxAnnualMSv < 0.001 ? maxAnnualMSv.toExponential(1) : maxAnnualMSv.toFixed(3)} mSv/yr
                    </span>
                    <span className="text-[10px] font-mono text-[var(--text-muted)]">
                      {hoursPerWeek * 50} hr/yr
                    </span>
                  </div>
                </div>
              </div>

              {(anyAnnualFail || instantFailCount > 0) && (
                <div className="flex items-center justify-between gap-3 p-3 rounded border border-amber-500/50 bg-amber-500/10 text-xs">
                  <span className="text-amber-300">
                    One or more survey detectors exceed compliance limits. Run Auto-Shield to upgrade unlocked barriers.
                  </span>
                  <button
                    type="button"
                    onClick={onAutoShield}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold shrink-0"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Auto-Shield Now
                  </button>
                </div>
              )}

              {annualRows.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)] py-8 text-center">
                  Place Survey Detectors (D) around your layout to compute NCRP 147 annual effective dose.
                </p>
              ) : (
                <div className="border border-[var(--border-hairline)] rounded overflow-x-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="bg-[var(--surface-panel-alt)] text-[var(--text-secondary)] border-b border-[var(--border-hairline)]">
                        <th className="text-left px-3 py-2 font-medium">Detector / Zone</th>
                        <th className="text-left px-3 py-2 font-medium">Occupancy (T)</th>
                        <th className="text-right px-3 py-2 font-medium">Instant Rate</th>
                        <th className="text-right px-3 py-2 font-medium">Annual Dose</th>
                        <th className="text-right px-3 py-2 font-medium">ICRP Limit</th>
                        <th className="text-right px-3 py-2 font-medium">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-hairline)]">
                      {annualRows.map(({ reading, occ, annualMSv, limitMSvYr, pct, status }) => (
                        <tr key={reading.detector.id} className="hover:bg-[var(--surface-panel-alt)]/40">
                          <td className="px-3 py-2">
                            <div className="font-medium text-[var(--text-primary)]">
                              {reading.detector.name}
                            </div>
                            <div className="text-[10px] uppercase font-mono text-[var(--text-muted)]">
                              {reading.detector.zone}
                            </div>
                          </td>
                          <td className="px-3 py-2">
                            <select
                              value={occ}
                              onChange={(e) =>
                                setOccOverrides((prev) => ({
                                  ...prev,
                                  [reading.detector.id]: Number(e.target.value),
                                }))
                              }
                              className="px-1.5 py-1 text-[11px] font-mono rounded border border-[var(--border-hairline)] bg-[var(--surface-input)] text-[var(--text-primary)]"
                            >
                              {OCCUPANCY_PRESETS.map((p) => (
                                <option key={p.id} value={p.factor}>
                                  {p.label}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-[var(--text-secondary)]">
                            {formatDose(reading.doseUSvH, project.settings.doseUnit)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums text-[var(--text-primary)]">
                            {annualMSv < 0.001 ? annualMSv.toExponential(1) : annualMSv.toFixed(3)} mSv/yr
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-[var(--text-muted)]">
                            {limitMSvYr.toFixed(1)} mSv/yr ({pct < 0.1 ? '<0.1' : pct.toFixed(1)}%)
                          </td>
                          <td
                            className={`px-3 py-2 text-right font-mono font-semibold ${
                              status === 'exceed'
                                ? 'text-red-400'
                                : status === 'warning'
                                  ? 'text-amber-400'
                                  : 'text-emerald-400'
                            }`}
                          >
                            {status.toUpperCase()}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <p className="text-[11px] text-[var(--text-muted)]">
                Annual dose = Instant Rate × Occupancy (T) × Use Factor (U) × Workload (hr/wk × 50 wk/yr). Screening estimate only; verify final plans with a licensed medical/health physicist.
              </p>
            </>
          )}

          {tab === 'compare' && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <label className="flex flex-col gap-1 text-xs">
                  <span className="text-[11px] font-medium text-[var(--text-muted)]">
                    Radiation Energy
                  </span>
                  <select
                    value={cmpEnergy}
                    onChange={(e) => setCmpEnergy(e.target.value as EnergyKey)}
                    className="px-2 py-1.5 text-xs rounded border border-[var(--border-hairline)] bg-[var(--surface-input)] text-[var(--text-primary)]"
                  >
                    {ENERGY_ORDER.map((k) => (
                      <option key={k} value={k}>
                        {ENERGY_PRESETS[k].shortLabel}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-xs">
                  <span className="text-[11px] font-medium text-[var(--text-muted)]">
                    Output @1m (µSv/h)
                  </span>
                  <input
                    type="number"
                    min={1}
                    value={cmpDose1m}
                    onChange={(e) => setCmpDose1m(Math.max(1, Number(e.target.value) || 1))}
                    className="px-2 py-1.5 text-xs font-mono tabular-nums rounded border border-[var(--border-hairline)] bg-[var(--surface-input)] text-[var(--text-primary)]"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs">
                  <span className="text-[11px] font-medium text-[var(--text-muted)]">
                    Distance (m)
                  </span>
                  <input
                    type="number"
                    min={0.2}
                    step={0.5}
                    value={cmpDist}
                    onChange={(e) => setCmpDist(Math.max(0.2, Number(e.target.value) || 0.2))}
                    className="px-2 py-1.5 text-xs font-mono tabular-nums rounded border border-[var(--border-hairline)] bg-[var(--surface-input)] text-[var(--text-primary)]"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs">
                  <span className="text-[11px] font-medium text-[var(--text-muted)]">
                    Target Limit (µSv/h)
                  </span>
                  <input
                    type="number"
                    min={0.01}
                    step={0.1}
                    value={cmpLimit}
                    onChange={(e) => setCmpLimit(Math.max(0.01, Number(e.target.value) || 0.01))}
                    className="px-2 py-1.5 text-xs font-mono tabular-nums rounded border border-[var(--border-hairline)] bg-[var(--surface-input)] text-[var(--text-primary)]"
                  />
                </label>
              </div>

              <div className="border border-[var(--border-hairline)] rounded overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-[var(--surface-panel-alt)] text-[var(--text-secondary)] border-b border-[var(--border-hairline)]">
                      <th className="text-left px-3 py-2 font-medium">Material</th>
                      <th className="text-right px-3 py-2 font-medium">Req. Thick</th>
                      <th className="text-right px-3 py-2 font-medium">HVL / TVL (cm)</th>
                      <th className="text-right px-3 py-2 font-medium">Weight / m²</th>
                      <th className="text-left px-3 py-2 font-medium w-44">Est. Cost / m²</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)]">
                    {cmpRows.map((row) => {
                      const barPct = Math.max(3, Math.round((row.costPerM2Usd / maxCost) * 100));
                      return (
                        <tr key={row.materialId} className="hover:bg-[var(--surface-panel-alt)]/40">
                          <td className="px-3 py-2">
                            <div className="font-medium text-[var(--text-primary)] flex items-center gap-2">
                              <span>{row.materialName}</span>
                              {row.isCheapest && (
                                <span className="text-[10px] font-mono text-emerald-400">LOWEST $</span>
                              )}
                              {row.isLightest && (
                                <span className="text-[10px] font-mono text-sky-400">LIGHTEST</span>
                              )}
                              {row.isThinnest && (
                                <span className="text-[10px] font-mono text-amber-400">THINNEST</span>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums text-[var(--text-primary)]">
                            {row.requiredThicknessCm.toFixed(2)} cm
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-[var(--text-muted)]">
                            {row.hvlCm.toFixed(2)} / {row.tvlCm.toFixed(2)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-[var(--text-secondary)]">
                            {row.massPerM2Kg.toFixed(0)} kg/m²
                          </td>
                          <td className="px-3 py-2">
                            <div className="flex items-center gap-2">
                              <div className="flex-1 h-2 rounded bg-[var(--surface-input)] overflow-hidden">
                                <div
                                  className={`h-full rounded ${
                                    row.isCheapest ? 'bg-emerald-500' : 'bg-sky-500'
                                  }`}
                                  style={{ width: `${barPct}%` }}
                                />
                              </div>
                              <span className="font-mono tabular-nums text-[var(--text-primary)] w-14 text-right">
                                {formatUsd(row.costPerM2Usd)}
                              </span>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <p className="text-[11px] text-[var(--text-muted)]">
                Sorted lowest to highest installed material cost per square meter using {project.settings.useBuildup ? 'broad-beam buildup' : 'narrow-beam attenuation'}.
              </p>
            </>
          )}

          {tab === 'decay' && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <label className="flex flex-col gap-1 text-xs">
                  <span className="text-[11px] font-medium text-[var(--text-muted)]">
                    Radioisotope
                  </span>
                  <select
                    value={isoKey}
                    onChange={(e) => {
                      const next = e.target.value as EnergyKey;
                      setIsoKey(next);
                      setIsoDose1m(ENERGY_PRESETS[next].defaultDoseAt1mUSvH);
                      setElapsedHours(Number((ENERGY_PRESETS[next].halfLifeHours ?? 6).toFixed(1)));
                    }}
                    className="px-2 py-1.5 text-xs rounded border border-[var(--border-hairline)] bg-[var(--surface-input)] text-[var(--text-primary)]"
                  >
                    {isotopeKeys.map((k) => (
                      <option key={k} value={k}>
                        {ENERGY_PRESETS[k].shortLabel} (T½ {formatHalfLife(ENERGY_PRESETS[k].halfLifeHours!)})
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-xs">
                  <span className="text-[11px] font-medium text-[var(--text-muted)]">
                    Initial @1m (µSv/h)
                  </span>
                  <input
                    type="number"
                    min={1}
                    value={isoDose1m}
                    onChange={(e) => setIsoDose1m(Math.max(1, Number(e.target.value) || 1))}
                    className="px-2 py-1.5 text-xs font-mono tabular-nums rounded border border-[var(--border-hairline)] bg-[var(--surface-input)] text-[var(--text-primary)]"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs">
                  <span className="text-[11px] font-medium text-[var(--text-muted)]">
                    Elapsed Time (hr)
                  </span>
                  <input
                    type="number"
                    min={0}
                    step={halfLifeH >= 24 ? 24 : 1}
                    value={elapsedHours}
                    onChange={(e) => setElapsedHours(Math.max(0, Number(e.target.value) || 0))}
                    className="px-2 py-1.5 text-xs font-mono tabular-nums rounded border border-[var(--border-hairline)] bg-[var(--surface-input)] text-[var(--text-primary)]"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs">
                  <span className="text-[11px] font-medium text-[var(--text-muted)]">
                    Safe Limit (µSv/h)
                  </span>
                  <input
                    type="number"
                    min={0.05}
                    step={0.1}
                    value={safeTargetUSvH}
                    onChange={(e) => setSafeTargetUSvH(Math.max(0.05, Number(e.target.value) || 0.5))}
                    className="px-2 py-1.5 text-xs font-mono tabular-nums rounded border border-[var(--border-hairline)] bg-[var(--surface-input)] text-[var(--text-primary)]"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-3 rounded border border-[var(--border-hairline)] bg-[var(--surface-input)]">
                  <div className="text-[11px] font-medium text-[var(--text-muted)]">
                    Remaining Activity
                  </div>
                  <div className="text-xl font-mono font-bold tabular-nums text-sky-400 mt-0.5">
                    {(decayFrac * 100).toFixed(2)}%
                  </div>
                  <div className="text-[11px] font-mono text-[var(--text-secondary)]">
                    {(elapsedHours / halfLifeH).toFixed(2)} half-lives elapsed
                  </div>
                </div>
                <div className="p-3 rounded border border-[var(--border-hairline)] bg-[var(--surface-input)]">
                  <div className="text-[11px] font-medium text-[var(--text-muted)]">
                    Decayed Output @1m
                  </div>
                  <div className="text-xl font-mono font-bold tabular-nums text-amber-400 mt-0.5">
                    {formatDose(decayedDose1m, project.settings.doseUnit)}
                  </div>
                  <div className="text-[11px] font-mono text-[var(--text-secondary)]">
                    T½ = {formatHalfLife(halfLifeH)}
                  </div>
                </div>
                <div className="p-3 rounded border border-[var(--border-hairline)] bg-[var(--surface-input)]">
                  <div className="text-[11px] font-medium text-[var(--text-muted)]">
                    Unshielded Safe Distance
                  </div>
                  <div className="text-xl font-mono font-bold tabular-nums text-emerald-400 mt-0.5">
                    {safeDistLaterM.toFixed(1)} m
                  </div>
                  <div className="text-[11px] font-mono text-[var(--text-secondary)]">
                    Was {safeDistNowM.toFixed(1)} m at t = 0
                  </div>
                </div>
              </div>

              <div className="p-3.5 rounded border border-[var(--border-hairline)] bg-[var(--surface-input)]">
                <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)] mb-2">
                  <span>Exponential Decay Curve — A(t) = A₀ · (1/2)^(t / T½)</span>
                  <span className="font-mono text-sky-400">
                    Marker: {formatHalfLife(elapsedHours)} ({(decayFrac * 100).toFixed(1)}%)
                  </span>
                </div>
                <svg viewBox={`0 0 ${decayPlot.W} ${decayPlot.H}`} className="w-full h-40">
                  {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
                    const y = decayPlot.padT + (1 - frac) * decayPlot.innerH;
                    return (
                      <g key={frac}>
                        <line
                          x1={decayPlot.padL}
                          y1={y}
                          x2={decayPlot.padL + decayPlot.innerW}
                          y2={y}
                          stroke="var(--border-hairline)"
                          strokeDasharray={frac === 0 ? undefined : '3 3'}
                        />
                        <text
                          x={decayPlot.padL - 6}
                          y={y + 3}
                          textAnchor="end"
                          fill="var(--text-muted)"
                          fontSize="9"
                          fontFamily="var(--font-mono)"
                        >
                          {Math.round(frac * 100)}%
                        </text>
                      </g>
                    );
                  })}
                  <polyline
                    fill="none"
                    stroke="#0ea5e9"
                    strokeWidth="2.2"
                    points={decayPlot.polyline}
                  />
                  <line
                    x1={decayPlot.markerX}
                    y1={decayPlot.padT}
                    x2={decayPlot.markerX}
                    y2={decayPlot.padT + decayPlot.innerH}
                    stroke="#f59e0b"
                    strokeDasharray="3 3"
                  />
                  <circle cx={decayPlot.markerX} cy={decayPlot.markerY} r="4.5" fill="#f59e0b" stroke="#0c1118" strokeWidth="1.5" />
                  {[0, 1, 2, 3, 4, 5].map((n) => {
                    const x = decayPlot.padL + ((n * halfLifeH) / decayPlot.maxH) * decayPlot.innerW;
                    if (x > decayPlot.W - 8) return null;
                    return (
                      <text
                        key={n}
                        x={x}
                        y={decayPlot.H - 8}
                        textAnchor="middle"
                        fill="var(--text-muted)"
                        fontSize="9"
                        fontFamily="var(--font-mono)"
                      >
                        {n} T½
                      </text>
                    );
                  })}
                </svg>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
