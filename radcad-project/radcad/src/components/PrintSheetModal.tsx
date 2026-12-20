import { useMemo, useState } from 'react';
import {
  FileSpreadsheet,
  FileText,
  Printer,
  Radiation,
  X,
} from 'lucide-react';
import { ENERGY_PRESETS, MATERIALS } from '../cad/materials';
import {
  computeLeadEquivalentMm,
  computeMaterialTakeoff,
  formatDose,
  formatLength,
  formatMass,
  formatUsd,
} from '../cad/physics';
import { DesignProject, DetectorReading, EnergyKey } from '../cad/types';

interface PrintSheetModalProps {
  open: boolean;
  onClose: () => void;
  project: DesignProject;
  detectorReadings: DetectorReading[];
  snapshotUrl: string | null;
  onExportCsv: () => void;
  onExportTxt: () => void;
}

export function PrintSheetModal({
  open,
  onClose,
  project,
  detectorReadings,
  snapshotUrl,
  onExportCsv,
  onExportTxt,
}: PrintSheetModalProps) {
  const [includeSnapshot, setIncludeSnapshot] = useState(true);
  const [includeDetectors, setIncludeDetectors] = useState(true);
  const [includeBom, setIncludeBom] = useState(true);
  const [includeSchedule, setIncludeSchedule] = useState(true);
  const [includeSources, setIncludeSources] = useState(true);
  const [includeSignOff, setIncludeSignOff] = useState(true);

  const takeoff = useMemo(() => computeMaterialTakeoff(project.entities), [project.entities]);
  const totalMassKg = takeoff.reduce((s, r) => s + r.estimatedMassKg, 0);
  const totalCostUsd = takeoff.reduce((s, r) => s + r.estimatedCostUsd, 0);

  const sources = useMemo(
    () => project.entities.filter((e) => e.kind === 'source'),
    [project.entities]
  );
  const refEnergy: EnergyKey =
    sources[0] && sources[0].kind === 'source' ? sources[0].energyKey : 'xray_120';

  const barrierSchedule = useMemo(() => {
    return project.entities
      .filter((e) => e.kind === 'wall' || e.kind === 'opening' || e.kind === 'block')
      .map((e) => {
        if (e.kind === 'wall' || e.kind === 'opening') {
          const lenM = Math.hypot(e.x2 - e.x1, e.y2 - e.y1);
          const volM3 = lenM * (e.thicknessCm / 100) * e.heightM;
          const massKg = volM3 * MATERIALS[e.materialId].densityGcm3 * 1000;
          const costUsd = massKg * MATERIALS[e.materialId].costPerKgUsd;
          const pbEqMm = computeLeadEquivalentMm(e.materialId, e.thicknessCm, refEnergy);
          return {
            id: e.id,
            name: e.name,
            type: e.kind === 'opening' ? (e.openingType === 'window' ? 'Window' : 'Door') : 'Wall',
            material: MATERIALS[e.materialId].shortName,
            spec: `${e.thicknessCm} cm × ${e.heightM.toFixed(1)} m`,
            span: formatLength(lenM, project.settings.lengthUnit),
            pbEqMm,
            massKg,
            costUsd,
          };
        }
        const area =
          e.shape === 'circle'
            ? Math.PI * (e.width * 0.5) * (e.width * 0.5)
            : e.width * e.height;
        const volM3 = area * e.elevationM;
        const massKg = volM3 * MATERIALS[e.materialId].densityGcm3 * 1000;
        const costUsd = massKg * MATERIALS[e.materialId].costPerKgUsd;
        const refThickCm = Math.min(e.width, e.height) * 100;
        const pbEqMm = computeLeadEquivalentMm(e.materialId, refThickCm, refEnergy);
        return {
          id: e.id,
          name: e.name,
          type: e.shape === 'circle' ? 'Cylinder' : 'Block',
          material: MATERIALS[e.materialId].shortName,
          spec: `${e.width.toFixed(2)}×${e.height.toFixed(2)}×${e.elevationM.toFixed(1)} m`,
          span: e.shape === 'circle' ? `Ø${e.width.toFixed(2)} m` : `${area.toFixed(2)} m²`,
          pbEqMm,
          massKg,
          costUsd,
        };
      });
  }, [project.entities, project.settings.lengthUnit, refEnergy]);

  const passCount = detectorReadings.filter((r) => r.status === 'pass').length;
  const exceedCount = detectorReadings.filter((r) => r.status === 'exceed').length;

  if (!open) return null;

  const issueDate = new Date().toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });

  const sectionChecks = [
    { label: 'Layout Snapshot', checked: includeSnapshot, toggle: () => setIncludeSnapshot((v) => !v) },
    { label: 'Detectors', checked: includeDetectors, toggle: () => setIncludeDetectors((v) => !v) },
    { label: 'Material BOM', checked: includeBom, toggle: () => setIncludeBom((v) => !v) },
    { label: 'Barrier Schedule', checked: includeSchedule, toggle: () => setIncludeSchedule((v) => !v) },
    { label: 'Sources', checked: includeSources, toggle: () => setIncludeSources((v) => !v) },
    { label: 'Sign-Off Block', checked: includeSignOff, toggle: () => setIncludeSignOff((v) => !v) },
  ];

  return (
    <div
      id="radcad-print-overlay"
      className="fixed inset-0 z-50 bg-slate-950/85 overflow-y-auto p-3 sm:p-6 space-y-3"
    >
      {/* Screen-only Report Generator Toolbar */}
      <div className="print-hidden sticky top-0 z-10 shrink-0 max-w-[1040px] w-full mx-auto rounded border border-[var(--border-hairline)] bg-[var(--surface-panel)] text-[var(--text-primary)] shadow-2xl overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-b border-[var(--border-hairline)]">
          <div>
            <div className="text-sm font-semibold">Generate Engineering Report</div>
            <div className="text-xs text-[var(--text-secondary)]">
              Choose sections to include, then export as PDF, CSV, or text summary.
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onExportCsv}
              className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded border border-[var(--border-hairline)] bg-[var(--surface-panel-alt)] hover:border-sky-500/60 text-[var(--text-primary)]"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" />
              Export CSV
            </button>
            <button
              type="button"
              onClick={onExportTxt}
              className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded border border-[var(--border-hairline)] bg-[var(--surface-panel-alt)] hover:border-sky-500/60 text-[var(--text-primary)]"
            >
              <FileText className="w-3.5 h-3.5 text-amber-400" />
              Export TXT
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded bg-sky-500 hover:bg-sky-400 text-white"
            >
              <Printer className="w-3.5 h-3.5" />
              Print / Save PDF
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close report generator"
              className="p-1.5 rounded border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Section selection strip */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2 bg-[var(--surface-panel-alt)]/50 text-xs">
          <span className="text-[11px] font-medium text-[var(--text-muted)]">Include:</span>
          {sectionChecks.map((s) => (
            <label
              key={s.label}
              className="flex items-center gap-1.5 cursor-pointer text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <input
                type="checkbox"
                checked={s.checked}
                onChange={s.toggle}
                className="w-3.5 h-3.5 accent-sky-500"
              />
              <span>{s.label}</span>
            </label>
          ))}
        </div>
      </div>

      {/* Formal Printable Sheet */}
      <article
        id="radcad-print-sheet"
        className="max-w-[1040px] w-full mx-auto bg-white text-slate-900 border-2 border-slate-900 shadow-2xl p-6 space-y-5"
      >
        {/* Drawing Title Header */}
        <header className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b-2 border-slate-900">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded border-2 border-slate-900 flex items-center justify-center bg-amber-50">
              <Radiation className="w-6 h-6 text-amber-600" />
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight text-slate-900 leading-tight">
                {project.name}
              </h1>
              <p className="text-xs text-slate-600">
                Radiation Shielding Report &amp; Barrier Schedule —{' '}
                {project.facility || 'Unspecified Facility'}
              </p>
            </div>
          </div>
          <div className="text-right text-xs font-mono space-y-0.5">
            <div className="font-semibold text-slate-900">
              DWG NO: {project.projectCode || 'RC-001'} ·{' '}
              {/^rev\b/i.test(project.revision || '') ? project.revision : `REV ${project.revision || 'A'}`}
            </div>
            <div className="text-slate-600">DATE: {issueDate}</div>
            <div className="text-slate-600">AUTHOR: {project.author || 'Shielding Engineer'}</div>
          </div>
        </header>

        {/* CAD Snapshot */}
        {includeSnapshot && (
          <section className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-slate-700">
              <span>Shielding Layout Snapshot</span>
              <span className="font-mono font-normal">
                Buildup: {project.settings.useBuildup ? 'Enabled' : 'Disabled'} · Scale:{' '}
                {project.settings.logScale ? 'Log' : 'Linear'} ({project.settings.colormap})
              </span>
            </div>
            <div className="border border-slate-400 bg-slate-900 overflow-hidden flex items-center justify-center min-h-[240px]">
              {snapshotUrl ? (
                <img
                  src={snapshotUrl}
                  alt={`Radiation shielding layout for ${project.name}`}
                  className="w-full max-h-[380px] object-contain"
                />
              ) : (
                <div className="text-xs text-slate-300 py-12">
                  No viewport snapshot available.
                </div>
              )}
            </div>
          </section>
        )}

        {/* Detector Compliance + Material BOM */}
        {(includeDetectors || includeBom) && (
          <div
            className={`grid grid-cols-1 gap-5 ${
              includeDetectors && includeBom ? 'md:grid-cols-2' : ''
            }`}
          >
            {includeDetectors && (
              <section className="space-y-1.5">
                <div className="flex items-baseline justify-between border-b border-slate-900 pb-1">
                  <h2 className="text-xs font-bold uppercase tracking-wide">
                    Detector Compliance Sign-Off
                  </h2>
                  <span className="text-[11px] font-mono">
                    {passCount}/{detectorReadings.length} PASS
                    {exceedCount > 0 ? ` (${exceedCount} EXCEED)` : ''}
                  </span>
                </div>
                <table className="w-full text-[11px] border-collapse">
                  <thead>
                    <tr className="bg-slate-100 border-b border-slate-400 text-slate-700">
                      <th className="text-left py-1 px-2">Detector</th>
                      <th className="text-left py-1 px-2">Zone</th>
                      <th className="text-right py-1 px-2">Measured</th>
                      <th className="text-right py-1 px-2">Limit</th>
                      <th className="text-right py-1 px-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {detectorReadings.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-3 text-center text-slate-500">
                          No survey detectors placed.
                        </td>
                      </tr>
                    ) : (
                      detectorReadings.map((r) => (
                        <tr key={r.detector.id}>
                          <td className="py-1 px-2 font-medium">{r.detector.name}</td>
                          <td className="py-1 px-2 capitalize text-slate-600">{r.detector.zone}</td>
                          <td className="py-1 px-2 text-right font-mono tabular-nums">
                            {formatDose(r.doseUSvH, project.settings.doseUnit)}
                          </td>
                          <td className="py-1 px-2 text-right font-mono tabular-nums text-slate-600">
                            {formatDose(r.detector.limitUSvH, project.settings.doseUnit)}
                          </td>
                          <td
                            className={`py-1 px-2 text-right font-mono font-bold ${
                              r.status === 'exceed'
                                ? 'text-red-700'
                                : r.status === 'warning'
                                  ? 'text-amber-700'
                                  : 'text-emerald-700'
                            }`}
                          >
                            {r.status === 'exceed' ? 'EXCEED' : r.status === 'warning' ? 'NEAR' : 'PASS'}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </section>
            )}

            {includeBom && (
              <section className="space-y-1.5">
                <div className="flex items-baseline justify-between border-b border-slate-900 pb-1">
                  <h2 className="text-xs font-bold uppercase tracking-wide">
                    Material Takeoff &amp; Est. Cost
                  </h2>
                  <span className="text-[11px] font-mono tabular-nums">
                    {formatMass(totalMassKg)} · {formatUsd(totalCostUsd)}
                  </span>
                </div>
                <table className="w-full text-[11px] border-collapse">
                  <thead>
                    <tr className="bg-slate-100 border-b border-slate-400 text-slate-700">
                      <th className="text-left py-1 px-2">Material</th>
                      <th className="text-right py-1 px-2">Qty</th>
                      <th className="text-right py-1 px-2">Vol (m³)</th>
                      <th className="text-right py-1 px-2">Mass</th>
                      <th className="text-right py-1 px-2">Est. USD</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {takeoff.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-3 text-center text-slate-500">
                          No shielding barriers present.
                        </td>
                      </tr>
                    ) : (
                      takeoff.map((row) => (
                        <tr key={row.materialId}>
                          <td className="py-1 px-2 font-medium">{MATERIALS[row.materialId].name}</td>
                          <td className="py-1 px-2 text-right font-mono tabular-nums">{row.count}</td>
                          <td className="py-1 px-2 text-right font-mono tabular-nums">
                            {row.totalVolumeM3.toFixed(2)}
                          </td>
                          <td className="py-1 px-2 text-right font-mono tabular-nums">
                            {formatMass(row.estimatedMassKg)}
                          </td>
                          <td className="py-1 px-2 text-right font-mono tabular-nums">
                            {formatUsd(row.estimatedCostUsd)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </section>
            )}
          </div>
        )}

        {/* AutoCAD-style Barrier & Element Schedule */}
        {includeSchedule && (
          <section className="space-y-1.5">
            <div className="flex items-baseline justify-between border-b border-slate-900 pb-1">
              <h2 className="text-xs font-bold uppercase tracking-wide">
                Barrier &amp; Shielding Element Schedule
              </h2>
              <span className="text-[11px] font-mono text-slate-600">
                {barrierSchedule.length} items · Pb eq @ {ENERGY_PRESETS[refEnergy].shortLabel}
              </span>
            </div>
            <table className="w-full text-[11px] border-collapse">
              <thead>
                <tr className="bg-slate-100 border-b border-slate-400 text-slate-700">
                  <th className="text-left py-1 px-2">Element Name</th>
                  <th className="text-left py-1 px-2">Type</th>
                  <th className="text-left py-1 px-2">Material</th>
                  <th className="text-left py-1 px-2">Section</th>
                  <th className="text-right py-1 px-2">Span / Area</th>
                  <th className="text-right py-1 px-2">Pb eq</th>
                  <th className="text-right py-1 px-2">Mass</th>
                  <th className="text-right py-1 px-2">Est. USD</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {barrierSchedule.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-3 text-center text-slate-500">
                      No barriers drawn yet.
                    </td>
                  </tr>
                ) : (
                  barrierSchedule.map((row) => (
                    <tr key={row.id}>
                      <td className="py-1 px-2 font-medium">{row.name}</td>
                      <td className="py-1 px-2 text-slate-600">{row.type}</td>
                      <td className="py-1 px-2">{row.material}</td>
                      <td className="py-1 px-2 font-mono tabular-nums text-slate-700">{row.spec}</td>
                      <td className="py-1 px-2 text-right font-mono tabular-nums">{row.span}</td>
                      <td className="py-1 px-2 text-right font-mono tabular-nums">
                        {row.pbEqMm.toFixed(1)} mm
                      </td>
                      <td className="py-1 px-2 text-right font-mono tabular-nums">
                        {formatMass(row.massKg)}
                      </td>
                      <td className="py-1 px-2 text-right font-mono tabular-nums">
                        {formatUsd(row.costUsd)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </section>
        )}

        {/* Source Inventory */}
        {includeSources && sources.length > 0 && (
          <section className="space-y-1.5">
            <h2 className="text-xs font-bold uppercase tracking-wide border-b border-slate-900 pb-1">
              Radiation Source Inventory
            </h2>
            <table className="w-full text-[11px] border-collapse">
              <thead>
                <tr className="bg-slate-100 border-b border-slate-400 text-slate-700">
                  <th className="text-left py-1 px-2">Source Name</th>
                  <th className="text-left py-1 px-2">Radiation / Isotope</th>
                  <th className="text-right py-1 px-2">Output @ 1m</th>
                  <th className="text-left py-1 px-2">Collimation</th>
                  <th className="text-right py-1 px-2">Coordinates (m)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {sources.map((s) => (
                  <tr key={s.id}>
                    <td className="py-1 px-2 font-medium">{s.name}</td>
                    <td className="py-1 px-2 text-slate-700">
                      {ENERGY_PRESETS[s.energyKey].label}
                    </td>
                    <td className="py-1 px-2 text-right font-mono tabular-nums">
                      {formatDose(s.doseRateAt1mUSvH, project.settings.doseUnit)}
                    </td>
                    <td className="py-1 px-2 text-slate-600">
                      {s.collimated ? `${s.beamSpreadDeg}° @ ${s.beamAngleDeg}°` : 'Isotropic 360°'}
                    </td>
                    <td className="py-1 px-2 text-right font-mono tabular-nums text-slate-600">
                      ({s.x.toFixed(2)}, {s.y.toFixed(2)})
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        {/* Formal Title Block Footer */}
        {includeSignOff && (
          <footer className="pt-3 border-t-2 border-slate-900 grid grid-cols-2 sm:grid-cols-4 gap-3 text-[10px]">
            <div className="border border-slate-400 p-2">
              <div className="text-slate-500 uppercase">Prepared By</div>
              <div className="font-semibold mt-1">{project.author || '—'}</div>
            </div>
            <div className="border border-slate-400 p-2">
              <div className="text-slate-500 uppercase">Reviewed By (RSO)</div>
              <div className="mt-3 border-t border-dotted border-slate-400" />
            </div>
            <div className="border border-slate-400 p-2">
              <div className="text-slate-500 uppercase">Material Basis</div>
              <div className="mt-1 text-slate-700">Indicative USD/kg estimate</div>
            </div>
            <div className="border border-slate-400 p-2">
              <div className="text-slate-500 uppercase">Report Status</div>
              <div className="font-mono font-bold mt-1">
                {exceedCount > 0 ? 'ACTION REQUIRED' : 'PRELIMINARY PASS'}
              </div>
            </div>
          </footer>
        )}
      </article>
    </div>
  );
}
