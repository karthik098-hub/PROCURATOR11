import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Check, ClipboardList, Plus, RefreshCw, Settings as SettingsIcon, Trash2, X } from 'lucide-react';
import { formatDurationSeconds, todayLocalDate } from '../../shared/domainLogic';
import type { PeriodReview, RevisionPlan, StudySessionRecord, TaskItem } from '../../shared/types';
import { api } from '../api';
import { useProcurator } from '../context/ProcuratorContext';

const DAY_CHIPS = [
  { day: 1, label: 'M' },
  { day: 2, label: 'T' },
  { day: 3, label: 'W' },
  { day: 4, label: 'T' },
  { day: 5, label: 'F' },
  { day: 6, label: 'S' },
  { day: 0, label: 'S' },
];

export const RevisionReviewModule: React.FC = () => {
  const {
    currentLocation,
    navigate,
    studySections,
    preferences,
    updatePreferences,
    dataRevision,
    bumpDataRevision,
    confirmDeletion,
    confirmUnsavedChanges,
    toast,
  } = useProcurator();
  const activeSections = useMemo(() => studySections.filter((s) => !s.archived), [studySections]);
  const [view, setView] = useState<'root' | 'revision' | 'review'>(() => {
    const v = currentLocation.params?.view;
    if (v === 'revision' || v === 'review') return v;
    return 'root';
  });

  useEffect(() => {
    if (currentLocation.moduleId !== 'revision-review') return;
    const v = currentLocation.params?.view;
    if (v === 'revision' || v === 'review') {
      setView(v);
    } else if (!v) {
      setView('root');
    }
  }, [currentLocation.key, currentLocation.moduleId, currentLocation.params]);
  const [plans, setPlans] = useState<RevisionPlan[]>([]);
  const [reviews, setReviews] = useState<PeriodReview[]>([]);
  const [sessions, setSessions] = useState<StudySessionRecord[]>([]);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [selectedPlanIds, setSelectedPlanIds] = useState<string[]>([]);

  // Compact Gear Pop-up for Revision Settings (default 15,30,37,44,51,58 & Fri/Sat/Sun, all 7 toggleable)
  const [gearOpen, setGearOpen] = useState(false);
  const [draftDays, setDraftDays] = useState<number[]>(preferences.revisionEligibleDays);
  const [draftOffsets, setDraftOffsets] = useState<number[]>(preferences.revisionDefaultOffsets);
  const [newOffsetVal, setNewOffsetVal] = useState('');
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [editingPlanId, setEditingPlanId] = useState<string | null>(null);
  const [draftReminderEnabled, setDraftReminderEnabled] = useState(false);
  const [draftReminderTime, setDraftReminderTime] = useState('09:00');
  const [draftAdvanceMinutes, setDraftAdvanceMinutes] = useState(0);

  // Add Revision Topic modal
  const [addOpen, setAddOpen] = useState(false);
  const [topicName, setTopicName] = useState('');
  const [subjectName, setSubjectName] = useState('');
  const [selectedSectionId, setSelectedSectionId] = useState<string>('');
  const [firstStudiedDate, setFirstStudiedDate] = useState(todayLocalDate());

  useEffect(() => {
    if (!selectedSectionId && activeSections.length > 0) {
      setSelectedSectionId(activeSections[0].id);
    }
  }, [activeSections, selectedSectionId]);

  // Review tabs
  const [reviewPeriod, setReviewPeriod] = useState<'daily' | 'weekly' | 'monthly' | 'quarterly' | 'yearly' | 'history'>('daily');
  const [wentWell, setWentWell] = useState('');
  const [obstacles, setObstacles] = useState('');
  const [nextImprovements, setNextImprovements] = useState('');

  const today = todayLocalDate();

  const loadData = useCallback(async () => {
    const [p, r, s, t] = await Promise.all([
      api.get<RevisionPlan[]>('/api/revisions'),
      api.get<PeriodReview[]>('/api/reviews'),
      api.get<StudySessionRecord[]>('/api/study-sessions'),
      api.get<TaskItem[]>('/api/tasks'),
    ]);
    setPlans(p);
    setReviews(r);
    setSessions(s);
    setTasks(t);
  }, []);

  useEffect(() => {
    loadData().catch(() => {});
  }, [loadData, dataRevision]);

  const openGear = (plan?: RevisionPlan) => {
    if (plan) {
      setEditingPlanId(plan.id);
      setDraftDays([...plan.eligibleDays]);
      setDraftOffsets([...plan.offsets]);
      setDraftReminderEnabled(Boolean(plan.reminderEnabled));
      setDraftReminderTime(plan.reminderTime || preferences.revisionReminderTime || '09:00');
      setDraftAdvanceMinutes(Number(plan.advanceMinutes || 0));
    } else {
      setEditingPlanId(null);
      setDraftDays([...preferences.revisionEligibleDays]);
      setDraftOffsets([...preferences.revisionDefaultOffsets]);
      setDraftReminderEnabled(false);
      setDraftReminderTime(preferences.revisionReminderTime || '09:00');
      setDraftAdvanceMinutes(0);
    }
    setAdvancedOpen(false);
    setGearOpen(true);
  };

  const toggleDraftDay = (d: number) => {
    setDraftDays((prev) => (prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d]));
  };

  const handleSaveGear = async () => {
    const sortedOffsets = Array.from(new Set(draftOffsets.filter((n) => n > 0))).sort((a, b) => a - b);
    if (sortedOffsets.length === 0) {
      toast('Keep at least one positive day offset', 'warning');
      return;
    }
    if (editingPlanId) {
      await api.put(`/api/revisions/${editingPlanId}/schedule`, {
        offsets: sortedOffsets,
        eligibleDays: draftDays,
        reminderEnabled: draftReminderEnabled,
        reminderTime: draftReminderEnabled ? draftReminderTime : null,
        advanceMinutes: draftAdvanceMinutes,
      });
      bumpDataRevision();
      await loadData();
      toast('Updated topic revision schedule (completed history preserved)', 'success');
    } else {
      await updatePreferences({
        revisionDefaultOffsets: sortedOffsets,
        revisionEligibleDays: draftDays,
        revisionReminderTime: draftReminderTime,
      });
      toast('Saved default revision settings', 'success');
    }
    setGearOpen(false);
  };

  const handleAddPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!topicName.trim()) return;
    const chosenSection = studySections.find((s) => s.id === selectedSectionId) || activeSections[0];
    await api.post('/api/revisions', {
      scope: chosenSection?.internalKey || chosenSection?.id || 'semester',
      sectionId: chosenSection?.id || null,
      subjectName: subjectName.trim(),
      topicName: topicName.trim(),
      firstStudiedDate,
      offsets: preferences.revisionDefaultOffsets,
      eligibleDays: preferences.revisionEligibleDays,
    });
    setTopicName('');
    setSubjectName('');
    setAddOpen(false);
    await loadData();
    toast('Revision schedule created', 'success');
  };

  const handleDeletePlans = async (targets: RevisionPlan[]) => {
    if (targets.length === 0) return;
    const mode = await confirmDeletion({
      title: `Move ${targets.length} revision plan${targets.length === 1 ? '' : 's'} to Recycle Bin?`,
      items: targets.map((p) => {
        const doneCount = p.occurrences.filter((o) => o.completed).length;
        return {
          name: p.topicName,
          kind: `Revision Plan (${p.subjectName || p.scope} · ${doneCount}/${p.occurrences.length} done)`,
        };
      }),
      consequences: ['Removes pending due/overdue occurrences from Planner and Revision buckets.'],
      reversibleNote: 'Restorable from Settings -> Recycle Bin.',
      allowSoftDelete: true,
      allowPermanentDelete: false,
    });
    if (mode === 'cancel') return;
    await Promise.all(targets.map((p) => api.del(`/api/revisions/${p.id}`)));
    setSelectedPlanIds([]);
    bumpDataRevision();
    await loadData();
    toast(`Moved ${targets.length} revision plan(s) to Recycle Bin`, 'info');
  };

  const closeAddPlanSafely = async () => {
    if (topicName.trim() || subjectName.trim()) {
      const choice = await confirmUnsavedChanges({
        title: 'Discard New Revision Schedule?',
        message: 'You have unsaved details in this revision topic form.',
        saveLabel: 'Create Schedule',
      });
      if (choice === 'cancel') return;
      if (choice === 'save') {
        await handleAddPlan({ preventDefault: () => {} } as React.FormEvent);
        return;
      }
    }
    setAddOpen(false);
  };

  // Flatten pending occurrences into Today, Overdue, Upcoming
  const grouped = useMemo(() => {
    const overdue: Array<{ plan: RevisionPlan; occ: RevisionPlan['occurrences'][number] }> = [];
    const dueToday: Array<{ plan: RevisionPlan; occ: RevisionPlan['occurrences'][number] }> = [];
    const upcoming: Array<{ plan: RevisionPlan; occ: RevisionPlan['occurrences'][number] }> = [];
    const paused: RevisionPlan[] = [];

    for (const plan of plans) {
      if (plan.eligibleDays.length === 0) {
        paused.push(plan);
        continue;
      }
      for (const occ of plan.occurrences) {
        if (occ.completed || !occ.scheduledDate) continue;
        if (occ.scheduledDate < today) overdue.push({ plan, occ });
        else if (occ.scheduledDate === today) dueToday.push({ plan, occ });
        else upcoming.push({ plan, occ });
      }
    }
    upcoming.sort((a, b) => (a.occ.scheduledDate || '').localeCompare(b.occ.scheduledDate || ''));
    return { overdue, dueToday, upcoming, paused };
  }, [plans, today]);

  // Derived real metrics for Review tab
  const derivedReviewSummary = useMemo(() => {
    const todaySessions = sessions.filter((s) => (reviewPeriod === 'daily' ? s.date === today : true));
    const totalSec = todaySessions.reduce((a, b) => a + b.durationSec, 0);
    const totalQs = todaySessions.reduce((a, b) => a + (b.questionsAttempted || 0), 0);
    const completedTasks = tasks.filter((t) => t.completed).length;
    return { totalSec, totalQs, completedTasks, totalTasks: tasks.length };
  }, [sessions, tasks, reviewPeriod, today]);

  const handleSaveReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (reviewPeriod === 'history') return;
    await api.post('/api/reviews', {
      periodType: reviewPeriod,
      periodKey: `${reviewPeriod}-${today}`,
      periodLabel: `${reviewPeriod.toUpperCase()} (${today})`,
      whatWentWell: wentWell,
      obstacles,
      nextImprovements,
      metricsSnapshot: {
        productiveSeconds: derivedReviewSummary.totalSec,
        questionsAttempted: derivedReviewSummary.totalQs,
        tasksCompleted: derivedReviewSummary.completedTasks,
      },
    });
    await loadData();
    toast('Review reflections and snapshot saved', 'success');
  };

  return (
    <div className="p-4 max-w-[1440px] w-full mx-auto space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          {view !== 'root' && (
            <button
              type="button"
              onClick={() => {
                setView('root');
                navigate('revision-review', { label: 'Revision & Review' });
              }}
              className="pr-btn px-2.5 py-1 text-xs flex items-center gap-1"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back
            </button>
          )}
          <div>
            <h1 className="font-display font-bold text-lg" style={{ color: 'var(--pr-heading)' }}>
              {view === 'root' ? 'Revision & Review' : view === 'revision' ? 'Spaced Revision' : 'Periodic Review'}
            </h1>
            <p className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
              Configurable offset scheduling (15, 30, 37, 44, 51, 58 days) and reflection reviews derived from actual records
            </p>
          </div>
        </div>

        {view === 'revision' && (
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => openGear()} className="pr-btn px-3 py-1.5 text-xs flex items-center gap-1.5">
              <SettingsIcon className="w-3.5 h-3.5" /> Schedule Settings
            </button>
            <button type="button" onClick={() => setAddOpen(true)} className="pr-btn-accent px-3 py-1.5 text-xs flex items-center gap-1.5">
              <Plus className="w-3.5 h-3.5" /> Add Topic
            </button>
          </div>
        )}
      </div>

      {/* ROOT: EXACTLY TWO CARDS (Revision and Review) */}
      {view === 'root' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <button
            type="button"
            onClick={() => {
              setView('revision');
              navigate('revision-review', { params: { view: 'revision' }, label: 'Spaced Revision' });
            }}
            className="pr-panel p-6 text-left hover:border-[var(--pr-accent)] transition-colors space-y-4"
          >
            <RefreshCw className="w-8 h-8" style={{ color: 'var(--pr-accent)' }} />
            <div>
              <h2 className="font-display font-bold text-base">Revision</h2>
              <p className="text-xs mt-1" style={{ color: 'var(--pr-text-secondary)' }}>
                {activeSections.map((s) => s.name).join(', ') || 'All study'} topic revision plans · Default Fri/Sat/Sun eligible days · Fully editable offsets
              </p>
            </div>
            <div className="text-xs font-mono-tabular" style={{ color: 'var(--pr-text-secondary)' }}>
              {grouped.dueToday.length} today · {grouped.overdue.length} overdue · {plans.length} active topics
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setView('review');
              navigate('revision-review', { params: { view: 'review' }, label: 'Periodic Review' });
            }}
            className="pr-panel p-6 text-left hover:border-[var(--pr-accent)] transition-colors space-y-4"
          >
            <ClipboardList className="w-8 h-8" style={{ color: 'var(--pr-success)' }} />
            <div>
              <h2 className="font-display font-bold text-base">Review</h2>
              <p className="text-xs mt-1" style={{ color: 'var(--pr-text-secondary)' }}>
                Daily, Weekly, Monthly, Quarterly, Yearly summaries & reflection history
              </p>
            </div>
            <div className="text-xs font-mono-tabular" style={{ color: 'var(--pr-text-secondary)' }}>
              {reviews.length} saved reviews
            </div>
          </button>
        </div>
      )}

      {/* REVISION VIEW */}
      {view === 'revision' && (
        <div className="space-y-4">
          {grouped.paused.length > 0 && (
            <div className="p-3 rounded border text-xs" style={{ borderColor: 'var(--pr-warning)', backgroundColor: 'var(--pr-panel-alt-bg)', color: 'var(--pr-warning)' }}>
              Schedule paused for {grouped.paused.length} topic(s) because zero eligible weekdays are enabled. Enable at least one day in topic settings to resume scheduling.
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {[
              { title: 'Due Today', items: grouped.dueToday, accent: 'var(--pr-accent)' },
              { title: 'Overdue', items: grouped.overdue, accent: 'var(--pr-error)' },
              { title: 'Upcoming', items: grouped.upcoming.slice(0, 15), accent: 'var(--pr-text-secondary)' },
            ].map((bucket) => (
              <div key={bucket.title} className="pr-panel p-3.5 space-y-2.5">
                <div className="flex items-center justify-between pb-2 border-b" style={{ borderColor: 'var(--pr-border)' }}>
                  <h3 className="font-display font-semibold text-sm" style={{ color: bucket.accent }}>
                    {bucket.title}
                  </h3>
                  <span className="font-mono-tabular text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                    {bucket.items.length}
                  </span>
                </div>
                {bucket.items.length === 0 ? (
                  <p className="text-xs py-4 text-center" style={{ color: 'var(--pr-text-secondary)' }}>
                    None
                  </p>
                ) : (
                  <div className="space-y-2 max-h-80 overflow-y-auto">
                    {bucket.items.map(({ plan, occ }) => (
                      <div
                        key={`${plan.id}-${occ.index}`}
                        className="p-2.5 rounded border text-xs space-y-1.5"
                        style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="font-medium">{plan.topicName}</div>
                            <div className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                              {plan.subjectName ||
                                studySections.find((s) => s.id === plan.sectionId || s.internalKey === plan.scope)?.name ||
                                plan.scope}{' '}
                              · Rev #{occ.index} (+{occ.offsetDays}d)
                            </div>
                          </div>
                          <span className="font-mono-tabular text-[11px] shrink-0">{occ.scheduledDate}</span>
                        </div>
                        <div className="flex items-center justify-between pt-1">
                          <button
                            type="button"
                            onClick={() => openGear(plan)}
                            className="text-[11px] underline"
                            style={{ color: 'var(--pr-text-secondary)' }}
                          >
                            Edit rules
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await api.post(`/api/revisions/${plan.id}/complete`, { occurrenceIndex: occ.index });
                              bumpDataRevision();
                              await loadData();
                              toast(`Completed Revision #${occ.index} for "${plan.topicName}"`, 'success');
                            }}
                            className="pr-btn-accent px-2.5 py-0.5 text-[11px] flex items-center gap-1"
                          >
                            <Check className="w-3 h-3" /> Complete
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* All Topics Table */}
          <div className="pr-panel p-4 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display font-semibold text-sm">All Revision Topics</h3>
              {plans.length > 0 && (
                <div className="flex items-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedPlanIds(selectedPlanIds.length === plans.length ? [] : plans.map((p) => p.id))
                    }
                    className="pr-btn px-2 py-1 text-[11px]"
                  >
                    {selectedPlanIds.length === plans.length ? 'Clear All' : 'Select All'}
                  </button>
                  {selectedPlanIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => void handleDeletePlans(plans.filter((p) => selectedPlanIds.includes(p.id)))}
                      className="pr-btn px-2.5 py-1 text-[11px]"
                      style={{ color: 'var(--pr-error)' }}
                    >
                      <Trash2 className="w-3 h-3 inline mr-1" /> Delete ({selectedPlanIds.length})
                    </button>
                  )}
                </div>
              )}
            </div>
            {plans.length === 0 ? (
              <p className="text-xs py-4" style={{ color: 'var(--pr-text-secondary)' }}>
                No revision topics yet. Click "Add Topic" to schedule spaced revisions from your first study date.
              </p>
            ) : (
              <div className="space-y-1.5">
                {plans.map((p) => {
                  const doneCount = p.occurrences.filter((o) => o.completed).length;
                  const checked = selectedPlanIds.includes(p.id);
                  return (
                    <div
                      key={p.id}
                      className="p-2.5 rounded border text-xs flex flex-wrap items-center justify-between gap-2"
                      style={{
                        backgroundColor: 'var(--pr-panel-alt-bg)',
                        borderColor: checked ? 'var(--pr-accent)' : 'var(--pr-border)',
                      }}
                    >
                      <div className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setSelectedPlanIds((prev) =>
                              prev.includes(p.id) ? prev.filter((id) => id !== p.id) : [...prev, p.id]
                            )
                          }
                          className="accent-[var(--pr-accent)]"
                        />
                        <div>
                          <span className="font-medium">{p.topicName}</span>
                          <span className="ml-2" style={{ color: 'var(--pr-text-secondary)' }}>
                            First studied: {p.firstStudiedDate} · Completed {doneCount}/{p.occurrences.length}
                            {p.eligibleDays.length === 0 ? ' · Schedule Paused' : ''}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button type="button" onClick={() => openGear(p)} className="pr-btn px-2 py-1 text-[11px]">
                          Configure
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeletePlans([p])}
                          className="pr-btn p-1"
                          title="Move to Recycle Bin"
                        >
                          <Trash2 className="w-3.5 h-3.5" style={{ color: 'var(--pr-error)' }} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* REVIEW VIEW */}
      {view === 'review' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-1.5">
            {(['daily', 'weekly', 'monthly', 'quarterly', 'yearly', 'history'] as const).map((pt) => (
              <button
                key={pt}
                type="button"
                onClick={() => setReviewPeriod(pt)}
                className="px-3 py-1.5 rounded text-xs capitalize border"
                style={{
                  backgroundColor: reviewPeriod === pt ? 'var(--pr-accent)' : 'var(--pr-panel-bg)',
                  color: reviewPeriod === pt ? 'var(--pr-accent-fg)' : 'var(--pr-text-secondary)',
                  borderColor: 'var(--pr-border)',
                }}
              >
                {pt}
              </button>
            ))}
          </div>

          {reviewPeriod === 'history' ? (
            <div className="space-y-2">
              {reviews.length === 0 ? (
                <div className="pr-panel p-8 text-center text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                  No saved reviews yet.
                </div>
              ) : (
                reviews.map((rev) => (
                  <div key={rev.id} className="pr-panel p-4 space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-display font-semibold text-sm">{rev.periodLabel}</span>
                      <span style={{ color: 'var(--pr-text-secondary)' }}>Saved {rev.updatedAt.slice(0, 10)}</span>
                    </div>
                    {rev.whatWentWell && <p><strong>What went well:</strong> {rev.whatWentWell}</p>}
                    {rev.obstacles && <p><strong>Obstacles:</strong> {rev.obstacles}</p>}
                    {rev.nextImprovements && <p><strong>Next improvements:</strong> {rev.nextImprovements}</p>}
                  </div>
                ))
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <div className="pr-panel p-4 space-y-3">
                <h3 className="font-display font-semibold text-sm capitalize">Derived {reviewPeriod} Metrics</h3>
                <p className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                  Calculated directly from recorded sessions and tasks (never fabricated)
                </p>
                <div className="space-y-2 text-xs">
                  <div className="flex justify-between">
                    <span style={{ color: 'var(--pr-text-secondary)' }}>Recorded Active Time</span>
                    <span className="font-mono-tabular font-semibold">{formatDurationSeconds(derivedReviewSummary.totalSec)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span style={{ color: 'var(--pr-text-secondary)' }}>Questions Attempted</span>
                    <span className="font-mono-tabular font-semibold">{derivedReviewSummary.totalQs}</span>
                  </div>
                  <div className="flex justify-between">
                    <span style={{ color: 'var(--pr-text-secondary)' }}>Tasks Completed</span>
                    <span className="font-mono-tabular font-semibold">
                      {derivedReviewSummary.completedTasks}/{derivedReviewSummary.totalTasks}
                    </span>
                  </div>
                </div>
              </div>

              <form onSubmit={handleSaveReview} className="pr-panel p-4 lg:col-span-2 space-y-3">
                <h3 className="font-display font-semibold text-sm capitalize">{reviewPeriod} Reflections</h3>
                <div>
                  <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>What went well</label>
                  <textarea value={wentWell} onChange={(e) => setWentWell(e.target.value)} rows={2} className="pr-input w-full px-3 py-2 text-xs" />
                </div>
                <div>
                  <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>Obstacles encountered</label>
                  <textarea value={obstacles} onChange={(e) => setObstacles(e.target.value)} rows={2} className="pr-input w-full px-3 py-2 text-xs" />
                </div>
                <div>
                  <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>Next improvements</label>
                  <textarea value={nextImprovements} onChange={(e) => setNextImprovements(e.target.value)} rows={2} className="pr-input w-full px-3 py-2 text-xs" />
                </div>
                <div className="flex justify-end">
                  <button type="submit" className="pr-btn-accent px-4 py-1.5 text-xs">
                    Save Review & Metrics Snapshot
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      )}

      {/* COMPACT REVISION GEAR POP-UP (7 Circular Day Toggles + Numeric Interval Chips + Collapsed Advanced) */}
      {gearOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ backgroundColor: 'var(--pr-overlay-bg)' }}>
          <div className="w-full max-w-md rounded-lg border p-4 space-y-4" style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}>
            <div className="flex items-center justify-between">
              <h4 className="font-display font-semibold text-sm">
                {editingPlanId ? 'Edit Topic Revision Schedule' : 'Default Revision Settings'}
              </h4>
              <button type="button" onClick={() => setGearOpen(false)}><X className="w-4 h-4" /></button>
            </div>

            <div>
              <label className="block text-xs mb-2" style={{ color: 'var(--pr-text-secondary)' }}>
                Eligible Weekdays (all 7 independently toggleable)
              </label>
              <div className="flex items-center justify-between gap-1.5">
                {DAY_CHIPS.map(({ day, label }) => {
                  const active = draftDays.includes(day);
                  return (
                    <button
                      key={day}
                      type="button"
                      onClick={() => toggleDraftDay(day)}
                      className="w-9 h-9 rounded-full text-xs font-semibold border transition-colors"
                      style={{
                        backgroundColor: active ? 'var(--pr-accent)' : 'var(--pr-panel-alt-bg)',
                        color: active ? 'var(--pr-accent-fg)' : 'var(--pr-text-secondary)',
                        borderColor: active ? 'transparent' : 'var(--pr-border)',
                      }}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              {draftDays.length === 0 && (
                <p className="text-[11px] mt-1.5" style={{ color: 'var(--pr-warning)' }}>
                  No eligible days selected — schedule will be paused rather than looping.
                </p>
              )}
            </div>

            <div>
              <label className="block text-xs mb-1.5" style={{ color: 'var(--pr-text-secondary)' }}>
                Revision Offsets (days from first study)
              </label>
              <div className="flex flex-wrap gap-1.5 mb-2">
                {draftOffsets.map((off) => (
                  <span
                    key={off}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded border text-xs font-mono-tabular"
                    style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}
                  >
                    +{off}d
                    <button
                      type="button"
                      onClick={() => setDraftOffsets((prev) => prev.filter((x) => x !== off))}
                      aria-label={`Remove ${off} day offset`}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
              <div className="flex gap-1.5">
                <input
                  type="number"
                  min={1}
                  value={newOffsetVal}
                  onChange={(e) => setNewOffsetVal(e.target.value)}
                  placeholder="Add days (e.g. 75)"
                  className="pr-input flex-1 px-2.5 py-1 text-xs font-mono-tabular"
                />
                <button
                  type="button"
                  onClick={() => {
                    const n = Math.floor(Number(newOffsetVal));
                    if (n > 0 && !draftOffsets.includes(n)) {
                      setDraftOffsets((prev) => [...prev, n].sort((a, b) => a - b));
                      setNewOffsetVal('');
                    }
                  }}
                  className="pr-btn px-3 py-1 text-xs"
                >
                  Add
                </button>
              </div>
            </div>

            {editingPlanId && (
              <div className="border-t pt-2 space-y-2 text-xs" style={{ borderColor: 'var(--pr-border)' }}>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draftReminderEnabled}
                    onChange={(e) => setDraftReminderEnabled(e.target.checked)}
                    className="accent-[var(--pr-accent)]"
                  />
                  <span>Schedule offline alert for pending revision dates (opt-in)</span>
                </label>
                {draftReminderEnabled && (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                        Alert Time
                      </label>
                      <input
                        type="time"
                        value={draftReminderTime}
                        onChange={(e) => setDraftReminderTime(e.target.value)}
                        className="pr-input w-full px-2 py-1 text-xs font-mono-tabular"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                        Lead Notice
                      </label>
                      <select
                        value={draftAdvanceMinutes}
                        onChange={(e) => setDraftAdvanceMinutes(Number(e.target.value))}
                        className="pr-input w-full px-2 py-1 text-xs"
                      >
                        <option value={0}>At scheduled time</option>
                        <option value={15}>15 min before</option>
                        <option value={60}>1 hour before</option>
                        <option value={1440}>1 day before</option>
                      </select>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Collapsed Advanced section */}
            <div className="border-t pt-2" style={{ borderColor: 'var(--pr-border)' }}>
              <button
                type="button"
                onClick={() => setAdvancedOpen((v) => !v)}
                className="text-xs underline"
                style={{ color: 'var(--pr-text-secondary)' }}
              >
                {advancedOpen ? 'Hide Advanced' : 'Show Advanced'}
              </button>
              {advancedOpen && (
                <div className="mt-2 space-y-2 text-xs">
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={preferences.revisionAdaptiveEnabled}
                      onChange={(e) => updatePreferences({ revisionAdaptiveEnabled: e.target.checked })}
                      className="accent-[var(--pr-accent)]"
                    />
                    Adaptive intervals (off by default)
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setDraftOffsets([15, 30, 37, 44, 51, 58]);
                      setDraftDays([5, 6, 0]);
                    }}
                    className="pr-btn px-2.5 py-1 text-xs"
                  >
                    Restore Defaults (15,30,37,44,51,58 · Fri/Sat/Sun)
                  </button>
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setGearOpen(false)} className="pr-btn px-3 py-1.5 text-xs">Cancel</button>
              <button type="button" onClick={handleSaveGear} className="pr-btn-accent px-4 py-1.5 text-xs">Save</button>
            </div>
          </div>
        </div>
      )}

      {/* Add Revision Topic Modal */}
      {addOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) void closeAddPlanSafely();
          }}
        >
          <form onSubmit={handleAddPlan} className="w-full max-w-md rounded-lg border p-4 space-y-3" style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}>
            <h4 className="font-display font-semibold text-sm">Add Topic to Revision Schedule</h4>
            <select
              value={selectedSectionId}
              onChange={(e) => setSelectedSectionId(e.target.value)}
              className="pr-input w-full px-2.5 py-1.5 text-xs"
            >
              {activeSections.map((sec) => (
                <option key={sec.id} value={sec.id}>
                  {sec.name}
                </option>
              ))}
            </select>
            <input type="text" value={subjectName} onChange={(e) => setSubjectName(e.target.value)} placeholder="Subject name" className="pr-input w-full px-3 py-1.5 text-xs" />
            <input type="text" required value={topicName} onChange={(e) => setTopicName(e.target.value)} placeholder="Topic name" className="pr-input w-full px-3 py-1.5 text-xs" autoFocus />
            <div>
              <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>First Studied Date</label>
              <input type="date" value={firstStudiedDate} onChange={(e) => setFirstStudiedDate(e.target.value)} className="pr-input w-full px-2.5 py-1.5 text-xs" />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => void closeAddPlanSafely()} className="pr-btn px-3 py-1.5 text-xs">Cancel</button>
              <button type="submit" className="pr-btn-accent px-4 py-1.5 text-xs">Create Schedule</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
