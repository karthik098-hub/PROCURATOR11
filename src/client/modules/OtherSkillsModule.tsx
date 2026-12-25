import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, BookOpen, ExternalLink, MoreVertical, Pencil, Play, Plus, Sparkles, Tag, Trash2, X } from 'lucide-react';
import { formatDurationSeconds, isSafeHttpUrl } from '../../shared/domainLogic';
import type { BookStatus, CategoryRecord, LearningItem, StudySessionRecord } from '../../shared/types';
import { api } from '../api';
import { CategoryDeleteModal } from '../components/CategoryDeleteModal';
import { CategoryManagerModal } from '../components/CategoryManagerModal';
import { ManagedFileManager } from '../components/ManagedFileManager';
import { StudyMaterialCategoriesBar } from '../components/StudyMaterialCategoriesBar';
import { useProcurator } from '../context/ProcuratorContext';

const BOOK_STATUSES: BookStatus[] = ['Yet to Start', 'Reading', 'On Hold', 'Completed'];

export const OtherSkillsModule: React.FC = () => {
  const {
    activeEntityId,
    getCategoriesForScope,
    refreshCategories,
    dataRevision,
    bumpDataRevision,
    refreshActiveSession,
    confirmDeletion,
    confirmUnsavedChanges,
    toast,
  } = useProcurator();

  const [items, setItems] = useState<LearningItem[]>([]);
  const [sessions, setSessions] = useState<StudySessionRecord[]>([]);
  const [activeCategory, setActiveCategory] = useState<string>('');
  const [selectedId, setSelectedId] = useState<string | null>(activeEntityId);
  const [detailTab, setDetailTab] = useState<string>('roadmap');
  const [selectedFileCategory, setSelectedFileCategory] = useState<string>('Notes');

  // Category management & context menu
  const [manageCatsOpen, setManageCatsOpen] = useState(false);
  const [deleteCatTarget, setDeleteCatTarget] = useState<CategoryRecord | null>(null);
  const [catMenu, setCatMenu] = useState<{ cat: CategoryRecord; x: number; y: number } | null>(null);
  const [newCatOpen, setNewCatOpen] = useState(false);
  const [newCatName, setNewCatName] = useState('');

  // Create learning item modal
  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [authorOrProvider, setAuthorOrProvider] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [totalPages, setTotalPages] = useState('');
  const [showInPersonal, setShowInPersonal] = useState(true);

  // Roadmap add input
  const [newMilestone, setNewMilestone] = useState('');

  const loadData = useCallback(async () => {
    try {
      const [learning, sess] = await Promise.all([
        api.get<LearningItem[]>('/api/learning-items'),
        api.get<StudySessionRecord[]>('/api/study-sessions'),
      ]);
      setItems(learning);
      setSessions(sess);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to load skills & books', 'error');
    }
  }, [toast]);

  useEffect(() => {
    void loadData();
  }, [loadData, dataRevision]);

  useEffect(() => {
    if (activeEntityId) setSelectedId(activeEntityId);
  }, [activeEntityId]);

  useEffect(() => {
    if (!catMenu) return;
    const close = () => setCatMenu(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [catMenu]);

  const skillCategories = useMemo(
    () => getCategoriesForScope('other-skills', { includeArchived: false, includeUncategorized: true }),
    [getCategoriesForScope]
  );

  useEffect(() => {
    if (skillCategories.length === 0) return;
    if (!activeCategory || !skillCategories.some((c) => c.name === activeCategory)) {
      setActiveCategory(skillCategories[0].name);
    }
  }, [skillCategories, activeCategory]);

  const activeCategoryRecord = useMemo(
    () => skillCategories.find((c) => c.name === activeCategory) || null,
    [skillCategories, activeCategory]
  );

  const isBooksCategory = useCallback(
    (catRecord: CategoryRecord | null, catNameStr: string) =>
      catRecord?.internalKey === 'books' || catNameStr.trim().toLowerCase() === 'books',
    []
  );

  const activeIsBook = isBooksCategory(activeCategoryRecord, activeCategory);

  const selectedItem = useMemo(
    () => items.find((i) => i.id === selectedId) || null,
    [items, selectedId]
  );

  const filteredItems = useMemo(
    () =>
      items.filter((i) =>
        activeIsBook ? i.type === 'book' || i.category === activeCategory : i.category === activeCategory
      ),
    [items, activeCategory, activeIsBook]
  );

  const updateItem = async (patch: Partial<LearningItem>) => {
    if (!selectedItem) return;
    try {
      const updated = await api.put<LearningItem>(`/api/learning-items/${selectedItem.id}`, patch);
      setItems((prev) => prev.map((i) => (i.id === updated.id ? updated : i)));
      bumpDataRevision();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Update failed', 'error');
    }
  };

  const handleCreateItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    const isBook = activeIsBook;
    try {
      const created = await api.post<LearningItem>('/api/learning-items', {
        type: isBook ? 'book' : 'skill',
        category: activeCategory || 'Uncategorized',
        title: title.trim(),
        authorOrProvider: authorOrProvider.trim(),
        sourceUrl: sourceUrl.trim(),
        totalPages: isBook && totalPages ? Number(totalPages) : null,
        showInPersonalLearning: showInPersonal,
      });
      setItems((prev) => [created, ...prev]);
      setCreateOpen(false);
      setTitle('');
      setAuthorOrProvider('');
      setSourceUrl('');
      setTotalPages('');
      setSelectedId(created.id);
      setDetailTab(isBook ? 'notes' : 'roadmap');
      bumpDataRevision();
      toast(isBook ? 'Book added' : 'Skill added', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Creation failed', 'error');
    }
  };

  const startLearningSession = async (item: LearningItem) => {
    try {
      await api.post('/api/sessions/start', {
        title: item.title,
        subtitle: item.currentTopicOrChapter || item.category,
        category: item.type === 'book' ? 'Book' : 'Skill',
        trackedWorkKind: 'study',
        learningItemId: item.id,
      });
      await refreshActiveSession();
      toast(`Started session for ${item.title}`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Another session is active', 'warning');
    }
  };

  const closeCreateSafely = async () => {
    const isDirty = Boolean(title.trim() || authorOrProvider.trim() || sourceUrl.trim() || totalPages.trim());
    if (isDirty) {
      const choice = await confirmUnsavedChanges({
        title: `Discard New ${activeIsBook ? 'Book' : 'Skill'}?`,
        message: 'You have unsaved details in this creation form.',
        saveLabel: 'Create',
      });
      if (choice === 'cancel') return;
      if (choice === 'save') {
        await handleCreateItem({ preventDefault: () => {} } as React.FormEvent);
        return;
      }
    }
    setCreateOpen(false);
  };

  // --- WORKSPACE DETAIL VIEW ---
  if (selectedItem) {
    const isBook = selectedItem.type === 'book';
    const itemSessions = sessions.filter((s) => s.learningItemId === selectedItem.id);
    const totalSec = itemSessions.reduce((acc, s) => acc + s.durationSec, 0);
    const bookPct =
      isBook && selectedItem.totalPages && selectedItem.totalPages > 0
        ? Math.min(100, Math.round((selectedItem.currentPage / selectedItem.totalPages) * 100))
        : 0;
    const skillAvg =
      !isBook && selectedItem.roadmap.length > 0
        ? Math.round(
            selectedItem.roadmap.reduce((acc, r) => acc + r.progress, 0) / selectedItem.roadmap.length
          )
        : 0;

    return (
      <div className="p-5 max-w-5xl mx-auto space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button onClick={() => setSelectedId(null)} className="pr-btn text-xs">
              <ArrowLeft size={14} /> Back
            </button>
            <div>
              <h1 className="text-base font-semibold" style={{ color: 'var(--pr-heading)' }}>
                {selectedItem.title}
              </h1>
              <div className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                {selectedItem.category}
                {selectedItem.authorOrProvider ? ` · ${selectedItem.authorOrProvider}` : ''}
                {` · Logged: ${formatDurationSeconds(totalSec)}`}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <label className="flex items-center gap-1.5 text-xs pr-panel px-2.5 py-1.5">
              <input
                type="checkbox"
                checked={selectedItem.showInPersonalLearning}
                onChange={(e) => updateItem({ showInPersonalLearning: e.target.checked })}
              />
              Show on Home
            </label>
            <button onClick={() => startLearningSession(selectedItem)} className="pr-btn pr-btn-primary text-xs">
              <Play size={13} /> {isBook ? 'Start Reading' : 'Start Practice'}
            </button>
            <button
              onClick={async () => {
                const mode = await confirmDeletion({
                  title: `Move "${selectedItem.title}" to Recycle Bin?`,
                  items: [
                    {
                      name: selectedItem.title,
                      kind: `${isBook ? 'Book' : 'Skill'} (${selectedItem.category} · ${itemSessions.length} session(s))`,
                    },
                  ],
                  consequences: [
                    'Removes this item from Home Personal Learning and Study Hub (Others).',
                    'Attached book/skill files stay associated while in Recycle Bin.',
                  ],
                  reversibleNote: 'Restorable from Settings -> Recycle Bin.',
                  allowSoftDelete: true,
                  allowPermanentDelete: false,
                });
                if (mode === 'cancel') return;
                await api.del(`/api/learning-items/${selectedItem.id}`);
                setSelectedId(null);
                await loadData();
                bumpDataRevision();
                toast('Moved to Recycle Bin', 'info');
              }}
              className="pr-btn p-1.5"
              style={{ color: 'var(--pr-error)' }}
              title="Move to Recycle Bin"
            >
              <Trash2 size={14} />
            </button>
          </div>
        </div>

        {/* Book Progress Header vs Skill Progress Header */}
        {isBook ? (
          <div className="pr-panel p-4 grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
            <div>
              <label className="block text-[11px] mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                Reading Status
              </label>
              <select
                value={selectedItem.status}
                onChange={(e) => updateItem({ status: e.target.value as BookStatus })}
                className="pr-input w-full text-xs"
              >
                {BOOK_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                Current Page
              </label>
              <input
                type="number"
                min={0}
                max={selectedItem.totalPages ?? undefined}
                defaultValue={selectedItem.currentPage}
                onBlur={(e) => updateItem({ currentPage: Math.max(0, Number(e.target.value) || 0) })}
                className="pr-input w-full text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                Total Pages
              </label>
              <input
                type="number"
                min={1}
                defaultValue={selectedItem.totalPages ?? ''}
                onBlur={(e) => updateItem({ totalPages: e.target.value ? Number(e.target.value) : null })}
                className="pr-input w-full text-xs font-mono"
              />
            </div>
            <div>
              <div className="flex justify-between text-xs mb-1">
                <span style={{ color: 'var(--pr-text-secondary)' }}>Completion</span>
                <span className="font-mono font-semibold">{bookPct}%</span>
              </div>
              <div className="h-2 rounded overflow-hidden" style={{ backgroundColor: 'var(--pr-progress-track)' }}>
                <div className="h-full" style={{ width: `${bookPct}%`, backgroundColor: 'var(--pr-progress-fill)' }} />
              </div>
            </div>
          </div>
        ) : (
          <div className="pr-panel p-4 flex items-center justify-between gap-4">
            <div className="flex-1">
              <div className="flex justify-between text-xs mb-1.5">
                <span style={{ color: 'var(--pr-text-secondary)' }}>
                  Manual Roadmap Progress ({selectedItem.roadmap.length} milestones)
                </span>
                <span className="font-mono font-semibold">{skillAvg}%</span>
              </div>
              <div className="h-2 rounded overflow-hidden" style={{ backgroundColor: 'var(--pr-progress-track)' }}>
                <div className="h-full" style={{ width: `${skillAvg}%`, backgroundColor: 'var(--pr-progress-fill)' }} />
              </div>
            </div>
            {selectedItem.sourceUrl && isSafeHttpUrl(selectedItem.sourceUrl) && (
              <a
                href={selectedItem.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="pr-btn text-xs shrink-0"
              >
                <ExternalLink size={12} /> Open Source
              </a>
            )}
          </div>
        )}

        {/* Workspace Section Tabs */}
        <div className="flex flex-wrap gap-1 border-b pb-2" style={{ borderColor: 'var(--pr-border)' }}>
          {(isBook
            ? [
                ['notes', 'Summary & Takeaways'],
                ['log', `Reading Log (${itemSessions.length})`],
                ['files', 'Book Files'],
              ]
            : [
                ['roadmap', 'Roadmap'],
                ['notes', 'Notes & Resources'],
                ['log', `Practice Log (${itemSessions.length})`],
                ['files', 'Files'],
              ]
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setDetailTab(id)}
              className="px-3 py-1.5 rounded text-xs font-medium"
              style={{
                backgroundColor: detailTab === id ? 'var(--pr-button-bg)' : 'transparent',
                color: detailTab === id ? 'var(--pr-heading)' : 'var(--pr-text-secondary)',
              }}
            >
              {label}
            </button>
          ))}
        </div>

        {detailTab === 'roadmap' && !isBook && (
          <div className="space-y-3">
            <div className="flex gap-2">
              <input
                value={newMilestone}
                onChange={(e) => setNewMilestone(e.target.value)}
                placeholder="Add skill topic / milestone..."
                className="pr-input text-xs flex-1"
              />
              <button
                onClick={() => {
                  if (!newMilestone.trim()) return;
                  updateItem({
                    roadmap: [
                      ...selectedItem.roadmap,
                      { id: crypto.randomUUID(), title: newMilestone.trim(), progress: 0, completed: false },
                    ],
                  });
                  setNewMilestone('');
                }}
                className="pr-btn pr-btn-primary text-xs"
              >
                <Plus size={13} /> Add Milestone
              </button>
            </div>
            {selectedItem.roadmap.length === 0 ? (
              <div className="pr-panel p-6 text-center text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                No roadmap milestones added yet.
              </div>
            ) : (
              <div className="space-y-2">
                {selectedItem.roadmap.map((step) => (
                  <div key={step.id} className="pr-panel p-3 flex flex-wrap items-center gap-3">
                    <span className="text-xs font-medium flex-1" style={{ color: 'var(--pr-heading)' }}>
                      {step.title}
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={step.progress}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        updateItem({
                          roadmap: selectedItem.roadmap.map((r) =>
                            r.id === step.id ? { ...r, progress: val, completed: val === 100 } : r
                          ),
                        });
                      }}
                      className="w-36 accent-[var(--pr-accent)]"
                    />
                    <span className="text-xs font-mono w-10 text-right">{step.progress}%</span>
                    <button
                      onClick={() =>
                        updateItem({ roadmap: selectedItem.roadmap.filter((r) => r.id !== step.id) })
                      }
                      style={{ color: 'var(--pr-error)' }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {detailTab === 'notes' && (
          <div className="pr-panel p-4 space-y-3">
            <div>
              <label className="block text-xs font-medium mb-1" style={{ color: 'var(--pr-heading)' }}>
                Current Chapter / Topic Focus
              </label>
              <input
                defaultValue={selectedItem.currentTopicOrChapter}
                onBlur={(e) => {
                  if (e.target.value !== selectedItem.currentTopicOrChapter) {
                    updateItem({ currentTopicOrChapter: e.target.value });
                  }
                }}
                className="pr-input w-full text-xs"
                placeholder="e.g. Chapter 4: Concurrency Patterns"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1" style={{ color: 'var(--pr-heading)' }}>
                {isBook ? 'Book Summary, Quotes & Key Takeaways' : 'Skill Notes & References'}
              </label>
              <textarea
                rows={10}
                defaultValue={selectedItem.notes}
                onBlur={(e) => {
                  if (e.target.value !== selectedItem.notes) {
                    updateItem({ notes: e.target.value });
                  }
                }}
                className="pr-input w-full text-xs"
                placeholder="Write notes, key lessons, exercises, or links..."
              />
            </div>
          </div>
        )}

        {detailTab === 'log' && (
          <div className="pr-panel overflow-hidden">
            {itemSessions.length === 0 ? (
              <div className="p-8 text-center text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                No sessions logged yet. Click "{isBook ? 'Start Reading' : 'Start Practice'}" above to track time.
              </div>
            ) : (
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b text-left" style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}>
                    <th className="p-3">Date</th>
                    <th className="p-3">Topic / Chapter</th>
                    <th className="p-3">Duration</th>
                    <th className="p-3">Summary</th>
                  </tr>
                </thead>
                <tbody>
                  {itemSessions.map((s) => (
                    <tr key={s.id} className="border-b last:border-b-0" style={{ borderColor: 'var(--pr-border)' }}>
                      <td className="p-3 font-mono">{s.date}</td>
                      <td className="p-3">{s.topicName || '—'}</td>
                      <td className="p-3 font-mono">{formatDurationSeconds(s.durationSec)}</td>
                      <td className="p-3" style={{ color: 'var(--pr-text-secondary)' }}>
                        {s.summary || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {detailTab === 'files' && (
          <div className="space-y-3">
            <StudyMaterialCategoriesBar
              ownerType="learning_item"
              ownerId={selectedItem.id}
              templateHint="learning"
              selectedCategory={selectedFileCategory}
              onSelectCategory={(catName) => setSelectedFileCategory(catName)}
            />
            <ManagedFileManager
              ownerType="learning_item"
              ownerId={selectedItem.id}
              category={selectedFileCategory}
            />
          </div>
        )}
      </div>
    );
  }

  // --- MAIN OTHER SKILLS & BOOKS VIEW ---
  return (
    <div className="flex h-full min-h-[calc(100vh-100px)]">
      <aside
        className="w-64 shrink-0 border-r p-3 space-y-1"
        style={{ backgroundColor: 'var(--pr-sidebar-bg)', borderColor: 'var(--pr-border)' }}
      >
        <div className="px-2 py-1 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--pr-text-secondary)' }}>
          <span>Categories</span>
          <button
            onClick={() => setManageCatsOpen(true)}
            className="text-[10px] hover:underline capitalize"
            style={{ color: 'var(--pr-link)' }}
          >
            Manage
          </button>
        </div>
        {skillCategories.map((cat) => {
          const active = activeCategory === cat.name;
          const catIsBooks = isBooksCategory(cat, cat.name);
          const count = items.filter((i) =>
            catIsBooks ? i.type === 'book' || i.category === cat.name : i.category === cat.name
          ).length;
          return (
            <div
              key={cat.id}
              onContextMenu={(e) => {
                e.preventDefault();
                setCatMenu({
                  cat,
                  x: Math.min(window.innerWidth - 190, Math.max(8, e.clientX)),
                  y: Math.min(window.innerHeight - 190, Math.max(8, e.clientY)),
                });
              }}
              className="group flex items-center gap-1 rounded px-1.5"
              style={{
                backgroundColor: active ? 'var(--pr-button-bg)' : 'transparent',
              }}
            >
              <button
                onClick={() => setActiveCategory(cat.name)}
                className="flex-1 text-left px-1.5 py-2 text-xs flex items-center justify-between min-w-0"
                style={{
                  color: active ? 'var(--pr-heading)' : 'var(--pr-text-secondary)',
                  fontWeight: active ? 600 : 400,
                }}
              >
                <span className="truncate">{cat.name}</span>
                <span className="text-[10px] font-mono opacity-70 ml-1">{count}</span>
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  setCatMenu({
                    cat,
                    x: Math.min(window.innerWidth - 190, Math.max(8, rect.right - 180)),
                    y: Math.min(window.innerHeight - 190, Math.max(8, rect.bottom + 4)),
                  });
                }}
                className="p-1 opacity-60 group-hover:opacity-100 rounded"
                aria-label={`Category options for ${cat.name}`}
              >
                <MoreVertical size={12} />
              </button>
            </div>
          );
        })}
        <button
          onClick={() => setNewCatOpen(true)}
          className="pr-btn text-xs w-full mt-2 justify-start"
        >
          <Plus size={13} /> Add Category
        </button>
        <button
          onClick={() => setManageCatsOpen(true)}
          className="pr-btn text-xs w-full justify-start"
        >
          <Tag size={13} /> Manage Categories
        </button>
      </aside>

      <main className="flex-1 p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-lg font-semibold" style={{ color: 'var(--pr-heading)' }}>
              {activeCategory || 'Other Skills'}
            </h1>
            <p className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
              Synced with Study Hub (Others) and Home Personal Learning.
            </p>
          </div>
          <button onClick={() => setCreateOpen(true)} className="pr-btn pr-btn-primary text-xs">
            <Plus size={14} /> Add {activeIsBook ? 'Book' : 'Skill'}
          </button>
        </div>

        {filteredItems.length === 0 ? (
          <div className="pr-panel p-10 text-center">
            {activeIsBook ? (
              <BookOpen size={26} className="mx-auto mb-2 opacity-60" />
            ) : (
              <Sparkles size={26} className="mx-auto mb-2 opacity-60" />
            )}
            <div className="text-sm font-medium" style={{ color: 'var(--pr-heading)' }}>
              No items in {activeCategory}
            </div>
            <p className="text-xs mt-1 mb-4" style={{ color: 'var(--pr-text-secondary)' }}>
              Add a {activeIsBook ? 'book to track chapters, pages, and takeaways' : 'skill with a custom manual roadmap and practice log'}.
            </p>
            <button onClick={() => setCreateOpen(true)} className="pr-btn pr-btn-primary text-xs">
              <Plus size={14} /> Add {activeIsBook ? 'Book' : 'Skill'}
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredItems.map((item) => {
              const pct =
                item.type === 'book'
                  ? item.totalPages
                    ? Math.round((item.currentPage / item.totalPages) * 100)
                    : 0
                  : item.roadmap.length > 0
                  ? Math.round(item.roadmap.reduce((a, r) => a + r.progress, 0) / item.roadmap.length)
                  : 0;
              return (
                <button
                  key={item.id}
                  onClick={() => {
                    setSelectedId(item.id);
                    setDetailTab(item.type === 'book' ? 'notes' : 'roadmap');
                  }}
                  className="pr-panel p-4 text-left hover:border-[var(--pr-accent)] flex flex-col justify-between gap-3"
                >
                  <div>
                    <div className="font-semibold text-sm" style={{ color: 'var(--pr-heading)' }}>
                      {item.title}
                    </div>
                    <div className="text-[11px] mt-0.5" style={{ color: 'var(--pr-text-secondary)' }}>
                      {item.authorOrProvider || item.category}
                    </div>
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                      <span>
                        {item.type === 'book'
                          ? `${item.status} (${item.currentPage}${item.totalPages ? `/${item.totalPages}p` : 'p'})`
                          : `${item.roadmap.length} roadmap milestones`}
                      </span>
                      <span className="font-mono">{pct}%</span>
                    </div>
                    <div className="h-1.5 rounded overflow-hidden" style={{ backgroundColor: 'var(--pr-progress-track)' }}>
                      <div className="h-full" style={{ width: `${pct}%`, backgroundColor: 'var(--pr-progress-fill)' }} />
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </main>

      {catMenu && (
        <div
          className="fixed z-[75] w-44 pr-panel-elevated py-1 text-xs shadow-lg"
          style={{ left: catMenu.x, top: catMenu.y, backgroundColor: 'var(--pr-dropdown-bg)' }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            onClick={() => {
              setCatMenu(null);
              setManageCatsOpen(true);
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:opacity-80"
          >
            <Pencil size={12} /> Rename / Edit...
          </button>
          <button
            onClick={() => {
              const target = catMenu.cat;
              setCatMenu(null);
              setDeleteCatTarget(target);
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:opacity-80"
            style={{ color: 'var(--pr-error)' }}
          >
            <Trash2 size={12} /> Delete...
          </button>
        </div>
      )}

      {createOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) void closeCreateSafely();
          }}
        >
          <div className="pr-panel w-full max-w-md p-5" style={{ backgroundColor: 'var(--pr-modal-bg)' }}>
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                Add {activeIsBook ? 'Book' : 'Skill'} ({activeCategory})
              </h2>
              <button onClick={() => void closeCreateSafely()} className="pr-btn p-1">
                <X size={15} />
              </button>
            </div>
            <form onSubmit={handleCreateItem} className="space-y-3">
              <input
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={activeIsBook ? 'Book title *' : 'Skill name *'}
                className="pr-input w-full text-xs"
              />
              <input
                value={authorOrProvider}
                onChange={(e) => setAuthorOrProvider(e.target.value)}
                placeholder={activeIsBook ? 'Author' : 'Platform / Mentor / Source'}
                className="pr-input w-full text-xs"
              />
              <input
                value={sourceUrl}
                onChange={(e) => setSourceUrl(e.target.value)}
                placeholder="Reference URL (optional)"
                className="pr-input w-full text-xs"
              />
              {activeIsBook && (
                <input
                  type="number"
                  min={1}
                  value={totalPages}
                  onChange={(e) => setTotalPages(e.target.value)}
                  placeholder="Total pages (optional)"
                  className="pr-input w-full text-xs"
                />
              )}
              <label className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={showInPersonal}
                  onChange={(e) => setShowInPersonal(e.target.checked)}
                />
                Display in Home Personal Learning widget
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => void closeCreateSafely()} className="pr-btn text-xs">
                  Cancel
                </button>
                <button type="submit" className="pr-btn pr-btn-primary text-xs">
                  Create
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {newCatOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ backgroundColor: 'var(--pr-overlay-bg)' }}>
          <div className="pr-panel w-full max-w-sm p-5" style={{ backgroundColor: 'var(--pr-modal-bg)' }}>
            <h2 className="text-sm font-semibold mb-3" style={{ color: 'var(--pr-heading)' }}>
              Add Skill Category
            </h2>
            <input
              value={newCatName}
              onChange={(e) => setNewCatName(e.target.value)}
              placeholder="Category name"
              className="pr-input w-full text-xs mb-3"
            />
            <div className="flex justify-end gap-2">
              <button onClick={() => setNewCatOpen(false)} className="pr-btn text-xs">
                Cancel
              </button>
              <button
                onClick={async () => {
                  if (!newCatName.trim()) return;
                  try {
                    const created = await api.post<CategoryRecord>('/api/categories', {
                      scope: 'other-skills',
                      name: newCatName.trim(),
                    });
                    setActiveCategory(created.name);
                    setNewCatName('');
                    setNewCatOpen(false);
                    await refreshCategories();
                    bumpDataRevision();
                    toast(`Created category "${created.name}"`, 'success');
                  } catch (err) {
                    toast(err instanceof Error ? err.message : 'Failed to create category', 'error');
                  }
                }}
                className="pr-btn pr-btn-primary text-xs"
              >
                Add
              </button>
            </div>
          </div>
        </div>
      )}

      <CategoryManagerModal
        open={manageCatsOpen}
        initialScope="other-skills"
        lockScope
        onClose={() => setManageCatsOpen(false)}
        onChanged={() => void loadData()}
      />

      <CategoryDeleteModal
        category={deleteCatTarget}
        onClose={() => setDeleteCatTarget(null)}
        onCompleted={() => void loadData()}
      />
    </div>
  );
};
