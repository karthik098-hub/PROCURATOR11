import crypto from 'node:crypto';
import dns from 'node:dns';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import express, { type Request, type Response, type Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { LanSyncListenerManager } from './lanSyncListener';
import { mountLanSyncRoutes } from './lanSyncRoutes';
import {
  buildRevisionOccurrences,
  isSafeHttpUrl,
  multiplyQuantityRatePaise,
  stripHtmlToPlainText,
  todayLocalDate,
} from '../shared/domainLogic';
import { classifyLinkProvider, normalizeSafeHttpUrl, suggestOfflineLinkTitle } from '../shared/linkProviders';
import { classifyReaderKind, isDangerousExternalOpenFile } from '../shared/filePreview';
import { buildRemindersCsv, describeRecurrence } from '../shared/reminderEngine';
import { computeResumedDeadlineIso } from '../shared/notificationScheduleEngine';
import {
  buildOverdueSummaryAndReconcileOnOpen,
  cancelTestOfflineNotification,
  executeScheduledNotificationAction,
  getNotificationSchedulerStatus,
  reconcileOfflineNotificationSchedules,
  scheduleTestOfflineNotification,
} from './offlineNotificationService';
import { extractNotePlainText, normalizeNoteDocument } from '../shared/noteLayout';
import { inspectImageBinary, NOTE_IMAGE_MAX_BYTES } from '../shared/imageValidation';
import {
  COLOR_ENGINE_ALGORITHM_VERSION,
  deriveAppearanceConfigFromTheme,
  resolveAppearance,
  resolveCanonicalActiveThemeId,
  validateAppearancePatch,
  validateThemeImport,
} from '../shared/adaptiveColorEngine';
import { computeAnalyticsDashboard, serializeAnalyticsCsv } from '../shared/analyticsEngine';
import type {
  ActiveTimeSegment,
  AnalyticsAcademicScope,
  AnalyticsCompareMode,
  AnalyticsGranularity,
  AnalyticsQueryFilters,
  AnalyticsRangePreset,
  AnalyticsTargetMetric,
  AnalyticsTargetPeriod,
  AnalyticsTargetRecord,
  AnalyticsTargetScopeType,
  ProgressSnapshotRecord,
} from '../shared/analyticsTypes';
import {
  ALLOWED_THEME_TOKEN_KEYS,
  DEFAULT_DARK_TOKENS,
  DEFAULT_LIGHT_TOKENS,
  DEFAULT_PREFERENCES,
} from '../shared/themes';
import type { LockScreenAppearance } from '../shared/securityTypes';
import type { ActivityCategory, CategoryScope, TrackedWorkKind } from '../shared/types';
import type {
  AppPreferences,
  LinkableEntityType,
  NoteCanvasObject,
  NoteDocumentPayload,
  NoteRecord,
  RecycleBinItem,
  StorageStats,
  ThemeRecord,
} from '../shared/types';
import {
  ActivityCategoryServiceError,
  buildCanonicalActivityLookupMaps,
  createActivityCategory,
  listActivityCategories,
  mapSessionRecord,
  mergeActivityCategories,
  reorderActivityCategories,
  resolveActivityCategorySelection,
  serializeActivityLogCsv,
  updateActivityCategory,
} from './activityCategoryService';
import {
  createCategory,
  deleteCategory,
  getCategoryImpact,
  isValidCategoryScope,
  listCategories,
  mergeCategory,
  previewCategoryMerge,
  previewRestoreDefaults,
  reorderCategories,
  resolveActiveCategory,
  restoreDefaults,
  ServiceError,
  updateCategory,
} from './categoryService';
import { newId, nowIso, ProcuratorDatabase, resolveSafeManagedPath } from './db';
import {
  commitBlocImport,
  createBlocChart,
  createBlocFolder,
  createBlocSnapshot,
  deleteBlocTemplate,
  detectBlocInManagedHtmlFile,
  duplicateBlocChart,
  getBlocChart,
  getBlocGraphDefaultPreferences,
  hydrateBlocDocumentForExport,
  listBlocCharts,
  listBlocFolders,
  listBlocSnapshots,
  listBlocTemplates,
  permanentDeleteBlocChart,
  previewBlocImport,
  restoreBlocChart,
  restoreBlocSnapshotAsCopy,
  saveChartAsBlocTemplate,
  softDeleteBlocChart,
  softDeleteBlocFolder,
  updateBlocChart,
  updateBlocChartViewport,
  updateBlocFolder,
  updateBlocGraphDefaultPreferences,
} from './blocService';
import {
  createAndLinkNoteForComponent,
  getComponentNoteCounts,
  linkNotesToComponent,
  listLinkedComponentsForNote,
  listLinkedNotesForComponent,
  removeAllComponentNoteLinksForComponent,
  syncEntityLinkRemovalToComponentNoteLink,
  unlinkNoteFromComponent,
} from './componentNotesService';
import {
  bulkMoveItemsToToolbox,
  commitInventoryImport,
  convertMultipleToSingle,
  convertSingleToMultiple,
  createInventoryItem,
  createToolbox,
  deleteToolboxSafely,
  duplicateToolboxEmptyStructure,
  exportInventoryCsv,
  exportInventoryPortableJson,
  getInventoryItemById,
  listAllInventoryItems,
  listInventoryImportBatches,
  listMovements,
  listToolboxes,
  performStockMovement,
  previewInventoryImport,
  recordMovement,
  rollbackInventoryImport,
  searchInventory,
  syncItemTotalsFromLots,
  updateInventoryItemFull,
  updateToolbox,
} from './inventoryService';
import {
  allocateStockToProject,
  confirmLegacyResourceLink,
  consumeAllocationStock,
  countActiveProjectAllocations,
  disposeProjectAllocations,
  editAllocationQuantity,
  listProjectAllocations,
  returnAllocationStock,
  reverseConsumeAllocation,
  transferAllocationToProject,
} from './inventoryAllocationService';
import {
  exportBlocCsv,
  exportBlocDot,
  exportBlocDrawioXml,
  exportBlocEditable2DHtml,
  exportBlocJson,
  exportBlocMermaid,
  exportBlocOffline3DHtml,
  exportBlocSvg,
} from '../shared/blocExporters';
import {
  buildIcsExport,
  bulkUpdateTasks,
  checkEventConflicts,
  commitIcsImport,
  createEntityReminders,
  createSavedPlanningFilter,
  createTaskSubtask,
  deleteSavedPlanningFilter,
  deleteTaskSubtask,
  getCalendarRangeFeed,
  getDailyPlanningSnapshot,
  hydrateEventsWithMeta,
  hydrateTasksWithMeta,
  listEntityReminders,
  listSavedPlanningFilters,
  listTaskSubtasks,
  mapEventRow,
  previewIcsImport,
  reorderTaskSubtasks,
  sanitizeLinksArray,
  sanitizeOptionalUrl,
  updateTaskSubtask,
  upsertEventOccurrenceState,
} from './planningService';
import {
  getEventCategoryColor,
  isStrictValidIsoDate,
  normalizeTaskPriority,
  normalizeTaskStatus,
} from '../shared/dateTimeEngine';
import {
  buildSandboxedHtmlDocument,
  buildSanitizedSvgDocument,
  cleanupAbandonedUploadSessions,
  DocumentReaderError,
  finalizeStagedFileToManaged,
  getAvailableStorageBytes,
  getEpubChapter,
  getEpubMeta,
  getSlideByIndex,
  getSlidesMeta,
  getSpreadsheetMeta,
  getSpreadsheetRows,
  MAX_UPLOAD_FILE_BYTES,
  MIN_FREE_STORAGE_BUFFER_BYTES,
  parseWordDocument,
  readDocumentEmbeddedAsset,
  readHexChunk,
  readTextChunk,
  RECOMMENDED_UPLOAD_CHUNK_BYTES,
  searchPresentationSlides,
  searchSpreadsheet,
  searchTextFileStreaming,
  sniffFileSignatureAndKind,
} from './documentReaderService';
import { ZipReaderError } from './zipReader';
import {
  clearPreviewCache,
  detectLibreOfficeExecutable,
  getPresentationCapabilities,
  getPreviewCacheStats,
  renderPresentationToCachedPdf,
} from './presentationRenderService';
import {
  endGuiSession,
  listQuickAccessEntries,
  listSessionQuickAccess,
  recordGuiSessionEngagement,
  recordGuiSessionVisit,
  recordQuickAccessVisit,
  removeQuickAccessEntry,
  removeSessionRecommendation,
  reorderPinnedQuickAccess,
  resetLastSessionRecommendations,
  resetQuickAccessHistory,
  setQuickAccessHidden,
  setQuickAccessPinned,
  startOrResumeGuiSession,
  type QuickAccessPinInput,
  type QuickAccessVisitInput,
} from './quickAccessService';
import { globalOperationCoordinator } from './operationCoordinator';
import {
  clearSearchHistory,
  createSearchPreset,
  deleteSearchHistoryEntry,
  deleteSearchPreset,
  executeAdvancedSearch,
  getSearchIndexStatus,
  listSearchHistory,
  listSearchPresets,
  rebuildSearchIndex,
  recordSearchHistory,
  updateSearchPreset,
} from './searchIndexService';
import {
  BIN_TABLE_MAP,
  buildManagedFolderPath,
  buildNoteFolderPath,
  cleanupUnreferencedBlobs,
  emptyRecycleBin,
  getRichBinItems,
  permanentlyDeleteBinItems,
  permanentlyDeleteManagedSelection,
  restoreBinItem,
  softDeleteManagedSelection,
  softDeleteNoteFolder,
  undoDeletionBatch,
  type RestoreRequest,
} from './deletionService';
import {
  bulkDeleteTransactions,
  bulkReclassifyTransactions,
  createAccount,
  createTransaction,
  deleteAccount,
  deleteTransaction,
  duplicateTransaction,
  exportTransactionsData,
  getAccountImpact,
  getAccountTransactions,
  getTransactionImpact,
  listAccounts,
  listGroupedTransactions,
  listTransactions,
  mapTransactionRow,
  previewAccountReassignment,
  updateAccount,
  updateTransaction,
} from './financeService';
import {
  ALLOWED_LINKABLE_TYPES,
  buildCanonicalAcademicMaps,
  createEntityLink,
  evaluateDueReminders,
  getDeliveriesForReminder,
  getExpandedOccurrences,
  getIdempotentResponse,
  getLinksForEntity,
  getReminderNotificationHistory,
  getReminderOccurrencesForSeriesPage,
  getReminderSeriesSummaries,
  getTaskOccurrencesForSeriesPage,
  getTaskSeriesSummaries,
  isValidHHMM,
  isValidLocalDate,
  isVaultEntityId,
  linkReminderToTask,
  mapReminderRow,
  mapTaskRow,
  normalizeMissedPolicy,
  REMINDER_SOURCE_TYPES,
  saveIdempotentResponse,
  shiftDateTimeMinutes,
  suppressRemindersForDeletedSource,
  syncRelativeRemindersForSource,
  syncRemindersOnTaskCompletionChange,
  triggerReminderNotificationNow,
  unlinkReminderFromTask,
  upsertReminderOccurrenceState,
  upsertTaskOccurrenceState,
} from './integrationService';
import {
  applyRestoreStudyDefaults,
  createMaterialCategory,
  createStudyGroup,
  createStudySection,
  getStudyGroupImpact,
  getStudySectionImpact,
  listMaterialCategories,
  listStudyGroups,
  listStudySections,
  mapAcademicSubjectRow,
  mapAcademicUnitRow,
  moveAcademicSubject,
  previewApplyMaterialCategoryToSection,
  previewRestoreStudyDefaults,
  reorderMaterialCategories,
  reorderStudyGroups,
  reorderStudySections,
  resolveSectionForSubjectScope,
  softDeleteAcademicSubject,
  softDeleteAcademicUnit,
  softDeleteMaterialCategory,
  softDeleteStudyGroup,
  softDeleteStudySection,
  updateMaterialCategory,
  updateStudyGroup,
  updateStudySection,
} from './studyHubService';
import { loadAuthoritativeAnalyticsDashboard, mapAnalyticsTargetRow, mapSnapshotRow } from './analyticsLoader';
import { createMcpRouters } from './mcpRoutes';
import { APP_BUILD_DATE, APP_CHANNEL, APP_NAME, APP_VERSION } from '../shared/version';
import {
  createVerifiedBackupFile,
  listBackupArchives,
  restoreBackupArchive,
  restoreBackupFileOnDisk,
  verifyBackupArchive,
  verifyBackupFileOnDisk,
  type AnyBackupArchive,
} from './backupService';
import { createAppLockGuard, mountSecurityRoutes } from './securityRoutes';
import { SecurityService } from './securityService';
import { mountStartupRoutes } from './startupService';
import {
  checkForGitHubRelease,
  clearStoredGithubToken,
  createPreUpdateRecoveryBackup,
  downloadReleaseInstaller,
  getStoredGithubToken,
  getUpdateDownloadProgress,
  hasGithubTokenConfigured,
  listStagedUpdatePackages,
  setStoredGithubToken,
} from './updateService';
import {
  buildZipBuffer,
  bulkCopyEntries,
  bulkMoveEntries,
  collectArchiveEntriesForSelection,
  detectTargetConflicts,
  ensureRelativeFolderChain,
  executeHistoryRedo,
  executeHistoryUndo,
  generateKeepBothName,
  isVaultRestrictedOwner,
  listCompatibleDestinations,
  listZipEntriesFromFile,
  sanitizeSingleSegmentName,
  type ConflictResolutionMap,
  type LogChangeFn,
} from './fileOpsService';
import {
  applyProjectTemplateDefaults,
  assertNoSecretsInTexts,
  buildLivingReportForProject,
  buildPortableProjectArchiveZip,
  buildProjectReportDocxBuffer,
  ensureProjectFolderPresets,
  getProjectWorkspaceBundle,
  listProjectJournalEntries,
  mapAdaptiveProjectRow,
  mapExperimentRow,
  mapJournalRow,
  mapReportSectionRow,
  mapReportSnapshotRow,
  mapResourceLinkRow,
  mapTestResultRow,
  mapVersionRow,
  recordProjectActivity,
  syncLegacyLogsSummaryFromJournal,
  syncProjectDomains,
  syncProjectSubcategories,
  touchProjectActivityTimestamp,
} from './projectService';
import {
  mergeDomainSpecs,
  mergeOverviewData,
  normalizeDomainIds,
  PROJECT_TEMPLATES,
  type ProjectAiAssistRecord,
  type ProjectMilestone,
} from '../shared/projectTypes';

function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function isPrivateOrReservedIp(ip: string): boolean {
  if (!ip) return true;
  if (ip === '::1' || ip === 'localhost') return true;
  if (ip.startsWith('::ffff:')) {
    ip = ip.substring(7);
  }
  const parts = ip.split('.').map(Number);
  if (parts.length === 4 && parts.every((p) => !isNaN(p) && p >= 0 && p <= 255)) {
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
    if (a === 192 && b === 168) return true; // 192.168.0.0/16 private
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a >= 224) return true; // multicast / reserved / broadcast
    return false;
  }
  const lower = ip.toLowerCase();
  if (lower === '::' || lower === '::1') return true;
  if (lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) return true;
  if (lower.startsWith('fc') || lower.startsWith('fd')) return true;
  return false;
}

function extractHtmlTitle(html: string): string | null {
  const match = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (!match || !match[1]) return null;
  const raw = match[1].trim();
  return raw
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

function getDirSize(dirPath: string): { bytes: number; count: number } {
  let bytes = 0;
  let count = 0;
  if (!fs.existsSync(dirPath)) return { bytes: 0, count: 0 };
  const walk = (p: string) => {
    for (const entry of fs.readdirSync(p, { withFileTypes: true })) {
      const full = path.join(p, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) {
        try {
          bytes += fs.statSync(full).size;
          count += 1;
        } catch {
          // ignore transient stat error
        }
      }
    }
  };
  walk(dirPath);
  return { bytes, count };
}

export function createApiRouter(
  store: ProcuratorDatabase,
  externalSecurity?: SecurityService,
  listenerManager?: LanSyncListenerManager
): Router {
  const router = express.Router();
  const db = store.db;
  const security = externalSecurity ?? new SecurityService(store);
  const mcpBundle = createMcpRouters(store, security);
  const lanListener = listenerManager ?? new LanSyncListenerManager(store);

  mountLanSyncRoutes(router, store, lanListener);

  // Streamable HTTP MCP protocol endpoint (/api/mcp) enforces its own loopback Host/Origin guard,
  // enabled check, App Lock 423 check, payload limit, scrypt bearer auth, rate limit, and session TTL.
  router.use(mcpBundle.protocolRouter);

  // Server-authoritative Application Lock authorization boundary (protects ALL non-allowlisted endpoints!)
  router.use(createAppLockGuard(security));

  // Local UI MCP management & approval endpoints (strictly behind Application Lock!)
  router.use(mcpBundle.adminRouter);

  // Automatic search index invalidation on any workspace mutation (zero manual rebuilds required)
  let searchIndexDirty = false;
  router.use((req, res, next) => {
    if (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH' || req.method === 'DELETE') {
      const p = req.path || '';
      if (
        !p.startsWith('/search') &&
        !p.startsWith('/quick-access') &&
        !p.startsWith('/preferences') &&
        !p.startsWith('/security') &&
        !p.startsWith('/safe-notes') &&
        !p.startsWith('/clipboard') &&
        !p.startsWith('/notifications')
      ) {
        res.on('finish', () => {
          if (res.statusCode >= 200 && res.statusCode < 400) {
            searchIndexDirty = true;
          }
        });
      }
    }
    next();
  });

  // Multer streams uploads directly to managed upload-staging directory (up to 2 GB per file, zero whole-file RAM buffering)
  const uploadStagingDir = store.paths.uploadStagingDir;
  fs.mkdirSync(uploadStagingDir, { recursive: true });
  cleanupAbandonedUploadSessions(db, uploadStagingDir);
  const upload = multer({
    dest: uploadStagingDir,
    limits: { fileSize: MAX_UPLOAD_FILE_BYTES, files: 100 },
  });

  const safeReconcileSchedules = () => {
    try {
      return reconcileOfflineNotificationSchedules(store);
    } catch (err) {
      console.warn('[Notifications] Schedule reconcile failed:', err instanceof Error ? err.message : err);
      return null;
    }
  };

  const handleServiceError = (res: Response, err: unknown) => {
    if (err instanceof ServiceError) {
      res.status(err.status).json({
        error: err.code,
        message: err.message,
        ...(err.details && typeof err.details === 'object' ? (err.details as Record<string, unknown>) : {}),
      });
      return;
    }
    throw err;
  };

  // Helper: record change history (returns historyId for immediate Undo toast)
  const logChange = (
    moduleName: string,
    action: string,
    entityType: string,
    entityId: string,
    summary: string,
    beforeObj: unknown = null,
    afterObj: unknown = null,
    reversible = true,
    batchId: string | null = null
  ): string => {
    const id = newId();
    db.prepare(
      `INSERT INTO change_history (
         id, module, action, entity_type, entity_id, summary,
         before_json, after_json, reversible, undone, created_at, batch_id,
         operation_id, origin
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 'human_gui')`
    ).run(
      id,
      moduleName,
      action,
      entityType,
      entityId,
      summary,
      beforeObj ? JSON.stringify(beforeObj) : null,
      afterObj ? JSON.stringify(afterObj) : null,
      reversible ? 1 : 0,
      nowIso(),
      batchId,
      id
    );
    // Keep most recent 200 operations
    db.prepare(
      `DELETE FROM change_history WHERE id NOT IN (SELECT id FROM change_history ORDER BY created_at DESC LIMIT 200)`
    ).run();
    return id;
  };

  const logFileOperationChange: LogChangeFn = (entry) => {
    const id = newId();
    db.prepare(
      `INSERT INTO change_history (
        id, module, action, entity_type, entity_id, summary, before_json, after_json,
        reversible, undone, redo_available, operation_payload_json, created_at, batch_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?)`
    ).run(
      id,
      entry.module,
      entry.action,
      entry.entityType,
      entry.entityId,
      entry.summary,
      entry.before ? JSON.stringify(entry.before) : null,
      entry.after ? JSON.stringify(entry.after) : null,
      entry.reversible !== false ? 1 : 0,
      entry.operationPayload ? JSON.stringify(entry.operationPayload) : null,
      nowIso(),
      entry.batchId || null
    );
    db.prepare(
      `DELETE FROM change_history WHERE id NOT IN (SELECT id FROM change_history ORDER BY created_at DESC LIMIT 100)`
    ).run();
    return id;
  };

  const recordProgressSnapshot = (
    entityType: ProgressSnapshotRecord['entityType'],
    entityId: string,
    parentId: string | null,
    entityLabel: string,
    metricName: string,
    previousValue: string | null,
    newValue: string,
    source = 'user_edit',
    recordedAt?: string
  ) => {
    if (previousValue === newValue) return;
    db.prepare(
      `INSERT INTO progress_history_snapshots (
        id, entity_type, entity_id, parent_id, entity_label, metric_name, previous_value, new_value, source, recorded_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      newId(),
      entityType,
      entityId,
      parentId,
      entityLabel,
      metricName,
      previousValue,
      newValue,
      source,
      recordedAt || nowIso()
    );
  };

  const getPreferences = (): AppPreferences => {
    const row = db
      .prepare('SELECT value_json FROM preferences WHERE key = ?')
      .get('app_preferences') as { value_json: string } | undefined;
    const stored = parseJsonSafe<Partial<AppPreferences>>(row?.value_json, {});
    const merged: AppPreferences = {
      ...DEFAULT_PREFERENCES,
      ...stored,
    };
    // Preserve legacy workspaces that stored activeThemeId without an activeAppearance payload
    if (!stored.activeAppearance && stored.activeThemeId) {
      const legacyTheme = getThemes().find((t) => t.id === stored.activeThemeId);
      if (legacyTheme) {
        merged.activeAppearance = deriveAppearanceConfigFromTheme(legacyTheme);
      }
    } else if (merged.activeAppearance) {
      const cfg = merged.activeAppearance;
      if (
        (cfg.basePresetId === 'custom' && !cfg.lastCustomBaseSeed) ||
        (cfg.accentPresetId === 'custom' && !cfg.lastCustomAccentSeed)
      ) {
        merged.activeAppearance = {
          ...cfg,
          lastCustomBaseSeed:
            cfg.lastCustomBaseSeed || (cfg.basePresetId === 'custom' ? cfg.baseSeed : undefined),
          lastCustomAccentSeed:
            cfg.lastCustomAccentSeed ||
            (cfg.accentPresetId === 'custom' ? cfg.accentSeed : undefined),
        };
      }
    }
    return merged;
  };

  const savePreferences = (updated: AppPreferences): void => {
    db.prepare(
      `INSERT INTO preferences (key, value_json, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
    ).run('app_preferences', JSON.stringify(updated), nowIso());
  };

  const getThemes = (): ThemeRecord[] => {
    const rows = db
      .prepare('SELECT * FROM themes ORDER BY is_builtin DESC, is_favourite DESC, created_at ASC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => {
      const mode: 'dark' | 'light' = r.mode === 'light' ? 'light' : 'dark';
      const fallbackTokens = mode === 'light' ? DEFAULT_LIGHT_TOKENS : DEFAULT_DARK_TOKENS;
      const storedTokens = parseJsonSafe<Partial<ThemeRecord['tokens']>>(String(r.tokens_json), {});
      return {
        id: String(r.id),
        name: String(r.name),
        description: r.description ? String(r.description) : '',
        mode,
        isBuiltin: Boolean(r.is_builtin),
        isFavourite: Boolean(r.is_favourite),
        algorithmVersion: r.algorithm_version ? String(r.algorithm_version) : COLOR_ENGINE_ALGORITHM_VERSION,
        config: r.config_json ? parseJsonSafe(String(r.config_json), undefined) : undefined,
        tokens: { ...fallbackTokens, ...storedTokens },
        globalOverrides: parseJsonSafe(String(r.global_overrides_json || '{}'), {}),
        moduleOverrides: parseJsonSafe(String(r.module_overrides_json || '{}'), {}),
        widgetOverrides: parseJsonSafe(String(r.widget_overrides_json || '{}'), {}),
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
      };
    });
  };

  // Non-sensitive lock-screen appearance helper (exposes ONLY theme tokens, workspace label & font/density; zero private workspace records)
  const getLockScreenAppearance = (): LockScreenAppearance => {
    const prefs = getPreferences();
    const cfg = prefs.activeAppearance || DEFAULT_PREFERENCES.activeAppearance!;
    const resolved = resolveAppearance(cfg, { systemPrefersDark: true });
    return {
      workspaceLabel: prefs.workspaceLabel || 'Personal workspace',
      activeThemeId: prefs.activeThemeId,
      resolvedMode: resolved.resolvedMode,
      tokens: resolved.resolvedTokens as unknown as Record<string, string>,
      fontSize: prefs.fontSize || 'normal',
      density: prefs.density || 'normal',
    };
  };

  // Mount Application Lock & Safe Notes Encrypted Vault routes
  mountSecurityRoutes(router, store, security, getLockScreenAppearance);

  // Mount Cinematic Startup Experience routes & video management
  mountStartupRoutes(router, store, getPreferences, savePreferences);

  const getStorageStats = (): StorageStats => {
    let dbBytes = 0;
    try {
      dbBytes = fs.statSync(store.paths.dbPath).size;
    } catch {
      dbBytes = 0;
    }
    const filesStats = getDirSize(store.paths.filesDir);
    const backupsStats = getDirSize(store.paths.backupsDir);
    const binItems = getBinItems();
    return {
      dataDirectory: store.paths.rootDir,
      databasePath: store.paths.dbPath,
      databaseSizeBytes: dbBytes,
      managedFilesSizeBytes: filesStats.bytes,
      managedFilesCount: filesStats.count,
      backupsSizeBytes: backupsStats.bytes,
      backupsCount: backupsStats.count,
      binItemCount: binItems.length,
    };
  };

  const getBinItems = (): RecycleBinItem[] => getRichBinItems(db);

  // --- BOOTSTRAP ---
  router.get('/bootstrap', (_req: Request, res: Response) => {
    const preferences = getPreferences();
    const themes = getThemes();
    const favouriteColors = db
      .prepare('SELECT id, name, hex, created_at as createdAt FROM favourite_colors ORDER BY created_at DESC')
      .all();
    const recentColors = db
      .prepare('SELECT hex, name, used_at as usedAt FROM recent_colors ORDER BY used_at DESC LIMIT 16')
      .all();
    const quickAccess = listQuickAccessEntries(db);
    const importantLinks = db
      .prepare(
        'SELECT id, title, url, resource_id as resourceId, created_at as createdAt FROM important_links ORDER BY created_at DESC'
      )
      .all();
    const activeSessionRow = db.prepare('SELECT * FROM active_sessions LIMIT 1').get() as
      | Record<string, unknown>
      | undefined;
    const activeCatLookup = new Map(listActivityCategories(db, true).map((c) => [c.id, c]));
    const activeSession = activeSessionRow
      ? (() => {
          const catId = activeSessionRow.activity_category_id
            ? String(activeSessionRow.activity_category_id)
            : null;
          const subId = activeSessionRow.activity_subcategory_id
            ? String(activeSessionRow.activity_subcategory_id)
            : null;
          const catObj = catId ? activeCatLookup.get(catId) : undefined;
          const subObj = subId ? activeCatLookup.get(subId) : undefined;
          return {
            id: String(activeSessionRow.id),
            title: String(activeSessionRow.title),
            subtitle: String(activeSessionRow.subtitle),
            category: String(activeSessionRow.category),
            trackedWorkKind: String(activeSessionRow.tracked_work_kind),
            activityCategoryId: catId,
            activitySubcategoryId: subId,
            activityCategoryName: catObj?.name || String(activeSessionRow.category || 'Study'),
            activityCategoryColor: catObj?.color || '#3b82f6',
            activityCategoryIcon: catObj?.icon || 'clock',
            activitySubcategoryName: subObj?.name || null,
            relationshipType: catObj?.relationshipType || 'general',
            activityId: activeSessionRow.activity_id ? String(activeSessionRow.activity_id) : null,
            subjectId: activeSessionRow.subject_id ? String(activeSessionRow.subject_id) : null,
            unitId: activeSessionRow.unit_id ? String(activeSessionRow.unit_id) : null,
            topicId: activeSessionRow.topic_id ? String(activeSessionRow.topic_id) : null,
            projectId: activeSessionRow.project_id ? String(activeSessionRow.project_id) : null,
            milestoneId: activeSessionRow.milestone_id ? String(activeSessionRow.milestone_id) : null,
            taskId: activeSessionRow.task_id ? String(activeSessionRow.task_id) : null,
            learningItemId: activeSessionRow.learning_item_id ? String(activeSessionRow.learning_item_id) : null,
            revisionPlanId: activeSessionRow.revision_plan_id ? String(activeSessionRow.revision_plan_id) : null,
            revisionOccurrenceIndex:
              activeSessionRow.revision_occurrence_index !== null && activeSessionRow.revision_occurrence_index !== undefined
                ? Number(activeSessionRow.revision_occurrence_index)
                : null,
            resourceId: activeSessionRow.resource_id ? String(activeSessionRow.resource_id) : null,
            description: String(activeSessionRow.description || ''),
            status: activeSessionRow.status === 'paused' ? 'paused' : 'running',
            accumulatedSec: Number(activeSessionRow.accumulated_sec || 0),
            lastResumedAt: String(activeSessionRow.last_resumed_at),
            startedAt: String(activeSessionRow.started_at),
          };
        })()
      : null;

    const notifications = db
      .prepare(
        'SELECT id, title, message, category, route, read, dismissed, snoozed_until as snoozedUntil, created_at as createdAt FROM notifications WHERE dismissed = 0 ORDER BY created_at DESC LIMIT 50'
      )
      .all()
      .map((n: Record<string, unknown>) => ({
        ...n,
        read: Boolean(n.read),
        dismissed: Boolean(n.dismissed),
      }));

    const clipboard = db
      .prepare(
        'SELECT id, content_type as contentType, preview, payload, pinned, source_module as sourceModule, created_at as createdAt FROM clipboard_items ORDER BY pinned DESC, created_at DESC LIMIT 100'
      )
      .all()
      .map((c: Record<string, unknown>) => ({ ...c, pinned: Boolean(c.pinned) }));

    res.json({
      preferences,
      themes,
      favouriteColors,
      recentColors,
      quickAccess,
      importantLinks,
      activeSession,
      activityCategories: listActivityCategories(db, true),
      notifications,
      clipboard,
      studySections: listStudySections(db, { includeArchived: true, includeStats: false }),
      storageStats: getStorageStats(),
    });
  });

  // --- PREFERENCES ---
  router.put('/preferences', (req: Request, res: Response) => {
    const current = getPreferences();
    const patch = { ...(req.body as Partial<AppPreferences>) };
    if (patch.activeAppearance !== undefined) {
      const check = validateAppearancePatch(patch.activeAppearance, ALLOWED_THEME_TOKEN_KEYS);
      if (!check.valid) {
        res.status(400).json({ error: 'INVALID_APPEARANCE', message: check.error });
        return;
      }
      patch.activeAppearance = check.config;
      const requestedThemeId =
        typeof patch.activeThemeId === 'string' && patch.activeThemeId.trim()
          ? patch.activeThemeId.trim()
          : current.activeThemeId;
      const savedCustomId =
        requestedThemeId &&
        requestedThemeId !== 'custom' &&
        !requestedThemeId.startsWith('preset-')
          ? requestedThemeId
          : undefined;
      patch.activeThemeId = resolveCanonicalActiveThemeId(check.config, savedCustomId);
    }
    const updated: AppPreferences = { ...current, ...patch };
    savePreferences(updated);
    if (
      patch.searchPreferences !== undefined &&
      Boolean(patch.searchPreferences?.documentContentIndexing) !== Boolean(current.searchPreferences?.documentContentIndexing)
    ) {
      searchIndexDirty = true;
    }
    safeReconcileSchedules();
    res.json(updated);
  });

  // --- OFFLINE NOTIFICATION SCHEDULER ROUTES (strictly behind App Lock!) ---
  router.get('/notifications/scheduler/status', (_req: Request, res: Response) => {
    const prefs = getPreferences();
    res.json(getNotificationSchedulerStatus(store, prefs.timeFormat === '24h' ? '24h' : '12h'));
  });

  router.post('/notifications/scheduler/reconcile', (_req: Request, res: Response) => {
    const prefs = getPreferences();
    const payload = reconcileOfflineNotificationSchedules(store);
    const status = getNotificationSchedulerStatus(store, prefs.timeFormat === '24h' ? '24h' : '12h');
    res.json({ ok: true, payload, cachePayload: payload, status });
  });

  router.post('/notifications/scheduler/test', (req: Request, res: Response) => {
    try {
      const delaySec =
        req.body?.delaySeconds !== undefined && Number.isFinite(Number(req.body.delaySeconds))
          ? Number(req.body.delaySeconds)
          : 120;
      const result = scheduleTestOfflineNotification(store, delaySec);
      const prefs = getPreferences();
      res.status(201).json({
        ok: true,
        testScheduleId: result.scheduled.id,
        scheduledAtUtcMs: result.scheduled.scheduledAtUtcMs,
        scheduled: result.scheduled,
        payload: result.payload,
        cachePayload: result.payload,
        status: getNotificationSchedulerStatus(store, prefs.timeFormat === '24h' ? '24h' : '12h'),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to schedule test notification';
      res.status(msg.startsWith('NOTIFICATIONS_DISABLED') ? 409 : 400).json({
        error: msg.startsWith('NOTIFICATIONS_DISABLED') ? 'NOTIFICATIONS_DISABLED' : 'VALIDATION',
        message: msg,
      });
    }
  });

  router.post('/notifications/scheduler/test/cancel', (_req: Request, res: Response) => {
    const payload = cancelTestOfflineNotification(store);
    const prefs = getPreferences();
    res.json({
      ok: true,
      payload,
      cachePayload: payload,
      status: getNotificationSchedulerStatus(store, prefs.timeFormat === '24h' ? '24h' : '12h'),
    });
  });

  router.post('/notifications/scheduler/action', (req: Request, res: Response) => {
    const b = (req.body || {}) as Record<string, unknown>;
    const scheduleId = String(b.scheduleId || '').trim();
    const action = String(b.action || '').trim();
    if (!scheduleId || !['snooze_10', 'mark_done', 'dismiss'].includes(action)) {
      res.status(400).json({ error: 'VALIDATION', message: 'Valid scheduleId and action (snooze_10 | mark_done | dismiss) required.' });
      return;
    }
    const result = executeScheduledNotificationAction(store, {
      scheduleId,
      action: action as 'snooze_10' | 'mark_done' | 'dismiss',
      occurrenceKey: b.occurrenceKey ? String(b.occurrenceKey) : undefined,
      snoozeMinutes: b.snoozeMinutes !== undefined ? Number(b.snoozeMinutes) : undefined,
      isAuthenticated: true, // Protected by createAppLockGuard above
    });
    if (!result.ok) {
      res.status(result.statusCode).json({ error: result.error, code: result.error, message: result.message });
      return;
    }
    const prefs = getPreferences();
    res.json({
      ...result,
      cachePayload: result.payload,
      status: getNotificationSchedulerStatus(store, prefs.timeFormat === '24h' ? '24h' : '12h'),
    });
  });

  router.post('/notifications/scheduler/overdue-summary', (_req: Request, res: Response) => {
    const summary = buildOverdueSummaryAndReconcileOnOpen(store);
    const prefs = getPreferences();
    res.json({
      ...summary,
      status: getNotificationSchedulerStatus(store, prefs.timeFormat === '24h' ? '24h' : '12h'),
    });
  });

  // --- THEMES & COLOURS ---
  router.get('/themes', (_req, res) => res.json(getThemes()));

  router.post('/themes', (req: Request, res: Response) => {
    const body = req.body as Partial<ThemeRecord>;
    const id = newId();
    const ts = nowIso();
    const name = (body.name || 'Custom Theme').trim() || 'Custom Theme';
    const description = typeof body.description === 'string' ? body.description.trim().slice(0, 280) : '';
    const mode = body.mode === 'light' ? 'light' : 'dark';
    const fallbackTokens = mode === 'light' ? DEFAULT_LIGHT_TOKENS : DEFAULT_DARK_TOKENS;
    const tokens = { ...fallbackTokens, ...(body.tokens || {}) };
    const algorithmVersion =
      typeof body.algorithmVersion === 'string' && body.algorithmVersion.trim()
        ? body.algorithmVersion.trim()
        : COLOR_ENGINE_ALGORITHM_VERSION;
    db.prepare(
      `INSERT INTO themes (
        id, name, description, mode, is_builtin, is_favourite, algorithm_version,
        config_json, tokens_json, global_overrides_json, module_overrides_json, widget_overrides_json,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      name,
      description,
      mode,
      body.isFavourite ? 1 : 0,
      algorithmVersion,
      body.config ? JSON.stringify(body.config) : null,
      JSON.stringify(tokens),
      JSON.stringify(body.globalOverrides || body.config?.globalOverrides || {}),
      JSON.stringify(body.moduleOverrides || body.config?.moduleOverrides || {}),
      JSON.stringify(body.widgetOverrides || body.config?.widgetOverrides || {}),
      ts,
      ts
    );
    logChange('Settings', 'create', 'theme', id, `Created theme "${name}"`);
    res.status(201).json(getThemes().find((t) => t.id === id));
  });

  router.post('/themes/import', (req: Request, res: Response) => {
    const validation = validateThemeImport(req.body, ALLOWED_THEME_TOKEN_KEYS);
    if (!validation.valid) {
      res.status(400).json({
        error: 'INVALID_THEME_IMPORT',
        message: validation.error || 'Theme file failed validation.',
      });
      return;
    }
    const imported = validation.data;
    const id = newId();
    const ts = nowIso();
    const fallbackTokens = imported.mode === 'light' ? DEFAULT_LIGHT_TOKENS : DEFAULT_DARK_TOKENS;
    const tokens = { ...fallbackTokens, ...imported.tokens };
    db.prepare(
      `INSERT INTO themes (
        id, name, description, mode, is_builtin, is_favourite, algorithm_version,
        config_json, tokens_json, global_overrides_json, module_overrides_json, widget_overrides_json,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      imported.name,
      imported.description,
      imported.mode,
      imported.algorithmVersion,
      imported.config ? JSON.stringify(imported.config) : null,
      JSON.stringify(tokens),
      JSON.stringify(imported.globalOverrides),
      JSON.stringify(imported.moduleOverrides),
      JSON.stringify(imported.widgetOverrides),
      ts,
      ts
    );
    logChange('Settings', 'import', 'theme', id, `Imported theme "${imported.name}"`);
    res.status(201).json(getThemes().find((t) => t.id === id));
  });

  router.post('/themes/restore-builtins', (_req: Request, res: Response) => {
    store.restoreBuiltinThemes();
    res.json({ themes: getThemes() });
  });

  router.put('/themes/:id', (req: Request, res: Response) => {
    const { id } = req.params;
    const existing = getThemes().find((t) => t.id === id);
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Theme not found' });
      return;
    }
    const body = req.body as Partial<ThemeRecord>;
    if (existing.isBuiltin) {
      const mutatingKeys = Object.keys(body).filter((k) => k !== 'isFavourite');
      if (mutatingKeys.length > 0) {
        res.status(400).json({
          error: 'IMMUTABLE_PRESET',
          message: 'Built-in preset themes are immutable. Duplicate or Save as New Theme to edit.',
        });
        return;
      }
      if (typeof body.isFavourite === 'boolean') {
        db.prepare('UPDATE themes SET is_favourite = ? WHERE id = ?').run(body.isFavourite ? 1 : 0, id);
      }
      res.json(getThemes().find((t) => t.id === id));
      return;
    }

    const updatedName = body.name !== undefined ? body.name.trim() || existing.name : existing.name;
    const updatedDescription =
      body.description !== undefined ? body.description.trim().slice(0, 280) : existing.description || '';
    const updatedMode = body.mode === 'light' || body.mode === 'dark' ? body.mode : existing.mode;
    const updatedFav = body.isFavourite !== undefined ? (body.isFavourite ? 1 : 0) : existing.isFavourite ? 1 : 0;
    const updatedAlgo = body.algorithmVersion || existing.algorithmVersion || COLOR_ENGINE_ALGORITHM_VERSION;
    const updatedConfig = body.config !== undefined ? body.config : existing.config;
    const updatedTokens = body.tokens ? { ...existing.tokens, ...body.tokens } : existing.tokens;
    const updatedGlobal = body.globalOverrides !== undefined ? body.globalOverrides : existing.globalOverrides || {};
    const updatedMod = body.moduleOverrides !== undefined ? body.moduleOverrides : existing.moduleOverrides;
    const updatedWid = body.widgetOverrides !== undefined ? body.widgetOverrides : existing.widgetOverrides;
    db.prepare(
      `UPDATE themes SET
        name = ?, description = ?, mode = ?, is_favourite = ?, algorithm_version = ?,
        config_json = ?, tokens_json = ?, global_overrides_json = ?,
        module_overrides_json = ?, widget_overrides_json = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      updatedName,
      updatedDescription,
      updatedMode,
      updatedFav,
      updatedAlgo,
      updatedConfig ? JSON.stringify(updatedConfig) : null,
      JSON.stringify(updatedTokens),
      JSON.stringify(updatedGlobal),
      JSON.stringify(updatedMod),
      JSON.stringify(updatedWid),
      nowIso(),
      id
    );
    res.json(getThemes().find((t) => t.id === id));
  });

  router.delete('/themes/:id', (req: Request, res: Response) => {
    const { id } = req.params;
    const existing = getThemes().find((t) => t.id === id);
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Theme not found' });
      return;
    }
    if (existing.isBuiltin) {
      res.status(400).json({ error: 'VALIDATION', message: 'Built-in preset themes cannot be deleted' });
      return;
    }
    db.prepare('DELETE FROM themes WHERE id = ?').run(id);
    const prefs = getPreferences();
    if (prefs.activeThemeId === id) {
      prefs.activeThemeId = 'preset-obsidian';
      prefs.activeAppearance = DEFAULT_PREFERENCES.activeAppearance;
      db.prepare('UPDATE preferences SET value_json = ?, updated_at = ? WHERE key = ?').run(
        JSON.stringify(prefs),
        nowIso(),
        'app_preferences'
      );
    }
    res.json({ deleted: true });
  });

  router.post('/colors/favourites', (req: Request, res: Response) => {
    const schema = z.object({ name: z.string().min(1).max(80), hex: z.string().regex(/^#[0-9A-Fa-f]{6,8}$/) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'VALIDATION', message: 'Valid colour name and HEX required' });
      return;
    }
    const id = newId();
    const ts = nowIso();
    db.prepare('INSERT INTO favourite_colors (id, name, hex, created_at) VALUES (?, ?, ?, ?)').run(
      id,
      parsed.data.name.trim(),
      parsed.data.hex.toUpperCase(),
      ts
    );
    res.status(201).json({ id, name: parsed.data.name.trim(), hex: parsed.data.hex.toUpperCase(), createdAt: ts });
  });

  router.delete('/colors/favourites/:id', (req: Request, res: Response) => {
    db.prepare('DELETE FROM favourite_colors WHERE id = ?').run(req.params.id);
    res.json({ deleted: true });
  });

  router.post('/colors/recent', (req: Request, res: Response) => {
    const schema = z.object({ name: z.string().min(1).max(80), hex: z.string().regex(/^#[0-9A-Fa-f]{6,8}$/) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'VALIDATION', message: 'Invalid colour' });
      return;
    }
    db.prepare(
      `INSERT INTO recent_colors (hex, name, used_at) VALUES (?, ?, ?)
       ON CONFLICT(hex) DO UPDATE SET name = excluded.name, used_at = excluded.used_at`
    ).run(parsed.data.hex.toUpperCase(), parsed.data.name.trim(), nowIso());
    db.prepare(
      'DELETE FROM recent_colors WHERE hex NOT IN (SELECT hex FROM recent_colors ORDER BY used_at DESC LIMIT 16)'
    ).run();
    const recentColors = db
      .prepare('SELECT hex, name, used_at as usedAt FROM recent_colors ORDER BY used_at DESC LIMIT 16')
      .all();
    res.json(recentColors);
  });

  // --- QUICK ACCESS ---
  router.get('/quick-access', (req: Request, res: Response) => {
    const includeAll = req.query.all === 'true' || req.query.all === '1';
    const limitParam = typeof req.query.limit === 'string' ? Number.parseInt(req.query.limit, 10) : undefined;
    const entries = listQuickAccessEntries(db, {
      includeAll,
      limit: Number.isFinite(limitParam) && (limitParam as number) > 0 ? Math.min(50, limitParam as number) : undefined,
    });
    res.json(entries);
  });

  router.post('/quick-access/visit', (req: Request, res: Response) => {
    const body = (req.body || {}) as QuickAccessVisitInput;
    const result = recordQuickAccessVisit(db, body);
    if (result.blocked) {
      res.status(403).json({
        error: 'Safe Notes and protected vault destinations are permanently excluded from Quick Access.',
        code: 'VAULT_ISOLATION',
      });
      return;
    }
    res.json(result.entries);
  });

  router.post('/quick-access/pin', (req: Request, res: Response) => {
    const body = (req.body || {}) as QuickAccessPinInput;
    const result = setQuickAccessPinned(db, { ...body, pinned: Boolean(body.pinned) });
    if (result.blocked) {
      res.status(403).json({
        error: 'Safe Notes and protected vault destinations cannot be pinned to Quick Access.',
        code: 'VAULT_ISOLATION',
      });
      return;
    }
    res.json(result.entries);
  });

  router.post('/quick-access/reorder', (req: Request, res: Response) => {
    const { orderedTargetKeys } = (req.body || {}) as { orderedTargetKeys?: string[] };
    if (!Array.isArray(orderedTargetKeys)) {
      res.status(400).json({ error: 'orderedTargetKeys array is required' });
      return;
    }
    res.json(reorderPinnedQuickAccess(db, orderedTargetKeys));
  });

  router.put('/quick-access/visibility', (req: Request, res: Response) => {
    const { targetKey, hidden } = (req.body || {}) as { targetKey?: string; hidden?: boolean };
    if (!targetKey || typeof targetKey !== 'string') {
      res.status(400).json({ error: 'targetKey is required' });
      return;
    }
    res.json(setQuickAccessHidden(db, targetKey, Boolean(hidden)));
  });

  router.delete('/quick-access/entry', (req: Request, res: Response) => {
    const targetKey =
      (typeof req.query.targetKey === 'string' && req.query.targetKey) ||
      ((req.body || {}) as { targetKey?: string }).targetKey ||
      '';
    if (!targetKey) {
      res.status(400).json({ error: 'targetKey is required' });
      return;
    }
    res.json(removeQuickAccessEntry(db, targetKey));
  });

  router.post('/quick-access/reset', (req: Request, res: Response) => {
    const { preservePins } = (req.body || {}) as { preservePins?: boolean };
    res.json(resetQuickAccessHistory(db, preservePins !== false));
  });

  // --- LAST-SESSION INTELLIGENT QUICK ACCESS ---
  router.get('/quick-access/sessions', (req: Request, res: Response) => {
    const viewParam = typeof req.query.view === 'string' ? req.query.view : 'last_session';
    const view = viewParam === 'current_session' ? 'current_session' : 'last_session';
    const limitParam = typeof req.query.limit === 'string' ? Number.parseInt(req.query.limit, 10) : undefined;
    const activeSessionId = typeof req.query.activeSessionId === 'string' ? req.query.activeSessionId : null;
    res.json(
      listSessionQuickAccess(db, {
        view,
        limit: Number.isFinite(limitParam) && (limitParam as number) > 0 ? Math.min(20, limitParam as number) : undefined,
        activeSessionId,
      })
    );
  });

  router.post('/quick-access/session/start', (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      reason?: 'launch' | 'unlock' | 'restore' | 'activity';
      inactivityMinutes?: number;
      forceNew?: boolean;
      nowMs?: number;
      nowIsoOverride?: string;
    };
    const nowIsoOverride =
      typeof body.nowIsoOverride === 'string'
        ? body.nowIsoOverride
        : typeof body.nowMs === 'number' && Number.isFinite(body.nowMs)
        ? new Date(body.nowMs).toISOString()
        : undefined;
    const result = startOrResumeGuiSession(db, {
      reason: body.reason || 'launch',
      inactivityMinutesOverride: typeof body.inactivityMinutes === 'number' ? body.inactivityMinutes : undefined,
      forceNew: Boolean(body.forceNew),
      nowIsoOverride,
    });
    res.json(result);
  });

  router.post('/quick-access/session/visit', (req: Request, res: Response) => {
    const body = (req.body || {}) as QuickAccessVisitInput & {
      sessionId?: string | null;
      origin?: string;
      nowMs?: number;
      debounceMs?: number;
    };
    const visitedAt =
      typeof body.visitedAt === 'string'
        ? body.visitedAt
        : typeof body.nowMs === 'number' && Number.isFinite(body.nowMs)
        ? new Date(body.nowMs).toISOString()
        : undefined;
    const result = recordGuiSessionVisit(db, {
      ...body,
      visitedAt,
      origin: body.origin || 'human_gui',
    });
    if (result.blocked) {
      res.status(403).json({
        error: 'Safe Notes and protected vault destinations are permanently excluded from Quick Access.',
        code: 'VAULT_ISOLATION',
      });
      return;
    }
    res.json({
      ...result,
      ignored: !result.recorded && !result.debounced && !result.blocked,
    });
  });

  router.post('/quick-access/session/engagement', (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      sessionId?: string;
      targetKey?: string;
      deltaSeconds?: number;
      activeSeconds?: number;
      windowFocused?: boolean;
      isFocused?: boolean;
      isIdle?: boolean;
      nowMs?: number;
      nowIsoOverride?: string;
    };
    if (!body.sessionId || !body.targetKey) {
      res.status(400).json({ error: 'sessionId and targetKey are required' });
      return;
    }
    const nowIsoOverride =
      typeof body.nowIsoOverride === 'string'
        ? body.nowIsoOverride
        : typeof body.nowMs === 'number' && Number.isFinite(body.nowMs)
        ? new Date(body.nowMs).toISOString()
        : undefined;
    const result = recordGuiSessionEngagement(db, {
      sessionId: String(body.sessionId),
      targetKey: String(body.targetKey),
      activeSeconds: Number(body.activeSeconds ?? body.deltaSeconds ?? 0),
      isFocused: body.isFocused !== false && body.windowFocused !== false,
      isIdle: Boolean(body.isIdle),
      nowIsoOverride,
    });
    res.json({ ...result, recorded: result.updated });
  });

  router.post('/quick-access/session/end', (req: Request, res: Response) => {
    const body = (req.body || {}) as { sessionId?: string | null; reason?: string; nowMs?: number; nowIsoOverride?: string };
    const nowIsoOverride =
      typeof body.nowIsoOverride === 'string'
        ? body.nowIsoOverride
        : typeof body.nowMs === 'number' && Number.isFinite(body.nowMs)
        ? new Date(body.nowMs).toISOString()
        : undefined;
    const result = endGuiSession(db, {
      sessionId: body.sessionId ?? null,
      reason: body.reason ? String(body.reason) : 'window_closed',
      nowIsoOverride,
    });
    res.json(result);
  });

  router.delete('/quick-access/session/entry', (req: Request, res: Response) => {
    const targetKey =
      (typeof req.query.targetKey === 'string' && req.query.targetKey) ||
      ((req.body || {}) as { targetKey?: string }).targetKey ||
      '';
    const sessionId =
      (typeof req.query.sessionId === 'string' && req.query.sessionId) ||
      ((req.body || {}) as { sessionId?: string }).sessionId ||
      null;
    if (!targetKey) {
      res.status(400).json({ error: 'targetKey is required' });
      return;
    }
    removeSessionRecommendation(db, targetKey, sessionId);
    res.json(listSessionQuickAccess(db, { view: 'last_session' }));
  });

  router.post('/quick-access/session/reset', (req: Request, res: Response) => {
    const { sessionId } = (req.body || {}) as { sessionId?: string | null };
    resetLastSessionRecommendations(db, sessionId ?? null);
    res.json(listSessionQuickAccess(db, { view: 'last_session' }));
  });

  // --- REAL-TIME COORDINATION EVENT STREAM (SSE) & LIVE GUI VIEW STATE ---
  router.get('/events/stream', (req: Request, res: Response) => {
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof res.flushHeaders === 'function') {
      res.flushHeaders();
    }

    const sinceSeq = Number.parseInt(String(req.query.sinceSeq || '0'), 10) || 0;
    const initialFeed = globalOperationCoordinator.getEventsSince(sinceSeq, 50);
    res.write(
      `event: connected\ndata: ${JSON.stringify({
        latestSeq: initialFeed.latestSeq,
        missed: initialFeed.events,
        serverTime: nowIso(),
      })}\n\n`
    );

    const unsubscribe = globalOperationCoordinator.subscribe((event) => {
      // Never leak Safe Notes / Vault details over SSE
      if (event.module === 'safe_notes' || event.entityType === 'safe_note') return;
      try {
        res.write(`id: ${event.seq}\nevent: change\ndata: ${JSON.stringify(event)}\n\n`);
      } catch {
        // Ignore broken pipe; cleanup fires on 'close'
      }
    });

    const heartbeat = setInterval(() => {
      try {
        res.write(`: heartbeat ${Date.now()}\n\n`);
      } catch {
        clearInterval(heartbeat);
        unsubscribe();
      }
    }, 20_000);
    if (typeof heartbeat.unref === 'function') {
      heartbeat.unref();
    }

    req.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  });

  router.get('/events/feed', (req: Request, res: Response) => {
    const sinceSeq = Number.parseInt(String(req.query.sinceSeq || '0'), 10) || 0;
    const limit = Math.max(1, Math.min(200, Number.parseInt(String(req.query.limit || '50'), 10) || 50));
    const feed = globalOperationCoordinator.getEventsSince(sinceSeq, limit);
    res.json({
      latestSeq: feed.latestSeq,
      events: feed.events.filter((e) => e.module !== 'safe_notes' && e.entityType !== 'safe_note'),
    });
  });

  router.post('/gui/state', (req: Request, res: Response) => {
    const b = (req.body || {}) as {
      connected?: boolean;
      guiConnected?: boolean;
      activeTabId?: string | null;
      activeModule?: string | null;
      activeTitle?: string | null;
      activeLocation?: {
        key?: string;
        moduleId?: string;
        entityId?: string | null;
        label?: string;
        params?: Record<string, string | null | undefined>;
      } | null;
      tabs?: Array<{
        id: string;
        module?: string;
        moduleId?: string;
        title: string;
        pinned?: boolean;
        hasUnsavedChanges?: boolean;
        location?: { entityId?: string | null; params?: Record<string, string | null | undefined> } | null;
      }>;
    };
    if (b.connected === false || b.guiConnected === false) {
      globalOperationCoordinator.markGuiDisconnected();
      res.json({ ok: true });
      return;
    }
    const sanitizedTabs = Array.isArray(b.tabs)
      ? b.tabs.slice(0, 40).map((tab) => {
          const mod = String(tab.moduleId || tab.module || 'home');
          const isVault = mod === 'safe_notes' || mod === 'safe-notes';
          return {
            id: String(tab.id || ''),
            moduleId: isVault ? 'home' : mod,
            title: isVault ? 'Protected View' : String(tab.title || 'Workspace').slice(0, 120),
            pinned: Boolean(tab.pinned),
            isActive: Boolean(b.activeTabId && tab.id === b.activeTabId),
            hasUnsavedChanges: Boolean(tab.hasUnsavedChanges),
            entityId: isVault ? null : (tab.location?.entityId ?? null),
            params: isVault ? undefined : tab.location?.params,
          };
        })
      : [];
    const rawActiveMod = String(b.activeModule || b.activeLocation?.moduleId || 'home');
    const activeIsVault = rawActiveMod === 'safe_notes' || rawActiveMod === 'safe-notes';
    globalOperationCoordinator.updateGuiViewState({
      guiConnected: true,
      windowVisible: true,
      windowFocused: true,
      activeTabId: b.activeTabId ? String(b.activeTabId) : null,
      activeLocation: activeIsVault
        ? { key: 'protected', moduleId: 'home', label: 'Protected View' }
        : {
            key: b.activeLocation?.key || rawActiveMod,
            moduleId: rawActiveMod,
            entityId: b.activeLocation?.entityId ?? null,
            label: b.activeTitle ? String(b.activeTitle).slice(0, 120) : b.activeLocation?.label || rawActiveMod,
            params: b.activeLocation?.params,
          },
      openTabs: sanitizedTabs,
    });
    res.json({ ok: true });
  });

  // --- IMPORTANT LINKS ---
  router.get('/important-links', (_req, res) => {
    const rows = db
      .prepare(
        `SELECT id, title, url, resource_id as resourceId, sort_order as sortOrder,
                icon_override as iconOverride, provider_hint as providerHint,
                created_at as createdAt
         FROM important_links
         ORDER BY sort_order ASC, created_at DESC`
      )
      .all() as Array<Record<string, unknown>>;
    const mapped = rows.map((r) => {
      const url = String(r.url || '');
      const iconOverride = r.iconOverride ? String(r.iconOverride) : null;
      const meta = classifyLinkProvider(url, iconOverride);
      return {
        id: String(r.id),
        title: String(r.title || ''),
        url,
        resourceId: r.resourceId ? String(r.resourceId) : null,
        sortOrder: Number(r.sortOrder ?? 0),
        iconOverride,
        providerHint: r.providerHint ? String(r.providerHint) : null,
        createdAt: String(r.createdAt || ''),
        provider: meta.id,
        brandColor: meta.brandColor,
        shortLabel: meta.shortLabel,
      };
    });
    res.json(mapped);
  });

  router.put('/important-links/reorder', (req: Request, res: Response) => {
    const { orderedIds } = (req.body || {}) as { orderedIds?: string[] };
    if (!Array.isArray(orderedIds)) {
      res.status(400).json({ error: 'VALIDATION', message: 'orderedIds array is required' });
      return;
    }
    db.exec('BEGIN;');
    try {
      const stmt = db.prepare('UPDATE important_links SET sort_order = ? WHERE id = ?');
      orderedIds.forEach((id, idx) => {
        stmt.run(idx * 10, String(id));
      });
      db.exec('COMMIT;');
      res.json({ success: true, count: orderedIds.length });
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  });

  router.post('/important-links', (req: Request, res: Response) => {
    const b = req.body as Record<string, unknown>;
    const rawUrl = String(b.url || '').trim();
    const cleanUrl = normalizeSafeHttpUrl(rawUrl);
    if (!cleanUrl) {
      res.status(400).json({ error: 'VALIDATION', message: 'Valid http or https URL is required' });
      return;
    }

    const providedTitle = b.title ? String(b.title).trim() : '';
    const title = providedTitle || suggestOfflineLinkTitle(cleanUrl);
    const resourceId = b.resourceId ? String(b.resourceId) : null;
    const iconOverride = b.iconOverride ? String(b.iconOverride).trim() : null;
    const providerHint = b.providerHint ? String(b.providerHint).trim() : null;

    const maxRow = db
      .prepare('SELECT COALESCE(MAX(sort_order), -10) as maxOrder FROM important_links')
      .get() as { maxOrder: number } | undefined;
    const sortOrder = (maxRow?.maxOrder ?? -10) + 10;

    const id = newId();
    const ts = nowIso();
    db.prepare(
      `INSERT INTO important_links (id, title, url, resource_id, sort_order, icon_override, provider_hint, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, title, cleanUrl, resourceId, sortOrder, iconOverride, providerHint, ts);

    const meta = classifyLinkProvider(cleanUrl, iconOverride);
    res.status(201).json({
      id,
      title,
      url: cleanUrl,
      resourceId,
      sortOrder,
      iconOverride,
      providerHint,
      createdAt: ts,
      provider: meta.id,
      brandColor: meta.brandColor,
      shortLabel: meta.shortLabel,
    });
  });

  router.put('/important-links/:id', (req: Request, res: Response) => {
    const existing = db
      .prepare('SELECT * FROM important_links WHERE id = ?')
      .get(req.params.id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Important link not found' });
      return;
    }
    const b = req.body as Record<string, unknown>;
    const nextUrl = b.url !== undefined ? normalizeSafeHttpUrl(String(b.url).trim()) : String(existing.url);
    if (!nextUrl) {
      res.status(400).json({ error: 'VALIDATION', message: 'Valid http or https URL required' });
      return;
    }
    const nextTitle = b.title !== undefined ? String(b.title).trim() : String(existing.title);
    if (!nextTitle) {
      res.status(400).json({ error: 'VALIDATION', message: 'Title cannot be empty' });
      return;
    }
    const nextIconOverride =
      b.iconOverride !== undefined
        ? b.iconOverride
          ? String(b.iconOverride).trim()
          : null
        : (existing.icon_override as string | null);
    const nextProviderHint =
      b.providerHint !== undefined
        ? b.providerHint
          ? String(b.providerHint).trim()
          : null
        : (existing.provider_hint as string | null);

    db.prepare(
      `UPDATE important_links
       SET title = ?, url = ?, icon_override = ?, provider_hint = ?
       WHERE id = ?`
    ).run(nextTitle, nextUrl, nextIconOverride, nextProviderHint, req.params.id);

    const meta = classifyLinkProvider(nextUrl, nextIconOverride);
    res.json({
      id: req.params.id,
      title: nextTitle,
      url: nextUrl,
      resourceId: existing.resource_id ? String(existing.resource_id) : null,
      sortOrder: Number(existing.sort_order ?? 0),
      iconOverride: nextIconOverride,
      providerHint: nextProviderHint,
      createdAt: String(existing.created_at || ''),
      provider: meta.id,
      brandColor: meta.brandColor,
      shortLabel: meta.shortLabel,
    });
  });

  router.delete('/important-links/:id', (req: Request, res: Response) => {
    // Removing from Important Links does NOT delete any linked Resource
    db.prepare('DELETE FROM important_links WHERE id = ?').run(req.params.id);
    res.json({ deleted: true });
  });

  router.post('/important-links/fetch-metadata', async (req: Request, res: Response) => {
    const rawUrl = String((req.body && req.body.url) || '').trim();
    const cleanUrl = normalizeSafeHttpUrl(rawUrl);
    if (!cleanUrl) {
      res.status(400).json({ error: 'VALIDATION', message: 'Valid http or https URL required' });
      return;
    }

    const providerMeta = classifyLinkProvider(cleanUrl);
    const offlineTitle = suggestOfflineLinkTitle(cleanUrl);

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(cleanUrl);
    } catch {
      res.json({
        url: cleanUrl,
        title: offlineTitle,
        provider: providerMeta.id,
        brandColor: providerMeta.brandColor,
        shortLabel: providerMeta.shortLabel,
        fetched: false,
      });
      return;
    }

    const hostname = parsedUrl.hostname.toLowerCase();
    if (
      hostname === 'localhost' ||
      hostname.endsWith('.localhost') ||
      hostname.endsWith('.local') ||
      hostname.endsWith('.internal') ||
      hostname === '127.0.0.1' ||
      hostname === '::1'
    ) {
      res.status(400).json({ error: 'SSRF_BLOCKED', message: 'Local network addresses are restricted' });
      return;
    }

    // DNS check to prevent SSRF against internal/private subnets
    try {
      const lookupRecords = await dns.promises.lookup(hostname, { all: true });
      for (const rec of lookupRecords) {
        if (isPrivateOrReservedIp(rec.address)) {
          res.status(400).json({
            error: 'SSRF_BLOCKED',
            message: 'Target hostname resolves to a restricted private or internal IP address',
          });
          return;
        }
      }
    } catch {
      // DNS resolution failed; return offline suggestion gracefully
      res.json({
        url: cleanUrl,
        title: offlineTitle,
        provider: providerMeta.id,
        brandColor: providerMeta.brandColor,
        shortLabel: providerMeta.shortLabel,
        fetched: false,
      });
      return;
    }

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 3000);

      const resp = await fetch(cleanUrl, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'Procurator/1.0 (+https://github.com/procurator)',
          Accept: 'text/html,application/xhtml+xml,text/plain',
        },
        redirect: 'follow',
      });
      clearTimeout(timeoutId);

      const finalUrl = resp.url || cleanUrl;
      const finalParsed = new URL(finalUrl);
      try {
        const finalLookup = await dns.promises.lookup(finalParsed.hostname, { all: true });
        for (const rec of finalLookup) {
          if (isPrivateOrReservedIp(rec.address)) {
            res.status(400).json({
              error: 'SSRF_BLOCKED',
              message: 'Redirect target resolves to a restricted internal address',
            });
            return;
          }
        }
      } catch {
        // ignore lookup error on redirect
      }

      // Read up to 128 KB
      const reader = resp.body?.getReader();
      let text = '';
      if (reader) {
        let receivedBytes = 0;
        const decoder = new TextDecoder();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            receivedBytes += value.length;
            text += decoder.decode(value, { stream: true });
            if (receivedBytes >= 131072 || text.includes('</title>') || text.includes('</TITLE>')) {
              await reader.cancel();
              break;
            }
          }
        }
      } else {
        text = await resp.text();
      }

      const extractedTitle = extractHtmlTitle(text);
      const title = extractedTitle && extractedTitle.length > 0 ? extractedTitle : offlineTitle;
      const finalClassified = classifyLinkProvider(finalUrl);

      res.json({
        url: cleanUrl,
        title,
        provider: finalClassified.id,
        brandColor: finalClassified.brandColor,
        shortLabel: finalClassified.shortLabel,
        fetched: true,
      });
    } catch {
      // Network error or timeout: graceful offline fallback
      res.json({
        url: cleanUrl,
        title: offlineTitle,
        provider: providerMeta.id,
        brandColor: providerMeta.brandColor,
        shortLabel: providerMeta.shortLabel,
        fetched: false,
      });
    }
  });

  // --- TASKS & RECURRING TASK SERIES ---
  const mapTask = mapTaskRow;

  router.get('/tasks', (_req, res) => {
    const rows = db
      .prepare('SELECT * FROM tasks WHERE deleted_at IS NULL ORDER BY completed ASC, created_at DESC')
      .all() as Array<Record<string, unknown>>;
    res.json(hydrateTasksWithMeta(db, rows.map(mapTask)));
  });

  router.get('/tasks/series', (req: Request, res: Response) => {
    const q = req.query as Record<string, string | undefined>;
    const data = getTaskSeriesSummaries(db, {
      view: (q.view as any) || 'all',
      category: q.category,
      priority: q.priority,
      search: q.search,
      sortBy: (q.sortBy as any) || 'time_asc',
      nowIsoStr: q.nowIsoStr,
      limit: q.limit ? Number(q.limit) : undefined,
      offset: q.offset ? Number(q.offset) : undefined,
    });
    res.json(data);
  });

  router.get('/tasks/:id/occurrences', (req: Request, res: Response) => {
    const q = req.query as Record<string, string | undefined>;
    const data = getTaskOccurrencesForSeriesPage(db, req.params.id, {
      filter: (q.filter as any) || 'today',
      date: q.date,
      limit: q.limit ? Number(q.limit) : 25,
      offset: q.offset ? Number(q.offset) : 0,
      nowIsoStr: q.nowIsoStr,
    });
    res.json(data);
  });

  router.post('/tasks', (req: Request, res: Response) => {
    const idemKey = String(req.headers['x-idempotency-key'] || req.body?.idempotencyKey || '').trim();
    const cached = getIdempotentResponse(db, idemKey, 'POST:/tasks');
    if (cached) {
      res.status(cached.statusCode).json(cached.payload);
      return;
    }
    const b = req.body as Record<string, unknown>;
    const { title, description, priority, dueDate, dueTime, linkedModule, linkedEntityId } = b;
    if (!String(title || '').trim()) {
      res.status(400).json({ error: 'VALIDATION', message: 'Task title is required' });
      return;
    }
    if (dueDate && !isStrictValidIsoDate(dueDate)) {
      res.status(400).json({ error: 'VALIDATION', message: 'Valid YYYY-MM-DD due date required' });
      return;
    }
    if (b.startDate && !isStrictValidIsoDate(b.startDate)) {
      res.status(400).json({ error: 'VALIDATION', message: 'Valid YYYY-MM-DD start date required' });
      return;
    }
    if (dueTime && !isValidHHMM(dueTime)) {
      res.status(400).json({ error: 'VALIDATION', message: 'Valid HH:MM due time required' });
      return;
    }
    if (b.startTime && !isValidHHMM(b.startTime)) {
      res.status(400).json({ error: 'VALIDATION', message: 'Valid HH:MM start time required' });
      return;
    }
    const recurrence = b.recurrence ? String(b.recurrence) : 'once';
    const recurrenceConfigJson =
      typeof b.recurrenceConfig === 'object' && b.recurrenceConfig !== null
        ? JSON.stringify(b.recurrenceConfig)
        : typeof b.recurrenceConfigJson === 'string'
        ? b.recurrenceConfigJson
        : null;
    const repeatEndType = b.repeatEndType ? String(b.repeatEndType) : 'never';
    const repeatEndDate = b.repeatEndDate && isStrictValidIsoDate(b.repeatEndDate) ? String(b.repeatEndDate) : null;
    const repeatEndCount =
      b.repeatEndCount !== undefined && b.repeatEndCount !== null ? Number(b.repeatEndCount) : null;
    const targetDurationMin =
      b.targetDurationMin !== undefined && b.targetDurationMin !== null && Number(b.targetDurationMin) > 0
        ? Math.max(1, Math.round(Number(b.targetDurationMin)))
        : null;
    const category = b.category ? String(b.category).trim() || 'General' : 'General';
    const categoryId = b.categoryId ? String(b.categoryId) : null;
    const subcategory = b.subcategory ? String(b.subcategory).trim() : '';
    const notes = b.notes ? String(b.notes) : '';
    const importantLinksJson = JSON.stringify(sanitizeLinksArray(b.importantLinks));
    const relatedSubjectId = b.relatedSubjectId ? String(b.relatedSubjectId) : null;
    const relatedProjectId = b.relatedProjectId ? String(b.relatedProjectId) : null;
    const relatedEventId = b.relatedEventId ? String(b.relatedEventId) : null;
    const allDay = b.allDay ? 1 : 0;
    const startDate = b.startDate ? String(b.startDate) : null;
    const startTime = allDay ? null : b.startTime ? String(b.startTime) : null;
    const status = normalizeTaskStatus(b.status, Boolean(b.completed));
    const completed = status === 'completed' ? 1 : 0;
    const autoCompleteOnSubtasks = b.autoCompleteOnSubtasks ? 1 : 0;
    const paused = b.paused ? 1 : 0;
    const effectiveDueDate = dueDate ? String(dueDate) : recurrence !== 'once' ? todayLocalDate() : null;
    const effectiveDueTime = allDay ? null : dueTime ? String(dueTime) : null;
    const normPriority = normalizeTaskPriority(priority);

    const id = newId();
    const ts = nowIso();
    let created: ReturnType<typeof mapTask>;
    db.exec('BEGIN;');
    try {
      db.prepare(
        `INSERT INTO tasks (
          id, title, description, priority, status, start_date, start_time, due_date, due_time, all_day,
          completed, completed_at, linked_module, linked_entity_id, related_subject_id, related_project_id, related_event_id,
          recurrence, recurrence_config_json, repeat_end_type, repeat_end_date, repeat_end_count,
          paused, target_duration_min, category, category_id, subcategory, notes, important_links_json,
          auto_complete_on_subtasks, created_at, updated_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
      ).run(
        id,
        String(title).trim(),
        String(description || ''),
        normPriority,
        status,
        startDate,
        startTime,
        effectiveDueDate,
        effectiveDueTime,
        allDay,
        completed,
        completed ? ts : null,
        linkedModule ? String(linkedModule) : null,
        linkedEntityId ? String(linkedEntityId) : null,
        relatedSubjectId,
        relatedProjectId,
        relatedEventId,
        recurrence,
        recurrenceConfigJson,
        repeatEndType,
        repeatEndDate,
        repeatEndCount,
        paused,
        targetDurationMin,
        category,
        categoryId,
        subcategory,
        notes,
        importantLinksJson,
        autoCompleteOnSubtasks,
        ts,
        ts
      );

      // Optional initial subtasks array
      if (Array.isArray(b.subtasks) && b.subtasks.length > 0) {
        for (const sub of b.subtasks as Array<Record<string, unknown>>) {
          if (sub && String(sub.title || '').trim()) {
            createTaskSubtask(db, id, {
              title: String(sub.title).trim(),
              description: sub.description ? String(sub.description) : '',
              dueDate: sub.dueDate && isStrictValidIsoDate(sub.dueDate) ? String(sub.dueDate) : null,
              priority: normalizeTaskPriority(sub.priority),
            });
          }
        }
      }

      // Optional multiple reminders (stored directly in the existing authoritative `reminders` table)
      if (Array.isArray(b.reminders) && b.reminders.length > 0) {
        createEntityReminders(db, {
          sourceType: 'task',
          sourceId: id,
          title: String(title).trim(),
          baseDate: effectiveDueDate || startDate || todayLocalDate(),
          baseTime: effectiveDueTime || startTime || '09:00',
          category,
          specs: b.reminders as Array<{ timingMode: 'relative' | 'fixed'; offsetMinutes?: number | null; date?: string | null; time?: string | null }>,
        });
      }

      const raw = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as Record<string, unknown>;
      created = hydrateTasksWithMeta(db, [mapTask(raw)])[0];
      logChange('Tasks', 'create', 'task', id, `Created task "${created.title}"`, null, created);
      saveIdempotentResponse(db, idemKey, 'POST:/tasks', 201, created);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
    safeReconcileSchedules();
    res.status(201).json(created);
  });

  router.post('/tasks/bulk', (req: Request, res: Response) => {
    const b = req.body as Record<string, unknown>;
    try {
      const result = bulkUpdateTasks(db, {
        ids: Array.isArray(b.ids) ? b.ids.map(String) : [],
        action: String(b.action || '') as any,
        priority: b.priority ? normalizeTaskPriority(b.priority) : undefined,
        status: b.status ? normalizeTaskStatus(b.status) : undefined,
        category: b.category ? String(b.category) : undefined,
        dueDate: b.dueDate !== undefined ? (b.dueDate ? String(b.dueDate) : null) : undefined,
        dueTime: b.dueTime !== undefined ? (b.dueTime ? String(b.dueTime) : null) : undefined,
      });
      safeReconcileSchedules();
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: 'VALIDATION', message: err instanceof Error ? err.message : 'Bulk update failed' });
    }
  });

  router.put('/tasks/:id', (req: Request, res: Response) => {
    const existing = db.prepare('SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Task not found' });
      return;
    }
    const body = req.body as Record<string, unknown>;
    const scope = body.scope ? String(body.scope) : 'series';

    // Occurrence-only date/time edit
    if (scope === 'occurrence' && body.occurrenceKey) {
      const occKey = String(body.occurrenceKey);
      const nextDate = body.dueDate && isValidLocalDate(body.dueDate) ? String(body.dueDate) : occKey.split('T')[0];
      const nextTime = body.dueTime && isValidHHMM(body.dueTime) ? String(body.dueTime) : occKey.split('T')[1] || '09:00';
      const ts = nowIso();
      upsertTaskOccurrenceState(db, existing, occKey, {
        status: 'rescheduled',
        effectiveDate: nextDate,
        effectiveTime: nextTime,
        rescheduledAt: ts,
        nowIsoStr: ts,
      });
      const updated = mapTask(db.prepare('SELECT * FROM tasks WHERE id = ?').get(req.params.id) as Record<string, unknown>);
      res.json(updated);
      return;
    }

    const title = body.title !== undefined ? String(body.title).trim() : String(existing.title);
    if (!title) {
      res.status(400).json({ error: 'VALIDATION', message: 'Task title cannot be empty' });
      return;
    }
    const description = body.description !== undefined ? String(body.description) : String(existing.description);
    const priority = body.priority !== undefined ? normalizeTaskPriority(body.priority) : normalizeTaskPriority(existing.priority);
    const allDay = body.allDay !== undefined ? (body.allDay ? 1 : 0) : Number(existing.all_day ?? 0);
    const startDate =
      body.startDate !== undefined ? (body.startDate ? String(body.startDate) : null) : (existing.start_date as string | null);
    if (startDate && !isStrictValidIsoDate(startDate)) {
      res.status(400).json({ error: 'VALIDATION', message: 'Valid YYYY-MM-DD start date required' });
      return;
    }
    const startTime = allDay
      ? null
      : body.startTime !== undefined
      ? body.startTime
        ? String(body.startTime)
        : null
      : (existing.start_time as string | null);
    if (startTime && !isValidHHMM(startTime)) {
      res.status(400).json({ error: 'VALIDATION', message: 'Valid HH:MM start time required' });
      return;
    }
    const dueDate =
      body.dueDate !== undefined ? (body.dueDate ? String(body.dueDate) : null) : (existing.due_date as string | null);
    if (dueDate && !isStrictValidIsoDate(dueDate)) {
      res.status(400).json({ error: 'VALIDATION', message: 'Valid YYYY-MM-DD due date required' });
      return;
    }
    const dueTime = allDay
      ? null
      : body.dueTime !== undefined
      ? body.dueTime
        ? String(body.dueTime)
        : null
      : (existing.due_time as string | null);
    if (dueTime && !isValidHHMM(dueTime)) {
      res.status(400).json({ error: 'VALIDATION', message: 'Valid HH:MM due time required' });
      return;
    }

    const nextRecurrence =
      body.recurrence !== undefined ? String(body.recurrence) : String(existing.recurrence || 'once');
    const nextRecurrenceConfigJson =
      body.recurrenceConfig !== undefined
        ? body.recurrenceConfig
          ? JSON.stringify(body.recurrenceConfig)
          : null
        : (existing.recurrence_config_json as string | null);
    const nextRepeatEndType =
      body.repeatEndType !== undefined ? String(body.repeatEndType) : String(existing.repeat_end_type || 'never');
    const nextRepeatEndDate =
      body.repeatEndDate !== undefined
        ? body.repeatEndDate
          ? String(body.repeatEndDate)
          : null
        : (existing.repeat_end_date as string | null);
    const nextRepeatEndCount =
      body.repeatEndCount !== undefined
        ? body.repeatEndCount !== null
          ? Number(body.repeatEndCount)
          : null
        : (existing.repeat_end_count as number | null);
    const nextPaused = body.paused !== undefined ? (body.paused ? 1 : 0) : Number(existing.paused ?? 0);
    const nextTargetDurationMin =
      body.targetDurationMin !== undefined
        ? body.targetDurationMin !== null && Number(body.targetDurationMin) > 0
          ? Math.max(1, Math.round(Number(body.targetDurationMin)))
          : null
        : (existing.target_duration_min as number | null);
    const nextCategory =
      body.category !== undefined ? String(body.category).trim() || 'General' : String(existing.category || 'General');
    const nextCategoryId =
      body.categoryId !== undefined ? (body.categoryId ? String(body.categoryId) : null) : (existing.category_id as string | null);
    const nextSubcategory =
      body.subcategory !== undefined ? String(body.subcategory).trim() : String(existing.subcategory || '');
    const nextNotes = body.notes !== undefined ? String(body.notes) : String(existing.notes || '');
    const nextImportantLinksJson =
      body.importantLinks !== undefined
        ? JSON.stringify(sanitizeLinksArray(body.importantLinks))
        : String(existing.important_links_json || '[]');
    const nextRelatedSubjectId =
      body.relatedSubjectId !== undefined
        ? body.relatedSubjectId
          ? String(body.relatedSubjectId)
          : null
        : (existing.related_subject_id as string | null);
    const nextRelatedProjectId =
      body.relatedProjectId !== undefined
        ? body.relatedProjectId
          ? String(body.relatedProjectId)
          : null
        : (existing.related_project_id as string | null);
    const nextRelatedEventId =
      body.relatedEventId !== undefined
        ? body.relatedEventId
          ? String(body.relatedEventId)
          : null
        : (existing.related_event_id as string | null);
    const nextAutoComplete =
      body.autoCompleteOnSubtasks !== undefined
        ? body.autoCompleteOnSubtasks
          ? 1
          : 0
        : Number(existing.auto_complete_on_subtasks ?? 0);

    const prevCompleted = Boolean(existing.completed);
    let nextStatus = normalizeTaskStatus(existing.status, prevCompleted);
    let completed = Number(existing.completed);
    if (body.status !== undefined) {
      nextStatus = normalizeTaskStatus(body.status);
      completed = nextStatus === 'completed' ? 1 : 0;
    } else if (body.completed !== undefined) {
      completed = body.completed ? 1 : 0;
      nextStatus = completed ? 'completed' : nextStatus === 'completed' ? 'not_started' : nextStatus;
    }
    const completedAt =
      Boolean(completed) !== prevCompleted
        ? completed
          ? nowIso()
          : null
        : (existing.completed_at as string | null);
    const nowMs = body.nowIso && Number.isFinite(Date.parse(String(body.nowIso))) ? Date.parse(String(body.nowIso)) : Date.now();
    const ts = nowIso();

    // Recurring "this and future occurrences" split: cap original series before fromDate and spawn new series
    if (scope === 'future' && String(existing.recurrence || 'once') !== 'once') {
      const fromDate = body.fromDate && isStrictValidIsoDate(body.fromDate) ? String(body.fromDate) : dueDate || todayLocalDate();
      const prevEnd = fromDate > String(existing.due_date || fromDate)
        ? new Date(new Date(`${fromDate}T12:00:00`).getTime() - 86400000).toISOString().slice(0, 10)
        : fromDate;
      const newTaskId = newId();
      db.exec('BEGIN;');
      try {
        db.prepare(`UPDATE tasks SET repeat_end_type = 'on_date', repeat_end_date = ?, updated_at = ? WHERE id = ?`).run(
          prevEnd,
          ts,
          req.params.id
        );
        db.prepare(
          `INSERT INTO tasks (
            id, title, description, priority, status, start_date, start_time, due_date, due_time, all_day,
            completed, completed_at, linked_module, linked_entity_id, related_subject_id, related_project_id, related_event_id,
            recurrence, recurrence_config_json, repeat_end_type, repeat_end_date, repeat_end_count,
            paused, target_duration_min, category, category_id, subcategory, notes, important_links_json,
            auto_complete_on_subtasks, created_at, updated_at, deleted_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
        ).run(
          newTaskId,
          title,
          description,
          priority,
          'not_started',
          startDate,
          startTime,
          fromDate,
          dueTime,
          allDay,
          existing.linked_module ? String(existing.linked_module) : null,
          existing.linked_entity_id ? String(existing.linked_entity_id) : null,
          nextRelatedSubjectId,
          nextRelatedProjectId,
          nextRelatedEventId,
          nextRecurrence,
          nextRecurrenceConfigJson,
          nextRepeatEndType,
          nextRepeatEndDate,
          nextRepeatEndCount,
          nextPaused,
          nextTargetDurationMin,
          nextCategory,
          nextCategoryId,
          nextSubcategory,
          nextNotes,
          nextImportantLinksJson,
          nextAutoComplete,
          ts,
          ts
        );
        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }
      const createdSplit = hydrateTasksWithMeta(db, [
        mapTask(db.prepare('SELECT * FROM tasks WHERE id = ?').get(newTaskId) as Record<string, unknown>),
      ])[0];
      res.json(createdSplit);
      return;
    }

    const expectedRev = (body as { expectedRevision?: unknown }).expectedRevision;
    if (expectedRev !== undefined && expectedRev !== null && Number.isFinite(Number(expectedRev))) {
      const currentRev = Number(existing.revision || 1);
      if (Number(expectedRev) !== currentRev) {
        res.status(409).json({
          code: 'RECORD_CONFLICT',
          error: 'RECORD_CONFLICT',
          message: `Task was modified elsewhere (expected revision ${expectedRev}, current revision ${currentRev}).`,
          currentRevision: currentRev,
          expectedRevision: Number(expectedRev),
          retryable: false,
          latest: hydrateTasksWithMeta(db, [mapTask(existing)])[0],
        });
        return;
      }
    }

    const opId = newId();
    let updated: ReturnType<typeof mapTask>;
    db.exec('BEGIN;');
    try {
      db.prepare(
        `UPDATE tasks
         SET title = ?, description = ?, priority = ?, status = ?, start_date = ?, start_time = ?,
             due_date = ?, due_time = ?, all_day = ?, completed = ?, completed_at = ?,
             related_subject_id = ?, related_project_id = ?, related_event_id = ?,
             recurrence = ?, recurrence_config_json = ?, repeat_end_type = ?, repeat_end_date = ?,
             repeat_end_count = ?, paused = ?, target_duration_min = ?, category = ?, category_id = ?,
             subcategory = ?, notes = ?, important_links_json = ?, auto_complete_on_subtasks = ?,
             revision = COALESCE(revision, 1) + 1, last_origin = 'human_gui', last_operation_id = ?,
             updated_at = ?
         WHERE id = ?`
      ).run(
        title,
        description,
        priority,
        nextStatus,
        startDate,
        startTime,
        dueDate,
        dueTime,
        allDay,
        completed,
        completedAt,
        nextRelatedSubjectId,
        nextRelatedProjectId,
        nextRelatedEventId,
        nextRecurrence,
        nextRecurrenceConfigJson,
        nextRepeatEndType,
        nextRepeatEndDate,
        nextRepeatEndCount,
        nextPaused,
        nextTargetDurationMin,
        nextCategory,
        nextCategoryId,
        nextSubcategory,
        nextNotes,
        nextImportantLinksJson,
        nextAutoComplete,
        opId,
        ts,
        req.params.id
      );

      // Sync one-time occurrence state if completed toggled directly via PUT /tasks/:id
      if (nextRecurrence === 'once' && Boolean(completed) !== prevCompleted) {
        const occKey = `${dueDate || todayLocalDate()}T${dueTime || '09:00'}`;
        upsertTaskOccurrenceState(db, { ...existing, due_date: dueDate, due_time: dueTime }, occKey, {
          status: completed ? 'completed' : 'scheduled',
          completedAt: completed ? ts : null,
          nowIsoStr: ts,
        });
      }

      if (body.dueDate !== undefined || body.title !== undefined || body.dueTime !== undefined) {
        syncRelativeRemindersForSource(db, 'task', req.params.id, dueDate, dueTime, title);
      }
      if (Boolean(completed) !== prevCompleted) {
        syncRemindersOnTaskCompletionChange(db, req.params.id, Boolean(completed), nowMs);
      }

      updated = hydrateTasksWithMeta(db, [
        mapTask(db.prepare('SELECT * FROM tasks WHERE id = ?').get(req.params.id) as Record<string, unknown>),
      ])[0];
      logChange('Tasks', 'update', 'task', req.params.id, `Updated task "${updated.title}"`, mapTask(existing), updated);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
    safeReconcileSchedules();
    globalOperationCoordinator.emit({
      type: Boolean(completed) && !prevCompleted ? 'task.completed' : 'task.updated',
      module: 'planner',
      entityType: 'task',
      entityId: req.params.id,
      origin: 'human_gui',
      operationId: opId,
      summary: `Updated task "${updated.title}"`,
    });
    res.json(updated);
  });

  router.patch('/tasks/:id/status', (req: Request, res: Response) => {
    const existing = db.prepare('SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Task not found' });
      return;
    }
    const status = normalizeTaskStatus(req.body?.status);
    const completed = status === 'completed' ? 1 : 0;
    const ts = nowIso();
    db.exec('BEGIN;');
    try {
      db.prepare('UPDATE tasks SET status = ?, completed = ?, completed_at = ?, updated_at = ? WHERE id = ?').run(
        status,
        completed,
        completed ? ts : null,
        ts,
        req.params.id
      );
      if (String(existing.recurrence || 'once') === 'once') {
        const occKey = `${existing.due_date || todayLocalDate()}T${existing.due_time || '09:00'}`;
        upsertTaskOccurrenceState(db, existing, occKey, {
          status: completed ? 'completed' : status === 'cancelled' ? 'cancelled' : 'scheduled',
          completedAt: completed ? ts : null,
          nowIsoStr: ts,
        });
        syncRemindersOnTaskCompletionChange(db, req.params.id, Boolean(completed), Date.now());
      }
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
    const updated = hydrateTasksWithMeta(db, [
      mapTask(db.prepare('SELECT * FROM tasks WHERE id = ?').get(req.params.id) as Record<string, unknown>),
    ])[0];
    safeReconcileSchedules();
    res.json(updated);
  });

  // --- TASK SUBTASKS & MULTI-REMINDERS ---
  router.get('/tasks/:id/subtasks', (req: Request, res: Response) => {
    res.json(listTaskSubtasks(db, req.params.id));
  });

  router.post('/tasks/:id/subtasks', (req: Request, res: Response) => {
    const existing = db.prepare('SELECT id FROM tasks WHERE id = ? AND deleted_at IS NULL').get(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Task not found' });
      return;
    }
    try {
      const created = createTaskSubtask(db, req.params.id, {
        title: String(req.body?.title || ''),
        description: req.body?.description ? String(req.body.description) : '',
        dueDate: req.body?.dueDate ? String(req.body.dueDate) : null,
        priority: normalizeTaskPriority(req.body?.priority),
      });
      res.status(201).json(created);
    } catch (err) {
      res.status(400).json({ error: 'VALIDATION', message: err instanceof Error ? err.message : 'Invalid subtask' });
    }
  });

  router.post('/tasks/:id/subtasks/reorder', (req: Request, res: Response) => {
    const orderedIds = Array.isArray(req.body?.orderedIds) ? req.body.orderedIds.map(String) : [];
    const list = reorderTaskSubtasks(db, req.params.id, orderedIds);
    res.json(list);
  });

  router.put('/tasks/:id/subtasks/:subId', (req: Request, res: Response) => {
    try {
      const prefRow = db.prepare(`SELECT value_json FROM preferences WHERE key = 'app_preferences'`).get() as
        | { value_json?: string }
        | undefined;
      let globalAutoCompletePref = false;
      if (prefRow?.value_json) {
        try {
          globalAutoCompletePref = Boolean(JSON.parse(prefRow.value_json)?.autoCompleteTaskOnSubtasks);
        } catch {}
      }
      const result = updateTaskSubtask(db, req.params.id, req.params.subId, {
        title: req.body?.title !== undefined ? String(req.body.title) : undefined,
        description: req.body?.description !== undefined ? String(req.body.description) : undefined,
        completed: req.body?.completed !== undefined ? Boolean(req.body.completed) : undefined,
        dueDate: req.body?.dueDate !== undefined ? (req.body.dueDate ? String(req.body.dueDate) : null) : undefined,
        priority: req.body?.priority !== undefined ? normalizeTaskPriority(req.body.priority) : undefined,
        globalAutoCompletePref,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: 'VALIDATION', message: err instanceof Error ? err.message : 'Update subtask failed' });
    }
  });

  router.delete('/tasks/:id/subtasks/:subId', (req: Request, res: Response) => {
    const ok = deleteTaskSubtask(db, req.params.id, req.params.subId);
    res.json({ deleted: ok });
  });

  router.get('/tasks/:id/reminders', (req: Request, res: Response) => {
    res.json(listEntityReminders(db, 'task', req.params.id));
  });

  router.post('/tasks/:id/reminders', (req: Request, res: Response) => {
    const existing = db.prepare('SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Task not found' });
      return;
    }
    const specs = Array.isArray(req.body?.reminders) ? req.body.reminders : [req.body];
    const created = createEntityReminders(db, {
      sourceType: 'task',
      sourceId: req.params.id,
      title: String(existing.title),
      baseDate: existing.due_date ? String(existing.due_date) : todayLocalDate(),
      baseTime: existing.due_time ? String(existing.due_time) : '09:00',
      category: String(existing.category || 'Study'),
      specs,
    });
    safeReconcileSchedules();
    res.status(201).json(created);
  });

  router.delete('/tasks/:id/reminders/:remId', (req: Request, res: Response) => {
    db.prepare('UPDATE reminders SET deleted_at = ?, updated_at = ? WHERE id = ? AND (linked_task_id = ? OR (source_type = \'task\' AND source_id = ?))').run(
      nowIso(),
      nowIso(),
      req.params.remId,
      req.params.id,
      req.params.id
    );
    safeReconcileSchedules();
    res.json({ deleted: true });
  });

  router.post('/tasks/:id/complete', (req: Request, res: Response) => {
    const existing = db.prepare('SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Task not found' });
      return;
    }
    const b = req.body as Record<string, unknown>;
    const completed = b.completed !== false;
    const isRecurring = String(existing.recurrence || 'once') !== 'once';
    const fallbackKey = `${String(existing.due_date || todayLocalDate())}T${String(existing.due_time || '09:00')}`;
    const occKey = b.occurrenceKey ? String(b.occurrenceKey) : fallbackKey;
    const ts = b.nowIso ? String(b.nowIso) : nowIso();
    const actualDurationMin =
      b.actualDurationMin !== undefined && b.actualDurationMin !== null ? Number(b.actualDurationMin) : undefined;

    db.exec('BEGIN;');
    try {
      upsertTaskOccurrenceState(db, existing, occKey, {
        status: completed ? 'completed' : 'scheduled',
        completedAt: completed ? ts : null,
        snoozedUntil: null,
        actualDurationMin,
        nowIsoStr: ts,
      });

      if (!isRecurring) {
        db.prepare('UPDATE tasks SET completed = ?, status = ?, completed_at = ?, updated_at = ? WHERE id = ?').run(
          completed ? 1 : 0,
          completed ? 'completed' : 'not_started',
          completed ? ts : null,
          ts,
          req.params.id
        );
        syncRemindersOnTaskCompletionChange(db, req.params.id, completed, Date.parse(ts) || Date.now());
      }
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    const updated = mapTask(db.prepare('SELECT * FROM tasks WHERE id = ?').get(req.params.id) as Record<string, unknown>);
    safeReconcileSchedules();
    res.json({ success: true, completed, occurrenceKey: occKey, task: updated });
  });

  router.post('/tasks/:id/skip', (req: Request, res: Response) => {
    const existing = db.prepare('SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Task not found' });
      return;
    }
    const b = req.body as Record<string, unknown>;
    const fallbackKey = `${String(existing.due_date || todayLocalDate())}T${String(existing.due_time || '09:00')}`;
    const occKey = b.occurrenceKey ? String(b.occurrenceKey) : fallbackKey;
    const ts = b.nowIso ? String(b.nowIso) : nowIso();
    upsertTaskOccurrenceState(db, existing, occKey, {
      status: 'skipped',
      skippedAt: ts,
      snoozedUntil: null,
      nowIsoStr: ts,
    });
    safeReconcileSchedules();
    res.json({ success: true, status: 'skipped', occurrenceKey: occKey });
  });

  router.post('/tasks/:id/snooze', (req: Request, res: Response) => {
    const existing = db.prepare('SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Task not found' });
      return;
    }
    const b = req.body as Record<string, unknown>;
    const baseMs = b.nowIso ? Date.parse(String(b.nowIso)) : Date.now();
    const minutes = Math.max(1, Math.min(1440, Number(b.minutes ?? 10)));
    const snoozedUntil = b.snoozedUntil
      ? String(b.snoozedUntil)
      : new Date((Number.isFinite(baseMs) ? baseMs : Date.now()) + minutes * 60 * 1000).toISOString();
    const fallbackKey = `${String(existing.due_date || todayLocalDate())}T${String(existing.due_time || '09:00')}`;
    const occKey = b.occurrenceKey ? String(b.occurrenceKey) : fallbackKey;
    const ts = b.nowIso ? String(b.nowIso) : nowIso();
    upsertTaskOccurrenceState(db, existing, occKey, {
      status: 'snoozed',
      snoozedUntil,
      nowIsoStr: ts,
    });
    safeReconcileSchedules();
    res.json({ success: true, occurrenceKey: occKey, snoozedUntil });
  });

  router.post('/tasks/:id/dismiss', (req: Request, res: Response) => {
    const existing = db.prepare('SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Task not found' });
      return;
    }
    const b = req.body as Record<string, unknown>;
    const fallbackKey = `${String(existing.due_date || todayLocalDate())}T${String(existing.due_time || '09:00')}`;
    const occKey = b.occurrenceKey ? String(b.occurrenceKey) : fallbackKey;
    const ts = b.nowIso ? String(b.nowIso) : nowIso();
    upsertTaskOccurrenceState(db, existing, occKey, {
      status: 'dismissed',
      dismissedAt: ts,
      snoozedUntil: null,
      nowIsoStr: ts,
    });
    safeReconcileSchedules();
    res.json({ success: true, status: 'dismissed', occurrenceKey: occKey });
  });

  router.post('/tasks/:id/reschedule', (req: Request, res: Response) => {
    const existing = db.prepare('SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Task not found' });
      return;
    }
    const b = req.body as Record<string, unknown>;
    const fallbackKey = `${String(existing.due_date || todayLocalDate())}T${String(existing.due_time || '09:00')}`;
    const occKey = String(b.occurrenceKey || fallbackKey);
    const [occDate, occTime] = occKey.split('T');
    const newDate = String(b.newDate || occDate || todayLocalDate()).trim();
    const newTime = String(b.newTime || occTime || '09:00').trim();
    if (!isValidLocalDate(newDate) || !isValidHHMM(newTime)) {
      res.status(400).json({ error: 'VALIDATION', message: 'Valid newDate (YYYY-MM-DD) and newTime (HH:MM) required' });
      return;
    }
    const ts = nowIso();
    db.exec('BEGIN;');
    try {
      upsertTaskOccurrenceState(db, existing, occKey, {
        status: 'rescheduled',
        effectiveDate: newDate,
        effectiveTime: newTime,
        rescheduledAt: ts,
        snoozedUntil: null,
        nowIsoStr: ts,
      });
      if (String(existing.recurrence || 'once') === 'once') {
        db.prepare('UPDATE tasks SET due_date = ?, due_time = ?, updated_at = ? WHERE id = ?').run(
          newDate,
          newTime,
          ts,
          req.params.id
        );
      }
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
    safeReconcileSchedules();
    res.json({ success: true, occurrenceKey: occKey, newDate, newTime });
  });

  router.post('/tasks/:id/pause', (req: Request, res: Response) => {
    const existing = db.prepare('SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Task not found' });
      return;
    }
    const paused = req.body?.paused !== false ? 1 : 0;
    const ts = nowIso();
    db.prepare('UPDATE tasks SET paused = ?, updated_at = ? WHERE id = ?').run(paused, ts, req.params.id);
    const updated = mapTask(db.prepare('SELECT * FROM tasks WHERE id = ?').get(req.params.id) as Record<string, unknown>);
    safeReconcileSchedules();
    res.json(updated);
  });

  router.post('/tasks/:id/duplicate', (req: Request, res: Response) => {
    const existing = db.prepare('SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Task not found' });
      return;
    }
    const id = newId();
    const ts = nowIso();
    db.exec('BEGIN;');
    try {
      db.prepare(
        `INSERT INTO tasks (
          id, title, description, priority, status, start_date, start_time, due_date, due_time, all_day,
          completed, completed_at, linked_module, linked_entity_id, related_subject_id, related_project_id, related_event_id,
          recurrence, recurrence_config_json, repeat_end_type, repeat_end_date, repeat_end_count,
          paused, target_duration_min, category, category_id, subcategory, notes, important_links_json,
          auto_complete_on_subtasks, created_at, updated_at, deleted_at
        ) VALUES (?, ?, ?, ?, 'not_started', ?, ?, ?, ?, ?, 0, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
      ).run(
        id,
        `${String(existing.title)} (Copy)`,
        String(existing.description || ''),
        normalizeTaskPriority(existing.priority),
        existing.start_date ? String(existing.start_date) : null,
        existing.start_time ? String(existing.start_time) : null,
        existing.due_date ? String(existing.due_date) : null,
        existing.due_time ? String(existing.due_time) : null,
        Number(existing.all_day ?? 0),
        existing.linked_module ? String(existing.linked_module) : null,
        existing.linked_entity_id ? String(existing.linked_entity_id) : null,
        existing.related_subject_id ? String(existing.related_subject_id) : null,
        existing.related_project_id ? String(existing.related_project_id) : null,
        existing.related_event_id ? String(existing.related_event_id) : null,
        String(existing.recurrence || 'once'),
        existing.recurrence_config_json ? String(existing.recurrence_config_json) : null,
        String(existing.repeat_end_type || 'never'),
        existing.repeat_end_date ? String(existing.repeat_end_date) : null,
        existing.repeat_end_count !== null && existing.repeat_end_count !== undefined ? Number(existing.repeat_end_count) : null,
        existing.target_duration_min !== null && existing.target_duration_min !== undefined ? Number(existing.target_duration_min) : null,
        String(existing.category || 'General'),
        existing.category_id ? String(existing.category_id) : null,
        String(existing.subcategory || ''),
        String(existing.notes || ''),
        String(existing.important_links_json || '[]'),
        Number(existing.auto_complete_on_subtasks ?? 0),
        ts,
        ts
      );
      const origSubs = listTaskSubtasks(db, req.params.id);
      for (const s of origSubs) {
        createTaskSubtask(db, id, {
          title: s.title,
          description: s.description,
          dueDate: s.dueDate,
          priority: s.priority,
        });
      }
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
    const created = hydrateTasksWithMeta(db, [
      mapTask(db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as Record<string, unknown>),
    ])[0];
    res.status(201).json(created);
  });

  router.delete('/tasks/:id', (req: Request, res: Response) => {
    const existing = db.prepare('SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    const scope = String(req.query.scope || req.body?.scope || 'series');
    const ts = nowIso();

    if (scope === 'occurrence') {
      const occKey = String(
        req.query.occurrenceKey ||
          req.body?.occurrenceKey ||
          `${existing.due_date || todayLocalDate()}T${existing.due_time || '09:00'}`
      );
      upsertTaskOccurrenceState(db, existing, occKey, {
        status: 'cancelled',
        dismissedAt: ts,
        nowIsoStr: ts,
      });
      safeReconcileSchedules();
      res.json({ deleted: true, scope: 'occurrence', occurrenceKey: occKey });
      return;
    }

    if (scope === 'future') {
      const fromDate = String(req.query.fromDate || req.body?.fromDate || todayLocalDate());
      db.prepare(`UPDATE tasks SET repeat_end_type = 'on_date', repeat_end_date = ?, updated_at = ? WHERE id = ?`).run(
        fromDate,
        ts,
        req.params.id
      );
      safeReconcileSchedules();
      res.json({ updated: true, scope: 'future', fromDate });
      return;
    }

    db.exec('BEGIN;');
    try {
      db.prepare('UPDATE tasks SET deleted_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, req.params.id);
      suppressRemindersForDeletedSource(db, 'task', req.params.id);
      logChange('Tasks', 'delete', 'task', req.params.id, `Moved task "${String(existing.title)}" to Recycle Bin`);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
    safeReconcileSchedules();
    res.json({ deleted: true, scope: 'series' });
  });

  // --- PLANNER ACTIVITIES ---
  const mapActivity = (r: Record<string, unknown>, actCatsMap?: Map<string, ReturnType<typeof listActivityCategories>[number]>) => {
    const actCatId = r.activity_category_id ? String(r.activity_category_id) : null;
    const actSubId = r.activity_subcategory_id ? String(r.activity_subcategory_id) : null;
    const catMeta = actCatId && actCatsMap ? actCatsMap.get(actCatId) : undefined;
    return {
      id: String(r.id),
      title: String(r.title),
      description: String(r.description || ''),
      category: String(r.category || 'Personal'),
      trackedWorkKind: String(r.tracked_work_kind || 'other'),
      activityCategoryId: actCatId,
      activitySubcategoryId: actSubId,
      activityCategoryName: catMeta?.name || null,
      activityCategoryColor: catMeta?.color || null,
      date: r.date ? String(r.date) : null,
      startTime: r.start_time ? String(r.start_time) : null,
      endTime: r.end_time ? String(r.end_time) : null,
      plannedDurationMin:
        r.planned_duration_min !== null && r.planned_duration_min !== undefined
          ? Number(r.planned_duration_min)
          : 30,
      actualDurationSec: Number(r.actual_duration_sec || 0),
      deadline: r.deadline ? String(r.deadline) : null,
      priority: String(r.priority || 'medium'),
      state: String(r.state || 'planned'),
      linkedSubjectId: r.linked_subject_id ? String(r.linked_subject_id) : null,
      linkedTopicId: r.linked_topic_id ? String(r.linked_topic_id) : null,
      linkedProjectId: r.linked_project_id ? String(r.linked_project_id) : null,
      linkedTaskId: r.linked_task_id ? String(r.linked_task_id) : null,
      templateId: r.template_id ? String(r.template_id) : null,
      templateEntryId: r.template_entry_id ? String(r.template_entry_id) : null,
      occurrenceKey: r.occurrence_key ? String(r.occurrence_key) : null,
      notes: String(r.notes || ''),
      createdAt: String(r.created_at),
      deletedAt: r.deleted_at ? String(r.deleted_at) : null,
    };
  };

  router.get('/planner/activities', (_req, res) => {
    const actMap = new Map(listActivityCategories(db, true).map((c) => [c.id, c]));
    const rows = db
      .prepare('SELECT * FROM planner_activities WHERE deleted_at IS NULL ORDER BY date ASC, start_time ASC, created_at DESC')
      .all() as Array<Record<string, unknown>>;
    res.json(rows.map((r) => mapActivity(r, actMap)));
  });

  router.post('/planner/activities', (req: Request, res: Response) => {
    const idemKey = String(req.headers['x-idempotency-key'] || req.body?.idempotencyKey || '').trim();
    const cached = getIdempotentResponse(db, idemKey, 'POST:/planner/activities');
    if (cached) {
      res.status(cached.statusCode).json(cached.payload);
      return;
    }
    const b = req.body as Record<string, unknown>;
    if (!String(b.title || '').trim()) {
      res.status(400).json({ error: 'VALIDATION', message: 'Activity title is required' });
      return;
    }
    if (b.date && !isValidLocalDate(b.date)) {
      res.status(400).json({ error: 'VALIDATION', message: 'Valid YYYY-MM-DD date required' });
      return;
    }
    if (b.startTime && !isValidHHMM(b.startTime)) {
      res.status(400).json({ error: 'VALIDATION', message: 'Valid HH:MM startTime required' });
      return;
    }
    if (b.endTime && !isValidHHMM(b.endTime)) {
      res.status(400).json({ error: 'VALIDATION', message: 'Valid HH:MM endTime required' });
      return;
    }
    if (b.startTime && b.endTime && String(b.endTime) <= String(b.startTime)) {
      res.status(400).json({ error: 'VALIDATION', message: 'End time must be after start time' });
      return;
    }

    const id = newId();
    const ts = nowIso();
    let linkedTaskId = b.linkedTaskId ? String(b.linkedTaskId) : null;
    const reminderOffset = Number(b.reminderOffsetMinutes ?? 0);
    let created: ReturnType<typeof mapActivity>;

    db.exec('BEGIN;');
    try {
      const catRec = resolveActiveCategory(db, 'learning', {
        categoryId: b.categoryId ? String(b.categoryId) : null,
        categoryName: b.category ? String(b.category) : null,
      });
      const actCategory = catRec ? catRec.name : String(b.category || 'Personal');
      const actCategoryId = catRec ? catRec.id : b.categoryId ? String(b.categoryId) : null;
      const dynCat = resolveActivityCategorySelection(db, {
        activityCategoryId: b.activityCategoryId ? String(b.activityCategoryId) : null,
        activitySubcategoryId: b.activitySubcategoryId ? String(b.activitySubcategoryId) : null,
        trackedWorkKind: b.trackedWorkKind ? String(b.trackedWorkKind) : null,
      });

      if (b.alsoAddToTasks && !linkedTaskId) {
        linkedTaskId = newId();
        db.prepare(
          `INSERT INTO tasks (id, title, description, priority, due_date, completed, completed_at, linked_module, linked_entity_id, created_at, deleted_at)
           VALUES (?, ?, ?, ?, ?, 0, NULL, 'planner', ?, ?, NULL)`
        ).run(
          linkedTaskId,
          String(b.title).trim(),
          String(b.description || ''),
          String(b.priority || 'medium'),
          b.deadline ? String(b.deadline) : null, // Planned date != deadline unless explicitly provided
          id,
          ts
        );
      }

      db.prepare(
        `INSERT INTO planner_activities (
          id, title, description, category, category_id, tracked_work_kind, activity_category_id, activity_subcategory_id,
          date, start_time, end_time, planned_duration_min, actual_duration_sec, deadline, priority, state,
          linked_subject_id, linked_topic_id, linked_project_id, linked_task_id,
          template_id, template_entry_id, occurrence_key, notes, created_at, updated_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
      ).run(
        id,
        String(b.title).trim(),
        String(b.description || ''),
        actCategory,
        actCategoryId,
        dynCat.legacyKind,
        dynCat.categoryId,
        dynCat.subcategoryId,
        b.date ? String(b.date) : null,
        b.startTime ? String(b.startTime) : null,
        b.endTime ? String(b.endTime) : null,
        b.plannedDurationMin !== undefined && b.plannedDurationMin !== null
          ? Math.max(0, Number(b.plannedDurationMin))
          : 30,
        b.deadline ? String(b.deadline) : null,
        String(b.priority || 'medium'),
        String(b.state || 'planned'),
        b.linkedSubjectId ? String(b.linkedSubjectId) : null,
        b.linkedTopicId ? String(b.linkedTopicId) : null,
        b.linkedProjectId ? String(b.linkedProjectId) : null,
        linkedTaskId,
        b.templateId ? String(b.templateId) : null,
        b.templateEntryId ? String(b.templateEntryId) : null,
        b.occurrenceKey ? String(b.occurrenceKey) : null,
        String(b.notes || ''),
        ts,
        ts
      );

      if (b.alsoAddReminder && b.date && b.startTime) {
        const shifted = shiftDateTimeMinutes(String(b.date), String(b.startTime), reminderOffset);
        db.prepare(
          `INSERT INTO reminders (
            id, title, date, time, recurrence, active_start_hour, active_end_hour, interval_hours, enabled,
            source_type, source_id, source_occurrence_id, timing_mode, offset_minutes, cancel_on_complete,
            missed_policy, suppressed_reason, created_at, deleted_at
          ) VALUES (?, ?, ?, ?, 'once', 8, 22, 1, 1, 'activity', ?, ?, 'relative', ?, 1, 'mark_missed', NULL, ?, NULL)`
        ).run(
          newId(),
          String(b.title).trim(),
          shifted.date,
          shifted.time,
          id,
          b.occurrenceKey ? String(b.occurrenceKey) : null,
          reminderOffset,
          ts
        );
      }

      const actMap = new Map(listActivityCategories(db, true).map((c) => [c.id, c]));
      created = mapActivity(
        db.prepare('SELECT * FROM planner_activities WHERE id = ?').get(id) as Record<string, unknown>,
        actMap
      );
      logChange('Planner', 'create', 'activity', id, `Scheduled "${created.title}"`, null, created);
      saveIdempotentResponse(db, idemKey, 'POST:/planner/activities', 201, created);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      if (err instanceof ServiceError) {
        handleServiceError(res, err);
        return;
      }
      throw err;
    }
    res.status(201).json(created);
  });

  router.put('/planner/activities/:id', (req: Request, res: Response) => {
    const existing = db.prepare('SELECT * FROM planner_activities WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    const b = req.body as Record<string, unknown>;
    const nextTitle = b.title !== undefined ? String(b.title).trim() : String(existing.title);
    const nextDate = b.date !== undefined ? (b.date ? String(b.date) : null) : (existing.date as string | null);
    const nextStart = b.startTime !== undefined ? (b.startTime ? String(b.startTime) : null) : (existing.start_time as string | null);
    const nextEnd = b.endTime !== undefined ? (b.endTime ? String(b.endTime) : null) : (existing.end_time as string | null);
    if (nextDate && !isValidLocalDate(nextDate)) {
      res.status(400).json({ error: 'VALIDATION', message: 'Valid YYYY-MM-DD date required' });
      return;
    }
    if (nextStart && nextEnd && nextEnd <= nextStart) {
      res.status(400).json({ error: 'VALIDATION', message: 'End time must be after start time' });
      return;
    }

    let updated: ReturnType<typeof mapActivity>;
    const ts = nowIso();
    db.exec('BEGIN;');
    try {
      const catRec =
        b.categoryId !== undefined || b.category !== undefined
          ? resolveActiveCategory(db, 'learning', {
              categoryId: b.categoryId ? String(b.categoryId) : null,
              categoryName: b.category ? String(b.category) : null,
              allowArchivedForExisting: true,
            })
          : null;
      const nextCat = catRec ? catRec.name : b.category !== undefined ? String(b.category) : String(existing.category);
      const nextCatId = catRec
        ? catRec.id
        : b.categoryId !== undefined
          ? (b.categoryId ? String(b.categoryId) : null)
          : (existing.category_id as string | null);

      const hasDynUpdate =
        b.activityCategoryId !== undefined || b.activitySubcategoryId !== undefined || b.trackedWorkKind !== undefined;
      const dynCat = hasDynUpdate
        ? resolveActivityCategorySelection(db, {
            activityCategoryId:
              b.activityCategoryId !== undefined
                ? b.activityCategoryId
                  ? String(b.activityCategoryId)
                  : null
                : (existing.activity_category_id as string | null),
            activitySubcategoryId:
              b.activitySubcategoryId !== undefined
                ? b.activitySubcategoryId
                  ? String(b.activitySubcategoryId)
                  : null
                : (existing.activity_subcategory_id as string | null),
            trackedWorkKind:
              b.trackedWorkKind !== undefined
                ? String(b.trackedWorkKind)
                : String(existing.tracked_work_kind || 'other'),
          })
        : null;

      db.prepare(
        `UPDATE planner_activities SET
          title = ?, description = ?, category = ?, category_id = ?, tracked_work_kind = ?,
          activity_category_id = ?, activity_subcategory_id = ?, date = ?,
          start_time = ?, end_time = ?, planned_duration_min = ?, deadline = ?,
          priority = ?, state = ?, linked_subject_id = ?, linked_topic_id = ?,
          linked_project_id = ?, linked_task_id = ?, notes = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        nextTitle,
        b.description !== undefined ? String(b.description) : String(existing.description),
        nextCat,
        nextCatId,
        dynCat ? dynCat.legacyKind : String(existing.tracked_work_kind),
        dynCat ? dynCat.categoryId : (existing.activity_category_id as string | null),
        dynCat ? dynCat.subcategoryId : (existing.activity_subcategory_id as string | null),
        nextDate,
        nextStart,
        nextEnd,
        b.plannedDurationMin !== undefined ? Number(b.plannedDurationMin) : Number(existing.planned_duration_min),
        b.deadline !== undefined ? (b.deadline ? String(b.deadline) : null) : (existing.deadline as string | null),
        b.priority !== undefined ? String(b.priority) : String(existing.priority),
        b.state !== undefined ? String(b.state) : String(existing.state),
        b.linkedSubjectId !== undefined ? (b.linkedSubjectId ? String(b.linkedSubjectId) : null) : (existing.linked_subject_id as string | null),
        b.linkedTopicId !== undefined ? (b.linkedTopicId ? String(b.linkedTopicId) : null) : (existing.linked_topic_id as string | null),
        b.linkedProjectId !== undefined ? (b.linkedProjectId ? String(b.linkedProjectId) : null) : (existing.linked_project_id as string | null),
        b.linkedTaskId !== undefined ? (b.linkedTaskId ? String(b.linkedTaskId) : null) : (existing.linked_task_id as string | null),
        b.notes !== undefined ? String(b.notes) : String(existing.notes),
        ts,
        req.params.id
      );

      // Recalculate linked relative reminders when scheduled date/time/title moves (historic study_sessions untouched)
      if (b.date !== undefined || b.startTime !== undefined || b.title !== undefined) {
        syncRelativeRemindersForSource(db, 'activity', req.params.id, nextDate, nextStart, nextTitle);
      }

      updated = mapActivity(db.prepare('SELECT * FROM planner_activities WHERE id = ?').get(req.params.id) as Record<string, unknown>);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      if (err instanceof ServiceError) {
        handleServiceError(res, err);
        return;
      }
      throw err;
    }
    res.json(updated);
  });

  router.delete('/planner/activities/:id', (req: Request, res: Response) => {
    const ts = nowIso();
    db.exec('BEGIN;');
    try {
      db.prepare('UPDATE planner_activities SET deleted_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, req.params.id);
      suppressRemindersForDeletedSource(db, 'activity', req.params.id);
      logChange('Planner', 'delete', 'activity', req.params.id, 'Moved activity to Recycle Bin');
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
    res.json({ deleted: true });
  });

  // --- TIMETABLE TEMPLATES ---
  router.get('/planner/timetables', (_req, res) => {
    const rows = db.prepare('SELECT * FROM timetable_templates ORDER BY created_at DESC').all() as Array<
      Record<string, unknown>
    >;
    res.json(
      rows.map((r) => ({
        id: String(r.id),
        title: String(r.title),
        active: Boolean(r.active),
        effectiveFrom: r.effective_from ? String(r.effective_from) : null,
        effectiveTo: r.effective_to ? String(r.effective_to) : null,
        entries: parseJsonSafe(String(r.entries_json), []),
        exceptions: parseJsonSafe(String(r.exceptions_json), []),
        createdAt: String(r.created_at),
      }))
    );
  });

  router.post('/planner/timetables', (req: Request, res: Response) => {
    const b = req.body as Record<string, unknown>;
    const id = newId();
    const ts = nowIso();
    db.prepare(
      `INSERT INTO timetable_templates (id, title, active, effective_from, effective_to, entries_json, exceptions_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      String(b.title || 'New Timetable').trim(),
      b.active === false ? 0 : 1,
      b.effectiveFrom ? String(b.effectiveFrom) : null,
      b.effectiveTo ? String(b.effectiveTo) : null,
      JSON.stringify(b.entries || []),
      JSON.stringify(b.exceptions || []),
      ts
    );
    res.status(201).json({
      id,
      title: String(b.title || 'New Timetable').trim(),
      active: b.active !== false,
      effectiveFrom: b.effectiveFrom || null,
      effectiveTo: b.effectiveTo || null,
      entries: b.entries || [],
      exceptions: b.exceptions || [],
      createdAt: ts,
    });
  });

  router.put('/planner/timetables/:id', (req: Request, res: Response) => {
    const b = req.body as Record<string, unknown>;
    const existing = db.prepare('SELECT * FROM timetable_templates WHERE id = ?').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    db.prepare(
      `UPDATE timetable_templates SET title = ?, active = ?, effective_from = ?, effective_to = ?, entries_json = ?, exceptions_json = ? WHERE id = ?`
    ).run(
      b.title !== undefined ? String(b.title).trim() : String(existing.title),
      b.active !== undefined ? (b.active ? 1 : 0) : Number(existing.active),
      b.effectiveFrom !== undefined ? (b.effectiveFrom ? String(b.effectiveFrom) : null) : (existing.effective_from as string | null),
      b.effectiveTo !== undefined ? (b.effectiveTo ? String(b.effectiveTo) : null) : (existing.effective_to as string | null),
      b.entries !== undefined ? JSON.stringify(b.entries) : String(existing.entries_json),
      b.exceptions !== undefined ? JSON.stringify(b.exceptions) : String(existing.exceptions_json),
      req.params.id
    );
    res.json({ updated: true });
  });

  router.delete('/planner/timetables/:id', (req: Request, res: Response) => {
    db.prepare('DELETE FROM timetable_templates WHERE id = ?').run(req.params.id);
    res.json({ deleted: true });
  });

  // Edit or skip ONE recurring timetable occurrence without altering the rest of the series (INT-11)
  router.post('/planner/timetables/:id/occurrence', (req: Request, res: Response) => {
    const existing = db.prepare('SELECT * FROM timetable_templates WHERE id = ?').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Timetable template not found' });
      return;
    }
    const b = req.body as Record<string, unknown>;
    const entryId = String(b.entryId || '').trim();
    const date = String(b.date || '').trim();
    const action = b.action === 'skip' ? 'skip' : 'override';
    if (!entryId || !isValidLocalDate(date)) {
      res.status(400).json({ error: 'VALIDATION', message: 'entryId and valid YYYY-MM-DD date are required' });
      return;
    }
    const entries = parseJsonSafe<Array<Record<string, unknown>>>(String(existing.entries_json), []);
    const entry = entries.find((e) => String(e.id) === entryId);
    if (!entry) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Timetable entry not found in template' });
      return;
    }
    const overrideTitle = String(b.overrideTitle ?? b.title ?? entry.title).trim() || String(entry.title);
    const overrideStart = String(b.overrideStartTime ?? b.startTime ?? entry.startTime);
    const overrideEnd = String(b.overrideEndTime ?? b.endTime ?? entry.endTime);
    if (action === 'override' && (!isValidHHMM(overrideStart) || !isValidHHMM(overrideEnd) || overrideEnd <= overrideStart)) {
      res.status(400).json({ error: 'VALIDATION', message: 'Valid override start/end times required' });
      return;
    }

    const occurrenceKey = `${req.params.id}:${entryId}:${date}`;
    const exceptions = parseJsonSafe<Array<Record<string, unknown>>>(String(existing.exceptions_json), []).filter(
      (ex) => !(String(ex.entryId) === entryId && String(ex.date) === date)
    );
    exceptions.push({
      entryId,
      date,
      action,
      ...(action === 'override'
        ? { overrideTitle, overrideStartTime: overrideStart, overrideEndTime: overrideEnd }
        : {}),
    });

    let occurrenceActivity: ReturnType<typeof mapActivity> | null = null;
    db.exec('BEGIN;');
    try {
      // Series entries_json stays untouched! Only exceptions_json & this occurrence's row/reminder update.
      db.prepare('UPDATE timetable_templates SET exceptions_json = ? WHERE id = ?').run(
        JSON.stringify(exceptions),
        req.params.id
      );

      const existingOcc = db
        .prepare('SELECT * FROM planner_activities WHERE occurrence_key = ? AND deleted_at IS NULL')
        .get(occurrenceKey) as Record<string, unknown> | undefined;

      if (action === 'skip') {
        if (existingOcc) {
          db.prepare("UPDATE planner_activities SET state = 'skipped' WHERE id = ?").run(String(existingOcc.id));
          suppressRemindersForDeletedSource(db, 'activity', String(existingOcc.id));
        }
        // Also suppress any occurrence-keyed timetable reminder
        db.prepare(
          `UPDATE reminders SET enabled = 0, suppressed_reason = 'occurrence_skipped'
           WHERE source_type = 'timetable_occurrence' AND source_occurrence_id = ? AND deleted_at IS NULL`
        ).run(occurrenceKey);
      } else {
        const durMin = Math.max(
          5,
          Number(overrideEnd.slice(0, 2)) * 60 +
            Number(overrideEnd.slice(3, 5)) -
            (Number(overrideStart.slice(0, 2)) * 60 + Number(overrideStart.slice(3, 5)))
        );
        if (existingOcc) {
          db.prepare(
            `UPDATE planner_activities SET title = ?, start_time = ?, end_time = ?, planned_duration_min = ? WHERE id = ?`
          ).run(overrideTitle, overrideStart, overrideEnd, durMin, String(existingOcc.id));
          syncRelativeRemindersForSource(db, 'activity', String(existingOcc.id), date, overrideStart, overrideTitle);
          occurrenceActivity = mapActivity(
            db.prepare('SELECT * FROM planner_activities WHERE id = ?').get(String(existingOcc.id)) as Record<string, unknown>
          );
        } else {
          const actId = newId();
          db.prepare(
            `INSERT INTO planner_activities (
              id, title, description, category, tracked_work_kind, date, start_time, end_time,
              planned_duration_min, actual_duration_sec, deadline, priority, state,
              template_id, template_entry_id, occurrence_key, notes, created_at, deleted_at
            ) VALUES (?, ?, '', ?, ?, ?, ?, ?, ?, 0, NULL, 'medium', 'planned', ?, ?, ?, '', ?, NULL)`
          ).run(
            actId,
            overrideTitle,
            String(entry.category || 'Personal'),
            String(entry.trackedWorkKind || 'study'),
            date,
            overrideStart,
            overrideEnd,
            durMin,
            req.params.id,
            entryId,
            occurrenceKey,
            nowIso()
          );
          occurrenceActivity = mapActivity(
            db.prepare('SELECT * FROM planner_activities WHERE id = ?').get(actId) as Record<string, unknown>
          );
        }
        // Recalculate any timetable_occurrence-linked relative reminders for THIS occurrence only
        syncRelativeRemindersForSource(
          db,
          'timetable_occurrence',
          req.params.id,
          date,
          overrideStart,
          overrideTitle,
          occurrenceKey
        );
      }
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    res.json({
      seriesId: req.params.id,
      entryId,
      occurrenceKey,
      action,
      activity: occurrenceActivity,
      exceptionsCount: exceptions.length,
    });
  });

  // --- ACTIVE SESSION (TIMESTAMP-BASED, PAUSE-EXCLUDED, NO DUPLICATE FINISH) ---
  // --- ACTIVITY CATEGORIES (DYNAMIC ACTIVITY SYSTEM) ---
  router.get('/activity-categories', (req: Request, res: Response) => {
    const includeArchived = req.query.includeArchived !== 'false';
    res.json(listActivityCategories(db, includeArchived));
  });

  router.post('/activity-categories', (req: Request, res: Response) => {
    try {
      const created = createActivityCategory(db, req.body as Record<string, unknown>);
      searchIndexDirty = true;
      res.status(201).json(created);
    } catch (err) {
      if (err instanceof ActivityCategoryServiceError) {
        res.status(err.status).json({ error: err.code, message: err.message });
        return;
      }
      throw err;
    }
  });

  router.post('/activity-categories/reorder', (req: Request, res: Response) => {
    const orderedIds = Array.isArray(req.body?.orderedIds) ? (req.body.orderedIds as string[]) : [];
    res.json(reorderActivityCategories(db, orderedIds));
  });

  router.post('/activity-categories/merge', (req: Request, res: Response) => {
    try {
      const b = req.body as Record<string, unknown>;
      const result = mergeActivityCategories(
        db,
        String(b.sourceId || ''),
        String(b.targetId || ''),
        Boolean(b.confirmed)
      );
      searchIndexDirty = true;
      res.json(result);
    } catch (err) {
      if (err instanceof ActivityCategoryServiceError) {
        res.status(err.status).json({ error: err.code, message: err.message });
        return;
      }
      throw err;
    }
  });

  router.put('/activity-categories/:id', (req: Request, res: Response) => {
    try {
      const updated = updateActivityCategory(db, req.params.id, req.body as Record<string, unknown>);
      searchIndexDirty = true;
      res.json(updated);
    } catch (err) {
      if (err instanceof ActivityCategoryServiceError) {
        res.status(err.status).json({ error: err.code, message: err.message });
        return;
      }
      throw err;
    }
  });

  router.post('/activity-categories/:id/archive', (req: Request, res: Response) => {
    try {
      const updated = updateActivityCategory(db, req.params.id, { archived: true });
      searchIndexDirty = true;
      res.json(updated);
    } catch (err) {
      if (err instanceof ActivityCategoryServiceError) {
        res.status(err.status).json({ error: err.code, message: err.message });
        return;
      }
      throw err;
    }
  });

  router.post('/activity-categories/:id/restore', (req: Request, res: Response) => {
    try {
      const updated = updateActivityCategory(db, req.params.id, { archived: false });
      searchIndexDirty = true;
      res.json(updated);
    } catch (err) {
      if (err instanceof ActivityCategoryServiceError) {
        res.status(err.status).json({ error: err.code, message: err.message });
        return;
      }
      throw err;
    }
  });

  const formatActiveSessionRow = (row: Record<string, unknown>) => {
    const cats = listActivityCategories(db, true);
    const byId = new Map(cats.map((c) => [c.id, c]));
    const catId = row.activity_category_id ? String(row.activity_category_id) : null;
    const subId = row.activity_subcategory_id ? String(row.activity_subcategory_id) : null;
    const catObj = catId ? byId.get(catId) : undefined;
    const subObj = subId ? byId.get(subId) : undefined;
    return {
      id: String(row.id),
      title: String(row.title),
      subtitle: String(row.subtitle || ''),
      category: String(row.category || catObj?.name || 'Personal'),
      trackedWorkKind: String(row.tracked_work_kind || 'study'),
      activityCategoryId: catId,
      activitySubcategoryId: subId,
      activityCategoryName: catObj?.name || String(row.category || 'Study'),
      activityCategoryColor: catObj?.color || '#3b82f6',
      activityCategoryIcon: catObj?.icon || 'clock',
      activitySubcategoryName: subObj?.name || null,
      relationshipType: catObj?.relationshipType || 'general',
      activityId: row.activity_id ? String(row.activity_id) : null,
      subjectId: row.subject_id ? String(row.subject_id) : null,
      unitId: row.unit_id ? String(row.unit_id) : null,
      topicId: row.topic_id ? String(row.topic_id) : null,
      projectId: row.project_id ? String(row.project_id) : null,
      milestoneId: row.milestone_id ? String(row.milestone_id) : null,
      taskId: row.task_id ? String(row.task_id) : null,
      learningItemId: row.learning_item_id ? String(row.learning_item_id) : null,
      revisionPlanId: row.revision_plan_id ? String(row.revision_plan_id) : null,
      revisionOccurrenceIndex:
        row.revision_occurrence_index !== null && row.revision_occurrence_index !== undefined
          ? Number(row.revision_occurrence_index)
          : null,
      resourceId: row.resource_id ? String(row.resource_id) : null,
      description: String(row.description || ''),
      status: row.status === 'paused' ? 'paused' : 'running',
      accumulatedSec: Number(row.accumulated_sec || 0),
      lastResumedAt: String(row.last_resumed_at),
      startedAt: String(row.started_at),
      timerMode: row.timer_mode === 'countdown' ? ('countdown' as const) : ('stopwatch' as const),
      targetDurationSec:
        row.target_duration_sec !== null && row.target_duration_sec !== undefined
          ? Number(row.target_duration_sec)
          : null,
      deadlineAt: row.deadline_at ? String(row.deadline_at) : null,
      alertEnabled: Boolean(row.alert_enabled),
      segments: parseJsonSafe<ActiveTimeSegment[]>(String(row.segments_json || '[]'), []),
    };
  };

  router.get('/sessions/active', (_req, res) => {
    const row = db.prepare('SELECT * FROM active_sessions LIMIT 1').get() as Record<string, unknown> | undefined;
    if (!row) {
      res.json(null);
      return;
    }
    res.json(formatActiveSessionRow(row));
  });

  router.post('/sessions/start', (req: Request, res: Response) => {
    const existing = db.prepare('SELECT id FROM active_sessions LIMIT 1').get();
    if (existing) {
      res.status(409).json({
        error: 'CONFLICT',
        message: 'An activity session is already active. Finish or pause it before starting another.',
      });
      return;
    }
    const b = req.body as Record<string, unknown>;
    const resolved = resolveActivityCategorySelection(db, {
      activityCategoryId: b.activityCategoryId ? String(b.activityCategoryId) : null,
      activitySubcategoryId: b.activitySubcategoryId ? String(b.activitySubcategoryId) : null,
      trackedWorkKind: b.trackedWorkKind ? String(b.trackedWorkKind) : null,
      categoryName: b.category ? String(b.category) : null,
    });
    const id = newId();
    const ts = b.nowIso ? String(b.nowIso) : nowIso();
    const revisionPlanId = b.revisionPlanId ? String(b.revisionPlanId) : null;
    const revisionOccurrenceIndex =
      b.revisionOccurrenceIndex !== undefined && b.revisionOccurrenceIndex !== null
        ? Number(b.revisionOccurrenceIndex)
        : null;
    const title = String(b.title || resolved.category.name || 'Focused Session').trim();
    const legacyCategoryLabel = String(
      b.category ||
        (resolved.legacyKind === 'project'
          ? 'Project'
          : resolved.legacyKind === 'revision'
          ? 'Revision'
          : resolved.category.name)
    );
    const timerMode = b.timerMode === 'countdown' ? 'countdown' : 'stopwatch';
    const targetDurationSec =
      timerMode === 'countdown'
        ? Math.max(5, Math.min(86400, Math.round(Number(b.targetDurationSec || 1500))))
        : null;
    const alertEnabled = timerMode === 'countdown' ? (b.alertEnabled === false ? 0 : 1) : 0;
    const startMs = Date.parse(ts);
    const deadlineAt =
      timerMode === 'countdown' && targetDurationSec !== null
        ? computeResumedDeadlineIso(targetDurationSec, 0, Number.isFinite(startMs) ? startMs : Date.now())
        : null;

    const startOpId = newId();
    db.prepare(
      `INSERT INTO active_sessions (
        id, title, subtitle, category, tracked_work_kind, activity_category_id, activity_subcategory_id,
        activity_id, subject_id, unit_id, topic_id, project_id, milestone_id, task_id, learning_item_id,
        revision_plan_id, revision_occurrence_index, resource_id, description,
        status, accumulated_sec, last_resumed_at, started_at, segments_json,
        timer_mode, target_duration_sec, deadline_at, alert_enabled,
        revision, last_origin, last_operation_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'running', 0, ?, ?, '[]', ?, ?, ?, ?, 1, 'human_gui', ?)`
    ).run(
      id,
      title,
      String(b.subtitle || ''),
      legacyCategoryLabel,
      resolved.legacyKind,
      resolved.categoryId,
      resolved.subcategoryId,
      b.activityId ? String(b.activityId) : null,
      b.subjectId ? String(b.subjectId) : null,
      b.unitId ? String(b.unitId) : null,
      b.topicId ? String(b.topicId) : null,
      b.projectId ? String(b.projectId) : null,
      b.milestoneId ? String(b.milestoneId) : null,
      b.taskId ? String(b.taskId) : null,
      b.learningItemId ? String(b.learningItemId) : null,
      revisionPlanId,
      revisionOccurrenceIndex,
      b.resourceId ? String(b.resourceId) : null,
      String(b.description || ''),
      ts,
      ts,
      timerMode,
      targetDurationSec,
      deadlineAt,
      alertEnabled,
      startOpId
    );
    if (b.activityId) {
      db.prepare("UPDATE planner_activities SET state = 'in_progress' WHERE id = ?").run(String(b.activityId));
    }
    const createdRow = db.prepare('SELECT * FROM active_sessions WHERE id = ?').get(id) as Record<string, unknown>;
    safeReconcileSchedules();
    globalOperationCoordinator.emit({
      type: 'activity.started',
      module: 'study_log',
      entityType: 'active_session',
      entityId: id,
      origin: 'human_gui',
      operationId: startOpId,
      summary: `Started "${title}"`,
    });
    res.status(201).json(formatActiveSessionRow(createdRow));
  });

  router.post('/sessions/pause', (req: Request, res: Response) => {
    const row = db.prepare('SELECT * FROM active_sessions LIMIT 1').get() as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'No active session' });
      return;
    }
    const segments = parseJsonSafe<ActiveTimeSegment[]>(String(row.segments_json || '[]'), []);
    if (row.status === 'paused') {
      // Idempotent pause: do not double-count elapsed time
      res.json(formatActiveSessionRow(row));
      return;
    }
    const pauseIso = req.body?.nowIso ? String(req.body.nowIso) : nowIso();
    const nowMs = Date.parse(pauseIso);
    const lastMs = Date.parse(String(row.last_resumed_at));
    const deltaSec = Math.max(0, Math.floor((nowMs - lastMs) / 1000));
    const totalSec = Number(row.accumulated_sec || 0) + deltaSec;
    if (Number.isFinite(lastMs) && Number.isFinite(nowMs) && nowMs > lastMs) {
      segments.push({ startIso: String(row.last_resumed_at), endIso: pauseIso });
    }
    const pauseOpId = newId();
    db.prepare(
      `UPDATE active_sessions
       SET status = 'paused', accumulated_sec = ?, deadline_at = NULL, segments_json = ?,
           revision = COALESCE(revision, 1) + 1, last_origin = 'human_gui', last_operation_id = ?
       WHERE id = ?`
    ).run(totalSec, JSON.stringify(segments), pauseOpId, String(row.id));
    const updatedRow = db.prepare('SELECT * FROM active_sessions WHERE id = ?').get(String(row.id)) as Record<string, unknown>;
    safeReconcileSchedules();
    globalOperationCoordinator.emit({
      type: 'activity.paused',
      module: 'study_log',
      entityType: 'active_session',
      entityId: String(row.id),
      origin: 'human_gui',
      operationId: pauseOpId,
      summary: `Paused "${String(row.title || 'Activity')}"`,
    });
    res.json(formatActiveSessionRow(updatedRow));
  });

  router.post('/sessions/resume', (req: Request, res: Response) => {
    const row = db.prepare('SELECT * FROM active_sessions LIMIT 1').get() as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'No active session' });
      return;
    }
    if (row.status === 'running') {
      res.json(formatActiveSessionRow(row));
      return;
    }
    const ts = req.body?.nowIso ? String(req.body.nowIso) : nowIso();
    const resumeMs = Date.parse(ts);
    const targetSec =
      row.target_duration_sec !== null && row.target_duration_sec !== undefined
        ? Number(row.target_duration_sec)
        : null;
    const newDeadlineAt =
      row.timer_mode === 'countdown' && targetSec !== null && targetSec > 0
        ? computeResumedDeadlineIso(
            targetSec,
            Number(row.accumulated_sec || 0),
            Number.isFinite(resumeMs) ? resumeMs : Date.now()
          )
        : null;
    const resumeOpId = newId();
    db.prepare(
      `UPDATE active_sessions
       SET status = 'running', last_resumed_at = ?, deadline_at = ?,
           revision = COALESCE(revision, 1) + 1, last_origin = 'human_gui', last_operation_id = ?
       WHERE id = ?`
    ).run(ts, newDeadlineAt, resumeOpId, String(row.id));
    const updatedRow = db.prepare('SELECT * FROM active_sessions WHERE id = ?').get(String(row.id)) as Record<string, unknown>;
    safeReconcileSchedules();
    globalOperationCoordinator.emit({
      type: 'activity.resumed',
      module: 'study_log',
      entityType: 'active_session',
      entityId: String(row.id),
      origin: 'human_gui',
      operationId: resumeOpId,
      summary: `Resumed "${String(row.title || 'Activity')}"`,
    });
    res.json(formatActiveSessionRow(updatedRow));
  });

  router.post('/sessions/finish', (req: Request, res: Response) => {
    const idempKey = req.header('x-idempotency-key') || (req.body?.idempotencyKey ? String(req.body.idempotencyKey) : null);
    const cached = getIdempotentResponse(db, idempKey, 'POST /sessions/finish');
    if (cached) {
      res.status(cached.statusCode).json(cached.payload);
      return;
    }

    const row = db.prepare('SELECT * FROM active_sessions LIMIT 1').get() as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'No active session to finish' });
      return;
    }
    const finishIso = req.body?.nowIso ? String(req.body.nowIso) : nowIso();
    const nowMs = Date.parse(finishIso);
    const segments = parseJsonSafe<ActiveTimeSegment[]>(String(row.segments_json || '[]'), []);
    let totalSec = Number(row.accumulated_sec || 0);
    if (row.status === 'running') {
      const lastMs = Date.parse(String(row.last_resumed_at));
      totalSec += Math.max(0, Math.floor((nowMs - lastMs) / 1000));
      if (Number.isFinite(lastMs) && Number.isFinite(nowMs) && nowMs > lastMs) {
        segments.push({ startIso: String(row.last_resumed_at), endIso: finishIso });
      }
    }
    const questionsAttempted =
      req.body?.questionsAttempted !== undefined && req.body?.questionsAttempted !== null
        ? Math.max(0, Math.floor(Number(req.body.questionsAttempted)))
        : null;
    const summaryInput = String(req.body?.summary ?? row.description ?? '');
    const descriptionInput = String(req.body?.description ?? summaryInput ?? '');
    const startDateObj = new Date(Date.parse(String(row.started_at)));
    const derivedStartLocalDate = Number.isNaN(startDateObj.getTime())
      ? todayLocalDate()
      : `${startDateObj.getFullYear()}-${String(startDateObj.getMonth() + 1).padStart(2, '0')}-${String(startDateObj.getDate()).padStart(2, '0')}`;
    const dateStr = req.body?.date ? String(req.body.date) : derivedStartLocalDate;
    const sessionId = newId();
    const ts = nowIso();
    const revisionPlanId = row.revision_plan_id ? String(row.revision_plan_id) : null;
    const revisionOccIdx =
      row.revision_occurrence_index !== null && row.revision_occurrence_index !== undefined
        ? Number(row.revision_occurrence_index)
        : null;

    const resolvedCat = resolveActivityCategorySelection(db, {
      activityCategoryId: req.body?.activityCategoryId
        ? String(req.body.activityCategoryId)
        : row.activity_category_id
        ? String(row.activity_category_id)
        : null,
      activitySubcategoryId: req.body?.activitySubcategoryId
        ? String(req.body.activitySubcategoryId)
        : row.activity_subcategory_id
        ? String(row.activity_subcategory_id)
        : null,
      trackedWorkKind: String(row.tracked_work_kind || 'study'),
      categoryName: String(row.category || ''),
    });

    const payload = {
      sessionId,
      durationSec: totalSec,
      questionsAttempted,
      title: String(row.title),
      activityCategoryId: resolvedCat.categoryId,
      activitySubcategoryId: resolvedCat.subcategoryId,
      activityCategoryName: resolvedCat.category.name,
      segments,
      revisionPlanId,
    };

    db.exec('BEGIN;');
    try {
      db.prepare('DELETE FROM active_sessions WHERE id = ?').run(String(row.id));

      const kind = resolvedCat.legacyKind;
      const subjectId = req.body?.subjectId ? String(req.body.subjectId) : row.subject_id ? String(row.subject_id) : null;
      const subjSecRow = subjectId
        ? (db.prepare('SELECT section_id, scope FROM academic_subjects WHERE id = ?').get(subjectId) as
            | { section_id: string | null; scope: string }
            | undefined)
        : undefined;
      const scope =
        row.category === 'Semester'
          ? 'semester'
          : row.category === 'GATE'
          ? 'gate'
          : row.category === 'Project'
          ? 'project'
          : row.category === 'Skill' || row.category === 'Book'
          ? 'others'
          : subjSecRow?.section_id || subjSecRow?.scope || 'general';
      const resolvedSectionId =
        subjSecRow?.section_id ||
        (scope === 'semester' ? 'sec-semester' : scope === 'gate' ? 'sec-gate' : scope === 'others' ? 'sec-others' : null);

      db.prepare(
        `INSERT INTO study_sessions (
          id, kind, activity_category_id, activity_subcategory_id, date, duration_sec, questions_attempted,
          scope, section_id, subject_id, subject_name, unit_id, topic_id, topic_name,
          project_id, milestone_id, task_id, learning_item_id, resource_id, description,
          summary, difficulty, next_topic, started_at, ended_at, active_segments_json,
          is_manual, planner_activity_id, revision_plan_id, created_at, updated_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', '', ?, ?, ?, 0, ?, ?, ?, ?, NULL)`
      ).run(
        sessionId,
        kind,
        resolvedCat.categoryId,
        resolvedCat.subcategoryId,
        dateStr,
        totalSec,
        kind === 'problem_solving' || resolvedCat.category.relationConfig.allowQuestionsAttempted
          ? (questionsAttempted ?? 0)
          : null,
        scope,
        resolvedSectionId,
        subjectId,
        String(row.title),
        req.body?.unitId ? String(req.body.unitId) : row.unit_id ? String(row.unit_id) : null,
        req.body?.topicId ? String(req.body.topicId) : row.topic_id ? String(row.topic_id) : null,
        String(req.body?.subtitle ?? row.subtitle ?? ''),
        req.body?.projectId ? String(req.body.projectId) : row.project_id ? String(row.project_id) : null,
        req.body?.milestoneId ? String(req.body.milestoneId) : row.milestone_id ? String(row.milestone_id) : null,
        req.body?.taskId ? String(req.body.taskId) : row.task_id ? String(row.task_id) : null,
        row.learning_item_id ? String(row.learning_item_id) : null,
        req.body?.resourceId ? String(req.body.resourceId) : row.resource_id ? String(row.resource_id) : null,
        descriptionInput,
        summaryInput || descriptionInput,
        String(row.started_at),
        finishIso,
        JSON.stringify(segments),
        row.activity_id ? String(row.activity_id) : null,
        revisionPlanId,
        ts,
        ts
      );

      // Update linked planner activity actual duration, do NOT silently complete linked broader Task!
      if (row.activity_id) {
        db.prepare(
          `UPDATE planner_activities SET actual_duration_sec = actual_duration_sec + ?, state = 'completed' WHERE id = ?`
        ).run(totalSec, String(row.activity_id));
      }

      // If this timed session was started from a Revision occurrence, mark that occurrence completed atomically
      if (revisionPlanId && revisionOccIdx !== null) {
        const revRow = db.prepare('SELECT occurrences_json FROM revision_plans WHERE id = ? AND deleted_at IS NULL').get(revisionPlanId) as
          | { occurrences_json: string }
          | undefined;
        if (revRow) {
          const occs = parseJsonSafe<Array<Record<string, unknown>>>(revRow.occurrences_json, []);
          const updatedOccs = occs.map((occ) =>
            Number(occ.index) === revisionOccIdx && !occ.completed
              ? {
                  ...occ,
                  completed: true,
                  completedAt: finishIso,
                  durationMin: Math.max(1, Math.round(totalSec / 60)),
                }
              : occ
          );
          db.prepare('UPDATE revision_plans SET occurrences_json = ? WHERE id = ?').run(
            JSON.stringify(updatedOccs),
            revisionPlanId
          );
        }
      }

      saveIdempotentResponse(db, idempKey, 'POST /sessions/finish', 200, payload);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    safeReconcileSchedules();
    globalOperationCoordinator.emit({
      type: 'activity.finished',
      module: 'study_log',
      entityType: 'active_session',
      entityId: String(row.id),
      origin: 'human_gui',
      operationId: newId(),
      summary: `Finished "${String(row.title || 'Activity')}"`,
    });
    res.json(payload);
  });

  // --- EVENTS & ADVANCED EVENT CALENDAR ---
  const mapEvent = mapEventRow;

  router.get('/events', (_req, res) => {
    const rows = db
      .prepare('SELECT * FROM calendar_events WHERE deleted_at IS NULL ORDER BY date ASC, start_time ASC')
      .all() as Array<Record<string, unknown>>;
    res.json(hydrateEventsWithMeta(db, rows.map(mapEvent)));
  });

  router.post('/events/conflicts', (req: Request, res: Response) => {
    const b = req.body as Record<string, unknown>;
    const date = String(b.date || '').trim();
    if (!isStrictValidIsoDate(date)) {
      res.status(400).json({ error: 'VALIDATION', message: 'Valid YYYY-MM-DD date required' });
      return;
    }
    const result = checkEventConflicts(db, {
      id: b.id ? String(b.id) : null,
      date,
      endDate: b.endDate && isStrictValidIsoDate(b.endDate) ? String(b.endDate) : null,
      startTime: b.startTime && isValidHHMM(b.startTime) ? String(b.startTime) : null,
      endTime: b.endTime && isValidHHMM(b.endTime) ? String(b.endTime) : null,
      allDay: Boolean(b.allDay),
    });
    res.json(result);
  });

  router.post('/events', (req: Request, res: Response) => {
    const idempKey = req.header('x-idempotency-key') || (req.body?.idempotencyKey ? String(req.body.idempotencyKey) : null);
    const cached = getIdempotentResponse(db, idempKey, 'POST /events');
    if (cached) {
      res.status(cached.statusCode).json(cached.payload);
      return;
    }

    const b = req.body as Record<string, unknown>;
    const name = String(b.name || '').trim();
    const date = String(b.date || '').trim();
    if (!name || !isStrictValidIsoDate(date)) {
      res.status(400).json({ error: 'VALIDATION', message: 'Event name and valid YYYY-MM-DD date are required' });
      return;
    }
    const allDay = Boolean(b.allDay);
    const endDate = b.endDate && isStrictValidIsoDate(b.endDate) && String(b.endDate) >= date ? String(b.endDate) : null;
    if (b.endDate && !isStrictValidIsoDate(b.endDate)) {
      res.status(400).json({ error: 'VALIDATION', message: 'Invalid endDate (expected YYYY-MM-DD)' });
      return;
    }
    const multiDay = Boolean(b.multiDay) || Boolean(endDate && endDate > date);
    const startTime = allDay ? null : b.startTime ? String(b.startTime).trim() : null;
    const endTime = allDay ? null : b.endTime ? String(b.endTime).trim() : null;
    if (startTime && !isValidHHMM(startTime)) {
      res.status(400).json({ error: 'VALIDATION', message: 'Invalid startTime (expected HH:MM)' });
      return;
    }
    if (endTime && !isValidHHMM(endTime)) {
      res.status(400).json({ error: 'VALIDATION', message: 'Invalid endTime (expected HH:MM)' });
      return;
    }

    const category = b.category ? String(b.category).trim() || 'Other' : 'Other';
    const categoryId = b.categoryId ? String(b.categoryId) : null;
    const color = b.color ? String(b.color).trim() : getEventCategoryColor(category, null);
    const location = b.location ? String(b.location).trim() : '';
    const notes = b.notes ? String(b.notes) : '';
    const link = sanitizeOptionalUrl(b.link);
    const relatedProjectId = b.relatedProjectId ? String(b.relatedProjectId) : null;
    const relatedSubjectId = b.relatedSubjectId ? String(b.relatedSubjectId) : null;
    const recurrence = b.recurrence ? String(b.recurrence) : 'once';
    const recurrenceConfigJson =
      typeof b.recurrenceConfig === 'object' && b.recurrenceConfig !== null
        ? JSON.stringify(b.recurrenceConfig)
        : typeof b.recurrenceConfigJson === 'string'
        ? b.recurrenceConfigJson
        : null;
    const repeatEndType = b.repeatEndType ? String(b.repeatEndType) : 'never';
    const repeatEndDate = b.repeatEndDate && isStrictValidIsoDate(b.repeatEndDate) ? String(b.repeatEndDate) : null;
    const repeatEndCount =
      b.repeatEndCount !== undefined && b.repeatEndCount !== null ? Number(b.repeatEndCount) : null;

    const id = newId();
    const ts = nowIso();
    let createdReminderId: string | null = null;

    db.exec('BEGIN;');
    try {
      db.prepare(
        `INSERT INTO calendar_events (
          id, name, date, end_date, start_time, end_time, all_day, multi_day,
          category, category_id, color, location, description, notes, link,
          related_project_id, related_subject_id, recurrence, recurrence_config_json,
          repeat_end_type, repeat_end_date, repeat_end_count, ics_uid, created_at, updated_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, NULL)`
      ).run(
        id,
        name,
        date,
        endDate,
        startTime,
        endTime,
        allDay ? 1 : 0,
        multiDay ? 1 : 0,
        category,
        categoryId,
        color,
        location,
        String(b.description || ''),
        notes,
        link,
        relatedProjectId,
        relatedSubjectId,
        recurrence,
        recurrenceConfigJson,
        repeatEndType,
        repeatEndDate,
        repeatEndCount,
        ts,
        ts
      );

      // Multi-reminder array support
      if (Array.isArray(b.reminders) && b.reminders.length > 0) {
        const createdRems = createEntityReminders(db, {
          sourceType: 'event',
          sourceId: id,
          title: name,
          baseDate: date,
          baseTime: startTime || '09:00',
          category,
          specs: b.reminders as Array<{ timingMode: 'relative' | 'fixed'; offsetMinutes?: number | null; date?: string | null; time?: string | null }>,
        });
        createdReminderId = createdRems[0]?.id || null;
      } else if (b.alsoAddReminder) {
        createdReminderId = newId();
        const timingMode = b.reminderTimingMode === 'fixed' ? 'fixed' : 'relative';
        const offsetMin = Number(b.reminderOffsetMinutes ?? -15);
        const baseTime = startTime || '09:00';
        const computed =
          timingMode === 'relative'
            ? shiftDateTimeMinutes(date, baseTime, offsetMin)
            : {
                date: isValidLocalDate(b.reminderDate) ? String(b.reminderDate) : date,
                time: isValidHHMM(b.reminderTime) ? String(b.reminderTime) : baseTime,
              };
        db.prepare(
          `INSERT INTO reminders (
            id, title, date, time, recurrence, active_start_hour, active_end_hour, interval_hours, enabled,
            snoozed_until, last_dismissed_date, source_type, source_id, source_occurrence_id, timing_mode, offset_minutes,
            cancel_on_complete, missed_policy, suppressed_reason, created_at, deleted_at
          ) VALUES (?, ?, ?, ?, 'once', 8, 22, 1, 1, NULL, NULL, 'event', ?, NULL, ?, ?, 1, 'mark_missed', NULL, ?, NULL)`
        ).run(
          createdReminderId,
          name,
          computed.date,
          computed.time,
          id,
          timingMode,
          timingMode === 'relative' ? offsetMin : null,
          ts
        );
      }

      // Optional linked preparation tasks
      if (Array.isArray(b.linkedTaskIds) && b.linkedTaskIds.length > 0) {
        const stmt = db.prepare('UPDATE tasks SET related_event_id = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL');
        for (const tid of b.linkedTaskIds) {
          stmt.run(id, ts, String(tid));
        }
      }

      const created = hydrateEventsWithMeta(db, [
        mapEvent(db.prepare('SELECT * FROM calendar_events WHERE id = ?').get(id) as Record<string, unknown>),
      ])[0];
      const payload = { ...created, createdReminderId };
      saveIdempotentResponse(db, idempKey, 'POST /events', 201, payload);
      db.exec('COMMIT;');
      safeReconcileSchedules();
      res.status(201).json(payload);
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  });

  router.put('/events/:id', (req: Request, res: Response) => {
    const existing = db.prepare('SELECT * FROM calendar_events WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Calendar event not found' });
      return;
    }
    const b = req.body as Record<string, unknown>;
    const scope = b.scope ? String(b.scope) : b.editScope ? String(b.editScope) : 'series';

    // Recurring event single-occurrence edit/reschedule
    if (scope === 'occurrence' && b.occurrenceKey) {
      const occKey = String(b.occurrenceKey);
      const schedDate = occKey.split('T')[0] || String(existing.date);
      const effDate = b.date && isStrictValidIsoDate(b.date) ? String(b.date) : schedDate;
      const effEndDate = b.endDate && isStrictValidIsoDate(b.endDate) ? String(b.endDate) : null;
      const effStart = b.allDay ? null : b.startTime !== undefined ? (b.startTime ? String(b.startTime) : null) : (existing.start_time as string | null);
      const effEnd = b.allDay ? null : b.endTime !== undefined ? (b.endTime ? String(b.endTime) : null) : (existing.end_time as string | null);
      upsertEventOccurrenceState(db, req.params.id, occKey, {
        scheduledDate: schedDate,
        effectiveDate: effDate,
        effectiveEndDate: effEndDate,
        effectiveStartTime: effStart,
        effectiveEndTime: effEnd,
        overrideName: b.name ? String(b.name).trim() : null,
        status: 'rescheduled',
      });
      const updated = hydrateEventsWithMeta(db, [
        mapEvent(db.prepare('SELECT * FROM calendar_events WHERE id = ?').get(req.params.id) as Record<string, unknown>),
      ])[0];
      safeReconcileSchedules();
      res.json({ ...updated, scope: 'occurrence', occurrenceKey: occKey });
      return;
    }

    const name = b.name !== undefined ? String(b.name).trim() : String(existing.name);
    const date = b.date !== undefined ? String(b.date).trim() : String(existing.date);
    if (!name || !isStrictValidIsoDate(date)) {
      res.status(400).json({ error: 'VALIDATION', message: 'Event name and valid YYYY-MM-DD date are required' });
      return;
    }
    const allDay = b.allDay !== undefined ? Boolean(b.allDay) : Boolean(existing.all_day);
    const endDate =
      b.endDate !== undefined
        ? b.endDate && isStrictValidIsoDate(b.endDate) && String(b.endDate) >= date
          ? String(b.endDate)
          : null
        : (existing.end_date as string | null);
    const multiDay = b.multiDay !== undefined ? Boolean(b.multiDay) : Boolean(endDate && endDate > date);
    const startTime = allDay
      ? null
      : b.startTime !== undefined
      ? b.startTime
        ? String(b.startTime).trim()
        : null
      : (existing.start_time as string | null);
    const endTime = allDay
      ? null
      : b.endTime !== undefined
      ? b.endTime
        ? String(b.endTime).trim()
        : null
      : (existing.end_time as string | null);
    if (startTime && !isValidHHMM(startTime)) {
      res.status(400).json({ error: 'VALIDATION', message: 'Invalid startTime (expected HH:MM)' });
      return;
    }
    if (endTime && !isValidHHMM(endTime)) {
      res.status(400).json({ error: 'VALIDATION', message: 'Invalid endTime (expected HH:MM)' });
      return;
    }

    const category = b.category !== undefined ? String(b.category).trim() || 'Other' : String(existing.category || 'Other');
    const categoryId = b.categoryId !== undefined ? (b.categoryId ? String(b.categoryId) : null) : (existing.category_id as string | null);
    const color = b.color !== undefined ? String(b.color).trim() : String(existing.color || '');
    const location = b.location !== undefined ? String(b.location).trim() : String(existing.location || '');
    const description = b.description !== undefined ? String(b.description) : String(existing.description || '');
    const notes = b.notes !== undefined ? String(b.notes) : String(existing.notes || '');
    const link = b.link !== undefined ? sanitizeOptionalUrl(b.link) : String(existing.link || '');
    const relatedProjectId =
      b.relatedProjectId !== undefined ? (b.relatedProjectId ? String(b.relatedProjectId) : null) : (existing.related_project_id as string | null);
    const relatedSubjectId =
      b.relatedSubjectId !== undefined ? (b.relatedSubjectId ? String(b.relatedSubjectId) : null) : (existing.related_subject_id as string | null);
    const recurrence = b.recurrence !== undefined ? String(b.recurrence) : String(existing.recurrence || 'once');
    const recurrenceConfigJson =
      b.recurrenceConfig !== undefined
        ? b.recurrenceConfig
          ? JSON.stringify(b.recurrenceConfig)
          : null
        : (existing.recurrence_config_json as string | null);
    const repeatEndType = b.repeatEndType !== undefined ? String(b.repeatEndType) : String(existing.repeat_end_type || 'never');
    const repeatEndDate =
      b.repeatEndDate !== undefined
        ? b.repeatEndDate && isStrictValidIsoDate(b.repeatEndDate)
          ? String(b.repeatEndDate)
          : null
        : (existing.repeat_end_date as string | null);
    const repeatEndCount =
      b.repeatEndCount !== undefined
        ? b.repeatEndCount !== null
          ? Number(b.repeatEndCount)
          : null
        : (existing.repeat_end_count as number | null);

    const ts = nowIso();

    // Recurring event "this and future" split
    if (scope === 'future' && String(existing.recurrence || 'once') !== 'once') {
      const fromDate = b.fromDate && isStrictValidIsoDate(b.fromDate) ? String(b.fromDate) : date;
      const prevEnd = fromDate > String(existing.date)
        ? new Date(new Date(`${fromDate}T12:00:00`).getTime() - 86400000).toISOString().slice(0, 10)
        : fromDate;
      const newEventId = newId();
      db.exec('BEGIN;');
      try {
        db.prepare(`UPDATE calendar_events SET repeat_end_type = 'on_date', repeat_end_date = ?, updated_at = ? WHERE id = ?`).run(
          prevEnd,
          ts,
          req.params.id
        );
        db.prepare(
          `INSERT INTO calendar_events (
            id, name, date, end_date, start_time, end_time, all_day, multi_day,
            category, category_id, color, location, description, notes, link,
            related_project_id, related_subject_id, recurrence, recurrence_config_json,
            repeat_end_type, repeat_end_date, repeat_end_count, ics_uid, created_at, updated_at, deleted_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, NULL)`
        ).run(
          newEventId, name, fromDate, endDate, startTime, endTime, allDay ? 1 : 0, multiDay ? 1 : 0,
          category, categoryId, color, location, description, notes, link,
          relatedProjectId, relatedSubjectId, recurrence, recurrenceConfigJson,
          repeatEndType, repeatEndDate, repeatEndCount, ts, ts
        );
        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }
      const createdSplit = hydrateEventsWithMeta(db, [
        mapEvent(db.prepare('SELECT * FROM calendar_events WHERE id = ?').get(newEventId) as Record<string, unknown>),
      ])[0];
      safeReconcileSchedules();
      res.json({ ...createdSplit, scope: 'future' });
      return;
    }

    let remindersUpdated = 0;
    db.exec('BEGIN;');
    try {
      db.prepare(
        `UPDATE calendar_events
         SET name = ?, date = ?, end_date = ?, start_time = ?, end_time = ?, all_day = ?, multi_day = ?,
             category = ?, category_id = ?, color = ?, location = ?, description = ?, notes = ?, link = ?,
             related_project_id = ?, related_subject_id = ?, recurrence = ?, recurrence_config_json = ?,
             repeat_end_type = ?, repeat_end_date = ?, repeat_end_count = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        name, date, endDate, startTime, endTime, allDay ? 1 : 0, multiDay ? 1 : 0,
        category, categoryId, color, location, description, notes, link,
        relatedProjectId, relatedSubjectId, recurrence, recurrenceConfigJson,
        repeatEndType, repeatEndDate, repeatEndCount, ts, req.params.id
      );

      if (Array.isArray(b.linkedTaskIds)) {
        db.prepare('UPDATE tasks SET related_event_id = NULL WHERE related_event_id = ?').run(req.params.id);
        const stmt = db.prepare('UPDATE tasks SET related_event_id = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL');
        for (const tid of b.linkedTaskIds) stmt.run(req.params.id, ts, String(tid));
      }

      // Recalculate ONLY future relative reminders linked to this event; fixed reminders stay untouched!
      remindersUpdated = syncRelativeRemindersForSource(
        db,
        'event',
        req.params.id,
        date,
        allDay ? '09:00' : startTime || '09:00',
        name
      );

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    const updated = hydrateEventsWithMeta(db, [
      mapEvent(db.prepare('SELECT * FROM calendar_events WHERE id = ?').get(req.params.id) as Record<string, unknown>),
    ])[0];
    safeReconcileSchedules();
    res.json({ ...updated, remindersUpdated });
  });

  router.delete('/events/:id', (req: Request, res: Response) => {
    const existing = db.prepare('SELECT * FROM calendar_events WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    const scope = String(req.query.scope || req.body?.scope || 'series');
    const ts = nowIso();

    if (scope === 'occurrence') {
      const occKey = String(req.query.occurrenceKey || req.body?.occurrenceKey || `${existing.date}T${existing.start_time || '09:00'}`);
      const schedDate = occKey.split('T')[0] || String(existing.date);
      upsertEventOccurrenceState(db, req.params.id, occKey, {
        scheduledDate: schedDate,
        effectiveDate: schedDate,
        status: 'cancelled',
      });
      safeReconcileSchedules();
      res.json({ deleted: true, scope: 'occurrence', occurrenceKey: occKey });
      return;
    }

    if (scope === 'future') {
      const fromDate = String(req.query.fromDate || req.body?.fromDate || todayLocalDate());
      const prevEnd = fromDate > String(existing.date)
        ? new Date(new Date(`${fromDate}T12:00:00`).getTime() - 86400000).toISOString().slice(0, 10)
        : fromDate;
      db.prepare(`UPDATE calendar_events SET repeat_end_type = 'on_date', repeat_end_date = ?, updated_at = ? WHERE id = ?`).run(
        prevEnd,
        ts,
        req.params.id
      );
      safeReconcileSchedules();
      res.json({ updated: true, scope: 'future', fromDate });
      return;
    }

    db.exec('BEGIN;');
    try {
      db.prepare('UPDATE calendar_events SET deleted_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, req.params.id);
      suppressRemindersForDeletedSource(db, 'event', req.params.id);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
    logChange('Home', 'delete', 'event', req.params.id, `Moved event "${String(existing.name)}" to Recycle Bin`);
    safeReconcileSchedules();
    res.json({ deleted: true, scope: 'series' });
  });

  router.get('/events/:id/reminders', (req: Request, res: Response) => {
    res.json(listEntityReminders(db, 'event', req.params.id));
  });

  router.post('/events/:id/reminders', (req: Request, res: Response) => {
    const existing = db.prepare('SELECT * FROM calendar_events WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Calendar event not found' });
      return;
    }
    const specs = Array.isArray(req.body?.reminders) ? req.body.reminders : [req.body];
    const created = createEntityReminders(db, {
      sourceType: 'event',
      sourceId: req.params.id,
      title: String(existing.name),
      baseDate: String(existing.date),
      baseTime: existing.start_time ? String(existing.start_time) : '09:00',
      category: String(existing.category || 'Personal'),
      specs,
    });
    safeReconcileSchedules();
    res.status(201).json(created);
  });

  router.delete('/events/:id/reminders/:remId', (req: Request, res: Response) => {
    db.prepare(`UPDATE reminders SET deleted_at = ?, updated_at = ? WHERE id = ? AND source_type = 'event' AND source_id = ?`).run(
      nowIso(),
      nowIso(),
      req.params.remId,
      req.params.id
    );
    safeReconcileSchedules();
    res.json({ deleted: true });
  });

  // --- UNIFIED CALENDAR RANGE, ICS IMPORT/EXPORT, SAVED FILTERS & DAILY PLANNING ---
  router.get('/calendar/range', (req: Request, res: Response) => {
    const q = req.query as Record<string, string | undefined>;
    const startDate = q.start && isStrictValidIsoDate(q.start) ? q.start : todayLocalDate();
    const endDate = q.end && isStrictValidIsoDate(q.end) ? q.end : startDate;
    const data = getCalendarRangeFeed(db, {
      startDate,
      endDate,
      includeTasks: q.includeTasks !== '0',
      includeMilestones: q.includeMilestones !== '0',
      includeRevisions: q.includeRevisions === '1',
      includeActivities: q.includeActivities === '1',
    });
    res.json(data);
  });

  router.get('/calendar/export.ics', (req: Request, res: Response) => {
    const rawIds = typeof req.query.ids === 'string' ? req.query.ids.split(',').filter(Boolean) : undefined;
    const ics = buildIcsExport(db, rawIds && rawIds.length > 0 ? rawIds : undefined);
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="procurator-calendar.ics"');
    res.send(ics);
  });

  router.post('/calendar/import/preview', (req: Request, res: Response) => {
    const icsText =
      typeof req.body?.icsText === 'string'
        ? req.body.icsText
        : typeof req.body?.icsContent === 'string'
        ? req.body.icsContent
        : typeof req.body?.content === 'string'
        ? req.body.content
        : '';
    if (!icsText.trim()) {
      res.status(400).json({ error: 'VALIDATION', message: 'ICS file content is required' });
      return;
    }
    if (icsText.length > 5 * 1024 * 1024) {
      res.status(413).json({ error: 'TOO_LARGE', message: 'ICS file exceeds 5 MB limit' });
      return;
    }
    const preview = previewIcsImport(db, icsText);
    res.json(preview);
  });

  router.post('/calendar/import/commit', (req: Request, res: Response) => {
    const eventsToImport = Array.isArray(req.body?.events) ? req.body.events : [];
    const skipDuplicates = req.body?.skipDuplicates !== false;
    const result = commitIcsImport(db, eventsToImport, { skipDuplicates });
    res.status(201).json(result);
  });

  router.get('/planning/filters', (req: Request, res: Response) => {
    const scope = req.query.scope === 'tasks' || req.query.scope === 'events' ? req.query.scope : undefined;
    res.json(listSavedPlanningFilters(db, scope));
  });

  router.post('/planning/filters', (req: Request, res: Response) => {
    try {
      const created = createSavedPlanningFilter(db, {
        name: String(req.body?.name || ''),
        scope: req.body?.scope === 'events' ? 'events' : 'tasks',
        filter: typeof req.body?.filter === 'object' && req.body?.filter ? req.body.filter : {},
      });
      res.status(201).json(created);
    } catch (err) {
      res.status(400).json({ error: 'VALIDATION', message: err instanceof Error ? err.message : 'Invalid filter' });
    }
  });

  router.delete('/planning/filters/:id', (req: Request, res: Response) => {
    res.json({ deleted: deleteSavedPlanningFilter(db, req.params.id) });
  });

  router.get('/planning/daily', (req: Request, res: Response) => {
    const date = typeof req.query.date === 'string' ? req.query.date : undefined;
    res.json(getDailyPlanningSnapshot(db, date));
  });

  // --- REMINDERS & SERIES ---
  router.get('/reminders/series', (req: Request, res: Response) => {
    const q = req.query as Record<string, string | undefined>;
    const data = getReminderSeriesSummaries(db, {
      view: (q.view as any) || 'all',
      category: q.category,
      priority: q.priority,
      search: q.search,
      sortBy: (q.sortBy as any) || 'time_asc',
      nowIsoStr: q.nowIsoStr,
      limit: q.limit ? Number(q.limit) : undefined,
      offset: q.offset ? Number(q.offset) : undefined,
    });
    res.json(data);
  });

  router.get('/reminders/:id/series', (req: Request, res: Response) => {
    const q = req.query as Record<string, string | undefined>;
    const data = getReminderSeriesSummaries(db, { view: 'all', nowIsoStr: q.nowIsoStr });
    const found = data.series.find((s) => s.id === req.params.id);
    if (!found) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Reminder series not found' });
      return;
    }
    res.json(found);
  });

  router.get('/reminders/:id/occurrences', (req: Request, res: Response) => {
    const q = req.query as Record<string, string | undefined>;
    const data = getReminderOccurrencesForSeriesPage(db, req.params.id, {
      filter: (q.filter as any) || 'today',
      date: q.date,
      limit: q.limit ? Number(q.limit) : 25,
      offset: q.offset ? Number(q.offset) : 0,
      nowIsoStr: q.nowIsoStr,
    });
    res.json(data);
  });

  router.get('/reminders/occurrences', (req: Request, res: Response) => {
    const q = req.query as Record<string, string | undefined>;
    const occurrences = getExpandedOccurrences(db, {
      startDate: q.startDate,
      endDate: q.endDate,
      view: q.view as any,
      category: q.category,
      priority: q.priority as any,
      search: q.search,
      reminderId: q.reminderId,
      nowIsoStr: q.nowIsoStr,
      limit: q.limit ? Number(q.limit) : undefined,
    });
    res.json(occurrences);
  });

  router.get('/reminders/export/csv', (req: Request, res: Response) => {
    const q = req.query as Record<string, string | undefined>;
    const occurrences = getExpandedOccurrences(db, {
      startDate: q.startDate,
      endDate: q.endDate,
      view: (q.view as any) || 'all',
      category: q.category,
      priority: q.priority as any,
      search: q.search,
      reminderId: q.reminderId,
      limit: 1000,
    });
    const csvData = buildRemindersCsv(occurrences);
    const dateStamp = todayLocalDate();
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="Procurator-Reminders-${dateStamp}.csv"`);
    res.send(csvData);
  });

  router.get('/reminders/history', (_req: Request, res: Response) => {
    const deliveries = db
      .prepare(
        `SELECT d.*, r.title, r.category, r.color, r.priority
         FROM reminder_deliveries d
         JOIN reminders r ON d.reminder_id = r.id
         WHERE r.deleted_at IS NULL
         ORDER BY d.created_at DESC
         LIMIT 250`
      )
      .all();
    res.json(deliveries);
  });

  router.get('/reminders', (_req, res) => {
    const rows = db
      .prepare('SELECT * FROM reminders WHERE deleted_at IS NULL ORDER BY date ASC, time ASC')
      .all() as Array<Record<string, unknown>>;
    res.json(rows.map(mapReminderRow));
  });

  router.post('/reminders', (req: Request, res: Response) => {
    const b = req.body as Record<string, unknown>;
    const title = String(b.title || '').trim();
    if (!title) {
      res.status(400).json({ error: 'VALIDATION', message: 'Reminder title is required' });
      return;
    }
    const sourceType = b.sourceType && REMINDER_SOURCE_TYPES.has(String(b.sourceType)) ? String(b.sourceType) : null;
    const sourceId = b.sourceId ? String(b.sourceId) : null;
    const sourceOccurrenceId = b.sourceOccurrenceId ? String(b.sourceOccurrenceId) : null;
    if (sourceId && isVaultEntityId(db, sourceId)) {
      res.status(403).json({
        error: 'VAULT_ISOLATION',
        message: 'Safe Notes vault items cannot be linked to ordinary reminders.',
      });
      return;
    }
    const timingMode = b.timingMode === 'relative' ? 'relative' : 'fixed';
    const offsetMinutes =
      timingMode === 'relative'
        ? b.offsetMinutes !== undefined && b.offsetMinutes !== null
          ? Math.round(Number(b.offsetMinutes))
          : -15
        : null;

    let remDate = String(b.date || todayLocalDate()).trim();
    let remTime = String(b.time || '09:00').trim();
    if (timingMode === 'relative' && isValidLocalDate(b.baseDate) && isValidHHMM(b.baseTime)) {
      const shifted = shiftDateTimeMinutes(String(b.baseDate), String(b.baseTime), offsetMinutes ?? 0);
      remDate = shifted.date;
      remTime = shifted.time;
    }
    if (!isValidLocalDate(remDate) || !isValidHHMM(remTime)) {
      res.status(400).json({ error: 'VALIDATION', message: 'Valid YYYY-MM-DD date and HH:MM time required' });
      return;
    }

    const id = newId();
    const ts = nowIso();
    const intervalHours = Math.max(1, Math.floor(Number(b.intervalHours || 1)));
    const activeStartHour = Math.max(0, Math.min(23, Number(b.activeStartHour ?? 8)));
    const activeEndHour = Math.max(activeStartHour + 1, Math.min(24, Number(b.activeEndHour ?? 22)));
    const cancelOnComplete = b.cancelOnComplete === false ? 0 : 1;
    const missedPolicy = normalizeMissedPolicy(b.missedPolicy, 'mark_missed');

    const description = String(b.description || '').trim();
    const category = String(b.category || 'general').trim();
    const color = String(b.color || '#3B82F6').trim();
    const priority = b.priority ? String(b.priority) : 'normal';
    const recurrence = String(b.recurrence || 'once');
    const recurrenceConfigJson =
      typeof b.recurrenceConfig === 'object' && b.recurrenceConfig !== null
        ? JSON.stringify(b.recurrenceConfig)
        : typeof b.recurrenceConfigJson === 'string'
        ? b.recurrenceConfigJson
        : '{}';
    const repeatEndType = String(b.repeatEndType || 'never');
    const repeatEndDate = b.repeatEndDate ? String(b.repeatEndDate) : null;
    const repeatEndCount = b.repeatEndCount !== undefined && b.repeatEndCount !== null ? Number(b.repeatEndCount) : null;
    const notificationConfigJson =
      typeof b.notificationConfig === 'object' && b.notificationConfig !== null
        ? JSON.stringify(b.notificationConfig)
        : typeof b.notificationConfigJson === 'string'
        ? b.notificationConfigJson
        : '{}';
    const paused = b.paused ? 1 : 0;

    // Explicit task association only when requested (Add to Tasks toggle or explicit sourceType='task')
    const explicitTaskId = b.existingTaskId
      ? String(b.existingTaskId).trim()
      : b.linkedTaskId
      ? String(b.linkedTaskId).trim()
      : sourceType === 'task' && sourceId
      ? sourceId
      : null;
    if (explicitTaskId) {
      const taskExists = db
        .prepare('SELECT id FROM tasks WHERE id = ? AND deleted_at IS NULL')
        .get(explicitTaskId) as { id: string } | undefined;
      if (!taskExists) {
        res.status(404).json({ error: 'TASK_NOT_FOUND', message: 'Linked task not found' });
        return;
      }
    }

    db.prepare(
      `INSERT INTO reminders (
        id, title, description, category, color, priority, date, time, recurrence,
        recurrence_config_json, repeat_end_type, repeat_end_date, repeat_end_count,
        notification_config_json, paused, active_start_hour, active_end_hour, interval_hours, enabled,
        snoozed_until, last_dismissed_date, linked_task_id, source_type, source_id, source_occurrence_id, timing_mode, offset_minutes,
        cancel_on_complete, missed_policy, suppressed_reason, created_at, updated_at, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, NULL)`
    ).run(
      id,
      title,
      description,
      category,
      color,
      priority,
      remDate,
      remTime,
      recurrence,
      recurrenceConfigJson,
      repeatEndType,
      repeatEndDate,
      repeatEndCount,
      notificationConfigJson,
      paused,
      activeStartHour,
      activeEndHour,
      intervalHours,
      b.enabled === false ? 0 : 1,
      explicitTaskId,
      explicitTaskId ? 'task' : sourceType,
      explicitTaskId || sourceId,
      sourceOccurrenceId,
      timingMode,
      offsetMinutes,
      cancelOnComplete,
      missedPolicy,
      ts,
      ts
    );

    if (b.addToTasks === true && !explicitTaskId) {
      const linked = linkReminderToTask(db, id, {
        createTask: true,
        targetDurationMin: b.targetDurationMin !== undefined && b.targetDurationMin !== null ? Number(b.targetDurationMin) : null,
      });
      safeReconcileSchedules();
      res.status(201).json({ ...linked.reminder, linkedTask: linked.task });
      return;
    }

    const created = db.prepare('SELECT * FROM reminders WHERE id = ?').get(id) as Record<string, unknown>;
    safeReconcileSchedules();
    res.status(201).json(mapReminderRow(created));
  });

  router.put('/reminders/:id', (req: Request, res: Response) => {
    const existing = db.prepare('SELECT * FROM reminders WHERE id = ?').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    const b = req.body as Record<string, unknown>;
    const scope = b.scope ? String(b.scope) : 'series';
    const nextDate = b.date !== undefined ? String(b.date).trim() : String(existing.date);
    const nextTime = b.time !== undefined ? String(b.time).trim() : String(existing.time);
    if (!isValidLocalDate(nextDate) || !isValidHHMM(nextTime)) {
      res.status(400).json({ error: 'VALIDATION', message: 'Valid YYYY-MM-DD date and HH:MM time required' });
      return;
    }

    if (scope === 'occurrence' && b.occurrenceKey) {
      const occKey = String(b.occurrenceKey);
      const ts = nowIso();
      upsertReminderOccurrenceState(db, existing, occKey, {
        status: 'rescheduled',
        effectiveDate: nextDate,
        effectiveTime: nextTime,
        rescheduledAt: ts,
        nowIsoStr: ts,
      });
      const updated = db.prepare('SELECT * FROM reminders WHERE id = ?').get(req.params.id) as Record<string, unknown>;
      res.json({ updated: true, scope: 'occurrence', reminder: mapReminderRow(updated) });
      return;
    }

    const nextTimingMode =
      b.timingMode !== undefined
        ? b.timingMode === 'relative'
          ? 'relative'
          : 'fixed'
        : String(existing.timing_mode || 'fixed');
    const nextOffset =
      b.offsetMinutes !== undefined
        ? b.offsetMinutes === null
          ? null
          : Math.round(Number(b.offsetMinutes))
        : (existing.offset_minutes as number | null);
    const nextCancelOnComplete =
      b.cancelOnComplete !== undefined ? (b.cancelOnComplete ? 1 : 0) : Number(existing.cancel_on_complete ?? 1);
    const nextMissedPolicy =
      b.missedPolicy !== undefined
        ? normalizeMissedPolicy(b.missedPolicy, 'mark_missed')
        : normalizeMissedPolicy(existing.missed_policy, 'mark_missed');

    const nextDescription = b.description !== undefined ? String(b.description).trim() : String(existing.description || '');
    const nextCategory = b.category !== undefined ? String(b.category).trim() : String(existing.category || 'general');
    const nextColor = b.color !== undefined ? String(b.color).trim() : String(existing.color || '#3B82F6');
    const nextPriority = b.priority !== undefined ? String(b.priority) : String(existing.priority || 'normal');
    const nextRecurrence = b.recurrence !== undefined ? String(b.recurrence) : String(existing.recurrence || 'once');
    const nextRecurrenceConfigJson =
      b.recurrenceConfig !== undefined
        ? typeof b.recurrenceConfig === 'object' && b.recurrenceConfig !== null
          ? JSON.stringify(b.recurrenceConfig)
          : String(b.recurrenceConfig)
        : (existing.recurrence_config_json as string | null) || '{}';
    const nextRepeatEndType =
      b.repeatEndType !== undefined ? String(b.repeatEndType) : String(existing.repeat_end_type || 'never');
    const nextRepeatEndDate =
      b.repeatEndDate !== undefined
        ? b.repeatEndDate
          ? String(b.repeatEndDate)
          : null
        : (existing.repeat_end_date as string | null);
    const nextRepeatEndCount =
      b.repeatEndCount !== undefined
        ? b.repeatEndCount !== null
          ? Number(b.repeatEndCount)
          : null
        : (existing.repeat_end_count as number | null);
    const nextNotificationConfigJson =
      b.notificationConfig !== undefined
        ? typeof b.notificationConfig === 'object' && b.notificationConfig !== null
          ? JSON.stringify(b.notificationConfig)
          : String(b.notificationConfig)
        : (existing.notification_config_json as string | null) || '{}';
    const nextPaused = b.paused !== undefined ? (b.paused ? 1 : 0) : Number(existing.paused ?? 0);
    const ts = nowIso();

    if (scope === 'future' && isValidLocalDate(b.fromDate) && String(b.fromDate) > String(existing.date)) {
      const splitDate = String(b.fromDate);
      const dayBeforeParts = splitDate.split('-').map(Number);
      const dayBeforeObj = new Date(dayBeforeParts[0], dayBeforeParts[1] - 1, dayBeforeParts[2] - 1);
      const dayBeforeStr = `${dayBeforeObj.getFullYear()}-${String(dayBeforeObj.getMonth() + 1).padStart(2, '0')}-${String(
        dayBeforeObj.getDate()
      ).padStart(2, '0')}`;
      const newIdVal = newId();
      db.exec('BEGIN;');
      try {
        db.prepare(`UPDATE reminders SET repeat_end_type = 'on_date', repeat_end_date = ?, updated_at = ? WHERE id = ?`).run(
          dayBeforeStr,
          ts,
          req.params.id
        );
        (db.prepare(
          `INSERT INTO reminders (
            id, title, description, category, color, priority, date, time, recurrence,
            recurrence_config_json, repeat_end_type, repeat_end_date, repeat_end_count,
            notification_config_json, paused, active_start_hour, active_end_hour, interval_hours, enabled,
            snoozed_until, last_dismissed_date, linked_task_id, source_type, source_id, source_occurrence_id, timing_mode, offset_minutes,
            cancel_on_complete, missed_policy, suppressed_reason, created_at, updated_at, deleted_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, NULL)`
        ).run as any)(
          newIdVal,
          b.title !== undefined ? String(b.title).trim() : String(existing.title),
          nextDescription,
          nextCategory,
          nextColor,
          nextPriority,
          splitDate,
          nextTime,
          nextRecurrence,
          nextRecurrenceConfigJson,
          nextRepeatEndType,
          nextRepeatEndDate,
          nextRepeatEndCount,
          nextNotificationConfigJson,
          nextPaused,
          b.activeStartHour !== undefined ? Number(b.activeStartHour) : Number(existing.active_start_hour),
          b.activeEndHour !== undefined ? Number(b.activeEndHour) : Number(existing.active_end_hour),
          b.intervalHours !== undefined ? Math.max(1, Number(b.intervalHours)) : Number(existing.interval_hours),
          b.enabled !== undefined ? (b.enabled ? 1 : 0) : Number(existing.enabled),
          existing.linked_task_id ? String(existing.linked_task_id) : null,
          existing.source_type ? String(existing.source_type) : null,
          existing.source_id ? String(existing.source_id) : null,
          existing.source_occurrence_id ? String(existing.source_occurrence_id) : null,
          nextTimingMode,
          nextOffset,
          nextCancelOnComplete,
          nextMissedPolicy,
          ts,
          ts
        );
        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }
      if (b.addToTasks === true) {
        const targetTaskId = b.existingTaskId
          ? String(b.existingTaskId).trim()
          : b.linkedTaskId
          ? String(b.linkedTaskId).trim()
          : null;
        try {
          const linked = linkReminderToTask(
            db,
            newIdVal,
            targetTaskId ? { taskId: targetTaskId } : { createTask: true }
          );
          res.json({ updated: true, scope: 'future', reminder: linked.reminder, linkedTask: linked.task });
          return;
        } catch (err: any) {
          if (err?.message === 'TASK_NOT_FOUND') {
            res.status(404).json({ error: 'TASK_NOT_FOUND', message: 'Linked task not found' });
            return;
          }
          throw err;
        }
      } else if (b.addToTasks === false || b.unlinkTask === true) {
        const unlinked = unlinkReminderFromTask(db, newIdVal, Boolean(b.deleteLinkedTask));
        res.json({
          updated: true,
          scope: 'future',
          reminder: unlinked.reminder,
          unlinkedTaskId: unlinked.unlinkedTaskId,
          taskPreserved: unlinked.taskPreserved,
        });
        return;
      }

      const created = db.prepare('SELECT * FROM reminders WHERE id = ?').get(newIdVal) as Record<string, unknown>;
      res.json({ updated: true, scope: 'future', reminder: mapReminderRow(created) });
      return;
    }

    db.prepare(
      `UPDATE reminders
       SET title = ?, description = ?, category = ?, color = ?, priority = ?,
           date = ?, time = ?, recurrence = ?, recurrence_config_json = ?,
           repeat_end_type = ?, repeat_end_date = ?, repeat_end_count = ?,
           notification_config_json = ?, paused = ?,
           active_start_hour = ?, active_end_hour = ?, interval_hours = ?, enabled = ?,
           snoozed_until = ?, last_dismissed_date = ?, timing_mode = ?, offset_minutes = ?,
           cancel_on_complete = ?, missed_policy = ?, suppressed_reason = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      b.title !== undefined ? String(b.title).trim() : String(existing.title),
      nextDescription,
      nextCategory,
      nextColor,
      nextPriority,
      nextDate,
      nextTime,
      nextRecurrence,
      nextRecurrenceConfigJson,
      nextRepeatEndType,
      nextRepeatEndDate,
      nextRepeatEndCount,
      nextNotificationConfigJson,
      nextPaused,
      b.activeStartHour !== undefined ? Number(b.activeStartHour) : Number(existing.active_start_hour),
      b.activeEndHour !== undefined ? Number(b.activeEndHour) : Number(existing.active_end_hour),
      b.intervalHours !== undefined ? Math.max(1, Number(b.intervalHours)) : Number(existing.interval_hours),
      b.enabled !== undefined ? (b.enabled ? 1 : 0) : Number(existing.enabled),
      b.snoozedUntil !== undefined ? (b.snoozedUntil ? String(b.snoozedUntil) : null) : (existing.snoozed_until as string | null),
      b.lastDismissedDate !== undefined ? (b.lastDismissedDate ? String(b.lastDismissedDate) : null) : (existing.last_dismissed_date as string | null),
      nextTimingMode,
      nextOffset,
      nextCancelOnComplete,
      nextMissedPolicy,
      b.suppressedReason !== undefined ? (b.suppressedReason ? String(b.suppressedReason) : null) : (existing.suppressed_reason as string | null),
      ts,
      req.params.id
    );

    // Handle explicit Add to Tasks / unlink toggle idempotently (never duplicate linked tasks on repeated edits)
    if (b.addToTasks === true) {
      const targetTaskId = b.existingTaskId
        ? String(b.existingTaskId).trim()
        : b.linkedTaskId
        ? String(b.linkedTaskId).trim()
        : null;
      try {
        const linked = linkReminderToTask(
          db,
          req.params.id,
          targetTaskId ? { taskId: targetTaskId } : { createTask: true }
        );
        safeReconcileSchedules();
        res.json({ updated: true, reminder: linked.reminder, linkedTask: linked.task });
        return;
      } catch (err: any) {
        if (err?.message === 'TASK_NOT_FOUND') {
          res.status(404).json({ error: 'TASK_NOT_FOUND', message: 'Linked task not found' });
          return;
        }
        throw err;
      }
    } else if (b.addToTasks === false || b.unlinkTask === true) {
      const unlinked = unlinkReminderFromTask(db, req.params.id, Boolean(b.deleteLinkedTask));
      safeReconcileSchedules();
      res.json({
        updated: true,
        reminder: unlinked.reminder,
        unlinkedTaskId: unlinked.unlinkedTaskId,
        taskPreserved: unlinked.taskPreserved,
      });
      return;
    }

    const updated = db.prepare('SELECT * FROM reminders WHERE id = ?').get(req.params.id) as Record<string, unknown>;
    safeReconcileSchedules();
    res.json({ updated: true, reminder: mapReminderRow(updated) });
  });

  router.post('/reminders/:id/notify-now', (req: Request, res: Response) => {
    const ts = req.body?.nowIso ? String(req.body.nowIso) : nowIso();
    const delivered = triggerReminderNotificationNow(db, req.params.id, ts);
    if (!delivered) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Reminder not found' });
      return;
    }
    res.json({ success: true, ...delivered });
  });

  router.get('/reminders/:id/history', (req: Request, res: Response) => {
    const q = req.query as Record<string, string | undefined>;
    const data = getReminderNotificationHistory(db, req.params.id, {
      limit: q.limit ? Number(q.limit) : 50,
      nowIsoStr: q.nowIsoStr,
    });
    if (!data) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Reminder not found' });
      return;
    }
    res.json({ ...data, items: data.history });
  });

  router.post('/reminders/:id/link-task', (req: Request, res: Response) => {
    const b = req.body as Record<string, unknown>;
    const rawTaskId = b.taskId ?? b.existingTaskId;
    const taskId = rawTaskId ? String(rawTaskId).trim() : null;
    if (taskId && isVaultEntityId(db, taskId)) {
      res.status(403).json({
        error: 'VAULT_ISOLATION',
        code: 'VAULT_ISOLATION',
        message: 'Vault items cannot be linked to reminders.',
      });
      return;
    }
    const createTask = b.createTask === true || !taskId;
    try {
      const result = linkReminderToTask(db, req.params.id, {
        taskId,
        createTask,
        taskTitle: b.taskTitle ? String(b.taskTitle) : undefined,
        targetDurationMin: b.targetDurationMin !== undefined && b.targetDurationMin !== null ? Number(b.targetDurationMin) : null,
      });
      res.json({ success: true, ...result });
    } catch (err: any) {
      if (err?.message === 'REMINDER_NOT_FOUND') {
        res.status(404).json({ error: 'NOT_FOUND', message: 'Reminder not found' });
        return;
      }
      if (err?.message === 'TASK_NOT_FOUND') {
        res.status(404).json({ error: 'TASK_NOT_FOUND', message: 'Task not found' });
        return;
      }
      res.status(400).json({ error: 'VALIDATION', message: err?.message || 'Unable to link reminder to task' });
    }
  });

  router.post('/reminders/:id/unlink-task', (req: Request, res: Response) => {
    const deleteTask = req.body?.deleteTask === true;
    try {
      const result = unlinkReminderFromTask(db, req.params.id, deleteTask);
      safeReconcileSchedules();
      res.json({ success: true, ...result });
    } catch (err: any) {
      if (err?.message === 'REMINDER_NOT_FOUND') {
        res.status(404).json({ error: 'NOT_FOUND', message: 'Reminder not found' });
        return;
      }
      res.status(400).json({ error: 'VALIDATION', message: err?.message || 'Unable to unlink task' });
    }
  });

  router.post('/reminders/:id/complete', (req: Request, res: Response) => {
    const existing = db
      .prepare('SELECT * FROM reminders WHERE id = ? AND deleted_at IS NULL')
      .get(req.params.id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Reminder not found' });
      return;
    }

    const mappedRem = mapReminderRow(existing);
    const linkedTaskRow = mappedRem.linkedTaskId
      ? (db.prepare('SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL').get(mappedRem.linkedTaskId) as
          | Record<string, unknown>
          | undefined)
      : undefined;

    if (!linkedTaskRow) {
      res.status(400).json({
        error: 'REMINDER_NOT_TASK_LINKED',
        code: 'REMINDER_NOT_TASK_LINKED',
        message: 'Ordinary reminders are notification-only and do not support task completion. Enable "Add to Tasks" first.',
      });
      return;
    }

    const b = req.body as Record<string, unknown>;
    const completed = b.completed !== false;
    const occKey = b.occurrenceKey ? String(b.occurrenceKey) : `${String(existing.date)}T${String(existing.time)}`;
    const ts = b.nowIso ? String(b.nowIso) : nowIso();

    db.exec('BEGIN;');
    try {
      upsertReminderOccurrenceState(db, existing, occKey, {
        status: completed ? 'completed' : 'scheduled',
        completedAt: completed ? ts : null,
        snoozedUntil: null,
        nowIsoStr: ts,
      });

      upsertTaskOccurrenceState(db, linkedTaskRow, occKey, {
        status: completed ? 'completed' : 'scheduled',
        completedAt: completed ? ts : null,
        snoozedUntil: null,
        nowIsoStr: ts,
      });

      // Only toggle top-level tasks.completed for one-shot tasks; recurring tasks preserve future occurrences!
      if (String(linkedTaskRow.recurrence || 'once') === 'once') {
        db.prepare('UPDATE tasks SET completed = ?, updated_at = ? WHERE id = ?').run(
          completed ? 1 : 0,
          ts,
          String(linkedTaskRow.id)
        );
      }

      if (existing.recurrence === 'once') {
        db.prepare('UPDATE reminders SET enabled = ?, updated_at = ? WHERE id = ?').run(
          completed ? 0 : 1,
          ts,
          req.params.id
        );
      }
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    const updated = db.prepare('SELECT * FROM reminders WHERE id = ?').get(req.params.id) as Record<string, unknown>;
    const updatedTask = db.prepare('SELECT * FROM tasks WHERE id = ?').get(String(linkedTaskRow.id)) as Record<string, unknown>;
    safeReconcileSchedules();
    res.json({
      success: true,
      completed,
      occurrenceKey: occKey,
      reminder: mapReminderRow(updated),
      linkedTask: mapTaskRow(updatedTask),
    });
  });

  router.post('/reminders/:id/skip', (req: Request, res: Response) => {
    const existing = db
      .prepare('SELECT * FROM reminders WHERE id = ? AND deleted_at IS NULL')
      .get(req.params.id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Reminder not found' });
      return;
    }
    const b = req.body as Record<string, unknown>;
    const occKey = b.occurrenceKey ? String(b.occurrenceKey) : `${String(existing.date)}T${String(existing.time)}`;
    const ts = b.nowIso ? String(b.nowIso) : nowIso();

    upsertReminderOccurrenceState(db, existing, occKey, {
      status: 'skipped',
      skippedAt: ts,
      snoozedUntil: null,
      nowIsoStr: ts,
    });

    const updated = db.prepare('SELECT * FROM reminders WHERE id = ?').get(req.params.id) as Record<string, unknown>;
    safeReconcileSchedules();
    res.json({ success: true, status: 'skipped', occurrenceKey: occKey, reminder: mapReminderRow(updated) });
  });

  router.post('/reminders/:id/snooze', (req: Request, res: Response) => {
    const existing = db
      .prepare('SELECT * FROM reminders WHERE id = ? AND deleted_at IS NULL')
      .get(req.params.id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Reminder not found' });
      return;
    }
    const b = req.body as Record<string, unknown>;
    const baseMs = b.nowIso ? Date.parse(String(b.nowIso)) : Date.now();
    const minutes = Math.max(1, Math.min(1440, Number(b.minutes ?? 10)));
    const snoozedUntil = b.snoozedUntil
      ? String(b.snoozedUntil)
      : new Date((Number.isFinite(baseMs) ? baseMs : Date.now()) + minutes * 60 * 1000).toISOString();
    const occKey = b.occurrenceKey ? String(b.occurrenceKey) : `${String(existing.date)}T${String(existing.time)}`;
    const ts = b.nowIso ? String(b.nowIso) : nowIso();
    const isRecurring = String(existing.recurrence || 'once') !== 'once';

    db.exec('BEGIN;');
    try {
      // Only update series-level snoozed_until for one-shot reminders; recurring snoozes stay strictly isolated to occKey
      if (!isRecurring) {
        db.prepare('UPDATE reminders SET snoozed_until = ?, enabled = 1, updated_at = ? WHERE id = ?').run(
          snoozedUntil,
          ts,
          req.params.id
        );
      }

      upsertReminderOccurrenceState(db, existing, occKey, {
        status: 'snoozed',
        snoozedUntil,
        snoozedAt: ts,
        nowIsoStr: ts,
      });

      db.prepare(
        `INSERT INTO reminder_deliveries (id, reminder_id, occurrence_key, status, scheduled_for, delivered_at, created_at)
         VALUES (?, ?, ?, 'snoozed', ?, NULL, ?)
         ON CONFLICT(reminder_id, occurrence_key) DO UPDATE SET status = 'snoozed', scheduled_for = excluded.scheduled_for`
      ).run(newId(), req.params.id, occKey, snoozedUntil, ts);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    const updated = db.prepare('SELECT * FROM reminders WHERE id = ?').get(req.params.id) as Record<string, unknown>;
    safeReconcileSchedules();
    res.json({ ...mapReminderRow(updated), occurrenceKey: occKey, occurrenceSnoozedUntil: snoozedUntil });
  });

  router.post('/reminders/:id/dismiss', (req: Request, res: Response) => {
    const existing = db
      .prepare('SELECT * FROM reminders WHERE id = ? AND deleted_at IS NULL')
      .get(req.params.id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Reminder not found' });
      return;
    }
    const b = req.body as Record<string, unknown>;
    const dismissDate = isValidLocalDate(b.date) ? String(b.date) : todayLocalDate();
    const occKey = b.occurrenceKey ? String(b.occurrenceKey) : `${String(existing.date)}T${String(existing.time)}`;
    const [occDate, occTime] = occKey.split('T');
    const ts = b.nowIso ? String(b.nowIso) : nowIso();
    const isRecurring = String(existing.recurrence || 'once') !== 'once';

    db.exec('BEGIN;');
    try {
      if (!isRecurring) {
        db.prepare('UPDATE reminders SET snoozed_until = NULL, last_dismissed_date = ?, updated_at = ? WHERE id = ?').run(
          dismissDate,
          ts,
          req.params.id
        );
      }

      upsertReminderOccurrenceState(db, existing, occKey, {
        status: 'dismissed',
        dismissedAt: ts,
        snoozedUntil: null,
        nowIsoStr: ts,
      });

      db.prepare(
        `INSERT INTO reminder_deliveries (id, reminder_id, occurrence_key, status, scheduled_for, delivered_at, created_at)
         VALUES (?, ?, ?, 'dismissed', ?, ?, ?)
         ON CONFLICT(reminder_id, occurrence_key) DO UPDATE SET status = 'dismissed', delivered_at = excluded.delivered_at`
      ).run(newId(), req.params.id, occKey, `${occDate || existing.date}T${occTime || existing.time}:00`, ts, ts);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    const updated = db.prepare('SELECT * FROM reminders WHERE id = ?').get(req.params.id) as Record<string, unknown>;
    safeReconcileSchedules();
    res.json(mapReminderRow(updated));
  });

  router.post('/reminders/:id/reschedule', (req: Request, res: Response) => {
    const existing = db
      .prepare('SELECT * FROM reminders WHERE id = ? AND deleted_at IS NULL')
      .get(req.params.id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Reminder not found' });
      return;
    }
    const b = req.body as Record<string, unknown>;
    const occKey = String(b.occurrenceKey || `${existing.date}T${existing.time}`);
    const [occDate, occTime] = occKey.split('T');
    const newDate = String(b.newDate || occDate).trim();
    const newTime = String(b.newTime || occTime || '09:00').trim();

    if (!isValidLocalDate(newDate) || !isValidHHMM(newTime)) {
      res.status(400).json({ error: 'VALIDATION', message: 'Valid newDate (YYYY-MM-DD) and newTime (HH:MM) required' });
      return;
    }
    const ts = nowIso();

    db.exec('BEGIN;');
    try {
      upsertReminderOccurrenceState(db, existing, occKey, {
        status: 'rescheduled',
        effectiveDate: newDate,
        effectiveTime: newTime,
        rescheduledAt: ts,
        snoozedUntil: null,
        nowIsoStr: ts,
      });

      if (existing.recurrence === 'once') {
        db.prepare('UPDATE reminders SET date = ?, time = ?, updated_at = ? WHERE id = ?').run(
          newDate,
          newTime,
          ts,
          req.params.id
        );
      }
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    safeReconcileSchedules();
    res.json({ success: true, occurrenceKey: occKey, newDate, newTime });
  });

  router.post('/reminders/:id/pause', (req: Request, res: Response) => {
    const existing = db
      .prepare('SELECT * FROM reminders WHERE id = ? AND deleted_at IS NULL')
      .get(req.params.id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Reminder not found' });
      return;
    }
    const paused = req.body?.paused !== false ? 1 : 0;
    const ts = nowIso();
    db.prepare('UPDATE reminders SET paused = ?, updated_at = ? WHERE id = ?').run(paused, ts, req.params.id);
    const updated = db.prepare('SELECT * FROM reminders WHERE id = ?').get(req.params.id) as Record<string, unknown>;
    safeReconcileSchedules();
    res.json(mapReminderRow(updated));
  });

  router.post('/reminders/:id/duplicate', (req: Request, res: Response) => {
    const existing = db
      .prepare('SELECT * FROM reminders WHERE id = ? AND deleted_at IS NULL')
      .get(req.params.id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Reminder not found' });
      return;
    }
    const id = newId();
    const ts = nowIso();
    const clonedTitle = `${String(existing.title)} (Copy)`;

    (db.prepare(
      `INSERT INTO reminders (
        id, title, description, category, color, priority, date, time, recurrence,
        recurrence_config_json, repeat_end_type, repeat_end_date, repeat_end_count,
        notification_config_json, paused, active_start_hour, active_end_hour, interval_hours, enabled,
        snoozed_until, last_dismissed_date, source_type, source_id, source_occurrence_id, timing_mode, offset_minutes,
        cancel_on_complete, missed_policy, suppressed_reason, created_at, updated_at, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NULL, NULL, NULL, NULL, NULL, 'fixed', NULL, ?, ?, NULL, ?, ?, NULL)`
    ).run as any)(
      id,
      clonedTitle,
      String(existing.description || ''),
      String(existing.category || 'general'),
      String(existing.color || '#3B82F6'),
      String(existing.priority || 'normal'),
      String(existing.date),
      String(existing.time),
      String(existing.recurrence || 'once'),
      String(existing.recurrence_config_json || '{}'),
      String(existing.repeat_end_type || 'never'),
      existing.repeat_end_date ? String(existing.repeat_end_date) : null,
      existing.repeat_end_count !== undefined && existing.repeat_end_count !== null ? Number(existing.repeat_end_count) : null,
      String(existing.notification_config_json || '{}'),
      0,
      Number(existing.active_start_hour ?? 8),
      Number(existing.active_end_hour ?? 22),
      Number(existing.interval_hours ?? 1),
      Number(existing.cancel_on_complete ?? 1),
      String(existing.missed_policy || 'mark_missed'),
      ts,
      ts
    );

    const created = db.prepare('SELECT * FROM reminders WHERE id = ?').get(id) as Record<string, unknown>;
    safeReconcileSchedules();
    res.status(201).json(mapReminderRow(created));
  });

  router.post('/reminders/evaluate', (req: Request, res: Response) => {
    const nowIsoStr = req.body?.nowIso ? String(req.body.nowIso) : nowIso();
    const graceWindowMin = req.body?.graceWindowMin !== undefined ? Number(req.body.graceWindowMin) : 60;
    const result = evaluateDueReminders(db, nowIsoStr, graceWindowMin);
    safeReconcileSchedules();
    res.json({ ...result, evaluatedAt: nowIsoStr });
  });

  router.get('/reminders/:id/deliveries', (req: Request, res: Response) => {
    res.json(getDeliveriesForReminder(db, req.params.id));
  });

  router.delete('/reminders/:id', (req: Request, res: Response) => {
    const existing = db
      .prepare('SELECT * FROM reminders WHERE id = ? AND deleted_at IS NULL')
      .get(req.params.id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Reminder not found' });
      return;
    }
    const scope = String(req.query.scope || req.body?.scope || 'series');
    const ts = nowIso();

    if (scope === 'occurrence') {
      const occKey = String(req.query.occurrenceKey || req.body?.occurrenceKey || `${existing.date}T${existing.time}`);
      upsertReminderOccurrenceState(db, existing, occKey, {
        status: 'cancelled',
        dismissedAt: ts,
        snoozedUntil: null,
        nowIsoStr: ts,
      });
      safeReconcileSchedules();
      res.json({ success: true, deleted: true, scope: 'occurrence', occurrenceKey: occKey });
      return;
    }

    if (scope === 'future') {
      const fromDate = String(req.query.fromDate || req.body?.fromDate || todayLocalDate());
      db.prepare(
        `UPDATE reminders
         SET repeat_end_type = 'on_date', repeat_end_date = ?, updated_at = ?
         WHERE id = ?`
      ).run(fromDate, ts, req.params.id);
      safeReconcileSchedules();
      res.json({ success: true, updated: true, scope: 'future', fromDate });
      return;
    }

    // Default: 'series' soft delete
    db.prepare('UPDATE reminders SET deleted_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, req.params.id);
    safeReconcileSchedules();
    res.json({ success: true, deleted: true, scope: 'series' });
  });

  // --- HABITS ---
  router.get('/habits', (_req, res) => {
    const habits = db
      .prepare('SELECT * FROM habits WHERE deleted_at IS NULL ORDER BY created_at ASC')
      .all() as Array<Record<string, unknown>>;
    const comps = db.prepare('SELECT habit_id, date FROM habit_completions').all() as Array<{
      habit_id: string;
      date: string;
    }>;
    const map = new Map<string, string[]>();
    for (const c of comps) {
      if (!map.has(c.habit_id)) map.set(c.habit_id, []);
      map.get(c.habit_id)!.push(c.date);
    }
    res.json(
      habits.map((h) => ({
        id: String(h.id),
        name: String(h.name),
        category: String(h.category || 'Personal'),
        categoryId: h.category_id ? String(h.category_id) : null,
        archived: Boolean(h.archived),
        createdAt: String(h.created_at),
        updatedAt: h.updated_at ? String(h.updated_at) : String(h.created_at),
        deletedAt: null,
        completions: map.get(String(h.id)) || [],
        recurrenceDays: h.recurrence_days_json ? parseJsonSafe<number[] | null>(String(h.recurrence_days_json), null) : null,
        startDate: h.start_date ? String(h.start_date) : null,
        endDate: h.end_date ? String(h.end_date) : null,
        paused: Boolean(h.paused),
        reminderEnabled: Boolean(h.reminder_enabled),
        reminderTime: h.reminder_time ? String(h.reminder_time) : null,
        preciseTiming: Boolean(h.precise_timing),
      }))
    );
  });

  router.post('/habits', (req: Request, res: Response) => {
    const name = String(req.body?.name || '').trim();
    if (!name) {
      res.status(400).json({ error: 'VALIDATION', message: 'Habit name is required' });
      return;
    }
    const reminderEnabled = Boolean(req.body?.reminderEnabled);
    const rawReminderTime = req.body?.reminderTime ? String(req.body.reminderTime).trim() : null;
    if (reminderEnabled && !isValidHHMM(rawReminderTime)) {
      res.status(400).json({ error: 'VALIDATION', message: 'Valid HH:MM reminderTime required when habit reminder is enabled' });
      return;
    }
    const reminderTime = reminderEnabled ? rawReminderTime : isValidHHMM(rawReminderTime) ? rawReminderTime : null;
    const preciseTiming = Boolean(req.body?.preciseTiming);
    try {
      const catRec = resolveActiveCategory(db, 'habit', {
        categoryId: req.body?.categoryId ? String(req.body.categoryId) : null,
        categoryName: req.body?.category ? String(req.body.category) : 'Personal',
      });
      const category = catRec ? catRec.name : String(req.body?.category || 'Personal');
      const categoryId = catRec ? catRec.id : req.body?.categoryId ? String(req.body.categoryId) : null;
      const id = newId();
      const ts = req.body?.createdAt ? String(req.body.createdAt) : nowIso();
      const recurrenceDays = Array.isArray(req.body?.recurrenceDays)
        ? (req.body.recurrenceDays as number[]).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
        : null;
      const startDate = req.body?.startDate ? String(req.body.startDate) : null;
      const endDate = req.body?.endDate ? String(req.body.endDate) : null;
      const paused = req.body?.paused ? 1 : 0;
      db.prepare(
        `INSERT INTO habits (id, name, category, category_id, archived, created_at, updated_at, deleted_at, recurrence_days_json, start_date, end_date, paused, reminder_enabled, reminder_time, precise_timing)
         VALUES (?, ?, ?, ?, 0, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        name,
        category,
        categoryId,
        ts,
        ts,
        recurrenceDays ? JSON.stringify(recurrenceDays) : null,
        startDate,
        endDate,
        paused,
        reminderEnabled ? 1 : 0,
        reminderTime,
        preciseTiming ? 1 : 0
      );
      safeReconcileSchedules();
      res.status(201).json({
        id,
        name,
        category,
        categoryId,
        archived: false,
        createdAt: ts,
        updatedAt: ts,
        deletedAt: null,
        completions: [],
        recurrenceDays,
        startDate,
        endDate,
        paused: Boolean(paused),
        reminderEnabled,
        reminderTime,
        preciseTiming,
      });
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.put('/habits/:id', (req: Request, res: Response) => {
    const existing = db.prepare('SELECT * FROM habits WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    try {
      const name = req.body?.name !== undefined ? String(req.body.name).trim() : String(existing.name);
      if (!name) {
        res.status(400).json({ error: 'VALIDATION', message: 'Habit name is required' });
        return;
      }
      const nextRemEnabled =
        req.body?.reminderEnabled !== undefined ? Boolean(req.body.reminderEnabled) : Boolean(existing.reminder_enabled);
      const nextRemTimeRaw =
        req.body?.reminderTime !== undefined
          ? req.body.reminderTime
            ? String(req.body.reminderTime).trim()
            : null
          : existing.reminder_time
          ? String(existing.reminder_time)
          : null;
      if (nextRemEnabled && !isValidHHMM(nextRemTimeRaw)) {
        res.status(400).json({ error: 'VALIDATION', message: 'Valid HH:MM reminderTime required when habit reminder is enabled' });
        return;
      }
      const nextRemTime = isValidHHMM(nextRemTimeRaw) ? nextRemTimeRaw : null;
      const nextPreciseTiming =
        req.body?.preciseTiming !== undefined ? Boolean(req.body.preciseTiming) : Boolean(existing.precise_timing);

      const catRec =
        req.body?.categoryId !== undefined || req.body?.category !== undefined
          ? resolveActiveCategory(db, 'habit', {
              categoryId: req.body?.categoryId ? String(req.body.categoryId) : null,
              categoryName: req.body?.category ? String(req.body.category) : null,
              allowArchivedForExisting: true,
            })
          : null;
      const category = catRec
        ? catRec.name
        : req.body?.category !== undefined
          ? String(req.body.category)
          : String(existing.category || 'Personal');
      const categoryId = catRec
        ? catRec.id
        : req.body?.categoryId !== undefined
          ? (req.body.categoryId ? String(req.body.categoryId) : null)
          : (existing.category_id as string | null);

      const archived = req.body?.archived !== undefined ? (req.body.archived ? 1 : 0) : Number(existing.archived);
      const recurrenceDaysJson =
        req.body?.recurrenceDays !== undefined
          ? Array.isArray(req.body.recurrenceDays)
            ? JSON.stringify(
                (req.body.recurrenceDays as number[]).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
              )
            : null
          : (existing.recurrence_days_json as string | null);
      const startDate =
        req.body?.startDate !== undefined
          ? req.body.startDate
            ? String(req.body.startDate)
            : null
          : (existing.start_date as string | null);
      const endDate =
        req.body?.endDate !== undefined
          ? req.body.endDate
            ? String(req.body.endDate)
            : null
          : (existing.end_date as string | null);
      const paused = req.body?.paused !== undefined ? (req.body.paused ? 1 : 0) : Number(existing.paused || 0);
      const ts = nowIso();
      db.prepare(
        `UPDATE habits
         SET name = ?, category = ?, category_id = ?, archived = ?, recurrence_days_json = ?, start_date = ?, end_date = ?, paused = ?, reminder_enabled = ?, reminder_time = ?, precise_timing = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        name,
        category,
        categoryId,
        archived,
        recurrenceDaysJson,
        startDate,
        endDate,
        paused,
        nextRemEnabled ? 1 : 0,
        nextRemTime,
        nextPreciseTiming ? 1 : 0,
        ts,
        req.params.id
      );
      safeReconcileSchedules();
      res.json({
        id: req.params.id,
        name,
        category,
        categoryId,
        archived: Boolean(archived),
        updatedAt: ts,
        recurrenceDays: recurrenceDaysJson ? parseJsonSafe<number[] | null>(recurrenceDaysJson, null) : null,
        startDate,
        endDate,
        paused: Boolean(paused),
        reminderEnabled: nextRemEnabled,
        reminderTime: nextRemTime,
        preciseTiming: nextPreciseTiming,
      });
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.delete('/habits/:id', (req: Request, res: Response) => {
    const existing = db.prepare('SELECT * FROM habits WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    const ts = nowIso();
    const batchId = newId();
    db.exec('BEGIN;');
    try {
      db.prepare('UPDATE habits SET deleted_at = ?, delete_batch_id = ?, updated_at = ? WHERE id = ?').run(
        ts,
        batchId,
        ts,
        req.params.id
      );
      db.prepare(
        'INSERT INTO deletion_batches (id, module, summary, items_json, created_at, undone_at) VALUES (?, ?, ?, ?, ?, NULL)'
      ).run(
        batchId,
        'Habit Tracker',
        `Moved habit "${String(existing.name)}" to Recycle Bin`,
        JSON.stringify([{ entityType: 'habit', id: req.params.id, title: String(existing.name) }]),
        ts
      );
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
    logChange('Habit Tracker', 'delete', 'habit', req.params.id, `Moved habit "${String(existing.name)}" to Recycle Bin`, existing, { batchId }, true, batchId);
    safeReconcileSchedules();
    res.json({ deleted: true, batchId });
  });

  router.post('/habits/:id/toggle', (req: Request, res: Response) => {
    const date = String(req.body?.date || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      res.status(400).json({ error: 'VALIDATION', message: 'Valid YYYY-MM-DD date required' });
      return;
    }
    const exists = db
      .prepare('SELECT 1 FROM habit_completions WHERE habit_id = ? AND date = ?')
      .get(req.params.id, date);
    if (exists) {
      db.prepare('DELETE FROM habit_completions WHERE habit_id = ? AND date = ?').run(req.params.id, date);
      safeReconcileSchedules();
      res.json({ completed: false, date });
    } else {
      db.prepare('INSERT INTO habit_completions (habit_id, date) VALUES (?, ?)').run(req.params.id, date);
      safeReconcileSchedules();
      res.json({ completed: true, date });
    }
  });

  // --- CUSTOMIZABLE STUDY HUB (SECTIONS, GROUPS, SUBJECTS, UNITS, MATERIAL CATEGORIES) ---
  router.get('/study-hub/sections', (req: Request, res: Response) => {
    const includeArchived = req.query.includeArchived !== 'false';
    const includeStats = req.query.includeStats !== 'false';
    res.json(listStudySections(db, { includeArchived, includeStats }));
  });

  router.post('/study-hub/sections', (req: Request, res: Response) => {
    try {
      const created = createStudySection(db, req.body || {}, logChange);
      res.status(201).json(created);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.post('/study-hub/sections/reorder', (req: Request, res: Response) => {
    const orderedIds = Array.isArray(req.body?.orderedIds) ? (req.body.orderedIds as string[]).map(String) : [];
    res.json(reorderStudySections(db, orderedIds));
  });

  router.get('/study-hub/sections/:id/impact', (req: Request, res: Response) => {
    try {
      res.json(getStudySectionImpact(db, req.params.id));
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.put('/study-hub/sections/:id', (req: Request, res: Response) => {
    try {
      res.json(updateStudySection(db, req.params.id, req.body || {}, logChange));
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.delete('/study-hub/sections/:id', (req: Request, res: Response) => {
    try {
      const moveChildrenToSectionId =
        req.body?.moveChildrenToSectionId ??
        (req.query.moveChildrenToSectionId ? String(req.query.moveChildrenToSectionId) : null);
      res.json(softDeleteStudySection(db, req.params.id, { moveChildrenToSectionId }, logChange));
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.post('/study-hub/restore-defaults/preview', (_req: Request, res: Response) => {
    res.json(previewRestoreStudyDefaults(db));
  });

  router.post('/study-hub/restore-defaults', (_req: Request, res: Response) => {
    res.json(applyRestoreStudyDefaults(db, logChange));
  });

  router.get('/study-hub/groups', (req: Request, res: Response) => {
    const sectionId = req.query.sectionId ? String(req.query.sectionId) : null;
    const includeArchived = req.query.includeArchived !== 'false';
    res.json(listStudyGroups(db, sectionId, { includeArchived }));
  });

  router.post('/study-hub/groups', (req: Request, res: Response) => {
    try {
      const created = createStudyGroup(db, req.body || {}, logChange);
      res.status(201).json(created);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.post('/study-hub/groups/reorder', (req: Request, res: Response) => {
    const sectionId = String(req.body?.sectionId || '');
    const orderedIds = Array.isArray(req.body?.orderedIds) ? (req.body.orderedIds as string[]).map(String) : [];
    res.json(reorderStudyGroups(db, sectionId, orderedIds));
  });

  router.get('/study-hub/groups/:id/impact', (req: Request, res: Response) => {
    try {
      res.json(getStudyGroupImpact(db, req.params.id));
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.put('/study-hub/groups/:id', (req: Request, res: Response) => {
    try {
      res.json(updateStudyGroup(db, req.params.id, req.body || {}, logChange));
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.delete('/study-hub/groups/:id', (req: Request, res: Response) => {
    try {
      const moveSubjectsToGroupId =
        req.body?.moveSubjectsToGroupId ??
        (req.query.moveSubjectsToGroupId ? String(req.query.moveSubjectsToGroupId) : null);
      res.json(softDeleteStudyGroup(db, req.params.id, { moveSubjectsToGroupId }, logChange));
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.get('/study-hub/material-categories', (req: Request, res: Response) => {
    const ownerType = String(req.query.ownerType || '').trim();
    const ownerId = String(req.query.ownerId || '').trim();
    if (!ownerType || !ownerId) {
      res.status(400).json({ error: 'VALIDATION', message: 'ownerType and ownerId are required' });
      return;
    }
    const includeArchived = req.query.includeArchived !== 'false';
    const templateHint = req.query.templateHint ? String(req.query.templateHint) : null;
    res.json(listMaterialCategories(db, ownerType, ownerId, { includeArchived, templateHint }));
  });

  router.post('/study-hub/material-categories', (req: Request, res: Response) => {
    try {
      const created = createMaterialCategory(db, req.body || {}, logChange);
      res.status(201).json(created);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.post('/study-hub/material-categories/apply-preview', (req: Request, res: Response) => {
    try {
      const sectionId = String(req.body?.sectionId || '');
      const name = String(req.body?.name || '');
      const excludeOwnerId = req.body?.excludeOwnerId ? String(req.body.excludeOwnerId) : undefined;
      res.json(previewApplyMaterialCategoryToSection(db, sectionId, name, excludeOwnerId));
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.post('/study-hub/material-categories/reorder', (req: Request, res: Response) => {
    const ownerType = String(req.body?.ownerType || '');
    const ownerId = String(req.body?.ownerId || '');
    const orderedIds = Array.isArray(req.body?.orderedIds) ? (req.body.orderedIds as string[]).map(String) : [];
    res.json(reorderMaterialCategories(db, ownerType, ownerId, orderedIds));
  });

  router.put('/study-hub/material-categories/:id', (req: Request, res: Response) => {
    try {
      res.json(updateMaterialCategory(db, req.params.id, req.body || {}, logChange));
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.delete('/study-hub/material-categories/:id', (req: Request, res: Response) => {
    try {
      const moveFilesToCategoryId =
        req.body?.moveFilesToCategoryId ??
        (req.query.moveFilesToCategoryId ? String(req.query.moveFilesToCategoryId) : null);
      res.json(softDeleteMaterialCategory(db, req.params.id, { moveFilesToCategoryId }, logChange));
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  // --- ACADEMICS (STUDY HUB: SEMESTER, GATE & CUSTOM SECTIONS) ---
  router.get('/academics/subjects', (_req, res) => {
    const subjects = db
      .prepare('SELECT * FROM academic_subjects WHERE deleted_at IS NULL ORDER BY semester_number ASC, sort_order ASC, name ASC')
      .all() as Array<Record<string, unknown>>;
    const units = db
      .prepare('SELECT * FROM academic_units WHERE deleted_at IS NULL ORDER BY sort_order ASC')
      .all() as Array<Record<string, unknown>>;
    const unitMap = new Map<string, ReturnType<typeof mapAcademicUnitRow>[]>();
    for (const u of units) {
      const sid = String(u.subject_id);
      if (!unitMap.has(sid)) unitMap.set(sid, []);
      unitMap.get(sid)!.push(mapAcademicUnitRow(u));
    }
    res.json(
      subjects.map((s) => ({
        ...mapAcademicSubjectRow(s),
        units: unitMap.get(String(s.id)) || [],
      }))
    );
  });

  router.post('/academics/subjects', (req: Request, res: Response) => {
    const b = req.body as Record<string, unknown>;
    const name = String(b.name || '').trim();
    if (!name) {
      res.status(400).json({ error: 'VALIDATION', message: 'Subject name is required' });
      return;
    }
    const id = newId();
    const ts = nowIso();
    const rawSectionId = b.sectionId ? String(b.sectionId) : null;
    const rawGroupId = b.groupId ? String(b.groupId) : null;
    const secInfo = resolveSectionForSubjectScope(
      db,
      rawSectionId || (b.scope === 'gate' ? 'gate' : b.scope ? String(b.scope) : 'semester')
    );
    const scope =
      b.scope && String(b.scope).trim()
        ? String(b.scope).trim()
        : secInfo.internalKey === 'gate' || secInfo.templateType === 'exam'
        ? 'gate'
        : secInfo.internalKey === 'semester' || secInfo.templateType === 'semester'
        ? 'semester'
        : secInfo.id;

    let resolvedGroupId = rawGroupId;
    let semNum: number | null =
      b.semesterNumber !== undefined && b.semesterNumber !== null && b.semesterNumber !== ''
        ? Number(b.semesterNumber)
        : scope === 'semester'
        ? 1
        : null;

    if (!resolvedGroupId && secInfo.id === 'sec-semester' && semNum !== null) {
      const grp = db
        .prepare('SELECT id FROM study_groups WHERE section_id = ? AND semester_number = ? AND deleted_at IS NULL LIMIT 1')
        .get(secInfo.id, semNum) as { id: string } | undefined;
      if (grp) resolvedGroupId = grp.id;
    } else if (resolvedGroupId) {
      const grp = db
        .prepare('SELECT semester_number FROM study_groups WHERE id = ? AND deleted_at IS NULL')
        .get(resolvedGroupId) as { semester_number: number | null } | undefined;
      if (grp && grp.semester_number !== null && semNum === null) semNum = grp.semester_number;
    }

    const maxSort = (
      db
        .prepare('SELECT COALESCE(MAX(sort_order), 0) as m FROM academic_subjects WHERE section_id = ? AND deleted_at IS NULL')
        .get(secInfo.id) as { m: number }
    ).m;

    db.prepare(
      `INSERT INTO academic_subjects (
        id, scope, section_id, group_id, semester_number, name, code, description, sort_order, created_at, updated_at, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
    ).run(
      id,
      scope,
      secInfo.id,
      resolvedGroupId,
      semNum,
      name,
      String(b.code || '').trim(),
      String(b.description || '').trim(),
      maxSort + 10,
      ts,
      ts
    );

    const initialUnits = Array.isArray(b.units) ? (b.units as string[]) : [];
    const uStmt = db.prepare(
      'INSERT INTO academic_units (id, subject_id, parent_unit_id, title, progress, completed, sort_order, updated_at) VALUES (?, ?, NULL, ?, 0, 0, ?, ?)'
    );
    initialUnits.forEach((uTitle, idx) => {
      if (String(uTitle).trim()) {
        uStmt.run(newId(), id, String(uTitle).trim(), idx * 10, ts);
      }
    });

    const createdRow = db.prepare('SELECT * FROM academic_subjects WHERE id = ?').get(id) as Record<string, unknown>;
    const createdUnits = (
      db.prepare('SELECT * FROM academic_units WHERE subject_id = ? AND deleted_at IS NULL ORDER BY sort_order ASC').all(id) as Array<
        Record<string, unknown>
      >
    ).map(mapAcademicUnitRow);
    res.status(201).json({ ...mapAcademicSubjectRow(createdRow), units: createdUnits });
  });

  router.post('/academics/subjects/reorder', (req: Request, res: Response) => {
    const orderedIds = Array.isArray(req.body?.orderedIds) ? (req.body.orderedIds as string[]).map(String) : [];
    const ts = nowIso();
    db.exec('BEGIN;');
    try {
      const stmt = db.prepare('UPDATE academic_subjects SET sort_order = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL');
      orderedIds.forEach((id, idx) => stmt.run((idx + 1) * 10, ts, id));
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
    res.json({ reordered: true });
  });

  router.post('/academics/subjects/:id/move', (req: Request, res: Response) => {
    try {
      const targetSectionId = String(req.body?.targetSectionId || '');
      const targetGroupId = req.body?.targetGroupId ? String(req.body.targetGroupId) : null;
      if (!targetSectionId) {
        res.status(400).json({ error: 'VALIDATION', message: 'targetSectionId is required' });
        return;
      }
      res.json(moveAcademicSubject(db, req.params.id, { targetSectionId, targetGroupId }, logChange));
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.put('/academics/subjects/:id', (req: Request, res: Response) => {
    const existing = db
      .prepare('SELECT * FROM academic_subjects WHERE id = ? AND deleted_at IS NULL')
      .get(req.params.id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Subject not found' });
      return;
    }
    const b = req.body as Record<string, unknown>;
    const nextName = b.name !== undefined ? String(b.name).trim() : String(existing.name);
    if (!nextName) {
      res.status(400).json({ error: 'VALIDATION', message: 'Subject name is required' });
      return;
    }
    const nextCode = b.code !== undefined ? String(b.code).trim() : String(existing.code || '');
    const nextDesc = b.description !== undefined ? String(b.description).trim() : String(existing.description || '');
    const nextSem =
      b.semesterNumber !== undefined
        ? b.semesterNumber === null
          ? null
          : Number(b.semesterNumber)
        : (existing.semester_number as number | null);
    const nextSectionId = b.sectionId !== undefined ? (b.sectionId ? String(b.sectionId) : null) : (existing.section_id as string | null);
    const nextGroupId = b.groupId !== undefined ? (b.groupId ? String(b.groupId) : null) : (existing.group_id as string | null);
    const nextSort = b.sortOrder !== undefined ? Number(b.sortOrder) : Number(existing.sort_order || 0);
    const ts = nowIso();

    db.prepare(
      'UPDATE academic_subjects SET name = ?, code = ?, description = ?, semester_number = ?, section_id = ?, group_id = ?, sort_order = ?, updated_at = ? WHERE id = ?'
    ).run(nextName, nextCode, nextDesc, nextSem, nextSectionId, nextGroupId, nextSort, ts, req.params.id);

    const updated = db.prepare('SELECT * FROM academic_subjects WHERE id = ?').get(req.params.id) as Record<string, unknown>;
    res.json(mapAcademicSubjectRow(updated));
  });

  router.delete('/academics/subjects/:id', (req: Request, res: Response) => {
    try {
      res.json(softDeleteAcademicSubject(db, req.params.id, logChange));
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.post('/academics/subjects/:id/units', (req: Request, res: Response) => {
    const title = String(req.body?.title || '').trim();
    if (!title) {
      res.status(400).json({ error: 'VALIDATION', message: 'Unit/Topic heading is required' });
      return;
    }
    const parentUnitId = req.body?.parentUnitId ? String(req.body.parentUnitId) : null;
    const id = newId();
    const ts = nowIso();
    const maxSort = (
      db
        .prepare('SELECT COALESCE(MAX(sort_order), -10) as m FROM academic_units WHERE subject_id = ? AND deleted_at IS NULL')
        .get(req.params.id) as { m: number }
    ).m;
    const sortOrder = maxSort + 10;
    db.prepare(
      'INSERT INTO academic_units (id, subject_id, parent_unit_id, title, progress, completed, sort_order, updated_at) VALUES (?, ?, ?, ?, 0, 0, ?, ?)'
    ).run(id, req.params.id, parentUnitId, title, sortOrder, ts);
    res.status(201).json(mapAcademicUnitRow(db.prepare('SELECT * FROM academic_units WHERE id = ?').get(id) as Record<string, unknown>));
  });

  router.post('/academics/units/reorder', (req: Request, res: Response) => {
    const orderedIds = Array.isArray(req.body?.orderedIds) ? (req.body.orderedIds as string[]).map(String) : [];
    const ts = nowIso();
    db.exec('BEGIN;');
    try {
      const stmt = db.prepare('UPDATE academic_units SET sort_order = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL');
      orderedIds.forEach((id, idx) => stmt.run((idx + 1) * 10, ts, id));
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
    res.json({ reordered: true });
  });

  router.put('/academics/units/:id', (req: Request, res: Response) => {
    const existing = db
      .prepare('SELECT * FROM academic_units WHERE id = ? AND deleted_at IS NULL')
      .get(req.params.id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    const title = req.body?.title !== undefined ? String(req.body.title).trim() : String(existing.title);
    if (!title) {
      res.status(400).json({ error: 'VALIDATION', message: 'Title cannot be empty' });
      return;
    }
    const parentUnitId =
      req.body?.parentUnitId !== undefined
        ? req.body.parentUnitId
          ? String(req.body.parentUnitId)
          : null
        : (existing.parent_unit_id as string | null);
    const sortOrder = req.body?.sortOrder !== undefined ? Number(req.body.sortOrder) : Number(existing.sort_order || 0);
    const hasProgressUpdate = req.body?.progress !== undefined;
    const hasCompletedUpdate = req.body?.completed !== undefined;
    const progress = hasProgressUpdate
      ? Math.max(0, Math.min(100, Math.round(Number(req.body.progress))))
      : Number(existing.progress);
    const completed = hasCompletedUpdate
      ? req.body.completed
        ? 1
        : 0
      : progress === 100
      ? 1
      : Number(existing.completed);
    const assessed =
      req.body?.assessed !== undefined
        ? req.body.assessed
          ? 1
          : 0
        : hasProgressUpdate || hasCompletedUpdate || Number(existing.assessed || 0) === 1 || progress > 0 || completed === 1
        ? 1
        : 0;
    const ts = nowIso();
    db.prepare(
      'UPDATE academic_units SET title = ?, parent_unit_id = ?, sort_order = ?, progress = ?, completed = ?, assessed = ?, updated_at = ? WHERE id = ?'
    ).run(title, parentUnitId, sortOrder, progress, completed, assessed, ts, req.params.id);
    // Record prospective progress snapshot only on genuine user progress update (never fabricate past history)
    if (hasProgressUpdate || (hasCompletedUpdate && completed !== Number(existing.completed))) {
      const prevAssessed = Boolean(existing.assessed || Number(existing.progress || 0) > 0 || Number(existing.completed) === 1);
      recordProgressSnapshot(
        'academic_unit',
        String(req.params.id),
        String(existing.subject_id),
        title,
        'progress_pct',
        prevAssessed ? String(Number(existing.progress || 0)) : null,
        String(progress),
        'user_edit'
      );
    }
    res.json(
      mapAcademicUnitRow(
        db.prepare('SELECT * FROM academic_units WHERE id = ?').get(req.params.id) as Record<string, unknown>
      )
    );
  });

  router.delete('/academics/units/:id', (req: Request, res: Response) => {
    try {
      res.json(softDeleteAcademicUnit(db, req.params.id, logChange));
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  // --- LEARNING ITEMS (SHARED BY STUDY HUB OTHERS, OTHER SKILLS, BOOKS, PERSONAL LEARNING) ---
  const mapLearning = (r: Record<string, unknown>) => ({
    id: String(r.id),
    type: String(r.type),
    category: String(r.category),
    categoryId: r.category_id ? String(r.category_id) : null,
    groupId: r.group_id ? String(r.group_id) : null,
    title: String(r.title),
    authorOrProvider: String(r.author_or_provider || ''),
    sourceUrl: String(r.source_url || ''),
    currentTopicOrChapter: String(r.current_topic_or_chapter || ''),
    currentPage: Number(r.current_page || 0),
    totalPages: r.total_pages !== null ? Number(r.total_pages) : null,
    status: String(r.status || 'Yet to Start'),
    showInPersonalLearning: Boolean(r.show_in_personal_learning),
    roadmap: parseJsonSafe(String(r.roadmap_json), []),
    notes: String(r.notes || ''),
    createdAt: String(r.created_at),
    updatedAt: r.updated_at ? String(r.updated_at) : String(r.created_at),
    deletedAt: null,
  });

  router.get('/learning-items', (_req, res) => {
    const rows = db
      .prepare('SELECT * FROM learning_items WHERE deleted_at IS NULL ORDER BY created_at DESC')
      .all() as Array<Record<string, unknown>>;
    res.json(rows.map(mapLearning));
  });

  router.post('/learning-items', (req: Request, res: Response) => {
    const b = req.body as Record<string, unknown>;
    if (!String(b.title || '').trim()) {
      res.status(400).json({ error: 'VALIDATION', message: 'Title is required' });
      return;
    }
    const currentPage = Math.max(0, Math.floor(Number(b.currentPage || 0)));
    const totalPages = b.totalPages !== null && b.totalPages !== undefined && b.totalPages !== '' ? Math.max(1, Math.floor(Number(b.totalPages))) : null;
    if (totalPages !== null && currentPage > totalPages) {
      res.status(400).json({ error: 'VALIDATION', message: 'Current page cannot exceed total pages' });
      return;
    }
    try {
      const fallbackCat = b.type === 'book' ? 'Books' : 'Technical Skills';
      const catRec = resolveActiveCategory(db, 'other-skills', {
        categoryId: b.categoryId ? String(b.categoryId) : null,
        categoryName: b.category ? String(b.category) : fallbackCat,
      });
      const id = newId();
      const ts = nowIso();
      const itemType = String(b.type || 'skill');
      const defaultGroupId =
        itemType === 'course'
          ? 'others-group-course'
          : itemType === 'book'
          ? 'others-group-book'
          : 'others-group-skill';
      const groupId = b.groupId !== undefined ? (b.groupId ? String(b.groupId) : null) : defaultGroupId;
      db.prepare(
        `INSERT INTO learning_items (id, type, category, category_id, group_id, title, author_or_provider, source_url, current_topic_or_chapter, current_page, total_pages, status, show_in_personal_learning, roadmap_json, notes, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
      ).run(
        id,
        itemType,
        catRec ? catRec.name : String(b.category || fallbackCat),
        catRec ? catRec.id : b.categoryId ? String(b.categoryId) : null,
        groupId,
        String(b.title).trim(),
        String(b.authorOrProvider || ''),
        String(b.sourceUrl || ''),
        String(b.currentTopicOrChapter || ''),
        currentPage,
        totalPages,
        String(b.status || 'Yet to Start'),
        b.showInPersonalLearning === false ? 0 : 1,
        JSON.stringify(b.roadmap || []),
        String(b.notes || ''),
        ts,
        ts
      );
      res.status(201).json(
        mapLearning(db.prepare('SELECT * FROM learning_items WHERE id = ?').get(id) as Record<string, unknown>)
      );
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.put('/learning-items/:id', (req: Request, res: Response) => {
    const existing = db.prepare('SELECT * FROM learning_items WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    const b = req.body as Record<string, unknown>;
    const currentPage =
      b.currentPage !== undefined ? Math.max(0, Math.floor(Number(b.currentPage))) : Number(existing.current_page);
    const totalPages =
      b.totalPages !== undefined
        ? b.totalPages === null || b.totalPages === ''
          ? null
          : Math.max(1, Math.floor(Number(b.totalPages)))
        : (existing.total_pages as number | null);
    if (totalPages !== null && currentPage > totalPages) {
      res.status(400).json({ error: 'VALIDATION', message: 'Current page cannot exceed total pages' });
      return;
    }
    try {
      const catRec =
        b.categoryId !== undefined || b.category !== undefined
          ? resolveActiveCategory(db, 'other-skills', {
              categoryId: b.categoryId ? String(b.categoryId) : null,
              categoryName: b.category ? String(b.category) : null,
              allowArchivedForExisting: true,
            })
          : null;
      const nextCategory = catRec ? catRec.name : b.category !== undefined ? String(b.category) : String(existing.category);
      const nextCategoryId = catRec
        ? catRec.id
        : b.categoryId !== undefined
          ? (b.categoryId ? String(b.categoryId) : null)
          : (existing.category_id as string | null);
      const nextGroupId =
        b.groupId !== undefined ? (b.groupId ? String(b.groupId) : null) : (existing.group_id as string | null);
      const ts = nowIso();
      db.prepare(
        `UPDATE learning_items SET type = ?, category = ?, category_id = ?, group_id = ?, title = ?, author_or_provider = ?, source_url = ?, current_topic_or_chapter = ?, current_page = ?, total_pages = ?, status = ?, show_in_personal_learning = ?, roadmap_json = ?, notes = ?, updated_at = ? WHERE id = ?`
      ).run(
        b.type !== undefined ? String(b.type) : String(existing.type),
        nextCategory,
        nextCategoryId,
        nextGroupId,
        b.title !== undefined ? String(b.title).trim() : String(existing.title),
        b.authorOrProvider !== undefined ? String(b.authorOrProvider) : String(existing.author_or_provider),
        b.sourceUrl !== undefined ? String(b.sourceUrl) : String(existing.source_url),
        b.currentTopicOrChapter !== undefined
          ? String(b.currentTopicOrChapter)
          : String(existing.current_topic_or_chapter),
        currentPage,
        totalPages,
        b.status !== undefined ? String(b.status) : String(existing.status),
        b.showInPersonalLearning !== undefined ? (b.showInPersonalLearning ? 1 : 0) : Number(existing.show_in_personal_learning),
        b.roadmap !== undefined ? JSON.stringify(b.roadmap) : String(existing.roadmap_json),
        b.notes !== undefined ? String(b.notes) : String(existing.notes),
        ts,
        req.params.id
      );
      if (b.currentPage !== undefined && currentPage !== Number(existing.current_page)) {
        recordProgressSnapshot(
          'learning_item',
          String(req.params.id),
          null,
          b.title !== undefined ? String(b.title).trim() : String(existing.title),
          'current_page',
          String(Number(existing.current_page || 0)),
          String(currentPage),
          'user_edit'
        );
      }
      res.json(
        mapLearning(db.prepare('SELECT * FROM learning_items WHERE id = ?').get(req.params.id) as Record<string, unknown>)
      );
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.delete('/learning-items/:id', (req: Request, res: Response) => {
    const ts = nowIso();
    db.prepare('UPDATE learning_items SET deleted_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, req.params.id);
    res.json({ deleted: true });
  });

  // --- PERSISTENT CATEGORY & PAYMENT METHOD MANAGEMENT (UNIFIED SCOPE SYSTEM) ---
  router.get('/categories', (req: Request, res: Response) => {
    const scopeParam = req.query.scope ? String(req.query.scope) : undefined;
    if (scopeParam && !isValidCategoryScope(scopeParam)) {
      res.status(400).json({ error: 'INVALID_SCOPE', message: 'Unknown category scope' });
      return;
    }
    const includeArchived = req.query.includeArchived !== 'false';
    const includeUsage = req.query.includeUsage !== 'false';
    const topLevelOnly = req.query.topLevelOnly === 'true';
    const parentId =
      req.query.parentId === 'null'
        ? null
        : req.query.parentId !== undefined
          ? String(req.query.parentId)
          : undefined;
    res.json(
      listCategories(db, {
        scope: scopeParam as CategoryScope | undefined,
        includeArchived,
        includeUsage,
        topLevelOnly,
        parentId,
      })
    );
  });

  router.post('/categories', (req: Request, res: Response) => {
    try {
      const created = createCategory(db, logChange, {
        scope: String(req.body?.scope || '') as CategoryScope,
        name: String(req.body?.name || ''),
        color: req.body?.color ? String(req.body.color) : '',
        icon: req.body?.icon ? String(req.body.icon) : '',
        sortOrder: typeof req.body?.sortOrder === 'number' ? req.body.sortOrder : undefined,
        parentId: req.body?.parentId ? String(req.body.parentId) : null,
      });
      res.status(201).json(created);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.get('/categories/defaults/preview', (req: Request, res: Response) => {
    const scopeParam = req.query.scope ? String(req.query.scope) : undefined;
    if (scopeParam && !isValidCategoryScope(scopeParam)) {
      res.status(400).json({ error: 'INVALID_SCOPE', message: 'Unknown category scope' });
      return;
    }
    res.json(previewRestoreDefaults(db, scopeParam as CategoryScope | undefined));
  });

  router.post('/categories/defaults/restore', (req: Request, res: Response) => {
    if (req.body?.confirm !== true) {
      res.status(400).json({
        error: 'CONFIRMATION_REQUIRED',
        message: 'Explicit confirmation is required to restore default categories.',
      });
      return;
    }
    const scopeParam = req.body?.scope ? String(req.body.scope) : undefined;
    if (scopeParam && !isValidCategoryScope(scopeParam)) {
      res.status(400).json({ error: 'INVALID_SCOPE', message: 'Unknown category scope' });
      return;
    }
    res.json(restoreDefaults(db, logChange, scopeParam as CategoryScope | undefined));
  });

  router.post('/categories/reorder', (req: Request, res: Response) => {
    try {
      const updated = reorderCategories(
        db,
        logChange,
        String(req.body?.scope || '') as CategoryScope,
        Array.isArray(req.body?.orderedIds) ? (req.body.orderedIds as string[]) : []
      );
      res.json(updated);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.get('/categories/:id/impact', (req: Request, res: Response) => {
    try {
      res.json(getCategoryImpact(db, req.params.id));
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.get('/categories/:id/merge-preview', (req: Request, res: Response) => {
    try {
      const targetId = req.query.targetId ? String(req.query.targetId) : '';
      res.json(previewCategoryMerge(db, req.params.id, targetId));
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.post('/categories/:id/merge', (req: Request, res: Response) => {
    try {
      const targetId = req.body?.targetId ? String(req.body.targetId) : '';
      res.json(mergeCategory(db, logChange, req.params.id, targetId));
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.put('/categories/:id', (req: Request, res: Response) => {
    try {
      const updated = updateCategory(db, logChange, req.params.id, {
        name: req.body?.name !== undefined ? String(req.body.name) : undefined,
        archived: req.body?.archived !== undefined ? Boolean(req.body.archived) : undefined,
        sortOrder: req.body?.sortOrder !== undefined ? Number(req.body.sortOrder) : undefined,
        color: req.body?.color !== undefined ? String(req.body.color) : undefined,
        icon: req.body?.icon !== undefined ? String(req.body.icon) : undefined,
        parentId:
          req.body?.parentId !== undefined
            ? req.body.parentId
              ? String(req.body.parentId)
              : null
            : undefined,
      });
      res.json(updated);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.delete('/categories/:id', (req: Request, res: Response) => {
    try {
      type CategoryDeleteMode = 'uncategorized' | 'reassign' | 'archive' | 'delete_dependents';
      const b = (req.body || {}) as {
        mode?: CategoryDeleteMode;
        action?: CategoryDeleteMode;
        targetCategoryId?: string;
        confirmDependents?: boolean;
      };
      const rawMode = b.mode || b.action || (req.query.mode ? String(req.query.mode) : req.query.action ? String(req.query.action) : undefined);
      const mode = rawMode as CategoryDeleteMode | undefined;
      const targetCategoryId =
        b.targetCategoryId || (req.query.targetCategoryId ? String(req.query.targetCategoryId) : undefined);
      const confirmDependents =
        b.confirmDependents !== undefined ? Boolean(b.confirmDependents) : req.query.confirmDependents === 'true';
      const result = deleteCategory(db, logChange, req.params.id, {
        mode,
        targetCategoryId,
        confirmDependents,
      });
      res.json({ deleted: result.action !== 'archived', ...result });
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  // --- LEGACY CUSTOM CATEGORIES COMPATIBILITY SHIM (BACKED BY categories TABLE) ---
  router.get('/custom-categories', (req: Request, res: Response) => {
    const mod = req.query.module ? String(req.query.module) : undefined;
    if (mod && !isValidCategoryScope(mod)) {
      res.json([]);
      return;
    }
    const rows = listCategories(db, {
      scope: mod as CategoryScope | undefined,
      includeArchived: false,
      includeUsage: false,
    });
    res.json(
      rows.map((r) => ({
        ...r,
        module: r.scope,
        sort_order: r.sortOrder,
        created_at: r.createdAt,
      }))
    );
  });

  router.post('/custom-categories', (req: Request, res: Response) => {
    try {
      const mod = String(req.body?.module || '');
      const name = String(req.body?.name || '');
      if (!isValidCategoryScope(mod)) {
        res.status(400).json({ error: 'VALIDATION', message: 'Valid module/scope required' });
        return;
      }
      const created = createCategory(db, logChange, { scope: mod, name });
      res.status(201).json({ ...created, module: created.scope });
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.delete('/custom-categories/:id', (req: Request, res: Response) => {
    try {
      const result = deleteCategory(db, logChange, req.params.id, { mode: 'uncategorized' });
      res.json({ deleted: true, ...result });
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  // --- MANAGED FILE MANAGER (WINDOWS-STYLE COMMANDS, SAFE PATH CONFINEMENT & REFERENCE-COUNTED DELETION) ---
  router.get('/files', (req: Request, res: Response) => {
    const { ownerType, ownerId, category } = req.query as Record<string, string>;
    if (!ownerType || !ownerId || !category) {
      res.status(400).json({ error: 'VALIDATION', message: 'ownerType, ownerId, and category required' });
      return;
    }
    const folders = db
      .prepare(
        `SELECT id, owner_type as ownerType, owner_id as ownerId, category, parent_id as parentId, name,
                COALESCE(favorite, 0) as favorite,
                created_at as createdAt, COALESCE(updated_at, created_at) as updatedAt
         FROM managed_folders
         WHERE owner_type = ? AND owner_id = ? AND category = ? AND deleted_at IS NULL
         ORDER BY name ASC`
      )
      .all(ownerType, ownerId, category)
      .map((r: Record<string, unknown>) => ({ ...r, favorite: Boolean(r.favorite) }));
    const files = db
      .prepare(
        `SELECT f.id, f.owner_type as ownerType, f.owner_id as ownerId, f.category, f.folder_id as folderId,
                f.display_name as displayName, f.mime_type as mimeType, f.size_bytes as sizeBytes,
                f.storage_key as storageKey, f.checksum,
                COALESCE(f.favorite, 0) as favorite, COALESCE(f.tags_json, '[]') as tagsJson,
                f.created_at as createdAt,
                COALESCE(f.updated_at, f.created_at) as updatedAt,
                (SELECT COUNT(*) FROM managed_files f2 WHERE f2.storage_key = f.storage_key) as sharedRefCount
         FROM managed_files f
         WHERE f.owner_type = ? AND f.owner_id = ? AND f.category = ? AND f.deleted_at IS NULL
         ORDER BY f.created_at DESC`
      )
      .all(ownerType, ownerId, category)
      .map((r: Record<string, unknown>) => ({
        ...r,
        favorite: Boolean(r.favorite),
        tags: parseJsonSafe<string[]>(String(r.tagsJson || '[]'), []),
      }));
    res.json({ folders, files });
  });

  router.get('/files/destinations', (_req: Request, res: Response) => {
    res.json({ destinations: listCompatibleDestinations(db) });
  });

  router.post('/files/check-conflicts', (req: Request, res: Response) => {
    const { ownerType, ownerId, category, folderId = null, items = [] } = req.body as {
      ownerType?: string;
      ownerId?: string;
      category?: string;
      folderId?: string | null;
      items?: Array<{ clientKey: string; kind: 'file' | 'folder'; name: string; sizeBytes?: number; modifiedAt?: string }>;
    };
    if (!ownerType || !ownerId || !category) {
      res.status(400).json({ error: 'VALIDATION', message: 'Target context is required.' });
      return;
    }
    if (isVaultRestrictedOwner(ownerType)) {
      res.status(403).json({ error: 'VAULT_ISOLATED', message: 'Safe Notes Vault is isolated.' });
      return;
    }
    const conflicts = detectTargetConflicts(
      db,
      { ownerType, ownerId, category, folderId: folderId || null },
      Array.isArray(items) ? items : []
    );
    res.json({ conflicts });
  });

  router.post('/files/folders', (req: Request, res: Response) => {
    const { ownerType, ownerId, category, parentId, name } = req.body as Record<string, string | null>;
    if (!ownerType || !ownerId || !category || !name?.trim()) {
      res.status(400).json({ error: 'VALIDATION', message: 'Folder metadata and name required' });
      return;
    }
    const trimmed = name.trim();
    if (parentId) {
      const parent = db
        .prepare('SELECT id FROM managed_folders WHERE id = ? AND owner_type = ? AND owner_id = ? AND category = ? AND deleted_at IS NULL')
        .get(parentId, ownerType, ownerId, category);
      if (!parent) {
        res.status(404).json({ error: 'NOT_FOUND', message: 'Parent folder not found' });
        return;
      }
    }
    const dup = db
      .prepare(
        `SELECT id FROM managed_folders
         WHERE owner_type = ? AND owner_id = ? AND category = ? AND COALESCE(parent_id, '') = ? AND LOWER(name) = LOWER(?) AND deleted_at IS NULL`
      )
      .get(ownerType, ownerId, category, parentId || '', trimmed);
    if (dup) {
      res.status(409).json({ error: 'NAME_CONFLICT', message: `A folder named "${trimmed}" already exists here.` });
      return;
    }
    const id = newId();
    const ts = nowIso();
    const matCatRow = db
      .prepare(
        'SELECT id FROM study_material_categories WHERE owner_type = ? AND owner_id = ? AND LOWER(name) = LOWER(?) AND deleted_at IS NULL LIMIT 1'
      )
      .get(ownerType, ownerId, category) as { id: string } | undefined;
    db.prepare(
      `INSERT INTO managed_folders (id, owner_type, owner_id, category, material_category_id, parent_id, name, favorite, created_at, updated_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, NULL)`
    ).run(id, ownerType, ownerId, category, matCatRow?.id || null, parentId || null, trimmed, ts, ts);
    res.status(201).json({ id, ownerType, ownerId, category, parentId: parentId || null, name: trimmed, favorite: false, createdAt: ts, updatedAt: ts });
  });

  router.post('/files/folders/:id/favorite', (req: Request, res: Response) => {
    const existing = db.prepare('SELECT id, favorite FROM managed_folders WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as
      | { id: string; favorite?: number }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Folder not found' });
      return;
    }
    const nextFav = req.body?.favorite !== undefined ? (req.body.favorite ? 1 : 0) : existing.favorite ? 0 : 1;
    db.prepare('UPDATE managed_folders SET favorite = ?, updated_at = ? WHERE id = ?').run(nextFav, nowIso(), req.params.id);
    res.json({ id: req.params.id, favorite: Boolean(nextFav) });
  });

  router.put('/files/folders/:id', (req: Request, res: Response) => {
    const existing = db
      .prepare('SELECT * FROM managed_folders WHERE id = ? AND deleted_at IS NULL')
      .get(req.params.id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Folder not found or already deleted' });
      return;
    }
    const nextName = req.body?.name !== undefined ? String(req.body.name).trim() : String(existing.name);
    if (!nextName) {
      res.status(400).json({ error: 'VALIDATION', message: 'Folder name cannot be empty' });
      return;
    }
    const nextParentId = req.body?.parentId !== undefined ? (req.body.parentId || null) : (existing.parent_id ? String(existing.parent_id) : null);

    // Prevent moving a folder into itself or one of its own descendants
    if (nextParentId) {
      if (nextParentId === req.params.id) {
        res.status(400).json({ error: 'VALIDATION', message: 'Cannot move a folder into itself.' });
        return;
      }
      let cur: string | null = nextParentId;
      const seen = new Set<string>();
      while (cur && !seen.has(cur)) {
        seen.add(cur);
        if (cur === req.params.id) {
          res.status(400).json({ error: 'VALIDATION', message: 'Cannot move a folder into its own subfolder.' });
          return;
        }
        const p = db
          .prepare('SELECT parent_id, deleted_at FROM managed_folders WHERE id = ?')
          .get(cur) as { parent_id: string | null; deleted_at: string | null } | undefined;
        if (!p || p.deleted_at) {
          res.status(404).json({ error: 'NOT_FOUND', message: 'Destination folder not found.' });
          return;
        }
        cur = p.parent_id;
      }
    }

    const dup = db
      .prepare(
        `SELECT id FROM managed_folders
         WHERE owner_type = ? AND owner_id = ? AND category = ? AND COALESCE(parent_id, '') = ? AND LOWER(name) = LOWER(?) AND deleted_at IS NULL AND id != ?`
      )
      .get(String(existing.owner_type), String(existing.owner_id), String(existing.category), nextParentId || '', nextName, req.params.id);
    if (dup) {
      res.status(409).json({ error: 'NAME_CONFLICT', message: `A folder named "${nextName}" already exists in this location.` });
      return;
    }

    const ts = nowIso();
    db.prepare('UPDATE managed_folders SET name = ?, parent_id = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL').run(
      nextName,
      nextParentId,
      ts,
      req.params.id
    );
    let historyId: string | undefined;
    if (nextName !== String(existing.name)) {
      historyId = logFileOperationChange({
        module: 'files',
        action: 'rename',
        entityType: 'managed_folder',
        entityId: req.params.id,
        summary: `Renamed folder "${String(existing.name)}" to "${nextName}"`,
        reversible: true,
        operationPayload: {
          kind: 'file_rename',
          entityKind: 'folder',
          id: req.params.id,
          prevName: String(existing.name),
          newName: nextName,
        },
      });
    }
    res.json({ id: req.params.id, name: nextName, parentId: nextParentId, updatedAt: ts, historyId });
  });

  router.delete('/files/folders/:id', (req: Request, res: Response) => {
    const permanent = req.query.permanent === '1';
    if (permanent) {
      const result = permanentlyDeleteManagedSelection(db, store.paths.filesDir, {
        fileIds: [],
        folderIds: [req.params.id],
      });
      res.json({ deleted: true, permanent: true, ...result });
      return;
    }
    const result = softDeleteManagedSelection(db, {
      fileIds: [],
      folderIds: [req.params.id],
      logChange,
    });
    res.json({ deleted: true, ...result });
  });

  router.post('/files/bulk-delete', (req: Request, res: Response) => {
    const { fileIds = [], folderIds = [], permanent = false } = req.body as {
      fileIds?: string[];
      folderIds?: string[];
      permanent?: boolean;
    };
    const safeFiles = Array.isArray(fileIds) ? fileIds.map(String).filter(Boolean) : [];
    const safeFolders = Array.isArray(folderIds) ? folderIds.map(String).filter(Boolean) : [];
    if (safeFiles.length === 0 && safeFolders.length === 0) {
      res.status(400).json({ error: 'VALIDATION', message: 'Select at least one file or folder.' });
      return;
    }
    if (permanent) {
      const result = permanentlyDeleteManagedSelection(db, store.paths.filesDir, {
        fileIds: safeFiles,
        folderIds: safeFolders,
      });
      res.json({ deleted: true, permanent: true, ...result });
      return;
    }
    const result = softDeleteManagedSelection(db, {
      fileIds: safeFiles,
      folderIds: safeFolders,
      logChange,
    });
    res.json({ deleted: true, ...result });
  });

  router.post('/files/bulk-move', (req: Request, res: Response) => {
    const {
      fileIds = [],
      folderIds = [],
      targetFolderId = null,
      targetOwnerType,
      targetOwnerId,
      targetCategory,
      conflictPolicy = 'keep_both',
      resolutions,
    } = req.body as {
      fileIds?: string[];
      folderIds?: string[];
      targetFolderId?: string | null;
      targetOwnerType?: string;
      targetOwnerId?: string;
      targetCategory?: string;
      conflictPolicy?: 'ask' | 'replace' | 'skip' | 'keep_both' | 'merge' | 'rename';
      resolutions?: ConflictResolutionMap;
    };

    const result = bulkMoveEntries(db, {
      fileIds: Array.isArray(fileIds) ? fileIds.map(String) : [],
      folderIds: Array.isArray(folderIds) ? folderIds.map(String) : [],
      targetFolderId: targetFolderId ? String(targetFolderId) : null,
      targetOwnerType,
      targetOwnerId,
      targetCategory,
      conflictPolicy,
      resolutions,
      logChange: logFileOperationChange,
    });

    if (!result.ok) {
      res.status(result.status).json({ error: result.error, message: result.message, conflicts: result.conflicts });
      return;
    }
    res.json({ moved: result.movedCount, ...result });
  });

  router.post('/files/bulk-copy', (req: Request, res: Response) => {
    const {
      fileIds = [],
      folderIds = [],
      targetFolderId = null,
      targetOwnerType,
      targetOwnerId,
      targetCategory,
      conflictPolicy,
      resolutions,
    } = req.body as {
      fileIds?: string[];
      folderIds?: string[];
      targetFolderId?: string | null;
      targetOwnerType?: string;
      targetOwnerId?: string;
      targetCategory?: string;
      conflictPolicy?: 'ask' | 'replace' | 'skip' | 'keep_both' | 'merge' | 'rename';
      resolutions?: ConflictResolutionMap;
    };

    const result = bulkCopyEntries(db, {
      fileIds: Array.isArray(fileIds) ? fileIds.map(String) : [],
      folderIds: Array.isArray(folderIds) ? folderIds.map(String) : [],
      targetFolderId: targetFolderId ? String(targetFolderId) : null,
      targetOwnerType,
      targetOwnerId,
      targetCategory,
      conflictPolicy,
      resolutions,
      logChange: logFileOperationChange,
    });

    if (!result.ok) {
      res.status(result.status).json({ error: result.error, message: result.message, conflicts: result.conflicts });
      return;
    }
    res.status(201).json({
      copied: result.copiedFiles,
      copiedFiles: result.copiedFiles,
      copiedFolders: result.copiedFolders,
      copiedCount: result.copiedCount,
      historyId: result.historyId,
      skippedCount: result.skippedCount,
    });
  });

  router.post('/files/bulk-tag', (req: Request, res: Response) => {
    const { fileIds = [], tags = [], mode = 'add' } = req.body as {
      fileIds?: string[];
      tags?: string[];
      mode?: 'add' | 'replace' | 'remove';
    };
    const safeFiles = Array.isArray(fileIds) ? fileIds.map(String).filter(Boolean) : [];
    const cleanTags = Array.isArray(tags) ? Array.from(new Set(tags.map((t) => String(t).trim()).filter(Boolean))) : [];
    if (safeFiles.length === 0) {
      res.status(400).json({ error: 'VALIDATION', message: 'Select at least one file.' });
      return;
    }
    const ts = nowIso();
    let updated = 0;
    for (const fid of safeFiles) {
      const row = db.prepare('SELECT tags_json FROM managed_files WHERE id = ? AND deleted_at IS NULL').get(fid) as
        | { tags_json?: string }
        | undefined;
      if (!row) continue;
      const existing = parseJsonSafe<string[]>(row.tags_json || '[]', []);
      let next: string[];
      if (mode === 'replace') next = cleanTags;
      else if (mode === 'remove') next = existing.filter((t) => !cleanTags.includes(t));
      else next = Array.from(new Set([...existing, ...cleanTags]));
      db.prepare('UPDATE managed_files SET tags_json = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(next), ts, fid);
      updated += 1;
    }
    res.json({ updated, tags: cleanTags });
  });

  router.post('/files/bulk-download', (req: Request, res: Response) => {
    const { fileIds = [], folderIds = [], archiveName = 'Procurator-Files' } = req.body as {
      fileIds?: string[];
      folderIds?: string[];
      archiveName?: string;
    };
    const safeFiles = Array.isArray(fileIds) ? fileIds.map(String).filter(Boolean) : [];
    const safeFolders = Array.isArray(folderIds) ? folderIds.map(String).filter(Boolean) : [];
    if (safeFiles.length === 0 && safeFolders.length === 0) {
      res.status(400).json({ error: 'VALIDATION', message: 'Select at least one file or folder to download.' });
      return;
    }
    const entries = collectArchiveEntriesForSelection(db, store.paths.filesDir, safeFiles, safeFolders);
    if (entries.length === 0) {
      res.status(404).json({ error: 'EMPTY_ARCHIVE', message: 'No readable files found in the selected items.' });
      return;
    }
    const zipBuffer = buildZipBuffer(entries);
    const safeName = sanitizeSingleSegmentName(archiveName || 'Procurator-Files') || 'Procurator-Files';
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(safeName)}.zip"`);
    res.setHeader('Content-Length', String(zipBuffer.length));
    res.send(zipBuffer);
  });

  router.post('/files/stage-export', (req: Request, res: Response) => {
    const { fileIds = [], folderIds = [] } = (req.body || {}) as {
      fileIds?: string[];
      folderIds?: string[];
    };
    const safeFiles = Array.isArray(fileIds) ? fileIds.map(String).filter(Boolean) : [];
    const safeFolders = Array.isArray(folderIds) ? folderIds.map(String).filter(Boolean) : [];
    if (safeFiles.length === 0 && safeFolders.length === 0) {
      res.status(400).json({ error: 'VALIDATION', message: 'Select at least one file or folder to export.' });
      return;
    }

    const isVaultIdOrPrefix = (fid: string) =>
      isVaultEntityId(db, fid) || /^(safe_?note|safe_?folder|safe_?shared|snote-|sfolder-|vault)/i.test(fid);

    if (
      safeFiles.some(isVaultIdOrPrefix) ||
      safeFolders.some(isVaultIdOrPrefix)
    ) {
      res.status(403).json({
        error: 'VAULT_ISOLATION',
        message: 'Safe Notes vault attachments cannot be staged for OS drag-and-drop.',
      });
      return;
    }

    const allFileIds = new Set<string>(safeFiles);

    if (safeFolders.length > 0) {
      try {
        const folderFiles = db
          .prepare(
            `WITH RECURSIVE subfolders AS (
               SELECT id FROM managed_folders WHERE id IN (${safeFolders.map(() => '?').join(',')}) AND deleted_at IS NULL
               UNION ALL
               SELECT f.id FROM managed_folders f JOIN subfolders sf ON f.parent_id = sf.id WHERE f.deleted_at IS NULL
             )
             SELECT id FROM managed_files WHERE folder_id IN (SELECT id FROM subfolders) AND deleted_at IS NULL`
          )
          .all(...safeFolders) as Array<{ id: string }>;
        for (const ff of folderFiles) {
          allFileIds.add(ff.id);
        }
      } catch (err) {
        console.warn('[StageExport] Error expanding subfolders:', err);
      }
    }

    if (allFileIds.size === 0) {
      res.status(404).json({ error: 'EMPTY_SELECTION', message: 'No readable files found in the selected items.' });
      return;
    }

    const fileIdList = Array.from(allFileIds);
    const rows = db
      .prepare(
        `SELECT id, display_name, storage_key, mime_type, size_bytes, owner_type, owner_id
         FROM managed_files
         WHERE id IN (${fileIdList.map(() => '?').join(',')}) AND deleted_at IS NULL`
      )
      .all(...fileIdList) as Array<{
        id: string;
        display_name: string;
        storage_key: string;
        mime_type: string;
        size_bytes: number;
        owner_type: string;
        owner_id: string | null;
      }>;

    if (rows.length === 0) {
      res.status(404).json({ error: 'NO_FILES_FOUND', message: 'No valid files found.' });
      return;
    }

    if (rows.some((r) => isVaultEntityId(db, r.id) || isVaultRestrictedOwner(r.owner_type))) {
      res.status(403).json({
        error: 'VAULT_ISOLATION',
        message: 'Safe Notes vault files cannot be staged externally.',
      });
      return;
    }

    const stagingDir = store.paths.exportStagingDir;
    try {
      fs.mkdirSync(stagingDir, { recursive: true });
    } catch {
      // directory exists
    }

    const stagedFiles: Array<{
      fileId: string;
      name: string;
      fullPath: string;
      mimeType: string;
      sizeBytes: number;
    }> = [];

    const usedNames = new Set<string>();

    for (const file of rows) {
      let sourceDiskPath: string;
      try {
        sourceDiskPath = resolveSafeManagedPath(store.paths.filesDir, file.storage_key);
      } catch {
        continue;
      }

      if (!fs.existsSync(sourceDiskPath)) {
        continue;
      }

      const rawBaseName = file.display_name || 'file';
      let safeBaseName = sanitizeSingleSegmentName(rawBaseName) || 'file';
      const ext = path.extname(safeBaseName);
      const nameWithoutExt = ext ? safeBaseName.slice(0, -ext.length) : safeBaseName;

      let counter = 1;
      while (usedNames.has(safeBaseName.toLowerCase())) {
        safeBaseName = `${nameWithoutExt}_${counter}${ext}`;
        counter++;
      }
      usedNames.add(safeBaseName.toLowerCase());

      const destPath = path.join(stagingDir, safeBaseName);
      try {
        fs.copyFileSync(sourceDiskPath, destPath);
        const stat = fs.statSync(destPath);
        stagedFiles.push({
          fileId: file.id,
          name: safeBaseName,
          fullPath: destPath,
          mimeType: file.mime_type || 'application/octet-stream',
          sizeBytes: stat.size,
        });
      } catch (err) {
        console.warn('[StageExport] Failed copying file to staging:', err);
      }
    }

    res.json({ stagedFiles, count: stagedFiles.length });
  });

  router.get('/files/storage-capacity', (_req: Request, res: Response) => {
    const { freeBytes, totalBytes } = getAvailableStorageBytes(store.paths.filesDir);
    const usedRow = db
      .prepare('SELECT COALESCE(SUM(size_bytes), 0) as used FROM managed_files WHERE deleted_at IS NULL')
      .get() as { used?: number } | undefined;
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      freeBytes,
      totalBytes,
      usedWorkspaceBytes: Number(usedRow?.used || 0),
      maxFileSizeBytes: MAX_UPLOAD_FILE_BYTES,
      recommendedChunkBytes: RECOMMENDED_UPLOAD_CHUNK_BYTES,
    });
  });

  // Resumable chunked streaming upload (supports up to 2 GB per file with bounded server RAM)
  router.post('/files/upload/init', (req: Request, res: Response) => {
    const {
      ownerType,
      ownerId,
      category,
      folderId = null,
      relativePath = '',
      displayName: rawDisplayName,
      mimeType = 'application/octet-stream',
      totalBytes: rawTotalBytes,
      chunkSize: rawChunkSize,
      conflictPolicy = 'keep_both',
    } = (req.body || {}) as Record<string, unknown>;

    const totalBytes = Math.floor(Number(rawTotalBytes));
    const displayName = sanitizeSingleSegmentName(path.win32.basename(String(rawDisplayName || '')));
    if (!ownerType || !ownerId || !category || !displayName || !Number.isFinite(totalBytes) || totalBytes < 0) {
      res.status(400).json({ error: 'VALIDATION', message: 'Valid owner context, file name, and totalBytes are required.' });
      return;
    }
    if (isVaultRestrictedOwner(String(ownerType))) {
      res.status(403).json({ error: 'VAULT_ISOLATED', message: 'Use Safe Notes Vault endpoints for encrypted attachments.' });
      return;
    }
    if (totalBytes > MAX_UPLOAD_FILE_BYTES) {
      res.status(413).json({
        error: 'FILE_TOO_LARGE',
        message: `File exceeds the maximum supported single-file limit (${Math.round(MAX_UPLOAD_FILE_BYTES / (1024 * 1024 * 1024))} GB).`,
      });
      return;
    }

    const { freeBytes } = getAvailableStorageBytes(store.paths.filesDir);
    if (freeBytes > 0 && freeBytes < totalBytes + MIN_FREE_STORAGE_BUFFER_BYTES) {
      res.status(507).json({
        error: 'INSUFFICIENT_STORAGE',
        message: `Not enough available storage to save "${displayName}". Free up space and retry.`,
        freeBytes,
        requiredBytes: totalBytes + MIN_FREE_STORAGE_BUFFER_BYTES,
      });
      return;
    }

    const sessionId = newId();
    const chunkSize = Math.max(
      256 * 1024,
      Math.min(16 * 1024 * 1024, Math.floor(Number(rawChunkSize) || RECOMMENDED_UPLOAD_CHUNK_BYTES))
    );
    const stagingKey = `chunk-${sessionId}.part`;
    const stagedPath = resolveSafeManagedPath(uploadStagingDir, stagingKey);
    fs.writeFileSync(stagedPath, Buffer.alloc(0));

    const ts = nowIso();
    db.prepare(
      `INSERT INTO upload_sessions
         (id, owner_type, owner_id, category, folder_id, relative_path, display_name, mime_type, total_bytes, received_bytes, chunk_size, staging_path, conflict_policy, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 'active', ?, ?)`
    ).run(
      sessionId,
      String(ownerType),
      String(ownerId),
      String(category),
      folderId ? String(folderId) : null,
      String(relativePath || ''),
      displayName,
      String(mimeType || 'application/octet-stream'),
      totalBytes,
      chunkSize,
      stagingKey,
      String(conflictPolicy || 'keep_both'),
      ts,
      ts
    );

    res.status(201).json({
      sessionId,
      chunkSize,
      receivedBytes: 0,
      totalBytes,
      freeBytes,
    });
  });

  router.put('/files/upload/:sessionId/chunk', (req: Request, res: Response) => {
    const session = db
      .prepare(`SELECT * FROM upload_sessions WHERE id = ? AND status = 'active'`)
      .get(req.params.sessionId) as Record<string, unknown> | undefined;
    if (!session) {
      res.status(404).json({ error: 'SESSION_NOT_FOUND', message: 'Upload session not found or already closed.' });
      return;
    }

    const totalBytes = Number(session.total_bytes || 0);
    const currentReceived = Number(session.received_bytes || 0);
    const offsetHeader = req.headers['x-chunk-offset'] ?? req.query.offset;
    const offset = offsetHeader !== undefined ? Math.floor(Number(offsetHeader)) : currentReceived;
    if (!Number.isFinite(offset) || offset < 0 || offset > currentReceived || offset > totalBytes) {
      res.status(409).json({
        error: 'OFFSET_MISMATCH',
        message: 'Chunk offset does not match server transfer state.',
        expectedOffset: currentReceived,
      });
      return;
    }

    let stagedPath: string;
    try {
      stagedPath = resolveSafeManagedPath(uploadStagingDir, String(session.staging_path));
    } catch {
      res.status(403).json({ error: 'PERMISSION_DENIED', message: 'Invalid upload staging path.' });
      return;
    }

    const ws = fs.createWriteStream(stagedPath, { flags: 'r+', start: offset, autoClose: true });
    let written = 0;
    let failed = false;
    let finished = false;

    const failChunk = (status: number, code: string, message: string) => {
      if (failed) return;
      failed = true;
      req.unpipe(ws);
      ws.destroy();
      if (!res.headersSent) {
        res.status(status).json({ error: code, message, receivedBytes: currentReceived });
      }
    };

    req.on('data', (chunk: Buffer) => {
      written += chunk.length;
      if (offset + written > totalBytes) {
        failChunk(413, 'CHUNK_EXCEEDS_TOTAL', 'Uploaded bytes exceed declared file size.');
      }
    });
    req.on('aborted', () => {
      failed = true;
      ws.destroy();
    });
    req.on('error', () => {
      failChunk(400, 'STREAM_ERROR', 'Upload chunk stream interrupted.');
    });
    ws.on('error', (err) => {
      const isNoSpace = (err as NodeJS.ErrnoException)?.code === 'ENOSPC';
      failChunk(
        isNoSpace ? 507 : 500,
        isNoSpace ? 'INSUFFICIENT_STORAGE' : 'DISK_WRITE_ERROR',
        isNoSpace ? 'Device storage is full.' : 'Failed to write upload chunk to local storage.'
      );
    });
    ws.on('finish', () => {
      finished = true;
    });
    // Wait for 'close' so the file descriptor is fully released on Windows before /complete renames the file
    ws.on('close', () => {
      if (failed || !finished) return;
      const nextReceived = Math.max(currentReceived, offset + written);
      db.prepare(`UPDATE upload_sessions SET received_bytes = ?, updated_at = ? WHERE id = ?`).run(
        nextReceived,
        nowIso(),
        req.params.sessionId
      );
      if (!res.headersSent) {
        res.json({
          sessionId: req.params.sessionId,
          receivedBytes: nextReceived,
          totalBytes,
          complete: nextReceived === totalBytes,
        });
      }
    });

    req.pipe(ws);
  });

  router.post('/files/upload/:sessionId/complete', async (req: Request, res: Response) => {
    const session = db
      .prepare(`SELECT * FROM upload_sessions WHERE id = ? AND status = 'active'`)
      .get(req.params.sessionId) as Record<string, unknown> | undefined;
    if (!session) {
      res.status(404).json({ error: 'SESSION_NOT_FOUND', message: 'Upload session not found or already closed.' });
      return;
    }

    const totalBytes = Number(session.total_bytes || 0);
    const receivedBytes = Number(session.received_bytes || 0);
    let stagedPath: string;
    try {
      stagedPath = resolveSafeManagedPath(uploadStagingDir, String(session.staging_path));
    } catch {
      res.status(403).json({ error: 'PERMISSION_DENIED', message: 'Invalid upload staging path.' });
      return;
    }

    const cleanupSession = () => {
      try {
        if (fs.existsSync(stagedPath)) fs.unlinkSync(stagedPath);
      } catch {
        // ignore
      }
      db.prepare(`DELETE FROM upload_sessions WHERE id = ?`).run(req.params.sessionId);
    };

    if (receivedBytes !== totalBytes || !fs.existsSync(stagedPath)) {
      res.status(409).json({
        error: 'INCOMPLETE_UPLOAD',
        message: `Upload is incomplete (${receivedBytes} of ${totalBytes} bytes received).`,
        receivedBytes,
        totalBytes,
      });
      return;
    }

    const ownerType = String(session.owner_type);
    const ownerId = String(session.owner_id);
    const category = String(session.category);
    const baseFolderId = session.folder_id ? String(session.folder_id) : null;
    const rel = String(session.relative_path || '').replace(/\\/g, '/');
    const relParts = rel.split('/').filter(Boolean);
    const folderChain = relParts.length > 1 ? relParts.slice(0, -1) : [];
    const { folderId: targetFolderId } = ensureRelativeFolderChain(
      db,
      ownerType,
      ownerId,
      category,
      baseFolderId,
      folderChain
    );

    let displayName = sanitizeSingleSegmentName(String(session.display_name || 'file')) || 'file';
    const conflictPolicy = String(req.body?.conflictPolicy || session.conflict_policy || 'keep_both');
    const existingDup = db
      .prepare(
        `SELECT id FROM managed_files WHERE owner_type = ? AND owner_id = ? AND category = ? AND COALESCE(folder_id, '') = ? AND LOWER(display_name) = LOWER(?) AND deleted_at IS NULL`
      )
      .get(ownerType, ownerId, category, targetFolderId || '', displayName) as { id: string } | undefined;

    if (existingDup) {
      if (conflictPolicy === 'skip') {
        cleanupSession();
        res.status(200).json({ skipped: true, displayName });
        return;
      } else if (conflictPolicy === 'replace') {
        db.prepare('UPDATE managed_files SET deleted_at = ?, updated_at = ? WHERE id = ?').run(
          nowIso(),
          nowIso(),
          existingDup.id
        );
      } else if (conflictPolicy === 'rename' && typeof req.body?.newName === 'string' && req.body.newName.trim()) {
        displayName = sanitizeSingleSegmentName(req.body.newName.trim()) || displayName;
      } else {
        displayName = generateKeepBothName(displayName, 'file', (cand) =>
          Boolean(
            db
              .prepare(
                `SELECT id FROM managed_files WHERE owner_type = ? AND owner_id = ? AND category = ? AND COALESCE(folder_id, '') = ? AND LOWER(display_name) = LOWER(?) AND deleted_at IS NULL`
              )
              .get(ownerType, ownerId, category, targetFolderId || '', cand)
          )
        );
      }
    }

    const bucket = ownerType.includes('project')
      ? 'projects'
      : ownerType.includes('note')
      ? 'notes-attachments'
      : 'academic';
    const id = newId();
    const safeExt = path.extname(displayName).replace(/[^a-zA-Z0-9.]/g, '').slice(0, 12);
    const storageKey = path.posix.join(bucket, `${id}${safeExt}`);
    const destPath = resolveSafeManagedPath(store.paths.filesDir, storageKey);

    try {
      const { sha256: checksum, sizeBytes } = await finalizeStagedFileToManaged(stagedPath, destPath);
      db.prepare(`DELETE FROM upload_sessions WHERE id = ?`).run(req.params.sessionId);

      const ts = nowIso();
      const matCatRow = db
        .prepare(
          'SELECT id FROM study_material_categories WHERE owner_type = ? AND owner_id = ? AND LOWER(name) = LOWER(?) AND deleted_at IS NULL LIMIT 1'
        )
        .get(ownerType, ownerId, category) as { id: string } | undefined;

      db.prepare(
        `INSERT INTO managed_files (id, owner_type, owner_id, category, material_category_id, folder_id, display_name, mime_type, size_bytes, storage_key, checksum, favorite, tags_json, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, '[]', ?, ?, NULL)`
      ).run(
        id,
        ownerType,
        ownerId,
        category,
        matCatRow?.id || null,
        targetFolderId,
        displayName,
        String(session.mime_type || 'application/octet-stream'),
        sizeBytes,
        storageKey,
        checksum,
        ts,
        ts
      );

      res.status(201).json({
        id,
        ownerType,
        ownerId,
        category,
        folderId: targetFolderId,
        displayName,
        mimeType: String(session.mime_type || 'application/octet-stream'),
        sizeBytes,
        storageKey,
        checksum,
        favorite: false,
        tags: [],
        createdAt: ts,
        updatedAt: ts,
      });
    } catch (err) {
      cleanupSession();
      res.status(500).json({
        error: 'UPLOAD_FINALIZE_FAILED',
        message: err instanceof Error ? err.message : 'Unable to finalize uploaded file.',
      });
    }
  });

  router.delete('/files/upload/:sessionId', (req: Request, res: Response) => {
    const session = db
      .prepare(`SELECT staging_path FROM upload_sessions WHERE id = ?`)
      .get(req.params.sessionId) as { staging_path?: string } | undefined;
    if (session?.staging_path) {
      try {
        const stagedPath = resolveSafeManagedPath(uploadStagingDir, session.staging_path);
        if (fs.existsSync(stagedPath)) fs.unlinkSync(stagedPath);
      } catch {
        // ignore
      }
    }
    db.prepare(`DELETE FROM upload_sessions WHERE id = ?`).run(req.params.sessionId);
    res.json({ aborted: true });
  });

  router.post('/files/upload', upload.array('files', 100), async (req: Request, res: Response) => {
    const uploaded = (req.files as Express.Multer.File[]) || [];
    const {
      ownerType,
      ownerId,
      category,
      folderId,
      relativePaths: relativePathsRaw,
      conflictPolicy = 'keep_both',
      resolutions: resolutionsRaw,
    } = req.body as Record<string, string>;

    const cleanupStaged = () => {
      for (const f of uploaded) {
        try {
          if (fs.existsSync(f.path)) fs.unlinkSync(f.path);
        } catch {
          // ignore
        }
      }
    };

    if (!ownerType || !ownerId || !category || uploaded.length === 0) {
      cleanupStaged();
      res.status(400).json({ error: 'VALIDATION', message: 'Owner context and at least one file required' });
      return;
    }

    if (isVaultRestrictedOwner(ownerType)) {
      cleanupStaged();
      res.status(403).json({ error: 'VAULT_ISOLATED', message: 'Use Safe Notes Vault endpoints for encrypted attachments.' });
      return;
    }

    const totalBatchBytes = uploaded.reduce((acc, f) => acc + Number(f.size || 0), 0);
    const { freeBytes } = getAvailableStorageBytes(store.paths.filesDir);
    if (freeBytes > 0 && freeBytes < totalBatchBytes + MIN_FREE_STORAGE_BUFFER_BYTES) {
      cleanupStaged();
      res.status(507).json({
        error: 'INSUFFICIENT_STORAGE',
        message: 'Not enough available storage to complete this file upload.',
        freeBytes,
      });
      return;
    }

    const relativePaths = parseJsonSafe<string[]>(relativePathsRaw, []);
    const resolutions = parseJsonSafe<ConflictResolutionMap>(resolutionsRaw, {});
    const bucket = ownerType.includes('project') ? 'projects' : ownerType.includes('note') ? 'notes-attachments' : 'academic';
    const createdFiles: unknown[] = [];
    const skippedFiles: string[] = [];
    const baseFolderId = folderId || null;

    // First pre-check unresolved conflicts if conflictPolicy === 'ask'
    if (conflictPolicy === 'ask') {
      const pendingConflicts = [];
      for (let idx = 0; idx < uploaded.length; idx += 1) {
        const file = uploaded[idx];
        const rel = typeof relativePaths[idx] === 'string' ? relativePaths[idx].replace(/\\/g, '/') : '';
        const relParts = rel.split('/').filter(Boolean);
        // Only direct-to-existing-folder check here; nested subfolders that don't exist yet won't collide
        let checkFolderId = baseFolderId;
        let folderExists = true;
        if (relParts.length > 1) {
          for (const seg of relParts.slice(0, -1)) {
            const existingF = db
              .prepare(
                `SELECT id FROM managed_folders
                 WHERE owner_type = ? AND owner_id = ? AND category = ? AND COALESCE(parent_id, '') = ? AND LOWER(name) = LOWER(?) AND deleted_at IS NULL`
              )
              .get(ownerType, ownerId, category, checkFolderId || '', sanitizeSingleSegmentName(seg)) as { id: string } | undefined;
            if (!existingF) {
              folderExists = false;
              break;
            }
            checkFolderId = existingF.id;
          }
        }
        if (folderExists) {
          const clientKey = `upload:${idx}`;
          if (!resolutions[clientKey]) {
            const c = detectTargetConflicts(
              db,
              { ownerType, ownerId, category, folderId: checkFolderId },
              [
                {
                  clientKey,
                  kind: 'file',
                  name: path.basename(file.originalname),
                  sizeBytes: file.size,
                },
              ]
            );
            pendingConflicts.push(...c);
          }
        }
      }
      if (pendingConflicts.length > 0) {
        cleanupStaged();
        res.status(409).json({
          error: 'NAME_CONFLICT',
          message: `${pendingConflicts.length} file${pendingConflicts.length === 1 ? '' : 's'} already exist in the destination folder.`,
          conflicts: pendingConflicts,
        });
        return;
      }
    }

    for (let idx = 0; idx < uploaded.length; idx += 1) {
      const file = uploaded[idx];
      const clientKey = `upload:${idx}`;
      const rel = typeof relativePaths[idx] === 'string' ? relativePaths[idx].replace(/\\/g, '/') : '';
      const relParts = rel.split('/').filter(Boolean);
      const folderChain = relParts.length > 1 ? relParts.slice(0, -1) : [];
      const { folderId: targetFolderId } = ensureRelativeFolderChain(
        db,
        ownerType,
        ownerId,
        category,
        baseFolderId,
        folderChain
      );

      let displayName = sanitizeSingleSegmentName(path.basename(file.originalname)) || `file-${idx + 1}`;
      const existingDup = db
        .prepare(
          `SELECT id FROM managed_files WHERE owner_type = ? AND owner_id = ? AND category = ? AND COALESCE(folder_id, '') = ? AND LOWER(display_name) = LOWER(?) AND deleted_at IS NULL`
        )
        .get(ownerType, ownerId, category, targetFolderId || '', displayName) as { id: string } | undefined;

      const specificRes = resolutions[clientKey];
      const action =
        specificRes && typeof specificRes === 'object'
          ? specificRes.action
          : typeof specificRes === 'string'
          ? specificRes
          : conflictPolicy;
      const customRename = specificRes && typeof specificRes === 'object' ? specificRes.newName : undefined;

      if (existingDup) {
        if (action === 'skip') {
          try {
            if (fs.existsSync(file.path)) fs.unlinkSync(file.path);
          } catch {
            // ignore
          }
          skippedFiles.push(displayName);
          continue;
        } else if (action === 'replace') {
          // Recoverable Replace: soft-delete existing version into Recycle Bin
          db.prepare('UPDATE managed_files SET deleted_at = ?, updated_at = ? WHERE id = ?').run(
            nowIso(),
            nowIso(),
            existingDup.id
          );
        } else if (action === 'rename' && customRename?.trim()) {
          displayName = sanitizeSingleSegmentName(customRename.trim()) || displayName;
        } else {
          // keep_both default Windows-style numbering Name (1).ext
          displayName = generateKeepBothName(displayName, 'file', (cand) =>
            Boolean(
              db
                .prepare(
                  `SELECT id FROM managed_files WHERE owner_type = ? AND owner_id = ? AND category = ? AND COALESCE(folder_id, '') = ? AND LOWER(display_name) = LOWER(?) AND deleted_at IS NULL`
                )
                .get(ownerType, ownerId, category, targetFolderId || '', cand)
            )
          );
        }
      }

      const id = newId();
      const safeExt = path.extname(file.originalname).replace(/[^a-zA-Z0-9.]/g, '').slice(0, 12);
      const storageKey = path.posix.join(bucket, `${id}${safeExt}`);
      const destPath = resolveSafeManagedPath(store.paths.filesDir, storageKey);
      const { sha256: checksum, sizeBytes } = await finalizeStagedFileToManaged(file.path, destPath);

      const ts = nowIso();
      const matCatRow = db
        .prepare(
          'SELECT id FROM study_material_categories WHERE owner_type = ? AND owner_id = ? AND LOWER(name) = LOWER(?) AND deleted_at IS NULL LIMIT 1'
        )
        .get(ownerType, ownerId, category) as { id: string } | undefined;
      db.prepare(
        `INSERT INTO managed_files (id, owner_type, owner_id, category, material_category_id, folder_id, display_name, mime_type, size_bytes, storage_key, checksum, favorite, tags_json, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, '[]', ?, ?, NULL)`
      ).run(
        id,
        ownerType,
        ownerId,
        category,
        matCatRow?.id || null,
        targetFolderId,
        displayName,
        file.mimetype || 'application/octet-stream',
        sizeBytes,
        storageKey,
        checksum,
        ts,
        ts
      );
      createdFiles.push({
        id,
        ownerType,
        ownerId,
        category,
        folderId: targetFolderId,
        displayName,
        mimeType: file.mimetype || 'application/octet-stream',
        sizeBytes,
        storageKey,
        checksum,
        favorite: false,
        tags: [],
        createdAt: ts,
        updatedAt: ts,
      });
    }

    if (createdFiles.length === 0 && skippedFiles.length > 0) {
      res.status(200).json([]);
      return;
    }
    res.status(201).json(createdFiles);
  });

  const inferMimeFromFilename = (filename: string, storedMime?: string | null): string => {
    const clean = String(storedMime || '').trim();
    if (clean && clean !== 'application/octet-stream') return clean;
    const ext = path.extname(filename).toLowerCase();
    const map: Record<string, string> = {
      '.pdf': 'application/pdf',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.webp': 'image/webp',
      '.gif': 'image/gif',
      '.svg': 'image/svg+xml',
      '.bmp': 'image/bmp',
      '.txt': 'text/plain; charset=utf-8',
      '.md': 'text/markdown; charset=utf-8',
      '.markdown': 'text/markdown; charset=utf-8',
      '.csv': 'text/csv; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
      '.mp4': 'video/mp4',
      '.webm': 'video/webm',
      '.mp3': 'audio/mpeg',
      '.wav': 'audio/wav',
      '.ogg': 'audio/ogg',
      '.m4a': 'audio/mp4',
      '.zip': 'application/zip',
      '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      '.doc': 'application/msword',
      '.odt': 'application/vnd.oasis.opendocument.text',
      '.rtf': 'application/rtf',
      '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      '.pptm': 'application/vnd.ms-powerpoint.presentation.macroenabled.12',
      '.ppsx': 'application/vnd.openxmlformats-officedocument.presentationml.slideshow',
      '.potx': 'application/vnd.openxmlformats-officedocument.presentationml.template',
      '.ppt': 'application/vnd.ms-powerpoint',
      '.pps': 'application/vnd.ms-powerpoint',
      '.pot': 'application/vnd.ms-powerpoint',
      '.odp': 'application/vnd.oasis.opendocument.presentation',
      '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      '.xlsm': 'application/vnd.ms-excel.sheet.macroenabled.12',
      '.xls': 'application/vnd.ms-excel',
      '.ods': 'application/vnd.oasis.opendocument.spreadsheet',
    };
    return map[ext] || 'application/octet-stream';
  };

  const resolveAuthorizedManagedFile = (fileId: string, res: Response) => {
    if (!fileId || isVaultEntityId(db, fileId) || /^(safe_?note|safe_?folder|safe_?shared|snote-|sfolder-|vault)/i.test(fileId)) {
      res.status(403).json({
        error: 'VAULT_ISOLATION',
        message: 'Safe Notes vault files cannot be accessed via standard file endpoints.',
      });
      return null;
    }
    const row = db.prepare('SELECT * FROM managed_files WHERE id = ? AND deleted_at IS NULL').get(fileId) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'FILE_NOT_FOUND', message: 'File not found.' });
      return null;
    }
    if (isVaultRestrictedOwner(String(row.owner_type || ''))) {
      res.status(403).json({
        error: 'VAULT_ISOLATION',
        message: 'Safe Notes vault files cannot be accessed via standard file endpoints.',
      });
      return null;
    }
    let fullPath: string;
    try {
      fullPath = resolveSafeManagedPath(store.paths.filesDir, String(row.storage_key));
    } catch {
      res.status(403).json({ error: 'PERMISSION_DENIED', message: 'Invalid managed file path.' });
      return null;
    }
    if (!fs.existsSync(fullPath)) {
      res.status(404).json({ error: 'FILE_NOT_FOUND', message: 'Underlying local file is missing or unavailable.' });
      return null;
    }
    try {
      fs.accessSync(fullPath, fs.constants.R_OK);
      const stat = fs.statSync(fullPath);
      if (!stat.isFile()) {
        res.status(404).json({ error: 'FILE_NOT_FOUND', message: 'Underlying managed path is not a readable file.' });
        return null;
      }
      return { row, fullPath, stat };
    } catch {
      res.status(500).json({ error: 'FILE_READ_ERROR', message: 'Unable to read underlying local file.' });
      return null;
    }
  };

  const serveManagedFileContent = (req: Request, res: Response, isHead: boolean) => {
    const resolved = resolveAuthorizedManagedFile(req.params.id, res);
    if (!resolved) return;
    const { row, fullPath, stat } = resolved;
    const fileSize = stat.size;
    const safeFilename = String(row.display_name || 'file').replace(/["\r\n]/g, '');
    const contentType = inferMimeFromFilename(safeFilename, row.mime_type as string | undefined);
    const download = req.query.download === '1';

    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Disposition',
      `${download ? 'attachment' : 'inline'}; filename="${encodeURIComponent(safeFilename)}"`
    );

    if (isHead) {
      res.setHeader('Content-Length', String(fileSize));
      res.status(200).end();
      return;
    }

    const rangeHeader = req.headers.range;
    if (rangeHeader && typeof rangeHeader === 'string' && rangeHeader.startsWith('bytes=')) {
      if (fileSize === 0) {
        res.status(416).setHeader('Content-Range', 'bytes */0');
        res.end();
        return;
      }
      const spec = rangeHeader.slice(6).split(',')[0].trim();
      const dashIdx = spec.indexOf('-');
      if (dashIdx < 0) {
        res.status(416).setHeader('Content-Range', `bytes */${fileSize}`);
        res.end();
        return;
      }
      const startStr = spec.slice(0, dashIdx).trim();
      const endStr = spec.slice(dashIdx + 1).trim();
      let start: number;
      let end: number;
      if (startStr === '' && endStr !== '') {
        const suffixLen = Number.parseInt(endStr, 10);
        if (!Number.isFinite(suffixLen) || suffixLen <= 0) {
          res.status(416).setHeader('Content-Range', `bytes */${fileSize}`);
          res.end();
          return;
        }
        start = Math.max(0, fileSize - suffixLen);
        end = fileSize - 1;
      } else {
        start = Number.parseInt(startStr, 10);
        end = endStr ? Math.min(fileSize - 1, Number.parseInt(endStr, 10)) : fileSize - 1;
      }

      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= fileSize || end < start) {
        res.status(416).setHeader('Content-Range', `bytes */${fileSize}`);
        res.end();
        return;
      }

      const chunkSize = end - start + 1;
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
      res.setHeader('Content-Length', String(chunkSize));
      const stream = fs.createReadStream(fullPath, { start, end });
      stream.on('error', () => {
        if (!res.headersSent) {
          res.status(500).json({ error: 'FILE_READ_ERROR', message: 'Failed while reading file stream.' });
        } else {
          res.destroy();
        }
      });
      stream.pipe(res);
      return;
    }

    res.setHeader('Content-Length', String(fileSize));
    const stream = fs.createReadStream(fullPath);
    stream.on('error', () => {
      if (!res.headersSent) {
        res.status(500).json({ error: 'FILE_READ_ERROR', message: 'Failed while reading file stream.' });
      } else {
        res.destroy();
      }
    });
    stream.pipe(res);
  };

  router.head('/files/:id/content', (req: Request, res: Response) => {
    serveManagedFileContent(req, res, true);
  });

  router.get('/files/:id/content', (req: Request, res: Response) => {
    serveManagedFileContent(req, res, false);
  });

  router.get('/files/:id/meta', (req: Request, res: Response) => {
    const resolved = resolveAuthorizedManagedFile(req.params.id, res);
    if (!resolved) return;
    const { row, fullPath, stat } = resolved;
    const displayName = String(row.display_name || 'file');
    const inferredMime = inferMimeFromFilename(displayName, row.mime_type as string | undefined);
    const sniffed = sniffFileSignatureAndKind(fullPath, displayName, inferredMime);
    const executableBinarySig = /^(Windows PE Executable|Linux ELF Binary|Mach-O)/i.test(sniffed.detectedSignature || '');
    const allowExternalOpen = !executableBinarySig && !isDangerousExternalOpenFile(displayName, sniffed.detectedMimeType || inferredMime);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      id: String(row.id),
      displayName,
      mimeType: inferredMime,
      sizeBytes: stat.size,
      ownerType: String(row.owner_type || ''),
      ownerId: String(row.owner_id || ''),
      category: String(row.category || ''),
      updatedAt: String(row.updated_at || ''),
      existsOnDisk: true,
      detectedReaderKind: sniffed.detectedReaderKind,
      detectedMimeType: sniffed.detectedMimeType,
      detectedSignature: sniffed.detectedSignature,
      allowExternalOpen,
    });
  });

  router.get('/files/:id/archive-entries', (req: Request, res: Response) => {
    const resolved = resolveAuthorizedManagedFile(req.params.id, res);
    if (!resolved) return;
    try {
      const listing = listZipEntriesFromFile(resolved.fullPath);
      res.setHeader('Cache-Control', 'no-store');
      res.json(listing);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to inspect archive contents.';
      res.status(422).json({
        error: msg.startsWith('UNSUPPORTED_ARCHIVE') ? 'UNSUPPORTED_ARCHIVE' : 'INVALID_ARCHIVE',
        message: msg.replace(/^(INVALID_ARCHIVE|UNSUPPORTED_ARCHIVE):\s*/, ''),
      });
    }
  });

  // =========================================================================
  // UNIVERSAL OFFLINE DOCUMENT READER ENDPOINTS (STREAMING / BOUNDED RAM)
  // =========================================================================

  const handleReaderError = (res: Response, err: unknown) => {
    if (err instanceof DocumentReaderError) {
      res.status(err.status).json({ error: err.code, message: err.message });
      return;
    }
    if (err instanceof ZipReaderError) {
      if (err.code === 'ENCRYPTED_ARCHIVE') {
        res.status(422).json({ error: 'ENCRYPTED_DOCUMENT', message: err.message });
        return;
      }
      if (err.code === 'UNSUPPORTED_ARCHIVE') {
        res.status(422).json({ error: 'UNSUPPORTED_FORMAT', message: err.message });
        return;
      }
      if (err.code === 'ARCHIVE_TOO_LARGE') {
        res.status(413).json({ error: 'DOCUMENT_TOO_LARGE', message: err.message });
        return;
      }
      res.status(422).json({ error: 'INVALID_DOCUMENT', message: err.message });
      return;
    }
    const msg = err instanceof Error ? err.message : 'Unable to read document.';
    res.status(422).json({ error: 'READER_ERROR', message: msg });
  };

  router.get('/files/:id/text-chunk', (req: Request, res: Response) => {
    const resolved = resolveAuthorizedManagedFile(req.params.id, res);
    if (!resolved) return;
    try {
      const payload = readTextChunk(String(resolved.row.id), resolved.fullPath, {
        offset: req.query.offset !== undefined ? Number(req.query.offset) : 0,
        length: req.query.length !== undefined ? Number(req.query.length) : 256 * 1024,
        encoding: typeof req.query.encoding === 'string' ? req.query.encoding : undefined,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json(payload);
    } catch (err) {
      handleReaderError(res, err);
    }
  });

  router.get('/files/:id/text-search', async (req: Request, res: Response) => {
    const resolved = resolveAuthorizedManagedFile(req.params.id, res);
    if (!resolved) return;
    const query = typeof req.query.q === 'string' ? req.query.q : '';
    const maxMatches = Math.max(1, Math.min(300, Number(req.query.maxMatches) || 150));
    try {
      const payload = await searchTextFileStreaming(String(resolved.row.id), resolved.fullPath, query, maxMatches);
      res.setHeader('Cache-Control', 'no-store');
      res.json(payload);
    } catch (err) {
      handleReaderError(res, err);
    }
  });

  router.get('/files/:id/reader/word', (req: Request, res: Response) => {
    const resolved = resolveAuthorizedManagedFile(req.params.id, res);
    if (!resolved) return;
    try {
      const payload = parseWordDocument(
        String(resolved.row.id),
        resolved.fullPath,
        String(resolved.row.display_name || 'document')
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json(payload);
    } catch (err) {
      handleReaderError(res, err);
    }
  });

  router.get('/files/:id/reader/spreadsheet/meta', async (req: Request, res: Response) => {
    const resolved = resolveAuthorizedManagedFile(req.params.id, res);
    if (!resolved) return;
    try {
      const payload = await getSpreadsheetMeta(
        String(resolved.row.id),
        resolved.fullPath,
        String(resolved.row.display_name || 'spreadsheet')
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json(payload);
    } catch (err) {
      handleReaderError(res, err);
    }
  });

  router.get('/files/:id/reader/spreadsheet/rows', async (req: Request, res: Response) => {
    const resolved = resolveAuthorizedManagedFile(req.params.id, res);
    if (!resolved) return;
    try {
      const payload = await getSpreadsheetRows(
        String(resolved.row.id),
        resolved.fullPath,
        String(resolved.row.display_name || 'spreadsheet'),
        {
          sheet: typeof req.query.sheet === 'string' ? req.query.sheet : undefined,
          startRow: req.query.startRow !== undefined ? Number(req.query.startRow) : 0,
          rowCount: req.query.rowCount !== undefined ? Number(req.query.rowCount) : 100,
          startCol: req.query.startCol !== undefined ? Number(req.query.startCol) : 0,
          colCount: req.query.colCount !== undefined ? Number(req.query.colCount) : 40,
        }
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json(payload);
    } catch (err) {
      handleReaderError(res, err);
    }
  });

  router.get('/files/:id/reader/spreadsheet/search', async (req: Request, res: Response) => {
    const resolved = resolveAuthorizedManagedFile(req.params.id, res);
    if (!resolved) return;
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const sheet = typeof req.query.sheet === 'string' ? req.query.sheet : undefined;
    try {
      const payload = await searchSpreadsheet(
        String(resolved.row.id),
        resolved.fullPath,
        String(resolved.row.display_name || 'spreadsheet'),
        q,
        sheet
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json(payload);
    } catch (err) {
      handleReaderError(res, err);
    }
  });

  router.get('/reader/presentation/capabilities', async (req: Request, res: Response) => {
    try {
      const payload = await getPresentationCapabilities(
        store.paths.previewCacheDir,
        req.query.refresh === '1'
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json(payload);
    } catch (err) {
      handleReaderError(res, err);
    }
  });

  router.delete('/reader/preview-cache', (_req: Request, res: Response) => {
    try {
      const deleted = clearPreviewCache(store.paths.previewCacheDir);
      const cache = getPreviewCacheStats(store.paths.previewCacheDir);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, ...deleted, cache });
    } catch (err) {
      handleReaderError(res, err);
    }
  });

  router.get('/files/:id/reader/slides/meta', async (req: Request, res: Response) => {
    const resolved = resolveAuthorizedManagedFile(req.params.id, res);
    if (!resolved) return;
    try {
      const lo = await detectLibreOfficeExecutable(false);
      const payload = getSlidesMeta(
        String(resolved.row.id),
        resolved.fullPath,
        String(resolved.row.display_name || 'presentation'),
        lo.available
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json(payload);
    } catch (err) {
      handleReaderError(res, err);
    }
  });

  router.get('/files/:id/reader/slides/search', (req: Request, res: Response) => {
    const resolved = resolveAuthorizedManagedFile(req.params.id, res);
    if (!resolved) return;
    const q = String(req.query.q || '').trim();
    try {
      const payload = searchPresentationSlides(
        String(resolved.row.id),
        resolved.fullPath,
        String(resolved.row.display_name || 'presentation'),
        q
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json(payload);
    } catch (err) {
      handleReaderError(res, err);
    }
  });

  const servePresentationRenderedPdf = async (req: Request, res: Response, isHead: boolean) => {
    const resolved = resolveAuthorizedManagedFile(req.params.id, res);
    if (!resolved) return;
    try {
      const result = await renderPresentationToCachedPdf({
        fileId: String(resolved.row.id),
        sourceFilePath: resolved.fullPath,
        displayName: String(resolved.row.display_name || 'presentation'),
        cacheDir: store.paths.previewCacheDir,
      });
      if (!result.ok) {
        const fail = result as {
          ok: false;
          code: string;
          message: string;
          details?: string;
        };
        res.setHeader('Cache-Control', 'no-store');
        res.status(422).json({
          error: fail.code,
          message: fail.message,
          details: fail.details,
        });
        return;
      }

      const fileSize = result.sizeBytes;
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Procurator-Preview-Engine', result.engine);
      res.setHeader('X-Procurator-Cache-Hit', result.cacheHit ? '1' : '0');

      if (isHead) {
        res.setHeader('Content-Length', String(fileSize));
        res.status(200).end();
        return;
      }

      const rangeHeader = req.headers.range;
      if (rangeHeader && typeof rangeHeader === 'string' && rangeHeader.startsWith('bytes=')) {
        if (fileSize === 0) {
          res.status(416).setHeader('Content-Range', 'bytes */0');
          res.end();
          return;
        }
        const spec = rangeHeader.slice(6).split(',')[0].trim();
        const dashIdx = spec.indexOf('-');
        if (dashIdx < 0) {
          res.status(416).setHeader('Content-Range', `bytes */${fileSize}`);
          res.end();
          return;
        }
        const startStr = spec.slice(0, dashIdx).trim();
        const endStr = spec.slice(dashIdx + 1).trim();
        let start: number;
        let end: number;
        if (startStr === '' && endStr !== '') {
          const suffixLen = Number.parseInt(endStr, 10);
          if (!Number.isFinite(suffixLen) || suffixLen <= 0) {
            res.status(416).setHeader('Content-Range', `bytes */${fileSize}`);
            res.end();
            return;
          }
          start = Math.max(0, fileSize - suffixLen);
          end = fileSize - 1;
        } else {
          start = Number.parseInt(startStr, 10);
          end = endStr ? Math.min(fileSize - 1, Number.parseInt(endStr, 10)) : fileSize - 1;
        }

        if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= fileSize || end < start) {
          res.status(416).setHeader('Content-Range', `bytes */${fileSize}`);
          res.end();
          return;
        }

        const chunkSize = end - start + 1;
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
        res.setHeader('Content-Length', String(chunkSize));
        const stream = fs.createReadStream(result.pdfPath, { start, end });
        stream.on('error', () => {
          if (!res.headersSent) {
            res.status(500).json({ error: 'FILE_READ_ERROR', message: 'Failed while reading cached PDF stream.' });
          } else {
            res.destroy();
          }
        });
        stream.pipe(res);
        return;
      }

      res.setHeader('Content-Length', String(fileSize));
      const stream = fs.createReadStream(result.pdfPath);
      stream.on('error', () => {
        if (!res.headersSent) {
          res.status(500).json({ error: 'FILE_READ_ERROR', message: 'Failed while reading cached PDF stream.' });
        } else {
          res.destroy();
        }
      });
      stream.pipe(res);
    } catch (err) {
      handleReaderError(res, err);
    }
  };

  router.head('/files/:id/reader/slides/pdf', (req: Request, res: Response) => {
    void servePresentationRenderedPdf(req, res, true);
  });

  router.get('/files/:id/reader/slides/pdf', (req: Request, res: Response) => {
    void servePresentationRenderedPdf(req, res, false);
  });

  router.get('/files/:id/reader/slides/:index', (req: Request, res: Response) => {
    const resolved = resolveAuthorizedManagedFile(req.params.id, res);
    if (!resolved) return;
    const idx = Math.floor(Number(req.params.index));
    if (!Number.isFinite(idx) || idx < 0) {
      res.status(400).json({ error: 'VALIDATION', message: 'Valid slide index is required.' });
      return;
    }
    try {
      const payload = getSlideByIndex(
        String(resolved.row.id),
        resolved.fullPath,
        String(resolved.row.display_name || 'presentation'),
        idx
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json(payload);
    } catch (err) {
      handleReaderError(res, err);
    }
  });

  router.get('/files/:id/reader/html', (req: Request, res: Response) => {
    const resolved = resolveAuthorizedManagedFile(req.params.id, res);
    if (!resolved) return;
    try {
      const payload = buildSandboxedHtmlDocument(
        db,
        {
          id: String(resolved.row.id),
          display_name: String(resolved.row.display_name || 'page.html'),
          owner_type: String(resolved.row.owner_type || ''),
          owner_id: String(resolved.row.owner_id || ''),
          category: String(resolved.row.category || ''),
          folder_id: resolved.row.folder_id ? String(resolved.row.folder_id) : null,
        },
        resolved.fullPath,
        store.paths.filesDir
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json(payload);
    } catch (err) {
      handleReaderError(res, err);
    }
  });

  router.get('/files/:id/bloc-detect', (req: Request, res: Response) => {
    const resolved = resolveAuthorizedManagedFile(req.params.id, res);
    if (!resolved) return;
    const result = detectBlocInManagedHtmlFile(db, store.paths, req.params.id);
    if (!result.ok) {
      const fail = result as { ok: false; status: number; error: string; message: string };
      res.status(fail.status).json({ error: fail.error, message: fail.message });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json(result);
  });

  router.post('/files/:id/import-to-bloc', (req: Request, res: Response) => {
    const resolved = resolveAuthorizedManagedFile(req.params.id, res);
    if (!resolved) return;
    const b = (req.body || {}) as Record<string, unknown>;
    try {
      const rawText = fs.readFileSync(resolved.fullPath, 'utf8');
      const result = commitBlocImport(db, store.paths, {
        rawText,
        filename: String(resolved.row.display_name || 'chart.html'),
        titleOverride: typeof b.titleOverride === 'string' ? b.titleOverride : undefined,
        folderId: typeof b.folderId === 'string' ? b.folderId : null,
        tags: Array.isArray(b.tags) ? b.tags.map(String) : undefined,
        allowRepairInvalidEdges: Boolean(b.allowRepairInvalidEdges),
        parentLink:
          b.parentLink && typeof b.parentLink === 'object'
            ? (b.parentLink as { entityType: LinkableEntityType; entityId: string; relation?: string })
            : null,
      });
      if (!result.ok) {
        const fail = result as { ok: false; status: number; error: string; message: string; parseResult?: unknown };
        res.status(fail.status).json({ error: fail.error, message: fail.message, parseResult: fail.parseResult });
        return;
      }
      searchIndexDirty = true;
      res.status(201).json(result);
    } catch (err) {
      handleReaderError(res, err);
    }
  });

  router.get('/files/:id/reader/svg', (req: Request, res: Response) => {
    const resolved = resolveAuthorizedManagedFile(req.params.id, res);
    if (!resolved) return;
    try {
      const payload = buildSanitizedSvgDocument(
        String(resolved.row.id),
        resolved.fullPath
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json(payload);
    } catch (err) {
      handleReaderError(res, err);
    }
  });

  router.get('/files/:id/reader/epub/meta', (req: Request, res: Response) => {
    const resolved = resolveAuthorizedManagedFile(req.params.id, res);
    if (!resolved) return;
    try {
      const payload = getEpubMeta(
        String(resolved.row.id),
        resolved.fullPath,
        String(resolved.row.display_name || 'book.epub')
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json(payload);
    } catch (err) {
      handleReaderError(res, err);
    }
  });

  router.get('/files/:id/reader/epub/chapter/:index', (req: Request, res: Response) => {
    const resolved = resolveAuthorizedManagedFile(req.params.id, res);
    if (!resolved) return;
    const idx = Math.floor(Number(req.params.index));
    if (!Number.isFinite(idx) || idx < 0) {
      res.status(400).json({ error: 'VALIDATION', message: 'Valid chapter index is required.' });
      return;
    }
    try {
      const payload = getEpubChapter(
        String(resolved.row.id),
        resolved.fullPath,
        String(resolved.row.display_name || 'book.epub'),
        idx
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json(payload);
    } catch (err) {
      handleReaderError(res, err);
    }
  });

  router.get('/files/:id/reader/hex', (req: Request, res: Response) => {
    const resolved = resolveAuthorizedManagedFile(req.params.id, res);
    if (!resolved) return;
    try {
      const payload = readHexChunk(
        String(resolved.row.id),
        resolved.fullPath,
        String(resolved.row.display_name || 'file'),
        inferMimeFromFilename(String(resolved.row.display_name || 'file'), resolved.row.mime_type as string | undefined),
        {
          offset: req.query.offset !== undefined ? Number(req.query.offset) : 0,
          length: req.query.length !== undefined ? Number(req.query.length) : 8192,
        }
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json(payload);
    } catch (err) {
      handleReaderError(res, err);
    }
  });

  router.get('/files/:id/reader/asset/*', (req: Request, res: Response) => {
    const resolved = resolveAuthorizedManagedFile(req.params.id, res);
    if (!resolved) return;
    const wildcard = (req.params as Record<string, string>)['0'] || '';
    try {
      const asset = readDocumentEmbeddedAsset(resolved.fullPath, wildcard);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Type', asset.mimeType);
      res.setHeader('Content-Length', String(asset.buffer.length));
      res.send(asset.buffer);
    } catch (err) {
      handleReaderError(res, err);
    }
  });

  // =========================================================================
  // READING PROGRESS, BOOKMARKS & RECENTLY OPENED DOCUMENTS (STABLE FILE ID)
  // =========================================================================

  const mapReadingProgressRow = (row: Record<string, unknown>) => ({
    fileId: String(row.file_id),
    lastPage: row.last_page !== null && row.last_page !== undefined ? Number(row.last_page) : null,
    totalPages: row.total_pages !== null && row.total_pages !== undefined ? Number(row.total_pages) : null,
    lastSlide: row.last_slide !== null && row.last_slide !== undefined ? Number(row.last_slide) : null,
    totalSlides: row.total_slides !== null && row.total_slides !== undefined ? Number(row.total_slides) : null,
    lastSheet: row.last_sheet ? String(row.last_sheet) : null,
    scrollOffset: Number(row.scroll_offset || 0),
    zoom: Number(row.zoom || 1),
    readingTheme: String(row.reading_theme || 'system'),
    layoutMode: String(row.layout_mode || 'continuous'),
    fontSize: Number(row.font_size || 15),
    presentationViewMode: String(row.presentation_view_mode || 'slide'),
    presentationFitMode: String(row.presentation_fit_mode || 'fit-screen'),
    lastOpenedAt: String(row.last_opened_at || ''),
    updatedAt: String(row.updated_at || ''),
  });

  router.get('/reader/recent', (req: Request, res: Response) => {
    const limit = Math.max(1, Math.min(50, Number(req.query.limit) || 12));
    const rows = db
      .prepare(
        `SELECT p.*, f.display_name, f.mime_type, f.size_bytes, f.owner_type, f.owner_id, f.category, f.folder_id
         FROM file_reading_progress p
         JOIN managed_files f ON f.id = p.file_id
         WHERE f.deleted_at IS NULL
           AND f.owner_type NOT IN ('vault', 'safe_note', 'safe_notes')
         ORDER BY p.last_opened_at DESC
         LIMIT ?`
      )
      .all(limit) as Array<Record<string, unknown>>;

    res.setHeader('Cache-Control', 'no-store');
    res.json(
      rows.map((r) => {
        const displayName = String(r.display_name || 'file');
        const mimeType = inferMimeFromFilename(displayName, r.mime_type as string | undefined);
        return {
          fileId: String(r.file_id),
          displayName,
          mimeType,
          sizeBytes: Number(r.size_bytes || 0),
          ownerType: String(r.owner_type || ''),
          ownerId: String(r.owner_id || ''),
          category: String(r.category || ''),
          folderId: r.folder_id ? String(r.folder_id) : null,
          readerKind: classifyReaderKind(displayName, mimeType),
          progress: mapReadingProgressRow(r),
        };
      })
    );
  });

  router.get('/files/:id/reading-progress', (req: Request, res: Response) => {
    const resolved = resolveAuthorizedManagedFile(req.params.id, res);
    if (!resolved) return;
    const row = db
      .prepare(`SELECT * FROM file_reading_progress WHERE file_id = ?`)
      .get(req.params.id) as Record<string, unknown> | undefined;
    res.setHeader('Cache-Control', 'no-store');
    res.json(row ? mapReadingProgressRow(row) : null);
  });

  router.put('/files/:id/reading-progress', (req: Request, res: Response) => {
    const resolved = resolveAuthorizedManagedFile(req.params.id, res);
    if (!resolved) return;
    const existing = db
      .prepare(`SELECT * FROM file_reading_progress WHERE file_id = ?`)
      .get(req.params.id) as Record<string, unknown> | undefined;
    const body = (req.body || {}) as Record<string, unknown>;
    const ts = nowIso();
    const lastPage =
      body.lastPage !== undefined
        ? body.lastPage === null
          ? null
          : Math.max(1, Math.floor(Number(body.lastPage)))
        : existing?.last_page !== undefined
        ? (existing.last_page as number | null)
        : null;
    const totalPages =
      body.totalPages !== undefined
        ? body.totalPages === null
          ? null
          : Math.max(1, Math.floor(Number(body.totalPages)))
        : existing?.total_pages !== undefined
        ? (existing.total_pages as number | null)
        : null;
    const lastSlide =
      body.lastSlide !== undefined
        ? body.lastSlide === null
          ? null
          : Math.max(0, Math.floor(Number(body.lastSlide)))
        : existing?.last_slide !== undefined
        ? (existing.last_slide as number | null)
        : null;
    const totalSlides =
      body.totalSlides !== undefined
        ? body.totalSlides === null
          ? null
          : Math.max(1, Math.floor(Number(body.totalSlides)))
        : existing?.total_slides !== undefined
        ? (existing.total_slides as number | null)
        : null;
    const lastSheet =
      body.lastSheet !== undefined
        ? body.lastSheet === null
          ? null
          : String(body.lastSheet).slice(0, 120)
        : existing?.last_sheet !== undefined
        ? (existing.last_sheet as string | null)
        : null;
    const scrollOffset =
      body.scrollOffset !== undefined && Number.isFinite(Number(body.scrollOffset))
        ? Math.max(0, Number(body.scrollOffset))
        : Number(existing?.scroll_offset || 0);
    const zoom =
      body.zoom !== undefined && Number.isFinite(Number(body.zoom))
        ? Math.max(0.25, Math.min(4, Number(body.zoom)))
        : Number(existing?.zoom || 1);
    const readingTheme =
      body.readingTheme === 'light' ||
      body.readingTheme === 'dark' ||
      body.readingTheme === 'sepia' ||
      body.readingTheme === 'system'
        ? body.readingTheme
        : String(existing?.reading_theme || 'system');
    const layoutMode =
      body.layoutMode === 'single' || body.layoutMode === 'continuous'
        ? body.layoutMode
        : String(existing?.layout_mode || 'continuous');
    const fontSize =
      body.fontSize !== undefined && Number.isFinite(Number(body.fontSize))
        ? Math.max(11, Math.min(28, Math.floor(Number(body.fontSize))))
        : Number(existing?.font_size || 15);
    const presentationViewMode =
      body.presentationViewMode === 'slide' ||
      body.presentationViewMode === 'continuous' ||
      body.presentationViewMode === 'presentation' ||
      body.presentationViewMode === 'thumbnail' ||
      body.presentationViewMode === 'reading'
        ? body.presentationViewMode
        : String(existing?.presentation_view_mode || 'slide');
    const presentationFitMode =
      body.presentationFitMode === 'fit-screen' ||
      body.presentationFitMode === 'fit-width' ||
      body.presentationFitMode === 'fit-height' ||
      body.presentationFitMode === 'actual' ||
      body.presentationFitMode === 'custom'
        ? body.presentationFitMode
        : String(existing?.presentation_fit_mode || 'fit-screen');
    const lastOpenedAt = body.touchOpenedAt === false && existing?.last_opened_at ? String(existing.last_opened_at) : ts;

    db.prepare(
      `INSERT INTO file_reading_progress
         (file_id, last_page, total_pages, last_slide, total_slides, last_sheet, scroll_offset, zoom, reading_theme, layout_mode, font_size, presentation_view_mode, presentation_fit_mode, last_opened_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(file_id) DO UPDATE SET
         last_page = excluded.last_page,
         total_pages = excluded.total_pages,
         last_slide = excluded.last_slide,
         total_slides = excluded.total_slides,
         last_sheet = excluded.last_sheet,
         scroll_offset = excluded.scroll_offset,
         zoom = excluded.zoom,
         reading_theme = excluded.reading_theme,
         layout_mode = excluded.layout_mode,
         font_size = excluded.font_size,
         presentation_view_mode = excluded.presentation_view_mode,
         presentation_fit_mode = excluded.presentation_fit_mode,
         last_opened_at = excluded.last_opened_at,
         updated_at = excluded.updated_at`
    ).run(
      req.params.id,
      lastPage,
      totalPages,
      lastSlide,
      totalSlides,
      lastSheet,
      scrollOffset,
      zoom,
      readingTheme,
      layoutMode,
      fontSize,
      presentationViewMode,
      presentationFitMode,
      lastOpenedAt,
      ts
    );

    const saved = db.prepare(`SELECT * FROM file_reading_progress WHERE file_id = ?`).get(req.params.id) as Record<
      string,
      unknown
    >;
    res.setHeader('Cache-Control', 'no-store');
    res.json(mapReadingProgressRow(saved));
  });

  router.get('/files/:id/bookmarks', (req: Request, res: Response) => {
    const resolved = resolveAuthorizedManagedFile(req.params.id, res);
    if (!resolved) return;
    const rows = db
      .prepare(`SELECT * FROM file_bookmarks WHERE file_id = ? ORDER BY created_at DESC`)
      .all(req.params.id) as Array<Record<string, unknown>>;
    res.setHeader('Cache-Control', 'no-store');
    res.json(
      rows.map((r) => ({
        id: String(r.id),
        fileId: String(r.file_id),
        label: String(r.label),
        pageNumber: r.page_number !== null && r.page_number !== undefined ? Number(r.page_number) : null,
        slideNumber: r.slide_number !== null && r.slide_number !== undefined ? Number(r.slide_number) : null,
        sheetName: r.sheet_name ? String(r.sheet_name) : null,
        rowNumber: r.row_number !== null && r.row_number !== undefined ? Number(r.row_number) : null,
        scrollOffset: r.scroll_offset !== null && r.scroll_offset !== undefined ? Number(r.scroll_offset) : null,
        excerpt: r.excerpt ? String(r.excerpt) : null,
        createdAt: String(r.created_at),
      }))
    );
  });

  router.post('/files/:id/bookmarks', (req: Request, res: Response) => {
    const resolved = resolveAuthorizedManagedFile(req.params.id, res);
    if (!resolved) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const label = String(body.label || '').trim().slice(0, 160);
    if (!label) {
      res.status(400).json({ error: 'VALIDATION', message: 'Bookmark label is required.' });
      return;
    }
    const id = newId();
    const ts = nowIso();
    const pageNumber = body.pageNumber !== undefined && body.pageNumber !== null ? Math.floor(Number(body.pageNumber)) : null;
    const slideNumber = body.slideNumber !== undefined && body.slideNumber !== null ? Math.floor(Number(body.slideNumber)) : null;
    const sheetName = body.sheetName ? String(body.sheetName).slice(0, 120) : null;
    const rowNumber = body.rowNumber !== undefined && body.rowNumber !== null ? Math.floor(Number(body.rowNumber)) : null;
    const scrollOffset = body.scrollOffset !== undefined && body.scrollOffset !== null ? Number(body.scrollOffset) : null;
    const excerpt = body.excerpt ? String(body.excerpt).slice(0, 240) : null;

    db.prepare(
      `INSERT INTO file_bookmarks (id, file_id, label, page_number, slide_number, sheet_name, row_number, scroll_offset, excerpt, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, req.params.id, label, pageNumber, slideNumber, sheetName, rowNumber, scrollOffset, excerpt, ts);

    res.status(201).json({
      id,
      fileId: req.params.id,
      label,
      pageNumber,
      slideNumber,
      sheetName,
      rowNumber,
      scrollOffset,
      excerpt,
      createdAt: ts,
    });
  });

  router.delete('/files/:id/bookmarks/:bookmarkId', (req: Request, res: Response) => {
    const resolved = resolveAuthorizedManagedFile(req.params.id, res);
    if (!resolved) return;
    db.prepare(`DELETE FROM file_bookmarks WHERE id = ? AND file_id = ?`).run(req.params.bookmarkId, req.params.id);
    res.json({ deleted: true });
  });

  router.post('/files/:id/authorize-external-open', (req: Request, res: Response) => {
    const resolved = resolveAuthorizedManagedFile(req.params.id, res);
    if (!resolved) return;
    const { row, fullPath, stat } = resolved;
    const rawName = String(row.display_name || 'file');
    const inferredMime = inferMimeFromFilename(rawName, row.mime_type as string | undefined);
    const sniffed = sniffFileSignatureAndKind(fullPath, rawName, inferredMime);
    const executableBinarySig = /^(Windows PE Executable|Linux ELF Binary|Mach-O)/i.test(sniffed.detectedSignature || '');
    if (executableBinarySig || isDangerousExternalOpenFile(rawName, sniffed.detectedMimeType || inferredMime)) {
      res.status(403).json({
        error: 'DANGEROUS_EXTERNAL_OPEN_BLOCKED',
        message: 'External launch is disabled for executable, installer, shortcut, and script files for safety. Use Save a Copy if you intentionally need a local copy.',
      });
      return;
    }
    const safeBaseName = sanitizeSingleSegmentName(rawName) || 'file';
    const externalOpenRoot = path.join(store.paths.exportStagingDir, 'external-open');
    const sessionDirName = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
    const destDir = path.join(externalOpenRoot, sessionDirName);
    try {
      fs.mkdirSync(destDir, { recursive: true });
      const stagedPath = path.join(destDir, safeBaseName);
      fs.copyFileSync(fullPath, stagedPath);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        fileId: String(row.id),
        displayName: rawName,
        mimeType: inferredMime,
        sizeBytes: stat.size,
        stagedPath,
        stagingRoot: store.paths.exportStagingDir,
      });
    } catch (err) {
      res.status(500).json({
        error: 'EXTERNAL_OPEN_STAGE_FAILED',
        message: err instanceof Error ? err.message : 'Unable to prepare file for external application.',
      });
    }
  });

  router.post('/files/cleanup-external-open', (_req: Request, res: Response) => {
    const externalOpenRoot = path.join(store.paths.exportStagingDir, 'external-open');
    try {
      if (fs.existsSync(externalOpenRoot)) {
        fs.rmSync(externalOpenRoot, { recursive: true, force: true });
      }
      res.json({ ok: true });
    } catch {
      res.json({ ok: false });
    }
  });

  router.post('/files/:id/favorite', (req: Request, res: Response) => {
    const existing = db.prepare('SELECT id, favorite FROM managed_files WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as
      | { id: string; favorite?: number }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'File not found' });
      return;
    }
    const nextFav = req.body?.favorite !== undefined ? (req.body.favorite ? 1 : 0) : existing.favorite ? 0 : 1;
    db.prepare('UPDATE managed_files SET favorite = ?, updated_at = ? WHERE id = ?').run(nextFav, nowIso(), req.params.id);
    res.json({ id: req.params.id, favorite: Boolean(nextFav) });
  });

  router.put('/files/:id', (req: Request, res: Response) => {
    const existing = db.prepare('SELECT * FROM managed_files WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'File not found or already deleted' });
      return;
    }
    const displayName = req.body?.displayName !== undefined ? String(req.body.displayName).trim() : String(existing.display_name);
    if (!displayName) {
      res.status(400).json({ error: 'VALIDATION', message: 'File name cannot be empty' });
      return;
    }
    const folderId = req.body?.folderId !== undefined ? (req.body.folderId || null) : existing.folder_id;
    const dup = db
      .prepare(
        `SELECT id FROM managed_files
         WHERE owner_type = ? AND owner_id = ? AND category = ? AND COALESCE(folder_id, '') = ? AND LOWER(display_name) = LOWER(?) AND deleted_at IS NULL AND id != ?`
      )
      .get(String(existing.owner_type), String(existing.owner_id), String(existing.category), String(folderId || ''), displayName, req.params.id);
    if (dup) {
      res.status(409).json({ error: 'NAME_CONFLICT', message: `A file named "${displayName}" already exists in this folder.` });
      return;
    }
    const nextTags = req.body?.tags !== undefined && Array.isArray(req.body.tags)
      ? JSON.stringify(req.body.tags.map((t: unknown) => String(t).trim()).filter(Boolean))
      : String(existing.tags_json || '[]');
    const nextFavorite = req.body?.favorite !== undefined ? (req.body.favorite ? 1 : 0) : Number(existing.favorite || 0);
    const ts = nowIso();
    db.prepare(
      'UPDATE managed_files SET display_name = ?, folder_id = ?, tags_json = ?, favorite = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL'
    ).run(
      displayName,
      folderId as string | null,
      nextTags,
      nextFavorite,
      ts,
      req.params.id
    );

    let historyId: string | undefined;
    if (displayName !== String(existing.display_name)) {
      historyId = logFileOperationChange({
        module: 'files',
        action: 'rename',
        entityType: 'file',
        entityId: req.params.id,
        summary: `Renamed "${String(existing.display_name)}" to "${displayName}"`,
        reversible: true,
        operationPayload: {
          kind: 'file_rename',
          entityKind: 'file',
          id: req.params.id,
          prevName: String(existing.display_name),
          newName: displayName,
        },
      });
    }
    res.json({ id: req.params.id, displayName, folderId, favorite: Boolean(nextFavorite), tags: parseJsonSafe<string[]>(nextTags, []), updatedAt: ts, historyId });
  });

  router.post('/files/:id/copy', (req: Request, res: Response) => {
    const existing = db.prepare('SELECT * FROM managed_files WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    const destFolderId = req.body?.folderId !== undefined ? req.body.folderId || null : (existing.folder_id as string | null);
    const result = bulkCopyEntries(db, {
      fileIds: [req.params.id],
      folderIds: [],
      targetFolderId: destFolderId,
      conflictPolicy: 'keep_both',
      logChange: logFileOperationChange,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, message: result.message });
      return;
    }
    res.status(201).json(result.copiedFiles[0] || { id: '', displayName: '' });
  });

  router.delete('/files/:id', (req: Request, res: Response) => {
    const permanent = req.query.permanent === '1';
    if (permanent) {
      const result = permanentlyDeleteManagedSelection(db, store.paths.filesDir, {
        fileIds: [req.params.id],
        folderIds: [],
      });
      res.json({ deleted: true, permanent: true, ...result });
      return;
    }
    const result = softDeleteManagedSelection(db, {
      fileIds: [req.params.id],
      folderIds: [],
      logChange,
    });
    res.json({ deleted: true, ...result });
  });

  // --- PROJECTS ---
  const mapProject = (r: Record<string, unknown>) => mapAdaptiveProjectRow(db, r);

  const handleProjectErr = (res: Response, err: unknown) => {
    const e = err as Error & { code?: string; status?: number };
    if (e?.code === 'SENSITIVE_CREDENTIAL_DETECTED') {
      res.status(400).json({ error: 'SENSITIVE_CREDENTIAL_DETECTED', message: e.message });
      return;
    }
    if (e?.message === 'VAULT_ISOLATION') {
      res.status(403).json({ error: 'VAULT_ISOLATION', message: 'Safe Notes vault items cannot be exported in project archives.' });
      return;
    }
    handleServiceError(res, err);
  };

  router.get('/projects', (req: Request, res: Response) => {
    const includeArchived = req.query.includeArchived === 'true';
    const rows = db
      .prepare(
        includeArchived
          ? 'SELECT * FROM projects WHERE deleted_at IS NULL ORDER BY COALESCE(last_activity_at, updated_at, created_at) DESC'
          : 'SELECT * FROM projects WHERE deleted_at IS NULL AND COALESCE(archived, 0) = 0 ORDER BY COALESCE(last_activity_at, updated_at, created_at) DESC'
      )
      .all() as Array<Record<string, unknown>>;
    res.json(rows.map(mapProject));
  });

  router.post('/projects', (req: Request, res: Response) => {
    const b = req.body as Record<string, unknown>;
    if (!String(b.title || '').trim()) {
      res.status(400).json({ error: 'VALIDATION', message: 'Project title is required' });
      return;
    }
    try {
      const id = newId();
      const ts = nowIso();
      const templateId = b.templateId ? String(b.templateId) : undefined;
      const tplInfo = applyProjectTemplateDefaults(db, id, templateId, false);

      const domains = Array.isArray(b.domains)
        ? normalizeDomainIds(b.domains)
        : tplInfo.domains;

      const defaultCatFallback =
        domains.length === 1
          ? domains[0] === 'hardware'
            ? 'Hardware'
            : domains[0] === 'software'
              ? 'Software'
              : 'Simulation'
          : 'Engineering';

      const catRec = resolveActiveCategory(db, 'project', {
        categoryId: b.categoryId ? String(b.categoryId) : null,
        categoryName: b.category ? String(b.category) : defaultCatFallback,
      });

      const tags = Array.isArray(b.tags) ? b.tags.map((x) => String(x).trim()).filter(Boolean) : [];
      const toolsUsed = Array.isArray(b.toolsUsed) ? b.toolsUsed.map((x) => String(x).trim()).filter(Boolean) : [];
      const aiMethods = Array.isArray(b.aiMethods) ? b.aiMethods.map((x) => String(x).trim()).filter(Boolean) : [];
      const overview = mergeOverviewData(b.overview, []);
      const domainSpecs = b.domainSpecs ? mergeDomainSpecs(b.domainSpecs) : tplInfo.domainSpecs;
      const estimatedBudgetPaise = Math.max(0, Math.round(Number(b.estimatedBudgetPaise || 0)));

      assertNoSecretsInTexts([
        { label: 'Objective', value: String(b.objective || '') },
        { label: 'Requirements', value: String(b.requirements || '') },
        { label: 'Problem Statement', value: overview.problemStatement },
      ]);

      db.prepare(
        `INSERT INTO projects (
          id, title, category, category_id, objective, requirements, current_stage, status, priority,
          start_date, target_date, milestones_json, tool_requirements_json, important_links_json,
          logs_json, ideas_problems_json, domains_json, subcategory_ids_json, tags_json,
          tools_used_json, ai_methods_json, progress_mode, manual_progress, estimated_budget_paise,
          overview_json, domain_specs_json, section_config_json, last_activity_at, archived,
          created_at, updated_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
      ).run(
        id,
        String(b.title).trim(),
        catRec ? catRec.name : String(b.category || defaultCatFallback),
        catRec ? catRec.id : b.categoryId ? String(b.categoryId) : null,
        String(b.objective || ''),
        String(b.requirements || ''),
        String(b.currentStage || 'Planning'),
        String(b.status || 'Yet to Start'),
        String(b.priority || 'medium'),
        b.startDate ? String(b.startDate) : null,
        b.targetDate ? String(b.targetDate) : null,
        JSON.stringify(Array.isArray(b.milestones) ? b.milestones : []),
        JSON.stringify(Array.isArray(b.toolRequirements) ? b.toolRequirements : []),
        JSON.stringify(Array.isArray(b.importantLinks) ? b.importantLinks : []),
        JSON.stringify(Array.isArray(b.ideasProblems) ? b.ideasProblems : []),
        JSON.stringify(domains),
        JSON.stringify(Array.isArray(b.subcategoryIds) ? b.subcategoryIds : []),
        JSON.stringify(tags),
        JSON.stringify(toolsUsed),
        JSON.stringify(aiMethods),
        b.progressMode === 'milestone_derived' ? 'milestone_derived' : 'manual',
        Math.max(0, Math.min(100, Math.round(Number(b.manualProgress || 0)))),
        estimatedBudgetPaise,
        JSON.stringify(overview),
        JSON.stringify(domainSpecs),
        JSON.stringify(b.sectionConfig || {}),
        ts,
        b.archived ? 1 : 0,
        ts,
        ts
      );

      syncProjectDomains(db, id, domains);
      const subIds = Array.isArray(b.subcategoryIds) ? b.subcategoryIds.map(String) : [];
      const subNames = Array.isArray(b.subcategoryNames)
        ? b.subcategoryNames.map(String)
        : subIds.length === 0
          ? tplInfo.subcategories
          : [];
      syncProjectSubcategories(db, id, subIds, subNames);

      if (b.createPresetFolders) {
        const tpl = PROJECT_TEMPLATES.find((t) => t.id === templateId);
        ensureProjectFolderPresets(db, id, tpl?.folderPresets);
      }

      recordProjectActivity(db, id, 'project_created', `Project created (${domains.join(', ') || 'General'})`, {
        domains,
        templateId: templateId || null,
      });

      const created = mapProject(db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as Record<string, unknown>);
      logChange('Projects', 'create', 'project', id, `Created project "${created.title}"`);
      res.status(201).json(created);
    } catch (err) {
      handleProjectErr(res, err);
    }
  });

  router.put('/projects/:id', (req: Request, res: Response) => {
    const existing = db.prepare('SELECT * FROM projects WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    const b = req.body as Record<string, unknown>;
    try {
      const catRec =
        b.categoryId !== undefined || b.category !== undefined
          ? resolveActiveCategory(db, 'project', {
              categoryId: b.categoryId ? String(b.categoryId) : null,
              categoryName: b.category ? String(b.category) : null,
              allowArchivedForExisting: true,
            })
          : null;
      const nextCat = catRec ? catRec.name : b.category !== undefined ? String(b.category) : String(existing.category);
      const nextCatId = catRec
        ? catRec.id
        : b.categoryId !== undefined
          ? (b.categoryId ? String(b.categoryId) : null)
          : (existing.category_id as string | null);

      const prevDomains = normalizeDomainIds(parseJsonSafe<unknown[]>(String(existing.domains_json || '[]'), []));
      const nextDomains = b.domains !== undefined ? normalizeDomainIds(b.domains) : prevDomains;

      const prevOverview = mergeOverviewData(parseJsonSafe(String(existing.overview_json || '{}'), {}), []);
      const nextOverview = b.overview !== undefined ? mergeOverviewData(b.overview, prevOverview.ideasProblems) : prevOverview;

      const prevSpecs = mergeDomainSpecs(parseJsonSafe(String(existing.domain_specs_json || '{}'), {}));
      const nextSpecs = b.domainSpecs !== undefined ? mergeDomainSpecs(b.domainSpecs) : prevSpecs;

      // Guard AI prompt logs & sensitive software specs against raw secrets
      const textsToCheck: Array<{ label: string; value: string }> = [
        { label: 'Software Repo / Environment', value: nextSpecs.software.devEnvironment },
        { label: 'Software Deployment Notes', value: nextSpecs.software.deploymentNotes },
        { label: 'Software Architecture', value: nextSpecs.software.architecture },
      ];
      for (const aiLog of nextSpecs.software.aiAssistLogs as ProjectAiAssistRecord[]) {
        textsToCheck.push({ label: `AI Prompt Summary (${aiLog.toolName})`, value: aiLog.promptSummary });
        textsToCheck.push({ label: `AI Generated Summary (${aiLog.toolName})`, value: aiLog.generatedSummary });
      }
      assertNoSecretsInTexts(textsToCheck);

      const nextMilestones = (
        b.milestones !== undefined ? b.milestones : parseJsonSafe<ProjectMilestone[]>(String(existing.milestones_json), [])
      ) as ProjectMilestone[];
      const prevMilestones = parseJsonSafe<ProjectMilestone[]>(String(existing.milestones_json), []);

      const expectedRev = (b as { expectedRevision?: unknown }).expectedRevision;
      if (expectedRev !== undefined && expectedRev !== null && Number.isFinite(Number(expectedRev))) {
        const currentRev = Number(existing.revision || 1);
        if (Number(expectedRev) !== currentRev) {
          res.status(409).json({
            code: 'RECORD_CONFLICT',
            error: 'RECORD_CONFLICT',
            message: `Project was modified elsewhere (expected revision ${expectedRev}, current revision ${currentRev}).`,
            currentRevision: currentRev,
            expectedRevision: Number(expectedRev),
            retryable: false,
            latest: mapProject(existing),
          });
          return;
        }
      }

      const projectOpId = newId();
      const ts = nowIso();
      db.prepare(
        `UPDATE projects SET
          title = ?, category = ?, category_id = ?, objective = ?, requirements = ?, current_stage = ?, status = ?,
          priority = ?, start_date = ?, target_date = ?, milestones_json = ?, tool_requirements_json = ?,
          important_links_json = ?, logs_json = ?, ideas_problems_json = ?,
          domains_json = ?, tags_json = ?, tools_used_json = ?, ai_methods_json = ?,
          progress_mode = ?, manual_progress = ?, estimated_budget_paise = ?,
          overview_json = ?, domain_specs_json = ?, section_config_json = ?,
          archived = ?, last_activity_at = ?,
          revision = COALESCE(revision, 1) + 1, last_origin = 'human_gui', last_operation_id = ?,
          updated_at = ?
         WHERE id = ?`
      ).run(
        b.title !== undefined ? String(b.title).trim() : String(existing.title),
        nextCat,
        nextCatId,
        b.objective !== undefined ? String(b.objective) : String(existing.objective),
        b.requirements !== undefined ? String(b.requirements) : String(existing.requirements),
        b.currentStage !== undefined ? String(b.currentStage) : String(existing.current_stage),
        b.status !== undefined ? String(b.status) : String(existing.status),
        b.priority !== undefined ? String(b.priority) : String(existing.priority),
        b.startDate !== undefined ? (b.startDate ? String(b.startDate) : null) : (existing.start_date as string | null),
        b.targetDate !== undefined ? (b.targetDate ? String(b.targetDate) : null) : (existing.target_date as string | null),
        JSON.stringify(nextMilestones),
        b.toolRequirements !== undefined ? JSON.stringify(b.toolRequirements) : String(existing.tool_requirements_json),
        b.importantLinks !== undefined ? JSON.stringify(b.importantLinks) : String(existing.important_links_json),
        b.logs !== undefined ? JSON.stringify(b.logs) : String(existing.logs_json),
        b.ideasProblems !== undefined ? JSON.stringify(b.ideasProblems) : String(existing.ideas_problems_json),
        JSON.stringify(nextDomains),
        b.tags !== undefined ? JSON.stringify(b.tags) : String(existing.tags_json || '[]'),
        b.toolsUsed !== undefined ? JSON.stringify(b.toolsUsed) : String(existing.tools_used_json || '[]'),
        b.aiMethods !== undefined ? JSON.stringify(b.aiMethods) : String(existing.ai_methods_json || '[]'),
        b.progressMode !== undefined
          ? b.progressMode === 'milestone_derived'
            ? 'milestone_derived'
            : 'manual'
          : String(existing.progress_mode || 'manual'),
        b.manualProgress !== undefined
          ? Math.max(0, Math.min(100, Math.round(Number(b.manualProgress || 0))))
          : Number(existing.manual_progress || 0),
        b.estimatedBudgetPaise !== undefined
          ? Math.max(0, Math.round(Number(b.estimatedBudgetPaise || 0)))
          : Number(existing.estimated_budget_paise || 0),
        JSON.stringify(nextOverview),
        JSON.stringify(nextSpecs),
        b.sectionConfig !== undefined ? JSON.stringify(b.sectionConfig) : String(existing.section_config_json || '{}'),
        b.archived !== undefined ? (b.archived ? 1 : 0) : Number(existing.archived || 0),
        ts,
        projectOpId,
        ts,
        req.params.id
      );

      if (b.domains !== undefined) {
        syncProjectDomains(db, String(req.params.id), nextDomains);
        if (JSON.stringify(prevDomains) !== JSON.stringify(nextDomains)) {
          recordProjectActivity(
            db,
            String(req.params.id),
            'domains_changed',
            `Updated domains to ${nextDomains.join(', ') || 'General'}`,
            { from: prevDomains, to: nextDomains }
          );
        }
      }

      if (b.subcategoryIds !== undefined || b.subcategoryNames !== undefined) {
        const subIds = Array.isArray(b.subcategoryIds)
          ? b.subcategoryIds.map(String)
          : parseJsonSafe<string[]>(String(existing.subcategory_ids_json || '[]'), []);
        const subNames = Array.isArray(b.subcategoryNames) ? b.subcategoryNames.map(String) : [];
        syncProjectSubcategories(db, String(req.params.id), subIds, subNames);
      }

      const newStatus = b.status !== undefined ? String(b.status) : String(existing.status);
      if (newStatus !== String(existing.status)) {
        recordProjectActivity(
          db,
          String(req.params.id),
          'status_changed',
          `Status changed from ${String(existing.status)} to ${newStatus}`,
          { from: String(existing.status), to: newStatus }
        );
        recordProgressSnapshot(
          'project',
          String(req.params.id),
          null,
          b.title !== undefined ? String(b.title).trim() : String(existing.title),
          'status',
          String(existing.status),
          newStatus,
          'user_edit'
        );
      }

      // Check newly completed milestones
      const prevDone = new Set(prevMilestones.filter((m) => m.completed).map((m) => m.id));
      for (const m of nextMilestones) {
        if (m.completed && !prevDone.has(m.id)) {
          recordProjectActivity(db, String(req.params.id), 'milestone_completed', `Completed milestone "${m.title}"`, {
            milestoneId: m.id,
          });
        }
      }

      logChange('Projects', 'update', 'project', String(req.params.id), `Updated project "${b.title || existing.title}"`);
      safeReconcileSchedules();
      globalOperationCoordinator.emit({
        type: 'project.updated',
        module: 'projects',
        entityType: 'project',
        entityId: String(req.params.id),
        origin: 'human_gui',
        operationId: projectOpId,
        summary: `Updated project "${String(b.title || existing.title)}"`,
      });
      res.json(mapProject(db.prepare('SELECT * FROM projects WHERE id = ?').get(req.params.id) as Record<string, unknown>));
    } catch (err) {
      handleProjectErr(res, err);
    }
  });

  router.delete('/projects/:id', (req: Request, res: Response) => {
    try {
      const active = countActiveProjectAllocations(db, req.params.id);
      const b = (req.body || {}) as {
        disposition?: 'return' | 'transfer' | 'retain_archived' | 'consume';
        targetToolboxId?: string | null;
        targetProjectId?: string;
        binLabel?: string;
        notes?: string;
      };
      const queryDisp = req.query.disposition ? String(req.query.disposition) : '';
      const disposition = b.disposition || (
        queryDisp === 'return' ||
        queryDisp === 'transfer' ||
        queryDisp === 'retain_archived' ||
        queryDisp === 'consume'
          ? queryDisp
          : undefined
      );

      if (active.rowCount > 0 && !disposition) {
        res.status(409).json({
          error: 'ACTIVE_ALLOCATIONS',
          message: `This project currently holds ${active.totalUnits} unit${active.totalUnits === 1 ? '' : 's'} across ${active.rowCount} allocated component${active.rowCount === 1 ? '' : 's'}. Choose whether to return, transfer, consume, or retain them before deleting.`,
          activeAllocationCount: active.rowCount,
          activeTotalUnits: active.totalUnits,
        });
        return;
      }

      if (active.rowCount > 0 && disposition) {
        disposeProjectAllocations(db, req.params.id, {
          action: disposition,
          targetToolboxId: b.targetToolboxId !== undefined ? b.targetToolboxId : req.query.targetToolboxId ? String(req.query.targetToolboxId) : undefined,
          targetProjectId: b.targetProjectId || (req.query.targetProjectId ? String(req.query.targetProjectId) : undefined),
          binLabel: b.binLabel,
          notes: b.notes || 'Project moved to Recycle Bin',
        });
      }

      // Soft-deleting project preserves shared financial_transactions and inventory history!
      const ts = nowIso();
      db.prepare('UPDATE projects SET deleted_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, req.params.id);
      logChange('Projects', 'delete', 'project', req.params.id, 'Moved project to Recycle Bin');
      safeReconcileSchedules();
      searchIndexDirty = true;
      res.json({ deleted: true, disposedAllocations: active.rowCount });
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  // Explicit disposition for all active component allocations held by a project (archive / drop / delete)
  router.post('/projects/:id/allocations/dispose', (req: Request, res: Response) => {
    try {
      const b = (req.body || {}) as {
        action?: 'return' | 'transfer' | 'retain_archived' | 'consume';
        targetToolboxId?: string | null;
        targetProjectId?: string;
        binLabel?: string;
        notes?: string;
      };
      if (!b.action || !['return', 'transfer', 'retain_archived', 'consume'].includes(b.action)) {
        res.status(400).json({ error: 'VALIDATION', message: 'Valid disposition action is required.' });
        return;
      }
      const out = disposeProjectAllocations(db, req.params.id, {
        action: b.action,
        targetToolboxId: b.targetToolboxId,
        targetProjectId: b.targetProjectId,
        binLabel: b.binLabel,
        notes: b.notes,
      });
      searchIndexDirty = true;
      res.json(out);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  // Explicit user confirmation for legacy unquantified project_resource_links (never auto-decremented!)
  router.post('/projects/:id/resources/:resId/confirm-legacy', (req: Request, res: Response) => {
    try {
      const b = (req.body || {}) as {
        action?: 'allocate' | 'keep_reference';
        quantity?: number;
        lotAllocations?: Array<{ lotId: string; quantity: number }>;
        notes?: string;
      };
      const action = b.action === 'keep_reference' ? 'keep_reference' : 'allocate';
      const out = confirmLegacyResourceLink(db, req.params.id, req.params.resId, {
        action,
        quantity: b.quantity,
        lotAllocations: b.lotAllocations,
        notes: b.notes,
      });
      searchIndexDirty = true;
      res.json(out);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  // Full adaptive workspace bundle for a single project
  router.get('/projects/:id/workspace', (req: Request, res: Response) => {
    const bundle = getProjectWorkspaceBundle(db, req.params.id);
    if (!bundle) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Project not found.' });
      return;
    }
    res.json(bundle);
  });

  // Project Engineering Journal / Diary
  router.get('/projects/:id/journal', (req: Request, res: Response) => {
    const entries = listProjectJournalEntries(db, req.params.id, {
      search: req.query.search ? String(req.query.search) : undefined,
      entryType: req.query.entryType ? String(req.query.entryType) : undefined,
      tag: req.query.tag ? String(req.query.tag) : undefined,
      sort: req.query.sort === 'asc' ? 'asc' : 'desc',
    });
    res.json(entries);
  });

  router.post('/projects/:id/journal', (req: Request, res: Response) => {
    const proj = db.prepare('SELECT id, title FROM projects WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as
      | { id: string; title: string }
      | undefined;
    if (!proj) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Project not found.' });
      return;
    }
    const b = req.body as Record<string, unknown>;
    try {
      const contentMarkdown = String(b.contentMarkdown || '');
      const title = String(b.title || '').trim() || 'Engineering Entry';
      assertNoSecretsInTexts([
        { label: 'Journal Title', value: title },
        { label: 'Journal Content', value: contentMarkdown },
      ]);
      const id = newId();
      const ts = nowIso();
      const entryDate = b.entryDate ? String(b.entryDate).slice(0, 10) : ts.slice(0, 10);
      const entryTime = b.entryTime ? String(b.entryTime).slice(0, 5) : ts.slice(11, 16);
      const durationMinutes =
        b.durationMinutes !== undefined && b.durationMinutes !== null && b.durationMinutes !== ''
          ? Math.max(0, Math.round(Number(b.durationMinutes)))
          : null;

      db.prepare(
        `INSERT INTO project_journal_entries (
          id, project_id, entry_date, entry_time, title, content_markdown, entry_type,
          duration_minutes, tags_json, prompts_json, linked_milestone_ids_json,
          linked_entity_refs_json, attachment_file_ids_json, revision_count,
          created_at, updated_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, NULL)`
      ).run(
        id,
        req.params.id,
        entryDate,
        entryTime,
        title,
        contentMarkdown,
        String(b.entryType || 'Work Session'),
        durationMinutes,
        JSON.stringify(Array.isArray(b.tags) ? b.tags : []),
        JSON.stringify(b.prompts && typeof b.prompts === 'object' ? b.prompts : {}),
        JSON.stringify(Array.isArray(b.linkedMilestoneIds) ? b.linkedMilestoneIds : []),
        JSON.stringify(Array.isArray(b.linkedEntityRefs) ? b.linkedEntityRefs : []),
        JSON.stringify(Array.isArray(b.attachmentFileIds) ? b.attachmentFileIds : []),
        ts,
        ts
      );
      syncLegacyLogsSummaryFromJournal(db, req.params.id);
      touchProjectActivityTimestamp(db, req.params.id);
      logChange('Projects', 'create', 'project_journal', id, `Added journal entry "${title}" in "${proj.title}"`);
      const created = mapJournalRow(db.prepare('SELECT * FROM project_journal_entries WHERE id = ?').get(id) as Record<string, unknown>);
      res.status(201).json(created);
    } catch (err) {
      handleProjectErr(res, err);
    }
  });

  router.put('/projects/:id/journal/:entryId', (req: Request, res: Response) => {
    const existing = db
      .prepare('SELECT * FROM project_journal_entries WHERE id = ? AND project_id = ? AND deleted_at IS NULL')
      .get(req.params.entryId, req.params.id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Journal entry not found.' });
      return;
    }
    const b = req.body as Record<string, unknown>;
    try {
      const nextContent = b.contentMarkdown !== undefined ? String(b.contentMarkdown) : String(existing.content_markdown);
      const nextTitle = b.title !== undefined ? String(b.title).trim() : String(existing.title);
      assertNoSecretsInTexts([
        { label: 'Journal Title', value: nextTitle },
        { label: 'Journal Content', value: nextContent },
      ]);
      const ts = nowIso();
      db.prepare(
        `UPDATE project_journal_entries SET
          entry_date = ?, entry_time = ?, title = ?, content_markdown = ?, entry_type = ?,
          duration_minutes = ?, tags_json = ?, prompts_json = ?, linked_milestone_ids_json = ?,
          linked_entity_refs_json = ?, attachment_file_ids_json = ?,
          revision_count = COALESCE(revision_count, 1) + 1, updated_at = ?
         WHERE id = ?`
      ).run(
        b.entryDate !== undefined ? String(b.entryDate).slice(0, 10) : String(existing.entry_date),
        b.entryTime !== undefined ? String(b.entryTime).slice(0, 5) : String(existing.entry_time),
        nextTitle,
        nextContent,
        b.entryType !== undefined ? String(b.entryType) : String(existing.entry_type),
        b.durationMinutes !== undefined
          ? b.durationMinutes === null || b.durationMinutes === ''
            ? null
            : Math.max(0, Math.round(Number(b.durationMinutes)))
          : existing.duration_minutes == null
            ? null
            : Number(existing.duration_minutes),
        b.tags !== undefined ? JSON.stringify(b.tags) : String(existing.tags_json),
        b.prompts !== undefined ? JSON.stringify(b.prompts) : String(existing.prompts_json),
        b.linkedMilestoneIds !== undefined ? JSON.stringify(b.linkedMilestoneIds) : String(existing.linked_milestone_ids_json),
        b.linkedEntityRefs !== undefined ? JSON.stringify(b.linkedEntityRefs) : String(existing.linked_entity_refs_json),
        b.attachmentFileIds !== undefined ? JSON.stringify(b.attachmentFileIds) : String(existing.attachment_file_ids_json),
        ts,
        req.params.entryId
      );
      syncLegacyLogsSummaryFromJournal(db, req.params.id);
      touchProjectActivityTimestamp(db, req.params.id);
      logChange('Projects', 'update', 'project_journal', req.params.entryId, `Updated journal entry "${nextTitle}"`);
      res.json(mapJournalRow(db.prepare('SELECT * FROM project_journal_entries WHERE id = ?').get(req.params.entryId) as Record<string, unknown>));
    } catch (err) {
      handleProjectErr(res, err);
    }
  });

  router.delete('/projects/:id/journal/:entryId', (req: Request, res: Response) => {
    const ts = nowIso();
    db.prepare('UPDATE project_journal_entries SET deleted_at = ?, updated_at = ? WHERE id = ? AND project_id = ?').run(
      ts,
      ts,
      req.params.entryId,
      req.params.id
    );
    syncLegacyLogsSummaryFromJournal(db, req.params.id);
    touchProjectActivityTimestamp(db, req.params.id);
    logChange('Projects', 'delete', 'project_journal', req.params.entryId, 'Deleted project journal entry');
    res.json({ deleted: true });
  });

  // Unified Tools, BOM & Resources Register (never auto-mutates inventory_items.quantity!)
  router.post('/projects/:id/resources', (req: Request, res: Response) => {
    const proj = db.prepare('SELECT id FROM projects WHERE id = ? AND deleted_at IS NULL').get(req.params.id);
    if (!proj) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    const b = req.body as Record<string, unknown>;
    if (!String(b.name || '').trim()) {
      res.status(400).json({ error: 'VALIDATION', message: 'Resource or component name is required.' });
      return;
    }
    const id = newId();
    const ts = nowIso();
    const inventoryItemId = b.inventoryItemId ? String(b.inventoryItemId) : null;
    let estimatedUnitCostPaise = Math.max(0, Math.round(Number(b.estimatedUnitCostPaise || 0)));
    if (inventoryItemId && estimatedUnitCostPaise === 0) {
      const inv = db.prepare('SELECT unit_price_paise FROM inventory_items WHERE id = ? AND deleted_at IS NULL').get(inventoryItemId) as
        | { unit_price_paise: number }
        | undefined;
      if (inv) estimatedUnitCostPaise = Math.round(Number(inv.unit_price_paise || 0));
    }

    db.prepare(
      `INSERT INTO project_resource_links (
        id, project_id, domain, resource_type, name, inventory_item_id, resource_id,
        required_qty, unit, allocation_status, stock_committed, estimated_unit_cost_paise,
        notes, url, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`
    ).run(
      id,
      req.params.id,
      String(b.domain || 'general'),
      String(b.resourceType || 'component'),
      String(b.name).trim(),
      inventoryItemId,
      b.resourceId ? String(b.resourceId) : null,
      Math.max(0, Number(b.requiredQty ?? 1)),
      String(b.unit || 'pcs'),
      String(b.allocationStatus || 'planned'),
      estimatedUnitCostPaise,
      String(b.notes || ''),
      String(b.url || ''),
      ts,
      ts
    );
    touchProjectActivityTimestamp(db, req.params.id);
    logChange('Projects', 'create', 'project_resource', id, `Added project resource "${String(b.name).trim()}"`);
    res.status(201).json(mapResourceLinkRow(db.prepare('SELECT * FROM project_resource_links WHERE id = ?').get(id) as Record<string, unknown>));
  });

  router.put('/projects/:id/resources/:resId', (req: Request, res: Response) => {
    const existing = db
      .prepare('SELECT * FROM project_resource_links WHERE id = ? AND project_id = ?')
      .get(req.params.resId, req.params.id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    const b = req.body as Record<string, unknown>;
    const ts = nowIso();
    db.prepare(
      `UPDATE project_resource_links SET
        domain = ?, resource_type = ?, name = ?, inventory_item_id = ?, resource_id = ?,
        required_qty = ?, unit = ?, allocation_status = ?, estimated_unit_cost_paise = ?,
        notes = ?, url = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      b.domain !== undefined ? String(b.domain) : String(existing.domain),
      b.resourceType !== undefined ? String(b.resourceType) : String(existing.resource_type),
      b.name !== undefined ? String(b.name).trim() : String(existing.name),
      b.inventoryItemId !== undefined
        ? b.inventoryItemId
          ? String(b.inventoryItemId)
          : null
        : existing.inventory_item_id
          ? String(existing.inventory_item_id)
          : null,
      b.resourceId !== undefined
        ? b.resourceId
          ? String(b.resourceId)
          : null
        : existing.resource_id
          ? String(existing.resource_id)
          : null,
      b.requiredQty !== undefined ? Math.max(0, Number(b.requiredQty)) : Number(existing.required_qty),
      b.unit !== undefined ? String(b.unit) : String(existing.unit),
      b.allocationStatus !== undefined ? String(b.allocationStatus) : String(existing.allocation_status),
      b.estimatedUnitCostPaise !== undefined
        ? Math.max(0, Math.round(Number(b.estimatedUnitCostPaise)))
        : Number(existing.estimated_unit_cost_paise || 0),
      b.notes !== undefined ? String(b.notes) : String(existing.notes),
      b.url !== undefined ? String(b.url) : String(existing.url),
      ts,
      req.params.resId
    );
    touchProjectActivityTimestamp(db, req.params.id);
    logChange('Projects', 'update', 'project_resource', req.params.resId, 'Updated project resource');
    res.json(mapResourceLinkRow(db.prepare('SELECT * FROM project_resource_links WHERE id = ?').get(req.params.resId) as Record<string, unknown>));
  });

  router.delete('/projects/:id/resources/:resId', (req: Request, res: Response) => {
    db.prepare('DELETE FROM project_resource_links WHERE id = ? AND project_id = ?').run(req.params.resId, req.params.id);
    touchProjectActivityTimestamp(db, req.params.id);
    logChange('Projects', 'delete', 'project_resource', req.params.resId, 'Removed project resource link');
    res.json({ deleted: true });
  });

  // Explicit user-confirmed stock deduction / release (never automatic!)
  router.post('/projects/:id/resources/:resId/allocate-stock', (req: Request, res: Response) => {
    const b = req.body as { confirm?: boolean; action?: 'allocate' | 'release' };
    if (!b.confirm) {
      res.status(400).json({ error: 'CONFIRM_REQUIRED', message: 'Explicit confirmation is required before modifying Tools & Components stock.' });
      return;
    }
    const link = db
      .prepare('SELECT * FROM project_resource_links WHERE id = ? AND project_id = ?')
      .get(req.params.resId, req.params.id) as Record<string, unknown> | undefined;
    if (!link) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Resource link not found.' });
      return;
    }
    if (!link.inventory_item_id) {
      res.status(400).json({ error: 'NO_INVENTORY_LINK', message: 'Resource is not linked to an inventory item.' });
      return;
    }
    const inv = db
      .prepare('SELECT * FROM inventory_items WHERE id = ? AND deleted_at IS NULL')
      .get(String(link.inventory_item_id)) as { id: string; name: string; quantity: number } | undefined;
    if (!inv) {
      res.status(404).json({ error: 'INVENTORY_NOT_FOUND', message: 'Linked inventory item no longer exists.' });
      return;
    }
    const qty = Math.max(0, Number(link.required_qty || 1));
    const committed = Number(link.stock_committed || 0) === 1;
    const action = b.action || (committed ? 'release' : 'allocate');
    const ts = nowIso();

    db.exec('BEGIN IMMEDIATE;');
    try {
      if (action === 'allocate') {
        if (committed) {
          db.exec('ROLLBACK;');
          res.status(409).json({ error: 'ALREADY_COMMITTED', message: 'Stock has already been allocated for this BOM row.' });
          return;
        }
        if (Number(inv.quantity) < qty) {
          db.exec('ROLLBACK;');
          res.status(400).json({ error: 'INSUFFICIENT_STOCK', message: `Only ${inv.quantity} available in inventory; required ${qty}.` });
          return;
        }
        db.prepare('UPDATE inventory_items SET quantity = quantity - ?, updated_at = ? WHERE id = ?').run(qty, ts, inv.id);
        db.prepare(
          "UPDATE project_resource_links SET stock_committed = 1, allocation_status = 'allocated', updated_at = ? WHERE id = ?"
        ).run(ts, req.params.resId);
        recordProjectActivity(db, req.params.id, 'stock_allocated', `Allocated ${qty} × "${inv.name}" from Tools & Components`, {
          inventoryItemId: inv.id,
          qty,
        });
      } else {
        if (!committed) {
          db.exec('ROLLBACK;');
          res.status(409).json({ error: 'NOT_COMMITTED', message: 'Stock was not allocated for this row.' });
          return;
        }
        db.prepare('UPDATE inventory_items SET quantity = quantity + ?, updated_at = ? WHERE id = ?').run(qty, ts, inv.id);
        db.prepare(
          "UPDATE project_resource_links SET stock_committed = 0, allocation_status = 'reusable', updated_at = ? WHERE id = ?"
        ).run(ts, req.params.resId);
        recordProjectActivity(db, req.params.id, 'stock_released', `Returned ${qty} × "${inv.name}" back to Tools & Components`, {
          inventoryItemId: inv.id,
          qty,
        });
      }
      db.exec('COMMIT;');
      logChange('Projects', 'update', 'project_resource', req.params.resId, `Stock ${action} for "${inv.name}"`);
      res.json({
        resource: mapResourceLinkRow(
          db.prepare('SELECT * FROM project_resource_links WHERE id = ?').get(req.params.resId) as Record<string, unknown>
        ),
        inventoryQuantity: (
          db.prepare('SELECT quantity FROM inventory_items WHERE id = ?').get(inv.id) as { quantity: number }
        ).quantity,
      });
    } catch (err) {
      db.exec('ROLLBACK;');
      handleProjectErr(res, err);
    }
  });

  // Explicit manual time correction / logged session with audit trail
  router.post('/projects/:id/time/manual', (req: Request, res: Response) => {
    const proj = db.prepare('SELECT id, title FROM projects WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as
      | { id: string; title: string }
      | undefined;
    if (!proj) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    const b = req.body as Record<string, unknown>;
    const minutes = Math.round(Number(b.durationMinutes || 0));
    if (!Number.isFinite(minutes) || minutes <= 0 || minutes > 1440) {
      res.status(400).json({ error: 'VALIDATION', message: 'Duration must be between 1 and 1440 minutes.' });
      return;
    }
    const id = newId();
    const ts = nowIso();
    const reason = String(b.reason || 'Manual engineering session').trim();
    const domainTag = String(b.domainLabel || 'Project');
    const startTime = b.startTime ? String(b.startTime) : ts;
    const dateStr = startTime.slice(0, 10);
    db.prepare(
      `INSERT INTO study_sessions (
        id, kind, activity_category_id, activity_subcategory_id, date, duration_sec, questions_attempted, scope, section_id,
        subject_id, subject_name, unit_id, topic_id, topic_name, project_id, milestone_id, task_id, learning_item_id,
        description, summary, difficulty, next_topic, started_at, ended_at, active_segments_json,
        is_manual, planner_activity_id, revision_plan_id, created_at, updated_at, deleted_at
      ) VALUES (?, 'project', 'act-cat-project', NULL, ?, ?, NULL, 'project', NULL, NULL, ?, NULL, NULL, ?, ?, ?, ?, NULL, ?, ?, '', '', ?, ?, '[]', 1, NULL, NULL, ?, ?, NULL)`
    ).run(
      id,
      dateStr,
      minutes * 60,
      String(b.title || `${proj.title} · ${domainTag}`).trim(),
      domainTag,
      req.params.id,
      b.milestoneId ? String(b.milestoneId) : null,
      b.taskId ? String(b.taskId) : null,
      `[Manual] ${reason}`,
      `[Manual] ${reason}`,
      startTime,
      ts,
      ts,
      ts
    );
    recordProjectActivity(db, req.params.id, 'manual_time_logged', `Logged ${minutes}m manual work (${reason})`, {
      sessionId: id,
      minutes,
    });
    logChange('Projects', 'create', 'study_session', id, `Logged ${minutes}m manual session on "${proj.title}"`);
    res.status(201).json({ id, durationMinutes: minutes });
  });

  // Experiments CRUD (Hardware revisions, AI/ML runs, Simulation sweeps)
  router.post('/projects/:id/experiments', (req: Request, res: Response) => {
    const proj = db.prepare('SELECT id FROM projects WHERE id = ? AND deleted_at IS NULL').get(req.params.id);
    if (!proj) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    const b = req.body as Record<string, unknown>;
    if (!String(b.title || '').trim()) {
      res.status(400).json({ error: 'VALIDATION', message: 'Experiment title is required.' });
      return;
    }
    const id = newId();
    const ts = nowIso();
    db.prepare(
      `INSERT INTO project_experiments (
        id, project_id, domain, title, hypothesis, revision_label, seed_value,
        config_json, metrics_json, status, outcome_summary, linked_file_ids_json,
        linked_journal_id, run_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      req.params.id,
      String(b.domain || 'aiml'),
      String(b.title).trim(),
      String(b.hypothesis || ''),
      String(b.revisionLabel || ''),
      String(b.seedValue || ''),
      JSON.stringify(b.configJson && typeof b.configJson === 'object' ? b.configJson : {}),
      JSON.stringify(b.metricsJson && typeof b.metricsJson === 'object' ? b.metricsJson : {}),
      String(b.status || 'planned'),
      String(b.outcomeSummary || ''),
      JSON.stringify(Array.isArray(b.linkedFileIds) ? b.linkedFileIds : []),
      b.linkedJournalId ? String(b.linkedJournalId) : null,
      b.runAt ? String(b.runAt) : ts,
      ts,
      ts
    );
    touchProjectActivityTimestamp(db, req.params.id);
    logChange('Projects', 'create', 'project_experiment', id, `Recorded experiment "${String(b.title).trim()}"`);
    res.status(201).json(mapExperimentRow(db.prepare('SELECT * FROM project_experiments WHERE id = ?').get(id) as Record<string, unknown>));
  });

  router.put('/projects/:id/experiments/:expId', (req: Request, res: Response) => {
    const existing = db
      .prepare('SELECT * FROM project_experiments WHERE id = ? AND project_id = ?')
      .get(req.params.expId, req.params.id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    const b = req.body as Record<string, unknown>;
    const ts = nowIso();
    db.prepare(
      `UPDATE project_experiments SET
        domain = ?, title = ?, hypothesis = ?, revision_label = ?, seed_value = ?,
        config_json = ?, metrics_json = ?, status = ?, outcome_summary = ?,
        linked_file_ids_json = ?, linked_journal_id = ?, run_at = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      b.domain !== undefined ? String(b.domain) : String(existing.domain),
      b.title !== undefined ? String(b.title).trim() : String(existing.title),
      b.hypothesis !== undefined ? String(b.hypothesis) : String(existing.hypothesis),
      b.revisionLabel !== undefined ? String(b.revisionLabel) : String(existing.revision_label),
      b.seedValue !== undefined ? String(b.seedValue) : String(existing.seed_value),
      b.configJson !== undefined ? JSON.stringify(b.configJson) : String(existing.config_json),
      b.metricsJson !== undefined ? JSON.stringify(b.metricsJson) : String(existing.metrics_json),
      b.status !== undefined ? String(b.status) : String(existing.status),
      b.outcomeSummary !== undefined ? String(b.outcomeSummary) : String(existing.outcome_summary),
      b.linkedFileIds !== undefined ? JSON.stringify(b.linkedFileIds) : String(existing.linked_file_ids_json),
      b.linkedJournalId !== undefined
        ? b.linkedJournalId
          ? String(b.linkedJournalId)
          : null
        : existing.linked_journal_id
          ? String(existing.linked_journal_id)
          : null,
      b.runAt !== undefined ? String(b.runAt) : String(existing.run_at),
      ts,
      req.params.expId
    );
    touchProjectActivityTimestamp(db, req.params.id);
    res.json(mapExperimentRow(db.prepare('SELECT * FROM project_experiments WHERE id = ?').get(req.params.expId) as Record<string, unknown>));
  });

  router.delete('/projects/:id/experiments/:expId', (req: Request, res: Response) => {
    db.prepare('DELETE FROM project_experiments WHERE id = ? AND project_id = ?').run(req.params.expId, req.params.id);
    touchProjectActivityTimestamp(db, req.params.id);
    res.json({ deleted: true });
  });

  // Test Results & Theoretical/Simulated/Measured Comparison Table CRUD
  router.post('/projects/:id/tests', (req: Request, res: Response) => {
    const proj = db.prepare('SELECT id FROM projects WHERE id = ? AND deleted_at IS NULL').get(req.params.id);
    if (!proj) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    const b = req.body as Record<string, unknown>;
    if (!String(b.name || '').trim()) {
      res.status(400).json({ error: 'VALIDATION', message: 'Test name is required.' });
      return;
    }
    const id = newId();
    const ts = nowIso();
    db.prepare(
      `INSERT INTO project_test_results (
        id, project_id, domain, test_type, name, condition_label, expected_value,
        theoretical_value, simulated_value, measured_value, unit, instrument,
        uncertainty, status, prototype_revision, notes, tested_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      req.params.id,
      String(b.domain || 'hardware'),
      String(b.testType || 'manual'),
      String(b.name).trim(),
      String(b.conditionLabel || ''),
      String(b.expectedValue || ''),
      String(b.theoreticalValue || ''),
      String(b.simulatedValue || ''),
      String(b.measuredValue || ''),
      String(b.unit || ''),
      String(b.instrument || ''),
      String(b.uncertainty || ''),
      String(b.status || 'pending'),
      String(b.prototypeRevision || ''),
      String(b.notes || ''),
      b.testedAt ? String(b.testedAt) : ts,
      ts,
      ts
    );
    touchProjectActivityTimestamp(db, req.params.id);
    logChange('Projects', 'create', 'project_test', id, `Added test result "${String(b.name).trim()}"`);
    res.status(201).json(mapTestResultRow(db.prepare('SELECT * FROM project_test_results WHERE id = ?').get(id) as Record<string, unknown>));
  });

  router.put('/projects/:id/tests/:testId', (req: Request, res: Response) => {
    const existing = db
      .prepare('SELECT * FROM project_test_results WHERE id = ? AND project_id = ?')
      .get(req.params.testId, req.params.id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    const b = req.body as Record<string, unknown>;
    const ts = nowIso();
    db.prepare(
      `UPDATE project_test_results SET
        domain = ?, test_type = ?, name = ?, condition_label = ?, expected_value = ?,
        theoretical_value = ?, simulated_value = ?, measured_value = ?, unit = ?,
        instrument = ?, uncertainty = ?, status = ?, prototype_revision = ?, notes = ?,
        tested_at = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      b.domain !== undefined ? String(b.domain) : String(existing.domain),
      b.testType !== undefined ? String(b.testType) : String(existing.test_type),
      b.name !== undefined ? String(b.name).trim() : String(existing.name),
      b.conditionLabel !== undefined ? String(b.conditionLabel) : String(existing.condition_label),
      b.expectedValue !== undefined ? String(b.expectedValue) : String(existing.expected_value),
      b.theoreticalValue !== undefined ? String(b.theoreticalValue) : String(existing.theoretical_value),
      b.simulatedValue !== undefined ? String(b.simulatedValue) : String(existing.simulated_value),
      b.measuredValue !== undefined ? String(b.measuredValue) : String(existing.measured_value),
      b.unit !== undefined ? String(b.unit) : String(existing.unit),
      b.instrument !== undefined ? String(b.instrument) : String(existing.instrument),
      b.uncertainty !== undefined ? String(b.uncertainty) : String(existing.uncertainty),
      b.status !== undefined ? String(b.status) : String(existing.status),
      b.prototypeRevision !== undefined ? String(b.prototypeRevision) : String(existing.prototype_revision),
      b.notes !== undefined ? String(b.notes) : String(existing.notes),
      b.testedAt !== undefined ? String(b.testedAt) : String(existing.tested_at),
      ts,
      req.params.testId
    );
    touchProjectActivityTimestamp(db, req.params.id);
    res.json(mapTestResultRow(db.prepare('SELECT * FROM project_test_results WHERE id = ?').get(req.params.testId) as Record<string, unknown>));
  });

  router.delete('/projects/:id/tests/:testId', (req: Request, res: Response) => {
    db.prepare('DELETE FROM project_test_results WHERE id = ? AND project_id = ?').run(req.params.testId, req.params.id);
    touchProjectActivityTimestamp(db, req.params.id);
    res.json({ deleted: true });
  });

  // Releases / Versions CRUD
  router.post('/projects/:id/versions', (req: Request, res: Response) => {
    const proj = db.prepare('SELECT id FROM projects WHERE id = ? AND deleted_at IS NULL').get(req.params.id);
    if (!proj) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    const b = req.body as Record<string, unknown>;
    if (!String(b.versionTag || '').trim()) {
      res.status(400).json({ error: 'VALIDATION', message: 'Version tag is required.' });
      return;
    }
    const id = newId();
    const ts = nowIso();
    db.prepare(
      `INSERT INTO project_versions (
        id, project_id, version_tag, domain, title, summary, commit_ref, artifact_file_ids_json,
        released_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      req.params.id,
      String(b.versionTag).trim(),
      String(b.domain || 'software'),
      String(b.title || ''),
      String(b.summary || ''),
      String(b.commitRef || ''),
      JSON.stringify(Array.isArray(b.artifactFileIds) ? b.artifactFileIds : []),
      b.releasedAt ? String(b.releasedAt) : ts,
      ts,
      ts
    );
    recordProjectActivity(db, req.params.id, 'version_created', `Recorded version ${String(b.versionTag).trim()}`, {
      versionId: id,
    });
    logChange('Projects', 'create', 'project_version', id, `Created version "${String(b.versionTag).trim()}"`);
    res.status(201).json(mapVersionRow(db.prepare('SELECT * FROM project_versions WHERE id = ?').get(id) as Record<string, unknown>));
  });

  router.delete('/projects/:id/versions/:verId', (req: Request, res: Response) => {
    db.prepare('DELETE FROM project_versions WHERE id = ? AND project_id = ?').run(req.params.verId, req.params.id);
    touchProjectActivityTimestamp(db, req.params.id);
    res.json({ deleted: true });
  });

  // Folder presets
  router.post('/projects/:id/folders/presets', (req: Request, res: Response) => {
    const proj = db.prepare('SELECT id FROM projects WHERE id = ? AND deleted_at IS NULL').get(req.params.id);
    if (!proj) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    const b = req.body as { presets?: string[] };
    const created = ensureProjectFolderPresets(db, req.params.id, Array.isArray(b.presets) ? b.presets : undefined);
    res.json({ folders: created });
  });

  // Living Report narrative section edit (kept separate from generated live tables!)
  router.put('/projects/:id/report-sections/:sectionKey', (req: Request, res: Response) => {
    const proj = db.prepare('SELECT id FROM projects WHERE id = ? AND deleted_at IS NULL').get(req.params.id);
    if (!proj) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    const b = req.body as Record<string, unknown>;
    try {
      const narrativeMarkdown = String(b.narrativeMarkdown || '');
      assertNoSecretsInTexts([{ label: 'Report Narrative', value: narrativeMarkdown }]);
      const ts = nowIso();
      const existing = db
        .prepare('SELECT * FROM project_report_sections WHERE project_id = ? AND section_key = ?')
        .get(req.params.id, req.params.sectionKey) as Record<string, unknown> | undefined;

      if (existing) {
        db.prepare(
          `UPDATE project_report_sections
           SET title = ?, narrative_markdown = ?, included = ?, sort_order = ?, updated_at = ?
           WHERE id = ?`
        ).run(
          b.title !== undefined ? String(b.title) : String(existing.title),
          narrativeMarkdown,
          b.included !== undefined ? (b.included ? 1 : 0) : Number(existing.included),
          b.sortOrder !== undefined ? Number(b.sortOrder) : Number(existing.sort_order),
          ts,
          String(existing.id)
        );
      } else {
        db.prepare(
          `INSERT INTO project_report_sections (
            id, project_id, section_key, title, narrative_markdown, included, sort_order, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          newId(),
          req.params.id,
          req.params.sectionKey,
          String(b.title || req.params.sectionKey),
          narrativeMarkdown,
          b.included !== undefined ? (b.included ? 1 : 0) : 1,
          Number(b.sortOrder || 0),
          ts
        );
      }
      touchProjectActivityTimestamp(db, req.params.id);
      const saved = db
        .prepare('SELECT * FROM project_report_sections WHERE project_id = ? AND section_key = ?')
        .get(req.params.id, req.params.sectionKey) as Record<string, unknown>;
      res.json(mapReportSectionRow(saved));
    } catch (err) {
      handleProjectErr(res, err);
    }
  });

  // Living Report preview assembly
  router.get('/projects/:id/report', (req: Request, res: Response) => {
    const modeRaw = String(req.query.mode || 'detailed');
    const mode = modeRaw === 'concise' || modeRaw === 'archival' ? modeRaw : 'detailed';
    const sections = req.query.sections
      ? String(req.query.sections)
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : [];
    const built = buildLivingReportForProject(db, req.params.id, { mode, includedSections: sections });
    if (!built) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    res.json({
      title: built.input.project.title,
      mode,
      includedSections: sections,
      markdown: built.markdown,
    });
  });

  // Save dated report snapshot
  router.post('/projects/:id/report/snapshots', (req: Request, res: Response) => {
    const b = req.body as Record<string, unknown>;
    const mode = b.mode === 'concise' || b.mode === 'archival' ? b.mode : 'detailed';
    const includedSections = Array.isArray(b.includedSections) ? b.includedSections.map(String) : [];
    const built = buildLivingReportForProject(db, req.params.id, { mode, includedSections });
    if (!built) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    const id = newId();
    const ts = nowIso();
    const title = String(b.title || `${built.input.project.title} — ${mode} (${ts.slice(0, 10)})`).trim();
    db.prepare(
      `INSERT INTO project_report_snapshots (
        id, project_id, title, mode, included_sections_json, markdown_content, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(id, req.params.id, title, mode, JSON.stringify(includedSections), built.markdown, ts);
    recordProjectActivity(db, req.params.id, 'report_snapshot_saved', `Saved report snapshot "${title}"`, {
      snapshotId: id,
      mode,
    });
    logChange('Projects', 'create', 'project_report_snapshot', id, `Saved report snapshot "${title}"`);
    res.status(201).json(mapReportSnapshotRow(db.prepare('SELECT * FROM project_report_snapshots WHERE id = ?').get(id) as Record<string, unknown>));
  });

  router.delete('/projects/:id/report/snapshots/:snapId', (req: Request, res: Response) => {
    db.prepare('DELETE FROM project_report_snapshots WHERE id = ? AND project_id = ?').run(req.params.snapId, req.params.id);
    res.json({ deleted: true });
  });

  // Report export: Markdown or offline DOCX
  router.post('/projects/:id/report/export', (req: Request, res: Response) => {
    const b = req.body as Record<string, unknown>;
    const format = String(b.format || 'md').toLowerCase();
    const mode = b.mode === 'concise' || b.mode === 'archival' ? b.mode : 'detailed';
    const includedSections = Array.isArray(b.includedSections) ? b.includedSections.map(String) : [];
    const built = buildLivingReportForProject(db, req.params.id, { mode, includedSections });
    if (!built) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    const slug =
      built.input.project.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'project-report';

    if (format === 'docx') {
      const docxBuf = buildProjectReportDocxBuffer(built.input.project.title, built.markdown);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      res.setHeader('Content-Disposition', `attachment; filename="${slug}-report.docx"`);
      res.send(docxBuf);
      return;
    }

    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${slug}-report.md"`);
    res.send(Buffer.from(built.markdown, 'utf-8'));
  });

  // Portable Project Archive ZIP (metadata + report MD/DOCX + non-vault project files)
  router.post('/projects/:id/archive/export', (req: Request, res: Response) => {
    const b = req.body as Record<string, unknown>;
    try {
      const out = buildPortableProjectArchiveZip(db, store.paths.filesDir, req.params.id, {
        mode: b.mode === 'concise' || b.mode === 'detailed' ? b.mode : 'archival',
        includedSections: Array.isArray(b.includedSections) ? b.includedSections.map(String) : undefined,
        includeFileIds: Array.isArray(b.includeFileIds) ? b.includeFileIds.map(String) : undefined,
        includeAllFiles: b.includeAllFiles !== false,
      });
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${out.filename}"`);
      res.setHeader('X-Procurator-Archive-Files', String(out.includedFileCount));
      res.setHeader('X-Procurator-Archive-Skipped', String(out.skippedFiles.length));
      res.send(out.buffer);
    } catch (err) {
      if ((err as Error).message === 'PROJECT_NOT_FOUND') {
        res.status(404).json({ error: 'NOT_FOUND' });
        return;
      }
      handleProjectErr(res, err);
    }
  });

  // --- FUTURE PLANS ---
  const mapFuturePlan = (r: Record<string, unknown>) => ({
    id: String(r.id),
    horizonKey: String(r.horizon_key),
    title: String(r.title),
    startDate: String(r.start_date),
    endDate: String(r.end_date),
    description: String(r.description || ''),
    objectives: parseJsonSafe(String(r.objectives_json), []),
    createdAt: String(r.created_at),
    deletedAt: null,
  });

  router.get('/future-plans', (_req, res) => {
    const rows = db.prepare('SELECT * FROM future_plans WHERE deleted_at IS NULL ORDER BY created_at ASC').all() as Array<
      Record<string, unknown>
    >;
    res.json(rows.map(mapFuturePlan));
  });

  router.put('/future-plans/:id', (req: Request, res: Response) => {
    const existing = db.prepare('SELECT * FROM future_plans WHERE id = ?').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    const b = req.body as Record<string, unknown>;
    db.prepare(
      `UPDATE future_plans SET title = ?, start_date = ?, end_date = ?, description = ?, objectives_json = ? WHERE id = ?`
    ).run(
      b.title !== undefined ? String(b.title).trim() : String(existing.title),
      b.startDate !== undefined ? String(b.startDate) : String(existing.start_date),
      b.endDate !== undefined ? String(b.endDate) : String(existing.end_date),
      b.description !== undefined ? String(b.description) : String(existing.description),
      b.objectives !== undefined ? JSON.stringify(b.objectives) : String(existing.objectives_json),
      req.params.id
    );
    if (b.objectives !== undefined && Array.isArray(b.objectives)) {
      const prevObjs = parseJsonSafe<Array<{ completed?: boolean }>>(String(existing.objectives_json), []);
      const prevDone = prevObjs.filter((o) => o.completed).length;
      const newDone = (b.objectives as Array<{ completed?: boolean }>).filter((o) => o.completed).length;
      if (prevDone !== newDone || prevObjs.length !== b.objectives.length) {
        recordProgressSnapshot(
          'future_plan',
          String(req.params.id),
          null,
          b.title !== undefined ? String(b.title).trim() : String(existing.title),
          'objectives_completed',
          `${prevDone}/${prevObjs.length}`,
          `${newDone}/${b.objectives.length}`,
          'user_edit'
        );
      }
    }
    res.json(
      mapFuturePlan(db.prepare('SELECT * FROM future_plans WHERE id = ?').get(req.params.id) as Record<string, unknown>)
    );
  });

  // --- INVENTORY (TOOLS & COMPONENTS, TOOLBOXES, GROUPS, SEARCH & IMPORT) ---
  router.get('/inventory', (_req, res) => {
    try {
      res.json(listAllInventoryItems(db));
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  // Toolboxes (storage-first nested hierarchy)
  router.get('/inventory/toolboxes', (req: Request, res: Response) => {
    try {
      const includeArchived = req.query.includeArchived === 'true';
      res.json(listToolboxes(db, { includeArchived }));
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.post('/inventory/toolboxes', (req: Request, res: Response) => {
    try {
      const created = createToolbox(db, (req.body || {}) as Record<string, unknown> as {
        name: string;
        parentId?: string | null;
        storageType?: string;
        locationNote?: string;
        binLabel?: string;
        description?: string;
        color?: string;
        icon?: string;
        imageFileId?: string | null;
        favorite?: boolean;
      });
      searchIndexDirty = true;
      res.status(201).json(created);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.put('/inventory/toolboxes/:id', (req: Request, res: Response) => {
    try {
      const updated = updateToolbox(db, req.params.id, (req.body || {}) as Partial<{
        name: string;
        parentId: string | null;
        storageType: string;
        locationNote: string;
        binLabel: string;
        description: string;
        color: string;
        icon: string;
        imageFileId: string | null;
        favorite: boolean;
        archived: boolean;
        sortOrder: number;
      }>);
      searchIndexDirty = true;
      res.json(updated);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.post('/inventory/toolboxes/:id/duplicate', (req: Request, res: Response) => {
    try {
      const dup = duplicateToolboxEmptyStructure(db, req.params.id);
      searchIndexDirty = true;
      res.status(201).json(dup);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.delete('/inventory/toolboxes/:id', (req: Request, res: Response) => {
    try {
      const modeRaw = req.body?.mode ?? req.query.mode;
      const mode = modeRaw === 'move' ? 'move' : 'unassign';
      const targetToolboxId =
        req.body?.targetToolboxId !== undefined
          ? (req.body.targetToolboxId ? String(req.body.targetToolboxId) : null)
          : req.query.targetToolboxId
            ? String(req.query.targetToolboxId)
            : null;
      const result = deleteToolboxSafely(db, req.params.id, { mode, targetToolboxId });
      searchIndexDirty = true;
      res.json(result);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  // Dedicated SI-unit-aware Inventory Search
  router.get('/inventory/search', (req: Request, res: Response) => {
    try {
      const stockFilterRaw = String(req.query.stockFilter || 'all');
      const stockFilter =
        stockFilterRaw === 'in_stock' ||
        stockFilterRaw === 'out_of_stock' ||
        stockFilterRaw === 'low_stock' ||
        stockFilterRaw === 'unassigned' ||
        stockFilterRaw === 'fully_allocated' ||
        stockFilterRaw === 'in_projects'
          ? stockFilterRaw
          : 'all';
      const sortRaw = String(req.query.sort || 'relevance');
      const sort =
        sortRaw === 'name' || sortRaw === 'location' || sortRaw === 'stock' ? sortRaw : 'relevance';
      const result = searchInventory(db, {
        q: String(req.query.q || ''),
        toolboxId: req.query.toolboxId ? String(req.query.toolboxId) : null,
        groupId: req.query.groupId ? String(req.query.groupId) : null,
        categoryId: req.query.categoryId ? String(req.query.categoryId) : null,
        projectId: req.query.projectId ? String(req.query.projectId) : null,
        stockFilter,
        sort,
      });
      res.json(result);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  // Project Component Allocations (Single source of truth for Available vs In Projects vs Consumed)
  router.get('/inventory/allocations', (req: Request, res: Response) => {
    try {
      res.json(
        listProjectAllocations(db, {
          projectId: req.query.projectId ? String(req.query.projectId) : undefined,
          itemId: req.query.itemId ? String(req.query.itemId) : undefined,
          includeClosed: req.query.includeClosed === 'true',
        })
      );
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.post('/inventory/allocations', (req: Request, res: Response) => {
    try {
      const b = (req.body || {}) as {
        projectId?: string;
        items?: Array<{
          itemId: string;
          quantity: number;
          lotAllocations?: Array<{ lotId: string; quantity: number }>;
          notes?: string;
        }>;
        operationId?: string;
        notes?: string;
      };
      const out = allocateStockToProject(db, {
        projectId: String(b.projectId || ''),
        items: Array.isArray(b.items) ? b.items : [],
        operationId: b.operationId ? String(b.operationId) : undefined,
        notes: b.notes ? String(b.notes) : undefined,
      });
      logChange('Tools & Components', 'update', 'inventory_allocation', String(b.projectId || ''), `Allocated ${out.allocations.length} component lot(s) to project`);
      searchIndexDirty = true;
      res.status(out.idempotentReplay ? 200 : 201).json(out);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.patch('/inventory/allocations/:id', (req: Request, res: Response) => {
    try {
      const b = (req.body || {}) as {
        newQuantity?: number;
        decreaseAction?: 'return' | 'transfer' | 'consume';
        targetToolboxId?: string | null;
        binLabel?: string;
        targetProjectId?: string;
        lotAllocations?: Array<{ lotId: string; quantity: number }>;
        notes?: string;
      };
      const updated = editAllocationQuantity(db, req.params.id, {
        newQuantity: Number(b.newQuantity),
        decreaseAction: b.decreaseAction,
        targetToolboxId: b.targetToolboxId,
        binLabel: b.binLabel,
        targetProjectId: b.targetProjectId,
        lotAllocations: b.lotAllocations,
        notes: b.notes,
      });
      searchIndexDirty = true;
      res.json(updated);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.post('/inventory/allocations/:id/return', (req: Request, res: Response) => {
    try {
      const b = (req.body || {}) as {
        quantity?: number;
        targetToolboxId?: string | null;
        binLabel?: string;
        notes?: string;
      };
      const updated = returnAllocationStock(db, req.params.id, {
        quantity: b.quantity !== undefined ? Number(b.quantity) : undefined,
        targetToolboxId: b.targetToolboxId,
        binLabel: b.binLabel,
        notes: b.notes,
      });
      searchIndexDirty = true;
      res.json(updated);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.post('/inventory/allocations/:id/transfer', (req: Request, res: Response) => {
    try {
      const b = (req.body || {}) as {
        targetProjectId?: string;
        quantity?: number;
        notes?: string;
        operationId?: string;
      };
      const out = transferAllocationToProject(db, req.params.id, {
        targetProjectId: String(b.targetProjectId || ''),
        quantity: b.quantity !== undefined ? Number(b.quantity) : undefined,
        notes: b.notes,
        operationId: b.operationId,
      });
      searchIndexDirty = true;
      res.json(out);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.post('/inventory/allocations/:id/consume', (req: Request, res: Response) => {
    try {
      const b = (req.body || {}) as { quantity?: number; notes?: string };
      const updated = consumeAllocationStock(db, req.params.id, {
        quantity: b.quantity !== undefined ? Number(b.quantity) : undefined,
        notes: b.notes,
      });
      searchIndexDirty = true;
      res.json(updated);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.post('/inventory/allocations/:id/reverse-consume', (req: Request, res: Response) => {
    try {
      const b = (req.body || {}) as {
        quantity?: number;
        restoreTo?: 'project' | 'storage';
        targetToolboxId?: string | null;
        binLabel?: string;
        notes?: string;
      };
      const updated = reverseConsumeAllocation(db, req.params.id, {
        quantity: b.quantity !== undefined ? Number(b.quantity) : undefined,
        restoreTo: b.restoreTo,
        targetToolboxId: b.targetToolboxId,
        binLabel: b.binLabel,
        notes: b.notes,
      });
      searchIndexDirty = true;
      res.json(updated);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  // Stock Movement history
  router.get('/inventory/movements', (req: Request, res: Response) => {
    try {
      const itemId = req.query.itemId ? String(req.query.itemId) : undefined;
      const limit = Math.min(500, Math.max(1, Number(req.query.limit || 100)));
      res.json(listMovements(db, itemId, limit));
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  // Bulk move items to a toolbox (or null for Unassigned)
  router.post('/inventory/bulk-move', (req: Request, res: Response) => {
    try {
      const itemIds = Array.isArray(req.body?.itemIds)
        ? req.body.itemIds.map((x: unknown) => String(x)).filter(Boolean)
        : [];
      const targetToolboxId = req.body?.targetToolboxId ? String(req.body.targetToolboxId) : null;
      const result = bulkMoveItemsToToolbox(db, itemIds, targetToolboxId);
      searchIndexDirty = true;
      res.json(result);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  // Bulk Import & Rollback (untrusted JSON / fenced JSON / CSV)
  router.post('/inventory/import/preview', (req: Request, res: Response) => {
    try {
      const b = (req.body || {}) as Record<string, unknown>;
      const formatRaw = String(b.format || 'auto');
      const format = formatRaw === 'json' || formatRaw === 'csv' ? formatRaw : 'auto';
      const result = previewInventoryImport(db, {
        rawText: String(b.rawText || ''),
        format,
        defaultToolboxId: b.defaultToolboxId ? String(b.defaultToolboxId) : null,
        defaultGroupId: b.defaultGroupId ? String(b.defaultGroupId) : null,
        currency: b.currency ? String(b.currency) : 'INR',
      });
      res.json(result);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.post('/inventory/import/commit', (req: Request, res: Response) => {
    try {
      const b = (req.body || {}) as Record<string, unknown>;
      const qModeRaw = String(b.quantityMode || 'add_qty');
      const quantityMode =
        qModeRaw === 'set_qty' || qModeRaw === 'create_new' || qModeRaw === 'skip_existing'
          ? qModeRaw
          : 'add_qty';
      const batch = commitInventoryImport(db, {
        payload: b.payload as Parameters<typeof commitInventoryImport>[1]['payload'],
        filename: b.filename ? String(b.filename) : undefined,
        quantityMode,
        defaultToolboxId: b.defaultToolboxId ? String(b.defaultToolboxId) : null,
        createNotes: b.createNotes !== false,
        allowDuplicateBatch: Boolean(b.allowDuplicateBatch),
      });
      searchIndexDirty = true;
      res.status(201).json(batch);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.get('/inventory/import/batches', (_req: Request, res: Response) => {
    try {
      res.json(listInventoryImportBatches(db));
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.post('/inventory/import/batches/:batchId/rollback', (req: Request, res: Response) => {
    try {
      const result = rollbackInventoryImport(db, req.params.batchId);
      searchIndexDirty = true;
      res.json(result);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  // Portable Export (JSON / CSV with formula injection protection)
  router.get('/inventory/export', (req: Request, res: Response) => {
    try {
      const format = String(req.query.format || 'json').toLowerCase();
      const idsRaw = req.query.ids ? String(req.query.ids) : '';
      const itemIds = idsRaw
        ? idsRaw
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean)
        : undefined;
      if (format === 'csv') {
        const csv = exportInventoryCsv(db, itemIds);
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="procurator-inventory.csv"');
        res.send(csv);
        return;
      }
      const payload = exportInventoryPortableJson(db, itemIds);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="procurator-inventory.json"');
      res.send(JSON.stringify(payload, null, 2));
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  // Single authoritative purchase transaction: updates stock + writes ONE financial_transactions row
  router.post('/inventory/purchase', (req: Request, res: Response) => {
    const idempKey = req.header('x-idempotency-key') || (req.body?.idempotencyKey ? String(req.body.idempotencyKey) : null);
    const cached = getIdempotentResponse(db, idempKey, 'POST /inventory/purchase');
    if (cached) {
      res.status(cached.statusCode).json(cached.payload);
      return;
    }

    const b = req.body as Record<string, unknown>;
    const quantity = Number(b.quantity || 0);
    const unitRatePaise = Math.round(Number(b.unitRatePaise || 0));
    if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(unitRatePaise) || unitRatePaise < 0) {
      res.status(400).json({ error: 'VALIDATION', message: 'Positive quantity and non-negative unit rate required' });
      return;
    }
    const txDate = String(b.date || todayLocalDate()).trim();
    if (!isValidLocalDate(txDate)) {
      res.status(400).json({ error: 'VALIDATION', message: 'Invalid date (expected YYYY-MM-DD)' });
      return;
    }
    const accountId = b.accountId ? String(b.accountId) : null;
    let txCurrency = 'INR';
    if (accountId) {
      const acct = db
        .prepare('SELECT id, currency, archived, deleted_at FROM money_accounts WHERE id = ?')
        .get(accountId) as { id: string; currency: string; archived: number; deleted_at: string | null } | undefined;
      if (!acct || acct.deleted_at) {
        res.status(404).json({ error: 'NOT_FOUND', message: 'Selected money account does not exist' });
        return;
      }
      if (acct.archived) {
        res.status(400).json({ error: 'ACCOUNT_ARCHIVED', message: 'Archived accounts cannot be used for new purchases.' });
        return;
      }
      txCurrency = acct.currency || 'INR';
    }
    const itemId = b.inventoryItemId ? String(b.inventoryItemId) : null;
    if (itemId) {
      const invExists = db.prepare('SELECT id FROM inventory_items WHERE id = ? AND deleted_at IS NULL').get(itemId);
      if (!invExists) {
        res.status(404).json({ error: 'NOT_FOUND', message: 'Selected inventory item does not exist' });
        return;
      }
    }

    const totalPaise = multiplyQuantityRatePaise(quantity, unitRatePaise);
    const txId = newId();
    const ts = nowIso();
    let itemName = String(b.itemName || 'Component Purchase').trim();

    db.exec('BEGIN;');
    try {
      const catRec = resolveActiveCategory(db, 'expense', {
        categoryId: b.categoryId ? String(b.categoryId) : null,
        categoryName: b.category ? String(b.category) : 'Components & Tools',
      });
      const pmRec =
        b.paymentMethod || b.paymentMethodId
          ? resolveActiveCategory(db, 'payment_method', {
              categoryId: b.paymentMethodId ? String(b.paymentMethodId) : null,
              categoryName: b.paymentMethod ? String(b.paymentMethod) : null,
            })
          : null;

      if (itemId) {
        const inv = db
          .prepare('SELECT name, quantity, toolbox_id, bin_label, item_mode FROM inventory_items WHERE id = ?')
          .get(itemId) as
          | { name: string; quantity: number; toolbox_id: string | null; bin_label: string; item_mode: string }
          | undefined;
        if (inv) {
          itemName = inv.name;
          if (b.addToStock !== false && (inv.item_mode || 'single') !== 'multiple') {
            const beforeQty = Number(inv.quantity || 0);
            const afterQty = beforeQty + quantity;
            db.prepare(
              'UPDATE inventory_items SET quantity = ?, quantity_unknown = 0, unit_price_paise = ?, price_unknown = 0, updated_at = ? WHERE id = ?'
            ).run(afterQty, unitRatePaise, ts, itemId);
            const firstLot = db
              .prepare('SELECT id, quantity FROM inventory_stock_lots WHERE item_id = ? AND deleted_at IS NULL ORDER BY created_at ASC LIMIT 1')
              .get(itemId) as { id: string; quantity: number } | undefined;
            if (firstLot) {
              db.prepare(
                "UPDATE inventory_stock_lots SET quantity = quantity + ?, unit_cost_paise = ?, price_basis = 'unit', updated_at = ? WHERE id = ?"
              ).run(quantity, unitRatePaise, ts, firstLot.id);
              syncItemTotalsFromLots(db, itemId);
            } else {
              db.prepare(
                `INSERT INTO inventory_stock_lots (
                  id, item_id, toolbox_id, bin_label, legacy_location_text, quantity, reserved_quantity,
                  unit_cost_paise, total_cost_paise, price_basis, currency, supplier, notes, created_at, updated_at, deleted_at
                ) VALUES (?, ?, ?, ?, '', ?, 0, ?, ?, 'unit', ?, '', '', ?, ?, NULL)`
              ).run(
                newId(),
                itemId,
                inv.toolbox_id || null,
                inv.bin_label || '',
                quantity,
                unitRatePaise,
                totalPaise,
                txCurrency,
                ts,
                ts
              );
            }
            recordMovement(db, {
              itemId,
              movementType: 'receive',
              deltaQuantity: quantity,
              beforeQuantity: beforeQty,
              afterQuantity: afterQty,
              toToolboxId: inv.toolbox_id || null,
              date: txDate,
              purpose: 'Purchase',
              projectId: b.projectId ? String(b.projectId) : null,
              notes: String(b.description || ''),
            });
          }
        }
      }
      db.prepare(
        `INSERT INTO financial_transactions (
          id, tx_type, date, amount_paise, account_id, to_account_id,
          category, category_id, payment_method, payment_method_id, currency,
          description, project_id, inventory_item_id, inventory_item_name_snapshot,
          quantity, unit_rate_paise, loan_id, subscription_id, created_at, updated_at, deleted_at
        ) VALUES (?, 'expense', ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, NULL)`
      ).run(
        txId,
        txDate,
        totalPaise,
        accountId,
        catRec ? catRec.name : String(b.category || 'Components & Tools'),
        catRec ? catRec.id : b.categoryId ? String(b.categoryId) : null,
        pmRec ? pmRec.name : String(b.paymentMethod || ''),
        pmRec ? pmRec.id : b.paymentMethodId ? String(b.paymentMethodId) : null,
        txCurrency,
        String(b.description || `${itemName} (${quantity} × ${(unitRatePaise / 100).toFixed(2)})`),
        b.projectId ? String(b.projectId) : null,
        itemId,
        itemName,
        quantity,
        unitRatePaise,
        ts,
        ts
      );
      const payload = { id: txId, amountPaise: totalPaise, quantity, unitRatePaise, itemName };
      saveIdempotentResponse(db, idempKey, 'POST /inventory/purchase', 201, payload);
      db.exec('COMMIT;');
      searchIndexDirty = true;
      logChange(
        'Money Manager',
        'purchase',
        'transaction',
        txId,
        `Inventory purchase "${itemName}" (${txCurrency} ${(totalPaise / 100).toFixed(2)})`,
        null,
        payload,
        false
      );
      res.status(201).json(payload);
    } catch (err) {
      db.exec('ROLLBACK;');
      if (err instanceof ServiceError) {
        handleServiceError(res, err);
        return;
      }
      throw err;
    }
  });

  router.get('/inventory/note-counts', (_req: Request, res: Response) => {
    res.json(getComponentNoteCounts(db));
  });

  router.post('/inventory', (req: Request, res: Response) => {
    try {
      const created = createInventoryItem(db, (req.body || {}) as Record<string, unknown>);
      searchIndexDirty = true;
      res.status(201).json(created);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.get('/inventory/:id', (req: Request, res: Response) => {
    try {
      const item = getInventoryItemById(db, req.params.id);
      if (!item) {
        res.status(404).json({ error: 'NOT_FOUND', message: 'Component not found' });
        return;
      }
      res.json(item);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.put('/inventory/:id', (req: Request, res: Response) => {
    try {
      const updated = updateInventoryItemFull(db, req.params.id, (req.body || {}) as Record<string, unknown>);
      searchIndexDirty = true;
      res.json(updated);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.post('/inventory/:id/adjust', (req: Request, res: Response) => {
    const existing = db.prepare('SELECT id, quantity, item_mode FROM inventory_items WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as
      | { id: string; quantity: number; item_mode: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    const delta = Number(req.body?.delta || 0);
    if (!Number.isFinite(delta)) {
      res.status(400).json({ error: 'VALIDATION', message: 'Invalid delta' });
      return;
    }
    if ((existing.item_mode || 'single') === 'multiple') {
      res.status(400).json({ error: 'INVALID_MODE', message: 'Adjust stock on individual variants, not the parent group.' });
      return;
    }
    const nextQty = Number(existing.quantity || 0) + delta;
    if (nextQty < 0) {
      res.status(400).json({ error: 'VALIDATION', message: 'Cannot reduce inventory below zero' });
      return;
    }
    try {
      const out = performStockMovement(db, req.params.id, {
        action: delta >= 0 ? 'receive' : 'consume',
        quantity: Math.abs(delta),
        purpose: req.body?.purpose ? String(req.body.purpose) : 'Quick adjust',
      });
      searchIndexDirty = true;
      res.json({ id: req.params.id, quantity: out.item.quantity });
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.post('/inventory/:id/movements', (req: Request, res: Response) => {
    try {
      const b = (req.body || {}) as Record<string, unknown>;
      const actionRaw = String(b.action || 'adjust');
      const action =
        actionRaw === 'receive' ||
        actionRaw === 'consume' ||
        actionRaw === 'move' ||
        actionRaw === 'return' ||
        actionRaw === 'adjust'
          ? actionRaw
          : 'adjust';
      const out = performStockMovement(db, req.params.id, {
        action,
        quantity: Number(b.quantity ?? 0),
        lotId: b.lotId ? String(b.lotId) : null,
        fromToolboxId: b.fromToolboxId ? String(b.fromToolboxId) : null,
        toToolboxId: b.toToolboxId !== undefined ? (b.toToolboxId ? String(b.toToolboxId) : null) : undefined,
        toBinLabel: b.toBinLabel !== undefined ? String(b.toBinLabel) : undefined,
        date: b.date ? String(b.date) : undefined,
        purpose: b.purpose ? String(b.purpose) : undefined,
        projectId: b.projectId ? String(b.projectId) : null,
        notes: b.notes ? String(b.notes) : undefined,
        allowNegative: Boolean(b.allowNegative),
      });
      searchIndexDirty = true;
      res.status(201).json(out);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.post('/inventory/:id/convert', (req: Request, res: Response) => {
    try {
      const target = String(req.body?.target || 'multiple');
      if (target === 'single') {
        const result = convertMultipleToSingle(db, req.params.id, {
          keepVariantId: req.body?.keepVariantId ? String(req.body.keepVariantId) : null,
          detachOthers: Boolean(req.body?.detachOthers),
        });
        searchIndexDirty = true;
        res.json(result);
        return;
      }
      const result = convertSingleToMultiple(db, req.params.id, req.body?.groupName ? String(req.body.groupName) : undefined);
      searchIndexDirty = true;
      res.json(result);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.delete('/inventory/:id', (req: Request, res: Response) => {
    // Deleting inventory does NOT erase historical financial_transactions or linked Notes!
    // Remove component-note associations cleanly while keeping every note and attachment intact.
    const ts = nowIso();
    const cascadeVariants = req.query.cascadeVariants !== 'false';
    db.exec('BEGIN IMMEDIATE;');
    try {
      const target = db
        .prepare('SELECT id, item_mode FROM inventory_items WHERE id = ? AND deleted_at IS NULL')
        .get(req.params.id) as { id: string; item_mode: string } | undefined;
      if (target && (target.item_mode || 'single') === 'multiple') {
        const variants = db
          .prepare('SELECT id FROM inventory_items WHERE parent_group_id = ? AND deleted_at IS NULL')
          .all(req.params.id) as Array<{ id: string }>;
        if (cascadeVariants) {
          for (const v of variants) {
            removeAllComponentNoteLinksForComponent(db, v.id);
            db.prepare('UPDATE inventory_items SET deleted_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, v.id);
            db.prepare('UPDATE inventory_stock_lots SET deleted_at = ?, updated_at = ? WHERE item_id = ?').run(ts, ts, v.id);
          }
        } else {
          db.prepare("UPDATE inventory_items SET parent_group_id = NULL, item_mode = 'single', updated_at = ? WHERE parent_group_id = ? AND deleted_at IS NULL").run(
            ts,
            req.params.id
          );
        }
      }
      removeAllComponentNoteLinksForComponent(db, req.params.id);
      db.prepare('UPDATE inventory_items SET deleted_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, req.params.id);
      db.prepare('UPDATE inventory_stock_lots SET deleted_at = ?, updated_at = ? WHERE item_id = ?').run(ts, ts, req.params.id);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
    searchIndexDirty = true;
    res.json({ deleted: true });
  });

  // --- MONEY MANAGER (EXACT INTEGER PAISE LEDGER, ACCOUNTS & TRANSACTIONS) ---
  router.get('/money/accounts', (req: Request, res: Response) => {
    const includeArchived = req.query.includeArchived !== 'false';
    res.json(listAccounts(db, { includeArchived }));
  });

  router.post('/money/accounts', (req: Request, res: Response) => {
    try {
      const created = createAccount(db, logChange, req.body as Record<string, unknown>);
      res.status(201).json(created);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.put('/money/accounts/:id', (req: Request, res: Response) => {
    try {
      const updated = updateAccount(db, logChange, req.params.id, req.body as Record<string, unknown>);
      res.json({ updated: true, account: updated });
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.get('/money/accounts/:id/impact', (req: Request, res: Response) => {
    try {
      res.json(getAccountImpact(db, req.params.id));
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.get('/money/accounts/:id/transactions', (req: Request, res: Response) => {
    try {
      res.json(getAccountTransactions(db, req.params.id));
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.post('/money/accounts/:id/reassign-preview', (req: Request, res: Response) => {
    try {
      const targetAccountId = String(req.body?.targetAccountId || '');
      res.json(previewAccountReassignment(db, req.params.id, targetAccountId));
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.delete('/money/accounts/:id', (req: Request, res: Response) => {
    try {
      type AccountDeleteMode = 'delete_empty' | 'archive' | 'reassign_and_delete' | 'cascade_delete';
      const b = (req.body || {}) as {
        mode?: AccountDeleteMode;
        targetAccountId?: string;
        confirmEmpty?: boolean;
        confirmCascade?: boolean;
        confirmNonzeroDecision?: boolean;
        nonzeroDecision?: 'transfer_opening_balance' | 'write_off_opening_balance' | 'acknowledge_removal';
      };
      const rawMode = b.mode || (req.query.mode ? String(req.query.mode) : undefined);
      const mode = rawMode as AccountDeleteMode | undefined;
      const targetAccountId =
        b.targetAccountId || (req.query.targetAccountId ? String(req.query.targetAccountId) : undefined);
      const result = deleteAccount(db, logChange, req.params.id, {
        mode,
        targetAccountId,
        confirmEmpty: b.confirmEmpty ?? req.query.confirmEmpty === 'true',
        confirmCascade: b.confirmCascade ?? req.query.confirmCascade === 'true',
        confirmNonzeroDecision: b.confirmNonzeroDecision ?? req.query.confirmNonzeroDecision === 'true',
        nonzeroDecision: b.nonzeroDecision,
      });
      res.json({ deleted: result.action !== 'archived', ...result });
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.get('/money/transactions', (req: Request, res: Response) => {
    res.json(
      listTransactions(db, {
        month: req.query.month ? String(req.query.month) : undefined,
        fromDate: req.query.fromDate ? String(req.query.fromDate) : undefined,
        toDate: req.query.toDate ? String(req.query.toDate) : undefined,
        accountId: req.query.accountId ? String(req.query.accountId) : undefined,
        txType: req.query.txType ? String(req.query.txType) : undefined,
        category: req.query.category ? String(req.query.category) : undefined,
        subcategory: req.query.subcategory ? String(req.query.subcategory) : undefined,
        paymentMethod: req.query.paymentMethod ? String(req.query.paymentMethod) : undefined,
        search: req.query.search ? String(req.query.search) : undefined,
      })
    );
  });

  router.get('/money/transactions/grouped', (req: Request, res: Response) => {
    try {
      const groupByRaw = req.query.groupBy ? String(req.query.groupBy) : 'month';
      const groupBy =
        groupByRaw === 'day' || groupByRaw === 'week' || groupByRaw === 'month' || groupByRaw === 'all'
          ? groupByRaw
          : 'month';
      const result = listGroupedTransactions(db, {
        groupBy,
        weekStart: req.query.weekStart !== undefined ? Number(req.query.weekStart) : 1,
        date: req.query.date ? String(req.query.date) : undefined,
        month: req.query.month ? String(req.query.month) : undefined,
        fromDate: req.query.fromDate ? String(req.query.fromDate) : undefined,
        toDate: req.query.toDate ? String(req.query.toDate) : undefined,
        txType: req.query.txType ? String(req.query.txType) : undefined,
        category: req.query.category ? String(req.query.category) : undefined,
        categoryId: req.query.categoryId ? String(req.query.categoryId) : undefined,
        subcategory: req.query.subcategory ? String(req.query.subcategory) : undefined,
        subcategoryId: req.query.subcategoryId ? String(req.query.subcategoryId) : undefined,
        accountId: req.query.accountId ? String(req.query.accountId) : undefined,
        paymentMethod: req.query.paymentMethod ? String(req.query.paymentMethod) : undefined,
        minAmountPaise:
          req.query.minAmountPaise !== undefined && String(req.query.minAmountPaise) !== ''
            ? Number(req.query.minAmountPaise)
            : undefined,
        maxAmountPaise:
          req.query.maxAmountPaise !== undefined && String(req.query.maxAmountPaise) !== ''
            ? Number(req.query.maxAmountPaise)
            : undefined,
        search: req.query.search ? String(req.query.search) : undefined,
        sortBy:
          req.query.sortBy === 'amount' || req.query.sortBy === 'category' ? req.query.sortBy : 'date',
        sortDir: req.query.sortDir === 'asc' ? 'asc' : 'desc',
        page: req.query.page ? Number(req.query.page) : 1,
        pageSize: req.query.pageSize ? Number(req.query.pageSize) : 200,
      });
      res.json(result);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.post('/money/transactions/bulk-reclassify', (req: Request, res: Response) => {
    try {
      const result = bulkReclassifyTransactions(db, logChange, {
        ids: Array.isArray(req.body?.ids) ? (req.body.ids as string[]) : [],
        categoryId: req.body?.categoryId ? String(req.body.categoryId) : null,
        category: req.body?.category ? String(req.body.category) : null,
        subcategoryId: req.body?.subcategoryId ? String(req.body.subcategoryId) : null,
        subcategory: req.body?.subcategory ? String(req.body.subcategory) : null,
      });
      res.json(result);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.get('/money/export', (req: Request, res: Response) => {
    try {
      const format = req.query.format === 'json' ? 'json' : 'csv';
      const groupByRaw = req.query.groupBy ? String(req.query.groupBy) : 'all';
      const groupBy =
        groupByRaw === 'day' || groupByRaw === 'week' || groupByRaw === 'month' || groupByRaw === 'all'
          ? groupByRaw
          : 'all';
      const exported = exportTransactionsData(
        db,
        {
          groupBy,
          weekStart: req.query.weekStart !== undefined ? Number(req.query.weekStart) : 1,
          date: req.query.date ? String(req.query.date) : undefined,
          month: req.query.month ? String(req.query.month) : undefined,
          fromDate: req.query.fromDate ? String(req.query.fromDate) : undefined,
          toDate: req.query.toDate ? String(req.query.toDate) : undefined,
          txType: req.query.txType ? String(req.query.txType) : undefined,
          category: req.query.category ? String(req.query.category) : undefined,
          categoryId: req.query.categoryId ? String(req.query.categoryId) : undefined,
          subcategory: req.query.subcategory ? String(req.query.subcategory) : undefined,
          subcategoryId: req.query.subcategoryId ? String(req.query.subcategoryId) : undefined,
          accountId: req.query.accountId ? String(req.query.accountId) : undefined,
          paymentMethod: req.query.paymentMethod ? String(req.query.paymentMethod) : undefined,
          search: req.query.search ? String(req.query.search) : undefined,
        },
        format
      );
      res.setHeader('Content-Type', exported.contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${exported.filename}"`);
      res.send(exported.body);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.get('/money/transactions/:id/impact', (req: Request, res: Response) => {
    try {
      res.json(getTransactionImpact(db, req.params.id));
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.post('/money/transactions', (req: Request, res: Response) => {
    const idempKey = req.header('x-idempotency-key') || (req.body?.idempotencyKey ? String(req.body.idempotencyKey) : null);
    const cached = getIdempotentResponse(db, idempKey, 'POST /money/transactions');
    if (cached) {
      res.status(cached.statusCode).json(cached.payload);
      return;
    }
    try {
      const created = createTransaction(db, logChange, req.body as Record<string, unknown>);
      saveIdempotentResponse(db, idempKey, 'POST /money/transactions', 201, created);
      res.status(201).json(created);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.put('/money/transactions/:id', (req: Request, res: Response) => {
    try {
      const updated = updateTransaction(db, logChange, req.params.id, req.body as Record<string, unknown>);
      res.json(updated);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.post('/money/transactions/:id/duplicate', (req: Request, res: Response) => {
    try {
      const duplicated = duplicateTransaction(
        db,
        logChange,
        req.params.id,
        (req.body || {}) as Record<string, unknown>
      );
      res.status(201).json(duplicated);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.post('/money/transactions/bulk-delete', (req: Request, res: Response) => {
    try {
      const ids = Array.isArray(req.body?.ids) ? (req.body.ids as string[]) : [];
      const reverseStock = Boolean(req.body?.reverseStock);
      const result = bulkDeleteTransactions(db, logChange, ids, { reverseStock });
      res.json({ deleted: true, ...result });
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.delete('/money/transactions/:id', (req: Request, res: Response) => {
    try {
      const reverseStock = req.query.reverseStock === 'true' || Boolean(req.body?.reverseStock);
      const result = deleteTransaction(db, logChange, req.params.id, { reverseStock });
      res.json(result);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  // --- LOANS (BORROWED & LENT) ---
  router.get('/money/loans', (_req, res) => {
    const rows = db.prepare('SELECT * FROM loans WHERE deleted_at IS NULL ORDER BY created_at DESC').all() as Array<
      Record<string, unknown>
    >;
    res.json(
      rows.map((r) => ({
        id: String(r.id),
        person: String(r.person),
        direction: String(r.direction),
        principalPaise: Number(r.principal_paise),
        date: String(r.date),
        dueDate: r.due_date ? String(r.due_date) : null,
        accountId: r.account_id ? String(r.account_id) : null,
        notes: String(r.notes || ''),
        repayments: parseJsonSafe(String(r.repayments_json), []),
        createdAt: String(r.created_at),
        deletedAt: null,
      }))
    );
  });

  router.post('/money/loans', (req: Request, res: Response) => {
    const b = req.body as Record<string, unknown>;
    const principalPaise = Math.round(Number(b.principalPaise || 0));
    if (!String(b.person || '').trim() || principalPaise <= 0) {
      res.status(400).json({ error: 'VALIDATION', message: 'Person and positive principal amount required' });
      return;
    }
    const id = newId();
    const ts = nowIso();
    const direction = b.direction === 'borrowed' ? 'borrowed' : 'lent';
    const accountId = b.accountId ? String(b.accountId) : null;
    let loanCurrency = 'INR';
    if (accountId) {
      const acct = db
        .prepare('SELECT id, currency, archived, deleted_at FROM money_accounts WHERE id = ?')
        .get(accountId) as { id: string; currency: string; archived: number; deleted_at: string | null } | undefined;
      if (!acct || acct.deleted_at) {
        res.status(404).json({ error: 'NOT_FOUND', message: 'Selected account does not exist' });
        return;
      }
      if (acct.archived) {
        res.status(400).json({ error: 'ACCOUNT_ARCHIVED', message: 'Archived accounts cannot be used for new loans.' });
        return;
      }
      loanCurrency = acct.currency || 'INR';
    }
    db.exec('BEGIN;');
    try {
      db.prepare(
        `INSERT INTO loans (id, person, direction, principal_paise, date, due_date, account_id, notes, repayments_json, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?, NULL)`
      ).run(
        id,
        String(b.person).trim(),
        direction,
        principalPaise,
        String(b.date || todayLocalDate()),
        b.dueDate ? String(b.dueDate) : null,
        accountId,
        String(b.notes || ''),
        ts,
        ts
      );
      // Principal disbursement affects cash/bank balance without counting as ordinary income/expense
      if (accountId && b.linkAccountMovement !== false) {
        const signedAmt = direction === 'lent' ? -principalPaise : principalPaise;
        db.prepare(
          `INSERT INTO financial_transactions (id, tx_type, date, amount_paise, account_id, category, currency, description, loan_id, created_at, updated_at, deleted_at)
           VALUES (?, 'loan_disburse', ?, ?, ?, 'Borrowed & Lent', ?, ?, ?, ?, ?, NULL)`
        ).run(
          newId(),
          String(b.date || todayLocalDate()),
          signedAmt,
          accountId,
          loanCurrency,
          `${direction === 'lent' ? 'Lent to' : 'Borrowed from'} ${String(b.person).trim()}`,
          id,
          ts,
          ts
        );
      }
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
    res.status(201).json({ id, person: String(b.person).trim(), direction, principalPaise });
  });

  router.post('/money/loans/:id/repay', (req: Request, res: Response) => {
    const existing = db.prepare('SELECT * FROM loans WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    const amountPaise = Math.round(Number(req.body?.amountPaise || 0));
    const repayments = parseJsonSafe<Array<{ amountPaise: number }>>(String(existing.repayments_json), []);
    const paidSoFar = repayments.reduce((acc, r) => acc + Number(r.amountPaise || 0), 0);
    const outstanding = Number(existing.principal_paise) - paidSoFar;
    if (amountPaise <= 0 || amountPaise > outstanding) {
      res.status(400).json({
        error: 'VALIDATION',
        message: `Repayment must be between ₹0.01 and outstanding ₹${(outstanding / 100).toFixed(2)}`,
      });
      return;
    }
    const repayAcctId = req.body?.accountId ? String(req.body.accountId) : null;
    let repayCurrency = 'INR';
    if (repayAcctId) {
      const acct = db
        .prepare('SELECT id, currency, deleted_at FROM money_accounts WHERE id = ?')
        .get(repayAcctId) as { id: string; currency: string; deleted_at: string | null } | undefined;
      if (!acct || acct.deleted_at) {
        res.status(404).json({ error: 'NOT_FOUND', message: 'Selected repayment account does not exist' });
        return;
      }
      repayCurrency = acct.currency || 'INR';
    }
    const txId = repayAcctId ? newId() : null;
    const date = String(req.body?.date || todayLocalDate());
    const ts = nowIso();
    const nextRepayments = [
      ...repayments,
      {
        id: newId(),
        date,
        amountPaise,
        accountId: repayAcctId,
        note: String(req.body?.note || ''),
        transactionId: txId,
      },
    ];
    db.exec('BEGIN;');
    try {
      db.prepare('UPDATE loans SET repayments_json = ?, updated_at = ? WHERE id = ?').run(
        JSON.stringify(nextRepayments),
        ts,
        req.params.id
      );
      if (txId && repayAcctId) {
        const direction = String(existing.direction);
        // Receiving repayment of lent money increases account; repaying borrowed money decreases account
        const signedAmt = direction === 'lent' ? amountPaise : -amountPaise;
        db.prepare(
          `INSERT INTO financial_transactions (id, tx_type, date, amount_paise, account_id, category, currency, description, loan_id, created_at, updated_at, deleted_at)
           VALUES (?, 'loan_repay', ?, ?, ?, 'Borrowed & Lent', ?, ?, ?, ?, ?, NULL)`
        ).run(
          txId,
          date,
          signedAmt,
          repayAcctId,
          repayCurrency,
          `Repayment (${direction === 'lent' ? 'from' : 'to'} ${String(existing.person)})`,
          req.params.id,
          ts,
          ts
        );
      }
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
    res.json({ repayments: nextRepayments, outstandingPaise: outstanding - amountPaise });
  });

  // --- SUBSCRIPTIONS ---
  router.get('/money/subscriptions', (_req, res) => {
    const rows = db
      .prepare('SELECT * FROM subscriptions WHERE deleted_at IS NULL ORDER BY next_renewal_date ASC')
      .all() as Array<Record<string, unknown>>;
    res.json(
      rows.map((r) => ({
        id: String(r.id),
        name: String(r.name),
        amountPaise: Number(r.amount_paise),
        recurrence: String(r.recurrence),
        nextRenewalDate: String(r.next_renewal_date),
        accountId: r.account_id ? String(r.account_id) : null,
        category: String(r.category || 'Subscription'),
        categoryId: r.category_id ? String(r.category_id) : null,
        active: Boolean(r.active),
        reminderEnabled: Boolean(r.reminder_enabled),
        createdAt: String(r.created_at),
        updatedAt: r.updated_at ? String(r.updated_at) : String(r.created_at),
        deletedAt: null,
      }))
    );
  });

  router.post('/money/subscriptions', (req: Request, res: Response) => {
    const b = req.body as Record<string, unknown>;
    const amountPaise = Math.round(Number(b.amountPaise || 0));
    if (!String(b.name || '').trim() || amountPaise <= 0) {
      res.status(400).json({ error: 'VALIDATION', message: 'Subscription name and positive amount required' });
      return;
    }
    try {
      const catRec = resolveActiveCategory(db, 'expense', {
        categoryId: b.categoryId ? String(b.categoryId) : null,
        categoryName: b.category ? String(b.category) : 'Subscription',
      });
      const acctId = b.accountId ? String(b.accountId) : null;
      if (acctId) {
        const acct = db
          .prepare('SELECT id, deleted_at FROM money_accounts WHERE id = ?')
          .get(acctId) as { id: string; deleted_at: string | null } | undefined;
        if (!acct || acct.deleted_at) {
          res.status(404).json({ error: 'NOT_FOUND', message: 'Linked account does not exist' });
          return;
        }
      }
      const id = newId();
      const ts = nowIso();
      db.prepare(
        `INSERT INTO subscriptions (id, name, amount_paise, recurrence, next_renewal_date, account_id, category, category_id, active, reminder_enabled, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, NULL)`
      ).run(
        id,
        String(b.name).trim(),
        amountPaise,
        String(b.recurrence || 'monthly'),
        String(b.nextRenewalDate || todayLocalDate()),
        acctId,
        catRec ? catRec.name : String(b.category || 'Subscription'),
        catRec ? catRec.id : b.categoryId ? String(b.categoryId) : null,
        b.reminderEnabled === false ? 0 : 1,
        ts,
        ts
      );
      res.status(201).json({ id, name: String(b.name).trim(), amountPaise });
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  router.put('/money/subscriptions/:id', (req: Request, res: Response) => {
    const existing = db.prepare('SELECT * FROM subscriptions WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    const b = req.body as Record<string, unknown>;
    try {
      const catRec =
        b.categoryId !== undefined || b.category !== undefined
          ? resolveActiveCategory(db, 'expense', {
              categoryId: b.categoryId ? String(b.categoryId) : null,
              categoryName: b.category ? String(b.category) : null,
              allowArchivedForExisting: true,
            })
          : null;
      const nextCat = catRec ? catRec.name : b.category !== undefined ? String(b.category) : String(existing.category || 'Subscription');
      const nextCatId = catRec
        ? catRec.id
        : b.categoryId !== undefined
          ? (b.categoryId ? String(b.categoryId) : null)
          : (existing.category_id as string | null);
      const nextAccountId =
        b.accountId !== undefined ? (b.accountId ? String(b.accountId) : null) : (existing.account_id as string | null);
      const ts = nowIso();
      db.prepare(
        `UPDATE subscriptions
         SET name = ?, amount_paise = ?, recurrence = ?, next_renewal_date = ?, account_id = ?, category = ?, category_id = ?, active = ?, reminder_enabled = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        b.name !== undefined ? String(b.name).trim() : String(existing.name),
        b.amountPaise !== undefined ? Math.round(Number(b.amountPaise)) : Number(existing.amount_paise),
        b.recurrence !== undefined ? String(b.recurrence) : String(existing.recurrence),
        b.nextRenewalDate !== undefined ? String(b.nextRenewalDate) : String(existing.next_renewal_date),
        nextAccountId,
        nextCat,
        nextCatId,
        b.active !== undefined ? (b.active ? 1 : 0) : Number(existing.active),
        b.reminderEnabled !== undefined ? (b.reminderEnabled ? 1 : 0) : Number(existing.reminder_enabled),
        ts,
        req.params.id
      );
      res.json({ updated: true });
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  // --- STUDY SESSIONS (STUDY LOG — ZERO DOUBLE COUNTING, ATTEMPTS ONLY) ---
  const resolveAcademicSectionId = (scopeValue: string, subjectIdValue: string | null, explicitSectionId?: string | null): string | null => {
    if (explicitSectionId) return explicitSectionId;
    if (subjectIdValue) {
      const subRow = db
        .prepare('SELECT section_id FROM academic_subjects WHERE id = ?')
        .get(subjectIdValue) as { section_id: string | null } | undefined;
      if (subRow?.section_id) return subRow.section_id;
    }
    if (scopeValue === 'semester') return 'sec-semester';
    if (scopeValue === 'gate') return 'sec-gate';
    if (scopeValue === 'others') return 'sec-others';
    if (scopeValue.startsWith('sec-') || db.prepare('SELECT id FROM study_sections WHERE id = ?').get(scopeValue)) {
      return scopeValue;
    }
    return null;
  };

  const mapStudySession = (
    r: Record<string, unknown>,
    lookups?: ReturnType<typeof buildCanonicalActivityLookupMaps>
  ) => mapSessionRecord(r, lookups, lookups ? undefined : db);

  const listStudySessionsHandler = (_req: Request, res: Response) => {
    const lookups = buildCanonicalActivityLookupMaps(db);
    const rows = db
      .prepare('SELECT * FROM study_sessions WHERE deleted_at IS NULL ORDER BY date DESC, created_at DESC')
      .all() as Array<Record<string, unknown>>;
    res.json(rows.map((r) => mapStudySession(r, lookups)));
  };

  const createStudySessionHandler = (req: Request, res: Response) => {
    const b = req.body as Record<string, unknown>;
    const resolvedCat = resolveActivityCategorySelection(db, {
      activityCategoryId: b.activityCategoryId ? String(b.activityCategoryId) : null,
      activitySubcategoryId: b.activitySubcategoryId ? String(b.activitySubcategoryId) : null,
      trackedWorkKind: b.kind ? String(b.kind) : null,
      categoryName: b.categoryName ? String(b.categoryName) : null,
    });
    const kind = resolvedCat.legacyKind;
    const startedAt = b.startedAt ? String(b.startedAt) : null;
    const endedAt = b.endedAt ? String(b.endedAt) : null;
    let durationSec = Math.max(0, Math.round(Number(b.durationSec || 0)));
    if (durationSec === 0 && startedAt && endedAt) {
      const sMs = Date.parse(startedAt);
      const eMs = Date.parse(endedAt);
      if (Number.isFinite(sMs) && Number.isFinite(eMs) && eMs > sMs) {
        durationSec = Math.floor((eMs - sMs) / 1000);
      }
    }
    const questionsAttempted =
      kind === 'problem_solving' || resolvedCat.category.relationConfig.allowQuestionsAttempted
        ? b.questionsAttempted !== null && b.questionsAttempted !== undefined
          ? Math.max(0, Math.floor(Number(b.questionsAttempted)))
          : 0
        : null;
    const id = newId();
    const ts = nowIso();
    const isManual = b.isManual === false ? 0 : 1;
    const activeSegmentsJson = Array.isArray(b.activeSegments) ? JSON.stringify(b.activeSegments) : null;
    const plannerActivityId = b.plannerActivityId ? String(b.plannerActivityId) : null;
    const revisionPlanId = b.revisionPlanId ? String(b.revisionPlanId) : null;
    const subjectId = b.subjectId ? String(b.subjectId) : null;
    const scope = String(b.scope || (resolvedCat.relationshipType === 'project' ? 'project' : 'general'));
    const sectionId = resolveAcademicSectionId(scope, subjectId, b.sectionId ? String(b.sectionId) : null);
    const description = String(b.description ?? b.summary ?? '');
    const summary = String(b.summary ?? description);

    db.prepare(
      `INSERT INTO study_sessions (
        id, kind, activity_category_id, activity_subcategory_id, date, duration_sec, questions_attempted,
        scope, section_id, subject_id, subject_name, unit_id, topic_id, topic_name,
        project_id, milestone_id, task_id, learning_item_id, resource_id, description,
        summary, difficulty, next_topic, started_at, ended_at, active_segments_json,
        is_manual, planner_activity_id, revision_plan_id, created_at, updated_at, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
    ).run(
      id,
      kind,
      resolvedCat.categoryId,
      resolvedCat.subcategoryId,
      String(b.date || todayLocalDate()),
      durationSec,
      questionsAttempted,
      scope,
      sectionId,
      subjectId,
      String(b.subjectName || ''),
      b.unitId ? String(b.unitId) : null,
      b.topicId ? String(b.topicId) : null,
      String(b.topicName || ''),
      b.projectId ? String(b.projectId) : null,
      b.milestoneId ? String(b.milestoneId) : null,
      b.taskId ? String(b.taskId) : null,
      b.learningItemId ? String(b.learningItemId) : null,
      b.resourceId ? String(b.resourceId) : null,
      description,
      summary,
      String(b.difficulty || ''),
      String(b.nextTopic || ''),
      startedAt,
      endedAt,
      activeSegmentsJson,
      isManual,
      plannerActivityId,
      revisionPlanId,
      ts,
      ts
    );
    searchIndexDirty = true;
    const lookups = buildCanonicalActivityLookupMaps(db);
    res.status(201).json(
      mapStudySession(db.prepare('SELECT * FROM study_sessions WHERE id = ?').get(id) as Record<string, unknown>, lookups)
    );
  };

  const updateStudySessionHandler = (req: Request, res: Response) => {
    const existing = db.prepare('SELECT * FROM study_sessions WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Activity session not found' });
      return;
    }
    const b = req.body as Record<string, unknown>;
    const resolvedCat =
      b.activityCategoryId !== undefined || b.activitySubcategoryId !== undefined || b.kind !== undefined
        ? resolveActivityCategorySelection(db, {
            activityCategoryId:
              b.activityCategoryId !== undefined
                ? b.activityCategoryId
                  ? String(b.activityCategoryId)
                  : null
                : (existing.activity_category_id as string | null),
            activitySubcategoryId:
              b.activitySubcategoryId !== undefined
                ? b.activitySubcategoryId
                  ? String(b.activitySubcategoryId)
                  : null
                : (existing.activity_subcategory_id as string | null),
            trackedWorkKind: b.kind !== undefined ? String(b.kind) : String(existing.kind),
          })
        : resolveActivityCategorySelection(db, {
            activityCategoryId: existing.activity_category_id ? String(existing.activity_category_id) : null,
            activitySubcategoryId: existing.activity_subcategory_id ? String(existing.activity_subcategory_id) : null,
            trackedWorkKind: String(existing.kind),
          });
    const kind = resolvedCat.legacyKind;
    const nextStartedAt =
      b.startedAt !== undefined ? (b.startedAt ? String(b.startedAt) : null) : (existing.started_at as string | null);
    const nextEndedAt =
      b.endedAt !== undefined ? (b.endedAt ? String(b.endedAt) : null) : (existing.ended_at as string | null);
    let durationSec =
      b.durationSec !== undefined ? Math.max(0, Math.round(Number(b.durationSec))) : Number(existing.duration_sec || 0);
    if (b.durationSec === undefined && (b.startedAt !== undefined || b.endedAt !== undefined) && nextStartedAt && nextEndedAt) {
      const sMs = Date.parse(nextStartedAt);
      const eMs = Date.parse(nextEndedAt);
      if (Number.isFinite(sMs) && Number.isFinite(eMs) && eMs > sMs) {
        durationSec = Math.floor((eMs - sMs) / 1000);
      }
    }
    const questionsAttempted =
      kind === 'problem_solving' || resolvedCat.category.relationConfig.allowQuestionsAttempted
        ? b.questionsAttempted !== undefined
          ? b.questionsAttempted !== null
            ? Math.max(0, Math.floor(Number(b.questionsAttempted)))
            : 0
          : existing.questions_attempted !== null
          ? Number(existing.questions_attempted)
          : 0
        : null;
    const nextScope = b.scope !== undefined ? String(b.scope) : String(existing.scope || 'general');
    const nextSubjectId =
      b.subjectId !== undefined ? (b.subjectId ? String(b.subjectId) : null) : (existing.subject_id as string | null);
    const nextSectionId =
      b.sectionId !== undefined
        ? b.sectionId
          ? String(b.sectionId)
          : null
        : resolveAcademicSectionId(nextScope, nextSubjectId, existing.section_id ? String(existing.section_id) : null);

    const nextDescription =
      b.description !== undefined
        ? String(b.description)
        : b.summary !== undefined
        ? String(b.summary)
        : String(existing.description || existing.summary || '');
    const nextSummary =
      b.summary !== undefined
        ? String(b.summary)
        : b.description !== undefined
        ? String(b.description)
        : String(existing.summary || '');
    const ts = nowIso();

    db.prepare(
      `UPDATE study_sessions SET
        kind = ?, activity_category_id = ?, activity_subcategory_id = ?, date = ?, duration_sec = ?, questions_attempted = ?,
        scope = ?, section_id = ?, subject_id = ?, subject_name = ?, unit_id = ?, topic_id = ?, topic_name = ?,
        project_id = ?, milestone_id = ?, task_id = ?, learning_item_id = ?, resource_id = ?,
        description = ?, summary = ?, difficulty = ?, next_topic = ?,
        started_at = ?, ended_at = ?, active_segments_json = ?, planner_activity_id = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      kind,
      resolvedCat.categoryId,
      resolvedCat.subcategoryId,
      b.date !== undefined ? String(b.date) : String(existing.date),
      durationSec,
      questionsAttempted,
      nextScope,
      nextSectionId,
      nextSubjectId,
      b.subjectName !== undefined ? String(b.subjectName) : String(existing.subject_name || ''),
      b.unitId !== undefined ? (b.unitId ? String(b.unitId) : null) : (existing.unit_id as string | null),
      b.topicId !== undefined ? (b.topicId ? String(b.topicId) : null) : (existing.topic_id as string | null),
      b.topicName !== undefined ? String(b.topicName) : String(existing.topic_name || ''),
      b.projectId !== undefined ? (b.projectId ? String(b.projectId) : null) : (existing.project_id as string | null),
      b.milestoneId !== undefined ? (b.milestoneId ? String(b.milestoneId) : null) : (existing.milestone_id as string | null),
      b.taskId !== undefined ? (b.taskId ? String(b.taskId) : null) : (existing.task_id as string | null),
      b.learningItemId !== undefined
        ? b.learningItemId
          ? String(b.learningItemId)
          : null
        : (existing.learning_item_id as string | null),
      b.resourceId !== undefined ? (b.resourceId ? String(b.resourceId) : null) : (existing.resource_id as string | null),
      nextDescription,
      nextSummary,
      b.difficulty !== undefined ? String(b.difficulty) : String(existing.difficulty || ''),
      b.nextTopic !== undefined ? String(b.nextTopic) : String(existing.next_topic || ''),
      nextStartedAt,
      nextEndedAt,
      b.activeSegments !== undefined
        ? Array.isArray(b.activeSegments)
          ? JSON.stringify(b.activeSegments)
          : null
        : (existing.active_segments_json as string | null),
      b.plannerActivityId !== undefined
        ? b.plannerActivityId
          ? String(b.plannerActivityId)
          : null
        : (existing.planner_activity_id as string | null),
      ts,
      req.params.id
    );
    searchIndexDirty = true;
    const lookups = buildCanonicalActivityLookupMaps(db);
    res.json(
      mapStudySession(
        db.prepare('SELECT * FROM study_sessions WHERE id = ?').get(req.params.id) as Record<string, unknown>,
        lookups
      )
    );
  };

  const deleteStudySessionHandler = (req: Request, res: Response) => {
    db.prepare('UPDATE study_sessions SET deleted_at = ?, updated_at = ? WHERE id = ?').run(nowIso(), nowIso(), req.params.id);
    searchIndexDirty = true;
    res.json({ deleted: true });
  };

  const bulkDeleteStudySessionsHandler = (req: Request, res: Response) => {
    const ids = Array.isArray(req.body?.ids) ? (req.body.ids as string[]).map(String).filter(Boolean) : [];
    if (ids.length === 0) {
      res.json({ deleted: 0 });
      return;
    }
    const ts = nowIso();
    const placeholders = ids.map(() => '?').join(', ');
    const r = db
      .prepare(`UPDATE study_sessions SET deleted_at = ?, updated_at = ? WHERE deleted_at IS NULL AND id IN (${placeholders})`)
      .run(ts, ts, ...ids);
    searchIndexDirty = true;
    res.json({ deleted: Number(r.changes || 0) });
  };

  router.get('/study-sessions', listStudySessionsHandler);
  router.post('/study-sessions', createStudySessionHandler);
  router.post('/study-sessions/bulk-delete', bulkDeleteStudySessionsHandler);
  router.put('/study-sessions/:id', updateStudySessionHandler);
  router.delete('/study-sessions/:id', deleteStudySessionHandler);

  // Canonical Activity Log API aliases
  router.get('/activity-sessions', listStudySessionsHandler);
  router.post('/activity-sessions', createStudySessionHandler);
  router.post('/activity-sessions/bulk-delete', bulkDeleteStudySessionsHandler);
  router.put('/activity-sessions/:id', updateStudySessionHandler);
  router.delete('/activity-sessions/:id', deleteStudySessionHandler);

  router.get('/activity-log/export/csv', (req: Request, res: Response) => {
    const lookups = buildCanonicalActivityLookupMaps(db);
    const clauses = ['deleted_at IS NULL'];
    const params: Array<string> = [];
    if (typeof req.query.categoryId === 'string' && req.query.categoryId && req.query.categoryId !== 'all') {
      clauses.push('(activity_category_id = ? OR activity_subcategory_id = ?)');
      params.push(req.query.categoryId, req.query.categoryId);
    }
    if (typeof req.query.from === 'string' && req.query.from) {
      clauses.push('date >= ?');
      params.push(req.query.from);
    }
    if (typeof req.query.to === 'string' && req.query.to) {
      clauses.push('date <= ?');
      params.push(req.query.to);
    }
    const rows = db
      .prepare(`SELECT * FROM study_sessions WHERE ${clauses.join(' AND ')} ORDER BY date DESC, created_at DESC`)
      .all(...params) as Array<Record<string, unknown>>;
    const mapped = rows.map((r) => mapStudySession(r, lookups));
    const csv = serializeActivityLogCsv(mapped);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="procurator-activity-log-${todayLocalDate()}.csv"`);
    res.send(csv);
  });

  // --- REVISION & REVIEW ---
  const mapRevision = (
    r: Record<string, unknown>,
    canonicalMaps?: { subjectNames: Map<string, string>; unitTitles: Map<string, string>; sectionNames?: Map<string, string> }
  ) => {
    const subjectId = r.subject_id ? String(r.subject_id) : null;
    const topicId = r.topic_id ? String(r.topic_id) : null;
    const scope = String(r.scope);
    const sectionId = r.section_id
      ? String(r.section_id)
      : scope === 'semester'
      ? 'sec-semester'
      : scope === 'gate'
      ? 'sec-gate'
      : scope === 'others'
      ? 'sec-others'
      : null;
    const sectionName =
      (sectionId && canonicalMaps?.sectionNames?.get(sectionId)) ||
      canonicalMaps?.sectionNames?.get(scope) ||
      null;
    return {
      id: String(r.id),
      scope,
      sectionId,
      sectionName,
      subjectId,
      subjectName: (subjectId && canonicalMaps?.subjectNames.get(subjectId)) || String(r.subject_name || ''),
      topicId,
      topicName: (topicId && canonicalMaps?.unitTitles.get(topicId)) || String(r.topic_name),
      firstStudiedDate: String(r.first_studied_date),
      offsets: parseJsonSafe<number[]>(String(r.offsets_json), [15, 30, 37, 44, 51, 58]),
      eligibleDays: parseJsonSafe<number[]>(String(r.eligible_days_json), [5, 6, 0]),
      occurrences: parseJsonSafe<Array<Record<string, unknown>>>(String(r.occurrences_json), []),
      createdAt: String(r.created_at),
      deletedAt: null,
      reminderEnabled: Boolean(r.reminder_enabled),
      reminderTime: r.reminder_time ? String(r.reminder_time) : null,
      advanceMinutes: Number(r.advance_minutes || 0),
      preciseTiming: Boolean(r.precise_timing),
    };
  };

  router.get('/revisions', (_req, res) => {
    const maps = buildCanonicalAcademicMaps(db);
    const rows = db
      .prepare('SELECT * FROM revision_plans WHERE deleted_at IS NULL ORDER BY created_at DESC')
      .all() as Array<Record<string, unknown>>;
    res.json(rows.map((r) => mapRevision(r, maps)));
  });

  router.post('/revisions', (req: Request, res: Response) => {
    const idempKey = req.header('x-idempotency-key') || (req.body?.idempotencyKey ? String(req.body.idempotencyKey) : null);
    const cached = getIdempotentResponse(db, idempKey, 'POST /revisions');
    if (cached) {
      res.status(cached.statusCode).json(cached.payload);
      return;
    }

    const b = req.body as Record<string, unknown>;
    const topicName = String(b.topicName || '').trim();
    if (!topicName) {
      res.status(400).json({ error: 'VALIDATION', message: 'Topic name is required' });
      return;
    }
    const firstStudiedDate = String(b.firstStudiedDate || todayLocalDate()).trim();
    if (!isValidLocalDate(firstStudiedDate)) {
      res.status(400).json({ error: 'VALIDATION', message: 'Invalid firstStudiedDate (expected YYYY-MM-DD)' });
      return;
    }
    const reminderEnabled = Boolean(b.reminderEnabled);
    const rawReminderTime = b.reminderTime ? String(b.reminderTime).trim() : null;
    if (reminderEnabled && rawReminderTime && !isValidHHMM(rawReminderTime)) {
      res.status(400).json({ error: 'VALIDATION', message: 'Invalid reminderTime (expected HH:MM)' });
      return;
    }
    const reminderTime = reminderEnabled ? rawReminderTime || '09:00' : isValidHHMM(rawReminderTime) ? rawReminderTime : null;
    const advanceMinutes = Math.max(0, Math.min(1440, Math.round(Number(b.advanceMinutes || 0))));
    const preciseTiming = Boolean(b.preciseTiming);

    const subjectId = b.subjectId ? String(b.subjectId) : null;
    const topicId = b.topicId ? String(b.topicId) : null;

    // Duplicate-cycle guard unless caller explicitly sets allowNewCycle: true
    if (!b.allowNewCycle) {
      const existingPlans = topicId
        ? (db
            .prepare('SELECT id, occurrences_json FROM revision_plans WHERE topic_id = ? AND deleted_at IS NULL')
            .all(topicId) as Array<{ id: string; occurrences_json: string }>)
        : subjectId
        ? (db
            .prepare(
              'SELECT id, occurrences_json FROM revision_plans WHERE subject_id = ? AND LOWER(topic_name) = LOWER(?) AND deleted_at IS NULL'
            )
            .all(subjectId, topicName) as Array<{ id: string; occurrences_json: string }>)
        : [];
      const activeCycle = existingPlans.find((p) => {
        const occs = parseJsonSafe<Array<{ completed?: boolean }>>(p.occurrences_json, []);
        return occs.some((o) => !o.completed);
      });
      if (activeCycle) {
        res.status(409).json({
          error: 'DUPLICATE_REVISION_CYCLE',
          existingPlanId: activeCycle.id,
          message: 'An active revision cycle already exists for this topic. Pass allowNewCycle: true to start another.',
        });
        return;
      }
    }

    const prefs = getPreferences();
    const offsets = Array.isArray(b.offsets)
      ? (b.offsets as number[])
      : prefs.revisionDefaultOffsets;
    const eligibleDays = Array.isArray(b.eligibleDays)
      ? (b.eligibleDays as number[])
      : prefs.revisionEligibleDays;
    const occurrences = buildRevisionOccurrences(firstStudiedDate, offsets, eligibleDays);
    const id = newId();
    const ts = nowIso();
    const scope = String(b.scope || 'semester');
    const sectionId = resolveAcademicSectionId(scope, subjectId, b.sectionId ? String(b.sectionId) : null);

    db.exec('BEGIN;');
    try {
      db.prepare(
        `INSERT INTO revision_plans (id, scope, section_id, subject_id, subject_name, topic_id, topic_name, first_studied_date, offsets_json, eligible_days_json, occurrences_json, reminder_enabled, reminder_time, advance_minutes, precise_timing, created_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
      ).run(
        id,
        scope,
        sectionId,
        subjectId,
        String(b.subjectName || ''),
        topicId,
        topicName,
        firstStudiedDate,
        JSON.stringify(offsets),
        JSON.stringify(eligibleDays),
        JSON.stringify(occurrences),
        reminderEnabled ? 1 : 0,
        reminderTime,
        advanceMinutes,
        preciseTiming ? 1 : 0,
        ts
      );
      if (b.alsoAddReminder && occurrences.length > 0) {
        const firstOcc = occurrences[0];
        db.prepare(
          `INSERT INTO reminders (
            id, title, date, time, recurrence, active_start_hour, active_end_hour, interval_hours, enabled,
            snoozed_until, last_dismissed_date, source_type, source_id, source_occurrence_id, timing_mode, offset_minutes,
            cancel_on_complete, missed_policy, suppressed_reason, created_at, deleted_at
          ) VALUES (?, ?, ?, ?, 'once', 8, 22, 1, 1, NULL, NULL, 'revision', ?, ?, 'relative', 0, 1, 'mark_missed', NULL, ?, NULL)`
        ).run(
          newId(),
          `Revise: ${topicName}`,
          firstOcc.scheduledDate,
          isValidHHMM(b.reminderTime) ? String(b.reminderTime) : '09:00',
          id,
          `rev:${firstOcc.index}`,
          ts
        );
      }
      const maps = buildCanonicalAcademicMaps(db);
      const created = mapRevision(
        db.prepare('SELECT * FROM revision_plans WHERE id = ?').get(id) as Record<string, unknown>,
        maps
      );
      saveIdempotentResponse(db, idempKey, 'POST /revisions', 201, created);
      db.exec('COMMIT;');
      safeReconcileSchedules();
      res.status(201).json(created);
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  });

  router.post('/revisions/:id/complete', (req: Request, res: Response) => {
    const existing = db.prepare('SELECT * FROM revision_plans WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    const maps = buildCanonicalAcademicMaps(db);
    const plan = mapRevision(existing, maps);
    const idx = Number(req.body?.occurrenceIndex);
    const targetOcc = plan.occurrences.find((occ) => Number(occ.index) === idx);
    if (!targetOcc) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Revision occurrence not found' });
      return;
    }
    // Idempotency guard: if this occurrence was already completed, do NOT insert a duplicate study_sessions row!
    if (Boolean(targetOcc.completed)) {
      res.json({ ...plan, alreadyCompleted: true });
      return;
    }

    const recallRating = req.body?.recallRating ? Number(req.body.recallRating) : null;
    const durationMin = req.body?.durationMin ? Math.max(0, Number(req.body.durationMin)) : null;
    const completedDate = isValidLocalDate(req.body?.date) ? String(req.body.date) : todayLocalDate();
    const ts = nowIso();

    const updatedOccs = plan.occurrences.map((occ) =>
      Number(occ.index) === idx
        ? { ...occ, completed: true, completedAt: ts, recallRating, durationMin }
        : occ
    );

    db.exec('BEGIN;');
    try {
      db.prepare('UPDATE revision_plans SET occurrences_json = ? WHERE id = ?').run(
        JSON.stringify(updatedOccs),
        req.params.id
      );

      if (durationMin && durationMin > 0) {
        db.prepare(
          `INSERT INTO study_sessions (
            id, kind, activity_category_id, activity_subcategory_id, date, duration_sec, questions_attempted, scope, section_id, subject_id, subject_name,
            topic_id, topic_name, description, summary, difficulty, next_topic, is_manual, revision_plan_id, created_at, updated_at, deleted_at
          ) VALUES (?, 'revision', 'act-cat-revision', NULL, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, '', '', 1, ?, ?, ?, NULL)`
        ).run(
          newId(),
          completedDate,
          durationMin * 60,
          plan.scope,
          plan.sectionId,
          plan.subjectId,
          plan.subjectName,
          plan.topicId,
          plan.topicName,
          `Revision #${idx}`,
          `Revision #${idx}`,
          req.params.id,
          ts,
          ts
        );
      }

      // Suppress occurrence-specific reminder if any
      db.prepare(
        `UPDATE reminders SET enabled = 0, suppressed_reason = 'source_completed'
         WHERE source_type = 'revision' AND source_id = ? AND source_occurrence_id = ? AND deleted_at IS NULL`
      ).run(req.params.id, `rev:${idx}`);

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    safeReconcileSchedules();
    res.json(
      mapRevision(db.prepare('SELECT * FROM revision_plans WHERE id = ?').get(req.params.id) as Record<string, unknown>, maps)
    );
  });

  router.put('/revisions/:id/schedule', (req: Request, res: Response) => {
    const existing = db.prepare('SELECT * FROM revision_plans WHERE id = ?').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    const maps = buildCanonicalAcademicMaps(db);
    const plan = mapRevision(existing, maps);
    const offsets = Array.isArray(req.body?.offsets) ? (req.body.offsets as number[]) : plan.offsets;
    const eligibleDays = Array.isArray(req.body?.eligibleDays) ? (req.body.eligibleDays as number[]) : plan.eligibleDays;
    const reminderEnabled =
      req.body?.reminderEnabled !== undefined ? Boolean(req.body.reminderEnabled) : Boolean(existing.reminder_enabled);
    const rawReminderTime =
      req.body?.reminderTime !== undefined
        ? req.body.reminderTime
          ? String(req.body.reminderTime).trim()
          : null
        : existing.reminder_time
        ? String(existing.reminder_time)
        : null;
    if (reminderEnabled && rawReminderTime && !isValidHHMM(rawReminderTime)) {
      res.status(400).json({ error: 'VALIDATION', message: 'Invalid reminderTime (expected HH:MM)' });
      return;
    }
    const reminderTime = reminderEnabled ? rawReminderTime || '09:00' : isValidHHMM(rawReminderTime) ? rawReminderTime : null;
    const advanceMinutes =
      req.body?.advanceMinutes !== undefined
        ? Math.max(0, Math.min(1440, Math.round(Number(req.body.advanceMinutes || 0))))
        : Number(existing.advance_minutes || 0);
    const preciseTiming =
      req.body?.preciseTiming !== undefined ? Boolean(req.body.preciseTiming) : Boolean(existing.precise_timing);

    const updatedOccs = buildRevisionOccurrences(
      plan.firstStudiedDate,
      offsets,
      eligibleDays,
      plan.occurrences as unknown as Parameters<typeof buildRevisionOccurrences>[3]
    );
    db.prepare(
      'UPDATE revision_plans SET offsets_json = ?, eligible_days_json = ?, occurrences_json = ?, reminder_enabled = ?, reminder_time = ?, advance_minutes = ?, precise_timing = ? WHERE id = ?'
    ).run(
      JSON.stringify(offsets),
      JSON.stringify(eligibleDays),
      JSON.stringify(updatedOccs),
      reminderEnabled ? 1 : 0,
      reminderTime,
      advanceMinutes,
      preciseTiming ? 1 : 0,
      req.params.id
    );
    safeReconcileSchedules();
    res.json(
      mapRevision(db.prepare('SELECT * FROM revision_plans WHERE id = ?').get(req.params.id) as Record<string, unknown>, maps)
    );
  });

  router.delete('/revisions/:id', (req: Request, res: Response) => {
    db.exec('BEGIN;');
    try {
      db.prepare('UPDATE revision_plans SET deleted_at = ? WHERE id = ?').run(nowIso(), req.params.id);
      suppressRemindersForDeletedSource(db, 'revision', req.params.id);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
    safeReconcileSchedules();
    res.json({ deleted: true });
  });

  // --- PERIOD REVIEWS ---
  router.get('/reviews', (_req, res) => {
    const rows = db.prepare('SELECT * FROM period_reviews ORDER BY updated_at DESC').all() as Array<
      Record<string, unknown>
    >;
    res.json(
      rows.map((r) => ({
        id: String(r.id),
        periodType: String(r.period_type),
        periodKey: String(r.period_key),
        periodLabel: String(r.period_label),
        whatWentWell: String(r.what_went_well || ''),
        obstacles: String(r.obstacles || ''),
        nextImprovements: String(r.next_improvements || ''),
        metricsSnapshot: parseJsonSafe(r.metrics_snapshot_json as string | null, null),
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
      }))
    );
  });

  router.post('/reviews', (req: Request, res: Response) => {
    const b = req.body as Record<string, unknown>;
    const ts = nowIso();
    const id = newId();
    db.prepare(
      `INSERT INTO period_reviews (id, period_type, period_key, period_label, what_went_well, obstacles, next_improvements, metrics_snapshot_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(period_type, period_key) DO UPDATE SET
         period_label = excluded.period_label,
         what_went_well = excluded.what_went_well,
         obstacles = excluded.obstacles,
         next_improvements = excluded.next_improvements,
         metrics_snapshot_json = excluded.metrics_snapshot_json,
         updated_at = excluded.updated_at`
    ).run(
      id,
      String(b.periodType || 'daily'),
      String(b.periodKey || todayLocalDate()),
      String(b.periodLabel || todayLocalDate()),
      String(b.whatWentWell || ''),
      String(b.obstacles || ''),
      String(b.nextImprovements || ''),
      b.metricsSnapshot ? JSON.stringify(b.metricsSnapshot) : null,
      ts,
      ts
    );
    res.status(201).json({ saved: true });
  });

  // --- RESOURCES ---
  const mapResource = (r: Record<string, unknown>) => ({
    id: String(r.id),
    category: String(r.category),
    categoryId: r.category_id ? String(r.category_id) : null,
    title: String(r.title),
    url: String(r.url),
    description: String(r.description || ''),
    tags: parseJsonSafe<string[]>(String(r.tags_json), []),
    pinned: Boolean(r.pinned),
    showInImportantLinks: Boolean(r.show_in_important_links),
    createdAt: String(r.created_at),
    updatedAt: r.updated_at ? String(r.updated_at) : String(r.created_at),
    deletedAt: null,
  });

  router.get('/resources', (_req, res) => {
    const rows = db
      .prepare('SELECT * FROM resources WHERE deleted_at IS NULL ORDER BY pinned DESC, created_at DESC')
      .all() as Array<Record<string, unknown>>;
    res.json(rows.map(mapResource));
  });

  router.post('/resources', (req: Request, res: Response) => {
    const b = req.body as Record<string, unknown>;
    if (!String(b.title || '').trim() || !isSafeHttpUrl(String(b.url || ''))) {
      res.status(400).json({ error: 'VALIDATION', message: 'Title and valid http/https URL required' });
      return;
    }
    const id = newId();
    const ts = nowIso();
    const showInLinks = Boolean(b.showInImportantLinks);
    db.exec('BEGIN;');
    try {
      const catRec = resolveActiveCategory(db, 'resources', {
        categoryId: b.categoryId ? String(b.categoryId) : null,
        categoryName: b.category ? String(b.category) : 'Websites',
      });
      db.prepare(
        `INSERT INTO resources (id, category, category_id, title, url, description, tags_json, pinned, show_in_important_links, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
      ).run(
        id,
        catRec ? catRec.name : String(b.category || 'Websites'),
        catRec ? catRec.id : b.categoryId ? String(b.categoryId) : null,
        String(b.title).trim(),
        String(b.url).trim(),
        String(b.description || ''),
        JSON.stringify(Array.isArray(b.tags) ? b.tags : []),
        b.pinned ? 1 : 0,
        showInLinks ? 1 : 0,
        ts,
        ts
      );
      if (showInLinks) {
        db.prepare('INSERT INTO important_links (id, title, url, resource_id, created_at) VALUES (?, ?, ?, ?, ?)').run(
          newId(),
          String(b.title).trim(),
          String(b.url).trim(),
          id,
          ts
        );
      }
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      if (err instanceof ServiceError) {
        handleServiceError(res, err);
        return;
      }
      throw err;
    }
    res.status(201).json(
      mapResource(db.prepare('SELECT * FROM resources WHERE id = ?').get(id) as Record<string, unknown>)
    );
  });

  router.put('/resources/:id', (req: Request, res: Response) => {
    const existing = db.prepare('SELECT * FROM resources WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    const b = req.body as Record<string, unknown>;
    const title = b.title !== undefined ? String(b.title).trim() : String(existing.title);
    const url = b.url !== undefined ? String(b.url).trim() : String(existing.url);
    if (!isSafeHttpUrl(url)) {
      res.status(400).json({ error: 'VALIDATION', message: 'Valid http/https URL required' });
      return;
    }
    const showInLinks =
      b.showInImportantLinks !== undefined ? Boolean(b.showInImportantLinks) : Boolean(existing.show_in_important_links);
    const ts = nowIso();
    db.exec('BEGIN;');
    try {
      const catRec =
        b.categoryId !== undefined || b.category !== undefined
          ? resolveActiveCategory(db, 'resources', {
              categoryId: b.categoryId ? String(b.categoryId) : null,
              categoryName: b.category ? String(b.category) : null,
              allowArchivedForExisting: true,
            })
          : null;
      const nextCat = catRec ? catRec.name : b.category !== undefined ? String(b.category) : String(existing.category);
      const nextCatId = catRec
        ? catRec.id
        : b.categoryId !== undefined
          ? (b.categoryId ? String(b.categoryId) : null)
          : (existing.category_id as string | null);

      db.prepare(
        `UPDATE resources SET category = ?, category_id = ?, title = ?, url = ?, description = ?, tags_json = ?, pinned = ?, show_in_important_links = ?, updated_at = ? WHERE id = ?`
      ).run(
        nextCat,
        nextCatId,
        title,
        url,
        b.description !== undefined ? String(b.description) : String(existing.description),
        b.tags !== undefined ? JSON.stringify(b.tags) : String(existing.tags_json),
        b.pinned !== undefined ? (b.pinned ? 1 : 0) : Number(existing.pinned),
        showInLinks ? 1 : 0,
        ts,
        req.params.id
      );
      // Sync Important Links reference atomically
      const existingLink = db.prepare('SELECT id FROM important_links WHERE resource_id = ?').get(req.params.id) as
        | { id: string }
        | undefined;
      if (showInLinks && !existingLink) {
        db.prepare('INSERT INTO important_links (id, title, url, resource_id, created_at) VALUES (?, ?, ?, ?, ?)').run(
          newId(),
          title,
          url,
          req.params.id,
          ts
        );
      } else if (showInLinks && existingLink) {
        db.prepare('UPDATE important_links SET title = ?, url = ? WHERE id = ?').run(title, url, existingLink.id);
      } else if (!showInLinks && existingLink) {
        db.prepare('DELETE FROM important_links WHERE id = ?').run(existingLink.id);
      }
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      if (err instanceof ServiceError) {
        handleServiceError(res, err);
        return;
      }
      throw err;
    }
    res.json(mapResource(db.prepare('SELECT * FROM resources WHERE id = ?').get(req.params.id) as Record<string, unknown>));
  });

  router.delete('/resources/:id', (req: Request, res: Response) => {
    const ts = nowIso();
    db.exec('BEGIN;');
    try {
      db.prepare('UPDATE resources SET deleted_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, req.params.id);
      // Remove Home Important Links mirror atomically; Recycle Bin restore re-adds it if show_in_important_links = 1
      db.prepare('DELETE FROM important_links WHERE resource_id = ?').run(req.params.id);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
    res.json({ deleted: true });
  });

  // --- GENERAL NOTES & SHARED CHILD NOTE ENGINE (PART V) ---
  const defaultNoteDoc = (): NoteDocumentPayload => ({
    schemaVersion: 2,
    flowHtml: '',
    writingRegions: [],
    objects: [],
    canvasWidth: 1120,
    canvasHeight: 760,
  });

  const hydrateNote = (r: Record<string, unknown>): NoteRecord => {
    const contentId = String(r.shared_content_id || '');
    const contentRow = contentId
      ? (db
          .prepare('SELECT document_json, plain_text, revision, updated_at FROM shared_note_contents WHERE id = ?')
          .get(contentId) as
          | { document_json: string; plain_text: string; revision: number; updated_at: string }
          | undefined)
      : undefined;

    let parsedRawDoc: Partial<NoteDocumentPayload> = defaultNoteDoc();
    if (contentRow?.document_json) {
      try {
        const parsed = JSON.parse(contentRow.document_json) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          parsedRawDoc = parsed as Partial<NoteDocumentPayload>;
        } else {
          parsedRawDoc = {
            ...defaultNoteDoc(),
            corruptedBlocks: [
              {
                id: `corrupt-doc-${String(r.id)}`,
                reason: 'Note document payload was not a valid JSON object.',
                rawRecord: parsed,
              },
            ],
          };
        }
      } catch {
        parsedRawDoc = {
          ...defaultNoteDoc(),
          corruptedBlocks: [
            {
              id: `corrupt-json-${String(r.id)}`,
              reason: 'Stored note JSON could not be parsed cleanly.',
              rawRecord: String(contentRow.document_json).slice(0, 8192),
            },
          ],
        };
      }
    }

    const doc = normalizeNoteDocument(parsedRawDoc);

    // Hydrate any promoted textboxes from their authoritative shared_note_contents!
    const resolvedObjects: NoteCanvasObject[] = (doc.objects || []).map((obj) => {
      if (obj.kind === 'textbox' && obj.sharedContentId) {
        const sharedChild = db
          .prepare('SELECT document_json FROM shared_note_contents WHERE id = ?')
          .get(obj.sharedContentId) as { document_json: string } | undefined;
        if (sharedChild) {
          const childDoc = normalizeNoteDocument(
            parseJsonSafe<NoteDocumentPayload>(sharedChild.document_json, defaultNoteDoc())
          );
          return {
            ...obj,
            htmlContent: childDoc.flowHtml,
          };
        }
      }
      return obj;
    });

    return {
      id: String(r.id),
      title: String(r.title || 'Untitled Note'),
      folderId: r.folder_id ? String(r.folder_id) : null,
      pinned: Boolean(r.pinned),
      parentNoteId: r.parent_note_id ? String(r.parent_note_id) : null,
      parentBoxId: r.parent_box_id ? String(r.parent_box_id) : null,
      sharedContentId: contentId,
      document: { ...doc, objects: resolvedObjects },
      plainTextExcerpt: String(contentRow?.plain_text || '').slice(0, 220),
      revision: Number(contentRow?.revision || 1),
      createdAt: String(r.created_at || nowIso()),
      updatedAt: String(contentRow?.updated_at || r.updated_at || nowIso()),
      deletedAt: r.deleted_at ? String(r.deleted_at) : null,
    };
  };

  // Repeatable, transactional workspace note repair with automatic pre-repair verified backup
  router.post('/workspace/repair-notes', (_req: Request, res: Response) => {
    const noteRows = db
      .prepare('SELECT id, shared_content_id FROM notes WHERE deleted_at IS NULL')
      .all() as Array<{ id: string; shared_content_id: string | null }>;

    const pendingUpdates: Array<{
      noteId: string;
      contentId: string;
      createContentRow: boolean;
      normalizedJson: string;
      plainText: string;
      repairedObjects: number;
      preservedCorrupted: number;
    }> = [];

    for (const row of noteRows) {
      const contentId = row.shared_content_id && String(row.shared_content_id).trim() ? String(row.shared_content_id) : newId();
      const contentRow = db
        .prepare('SELECT document_json FROM shared_note_contents WHERE id = ?')
        .get(contentId) as { document_json: string } | undefined;

      if (!contentRow) {
        const emptyDoc = defaultNoteDoc();
        pendingUpdates.push({
          noteId: row.id,
          contentId,
          createContentRow: true,
          normalizedJson: JSON.stringify(emptyDoc),
          plainText: '',
          repairedObjects: 0,
          preservedCorrupted: 0,
        });
        continue;
      }

      let parsedRaw: unknown = null;
      let parseFailed = false;
      try {
        parsedRaw = JSON.parse(contentRow.document_json);
      } catch {
        parseFailed = true;
      }

      const candidateRaw: Partial<NoteDocumentPayload> =
        !parseFailed && parsedRaw && typeof parsedRaw === 'object' && !Array.isArray(parsedRaw)
          ? (parsedRaw as Partial<NoteDocumentPayload>)
          : {
              ...defaultNoteDoc(),
              corruptedBlocks: [
                {
                  id: `corrupt-json-${row.id}`,
                  reason: 'Legacy stored note JSON was malformed.',
                  rawRecord: parseFailed ? String(contentRow.document_json).slice(0, 8192) : parsedRaw,
                },
              ],
            };

      const normalized = normalizeNoteDocument(candidateRaw);
      const normalizedJson = JSON.stringify(normalized);
      const rawObjArr = Array.isArray((candidateRaw as { objects?: unknown }).objects)
        ? ((candidateRaw as { objects?: unknown[] }).objects || [])
        : [];
      const hadInvalidOrDuplicate =
        parseFailed ||
        rawObjArr.some((o) => !o || typeof o !== 'object' || typeof (o as { id?: unknown }).id !== 'string' || !String((o as { id?: unknown }).id).trim()) ||
        new Set(
          rawObjArr
            .filter((o): o is { id: string } => Boolean(o && typeof o === 'object' && typeof (o as { id?: unknown }).id === 'string'))
            .map((o) => o.id.trim())
        ).size !==
          rawObjArr.filter((o) => Boolean(o && typeof o === 'object' && typeof (o as { id?: unknown }).id === 'string')).length ||
        (normalized.corruptedBlocks?.length || 0) > 0;

      if (hadInvalidOrDuplicate && normalizedJson !== contentRow.document_json) {
        pendingUpdates.push({
          noteId: row.id,
          contentId,
          createContentRow: false,
          normalizedJson,
          plainText: extractNotePlainText(normalized),
          repairedObjects: normalized.objects.length,
          preservedCorrupted: normalized.corruptedBlocks?.length || 0,
        });
      }
    }

    if (pendingUpdates.length === 0) {
      res.json({
        repaired: false,
        repairedNotesCount: 0,
        preservedCorruptedBlocks: 0,
        backupFileName: null,
      });
      return;
    }

    // Back up before modifying any persisted note row
    const savedBackup = createVerifiedBackupFile(store, 'full', 'pre-note-repair');
    const ts = nowIso();

    db.exec('BEGIN;');
    try {
      for (const upd of pendingUpdates) {
        if (upd.createContentRow) {
          db.prepare(
            'INSERT INTO shared_note_contents (id, document_json, plain_text, revision, updated_at) VALUES (?, ?, ?, 1, ?)'
          ).run(upd.contentId, upd.normalizedJson, upd.plainText, ts);
          db.prepare('UPDATE notes SET shared_content_id = ?, updated_at = ? WHERE id = ?').run(
            upd.contentId,
            ts,
            upd.noteId
          );
        } else {
          db.prepare(
            'UPDATE shared_note_contents SET document_json = ?, plain_text = ?, revision = revision + 1, updated_at = ? WHERE id = ?'
          ).run(upd.normalizedJson, upd.plainText, ts, upd.contentId);
        }
      }
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    res.json({
      repaired: true,
      repairedNotesCount: pendingUpdates.length,
      preservedCorruptedBlocks: pendingUpdates.reduce((acc, u) => acc + u.preservedCorrupted, 0),
      backupFileName: savedBackup.filename,
    });
  });

  router.get('/notes/folders', (_req, res) => {
    const rows = db
      .prepare(
        `SELECT id, name, parent_id as parentId, COALESCE(archived, 0) as archived,
                created_at as createdAt, COALESCE(updated_at, created_at) as updatedAt
         FROM note_folders WHERE deleted_at IS NULL ORDER BY archived ASC, name ASC`
      )
      .all() as Array<Record<string, unknown>>;
    res.json(rows.map((r) => ({ ...r, archived: Boolean(r.archived) })));
  });

  router.post('/notes/folders', (req: Request, res: Response) => {
    const name = String(req.body?.name || '').trim();
    if (!name) {
      res.status(400).json({ error: 'VALIDATION', message: 'Folder name required' });
      return;
    }
    const parentId = req.body?.parentId ? String(req.body.parentId) : null;
    if (parentId) {
      const parentRow = db
        .prepare('SELECT id, deleted_at FROM note_folders WHERE id = ?')
        .get(parentId) as { id: string; deleted_at: string | null } | undefined;
      if (!parentRow || parentRow.deleted_at) {
        res.status(404).json({ error: 'NOT_FOUND', message: 'Parent note folder not found' });
        return;
      }
    }
    const dup = db
      .prepare(
        "SELECT id FROM note_folders WHERE COALESCE(parent_id, '') = ? AND LOWER(name) = LOWER(?) AND deleted_at IS NULL"
      )
      .get(parentId || '', name);
    if (dup) {
      res.status(409).json({ error: 'NAME_CONFLICT', message: `A folder named "${name}" already exists here.` });
      return;
    }
    const id = newId();
    const ts = nowIso();
    db.prepare(
      'INSERT INTO note_folders (id, name, parent_id, archived, created_at, updated_at, deleted_at) VALUES (?, ?, ?, 0, ?, ?, NULL)'
    ).run(id, name, parentId, ts, ts);
    res.status(201).json({ id, name, parentId, archived: false, createdAt: ts, updatedAt: ts });
  });

  router.put('/notes/folders/:id', (req: Request, res: Response) => {
    const existing = db
      .prepare('SELECT * FROM note_folders WHERE id = ? AND deleted_at IS NULL')
      .get(req.params.id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Note folder not found' });
      return;
    }
    const name = req.body?.name !== undefined ? String(req.body.name).trim() : String(existing.name);
    if (!name) {
      res.status(400).json({ error: 'VALIDATION', message: 'Folder name required' });
      return;
    }
    const parentId =
      req.body?.parentId !== undefined
        ? req.body.parentId
          ? String(req.body.parentId)
          : null
        : (existing.parent_id as string | null);

    if (parentId) {
      if (parentId === req.params.id) {
        res.status(400).json({ error: 'FOLDER_CYCLE', message: 'A folder cannot be moved into itself.' });
        return;
      }
      const parentRow = db
        .prepare('SELECT id, deleted_at FROM note_folders WHERE id = ?')
        .get(parentId) as { id: string; deleted_at: string | null } | undefined;
      if (!parentRow || parentRow.deleted_at) {
        res.status(404).json({ error: 'NOT_FOUND', message: 'Destination parent folder not found.' });
        return;
      }
      let cur: string | null = parentId;
      const seen = new Set<string>();
      while (cur && !seen.has(cur)) {
        if (cur === req.params.id) {
          res.status(400).json({ error: 'FOLDER_CYCLE', message: 'Cannot move a folder inside one of its subfolders.' });
          return;
        }
        seen.add(cur);
        const anc = db
          .prepare('SELECT parent_id FROM note_folders WHERE id = ?')
          .get(cur) as { parent_id: string | null } | undefined;
        cur = anc?.parent_id ?? null;
      }
    }

    const dup = db
      .prepare(
        "SELECT id FROM note_folders WHERE COALESCE(parent_id, '') = ? AND LOWER(name) = LOWER(?) AND deleted_at IS NULL AND id != ?"
      )
      .get(parentId || '', name, req.params.id);
    if (dup) {
      res.status(409).json({ error: 'NAME_CONFLICT', message: `A folder named "${name}" already exists here.` });
      return;
    }

    const archived = req.body?.archived !== undefined ? (req.body.archived ? 1 : 0) : Number(existing.archived || 0);
    const ts = nowIso();
    db.prepare('UPDATE note_folders SET name = ?, parent_id = ?, archived = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL').run(
      name,
      parentId,
      archived,
      ts,
      req.params.id
    );
    res.json({ id: req.params.id, name, parentId, archived: Boolean(archived), updatedAt: ts });
  });

  router.delete('/notes/folders/:id', (req: Request, res: Response) => {
    const result = softDeleteNoteFolder(db, req.params.id, logChange);
    res.json({ deleted: true, ...result });
  });

  router.get('/notes', (_req, res) => {
    const rows = db
      .prepare('SELECT * FROM notes WHERE deleted_at IS NULL ORDER BY pinned DESC, updated_at DESC')
      .all() as Array<Record<string, unknown>>;
    res.json(rows.map(hydrateNote));
  });

  router.get('/notes/:id', (req: Request, res: Response) => {
    const row = db.prepare('SELECT * FROM notes WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Note not found' });
      return;
    }
    res.json(hydrateNote(row));
  });

  router.post('/notes', (req: Request, res: Response) => {
    const b = req.body as Record<string, unknown>;
    const noteId = newId();
    const contentId = newId();
    const ts = nowIso();
    const title = String(b.title || 'Untitled Note').trim() || 'Untitled Note';
    const doc = b.document ? normalizeNoteDocument(b.document as NoteDocumentPayload) : defaultNoteDoc();
    const plainText = extractNotePlainText(doc);

    db.exec('BEGIN;');
    try {
      db.prepare(
        'INSERT INTO shared_note_contents (id, document_json, plain_text, revision, updated_at) VALUES (?, ?, ?, 1, ?)'
      ).run(contentId, JSON.stringify(doc), plainText, ts);
      db.prepare(
        `INSERT INTO notes (id, title, folder_id, pinned, parent_note_id, parent_box_id, shared_content_id, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, NULL, NULL, ?, ?, ?, NULL)`
      ).run(noteId, title, b.folderId ? String(b.folderId) : null, b.pinned ? 1 : 0, contentId, ts, ts);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    const created = hydrateNote(db.prepare('SELECT * FROM notes WHERE id = ?').get(noteId) as Record<string, unknown>);
    res.status(201).json(created);
  });

  router.put('/notes/:id', (req: Request, res: Response) => {
    const existing = db.prepare('SELECT * FROM notes WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Note not found' });
      return;
    }
    const b = req.body as Partial<NoteRecord> & { expectedRevision?: number; editedBoxIds?: string[] };
    const contentId = String(existing.shared_content_id || newId());
    const contentRow = db
      .prepare('SELECT document_json, revision FROM shared_note_contents WHERE id = ?')
      .get(contentId) as { document_json: string; revision: number } | undefined;

    // Optimistic concurrency guard: reject stale save overwriting newer revision
    if (contentRow && b.expectedRevision !== undefined && b.expectedRevision < contentRow.revision) {
      res.status(409).json({
        code: 'RECORD_CONFLICT',
        error: 'CONFLICT',
        message: 'This note was updated elsewhere. Choose whether to keep your edits or reload the latest revision.',
        currentRevision: contentRow.revision,
        expectedRevision: b.expectedRevision,
        retryable: false,
        latest: hydrateNote(existing),
      });
      return;
    }

    const noteOpId = newId();
    const ts = nowIso();
    const nextTitle = b.title !== undefined ? b.title.trim() || 'Untitled Note' : String(existing.title);
    const nextFolderId = b.folderId !== undefined ? b.folderId : (existing.folder_id as string | null);
    const nextPinned = b.pinned !== undefined ? (b.pinned ? 1 : 0) : Number(existing.pinned);

    db.exec('BEGIN;');
    try {
      db.prepare(
        `UPDATE notes
         SET title = ?, folder_id = ?, pinned = ?, shared_content_id = ?,
             last_origin = 'human_gui', last_operation_id = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        nextTitle,
        nextFolderId,
        nextPinned,
        contentId,
        noteOpId,
        ts,
        req.params.id
      );

      if (b.document) {
        const editedSet = new Set(Array.isArray(b.editedBoxIds) ? b.editedBoxIds : []);
        const normalizedIncoming = normalizeNoteDocument(b.document);
        // Preserve any previously stored corruptedBlocks if incoming save did not explicitly carry them
        let preservedCorrupted = normalizedIncoming.corruptedBlocks || [];
        if (preservedCorrupted.length === 0 && contentRow?.document_json) {
          const prevDoc = normalizeNoteDocument(parseJsonSafe<NoteDocumentPayload>(contentRow.document_json, defaultNoteDoc()));
          if (prevDoc.corruptedBlocks && prevDoc.corruptedBlocks.length > 0) {
            preservedCorrupted = prevDoc.corruptedBlocks;
          }
        }

        // Persist any explicitly edited promoted box content into its single authoritative shared_note_contents!
        const sanitizedObjects = normalizedIncoming.objects.map((obj) => {
          if (obj.kind === 'textbox' && obj.sharedContentId) {
            if (editedSet.has(obj.id)) {
              const childRow = db
                .prepare('SELECT document_json, revision FROM shared_note_contents WHERE id = ?')
                .get(obj.sharedContentId) as { document_json: string; revision: number } | undefined;
              if (childRow) {
                const childDoc = normalizeNoteDocument(
                  parseJsonSafe<NoteDocumentPayload>(childRow.document_json, defaultNoteDoc())
                );
                const updatedChildDoc: NoteDocumentPayload = {
                  ...childDoc,
                  flowHtml: obj.htmlContent || '',
                };
                const childPlain = [
                  stripHtmlToPlainText(updatedChildDoc.flowHtml),
                  ...(updatedChildDoc.objects || []).map((co) => `${co.title} ${stripHtmlToPlainText(co.htmlContent || '')}`),
                ].join(' ');
                db.prepare(
                  'UPDATE shared_note_contents SET document_json = ?, plain_text = ?, revision = revision + 1, updated_at = ? WHERE id = ?'
                ).run(JSON.stringify(updatedChildDoc), childPlain.trim(), ts, obj.sharedContentId);
              }
            }
            // Do not duplicate stale body copy in parent JSON; authoritative source is shared_note_contents
            return { ...obj, htmlContent: '' };
          }
          return obj;
        });

        const storedDoc: NoteDocumentPayload = normalizeNoteDocument({
          ...normalizedIncoming,
          objects: sanitizedObjects,
          ...(preservedCorrupted.length > 0 ? { corruptedBlocks: preservedCorrupted } : {}),
        });
        const plainText = extractNotePlainText(normalizedIncoming);
        if (contentRow) {
          db.prepare(
            'UPDATE shared_note_contents SET document_json = ?, plain_text = ?, revision = revision + 1, updated_at = ? WHERE id = ?'
          ).run(JSON.stringify(storedDoc), plainText, ts, contentId);
        } else {
          db.prepare(
            'INSERT INTO shared_note_contents (id, document_json, plain_text, revision, updated_at) VALUES (?, ?, ?, 1, ?)'
          ).run(contentId, JSON.stringify(storedDoc), plainText, ts);
        }
      }

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    const hydratedNote = hydrateNote(db.prepare('SELECT * FROM notes WHERE id = ?').get(req.params.id) as Record<string, unknown>);
    logChange('Notes', 'update', 'note', req.params.id, `Updated note "${nextTitle}"`);
    globalOperationCoordinator.emit({
      type: 'note.updated',
      module: 'notes',
      entityType: 'note',
      entityId: req.params.id,
      origin: 'human_gui',
      operationId: noteOpId,
      summary: `Updated note "${nextTitle}"`,
    });
    res.json(hydratedNote);
  });

  // CRITICAL PART V.10: Idempotent transactional promotion of a Text Box into a Shared Child Note!
  router.post('/notes/:id/promote-box', (req: Request, res: Response) => {
    const parentNote = db.prepare('SELECT * FROM notes WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!parentNote) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Parent note not found' });
      return;
    }
    const boxId = String(req.body?.boxId || '');
    const parentContentId = String(parentNote.shared_content_id);
    const parentContentRow = db
      .prepare('SELECT document_json FROM shared_note_contents WHERE id = ?')
      .get(parentContentId) as { document_json: string };
    const parentDoc = parseJsonSafe<NoteDocumentPayload>(parentContentRow.document_json, defaultNoteDoc());
    const box = (parentDoc.objects || []).find((o) => o.id === boxId && o.kind === 'textbox');
    if (!box) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Text box not found in note' });
      return;
    }

    // Idempotent check: if already promoted, return the exact same child note!
    if (box.childNoteId && box.sharedContentId) {
      const existingChild = db
        .prepare('SELECT * FROM notes WHERE id = ? AND deleted_at IS NULL')
        .get(box.childNoteId) as Record<string, unknown> | undefined;
      if (existingChild) {
        res.json({
          childNote: hydrateNote(existingChild),
          parentNote: hydrateNote(parentNote),
          alreadyExisted: true,
        });
        return;
      }
    }

    // Cycle check: prevent circular containment
    const childNoteId = newId();
    const sharedContentId = newId();
    const ts = nowIso();
    const initialChildDoc: NoteDocumentPayload = {
      schemaVersion: 2,
      flowHtml: box.htmlContent || '',
      objects: [],
      canvasWidth: 1120,
      canvasHeight: 760,
    };

    db.exec('BEGIN;');
    try {
      db.prepare(
        'INSERT INTO shared_note_contents (id, document_json, plain_text, revision, updated_at) VALUES (?, ?, ?, 1, ?)'
      ).run(sharedContentId, JSON.stringify(initialChildDoc), stripHtmlToPlainText(box.htmlContent || ''), ts);

      db.prepare(
        `INSERT INTO notes (id, title, folder_id, pinned, parent_note_id, parent_box_id, shared_content_id, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?, NULL)`
      ).run(
        childNoteId,
        (box.title || 'Sub-note').trim(),
        parentNote.folder_id ? String(parentNote.folder_id) : null,
        req.params.id,
        boxId,
        sharedContentId,
        ts,
        ts
      );

      const updatedObjects = parentDoc.objects.map((o) =>
        o.id === boxId ? { ...o, sharedContentId, childNoteId, htmlContent: '' } : o
      );
      db.prepare(
        'UPDATE shared_note_contents SET document_json = ?, revision = revision + 1, updated_at = ? WHERE id = ?'
      ).run(JSON.stringify({ ...parentDoc, objects: updatedObjects }), ts, parentContentId);

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    const childNote = hydrateNote(
      db.prepare('SELECT * FROM notes WHERE id = ?').get(childNoteId) as Record<string, unknown>
    );
    const updatedParent = hydrateNote(
      db.prepare('SELECT * FROM notes WHERE id = ?').get(req.params.id) as Record<string, unknown>
    );
    res.status(201).json({ childNote, parentNote: updatedParent, alreadyExisted: false });
  });

  // Detach a shared child note into an independent copy
  router.post('/notes/:id/detach-child', (req: Request, res: Response) => {
    const childNote = db.prepare('SELECT * FROM notes WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!childNote || !childNote.parent_note_id) {
      res.status(400).json({ error: 'VALIDATION', message: 'Note is not an attached shared child note' });
      return;
    }
    const oldContentId = String(childNote.shared_content_id);
    const oldContent = db
      .prepare('SELECT document_json, plain_text FROM shared_note_contents WHERE id = ?')
      .get(oldContentId) as { document_json: string; plain_text: string };
    const newContentId = newId();
    const ts = nowIso();

    db.exec('BEGIN;');
    try {
      // Deep copy content for independent child note
      db.prepare(
        'INSERT INTO shared_note_contents (id, document_json, plain_text, revision, updated_at) VALUES (?, ?, ?, 1, ?)'
      ).run(newContentId, oldContent.document_json, oldContent.plain_text, ts);

      db.prepare('UPDATE notes SET shared_content_id = ?, parent_note_id = NULL, parent_box_id = NULL, updated_at = ? WHERE id = ?').run(
        newContentId,
        ts,
        req.params.id
      );

      // Copy current flowHtml back into parent box as local content and clear reference
      const parent = db.prepare('SELECT shared_content_id FROM notes WHERE id = ?').get(String(childNote.parent_note_id)) as
        | { shared_content_id: string }
        | undefined;
      if (parent) {
        const pContent = db
          .prepare('SELECT document_json FROM shared_note_contents WHERE id = ?')
          .get(parent.shared_content_id) as { document_json: string };
        const pDoc = parseJsonSafe<NoteDocumentPayload>(pContent.document_json, defaultNoteDoc());
        const oldDoc = parseJsonSafe<NoteDocumentPayload>(oldContent.document_json, defaultNoteDoc());
        const nextObjs = (pDoc.objects || []).map((o) =>
          o.id === String(childNote.parent_box_id)
            ? { ...o, sharedContentId: null, childNoteId: null, htmlContent: oldDoc.flowHtml }
            : o
        );
        db.prepare('UPDATE shared_note_contents SET document_json = ?, revision = revision + 1, updated_at = ? WHERE id = ?').run(
          JSON.stringify({ ...pDoc, objects: nextObjs }),
          ts,
          parent.shared_content_id
        );
      }
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    res.json(hydrateNote(db.prepare('SELECT * FROM notes WHERE id = ?').get(req.params.id) as Record<string, unknown>));
  });

  // Deletion protection for referenced shared child notes
  router.delete('/notes/:id', (req: Request, res: Response) => {
    const existing = db.prepare('SELECT * FROM notes WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    const force = req.query.force === '1';
    if (existing.parent_note_id && !force) {
      const parentAlive = db
        .prepare('SELECT id, title FROM notes WHERE id = ? AND deleted_at IS NULL')
        .get(String(existing.parent_note_id)) as { id: string; title: string } | undefined;
      if (parentAlive) {
        res.status(409).json({
          error: 'CONFLICT',
          message: `This shared child note is still linked from "${parentAlive.title}". Detach it first or confirm force deletion.`,
          parentNoteId: parentAlive.id,
        });
        return;
      }
    }
    const origPath = buildNoteFolderPath(db, existing.folder_id ? String(existing.folder_id) : null);
    db.prepare('UPDATE notes SET deleted_at = ?, original_folder_id = ?, original_path = ? WHERE id = ?').run(
      nowIso(),
      existing.folder_id ? String(existing.folder_id) : null,
      origPath,
      req.params.id
    );
    const historyId = logChange('Notes', 'delete', 'note', req.params.id, `Moved note "${String(existing.title)}" to Recycle Bin`);
    res.json({ deleted: true, historyId });
  });

  // --- TOOLS & COMPONENTS <-> CANONICAL NOTES INTEGRATION ---
  router.get('/inventory/:id/notes', (req: Request, res: Response) => {
    const result = listLinkedNotesForComponent(db, req.params.id);
    if (!result.ok) {
      const fail = result as { ok: false; status: number; error: string; message: string };
      res.status(fail.status).json({ error: fail.error, message: fail.message });
      return;
    }
    res.json(result.items);
  });

  router.post('/inventory/:id/notes/create', (req: Request, res: Response) => {
    const b = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const result = createAndLinkNoteForComponent(db, req.params.id, {
      title: typeof b.title === 'string' ? b.title : undefined,
      folderId: typeof b.folderId === 'string' ? b.folderId : null,
      pinned: Boolean(b.pinned),
      document: b.document && typeof b.document === 'object' ? (b.document as Partial<NoteDocumentPayload>) : null,
    });
    if (!result.ok) {
      const fail = result as { ok: false; status: number; error: string; message: string };
      res.status(fail.status).json({ error: fail.error, message: fail.message });
      return;
    }
    searchIndexDirty = true;
    const noteRow = db.prepare('SELECT * FROM notes WHERE id = ?').get(result.noteId) as Record<string, unknown>;
    const note = hydrateNote(noteRow);
    res.status(201).json({ note, linkId: result.linkId, createdAt: result.createdAt });
  });

  router.post('/inventory/:id/notes/link', (req: Request, res: Response) => {
    const b = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const rawIds = Array.isArray(b.noteIds)
      ? b.noteIds
      : typeof b.noteId === 'string'
      ? [b.noteId]
      : [];
    const result = linkNotesToComponent(db, req.params.id, rawIds);
    if (!result.ok) {
      const fail = result as { ok: false; status: number; error: string; message: string };
      res.status(fail.status).json({ error: fail.error, message: fail.message });
      return;
    }
    res.json(result);
  });

  router.delete('/inventory/:id/notes/:noteId', (req: Request, res: Response) => {
    const result = unlinkNoteFromComponent(db, req.params.id, req.params.noteId);
    if (!result.ok) {
      const fail = result as { ok: false; status: number; error: string; message: string };
      res.status(fail.status).json({ error: fail.error, message: fail.message });
      return;
    }
    res.json(result);
  });

  router.get('/notes/:id/components', (req: Request, res: Response) => {
    const result = listLinkedComponentsForNote(db, req.params.id);
    if (!result.ok) {
      const fail = result as { ok: false; status: number; error: string; message: string };
      res.status(fail.status).json({ error: fail.error, message: fail.message });
      return;
    }
    res.json(result.items);
  });

  const collectReferencedNoteFileIds = (doc: NoteDocumentPayload, noteId: string): string[] => {
    const ids = new Set<string>();
    const scanHtml = (html?: string) => {
      if (!html) return;
      const urlRe = /\/api\/files\/([a-zA-Z0-9._-]+)\/content/g;
      let m: RegExpExecArray | null;
      while ((m = urlRe.exec(html)) !== null) {
        ids.add(m[1]);
      }
      const attrRe = /data-pr-file-id=["']([a-zA-Z0-9._-]+)["']/gi;
      while ((m = attrRe.exec(html)) !== null) {
        ids.add(m[1]);
      }
    };
    scanHtml(doc.flowHtml);
    for (const r of doc.writingRegions || []) scanHtml(r.htmlContent);
    for (const o of doc.objects || []) {
      if (o.imageFileId) ids.add(String(o.imageFileId));
      scanHtml(o.imageUrl);
      scanHtml(o.url);
      scanHtml(o.htmlContent);
    }
    const ownedRows = db
      .prepare(
        `SELECT id FROM managed_files WHERE owner_type = 'note' AND owner_id = ? AND category = 'images' AND deleted_at IS NULL`
      )
      .all(noteId) as Array<{ id: string }>;
    for (const r of ownedRows) ids.add(r.id);
    return Array.from(ids);
  };

  router.post('/notes/:id/images', upload.single('file'), (req: Request, res: Response) => {
    const noteId = req.params.id;
    const cleanup = () => {
      try {
        if (req.file?.path && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      } catch {
        // ignore
      }
    };
    if (isVaultEntityId(db, noteId)) {
      cleanup();
      res.status(403).json({
        error: 'VAULT_ISOLATION',
        message: 'Use Safe Notes vault attachment routes for encrypted note images.',
      });
      return;
    }
    const noteRow = db.prepare('SELECT id FROM notes WHERE id = ? AND deleted_at IS NULL').get(noteId) as
      | { id: string }
      | undefined;
    if (!noteRow) {
      cleanup();
      res.status(404).json({ error: 'NOT_FOUND', message: 'Note not found' });
      return;
    }
    if (!req.file) {
      res.status(400).json({ error: 'VALIDATION', message: 'Image file is required.' });
      return;
    }
    if (typeof req.file.size === 'number' && req.file.size > NOTE_IMAGE_MAX_BYTES) {
      cleanup();
      res.status(400).json({
        error: 'IMAGE_TOO_LARGE',
        message: `Image exceeds the ${Math.round(NOTE_IMAGE_MAX_BYTES / (1024 * 1024))} MiB per-image limit.`,
      });
      return;
    }
    const bytes = fs.readFileSync(req.file.path);
    cleanup();
    const inspected = inspectImageBinary(bytes, req.file.mimetype || undefined);
    if (!inspected.ok) {
      res.status(400).json({
        error: inspected.code,
        message: inspected.message,
      });
      return;
    }
    const detectedMime = inspected.mimeType;
    const fileId = newId();
    const origBase =
      sanitizeSingleSegmentName(path.basename(req.file.originalname || `image${inspected.extension}`)) ||
      `image${inspected.extension}`;
    const displayName = generateKeepBothName(origBase, 'file', (cand) =>
      Boolean(
        db
          .prepare(
            `SELECT id FROM managed_files WHERE owner_type = 'note' AND owner_id = ? AND category = 'images' AND LOWER(display_name) = LOWER(?) AND deleted_at IS NULL`
          )
          .get(noteId, cand)
      )
    );
    const safeExt = inspected.extension;
    const storageKey = path.posix.join('notes-attachments', `${fileId}${safeExt}`);
    const destPath = resolveSafeManagedPath(store.paths.filesDir, storageKey);
    const stagedTempPath = `${destPath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    // Stage to temporary file first, then atomically rename and commit DB metadata cleanly
    let movedToDest = false;
    try {
      fs.writeFileSync(stagedTempPath, bytes);
      fs.renameSync(stagedTempPath, destPath);
      movedToDest = true;
      const checksum = crypto.createHash('sha256').update(bytes).digest('hex');
      const ts = nowIso();
      db.prepare(
        `INSERT INTO managed_files (id, owner_type, owner_id, category, material_category_id, folder_id, display_name, mime_type, size_bytes, storage_key, checksum, favorite, tags_json, created_at, updated_at, deleted_at)
         VALUES (?, 'note', ?, 'images', NULL, NULL, ?, ?, ?, ?, ?, 0, '[]', ?, ?, NULL)`
      ).run(fileId, noteId, displayName, detectedMime, bytes.length, storageKey, checksum, ts, ts);

      res.status(201).json({
        id: fileId,
        ownerType: 'note',
        ownerId: noteId,
        category: 'images',
        folderId: null,
        displayName,
        mimeType: detectedMime,
        sizeBytes: bytes.length,
        storageKey,
        checksum,
        naturalWidth: inspected.width,
        naturalHeight: inspected.height,
        url: `/api/files/${fileId}/content`,
        createdAt: ts,
        updatedAt: ts,
        deletedAt: null,
      });
    } catch (err) {
      try {
        if (fs.existsSync(stagedTempPath)) fs.unlinkSync(stagedTempPath);
      } catch {
        // ignore cleanup error
      }
      if (movedToDest) {
        try {
          if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
        } catch {
          // ignore cleanup error
        }
      }
      throw err;
    }
  });

  const isPrivateOrLocalIpAddress = (ipRaw: string): boolean => {
    const ip = ipRaw.replace(/^\[|\]$/g, '').toLowerCase();
    const version = net.isIP(ip);
    if (version === 4) {
      const parts = ip.split('.').map((n) => Number(n));
      if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
      if (parts[0] === 0 || parts[0] === 10 || parts[0] === 127) return true;
      if (parts[0] === 169 && parts[1] === 254) return true;
      if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
      if (parts[0] === 192 && parts[1] === 168) return true;
      if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
      if (parts[0] >= 224) return true;
      return false;
    }
    if (version === 6) {
      if (ip === '::' || ip === '::1') return true;
      if (ip.startsWith('fc') || ip.startsWith('fd')) return true; // ULA fc00::/7
      if (ip.startsWith('fe8') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb')) return true; // link-local fe80::/10
      if (ip.startsWith('::ffff:')) {
        return isPrivateOrLocalIpAddress(ip.slice('::ffff:'.length));
      }
      return false;
    }
    return true;
  };

  // Strictly user-triggered remote image import (never invoked automatically on paste)
  router.post('/notes/:id/images/import-url', async (req: Request, res: Response) => {
    const noteId = req.params.id;
    if (isVaultEntityId(db, noteId)) {
      res.status(403).json({
        error: 'VAULT_ISOLATION',
        message: 'Remote image import is disabled for Safe Notes vault entries.',
      });
      return;
    }
    const noteRow = db.prepare('SELECT id FROM notes WHERE id = ? AND deleted_at IS NULL').get(noteId) as
      | { id: string }
      | undefined;
    if (!noteRow) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Note not found' });
      return;
    }
    const rawUrl = String(req.body?.url || '').trim();
    if (!isSafeHttpUrl(rawUrl)) {
      res.status(400).json({
        error: 'INVALID_URL',
        message: 'Only public http:// or https:// image URLs can be imported.',
      });
      return;
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawUrl);
    } catch {
      res.status(400).json({ error: 'INVALID_URL', message: 'Invalid image URL.' });
      return;
    }
    const host = parsedUrl.hostname.toLowerCase();
    if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
      res.status(403).json({ error: 'BLOCKED_HOST', message: 'Local network URLs cannot be imported automatically.' });
      return;
    }

    try {
      const resolved = await dns.promises.lookup(host, { all: true });
      if (!resolved.length || resolved.some((entry) => isPrivateOrLocalIpAddress(entry.address))) {
        res.status(403).json({
          error: 'BLOCKED_HOST',
          message: 'Private or local network addresses cannot be imported. Copy the image pixels or attach the local file instead.',
        });
        return;
      }
    } catch {
      res.status(502).json({
        error: 'REMOTE_INACCESSIBLE',
        message: 'Could not reach the image host. Right-click the image in your browser, choose Copy Image, and press Ctrl+V, or attach a local image file.',
      });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const upstream = await fetch(parsedUrl.href, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          Accept: 'image/png,image/jpeg,image/webp,image/gif,image/bmp;q=0.9,*/*;q=0.1',
        },
      });
      if (!upstream.ok) {
        res.status(502).json({
          error: 'REMOTE_INACCESSIBLE',
          message: `The remote server returned HTTP ${upstream.status}. Right-click the image in your browser, choose Copy Image and press Ctrl+V, or choose a local file.`,
        });
        return;
      }
      // Re-verify final redirected URL host
      if (upstream.url) {
        try {
          const finalUrl = new URL(upstream.url);
          if (finalUrl.protocol !== 'http:' && finalUrl.protocol !== 'https:') {
            res.status(403).json({ error: 'BLOCKED_SCHEME', message: 'Redirected to an unsupported URL scheme.' });
            return;
          }
          const finalLookups = await dns.promises.lookup(finalUrl.hostname, { all: true });
          if (!finalLookups.length || finalLookups.some((entry) => isPrivateOrLocalIpAddress(entry.address))) {
            res.status(403).json({ error: 'BLOCKED_HOST', message: 'Redirected to a private or local network address.' });
            return;
          }
        } catch {
          res.status(502).json({ error: 'REMOTE_INACCESSIBLE', message: 'Could not verify redirected image host.' });
          return;
        }
      }

      const contentLen = Number(upstream.headers.get('content-length') || '0');
      if (contentLen > NOTE_IMAGE_MAX_BYTES) {
        res.status(400).json({
          error: 'IMAGE_TOO_LARGE',
          message: `Image exceeds the ${Math.round(NOTE_IMAGE_MAX_BYTES / (1024 * 1024))} MiB per-image limit.`,
        });
        return;
      }

      const chunks: Buffer[] = [];
      let totalBytes = 0;
      if (upstream.body) {
        const reader = upstream.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            totalBytes += value.byteLength;
            if (totalBytes > NOTE_IMAGE_MAX_BYTES) {
              reader.cancel().catch(() => {});
              res.status(400).json({
                error: 'IMAGE_TOO_LARGE',
                message: `Image exceeds the ${Math.round(NOTE_IMAGE_MAX_BYTES / (1024 * 1024))} MiB per-image limit.`,
              });
              return;
            }
            chunks.push(Buffer.from(value));
          }
        }
      } else {
        const arr = new Uint8Array(await upstream.arrayBuffer());
        totalBytes = arr.byteLength;
        chunks.push(Buffer.from(arr));
      }

      const bytes = Buffer.concat(chunks);
      const inspected = inspectImageBinary(bytes, undefined);
      if (!inspected.ok) {
        res.status(400).json({
          error: inspected.code,
          message: `${inspected.message} If the site requires sign-in or blocks direct downloads, copy the image pixels (Copy Image → Ctrl+V) or save and attach the file.`,
        });
        return;
      }

      const fileId = newId();
      const rawPathName = path.basename(parsedUrl.pathname || '').replace(/\.[^.]+$/, '');
      const baseName = sanitizeSingleSegmentName(rawPathName || 'imported-image') || 'imported-image';
      const origBase = `${baseName}${inspected.extension}`;
      const displayName = generateKeepBothName(origBase, 'file', (cand) =>
        Boolean(
          db
            .prepare(
              `SELECT id FROM managed_files WHERE owner_type = 'note' AND owner_id = ? AND category = 'images' AND LOWER(display_name) = LOWER(?) AND deleted_at IS NULL`
            )
            .get(noteId, cand)
        )
      );
      const storageKey = path.posix.join('notes-attachments', `${fileId}${inspected.extension}`);
      const destPath = resolveSafeManagedPath(store.paths.filesDir, storageKey);
      const stagedTempPath = `${destPath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      let moved = false;
      try {
        fs.writeFileSync(stagedTempPath, bytes);
        fs.renameSync(stagedTempPath, destPath);
        moved = true;
        const checksum = crypto.createHash('sha256').update(bytes).digest('hex');
        const ts = nowIso();
        db.prepare(
          `INSERT INTO managed_files (id, owner_type, owner_id, category, material_category_id, folder_id, display_name, mime_type, size_bytes, storage_key, checksum, favorite, tags_json, created_at, updated_at, deleted_at)
           VALUES (?, 'note', ?, 'images', NULL, NULL, ?, ?, ?, ?, ?, 0, '[]', ?, ?, NULL)`
        ).run(fileId, noteId, displayName, inspected.mimeType, bytes.length, storageKey, checksum, ts, ts);

        res.status(201).json({
          id: fileId,
          ownerType: 'note',
          ownerId: noteId,
          category: 'images',
          folderId: null,
          displayName,
          mimeType: inspected.mimeType,
          sizeBytes: bytes.length,
          storageKey,
          checksum,
          naturalWidth: inspected.width,
          naturalHeight: inspected.height,
          url: `/api/files/${fileId}/content`,
          createdAt: ts,
          updatedAt: ts,
          deletedAt: null,
        });
      } catch (writeErr) {
        try {
          if (fs.existsSync(stagedTempPath)) fs.unlinkSync(stagedTempPath);
        } catch {
          // ignore
        }
        if (moved) {
          try {
            if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
          } catch {
            // ignore
          }
        }
        throw writeErr;
      }
    } catch (err) {
      const msg =
        err instanceof Error && err.name === 'AbortError'
          ? 'Timed out while downloading the remote image.'
          : 'Could not import the remote image (it may require sign-in or block direct requests).';
      res.status(502).json({
        error: 'REMOTE_INACCESSIBLE',
        message: `${msg} Copy the image pixels in your browser (Copy Image → Ctrl+V) or attach the file directly.`,
      });
    } finally {
      clearTimeout(timer);
    }
  });

  router.get('/notes/:id/images/download-zip', (req: Request, res: Response) => {
    const noteId = req.params.id;
    if (isVaultEntityId(db, noteId)) {
      res.status(403).json({ error: 'VAULT_ISOLATION', message: 'Safe Notes vault attachments are isolated.' });
      return;
    }
    const noteRow = db.prepare('SELECT * FROM notes WHERE id = ? AND deleted_at IS NULL').get(noteId) as
      | Record<string, unknown>
      | undefined;
    if (!noteRow) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Note not found' });
      return;
    }
    const hydrated = hydrateNote(noteRow);
    const fileIds = collectReferencedNoteFileIds(hydrated.document, noteId);
    if (fileIds.length === 0) {
      res.status(404).json({ error: 'NO_IMAGES', message: 'No managed images attached to this note.' });
      return;
    }
    const rows = db
      .prepare(
        `SELECT id, display_name, storage_key, owner_type FROM managed_files
         WHERE id IN (${fileIds.map(() => '?').join(',')}) AND deleted_at IS NULL`
      )
      .all(...fileIds) as Array<{ id: string; display_name: string; storage_key: string; owner_type: string }>;
    const entries: Array<{ archivePath: string; data: Buffer }> = [];
    const used = new Set<string>();
    for (const r of rows) {
      if (isVaultRestrictedOwner(r.owner_type) || isVaultEntityId(db, r.id)) continue;
      let diskPath: string;
      try {
        diskPath = resolveSafeManagedPath(store.paths.filesDir, r.storage_key);
      } catch {
        continue;
      }
      if (!fs.existsSync(diskPath)) continue;
      let fname = sanitizeSingleSegmentName(r.display_name || `${r.id}.png`) || `${r.id}.png`;
      const ext = path.extname(fname);
      const base = ext ? fname.slice(0, -ext.length) : fname;
      let n = 1;
      while (used.has(fname.toLowerCase())) {
        fname = `${base}_${n}${ext}`;
        n += 1;
      }
      used.add(fname.toLowerCase());
      entries.push({ archivePath: fname, data: fs.readFileSync(diskPath) });
    }
    if (entries.length === 0) {
      res.status(404).json({ error: 'NO_IMAGES', message: 'Attached image files could not be located on disk.' });
      return;
    }
    const zipBuffer = buildZipBuffer(entries);
    const safeTitle = sanitizeSingleSegmentName(hydrated.title || 'Note') || 'Note';
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(safeTitle)}-images.zip"`);
    res.setHeader('Content-Length', String(zipBuffer.length));
    res.send(zipBuffer);
  });

  router.get('/notes/:id/export-package', (req: Request, res: Response) => {
    const noteId = req.params.id;
    if (isVaultEntityId(db, noteId)) {
      res.status(403).json({
        error: 'VAULT_ISOLATION',
        message: 'Safe Notes use encrypted .procurator-safe export.',
      });
      return;
    }
    const noteRow = db.prepare('SELECT * FROM notes WHERE id = ? AND deleted_at IS NULL').get(noteId) as
      | Record<string, unknown>
      | undefined;
    if (!noteRow) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Note not found' });
      return;
    }
    const hydrated = hydrateNote(noteRow);
    const fileIds = collectReferencedNoteFileIds(hydrated.document, noteId);
    const assets: Array<{
      fileId: string;
      filename: string;
      mimeType: string;
      sizeBytes: number;
      checksum: string;
      base64: string;
    }> = [];
    if (fileIds.length > 0) {
      const rows = db
        .prepare(
          `SELECT id, display_name, mime_type, size_bytes, storage_key, checksum, owner_type FROM managed_files
           WHERE id IN (${fileIds.map(() => '?').join(',')}) AND deleted_at IS NULL`
        )
        .all(...fileIds) as Array<{
          id: string;
          display_name: string;
          mime_type: string;
          size_bytes: number;
          storage_key: string;
          checksum: string;
          owner_type: string;
        }>;
      for (const r of rows) {
        if (isVaultRestrictedOwner(r.owner_type) || isVaultEntityId(db, r.id)) continue;
        let diskPath: string;
        try {
          diskPath = resolveSafeManagedPath(store.paths.filesDir, r.storage_key);
        } catch {
          continue;
        }
        if (!fs.existsSync(diskPath)) continue;
        const buf = fs.readFileSync(diskPath);
        assets.push({
          fileId: r.id,
          filename: r.display_name,
          mimeType: r.mime_type || 'image/png',
          sizeBytes: buf.length,
          checksum: r.checksum || crypto.createHash('sha256').update(buf).digest('hex'),
          base64: buf.toString('base64'),
        });
      }
    }
    res.json({
      manifestKind: 'procurator-note-v1',
      exportedAt: nowIso(),
      title: hydrated.title,
      document: hydrated.document,
      assets,
    });
  });

  router.post('/notes/import-package', (req: Request, res: Response) => {
    const pkg = req.body as {
      manifestKind?: string;
      title?: string;
      document?: NoteDocumentPayload;
      assets?: Array<{
        fileId?: string;
        filename?: string;
        mimeType?: string;
        base64?: string;
      }>;
    };
    if (pkg.manifestKind !== 'procurator-note-v1' || !pkg.document) {
      res.status(400).json({ error: 'VALIDATION', message: 'Invalid .procurator note package manifest' });
      return;
    }
    const noteId = newId();
    const contentId = newId();
    const ts = nowIso();
    const normalizedPkgDoc = normalizeNoteDocument(pkg.document);

    // Validate and extract bundled assets into managed_files and remap references cleanly
    const stagedAssets: Array<{
      assetId?: string;
      buf: Buffer;
      mime: string;
      rawName: string;
      safeExt: string;
    }> = [];
    if (Array.isArray(pkg.assets)) {
      for (const asset of pkg.assets) {
        if (!asset || typeof asset.base64 !== 'string' || !asset.base64) continue;
        let buf: Buffer;
        try {
          buf = Buffer.from(asset.base64, 'base64');
        } catch {
          res.status(400).json({ error: 'INVALID_IMAGE', message: 'Package contains invalid base64 image data.' });
          return;
        }
        if (buf.length === 0 || buf.length > NOTE_IMAGE_MAX_BYTES) {
          res.status(400).json({ error: 'IMAGE_TOO_LARGE', message: 'Package contains an empty or oversized image asset.' });
          return;
        }
        const inspected = inspectImageBinary(buf, asset.mimeType ? String(asset.mimeType) : undefined);
        if (!inspected.ok) {
          res.status(400).json({ error: inspected.code, message: inspected.message });
          return;
        }
        const newFileId = newId();
        const rawName =
          sanitizeSingleSegmentName(String(asset.filename || `${newFileId}${inspected.extension}`)) ||
          `${newFileId}${inspected.extension}`;
        stagedAssets.push({
          assetId: asset.fileId ? String(asset.fileId) : undefined,
          buf,
          mime: inspected.mimeType,
          rawName,
          safeExt: inspected.extension,
        });
      }
    }

    const fileIdMap = new Map<string, string>();
    for (const item of stagedAssets) {
      const newFileId = newId();
      const storageKey = path.posix.join('notes-attachments', `${newFileId}${item.safeExt}`);
      const destPath = resolveSafeManagedPath(store.paths.filesDir, storageKey);
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      fs.writeFileSync(destPath, item.buf);
      const checksum = crypto.createHash('sha256').update(item.buf).digest('hex');
      db.prepare(
        `INSERT INTO managed_files (id, owner_type, owner_id, category, material_category_id, folder_id, display_name, mime_type, size_bytes, storage_key, checksum, favorite, tags_json, created_at, updated_at, deleted_at)
         VALUES (?, 'note', ?, 'images', NULL, NULL, ?, ?, ?, ?, ?, 0, '[]', ?, ?, NULL)`
      ).run(newFileId, noteId, item.rawName, item.mime, item.buf.length, storageKey, checksum, ts, ts);
      if (item.assetId) fileIdMap.set(item.assetId, newFileId);
    }

    const remapFileUrlsInText = (input?: string): string => {
      if (!input || fileIdMap.size === 0) return input || '';
      return input
        .replace(/\/api\/files\/([a-zA-Z0-9._-]+)\/content/g, (full, oldId: string) => {
          const mapped = fileIdMap.get(oldId);
          return mapped ? `/api/files/${mapped}/content` : full;
        })
        .replace(/data-pr-file-id=(["'])([a-zA-Z0-9._-]+)\1/gi, (full, quote: string, oldId: string) => {
          const mapped = fileIdMap.get(oldId);
          return mapped ? `data-pr-file-id=${quote}${mapped}${quote}` : full;
        });
    };

    // Remap object & writing-region IDs cleanly so imported copies never collide with existing references
    const remappedDoc: NoteDocumentPayload = {
      ...normalizedPkgDoc,
      flowHtml: remapFileUrlsInText(normalizedPkgDoc.flowHtml),
      writingRegions: (normalizedPkgDoc.writingRegions || []).map((r) => ({
        ...r,
        id: newId(),
        htmlContent: remapFileUrlsInText(r.htmlContent),
      })),
      objects: (normalizedPkgDoc.objects || []).map((o) => {
        const mappedImgId = o.imageFileId ? fileIdMap.get(String(o.imageFileId)) || o.imageFileId : o.imageFileId;
        return {
          ...o,
          id: newId(),
          sharedContentId: null,
          childNoteId: null,
          imageFileId: mappedImgId ?? null,
          imageUrl: o.imageUrl ? remapFileUrlsInText(o.imageUrl) : o.imageUrl,
          url: o.url ? remapFileUrlsInText(o.url) : o.url,
          htmlContent: o.htmlContent ? remapFileUrlsInText(o.htmlContent) : o.htmlContent,
        };
      }),
    };
    db.prepare('INSERT INTO shared_note_contents (id, document_json, plain_text, revision, updated_at) VALUES (?, ?, ?, 1, ?)').run(
      contentId,
      JSON.stringify(remappedDoc),
      extractNotePlainText(remappedDoc),
      ts
    );
    db.prepare(
      `INSERT INTO notes (id, title, folder_id, pinned, parent_note_id, parent_box_id, shared_content_id, created_at, updated_at, deleted_at)
       VALUES (?, ?, NULL, 0, NULL, NULL, ?, ?, ?, NULL)`
    ).run(noteId, `${String(pkg.title || 'Imported Note').trim()} (Imported)`, contentId, ts, ts);
    res.status(201).json(hydrateNote(db.prepare('SELECT * FROM notes WHERE id = ?').get(noteId) as Record<string, unknown>));
  });

  // --- NOTE -> CONVERT TO TASK (EXPLICIT & IDEMPOTENT) ---
  router.post('/notes/:id/convert-task', (req: Request, res: Response) => {
    const noteId = req.params.id;
    if (isVaultEntityId(db, noteId)) {
      res.status(403).json({
        error: 'VAULT_ISOLATION',
        message: 'Safe Notes vault items cannot be converted into ordinary tasks automatically.',
      });
      return;
    }

    const idempKey = req.header('x-idempotency-key') || (req.body?.idempotencyKey ? String(req.body.idempotencyKey) : null);
    const cached = getIdempotentResponse(db, idempKey, `POST /notes/${noteId}/convert-task`);
    if (cached) {
      res.status(cached.statusCode).json(cached.payload);
      return;
    }

    const noteRow = db.prepare('SELECT * FROM notes WHERE id = ? AND deleted_at IS NULL').get(noteId) as
      | Record<string, unknown>
      | undefined;
    if (!noteRow) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Note not found' });
      return;
    }

    const b = req.body as Record<string, unknown>;
    const itemText = String(b.itemText || b.title || noteRow.title || '').trim();
    if (!itemText) {
      res.status(400).json({ error: 'VALIDATION', message: 'Task title or itemText is required' });
      return;
    }
    const itemKey = String(b.itemKey || itemText.toLowerCase().slice(0, 120));

    // Check existing conversion link for idempotency (prevent duplicate tasks from repeated clicks)
    const existingLinks = db
      .prepare(
        `SELECT * FROM entity_links
         WHERE source_type = 'task' AND target_type = 'note' AND target_id = ? AND relation = 'converted_from_note'`
      )
      .all(noteId) as Array<Record<string, unknown>>;

    for (const el of existingLinks) {
      const meta = parseJsonSafe<Record<string, unknown>>(String(el.metadata_json || '{}'), {});
      if (meta.itemKey === itemKey) {
        const existingTask = db
          .prepare('SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL')
          .get(String(el.source_id)) as Record<string, unknown> | undefined;
        if (existingTask) {
          const payload = {
            task: mapTask(existingTask),
            linkId: String(el.id),
            created: false,
          };
          res.status(200).json(payload);
          return;
        }
      }
    }

    const dueDate = b.dueDate ? String(b.dueDate).trim() : null;
    const dueTime = b.dueTime ? String(b.dueTime).trim() : null;
    if (dueDate && !isValidLocalDate(dueDate)) {
      res.status(400).json({ error: 'VALIDATION', message: 'Invalid dueDate (expected YYYY-MM-DD)' });
      return;
    }
    if (dueTime && !isValidHHMM(dueTime)) {
      res.status(400).json({ error: 'VALIDATION', message: 'Invalid dueTime (expected HH:MM)' });
      return;
    }

    const taskId = newId();
    const linkId = newId();
    const ts = nowIso();

    db.exec('BEGIN;');
    try {
      db.prepare(
        `INSERT INTO tasks (id, title, description, priority, due_date, completed, completed_at, linked_module, linked_entity_id, created_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, 0, NULL, 'notes', ?, ?, NULL)`
      ).run(
        taskId,
        itemText,
        String(b.description || `From note: ${String(noteRow.title)}`),
        String(b.priority || 'medium'),
        dueDate,
        noteId,
        ts
      );

      db.prepare(
        `INSERT INTO entity_links (id, source_type, source_id, target_type, target_id, relation, metadata_json, created_at)
         VALUES (?, 'task', ?, 'note', ?, 'converted_from_note', ?, ?)`
      ).run(linkId, taskId, noteId, JSON.stringify({ itemKey, sourceBoxId: b.sourceBoxId || null }), ts);

      const createdTask = mapTask(db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId) as Record<string, unknown>);
      const payload = { task: createdTask, linkId, created: true };
      saveIdempotentResponse(db, idempKey, `POST /notes/${noteId}/convert-task`, 201, payload);
      db.exec('COMMIT;');
      logChange('Notes', 'create', 'task', taskId, `Converted note item "${itemText}" to Task`);
      res.status(201).json(payload);
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  });

  // --- TYPED CROSS-MODULE ENTITY LINKS (ONE SOURCE OF TRUTH, LIVE ID RESOLUTION, VAULT-ISOLATED) ---
  router.get('/links', (req: Request, res: Response) => {
    const entityType = String(req.query.entityType || '').trim() as LinkableEntityType;
    const entityId = String(req.query.entityId || '').trim();
    if (!ALLOWED_LINKABLE_TYPES.has(entityType) || !entityId) {
      res.status(400).json({ error: 'VALIDATION', message: 'Valid entityType and entityId query params required' });
      return;
    }
    if (isVaultEntityId(db, entityId)) {
      res.status(403).json({
        error: 'VAULT_ISOLATION',
        message: 'Safe Notes vault items are strictly isolated from ordinary entity links.',
      });
      return;
    }
    res.json(getLinksForEntity(db, entityType, entityId));
  });

  router.post('/links', (req: Request, res: Response) => {
    const b = req.body as Record<string, unknown>;
    const result = createEntityLink(db, {
      sourceType: String(b.sourceType || '') as LinkableEntityType,
      sourceId: String(b.sourceId || ''),
      targetType: String(b.targetType || '') as LinkableEntityType,
      targetId: String(b.targetId || ''),
      relation: b.relation ? String(b.relation) : 'reference',
      metadata: b.metadata && typeof b.metadata === 'object' ? (b.metadata as Record<string, unknown>) : {},
    });
    if (!result.ok) {
      const fail = result as { ok: false; status: number; error: string; message: string };
      res.status(fail.status).json({ error: fail.error, message: fail.message });
      return;
    }
    res.status(result.created ? 201 : 200).json(result.link);
  });

  router.delete('/links/:id', (req: Request, res: Response) => {
    const existing = db
      .prepare('SELECT id, source_type, source_id, target_type, target_id FROM entity_links WHERE id = ?')
      .get(req.params.id) as
      | { id: string; source_type: string; source_id: string; target_type: string; target_id: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.prepare('DELETE FROM entity_links WHERE id = ?').run(req.params.id);
      syncEntityLinkRemovalToComponentNoteLink(
        db,
        existing.source_type,
        existing.source_id,
        existing.target_type,
        existing.target_id
      );
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
    res.json({ deleted: true });
  });

  // --- UNIVERSAL ADVANCED FTS5 SEARCH & COMMAND SUPPORT (PERMANENTLY EXCLUDES DELETED ITEMS & VAULT) ---
  const ensureFreshSearchIndex = () => {
    const prefs = getPreferences();
    const docIndexing = prefs.searchPreferences?.documentContentIndexing !== false;
    if (searchIndexDirty) {
      rebuildSearchIndex(db, store.paths, { includeDocumentContent: docIndexing });
      searchIndexDirty = false;
    }
  };

  router.get('/search', (req: Request, res: Response) => {
    const q = String(req.query.q || '').trim();
    const typeFilter = String(req.query.type || 'all');
    const format = String(req.query.format || 'legacy');

    if (!q) {
      if (format === 'v2') {
        res.json({
          query: '',
          total: 0,
          latencyMs: 0,
          categoryCounts: {},
          results: [],
          syntaxWarnings: [],
          parsedOperators: {},
          fuzzyApplied: false,
        });
      } else {
        res.json([]);
      }
      return;
    }

    const prefs = getPreferences();
    const searchPrefs = prefs.searchPreferences;
    if (String(req.query.refresh || '') === '1') {
      searchIndexDirty = true;
    }
    ensureFreshSearchIndex();

    const fuzzyOpt =
      req.query.fuzzy !== undefined
        ? req.query.fuzzy !== '0' && req.query.fuzzy !== 'false'
        : searchPrefs?.fuzzyEnabled !== false;
    const limit = req.query.limit ? Number(req.query.limit) : format === 'v2' ? 60 : 80;

    const response = executeAdvancedSearch(db, store.paths, {
      q,
      type: typeFilter,
      limit,
      fuzzy: fuzzyOpt,
    });

    if (
      String(req.query.recordHistory || '') === '1' &&
      searchPrefs?.historyEnabled !== false &&
      !searchPrefs?.privateMode
    ) {
      recordSearchHistory(db, q, response.total);
    }

    if (format === 'v2') {
      res.json(response);
      return;
    }

    const legacyTypeMap: Record<string, string> = {
      note: 'notes',
      task: 'tasks',
      reminder: 'reminders',
      activity: 'activities',
      section: 'subjects',
      subject: 'subjects',
      unit: 'subjects',
      file: 'files',
      folder: 'folders',
      project: 'projects',
      learning_item: 'skills',
      resource: 'resources',
      inventory: 'inventory',
      event: 'events',
      revision: 'revisions',
      future_plan: 'future_plans',
      transaction: 'transactions',
      study_log: 'study_logs',
      habit: 'habits',
      bloc_chart: 'bloc',
      bloc_block: 'bloc',
    };

    const legacyResults = response.results.map((item) => ({
      type: legacyTypeMap[item.entityType] || item.entityType,
      id: item.entityId,
      title: item.title,
      excerpt: item.snippet || item.subtitle || '',
      moduleId: item.module,
      breadcrumb: item.subtitle || item.module,
    }));
    res.json(legacyResults);
  });

  router.get('/search/status', (_req: Request, res: Response) => {
    ensureFreshSearchIndex();
    res.json(getSearchIndexStatus(db));
  });

  router.post('/search/rebuild', (req: Request, res: Response) => {
    const prefs = getPreferences();
    const includeDocumentContent =
      req.body?.includeDocumentContent !== undefined
        ? Boolean(req.body.includeDocumentContent)
        : prefs.searchPreferences?.documentContentIndexing !== false;
    const stats = rebuildSearchIndex(db, store.paths, { includeDocumentContent });
    searchIndexDirty = false;
    res.json({ rebuilt: true, ...stats, status: getSearchIndexStatus(db) });
  });

  router.get('/search/history', (req: Request, res: Response) => {
    const limit = req.query.limit ? Number(req.query.limit) : 15;
    res.json(listSearchHistory(db, limit));
  });

  router.post('/search/history', (req: Request, res: Response) => {
    const prefs = getPreferences();
    if (prefs.searchPreferences?.privateMode || prefs.searchPreferences?.historyEnabled === false) {
      res.json({ skipped: true });
      return;
    }
    const query = String(req.body?.query || '').trim();
    const resultCount = Number(req.body?.resultCount || 0);
    if (!query || query.startsWith('>')) {
      res.json({ skipped: true });
      return;
    }
    const entry = recordSearchHistory(db, query, resultCount);
    res.status(201).json(entry);
  });

  router.delete('/search/history/:id', (req: Request, res: Response) => {
    const removed = deleteSearchHistoryEntry(db, String(req.params.id));
    if (!removed) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'History entry not found' });
      return;
    }
    res.json({ deleted: true });
  });

  router.delete('/search/history', (_req: Request, res: Response) => {
    clearSearchHistory(db);
    res.json({ cleared: true });
  });

  router.get('/search/presets', (_req: Request, res: Response) => {
    res.json(listSearchPresets(db));
  });

  router.post('/search/presets', (req: Request, res: Response) => {
    try {
      const created = createSearchPreset(db, {
        name: String(req.body?.name || ''),
        query: String(req.body?.query || ''),
        pinned: Boolean(req.body?.pinned),
      });
      res.status(201).json(created);
    } catch (err) {
      res.status(400).json({ error: 'VALIDATION', message: err instanceof Error ? err.message : String(err) });
    }
  });

  router.put('/search/presets/:id', (req: Request, res: Response) => {
    const updated = updateSearchPreset(db, String(req.params.id), {
      name: req.body?.name !== undefined ? String(req.body.name) : undefined,
      query: req.body?.query !== undefined ? String(req.body.query) : undefined,
      pinned: req.body?.pinned !== undefined ? Boolean(req.body.pinned) : undefined,
    });
    if (!updated) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Search preset not found' });
      return;
    }
    res.json(updated);
  });

  router.delete('/search/presets/:id', (req: Request, res: Response) => {
    const removed = deleteSearchPreset(db, String(req.params.id));
    if (!removed) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Search preset not found' });
      return;
    }
    res.json({ deleted: true });
  });

  // --- GLOBAL CLIPBOARD ---
  router.get('/clipboard', (_req, res) => {
    const rows = db
      .prepare('SELECT id, content_type as contentType, preview, payload, pinned, source_module as sourceModule, created_at as createdAt FROM clipboard_items ORDER BY pinned DESC, created_at DESC LIMIT 100')
      .all()
      .map((c: Record<string, unknown>) => ({ ...c, pinned: Boolean(c.pinned) }));
    res.json(rows);
  });

  router.post('/clipboard', (req: Request, res: Response) => {
    const b = req.body as Record<string, unknown>;
    const payload = String(b.payload || '');
    if (!payload.trim()) {
      res.status(400).json({ error: 'VALIDATION', message: 'Clipboard content empty' });
      return;
    }
    const id = newId();
    const ts = nowIso();
    const preview = String(b.preview || payload).slice(0, 140);
    db.prepare(
      `INSERT INTO clipboard_items (id, content_type, preview, payload, pinned, source_module, created_at)
       VALUES (?, ?, ?, ?, 0, ?, ?)`
    ).run(id, String(b.contentType || 'text'), preview, payload, String(b.sourceModule || 'general'), ts);
    // Keep up to 100 unpinned items; pinned items exempt from cleanup
    db.prepare(
      `DELETE FROM clipboard_items WHERE pinned = 0 AND id NOT IN (SELECT id FROM clipboard_items WHERE pinned = 0 ORDER BY created_at DESC LIMIT 100)`
    ).run();
    res.status(201).json({ id, contentType: String(b.contentType || 'text'), preview, payload, pinned: false, sourceModule: String(b.sourceModule || 'general'), createdAt: ts });
  });

  router.put('/clipboard/:id/pin', (req: Request, res: Response) => {
    db.prepare('UPDATE clipboard_items SET pinned = ? WHERE id = ?').run(req.body?.pinned ? 1 : 0, req.params.id);
    res.json({ updated: true });
  });

  router.delete('/clipboard/:id', (req: Request, res: Response) => {
    if (req.params.id === 'clear-unpinned') {
      db.prepare('DELETE FROM clipboard_items WHERE pinned = 0').run();
      res.json({ cleared: true });
      return;
    }
    db.prepare('DELETE FROM clipboard_items WHERE id = ?').run(req.params.id);
    res.json({ deleted: true });
  });

  // --- NOTIFICATIONS ---
  router.get('/notifications', (_req, res) => {
    const rows = db
      .prepare('SELECT id, title, message, category, route, read, dismissed, snoozed_until as snoozedUntil, created_at as createdAt FROM notifications WHERE dismissed = 0 ORDER BY created_at DESC LIMIT 50')
      .all()
      .map((n: Record<string, unknown>) => ({ ...n, read: Boolean(n.read), dismissed: Boolean(n.dismissed) }));
    res.json(rows);
  });

  router.post('/notifications', (req: Request, res: Response) => {
    const b = req.body as Record<string, unknown>;
    const id = newId();
    const ts = nowIso();
    db.prepare(
      `INSERT INTO notifications (id, title, message, category, route, read, dismissed, snoozed_until, created_at)
       VALUES (?, ?, ?, ?, ?, 0, 0, NULL, ?)`
    ).run(id, String(b.title || 'Notice'), String(b.message || ''), String(b.category || 'system'), b.route ? String(b.route) : null, ts);
    res.status(201).json({ id, title: String(b.title || 'Notice'), message: String(b.message || ''), category: String(b.category || 'system'), route: b.route || null, read: false, dismissed: false, snoozedUntil: null, createdAt: ts });
  });

  router.put('/notifications/:id', (req: Request, res: Response) => {
    if (req.params.id === 'read-all') {
      db.prepare('UPDATE notifications SET read = 1 WHERE dismissed = 0').run();
      res.json({ updated: true });
      return;
    }
    const existing = db.prepare('SELECT * FROM notifications WHERE id = ?').get(req.params.id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    const b = req.body as Record<string, unknown>;
    db.prepare('UPDATE notifications SET read = ?, dismissed = ?, snoozed_until = ? WHERE id = ?').run(
      b.read !== undefined ? (b.read ? 1 : 0) : Number(existing.read),
      b.dismissed !== undefined ? (b.dismissed ? 1 : 0) : Number(existing.dismissed),
      b.snoozedUntil !== undefined ? (b.snoozedUntil ? String(b.snoozedUntil) : null) : (existing.snoozed_until as string | null),
      req.params.id
    );
    res.json({ updated: true });
  });

  // --- CHANGE HISTORY & BATCH UNDO / REDO ---
  router.get('/history', (_req, res) => {
    const rows = db
      .prepare(
        `SELECT id, module, action, entity_type as entityType, entity_id as entityId, summary,
                reversible, undone, COALESCE(redo_available, 0) as redoAvailable,
                created_at as createdAt, batch_id as batchId
         FROM change_history
         ORDER BY created_at DESC LIMIT 100`
      )
      .all()
      .map((r: Record<string, unknown>) => ({
        ...r,
        reversible: Boolean(r.reversible),
        undone: Boolean(r.undone),
        redoAvailable: Boolean(r.redoAvailable),
      }));
    res.json(rows);
  });

  router.post('/history/:id/undo', (req: Request, res: Response) => {
    const result = executeHistoryUndo(db, req.params.id, BIN_TABLE_MAP);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, message: result.message });
      return;
    }
    safeReconcileSchedules();
    res.json({ undone: true, message: result.message, historyId: req.params.id });
  });

  router.post('/history/:id/redo', (req: Request, res: Response) => {
    const result = executeHistoryRedo(db, req.params.id, BIN_TABLE_MAP);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, message: result.message });
      return;
    }
    safeReconcileSchedules();
    res.json({ redone: true, message: result.message, historyId: req.params.id });
  });

  // --- CENTRAL RECYCLE BIN (CONFLICT-SAFE RESTORE, SUBTREE RECOVERY & REFERENCE-COUNTED PURGE) ---
  router.get('/bin', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(getBinItems());
  });

  router.post('/bin/undo-batch/:batchId', (req: Request, res: Response) => {
    try {
      const result = undoDeletionBatch(db, req.params.batchId);
      safeReconcileSchedules();
      res.json({ undone: true, ...result });
    } catch (err) {
      res.status(400).json({ error: 'UNDO_FAILED', message: err instanceof Error ? err.message : 'Batch undo failed' });
    }
  });

  router.post('/bin/restore', (req: Request, res: Response) => {
    const body = req.body as RestoreRequest;
    const result = restoreBinItem(db, body);
    if (!result.ok) {
      res.status(result.status).json(result.conflict || { error: result.error, message: result.message });
      return;
    }
    safeReconcileSchedules();
    res.json({
      restored: true,
      restoredCount: result.restoredCount,
      restoredTitle: result.restoredTitle,
      restoredFolderId: result.restoredFolderId,
      alreadyActive: Boolean(result.alreadyActive),
      reattachedCount: result.reattachedCount,
      skippedModifiedCount: result.skippedModifiedCount,
    });
  });

  router.post('/bin/restore-batch', (req: Request, res: Response) => {
    const { items = [], restoreParent = false, conflictPolicy, journalPolicy } = req.body as {
      items?: Array<{ entityType: string; id: string }>;
      restoreParent?: boolean;
      conflictPolicy?: 'keep_both' | 'rename';
      journalPolicy?: 'restore_unmodified_only' | 'force_reattach_all' | 'category_only';
    };
    const safeItems = Array.isArray(items) ? items : [];
    const restored: Array<{ entityType: string; id: string; title: string; count: number }> = [];
    const conflicts: unknown[] = [];
    const errors: Array<{ entityType: string; id: string; message: string }> = [];

    // Restore folders/categories/accounts before child items so parents are active first
    const ordered = [...safeItems].sort((a, b) => {
      const rank = (t: string) =>
        t === 'managed_folder' || t === 'note_folder' || t === 'category' || t === 'account' ? 0 : 1;
      return rank(a.entityType) - rank(b.entityType);
    });

    for (const item of ordered) {
      const r = restoreBinItem(db, {
        entityType: item.entityType,
        id: item.id,
        restoreParent,
        conflictPolicy,
        journalPolicy,
      });
      if (r.ok) {
        restored.push({ entityType: item.entityType, id: item.id, title: r.restoredTitle, count: r.restoredCount });
      } else if (r.status === 409 && r.conflict) {
        conflicts.push(r.conflict);
      } else {
        errors.push({ entityType: item.entityType, id: item.id, message: r.message });
      }
    }

    safeReconcileSchedules();
    res.json({ restored, conflicts, errors });
  });

  router.post('/bin/permanent-delete', (req: Request, res: Response) => {
    const body = req.body as {
      entityType?: string;
      id?: string;
      items?: Array<{ entityType: string; id: string }>;
    };
    const targets = Array.isArray(body.items) && body.items.length > 0
      ? body.items
      : body.entityType && body.id
      ? [{ entityType: body.entityType, id: body.id }]
      : [];
    if (targets.length === 0) {
      res.status(400).json({ error: 'VALIDATION', message: 'At least one item is required for permanent deletion.' });
      return;
    }
    const result = permanentlyDeleteBinItems(db, store.paths.filesDir, targets);
    res.json({ permanentlyDeleted: true, ...result });
  });

  router.post('/bin/empty', (req: Request, res: Response) => {
    const { confirm } = (req.body || {}) as { confirm?: boolean };
    if (confirm !== true) {
      res.status(400).json({ error: 'CONFIRMATION_REQUIRED', message: 'Explicit confirmation is required to empty the Recycle Bin.' });
      return;
    }
    const result = emptyRecycleBin(db, store.paths.filesDir);
    res.json({ emptied: true, ...result });
  });

  // --- STORAGE STATS & REAL BACKUP / RESTORE ---
  router.get('/storage/stats', (_req, res) => {
    res.json(getStorageStats());
  });

  router.get('/backups', (_req, res) => {
    res.json(listBackupArchives(store.paths.backupsDir));
  });

  router.post('/backups/create', (req: Request, res: Response) => {
    const kind =
      req.body?.kind === 'settings-only'
        ? 'settings-only'
        : req.body?.kind === 'data-only'
        ? 'data-only'
        : 'full';
    const created = createVerifiedBackupFile(store, kind, 'procurator');
    res.status(201).json({
      filename: created.filename,
      manifest: created.manifest,
      sizeBytes: created.sizeBytes,
    });
  });

  router.post('/backups/verify', (req: Request, res: Response) => {
    try {
      if (req.body?.filename) {
        const safeName = path.basename(String(req.body.filename));
        const full = resolveSafeManagedPath(store.paths.backupsDir, safeName);
        if (!fs.existsSync(full)) {
          res.status(404).json({ error: 'NOT_FOUND', message: 'Backup file not found' });
          return;
        }
        const verification = verifyBackupFileOnDisk(full);
        res.json(verification);
        return;
      }
      const verification = verifyBackupArchive(req.body?.archive);
      res.json(verification);
    } catch (err) {
      res.status(400).json({
        valid: false,
        errors: [err instanceof Error ? err.message : String(err)],
      });
    }
  });

  router.get('/backups/:filename/download', (req: Request, res: Response) => {
    try {
      const safeName = path.basename(req.params.filename);
      const full = resolveSafeManagedPath(store.paths.backupsDir, safeName);
      if (!fs.existsSync(full)) {
        res.status(404).json({ error: 'NOT_FOUND' });
        return;
      }
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
      fs.createReadStream(full).pipe(res);
    } catch {
      res.status(403).json({ error: 'PERMISSION_DENIED' });
    }
  });

  router.post('/backups/restore', (req: Request, res: Response) => {
    try {
      let result: ReturnType<typeof restoreBackupArchive>;
      if (req.body?.filename) {
        const safeName = path.basename(String(req.body.filename));
        const full = resolveSafeManagedPath(store.paths.backupsDir, safeName);
        if (!fs.existsSync(full)) {
          res.status(404).json({ error: 'NOT_FOUND', message: 'Backup file not found' });
          return;
        }
        result = restoreBackupFileOnDisk(store, full);
      } else if (req.body?.archive) {
        result = restoreBackupArchive(store, req.body.archive as AnyBackupArchive);
      } else {
        res.status(400).json({ error: 'VALIDATION', message: 'No backup archive provided' });
        return;
      }
      searchIndexDirty = true;
      // Always lock vault after restore so user explicitly unlocks restored key envelopes
      security.lockVault();
      safeReconcileSchedules();
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isValidation = msg.startsWith('RESTORE_VALIDATION_FAILED');
      res.status(isValidation ? 400 : 500).json({
        error: isValidation ? 'VALIDATION' : 'RESTORE_FAILED',
        message: msg,
      });
    }
  });

  // --- HEALTH, VERSION, STORAGE & APPLICATION UPDATES API ---

  router.get('/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const dbConnected = store.ping();
    const secStatus = security.getStatus(null, null);
    const safeMode =
      process.argv.includes('--safe-mode') ||
      String(process.env.PROCURATOR_SAFE_MODE || '').trim() === '1';

    if (!dbConnected) {
      res.status(503).json({
        ok: false,
        ready: false,
        state: 'FAILED',
        dbConnected: false,
        schemaVersion: 0,
        appVersion: APP_VERSION,
        appLocked: secStatus.appLocked,
        safeMode,
        migrating: false,
        dbInitMs: store.dbInitMs,
        uptimeMs: Math.round(process.uptime() * 1000),
      });
      return;
    }

    const mcpStatus = mcpBundle.auth.getStatus();

    res.json({
      ok: true,
      ready: true,
      state: 'READY',
      dbConnected: true,
      schemaVersion: store.getSchemaVersion(),
      appVersion: APP_VERSION,
      appLocked: secStatus.appLocked,
      appLockEnabled: security.getConfig().appLockEnabled,
      mcpEnabled: mcpStatus.config.enabled,
      mcpHttpEnabled: mcpStatus.config.httpEnabled,
      mcpTrustedLockedClientsCount: mcpStatus.trustedLockedClientsCount,
      mcpPendingApprovalsCount: mcpStatus.pendingApprovalsCount,
      safeMode,
      migrating: false,
      dbInitMs: store.dbInitMs,
      uptimeMs: Math.round(process.uptime() * 1000),
    });
  });

  router.get('/version', (_req, res) => {
    res.json({
      appName: APP_NAME,
      version: APP_VERSION,
      buildDate: APP_BUILD_DATE,
      channel: APP_CHANNEL,
      platform: process.platform,
      arch: process.arch,
      nodeVersion: process.version,
      schemaVersion: store.getSchemaVersion(),
      isDesktopShell: Boolean(process.env.ELECTRON_USER_DATA),
    });
  });

  router.get('/storage/info', (_req, res) => {
    res.json(store.getStorageInfo());
  });

  router.get('/updates/status', (_req, res) => {
    const prefs = getPreferences();
    res.json({
      currentVersion: APP_VERSION,
      buildDate: APP_BUILD_DATE,
      channel: prefs.updateChannel || APP_CHANNEL,
      autoCheckUpdates: Boolean(prefs.autoCheckUpdates),
      githubRepoOwner: prefs.githubRepoOwner || '',
      githubRepoName: prefs.githubRepoName || '',
      hasTokenConfigured: hasGithubTokenConfigured(store),
      stagedPackages: listStagedUpdatePackages(store.paths.updatesDir),
      downloadProgress: getUpdateDownloadProgress(),
      storage: store.getStorageInfo(),
    });
  });

  router.post('/updates/token', (req: Request, res: Response) => {
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    if (!token) {
      clearStoredGithubToken(store);
      res.json({ hasTokenConfigured: false });
      return;
    }
    setStoredGithubToken(store, token);
    res.json({ hasTokenConfigured: true });
  });

  router.delete('/updates/token', (_req, res) => {
    clearStoredGithubToken(store);
    res.json({ hasTokenConfigured: false });
  });

  router.post('/updates/check', async (req: Request, res: Response) => {
    const prefs = getPreferences();
    const repoOwner =
      typeof req.body?.repoOwner === 'string' && req.body.repoOwner.trim()
        ? req.body.repoOwner.trim()
        : prefs.githubRepoOwner;
    const repoName =
      typeof req.body?.repoName === 'string' && req.body.repoName.trim()
        ? req.body.repoName.trim()
        : prefs.githubRepoName;
    const explicitToken =
      typeof req.body?.githubToken === 'string' && req.body.githubToken.trim()
        ? req.body.githubToken.trim()
        : undefined;
    const token = explicitToken || getStoredGithubToken(store);

    const info = await checkForGitHubRelease({
      repoOwner,
      repoName,
      githubToken: token,
      channel: prefs.updateChannel || 'stable',
    });
    res.json(info);
  });

  router.get('/updates/download/progress', (_req, res) => {
    res.json(getUpdateDownloadProgress());
  });

  router.post('/updates/download', async (req: Request, res: Response) => {
    try {
      const downloadUrl = typeof req.body?.downloadUrl === 'string' ? req.body.downloadUrl.trim() : '';
      const filename = typeof req.body?.filename === 'string' ? req.body.filename.trim() : '';
      const expectedSha256 = typeof req.body?.sha256 === 'string' ? req.body.sha256.trim() : undefined;
      if (!downloadUrl || !filename) {
        res.status(400).json({ error: 'VALIDATION', message: 'downloadUrl and filename are required' });
        return;
      }
      const token = getStoredGithubToken(store);
      const staged = await downloadReleaseInstaller(store, {
        downloadUrl,
        filename,
        expectedSha256,
        githubToken: token,
      });
      res.json({ downloaded: true, package: staged });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const status = msg.startsWith('VALIDATION') || msg.startsWith('CHECKSUM_MISMATCH') ? 400 : msg.startsWith('PERMISSION_DENIED') ? 403 : 500;
      res.status(status).json({ error: 'DOWNLOAD_FAILED', message: msg });
    }
  });

  const updatePackageUpload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, store.paths.updatesDir),
      filename: (_req, file, cb) => {
        const clean = path.basename(file.originalname).replace(/[^A-Za-z0-9._-]/g, '_');
        cb(null, clean);
      },
    }),
    limits: { fileSize: 300 * 1024 * 1024 },
  });

  router.post('/updates/upload', updatePackageUpload.single('file'), (req: Request, res: Response) => {
    if (!req.file) {
      res.status(400).json({ error: 'VALIDATION', message: 'No update installer file uploaded' });
      return;
    }
    const ext = path.extname(req.file.filename).toLowerCase();
    if (!['.exe', '.msi', '.zip'].includes(ext)) {
      try {
        fs.unlinkSync(req.file.path);
      } catch {
        // ignore
      }
      res.status(400).json({ error: 'VALIDATION', message: 'Only .exe, .msi, or .zip update installers are supported' });
      return;
    }
    const hash = crypto.createHash('sha256').update(fs.readFileSync(req.file.path)).digest('hex');
    res.status(201).json({
      staged: true,
      filename: req.file.filename,
      sizeBytes: req.file.size,
      sha256: hash,
      filePath: req.file.path,
    });
  });

  router.post('/updates/create-safety-backup', (_req, res) => {
    try {
      const result = createPreUpdateRecoveryBackup(store);
      res.json({
        success: true,
        backupFilename: result.filename,
        filePath: result.filePath,
        sizeBytes: result.sizeBytes,
        verified: result.verified,
        schemaVersion: result.schemaVersion,
      });
    } catch (err) {
      res.status(500).json({
        success: false,
        error: 'PRE_UPDATE_BACKUP_FAILED',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.post('/updates/apply', (req: Request, res: Response) => {
    try {
      const safety = createPreUpdateRecoveryBackup(store);
      const requestedFilename =
        typeof req.body?.filename === 'string' && req.body.filename.trim()
          ? path.basename(req.body.filename.trim())
          : undefined;
      let installerPath: string | undefined;
      if (requestedFilename) {
        const candidate = resolveSafeManagedPath(store.paths.updatesDir, requestedFilename);
        if (fs.existsSync(candidate)) {
          installerPath = candidate;
        }
      }
      res.json({
        success: true,
        safetyBackupFilename: safety.filename,
        safetyBackupVerified: safety.verified,
        installerPath,
        requiresRestart: true,
        message: installerPath
          ? `Pre-update backup verified (${safety.filename}). Installer ready at ${installerPath}.`
          : `Pre-update safety recovery backup created and verified (${safety.filename}). Proceed with launching the Windows installer to complete upgrade.`,
      });
    } catch (err) {
      res.status(500).json({
        success: false,
        error: 'UPDATE_APPLY_PREP_FAILED',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // --- OPTIONAL AI / MCP LOCAL PERMISSION-GUARDED API ---
  router.get('/ai/audit', (_req, res) => {
    const rows = db
      .prepare('SELECT id, client_name as clientName, module, action, decision, summary, created_at as createdAt FROM ai_audit_logs ORDER BY created_at DESC LIMIT 50')
      .all();
    res.json(rows);
  });

  router.post('/ai/mcp/query', (req: Request, res: Response) => {
    if (!security.isAppUnlockedState()) {
      res.status(423).json({ error: 'APP_LOCKED', message: 'Application is locked.' });
      return;
    }
    const prefs = getPreferences();
    const { clientName, module: mod, action } = req.body as {
      clientName?: string;
      module: string;
      action: 'read' | 'create' | 'edit' | 'delete';
    };
    const client = String(clientName || 'Local MCP Client');
    const normalizedMod = String(mod || '').toLowerCase();
    // Safe Notes & Security credentials are ALWAYS excluded from AI/MCP access, even when unlocked!
    const isHardExcluded = /safe|vault|security|pin|credential|recovery/.test(normalizedMod);
    const perms = prefs.aiModulePermissions?.[mod];
    const allowed = !isHardExcluded && Boolean(prefs.aiMcpEnabled && perms && perms[action]);

    db.prepare(
      `INSERT INTO ai_audit_logs (id, client_name, module, action, decision, summary, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      newId(),
      client,
      mod || 'unknown',
      action || 'read',
      allowed ? 'ALLOWED' : 'DENIED',
      isHardExcluded
        ? `Hard-blocked ${action} on ${mod} (Safe Notes & Security are permanently excluded from AI/MCP)`
        : allowed
        ? `Authorized ${action} on ${mod}`
        : `Blocked ${action} on ${mod} (default-deny / permission off)`,
      nowIso()
    );

    if (!allowed) {
      res.status(403).json({
        error: 'PERMISSION_DENIED',
        message: isHardExcluded
          ? 'Safe Notes and security credentials are excluded from all AI/MCP integrations.'
          : `AI/MCP ${action} access to "${mod}" is denied by current permissions.`,
      });
      return;
    }

    // Return narrow safe read summary when permitted
    if (action === 'read' && mod === 'planner') {
      const items = db.prepare('SELECT id, title, date, state FROM planner_activities WHERE deleted_at IS NULL LIMIT 25').all();
      res.json({ module: mod, action, data: items });
      return;
    }
    if (action === 'read' && mod === 'notes') {
      const items = db.prepare('SELECT id, title, updated_at FROM notes WHERE deleted_at IS NULL LIMIT 25').all();
      res.json({ module: mod, action, data: items });
      return;
    }
    res.json({ module: mod, action, data: [], notice: 'Write operations require explicit in-app diff approval.' });
  });

  // --- GRAPHICAL PROGRESS & ANALYTICS (AUTHORITATIVE SERVER AGGREGATION, ZERO SAFE NOTES) ---
  const mapAnalyticsTarget = mapAnalyticsTargetRow;
  const mapSnapshot = mapSnapshotRow;

  const loadAnalyticsDashboard = (req: Request) => {
    const prefs = getPreferences();
    const q = req.query;
    const validRanges = new Set(['today', 'week', 'month', 'year', 'all', 'custom']);
    const rangeParam = typeof q.range === 'string' && validRanges.has(q.range) ? (q.range as AnalyticsRangePreset) : 'week';
    const validGran = new Set(['auto', 'hourly', 'daily', 'weekly', 'monthly']);
    const granularity =
      typeof q.granularity === 'string' && validGran.has(q.granularity)
        ? (q.granularity as AnalyticsGranularity)
        : 'auto';
    const validComp = new Set(['elapsed', 'full', 'none']);
    const compareMode =
      typeof q.compareMode === 'string' && validComp.has(q.compareMode)
        ? (q.compareMode as AnalyticsCompareMode)
        : 'elapsed';
    const academicScope =
      typeof q.academicScope === 'string' && q.academicScope.trim()
        ? (q.academicScope as AnalyticsAcademicScope)
        : 'all';

    const filters: AnalyticsQueryFilters = {
      range: rangeParam,
      from: typeof q.from === 'string' ? q.from : undefined,
      to: typeof q.to === 'string' ? q.to : undefined,
      periodOffset: q.periodOffset !== undefined ? Number(q.periodOffset) : 0,
      granularity,
      compareMode,
      academicScope,
      subjectId: typeof q.subjectId === 'string' && q.subjectId ? q.subjectId : null,
      projectId: typeof q.projectId === 'string' && q.projectId ? q.projectId : null,
      skillId: typeof q.skillId === 'string' && q.skillId ? q.skillId : null,
      category: typeof q.category === 'string' && q.category ? q.category : null,
      status: typeof q.status === 'string' && q.status ? q.status : null,
      includeLive: q.includeLive === 'true' || q.includeLive === '1',
      streakThresholdMin: q.streakThresholdMin !== undefined ? Number(q.streakThresholdMin) : 15,
      firstDayOfWeek: prefs.firstDayOfWeek,
      nowIso: typeof q.nowIso === 'string' && q.nowIso ? q.nowIso : undefined,
    };

    return loadAuthoritativeAnalyticsDashboard(db, filters, prefs.currency || 'INR');
  };

  router.get('/analytics/dashboard', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const payload = loadAnalyticsDashboard(req);
    if (payload.error) {
      res.status(400).json(payload);
      return;
    }
    res.json(payload);
  });

  router.get('/analytics/export/csv', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const validTables = new Set(['daily', 'sessions', 'subjects', 'projects', 'habits', 'tasks', 'revisions']);
    const table =
      typeof req.query.table === 'string' && validTables.has(req.query.table)
        ? (req.query.table as 'daily' | 'sessions' | 'subjects' | 'projects' | 'habits' | 'tasks' | 'revisions')
        : 'daily';
    const payload = loadAnalyticsDashboard(req);
    if (payload.error) {
      res.status(400).json({ error: 'VALIDATION', message: payload.error });
      return;
    }
    const csv = serializeAnalyticsCsv(table, payload);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="procurator-analytics-${table}-${payload.window.startDate}-to-${payload.window.endDate}.csv"`
    );
    res.send(csv);
  });

  router.get('/analytics/targets', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const rows = db
      .prepare('SELECT * FROM analytics_targets WHERE deleted_at IS NULL ORDER BY created_at DESC')
      .all() as Array<Record<string, unknown>>;
    res.json(rows.map(mapAnalyticsTarget));
  });

  const targetBodySchema = z.object({
    metric: z.enum([
      'productive_minutes',
      'study_minutes',
      'practice_minutes',
      'activity_minutes',
      'questions_attempted',
      'revision_sessions',
    ]),
    period: z.enum(['daily', 'weekly', 'monthly']),
    scopeType: z.enum(['all', 'scope', 'subject', 'project', 'activity_category']).optional().default('all'),
    scopeId: z.string().nullable().optional().default(null),
    scopeLabel: z.string().min(1).max(120).optional().default('All Workspace'),
    targetValue: z.number().positive(),
    unit: z.string().min(1).max(20).optional(),
    effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    effectiveTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional().default(null),
    enabled: z.boolean().optional().default(true),
  });

  router.post('/analytics/targets', (req: Request, res: Response) => {
    const parsed = targetBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'VALIDATION', message: 'Invalid analytics target payload' });
      return;
    }
    const d = parsed.data;
    const defaultUnit =
      d.metric === 'questions_attempted'
        ? 'questions'
        : d.metric === 'revision_sessions'
        ? 'revisions'
        : 'min';
    const actCatId = d.scopeType === 'activity_category' && d.scopeId ? d.scopeId : null;
    const id = newId();
    const ts = nowIso();
    db.prepare(
      `INSERT INTO analytics_targets (
        id, metric, period, scope_type, scope_id, activity_category_id, scope_label, target_value, unit,
        effective_from, effective_to, enabled, created_at, updated_at, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
    ).run(
      id,
      d.metric,
      d.period,
      d.scopeType,
      d.scopeId,
      actCatId,
      d.scopeLabel.trim(),
      d.targetValue,
      d.unit || defaultUnit,
      d.effectiveFrom || todayLocalDate(),
      d.effectiveTo,
      d.enabled ? 1 : 0,
      ts,
      ts
    );
    const created = db.prepare('SELECT * FROM analytics_targets WHERE id = ?').get(id) as Record<string, unknown>;
    res.status(201).json(mapAnalyticsTarget(created));
  });

  router.put('/analytics/targets/:id', (req: Request, res: Response) => {
    const existing = db
      .prepare('SELECT * FROM analytics_targets WHERE id = ? AND deleted_at IS NULL')
      .get(req.params.id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Target not found' });
      return;
    }
    const b = req.body as Record<string, unknown>;
    const targetValue =
      b.targetValue !== undefined ? Number(b.targetValue) : Number(existing.target_value);
    if (!Number.isFinite(targetValue) || targetValue <= 0) {
      res.status(400).json({ error: 'VALIDATION', message: 'Target value must be a positive number' });
      return;
    }
    const nextScopeType = b.scopeType !== undefined ? String(b.scopeType) : String(existing.scope_type);
    const nextScopeId = b.scopeId !== undefined ? (b.scopeId ? String(b.scopeId) : null) : (existing.scope_id as string | null);
    const nextActCatId = nextScopeType === 'activity_category' ? nextScopeId : null;
    const ts = nowIso();
    db.prepare(
      `UPDATE analytics_targets SET
        metric = ?, period = ?, scope_type = ?, scope_id = ?, activity_category_id = ?, scope_label = ?,
        target_value = ?, unit = ?, effective_from = ?, effective_to = ?, enabled = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      b.metric !== undefined ? String(b.metric) : String(existing.metric),
      b.period !== undefined ? String(b.period) : String(existing.period),
      nextScopeType,
      nextScopeId,
      nextActCatId,
      b.scopeLabel !== undefined ? String(b.scopeLabel).trim() : String(existing.scope_label),
      targetValue,
      b.unit !== undefined ? String(b.unit) : String(existing.unit),
      b.effectiveFrom !== undefined ? String(b.effectiveFrom) : String(existing.effective_from),
      b.effectiveTo !== undefined
        ? b.effectiveTo
          ? String(b.effectiveTo)
          : null
        : (existing.effective_to as string | null),
      b.enabled !== undefined ? (b.enabled ? 1 : 0) : Number(existing.enabled),
      ts,
      req.params.id
    );
    const updated = db.prepare('SELECT * FROM analytics_targets WHERE id = ?').get(req.params.id) as Record<
      string,
      unknown
    >;
    res.json(mapAnalyticsTarget(updated));
  });

  router.delete('/analytics/targets/:id', (req: Request, res: Response) => {
    db.prepare('UPDATE analytics_targets SET deleted_at = ?, updated_at = ? WHERE id = ?').run(
      nowIso(),
      nowIso(),
      req.params.id
    );
    res.json({ deleted: true });
  });

  router.get('/analytics/history', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const entityType = typeof req.query.entityType === 'string' ? req.query.entityType : null;
    const entityId = typeof req.query.entityId === 'string' ? req.query.entityId : null;
    let rows: Array<Record<string, unknown>>;
    if (entityType && entityId) {
      rows = db
        .prepare(
          'SELECT * FROM progress_history_snapshots WHERE entity_type = ? AND entity_id = ? ORDER BY recorded_at ASC'
        )
        .all(entityType, entityId) as Array<Record<string, unknown>>;
    } else if (entityType) {
      rows = db
        .prepare('SELECT * FROM progress_history_snapshots WHERE entity_type = ? ORDER BY recorded_at ASC')
        .all(entityType) as Array<Record<string, unknown>>;
    } else {
      rows = db
        .prepare('SELECT * FROM progress_history_snapshots ORDER BY recorded_at ASC LIMIT 500')
        .all() as Array<Record<string, unknown>>;
    }
    res.json(rows.map(mapSnapshot));
  });

  // =========================================================================
  // BLOC — VISUAL BLOCK DIAGRAM & INTERACTIVE 3D GRAPH WORKSPACE
  // =========================================================================

  router.get('/bloc/folders', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(listBlocFolders(db));
  });

  router.post('/bloc/folders', (req: Request, res: Response) => {
    const b = (req.body || {}) as Record<string, unknown>;
    const result = createBlocFolder(db, {
      name: String(b.name || ''),
      parentId: b.parentId ? String(b.parentId) : null,
    });
    if (!result.ok) {
      const fail = result as { ok: false; status: number; error: string; message: string };
      res.status(fail.status).json({ error: fail.error, message: fail.message });
      return;
    }
    searchIndexDirty = true;
    res.status(201).json(result.folder);
  });

  router.put('/bloc/folders/:id', (req: Request, res: Response) => {
    const b = (req.body || {}) as Record<string, unknown>;
    const result = updateBlocFolder(db, req.params.id, {
      name: b.name !== undefined ? String(b.name) : undefined,
      parentId: b.parentId !== undefined ? (b.parentId ? String(b.parentId) : null) : undefined,
      sortOrder: b.sortOrder !== undefined ? Number(b.sortOrder) : undefined,
    });
    if (!result.ok) {
      const fail = result as { ok: false; status: number; error: string; message: string };
      res.status(fail.status).json({ error: fail.error, message: fail.message });
      return;
    }
    searchIndexDirty = true;
    res.json(result.folder);
  });

  router.delete('/bloc/folders/:id', (req: Request, res: Response) => {
    const result = softDeleteBlocFolder(db, req.params.id);
    if (!result.ok) {
      const fail = result as { ok: false; status: number; error: string; message: string };
      res.status(fail.status).json({ error: fail.error, message: fail.message });
      return;
    }
    searchIndexDirty = true;
    res.json(result);
  });

  router.get('/bloc/charts', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const folderParam = req.query.folderId !== undefined ? String(req.query.folderId) : '__all__';
    const archivedParam = String(req.query.archived || 'active') as 'active' | 'archived' | 'all';
    const sortParam = String(req.query.sort || 'updated_desc') as
      | 'updated_desc'
      | 'updated_asc'
      | 'title_asc'
      | 'title_desc'
      | 'created_desc';
    const charts = listBlocCharts(db, {
      folderId: folderParam === '__all__' ? '__all__' : folderParam === '__root__' ? null : folderParam,
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      archived: archivedParam,
      favoritesOnly: req.query.favoritesOnly === '1' || req.query.favoritesOnly === 'true',
      includeDeleted: req.query.deleted === '1' || req.query.deleted === 'true',
      sort: sortParam,
    });
    res.json(charts);
  });

  router.post('/bloc/charts', (req: Request, res: Response) => {
    const b = (req.body || {}) as Record<string, unknown>;
    const result = createBlocChart(db, {
      title: typeof b.title === 'string' ? b.title : undefined,
      description: typeof b.description === 'string' ? b.description : undefined,
      folderId: b.folderId ? String(b.folderId) : null,
      tags: Array.isArray(b.tags) ? b.tags.map(String) : undefined,
      templateId: typeof b.templateId === 'string' ? b.templateId : null,
      document: b.document && typeof b.document === 'object' ? (b.document as any) : null,
      parentLink:
        b.parentLink && typeof b.parentLink === 'object'
          ? (b.parentLink as { entityType: LinkableEntityType; entityId: string; relation?: string })
          : null,
    });
    if (!result.ok) {
      const fail = result as { ok: false; status: number; error: string; message: string };
      res.status(fail.status).json({ error: fail.error, message: fail.message });
      return;
    }
    searchIndexDirty = true;
    res.status(201).json(result.chart);
  });

  router.get('/bloc/charts/:id', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const includeDeleted = req.query.includeDeleted === '1';
    const chart = getBlocChart(db, req.params.id, includeDeleted);
    if (!chart) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Chart not found.' });
      return;
    }
    res.json(chart);
  });

  router.get('/bloc/preferences', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(getBlocGraphDefaultPreferences(db));
  });

  router.put('/bloc/preferences', (req: Request, res: Response) => {
    const b = (req.body || {}) as Record<string, unknown>;
    const updated = updateBlocGraphDefaultPreferences(db, b as any);
    res.json(updated);
  });

  router.put('/bloc/charts/:id', (req: Request, res: Response) => {
    const b = (req.body || {}) as Record<string, unknown>;
    const result = updateBlocChart(db, req.params.id, {
      title: b.title !== undefined ? String(b.title) : undefined,
      description: b.description !== undefined ? String(b.description) : undefined,
      folderId: b.folderId !== undefined ? (b.folderId ? String(b.folderId) : null) : undefined,
      tags: Array.isArray(b.tags) ? b.tags.map(String) : undefined,
      favorite: b.favorite !== undefined ? Boolean(b.favorite) : undefined,
      archived: b.archived !== undefined ? Boolean(b.archived) : undefined,
      document: b.document && typeof b.document === 'object' ? (b.document as any) : undefined,
      expectedRevision:
        b.expectedRevision !== undefined && Number.isFinite(Number(b.expectedRevision))
          ? Number(b.expectedRevision)
          : undefined,
    });
    if (!result.ok) {
      const fail = result as {
        ok: false;
        status: number;
        error: string;
        message: string;
        currentChart?: unknown;
      };
      res.status(fail.status).json({
        error: fail.error,
        message: fail.message,
        currentChart: fail.currentChart,
      });
      return;
    }
    searchIndexDirty = true;
    res.json(result.chart);
  });

  router.patch('/bloc/charts/:id/viewport', (req: Request, res: Response) => {
    const b = (req.body || {}) as Record<string, unknown>;
    const result = updateBlocChartViewport(db, req.params.id, {
      camera2D: b.camera2D && typeof b.camera2D === 'object' ? (b.camera2D as any) : undefined,
      camera3D: b.camera3D && typeof b.camera3D === 'object' ? (b.camera3D as any) : undefined,
      graphSettings: b.graphSettings && typeof b.graphSettings === 'object' ? (b.graphSettings as any) : undefined,
      viewSettings: b.viewSettings && typeof b.viewSettings === 'object' ? (b.viewSettings as any) : undefined,
    });
    if (!result.ok) {
      const fail = result as { ok: false; status: number; error: string; message: string };
      res.status(fail.status).json({ error: fail.error, message: fail.message });
      return;
    }
    res.json(result);
  });

  router.post('/bloc/charts/:id/duplicate', (req: Request, res: Response) => {
    const b = (req.body || {}) as Record<string, unknown>;
    const result = duplicateBlocChart(db, req.params.id, {
      title: typeof b.title === 'string' ? b.title : undefined,
      folderId: b.folderId !== undefined ? (b.folderId ? String(b.folderId) : null) : undefined,
    });
    if (!result.ok) {
      const fail = result as { ok: false; status: number; error: string; message: string };
      res.status(fail.status).json({ error: fail.error, message: fail.message });
      return;
    }
    searchIndexDirty = true;
    res.status(201).json(result.chart);
  });

  router.delete('/bloc/charts/:id', (req: Request, res: Response) => {
    const result = softDeleteBlocChart(db, req.params.id);
    if (!result.ok) {
      const fail = result as { ok: false; status: number; error: string; message: string };
      res.status(fail.status).json({ error: fail.error, message: fail.message });
      return;
    }
    searchIndexDirty = true;
    res.json(result);
  });

  router.post('/bloc/charts/:id/restore', (req: Request, res: Response) => {
    const result = restoreBlocChart(db, req.params.id);
    if (!result.ok) {
      const fail = result as { ok: false; status: number; error: string; message: string };
      res.status(fail.status).json({ error: fail.error, message: fail.message });
      return;
    }
    searchIndexDirty = true;
    res.json(result.chart);
  });

  router.delete('/bloc/charts/:id/permanent', (req: Request, res: Response) => {
    const result = permanentDeleteBlocChart(db, req.params.id);
    if (!result.ok) {
      const fail = result as { ok: false; status: number; error: string; message: string };
      res.status(fail.status).json({ error: fail.error, message: fail.message });
      return;
    }
    searchIndexDirty = true;
    res.json(result);
  });

  router.get('/bloc/charts/:id/snapshots', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(listBlocSnapshots(db, req.params.id));
  });

  router.post('/bloc/charts/:id/snapshots', (req: Request, res: Response) => {
    const b = (req.body || {}) as Record<string, unknown>;
    const result = createBlocSnapshot(db, req.params.id, typeof b.label === 'string' ? b.label : undefined);
    if (!result.ok) {
      const fail = result as { ok: false; status: number; error: string; message: string };
      res.status(fail.status).json({ error: fail.error, message: fail.message });
      return;
    }
    res.status(201).json(result.snapshot);
  });

  router.post('/bloc/charts/:id/snapshots/:snapId/restore', (req: Request, res: Response) => {
    const result = restoreBlocSnapshotAsCopy(db, req.params.id, req.params.snapId);
    if (!result.ok) {
      const fail = result as { ok: false; status: number; error: string; message: string };
      res.status(fail.status).json({ error: fail.error, message: fail.message });
      return;
    }
    searchIndexDirty = true;
    res.status(201).json(result.chart);
  });

  router.get('/bloc/templates', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(listBlocTemplates(db));
  });

  router.post('/bloc/charts/:id/save-template', (req: Request, res: Response) => {
    const b = (req.body || {}) as Record<string, unknown>;
    const result = saveChartAsBlocTemplate(db, req.params.id, {
      name: typeof b.name === 'string' ? b.name : undefined,
      category: typeof b.category === 'string' ? b.category : undefined,
      description: typeof b.description === 'string' ? b.description : undefined,
    });
    if (!result.ok) {
      const fail = result as { ok: false; status: number; error: string; message: string };
      res.status(fail.status).json({ error: fail.error, message: fail.message });
      return;
    }
    res.status(201).json(result.template);
  });

  router.delete('/bloc/templates/:id', (req: Request, res: Response) => {
    const result = deleteBlocTemplate(db, req.params.id);
    if (!result.ok) {
      const fail = result as { ok: false; status: number; error: string; message: string };
      res.status(fail.status).json({ error: fail.error, message: fail.message });
      return;
    }
    res.json(result);
  });

  router.post('/bloc/import/preview', (req: Request, res: Response) => {
    const b = (req.body || {}) as Record<string, unknown>;
    const rawText = typeof b.rawText === 'string' ? b.rawText : '';
    const filename = typeof b.filename === 'string' ? b.filename : undefined;
    const allowRepairInvalidEdges = Boolean(b.allowRepairInvalidEdges);
    const preview = previewBlocImport({ rawText, filename, allowRepairInvalidEdges });
    res.setHeader('Cache-Control', 'no-store');
    res.json(preview);
  });

  router.post('/bloc/import/commit', (req: Request, res: Response) => {
    const b = (req.body || {}) as Record<string, unknown>;
    const result = commitBlocImport(db, store.paths, {
      rawText: typeof b.rawText === 'string' ? b.rawText : '',
      filename: typeof b.filename === 'string' ? b.filename : undefined,
      titleOverride: typeof b.titleOverride === 'string' ? b.titleOverride : undefined,
      folderId: b.folderId ? String(b.folderId) : null,
      tags: Array.isArray(b.tags) ? b.tags.map(String) : undefined,
      allowRepairInvalidEdges: Boolean(b.allowRepairInvalidEdges),
      parentLink:
        b.parentLink && typeof b.parentLink === 'object'
          ? (b.parentLink as { entityType: LinkableEntityType; entityId: string; relation?: string })
          : null,
    });
    if (!result.ok) {
      const fail = result as {
        ok: false;
        status: number;
        error: string;
        message: string;
        parseResult?: unknown;
      };
      res.status(fail.status).json({
        error: fail.error,
        message: fail.message,
        parseResult: fail.parseResult,
      });
      return;
    }
    searchIndexDirty = true;
    res.status(201).json(result);
  });

  router.post('/bloc/charts/:id/export', (req: Request, res: Response) => {
    const chart = getBlocChart(db, req.params.id);
    if (!chart) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Chart not found.' });
      return;
    }
    const b = (req.body || {}) as Record<string, unknown>;
    const format = String(b.format || 'bloc_json');
    const privacy = {
      includeDescriptions: b.includeDescriptions !== false,
      includeImages: b.includeImages !== false,
      stripWorkspaceLinks: b.stripWorkspaceLinks !== false,
    };
    const meta = {
      title: chart.title,
      description: chart.description,
      tags: chart.tags,
    };
    const hydratedDoc = hydrateBlocDocumentForExport(db, store.paths, chart, privacy);
    const selectedSet = Array.isArray(b.selectedBlockIds) && b.selectedBlockIds.length > 0
      ? new Set(b.selectedBlockIds.map(String))
      : undefined;
    const bgRaw = String(b.background || 'light');
    const background: 'transparent' | 'dark' | 'light' =
      bgRaw === 'transparent' ? 'transparent' : bgRaw === 'dark' ? 'dark' : 'light';
    const exportOpts = {
      includeDescriptions: privacy.includeDescriptions,
      includeImages: privacy.includeImages,
      includeSpeakerNotes: Boolean(b.includeSpeakerNotes),
      includeTitle: Boolean(b.includeTitle),
      includeLegend: Boolean(b.includeLegend),
      importanceFilter:
        b.importanceFilter === 'important_plus' || b.importanceFilter === 'primary_only'
          ? (b.importanceFilter as 'important_plus' | 'primary_only')
          : ('all' as const),
      background,
      margin: Number(b.margin ?? 48),
      onlyBlockIds: selectedSet,
    };
    const slug = (chart.title || 'chart').replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-|-$/g, '').slice(0, 64) || 'chart';

    res.setHeader('Cache-Control', 'no-store');
    switch (format) {
      case 'bloc_json': {
        res.json({
          filename: `${slug}.bloc.json`,
          mimeType: 'application/json',
          content: exportBlocJson(meta, hydratedDoc, exportOpts),
        });
        return;
      }
      case 'svg': {
        res.json({
          filename: `${slug}.svg`,
          mimeType: 'image/svg+xml',
          content: exportBlocSvg(meta, hydratedDoc, exportOpts),
        });
        return;
      }
      case 'csv': {
        const csv = exportBlocCsv(hydratedDoc, exportOpts);
        res.json({
          filename: `${slug}-blocks.csv`,
          edgesFilename: `${slug}-arrows.csv`,
          mimeType: 'text/csv',
          blocksCsv: csv.blocksCsv,
          edgesCsv: csv.edgesCsv,
        });
        return;
      }
      case 'mermaid': {
        const mmd = exportBlocMermaid(hydratedDoc);
        res.json({
          filename: `${slug}.mmd`,
          mimeType: 'text/plain',
          content: mmd.content,
          lossNotes: mmd.lossNotes,
        });
        return;
      }
      case 'dot': {
        const dot = exportBlocDot(meta, hydratedDoc);
        res.json({
          filename: `${slug}.dot`,
          mimeType: 'text/vnd.graphviz',
          content: dot.content,
          lossNotes: dot.lossNotes,
        });
        return;
      }
      case 'drawio': {
        const drawio = exportBlocDrawioXml(meta, hydratedDoc);
        res.json({
          filename: `${slug}.drawio`,
          mimeType: 'application/xml',
          content: drawio.content,
          lossNotes: drawio.lossNotes,
        });
        return;
      }
      case 'html_2d': {
        res.json({
          filename: `${slug}-editable.html`,
          mimeType: 'text/html',
          content: exportBlocEditable2DHtml(meta, hydratedDoc, exportOpts),
        });
        return;
      }
      case 'html_3d': {
        res.json({
          filename: `${slug}-3d-offline.html`,
          mimeType: 'text/html',
          content: exportBlocOffline3DHtml(meta, hydratedDoc, exportOpts),
        });
        return;
      }
      default: {
        res.status(400).json({ error: 'UNSUPPORTED_FORMAT', message: `Unsupported export format: ${format}` });
        return;
      }
    }
  });

  return router;
}
