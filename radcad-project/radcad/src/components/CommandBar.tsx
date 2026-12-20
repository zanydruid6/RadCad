import { useState } from 'react';
import { Terminal } from 'lucide-react';
import { formatDose, formatLength } from '../cad/physics';
import { DoseUnit, LengthUnit, Point } from '../cad/types';

interface CommandBarProps {
  cursorWorld: Point | null;
  cursorDoseUSvH: number | null;
  lengthUnit: LengthUnit;
  doseUnit: DoseUnit;
  gridVisible: boolean;
  gridSnap: boolean;
  orthoMode: boolean;
  osnap: boolean;
  onToggleGrid: () => void;
  onToggleSnap: () => void;
  onToggleOrtho: () => void;
  onToggleOsnap: () => void;
  lastMessage: string;
  onExecuteCommand: (raw: string) => void;
}

export function CommandBar({
  cursorWorld,
  cursorDoseUSvH,
  lengthUnit,
  doseUnit,
  gridVisible,
  gridSnap,
  orthoMode,
  osnap,
  onToggleGrid,
  onToggleSnap,
  onToggleOrtho,
  onToggleOsnap,
  lastMessage,
  onExecuteCommand,
}: CommandBarProps) {
  const [cmd, setCmd] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!cmd.trim()) return;
    onExecuteCommand(cmd.trim());
    setCmd('');
  };

  return (
    <footer className="shrink-0 bg-[var(--surface-panel)] border-t border-[var(--border-hairline)] flex flex-col sm:flex-row sm:items-center justify-between gap-1 px-3 py-1.5 z-20">
      {/* AutoCAD-style command prompt */}
      <form onSubmit={handleSubmit} className="flex items-center gap-2 flex-1 min-w-0">
        <Terminal className="w-3.5 h-3.5 text-sky-400 shrink-0" />
        <input
          type="text"
          value={cmd}
          onChange={(e) => setCmd(e.target.value)}
          placeholder="Command: WALL, BLOCK, DOOR, SOURCE, DETECTOR, DIM, ZOOM, HELP..."
          aria-label="CAD command line"
          className="flex-1 min-w-0 bg-transparent text-xs font-mono text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
        />
        {lastMessage && (
          <span className="hidden lg:inline text-[11px] font-mono text-[var(--text-muted)] truncate max-w-[300px]">
            {lastMessage}
          </span>
        )}
      </form>

      {/* Live cursor coordinates, dose rate & drafting snap toggles */}
      <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0 text-[11px] font-mono tabular-nums">
        <div className="flex items-center gap-2 text-[var(--text-secondary)]">
          <span>
            X:{cursorWorld ? formatLength(cursorWorld.x, lengthUnit) : '—'}
          </span>
          <span>
            Y:{cursorWorld ? formatLength(cursorWorld.y, lengthUnit) : '—'}
          </span>
          <span className="text-amber-400 font-medium hidden sm:inline">
            {cursorDoseUSvH !== null ? formatDose(cursorDoseUSvH, doseUnit) : '—'}
          </span>
        </div>

        <div className="flex items-center gap-1">
          <SnapToggle label="GRID" active={gridVisible} onClick={onToggleGrid} title="Toggle Grid (F7)" />
          <SnapToggle label="SNAP" active={gridSnap} onClick={onToggleSnap} title="Toggle Grid Snap (F9)" />
          <SnapToggle label="ORTHO" active={orthoMode} onClick={onToggleOrtho} title="Toggle Ortho 90° (F8)" />
          <SnapToggle label="OSNAP" active={osnap} onClick={onToggleOsnap} title="Toggle Object Snap (F3)" />
        </div>
      </div>
    </footer>
  );
}

function SnapToggle({
  label,
  active,
  onClick,
  title,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
  title: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      title={title}
      className={`px-1.5 py-0.5 text-[10px] font-mono rounded border transition-colors ${
        active
          ? 'bg-sky-500/20 border-sky-500/60 text-sky-400 font-semibold'
          : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
      }`}
    >
      {label}
    </button>
  );
}
