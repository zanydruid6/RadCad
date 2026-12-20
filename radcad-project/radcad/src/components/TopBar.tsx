import { useState, useRef, useEffect } from 'react';
import {
  Activity,
  ChevronDown,
  Download,
  FileText,
  FileUp,
  FolderOpen,
  Moon,
  Radiation,
  Redo2,
  Save,
  Sun,
  Undo2,
} from 'lucide-react';
import { LengthUnit } from '../cad/types';

interface TopBarProps {
  designName: string;
  revision: string;
  onChangeDesignName: (name: string) => void;
  onOpenProjects: () => void;
  onImportDxf: () => void;
  onSaveProject: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  lengthUnit: LengthUnit;
  onChangeLengthUnit: (u: LengthUnit) => void;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onExportJson: () => void;
  onExportDxf: () => void;
  onExportPng: () => void;
  onExportCsv: () => void;
  onOpenAnalysis: () => void;
  onPrintSheet: () => void;
  saveFlash: boolean;
}

export function TopBar({
  designName,
  revision,
  onChangeDesignName,
  onOpenProjects,
  onImportDxf,
  onSaveProject,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  lengthUnit,
  onChangeLengthUnit,
  theme,
  onToggleTheme,
  onExportJson,
  onExportDxf,
  onExportPng,
  onExportCsv,
  onOpenAnalysis,
  onPrintSheet,
  saveFlash,
}: TopBarProps) {
  const [exportOpen, setExportOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setExportOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  return (
    <header className="h-12 shrink-0 flex items-center justify-between gap-4 px-3 sm:px-4 bg-[var(--surface-panel)] border-b border-[var(--border-hairline)] z-30">
      {/* Left: Brand & Design Name */}
      <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
        <div className="flex items-center gap-2 shrink-0">
          <Radiation className="w-5 h-5 text-amber-500" />
          <span className="font-semibold tracking-tight text-sm sm:text-base whitespace-nowrap text-[var(--text-primary)]">
            RadCAD
          </span>
        </div>

        <span className="text-[var(--border-hairline)] hidden sm:inline" aria-hidden="true">
          /
        </span>

        <input
          type="text"
          value={designName}
          onChange={(e) => onChangeDesignName(e.target.value)}
          aria-label="Design name"
          title="Rename current shielding design"
          className="min-w-0 flex-1 max-w-[260px] sm:w-64 px-2 py-1 text-sm font-medium rounded bg-transparent border border-transparent hover:border-[var(--border-hairline)] focus:border-sky-500 focus:bg-[var(--surface-input)] focus:outline-none text-[var(--text-primary)] truncate"
        />

        <span className="hidden lg:inline text-xs font-mono text-[var(--text-muted)] whitespace-nowrap shrink-0">
          {revision}
        </span>
      </div>

      {/* Center: Quick Undo/Redo & Units */}
      <div className="hidden md:flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onUndo}
          disabled={!canUndo}
          aria-label="Undo"
          title="Undo (Ctrl+Z)"
          className="p-1.5 rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-panel-alt)] disabled:opacity-35 disabled:pointer-events-none transition-colors"
        >
          <Undo2 className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={onRedo}
          disabled={!canRedo}
          aria-label="Redo"
          title="Redo (Ctrl+Y)"
          className="p-1.5 rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-panel-alt)] disabled:opacity-35 disabled:pointer-events-none transition-colors"
        >
          <Redo2 className="w-4 h-4" />
        </button>

        <div className="h-4 w-px bg-[var(--border-hairline)] mx-1" />

        <div className="flex items-center bg-[var(--surface-input)] border border-[var(--border-hairline)] rounded p-0.5">
          {(['m', 'cm', 'ft'] as LengthUnit[]).map((u) => (
            <button
              key={u}
              type="button"
              onClick={() => onChangeLengthUnit(u)}
              aria-label={`Use ${u} units`}
              className={`px-2 py-0.5 text-xs font-mono rounded transition-colors whitespace-nowrap shrink-0 ${
                lengthUnit === u
                  ? 'bg-sky-500 text-white font-medium'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {u}
            </button>
          ))}
        </div>
      </div>

      {/* Right: Actions */}
      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        <button
          type="button"
          onClick={onOpenProjects}
          className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded border border-[var(--border-hairline)] bg-[var(--surface-panel-alt)] hover:border-sky-500/60 text-[var(--text-primary)] transition-colors whitespace-nowrap shrink-0"
        >
          <FolderOpen className="w-3.5 h-3.5 text-sky-400" />
          <span className="hidden sm:inline">Designs</span>
        </button>

        <button
          type="button"
          onClick={onImportDxf}
          title="Import AutoCAD DXF (.dxf) to edit"
          className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded border border-[var(--border-hairline)] bg-[var(--surface-panel-alt)] hover:border-sky-500/60 text-[var(--text-primary)] transition-colors whitespace-nowrap shrink-0"
        >
          <FileUp className="w-3.5 h-3.5 text-sky-400" />
          <span className="hidden lg:inline">Import</span>
        </button>

        <button
          type="button"
          onClick={onSaveProject}
          className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded border transition-colors whitespace-nowrap shrink-0 ${
            saveFlash
              ? 'border-emerald-500 bg-emerald-500/15 text-emerald-400'
              : 'border-[var(--border-hairline)] bg-[var(--surface-panel-alt)] hover:border-sky-500/60 text-[var(--text-primary)]'
          }`}
          title="Save design locally (Ctrl+S)"
        >
          <Save className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">{saveFlash ? 'Saved' : 'Save'}</span>
        </button>

        <button
          type="button"
          onClick={onOpenAnalysis}
          title="Shielding Analysis Suite (NCRP 147, Material Compare, Decay)"
          className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded border border-[var(--border-hairline)] bg-[var(--surface-panel-alt)] hover:border-sky-500/60 text-[var(--text-primary)] transition-colors whitespace-nowrap shrink-0"
        >
          <Activity className="w-3.5 h-3.5 text-emerald-400" />
          <span className="hidden lg:inline">Analyze</span>
        </button>

        <button
          type="button"
          onClick={onPrintSheet}
          title="Generate Engineering Report (PDF / CSV / TXT)"
          className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded border border-[var(--border-hairline)] bg-[var(--surface-panel-alt)] hover:border-sky-500/60 text-[var(--text-primary)] transition-colors whitespace-nowrap shrink-0"
        >
          <FileText className="w-3.5 h-3.5 text-amber-400" />
          <span className="hidden lg:inline">Report</span>
        </button>

        <button
          type="button"
          onClick={onToggleTheme}
          aria-label="Toggle color theme"
          title={theme === 'dark' ? 'Switch to Light Blueprint' : 'Switch to Dark Model Space'}
          className="p-1.5 rounded border border-[var(--border-hairline)] bg-[var(--surface-panel-alt)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors shrink-0"
        >
          {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>

        <div className="relative" ref={menuRef}>
          <button
            type="button"
            onClick={() => setExportOpen((v) => !v)}
            aria-expanded={exportOpen}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded bg-sky-500 hover:bg-sky-400 text-white transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Export</span>
            <ChevronDown className="w-3 h-3" />
          </button>

          {exportOpen && (
            <div className="absolute right-0 mt-1.5 w-48 py-1 rounded border border-[var(--border-hairline)] bg-[var(--surface-panel)] shadow-xl z-50">
              <button
                type="button"
                onClick={() => {
                  onExportDxf();
                  setExportOpen(false);
                }}
                className="w-full text-left px-3 py-2 text-xs hover:bg-[var(--surface-panel-alt)] text-[var(--text-primary)] flex items-center justify-between"
              >
                <span>AutoCAD DXF (.dxf)</span>
                <span className="font-mono text-[10px] text-[var(--text-muted)]">CAD</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onExportPng();
                  setExportOpen(false);
                }}
                className="w-full text-left px-3 py-2 text-xs hover:bg-[var(--surface-panel-alt)] text-[var(--text-primary)] flex items-center justify-between"
              >
                <span>Viewport Image (.png)</span>
                <span className="font-mono text-[10px] text-[var(--text-muted)]">IMG</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onExportCsv();
                  setExportOpen(false);
                }}
                className="w-full text-left px-3 py-2 text-xs hover:bg-[var(--surface-panel-alt)] text-[var(--text-primary)] flex items-center justify-between"
              >
                <span>Dose & BOM Report (.csv)</span>
                <span className="font-mono text-[10px] text-[var(--text-muted)]">CSV</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onPrintSheet();
                  setExportOpen(false);
                }}
                className="w-full text-left px-3 py-2 text-xs hover:bg-[var(--surface-panel-alt)] text-[var(--text-primary)] flex items-center justify-between"
              >
                <span>Generate Report (.pdf)</span>
                <span className="font-mono text-[10px] text-sky-400">RPT</span>
              </button>
              <div className="my-1 border-t border-[var(--border-hairline)]" />
              <button
                type="button"
                onClick={() => {
                  onExportJson();
                  setExportOpen(false);
                }}
                className="w-full text-left px-3 py-2 text-xs hover:bg-[var(--surface-panel-alt)] text-[var(--text-primary)] flex items-center justify-between"
              >
                <span>Project Backup (.json)</span>
                <span className="font-mono text-[10px] text-[var(--text-muted)]">JSON</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
