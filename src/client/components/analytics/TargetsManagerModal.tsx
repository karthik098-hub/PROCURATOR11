import React, { useState } from 'react';
import { Plus, Trash2, X, Check } from 'lucide-react';
import type {
  AnalyticsTargetMetric,
  AnalyticsTargetPeriod,
  AnalyticsTargetRecord,
  AnalyticsTargetScopeType,
} from '../../../shared/analyticsTypes';
import type { AcademicSubject, ProjectRecord } from '../../../shared/types';
import { apiRequest } from '../../api';
import { useProcurator } from '../../context/ProcuratorContext';

interface TargetsManagerModalProps {
  targets: AnalyticsTargetRecord[];
  subjects: AcademicSubject[];
  projects: ProjectRecord[];
  onClose: () => void;
  onChanged: () => void;
  onToast: (msg: string, tone?: 'success' | 'info' | 'error') => void;
}

const METRIC_LABELS: Record<AnalyticsTargetMetric, { label: string; unit: string }> = {
  productive_minutes: { label: 'Productive Time', unit: 'min' },
  study_minutes: { label: 'Study Time', unit: 'min' },
  practice_minutes: { label: 'Problem Solving Time', unit: 'min' },
  activity_minutes: { label: 'Activity Category Time', unit: 'min' },
  questions_attempted: { label: 'Questions Attempted', unit: 'questions' },
  revision_sessions: { label: 'Revision Sessions Completed', unit: 'revisions' },
};

const EXAMPLE_SUGGESTIONS: {
  label: string;
  metric: AnalyticsTargetMetric;
  period: AnalyticsTargetPeriod;
  targetValue: number;
}[] = [
  { label: 'Example: 180m daily productive', metric: 'productive_minutes', period: 'daily', targetValue: 180 },
  { label: 'Example: 10h weekly study', metric: 'study_minutes', period: 'weekly', targetValue: 600 },
  { label: 'Example: 50 weekly questions', metric: 'questions_attempted', period: 'weekly', targetValue: 50 },
  { label: 'Example: 6 weekly revisions', metric: 'revision_sessions', period: 'weekly', targetValue: 6 },
];

export const TargetsManagerModal: React.FC<TargetsManagerModalProps> = ({
  targets,
  subjects,
  projects,
  onClose,
  onChanged,
  onToast,
}) => {
  const { studySections, activityCategories } = useProcurator();
  const activeStudySections = studySections.filter((s) => !s.archived);
  const activeActivityCats = activityCategories
    .filter((c) => !c.archived)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  const [editingId, setEditingId] = useState<string | null>(null);
  const [metric, setMetric] = useState<AnalyticsTargetMetric>('productive_minutes');
  const [period, setPeriod] = useState<AnalyticsTargetPeriod>('daily');
  const [scopeType, setScopeType] = useState<AnalyticsTargetScopeType>('all');
  const [scopeId, setScopeId] = useState<string>('');
  const [targetValue, setTargetValue] = useState<string>('');
  const [saving, setSaving] = useState(false);

  const resetForm = () => {
    setEditingId(null);
    setMetric('productive_minutes');
    setPeriod('daily');
    setScopeType('all');
    setScopeId('');
    setTargetValue('');
  };

  const resolveScopeLabel = (): string => {
    if (scopeType === 'all') return 'All Workspace';
    if (scopeType === 'scope') {
      return (
        studySections.find((s) => s.id === scopeId || s.internalKey === scopeId)?.name ||
        (scopeId === 'semester' ? 'Semester' : scopeId === 'gate' ? 'GATE' : scopeId || 'Study Section')
      );
    }
    if (scopeType === 'subject') {
      return subjects.find((s) => s.id === scopeId)?.name || 'Subject';
    }
    if (scopeType === 'project') {
      return projects.find((p) => p.id === scopeId)?.title || 'Project';
    }
    if (scopeType === 'activity_category') {
      const cat = activityCategories.find((c) => c.id === scopeId);
      if (!cat) return 'Activity Category';
      if (cat.parentId) {
        const parent = activityCategories.find((p) => p.id === cat.parentId);
        return parent ? `${parent.name} › ${cat.name}` : cat.name;
      }
      return cat.name;
    }
    return 'All Workspace';
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const numeric = Number(targetValue);
    if (!Number.isFinite(numeric) || numeric <= 0) {
      onToast('Enter a positive target value', 'error');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        metric,
        period,
        scopeType,
        scopeId: scopeType === 'all' ? null : scopeId || null,
        scopeLabel: resolveScopeLabel(),
        targetValue: numeric,
        unit: METRIC_LABELS[metric].unit,
        enabled: true,
      };
      if (editingId) {
        await apiRequest(`/api/analytics/targets/${editingId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        onToast('Target updated', 'success');
      } else {
        await apiRequest('/api/analytics/targets', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        onToast('Target created', 'success');
      }
      resetForm();
      onChanged();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save target', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleEnabled = async (t: AnalyticsTargetRecord) => {
    try {
      await apiRequest(`/api/analytics/targets/${t.id}`, {
        method: 'PUT',
        body: JSON.stringify({ enabled: !t.enabled }),
      });
      onChanged();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to toggle target', 'error');
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await apiRequest(`/api/analytics/targets/${id}`, { method: 'DELETE' });
      onToast('Target removed', 'info');
      onChanged();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to delete target', 'error');
    }
  };

  const startEdit = (t: AnalyticsTargetRecord) => {
    setEditingId(t.id);
    setMetric(t.metric);
    setPeriod(t.period);
    setScopeType(t.scopeType);
    setScopeId(t.scopeId || '');
    setTargetValue(String(t.targetValue));
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 pr-modal-backdrop no-print"
      role="dialog"
      aria-modal="true"
      aria-label="Manage Analytics Targets"
      onClick={onClose}
    >
      <div
        className="pr-modal-panel w-full max-w-2xl max-h-[86vh] flex flex-col p-5 gap-4 overflow-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold" style={{ color: 'var(--pr-heading)' }}>
              Progress Targets
            </h2>
            <p className="text-xs mt-0.5" style={{ color: 'var(--pr-text-muted)' }}>
              Optional explicit targets you define yourself. No target is ever created automatically.
            </p>
          </div>
          <button type="button" className="pr-icon-btn" onClick={onClose} aria-label="Close targets manager">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Uncommitted example presets (prefill form only) */}
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span style={{ color: 'var(--pr-text-muted)' }}>Prefill example:</span>
          {EXAMPLE_SUGGESTIONS.map((ex) => (
            <button
              key={ex.label}
              type="button"
              className="pr-btn text-[11px] py-1 px-2"
              onClick={() => {
                setEditingId(null);
                setMetric(ex.metric);
                setPeriod(ex.period);
                setScopeType('all');
                setScopeId('');
                setTargetValue(String(ex.targetValue));
              }}
            >
              {ex.label}
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => void handleSave(e)}
          className="pr-panel-alt p-3.5 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs"
        >
          <label className="flex flex-col gap-1">
            <span style={{ color: 'var(--pr-text-secondary)' }}>Metric</span>
            <select
              className="pr-input text-xs"
              value={metric}
              onChange={(e) => setMetric(e.target.value as AnalyticsTargetMetric)}
            >
              {Object.entries(METRIC_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.label} ({v.unit})
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span style={{ color: 'var(--pr-text-secondary)' }}>Period</span>
            <select
              className="pr-input text-xs"
              value={period}
              onChange={(e) => setPeriod(e.target.value as AnalyticsTargetPeriod)}
            >
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span style={{ color: 'var(--pr-text-secondary)' }}>Scope</span>
            <select
              className="pr-input text-xs"
              value={scopeType}
              onChange={(e) => {
                setScopeType(e.target.value as AnalyticsTargetScopeType);
                setScopeId('');
              }}
            >
              <option value="all">All Workspace</option>
              <option value="activity_category">Activity Category / Subcategory</option>
              <option value="scope">Study Hub Section / Track</option>
              <option value="subject">Specific Subject</option>
              <option value="project">Specific Project</option>
            </select>
          </label>

          {scopeType === 'scope' && (
            <label className="flex flex-col gap-1">
              <span style={{ color: 'var(--pr-text-secondary)' }}>Study Hub Section</span>
              <select className="pr-input text-xs" value={scopeId} onChange={(e) => setScopeId(e.target.value)}>
                <option value="">Select section…</option>
                {activeStudySections.map((sec) => (
                  <option key={sec.id} value={sec.id}>
                    {sec.name}
                  </option>
                ))}
              </select>
            </label>
          )}

          {scopeType === 'subject' && (
            <label className="flex flex-col gap-1">
              <span style={{ color: 'var(--pr-text-secondary)' }}>Subject</span>
              <select className="pr-input text-xs" value={scopeId} onChange={(e) => setScopeId(e.target.value)}>
                <option value="">Select subject…</option>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
          )}

          {scopeType === 'project' && (
            <label className="flex flex-col gap-1">
              <span style={{ color: 'var(--pr-text-secondary)' }}>Project</span>
              <select className="pr-input text-xs" value={scopeId} onChange={(e) => setScopeId(e.target.value)}>
                <option value="">Select project…</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
            </label>
          )}

          {scopeType === 'activity_category' && (
            <label className="flex flex-col gap-1">
              <span style={{ color: 'var(--pr-text-secondary)' }}>Activity Category</span>
              <select className="pr-input text-xs" value={scopeId} onChange={(e) => setScopeId(e.target.value)}>
                <option value="">Select activity category…</option>
                {activeActivityCats
                  .filter((c) => !c.parentId)
                  .map((parent) => (
                    <React.Fragment key={parent.id}>
                      <option value={parent.id}>{parent.name}</option>
                      {activeActivityCats
                        .filter((sub) => sub.parentId === parent.id)
                        .map((sub) => (
                          <option key={sub.id} value={sub.id}>
                            {'  '}↳ {parent.name} › {sub.name}
                          </option>
                        ))}
                    </React.Fragment>
                  ))}
              </select>
            </label>
          )}

          <label className="flex flex-col gap-1">
            <span style={{ color: 'var(--pr-text-secondary)' }}>
              Target Value ({METRIC_LABELS[metric].unit})
            </span>
            <input
              type="number"
              min={1}
              step="any"
              required
              className="pr-input text-xs font-mono-tabular"
              placeholder={metric.endsWith('_minutes') ? 'e.g. 120' : 'e.g. 25'}
              value={targetValue}
              onChange={(e) => setTargetValue(e.target.value)}
            />
          </label>

          <div className="sm:col-span-2 flex items-center justify-end gap-2 pt-1">
            {editingId && (
              <button type="button" className="pr-btn text-xs" onClick={resetForm}>
                Cancel Edit
              </button>
            )}
            <button type="submit" disabled={saving} className="pr-btn-primary text-xs">
              {editingId ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
              {editingId ? 'Save Changes' : 'Add Target'}
            </button>
          </div>
        </form>

        {/* Existing Targets */}
        <div className="flex flex-col gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--pr-text-muted)' }}>
            Configured Targets ({targets.length})
          </h3>
          {targets.length === 0 ? (
            <p className="text-xs py-4 text-center" style={{ color: 'var(--pr-text-muted)' }}>
              No targets configured yet. Targets appear as &ldquo;Not set&rdquo; until you create one.
            </p>
          ) : (
            <div className="divide-y rounded-lg border" style={{ borderColor: 'var(--pr-border)' }}>
              {targets.map((t) => (
                <div
                  key={t.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                  style={{ borderColor: 'var(--pr-divider)' }}
                >
                  <div className="min-w-0">
                    <div className="font-medium" style={{ color: 'var(--pr-text-primary)' }}>
                      {METRIC_LABELS[t.metric]?.label || t.metric} ·{' '}
                      <span className="font-mono-tabular">
                        {t.targetValue} {t.unit}
                      </span>{' '}
                      / {t.period}
                    </div>
                    <div className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                      Scope: {t.scopeLabel} · Effective {t.effectiveFrom}
                      {!t.enabled ? ' · Disabled' : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      className="pr-btn text-[11px] py-1 px-2"
                      onClick={() => void handleToggleEnabled(t)}
                    >
                      {t.enabled ? 'Disable' : 'Enable'}
                    </button>
                    <button
                      type="button"
                      className="pr-btn text-[11px] py-1 px-2"
                      onClick={() => startEdit(t)}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="pr-icon-btn"
                      aria-label="Delete target"
                      onClick={() => void handleDelete(t.id)}
                    >
                      <Trash2 className="w-3.5 h-3.5" style={{ color: 'var(--pr-error)' }} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
