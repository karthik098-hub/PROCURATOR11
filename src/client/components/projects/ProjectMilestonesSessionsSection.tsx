import React, { useState } from 'react';
import { ArrowDown, ArrowUp, Bell, BellOff, Check, Clock, Play, Plus, Trash2 } from 'lucide-react';
import { todayLocalDate } from '../../../shared/domainLogic';
import {
  computeProjectProgress,
  type ProjectMilestone,
  type ProjectTimeSummary,
} from '../../../shared/projectTypes';
import type { ProjectRecord } from '../../../shared/types';
import { api } from '../../api';

interface ProjectMilestonesSessionsSectionProps {
  project: ProjectRecord;
  time: ProjectTimeSummary;
  onRefresh: () => Promise<void>;
  onStartTimer: (title: string) => Promise<void>;
  toast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const ProjectMilestonesSessionsSection: React.FC<ProjectMilestonesSessionsSectionProps> = ({
  project,
  time,
  onRefresh,
  onStartTimer,
  toast,
}) => {
  const milestones: ProjectMilestone[] = Array.isArray(project.milestones)
    ? (project.milestones as ProjectMilestone[])
    : [];

  const [msTitle, setMsTitle] = useState('');
  const [msDue, setMsDue] = useState('');
  const [msWeight, setMsWeight] = useState('1');
  const [msDeliverables, setMsDeliverables] = useState('');
  const [msRemEnabled, setMsRemEnabled] = useState(false);
  const [msRemTime, setMsRemTime] = useState('09:00');
  const [msAdvMin, setMsAdvMin] = useState(0);
  const [editingEvidenceId, setEditingEvidenceId] = useState<string | null>(null);
  const [evidenceText, setEvidenceText] = useState('');

  // Progress mode control (decoupled from ProjectStatus)
  const [progressMode, setProgressMode] = useState<'manual' | 'milestone_derived'>(
    project.progressMode || 'manual'
  );
  const [manualProgress, setManualProgress] = useState<number>(project.manualProgress || 0);

  // Manual Time Log
  const [manualTitle, setManualTitle] = useState('');
  const [manualMins, setManualMins] = useState('45');
  const [manualReason, setManualReason] = useState('');
  const [manualDomainLabel, setManualDomainLabel] = useState(
    (project.domains && project.domains[0]) ? project.domains[0].toUpperCase() : 'Project'
  );

  const progressStats = computeProjectProgress({
    progressMode,
    manualProgress,
    milestones,
  });

  const saveMilestones = async (next: ProjectMilestone[]) => {
    try {
      const normalized = next.map((m, idx) => ({ ...m, sortOrder: idx + 1 }));
      await api.put(`/api/projects/${project.id}`, { milestones: normalized });
      await onRefresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to save milestones', 'error');
    }
  };

  const addMilestone = async () => {
    if (!msTitle.trim()) return;
    const next: ProjectMilestone[] = [
      ...milestones,
      {
        id: `ms-${Date.now()}`,
        title: msTitle.trim(),
        dueDate: msDue || null,
        completedDate: null,
        completed: false,
        status: 'pending',
        weight: Math.max(1, Number(msWeight) || 1),
        deliverables: msDeliverables.trim(),
        evidenceSummary: '',
        sortOrder: milestones.length + 1,
        reminderEnabled: msRemEnabled,
        reminderTime: msRemTime,
        advanceMinutes: msAdvMin,
      },
    ];
    setMsTitle('');
    setMsDue('');
    setMsDeliverables('');
    setMsWeight('1');
    setMsRemEnabled(false);
    setMsRemTime('09:00');
    setMsAdvMin(0);
    await saveMilestones(next);
  };

  const toggleMilestoneReminder = async (id: string) => {
    const next = milestones.map((m) => {
      if (m.id !== id) return m;
      const nextEnabled = !m.reminderEnabled;
      return {
        ...m,
        reminderEnabled: nextEnabled,
        reminderTime: m.reminderTime || '09:00',
        advanceMinutes: m.advanceMinutes ?? 0,
      };
    });
    await saveMilestones(next);
  };

  const toggleMilestoneComplete = async (id: string) => {
    const next = milestones.map((m) => {
      if (m.id !== id) return m;
      const done = !m.completed;
      return {
        ...m,
        completed: done,
        status: done ? ('completed' as const) : ('pending' as const),
        completedDate: done ? todayLocalDate() : null,
      };
    });
    await saveMilestones(next);
  };

  const moveMilestone = async (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= milestones.length) return;
    const copy = [...milestones];
    const tmp = copy[idx];
    copy[idx] = copy[target];
    copy[target] = tmp;
    await saveMilestones(copy);
  };

  const saveEvidence = async (id: string) => {
    const next = milestones.map((m) => (m.id === id ? { ...m, evidenceSummary: evidenceText.trim() } : m));
    setEditingEvidenceId(null);
    await saveMilestones(next);
  };

  const saveProgressConfig = async () => {
    try {
      await api.put(`/api/projects/${project.id}`, {
        progressMode,
        manualProgress: Math.max(0, Math.min(100, Math.round(manualProgress))),
      });
      await onRefresh();
      toast('Progress setting updated', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to save progress mode', 'error');
    }
  };

  const submitManualTime = async () => {
    const mins = Math.round(Number(manualMins));
    if (!Number.isFinite(mins) || mins <= 0) {
      toast('Enter valid duration in minutes.', 'error');
      return;
    }
    try {
      await api.post(`/api/projects/${project.id}/time/manual`, {
        title: manualTitle.trim() || `${project.title} · ${manualDomainLabel}`,
        durationMinutes: mins,
        reason: manualReason.trim() || 'Offline lab/bench work logged manually',
        domainLabel: manualDomainLabel,
      });
      setManualTitle('');
      setManualReason('');
      await onRefresh();
      toast('Manual session logged', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to log time', 'error');
    }
  };

  return (
    <div className="space-y-5">
      {/* Progress Computation Control */}
      <div
        className="p-4 rounded-xl border flex flex-wrap items-center justify-between gap-4"
        style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
      >
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--pr-heading)' }}>
            Progress Tracking Mode
          </h3>
          <p className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
            Calculated progress ({progressStats.percent}%) does not overwrite your official Project Status ({project.status}).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select
            value={progressMode}
            onChange={(e) => setProgressMode(e.target.value as 'manual' | 'milestone_derived')}
            className="px-2.5 py-1.5 rounded-lg text-xs border"
            style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
          >
            <option value="manual">Manual Percentage</option>
            <option value="milestone_derived">Weighted Milestones Derived</option>
          </select>
          {progressMode === 'manual' && (
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={0}
                max={100}
                value={manualProgress}
                onChange={(e) => setManualProgress(Number(e.target.value))}
                className="w-20 px-2.5 py-1.5 rounded-lg text-xs border font-mono-tabular"
                style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
              />
              <span className="text-xs font-mono-tabular" style={{ color: 'var(--pr-text-muted)' }}>
                %
              </span>
            </div>
          )}
          <button
            type="button"
            onClick={() => void saveProgressConfig()}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold"
            style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
          >
            Apply
          </button>
        </div>
      </div>

      {/* Milestones List */}
      <div
        className="p-4 rounded-xl border space-y-3"
        style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
      >
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold" style={{ color: 'var(--pr-heading)' }}>
            Engineering Milestones ({progressStats.completedCount}/{progressStats.totalCount})
          </h3>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-6 gap-2">
          <input
            type="text"
            value={msTitle}
            onChange={(e) => setMsTitle(e.target.value)}
            placeholder="Milestone title (e.g., Rev-A PCB Bringup)"
            className="md:col-span-2 px-2.5 py-1.5 rounded-lg text-xs border"
            style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
          />
          <input
            type="text"
            value={msDeliverables}
            onChange={(e) => setMsDeliverables(e.target.value)}
            placeholder="Deliverable / acceptance check"
            className="md:col-span-2 px-2.5 py-1.5 rounded-lg text-xs border"
            style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
          />
          <input
            type="date"
            value={msDue}
            onChange={(e) => setMsDue(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg text-xs border"
            style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
          />
          <div className="flex gap-1.5">
            <input
              type="number"
              min={1}
              max={10}
              value={msWeight}
              onChange={(e) => setMsWeight(e.target.value)}
              title="Weight"
              className="w-14 px-2 py-1.5 rounded-lg text-xs border font-mono-tabular"
              style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
            />
            <button
              type="button"
              onClick={() => void addMilestone()}
              className="flex-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1"
              style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
            >
              <Plus size={12} /> Add
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={msRemEnabled}
              onChange={(e) => setMsRemEnabled(e.target.checked)}
              className="accent-[var(--pr-accent)]"
            />
            <span>Notify on due date (opt-in)</span>
          </label>
          {msRemEnabled && (
            <>
              <input
                type="time"
                value={msRemTime}
                onChange={(e) => setMsRemTime(e.target.value)}
                className="px-2 py-0.5 rounded border font-mono-tabular"
                style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
              />
              <select
                value={msAdvMin}
                onChange={(e) => setMsAdvMin(Number(e.target.value))}
                className="px-2 py-0.5 rounded border"
                style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
              >
                <option value={0}>At milestone time</option>
                <option value={60}>1 hour before</option>
                <option value={1440}>1 day before</option>
              </select>
            </>
          )}
        </div>

        {milestones.length === 0 ? (
          <p className="text-xs italic" style={{ color: 'var(--pr-text-muted)' }}>
            No milestones added yet.
          </p>
        ) : (
          <div className="divide-y" style={{ borderColor: 'var(--pr-divider)' }}>
            {milestones.map((m, idx) => (
              <div key={m.id} className="py-2.5 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex items-center gap-2 text-xs cursor-pointer flex-1 min-w-0">
                    <input
                      type="checkbox"
                      checked={m.completed}
                      onChange={() => void toggleMilestoneComplete(m.id)}
                    />
                    <span
                      className={`font-semibold ${m.completed ? 'line-through opacity-70' : ''}`}
                      style={{ color: 'var(--pr-heading)' }}
                    >
                      {m.title}
                    </span>
                    <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                      w={m.weight || 1}
                    </span>
                  </label>

                  <div className="flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                    {m.dueDate && <span className="font-mono-tabular">Due {m.dueDate}</span>}
                    {m.completedDate && (
                      <span className="font-mono-tabular" style={{ color: 'var(--pr-success)' }}>
                        · Done {m.completedDate}
                      </span>
                    )}
                    {m.dueDate && !m.completed && (
                      <button
                        type="button"
                        onClick={() => void toggleMilestoneReminder(m.id)}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px]"
                        style={{
                          borderColor: m.reminderEnabled ? 'var(--pr-accent)' : 'var(--pr-border)',
                          color: m.reminderEnabled ? 'var(--pr-accent)' : 'var(--pr-text-muted)',
                        }}
                        title={
                          m.reminderEnabled
                            ? `Offline due-date alert ON (${m.reminderTime || '09:00'}) — click to turn off`
                            : 'Enable offline due-date alert for this milestone'
                        }
                      >
                        {m.reminderEnabled ? <Bell size={11} /> : <BellOff size={11} />}
                        <span>{m.reminderEnabled ? (m.reminderTime || '09:00') : 'Alert off'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void moveMilestone(idx, -1)}
                      disabled={idx === 0}
                      className="p-1 disabled:opacity-30"
                      title="Move Up"
                    >
                      <ArrowUp size={12} />
                    </button>
                    <button
                      type="button"
                      onClick={() => void moveMilestone(idx, 1)}
                      disabled={idx === milestones.length - 1}
                      className="p-1 disabled:opacity-30"
                      title="Move Down"
                    >
                      <ArrowDown size={12} />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingEvidenceId(m.id);
                        setEvidenceText(m.evidenceSummary || '');
                      }}
                      className="px-2 py-0.5 rounded border"
                      style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
                    >
                      Evidence
                    </button>
                    <button
                      type="button"
                      onClick={() => void saveMilestones(milestones.filter((x) => x.id !== m.id))}
                      className="p-1"
                      style={{ color: 'var(--pr-error)' }}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>

                {(m.deliverables || m.evidenceSummary) && (
                  <div className="pl-6 text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                    {m.deliverables && <span>Deliverable: {m.deliverables} </span>}
                    {m.evidenceSummary && (
                      <span style={{ color: 'var(--pr-success)' }}>· Verified Evidence: {m.evidenceSummary}</span>
                    )}
                  </div>
                )}

                {editingEvidenceId === m.id && (
                  <div className="pl-6 flex gap-2">
                    <input
                      type="text"
                      value={evidenceText}
                      onChange={(e) => setEvidenceText(e.target.value)}
                      placeholder="Summarize verification proof or measurement result..."
                      className="flex-1 px-2.5 py-1 rounded text-xs border"
                      style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                    />
                    <button
                      type="button"
                      onClick={() => void saveEvidence(m.id)}
                      className="px-2.5 py-1 rounded text-xs font-semibold inline-flex items-center gap-1"
                      style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
                    >
                      <Check size={12} /> Save
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Timer & Manual Time Sessions */}
      <div
        className="p-4 rounded-xl border space-y-3"
        style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
              <Clock size={14} style={{ color: 'var(--pr-accent)' }} />
              Tracked Work Sessions ({Math.floor(time.totalTrackedMinutes / 60)}h {time.totalTrackedMinutes % 60}m)
            </h3>
            <p className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
              Synchronized directly with Activity Log (`study_sessions`) without duplicate counting.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void onStartTimer(`${project.title} · Engineering`)}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5"
            style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
          >
            <Play size={12} /> Start Live Timer
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-5 gap-2 pt-1">
          <input
            type="text"
            value={manualTitle}
            onChange={(e) => setManualTitle(e.target.value)}
            placeholder="Offline session title..."
            className="md:col-span-2 px-2.5 py-1.5 rounded-lg text-xs border"
            style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
          />
          <input
            type="text"
            value={manualDomainLabel}
            onChange={(e) => setManualDomainLabel(e.target.value)}
            placeholder="Domain tag (e.g. Hardware)"
            className="px-2.5 py-1.5 rounded-lg text-xs border"
            style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
          />
          <input
            type="number"
            min={1}
            max={1440}
            value={manualMins}
            onChange={(e) => setManualMins(e.target.value)}
            placeholder="Minutes"
            className="px-2.5 py-1.5 rounded-lg text-xs border font-mono-tabular"
            style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
          />
          <button
            type="button"
            onClick={() => void submitManualTime()}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold border"
            style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-heading)' }}
          >
            Log Manual Time
          </button>
          <input
            type="text"
            value={manualReason}
            onChange={(e) => setManualReason(e.target.value)}
            placeholder="Audit reason for manual session (optional)"
            className="md:col-span-5 px-2.5 py-1 rounded-lg text-xs border"
            style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
          />
        </div>

        {time.recentSessions.length > 0 && (
          <div className="divide-y pt-2" style={{ borderColor: 'var(--pr-divider)' }}>
            {time.recentSessions.slice(0, 12).map((s) => (
              <div key={s.id} className="py-1.5 flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0 truncate">
                  <span className="font-medium" style={{ color: 'var(--pr-heading)' }}>
                    {s.title}
                  </span>
                  {s.summary && (
                    <span className="ml-2 text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                      {s.summary}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-3 font-mono-tabular shrink-0 text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                  <span>{s.durationMinutes}m</span>
                  <span>{s.startTime.slice(0, 10)}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
