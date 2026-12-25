import React, { useEffect, useState } from 'react';
import { Check, Lightbulb, Plus, Trash2 } from 'lucide-react';
import { formatCurrency, todayLocalDate } from '../../../shared/domainLogic';
import {
  mergeOverviewData,
  type ProjectFinanceSummary,
  type ProjectIdeaProblem,
  type ProjectJournalEntry,
  type ProjectOverviewData,
  type ProjectTimeSummary,
} from '../../../shared/projectTypes';
import type { ProjectRecord } from '../../../shared/types';
import { api } from '../../api';

interface ProjectOverviewSectionProps {
  project: ProjectRecord;
  finance: ProjectFinanceSummary;
  time: ProjectTimeSummary;
  recentJournal: ProjectJournalEntry[];
  onRefresh: () => Promise<void>;
  onJumpSection: (section: string) => void;
  toast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const LIVING_FIELD_META: Array<{
  key: keyof Omit<ProjectOverviewData, 'subObjectives' | 'successCriteria' | 'ideasProblems'> | 'objective';
  label: string;
  placeholder: string;
  rows: number;
}> = [
  { key: 'objective', label: 'Primary Objective', placeholder: 'Concise statement of what this project must achieve...', rows: 2 },
  { key: 'problemStatement', label: 'Problem Statement', placeholder: 'What gap, failure, or engineering need motivates this build?', rows: 3 },
  { key: 'motivation', label: 'Motivation & Context', placeholder: 'Why does this matter or how does it connect to your research/goals?', rows: 2 },
  { key: 'expectedOutcome', label: 'Expected Outcome / Deliverables', placeholder: 'Concrete artifacts, hardware builds, models, or verified reports expected...', rows: 2 },
  { key: 'scope', label: 'Scope (In-Scope & Boundaries)', placeholder: 'What is included vs intentionally deferred...', rows: 2 },
  { key: 'constraints', label: 'Technical & Practical Constraints', placeholder: 'Power, latency, cost ceiling, BOM limits, thermal or deadline constraints...', rows: 2 },
  { key: 'currentState', label: 'Current Working State', placeholder: 'Honest summary of what currently works vs what is pending...', rows: 2 },
  { key: 'nextAction', label: 'Immediate Next Action', placeholder: 'Single clearest next step to move this project forward...', rows: 2 },
  { key: 'acceptanceConditions', label: 'Final Acceptance Conditions', placeholder: 'Measurable verification gate required to call this project complete...', rows: 2 },
];

export const ProjectOverviewSection: React.FC<ProjectOverviewSectionProps> = ({
  project,
  finance,
  time,
  recentJournal,
  onRefresh,
  onJumpSection,
  toast,
}) => {
  const initialOverview = mergeOverviewData(project.overview, project.ideasProblems);
  const [objective, setObjective] = useState(project.objective || '');
  const [overview, setOverview] = useState<ProjectOverviewData>(initialOverview);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');

  const [newSubTitle, setNewSubTitle] = useState('');
  const [newCriterion, setNewCriterion] = useState('');

  const [ideaKind, setIdeaKind] = useState<'Idea' | 'Problem'>('Idea');
  const [ideaDesc, setIdeaDesc] = useState('');
  const [ideaSeverity, setIdeaSeverity] = useState('Medium');
  const [ideaSolution, setIdeaSolution] = useState('');

  useEffect(() => {
    setObjective(project.objective || '');
    setOverview(mergeOverviewData(project.overview, project.ideasProblems));
    setSaveState('idle');
  }, [project.id, project.updatedAt]);

  const persistOverview = async (nextObjective: string, nextOv: ProjectOverviewData) => {
    setSaveState('saving');
    try {
      await api.put(`/api/projects/${project.id}`, {
        objective: nextObjective,
        overview: nextOv,
        ideasProblems: nextOv.ideasProblems || project.ideasProblems || [],
      });
      setSaveState('saved');
      await onRefresh();
    } catch (err) {
      setSaveState('error');
      toast(err instanceof Error ? err.message : 'Failed to save overview', 'error');
    }
  };

  const handleFieldBlur = () => {
    void persistOverview(objective, overview);
  };

  const addSubObjective = async () => {
    if (!newSubTitle.trim()) return;
    const nextOv: ProjectOverviewData = {
      ...overview,
      subObjectives: [
        ...overview.subObjectives,
        { id: `sub-${Date.now()}`, title: newSubTitle.trim(), completed: false },
      ],
    };
    setOverview(nextOv);
    setNewSubTitle('');
    await persistOverview(objective, nextOv);
  };

  const toggleSubObjective = async (id: string) => {
    const nextOv: ProjectOverviewData = {
      ...overview,
      subObjectives: overview.subObjectives.map((s) => (s.id === id ? { ...s, completed: !s.completed } : s)),
    };
    setOverview(nextOv);
    await persistOverview(objective, nextOv);
  };

  const removeSubObjective = async (id: string) => {
    const nextOv: ProjectOverviewData = {
      ...overview,
      subObjectives: overview.subObjectives.filter((s) => s.id !== id),
    };
    setOverview(nextOv);
    await persistOverview(objective, nextOv);
  };

  const addSuccessCriterion = async () => {
    if (!newCriterion.trim()) return;
    const nextOv: ProjectOverviewData = {
      ...overview,
      successCriteria: [...overview.successCriteria, { id: `crit-${Date.now()}`, text: newCriterion.trim(), met: false }],
    };
    setOverview(nextOv);
    setNewCriterion('');
    await persistOverview(objective, nextOv);
  };

  const toggleSuccessCriterion = async (id: string) => {
    const nextOv: ProjectOverviewData = {
      ...overview,
      successCriteria: overview.successCriteria.map((c) => (c.id === id ? { ...c, met: !c.met } : c)),
    };
    setOverview(nextOv);
    await persistOverview(objective, nextOv);
  };

  const removeSuccessCriterion = async (id: string) => {
    const nextOv: ProjectOverviewData = {
      ...overview,
      successCriteria: overview.successCriteria.filter((c) => c.id !== id),
    };
    setOverview(nextOv);
    await persistOverview(objective, nextOv);
  };

  const addIdeaProblem = async () => {
    if (!ideaDesc.trim()) return;
    const item: ProjectIdeaProblem = {
      id: `idea-${Date.now()}`,
      kind: ideaKind,
      description: ideaDesc.trim(),
      severity: ideaSeverity,
      status: 'Open',
      solution: ideaSolution.trim(),
      date: todayLocalDate(),
    };
    const nextOv: ProjectOverviewData = {
      ...overview,
      ideasProblems: [item, ...(overview.ideasProblems || [])],
    };
    setOverview(nextOv);
    setIdeaDesc('');
    setIdeaSolution('');
    await persistOverview(objective, nextOv);
  };

  const toggleIdeaStatus = async (id: string) => {
    const nextOv: ProjectOverviewData = {
      ...overview,
      ideasProblems: (overview.ideasProblems || []).map((ip) =>
        ip.id === id ? { ...ip, status: ip.status === 'Resolved' ? 'Open' : 'Resolved' } : ip
      ),
    };
    setOverview(nextOv);
    await persistOverview(objective, nextOv);
  };

  const deleteIdea = async (id: string) => {
    const nextOv: ProjectOverviewData = {
      ...overview,
      ideasProblems: (overview.ideasProblems || []).filter((ip) => ip.id !== id),
    };
    setOverview(nextOv);
    await persistOverview(objective, nextOv);
  };

  const completedMs = project.milestones.filter((m) => m.completed).length;

  return (
    <div className="space-y-5">
      {saveState !== 'idle' && (
        <div className="flex items-center justify-between px-3 py-1.5 rounded-lg text-xs border" style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}>
          <span className="font-medium" style={{ color: saveState === 'error' ? 'var(--pr-error)' : 'var(--pr-text-secondary)' }}>
            {saveState === 'saving' && 'Saving overview changes...'}
            {saveState === 'saved' && 'All changes saved automatically.'}
            {saveState === 'error' && 'Failed to save overview changes.'}
          </span>
          {saveState === 'error' && (
            <button
              type="button"
              onClick={() => void persistOverview(objective, overview)}
              className="px-2 py-0.5 rounded text-xs font-semibold text-white"
              style={{ backgroundColor: 'var(--pr-error)' }}
            >
              Retry
            </button>
          )}
        </div>
      )}

      {/* Compact Grounded Telemetry Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-3.5 rounded-xl border" style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}>
          <div className="text-[11px] uppercase tracking-wider" style={{ color: 'var(--pr-text-muted)' }}>
            Tracked Time
          </div>
          <div className="text-lg font-bold font-mono-tabular mt-0.5" style={{ color: 'var(--pr-heading)' }}>
            {Math.floor(time.totalTrackedMinutes / 60)}h {time.totalTrackedMinutes % 60}m
          </div>
          <div className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
            {time.sessionCount} session{time.sessionCount === 1 ? '' : 's'}
          </div>
        </div>

        <div className="p-3.5 rounded-xl border" style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}>
          <div className="text-[11px] uppercase tracking-wider" style={{ color: 'var(--pr-text-muted)' }}>
            Milestones
          </div>
          <div className="text-lg font-bold font-mono-tabular mt-0.5" style={{ color: 'var(--pr-heading)' }}>
            {completedMs} / {project.milestones.length}
          </div>
          <div className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
            Progress mode: {project.progressMode === 'milestone_derived' ? 'Weighted' : 'Manual'}
          </div>
        </div>

        <div className="p-3.5 rounded-xl border" style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}>
          <div className="text-[11px] uppercase tracking-wider" style={{ color: 'var(--pr-text-muted)' }}>
            Actual Spend
          </div>
          <div className="text-lg font-bold font-mono-tabular mt-0.5" style={{ color: 'var(--pr-heading)' }}>
            {formatCurrency(finance.actualSpentPaise)}
          </div>
          <div className="text-[11px] font-mono-tabular" style={{ color: 'var(--pr-text-muted)' }}>
            Budget: {finance.estimatedBudgetPaise > 0 ? formatCurrency(finance.estimatedBudgetPaise) : 'Not set'}
          </div>
        </div>

        <div className="p-3.5 rounded-xl border" style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}>
          <div className="text-[11px] uppercase tracking-wider" style={{ color: 'var(--pr-text-muted)' }}>
            Diary Entries
          </div>
          <div className="text-lg font-bold font-mono-tabular mt-0.5" style={{ color: 'var(--pr-heading)' }}>
            {recentJournal.length}
          </div>
          <button
            type="button"
            onClick={() => onJumpSection('journal')}
            className="text-[11px] font-medium underline"
            style={{ color: 'var(--pr-accent)' }}
          >
            Open Engineering Diary
          </button>
        </div>
      </div>

      {/* Independent Living Report Fields */}
      <div
        className="p-5 rounded-xl border space-y-4"
        style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold" style={{ color: 'var(--pr-heading)' }}>
              Living Engineering Brief
            </h2>
            <p className="text-xs" style={{ color: 'var(--pr-text-muted)' }}>
              Each field edits independently and feeds directly into your Living Report.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {saveState === 'saving' && (
              <span className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                Saving…
              </span>
            )}
            {saveState === 'saved' && (
              <span className="text-[11px] inline-flex items-center gap-1" style={{ color: 'var(--pr-success)' }}>
                <Check size={12} /> Saved
              </span>
            )}
            <button
              type="button"
              onClick={() => persistOverview(objective, overview)}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold"
              style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
            >
              Save Overview
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {LIVING_FIELD_META.map((field) => {
            const val = field.key === 'objective' ? objective : String(overview[field.key] || '');
            return (
              <div key={field.key} className={field.key === 'objective' || field.key === 'problemStatement' ? 'md:col-span-2' : ''}>
                <label className="block text-[11px] font-semibold uppercase tracking-wider mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                  {field.label}
                </label>
                <textarea
                  value={val}
                  rows={field.rows}
                  placeholder={field.placeholder}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    if (field.key === 'objective') setObjective(nextVal);
                    else setOverview((prev) => ({ ...prev, [field.key]: nextVal }));
                  }}
                  onBlur={handleFieldBlur}
                  className="w-full px-3 py-2 rounded-lg text-xs border"
                  style={{
                    backgroundColor: 'var(--pr-input-bg)',
                    borderColor: 'var(--pr-border)',
                    color: 'var(--pr-text-primary)',
                  }}
                />
              </div>
            );
          })}
        </div>
      </div>

      {/* Sub-objectives & Success Criteria */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="p-4 rounded-xl border space-y-3" style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}>
          <h3 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--pr-heading)' }}>
            Sub-Objectives
          </h3>
          <div className="flex gap-2">
            <input
              type="text"
              value={newSubTitle}
              onChange={(e) => setNewSubTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void addSubObjective();
              }}
              placeholder="Add measurable sub-objective..."
              className="flex-1 px-2.5 py-1.5 rounded-lg text-xs border"
              style={{
                backgroundColor: 'var(--pr-input-bg)',
                borderColor: 'var(--pr-border)',
                color: 'var(--pr-text-primary)',
              }}
            />
            <button
              type="button"
              onClick={addSubObjective}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1"
              style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
            >
              <Plus size={12} /> Add
            </button>
          </div>
          {overview.subObjectives.length === 0 ? (
            <p className="text-xs italic" style={{ color: 'var(--pr-text-muted)' }}>
              No sub-objectives recorded.
            </p>
          ) : (
            <div className="space-y-1.5">
              {overview.subObjectives.map((s) => (
                <div
                  key={s.id}
                  className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border"
                  style={{ borderColor: 'var(--pr-divider)' }}
                >
                  <label className="flex items-center gap-2 text-xs cursor-pointer min-w-0 flex-1">
                    <input type="checkbox" checked={s.completed} onChange={() => void toggleSubObjective(s.id)} />
                    <span className={s.completed ? 'line-through opacity-70' : ''} style={{ color: 'var(--pr-text-primary)' }}>
                      {s.title}
                    </span>
                  </label>
                  <button
                    type="button"
                    onClick={() => void removeSubObjective(s.id)}
                    className="p-1 opacity-60 hover:opacity-100"
                    style={{ color: 'var(--pr-error)' }}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="p-4 rounded-xl border space-y-3" style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}>
          <h3 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--pr-heading)' }}>
            Success & Verification Criteria
          </h3>
          <div className="flex gap-2">
            <input
              type="text"
              value={newCriterion}
              onChange={(e) => setNewCriterion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void addSuccessCriterion();
              }}
              placeholder="e.g., Latency < 150ms on target CPU"
              className="flex-1 px-2.5 py-1.5 rounded-lg text-xs border"
              style={{
                backgroundColor: 'var(--pr-input-bg)',
                borderColor: 'var(--pr-border)',
                color: 'var(--pr-text-primary)',
              }}
            />
            <button
              type="button"
              onClick={addSuccessCriterion}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1"
              style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
            >
              <Plus size={12} /> Add
            </button>
          </div>
          {overview.successCriteria.length === 0 ? (
            <p className="text-xs italic" style={{ color: 'var(--pr-text-muted)' }}>
              No verification criteria recorded.
            </p>
          ) : (
            <div className="space-y-1.5">
              {overview.successCriteria.map((c) => (
                <div
                  key={c.id}
                  className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border"
                  style={{ borderColor: 'var(--pr-divider)' }}
                >
                  <label className="flex items-center gap-2 text-xs cursor-pointer min-w-0 flex-1">
                    <input type="checkbox" checked={c.met} onChange={() => void toggleSuccessCriterion(c.id)} />
                    <span style={{ color: c.met ? 'var(--pr-success)' : 'var(--pr-text-primary)' }}>
                      {c.text} {c.met ? '(Met)' : '(Pending)'}
                    </span>
                  </label>
                  <button
                    type="button"
                    onClick={() => void removeSuccessCriterion(c.id)}
                    className="p-1 opacity-60 hover:opacity-100"
                    style={{ color: 'var(--pr-error)' }}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Ideas, Open Problems & Risks */}
      <div className="p-4 rounded-xl border space-y-3" style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}>
        <div className="flex items-center gap-2">
          <Lightbulb size={15} style={{ color: 'var(--pr-accent)' }} />
          <h3 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--pr-heading)' }}>
            Open Ideas, Bottlenecks & Technical Problems
          </h3>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
          <select
            value={ideaKind}
            onChange={(e) => setIdeaKind(e.target.value as 'Idea' | 'Problem')}
            className="px-2.5 py-1.5 rounded-lg text-xs border"
            style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
          >
            <option value="Idea">Idea</option>
            <option value="Problem">Problem / Blocker</option>
          </select>
          <select
            value={ideaSeverity}
            onChange={(e) => setIdeaSeverity(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg text-xs border"
            style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
          >
            <option value="Low">Low</option>
            <option value="Medium">Medium</option>
            <option value="High">High / Critical</option>
          </select>
          <input
            type="text"
            value={ideaDesc}
            onChange={(e) => setIdeaDesc(e.target.value)}
            placeholder="Describe idea or technical issue..."
            className="md:col-span-2 px-2.5 py-1.5 rounded-lg text-xs border"
            style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
          />
          <input
            type="text"
            value={ideaSolution}
            onChange={(e) => setIdeaSolution(e.target.value)}
            placeholder="Proposed workaround / solution (optional)..."
            className="md:col-span-3 px-2.5 py-1.5 rounded-lg text-xs border"
            style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
          />
          <button
            type="button"
            onClick={addIdeaProblem}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold"
            style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
          >
            Add Item
          </button>
        </div>

        {(overview.ideasProblems || []).length > 0 && (
          <div className="divide-y" style={{ borderColor: 'var(--pr-divider)' }}>
            {(overview.ideasProblems || []).map((ip) => (
              <div key={ip.id} className="py-2 flex flex-wrap items-start justify-between gap-2 text-xs">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold" style={{ color: ip.kind === 'Problem' ? 'var(--pr-error)' : 'var(--pr-accent)' }}>
                      {ip.kind} · {ip.severity}
                    </span>
                    <span className="font-mono-tabular" style={{ color: 'var(--pr-text-muted)' }}>
                      {ip.date} · {ip.status}
                    </span>
                  </div>
                  <p style={{ color: 'var(--pr-text-primary)' }}>{ip.description}</p>
                  {ip.solution && (
                    <p className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                      Resolution note: {ip.solution}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void toggleIdeaStatus(ip.id)}
                    className="px-2 py-1 rounded border text-[11px]"
                    style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
                  >
                    {ip.status === 'Resolved' ? 'Reopen' : 'Mark Resolved'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void deleteIdea(ip.id)}
                    className="p-1 opacity-60 hover:opacity-100"
                    style={{ color: 'var(--pr-error)' }}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
