import React, { useMemo, useState } from 'react';
import {
  Activity,
  BookOpen,
  Download,
  Edit3,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { todayLocalDate } from '../../../shared/domainLogic';
import {
  PROJECT_JOURNAL_ENTRY_TYPES,
  PROJECT_JOURNAL_PROMPT_LABELS,
  type ProjectActivityEvent,
  type ProjectJournalEntry,
  type ProjectJournalEntryType,
  type ProjectJournalPrompts,
} from '../../../shared/projectTypes';
import type { ProjectRecord } from '../../../shared/types';
import { api } from '../../api';
import { MarkdownDescriptionEditor, MarkdownDescriptionView } from '../planning/MarkdownDescriptionEditor';

interface ProjectJournalSectionProps {
  project: ProjectRecord;
  entries: ProjectJournalEntry[];
  activityEvents: ProjectActivityEvent[];
  projectFiles: Array<{ id: string; displayName: string; relativePath?: string }>;
  onRefresh: () => Promise<void>;
  toast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const ProjectJournalSection: React.FC<ProjectJournalSectionProps> = ({
  project,
  entries,
  activityEvents,
  projectFiles,
  onRefresh,
  toast,
}) => {
  const [viewTab, setViewTab] = useState<'diary' | 'activity'>('diary');
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [tagFilter, setTagFilter] = useState<string>('all');
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>('desc');

  // Editor state (Create or Edit)
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [entryDate, setEntryDate] = useState(todayLocalDate());
  const [entryTime, setEntryTime] = useState(new Date().toTimeString().slice(0, 5));
  const [entryType, setEntryType] = useState<ProjectJournalEntryType>('Work Session');
  const [durationMinutes, setDurationMinutes] = useState('');
  const [contentMarkdown, setContentMarkdown] = useState('');
  const [tagsText, setTagsText] = useState('');
  const [showPrompts, setShowPrompts] = useState(false);
  const [prompts, setPrompts] = useState<ProjectJournalPrompts>({});
  const [linkedMilestoneIds, setLinkedMilestoneIds] = useState<string[]>([]);
  const [attachmentFileIds, setAttachmentFileIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  // Quick capture bar
  const [quickText, setQuickText] = useState('');

  const allTags = useMemo(() => {
    const s = new Set<string>();
    for (const e of entries) {
      for (const t of e.tags) s.add(t);
    }
    return Array.from(s).sort();
  }, [entries]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = entries.filter((e) => {
      if (typeFilter !== 'all' && e.entryType !== typeFilter) return false;
      if (tagFilter !== 'all' && !e.tags.some((t) => t.toLowerCase() === tagFilter.toLowerCase())) return false;
      if (q) {
        const hay = [
          e.title,
          e.contentMarkdown,
          e.entryType,
          ...e.tags,
          ...Object.values(e.prompts).filter((v): v is string => typeof v === 'string'),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return [...list].sort((a, b) => {
      const ka = `${a.entryDate} ${a.entryTime}`;
      const kb = `${b.entryDate} ${b.entryTime}`;
      return sortOrder === 'asc' ? ka.localeCompare(kb) : kb.localeCompare(ka);
    });
  }, [entries, searchQuery, typeFilter, tagFilter, sortOrder]);

  const groupedByDate = useMemo(() => {
    const groups: Array<{ date: string; items: ProjectJournalEntry[] }> = [];
    const byDate = new Map<string, ProjectJournalEntry[]>();
    for (const item of filteredEntries) {
      const list = byDate.get(item.entryDate) || [];
      list.push(item);
      byDate.set(item.entryDate, list);
    }
    for (const [date, items] of byDate.entries()) {
      groups.push({ date, items });
    }
    return groups;
  }, [filteredEntries]);

  const openCreateEditor = () => {
    setEditingId(null);
    setTitle('');
    setEntryDate(todayLocalDate());
    setEntryTime(new Date().toTimeString().slice(0, 5));
    setEntryType('Work Session');
    setDurationMinutes('');
    setContentMarkdown('');
    setTagsText('');
    setPrompts({});
    setShowPrompts(false);
    setLinkedMilestoneIds([]);
    setAttachmentFileIds([]);
    setEditorOpen(true);
  };

  const openEditEditor = (e: ProjectJournalEntry) => {
    setEditingId(e.id);
    setTitle(e.title);
    setEntryDate(e.entryDate);
    setEntryTime(e.entryTime);
    setEntryType(e.entryType);
    setDurationMinutes(e.durationMinutes !== null ? String(e.durationMinutes) : '');
    setContentMarkdown(e.contentMarkdown);
    setTagsText(e.tags.join(', '));
    setPrompts(e.prompts || {});
    setShowPrompts(Object.values(e.prompts || {}).some((v) => typeof v === 'string' && v.trim()));
    setLinkedMilestoneIds(e.linkedMilestoneIds || []);
    setAttachmentFileIds(e.attachmentFileIds || []);
    setEditorOpen(true);
  };

  const handleQuickAdd = async () => {
    if (!quickText.trim()) return;
    try {
      await api.post(`/api/projects/${project.id}/journal`, {
        title: quickText.trim().slice(0, 90),
        contentMarkdown: quickText.trim(),
        entryDate: todayLocalDate(),
        entryTime: new Date().toTimeString().slice(0, 5),
        entryType: 'Work Session',
      });
      setQuickText('');
      await onRefresh();
      toast('Journal entry logged', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to log entry', 'error');
    }
  };

  const handleSaveEditor = async () => {
    if (!title.trim() && !contentMarkdown.trim()) {
      toast('Enter a title or journal note first.', 'error');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        title: title.trim() || 'Engineering Entry',
        entryDate,
        entryTime,
        entryType,
        durationMinutes: durationMinutes.trim() ? Number(durationMinutes) : null,
        contentMarkdown,
        tags: tagsText
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        prompts,
        linkedMilestoneIds,
        attachmentFileIds,
      };
      if (editingId) {
        await api.put(`/api/projects/${project.id}/journal/${editingId}`, payload);
        toast('Journal entry updated', 'success');
      } else {
        await api.post(`/api/projects/${project.id}/journal`, payload);
        toast('Journal entry saved', 'success');
      }
      setEditorOpen(false);
      await onRefresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to save journal entry', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (entryId: string) => {
    try {
      await api.del(`/api/projects/${project.id}/journal/${entryId}`);
      await onRefresh();
      toast('Journal entry deleted', 'info');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Delete failed', 'error');
    }
  };

  const exportJournalMarkdown = () => {
    const mdLines = [`# ${project.title} — Engineering Diary`, ''];
    for (const e of filteredEntries) {
      mdLines.push(`## ${e.entryDate} ${e.entryTime} · ${e.entryType} — ${e.title}`);
      if (e.durationMinutes) mdLines.push(`_Duration: ${e.durationMinutes} min_`);
      if (e.tags.length) mdLines.push(`_Tags: ${e.tags.join(', ')}_`);
      mdLines.push('', e.contentMarkdown, '');
      for (const q of PROJECT_JOURNAL_PROMPT_LABELS) {
        const ans = e.prompts[q.key];
        if (ans && ans.trim()) mdLines.push(`- **${q.question}** ${ans.trim()}`);
      }
      mdLines.push('');
    }
    const blob = new Blob([mdLines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-journal.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setViewTab('diary')}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold border inline-flex items-center gap-1.5"
            style={{
              backgroundColor: viewTab === 'diary' ? 'var(--pr-panel-alt-bg)' : 'var(--pr-panel-bg)',
              borderColor: viewTab === 'diary' ? 'var(--pr-accent)' : 'var(--pr-border)',
              color: viewTab === 'diary' ? 'var(--pr-accent)' : 'var(--pr-text-secondary)',
            }}
          >
            <BookOpen size={13} /> Engineering Diary ({entries.length})
          </button>
          <button
            type="button"
            onClick={() => setViewTab('activity')}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold border inline-flex items-center gap-1.5"
            style={{
              backgroundColor: viewTab === 'activity' ? 'var(--pr-panel-alt-bg)' : 'var(--pr-panel-bg)',
              borderColor: viewTab === 'activity' ? 'var(--pr-accent)' : 'var(--pr-border)',
              color: viewTab === 'activity' ? 'var(--pr-accent)' : 'var(--pr-text-secondary)',
            }}
          >
            <Activity size={13} /> System Activity ({activityEvents.length})
          </button>
        </div>

        {viewTab === 'diary' && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={exportJournalMarkdown}
              className="px-2.5 py-1.5 rounded-lg text-xs border inline-flex items-center gap-1"
              style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
            >
              <Download size={12} /> Export MD
            </button>
            <button
              type="button"
              onClick={openCreateEditor}
              className="px-3.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1"
              style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
            >
              <Plus size={13} /> New Diary Entry
            </button>
          </div>
        )}
      </div>

      {viewTab === 'activity' ? (
        <div
          className="p-4 rounded-xl border space-y-2"
          style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
        >
          <p className="text-xs" style={{ color: 'var(--pr-text-muted)' }}>
            Automatic audit history of meaningful workspace events (status changes, domain switches, completions, stock allocations, snapshots, releases). Kept strictly separate from your handwritten diary.
          </p>
          {activityEvents.length === 0 ? (
            <p className="text-xs italic py-2" style={{ color: 'var(--pr-text-muted)' }}>
              No system activity events recorded yet.
            </p>
          ) : (
            <div className="divide-y" style={{ borderColor: 'var(--pr-divider)' }}>
              {activityEvents.map((ev) => (
                <div key={ev.id} className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div>
                    <span className="font-mono text-[10px] uppercase mr-2" style={{ color: 'var(--pr-accent)' }}>
                      {ev.eventType.replace(/_/g, ' ')}
                    </span>
                    <span style={{ color: 'var(--pr-text-primary)' }}>{ev.summary}</span>
                  </div>
                  <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                    {ev.createdAt.slice(0, 16).replace('T', ' ')}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Quick Capture + Filters */}
          <div
            className="p-3.5 rounded-xl border space-y-2.5"
            style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
          >
            <div className="flex gap-2">
              <input
                type="text"
                value={quickText}
                onChange={(e) => setQuickText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleQuickAdd();
                }}
                placeholder="Quick work note: what did you test, fix, or discover? Press Enter..."
                className="flex-1 px-3 py-1.5 rounded-lg text-xs border"
                style={{
                  backgroundColor: 'var(--pr-input-bg)',
                  borderColor: 'var(--pr-border)',
                  color: 'var(--pr-text-primary)',
                }}
              />
              <button
                type="button"
                onClick={() => void handleQuickAdd()}
                disabled={!quickText.trim()}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold disabled:opacity-40"
                style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
              >
                Quick Log
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[180px]">
                <Search size={12} className="absolute left-2.5 top-2" style={{ color: 'var(--pr-text-muted)' }} />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search diary text, observations, prompts..."
                  className="w-full pl-7 pr-2.5 py-1 rounded-md text-xs border"
                  style={{
                    backgroundColor: 'var(--pr-input-bg)',
                    borderColor: 'var(--pr-border)',
                    color: 'var(--pr-text-primary)',
                  }}
                />
              </div>
              <select
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value)}
                className="px-2 py-1 rounded-md text-xs border"
                style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
              >
                <option value="all">All Entry Types</option>
                {PROJECT_JOURNAL_ENTRY_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
              {allTags.length > 0 && (
                <select
                  value={tagFilter}
                  onChange={(e) => setTagFilter(e.target.value)}
                  className="px-2 py-1 rounded-md text-xs border"
                  style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                >
                  <option value="all">All Tags</option>
                  {allTags.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              )}
              <select
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value as 'desc' | 'asc')}
                className="px-2 py-1 rounded-md text-xs border"
                style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
              >
                <option value="desc">Newest First</option>
                <option value="asc">Oldest First (Chronological)</option>
              </select>
            </div>
          </div>

          {/* Date-Grouped Diary Timeline */}
          {groupedByDate.length === 0 ? (
            <div
              className="p-6 rounded-xl border text-center"
              style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
            >
              <p className="text-xs" style={{ color: 'var(--pr-text-muted)' }}>
                No diary entries match the current filter. Record your first engineering observation above.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {groupedByDate.map((group) => (
                <div key={group.date} className="space-y-2">
                  <div className="text-xs font-bold font-mono-tabular px-1" style={{ color: 'var(--pr-accent)' }}>
                    {group.date} ({group.items.length} {group.items.length === 1 ? 'entry' : 'entries'})
                  </div>
                  {group.items.map((entry) => (
                    <div
                      key={entry.id}
                      className="p-4 rounded-xl border space-y-2"
                      style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-2 text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                            <span className="font-mono-tabular font-semibold" style={{ color: 'var(--pr-heading)' }}>
                              {entry.entryTime}
                            </span>
                            <span>·</span>
                            <span className="font-semibold" style={{ color: 'var(--pr-accent)' }}>
                              {entry.entryType}
                            </span>
                            {entry.durationMinutes ? (
                              <>
                                <span>·</span>
                                <span className="font-mono-tabular">{entry.durationMinutes}m</span>
                              </>
                            ) : null}
                            {entry.revisionCount > 1 && (
                              <>
                                <span>·</span>
                                <span>Rev {entry.revisionCount}</span>
                              </>
                            )}
                          </div>
                          <h4 className="text-sm font-bold mt-0.5" style={{ color: 'var(--pr-heading)' }}>
                            {entry.title}
                          </h4>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEditEditor(entry)}
                            className="p-1.5 rounded hover:bg-black/10"
                            title="Edit Entry"
                            style={{ color: 'var(--pr-text-secondary)' }}
                          >
                            <Edit3 size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDelete(entry.id)}
                            className="p-1.5 rounded hover:bg-black/10"
                            title="Delete Entry"
                            style={{ color: 'var(--pr-error)' }}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>

                      {entry.contentMarkdown.trim() && (
                        <MarkdownDescriptionView markdown={entry.contentMarkdown} compact />
                      )}

                      {Object.values(entry.prompts || {}).some((v) => typeof v === 'string' && v.trim()) && (
                        <div
                          className="p-2.5 rounded-lg border text-xs space-y-1"
                          style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-divider)' }}
                        >
                          {PROJECT_JOURNAL_PROMPT_LABELS.map((q) => {
                            const ans = entry.prompts[q.key];
                            if (!ans || !ans.trim()) return null;
                            return (
                              <div key={q.key}>
                                <span className="font-semibold" style={{ color: 'var(--pr-heading)' }}>
                                  {q.question}{' '}
                                </span>
                                <span style={{ color: 'var(--pr-text-secondary)' }}>{ans}</span>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {(entry.tags.length > 0 || entry.linkedMilestoneIds.length > 0 || entry.attachmentFileIds.length > 0) && (
                        <div className="text-[11px] flex flex-wrap gap-3 pt-1" style={{ color: 'var(--pr-text-muted)' }}>
                          {entry.tags.length > 0 && <span>Tags: {entry.tags.join(', ')}</span>}
                          {entry.linkedMilestoneIds.length > 0 && (
                            <span>
                              Milestones:{' '}
                              {entry.linkedMilestoneIds
                                .map((id) => project.milestones.find((m) => m.id === id)?.title || id)
                                .join(', ')}
                            </span>
                          )}
                          {entry.attachmentFileIds.length > 0 && (
                            <span>
                              Files:{' '}
                              {entry.attachmentFileIds
                                .map((fid) => projectFiles.find((f) => f.id === fid)?.displayName || fid)
                                .join(', ')}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {/* Structured Diary Editor Modal */}
      {editorOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto">
          <div
            className="w-full max-w-3xl rounded-xl border p-5 space-y-4 my-6"
            style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold" style={{ color: 'var(--pr-heading)' }}>
                {editingId ? 'Edit Diary Entry' : 'New Engineering Diary Entry'}
              </h3>
              <button type="button" onClick={() => setEditorOpen(false)} style={{ color: 'var(--pr-text-muted)' }}>
                <X size={16} />
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                  Date
                </label>
                <input
                  type="date"
                  value={entryDate}
                  onChange={(e) => setEntryDate(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg text-xs border"
                  style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                  Time
                </label>
                <input
                  type="time"
                  value={entryTime}
                  onChange={(e) => setEntryTime(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg text-xs border"
                  style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                  Entry Type
                </label>
                <select
                  value={entryType}
                  onChange={(e) => setEntryType(e.target.value as ProjectJournalEntryType)}
                  className="w-full px-2.5 py-1.5 rounded-lg text-xs border"
                  style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                >
                  {PROJECT_JOURNAL_ENTRY_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                  Duration (min, opt)
                </label>
                <input
                  type="number"
                  min={0}
                  value={durationMinutes}
                  onChange={(e) => setDurationMinutes(e.target.value)}
                  placeholder="e.g. 45"
                  className="w-full px-2.5 py-1.5 rounded-lg text-xs border"
                  style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                Title
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Fixed SPI clock phase mismatch on rev-B PCB"
                className="w-full px-3 py-1.5 rounded-lg text-sm border"
                style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                Notes & Observations (Markdown)
              </label>
              <MarkdownDescriptionEditor
                value={contentMarkdown}
                onChange={setContentMarkdown}
                minRows={6}
                placeholder="Record exact steps, observations, waveforms, code refs, hypotheses, and findings..."
              />
            </div>

            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => setShowPrompts((v) => !v)}
                className="text-xs font-semibold underline"
                style={{ color: 'var(--pr-accent)' }}
              >
                {showPrompts ? 'Hide Optional Reflection Prompts' : 'Show Optional Structured Prompts (Plan / Result / Next Step)'}
              </button>
            </div>

            {showPrompts && (
              <div
                className="grid grid-cols-1 md:grid-cols-2 gap-3 p-3 rounded-lg border"
                style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}
              >
                {PROJECT_JOURNAL_PROMPT_LABELS.map((q) => (
                  <div key={q.key}>
                    <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--pr-heading)' }}>
                      {q.question}
                    </label>
                    <textarea
                      rows={2}
                      value={prompts[q.key] || ''}
                      onChange={(e) => setPrompts((prev) => ({ ...prev, [q.key]: e.target.value }))}
                      className="w-full px-2.5 py-1.5 rounded-md text-xs border"
                      style={{
                        backgroundColor: 'var(--pr-input-bg)',
                        borderColor: 'var(--pr-border)',
                        color: 'var(--pr-text-primary)',
                      }}
                    />
                  </div>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                  Tags (comma separated)
                </label>
                <input
                  type="text"
                  value={tagsText}
                  onChange={(e) => setTagsText(e.target.value)}
                  placeholder="debugging, spi, baseline"
                  className="w-full px-2.5 py-1.5 rounded-lg text-xs border"
                  style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                  Link Milestones
                </label>
                <select
                  multiple
                  value={linkedMilestoneIds}
                  onChange={(e) =>
                    setLinkedMilestoneIds(Array.from(e.target.selectedOptions).map((opt) => opt.value))
                  }
                  className="w-full px-2 py-1 rounded-lg text-xs border h-16"
                  style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                >
                  {project.milestones.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.title}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                  Attach Project Files
                </label>
                <select
                  multiple
                  value={attachmentFileIds}
                  onChange={(e) =>
                    setAttachmentFileIds(Array.from(e.target.selectedOptions).map((opt) => opt.value))
                  }
                  className="w-full px-2 py-1 rounded-lg text-xs border h-16"
                  style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                >
                  {projectFiles.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.relativePath || f.displayName}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t" style={{ borderColor: 'var(--pr-divider)' }}>
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="px-3 py-1.5 rounded-lg text-xs border"
                style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveEditor()}
                className="px-4 py-1.5 rounded-lg text-xs font-semibold disabled:opacity-40"
                style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
              >
                {saving ? 'Saving...' : editingId ? 'Update Entry' : 'Save Entry'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
