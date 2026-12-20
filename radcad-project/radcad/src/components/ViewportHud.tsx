import {
  Flame,
  Maximize2,
  Sparkles,
  Waves,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { displayDoseUnit, formatDoseValueOnly } from '../cad/physics';
import { sampleColormap } from '../cad/renderer';
import { ColormapId, DoseUnit, LayerConfig } from '../cad/types';

interface ViewportHudProps {
  heatmapVisible: boolean;
  contoursVisible: boolean;
  raysVisible: boolean;
  onToggleLayer: (id: LayerConfig['id']) => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onZoomExtents: () => void;
  colormap: ColormapId;
  minDoseUSvH: number;
  maxDoseUSvH: number;
  doseUnit: DoseUnit;
  logScale: boolean;
  exceedCount: number;
  detectorCount: number;
}

export function ViewportHud({
  heatmapVisible,
  contoursVisible,
  raysVisible,
  onToggleLayer,
  onZoomIn,
  onZoomOut,
  onZoomExtents,
  colormap,
  minDoseUSvH,
  maxDoseUSvH,
  doseUnit,
  logScale,
  exceedCount,
  detectorCount,
}: ViewportHudProps) {
  const stops = [0, 0.25, 0.5, 0.75, 1].map((t) => {
    const [r, g, b] = sampleColormap(t, colormap);
    return `rgb(${r},${g},${b}) ${Math.round(t * 100)}%`;
  });
  const gradientCss = `linear-gradient(to right, ${stops.join(', ')})`;
  const midVal = logScale
    ? Math.sqrt(Math.max(1e-4, minDoseUSvH) * Math.max(1e-4, maxDoseUSvH))
    : (minDoseUSvH + maxDoseUSvH) * 0.5;

  return (
    <>
      {/* Top-right compact overlay controls */}
      <div className="pointer-events-auto absolute top-2.5 right-2.5 flex items-center gap-1 p-1 rounded border border-[var(--border-hairline)] bg-[var(--surface-panel)]/92 backdrop-blur-sm z-10">
        <button
          type="button"
          onClick={() => onToggleLayer('heatmap')}
          aria-pressed={heatmapVisible}
          title="Toggle Dose Heatmap"
          className={`flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded transition-colors ${
            heatmapVisible
              ? 'bg-amber-500/20 text-amber-400'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <Flame className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Heatmap</span>
        </button>
        <button
          type="button"
          onClick={() => onToggleLayer('contours')}
          aria-pressed={contoursVisible}
          title="Toggle Isodose Contours"
          className={`flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded transition-colors ${
            contoursVisible
              ? 'bg-sky-500/20 text-sky-400'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <Waves className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Contours</span>
        </button>
        <button
          type="button"
          onClick={() => onToggleLayer('rays')}
          aria-pressed={raysVisible}
          title="Toggle Ray Tracing"
          className={`flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded transition-colors ${
            raysVisible
              ? 'bg-orange-500/20 text-orange-400'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Rays</span>
        </button>
        <div className="h-4 w-px bg-[var(--border-hairline)] mx-0.5" />
        <button
          type="button"
          onClick={onZoomIn}
          aria-label="Zoom in"
          title="Zoom In (+)"
          className="p-1 rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-panel-alt)]"
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={onZoomOut}
          aria-label="Zoom out"
          title="Zoom Out (-)"
          className="p-1 rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-panel-alt)]"
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={onZoomExtents}
          aria-label="Zoom extents"
          title="Zoom Extents (Z)"
          className="p-1 rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-panel-alt)]"
        >
          <Maximize2 className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Bottom-left Dose Scale Colorbar Legend */}
      <div className="pointer-events-none absolute bottom-3 left-3 flex flex-col gap-1 px-2.5 py-2 rounded border border-[var(--border-hairline)] bg-[var(--surface-panel)]/90 backdrop-blur-sm z-10 w-48 sm:w-56">
        <div className="flex items-center justify-between text-[10px] font-medium text-[var(--text-secondary)]">
          <span>Dose Rate ({displayDoseUnit(doseUnit)})</span>
          <span className="font-mono text-[var(--text-muted)]">
            {logScale ? 'Log' : 'Linear'}
          </span>
        </div>
        <div
          className="h-2.5 w-full rounded-sm border border-white/10"
          style={{ background: gradientCss }}
        />
        <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-[var(--text-secondary)]">
          <span>{formatDoseValueOnly(minDoseUSvH, doseUnit)}</span>
          <span>{formatDoseValueOnly(midVal, doseUnit)}</span>
          <span>{formatDoseValueOnly(maxDoseUSvH, doseUnit)}</span>
        </div>
        {detectorCount > 0 && (
          <div className="pt-1 border-t border-[var(--border-hairline)] flex items-center justify-between text-[10px]">
            <span className="text-[var(--text-muted)]">Detectors</span>
            <span className={`font-mono font-semibold ${exceedCount > 0 ? 'text-red-400' : 'text-emerald-400'}`}>
              {exceedCount > 0
                ? `${exceedCount} Exceed / ${detectorCount}`
                : `All ${detectorCount} Pass`}
            </span>
          </div>
        )}
      </div>
    </>
  );
}
