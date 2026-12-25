import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BookOpen,
  Check,
  Compass,
  Folder,
  FolderInput,
  FolderOpen,
  GraduationCap,
  Info,
  Layers,
  Library,
  MoreVertical,
  Pencil,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AcademicSubject,
  AcademicUnit,
  LearningItem,
  LearningType,
  StudyGroup,
  StudyRestoreDefaultsPreview,
  StudySection,
  StudySectionStats,
  StudySectionTemplate,
} from '../../shared/types';
import { api } from '../api';
import { EntityLinksBar } from '../components/EntityLinksBar';
import { BlocLinkPickerWidget } from '../components/bloc/BlocLinkPickerWidget';
import { ManagedFileManager } from '../components/ManagedFileManager';
import { StudyMaterialCategoriesBar } from '../components/StudyMaterialCategoriesBar';
import { useProcurator } from '../context/ProcuratorContext';

interface SubjectWithUnits extends AcademicSubject {
  units: AcademicUnit[];
}

interface SectionImpactResponse {
  section: StudySection;
  stats: StudySectionStats;
  compatibleTargets: Array<{ id: string; name: string; templateType: string; internalKey: string | null }>;
}

interface GroupImpactResponse {
  group: StudyGroup;
  subjectCount: number;
  learningItemCount: number;
  targetGroups: Array<{ id: string; name: string }>;
}

const SECTION_ICONS: Array<{ id: string; label: string }> = [
  { id: 'graduation-cap', label: 'Academic' },
  { id: 'layers', label: 'Layers / Exam' },
  { id: 'book-open', label: 'Learning' },
  { id: 'folder', label: 'Files' },
  { id: 'compass', label: 'Roadmap' },
  { id: 'library', label: 'Library' },
  { id: 'sparkles', label: 'Custom' },
];

const ACCENT_SWATCHES = ['', '#3b82f6', '#8b5cf6', '#10b981', '#f59e0b', '#ec4899', '#06b6d4', '#ef4444'];

const TEMPLATE_OPTIONS: Array<{ value: StudySectionTemplate; label: string; desc: string }> = [
  { value: 'blank', label: 'Blank Workspace', desc: 'Empty section with zero starter items; add groups or subjects yourself' },
  { value: 'semester', label: 'Term / Semester', desc: 'Group subjects into terms or semesters with unit mastery tracking' },
  { value: 'exam', label: 'Exam / Track Prep', desc: 'Subject cards -> topics & subtopics -> file categories per topic' },
  { value: 'learning', label: 'Courses / Skills / Books', desc: 'Organize learning items synced with Personal Learning & Other Skills' },
  { value: 'files', label: 'Direct Files Hub', desc: 'Opens straight into custom material categories and Windows-style Explorer' },
];

function renderSectionIcon(icon: string, accentColor?: string) {
  const style = { color: accentColor || 'var(--pr-accent)' };
  const cls = 'w-7 h-7';
  switch (icon) {
    case 'graduation-cap':
      return <GraduationCap className={cls} style={style} />;
    case 'book-open':
      return <BookOpen className={cls} style={style} />;
    case 'folder':
    case 'folder-open':
      return <FolderOpen className={cls} style={style} />;
    case 'compass':
      return <Compass className={cls} style={style} />;
    case 'library':
      return <Library className={cls} style={style} />;
    case 'sparkles':
      return <Sparkles className={cls} style={style} />;
    case 'layers':
    default:
      return <Layers className={cls} style={style} />;
  }
}

function formatBytes(bytes = 0): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function getDefaultGroupForLearningItem(item: LearningItem): string | null {
  if (item.groupId) return item.groupId;
  if (item.type === 'course') return 'others-group-course';
  if (item.type === 'skill') return 'others-group-skill';
  if (item.type === 'book') return 'others-group-book';
  return null;
}

function getSubjectOwnerType(subj: AcademicSubject): string {
  if (subj.scope === 'gate') return 'gate_subject';
  if (subj.scope === 'semester') return 'semester_subject';
  return 'study_subject';
}

function getUnitOwnerType(subj: AcademicSubject): string {
  return subj.scope === 'gate' ? 'gate_topic' : 'study_unit';
}

function resolveSectionByParam(param: string | undefined | null, list: StudySection[]): StudySection | null {
  if (!param || param === 'root') return null;
  const direct = list.find((s) => s.id === param);
  if (direct) return direct;
  if (param === 'semester' || param === 'gate' || param === 'others') {
    return list.find((s) => s.internalKey === param) || null;
  }
  return null;
}

export const StudyHubModule: React.FC = () => {
  const {
    studySections: contextSections,
    refreshStudySections,
    currentLocation,
    navHistory,
    navigate,
    goBack,
    goForward,
    updateCurrentLocation,
    dataRevision,
    bumpDataRevision,
    confirmDeletion,
    confirmUnsavedChanges,
    toast,
  } = useProcurator();

  const [sections, setSections] = useState<StudySection[]>(contextSections);
  const [groups, setGroups] = useState<StudyGroup[]>([]);
  const [subjects, setSubjects] = useState<SubjectWithUnits[]>([]);
  const [learningItems, setLearningItems] = useState<LearningItem[]>([]);
  const [dataLoaded, setDataLoaded] = useState(false);

  // View toggles
  const [showArchivedSections, setShowArchivedSections] = useState(false);
  const [showArchivedGroups, setShowArchivedGroups] = useState(false);

  // Active drill-down selection
  const [sectionParam, setSectionParam] = useState<string>(currentLocation.params?.section || 'root');
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(currentLocation.params?.groupId || null);
  const [selectedSubjectId, setSelectedSubjectId] = useState<string | null>(currentLocation.params?.subjectId || null);
  const [selectedUnitId, setSelectedUnitId] = useState<string | null>(
    currentLocation.params?.topicId || currentLocation.params?.unitId || null
  );
  const [selectedCategory, setSelectedCategory] = useState<string>(currentLocation.params?.category || 'Notes');
  const [selectedLearningId, setSelectedLearningId] = useState<string | null>(currentLocation.params?.learningId || null);
  const [activeFolderId, setActiveFolderId] = useState<string | null>(currentLocation.params?.folderId || null);
  const [activeFolderTrail, setActiveFolderTrail] = useState<Array<{ id: string; name: string }>>([]);
  const [activePreviewFileId, setActivePreviewFileId] = useState<string | null>(currentLocation.params?.previewFileId || null);
  const [activePreviewFileName, setActivePreviewFileName] = useState<string | null>(null);
  const [learningGroupFilter, setLearningGroupFilter] = useState<string>('all');

  // Context Menus
  const [sectionMenu, setSectionMenu] = useState<{ sec: StudySection; x: number; y: number } | null>(null);
  const [groupMenu, setGroupMenu] = useState<{ grp: StudyGroup; x: number; y: number } | null>(null);
  const [subjectMenu, setSubjectMenu] = useState<{ subj: SubjectWithUnits; x: number; y: number } | null>(null);
  const [learningMenu, setLearningMenu] = useState<{ item: LearningItem; x: number; y: number } | null>(null);

  // Section Modals (Add, Edit, Properties, Delete with Impact, Restore Defaults)
  const [sectionModal, setSectionModal] = useState<{
    mode: 'create' | 'edit';
    target?: StudySection;
    name: string;
    description: string;
    icon: string;
    accentColor: string;
    templateType: StudySectionTemplate;
  } | null>(null);
  const [sectionPropsTarget, setSectionPropsTarget] = useState<StudySection | null>(null);
  const [deleteSectionModal, setDeleteSectionModal] = useState<{
    impact: SectionImpactResponse;
    moveChildrenToSectionId: string;
  } | null>(null);
  const [restorePreview, setRestorePreview] = useState<StudyRestoreDefaultsPreview | null>(null);

  // Group Modals (Add, Edit, Properties, Delete with Impact)
  const [groupModal, setGroupModal] = useState<{
    mode: 'create' | 'edit';
    sectionId: string;
    target?: StudyGroup;
    name: string;
    description: string;
  } | null>(null);
  const [groupPropsTarget, setGroupPropsTarget] = useState<StudyGroup | null>(null);
  const [deleteGroupModal, setDeleteGroupModal] = useState<{
    impact: GroupImpactResponse;
    moveSubjectsToGroupId: string;
  } | null>(null);

  // Subject Modals & Inline Edit
  const [subjectModal, setSubjectModal] = useState<{
    mode: 'create' | 'edit';
    sectionId: string;
    groupId: string | null;
    semesterNumber: number | null;
    target?: SubjectWithUnits;
    name: string;
    code: string;
    description: string;
    unitsText: string;
  } | null>(null);
  const [moveSubjectTarget, setMoveSubjectTarget] = useState<{
    subj: SubjectWithUnits;
    targetSectionId: string;
    targetGroupId: string;
  } | null>(null);
  const [renamingSubject, setRenamingSubject] = useState(false);
  const [renameSubjectValue, setRenameSubjectValue] = useState('');

  // Units & Subtopics
  const [newUnitTitle, setNewUnitTitle] = useState('');
  const [subtopicParentId, setSubtopicParentId] = useState<string | null>(null);
  const [subtopicTitle, setSubtopicTitle] = useState('');
  const [editingUnitId, setEditingUnitId] = useState<string | null>(null);
  const [editingUnitTitle, setEditingUnitTitle] = useState('');

  // Learning Items Modals
  const [addOtherOpen, setAddOtherOpen] = useState(false);
  const [otherType, setOtherType] = useState<LearningType>('course');
  const [otherGroupId, setOtherGroupId] = useState<string>('');
  const [otherTitle, setOtherTitle] = useState('');
  const [otherProvider, setOtherProvider] = useState('');
  const [otherTopic, setOtherTopic] = useState('');
  const [otherTotalPages, setOtherTotalPages] = useState('');
  const [moveLearningTarget, setMoveLearningTarget] = useState<{
    item: LearningItem;
    targetGroupId: string;
  } | null>(null);

  const loadData = useCallback(async () => {
    const [secList, grpList, subjList, learnList] = await Promise.all([
      api.get<StudySection[]>('/api/study-hub/sections?includeArchived=true&includeStats=true'),
      api.get<StudyGroup[]>('/api/study-hub/groups?includeArchived=true'),
      api.get<SubjectWithUnits[]>('/api/academics/subjects'),
      api.get<LearningItem[]>('/api/learning-items'),
    ]);
    setSections(secList);
    setGroups(grpList);
    setSubjects(subjList);
    setLearningItems(learnList);
    setDataLoaded(true);
  }, []);

  useEffect(() => {
    loadData().catch(() => {});
  }, [loadData, dataRevision]);

  useEffect(() => {
    if (!sectionMenu && !groupMenu && !subjectMenu && !learningMenu) return;
    const closeAll = () => {
      setSectionMenu(null);
      setGroupMenu(null);
      setSubjectMenu(null);
      setLearningMenu(null);
    };
    window.addEventListener('click', closeAll);
    return () => window.removeEventListener('click', closeAll);
  }, [sectionMenu, groupMenu, subjectMenu, learningMenu]);

  const activeSection = useMemo(
    () => resolveSectionByParam(sectionParam, sections),
    [sectionParam, sections]
  );

  const pushStudyNav = useCallback(
    (next: {
      section: string;
      groupId?: string | null;
      semester?: string | null;
      subjectId?: string | null;
      topicId?: string | null;
      category?: string | null;
      learningId?: string | null;
      folderId?: string | null;
      previewFileId?: string | null;
      label?: string;
      skipTrack?: boolean;
    }) => {
      const params: Record<string, string | null | undefined> = {};
      if (next.section && next.section !== 'root') params.section = next.section;
      if (next.groupId) params.groupId = next.groupId;
      if (next.semester) params.semester = next.semester;
      if (next.subjectId) params.subjectId = next.subjectId;
      if (next.topicId) {
        params.topicId = next.topicId;
        params.unitId = next.topicId;
      }
      if (next.category) params.category = next.category;
      if (next.learningId) params.learningId = next.learningId;
      if (next.folderId) params.folderId = next.folderId;
      if (next.previewFileId) params.previewFileId = next.previewFileId;

      setSectionParam(next.section || 'root');
      setSelectedGroupId(next.groupId ?? null);
      setSelectedSubjectId(next.subjectId ?? null);
      setSelectedUnitId(next.topicId ?? null);
      if (next.category) setSelectedCategory(next.category);
      setSelectedLearningId(next.learningId ?? null);
      setActiveFolderId(next.folderId ?? null);
      if (!next.folderId) setActiveFolderTrail([]);
      setActivePreviewFileId(next.previewFileId ?? null);
      if (!next.previewFileId) setActivePreviewFileName(null);

      navigate('study-hub', {
        entityId:
          next.topicId ||
          next.subjectId ||
          next.learningId ||
          next.groupId ||
          (next.section !== 'root' ? next.section : null),
        params,
        label: next.label || 'Study Hub',
        skipTrack: next.skipTrack,
      });
    },
    [navigate]
  );

  // Match Windows File Explorer: opening or closing a file preview (PDF, book, doc, image)
  // must NOT push separate entries into Back/Forward history so Return/Back goes straight
  // to the previous section or folder instead of reopening the closed book.
  const handlePreviewFileChange = useCallback(
    (file: { id: string; displayName: string } | null) => {
      setActivePreviewFileId(file ? file.id : null);
      setActivePreviewFileName(file ? file.displayName : null);
      if (!file && currentLocation.params?.previewFileId) {
        const nextParams = { ...(currentLocation.params || {}) };
        delete nextParams.previewFileId;
        updateCurrentLocation({ params: nextParams });
      }
    },
    [currentLocation.params, updateCurrentLocation]
  );

  // Keep Explorer Back/Forward/fallback synchronized with global Back/Forward history
  // instead of pushing duplicate folder entries when going back.
  const handleStudyFolderChange = useCallback(
    (
      context: {
        section: string;
        subjectId?: string | null;
        topicId?: string | null;
        learningId?: string | null;
      },
      folderId: string | null,
      trail: Array<{ id: string; name: string }>,
      source: 'navigate' | 'back' | 'forward' | 'fallback' = 'navigate'
    ) => {
      setActiveFolderTrail(trail);
      if (source === 'fallback') {
        setActiveFolderId(null);
        const nextParams = { ...(currentLocation.params || {}) };
        delete nextParams.folderId;
        updateCurrentLocation({ params: nextParams });
        return;
      }

      const matchesEntry = (entry: (typeof navHistory.entries)[number] | undefined) => {
        if (!entry || entry.moduleId !== 'study-hub') return false;
        const p = entry.params || {};
        return (
          (p.section || 'root') === (context.section || 'root') &&
          (p.subjectId || null) === (context.subjectId || null) &&
          (p.topicId || p.unitId || null) === (context.topicId || null) &&
          (p.learningId || null) === (context.learningId || null) &&
          (p.category || 'Notes') === selectedCategory &&
          (p.folderId || null) === (folderId || null)
        );
      };

      if (source === 'back') {
        if (matchesEntry(navHistory.entries[navHistory.index - 1])) {
          goBack();
          return;
        }
        setActiveFolderId(folderId);
        const nextParams = { ...(currentLocation.params || {}) };
        if (folderId) nextParams.folderId = folderId;
        else delete nextParams.folderId;
        updateCurrentLocation({
          params: nextParams,
          label: trail.length > 0 ? trail[trail.length - 1].name : selectedCategory,
        });
        return;
      }

      if (source === 'forward') {
        if (matchesEntry(navHistory.entries[navHistory.index + 1])) {
          goForward();
          return;
        }
        setActiveFolderId(folderId);
        const nextParams = { ...(currentLocation.params || {}) };
        if (folderId) nextParams.folderId = folderId;
        else delete nextParams.folderId;
        updateCurrentLocation({
          params: nextParams,
          label: trail.length > 0 ? trail[trail.length - 1].name : selectedCategory,
        });
        return;
      }

      pushStudyNav({
        section: context.section,
        subjectId: context.subjectId,
        topicId: context.topicId,
        learningId: context.learningId,
        category: selectedCategory,
        folderId,
        label: trail.length > 0 ? trail[trail.length - 1].name : selectedCategory,
      });
    },
    [currentLocation.params, goBack, goForward, navHistory, pushStudyNav, selectedCategory, updateCurrentLocation]
  );

  // Sync local state when Back/Forward/Up/Breadcrumb/Search/Quick Access updates currentLocation
  useEffect(() => {
    if (currentLocation.moduleId !== 'study-hub') return;
    const p = currentLocation.params || {};
    const nextSec = p.section || 'root';
    setSectionParam(nextSec);

    let resolvedGroupId: string | null = p.groupId || null;
    if (!resolvedGroupId && p.semester && dataLoaded) {
      const semNum = Number.parseInt(p.semester, 10);
      if (Number.isFinite(semNum)) {
        const matchGrp = groups.find(
          (g) => (nextSec === 'root' || g.sectionId === nextSec) && g.semesterNumber === semNum
        );
        if (matchGrp) resolvedGroupId = matchGrp.id;
      }
    }
    setSelectedGroupId(resolvedGroupId);
    setSelectedSubjectId(p.subjectId || null);
    setSelectedUnitId(p.topicId || p.unitId || null);
    if (p.category) setSelectedCategory(p.category);
    setSelectedLearningId(p.learningId || null);
    setActiveFolderId(p.folderId || null);
    if (!p.folderId) setActiveFolderTrail((prev) => (prev.length === 0 ? prev : []));
    setActivePreviewFileId(p.previewFileId || null);
    if (!p.previewFileId) setActivePreviewFileName(null);

    // Handle direct Search/Quick Access jump by entityId when params are incomplete
    if (currentLocation.entityId && !p.section && dataLoaded) {
      const matchSec = sections.find((s) => s.id === currentLocation.entityId);
      if (matchSec) {
        setSectionParam(matchSec.id);
        return;
      }
      const matchGrp = groups.find((g) => g.id === currentLocation.entityId);
      if (matchGrp) {
        setSectionParam(matchGrp.sectionId);
        setSelectedGroupId(matchGrp.id);
        return;
      }
      const matchSubj = subjects.find((s) => s.id === currentLocation.entityId);
      if (matchSubj) {
        setSectionParam(matchSubj.sectionId || (matchSubj.scope === 'gate' ? 'sec-gate' : 'sec-semester'));
        setSelectedGroupId(matchSubj.groupId || null);
        setSelectedSubjectId(matchSubj.id);
        return;
      }
      const matchSubjByUnit = subjects.find((s) => s.units.some((u) => u.id === currentLocation.entityId));
      if (matchSubjByUnit) {
        setSectionParam(matchSubjByUnit.sectionId || (matchSubjByUnit.scope === 'gate' ? 'sec-gate' : 'sec-semester'));
        setSelectedGroupId(matchSubjByUnit.groupId || null);
        setSelectedSubjectId(matchSubjByUnit.id);
        setSelectedUnitId(currentLocation.entityId);
        return;
      }
      const matchLearn = learningItems.find((l) => l.id === currentLocation.entityId);
      if (matchLearn) {
        const learnSec = sections.find((s) => s.internalKey === 'others' || s.templateType === 'learning');
        setSectionParam(learnSec?.id || 'sec-others');
        setSelectedLearningId(matchLearn.id);
      }
    }
  }, [
    currentLocation.key,
    currentLocation.moduleId,
    currentLocation.entityId,
    currentLocation.params,
    dataLoaded,
    sections,
    groups,
    subjects,
    learningItems,
  ]);

  const selectedGroup = useMemo(
    () => groups.find((g) => g.id === selectedGroupId) || null,
    [groups, selectedGroupId]
  );
  const selectedSubject = useMemo(
    () => subjects.find((s) => s.id === selectedSubjectId) || null,
    [subjects, selectedSubjectId]
  );
  const selectedUnit = useMemo(
    () => selectedSubject?.units.find((u) => u.id === selectedUnitId) || null,
    [selectedSubject, selectedUnitId]
  );
  const selectedLearning = useMemo(
    () => learningItems.find((l) => l.id === selectedLearningId) || null,
    [learningItems, selectedLearningId]
  );

  // Graceful fallback if navigated to a deleted section/group/subject/topic/learning item (skipTrack prevents counting redirects as visits!)
  useEffect(() => {
    if (!dataLoaded) return;
    if (sectionParam !== 'root' && !activeSection) {
      toast('Section was moved or removed; returned to Study Hub.', 'info');
      pushStudyNav({ section: 'root', label: 'Study Hub', skipTrack: true });
      return;
    }
    if (selectedGroupId && !selectedGroup && !selectedSubjectId && activeSection) {
      toast('Group was removed; returned to section view.', 'info');
      pushStudyNav({ section: activeSection.id, label: activeSection.name, skipTrack: true });
      return;
    }
    if (selectedSubjectId && !selectedSubject && activeSection) {
      toast('Subject was removed; returned to section view.', 'info');
      pushStudyNav({
        section: activeSection.id,
        groupId: selectedGroup?.id || null,
        label: selectedGroup?.name || activeSection.name,
        skipTrack: true,
      });
      return;
    }
    if (selectedUnitId && selectedSubject && !selectedUnit && activeSection) {
      toast('Topic/Unit was removed; returned to subject.', 'info');
      pushStudyNav({
        section: activeSection.id,
        groupId: selectedGroup?.id || selectedSubject.groupId || null,
        subjectId: selectedSubject.id,
        label: selectedSubject.name,
        skipTrack: true,
      });
      return;
    }
    if (selectedLearningId && !selectedLearning && activeSection) {
      toast('Learning item was removed; returned to section.', 'info');
      pushStudyNav({ section: activeSection.id, label: activeSection.name, skipTrack: true });
    }
  }, [
    dataLoaded,
    sectionParam,
    activeSection,
    selectedGroupId,
    selectedGroup,
    selectedSubjectId,
    selectedSubject,
    selectedUnitId,
    selectedUnit,
    selectedLearningId,
    selectedLearning,
    pushStudyNav,
    toast,
  ]);

  // Publish live ID-backed breadcrumbs
  useEffect(() => {
    if (currentLocation.moduleId !== 'study-hub') return;
    const crumbs: Array<{
      id: string;
      label: string;
      moduleId: 'home' | 'study-hub';
      entityId?: string | null;
      params?: Record<string, string | null | undefined>;
    }> = [
      { id: 'home', label: 'Home', moduleId: 'home' },
      { id: 'study-hub', label: 'Study Hub', moduleId: 'study-hub' },
    ];

    if (activeSection) {
      crumbs.push({
        id: `sec-${activeSection.id}`,
        label: activeSection.name,
        moduleId: 'study-hub',
        entityId: activeSection.id,
        params: { section: activeSection.id },
      });

      if (activeSection.templateType === 'files') {
        crumbs.push({
          id: `cat-${selectedCategory}`,
          label: selectedCategory,
          moduleId: 'study-hub',
          entityId: activeSection.id,
          params: { section: activeSection.id, category: selectedCategory },
        });
      } else if (activeSection.templateType === 'learning' && selectedLearning) {
        crumbs.push({
          id: `learn-${selectedLearning.id}`,
          label: selectedLearning.title,
          moduleId: 'study-hub',
          entityId: selectedLearning.id,
          params: { section: activeSection.id, learningId: selectedLearning.id, category: selectedCategory },
        });
        crumbs.push({
          id: `cat-${selectedCategory}`,
          label: selectedCategory,
          moduleId: 'study-hub',
          entityId: selectedLearning.id,
          params: { section: activeSection.id, learningId: selectedLearning.id, category: selectedCategory },
        });
      } else if (selectedSubject) {
        const subjectGroup =
          selectedGroup ||
          groups.find(
            (g) =>
              g.id === selectedSubject.groupId ||
              (!selectedSubject.groupId &&
                g.sectionId === activeSection.id &&
                g.semesterNumber !== null &&
                selectedSubject.semesterNumber === g.semesterNumber)
          ) ||
          null;
        if (subjectGroup) {
          crumbs.push({
            id: `grp-${subjectGroup.id}`,
            label: subjectGroup.name,
            moduleId: 'study-hub',
            entityId: subjectGroup.id,
            params: {
              section: activeSection.id,
              groupId: subjectGroup.id,
              ...(subjectGroup.semesterNumber ? { semester: String(subjectGroup.semesterNumber) } : {}),
            },
          });
        }
        crumbs.push({
          id: `subj-${selectedSubject.id}`,
          label: selectedSubject.name,
          moduleId: 'study-hub',
          entityId: selectedSubject.id,
          params: {
            section: activeSection.id,
            ...(subjectGroup ? { groupId: subjectGroup.id } : {}),
            subjectId: selectedSubject.id,
            category: selectedCategory,
          },
        });
        if (selectedUnit) {
          crumbs.push({
            id: `unit-${selectedUnit.id}`,
            label: selectedUnit.title,
            moduleId: 'study-hub',
            entityId: selectedUnit.id,
            params: {
              section: activeSection.id,
              ...(subjectGroup ? { groupId: subjectGroup.id } : {}),
              subjectId: selectedSubject.id,
              topicId: selectedUnit.id,
              unitId: selectedUnit.id,
              category: selectedCategory,
            },
          });
        }
        crumbs.push({
          id: `cat-${selectedCategory}`,
          label: selectedCategory,
          moduleId: 'study-hub',
          entityId: selectedUnit?.id || selectedSubject.id,
          params: {
            section: activeSection.id,
            ...(subjectGroup ? { groupId: subjectGroup.id } : {}),
            subjectId: selectedSubject.id,
            topicId: selectedUnit?.id,
            unitId: selectedUnit?.id,
            category: selectedCategory,
          },
        });
      } else if (selectedGroup) {
        crumbs.push({
          id: `grp-${selectedGroup.id}`,
          label: selectedGroup.name,
          moduleId: 'study-hub',
          entityId: selectedGroup.id,
          params: {
            section: activeSection.id,
            groupId: selectedGroup.id,
            ...(selectedGroup.semesterNumber ? { semester: String(selectedGroup.semesterNumber) } : {}),
          },
        });
      }
    }

    for (const seg of activeFolderTrail) {
      crumbs.push({
        id: `folder-${seg.id}`,
        label: seg.name,
        moduleId: 'study-hub',
        entityId: selectedUnit?.id || selectedSubject?.id || selectedLearning?.id || activeSection?.id || null,
        params: {
          section: activeSection?.id || 'root',
          subjectId: selectedSubject?.id,
          topicId: selectedUnit?.id,
          learningId: selectedLearning?.id,
          category: selectedCategory,
          folderId: seg.id,
        },
      });
    }

    if (activePreviewFileId && activePreviewFileName) {
      crumbs.push({
        id: `preview-${activePreviewFileId}`,
        label: activePreviewFileName,
        moduleId: 'study-hub',
        entityId: selectedUnit?.id || selectedSubject?.id || selectedLearning?.id || activeSection?.id || null,
        params: {
          section: activeSection?.id || 'root',
          subjectId: selectedSubject?.id,
          topicId: selectedUnit?.id,
          learningId: selectedLearning?.id,
          category: selectedCategory,
          folderId: activeFolderId,
          previewFileId: activePreviewFileId,
        },
      });
    }

    updateCurrentLocation({ breadcrumbs: crumbs });
  }, [
    currentLocation.moduleId,
    activeSection,
    groups,
    selectedGroup,
    selectedSubject,
    selectedUnit,
    selectedLearning,
    selectedCategory,
    activeFolderId,
    activeFolderTrail,
    activePreviewFileId,
    activePreviewFileName,
    updateCurrentLocation,
  ]);

  const visibleSections = useMemo(
    () => (showArchivedSections ? sections : sections.filter((s) => !s.archived)),
    [sections, showArchivedSections]
  );
  const archivedSectionsCount = useMemo(() => sections.filter((s) => s.archived).length, [sections]);

  const activeSectionAllGroups = useMemo(
    () => (activeSection ? groups.filter((g) => g.sectionId === activeSection.id) : []),
    [groups, activeSection]
  );
  const activeSectionVisibleGroups = useMemo(
    () => (showArchivedGroups ? activeSectionAllGroups : activeSectionAllGroups.filter((g) => !g.archived)),
    [activeSectionAllGroups, showArchivedGroups]
  );
  const archivedGroupsCount = useMemo(
    () => activeSectionAllGroups.filter((g) => g.archived).length,
    [activeSectionAllGroups]
  );

  const activeSectionSubjects = useMemo(() => {
    if (!activeSection) return [];
    return subjects.filter((s) => {
      if (s.sectionId) return s.sectionId === activeSection.id;
      if (activeSection.internalKey === 'semester') return s.scope === 'semester';
      if (activeSection.internalKey === 'gate') return s.scope === 'gate';
      return s.scope === activeSection.id;
    });
  }, [subjects, activeSection]);

  const computeMeanProgress = (units: AcademicUnit[]) => {
    const topUnits = units.filter((u) => !u.parentUnitId);
    const pool = topUnits.length > 0 ? topUnits : units;
    if (pool.length === 0) return null;
    return Math.round(pool.reduce((s, u) => s + u.progress, 0) / pool.length);
  };

  // --- SECTION HANDLERS ---
  const handleSaveSectionModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sectionModal || !sectionModal.name.trim()) return;
    try {
      if (sectionModal.mode === 'create') {
        await api.post('/api/study-hub/sections', {
          name: sectionModal.name.trim(),
          description: sectionModal.description.trim(),
          icon: sectionModal.icon,
          accentColor: sectionModal.accentColor,
          templateType: sectionModal.templateType,
        });
        toast(`Created section "${sectionModal.name.trim()}"`, 'success');
      } else if (sectionModal.target) {
        await api.put(`/api/study-hub/sections/${sectionModal.target.id}`, {
          name: sectionModal.name.trim(),
          description: sectionModal.description.trim(),
          icon: sectionModal.icon,
          accentColor: sectionModal.accentColor,
        });
        toast(`Updated section "${sectionModal.name.trim()}"`, 'success');
      }
      setSectionModal(null);
      await Promise.all([loadData(), refreshStudySections()]);
      bumpDataRevision();
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleReorderSection = async (sec: StudySection, delta: -1 | 1) => {
    const activeOnly = sections.filter((s) => !s.archived);
    const idx = activeOnly.findIndex((s) => s.id === sec.id);
    const swap = idx + delta;
    if (idx < 0 || swap < 0 || swap >= activeOnly.length) return;
    const reordered = [...activeOnly];
    const [moved] = reordered.splice(idx, 1);
    reordered.splice(swap, 0, moved);
    const orderedIds = [...reordered.map((s) => s.id), ...sections.filter((s) => s.archived).map((s) => s.id)];
    await api.post('/api/study-hub/sections/reorder', { orderedIds });
    await Promise.all([loadData(), refreshStudySections()]);
    bumpDataRevision();
  };

  const handleToggleArchiveSection = async (sec: StudySection) => {
    await api.put(`/api/study-hub/sections/${sec.id}`, { archived: !sec.archived });
    await Promise.all([loadData(), refreshStudySections()]);
    bumpDataRevision();
    toast(sec.archived ? `Restored "${sec.name}" from archive` : `Archived "${sec.name}"`, 'info');
  };

  const openDeleteSectionDialog = async (sec: StudySection) => {
    try {
      const impact = await api.get<SectionImpactResponse>(`/api/study-hub/sections/${sec.id}/impact`);
      setDeleteSectionModal({ impact, moveChildrenToSectionId: '' });
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleConfirmDeleteSection = async () => {
    if (!deleteSectionModal) return;
    const sec = deleteSectionModal.impact.section;
    try {
      const res = await api.del<{ deleted: true; batchId: string }>(`/api/study-hub/sections/${sec.id}`, {
        moveChildrenToSectionId: deleteSectionModal.moveChildrenToSectionId || null,
      });
      setDeleteSectionModal(null);
      if (activeSection?.id === sec.id) {
        pushStudyNav({ section: 'root', label: 'Study Hub' });
      }
      await Promise.all([loadData(), refreshStudySections()]);
      bumpDataRevision();
      toast(
        deleteSectionModal.moveChildrenToSectionId
          ? `Moved contents and deleted "${sec.name}"`
          : `Moved "${sec.name}" to Recycle Bin`,
        'info',
        { batchId: res.batchId }
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const openRestoreDefaultsModal = async () => {
    const preview = await api.post<StudyRestoreDefaultsPreview>('/api/study-hub/restore-defaults/preview', {});
    setRestorePreview(preview);
  };

  const handleApplyRestoreDefaults = async () => {
    await api.post('/api/study-hub/restore-defaults', {});
    setRestorePreview(null);
    await Promise.all([loadData(), refreshStudySections()]);
    bumpDataRevision();
    toast('Default Study Hub sections and groups restored safely.', 'success');
  };

  // --- GROUP HANDLERS ---
  const handleSaveGroupModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!groupModal || !groupModal.name.trim()) return;
    try {
      if (groupModal.mode === 'create') {
        await api.post('/api/study-hub/groups', {
          sectionId: groupModal.sectionId,
          name: groupModal.name.trim(),
          description: groupModal.description.trim(),
        });
        toast(`Created group "${groupModal.name.trim()}"`, 'success');
      } else if (groupModal.target) {
        await api.put(`/api/study-hub/groups/${groupModal.target.id}`, {
          name: groupModal.name.trim(),
          description: groupModal.description.trim(),
        });
        toast(`Renamed group to "${groupModal.name.trim()}"`, 'success');
      }
      setGroupModal(null);
      await loadData();
      bumpDataRevision();
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleReorderGroup = async (grp: StudyGroup, delta: -1 | 1) => {
    const sameSec = groups.filter((g) => g.sectionId === grp.sectionId && !g.archived);
    const idx = sameSec.findIndex((g) => g.id === grp.id);
    const swap = idx + delta;
    if (idx < 0 || swap < 0 || swap >= sameSec.length) return;
    const reordered = [...sameSec];
    const [moved] = reordered.splice(idx, 1);
    reordered.splice(swap, 0, moved);
    const orderedIds = [
      ...reordered.map((g) => g.id),
      ...groups.filter((g) => g.sectionId === grp.sectionId && g.archived).map((g) => g.id),
    ];
    await api.post('/api/study-hub/groups/reorder', { sectionId: grp.sectionId, orderedIds });
    await loadData();
    bumpDataRevision();
  };

  const handleToggleArchiveGroup = async (grp: StudyGroup) => {
    await api.put(`/api/study-hub/groups/${grp.id}`, { archived: !grp.archived });
    await loadData();
    bumpDataRevision();
    toast(grp.archived ? `Unarchived "${grp.name}"` : `Archived "${grp.name}"`, 'info');
  };

  const openDeleteGroupDialog = async (grp: StudyGroup) => {
    const impact = await api.get<GroupImpactResponse>(`/api/study-hub/groups/${grp.id}/impact`);
    setDeleteGroupModal({ impact, moveSubjectsToGroupId: '' });
  };

  const handleConfirmDeleteGroup = async () => {
    if (!deleteGroupModal) return;
    const grp = deleteGroupModal.impact.group;
    try {
      const res = await api.del<{ deleted: true; batchId: string }>(`/api/study-hub/groups/${grp.id}`, {
        moveSubjectsToGroupId: deleteGroupModal.moveSubjectsToGroupId || null,
      });
      setDeleteGroupModal(null);
      await loadData();
      bumpDataRevision();
      toast(
        deleteGroupModal.moveSubjectsToGroupId
          ? `Moved items and removed "${grp.name}"`
          : `Moved "${grp.name}" to Recycle Bin`,
        'info',
        { batchId: res.batchId }
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  // --- SUBJECT HANDLERS ---
  const handleSaveSubjectModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subjectModal || !subjectModal.name.trim()) return;
    try {
      if (subjectModal.mode === 'create') {
        const units = subjectModal.unitsText
          .split('\n')
          .map((u) => u.trim())
          .filter(Boolean);
        await api.post('/api/academics/subjects', {
          sectionId: subjectModal.sectionId,
          groupId: subjectModal.groupId,
          semesterNumber: subjectModal.semesterNumber,
          name: subjectModal.name.trim(),
          code: subjectModal.code.trim(),
          description: subjectModal.description.trim(),
          units,
        });
        toast(`Added subject "${subjectModal.name.trim()}"`, 'success');
      } else if (subjectModal.target) {
        await api.put(`/api/academics/subjects/${subjectModal.target.id}`, {
          name: subjectModal.name.trim(),
          code: subjectModal.code.trim(),
          description: subjectModal.description.trim(),
        });
        toast(`Updated "${subjectModal.name.trim()}"`, 'success');
      }
      setSubjectModal(null);
      await loadData();
      bumpDataRevision();
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleReorderSubject = async (subj: SubjectWithUnits, pool: SubjectWithUnits[], delta: -1 | 1) => {
    const idx = pool.findIndex((s) => s.id === subj.id);
    const swap = idx + delta;
    if (idx < 0 || swap < 0 || swap >= pool.length) return;
    const reordered = [...pool];
    const [moved] = reordered.splice(idx, 1);
    reordered.splice(swap, 0, moved);
    await api.post('/api/academics/subjects/reorder', { orderedIds: reordered.map((s) => s.id) });
    await loadData();
    bumpDataRevision();
  };

  const handleMoveSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!moveSubjectTarget || !moveSubjectTarget.targetSectionId) return;
    try {
      const updated = await api.post<AcademicSubject>(`/api/academics/subjects/${moveSubjectTarget.subj.id}/move`, {
        targetSectionId: moveSubjectTarget.targetSectionId,
        targetGroupId: moveSubjectTarget.targetGroupId || null,
      });
      const movedName = moveSubjectTarget.subj.name;
      const destSecId = updated.sectionId || moveSubjectTarget.targetSectionId;
      setMoveSubjectTarget(null);
      await loadData();
      bumpDataRevision();
      if (selectedSubject?.id === updated.id && activeSection?.id !== destSecId) {
        pushStudyNav({ section: destSecId, subjectId: updated.id, label: movedName });
      }
      toast(`Moved "${movedName}"`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleDeleteSubject = async (subj: SubjectWithUnits) => {
    const mode = await confirmDeletion({
      title: `Move "${subj.name}" to Recycle Bin?`,
      items: [
        {
          name: subj.code ? `${subj.code} — ${subj.name}` : subj.name,
          kind: `Subject (${subj.units.length} unit/topic(s))`,
        },
      ],
      consequences: ['Moves nested units/topics and attached managed files to Recycle Bin.'],
      reversibleNote: 'Restorable from Settings -> Recycle Bin.',
      allowSoftDelete: true,
      allowPermanentDelete: false,
    });
    if (mode === 'cancel') return;
    const res = await api.del<{ deleted: true; batchId?: string }>(`/api/academics/subjects/${subj.id}`);
    if (selectedSubjectId === subj.id && activeSection) {
      pushStudyNav({ section: activeSection.id, label: activeSection.name });
    }
    await loadData();
    bumpDataRevision();
    toast(`Moved "${subj.name}" to Recycle Bin`, 'info', res.batchId ? { batchId: res.batchId } : undefined);
  };

  // --- UNIT & SUBTOPIC HANDLERS ---
  const handleAddUnit = async (subjectId: string, parentUnitId: string | null = null) => {
    const title = (parentUnitId ? subtopicTitle : newUnitTitle).trim();
    if (!title) return;
    await api.post(`/api/academics/subjects/${subjectId}/units`, { title, parentUnitId });
    if (parentUnitId) {
      setSubtopicParentId(null);
      setSubtopicTitle('');
    } else {
      setNewUnitTitle('');
    }
    await loadData();
    bumpDataRevision();
  };

  const handleUpdateUnitProgress = async (unit: AcademicUnit, progress: number) => {
    await api.put(`/api/academics/units/${unit.id}`, { progress, completed: progress === 100 });
    setSubjects((prev) =>
      prev.map((s) =>
        s.id === unit.subjectId
          ? { ...s, units: s.units.map((u) => (u.id === unit.id ? { ...u, progress, completed: progress === 100 } : u)) }
          : s
      )
    );
  };

  const handleRenameUnit = async (unit: AcademicUnit) => {
    if (!editingUnitTitle.trim()) return;
    await api.put(`/api/academics/units/${unit.id}`, { title: editingUnitTitle.trim() });
    setEditingUnitId(null);
    setEditingUnitTitle('');
    await loadData();
    bumpDataRevision();
    toast('Renamed unit/topic', 'success');
  };

  const handleReorderUnits = async (unit: AcademicUnit, siblings: AcademicUnit[], delta: -1 | 1) => {
    const idx = siblings.findIndex((u) => u.id === unit.id);
    const swap = idx + delta;
    if (idx < 0 || swap < 0 || swap >= siblings.length) return;
    const reordered = [...siblings];
    const [moved] = reordered.splice(idx, 1);
    reordered.splice(swap, 0, moved);
    await api.post('/api/academics/units/reorder', { orderedIds: reordered.map((u) => u.id) });
    await loadData();
    bumpDataRevision();
  };

  const handleDeleteUnit = async (unit: AcademicUnit) => {
    const mode = await confirmDeletion({
      title: `Move "${unit.title}" to Recycle Bin?`,
      items: [{ name: unit.title, kind: `Syllabus Unit (${unit.progress}% mastery)` }],
      consequences: ['Removes nested subtopics and unit files until restored from Recycle Bin.'],
      reversibleNote: 'Restorable from Settings -> Recycle Bin.',
      allowSoftDelete: true,
      allowPermanentDelete: false,
    });
    if (mode === 'cancel') return;
    const res = await api.del<{ deleted: true; batchId?: string }>(`/api/academics/units/${unit.id}`);
    if (selectedUnitId === unit.id && selectedSubject && activeSection) {
      pushStudyNav({ section: activeSection.id, subjectId: selectedSubject.id, label: selectedSubject.name });
    }
    await loadData();
    bumpDataRevision();
    toast(`Moved "${unit.title}" to Recycle Bin`, 'info', res.batchId ? { batchId: res.batchId } : undefined);
  };

  // --- LEARNING ITEMS HANDLERS ---
  const handleAddOtherItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!otherTitle.trim()) return;
    await api.post('/api/learning-items', {
      type: otherType,
      groupId: otherGroupId || null,
      category: otherType === 'book' ? 'Books' : otherType === 'course' ? 'Courses' : 'Technical Skills',
      title: otherTitle.trim(),
      authorOrProvider: otherProvider.trim(),
      currentTopicOrChapter: otherTopic.trim(),
      totalPages: otherType === 'book' && otherTotalPages ? Number(otherTotalPages) : null,
      showInPersonalLearning: true,
    });
    setAddOtherOpen(false);
    setOtherTitle('');
    setOtherProvider('');
    setOtherTopic('');
    setOtherTotalPages('');
    setOtherGroupId('');
    await loadData();
    bumpDataRevision();
    toast('Learning item added (shared with Other Skills and Personal Learning)', 'success');
  };

  const handleMoveLearningItemGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!moveLearningTarget) return;
    await api.put(`/api/learning-items/${moveLearningTarget.item.id}`, {
      groupId: moveLearningTarget.targetGroupId || null,
    });
    setMoveLearningTarget(null);
    await loadData();
    bumpDataRevision();
    toast('Updated learning item group', 'success');
  };

  const handleDeleteLearningItem = async (item: LearningItem) => {
    const mode = await confirmDeletion({
      title: `Move "${item.title}" to Recycle Bin?`,
      items: [{ name: item.title, kind: `Learning Item (${item.type})` }],
      reversibleNote: 'Restorable from Settings -> Recycle Bin.',
      allowSoftDelete: true,
      allowPermanentDelete: false,
    });
    if (mode === 'cancel') return;
    const res = await api.del<{ deleted: true; batchId?: string }>(`/api/learning-items/${item.id}`);
    if (selectedLearningId === item.id && activeSection) {
      pushStudyNav({ section: activeSection.id, label: activeSection.name });
    }
    await loadData();
    bumpDataRevision();
    toast(`Moved "${item.title}" to Recycle Bin`, 'info', res.batchId ? { batchId: res.batchId } : undefined);
  };

  // Filtered Learning Items for Learning Section view
  const filteredLearningItems = useMemo(() => {
    if (learningGroupFilter === 'all') return learningItems;
    return learningItems.filter((item) => getDefaultGroupForLearningItem(item) === learningGroupFilter);
  }, [learningItems, learningGroupFilter]);

  return (
    <div className="p-4 max-w-[1440px] w-full mx-auto space-y-4">
      {/* 1. CUSTOMIZABLE STUDY HUB ROOT */}
      {!activeSection && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="font-display font-bold text-lg" style={{ color: 'var(--pr-heading)' }}>
                Study Hub
              </h1>
              <p className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                Organize sections, groups, subjects, unit progress sliders, and structured study files your way
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {archivedSectionsCount > 0 && (
                <button
                  type="button"
                  onClick={() => setShowArchivedSections((v) => !v)}
                  className="pr-btn px-2.5 py-1.5 text-xs"
                >
                  {showArchivedSections ? 'Hide Archived' : `Show Archived (${archivedSectionsCount})`}
                </button>
              )}
              <button
                type="button"
                onClick={() => void openRestoreDefaultsModal()}
                className="pr-btn px-3 py-1.5 text-xs flex items-center gap-1.5"
                title="Preview and safely restore any missing default Study Hub sections"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Restore Defaults
              </button>
              <button
                type="button"
                onClick={() =>
                  setSectionModal({
                    mode: 'create',
                    name: '',
                    description: '',
                    icon: 'layers',
                    accentColor: '',
                    templateType: 'blank',
                  })
                }
                className="pr-btn-accent px-3.5 py-1.5 text-xs flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" /> Add Section
              </button>
            </div>
          </div>

          {visibleSections.length === 0 ? (
            <div className="pr-panel p-10 text-center space-y-3">
              <p className="text-sm font-medium">No active Study Hub sections.</p>
              <p className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                Create a custom section with + Add Section or use Restore Defaults to restore starter workspaces.
              </p>
              <div className="flex justify-center gap-2">
                <button
                  type="button"
                  onClick={() => void openRestoreDefaultsModal()}
                  className="pr-btn px-3 py-1.5 text-xs"
                >
                  Restore Defaults
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setSectionModal({
                      mode: 'create',
                      name: '',
                      description: '',
                      icon: 'layers',
                      accentColor: '',
                      templateType: 'blank',
                    })
                  }
                  className="pr-btn-accent px-3 py-1.5 text-xs"
                >
                  + Add Section
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {visibleSections.map((sec) => {
                const stats = sec.stats;
                return (
                  <div
                    key={sec.id}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setSectionMenu({
                        sec,
                        x: Math.min(window.innerWidth - 210, Math.max(8, e.clientX)),
                        y: Math.min(window.innerHeight - 280, Math.max(8, e.clientY)),
                      });
                    }}
                    className={`pr-panel p-5 flex flex-col justify-between min-h-[188px] hover:border-[var(--pr-accent)] transition-colors relative group ${
                      sec.archived ? 'opacity-70' : ''
                    }`}
                    style={
                      sec.accentColor
                        ? { borderTopWidth: '3px', borderTopColor: sec.accentColor }
                        : undefined
                    }
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          pushStudyNav({
                            section: sec.id,
                            category: sec.templateType === 'files' ? 'Files' : 'Notes',
                            label: sec.name,
                          })
                        }
                        className="flex items-center gap-2.5 text-left"
                      >
                        {renderSectionIcon(sec.icon, sec.accentColor)}
                      </button>
                      <div className="flex items-center gap-1">
                        {sec.archived && (
                          <span
                            className="text-[10px] px-1.5 py-0.5 rounded border"
                            style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
                          >
                            Archived
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                            setSectionMenu({
                              sec,
                              x: Math.min(window.innerWidth - 210, Math.max(8, rect.left - 140)),
                              y: Math.min(window.innerHeight - 280, Math.max(8, rect.bottom + 4)),
                            });
                          }}
                          className="pr-icon-btn p-1 opacity-70 group-hover:opacity-100"
                          title={`Actions for ${sec.name}`}
                          aria-label={`Actions for ${sec.name}`}
                        >
                          <MoreVertical className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        pushStudyNav({
                          section: sec.id,
                          category: sec.templateType === 'files' ? 'Files' : 'Notes',
                          label: sec.name,
                        })
                      }
                      className="text-left mt-4 flex-1 flex flex-col justify-end"
                    >
                      <h2 className="font-display font-bold text-base" style={{ color: 'var(--pr-heading)' }}>
                        {sec.name}
                      </h2>
                      <p className="text-xs mt-1 line-clamp-2" style={{ color: 'var(--pr-text-secondary)' }}>
                        {sec.description || 'Custom Study Hub workspace'}
                      </p>
                      {stats && (
                        <div className="mt-3 pt-2 border-t flex flex-wrap gap-x-3 gap-y-1 text-[11px] font-mono-tabular" style={{ borderColor: 'var(--pr-divider)', color: 'var(--pr-text-muted)' }}>
                          {sec.templateType === 'learning' ? (
                            <span>{stats.learningItemCount} items</span>
                          ) : sec.templateType === 'files' ? (
                            <span>{stats.categoryCount} categories</span>
                          ) : (
                            <span>
                              {stats.subjectCount} subject{stats.subjectCount === 1 ? '' : 's'} · {stats.unitCount} unit{stats.unitCount === 1 ? '' : 's'}
                            </span>
                          )}
                          <span>{stats.fileCount} file{stats.fileCount === 1 ? '' : 's'}</span>
                          {stats.totalBytes > 0 && <span>{formatBytes(stats.totalBytes)}</span>}
                        </div>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* 2. DIRECT FILES SECTION (templateType === 'files') */}
      {activeSection && activeSection.templateType === 'files' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => pushStudyNav({ section: 'root', label: 'Study Hub' })}
                className="pr-btn px-2.5 py-1 text-xs flex items-center gap-1"
              >
                <ArrowLeft className="w-3.5 h-3.5" /> Study Hub
              </button>
              <div>
                <h1 className="font-display font-bold text-lg">{activeSection.name}</h1>
                {activeSection.description && (
                  <p className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                    {activeSection.description}
                  </p>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  setSectionModal({
                    mode: 'edit',
                    target: activeSection,
                    name: activeSection.name,
                    description: activeSection.description,
                    icon: activeSection.icon,
                    accentColor: activeSection.accentColor,
                    templateType: activeSection.templateType,
                  })
                }
                className="pr-btn px-2.5 py-1.5 text-xs flex items-center gap-1"
              >
                <Pencil className="w-3.5 h-3.5" /> Edit Section
              </button>
            </div>
          </div>

          <StudyMaterialCategoriesBar
            ownerType="study_section"
            ownerId={activeSection.id}
            templateHint="files"
            selectedCategory={selectedCategory}
            onSelectCategory={(catName) =>
              pushStudyNav({
                section: activeSection.id,
                category: catName,
                label: `${activeSection.name} · ${catName}`,
              })
            }
          />

          <ManagedFileManager
            ownerType="study_section"
            ownerId={activeSection.id}
            category={selectedCategory}
            activeFolderId={activeFolderId}
            activePreviewFileId={activePreviewFileId}
            onFolderChange={(folderId, trail, source) =>
              handleStudyFolderChange({ section: activeSection.id }, folderId, trail, source)
            }
            onPreviewFileChange={handlePreviewFileChange}
          />
        </div>
      )}

      {/* 3. LEARNING SECTION (Others / Courses, Skills, Books) — OVERVIEW */}
      {activeSection && activeSection.templateType === 'learning' && !selectedLearning && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => pushStudyNav({ section: 'root', label: 'Study Hub' })}
                className="pr-btn px-2.5 py-1 text-xs flex items-center gap-1"
              >
                <ArrowLeft className="w-3.5 h-3.5" /> Study Hub
              </button>
              <div>
                <h1 className="font-display font-bold text-lg">{activeSection.name}</h1>
                {activeSection.description && (
                  <p className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                    {activeSection.description}
                  </p>
                )}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {archivedGroupsCount > 0 && (
                <button
                  type="button"
                  onClick={() => setShowArchivedGroups((v) => !v)}
                  className="pr-btn px-2.5 py-1.5 text-xs"
                >
                  {showArchivedGroups ? 'Hide Archived' : `Archived Groups (${archivedGroupsCount})`}
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  setGroupModal({
                    mode: 'create',
                    sectionId: activeSection.id,
                    name: '',
                    description: '',
                  })
                }
                className="pr-btn px-3 py-1.5 text-xs flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" /> Group
              </button>
              <button
                type="button"
                onClick={() => {
                  setOtherGroupId(learningGroupFilter !== 'all' ? learningGroupFilter : '');
                  setAddOtherOpen(true);
                }}
                className="pr-btn-accent px-3 py-1.5 text-xs flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" /> Add Learning Item
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setLearningGroupFilter('all')}
              className="px-3 py-1.5 rounded text-xs border transition-colors"
              style={{
                backgroundColor: learningGroupFilter === 'all' ? 'var(--pr-accent)' : 'var(--pr-panel-bg)',
                color: learningGroupFilter === 'all' ? 'var(--pr-accent-fg)' : 'var(--pr-text-secondary)',
                borderColor: learningGroupFilter === 'all' ? 'transparent' : 'var(--pr-border)',
              }}
            >
              All ({learningItems.length})
            </button>
            {activeSectionVisibleGroups.map((grp) => {
              const isActive = learningGroupFilter === grp.id;
              const itemCount = learningItems.filter((l) => getDefaultGroupForLearningItem(l) === grp.id).length;
              return (
                <div
                  key={grp.id}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setGroupMenu({
                      grp,
                      x: Math.min(window.innerWidth - 200, Math.max(8, e.clientX)),
                      y: Math.min(window.innerHeight - 240, Math.max(8, e.clientY)),
                    });
                  }}
                  className={`group inline-flex items-center rounded border text-xs ${grp.archived ? 'opacity-65' : ''}`}
                  style={{
                    backgroundColor: isActive ? 'var(--pr-accent)' : 'var(--pr-panel-bg)',
                    color: isActive ? 'var(--pr-accent-fg)' : 'var(--pr-text-primary)',
                    borderColor: isActive ? 'transparent' : 'var(--pr-border)',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => setLearningGroupFilter(grp.id)}
                    className="pl-3 pr-1 py-1.5 flex items-center gap-1.5"
                  >
                    <span>{grp.name}</span>
                    <span className="text-[10px] font-mono-tabular opacity-75">({itemCount})</span>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                      setGroupMenu({
                        grp,
                        x: Math.min(window.innerWidth - 200, Math.max(8, rect.left)),
                        y: Math.min(window.innerHeight - 240, Math.max(8, rect.bottom + 4)),
                      });
                    }}
                    className="pr-1.5 pl-0.5 py-1.5 opacity-60 group-hover:opacity-100"
                    title={`Options for ${grp.name}`}
                  >
                    <MoreVertical className="w-3 h-3" />
                  </button>
                </div>
              );
            })}
          </div>

          {filteredLearningItems.length === 0 ? (
            <div className="pr-panel p-8 text-center text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
              No learning items in this view yet. Items added here share identity with Other Skills and Personal Learning.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {filteredLearningItems.map((item) => (
                <div
                  key={item.id}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setLearningMenu({
                      item,
                      x: Math.min(window.innerWidth - 190, Math.max(8, e.clientX)),
                      y: Math.min(window.innerHeight - 160, Math.max(8, e.clientY)),
                    });
                  }}
                  className="pr-panel p-4 hover:border-[var(--pr-accent)] transition-colors space-y-1.5 relative group"
                >
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        pushStudyNav({
                          section: activeSection.id,
                          learningId: item.id,
                          category: 'Notes',
                          label: item.title,
                        })
                      }
                      className="font-display font-semibold text-sm truncate text-left flex-1 hover:underline"
                      style={{ color: 'var(--pr-heading)' }}
                    >
                      {item.title}
                    </button>
                    <div className="flex items-center gap-1 shrink-0">
                      <span className="text-[11px] capitalize" style={{ color: 'var(--pr-accent)' }}>
                        {item.type}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                          setLearningMenu({
                            item,
                            x: Math.min(window.innerWidth - 190, Math.max(8, rect.left - 130)),
                            y: Math.min(window.innerHeight - 160, Math.max(8, rect.bottom + 4)),
                          });
                        }}
                        className="pr-icon-btn p-1 opacity-60 group-hover:opacity-100"
                        title={`Actions for ${item.title}`}
                      >
                        <MoreVertical className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      pushStudyNav({
                        section: activeSection.id,
                        learningId: item.id,
                        category: 'Notes',
                        label: item.title,
                      })
                    }
                    className="w-full text-left text-xs truncate block"
                    style={{ color: 'var(--pr-text-secondary)' }}
                  >
                    {item.authorOrProvider || item.category} · {item.currentTopicOrChapter || item.status}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 3b. LEARNING ITEM WORKSPACE */}
      {activeSection && activeSection.templateType === 'learning' && selectedLearning && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => pushStudyNav({ section: activeSection.id, label: activeSection.name })}
                className="pr-btn px-2.5 py-1 flex items-center gap-1"
              >
                <ArrowLeft className="w-3.5 h-3.5" /> {activeSection.name}
              </button>
              <span style={{ color: 'var(--pr-text-secondary)' }}>/</span>
              <h1 className="font-display font-bold text-base">{selectedLearning.title}</h1>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  setMoveLearningTarget({
                    item: selectedLearning,
                    targetGroupId: selectedLearning.groupId || '',
                  })
                }
                className="pr-btn px-2.5 py-1 text-xs flex items-center gap-1"
              >
                <FolderInput className="w-3.5 h-3.5" /> Move Group
              </button>
              <button
                type="button"
                onClick={() => void handleDeleteLearningItem(selectedLearning)}
                className="pr-btn p-1.5"
                title="Move to Recycle Bin"
              >
                <Trash2 className="w-3.5 h-3.5" style={{ color: 'var(--pr-error)' }} />
              </button>
            </div>
          </div>

          <EntityLinksBar entityType="learning_item" entityId={selectedLearning.id} compact label="Linked Items" />

          <StudyMaterialCategoriesBar
            ownerType="learning_item"
            ownerId={selectedLearning.id}
            templateHint="learning"
            selectedCategory={selectedCategory}
            onSelectCategory={(catName) =>
              pushStudyNav({
                section: activeSection.id,
                learningId: selectedLearning.id,
                category: catName,
                label: `${selectedLearning.title} · ${catName}`,
              })
            }
          />

          <ManagedFileManager
            ownerType="learning_item"
            ownerId={selectedLearning.id}
            category={selectedCategory}
            activeFolderId={activeFolderId}
            activePreviewFileId={activePreviewFileId}
            onFolderChange={(folderId, trail, source) =>
              handleStudyFolderChange(
                { section: activeSection.id, learningId: selectedLearning.id },
                folderId,
                trail,
                source
              )
            }
            onPreviewFileChange={handlePreviewFileChange}
          />
        </div>
      )}

      {/* 4A. FOCUSED SEMESTER / GROUP VIEW (opened by clicking a semester/group card header or Quick Access shortcut) */}
      {activeSection &&
        activeSection.templateType !== 'files' &&
        activeSection.templateType !== 'learning' &&
        !selectedSubject &&
        selectedGroup && (() => {
          const focusedSubjects = activeSectionSubjects.filter(
            (s) =>
              s.groupId === selectedGroup.id ||
              (!s.groupId && selectedGroup.semesterNumber !== null && s.semesterNumber === selectedGroup.semesterNumber)
          );
          return (
            <div className="space-y-4" data-testid="study-hub-focused-group">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={() => pushStudyNav({ section: activeSection.id, label: activeSection.name })}
                    className="pr-btn px-2.5 py-1 text-xs flex items-center gap-1 shrink-0"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" /> {activeSection.name}
                  </button>
                  <div className="min-w-0">
                    <h1 className="font-display font-bold text-lg truncate">
                      {selectedGroup.name}
                      {selectedGroup.archived && <span className="ml-2 text-xs font-normal italic">(Archived)</span>}
                    </h1>
                    <p className="text-xs truncate" style={{ color: 'var(--pr-text-secondary)' }}>
                      {selectedGroup.description || `${focusedSubjects.length} subject${focusedSubjects.length === 1 ? '' : 's'} in ${selectedGroup.name}`}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      setSubjectModal({
                        mode: 'create',
                        sectionId: activeSection.id,
                        groupId: selectedGroup.id,
                        semesterNumber: selectedGroup.semesterNumber,
                        name: '',
                        code: '',
                        description: '',
                        unitsText:
                          activeSection.templateType === 'semester'
                            ? 'Unit I\nUnit II\nUnit III\nUnit IV\nUnit V'
                            : '',
                      })
                    }
                    className="pr-btn-accent px-3 py-1.5 text-xs flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Subject
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                      setGroupMenu({
                        grp: selectedGroup,
                        x: Math.min(window.innerWidth - 200, Math.max(8, rect.left - 130)),
                        y: Math.min(window.innerHeight - 250, Math.max(8, rect.bottom + 4)),
                      });
                    }}
                    className="pr-btn px-2 py-1.5 text-xs"
                    title={`Options for ${selectedGroup.name}`}
                  >
                    <MoreVertical className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {focusedSubjects.length === 0 ? (
                <div className="pr-panel p-6 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h2 className="font-display font-semibold text-sm">No subjects in {selectedGroup.name} yet</h2>
                    <p className="text-xs mt-0.5" style={{ color: 'var(--pr-text-secondary)' }}>
                      Add your first subject to organize syllabus units, textbooks, notes, and PYQs.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setSubjectModal({
                        mode: 'create',
                        sectionId: activeSection.id,
                        groupId: selectedGroup.id,
                        semesterNumber: selectedGroup.semesterNumber,
                        name: '',
                        code: '',
                        description: '',
                        unitsText:
                          activeSection.templateType === 'semester'
                            ? 'Unit I\nUnit II\nUnit III\nUnit IV\nUnit V'
                            : '',
                      })
                    }
                    className="pr-btn-accent px-3 py-1.5 text-xs flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Subject
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {focusedSubjects.map((subj) => {
                    const avg = computeMeanProgress(subj.units);
                    return (
                      <div
                        key={subj.id}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setSubjectMenu({
                            subj,
                            x: Math.min(window.innerWidth - 210, Math.max(8, e.clientX)),
                            y: Math.min(window.innerHeight - 240, Math.max(8, e.clientY)),
                          });
                        }}
                        className="pr-panel p-4 flex flex-col gap-2.5 hover:border-[var(--pr-accent)] transition-colors"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              pushStudyNav({
                                section: activeSection.id,
                                groupId: selectedGroup.id,
                                semester: selectedGroup.semesterNumber ? String(selectedGroup.semesterNumber) : null,
                                subjectId: subj.id,
                                category: 'Notes',
                                label: subj.name,
                              })
                            }
                            className="text-left min-w-0 flex-1 cursor-pointer"
                          >
                            {subj.code && (
                              <span className="text-[11px] font-mono-tabular block" style={{ color: 'var(--pr-text-muted)' }}>
                                {subj.code}
                              </span>
                            )}
                            <h3 className="font-display font-semibold text-sm truncate hover:underline">
                              {subj.name}
                            </h3>
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                              setSubjectMenu({
                                subj,
                                x: Math.min(window.innerWidth - 210, Math.max(8, rect.left - 140)),
                                y: Math.min(window.innerHeight - 240, Math.max(8, rect.bottom + 4)),
                              });
                            }}
                            className="pr-icon-btn p-1 shrink-0"
                            title={`Actions for ${subj.name}`}
                          >
                            <MoreVertical className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                          <span>{subj.units.length} unit{subj.units.length === 1 ? '' : 's'}</span>
                          <span className="font-mono-tabular">{avg === null ? '—' : `${avg}%`}</span>
                        </div>
                        <div className="h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--pr-progress-track)' }}>
                          <div
                            className="h-full rounded-full transition-all"
                            style={{ width: `${avg ?? 0}%`, backgroundColor: 'var(--pr-progress-fill)' }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })()}

      {/* 4B. ACADEMIC SECTION OVERVIEW (Semester 8-card overview, Exam / GATE, Blank, or Custom) */}
      {activeSection &&
        activeSection.templateType !== 'files' &&
        activeSection.templateType !== 'learning' &&
        !selectedSubject &&
        !selectedGroup && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => pushStudyNav({ section: 'root', label: 'Study Hub' })}
                  className="pr-btn px-2.5 py-1 text-xs flex items-center gap-1"
                >
                  <ArrowLeft className="w-3.5 h-3.5" /> Study Hub
                </button>
                <div>
                  <h1 className="font-display font-bold text-lg">{activeSection.name}</h1>
                  {activeSection.description && (
                    <p className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                      {activeSection.description}
                    </p>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {archivedGroupsCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowArchivedGroups((v) => !v)}
                    className="pr-btn px-2.5 py-1.5 text-xs"
                  >
                    {showArchivedGroups ? 'Hide Archived Groups' : `Archived Groups (${archivedGroupsCount})`}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    setGroupModal({
                      mode: 'create',
                      sectionId: activeSection.id,
                      name: '',
                      description: '',
                    })
                  }
                  className="pr-btn px-3 py-1.5 text-xs flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" /> Add Group
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setSubjectModal({
                      mode: 'create',
                      sectionId: activeSection.id,
                      groupId: null,
                      semesterNumber: null,
                      name: '',
                      code: '',
                      description: '',
                      unitsText: activeSection.templateType === 'semester' ? 'Unit I\nUnit II\nUnit III\nUnit IV\nUnit V' : '',
                    })
                  }
                  className="pr-btn-accent px-3 py-1.5 text-xs flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" /> Add Subject
                </button>
              </div>
            </div>

            {/* Groups Grid (if any groups exist) */}
            {activeSectionVisibleGroups.length > 0 && (
              <div
                className={`grid grid-cols-1 sm:grid-cols-2 ${
                  activeSection.templateType === 'semester' ? 'lg:grid-cols-4' : 'lg:grid-cols-3'
                } gap-3`}
              >
                {activeSectionVisibleGroups.map((grp) => {
                  const grpSubjects = activeSectionSubjects.filter(
                    (s) =>
                      s.groupId === grp.id ||
                      (!s.groupId && grp.semesterNumber !== null && s.semesterNumber === grp.semesterNumber)
                  );
                  return (
                    <div
                      key={grp.id}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        setGroupMenu({
                          grp,
                          x: Math.min(window.innerWidth - 200, Math.max(8, e.clientX)),
                          y: Math.min(window.innerHeight - 250, Math.max(8, e.clientY)),
                        });
                      }}
                      className={`pr-panel p-3.5 flex flex-col min-h-[210px] ${grp.archived ? 'opacity-65' : ''}`}
                    >
                      <div
                        className="flex items-center justify-between gap-2 pb-2 mb-2 border-b"
                        style={{ borderColor: 'var(--pr-border)' }}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            pushStudyNav({
                              section: activeSection.id,
                              groupId: grp.id,
                              semester: grp.semesterNumber ? String(grp.semesterNumber) : null,
                              label: grp.name,
                            })
                          }
                          className="min-w-0 text-left flex-1 rounded px-1 -mx-1 py-0.5 hover:bg-[var(--pr-panel-alt-bg)] transition-colors cursor-pointer"
                          title={`Open ${grp.name}`}
                          data-testid={`study-group-header-${grp.id}`}
                        >
                          <h2 className="font-display font-semibold text-sm truncate hover:underline">
                            {grp.name}
                            {grp.archived && <span className="ml-1 text-[10px] italic">(Archived)</span>}
                          </h2>
                          {grp.description && (
                            <p className="text-[11px] truncate" style={{ color: 'var(--pr-text-secondary)' }}>
                              {grp.description}
                            </p>
                          )}
                        </button>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              setSubjectModal({
                                mode: 'create',
                                sectionId: activeSection.id,
                                groupId: grp.id,
                                semesterNumber: grp.semesterNumber,
                                name: '',
                                code: '',
                                description: '',
                                unitsText:
                                  activeSection.templateType === 'semester'
                                    ? 'Unit I\nUnit II\nUnit III\nUnit IV\nUnit V'
                                    : '',
                              })
                            }
                            className="pr-btn px-2 py-0.5 text-[11px] flex items-center gap-1"
                          >
                            <Plus className="w-3 h-3" /> Subject
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                              setGroupMenu({
                                grp,
                                x: Math.min(window.innerWidth - 200, Math.max(8, rect.left - 130)),
                                y: Math.min(window.innerHeight - 250, Math.max(8, rect.bottom + 4)),
                              });
                            }}
                            className="pr-icon-btn p-1"
                            title={`Options for ${grp.name}`}
                          >
                            <MoreVertical className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {grpSubjects.length === 0 ? (
                        <p className="text-xs my-auto text-center py-4" style={{ color: 'var(--pr-text-secondary)' }}>
                          No subjects added yet.
                        </p>
                      ) : (
                        <div className="space-y-1 overflow-y-auto flex-1">
                          {grpSubjects.map((subj) => {
                            const avg = computeMeanProgress(subj.units);
                            return (
                              <div
                                key={subj.id}
                                onContextMenu={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  setSubjectMenu({
                                    subj,
                                    x: Math.min(window.innerWidth - 210, Math.max(8, e.clientX)),
                                    y: Math.min(window.innerHeight - 240, Math.max(8, e.clientY)),
                                  });
                                }}
                                className="group w-full px-2 py-1.5 rounded hover:bg-[var(--pr-panel-alt-bg)] flex items-center justify-between gap-2 text-xs transition-colors"
                              >
                                <button
                                  type="button"
                                  onClick={() =>
                                    pushStudyNav({
                                      section: activeSection.id,
                                      subjectId: subj.id,
                                      category: 'Notes',
                                      label: subj.name,
                                    })
                                  }
                                  className="truncate font-medium text-left flex-1"
                                >
                                  {subj.code ? `${subj.code} · ` : ''}
                                  {subj.name}
                                </button>
                                <span
                                  className="font-mono-tabular text-[11px] shrink-0"
                                  style={{ color: 'var(--pr-text-secondary)' }}
                                >
                                  {avg === null ? '—' : `${avg}%`}
                                </span>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                                    setSubjectMenu({
                                      subj,
                                      x: Math.min(window.innerWidth - 210, Math.max(8, rect.left - 140)),
                                      y: Math.min(window.innerHeight - 240, Math.max(8, rect.bottom + 4)),
                                    });
                                  }}
                                  className="opacity-0 group-hover:opacity-100 p-0.5"
                                  title={`Actions for ${subj.name}`}
                                >
                                  <MoreVertical className="w-3 h-3" />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Ungrouped Subjects Grid (e.g. GATE 10-card layout, Exam, or Blank section subjects) */}
            {(() => {
              const groupedIds = new Set(activeSectionVisibleGroups.map((g) => g.id));
              const ungroupedSubjects = activeSectionSubjects.filter(
                (s) =>
                  !s.groupId ||
                  (!groupedIds.has(s.groupId) &&
                    !activeSectionVisibleGroups.some(
                      (g) => g.semesterNumber !== null && s.semesterNumber === g.semesterNumber
                    ))
              );

              if (ungroupedSubjects.length === 0 && activeSectionVisibleGroups.length === 0) {
                return (
                  <div className="pr-panel p-10 text-center space-y-3">
                    <p className="text-sm font-medium">{activeSection.name} is empty</p>
                    <p className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                      Add your first group (optional) or add a subject directly to start organizing units and files.
                    </p>
                    <div className="flex justify-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setGroupModal({
                            mode: 'create',
                            sectionId: activeSection.id,
                            name: '',
                            description: '',
                          })
                        }
                        className="pr-btn px-3 py-1.5 text-xs"
                      >
                        + Add Group
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setSubjectModal({
                            mode: 'create',
                            sectionId: activeSection.id,
                            groupId: null,
                            semesterNumber: null,
                            name: '',
                            code: '',
                            description: '',
                            unitsText: '',
                          })
                        }
                        className="pr-btn-accent px-3.5 py-1.5 text-xs"
                      >
                        + Add Subject
                      </button>
                    </div>
                  </div>
                );
              }

              if (ungroupedSubjects.length === 0) return null;

              return (
                <div className="space-y-2">
                  {activeSectionVisibleGroups.length > 0 && (
                    <h2 className="font-display font-semibold text-xs uppercase tracking-wider" style={{ color: 'var(--pr-text-secondary)' }}>
                      Subjects
                    </h2>
                  )}
                  <div
                    className={`grid grid-cols-1 sm:grid-cols-2 ${
                      activeSection.templateType === 'exam' ? 'lg:grid-cols-5' : 'lg:grid-cols-3'
                    } gap-3`}
                  >
                    {ungroupedSubjects.map((subj) => {
                      const avg = computeMeanProgress(subj.units);
                      return (
                        <div
                          key={subj.id}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            setSubjectMenu({
                              subj,
                              x: Math.min(window.innerWidth - 210, Math.max(8, e.clientX)),
                              y: Math.min(window.innerHeight - 240, Math.max(8, e.clientY)),
                            });
                          }}
                          className="pr-panel p-4 hover:border-[var(--pr-accent)] transition-colors flex flex-col justify-between min-h-[116px] group relative"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                pushStudyNav({
                                  section: activeSection.id,
                                  subjectId: subj.id,
                                  category: 'Notes',
                                  label: subj.name,
                                })
                              }
                              className="font-display font-semibold text-sm text-left flex-1"
                            >
                              {subj.code ? `${subj.code} · ` : ''}
                              {subj.name}
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                                setSubjectMenu({
                                  subj,
                                  x: Math.min(window.innerWidth - 210, Math.max(8, rect.left - 140)),
                                  y: Math.min(window.innerHeight - 240, Math.max(8, rect.bottom + 4)),
                                });
                              }}
                              className="pr-icon-btn p-1 opacity-55 group-hover:opacity-100 shrink-0"
                              title={`Actions for ${subj.name}`}
                            >
                              <MoreVertical className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <button
                            type="button"
                            onClick={() =>
                              pushStudyNav({
                                section: activeSection.id,
                                subjectId: subj.id,
                                category: 'Notes',
                                label: subj.name,
                              })
                            }
                            className="text-xs mt-3 flex items-center justify-between w-full text-left"
                            style={{ color: 'var(--pr-text-secondary)' }}
                          >
                            <span>
                              {subj.units.length} {activeSection.templateType === 'exam' ? 'topics' : 'units'}
                            </span>
                            <span className="font-mono-tabular" style={{ color: 'var(--pr-accent)' }}>
                              {avg === null ? 'Not set' : `${avg}%`}
                            </span>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })()}
          </div>
        )}

      {/* 5. SUBJECT WORKSPACE */}
      {activeSection && selectedSubject && !selectedUnit && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => pushStudyNav({ section: activeSection.id, label: activeSection.name })}
                className="pr-btn px-2.5 py-1 flex items-center gap-1"
              >
                <ArrowLeft className="w-3.5 h-3.5" /> {activeSection.name}
              </button>
              <span style={{ color: 'var(--pr-text-secondary)' }}>/</span>
              {renamingSubject ? (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!renameSubjectValue.trim()) return;
                    await api.put(`/api/academics/subjects/${selectedSubject.id}`, {
                      name: renameSubjectValue.trim(),
                    });
                    setRenamingSubject(false);
                    bumpDataRevision();
                    await loadData();
                    toast('Subject renamed across workspace', 'success');
                  }}
                  className="flex items-center gap-1"
                >
                  <input
                    type="text"
                    autoFocus
                    value={renameSubjectValue}
                    onChange={(e) => setRenameSubjectValue(e.target.value)}
                    className="pr-input px-2 py-0.5 text-sm font-semibold"
                  />
                  <button type="submit" className="pr-btn-accent p-1" title="Save name">
                    <Check className="w-3.5 h-3.5" />
                  </button>
                  <button type="button" onClick={() => setRenamingSubject(false)} className="pr-btn p-1" title="Cancel">
                    <X className="w-3.5 h-3.5" />
                  </button>
                </form>
              ) : (
                <div className="flex items-center gap-1.5">
                  <h1 className="font-display font-bold text-base">
                    {selectedSubject.code ? `${selectedSubject.code} — ` : ''}
                    {selectedSubject.name}
                  </h1>
                  <button
                    type="button"
                    onClick={() => {
                      setRenameSubjectValue(selectedSubject.name);
                      setRenamingSubject(true);
                    }}
                    className="pr-btn p-1"
                    title="Rename subject"
                  >
                    <Pencil className="w-3 h-3" />
                  </button>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-mono-tabular" style={{ color: 'var(--pr-accent)' }}>
                Manual Aggregate:{' '}
                {computeMeanProgress(selectedSubject.units) === null
                  ? 'Not configured'
                  : `${computeMeanProgress(selectedSubject.units)}%`}
              </span>
              <button
                type="button"
                onClick={() =>
                  setMoveSubjectTarget({
                    subj: selectedSubject,
                    targetSectionId: activeSection.id,
                    targetGroupId: selectedSubject.groupId || '',
                  })
                }
                className="pr-btn px-2.5 py-1 text-xs flex items-center gap-1"
                title="Move subject to another group or section"
              >
                <FolderInput className="w-3.5 h-3.5" /> Move
              </button>
              <button
                type="button"
                onClick={() => void handleDeleteSubject(selectedSubject)}
                className="pr-btn p-1.5"
                title="Move subject to Recycle Bin"
              >
                <Trash2 className="w-3.5 h-3.5" style={{ color: 'var(--pr-error)' }} />
              </button>
            </div>
          </div>

          <EntityLinksBar
            entityType="subject"
            entityId={selectedSubject.id}
            compact
            label="Linked Notes, Revisions & Plans"
          />
          <BlocLinkPickerWidget
            entityType="subject"
            entityId={selectedSubject.id}
            entityLabel={selectedSubject.name}
            compact
          />

          {/* Units / Topics & Subtopics Panel */}
          <div className="pr-panel p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold">
                {activeSection.templateType === 'exam' ? 'Syllabus Topics' : 'Units & Topics'} (Manual Progress — Independent of Study Time)
              </span>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={newUnitTitle}
                  onChange={(e) => setNewUnitTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleAddUnit(selectedSubject.id, null);
                    }
                  }}
                  placeholder={activeSection.templateType === 'exam' ? 'Add syllabus topic...' : 'Add unit heading...'}
                  className="pr-input px-2.5 py-1 text-xs w-52"
                />
                <button
                  type="button"
                  onClick={() => void handleAddUnit(selectedSubject.id, null)}
                  className="pr-btn px-2.5 py-1 text-xs"
                >
                  + Add {activeSection.templateType === 'exam' ? 'Topic' : 'Unit'}
                </button>
              </div>
            </div>

            {selectedSubject.units.length === 0 ? (
              <p className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                No units or topics added yet. Add verified topics or syllabus units above.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {(() => {
                  const topUnits = selectedSubject.units.filter(
                    (u) => !u.parentUnitId || !selectedSubject.units.some((p) => p.id === u.parentUnitId)
                  );
                  return topUnits.map((u, idx) => {
                    const children = selectedSubject.units.filter((c) => c.parentUnitId === u.id);
                    return (
                      <div
                        key={u.id}
                        className="p-3 rounded border space-y-2"
                        style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}
                      >
                        <div className="flex items-center justify-between gap-1.5 text-xs">
                          {editingUnitId === u.id ? (
                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                void handleRenameUnit(u);
                              }}
                              className="flex items-center gap-1 flex-1"
                            >
                              <input
                                type="text"
                                autoFocus
                                value={editingUnitTitle}
                                onChange={(e) => setEditingUnitTitle(e.target.value)}
                                className="pr-input px-2 py-0.5 text-xs flex-1"
                              />
                              <button type="submit" className="pr-btn-accent p-1" title="Save">
                                <Check className="w-3 h-3" />
                              </button>
                              <button type="button" onClick={() => setEditingUnitId(null)} className="pr-btn p-1" title="Cancel">
                                <X className="w-3 h-3" />
                              </button>
                            </form>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                pushStudyNav({
                                  section: activeSection.id,
                                  subjectId: selectedSubject.id,
                                  topicId: u.id,
                                  category: 'Notes',
                                  label: u.title,
                                })
                              }
                              className="font-medium truncate text-left hover:underline flex-1"
                              style={{ color: 'var(--pr-link)' }}
                              title="Open unit/topic file workspace"
                            >
                              {u.title}
                            </button>
                          )}

                          <div className="flex items-center gap-1 shrink-0">
                            <span className="font-mono-tabular font-semibold" style={{ color: 'var(--pr-accent)' }}>
                              {u.progress}%
                            </span>
                            <button
                              type="button"
                              onClick={() => void handleReorderUnits(u, topUnits, -1)}
                              disabled={idx === 0}
                              className="p-0.5 disabled:opacity-30"
                              title="Move up"
                            >
                              <ArrowUp className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleReorderUnits(u, topUnits, 1)}
                              disabled={idx === topUnits.length - 1}
                              className="p-0.5 disabled:opacity-30"
                              title="Move down"
                            >
                              <ArrowDown className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingUnitId(u.id);
                                setEditingUnitTitle(u.title);
                              }}
                              className="p-0.5"
                              title="Rename"
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteUnit(u)}
                              className="p-0.5"
                              title="Move to Recycle Bin"
                            >
                              <Trash2 className="w-3 h-3" style={{ color: 'var(--pr-error)' }} />
                            </button>
                          </div>
                        </div>

                        <input
                          type="range"
                          min={0}
                          max={100}
                          step={5}
                          value={u.progress}
                          onChange={(e) => void handleUpdateUnitProgress(u, Number(e.target.value))}
                          className="w-full accent-[var(--pr-accent)]"
                        />

                        {/* Nested subtopics */}
                        {children.length > 0 && (
                          <div className="pl-2.5 border-l space-y-1.5" style={{ borderColor: 'var(--pr-divider)' }}>
                            {children.map((sub) => (
                              <div key={sub.id} className="space-y-1 text-[11px]">
                                <div className="flex items-center justify-between gap-1">
                                  {editingUnitId === sub.id ? (
                                    <form
                                      onSubmit={(e) => {
                                        e.preventDefault();
                                        void handleRenameUnit(sub);
                                      }}
                                      className="flex items-center gap-1 flex-1"
                                    >
                                      <input
                                        type="text"
                                        autoFocus
                                        value={editingUnitTitle}
                                        onChange={(e) => setEditingUnitTitle(e.target.value)}
                                        className="pr-input px-1.5 py-0.5 text-[11px] flex-1"
                                      />
                                      <button type="submit" className="pr-btn-accent p-0.5">
                                        <Check className="w-2.5 h-2.5" />
                                      </button>
                                    </form>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        pushStudyNav({
                                          section: activeSection.id,
                                          subjectId: selectedSubject.id,
                                          topicId: sub.id,
                                          category: 'Notes',
                                          label: sub.title,
                                        })
                                      }
                                      className="truncate hover:underline text-left flex-1"
                                    >
                                      {sub.title}
                                    </button>
                                  )}
                                  <span className="font-mono-tabular" style={{ color: 'var(--pr-accent)' }}>
                                    {sub.progress}%
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingUnitId(sub.id);
                                      setEditingUnitTitle(sub.title);
                                    }}
                                    title="Rename subtopic"
                                  >
                                    <Pencil className="w-2.5 h-2.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteUnit(sub)}
                                    title="Remove subtopic"
                                  >
                                    <X className="w-3 h-3" style={{ color: 'var(--pr-error)' }} />
                                  </button>
                                </div>
                                <input
                                  type="range"
                                  min={0}
                                  max={100}
                                  step={5}
                                  value={sub.progress}
                                  onChange={(e) => void handleUpdateUnitProgress(sub, Number(e.target.value))}
                                  className="w-full accent-[var(--pr-accent)] h-1"
                                />
                              </div>
                            ))}
                          </div>
                        )}

                        {subtopicParentId === u.id ? (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              void handleAddUnit(selectedSubject.id, u.id);
                            }}
                            className="flex items-center gap-1 pt-1"
                          >
                            <input
                              type="text"
                              autoFocus
                              value={subtopicTitle}
                              onChange={(e) => setSubtopicTitle(e.target.value)}
                              placeholder="Subtopic title..."
                              className="pr-input px-2 py-0.5 text-[11px] flex-1"
                            />
                            <button type="submit" className="pr-btn-accent px-2 py-0.5 text-[11px]">
                              Add
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setSubtopicParentId(null);
                                setSubtopicTitle('');
                              }}
                              className="pr-btn px-1.5 py-0.5 text-[11px]"
                            >
                              Cancel
                            </button>
                          </form>
                        ) : (
                          <div className="flex items-center justify-between pt-1">
                            <button
                              type="button"
                              onClick={() => {
                                setSubtopicParentId(u.id);
                                setSubtopicTitle('');
                              }}
                              className="text-[11px] hover:underline"
                              style={{ color: 'var(--pr-text-secondary)' }}
                            >
                              + Subtopic
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                pushStudyNav({
                                  section: activeSection.id,
                                  subjectId: selectedSubject.id,
                                  topicId: u.id,
                                  category: 'Notes',
                                  label: u.title,
                                })
                              }
                              className="pr-btn px-2 py-0.5 text-[11px] flex items-center gap-1"
                            >
                              <Folder className="w-3 h-3" /> Open Files
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  });
                })()}
              </div>
            )}
          </div>

          {/* Subject-Level Customizable Material Categories & File Explorer */}
          <div className="space-y-2.5">
            <StudyMaterialCategoriesBar
              ownerType={getSubjectOwnerType(selectedSubject)}
              ownerId={selectedSubject.id}
              templateHint={activeSection.templateType}
              sectionId={activeSection.id}
              sectionName={activeSection.name}
              allowSectionApply
              selectedCategory={selectedCategory}
              onSelectCategory={(catName) =>
                pushStudyNav({
                  section: activeSection.id,
                  subjectId: selectedSubject.id,
                  category: catName,
                  label: `${selectedSubject.name} · ${catName}`,
                })
              }
            />

            <ManagedFileManager
              ownerType={getSubjectOwnerType(selectedSubject)}
              ownerId={selectedSubject.id}
              category={selectedCategory}
              defaultFolderPresets={
                activeSection.templateType === 'semester' ? ['Unit I', 'Unit II', 'Unit III', 'Unit IV', 'Unit V'] : undefined
              }
              activeFolderId={activeFolderId}
              activePreviewFileId={activePreviewFileId}
              onFolderChange={(folderId, trail, source) =>
                handleStudyFolderChange(
                  { section: activeSection.id, subjectId: selectedSubject.id },
                  folderId,
                  trail,
                  source
                )
              }
              onPreviewFileChange={handlePreviewFileChange}
            />
          </div>
        </div>
      )}

      {/* 6. UNIT / TOPIC WORKSPACE */}
      {activeSection && selectedSubject && selectedUnit && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() =>
                  pushStudyNav({
                    section: activeSection.id,
                    subjectId: selectedSubject.id,
                    label: selectedSubject.name,
                  })
                }
                className="pr-btn px-2.5 py-1 flex items-center gap-1"
              >
                <ArrowLeft className="w-3.5 h-3.5" /> {selectedSubject.name}
              </button>
              <span style={{ color: 'var(--pr-text-secondary)' }}>/</span>
              <h1 className="font-display font-bold text-base">{selectedUnit.title}</h1>
            </div>

            <div className="flex items-center gap-2 text-xs">
              <span style={{ color: 'var(--pr-text-secondary)' }}>Mastery:</span>
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={selectedUnit.progress}
                onChange={(e) => void handleUpdateUnitProgress(selectedUnit, Number(e.target.value))}
                className="w-28 accent-[var(--pr-accent)]"
              />
              <span className="font-mono-tabular font-semibold" style={{ color: 'var(--pr-accent)' }}>
                {selectedUnit.progress}%
              </span>
              <button
                type="button"
                onClick={() => void handleDeleteUnit(selectedUnit)}
                className="pr-btn p-1.5"
                title="Move unit/topic to Recycle Bin"
              >
                <Trash2 className="w-3.5 h-3.5" style={{ color: 'var(--pr-error)' }} />
              </button>
            </div>
          </div>

          <EntityLinksBar entityType="unit" entityId={selectedUnit.id} compact label="Linked Items" />
          <BlocLinkPickerWidget
            entityType="unit"
            entityId={selectedUnit.id}
            entityLabel={selectedUnit.title}
            compact
          />

          <StudyMaterialCategoriesBar
            ownerType={getUnitOwnerType(selectedSubject)}
            ownerId={selectedUnit.id}
            templateHint={activeSection.templateType}
            selectedCategory={selectedCategory}
            onSelectCategory={(catName) =>
              pushStudyNav({
                section: activeSection.id,
                subjectId: selectedSubject.id,
                topicId: selectedUnit.id,
                category: catName,
                label: `${selectedUnit.title} · ${catName}`,
              })
            }
          />

          <ManagedFileManager
            ownerType={getUnitOwnerType(selectedSubject)}
            ownerId={selectedUnit.id}
            category={selectedCategory}
            activeFolderId={activeFolderId}
            activePreviewFileId={activePreviewFileId}
            onFolderChange={(folderId, trail, source) =>
              handleStudyFolderChange(
                {
                  section: activeSection.id,
                  subjectId: selectedSubject.id,
                  topicId: selectedUnit.id,
                },
                folderId,
                trail,
                source
              )
            }
            onPreviewFileChange={handlePreviewFileChange}
          />
        </div>
      )}

      {/* ============ CONTEXT MENUS ============ */}
      {sectionMenu && (
        <div
          className="fixed z-[80] w-52 pr-panel-elevated py-1 text-xs shadow-xl border rounded-md"
          style={{
            left: sectionMenu.x,
            top: sectionMenu.y,
            backgroundColor: 'var(--pr-dropdown-bg)',
            borderColor: 'var(--pr-border)',
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => {
              const s = sectionMenu.sec;
              setSectionMenu(null);
              pushStudyNav({
                section: s.id,
                category: s.templateType === 'files' ? 'Files' : 'Notes',
                label: s.name,
              });
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)]"
          >
            <FolderOpen className="w-3.5 h-3.5" /> Open
          </button>
          <button
            type="button"
            onClick={() => {
              const s = sectionMenu.sec;
              setSectionMenu(null);
              setSectionModal({
                mode: 'edit',
                target: s,
                name: s.name,
                description: s.description,
                icon: s.icon,
                accentColor: s.accentColor,
                templateType: s.templateType,
              });
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)]"
          >
            <Pencil className="w-3.5 h-3.5" /> Rename / Edit Details
          </button>
          {!sectionMenu.sec.archived && (
            <>
              <button
                type="button"
                onClick={() => {
                  const s = sectionMenu.sec;
                  setSectionMenu(null);
                  void handleReorderSection(s, -1);
                }}
                disabled={sections.filter((s) => !s.archived).findIndex((s) => s.id === sectionMenu.sec.id) <= 0}
                className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)] disabled:opacity-40"
              >
                <ArrowLeft className="w-3.5 h-3.5" /> Move Left
              </button>
              <button
                type="button"
                onClick={() => {
                  const s = sectionMenu.sec;
                  setSectionMenu(null);
                  void handleReorderSection(s, 1);
                }}
                disabled={
                  sections.filter((s) => !s.archived).findIndex((s) => s.id === sectionMenu.sec.id) >=
                  sections.filter((s) => !s.archived).length - 1
                }
                className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)] disabled:opacity-40"
              >
                <ArrowRight className="w-3.5 h-3.5" /> Move Right
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => {
              const s = sectionMenu.sec;
              setSectionMenu(null);
              void handleToggleArchiveSection(s);
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)]"
          >
            {sectionMenu.sec.archived ? (
              <>
                <ArchiveRestore className="w-3.5 h-3.5" /> Unarchive
              </>
            ) : (
              <>
                <Archive className="w-3.5 h-3.5" /> Archive
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              const s = sectionMenu.sec;
              setSectionMenu(null);
              setSectionPropsTarget(s);
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)]"
          >
            <Info className="w-3.5 h-3.5" /> Properties
          </button>
          <div className="my-1 border-t" style={{ borderColor: 'var(--pr-divider)' }} />
          <button
            type="button"
            onClick={() => {
              const s = sectionMenu.sec;
              setSectionMenu(null);
              void openDeleteSectionDialog(s);
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)]"
            style={{ color: 'var(--pr-error)' }}
          >
            <Trash2 className="w-3.5 h-3.5" /> Move to Recycle Bin...
          </button>
        </div>
      )}

      {groupMenu && (
        <div
          className="fixed z-[80] w-52 pr-panel-elevated py-1 text-xs shadow-xl border rounded-md"
          style={{
            left: groupMenu.x,
            top: groupMenu.y,
            backgroundColor: 'var(--pr-dropdown-bg)',
            borderColor: 'var(--pr-border)',
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => {
              const g = groupMenu.grp;
              setGroupMenu(null);
              setGroupModal({
                mode: 'edit',
                sectionId: g.sectionId,
                target: g,
                name: g.name,
                description: g.description,
              });
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)]"
          >
            <Pencil className="w-3.5 h-3.5" /> Rename / Edit Details
          </button>
          {!groupMenu.grp.archived && (
            <>
              <button
                type="button"
                onClick={() => {
                  const g = groupMenu.grp;
                  setGroupMenu(null);
                  void handleReorderGroup(g, -1);
                }}
                className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)]"
              >
                <ArrowLeft className="w-3.5 h-3.5" /> Move Earlier
              </button>
              <button
                type="button"
                onClick={() => {
                  const g = groupMenu.grp;
                  setGroupMenu(null);
                  void handleReorderGroup(g, 1);
                }}
                className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)]"
              >
                <ArrowRight className="w-3.5 h-3.5" /> Move Later
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => {
              const g = groupMenu.grp;
              setGroupMenu(null);
              void handleToggleArchiveGroup(g);
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)]"
          >
            {groupMenu.grp.archived ? (
              <>
                <ArchiveRestore className="w-3.5 h-3.5" /> Unarchive
              </>
            ) : (
              <>
                <Archive className="w-3.5 h-3.5" /> Archive
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              const g = groupMenu.grp;
              setGroupMenu(null);
              setGroupPropsTarget(g);
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)]"
          >
            <Info className="w-3.5 h-3.5" /> Properties
          </button>
          <div className="my-1 border-t" style={{ borderColor: 'var(--pr-divider)' }} />
          <button
            type="button"
            onClick={() => {
              const g = groupMenu.grp;
              setGroupMenu(null);
              void openDeleteGroupDialog(g);
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)]"
            style={{ color: 'var(--pr-error)' }}
          >
            <Trash2 className="w-3.5 h-3.5" /> Move to Recycle Bin...
          </button>
        </div>
      )}

      {subjectMenu && activeSection && (
        <div
          className="fixed z-[80] w-52 pr-panel-elevated py-1 text-xs shadow-xl border rounded-md"
          style={{
            left: subjectMenu.x,
            top: subjectMenu.y,
            backgroundColor: 'var(--pr-dropdown-bg)',
            borderColor: 'var(--pr-border)',
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => {
              const s = subjectMenu.subj;
              setSubjectMenu(null);
              pushStudyNav({ section: activeSection.id, subjectId: s.id, category: 'Notes', label: s.name });
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)]"
          >
            <FolderOpen className="w-3.5 h-3.5" /> Open
          </button>
          <button
            type="button"
            onClick={() => {
              const s = subjectMenu.subj;
              setSubjectMenu(null);
              setSubjectModal({
                mode: 'edit',
                sectionId: s.sectionId || activeSection.id,
                groupId: s.groupId || null,
                semesterNumber: s.semesterNumber,
                target: s,
                name: s.name,
                code: s.code,
                description: s.description || '',
                unitsText: '',
              });
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)]"
          >
            <Pencil className="w-3.5 h-3.5" /> Rename / Edit Details
          </button>
          <button
            type="button"
            onClick={() => {
              const s = subjectMenu.subj;
              setSubjectMenu(null);
              const pool = activeSectionSubjects.filter((x) => (x.groupId || null) === (s.groupId || null));
              void handleReorderSubject(s, pool, -1);
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)]"
          >
            <ArrowUp className="w-3.5 h-3.5" /> Move Up
          </button>
          <button
            type="button"
            onClick={() => {
              const s = subjectMenu.subj;
              setSubjectMenu(null);
              const pool = activeSectionSubjects.filter((x) => (x.groupId || null) === (s.groupId || null));
              void handleReorderSubject(s, pool, 1);
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)]"
          >
            <ArrowDown className="w-3.5 h-3.5" /> Move Down
          </button>
          <button
            type="button"
            onClick={() => {
              const s = subjectMenu.subj;
              setSubjectMenu(null);
              setMoveSubjectTarget({
                subj: s,
                targetSectionId: s.sectionId || activeSection.id,
                targetGroupId: s.groupId || '',
              });
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)]"
          >
            <FolderInput className="w-3.5 h-3.5" /> Move to Group / Section...
          </button>
          <div className="my-1 border-t" style={{ borderColor: 'var(--pr-divider)' }} />
          <button
            type="button"
            onClick={() => {
              const s = subjectMenu.subj;
              setSubjectMenu(null);
              void handleDeleteSubject(s);
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)]"
            style={{ color: 'var(--pr-error)' }}
          >
            <Trash2 className="w-3.5 h-3.5" /> Move to Recycle Bin
          </button>
        </div>
      )}

      {learningMenu && activeSection && (
        <div
          className="fixed z-[80] w-48 pr-panel-elevated py-1 text-xs shadow-xl border rounded-md"
          style={{
            left: learningMenu.x,
            top: learningMenu.y,
            backgroundColor: 'var(--pr-dropdown-bg)',
            borderColor: 'var(--pr-border)',
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => {
              const item = learningMenu.item;
              setLearningMenu(null);
              pushStudyNav({ section: activeSection.id, learningId: item.id, category: 'Notes', label: item.title });
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)]"
          >
            <FolderOpen className="w-3.5 h-3.5" /> Open
          </button>
          <button
            type="button"
            onClick={() => {
              const item = learningMenu.item;
              setLearningMenu(null);
              setMoveLearningTarget({ item, targetGroupId: getDefaultGroupForLearningItem(item) || '' });
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)]"
          >
            <FolderInput className="w-3.5 h-3.5" /> Move to Group...
          </button>
          <div className="my-1 border-t" style={{ borderColor: 'var(--pr-divider)' }} />
          <button
            type="button"
            onClick={() => {
              const item = learningMenu.item;
              setLearningMenu(null);
              void handleDeleteLearningItem(item);
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)]"
            style={{ color: 'var(--pr-error)' }}
          >
            <Trash2 className="w-3.5 h-3.5" /> Move to Recycle Bin
          </button>
        </div>
      )}

      {/* ============ MODALS ============ */}
      {/* Add / Edit Study Section Modal */}
      {sectionModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
          onMouseDown={async (e) => {
            if (e.target !== e.currentTarget) return;
            if (sectionModal.name.trim()) {
              const choice = await confirmUnsavedChanges({
                title: 'Discard Section Changes?',
                message: 'You have entered unsaved section details.',
                saveLabel: sectionModal.mode === 'create' ? 'Create Section' : 'Save Section',
              });
              if (choice === 'cancel') return;
              if (choice === 'save') {
                await handleSaveSectionModal({ preventDefault: () => {} } as React.FormEvent);
                return;
              }
            }
            setSectionModal(null);
          }}
        >
          <form
            onSubmit={handleSaveSectionModal}
            className="w-full max-w-md rounded-lg border p-4 space-y-3 text-xs"
            style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
          >
            <div className="flex items-center justify-between">
              <h4 className="font-display font-semibold text-sm">
                {sectionModal.mode === 'create' ? 'Add Study Hub Section' : 'Edit Section Details'}
              </h4>
              <button type="button" onClick={() => setSectionModal(null)} className="pr-icon-btn">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block mb-1 font-medium">Section Name *</label>
              <input
                type="text"
                required
                autoFocus
                value={sectionModal.name}
                onChange={(e) => setSectionModal({ ...sectionModal, name: e.target.value })}
                placeholder="e.g. Placements, Research Papers, Competitive Exams"
                className="pr-input w-full px-3 py-1.5 text-xs"
              />
            </div>

            <div>
              <label className="block mb-1 font-medium">Description (optional)</label>
              <input
                type="text"
                value={sectionModal.description}
                onChange={(e) => setSectionModal({ ...sectionModal, description: e.target.value })}
                placeholder="Brief summary of what belongs here"
                className="pr-input w-full px-3 py-1.5 text-xs"
              />
            </div>

            {sectionModal.mode === 'create' && (
              <div>
                <label className="block mb-1 font-medium">Workspace Template</label>
                <select
                  value={sectionModal.templateType}
                  onChange={(e) =>
                    setSectionModal({ ...sectionModal, templateType: e.target.value as StudySectionTemplate })
                  }
                  className="pr-input w-full px-2.5 py-1.5 text-xs"
                >
                  {TEMPLATE_OPTIONS.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] mt-1" style={{ color: 'var(--pr-text-secondary)' }}>
                  {TEMPLATE_OPTIONS.find((t) => t.value === sectionModal.templateType)?.desc}
                </p>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block mb-1 font-medium">Icon</label>
                <select
                  value={sectionModal.icon}
                  onChange={(e) => setSectionModal({ ...sectionModal, icon: e.target.value })}
                  className="pr-input w-full px-2 py-1.5 text-xs"
                >
                  {SECTION_ICONS.map((ic) => (
                    <option key={ic.id} value={ic.id}>
                      {ic.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block mb-1 font-medium">Accent Color</label>
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  {ACCENT_SWATCHES.map((sw) => (
                    <button
                      key={sw || 'default'}
                      type="button"
                      onClick={() => setSectionModal({ ...sectionModal, accentColor: sw })}
                      className="w-5 h-5 rounded-full border flex items-center justify-center"
                      style={{
                        backgroundColor: sw || 'var(--pr-accent)',
                        borderColor: sectionModal.accentColor === sw ? 'var(--pr-heading)' : 'var(--pr-border)',
                        borderWidth: sectionModal.accentColor === sw ? '2px' : '1px',
                      }}
                      title={sw ? sw : 'Theme Default'}
                    />
                  ))}
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setSectionModal(null)} className="pr-btn px-3 py-1.5 text-xs">
                Cancel
              </button>
              <button type="submit" className="pr-btn-accent px-4 py-1.5 text-xs">
                {sectionModal.mode === 'create' ? 'Create Section' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Section Properties Modal */}
      {sectionPropsTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setSectionPropsTarget(null);
          }}
        >
          <div
            className="w-full max-w-sm rounded-lg border p-4 space-y-2.5 text-xs"
            style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
          >
            <div className="flex items-center justify-between">
              <h4 className="font-display font-semibold text-sm">Section Properties</h4>
              <button type="button" onClick={() => setSectionPropsTarget(null)} className="pr-icon-btn">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-1.5">
              <div className="flex justify-between">
                <span style={{ color: 'var(--pr-text-secondary)' }}>Name</span>
                <span className="font-semibold">{sectionPropsTarget.name}</span>
              </div>
              <div className="flex justify-between">
                <span style={{ color: 'var(--pr-text-secondary)' }}>Template</span>
                <span className="capitalize">{sectionPropsTarget.templateType}</span>
              </div>
              <div className="flex justify-between">
                <span style={{ color: 'var(--pr-text-secondary)' }}>Groups</span>
                <span className="font-mono-tabular">{sectionPropsTarget.stats?.groupCount ?? 0}</span>
              </div>
              <div className="flex justify-between">
                <span style={{ color: 'var(--pr-text-secondary)' }}>Subjects</span>
                <span className="font-mono-tabular">{sectionPropsTarget.stats?.subjectCount ?? 0}</span>
              </div>
              <div className="flex justify-between">
                <span style={{ color: 'var(--pr-text-secondary)' }}>Units / Topics</span>
                <span className="font-mono-tabular">{sectionPropsTarget.stats?.unitCount ?? 0}</span>
              </div>
              <div className="flex justify-between">
                <span style={{ color: 'var(--pr-text-secondary)' }}>Managed Files</span>
                <span className="font-mono-tabular">{sectionPropsTarget.stats?.fileCount ?? 0}</span>
              </div>
              <div className="flex justify-between">
                <span style={{ color: 'var(--pr-text-secondary)' }}>Storage Used</span>
                <span className="font-mono-tabular">{formatBytes(sectionPropsTarget.stats?.totalBytes ?? 0)}</span>
              </div>
            </div>
            <div className="flex justify-end pt-1">
              <button type="button" onClick={() => setSectionPropsTarget(null)} className="pr-btn px-3 py-1 text-xs">
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Section Impact Modal */}
      {deleteSectionModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setDeleteSectionModal(null);
          }}
        >
          <div
            className="w-full max-w-md rounded-lg border p-4 space-y-3 text-xs"
            style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
          >
            <div className="flex items-center justify-between">
              <h4 className="font-display font-semibold text-sm">
                Move &quot;{deleteSectionModal.impact.section.name}&quot; to Recycle Bin?
              </h4>
              <button type="button" onClick={() => setDeleteSectionModal(null)} className="pr-icon-btn">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p style={{ color: 'var(--pr-text-secondary)' }}>
              Impact: <strong>{deleteSectionModal.impact.stats.groupCount}</strong> group(s),{' '}
              <strong>{deleteSectionModal.impact.stats.subjectCount}</strong> subject(s),{' '}
              <strong>{deleteSectionModal.impact.stats.unitCount}</strong> unit(s)/topic(s), and{' '}
              <strong>{deleteSectionModal.impact.stats.fileCount}</strong> file(s) (
              {formatBytes(deleteSectionModal.impact.stats.totalBytes)}).
            </p>

            {deleteSectionModal.impact.compatibleTargets.length > 0 &&
              (deleteSectionModal.impact.stats.subjectCount > 0 || deleteSectionModal.impact.stats.groupCount > 0) && (
                <div className="space-y-1.5">
                  <label className="block font-medium">Child Contents Handling</label>
                  <select
                    value={deleteSectionModal.moveChildrenToSectionId}
                    onChange={(e) =>
                      setDeleteSectionModal({ ...deleteSectionModal, moveChildrenToSectionId: e.target.value })
                    }
                    className="pr-input w-full px-2.5 py-1.5 text-xs"
                  >
                    <option value="">Move section and all contents to Recycle Bin together</option>
                    {deleteSectionModal.impact.compatibleTargets.map((t) => (
                      <option key={t.id} value={t.id}>
                        Move groups & subjects into &quot;{t.name}&quot; before deleting section
                      </option>
                    ))}
                  </select>
                </div>
              )}

            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setDeleteSectionModal(null)} className="pr-btn px-3 py-1.5 text-xs">
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDeleteSection()}
                className="pr-btn px-3.5 py-1.5 text-xs font-medium"
                style={{ backgroundColor: 'var(--pr-error)', color: '#fff', borderColor: 'transparent' }}
              >
                {deleteSectionModal.moveChildrenToSectionId ? 'Move Contents & Delete' : 'Move to Recycle Bin'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Restore Defaults Preview Modal */}
      {restorePreview && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setRestorePreview(null);
          }}
        >
          <div
            className="w-full max-w-md rounded-lg border p-4 space-y-3 text-xs"
            style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
          >
            <div className="flex items-center justify-between">
              <h4 className="font-display font-semibold text-sm">Restore Default Study Hub Sections</h4>
              <button type="button" onClick={() => setRestorePreview(null)} className="pr-icon-btn">
                <X className="w-4 h-4" />
              </button>
            </div>
            {restorePreview.sectionsToCreate.length === 0 &&
            restorePreview.sectionsToRestore.length === 0 &&
            restorePreview.groupsToCreate.length === 0 &&
            restorePreview.groupsToRestore.length === 0 ? (
              <p style={{ color: 'var(--pr-text-secondary)' }}>
                All built-in default Study Hub sections and groups are already present.
              </p>
            ) : (
              <div className="space-y-2">
                {restorePreview.sectionsToCreate.length > 0 && (
                  <div>
                    <div className="font-semibold">Sections to create:</div>
                    <ul className="list-disc pl-4" style={{ color: 'var(--pr-text-secondary)' }}>
                      {restorePreview.sectionsToCreate.map((s) => (
                        <li key={s.seedKey}>{s.name}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {restorePreview.sectionsToRestore.length > 0 && (
                  <div>
                    <div className="font-semibold">Sections to restore from Recycle Bin:</div>
                    <ul className="list-disc pl-4" style={{ color: 'var(--pr-text-secondary)' }}>
                      {restorePreview.sectionsToRestore.map((s) => (
                        <li key={s.id}>{s.name}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {(restorePreview.groupsToCreate.length > 0 || restorePreview.groupsToRestore.length > 0) && (
                  <div>
                    <div className="font-semibold">Groups to restore / create:</div>
                    <div style={{ color: 'var(--pr-text-secondary)' }}>
                      {restorePreview.groupsToCreate.length + restorePreview.groupsToRestore.length} default group(s)
                    </div>
                  </div>
                )}
              </div>
            )}
            {restorePreview.skippedConflicts.length > 0 && (
              <p className="text-[11px]" style={{ color: 'var(--pr-warning)' }}>
                {restorePreview.skippedConflicts.length} item(s) skipped due to name conflicts with your custom items.
              </p>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setRestorePreview(null)} className="pr-btn px-3 py-1.5 text-xs">
                Close
              </button>
              {(restorePreview.sectionsToCreate.length > 0 ||
                restorePreview.sectionsToRestore.length > 0 ||
                restorePreview.groupsToCreate.length > 0 ||
                restorePreview.groupsToRestore.length > 0) && (
                <button type="button" onClick={() => void handleApplyRestoreDefaults()} className="pr-btn-accent px-4 py-1.5 text-xs">
                  Apply Restore
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Group Modal */}
      {groupModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setGroupModal(null);
          }}
        >
          <form
            onSubmit={handleSaveGroupModal}
            className="w-full max-w-sm rounded-lg border p-4 space-y-3 text-xs"
            style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
          >
            <h4 className="font-display font-semibold text-sm">
              {groupModal.mode === 'create' ? 'Add Group' : 'Rename / Edit Group'}
            </h4>
            <input
              type="text"
              required
              autoFocus
              value={groupModal.name}
              onChange={(e) => setGroupModal({ ...groupModal, name: e.target.value })}
              placeholder="e.g. Semester 9, Mock Tests, Workshops"
              className="pr-input w-full px-3 py-1.5 text-xs"
            />
            <input
              type="text"
              value={groupModal.description}
              onChange={(e) => setGroupModal({ ...groupModal, description: e.target.value })}
              placeholder="Description (optional)"
              className="pr-input w-full px-3 py-1.5 text-xs"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setGroupModal(null)} className="pr-btn px-3 py-1.5 text-xs">
                Cancel
              </button>
              <button type="submit" className="pr-btn-accent px-4 py-1.5 text-xs">
                {groupModal.mode === 'create' ? 'Create Group' : 'Save'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Group Properties Modal */}
      {groupPropsTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setGroupPropsTarget(null);
          }}
        >
          <div
            className="w-full max-w-sm rounded-lg border p-4 space-y-2 text-xs"
            style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
          >
            <div className="flex items-center justify-between">
              <h4 className="font-display font-semibold text-sm">Group Properties</h4>
              <button type="button" onClick={() => setGroupPropsTarget(null)} className="pr-icon-btn">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex justify-between">
              <span style={{ color: 'var(--pr-text-secondary)' }}>Name</span>
              <span className="font-semibold">{groupPropsTarget.name}</span>
            </div>
            <div className="flex justify-between">
              <span style={{ color: 'var(--pr-text-secondary)' }}>Items</span>
              <span className="font-mono-tabular">{groupPropsTarget.subjectCount ?? 0}</span>
            </div>
            <div className="flex justify-between">
              <span style={{ color: 'var(--pr-text-secondary)' }}>Status</span>
              <span>{groupPropsTarget.archived ? 'Archived' : 'Active'}</span>
            </div>
            <div className="flex justify-end pt-1">
              <button type="button" onClick={() => setGroupPropsTarget(null)} className="pr-btn px-3 py-1 text-xs">
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Group Modal */}
      {deleteGroupModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setDeleteGroupModal(null);
          }}
        >
          <div
            className="w-full max-w-md rounded-lg border p-4 space-y-3 text-xs"
            style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
          >
            <h4 className="font-display font-semibold text-sm">
              Delete Group &quot;{deleteGroupModal.impact.group.name}&quot;?
            </h4>
            <p style={{ color: 'var(--pr-text-secondary)' }}>
              Contains {deleteGroupModal.impact.subjectCount} subject(s) and {deleteGroupModal.impact.learningItemCount} learning item(s).
            </p>
            {(deleteGroupModal.impact.subjectCount > 0 || deleteGroupModal.impact.learningItemCount > 0) &&
              deleteGroupModal.impact.targetGroups.length > 0 && (
                <select
                  value={deleteGroupModal.moveSubjectsToGroupId}
                  onChange={(e) =>
                    setDeleteGroupModal({ ...deleteGroupModal, moveSubjectsToGroupId: e.target.value })
                  }
                  className="pr-input w-full px-2.5 py-1.5 text-xs"
                >
                  <option value="">Move group and its items to Recycle Bin</option>
                  {deleteGroupModal.impact.targetGroups.map((tg) => (
                    <option key={tg.id} value={tg.id}>
                      Move items to &quot;{tg.name}&quot; first
                    </option>
                  ))}
                </select>
              )}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setDeleteGroupModal(null)} className="pr-btn px-3 py-1.5 text-xs">
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDeleteGroup()}
                className="pr-btn px-3.5 py-1.5 text-xs font-medium"
                style={{ backgroundColor: 'var(--pr-error)', color: '#fff', borderColor: 'transparent' }}
              >
                {deleteGroupModal.moveSubjectsToGroupId ? 'Move Items & Delete' : 'Move to Recycle Bin'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Subject Modal */}
      {subjectModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
          onMouseDown={async (e) => {
            if (e.target !== e.currentTarget) return;
            if (subjectModal.name.trim()) {
              const choice = await confirmUnsavedChanges({
                title: 'Discard Subject Changes?',
                message: 'You have entered unsaved subject details.',
                saveLabel: subjectModal.mode === 'create' ? 'Add Subject' : 'Save Subject',
              });
              if (choice === 'cancel') return;
              if (choice === 'save') {
                await handleSaveSubjectModal({ preventDefault: () => {} } as React.FormEvent);
                return;
              }
            }
            setSubjectModal(null);
          }}
        >
          <form
            onSubmit={handleSaveSubjectModal}
            className="w-full max-w-md rounded-lg border p-4 space-y-3 text-xs"
            style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
          >
            <h4 className="font-display font-semibold text-sm">
              {subjectModal.mode === 'create' ? 'Add Subject' : 'Edit Subject Details'}
            </h4>
            <input
              type="text"
              required
              autoFocus
              value={subjectModal.name}
              onChange={(e) => setSubjectModal({ ...subjectModal, name: e.target.value })}
              placeholder="Subject name (e.g. Digital Signal Processing)"
              className="pr-input w-full px-3 py-1.5 text-xs"
            />
            <input
              type="text"
              value={subjectModal.code}
              onChange={(e) => setSubjectModal({ ...subjectModal, code: e.target.value })}
              placeholder="Subject code (optional, e.g. EC3551)"
              className="pr-input w-full px-3 py-1.5 text-xs"
            />
            {subjectModal.mode === 'create' && (
              <div>
                <label className="block mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                  Initial Units / Topics (one per line, optional)
                </label>
                <textarea
                  value={subjectModal.unitsText}
                  onChange={(e) => setSubjectModal({ ...subjectModal, unitsText: e.target.value })}
                  rows={4}
                  className="pr-input w-full px-2.5 py-1.5 text-xs"
                />
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setSubjectModal(null)} className="pr-btn px-3 py-1.5 text-xs">
                Cancel
              </button>
              <button type="submit" className="pr-btn-accent px-4 py-1.5 text-xs">
                {subjectModal.mode === 'create' ? 'Add Subject' : 'Save'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Move Subject to Group / Section Modal */}
      {moveSubjectTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setMoveSubjectTarget(null);
          }}
        >
          <form
            onSubmit={handleMoveSubject}
            className="w-full max-w-sm rounded-lg border p-4 space-y-3 text-xs"
            style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
          >
            <h4 className="font-display font-semibold text-sm">
              Move &quot;{moveSubjectTarget.subj.name}&quot;
            </h4>
            <div>
              <label className="block mb-1 font-medium">Target Section</label>
              <select
                value={moveSubjectTarget.targetSectionId}
                onChange={(e) =>
                  setMoveSubjectTarget({
                    ...moveSubjectTarget,
                    targetSectionId: e.target.value,
                    targetGroupId: '',
                  })
                }
                className="pr-input w-full px-2.5 py-1.5 text-xs"
              >
                {sections
                  .filter((s) => !s.archived && s.templateType !== 'learning' && s.templateType !== 'files')
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
              </select>
            </div>
            {(() => {
              const targetGrps = groups.filter(
                (g) => g.sectionId === moveSubjectTarget.targetSectionId && !g.archived
              );
              if (targetGrps.length === 0) return null;
              return (
                <div>
                  <label className="block mb-1 font-medium">Target Group (optional)</label>
                  <select
                    value={moveSubjectTarget.targetGroupId}
                    onChange={(e) => setMoveSubjectTarget({ ...moveSubjectTarget, targetGroupId: e.target.value })}
                    className="pr-input w-full px-2.5 py-1.5 text-xs"
                  >
                    <option value="">Top-level (No group)</option>
                    {targetGrps.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                </div>
              );
            })()}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setMoveSubjectTarget(null)} className="pr-btn px-3 py-1.5 text-xs">
                Cancel
              </button>
              <button type="submit" className="pr-btn-accent px-4 py-1.5 text-xs">
                Move Subject
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Move Learning Item Group Modal */}
      {moveLearningTarget && activeSection && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setMoveLearningTarget(null);
          }}
        >
          <form
            onSubmit={handleMoveLearningItemGroup}
            className="w-full max-w-sm rounded-lg border p-4 space-y-3 text-xs"
            style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
          >
            <h4 className="font-display font-semibold text-sm">Move &quot;{moveLearningTarget.item.title}&quot;</h4>
            <select
              value={moveLearningTarget.targetGroupId}
              onChange={(e) => setMoveLearningTarget({ ...moveLearningTarget, targetGroupId: e.target.value })}
              className="pr-input w-full px-2.5 py-1.5 text-xs"
            >
              <option value="">Default Type Group</option>
              {activeSectionAllGroups
                .filter((g) => !g.archived)
                .map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
            </select>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setMoveLearningTarget(null)} className="pr-btn px-3 py-1.5 text-xs">
                Cancel
              </button>
              <button type="submit" className="pr-btn-accent px-4 py-1.5 text-xs">
                Move Item
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Add Learning Item Modal */}
      {addOtherOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
          onMouseDown={async (e) => {
            if (e.target !== e.currentTarget) return;
            if (otherTitle.trim() || otherProvider.trim() || otherTopic.trim()) {
              const choice = await confirmUnsavedChanges({
                title: 'Discard New Learning Item?',
                message: 'You have unsaved details in this form.',
                saveLabel: 'Save Item',
              });
              if (choice === 'cancel') return;
              if (choice === 'save') {
                await handleAddOtherItem({ preventDefault: () => {} } as React.FormEvent);
                return;
              }
            }
            setAddOtherOpen(false);
          }}
        >
          <form
            onSubmit={handleAddOtherItem}
            className="w-full max-w-md rounded-lg border p-4 space-y-3"
            style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
          >
            <h4 className="font-display font-semibold text-sm">Add Course, Skill, or Book</h4>
            <select
              value={otherType}
              onChange={(e) => setOtherType(e.target.value as LearningType)}
              className="pr-input w-full px-2.5 py-1.5 text-xs"
            >
              <option value="course">Course</option>
              <option value="skill">Skill</option>
              <option value="book">Book</option>
            </select>
            {activeSectionAllGroups.filter((g) => !g.archived).length > 0 && (
              <select
                value={otherGroupId}
                onChange={(e) => setOtherGroupId(e.target.value)}
                className="pr-input w-full px-2.5 py-1.5 text-xs"
              >
                <option value="">Auto-group by type</option>
                {activeSectionAllGroups
                  .filter((g) => !g.archived)
                  .map((g) => (
                    <option key={g.id} value={g.id}>
                      Group: {g.name}
                    </option>
                  ))}
              </select>
            )}
            <input
              type="text"
              required
              value={otherTitle}
              onChange={(e) => setOtherTitle(e.target.value)}
              placeholder="Title"
              className="pr-input w-full px-3 py-1.5 text-xs"
              autoFocus
            />
            <input
              type="text"
              value={otherProvider}
              onChange={(e) => setOtherProvider(e.target.value)}
              placeholder={otherType === 'book' ? 'Author (optional)' : 'Provider / Source (optional)'}
              className="pr-input w-full px-3 py-1.5 text-xs"
            />
            <input
              type="text"
              value={otherTopic}
              onChange={(e) => setOtherTopic(e.target.value)}
              placeholder="Current chapter / topic / milestone"
              className="pr-input w-full px-3 py-1.5 text-xs"
            />
            {otherType === 'book' && (
              <input
                type="number"
                min={1}
                value={otherTotalPages}
                onChange={(e) => setOtherTotalPages(e.target.value)}
                placeholder="Total pages (optional)"
                className="pr-input w-full px-3 py-1.5 text-xs font-mono-tabular"
              />
            )}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setAddOtherOpen(false)} className="pr-btn px-3 py-1.5 text-xs">
                Cancel
              </button>
              <button type="submit" className="pr-btn-accent px-4 py-1.5 text-xs">
                Save Item
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
