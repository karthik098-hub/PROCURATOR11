import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Download,
  Pencil,
  Plus,
  Search,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { formatDurationSeconds, todayLocalDate } from '../../shared/domainLogic';
import type {
  AcademicSubject,
  AcademicUnit,
  ActivityCategoryRecord,
  ProjectRecord,
  StudySessionRecord,
  TaskSeriesSummary,
} from '../../shared/types';
import { api, downloadAuthorizedFile } from '../api';
import { ActivityCategoryIcon } from '../components/ActivityCategoryIcon';
import { ActivityCategoryManagerModal } from '../components/ActivityCategoryManagerModal';
import { useProcurator } from '../context/ProcuratorContext';

type GroupByMode = 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly';
type SortByMode = 'date' | 'duration' | 'category';

function getWeekKey(dateStr: string): string {
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return dateStr;
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((d.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function getGroupKey(dateStr: string, mode: GroupByMode): string {
  if (mode === 'daily') return dateStr;
  if (mode === 'weekly') return getWeekKey(dateStr);
  if (mode === 'monthly') return dateStr.slice(0, 7);
  if (mode === 'yearly') return dateStr.slice(0, 4);
  return 'all';
}

function formatGroupHeading(key: string, mode: GroupByMode): string {
  if (mode === 'none') return 'All Sessions';
  if (mode === 'daily') return key;
  if (mode === 'weekly') return `Week ${key}`;
  if (mode === 'monthly') return `Month ${key}`;
  return `Year ${key}`;
}

export const StudyLogModule: React.FC = () => {
  const {
    activityCategories,
    studySections,
    dataRevision,
    bumpDataRevision,
    confirmDeletion,
    confirmUnsavedChanges,
    toast,
  } = useProcurator();

  const activeStudySections = useMemo(
    () => studySections.filter((s) => !s.archived && s.templateType !== 'files'),
    [studySections]
  );

  const parentCategories = useMemo(
    () =>
      activityCategories
        .filter((c) => !c.parentId)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)),
    [activityCategories]
  );

  const activeParentCategories = useMemo(
    () => parentCategories.filter((c) => !c.archived),
    [parentCategories]
  );

  const subByParent = useMemo(() => {
    const map = new Map<string, ActivityCategoryRecord[]>();
    for (const c of activityCategories) {
      if (!c.parentId) continue;
      if (!map.has(c.parentId)) map.set(c.parentId, []);
      map.get(c.parentId)!.push(c);
    }
    for (const arr of map.values()) {
      arr.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
    }
    return map;
  }, [activityCategories]);

  const [sessions, setSessions] = useState<StudySessionRecord[]>([]);
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [subjects, setSubjects] = useState<Array<AcademicSubject & { units?: AcademicUnit[] }>>([]);
  const [tasks, setTasks] = useState<TaskSeriesSummary[]>([]);

  // Filters, Grouping & Sort
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('all');
  const [selectedSubcategoryId, setSelectedSubcategoryId] = useState<string>('all');
  const [scopeFilter, setScopeFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [groupBy, setGroupBy] = useState<GroupByMode>('none');
  const [sortBy, setSortBy] = useState<SortByMode>('date');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [catManagerOpen, setCatManagerOpen] = useState(false);

  // Create / Edit Session Modal
  const [formOpen, setFormOpen] = useState(false);
  const [editingSession, setEditingSession] = useState<StudySessionRecord | null>(null);
  const [formCategoryId, setFormCategoryId] = useState<string>('');
  const [formSubcategoryId, setFormSubcategoryId] = useState<string>('');
  const [formSectionId, setFormSectionId] = useState<string>('');
  const [formSubjectId, setFormSubjectId] = useState<string>('');
  const [formUnitId, setFormUnitId] = useState<string>('');
  const [formProjectId, setFormProjectId] = useState<string>('');
  const [formMilestoneId, setFormMilestoneId] = useState<string>('');
  const [formTaskId, setFormTaskId] = useState<string>('');
  const [formDate, setFormDate] = useState<string>(todayLocalDate());
  const [formStartTime, setFormStartTime] = useState<string>('');
  const [formEndTime, setFormEndTime] = useState<string>('');
  const [formDurationMin, setFormDurationMin] = useState<string>('45');
  const [formQuestionsAttempted, setFormQuestionsAttempted] = useState<string>('0');
  const [formSubjectName, setFormSubjectName] = useState<string>('');
  const [formTopicName, setFormTopicName] = useState<string>('');
  const [formDescription, setFormDescription] = useState<string>('');
  const [formNextTopic, setFormNextTopic] = useState<string>('');
  const [initialSnapshot, setInitialSnapshot] = useState<string>('');

  const loadData = useCallback(async () => {
    const [s, p, sub, tRes] = await Promise.all([
      api.get<StudySessionRecord[]>('/api/study-sessions'),
      api.get<ProjectRecord[]>('/api/projects'),
      api.get<Array<AcademicSubject & { units?: AcademicUnit[] }>>('/api/academics/subjects').catch(() => []),
      api.get<{ series: TaskSeriesSummary[] }>('/api/tasks/series?view=all').catch(() => ({ series: [] })),
    ]);
    setSessions(s);
    setProjects(p);
    setSubjects(sub);
    setTasks(tRes.series || []);
  }, []);

  useEffect(() => {
    loadData().catch(() => {});
  }, [loadData, dataRevision]);

  const categoryMap = useMemo(
    () => new Map(activityCategories.map((c) => [c.id, c])),
    [activityCategories]
  );

  // Category summary statistics (across all sessions)
  const categoryStats = useMemo(() => {
    const statsMap = new Map<string, { sec: number; count: number; questions: number }>();
    let grandTotalSec = 0;
    for (const s of sessions) {
      const catId = s.activityCategoryId || 'act-cat-other';
      const cur = statsMap.get(catId) || { sec: 0, count: 0, questions: 0 };
      cur.sec += s.durationSec;
      cur.count += 1;
      cur.questions += s.questionsAttempted || 0;
      statsMap.set(catId, cur);
      grandTotalSec += s.durationSec;
    }

    // Show active parent categories + archived ones only if they have sessions
    const visibleCards = parentCategories
      .filter((cat) => !cat.archived || (statsMap.get(cat.id)?.count || 0) > 0)
      .map((cat) => {
        const st = statsMap.get(cat.id) || { sec: 0, count: 0, questions: 0 };
        return {
          category: cat,
          totalSec: st.sec,
          count: st.count,
          avgSec: st.count > 0 ? Math.round(st.sec / st.count) : 0,
          questions: st.questions,
        };
      });

    return { grandTotalSec, visibleCards };
  }, [sessions, parentCategories]);

  const filterSubcategories = useMemo(() => {
    if (selectedCategoryId === 'all') return [];
    return (subByParent.get(selectedCategoryId) || []).filter((s) => !s.archived || sessions.some((x) => x.activitySubcategoryId === s.id));
  }, [selectedCategoryId, subByParent, sessions]);

  const filteredAndSorted = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = sessions.filter((s) => {
      if (selectedCategoryId !== 'all' && s.activityCategoryId !== selectedCategoryId) {
        return false;
      }
      if (selectedSubcategoryId !== 'all' && s.activitySubcategoryId !== selectedSubcategoryId) {
        return false;
      }
      if (scopeFilter !== 'all') {
        const targetSec = studySections.find((sec) => sec.id === scopeFilter);
        if (!targetSec) {
          if (s.scope !== scopeFilter && s.sectionId !== scopeFilter) return false;
        } else {
          const matchesSec =
            s.sectionId === targetSec.id ||
            s.scope === targetSec.id ||
            (Boolean(targetSec.internalKey) && s.scope === targetSec.internalKey);
          if (!matchesSec) return false;
        }
      }
      if (q) {
        const haystack = [
          s.subjectName,
          s.topicName,
          s.description,
          s.summary,
          s.activityCategoryName,
          s.activitySubcategoryName,
          s.projectTitle,
          s.unitTitle,
          s.milestoneTitle,
          s.taskTitle,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      if (sortBy === 'duration') return b.durationSec - a.durationSec || b.date.localeCompare(a.date);
      if (sortBy === 'category') {
        return (a.activityCategoryName || '').localeCompare(b.activityCategoryName || '') || b.date.localeCompare(a.date);
      }
      return b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt);
    });
    return list;
  }, [sessions, selectedCategoryId, selectedSubcategoryId, scopeFilter, studySections, searchQuery, sortBy]);

  const groupedSessions = useMemo(() => {
    if (groupBy === 'none') {
      return [{ key: 'all', label: 'All Sessions', items: filteredAndSorted, totalSec: filteredAndSorted.reduce((sum, s) => sum + s.durationSec, 0) }];
    }
    const groups = new Map<string, StudySessionRecord[]>();
    for (const s of filteredAndSorted) {
      const k = getGroupKey(s.date, groupBy);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k)!.push(s);
    }
    return Array.from(groups.entries()).map(([key, items]) => ({
      key,
      label: formatGroupHeading(key, groupBy),
      items,
      totalSec: items.reduce((sum, s) => sum + s.durationSec, 0),
    }));
  }, [filteredAndSorted, groupBy]);

  const selectedFormCategory = useMemo(
    () => categoryMap.get(formCategoryId) || activeParentCategories[0] || parentCategories[0] || null,
    [categoryMap, formCategoryId, activeParentCategories, parentCategories]
  );

  const formSubcategories = useMemo(() => {
    if (!selectedFormCategory) return [];
    return (subByParent.get(selectedFormCategory.id) || []).filter(
      (sub) => !sub.archived || sub.id === formSubcategoryId
    );
  }, [selectedFormCategory, subByParent, formSubcategoryId]);

  const selectedFormSubject = useMemo(
    () => subjects.find((s) => s.id === formSubjectId) || null,
    [subjects, formSubjectId]
  );

  const selectedFormProject = useMemo(
    () => projects.find((p) => p.id === formProjectId) || null,
    [projects, formProjectId]
  );

  const openCreateModal = () => {
    const defaultCat =
      (selectedCategoryId !== 'all' ? categoryMap.get(selectedCategoryId) : null) ||
      activeParentCategories[0] ||
      parentCategories[0];
    const catId = defaultCat?.id || 'act-cat-study';
    const subId = selectedSubcategoryId !== 'all' ? selectedSubcategoryId : '';
    const secId = activeStudySections[0]?.id || '';
    setEditingSession(null);
    setFormCategoryId(catId);
    setFormSubcategoryId(subId);
    setFormSectionId(secId);
    setFormSubjectId('');
    setFormUnitId('');
    setFormProjectId('');
    setFormMilestoneId('');
    setFormTaskId('');
    setFormDate(todayLocalDate());
    setFormStartTime('');
    setFormEndTime('');
    setFormDurationMin('45');
    setFormQuestionsAttempted('0');
    setFormSubjectName('');
    setFormTopicName('');
    setFormDescription('');
    setFormNextTopic('');
    setInitialSnapshot(JSON.stringify({ catId, subId, formSubjectName: '', formTopicName: '', formDescription: '', formDurationMin: '45' }));
    setFormOpen(true);
  };

  const openEditModal = (s: StudySessionRecord) => {
    const catId = s.activityCategoryId || activeParentCategories[0]?.id || 'act-cat-study';
    const subId = s.activitySubcategoryId || '';
    const durMin = String(Math.max(0, Math.round(s.durationSec / 60)));
    const sTime = s.startedAt && s.startedAt.includes('T') ? s.startedAt.slice(11, 16) : '';
    const eTime = s.endedAt && s.endedAt.includes('T') ? s.endedAt.slice(11, 16) : '';
    setEditingSession(s);
    setFormCategoryId(catId);
    setFormSubcategoryId(subId);
    setFormSectionId(s.sectionId || activeStudySections[0]?.id || '');
    setFormSubjectId(s.subjectId || '');
    setFormUnitId(s.unitId || '');
    setFormProjectId(s.projectId || '');
    setFormMilestoneId(s.milestoneId || '');
    setFormTaskId(s.taskId || '');
    setFormDate(s.date);
    setFormStartTime(sTime);
    setFormEndTime(eTime);
    setFormDurationMin(durMin);
    setFormQuestionsAttempted(s.questionsAttempted !== null && s.questionsAttempted !== undefined ? String(s.questionsAttempted) : '0');
    setFormSubjectName(s.subjectName || '');
    setFormTopicName(s.topicName || '');
    setFormDescription(s.description || s.summary || '');
    setFormNextTopic(s.nextTopic || '');
    setInitialSnapshot(
      JSON.stringify({
        catId,
        subId,
        formSubjectName: s.subjectName || '',
        formTopicName: s.topicName || '',
        formDescription: s.description || s.summary || '',
        formDurationMin: durMin,
      })
    );
    setFormOpen(true);
  };

  // Auto-recompute duration when startTime & endTime are both valid
  const handleTimeChange = (nextStart: string, nextEnd: string) => {
    setFormStartTime(nextStart);
    setFormEndTime(nextEnd);
    if (nextStart && nextEnd) {
      const [sh, sm] = nextStart.split(':').map(Number);
      const [eh, em] = nextEnd.split(':').map(Number);
      if ([sh, sm, eh, em].every(Number.isFinite)) {
        const diffMin = eh * 60 + em - (sh * 60 + sm);
        if (diffMin > 0) {
          setFormDurationMin(String(diffMin));
        }
      }
    }
  };

  const handleSaveSession = async (e: React.FormEvent) => {
    e.preventDefault();
    const relType = selectedFormCategory?.relationshipType || 'general';
    const allowQ = Boolean(selectedFormCategory?.relationConfig?.allowQuestionsAttempted);
    const chosenProj = projects.find((p) => p.id === formProjectId);
    const chosenSub = subjects.find((s) => s.id === formSubjectId);
    const titleLabel =
      formSubjectName.trim() ||
      (relType === 'project' ? chosenProj?.title : chosenSub?.name) ||
      selectedFormCategory?.name ||
      'Activity Session';

    if (!titleLabel.trim()) {
      toast('Enter an activity title or select a linked subject/project', 'warning');
      return;
    }

    const chosenSection = studySections.find((s) => s.id === formSectionId) || activeStudySections[0];
    const resolvedScope =
      relType === 'project'
        ? 'project'
        : relType === 'academic' || relType === 'revision'
        ? chosenSection?.internalKey || chosenSection?.id || 'semester'
        : 'general';

    const startedAt = formStartTime ? `${formDate}T${formStartTime}:00` : null;
    const endedAt = formEndTime ? `${formDate}T${formEndTime}:00` : null;
    const durationSec = Math.max(0, Math.round(Number(formDurationMin || 0) * 60));

    const payload = {
      activityCategoryId: selectedFormCategory?.id || formCategoryId,
      activitySubcategoryId: formSubcategoryId || null,
      date: formDate,
      startedAt,
      endedAt,
      durationSec,
      questionsAttempted: allowQ ? Math.max(0, Math.floor(Number(formQuestionsAttempted || 0))) : null,
      scope: resolvedScope,
      sectionId: relType === 'academic' || relType === 'revision' ? chosenSection?.id || null : null,
      subjectId: formSubjectId || null,
      subjectName: titleLabel.trim(),
      unitId: formUnitId || null,
      topicName: formTopicName.trim(),
      projectId: formProjectId || null,
      milestoneId: formMilestoneId || null,
      taskId: formTaskId || null,
      description: formDescription.trim(),
      summary: formDescription.trim(),
      nextTopic: formNextTopic.trim(),
    };

    try {
      if (editingSession) {
        await api.put(`/api/study-sessions/${editingSession.id}`, payload);
        toast('Activity session updated', 'success');
      } else {
        await api.post('/api/study-sessions', payload);
        toast('Activity session logged', 'success');
      }
      setFormOpen(false);
      bumpDataRevision();
      await loadData();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to save session', 'error');
    }
  };

  const closeFormSafely = async () => {
    const currentSnapshot = JSON.stringify({
      catId: formCategoryId,
      subId: formSubcategoryId,
      formSubjectName,
      formTopicName,
      formDescription,
      formDurationMin,
    });
    if (currentSnapshot !== initialSnapshot) {
      const choice = await confirmUnsavedChanges({
        title: editingSession ? 'Discard Activity Edits?' : 'Discard Unsaved Activity Log?',
        message: 'You have unsaved changes in this activity session form.',
        saveLabel: editingSession ? 'Save Changes' : 'Save Log',
      });
      if (choice === 'cancel') return;
      if (choice === 'save') {
        await handleSaveSession({ preventDefault: () => {} } as React.FormEvent);
        return;
      }
    }
    setFormOpen(false);
  };

  const handleDeleteSessions = async (targets: StudySessionRecord[]) => {
    if (targets.length === 0) return;
    const mode = await confirmDeletion({
      title: `Move ${targets.length} activity log entr${targets.length === 1 ? 'y' : 'ies'} to Recycle Bin?`,
      items: targets.map((s) => ({
        name: `${s.subjectName || 'Session'}${s.topicName ? ` — ${s.topicName}` : ''}`,
        kind: `${s.activityCategoryName || s.kind.replace('_', ' ')} (${s.date} · ${formatDurationSeconds(s.durationSec)})`,
      })),
      consequences: ['Updates Activity Log and Progress analytics until restored.'],
      reversibleNote: 'Restorable from Settings -> Recycle Bin.',
      allowSoftDelete: true,
      allowPermanentDelete: false,
    });
    if (mode === 'cancel') return;
    await api.post('/api/study-sessions/bulk-delete', { ids: targets.map((s) => s.id) });
    setSelectedIds([]);
    bumpDataRevision();
    await loadData();
    toast(`Moved ${targets.length} log entr${targets.length === 1 ? 'y' : 'ies'} to Recycle Bin`, 'info');
  };

  const handleExportCsv = async () => {
    try {
      const params = new URLSearchParams();
      if (selectedCategoryId !== 'all') params.set('categoryId', selectedCategoryId);
      const url = `/api/activity-log/export/csv${params.toString() ? `?${params.toString()}` : ''}`;
      await downloadAuthorizedFile(url, `procurator-activity-log-${todayLocalDate()}.csv`);
      toast('Exported Activity Log CSV', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Export failed', 'error');
    }
  };

  const activeFilterCategory = selectedCategoryId !== 'all' ? categoryMap.get(selectedCategoryId) || null : null;

  return (
    <div className="p-4 max-w-[1440px] w-full mx-auto space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display font-bold text-lg" style={{ color: 'var(--pr-heading)' }}>
            Activity Log
          </h1>
          <p className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
            Unified activity history across custom categories, projects, academics, revisions &amp; routines · Counted once
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setCatManagerOpen(true)}
            className="pr-btn px-2.5 py-1.5 text-xs flex items-center gap-1.5"
          >
            <Tag className="w-3.5 h-3.5" /> Manage Categories
          </button>
          <button
            type="button"
            onClick={() => void handleExportCsv()}
            className="pr-btn px-2.5 py-1.5 text-xs flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" /> Export CSV
          </button>
          <button
            type="button"
            onClick={openCreateModal}
            className="pr-btn-accent px-3 py-1.5 text-xs flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" /> Log Session
          </button>
        </div>
      </div>

      {/* Dynamic Category Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6 gap-2.5">
        <button
          type="button"
          onClick={() => {
            setSelectedCategoryId('all');
            setSelectedSubcategoryId('all');
          }}
          className="pr-panel p-3 text-left transition-colors space-y-1.5"
          style={{
            borderColor: selectedCategoryId === 'all' ? 'var(--pr-accent)' : 'var(--pr-border)',
            backgroundColor: selectedCategoryId === 'all' ? 'var(--pr-panel-alt-bg)' : 'var(--pr-panel-bg)',
          }}
        >
          <div className="flex items-center justify-between gap-1 text-xs font-semibold">
            <span className="truncate">All Activities</span>
            <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
              {sessions.length}
            </span>
          </div>
          <div className="font-mono-tabular text-base font-bold" style={{ color: 'var(--pr-heading)' }}>
            {formatDurationSeconds(categoryStats.grandTotalSec)}
          </div>
          <div className="text-[10px]" style={{ color: 'var(--pr-text-muted)' }}>
            {categoryStats.visibleCards.length} categor{categoryStats.visibleCards.length === 1 ? 'y' : 'ies'}
          </div>
        </button>

        {categoryStats.visibleCards.map(({ category, totalSec, count, avgSec }) => {
          const active = selectedCategoryId === category.id;
          return (
            <button
              key={category.id}
              type="button"
              onClick={() => {
                setSelectedCategoryId(active ? 'all' : category.id);
                setSelectedSubcategoryId('all');
              }}
              className="pr-panel p-3 text-left transition-colors space-y-1.5"
              style={{
                borderColor: active ? category.color : 'var(--pr-border)',
                backgroundColor: active ? 'var(--pr-panel-alt-bg)' : 'var(--pr-panel-bg)',
              }}
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className="flex items-center gap-1.5 min-w-0">
                  <ActivityCategoryIcon icon={category.icon} color={category.color} className="w-3.5 h-3.5 shrink-0" />
                  <span className="text-xs font-semibold truncate">{category.name}</span>
                </span>
                <span className="font-mono-tabular text-[11px] shrink-0" style={{ color: 'var(--pr-text-muted)' }}>
                  {count}
                </span>
              </div>
              <div className="font-mono-tabular text-base font-bold" style={{ color: category.color }}>
                {formatDurationSeconds(totalSec)}
              </div>
              <div className="text-[10px] font-mono-tabular truncate" style={{ color: 'var(--pr-text-muted)' }}>
                {count > 0 ? `Avg ${formatDurationSeconds(avgSec)}` : 'No sessions yet'}
                {category.archived ? ' · Archived' : ''}
              </div>
            </button>
          );
        })}
      </div>

      {/* Filter, Search, Grouping & Sort Toolbar */}
      <div className="pr-panel p-3 flex flex-wrap items-center justify-between gap-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
          <div className="relative flex-1 min-w-[180px] max-w-xs">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" style={{ color: 'var(--pr-text-muted)' }} />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search title, category, notes, project..."
              className="pr-input w-full pl-8 pr-2.5 py-1.5 text-xs"
            />
          </div>

          <select
            value={selectedCategoryId}
            onChange={(e) => {
              setSelectedCategoryId(e.target.value);
              setSelectedSubcategoryId('all');
            }}
            className="pr-input px-2.5 py-1.5 text-xs"
            aria-label="Filter by activity category"
          >
            <option value="all">Category: All</option>
            {categoryStats.visibleCards.map(({ category }) => (
              <option key={category.id} value={category.id}>
                {category.name}{category.archived ? ' (Archived)' : ''}
              </option>
            ))}
          </select>

          {filterSubcategories.length > 0 && (
            <select
              value={selectedSubcategoryId}
              onChange={(e) => setSelectedSubcategoryId(e.target.value)}
              className="pr-input px-2.5 py-1.5 text-xs"
              aria-label="Filter by subcategory"
            >
              <option value="all">All Subcategories</option>
              {filterSubcategories.map((sub) => (
                <option key={sub.id} value={sub.id}>
                  {sub.name}
                </option>
              ))}
            </select>
          )}

          {(!activeFilterCategory ||
            activeFilterCategory.relationshipType === 'academic' ||
            activeFilterCategory.relationshipType === 'revision') &&
            activeStudySections.length > 0 && (
              <select
                value={scopeFilter}
                onChange={(e) => setScopeFilter(e.target.value)}
                className="pr-input px-2.5 py-1.5 text-xs"
                aria-label="Filter by Study Hub section"
              >
                <option value="all">Section: All</option>
                {activeStudySections.map((sec) => (
                  <option key={sec.id} value={sec.id}>
                    {sec.name}
                  </option>
                ))}
              </select>
            )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={groupBy}
            onChange={(e) => setGroupBy(e.target.value as GroupByMode)}
            className="pr-input px-2.5 py-1.5 text-xs"
            aria-label="Group sessions by period"
          >
            <option value="none">Group: Flat List</option>
            <option value="daily">Group: Daily</option>
            <option value="weekly">Group: Weekly</option>
            <option value="monthly">Group: Monthly</option>
            <option value="yearly">Group: Yearly</option>
          </select>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortByMode)}
            className="pr-input px-2.5 py-1.5 text-xs"
            aria-label="Sort sessions"
          >
            <option value="date">Sort: Newest Date</option>
            <option value="duration">Sort: Longest Duration</option>
            <option value="category">Sort: Category A–Z</option>
          </select>
        </div>
      </div>

      {/* Bulk Selection Bar */}
      {selectedIds.length > 0 && (
        <div
          className="pr-panel flex items-center justify-between px-3.5 py-2 text-xs"
          style={{ backgroundColor: 'var(--pr-panel-alt-bg)' }}
        >
          <span style={{ color: 'var(--pr-text-secondary)' }}>{selectedIds.length} session(s) selected</span>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => setSelectedIds([])} className="pr-btn px-2 py-1 text-[11px]">
              Clear
            </button>
            <button
              type="button"
              onClick={() => void handleDeleteSessions(filteredAndSorted.filter((s) => selectedIds.includes(s.id)))}
              className="pr-btn px-2.5 py-1 text-[11px]"
              style={{ color: 'var(--pr-error)' }}
            >
              <Trash2 className="w-3 h-3 inline mr-1" /> Delete Selected
            </button>
          </div>
        </div>
      )}

      {/* Sessions Table (Grouped or Flat) */}
      {filteredAndSorted.length === 0 ? (
        <div className="pr-panel p-10 text-center space-y-2">
          <p className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
            No activity sessions match the current filters yet.
          </p>
          <button type="button" onClick={openCreateModal} className="pr-btn px-3 py-1.5 text-xs">
            <Plus className="w-3.5 h-3.5 inline mr-1" /> Log Your First Session
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {groupedSessions.map((grp) => (
            <div key={grp.key} className="pr-panel overflow-x-auto">
              {groupBy !== 'none' && (
                <div
                  className="px-3.5 py-2 border-b flex items-center justify-between text-xs"
                  style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
                >
                  <span className="font-semibold" style={{ color: 'var(--pr-heading)' }}>
                    {grp.label} ({grp.items.length})
                  </span>
                  <span className="font-mono-tabular font-semibold" style={{ color: 'var(--pr-link)' }}>
                    {formatDurationSeconds(grp.totalSec)}
                  </span>
                </div>
              )}
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b text-left" style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}>
                    <th className="py-2.5 px-3 w-8">
                      <input
                        type="checkbox"
                        checked={grp.items.length > 0 && grp.items.every((s) => selectedIds.includes(s.id))}
                        onChange={() => {
                          const grpIds = grp.items.map((s) => s.id);
                          const allIn = grpIds.every((id) => selectedIds.includes(id));
                          setSelectedIds((prev) =>
                            allIn ? prev.filter((id) => !grpIds.includes(id)) : Array.from(new Set([...prev, ...grpIds]))
                          );
                        }}
                        className="accent-[var(--pr-accent)]"
                        aria-label="Select group sessions"
                      />
                    </th>
                    <th className="py-2.5 px-3 font-medium">Date</th>
                    <th className="py-2.5 px-3 font-medium">Category</th>
                    <th className="py-2.5 px-3 font-medium">Activity / Context</th>
                    <th className="py-2.5 px-3 font-medium text-right">Duration</th>
                    <th className="py-2.5 px-3 font-medium text-right">Attempts</th>
                    <th className="py-2.5 px-3 font-medium">Description / Notes</th>
                    <th className="py-2.5 px-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {grp.items.map((s) => {
                    const cat = s.activityCategoryId ? categoryMap.get(s.activityCategoryId) : null;
                    const catColor = s.activityCategoryColor || cat?.color || 'var(--pr-accent)';
                    const catIcon = s.activityCategoryIcon || cat?.icon || 'clock';
                    const catLabel = s.activityCategoryName || cat?.name || s.kind.replace('_', ' ');
                    const subLabel = s.activitySubcategoryName || (s.activitySubcategoryId ? categoryMap.get(s.activitySubcategoryId)?.name : null);
                    const contextParts = [
                      s.sectionName,
                      s.unitTitle,
                      s.projectTitle && s.projectTitle !== s.subjectName ? s.projectTitle : null,
                      s.milestoneTitle,
                      s.taskTitle,
                    ].filter(Boolean);

                    return (
                      <tr key={s.id} className="border-b hover:bg-[var(--pr-panel-alt-bg)]" style={{ borderColor: 'var(--pr-border)' }}>
                        <td className="py-2 px-3">
                          <input
                            type="checkbox"
                            checked={selectedIds.includes(s.id)}
                            onChange={() =>
                              setSelectedIds((prev) =>
                                prev.includes(s.id) ? prev.filter((id) => id !== s.id) : [...prev, s.id]
                              )
                            }
                            className="accent-[var(--pr-accent)]"
                            aria-label={`Select ${s.subjectName || 'session'}`}
                          />
                        </td>
                        <td className="py-2 px-3 font-mono-tabular whitespace-nowrap">{s.date}</td>
                        <td className="py-2 px-3 whitespace-nowrap">
                          <span className="inline-flex items-center gap-1.5 font-medium">
                            <ActivityCategoryIcon icon={catIcon} color={catColor} className="w-3.5 h-3.5 shrink-0" />
                            <span>{catLabel}</span>
                          </span>
                          {subLabel && (
                            <span className="text-[11px] ml-1" style={{ color: 'var(--pr-text-muted)' }}>
                              › {subLabel}
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-3">
                          <div className="font-medium">{s.subjectName || 'Focused Session'}</div>
                          {(s.topicName || contextParts.length > 0) && (
                            <div className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                              {[s.topicName, ...contextParts].filter(Boolean).join(' · ')}
                            </div>
                          )}
                        </td>
                        <td className="py-2 px-3 text-right font-mono-tabular font-semibold whitespace-nowrap">
                          {formatDurationSeconds(s.durationSec)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono-tabular whitespace-nowrap" style={{ color: 'var(--pr-text-secondary)' }}>
                          {s.questionsAttempted !== null && s.questionsAttempted !== undefined ? s.questionsAttempted : '—'}
                        </td>
                        <td className="py-2 px-3 max-w-xs truncate" style={{ color: 'var(--pr-text-secondary)' }}>
                          {s.description || s.summary || '—'}
                        </td>
                        <td className="py-2 px-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openEditModal(s)}
                            className="p-1 mr-1"
                            title="Edit session"
                            aria-label={`Edit ${s.subjectName || 'session'}`}
                          >
                            <Pencil className="w-3.5 h-3.5" style={{ color: 'var(--pr-text-secondary)' }} />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteSessions([s])}
                            className="p-1"
                            title="Move to Recycle Bin"
                            aria-label={`Delete ${s.subjectName || 'session'}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" style={{ color: 'var(--pr-error)' }} />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      )}

      {/* Manual Create / Edit Activity Session Modal */}
      {formOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) void closeFormSafely();
          }}
        >
          <form
            onSubmit={handleSaveSession}
            className="w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-lg border p-4 space-y-3"
            style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
          >
            <div className="flex items-center justify-between">
              <h4 className="font-display font-semibold text-sm">
                {editingSession ? 'Edit Activity Session' : 'Log Activity Session'}
              </h4>
              <button type="button" onClick={() => void closeFormSafely()} aria-label="Close session form">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>Category</label>
                  <button
                    type="button"
                    onClick={() => setCatManagerOpen(true)}
                    className="text-[11px] hover:underline"
                    style={{ color: 'var(--pr-link)' }}
                  >
                    Manage
                  </button>
                </div>
                <select
                  value={formCategoryId}
                  onChange={(e) => {
                    setFormCategoryId(e.target.value);
                    setFormSubcategoryId('');
                  }}
                  className="pr-input w-full px-2.5 py-1.5 text-xs"
                >
                  {activeParentCategories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
                  {editingSession?.activityCategoryId &&
                    !activeParentCategories.some((c) => c.id === editingSession.activityCategoryId) && (
                      <option value={editingSession.activityCategoryId}>
                        {editingSession.activityCategoryName || 'Archived Category'}
                      </option>
                    )}
                </select>
              </div>

              <div>
                <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                  Subcategory (optional)
                </label>
                <select
                  value={formSubcategoryId}
                  onChange={(e) => setFormSubcategoryId(e.target.value)}
                  disabled={formSubcategories.length === 0}
                  className="pr-input w-full px-2.5 py-1.5 text-xs disabled:opacity-50"
                >
                  <option value="">{formSubcategories.length === 0 ? 'No subcategories' : 'None'}</option>
                  {formSubcategories.map((sub) => (
                    <option key={sub.id} value={sub.id}>
                      {sub.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Context-sensitive relationship selectors */}
            {(selectedFormCategory?.relationshipType === 'academic' ||
              selectedFormCategory?.relationshipType === 'revision') && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div>
                  <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>Study Section</label>
                  <select
                    value={formSectionId}
                    onChange={(e) => setFormSectionId(e.target.value)}
                    className="pr-input w-full px-2 py-1.5 text-xs"
                  >
                    {activeStudySections.map((sec) => (
                      <option key={sec.id} value={sec.id}>
                        {sec.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>Subject Link</label>
                  <select
                    value={formSubjectId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setFormSubjectId(nextId);
                      setFormUnitId('');
                      const sub = subjects.find((s) => s.id === nextId);
                      if (sub && !formSubjectName.trim()) {
                        setFormSubjectName(sub.name);
                      }
                    }}
                    className="pr-input w-full px-2 py-1.5 text-xs"
                  >
                    <option value="">Manual subject name...</option>
                    {subjects.map((sub) => (
                      <option key={sub.id} value={sub.id}>
                        {sub.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>Unit Link</label>
                  <select
                    value={formUnitId}
                    onChange={(e) => setFormUnitId(e.target.value)}
                    disabled={!selectedFormSubject || !(selectedFormSubject.units && selectedFormSubject.units.length > 0)}
                    className="pr-input w-full px-2 py-1.5 text-xs disabled:opacity-50"
                  >
                    <option value="">None</option>
                    {(selectedFormSubject?.units || []).map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.title}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {selectedFormCategory?.relationshipType === 'project' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>Project</label>
                  <select
                    value={formProjectId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setFormProjectId(nextId);
                      setFormMilestoneId('');
                      const prj = projects.find((p) => p.id === nextId);
                      if (prj && !formSubjectName.trim()) {
                        setFormSubjectName(prj.title);
                      }
                    }}
                    className="pr-input w-full px-2.5 py-1.5 text-xs"
                  >
                    <option value="">Select existing project...</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>Milestone</label>
                  <select
                    value={formMilestoneId}
                    onChange={(e) => setFormMilestoneId(e.target.value)}
                    disabled={!selectedFormProject || (selectedFormProject.milestones || []).length === 0}
                    className="pr-input w-full px-2.5 py-1.5 text-xs disabled:opacity-50"
                  >
                    <option value="">None</option>
                    {(selectedFormProject?.milestones || []).map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.title}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                  {selectedFormCategory?.relationshipType === 'project' ? 'Work Title / Project' : 'Activity Title / Subject'}
                </label>
                <input
                  type="text"
                  required
                  value={formSubjectName}
                  onChange={(e) => setFormSubjectName(e.target.value)}
                  placeholder="Enter title or subject..."
                  className="pr-input w-full px-3 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                  Topic / Focus Area (optional)
                </label>
                <input
                  type="text"
                  value={formTopicName}
                  onChange={(e) => setFormTopicName(e.target.value)}
                  placeholder={selectedFormCategory?.relationshipType === 'project' ? 'Module / build step' : 'Topic'}
                  className="pr-input w-full px-3 py-1.5 text-xs"
                />
              </div>
            </div>

            {tasks.length > 0 && (
              <div>
                <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>Linked Task (optional)</label>
                <select
                  value={formTaskId}
                  onChange={(e) => setFormTaskId(e.target.value)}
                  className="pr-input w-full px-2.5 py-1.5 text-xs"
                >
                  <option value="">None</option>
                  {tasks.slice(0, 60).map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.title}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div>
                <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>Date</label>
                <input
                  type="date"
                  value={formDate}
                  onChange={(e) => setFormDate(e.target.value)}
                  className="pr-input w-full px-2 py-1.5 text-xs font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>Start (opt.)</label>
                <input
                  type="time"
                  value={formStartTime}
                  onChange={(e) => handleTimeChange(e.target.value, formEndTime)}
                  className="pr-input w-full px-2 py-1.5 text-xs font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>End (opt.)</label>
                <input
                  type="time"
                  value={formEndTime}
                  onChange={(e) => handleTimeChange(formStartTime, e.target.value)}
                  className="pr-input w-full px-2 py-1.5 text-xs font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>Duration (min)</label>
                <input
                  type="number"
                  min={0}
                  value={formDurationMin}
                  onChange={(e) => setFormDurationMin(e.target.value)}
                  className="pr-input w-full px-2 py-1.5 text-xs font-mono-tabular"
                />
              </div>
            </div>

            {selectedFormCategory?.relationConfig?.allowQuestionsAttempted && (
              <div>
                <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                  Questions Attempted (attempts only — no accuracy score)
                </label>
                <input
                  type="number"
                  min={0}
                  value={formQuestionsAttempted}
                  onChange={(e) => setFormQuestionsAttempted(e.target.value)}
                  className="pr-input w-full px-2.5 py-1.5 text-xs font-mono-tabular"
                />
              </div>
            )}

            <div>
              <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                Activity Description &amp; Notes (optional)
              </label>
              <textarea
                value={formDescription}
                onChange={(e) => setFormDescription(e.target.value)}
                rows={3}
                placeholder="What did you accomplish or practice in this session?"
                className="pr-input w-full px-2.5 py-1.5 text-xs"
              />
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => void closeFormSafely()} className="pr-btn px-3 py-1.5 text-xs">
                Cancel
              </button>
              <button type="submit" className="pr-btn-accent px-4 py-1.5 text-xs">
                {editingSession ? 'Save Changes' : 'Save Log'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ActivityCategoryManagerModal open={catManagerOpen} onClose={() => setCatManagerOpen(false)} />
    </div>
  );
};

export const ActivityLogModule = StudyLogModule;
