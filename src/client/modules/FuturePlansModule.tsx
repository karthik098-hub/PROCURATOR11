import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, CalendarPlus, Check, Compass, ListChecks, Plus, Trash2 } from 'lucide-react';
import { todayLocalDate } from '../../shared/domainLogic';
import type { FuturePlanRecord } from '../../shared/types';
import { api } from '../api';
import { useProcurator } from '../context/ProcuratorContext';

export const FuturePlansModule: React.FC = () => {
  const { dataRevision, bumpDataRevision, toast } = useProcurator();

  const [plans, setPlans] = useState<FuturePlanRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Add objective form
  const [objTitle, setObjTitle] = useState('');
  const [objCategory, setObjCategory] = useState('Career & Academics');
  const [objPriority, setObjPriority] = useState<'low' | 'medium' | 'high'>('medium');
  const [objTargetDate, setObjTargetDate] = useState('');
  const [objDesc, setObjDesc] = useState('');
  const [milestoneInputs, setMilestoneInputs] = useState<Record<string, string>>({});

  const loadPlans = useCallback(async () => {
    try {
      const list = await api.get<FuturePlanRecord[]>('/api/future-plans');
      setPlans(list);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to load future plans', 'error');
    }
  }, [toast]);

  useEffect(() => {
    loadPlans();
  }, [loadPlans, dataRevision]);

  const selectedPlan = useMemo(
    () => plans.find((p) => p.id === selectedId) || null,
    [plans, selectedId]
  );

  const savePlan = async (planId: string, patch: Partial<FuturePlanRecord>) => {
    try {
      const updated = await api.put<FuturePlanRecord>(`/api/future-plans/${planId}`, patch);
      setPlans((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      bumpDataRevision();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to save plan', 'error');
    }
  };

  const convertToTask = async (title: string, targetDate: string | null) => {
    try {
      await api.post('/api/tasks', {
        title,
        priority: 'medium',
        dueDate: targetDate,
        linkedModule: 'future-plans',
        linkedEntityId: selectedPlan?.id || null,
      });
      bumpDataRevision();
      toast(`Added "${title}" to Tasks`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Conversion failed', 'error');
    }
  };

  const convertToActivity = async (title: string) => {
    try {
      await api.post('/api/planner/activities', {
        title,
        category: 'Personal',
        trackedWorkKind: 'other',
        date: todayLocalDate(),
        plannedDurationMin: 60,
        priority: 'medium',
      });
      bumpDataRevision();
      toast(`Scheduled "${title}" in Planner for today`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Scheduling failed', 'error');
    }
  };

  if (!selectedPlan) {
    return (
      <div className="p-5 max-w-[1300px] mx-auto space-y-5">
        <div>
          <h1 className="text-lg font-semibold" style={{ color: 'var(--pr-heading)' }}>
            Future Plans
          </h1>
          <p className="text-xs mt-0.5" style={{ color: 'var(--pr-text-secondary)' }}>
            Long-horizon roadmaps from 10-year vision down to 1-month sprints. Convert milestones manually into Tasks or Planner activities when ready.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {plans.map((plan) => {
            const doneCount = plan.objectives.filter((o) => o.completed).length;
            return (
              <button
                key={plan.id}
                onClick={() => setSelectedId(plan.id)}
                className="pr-panel p-5 text-left transition-colors hover:border-[var(--pr-accent)] flex flex-col justify-between gap-4"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-sm" style={{ color: 'var(--pr-heading)' }}>
                      {plan.title}
                    </span>
                    <Compass size={16} style={{ color: 'var(--pr-accent)' }} />
                  </div>
                  <div className="text-[11px] font-mono mt-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    {plan.startDate} → {plan.endDate}
                  </div>
                  {plan.description && (
                    <p className="text-xs mt-2 line-clamp-2" style={{ color: 'var(--pr-text-secondary)' }}>
                      {plan.description}
                    </p>
                  )}
                </div>
                <div
                  className="pt-2 border-t flex items-center justify-between text-[11px]"
                  style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
                >
                  <span>
                    {plan.objectives.length} objective{plan.objectives.length === 1 ? '' : 's'}
                  </span>
                  <span>{doneCount} completed</span>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="p-5 max-w-4xl mx-auto space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button onClick={() => setSelectedId(null)} className="pr-btn text-xs">
            <ArrowLeft size={14} /> All Horizons
          </button>
          <input
            defaultValue={selectedPlan.title}
            onBlur={(e) => {
              if (e.target.value.trim() && e.target.value !== selectedPlan.title) {
                savePlan(selectedPlan.id, { title: e.target.value.trim() });
              }
            }}
            className="text-base font-semibold bg-transparent border-b border-transparent focus:border-[var(--pr-accent)] outline-none"
            style={{ color: 'var(--pr-heading)' }}
          />
        </div>
        <div className="flex items-center gap-2 text-xs">
          <input
            type="date"
            value={selectedPlan.startDate}
            onChange={(e) => savePlan(selectedPlan.id, { startDate: e.target.value })}
            className="pr-input text-xs font-mono"
          />
          <span style={{ color: 'var(--pr-text-secondary)' }}>→</span>
          <input
            type="date"
            value={selectedPlan.endDate}
            onChange={(e) => savePlan(selectedPlan.id, { endDate: e.target.value })}
            className="pr-input text-xs font-mono"
          />
        </div>
      </div>

      <div className="pr-panel p-4">
        <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--pr-heading)' }}>
          Horizon Summary & Guiding Principles
        </label>
        <textarea
          rows={3}
          defaultValue={selectedPlan.description}
          onBlur={(e) => {
            if (e.target.value !== selectedPlan.description) {
              savePlan(selectedPlan.id, { description: e.target.value });
            }
          }}
          placeholder="Outline the direction and overarching targets for this timeframe..."
          className="pr-input w-full text-xs"
        />
      </div>

      {/* Add Objective */}
      <div className="pr-panel p-4 space-y-2.5">
        <div className="text-xs font-semibold" style={{ color: 'var(--pr-heading)' }}>
          Add Objective
        </div>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
          <input
            value={objTitle}
            onChange={(e) => setObjTitle(e.target.value)}
            placeholder="Objective title *"
            className="pr-input text-xs md:col-span-2"
          />
          <input
            value={objCategory}
            onChange={(e) => setObjCategory(e.target.value)}
            placeholder="Category"
            className="pr-input text-xs"
          />
          <select
            value={objPriority}
            onChange={(e) => setObjPriority(e.target.value as 'low' | 'medium' | 'high')}
            className="pr-input text-xs"
          >
            <option value="low">Low Priority</option>
            <option value="medium">Medium Priority</option>
            <option value="high">High Priority</option>
          </select>
        </div>
        <div className="flex gap-2">
          <input
            value={objDesc}
            onChange={(e) => setObjDesc(e.target.value)}
            placeholder="Notes / success criteria (optional)"
            className="pr-input text-xs flex-1"
          />
          <input
            type="date"
            value={objTargetDate}
            onChange={(e) => setObjTargetDate(e.target.value)}
            className="pr-input text-xs w-36"
          />
          <button
            onClick={() => {
              if (!objTitle.trim()) return;
              const next = [
                ...selectedPlan.objectives,
                {
                  id: crypto.randomUUID(),
                  title: objTitle.trim(),
                  category: objCategory.trim() || 'General',
                  priority: objPriority,
                  targetDate: objTargetDate || null,
                  description: objDesc.trim(),
                  completed: false,
                  milestones: [],
                },
              ];
              savePlan(selectedPlan.id, { objectives: next });
              setObjTitle('');
              setObjDesc('');
              setObjTargetDate('');
            }}
            className="pr-btn pr-btn-primary text-xs"
          >
            <Plus size={13} /> Add
          </button>
        </div>
      </div>

      {/* Objectives & Milestones List */}
      {selectedPlan.objectives.length === 0 ? (
        <div className="pr-panel p-8 text-center text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
          No objectives defined for {selectedPlan.title} yet.
        </div>
      ) : (
        <div className="space-y-3">
          {selectedPlan.objectives.map((obj) => (
            <div key={obj.id} className="pr-panel p-4 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <button
                    onClick={() => {
                      const next = selectedPlan.objectives.map((o) =>
                        o.id === obj.id ? { ...o, completed: !o.completed } : o
                      );
                      savePlan(selectedPlan.id, { objectives: next });
                    }}
                    className="w-4 h-4 mt-0.5 rounded border flex items-center justify-center shrink-0"
                    style={{
                      borderColor: obj.completed ? 'var(--pr-success)' : 'var(--pr-border)',
                      backgroundColor: obj.completed ? 'var(--pr-success)' : 'transparent',
                      color: 'var(--pr-panel-bg)',
                    }}
                  >
                    {obj.completed && <Check size={11} />}
                  </button>
                  <div>
                    <div
                      className={`text-sm font-semibold ${obj.completed ? 'line-through opacity-60' : ''}`}
                      style={{ color: 'var(--pr-heading)' }}
                    >
                      {obj.title}
                    </div>
                    <div className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                      {obj.category} · Priority: {obj.priority}
                      {obj.targetDate ? ` · Target: ${obj.targetDate}` : ''}
                    </div>
                    {obj.description && (
                      <p className="text-xs mt-1" style={{ color: 'var(--pr-text-secondary)' }}>
                        {obj.description}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={() => convertToTask(obj.title, obj.targetDate)}
                    className="pr-btn text-[11px]"
                    title="Manually convert objective to a Task"
                  >
                    <ListChecks size={12} /> To Task
                  </button>
                  <button
                    onClick={() => convertToActivity(obj.title)}
                    className="pr-btn text-[11px]"
                    title="Manually schedule in Planner"
                  >
                    <CalendarPlus size={12} /> To Planner
                  </button>
                  <button
                    onClick={() =>
                      savePlan(selectedPlan.id, {
                        objectives: selectedPlan.objectives.filter((o) => o.id !== obj.id),
                      })
                    }
                    className="pr-btn p-1.5"
                    style={{ color: 'var(--pr-error)' }}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>

              {/* Sub-milestones */}
              <div className="pl-6 space-y-1.5">
                {obj.milestones.map((ms) => (
                  <div
                    key={ms.id}
                    className="flex items-center justify-between px-2.5 py-1.5 rounded text-xs"
                    style={{ backgroundColor: 'var(--pr-panel-alt-bg)' }}
                  >
                    <button
                      onClick={() => {
                        const next = selectedPlan.objectives.map((o) =>
                          o.id === obj.id
                            ? {
                                ...o,
                                milestones: o.milestones.map((m) =>
                                  m.id === ms.id ? { ...m, completed: !m.completed } : m
                                ),
                              }
                            : o
                        );
                        savePlan(selectedPlan.id, { objectives: next });
                      }}
                      className="flex items-center gap-2 text-left"
                    >
                      <span
                        className="w-3.5 h-3.5 rounded border flex items-center justify-center"
                        style={{
                          borderColor: ms.completed ? 'var(--pr-success)' : 'var(--pr-border)',
                          backgroundColor: ms.completed ? 'var(--pr-success)' : 'transparent',
                          color: 'var(--pr-panel-bg)',
                        }}
                      >
                        {ms.completed && <Check size={10} />}
                      </span>
                      <span className={ms.completed ? 'line-through opacity-60' : ''}>{ms.title}</span>
                    </button>
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => convertToTask(ms.title, obj.targetDate)}
                        className="text-[10px] hover:underline"
                        style={{ color: 'var(--pr-link)' }}
                      >
                        + Task
                      </button>
                      <button
                        onClick={() => convertToActivity(ms.title)}
                        className="text-[10px] hover:underline"
                        style={{ color: 'var(--pr-link)' }}
                      >
                        + Activity
                      </button>
                      <button
                        onClick={() => {
                          const next = selectedPlan.objectives.map((o) =>
                            o.id === obj.id
                              ? { ...o, milestones: o.milestones.filter((m) => m.id !== ms.id) }
                              : o
                          );
                          savePlan(selectedPlan.id, { objectives: next });
                        }}
                        style={{ color: 'var(--pr-error)' }}
                      >
                        <Trash2 size={11} />
                      </button>
                    </div>
                  </div>
                ))}

                <div className="flex gap-1.5 pt-1">
                  <input
                    value={milestoneInputs[obj.id] || ''}
                    onChange={(e) => setMilestoneInputs((prev) => ({ ...prev, [obj.id]: e.target.value }))}
                    placeholder="Add milestone..."
                    className="pr-input text-xs flex-1 py-1"
                  />
                  <button
                    onClick={() => {
                      const val = (milestoneInputs[obj.id] || '').trim();
                      if (!val) return;
                      const next = selectedPlan.objectives.map((o) =>
                        o.id === obj.id
                          ? {
                              ...o,
                              milestones: [
                                ...o.milestones,
                                { id: crypto.randomUUID(), title: val, completed: false },
                              ],
                            }
                          : o
                      );
                      savePlan(selectedPlan.id, { objectives: next });
                      setMilestoneInputs((prev) => ({ ...prev, [obj.id]: '' }));
                    }}
                    className="pr-btn text-xs py-1"
                  >
                    <Plus size={12} /> Milestone
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
