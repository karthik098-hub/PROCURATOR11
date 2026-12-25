export type ActivityRelationshipType = 'academic' | 'project' | 'revision' | 'general';

export interface ActivityCategoryRelationConfig {
  allowTaskLink?: boolean;
  allowResourceLink?: boolean;
  allowQuestionsAttempted?: boolean;
  productive?: boolean;
}

export interface ActivityCategoryRecord {
  id: string;
  parentId: string | null;
  internalKey: string | null;
  name: string;
  color: string;
  icon: string;
  relationshipType: ActivityRelationshipType;
  relationConfig: ActivityCategoryRelationConfig;
  sortOrder: number;
  isDefault: boolean;
  pinned: boolean;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
  // Computed usage stats when queried via list endpoint
  sessionCount?: number;
  totalDurationSec?: number;
  lastUsedAt?: string | null;
}

export interface ActivityCategoryTreeNode extends ActivityCategoryRecord {
  subcategories: ActivityCategoryRecord[];
}

export interface ActivityIconOption {
  id: string;
  label: string;
}

export const ACTIVITY_ICON_OPTIONS: readonly ActivityIconOption[] = [
  { id: 'book-open', label: 'Book / Study' },
  { id: 'pen-tool', label: 'Problem Solving' },
  { id: 'folder-kanban', label: 'Project' },
  { id: 'refresh-cw', label: 'Revision' },
  { id: 'sparkles', label: 'General / Skills' },
  { id: 'code', label: 'Coding' },
  { id: 'cpu', label: 'Hardware / Lab' },
  { id: 'flask-conical', label: 'Experiment' },
  { id: 'compass', label: 'Research' },
  { id: 'layers', label: 'Coursework' },
  { id: 'target', label: 'Practice / Goal' },
  { id: 'briefcase', label: 'Work / Admin' },
  { id: 'clock', label: 'Focus Session' },
  { id: 'file-text', label: 'Writing / Docs' },
  { id: 'graduation-cap', label: 'Exam Prep' },
] as const;

export const ACTIVITY_COLOR_PRESETS: readonly string[] = [
  '#3b82f6', // Blue
  '#8b5cf6', // Violet
  '#10b981', // Emerald
  '#f59e0b', // Amber
  '#ec4899', // Pink
  '#06b6d4', // Cyan
  '#ef4444', // Red
  '#84cc16', // Lime
  '#f97316', // Orange
  '#6366f1', // Indigo
  '#14b8a6', // Teal
  '#64748b', // Slate
] as const;

export interface DefaultActivityCategorySeed {
  seedKey: string;
  id: string;
  internalKey: string;
  name: string;
  color: string;
  icon: string;
  relationshipType: ActivityRelationshipType;
  relationConfig: ActivityCategoryRelationConfig;
  sortOrder: number;
  isDefault: boolean;
  pinned: boolean;
}

export const DEFAULT_ACTIVITY_CATEGORIES: readonly DefaultActivityCategorySeed[] = [
  {
    seedKey: 'activity-cat-study',
    id: 'act-cat-study',
    internalKey: 'study',
    name: 'Study',
    color: '#3b82f6',
    icon: 'book-open',
    relationshipType: 'academic',
    relationConfig: {
      allowTaskLink: true,
      allowResourceLink: true,
      allowQuestionsAttempted: false,
      productive: true,
    },
    sortOrder: 10,
    isDefault: true,
    pinned: true,
  },
  {
    seedKey: 'activity-cat-problem-solving',
    id: 'act-cat-problem-solving',
    internalKey: 'problem_solving',
    name: 'Problem Solving',
    color: '#8b5cf6',
    icon: 'pen-tool',
    relationshipType: 'academic',
    relationConfig: {
      allowTaskLink: true,
      allowResourceLink: true,
      allowQuestionsAttempted: true,
      productive: true,
    },
    sortOrder: 20,
    isDefault: false,
    pinned: true,
  },
  {
    seedKey: 'activity-cat-project',
    id: 'act-cat-project',
    internalKey: 'project',
    name: 'Project',
    color: '#10b981',
    icon: 'folder-kanban',
    relationshipType: 'project',
    relationConfig: {
      allowTaskLink: true,
      allowResourceLink: true,
      allowQuestionsAttempted: false,
      productive: true,
    },
    sortOrder: 30,
    isDefault: false,
    pinned: true,
  },
  {
    seedKey: 'activity-cat-revision',
    id: 'act-cat-revision',
    internalKey: 'revision',
    name: 'Revision',
    color: '#f59e0b',
    icon: 'refresh-cw',
    relationshipType: 'revision',
    relationConfig: {
      allowTaskLink: true,
      allowResourceLink: true,
      allowQuestionsAttempted: false,
      productive: true,
    },
    sortOrder: 40,
    isDefault: false,
    pinned: true,
  },
  {
    seedKey: 'activity-cat-other',
    id: 'act-cat-other',
    internalKey: 'other',
    name: 'Other',
    color: '#64748b',
    icon: 'sparkles',
    relationshipType: 'general',
    relationConfig: {
      allowTaskLink: true,
      allowResourceLink: true,
      allowQuestionsAttempted: false,
      productive: true,
    },
    sortOrder: 50,
    isDefault: false,
    pinned: false,
  },
] as const;

export function legacyKindToDefaultCategoryId(kind: string | null | undefined): string {
  switch (String(kind || '').toLowerCase()) {
    case 'study':
      return 'act-cat-study';
    case 'problem_solving':
      return 'act-cat-problem-solving';
    case 'project':
      return 'act-cat-project';
    case 'revision':
      return 'act-cat-revision';
    default:
      return 'act-cat-other';
  }
}

export function deriveLegacyKindFromCategory(
  cat: Pick<ActivityCategoryRecord, 'internalKey' | 'relationshipType'> | null | undefined,
  fallbackKind?: string | null
): 'study' | 'problem_solving' | 'project' | 'revision' | 'other' {
  if (cat?.internalKey === 'study') return 'study';
  if (cat?.internalKey === 'problem_solving') return 'problem_solving';
  if (cat?.internalKey === 'project') return 'project';
  if (cat?.internalKey === 'revision') return 'revision';
  if (cat?.internalKey === 'other') return 'other';
  if (cat?.relationshipType === 'academic') return 'study';
  if (cat?.relationshipType === 'project') return 'project';
  if (cat?.relationshipType === 'revision') return 'revision';
  if (
    fallbackKind === 'study' ||
    fallbackKind === 'problem_solving' ||
    fallbackKind === 'project' ||
    fallbackKind === 'revision' ||
    fallbackKind === 'other'
  ) {
    return fallbackKind;
  }
  return 'other';
}
