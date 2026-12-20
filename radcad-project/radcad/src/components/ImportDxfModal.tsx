import { useMemo, useRef, useState } from 'react';
import { AlertTriangle, FileUp, Upload, X } from 'lucide-react';
import { DxfUnitMode, isBinaryDwgBuffer, parseDxfToEntities } from '../cad/dxfImport';
import { CadEntity } from '../cad/types';

interface ImportDxfModalProps {
  open: boolean;
  onClose: () => void;
  onApply: (entities: CadEntity[], mode: 'replace' | 'merge', fileName: string) => void;
}

export function ImportDxfModal({ open, onClose, onApply }: ImportDxfModalProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState<string>('');
  const [rawDxf, setRawDxf] = useState<string>('');
  const [binaryDwgError, setBinaryDwgError] = useState(false);
  const [unitMode, setUnitMode] = useState<DxfUnitMode>('auto');
  const [centerOnOrigin, setCenterOnOrigin] = useState(true);
  const [wallThickCm, setWallThickCm] = useState<number>(20);
  const [useLayerMat, setUseLayerMat] = useState(true);

  const parsed = useMemo(() => {
    if (!rawDxf || binaryDwgError) return null;
    return parseDxfToEntities(rawDxf, {
      unitMode,
      centerOnOrigin,
      defaultThicknessCm: useLayerMat ? undefined : wallThickCm,
    });
  }, [rawDxf, binaryDwgError, unitMode, centerOnOrigin, useLayerMat, wallThickCm]);

  if (!open) return null;

  const handleFile = (file: File | undefined) => {
    if (!file) return;
    setFileName(file.name);
    setBinaryDwgError(false);
    const reader = new FileReader();
    reader.onload = () => {
      const content = String(reader.result || '');
      if (isBinaryDwgBuffer(content) || file.name.toLowerCase().endsWith('.dwg')) {
        setBinaryDwgError(true);
        setRawDxf('');
        return;
      }
      setRawDxf(content);
    };
    reader.readAsText(file);
  };

  const resetAndClose = () => {
    setFileName('');
    setRawDxf('');
    setBinaryDwgError(false);
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Import AutoCAD DXF File"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={resetAndClose}
    >
      <div
        className="w-full max-w-lg rounded-md border border-[var(--border-hairline)] bg-[var(--surface-panel)] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border-hairline)]">
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">
              Import AutoCAD Drawing (.dxf)
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              Bring in lines, polylines, arcs, circles, and text labels as editable RadCAD shielding elements.
            </p>
          </div>
          <button
            type="button"
            onClick={resetAndClose}
            aria-label="Close DXF import dialog"
            className="p-1.5 rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-panel-alt)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <input
            ref={fileRef}
            type="file"
            accept=".dxf,.dwg"
            className="hidden"
            onChange={(e) => {
              handleFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />

          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              handleFile(e.dataTransfer.files?.[0]);
            }}
            className="w-full flex flex-col items-center justify-center gap-2 py-6 px-4 rounded border-2 border-dashed border-[var(--border-hairline)] hover:border-sky-500/70 bg-[var(--surface-input)] transition-colors"
          >
            <FileUp className="w-6 h-6 text-sky-400" />
            <div className="text-xs font-medium text-[var(--text-primary)]">
              {fileName || 'Click to choose an AutoCAD .dxf file (or drop here)'}
            </div>
            <div className="text-[11px] text-[var(--text-muted)]">
              Supports ASCII DXF from AutoCAD, LibreCAD, QCAD, BricsCAD, and RadCAD
            </div>
          </button>

          {binaryDwgError && (
            <div className="flex items-start gap-2.5 p-3 rounded border border-amber-500/50 bg-amber-500/10 text-xs text-amber-300">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold">Binary .DWG detected</div>
                <p className="text-amber-200/85 mt-0.5">
                  Please save or export the file as <strong>ASCII DXF (.dxf)</strong> in AutoCAD (Save As → DXF), then upload it here to edit directly in RadCAD.
                </p>
              </div>
            </div>
          )}

          {parsed && (
            <>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <label className="flex flex-col gap-1">
                  <span className="text-[10px] font-medium text-[var(--text-secondary)]">
                    Drawing Units
                  </span>
                  <select
                    value={unitMode}
                    onChange={(e) => setUnitMode(e.target.value as DxfUnitMode)}
                    className="px-2 py-1.5 rounded border border-[var(--border-hairline)] bg-[var(--surface-input)] text-[var(--text-primary)]"
                  >
                    <option value="auto">Auto ({parsed.stats.detectedUnit})</option>
                    <option value="m">Meters (m)</option>
                    <option value="cm">Centimeters (cm)</option>
                    <option value="mm">Millimeters (mm)</option>
                    <option value="ft">Feet (ft)</option>
                    <option value="in">Inches (in)</option>
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[10px] font-medium text-[var(--text-secondary)]">
                    Default Wall Thickness (cm)
                  </span>
                  <input
                    type="number"
                    min={0.1}
                    max={200}
                    step={1}
                    disabled={useLayerMat}
                    value={wallThickCm}
                    onChange={(e) => setWallThickCm(Math.max(0.1, Number(e.target.value) || 20))}
                    className="px-2 py-1.5 font-mono tabular-nums rounded border border-[var(--border-hairline)] bg-[var(--surface-input)] text-[var(--text-primary)] disabled:opacity-45"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[var(--text-secondary)]">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={centerOnOrigin}
                    onChange={(e) => setCenterOnOrigin(e.target.checked)}
                    className="w-3.5 h-3.5 accent-sky-500"
                  />
                  Center drawing on (0, 0)
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={useLayerMat}
                    onChange={(e) => setUseLayerMat(e.target.checked)}
                    className="w-3.5 h-3.5 accent-sky-500"
                  />
                  Auto-detect materials from layer names
                </label>
              </div>

              <div className="p-3 rounded border border-[var(--border-hairline)] bg-[var(--surface-panel-alt)]/60 text-xs space-y-1">
                <div className="font-semibold text-[var(--text-primary)]">
                  Ready to import {parsed.entities.length} editable elements
                </div>
                <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] font-mono text-[var(--text-secondary)]">
                  <span>Walls: {parsed.stats.walls}</span>
                  <span>Openings: {parsed.stats.openings}</span>
                  <span>Blocks: {parsed.stats.blocks}</span>
                  <span>Sources: {parsed.stats.sources}</span>
                  <span>Detectors: {parsed.stats.detectors}</span>
                  <span>Labels: {parsed.stats.labels}</span>
                </div>
                {parsed.stats.layersFound.length > 0 && (
                  <div className="text-[10px] text-[var(--text-muted)] truncate">
                    Layers: {parsed.stats.layersFound.slice(0, 6).join(', ')}
                    {parsed.stats.layersFound.length > 6 ? ` +${parsed.stats.layersFound.length - 6}` : ''}
                  </div>
                )}
                {parsed.warning && (
                  <div className="text-[11px] text-amber-400 pt-1">{parsed.warning}</div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--border-hairline)]">
                <button
                  type="button"
                  onClick={() => {
                    onApply(parsed.entities, 'merge', fileName);
                    resetAndClose();
                  }}
                  disabled={parsed.entities.length === 0}
                  className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border border-[var(--border-hairline)] bg-[var(--surface-panel-alt)] hover:border-sky-500/60 text-[var(--text-primary)] disabled:opacity-40"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Add to Current
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onApply(parsed.entities, 'replace', fileName);
                    resetAndClose();
                  }}
                  disabled={parsed.entities.length === 0}
                  className="px-3.5 py-1.5 text-xs font-semibold rounded bg-sky-500 hover:bg-sky-400 text-white disabled:opacity-40"
                >
                  Replace Design
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
