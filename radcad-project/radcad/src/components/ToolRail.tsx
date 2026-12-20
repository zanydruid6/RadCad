import { useState } from 'react';
import {
  Box,
  DoorOpen,
  Eraser,
  Hand,
  Minus,
  MousePointer2,
  Radar,
  Radiation,
  Ruler,
  Scissors,
  SquareActivity,
  Trash2,
  Type,
} from 'lucide-react';
import { MATERIAL_ORDER, MATERIALS } from '../cad/materials';
import { MaterialId, ToolId } from '../cad/types';

interface ToolRailProps {
  activeTool: ToolId;
  onSelectTool: (t: ToolId) => void;
  activeMaterialId: MaterialId;
  onChangeMaterial: (m: MaterialId) => void;
  activeThicknessCm: number;
  onChangeThickness: (cm: number) => void;
  activeBlockShape: 'rect' | 'circle';
  onChangeBlockShape: (shape: 'rect' | 'circle') => void;
  activeOpeningType: 'door' | 'window';
  onChangeOpeningType: (type: 'door' | 'window') => void;
  scissorMode: 'split' | 'gap' | 'line';
  onChangeScissorMode: (mode: 'split' | 'gap' | 'line') => void;
  scissorGapM: number;
  onChangeScissorGapM: (gapM: number) => void;
  onClearAll: () => void;
}

const TOOLS: Array<{ id: ToolId; label: string; key: string; icon: typeof MousePointer2 }> = [
  { id: 'select', label: 'Select', key: 'V', icon: MousePointer2 },
  { id: 'wall', label: 'Wall', key: 'W', icon: Minus },
  { id: 'block', label: 'Block', key: 'B', icon: Box },
  { id: 'opening', label: 'Door/Win', key: 'G', icon: DoorOpen },
  { id: 'source', label: 'Source', key: 'S', icon: Radiation },
  { id: 'detector', label: 'Detector', key: 'D', icon: Radar },
  { id: 'dimension', label: 'Dim', key: 'M', icon: Ruler },
  { id: 'label', label: 'Label', key: 'T', icon: Type },
  { id: 'measure', label: 'Inspect', key: 'I', icon: SquareActivity },
  { id: 'scissor', label: 'Scissor', key: 'X', icon: Scissors },
  { id: 'erase', label: 'Erase', key: 'E', icon: Eraser },
  { id: 'pan', label: 'Pan', key: 'H', icon: Hand },
];

export function ToolRail({
  activeTool,
  onSelectTool,
  activeMaterialId,
  onChangeMaterial,
  activeThicknessCm,
  onChangeThickness,
  activeBlockShape,
  onChangeBlockShape,
  activeOpeningType,
  onChangeOpeningType,
  scissorMode,
  onChangeScissorMode,
  scissorGapM,
  onChangeScissorGapM,
  onClearAll,
}: ToolRailProps) {
  const [confirmClear, setConfirmClear] = useState(false);
  const showMaterialBar =
    activeTool === 'wall' || activeTool === 'block' || activeTool === 'opening';

  return (
    <aside className="relative flex flex-row md:flex-col shrink-0 bg-[var(--surface-panel)] border-b md:border-b-0 md:border-r border-[var(--border-hairline)] z-30 overflow-x-auto md:overflow-x-visible">
      <nav
        aria-label="Drafting tools"
        className="flex md:flex-col items-center gap-0.5 p-1.5 md:w-[68px]"
      >
        {TOOLS.map((tool) => {
          const Icon = tool.icon;
          const active = activeTool === tool.id;
          return (
            <button
              key={tool.id}
              type="button"
              onClick={() => onSelectTool(tool.id)}
              aria-pressed={active}
              title={`${tool.label} (${tool.key})`}
              className={`group flex flex-col items-center justify-center w-12 md:w-14 h-11 md:h-12 rounded border transition-colors shrink-0 ${
                active
                  ? 'bg-sky-500/15 border-sky-500/70 text-sky-400'
                  : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-panel-alt)]'
              }`}
            >
              <Icon
                className={`w-4 h-4 ${
                  tool.id === 'source' && !active
                    ? 'text-amber-500/80'
                    : (tool.id === 'scissor' || tool.id === 'erase') && !active
                      ? 'text-red-400/85'
                      : ''
                }`}
              />
              <span className="text-[10px] leading-tight mt-1 font-medium whitespace-nowrap">
                {tool.label}
              </span>
            </button>
          );
        })}
      </nav>

      {/* Contextual quick-draw options floating cleanly beside rail on desktop */}
      {showMaterialBar && (
        <div className="hidden md:flex flex-col gap-2.5 absolute left-[72px] top-12 w-56 p-3 rounded border border-[var(--border-hairline)] bg-[var(--surface-panel)] shadow-xl z-40">
          <div className="text-[11px] font-semibold text-[var(--text-primary)]">
            {activeTool === 'wall'
              ? 'New Shield Wall'
              : activeTool === 'block'
                ? 'New Shield Block'
                : 'New Door / Window'}
          </div>

          <label className="flex flex-col gap-1">
            <span className="text-[10px] font-medium text-[var(--text-secondary)]">Material</span>
            <select
              value={activeMaterialId}
              onChange={(e) => onChangeMaterial(e.target.value as MaterialId)}
              className="px-2 py-1 text-xs rounded border border-[var(--border-hairline)] bg-[var(--surface-input)] text-[var(--text-primary)] focus:border-sky-500 focus:outline-none"
            >
              {MATERIAL_ORDER.map((id) => (
                <option key={id} value={id}>
                  {MATERIALS[id].name}
                </option>
              ))}
            </select>
          </label>

          {activeTool !== 'block' && (
            <label className="flex flex-col gap-1">
              <span className="text-[10px] font-medium text-[var(--text-secondary)]">
                Thickness (cm)
              </span>
              <input
                type="number"
                min={0.05}
                max={300}
                step={0.1}
                value={activeThicknessCm}
                onChange={(e) => onChangeThickness(Math.max(0.05, Number(e.target.value) || 0.1))}
                className="px-2 py-1 text-xs font-mono tabular-nums rounded border border-[var(--border-hairline)] bg-[var(--surface-input)] text-[var(--text-primary)] focus:border-sky-500 focus:outline-none"
              />
            </label>
          )}

          {activeTool === 'block' && (
            <div className="flex items-center gap-1 p-0.5 rounded bg-[var(--surface-input)] border border-[var(--border-hairline)]">
              <button
                type="button"
                onClick={() => onChangeBlockShape('rect')}
                className={`flex-1 py-1 text-[11px] rounded font-medium ${
                  activeBlockShape === 'rect'
                    ? 'bg-sky-500 text-white'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                Rectangle
              </button>
              <button
                type="button"
                onClick={() => onChangeBlockShape('circle')}
                className={`flex-1 py-1 text-[11px] rounded font-medium ${
                  activeBlockShape === 'circle'
                    ? 'bg-sky-500 text-white'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                Cylinder
              </button>
            </div>
          )}

          {activeTool === 'opening' && (
            <div className="flex items-center gap-1 p-0.5 rounded bg-[var(--surface-input)] border border-[var(--border-hairline)]">
              <button
                type="button"
                onClick={() => onChangeOpeningType('window')}
                className={`flex-1 py-1 text-[11px] rounded font-medium ${
                  activeOpeningType === 'window'
                    ? 'bg-sky-500 text-white'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                Window
              </button>
              <button
                type="button"
                onClick={() => onChangeOpeningType('door')}
                className={`flex-1 py-1 text-[11px] rounded font-medium ${
                  activeOpeningType === 'door'
                    ? 'bg-sky-500 text-white'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                Door
              </button>
            </div>
          )}

          <p className="text-[10px] leading-snug text-[var(--text-muted)]">
            {activeTool === 'wall'
              ? 'Click start and end points on canvas. Hold Shift or toggle Ortho (F8) for crisp 90° walls.'
              : activeTool === 'block'
                ? 'Click and drag diagonally to place a solid shielding enclosure or drum.'
                : 'Click two points along a wall to insert a shielded door or lead-glass window.'}
          </p>
        </div>
      )}
      {/* Scissor / Trim contextual options */}
      {activeTool === 'scissor' && (
        <div className="hidden md:flex flex-col gap-2.5 absolute left-[72px] top-12 w-56 p-3 rounded border border-red-500/50 bg-[var(--surface-panel)] shadow-xl z-40">
          <div className="text-[11px] font-semibold text-red-400 flex items-center gap-1.5">
            <Scissors className="w-3.5 h-3.5" />
            Scissor / Cut Tool
          </div>

          <div className="flex items-center gap-1 p-0.5 rounded bg-[var(--surface-input)] border border-[var(--border-hairline)]">
            {([
              { id: 'split', label: 'Split' },
              { id: 'gap', label: 'Gap' },
              { id: 'line', label: 'Line' },
            ] as const).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => onChangeScissorMode(m.id)}
                className={`flex-1 py-1 text-[11px] rounded font-medium transition-colors ${
                  scissorMode === m.id
                    ? 'bg-red-500 text-white'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          {scissorMode === 'gap' && (
            <label className="flex flex-col gap-1">
              <span className="text-[10px] font-medium text-[var(--text-secondary)]">
                Cut Gap Width (m)
              </span>
              <input
                type="number"
                min={0.2}
                max={4.0}
                step={0.1}
                value={scissorGapM}
                onChange={(e) => onChangeScissorGapM(Math.max(0.2, Math.min(4.0, Number(e.target.value) || 1.0)))}
                className="px-2 py-1 text-xs font-mono tabular-nums rounded border border-[var(--border-hairline)] bg-[var(--surface-input)] text-[var(--text-primary)] focus:border-red-500 focus:outline-none"
              />
            </label>
          )}

          <p className="text-[10px] leading-snug text-[var(--text-muted)]">
            {scissorMode === 'split'
              ? 'Click any wall or opening to snip it into two separate parts, or click any block, source, detector, or label to remove it.'
              : scissorMode === 'gap'
                ? 'Click on a wall to scissor out an open doorway or gap right where you point.'
                : 'Drag a red scissor line across walls to slice them all at once, or across objects to cut them out.'}
          </p>
        </div>
      )}
      {/* Erase / Remove contextual options */}
      {activeTool === 'erase' && (
        <div className="hidden md:flex flex-col gap-2.5 absolute left-[72px] top-12 w-56 p-3 rounded border border-red-500/50 bg-[var(--surface-panel)] shadow-xl z-40">
          <div className="text-[11px] font-semibold text-red-400 flex items-center gap-1.5">
            <Eraser className="w-3.5 h-3.5" />
            Erase / Remove Tool
          </div>
          <p className="text-[10px] leading-snug text-[var(--text-muted)]">
            Click any wall, door, window, block, source, detector, dimension, or label to remove it immediately. Press Ctrl+Z to undo.
          </p>
          <button
            type="button"
            onClick={() => {
              if (!confirmClear) {
                setConfirmClear(true);
                setTimeout(() => setConfirmClear(false), 3000);
                return;
              }
              setConfirmClear(false);
              onClearAll();
            }}
            className={`w-full flex items-center justify-center gap-1.5 py-1.5 text-[11px] font-medium rounded border transition-colors ${
              confirmClear
                ? 'border-red-500 bg-red-500 text-white'
                : 'border-red-500/40 bg-red-500/10 text-red-400 hover:bg-red-500/20'
            }`}
          >
            <Trash2 className="w-3.5 h-3.5" />
            {confirmClear ? 'Click Again to Clear All' : 'Clear Entire Drawing'}
          </button>
        </div>
      )}
    </aside>
  );
}
