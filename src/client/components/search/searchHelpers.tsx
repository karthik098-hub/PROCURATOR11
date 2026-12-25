import React from 'react';
import {
  BookOpen,
  Calendar,
  CheckSquare,
  Compass,
  File as FileIcon,
  FileText,
  Folder,
  FolderKanban,
  HelpCircle,
  Layers,
  Lock,
  Palette,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  Trash2,
  Wallet,
  Wrench,
} from 'lucide-react';
import type { ModuleId, SearchPreviewFile, SearchResultItem } from '../../../shared/types';
import { parseSearchQuery } from '../../../shared/searchQueryParser';
import { api } from '../../api';
import type { NavigateOptions } from '../../context/ProcuratorContext';
import { BlocIcon } from '../bloc/BlocIcon';

export const ENTITY_TYPE_LABELS: Record<string, string> = {
  all: 'All',
  note: 'Notes',
  task: 'Tasks',
  event: 'Events',
  reminder: 'Reminders',
  activity: 'Planner',
  file: 'Files',
  folder: 'Folders',
  subject: 'Subjects',
  unit: 'Units',
  section: 'Sections',
  project: 'Projects',
  transaction: 'Money',
  resource: 'Resources',
  inventory: 'Tools',
  learning_item: 'Skills',
  future_plan: 'Future Plans',
  revision: 'Revisions',
  study_log: 'Activity Log',
  habit: 'Habits',
  bloc_chart: 'Charts',
  bloc_block: 'Blocks',
};

export function formatEntityTypeLabel(entityType: string): string {
  return ENTITY_TYPE_LABELS[entityType] || entityType.replace(/_/g, ' ');
}

export function formatSearchBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatSearchMoneyPaise(paise: number | null | undefined, currency = 'INR'): string {
  if (paise === null || paise === undefined || !Number.isFinite(paise)) return '';
  const symbol = currency === 'USD' ? '$' : currency === 'EUR' ? '€' : '₹';
  const sign = paise < 0 ? '-' : '';
  const abs = Math.abs(paise) / 100;
  return `${sign}${symbol}${abs.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function extractHighlightTerms(rawQuery: string): string[] {
  const parsed = parseSearchQuery(rawQuery);
  const rawTerms = [...parsed.phrases, ...parsed.freeTerms]
    .flatMap((t) =>
      parsed.phrases.includes(t)
        ? [t]
        : t
            .split(/\s+/)
            .map((w) => w.trim())
            .filter(Boolean)
    )
    .filter((w) => w.length >= 2);
  return Array.from(new Set(rawTerms)).slice(0, 8);
}

/**
 * Pure React highlight renderer (zero dangerouslySetInnerHTML).
 */
export const HighlightText: React.FC<{
  text: string;
  query: string;
  className?: string;
}> = ({ text, query, className }) => {
  const value = String(text || '');
  const terms = React.useMemo(() => extractHighlightTerms(query), [query]);

  if (!value || terms.length === 0) {
    return <span className={className}>{value}</span>;
  }

  const escaped = terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).filter(Boolean);
  if (escaped.length === 0) {
    return <span className={className}>{value}</span>;
  }

  const re = new RegExp(`(${escaped.join('|')})`, 'gi');
  const parts = value.split(re);
  const lowerSet = new Set(terms.map((t) => t.toLowerCase()));

  return (
    <span className={className}>
      {parts.map((part, i) =>
        lowerSet.has(part.toLowerCase()) ? (
          <mark
            key={i}
            className="rounded px-0.5 font-semibold"
            style={{
              backgroundColor: 'var(--pr-accent-subtle-bg)',
              color: 'var(--pr-accent)',
            }}
          >
            {part}
          </mark>
        ) : (
          <React.Fragment key={i}>{part}</React.Fragment>
        )
      )}
    </span>
  );
};

export function EntityTypeIcon({ entityType, className = 'w-4 h-4' }: { entityType: string; className?: string }) {
  switch (entityType) {
    case 'note':
      return <FileText className={className} />;
    case 'task':
      return <CheckSquare className={className} />;
    case 'event':
      return <Calendar className={className} />;
    case 'file':
      return <FileIcon className={className} />;
    case 'folder':
      return <Folder className={className} />;
    case 'subject':
    case 'unit':
    case 'section':
      return <BookOpen className={className} />;
    case 'project':
      return <FolderKanban className={className} />;
    case 'transaction':
      return <Wallet className={className} />;
    case 'inventory':
      return <Wrench className={className} />;
    case 'future_plan':
      return <Compass className={className} />;
    case 'bloc_chart':
    case 'bloc_block':
      return <BlocIcon className={className} />;
    default:
      return <Layers className={className} />;
  }
}

export interface PaletteCommand {
  id: string;
  label: string;
  subtitle: string;
  keywords: string;
  shortcut?: string;
  icon: React.ReactNode;
  run: () => void | Promise<void>;
}

export interface SearchCommandContext {
  navigate: (moduleId: ModuleId, opts?: NavigateOptions) => void;
  openQuickCreate: (initialType?: string | null) => void;
  setSearchOpen: (open: boolean) => void;
  setAdvancedSearchOpen: (open: boolean) => void;
  setRecycleBinOpen: (open: boolean) => void;
  setHistoryOpen: (open: boolean) => void;
  setSearchPreviewFile: (f: SearchPreviewFile | null) => void;
  setSearchRestoreContext: (ctx: { query: string; type: string } | null) => void;
  lockApp: () => Promise<void>;
  appLockEnabled: boolean;
  toast: (msg: string, tone?: 'info' | 'success' | 'error' | 'warning') => void;
}

export function buildPaletteCommands(ctx: SearchCommandContext): PaletteCommand[] {
  const cmds: PaletteCommand[] = [
    {
      id: 'cmd-new-task',
      label: 'New task',
      subtitle: 'Open Quick Create for a new task',
      keywords: 'create add task todo',
      icon: <Plus className="w-4 h-4" />,
      run: () => ctx.openQuickCreate('Task'),
    },
    {
      id: 'cmd-new-event',
      label: 'New event',
      subtitle: 'Schedule a calendar event',
      keywords: 'create add calendar event schedule',
      icon: <Calendar className="w-4 h-4" />,
      run: () => ctx.openQuickCreate('Event'),
    },
    {
      id: 'cmd-new-reminder',
      label: 'New reminder',
      subtitle: 'Create a notification reminder',
      keywords: 'create add reminder alarm notification',
      icon: <Plus className="w-4 h-4" />,
      run: () => ctx.openQuickCreate('Reminder'),
    },
    {
      id: 'cmd-new-note',
      label: 'New note',
      subtitle: 'Create a new page in General Notes',
      keywords: 'create add note page markdown',
      icon: <FileText className="w-4 h-4" />,
      run: () => ctx.openQuickCreate('Note'),
    },
    {
      id: 'cmd-new-chart',
      label: 'New chart (Bloc)',
      subtitle: 'Create a visual block diagram & 3D graph in Bloc',
      keywords: 'create add bloc chart diagram graph flowchart',
      icon: <BlocIcon className="w-4 h-4" />,
      run: () => ctx.openQuickCreate('Chart'),
    },
    {
      id: 'cmd-import-chart',
      label: 'Import chart (Bloc)',
      subtitle: 'Import an editable HTML or .bloc.json chart into Bloc',
      keywords: 'import bloc chart html json diagram ai prompt',
      icon: <BlocIcon className="w-4 h-4" />,
      run: () => ctx.navigate('bloc', { label: 'Bloc', params: { openImport: '1' } }),
    },
    {
      id: 'cmd-new-project',
      label: 'New project',
      subtitle: 'Create a project workspace',
      keywords: 'create add project',
      icon: <FolderKanban className="w-4 h-4" />,
      run: () => ctx.openQuickCreate('Project'),
    },
    {
      id: 'cmd-record-expense',
      label: 'Record expense / transaction',
      subtitle: 'Log a financial entry in Money Manager',
      keywords: 'create add money expense income transaction budget spend',
      icon: <Wallet className="w-4 h-4" />,
      run: () => ctx.openQuickCreate('Expense'),
    },
    {
      id: 'cmd-open-advanced-search',
      label: 'Open Advanced Search',
      subtitle: 'Full-screen filter builder, saved presets & preview pane',
      keywords: 'search filter query presets full screen',
      shortcut: 'Ctrl+Shift+F',
      icon: <Search className="w-4 h-4" />,
      run: () => ctx.setAdvancedSearchOpen(true),
    },
    {
      id: 'cmd-nav-home',
      label: 'Open Home Dashboard',
      subtitle: 'Go to Home Overview & Widgets',
      keywords: 'home dashboard overview',
      icon: <Compass className="w-4 h-4" />,
      run: () => ctx.navigate('home'),
    },
    {
      id: 'cmd-nav-planner',
      label: 'Open Planner & Task Manager',
      subtitle: 'Tasks, calendar events, daily plan & activities',
      keywords: 'planner tasks calendar schedule',
      icon: <CheckSquare className="w-4 h-4" />,
      run: () => ctx.navigate('planner'),
    },
    {
      id: 'cmd-nav-reminders',
      label: 'Open Reminders',
      subtitle: 'Recurring & upcoming notification reminders',
      keywords: 'reminders notifications',
      icon: <Sparkles className="w-4 h-4" />,
      run: () => ctx.navigate('reminders'),
    },
    {
      id: 'cmd-nav-notes',
      label: 'Open General Notes',
      subtitle: 'Notes canvas, math & notebooks',
      keywords: 'notes notebook canvas latex',
      icon: <FileText className="w-4 h-4" />,
      run: () => ctx.navigate('notes'),
    },
    {
      id: 'cmd-nav-bloc',
      label: 'Open Bloc (Charts)',
      subtitle: 'Visual block diagrams and interactive 3D graph space',
      keywords: 'bloc charts diagram graph 3d spheres arrows',
      icon: <BlocIcon className="w-4 h-4" />,
      run: () => ctx.navigate('bloc'),
    },
    {
      id: 'cmd-nav-study',
      label: 'Open Academics / Study Hub',
      subtitle: 'Subjects, syllabus units, files & folders',
      keywords: 'study hub academics subjects folders files',
      icon: <BookOpen className="w-4 h-4" />,
      run: () => ctx.navigate('study-hub'),
    },
    {
      id: 'cmd-nav-projects',
      label: 'Open Projects',
      subtitle: 'Project workspaces & artifacts',
      keywords: 'projects workspace',
      icon: <FolderKanban className="w-4 h-4" />,
      run: () => ctx.navigate('projects'),
    },
    {
      id: 'cmd-nav-money',
      label: 'Open Money Manager',
      subtitle: 'Accounts, transactions, analytics & categories',
      keywords: 'money manager finance accounts transactions expenses analytics',
      icon: <Wallet className="w-4 h-4" />,
      run: () => ctx.navigate('money-manager'),
    },
    {
      id: 'cmd-nav-appearance',
      label: 'Change Theme / Appearance',
      subtitle: 'Open Adaptive Colour Engine & Custom Theme settings',
      keywords: 'theme appearance color dark light hex accent contrast',
      icon: <Palette className="w-4 h-4" />,
      run: () => ctx.navigate('settings', { params: { settingsTab: 'appearance' } }),
    },
    {
      id: 'cmd-nav-shortcuts',
      label: 'Open Keyboard Shortcuts & Search Settings',
      subtitle: 'Customize hotkeys, confirmations & search indexing',
      keywords: 'keyboard shortcuts settings search indexing history',
      icon: <Settings className="w-4 h-4" />,
      run: () => ctx.navigate('settings', { params: { settingsTab: 'shortcuts' } }),
    },
    {
      id: 'cmd-open-recycle-bin',
      label: 'Open Central Recycle Bin',
      subtitle: 'Restore or permanently purge deleted items',
      keywords: 'recycle bin trash deleted restore',
      icon: <Trash2 className="w-4 h-4" />,
      run: () => ctx.setRecycleBinOpen(true),
    },
    {
      id: 'cmd-open-history',
      label: 'Open Change History',
      subtitle: 'Inspect or undo recent workspace changes',
      keywords: 'change history undo redo audit',
      icon: <HelpCircle className="w-4 h-4" />,
      run: () => ctx.setHistoryOpen(true),
    },
    {
      id: 'cmd-rebuild-search-index',
      label: 'Rebuild Search Index',
      subtitle: 'Refresh SQLite FTS5 workspace and document index',
      keywords: 'rebuild search index fts5 reindex refresh',
      icon: <RefreshCw className="w-4 h-4" />,
      run: async () => {
        try {
          const res = await api.post<{ indexedCount: number; durationMs: number }>('/api/search/rebuild', {});
          ctx.toast(`Search index rebuilt (${res.indexedCount} items in ${res.durationMs}ms)`, 'success');
        } catch (err) {
          ctx.toast(err instanceof Error ? err.message : 'Rebuild failed', 'error');
        }
      },
    },
  ];

  if (ctx.appLockEnabled) {
    cmds.push({
      id: 'cmd-lock-app',
      label: 'Lock App',
      subtitle: 'Lock Procurator immediately and clear protected memory',
      keywords: 'lock pin security app',
      shortcut: 'Ctrl+Alt+L',
      icon: <Lock className="w-4 h-4" />,
      run: () => ctx.lockApp(),
    });
  }

  return cmds;
}

export async function openSearchResult(
  item: SearchResultItem,
  ctx: SearchCommandContext,
  opts: { query?: string; type?: string; openFileDirectly?: boolean; keepPaletteOpen?: boolean } = {}
): Promise<void> {
  const { openFileDirectly = true, query = '', type = 'all' } = opts;

  // Direct opening of managed files in the built-in AuthenticatedFileViewerModal
  if (item.entityType === 'file' && openFileDirectly) {
    try {
      const meta = await api.get<SearchPreviewFile>(`/api/files/${encodeURIComponent(item.entityId)}/meta`);
      ctx.setSearchOpen(false);
      ctx.setSearchPreviewFile(meta);
      return;
    } catch {
      ctx.setSearchOpen(false);
      ctx.setSearchPreviewFile({
        id: item.entityId,
        displayName: item.title,
        mimeType: 'application/octet-stream',
        sizeBytes: item.sizeBytes ?? undefined,
        category: item.category,
      });
      return;
    }
  }

  ctx.setSearchOpen(false);

  const deepLink = item.deepLink || ({} as SearchResultItem['deepLink']);
  const params: Record<string, string | null | undefined> = {
    ...(deepLink.params || {}),
  };
  if (deepLink.section) params.sectionId = String(deepLink.section);
  if (deepLink.tab) params.tab = String(deepLink.tab);
  if (typeof deepLink.folderId === 'string' && deepLink.folderId) params.folderId = deepLink.folderId;
  if (typeof deepLink.date === 'string' && deepLink.date) params.date = deepLink.date;
  if (deepLink.line) params.line = String(deepLink.line);
  const rawDeep = deepLink as Record<string, unknown>;
  if (typeof rawDeep.chartId === 'string' && rawDeep.chartId) params.chartId = rawDeep.chartId;
  if (typeof rawDeep.blockId === 'string' && rawDeep.blockId) params.blockId = rawDeep.blockId;

  const targetEntityId =
    (item.entityType === 'bloc_block' || item.entityType === 'bloc_chart') && params.chartId
      ? params.chartId
      : item.entityId;

  ctx.navigate(item.module as ModuleId, {
    entityId: targetEntityId,
    label: item.title,
    params: Object.keys(params).length > 0 ? params : undefined,
    fromSearch: { query, type },
  });
}
