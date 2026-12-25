import React, { useState } from 'react';
import { ArrowLeft, ExternalLink, Pencil, Trash2, Check, X } from 'lucide-react';
import type { ModuleId, PlannerActivity, StudySessionRecord, TaskItem } from '../../../shared/types';
import { apiRequest } from '../../api';
import { formatDurationShort } from '../../utils/chartExport';

export interface DrilldownContext {
  title: string;
  subtitle: string;
  dateFilter?: string; // YYYY-MM-DD or prefix
  kindFilter?: string;
  sessions: StudySessionRecord[];
  activities?: PlannerActivity[];
  tasks?: TaskItem[];
  sourceModule?: ModuleId;
  sourceModuleLabel?: string;
}

interface AnalyticsDrilldownDrawerProps {
  context: DrilldownContext;
  onClose: () => void;
  onNavigate: (moduleId: ModuleId) => void;
  onDataMutated: () => void;
  onToast: (msg: string, tone?: 'success' | 'info' | 'error') => void;
}

export const AnalyticsDrilldownDrawer: React.FC<AnalyticsDrilldownDrawerProps> = ({
  context,
  onClose,
  onNavigate,
  onDataMutated,
  onToast,
}) => {
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [editDurationMin, setEditDurationMin] = useState<string>('');
  const [editQuestions, setEditQuestions] = useState<string>('');
  const [editSummary, setEditSummary] = useState<string>('');

  const beginEdit = (s: StudySessionRecord) => {
    setEditingSessionId(s.id);
    setEditDurationMin(String(Math.round(s.durationSec / 60)));
    setEditQuestions(s.questionsAttempted !== null ? String(s.questionsAttempted) : '');
    setEditSummary(s.summary || '');
  };

  const saveEdit = async (s: StudySessionRecord) => {
    const mins = Math.max(0, Math.round(Number(editDurationMin) || 0));
    try {
      await apiRequest(`/api/study-sessions/${s.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          durationSec: mins * 60,
          questionsAttempted: s.kind === 'problem_solving' ? Math.max(0, Math.floor(Number(editQuestions) || 0)) : null,
          summary: editSummary,
        }),
      });
      setEditingSessionId(null);
      onToast('Session updated — analytics recomputed', 'success');
      onDataMutated();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update session', 'error');
    }
  };

  const deleteSession = async (id: string) => {
    try {
      await apiRequest(`/api/study-sessions/${id}`, { method: 'DELETE' });
      onToast('Session moved to Recycle Bin — analytics recomputed', 'info');
      onDataMutated();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to delete session', 'error');
    }
  };

  const totalSec = context.sessions.reduce((acc, s) => acc + s.durationSec, 0);

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end pr-modal-backdrop no-print"
      role="dialog"
      aria-modal="true"
      aria-label={context.title}
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl h-full flex flex-col border-l shadow-2xl overflow-hidden"
        style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-start justify-between gap-3 px-5 py-4 border-b shrink-0"
          style={{ borderColor: 'var(--pr-border)' }}
        >
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="pr-btn text-xs py-1 px-2"
                onClick={onClose}
                title="Back to analytics view with prior filters restored"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back
              </button>
              <h2 className="text-sm font-semibold truncate" style={{ color: 'var(--pr-heading)' }}>
                {context.title}
              </h2>
            </div>
            <p className="text-xs mt-1" style={{ color: 'var(--pr-text-muted)' }}>
              {context.subtitle} · {context.sessions.length} session{context.sessions.length === 1 ? '' : 's'} (
              <span className="font-mono-tabular">{formatDurationShort(totalSec)}</span>)
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {context.sourceModule && (
              <button
                type="button"
                className="pr-btn text-xs py-1 px-2.5"
                onClick={() => {
                  onClose();
                  onNavigate(context.sourceModule!);
                }}
              >
                Open {context.sourceModuleLabel || context.sourceModule}
                <ExternalLink className="w-3 h-3" />
              </button>
            )}
            <button type="button" className="pr-icon-btn" onClick={onClose} aria-label="Close drill-down">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 flex flex-col gap-5">
          {/* Sessions Section */}
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wide mb-2" style={{ color: 'var(--pr-text-muted)' }}>
              Recorded Sessions ({context.sessions.length})
            </h3>
            {context.sessions.length === 0 ? (
              <p className="text-xs py-3" style={{ color: 'var(--pr-text-muted)' }}>
                No logged sessions match this selection.
              </p>
            ) : (
              <div className="divide-y rounded-lg border" style={{ borderColor: 'var(--pr-border)' }}>
                {context.sessions.map((s) => (
                  <div key={s.id} className="p-3 text-xs flex flex-col gap-2" style={{ borderColor: 'var(--pr-divider)' }}>
                    {editingSessionId === s.id ? (
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                            Duration (min)
                          </span>
                          <input
                            type="number"
                            min={0}
                            className="pr-input text-xs font-mono-tabular"
                            value={editDurationMin}
                            onChange={(e) => setEditDurationMin(e.target.value)}
                          />
                        </label>
                        {s.kind === 'problem_solving' && (
                          <label className="flex flex-col gap-1">
                            <span className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                              Questions Attempted
                            </span>
                            <input
                              type="number"
                              min={0}
                              className="pr-input text-xs font-mono-tabular"
                              value={editQuestions}
                              onChange={(e) => setEditQuestions(e.target.value)}
                            />
                          </label>
                        )}
                        <label className="flex flex-col gap-1 sm:col-span-3">
                          <span className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                            Summary
                          </span>
                          <input
                            type="text"
                            className="pr-input text-xs"
                            value={editSummary}
                            onChange={(e) => setEditSummary(e.target.value)}
                          />
                        </label>
                        <div className="sm:col-span-3 flex justify-end gap-2">
                          <button type="button" className="pr-btn text-xs py-1" onClick={() => setEditingSessionId(null)}>
                            Cancel
                          </button>
                          <button type="button" className="pr-btn-primary text-xs py-1" onClick={() => void saveEdit(s)}>
                            <Check className="w-3.5 h-3.5" />
                            Save
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="font-medium truncate" style={{ color: 'var(--pr-text-primary)' }}>
                            {s.subjectName || 'Focused Session'}
                            {s.topicName ? ` — ${s.topicName}` : ''}
                          </div>
                          <div className="text-[11px] mt-0.5" style={{ color: 'var(--pr-text-muted)' }}>
                            <span className="font-mono-tabular">{s.date}</span> ·{' '}
                            <span>
                              {s.activityCategoryName || s.kind.replace('_', ' ')}
                              {s.activitySubcategoryName ? ` › ${s.activitySubcategoryName}` : ''}
                            </span>{' '}
                            ·{' '}
                            <span className="font-mono-tabular font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                              {formatDurationShort(s.durationSec)}
                            </span>
                            {s.questionsAttempted !== null ? (
                              <span className="font-mono-tabular"> · {s.questionsAttempted} attempts</span>
                            ) : null}
                            {s.isManual ? <span> · Manual entry</span> : <span> · Timer</span>}
                          </div>
                          {s.summary && (
                            <p className="text-[11px] mt-1" style={{ color: 'var(--pr-text-secondary)' }}>
                              {s.summary}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            className="pr-icon-btn"
                            title="Edit session"
                            aria-label={`Edit session ${s.subjectName}`}
                            onClick={() => beginEdit(s)}
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            className="pr-icon-btn"
                            title="Move session to Recycle Bin"
                            aria-label={`Delete session ${s.subjectName}`}
                            onClick={() => void deleteSession(s.id)}
                          >
                            <Trash2 className="w-3.5 h-3.5" style={{ color: 'var(--pr-error)' }} />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Planned Activities Section (when present) */}
          {context.activities && context.activities.length > 0 && (
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wide mb-2" style={{ color: 'var(--pr-text-muted)' }}>
                Planned Activities ({context.activities.length})
              </h3>
              <div className="divide-y rounded-lg border" style={{ borderColor: 'var(--pr-border)' }}>
                {context.activities.map((a) => (
                  <div
                    key={a.id}
                    className="px-3 py-2.5 text-xs flex items-center justify-between gap-2"
                    style={{ borderColor: 'var(--pr-divider)' }}
                  >
                    <div className="min-w-0">
                      <div className="font-medium truncate" style={{ color: 'var(--pr-text-primary)' }}>
                        {a.title}
                      </div>
                      <div className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                        <span className="font-mono-tabular">{a.date || 'Unscheduled'}</span> · {a.category} · Planned{' '}
                        <span className="font-mono-tabular">{a.plannedDurationMin}m</span> · Actual{' '}
                        <span className="font-mono-tabular">{formatDurationShort(a.actualDurationSec)}</span>
                      </div>
                    </div>
                    <span
                      className="text-[11px] font-medium capitalize shrink-0"
                      style={{
                        color:
                          a.state === 'completed'
                            ? 'var(--pr-success)'
                            : a.state === 'skipped'
                            ? 'var(--pr-error)'
                            : 'var(--pr-text-secondary)',
                      }}
                    >
                      {a.state.replace('_', ' ')}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Tasks Section (when present) */}
          {context.tasks && context.tasks.length > 0 && (
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wide mb-2" style={{ color: 'var(--pr-text-muted)' }}>
                Tasks ({context.tasks.length})
              </h3>
              <div className="divide-y rounded-lg border" style={{ borderColor: 'var(--pr-border)' }}>
                {context.tasks.map((t) => (
                  <div
                    key={t.id}
                    className="px-3 py-2.5 text-xs flex items-center justify-between gap-2"
                    style={{ borderColor: 'var(--pr-divider)' }}
                  >
                    <div className="min-w-0">
                      <div
                        className={`font-medium truncate ${t.completed ? 'line-through opacity-70' : ''}`}
                        style={{ color: 'var(--pr-text-primary)' }}
                      >
                        {t.title}
                      </div>
                      <div className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                        Due: <span className="font-mono-tabular">{t.dueDate || 'Unscheduled'}</span>
                        {t.completedAt ? (
                          <span>
                            {' '}
                            · Completed: <span className="font-mono-tabular">{t.completedAt.slice(0, 10)}</span>
                          </span>
                        ) : null}
                      </div>
                    </div>
                    <span
                      className="text-[11px] font-medium shrink-0"
                      style={{ color: t.completed ? 'var(--pr-success)' : 'var(--pr-text-secondary)' }}
                    >
                      {t.completed ? 'Completed' : 'Open'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
