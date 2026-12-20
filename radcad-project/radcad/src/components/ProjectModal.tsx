import { useRef } from 'react';
import { FilePlus2, FileUp, FolderOpen, Trash2, Upload, X } from 'lucide-react';
import { TEMPLATES } from '../cad/templates';
import { DesignProject } from '../cad/types';

interface ProjectModalProps {
  open: boolean;
  onClose: () => void;
  savedProjects: DesignProject[];
  currentProjectId: string;
  onLoadProject: (proj: DesignProject) => void;
  onDeleteSaved: (id: string) => void;
  onImportJson: (proj: DesignProject) => void;
  onOpenImportDxf: () => void;
}

export function ProjectModal({
  open,
  onClose,
  savedProjects,
  currentProjectId,
  onLoadProject,
  onDeleteSaved,
  onImportJson,
  onOpenImportDxf,
}: ProjectModalProps) {
  const fileRef = useRef<HTMLInputElement>(null);

  if (!open) return null;

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as DesignProject;
        if (parsed && Array.isArray(parsed.entities) && Array.isArray(parsed.layers)) {
          onImportJson(parsed);
          onClose();
        }
      } catch {
        // Ignore invalid files quietly
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Design Library and Templates"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-[2px] p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[85vh] flex flex-col rounded-md border border-[var(--border-hairline)] bg-[var(--surface-panel)] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border-hairline)]">
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">
              Shielding Designs & Templates
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              Open a locally saved CAD drawing or start from an engineering facility blueprint.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <input
              ref={fileRef}
              type="file"
              accept=".json"
              className="hidden"
              onChange={handleFile}
            />
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenImportDxf();
              }}
              className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded border border-sky-500/50 bg-sky-500/10 hover:bg-sky-500/20 text-sky-400"
            >
              <FileUp className="w-3.5 h-3.5" />
              Import DXF
            </button>
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded border border-[var(--border-hairline)] bg-[var(--surface-panel-alt)] hover:border-sky-500/60 text-[var(--text-primary)]"
            >
              <Upload className="w-3.5 h-3.5" />
              Import JSON
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close designs dialog"
              className="p-1.5 rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-panel-alt)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {/* Saved Projects */}
          {savedProjects.length > 0 && (
            <section className="space-y-2.5">
              <h3 className="text-xs font-semibold text-[var(--text-secondary)] flex items-center gap-1.5">
                <FolderOpen className="w-3.5 h-3.5 text-sky-400" />
                Saved Designs ({savedProjects.length})
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {savedProjects.map((p) => {
                  const isCurrent = p.id === currentProjectId;
                  return (
                    <div
                      key={p.id}
                      className={`flex items-start justify-between gap-2 p-3 rounded border transition-colors ${
                        isCurrent
                          ? 'border-sky-500 bg-sky-500/10'
                          : 'border-[var(--border-hairline)] bg-[var(--surface-panel-alt)]/50 hover:border-sky-500/60'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onLoadProject(p);
                          onClose();
                        }}
                        className="text-left flex-1 min-w-0"
                      >
                        <div className="text-sm font-medium text-[var(--text-primary)] truncate">
                          {p.name}
                        </div>
                        <div className="text-[11px] font-mono text-[var(--text-muted)] mt-0.5">
                          {p.projectCode} · {p.revision} · {p.entities.length} objects
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteSaved(p.id)}
                        aria-label={`Delete saved design ${p.name}`}
                        className="p-1.5 rounded text-[var(--text-muted)] hover:text-red-400 hover:bg-red-500/10"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Templates */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-semibold text-[var(--text-secondary)] flex items-center gap-1.5">
              <FilePlus2 className="w-3.5 h-3.5 text-amber-400" />
              Start From Blueprint Template
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => {
                    const fresh = tpl.build();
                    fresh.id = `proj_${tpl.id}_${Date.now().toString(36)}`;
                    onLoadProject(fresh);
                    onClose();
                  }}
                  className="text-left p-3.5 rounded border border-[var(--border-hairline)] bg-[var(--surface-panel-alt)]/40 hover:border-sky-500/70 hover:bg-[var(--surface-panel-alt)] transition-colors space-y-1.5"
                >
                  <div className="text-[11px] font-mono text-amber-400">{tpl.category}</div>
                  <div className="text-sm font-semibold text-[var(--text-primary)]">{tpl.name}</div>
                  <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                    {tpl.summary}
                  </p>
                </button>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
