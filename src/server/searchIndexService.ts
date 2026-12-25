import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { stripHtmlToPlainText, todayLocalDate } from '../shared/domainLogic';
import { extractNotePlainText, normalizeNoteDocument } from '../shared/noteLayout';
import {
  buildSafeFtsMatchQuery,
  normalizeEntityTypeAlias,
  parseSearchQuery,
  type DateFilterSpec,
  type ParsedSearchQuery,
} from '../shared/searchQueryParser';
import type {
  SavedSearchPreset,
  SearchHistoryEntry,
  SearchResponseV2,
  SearchResultItem,
} from '../shared/types';
import { newId, nowIso, resolveSafeManagedPath, type StoragePaths } from './db';
import { addDaysIso, getMonthBoundsLocal, getWeekBoundsLocal } from './financeService';

const MAX_INDEXABLE_FILE_BYTES = 15 * 1024 * 1024; // 15 MB per file cap
const MAX_INDEXED_BODY_CHARS = 32_000; // Bounded body text per document for fast FTS

// Vault entity types are permanently excluded from global search
const FORBIDDEN_VAULT_TYPES = new Set(['safe_note', 'safe_notes', 'vault', 'safe_note_folder', 'safe_note_attachment']);

const TEXT_EXTENSIONS = new Set([
  '.txt',
  '.md',
  '.markdown',
  '.json',
  '.csv',
  '.tsv',
  '.yaml',
  '.yml',
  '.xml',
  '.html',
  '.htm',
  '.css',
  '.js',
  '.ts',
  '.tsx',
  '.jsx',
  '.py',
  '.c',
  '.cpp',
  '.h',
  '.hpp',
  '.java',
  '.rs',
  '.go',
  '.sh',
  '.sql',
  '.tex',
  '.bib',
  '.ini',
  '.toml',
  '.log',
]);

interface IndexedDocumentInput {
  docId: string;
  entityType: string;
  entityId: string;
  module: string;
  route: string;
  title: string;
  subtitle: string;
  body: string;
  tags: string;
  category: string;
  subcategory: string;
  status: string;
  priority: string;
  subjectName: string;
  projectName: string;
  folderName: string;
  dueDate: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  sizeBytes: number | null;
  amountPaise: number | null;
  deepLink: Record<string, unknown>;
}

function makeDocId(entityType: string, entityId: string): string {
  return `${entityType}:${entityId}`;
}

function hashText(text: string): string {
  return crypto.createHash('sha1').update(text).digest('hex');
}

function truncateText(text: string, maxChars = MAX_INDEXED_BODY_CHARS): string {
  const s = String(text || '');
  return s.length > maxChars ? s.slice(0, maxChars) : s;
}

function parseJsonArrayStrings(raw: unknown): string[] {
  if (!raw) return [];
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return [];
    return parsed.map((x) => String(x || '').trim()).filter(Boolean);
  } catch {
    return [];
  }
}

function extractBoundedFileText(
  paths: StoragePaths,
  storedPath: string | null,
  originalName: string,
  sizeBytes: number | null
): { text: string; indexed: boolean } {
  if (!storedPath) return { text: '', indexed: false };
  if (sizeBytes !== null && sizeBytes > MAX_INDEXABLE_FILE_BYTES) {
    return { text: '', indexed: false };
  }
  const ext = path.extname(originalName || storedPath).toLowerCase();
  if (!TEXT_EXTENSIONS.has(ext)) {
    return { text: '', indexed: false };
  }
  try {
    const absPath = resolveSafeManagedPath(paths.filesDir, storedPath);
    if (!fs.existsSync(absPath)) return { text: '', indexed: false };
    const stat = fs.statSync(absPath);
    if (!stat.isFile() || stat.size > MAX_INDEXABLE_FILE_BYTES) return { text: '', indexed: false };
    const fd = fs.openSync(absPath, 'r');
    try {
      const readLen = Math.min(stat.size, MAX_INDEXED_BODY_CHARS * 2);
      const buf = Buffer.alloc(readLen);
      const bytesRead = fs.readSync(fd, buf, 0, readLen, 0);
      let text = buf.subarray(0, bytesRead).toString('utf8');
      if (ext === '.html' || ext === '.htm' || ext === '.xml') {
        text = stripHtmlToPlainText(text);
      }
      return { text: truncateText(text, MAX_INDEXED_BODY_CHARS), indexed: true };
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return { text: '', indexed: false };
  }
}

function upsertSearchDocument(db: DatabaseSync, doc: IndexedDocumentInput): void {
  if (FORBIDDEN_VAULT_TYPES.has(doc.entityType)) return;
  const ts = nowIso();
  const contentHash = hashText(
    `${doc.title}|${doc.subtitle}|${doc.body}|${doc.tags}|${doc.category}|${doc.subcategory}|${doc.status}|${doc.priority}|${doc.dueDate || ''}|${doc.amountPaise ?? ''}`
  );
  const existing = db
    .prepare('SELECT content_hash FROM search_documents WHERE doc_id = ?')
    .get(doc.docId) as { content_hash: string } | undefined;

  if (existing && existing.content_hash === contentHash) {
    return;
  }

  db.prepare('DELETE FROM search_documents_fts WHERE doc_id = ?').run(doc.docId);
  db.prepare(
    `INSERT OR REPLACE INTO search_documents (
      doc_id, entity_type, entity_id, module, route, title, subtitle, body, tags,
      category, subcategory, status, priority, subject_name, project_name, folder_name,
      due_date, created_at, updated_at, size_bytes, amount_paise, deep_link_json, content_hash, indexed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    doc.docId,
    doc.entityType,
    doc.entityId,
    doc.module,
    doc.route,
    doc.title,
    doc.subtitle,
    truncateText(doc.body),
    doc.tags,
    doc.category,
    doc.subcategory,
    doc.status,
    doc.priority,
    doc.subjectName,
    doc.projectName,
    doc.folderName,
    doc.dueDate,
    doc.createdAt,
    doc.updatedAt || doc.createdAt || ts,
    doc.sizeBytes,
    doc.amountPaise,
    JSON.stringify(doc.deepLink || {}),
    contentHash,
    ts
  );

  db.prepare(
    `INSERT INTO search_documents_fts (
      doc_id, title, subtitle, body, tags, category, subcategory, subject_name, project_name, folder_name
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    doc.docId,
    doc.title,
    doc.subtitle,
    truncateText(doc.body),
    doc.tags,
    doc.category,
    doc.subcategory,
    doc.subjectName,
    doc.projectName,
    doc.folderName
  );
}

export function removeIndexedEntity(db: DatabaseSync, entityType: string, entityId: string): void {
  const docId = makeDocId(entityType, entityId);
  db.prepare('DELETE FROM search_documents_fts WHERE doc_id = ?').run(docId);
  db.prepare('DELETE FROM search_documents WHERE doc_id = ?').run(docId);
}

function buildLookupMaps(db: DatabaseSync) {
  const subjectNames = new Map<string, string>();
  const subjectRows = db
    .prepare('SELECT id, name FROM academic_subjects WHERE deleted_at IS NULL')
    .all() as Array<{ id: string; name: string }>;
  for (const r of subjectRows) subjectNames.set(r.id, r.name);

  const projectNames = new Map<string, string>();
  const projectRows = db
    .prepare('SELECT id, title FROM projects WHERE deleted_at IS NULL')
    .all() as Array<{ id: string; title: string }>;
  for (const r of projectRows) projectNames.set(r.id, r.title);

  const managedFolderNames = new Map<string, string>();
  const mfRows = db
    .prepare('SELECT id, name FROM managed_folders WHERE deleted_at IS NULL')
    .all() as Array<{ id: string; name: string }>;
  for (const r of mfRows) managedFolderNames.set(r.id, r.name);

  const noteFolderNames = new Map<string, string>();
  const nfRows = db
    .prepare('SELECT id, name FROM note_folders WHERE deleted_at IS NULL')
    .all() as Array<{ id: string; name: string }>;
  for (const r of nfRows) noteFolderNames.set(r.id, r.name);

  const activityCategoryNames = new Map<string, string>();
  try {
    const acRows = db
      .prepare('SELECT id, name FROM activity_categories')
      .all() as Array<{ id: string; name: string }>;
    for (const r of acRows) activityCategoryNames.set(r.id, r.name);
  } catch {
    // Table may not exist yet before v19 migration runs in isolated test helpers
  }

  return { subjectNames, projectNames, managedFolderNames, noteFolderNames, activityCategoryNames };
}

export function rebuildSearchIndex(
  db: DatabaseSync,
  paths: StoragePaths,
  opts: { includeDocumentContent?: boolean } = {}
): { indexedCount: number; indexedFilesWithContent: number; durationMs: number } {
  const started = Date.now();
  const includeDocContent = opts.includeDocumentContent !== false;
  const { subjectNames, projectNames, managedFolderNames, noteFolderNames, activityCategoryNames } = buildLookupMaps(db);
  let indexedCount = 0;
  let indexedFilesWithContent = 0;

  db.exec('BEGIN;');
  try {
    db.exec('DELETE FROM search_documents_fts; DELETE FROM search_documents;');

    const insert = (doc: IndexedDocumentInput) => {
      upsertSearchDocument(db, doc);
      indexedCount += 1;
    };

    // 1. Notes (excluding Safe Notes Vault permanently!)
    const notes = db
      .prepare(
        `SELECT n.id, n.title, n.folder_id, n.pinned, n.created_at, n.updated_at, sc.document_json
         FROM notes n
         LEFT JOIN shared_note_contents sc ON sc.id = n.shared_content_id
         WHERE n.deleted_at IS NULL`
      )
      .all() as Array<Record<string, unknown>>;
    for (const r of notes) {
      let body = '';
      if (r.document_json) {
        try {
          const parsed = normalizeNoteDocument(JSON.parse(String(r.document_json)));
          body = extractNotePlainText(parsed);
        } catch {
          body = '';
        }
      }
      const folderName = r.folder_id ? noteFolderNames.get(String(r.folder_id)) || '' : '';
      insert({
        docId: makeDocId('note', String(r.id)),
        entityType: 'note',
        entityId: String(r.id),
        module: 'notes',
        route: 'notes',
        title: String(r.title || 'Untitled Note'),
        subtitle: folderName ? `Notes · ${folderName}` : 'General Notes',
        body,
        tags: r.pinned ? 'pinned' : '',
        category: folderName || 'Notes',
        subcategory: '',
        status: '',
        priority: '',
        subjectName: '',
        projectName: '',
        folderName,
        dueDate: null,
        createdAt: r.created_at ? String(r.created_at) : null,
        updatedAt: r.updated_at ? String(r.updated_at) : null,
        sizeBytes: null,
        amountPaise: null,
        deepLink: {
          module: 'notes',
          entityType: 'note',
          entityId: String(r.id),
          folderId: r.folder_id ? String(r.folder_id) : null,
        },
      });
    }

    // 2. Tasks (+ subtasks)
    const subtasksByTask = new Map<string, string[]>();
    try {
      const subRows = db
        .prepare('SELECT task_id, title FROM task_subtasks WHERE deleted_at IS NULL')
        .all() as Array<{ task_id: string; title: string }>;
      for (const sr of subRows) {
        const list = subtasksByTask.get(sr.task_id) || [];
        list.push(sr.title);
        subtasksByTask.set(sr.task_id, list);
      }
    } catch {
      // ignore if table empty
    }

    const tasks = db
      .prepare('SELECT * FROM tasks WHERE deleted_at IS NULL')
      .all() as Array<Record<string, unknown>>;
    for (const r of tasks) {
      const id = String(r.id);
      const subs = subtasksByTask.get(id) || [];
      const status = String(r.status || (Number(r.completed) ? 'completed' : 'not_started'));
      const subjId = r.related_subject_id
        ? String(r.related_subject_id)
        : r.linked_module === 'study-hub' && r.linked_entity_id
        ? String(r.linked_entity_id)
        : '';
      const projId = r.related_project_id
        ? String(r.related_project_id)
        : r.linked_module === 'projects' && r.linked_entity_id
        ? String(r.linked_entity_id)
        : '';
      const subjectName = subjId ? subjectNames.get(subjId) || '' : '';
      const projectName = projId ? projectNames.get(projId) || '' : '';
      const bodyParts = [String(r.description || ''), String(r.notes || ''), subs.join(' ')].filter(Boolean);
      insert({
        docId: makeDocId('task', id),
        entityType: 'task',
        entityId: id,
        module: 'planner',
        route: 'planner',
        title: String(r.title || ''),
        subtitle: `Task · ${status}${r.due_date ? ` · Due ${String(r.due_date)}` : ''}`,
        body: bodyParts.join('\n'),
        tags: '',
        category: String(r.category || ''),
        subcategory: String(r.subcategory || ''),
        status,
        priority: String(r.priority || 'medium'),
        subjectName,
        projectName,
        folderName: '',
        dueDate: r.due_date ? String(r.due_date) : null,
        createdAt: r.created_at ? String(r.created_at) : null,
        updatedAt: r.updated_at ? String(r.updated_at) : null,
        sizeBytes: null,
        amountPaise: null,
        deepLink: {
          module: 'planner',
          entityType: 'task',
          entityId: id,
          date: r.due_date ? String(r.due_date) : null,
        },
      });
    }

    // 3. Calendar Events (uses name + date in SQLite schema)
    const events = db
      .prepare('SELECT * FROM calendar_events WHERE deleted_at IS NULL')
      .all() as Array<Record<string, unknown>>;
    for (const r of events) {
      const id = String(r.id);
      const subjectName = r.related_subject_id ? subjectNames.get(String(r.related_subject_id)) || '' : '';
      const projectName = r.related_project_id ? projectNames.get(String(r.related_project_id)) || '' : '';
      const evDate = r.date ? String(r.date) : null;
      insert({
        docId: makeDocId('event', id),
        entityType: 'event',
        entityId: id,
        module: 'planner',
        route: 'planner',
        title: String(r.name || ''),
        subtitle: `Event · ${evDate || ''}${r.start_time ? ` ${String(r.start_time)}` : ''}`,
        body: [String(r.description || ''), String(r.location || ''), String(r.notes || '')].filter(Boolean).join('\n'),
        tags: '',
        category: String(r.category || 'Other'),
        subcategory: '',
        status: 'scheduled',
        priority: 'medium',
        subjectName,
        projectName,
        folderName: '',
        dueDate: evDate,
        createdAt: r.created_at ? String(r.created_at) : null,
        updatedAt: r.updated_at ? String(r.updated_at) : null,
        sizeBytes: null,
        amountPaise: null,
        deepLink: {
          module: 'planner',
          entityType: 'event',
          entityId: id,
          date: evDate,
        },
      });
    }

    // 4. Reminders (one per series)
    const reminders = db
      .prepare('SELECT * FROM reminders WHERE deleted_at IS NULL')
      .all() as Array<Record<string, unknown>>;
    for (const r of reminders) {
      const id = String(r.id);
      const remStatus = Number(r.paused) ? 'paused' : Number(r.enabled ?? 1) ? 'active' : 'disabled';
      insert({
        docId: makeDocId('reminder', id),
        entityType: 'reminder',
        entityId: id,
        module: 'reminders',
        route: 'reminders',
        title: String(r.title || ''),
        subtitle: `Reminder · ${String(r.date || '')}${r.time ? ` ${String(r.time)}` : ''}`,
        body: String(r.description || ''),
        tags: '',
        category: String(r.category || 'Personal'),
        subcategory: '',
        status: remStatus,
        priority: String(r.priority || 'normal'),
        subjectName: '',
        projectName: '',
        folderName: '',
        dueDate: r.date ? String(r.date) : null,
        createdAt: r.created_at ? String(r.created_at) : null,
        updatedAt: r.updated_at ? String(r.updated_at) : null,
        sizeBytes: null,
        amountPaise: null,
        deepLink: {
          module: 'reminders',
          entityType: 'reminder',
          entityId: id,
          date: r.date ? String(r.date) : null,
        },
      });
    }

    // 4b. Planner Activities
    const activities = db
      .prepare('SELECT * FROM planner_activities WHERE deleted_at IS NULL')
      .all() as Array<Record<string, unknown>>;
    for (const r of activities) {
      const id = String(r.id);
      const subjectName = r.linked_subject_id ? subjectNames.get(String(r.linked_subject_id)) || '' : '';
      const projectName = r.linked_project_id ? projectNames.get(String(r.linked_project_id)) || '' : '';
      const actCatName =
        (r.activity_category_id ? activityCategoryNames.get(String(r.activity_category_id)) : undefined) ||
        String(r.category || 'Personal');
      const actSubcatName = r.activity_subcategory_id
        ? activityCategoryNames.get(String(r.activity_subcategory_id)) || ''
        : String(r.tracked_work_kind || '');
      insert({
        docId: makeDocId('activity', id),
        entityType: 'activity',
        entityId: id,
        module: 'planner',
        route: 'planner',
        title: String(r.title || ''),
        subtitle: `Planner · ${actCatName}${r.date ? ` · ${String(r.date)}` : ''}`,
        body: [String(r.description || ''), String(r.notes || '')].filter(Boolean).join('\n'),
        tags: '',
        category: actCatName,
        subcategory: actSubcatName,
        status: String(r.state || 'planned'),
        priority: String(r.priority || 'medium'),
        subjectName,
        projectName,
        folderName: '',
        dueDate: r.date ? String(r.date) : null,
        createdAt: r.created_at ? String(r.created_at) : null,
        updatedAt: r.created_at ? String(r.created_at) : null,
        sizeBytes: null,
        amountPaise: null,
        deepLink: {
          module: 'planner',
          entityType: 'activity',
          entityId: id,
          date: r.date ? String(r.date) : null,
        },
      });
    }

    // 5. Study Hub: Sections, Subjects, Units
    const sections = db
      .prepare('SELECT * FROM study_sections WHERE deleted_at IS NULL')
      .all() as Array<Record<string, unknown>>;
    for (const r of sections) {
      const id = String(r.id);
      insert({
        docId: makeDocId('section', id),
        entityType: 'section',
        entityId: id,
        module: 'study-hub',
        route: 'study-hub',
        title: String(r.name || ''),
        subtitle: 'Study Hub Section',
        body: String(r.description || ''),
        tags: '',
        category: 'Study Hub',
        subcategory: String(r.template_type || ''),
        status: Number(r.archived) ? 'archived' : 'active',
        priority: '',
        subjectName: '',
        projectName: '',
        folderName: '',
        dueDate: null,
        createdAt: r.created_at ? String(r.created_at) : null,
        updatedAt: r.updated_at ? String(r.updated_at) : null,
        sizeBytes: null,
        amountPaise: null,
        deepLink: { module: 'study-hub', entityType: 'section', entityId: id, section: id },
      });
    }

    const subjects = db
      .prepare('SELECT * FROM academic_subjects WHERE deleted_at IS NULL')
      .all() as Array<Record<string, unknown>>;
    for (const r of subjects) {
      const id = String(r.id);
      insert({
        docId: makeDocId('subject', id),
        entityType: 'subject',
        entityId: id,
        module: 'study-hub',
        route: 'study-hub',
        title: String(r.name || ''),
        subtitle: `Subject${r.code ? ` · ${String(r.code)}` : ''}`,
        body: [String(r.code || ''), String(r.description || '')].filter(Boolean).join('\n'),
        tags: '',
        category: String(r.scope || 'Study Hub'),
        subcategory: '',
        status: '',
        priority: '',
        subjectName: String(r.name || ''),
        projectName: '',
        folderName: '',
        dueDate: null,
        createdAt: r.created_at ? String(r.created_at) : null,
        updatedAt: r.updated_at ? String(r.updated_at) : null,
        sizeBytes: null,
        amountPaise: null,
        deepLink: {
          module: 'study-hub',
          entityType: 'subject',
          entityId: id,
          section: r.section_id ? String(r.section_id) : null,
        },
      });
    }

    const units = db
      .prepare('SELECT * FROM academic_units WHERE deleted_at IS NULL')
      .all() as Array<Record<string, unknown>>;
    for (const r of units) {
      const id = String(r.id);
      const subj = subjectNames.get(String(r.subject_id || '')) || '';
      const unitStatus = Number(r.completed) ? 'completed' : Number(r.progress || 0) > 0 ? 'in_progress' : 'not_started';
      insert({
        docId: makeDocId('unit', id),
        entityType: 'unit',
        entityId: id,
        module: 'study-hub',
        route: 'study-hub',
        title: String(r.title || ''),
        subtitle: subj ? `Unit · ${subj}` : 'Syllabus Unit',
        body: `${String(r.progress || 0)}% complete`,
        tags: '',
        category: subj,
        subcategory: '',
        status: unitStatus,
        priority: '',
        subjectName: subj,
        projectName: '',
        folderName: '',
        dueDate: null,
        createdAt: r.updated_at ? String(r.updated_at) : null,
        updatedAt: r.updated_at ? String(r.updated_at) : null,
        sizeBytes: null,
        amountPaise: null,
        deepLink: { module: 'study-hub', entityType: 'unit', entityId: id },
      });
    }

    // 6. Projects (Adaptive engineering fields + journal entries + versions + test names)
    const projects = db
      .prepare('SELECT * FROM projects WHERE deleted_at IS NULL')
      .all() as Array<Record<string, unknown>>;
    for (const r of projects) {
      const id = String(r.id);
      const domains = parseJsonArrayStrings(r.domains_json);
      const tags = parseJsonArrayStrings(r.tags_json);
      const tools = parseJsonArrayStrings(r.tools_used_json);
      const aiMethods = parseJsonArrayStrings(r.ai_methods_json);
      const subcats = (
        db.prepare('SELECT subcategory_name FROM project_subcategories WHERE project_id = ?').all(id) as Array<{
          subcategory_name: string;
        }>
      ).map((x) => x.subcategory_name);
      const journalText = (
        db
          .prepare(
            'SELECT title, content_markdown FROM project_journal_entries WHERE project_id = ? AND deleted_at IS NULL ORDER BY entry_date DESC LIMIT 25'
          )
          .all(id) as Array<{ title: string; content_markdown: string }>
      )
        .map((j) => `${j.title} ${j.content_markdown}`)
        .join('\n');
      const versionsText = (
        db.prepare('SELECT version_tag, title FROM project_versions WHERE project_id = ?').all(id) as Array<{
          version_tag: string;
          title: string;
        }>
      )
        .map((v) => `${v.version_tag} ${v.title}`)
        .join(' ');
      const ov = (() => {
        try {
          const parsed = JSON.parse(String(r.overview_json || '{}')) as Record<string, unknown>;
          return [
            parsed.problemStatement,
            parsed.motivation,
            parsed.expectedOutcome,
            parsed.currentState,
            parsed.nextAction,
          ]
            .filter((x) => typeof x === 'string' && x)
            .join('\n');
        } catch {
          return '';
        }
      })();

      insert({
        docId: makeDocId('project', id),
        entityType: 'project',
        entityId: id,
        module: 'projects',
        route: 'projects',
        title: String(r.title || ''),
        subtitle: `Project · ${domains.join(' + ') || String(r.category || 'General')} · ${String(r.status || 'Yet to Start')}`,
        body: [
          String(r.objective || ''),
          String(r.requirements || ''),
          String(r.current_stage || ''),
          ov,
          journalText,
          versionsText,
        ]
          .filter(Boolean)
          .join('\n'),
        tags: [...tags, ...tools, ...aiMethods, ...domains].join(' '),
        category: String(r.category || ''),
        subcategory: [...subcats, String(r.current_stage || '')].filter(Boolean).join(', '),
        status: String(r.status || ''),
        priority: String(r.priority || 'medium'),
        subjectName: '',
        projectName: String(r.title || ''),
        folderName: '',
        dueDate: r.target_date ? String(r.target_date) : null,
        createdAt: r.created_at ? String(r.created_at) : null,
        updatedAt: r.last_activity_at
          ? String(r.last_activity_at)
          : r.updated_at
            ? String(r.updated_at)
            : r.created_at
              ? String(r.created_at)
              : null,
        sizeBytes: null,
        amountPaise: null,
        deepLink: { module: 'projects', entityType: 'project', entityId: id },
      });
    }

    // 6b. Future Plans
    const futurePlans = db
      .prepare('SELECT * FROM future_plans WHERE deleted_at IS NULL')
      .all() as Array<Record<string, unknown>>;
    for (const r of futurePlans) {
      const id = String(r.id);
      insert({
        docId: makeDocId('future_plan', id),
        entityType: 'future_plan',
        entityId: id,
        module: 'future-plans',
        route: 'future-plans',
        title: String(r.title || ''),
        subtitle: `Future Plans · ${String(r.horizon_key || '')}`,
        body: [String(r.description || ''), parseJsonArrayStrings(r.objectives_json).join(' ')].filter(Boolean).join('\n'),
        tags: '',
        category: String(r.horizon_key || ''),
        subcategory: '',
        status: '',
        priority: '',
        subjectName: '',
        projectName: '',
        folderName: '',
        dueDate: r.end_date ? String(r.end_date) : null,
        createdAt: r.created_at ? String(r.created_at) : null,
        updatedAt: r.created_at ? String(r.created_at) : null,
        sizeBytes: null,
        amountPaise: null,
        deepLink: { module: 'future-plans', entityType: 'future_plan', entityId: id },
      });
    }

    // 6c. Revision Plans
    const revisions = db
      .prepare('SELECT * FROM revision_plans WHERE deleted_at IS NULL')
      .all() as Array<Record<string, unknown>>;
    for (const r of revisions) {
      const id = String(r.id);
      const subName = (r.subject_id ? subjectNames.get(String(r.subject_id)) : undefined) || String(r.subject_name || '');
      insert({
        docId: makeDocId('revision', id),
        entityType: 'revision',
        entityId: id,
        module: 'revision-review',
        route: 'revision-review',
        title: String(r.topic_name || ''),
        subtitle: `Revision · ${subName || String(r.scope || '')}`,
        body: [subName, String(r.scope || ''), String(r.first_studied_date || '')].filter(Boolean).join('\n'),
        tags: '',
        category: String(r.scope || ''),
        subcategory: '',
        status: '',
        priority: '',
        subjectName: subName,
        projectName: '',
        folderName: '',
        dueDate: r.first_studied_date ? String(r.first_studied_date) : null,
        createdAt: r.created_at ? String(r.created_at) : null,
        updatedAt: r.created_at ? String(r.created_at) : null,
        sizeBytes: null,
        amountPaise: null,
        deepLink: { module: 'revision-review', entityType: 'revision', entityId: id },
      });
    }

    // 7. Resources
    const resources = db
      .prepare('SELECT * FROM resources WHERE deleted_at IS NULL')
      .all() as Array<Record<string, unknown>>;
    for (const r of resources) {
      const id = String(r.id);
      insert({
        docId: makeDocId('resource', id),
        entityType: 'resource',
        entityId: id,
        module: 'resources',
        route: 'resources',
        title: String(r.title || ''),
        subtitle: `Resource · ${String(r.category || '')}`,
        body: [String(r.description || ''), String(r.url || '')].filter(Boolean).join('\n'),
        tags: parseJsonArrayStrings(r.tags_json).join(' '),
        category: String(r.category || ''),
        subcategory: '',
        status: '',
        priority: '',
        subjectName: '',
        projectName: '',
        folderName: '',
        dueDate: null,
        createdAt: r.created_at ? String(r.created_at) : null,
        updatedAt: r.created_at ? String(r.created_at) : null,
        sizeBytes: null,
        amountPaise: null,
        deepLink: { module: 'resources', entityType: 'resource', entityId: id },
      });
    }

    // 8. Tools & Components (inventory_items + toolboxes + parent group names)
    const tbRows = db
      .prepare('SELECT id, name, parent_id FROM inventory_toolboxes WHERE deleted_at IS NULL')
      .all() as Array<{ id: string; name: string; parent_id: string | null }>;
    const tbMap = new Map(tbRows.map((t) => [String(t.id), t]));
    const resolveToolboxPath = (tbId: string | null | undefined): string => {
      if (!tbId) return '';
      const names: string[] = [];
      const seen = new Set<string>();
      let cur: string | null = String(tbId);
      while (cur && !seen.has(cur)) {
        seen.add(cur);
        const row = tbMap.get(cur);
        if (!row) break;
        names.unshift(String(row.name));
        cur = row.parent_id ? String(row.parent_id) : null;
      }
      return names.join(' / ');
    };
    const inv = db
      .prepare('SELECT * FROM inventory_items WHERE deleted_at IS NULL')
      .all() as Array<Record<string, unknown>>;
    const invNames = new Map<string, string>();
    for (const r of inv) invNames.set(String(r.id), String(r.name || ''));
    for (const r of inv) {
      const id = String(r.id);
      const itemMode = String(r.item_mode || 'single');
      const parentName = r.parent_group_id ? invNames.get(String(r.parent_group_id)) || '' : '';
      const tbPath = resolveToolboxPath(r.toolbox_id ? String(r.toolbox_id) : null);
      const binLabel = String(r.bin_label || '');
      const locLabel = [tbPath, binLabel || String(r.storage_location || '')].filter(Boolean).join(' · ');
      const tags = parseJsonArrayStrings(r.tags_json).join(' ');
      let specsText = '';
      try {
        const parsedSpecs = JSON.parse(String(r.specifications_json || '[]'));
        if (Array.isArray(parsedSpecs)) {
          specsText = parsedSpecs
            .map((s) => `${String(s?.key || '')} ${String(s?.value || '')} ${String(s?.unit || '')}`.trim())
            .filter(Boolean)
            .join(' ');
        }
      } catch {
        specsText = '';
      }
      const titleText =
        itemMode === 'variant' && parentName
          ? `${parentName} — ${String(r.name || r.model_type || '')}`
          : String(r.name || '');
      insert({
        docId: makeDocId('inventory', id),
        entityType: 'inventory',
        entityId: id,
        module: 'tools-components',
        route: 'tools-components',
        title: titleText,
        subtitle: [
          'Tools & Components',
          itemMode === 'multiple' ? 'Group' : itemMode === 'variant' ? 'Variant' : '',
          String(r.category || ''),
          locLabel,
        ]
          .filter(Boolean)
          .join(' · '),
        body: [
          parentName,
          String(r.name || ''),
          String(r.model_type || ''),
          tbPath,
          binLabel,
          String(r.storage_location || ''),
          String(r.description || ''),
          String(r.purpose || ''),
          specsText,
          String(r.notes || ''),
        ]
          .filter(Boolean)
          .join('\n'),
        tags,
        category: String(r.category || ''),
        subcategory: String(r.subcategory_name || r.model_type || ''),
        status: '',
        priority: '',
        subjectName: '',
        projectName: '',
        folderName: locLabel,
        dueDate: null,
        createdAt: r.created_at ? String(r.created_at) : null,
        updatedAt: r.updated_at ? String(r.updated_at) : r.created_at ? String(r.created_at) : null,
        sizeBytes: null,
        amountPaise:
          r.price_unknown
            ? null
            : r.unit_price_paise !== null && r.unit_price_paise !== undefined
              ? Number(r.unit_price_paise)
              : null,
        deepLink: { module: 'tools-components', entityType: 'inventory', entityId: id },
      });
    }

    // 9. Financial Transactions (Title + Full Multiline Description + Category + Subcategory + Tags)
    const txs = db
      .prepare('SELECT * FROM financial_transactions WHERE deleted_at IS NULL')
      .all() as Array<Record<string, unknown>>;
    for (const r of txs) {
      const id = String(r.id);
      const title = String(r.title || '').trim();
      const desc = String(r.description || '');
      const cat = String(r.category || '');
      const subcat = String(r.subcategory || '');
      const tags = parseJsonArrayStrings(r.tags_json).join(' ');
      const projectName = r.project_id ? projectNames.get(String(r.project_id)) || '' : '';
      const displayTitle = title || (desc ? desc.split('\n')[0].slice(0, 90) : '') || cat || 'Transaction';
      insert({
        docId: makeDocId('transaction', id),
        entityType: 'transaction',
        entityId: id,
        module: 'money-manager',
        route: 'money-manager',
        title: displayTitle,
        subtitle: `${String(r.tx_type || 'expense')} · ${cat}${subcat ? ` › ${subcat}` : ''} · ${String(r.date || '')}`,
        body: [desc, String(r.payment_method || ''), String(r.expense_nature || '')].filter(Boolean).join('\n'),
        tags,
        category: cat,
        subcategory: subcat,
        status: String(r.tx_type || ''),
        priority: '',
        subjectName: '',
        projectName,
        folderName: '',
        dueDate: r.date ? String(r.date) : null,
        createdAt: r.created_at ? String(r.created_at) : null,
        updatedAt: r.created_at ? String(r.created_at) : null,
        sizeBytes: null,
        amountPaise: Number(r.amount_paise || 0),
        deepLink: {
          module: 'money-manager',
          entityType: 'transaction',
          entityId: id,
          date: r.date ? String(r.date) : null,
        },
      });
    }

    // 10. Habits, Learning Items & Study Logs (habits uses archived = 0, no deleted_at)
    const habits = db
      .prepare('SELECT * FROM habits WHERE archived = 0')
      .all() as Array<Record<string, unknown>>;
    for (const r of habits) {
      const id = String(r.id);
      insert({
        docId: makeDocId('habit', id),
        entityType: 'habit',
        entityId: id,
        module: 'planner',
        route: 'planner',
        title: String(r.name || ''),
        subtitle: 'Habit',
        body: '',
        tags: '',
        category: 'Habit',
        subcategory: '',
        status: 'active',
        priority: '',
        subjectName: '',
        projectName: '',
        folderName: '',
        dueDate: null,
        createdAt: r.created_at ? String(r.created_at) : null,
        updatedAt: r.created_at ? String(r.created_at) : null,
        sizeBytes: null,
        amountPaise: null,
        deepLink: { module: 'planner', entityType: 'habit', entityId: id },
      });
    }

    const learning = db
      .prepare('SELECT * FROM learning_items WHERE deleted_at IS NULL')
      .all() as Array<Record<string, unknown>>;
    for (const r of learning) {
      const id = String(r.id);
      insert({
        docId: makeDocId('learning_item', id),
        entityType: 'learning_item',
        entityId: id,
        module: 'other-skills',
        route: 'other-skills',
        title: String(r.title || ''),
        subtitle: `Other Skills · ${String(r.category || r.type || '')}`,
        body: [String(r.author_or_provider || ''), String(r.current_topic_or_chapter || ''), String(r.notes || '')]
          .filter(Boolean)
          .join('\n'),
        tags: '',
        category: String(r.category || ''),
        subcategory: String(r.type || ''),
        status: String(r.status || ''),
        priority: '',
        subjectName: '',
        projectName: '',
        folderName: '',
        dueDate: null,
        createdAt: r.created_at ? String(r.created_at) : null,
        updatedAt: r.created_at ? String(r.created_at) : null,
        sizeBytes: null,
        amountPaise: null,
        deepLink: { module: 'other-skills', entityType: 'learning_item', entityId: id },
      });
    }

    const sessions = db
      .prepare('SELECT * FROM study_sessions WHERE deleted_at IS NULL')
      .all() as Array<Record<string, unknown>>;
    for (const r of sessions) {
      const id = String(r.id);
      const catName =
        (r.activity_category_id ? activityCategoryNames.get(String(r.activity_category_id)) : undefined) ||
        String(r.kind || 'Activity');
      const subcatName = r.activity_subcategory_id
        ? activityCategoryNames.get(String(r.activity_subcategory_id)) || ''
        : '';
      const subjName = r.subject_id
        ? subjectNames.get(String(r.subject_id)) || String(r.subject_name || '')
        : String(r.subject_name || '');
      const projName = r.project_id ? projectNames.get(String(r.project_id)) || '' : '';
      const durMin = Math.round(Number(r.duration_sec || 0) / 60);
      insert({
        docId: makeDocId('study_log', id),
        entityType: 'study_log',
        entityId: id,
        module: 'study-log',
        route: 'study-log',
        title: String(r.subject_name || r.topic_name || catName || 'Activity Session'),
        subtitle: `Activity Log · ${catName}${subcatName ? ` › ${subcatName}` : ''}${r.date ? ` · ${String(r.date)}` : ''}${durMin > 0 ? ` · ${durMin}m` : ''}`,
        body: [String(r.topic_name || ''), String(r.description || ''), String(r.summary || ''), String(r.next_topic || '')]
          .filter(Boolean)
          .join('\n'),
        tags: '',
        category: catName,
        subcategory: subcatName,
        status: String(r.kind || ''),
        priority: '',
        subjectName: subjName,
        projectName: projName,
        folderName: '',
        dueDate: r.date ? String(r.date) : null,
        createdAt: r.created_at ? String(r.created_at) : null,
        updatedAt: r.updated_at ? String(r.updated_at) : r.created_at ? String(r.created_at) : null,
        sizeBytes: null,
        amountPaise: null,
        deepLink: {
          module: 'study-log',
          entityType: 'study_log',
          entityId: id,
          date: r.date ? String(r.date) : null,
        },
      });
    }

    // 11. Managed Folders & Files (strictly excluding any vault-owned items!)
    const folders = db
      .prepare(
        "SELECT * FROM managed_folders WHERE deleted_at IS NULL AND LOWER(COALESCE(owner_type, '')) NOT LIKE '%safe_note%' AND LOWER(COALESCE(owner_type, '')) NOT LIKE '%vault%'"
      )
      .all() as Array<Record<string, unknown>>;
    for (const r of folders) {
      const id = String(r.id);
      const ownerType = String(r.owner_type || '');
      const ownerId = String(r.owner_id || '');
      const route = ownerType.includes('project') ? 'projects' : 'study-hub';
      insert({
        docId: makeDocId('folder', id),
        entityType: 'folder',
        entityId: id,
        module: route,
        route,
        title: String(r.name || ''),
        subtitle: `Folder · ${String(r.category || ownerType)}`,
        body: '',
        tags: '',
        category: String(r.category || ''),
        subcategory: '',
        status: '',
        priority: '',
        subjectName: ownerType.includes('subject') ? subjectNames.get(ownerId) || '' : '',
        projectName: ownerType.includes('project') ? projectNames.get(ownerId) || '' : '',
        folderName: String(r.name || ''),
        dueDate: null,
        createdAt: r.created_at ? String(r.created_at) : null,
        updatedAt: r.updated_at ? String(r.updated_at) : null,
        sizeBytes: null,
        amountPaise: null,
        deepLink: {
          module: route,
          entityType: 'folder',
          entityId: id,
          folderId: id,
          section: route === 'study-hub' ? ownerId : null,
        },
      });
    }

    const files = db
      .prepare(
        "SELECT * FROM managed_files WHERE deleted_at IS NULL AND LOWER(COALESCE(owner_type, '')) NOT LIKE '%safe_note%' AND LOWER(COALESCE(owner_type, '')) NOT LIKE '%vault%'"
      )
      .all() as Array<Record<string, unknown>>;
    for (const r of files) {
      const id = String(r.id);
      const ownerType = String(r.owner_type || '');
      const ownerId = String(r.owner_id || '');
      const route = ownerType.includes('project') ? 'projects' : 'study-hub';
      const origName = String(r.display_name || 'File');
      const sizeBytes = r.size_bytes !== null && r.size_bytes !== undefined ? Number(r.size_bytes) : null;
      const folderName = r.folder_id ? managedFolderNames.get(String(r.folder_id)) || '' : '';
      let bodyText = '';
      if (includeDocContent) {
        const extracted = extractBoundedFileText(
          paths,
          r.storage_key ? String(r.storage_key) : null,
          origName,
          sizeBytes
        );
        if (extracted.indexed && extracted.text) {
          indexedFilesWithContent += 1;
          bodyText = extracted.text;
        }
      }
      insert({
        docId: makeDocId('file', id),
        entityType: 'file',
        entityId: id,
        module: route,
        route,
        title: origName,
        subtitle: `File${folderName ? ` · ${folderName}` : ''}${r.category ? ` · ${String(r.category)}` : ''}`,
        body: bodyText,
        tags: parseJsonArrayStrings(r.tags_json).join(' '),
        category: String(r.category || ''),
        subcategory: path.extname(origName).replace(/^\./, '').toLowerCase(),
        status: '',
        priority: '',
        subjectName: ownerType.includes('subject') ? subjectNames.get(ownerId) || '' : '',
        projectName: ownerType.includes('project') ? projectNames.get(ownerId) || '' : '',
        folderName,
        dueDate: null,
        createdAt: r.created_at ? String(r.created_at) : null,
        updatedAt: r.updated_at ? String(r.updated_at) : null,
        sizeBytes,
        amountPaise: null,
        deepLink: {
          module: route,
          entityType: 'file',
          entityId: id,
          fileId: id,
          folderId: r.folder_id ? String(r.folder_id) : null,
          section: route === 'study-hub' ? ownerId : null,
        },
      });
    }

    // 12. Bloc Charts & Accessible Block Titles (strictly excluding deleted charts)
    try {
      const blocFolderNames = new Map<string, string>();
      const bfRows = db
        .prepare('SELECT id, name FROM bloc_folders WHERE deleted_at IS NULL')
        .all() as Array<{ id: string; name: string }>;
      for (const bf of bfRows) blocFolderNames.set(bf.id, bf.name);

      const blocCharts = db
        .prepare(
          `SELECT id, folder_id, title, description, tags_json, favorite, archived,
                  document_json, block_count, edge_count, created_at, updated_at
           FROM bloc_charts WHERE deleted_at IS NULL`
        )
        .all() as Array<Record<string, unknown>>;

      for (const c of blocCharts) {
        const chartId = String(c.id);
        const chartTitle = String(c.title || 'Untitled Chart');
        const folderName = c.folder_id ? blocFolderNames.get(String(c.folder_id)) || '' : '';
        const tagsStr = parseJsonArrayStrings(c.tags_json).join(' ');
        let blocks: Array<{ id?: string; title?: string; subtitle?: string; description?: string; tags?: string[] }> = [];
        try {
          const parsedDoc = JSON.parse(String(c.document_json || '{}')) as { blocks?: typeof blocks };
          if (Array.isArray(parsedDoc.blocks)) blocks = parsedDoc.blocks;
        } catch {
          blocks = [];
        }
        const blockTitlesSummary = blocks
          .map((b) => String(b.title || '').trim())
          .filter(Boolean)
          .slice(0, 200)
          .join(' · ');

        insert({
          docId: makeDocId('bloc_chart', chartId),
          entityType: 'bloc_chart',
          entityId: chartId,
          module: 'bloc',
          route: 'bloc',
          title: chartTitle,
          subtitle: folderName
            ? `Bloc · ${folderName} · ${Number(c.block_count || 0)} blocks`
            : `Bloc · ${Number(c.block_count || 0)} blocks, ${Number(c.edge_count || 0)} arrows`,
          body: [String(c.description || ''), blockTitlesSummary].filter(Boolean).join('\n'),
          tags: [tagsStr, c.favorite ? 'favorite' : '', c.archived ? 'archived' : ''].filter(Boolean).join(' '),
          category: folderName || 'Charts',
          subcategory: '',
          status: c.archived ? 'archived' : 'active',
          priority: '',
          subjectName: '',
          projectName: '',
          folderName,
          dueDate: null,
          createdAt: c.created_at ? String(c.created_at) : null,
          updatedAt: c.updated_at ? String(c.updated_at) : null,
          sizeBytes: null,
          amountPaise: null,
          deepLink: {
            module: 'bloc',
            entityType: 'bloc_chart',
            entityId: chartId,
            chartId,
          },
        });

        // Index accessible block titles so clicking a block result opens the chart and centers that block
        for (const blk of blocks.slice(0, 500)) {
          const blkId = String(blk.id || '').trim();
          const blkTitle = String(blk.title || '').trim();
          if (!blkId || !blkTitle) continue;
          const compositeId = `${chartId}::${blkId}`;
          insert({
            docId: makeDocId('bloc_block', compositeId),
            entityType: 'bloc_block',
            entityId: compositeId,
            module: 'bloc',
            route: 'bloc',
            title: blkTitle,
            subtitle: `Block in ${chartTitle}${folderName ? ` · ${folderName}` : ''}`,
            body: [String(blk.subtitle || ''), String(blk.description || '')].filter(Boolean).join('\n'),
            tags: Array.isArray(blk.tags) ? blk.tags.join(' ') : '',
            category: chartTitle,
            subcategory: 'block',
            status: c.archived ? 'archived' : 'active',
            priority: '',
            subjectName: '',
            projectName: '',
            folderName,
            dueDate: null,
            createdAt: c.created_at ? String(c.created_at) : null,
            updatedAt: c.updated_at ? String(c.updated_at) : null,
            sizeBytes: null,
            amountPaise: null,
            deepLink: {
              module: 'bloc',
              entityType: 'bloc_block',
              entityId: compositeId,
              chartId,
              blockId: blkId,
            },
          });
        }
      }
    } catch {
      // Ignore in isolated pre-v22 test schemas without bloc_charts table
    }

    const durationMs = Date.now() - started;
    db.prepare(
      `INSERT OR REPLACE INTO search_index_meta (key, value_json, updated_at) VALUES ('last_rebuild', ?, ?)`
    ).run(
      JSON.stringify({ indexedCount, indexedFilesWithContent, durationMs, rebuiltAt: nowIso() }),
      nowIso()
    );
    db.exec('COMMIT;');
    return { indexedCount, indexedFilesWithContent, durationMs };
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

export function ensureSearchIndexReady(db: DatabaseSync, paths: StoragePaths): void {
  const meta = db
    .prepare("SELECT value_json FROM search_index_meta WHERE key = 'last_rebuild'")
    .get() as { value_json: string } | undefined;
  const ftsCount = (
    db.prepare('SELECT COUNT(*) as c FROM search_documents_fts').get() as { c: number }
  ).c;
  const docCount = (
    db.prepare('SELECT COUNT(*) as c FROM search_documents').get() as { c: number }
  ).c;

  if (!meta || (docCount > 0 && ftsCount === 0)) {
    rebuildSearchIndex(db, paths, { includeDocumentContent: true });
  }
}

export function reindexEntity(
  db: DatabaseSync,
  paths: StoragePaths,
  entityType: string,
  entityId: string
): void {
  if (FORBIDDEN_VAULT_TYPES.has(entityType)) return;
  try {
    // Re-sync single entity cleanly; if deleted or not found, remove from index
    const { subjectNames, projectNames, managedFolderNames, noteFolderNames } = buildLookupMaps(db);
    if (entityType === 'note') {
      const r = db
        .prepare(
          `SELECT n.id, n.title, n.folder_id, n.pinned, n.created_at, n.updated_at, sc.document_json
           FROM notes n LEFT JOIN shared_note_contents sc ON sc.id = n.shared_content_id
           WHERE n.id = ? AND n.deleted_at IS NULL`
        )
        .get(entityId) as Record<string, unknown> | undefined;
      if (!r) return removeIndexedEntity(db, entityType, entityId);
      let body = '';
      if (r.document_json) {
        try {
          body = extractNotePlainText(normalizeNoteDocument(JSON.parse(String(r.document_json))));
        } catch {
          body = '';
        }
      }
      const folderName = r.folder_id ? noteFolderNames.get(String(r.folder_id)) || '' : '';
      upsertSearchDocument(db, {
        docId: makeDocId('note', entityId),
        entityType: 'note',
        entityId,
        module: 'notes',
        route: 'notes',
        title: String(r.title || 'Untitled Note'),
        subtitle: folderName ? `Notes · ${folderName}` : 'General Notes',
        body,
        tags: r.pinned ? 'pinned' : '',
        category: folderName || 'Notes',
        subcategory: '',
        status: '',
        priority: '',
        subjectName: '',
        projectName: '',
        folderName,
        dueDate: null,
        createdAt: r.created_at ? String(r.created_at) : null,
        updatedAt: r.updated_at ? String(r.updated_at) : null,
        sizeBytes: null,
        amountPaise: null,
        deepLink: { module: 'notes', entityType: 'note', entityId, folderId: r.folder_id ? String(r.folder_id) : null },
      });
      return;
    }

    if (entityType === 'task') {
      const r = db
        .prepare('SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL')
        .get(entityId) as Record<string, unknown> | undefined;
      if (!r) return removeIndexedEntity(db, entityType, entityId);
      const subs = (
        db.prepare('SELECT title FROM task_subtasks WHERE task_id = ?').all(entityId) as Array<{
          title: string;
        }>
      ).map((s) => s.title);
      const status = String(r.status || (Number(r.completed) ? 'completed' : 'not_started'));
      const subjId = r.related_subject_id
        ? String(r.related_subject_id)
        : r.linked_module === 'study-hub' && r.linked_entity_id
        ? String(r.linked_entity_id)
        : '';
      const projId = r.related_project_id
        ? String(r.related_project_id)
        : r.linked_module === 'projects' && r.linked_entity_id
        ? String(r.linked_entity_id)
        : '';
      upsertSearchDocument(db, {
        docId: makeDocId('task', entityId),
        entityType: 'task',
        entityId,
        module: 'planner',
        route: 'planner',
        title: String(r.title || ''),
        subtitle: `Task · ${status}${r.due_date ? ` · Due ${String(r.due_date)}` : ''}`,
        body: [String(r.description || ''), String(r.notes || ''), subs.join(' ')].filter(Boolean).join('\n'),
        tags: '',
        category: String(r.category || ''),
        subcategory: String(r.subcategory || ''),
        status,
        priority: String(r.priority || 'medium'),
        subjectName: subjId ? subjectNames.get(subjId) || '' : '',
        projectName: projId ? projectNames.get(projId) || '' : '',
        folderName: '',
        dueDate: r.due_date ? String(r.due_date) : null,
        createdAt: r.created_at ? String(r.created_at) : null,
        updatedAt: r.updated_at ? String(r.updated_at) : null,
        sizeBytes: null,
        amountPaise: null,
        deepLink: { module: 'planner', entityType: 'task', entityId, date: r.due_date ? String(r.due_date) : null },
      });
      return;
    }

    if (entityType === 'transaction') {
      const r = db
        .prepare('SELECT * FROM financial_transactions WHERE id = ? AND deleted_at IS NULL')
        .get(entityId) as Record<string, unknown> | undefined;
      if (!r) return removeIndexedEntity(db, entityType, entityId);
      const title = String(r.title || '').trim();
      const desc = String(r.description || '');
      const cat = String(r.category || '');
      const subcat = String(r.subcategory || '');
      const displayTitle = title || (desc ? desc.split('\n')[0].slice(0, 90) : '') || cat || 'Transaction';
      upsertSearchDocument(db, {
        docId: makeDocId('transaction', entityId),
        entityType: 'transaction',
        entityId,
        module: 'money-manager',
        route: 'money-manager',
        title: displayTitle,
        subtitle: `${String(r.tx_type || 'expense')} · ${cat}${subcat ? ` › ${subcat}` : ''} · ${String(r.date || '')}`,
        body: [desc, String(r.payment_method || ''), String(r.expense_nature || '')].filter(Boolean).join('\n'),
        tags: parseJsonArrayStrings(r.tags_json).join(' '),
        category: cat,
        subcategory: subcat,
        status: String(r.tx_type || ''),
        priority: '',
        subjectName: '',
        projectName: r.project_id ? projectNames.get(String(r.project_id)) || '' : '',
        folderName: '',
        dueDate: r.date ? String(r.date) : null,
        createdAt: r.created_at ? String(r.created_at) : null,
        updatedAt: r.created_at ? String(r.created_at) : null,
        sizeBytes: null,
        amountPaise: Number(r.amount_paise || 0),
        deepLink: { module: 'money-manager', entityType: 'transaction', entityId, date: r.date ? String(r.date) : null },
      });
      return;
    }

    if (entityType === 'file') {
      const r = db
        .prepare(
          "SELECT * FROM managed_files WHERE id = ? AND deleted_at IS NULL AND LOWER(COALESCE(owner_type, '')) NOT LIKE '%safe_note%' AND LOWER(COALESCE(owner_type, '')) NOT LIKE '%vault%'"
        )
        .get(entityId) as Record<string, unknown> | undefined;
      if (!r) return removeIndexedEntity(db, entityType, entityId);
      const ownerType = String(r.owner_type || '');
      const ownerId = String(r.owner_id || '');
      const route = ownerType.includes('project') ? 'projects' : 'study-hub';
      const origName = String(r.display_name || 'File');
      const sizeBytes = r.size_bytes !== null && r.size_bytes !== undefined ? Number(r.size_bytes) : null;
      const folderName = r.folder_id ? managedFolderNames.get(String(r.folder_id)) || '' : '';
      const extracted = extractBoundedFileText(
        paths,
        r.storage_key ? String(r.storage_key) : null,
        origName,
        sizeBytes
      );
      upsertSearchDocument(db, {
        docId: makeDocId('file', entityId),
        entityType: 'file',
        entityId,
        module: route,
        route,
        title: origName,
        subtitle: `File${folderName ? ` · ${folderName}` : ''}${r.category ? ` · ${String(r.category)}` : ''}`,
        body: extracted.text,
        tags: parseJsonArrayStrings(r.tags_json).join(' '),
        category: String(r.category || ''),
        subcategory: path.extname(origName).replace(/^\./, '').toLowerCase(),
        status: '',
        priority: '',
        subjectName: ownerType.includes('subject') ? subjectNames.get(ownerId) || '' : '',
        projectName: ownerType.includes('project') ? projectNames.get(ownerId) || '' : '',
        folderName,
        dueDate: null,
        createdAt: r.created_at ? String(r.created_at) : null,
        updatedAt: r.updated_at ? String(r.updated_at) : null,
        sizeBytes,
        amountPaise: null,
        deepLink: {
          module: route,
          entityType: 'file',
          entityId,
          fileId: entityId,
          folderId: r.folder_id ? String(r.folder_id) : null,
          section: route === 'study-hub' ? ownerId : null,
        },
      });
      return;
    }

    if (entityType === 'study_log') {
      const r = db
        .prepare('SELECT * FROM study_sessions WHERE id = ? AND deleted_at IS NULL')
        .get(entityId) as Record<string, unknown> | undefined;
      if (!r) return removeIndexedEntity(db, entityType, entityId);
      const { activityCategoryNames } = buildLookupMaps(db);
      const catName =
        (r.activity_category_id ? activityCategoryNames.get(String(r.activity_category_id)) : undefined) ||
        String(r.kind || 'Activity');
      const subcatName = r.activity_subcategory_id
        ? activityCategoryNames.get(String(r.activity_subcategory_id)) || ''
        : '';
      const subjName = r.subject_id
        ? subjectNames.get(String(r.subject_id)) || String(r.subject_name || '')
        : String(r.subject_name || '');
      const projName = r.project_id ? projectNames.get(String(r.project_id)) || '' : '';
      const durMin = Math.round(Number(r.duration_sec || 0) / 60);
      upsertSearchDocument(db, {
        docId: makeDocId('study_log', entityId),
        entityType: 'study_log',
        entityId,
        module: 'study-log',
        route: 'study-log',
        title: String(r.subject_name || r.topic_name || catName || 'Activity Session'),
        subtitle: `Activity Log · ${catName}${subcatName ? ` › ${subcatName}` : ''}${r.date ? ` · ${String(r.date)}` : ''}${durMin > 0 ? ` · ${durMin}m` : ''}`,
        body: [String(r.topic_name || ''), String(r.description || ''), String(r.summary || ''), String(r.next_topic || '')]
          .filter(Boolean)
          .join('\n'),
        tags: '',
        category: catName,
        subcategory: subcatName,
        status: String(r.kind || ''),
        priority: '',
        subjectName: subjName,
        projectName: projName,
        folderName: '',
        dueDate: r.date ? String(r.date) : null,
        createdAt: r.created_at ? String(r.created_at) : null,
        updatedAt: r.updated_at ? String(r.updated_at) : r.created_at ? String(r.created_at) : null,
        sizeBytes: null,
        amountPaise: null,
        deepLink: {
          module: 'study-log',
          entityType: 'study_log',
          entityId,
          date: r.date ? String(r.date) : null,
        },
      });
      return;
    }

    // Fallback for any other entity type: lightweight full rebuild keeps index 100% consistent
    rebuildSearchIndex(db, paths, { includeDocumentContent: true });
  } catch {
    // Non-fatal: never break primary entity mutation on index sync error
  }
}

function damerauLevenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > 2) return 3;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        dp[i][j] = Math.min(dp[i][j], dp[i - 2][j - 2] + 1);
      }
    }
  }
  return dp[m][n];
}

function buildSnippetAndLine(
  body: string,
  terms: string[]
): { snippet: string; matchedLine: number | null } {
  if (!body) return { snippet: '', matchedLine: null };
  const lower = body.toLowerCase();
  let bestPos = -1;
  for (const t of terms) {
    const idx = lower.indexOf(t.toLowerCase());
    if (idx !== -1 && (bestPos === -1 || idx < bestPos)) bestPos = idx;
  }
  if (bestPos === -1) {
    return { snippet: body.slice(0, 160).replace(/\s+/g, ' ').trim(), matchedLine: null };
  }
  const lineNumber = body.slice(0, bestPos).split('\n').length;
  const start = Math.max(0, bestPos - 55);
  const end = Math.min(body.length, bestPos + 115);
  const raw = body.slice(start, end).replace(/\s+/g, ' ').trim();
  return {
    snippet: `${start > 0 ? '…' : ''}${raw}${end < body.length ? '…' : ''}`,
    matchedLine: lineNumber,
  };
}

function applyDateFilterSql(
  col: string,
  spec: DateFilterSpec,
  conditions: string[],
  params: Array<string | number>
): void {
  const today = todayLocalDate();
  if (spec.keyword === 'today') {
    conditions.push(`substr(${col}, 1, 10) = ?`);
    params.push(today);
  } else if (spec.keyword === 'tomorrow') {
    conditions.push(`substr(${col}, 1, 10) = ?`);
    params.push(addDaysIso(today, 1));
  } else if (spec.keyword === 'overdue') {
    conditions.push(`(${col} IS NOT NULL AND substr(${col}, 1, 10) < ?)`);
    params.push(today);
  } else if (spec.keyword === 'this_week') {
    const wb = getWeekBoundsLocal(today, 1);
    conditions.push(`substr(${col}, 1, 10) >= ? AND substr(${col}, 1, 10) <= ?`);
    params.push(wb.from, wb.to);
  } else if (spec.keyword === 'this_month') {
    const mb = getMonthBoundsLocal(today.slice(0, 7));
    conditions.push(`substr(${col}, 1, 10) >= ? AND substr(${col}, 1, 10) <= ?`);
    params.push(mb.from, mb.to);
  } else if (spec.exact) {
    conditions.push(`substr(${col}, 1, 10) = ?`);
    params.push(spec.exact);
  } else {
    if (spec.from) {
      conditions.push(`substr(${col}, 1, 10) >= ?`);
      params.push(spec.from);
    }
    if (spec.to) {
      conditions.push(`substr(${col}, 1, 10) <= ?`);
      params.push(spec.to);
    }
  }
}

function buildFilterWhere(
  parsed: ParsedSearchQuery,
  typeFilter?: string
): { clauses: string[]; params: Array<string | number> } {
  const clauses: string[] = [];
  const params: Array<string | number> = [];

  const typeTokens = [...(parsed.operators.type || [])];
  if (typeFilter && typeFilter !== 'all') {
    typeTokens.push(typeFilter);
  }
  if (typeTokens.length > 0) {
    const expanded = Array.from(new Set(typeTokens.flatMap((t) => normalizeEntityTypeAlias(t))));
    clauses.push(`d.entity_type IN (${expanded.map(() => '?').join(', ')})`);
    params.push(...expanded);
    // Special extension filter when user writes type:pdf / type:docx
    const extOnly = typeTokens.filter((t) => ['pdf', 'doc', 'docx', 'xlsx', 'pptx', 'md', 'txt', 'csv'].includes(t.toLowerCase()));
    if (extOnly.length > 0) {
      clauses.push(`(${extOnly.map(() => 'LOWER(d.subcategory) = ? OR LOWER(d.title) LIKE ?').join(' OR ')})`);
      for (const e of extOnly) {
        params.push(e.toLowerCase(), `%.${e.toLowerCase()}`);
      }
    }
  }

  for (const val of parsed.operators.subject || []) {
    clauses.push('LOWER(d.subject_name) LIKE ?');
    params.push(`%${val.toLowerCase()}%`);
  }
  for (const val of parsed.operators.project || []) {
    clauses.push('LOWER(d.project_name) LIKE ?');
    params.push(`%${val.toLowerCase()}%`);
  }
  for (const val of parsed.operators.status || []) {
    clauses.push('LOWER(d.status) LIKE ?');
    params.push(`%${val.toLowerCase()}%`);
  }
  for (const val of parsed.operators.priority || []) {
    clauses.push('LOWER(d.priority) = ?');
    params.push(val.toLowerCase());
  }
  for (const val of parsed.operators.category || []) {
    clauses.push('LOWER(d.category) LIKE ?');
    params.push(`%${val.toLowerCase()}%`);
  }
  for (const val of parsed.operators.subcategory || []) {
    clauses.push('LOWER(d.subcategory) LIKE ?');
    params.push(`%${val.toLowerCase()}%`);
  }
  for (const val of parsed.operators.folder || []) {
    clauses.push('LOWER(d.folder_name) LIKE ?');
    params.push(`%${val.toLowerCase()}%`);
  }
  for (const val of parsed.operators.tag || []) {
    clauses.push('LOWER(d.tags) LIKE ?');
    params.push(`%${val.toLowerCase()}%`);
  }
  for (const af of parsed.amountFilters) {
    clauses.push('d.amount_paise IS NOT NULL');
    if (af.min !== undefined) {
      clauses.push(af.minExclusive ? 'd.amount_paise > ?' : 'd.amount_paise >= ?');
      params.push(af.min);
    }
    if (af.max !== undefined) {
      clauses.push(af.maxExclusive ? 'd.amount_paise < ?' : 'd.amount_paise <= ?');
      params.push(af.max);
    }
  }
  for (const sf of parsed.sizeFilters) {
    clauses.push('d.size_bytes IS NOT NULL');
    if (sf.min !== undefined) {
      clauses.push(sf.minExclusive ? 'd.size_bytes > ?' : 'd.size_bytes >= ?');
      params.push(sf.min);
    }
    if (sf.max !== undefined) {
      clauses.push(sf.maxExclusive ? 'd.size_bytes < ?' : 'd.size_bytes <= ?');
      params.push(sf.max);
    }
  }
  for (const df of parsed.dueFilters) {
    applyDateFilterSql('d.due_date', df, clauses, params);
  }
  for (const cf of parsed.createdFilters) {
    applyDateFilterSql('d.created_at', cf, clauses, params);
  }
  for (const excl of parsed.excludedTerms) {
    const q = `%${excl.toLowerCase()}%`;
    clauses.push('(LOWER(d.title) NOT LIKE ? AND LOWER(d.body) NOT LIKE ? AND LOWER(d.subtitle) NOT LIKE ?)');
    params.push(q, q, q);
  }

  return { clauses, params };
}

function scoreAndMapRow(
  r: Record<string, unknown>,
  allTerms: string[],
  rawTermsJoined: string,
  baseMatchType: SearchResultItem['matchType'],
  bm25Rank = 0
): SearchResultItem {
  const title = String(r.title || '');
  const titleLow = title.toLowerCase();
  const body = String(r.body || '');
  const cat = String(r.category || '');
  const subcat = String(r.subcategory || '');
  const tags = String(r.tags || '');
  const entityType = String(r.entity_type || '');

  let score = 50 - Math.min(40, Math.abs(bm25Rank) * 2);
  let matchType = baseMatchType;
  const matchedFields: string[] = [];

  if (rawTermsJoined && titleLow === rawTermsJoined) {
    score += 120;
    matchType = 'exact';
    matchedFields.push('title');
  } else if (rawTermsJoined && titleLow.startsWith(rawTermsJoined)) {
    score += 80;
    matchType = 'prefix';
    matchedFields.push('title');
  } else if (allTerms.some((t) => titleLow.includes(t.toLowerCase()))) {
    score += 45;
    matchedFields.push('title');
  }

  if (allTerms.some((t) => tags.toLowerCase().includes(t.toLowerCase()))) {
    score += 25;
    matchedFields.push('tags');
  }
  if (allTerms.some((t) => cat.toLowerCase().includes(t.toLowerCase()) || subcat.toLowerCase().includes(t.toLowerCase()))) {
    score += 20;
    matchedFields.push('category');
  }
  if (allTerms.some((t) => body.toLowerCase().includes(t.toLowerCase()))) {
    score += 15;
    matchedFields.push(entityType === 'file' ? 'content' : 'description');
  }

  const { snippet, matchedLine } = buildSnippetAndLine(body, allTerms);
  let deepLink: SearchResultItem['deepLink'];
  try {
    deepLink = JSON.parse(String(r.deep_link_json || '{}')) as SearchResultItem['deepLink'];
  } catch {
    deepLink = {
      module: String(r.module || 'home'),
      entityType,
      entityId: String(r.entity_id || ''),
    };
  }
  if (deepLink && entityType === 'file' && matchedLine) {
    deepLink.line = matchedLine;
  }

  return {
    id: String(r.entity_id || ''),
    entityType,
    entityId: String(r.entity_id || ''),
    type: entityType,
    title,
    subtitle: String(r.subtitle || ''),
    snippet: snippet || String(r.subtitle || ''),
    route: String(r.route || r.module || 'home'),
    module: String(r.module || 'home'),
    category: cat || undefined,
    subcategory: subcat || undefined,
    status: r.status ? String(r.status) : undefined,
    priority: r.priority ? String(r.priority) : undefined,
    dueDate: r.due_date ? String(r.due_date) : null,
    createdAt: r.created_at ? String(r.created_at) : null,
    updatedAt: r.updated_at ? String(r.updated_at) : null,
    sizeBytes: r.size_bytes !== null && r.size_bytes !== undefined ? Number(r.size_bytes) : null,
    amountPaise: r.amount_paise !== null && r.amount_paise !== undefined ? Number(r.amount_paise) : null,
    score,
    matchType,
    matchedFields,
    deepLink,
  };
}

export function executeAdvancedSearch(
  db: DatabaseSync,
  paths: StoragePaths,
  opts: {
    q: string;
    type?: string;
    limit?: number;
    fuzzy?: boolean;
  }
): SearchResponseV2 {
  const started = Date.now();
  ensureSearchIndexReady(db, paths);

  const parsed = parseSearchQuery(opts.q || '');
  const limit = Math.min(200, Math.max(1, Math.floor(Number(opts.limit || 50))));
  const allowFuzzy = opts.fuzzy !== false;

  if (!parsed.rawQuery || parsed.isCommandMode) {
    return {
      query: parsed.rawQuery,
      total: 0,
      latencyMs: Date.now() - started,
      categoryCounts: {},
      results: [],
      syntaxWarnings: parsed.warnings,
      parsedOperators: parsed.operators,
      fuzzyApplied: false,
    };
  }

  const { clauses, params } = buildFilterWhere(parsed, opts.type);
  const ftsQuery = buildSafeFtsMatchQuery(parsed);
  const allTextTerms = [...parsed.phrases, ...parsed.freeTerms];
  const rawTermsJoined = allTextTerms.join(' ').toLowerCase();

  let matchedItems: SearchResultItem[] = [];
  let fuzzyApplied = false;

  if (ftsQuery) {
    const whereSql = clauses.length > 0 ? `AND ${clauses.join(' AND ')}` : '';
    try {
      const rows = db
        .prepare(
          `SELECT d.*, bm25(search_documents_fts, 10.0, 5.0, 2.0, 4.0, 3.0, 3.0, 4.0, 4.0, 2.0) AS rank
           FROM search_documents_fts f
           JOIN search_documents d ON d.doc_id = f.doc_id
           WHERE search_documents_fts MATCH ? ${whereSql}
           ORDER BY rank ASC, d.updated_at DESC
           LIMIT ?`
        )
        .all(ftsQuery, ...params, limit * 2) as Array<Record<string, unknown>>;

      matchedItems = rows.map((r) =>
        scoreAndMapRow(
          r,
          allTextTerms,
          rawTermsJoined,
          parsed.phrases.length > 0 ? 'phrase' : 'fts',
          Number(r.rank || 0)
        )
      );
    } catch {
      // Safe fallback to parameterized LIKE if FTS ever rejects an exotic unicode sequence
      const likeClauses = [...clauses];
      const likeParams = [...params];
      for (const t of allTextTerms) {
        const q = `%${t.toLowerCase()}%`;
        likeClauses.push('(LOWER(d.title) LIKE ? OR LOWER(d.body) LIKE ? OR LOWER(d.subtitle) LIKE ?)');
        likeParams.push(q, q, q);
      }
      const rows = db
        .prepare(
          `SELECT d.* FROM search_documents d
           WHERE ${likeClauses.join(' AND ')}
           ORDER BY d.updated_at DESC
           LIMIT ?`
        )
        .all(...likeParams, limit) as Array<Record<string, unknown>>;
      matchedItems = rows.map((r) => scoreAndMapRow(r, allTextTerms, rawTermsJoined, 'fts', 0));
    }
  } else if (clauses.length > 0) {
    // Operator-only search (e.g. type:task priority:high due:today)
    const rows = db
      .prepare(
        `SELECT d.* FROM search_documents d
         WHERE ${clauses.join(' AND ')}
         ORDER BY d.updated_at DESC
         LIMIT ?`
      )
      .all(...params, limit * 2) as Array<Record<string, unknown>>;
    matchedItems = rows.map((r) => scoreAndMapRow(r, allTextTerms, rawTermsJoined, 'exact', 0));
  }

  // Bounded typo-tolerant fuzzy fallback when FTS finds few hits
  if (allowFuzzy && allTextTerms.length > 0 && matchedItems.length < 5) {
    const existingDocIds = new Set(matchedItems.map((m) => makeDocId(m.entityType, m.entityId)));
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const candidates = db
      .prepare(
        `SELECT d.* FROM search_documents d ${whereSql} ORDER BY d.updated_at DESC LIMIT 600`
      )
      .all(...params) as Array<Record<string, unknown>>;

    const queryWords = allTextTerms
      .join(' ')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 3);

    if (queryWords.length > 0) {
      for (const row of candidates) {
        const docId = String(row.doc_id);
        if (existingDocIds.has(docId)) continue;
        const haystack = `${String(row.title || '')} ${String(row.subtitle || '')} ${String(row.category || '')} ${String(row.subcategory || '')} ${String(row.subject_name || '')} ${String(row.project_name || '')} ${String(row.tags || '')}`.toLowerCase();
        const hayWords = haystack.split(/[^a-z0-9]+/).filter((w) => w.length >= 3);

        let matchedWordCount = 0;
        let totalDistance = 0;
        for (const qw of queryWords) {
          const maxDist = qw.length >= 7 ? 2 : 1;
          let bestDist = 99;
          for (const hw of hayWords) {
            if (hw.includes(qw)) {
              bestDist = 0;
              break;
            }
            const d = damerauLevenshtein(qw, hw);
            if (d < bestDist) bestDist = d;
            if (bestDist === 0) break;
          }
          if (bestDist <= maxDist) {
            matchedWordCount += 1;
            totalDistance += bestDist;
          }
        }

        if (matchedWordCount === queryWords.length) {
          fuzzyApplied = true;
          const item = scoreAndMapRow(row, allTextTerms, rawTermsJoined, 'fuzzy', 10 + totalDistance * 5);
          item.score = Math.max(10, 45 - totalDistance * 12);
          matchedItems.push(item);
          existingDocIds.add(docId);
        }
      }
    }
  }

  matchedItems.sort((a, b) => (b.score || 0) - (a.score || 0));

  const categoryCounts: Record<string, number> = { all: matchedItems.length };
  for (const item of matchedItems) {
    categoryCounts[item.entityType] = (categoryCounts[item.entityType] || 0) + 1;
  }

  return {
    query: parsed.rawQuery,
    total: matchedItems.length,
    latencyMs: Date.now() - started,
    categoryCounts,
    results: matchedItems.slice(0, limit),
    syntaxWarnings: parsed.warnings,
    parsedOperators: parsed.operators,
    fuzzyApplied,
  };
}

export function getSearchIndexStatus(db: DatabaseSync): {
  totalDocuments: number;
  byType: Record<string, number>;
  lastRebuild: Record<string, unknown> | null;
} {
  const totalDocuments = (
    db.prepare('SELECT COUNT(*) as c FROM search_documents').get() as { c: number }
  ).c;
  const rows = db
    .prepare('SELECT entity_type, COUNT(*) as c FROM search_documents GROUP BY entity_type')
    .all() as Array<{ entity_type: string; c: number }>;
  const byType: Record<string, number> = {};
  for (const r of rows) byType[r.entity_type] = Number(r.c);

  const meta = db
    .prepare("SELECT value_json FROM search_index_meta WHERE key = 'last_rebuild'")
    .get() as { value_json: string } | undefined;
  let lastRebuild: Record<string, unknown> | null = null;
  if (meta) {
    try {
      lastRebuild = JSON.parse(meta.value_json) as Record<string, unknown>;
    } catch {
      lastRebuild = null;
    }
  }
  return { totalDocuments, byType, lastRebuild };
}

// ---------------------------------------------------------------------------
// Search History & Saved Search Presets
// ---------------------------------------------------------------------------

export function listSearchHistory(db: DatabaseSync, limit = 15): SearchHistoryEntry[] {
  const rows = db
    .prepare('SELECT * FROM search_history ORDER BY last_used_at DESC LIMIT ?')
    .all(Math.min(50, Math.max(1, limit))) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    query: String(r.query),
    resultCount: Number(r.result_count || 0),
    useCount: Number(r.use_count || 1),
    lastUsedAt: String(r.last_used_at),
  }));
}

export function recordSearchHistory(
  db: DatabaseSync,
  query: string,
  resultCount: number
): SearchHistoryEntry | null {
  const cleaned = String(query || '').trim();
  if (!cleaned || cleaned.startsWith('>') || cleaned.length > 300) return null;
  const normalized = cleaned.toLowerCase();
  const ts = nowIso();
  const existing = db
    .prepare('SELECT id, use_count FROM search_history WHERE normalized_query = ?')
    .get(normalized) as { id: string; use_count: number } | undefined;

  if (existing) {
    db.prepare(
      'UPDATE search_history SET query = ?, result_count = ?, use_count = use_count + 1, last_used_at = ? WHERE id = ?'
    ).run(cleaned, Math.max(0, Math.round(resultCount)), ts, existing.id);
    return {
      id: existing.id,
      query: cleaned,
      resultCount: Math.max(0, Math.round(resultCount)),
      useCount: existing.use_count + 1,
      lastUsedAt: ts,
    };
  }

  const id = newId();
  db.prepare(
    'INSERT INTO search_history (id, query, normalized_query, result_count, use_count, last_used_at) VALUES (?, ?, ?, ?, 1, ?)'
  ).run(id, cleaned, normalized, Math.max(0, Math.round(resultCount)), ts);

  // Keep bounded to most recent 50 entries
  db.prepare(
    `DELETE FROM search_history WHERE id NOT IN (SELECT id FROM search_history ORDER BY last_used_at DESC LIMIT 50)`
  ).run();

  return { id, query: cleaned, resultCount: Math.max(0, Math.round(resultCount)), useCount: 1, lastUsedAt: ts };
}

export function deleteSearchHistoryEntry(db: DatabaseSync, id: string): boolean {
  const res = db.prepare('DELETE FROM search_history WHERE id = ?').run(id);
  return Number(res.changes || 0) > 0;
}

export function clearSearchHistory(db: DatabaseSync): void {
  db.prepare('DELETE FROM search_history').run();
}

export function listSearchPresets(db: DatabaseSync): SavedSearchPreset[] {
  const rows = db
    .prepare('SELECT * FROM saved_search_presets ORDER BY pinned DESC, updated_at DESC')
    .all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    query: String(r.query),
    pinned: Boolean(r.pinned),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  }));
}

export function createSearchPreset(
  db: DatabaseSync,
  input: { name: string; query: string; pinned?: boolean }
): SavedSearchPreset {
  const name = String(input.name || '').trim().slice(0, 100);
  const query = String(input.query || '').trim().slice(0, 400);
  if (!name || !query) {
    throw new Error('Preset name and query are required.');
  }
  const id = newId();
  const ts = nowIso();
  db.prepare(
    'INSERT INTO saved_search_presets (id, name, query, pinned, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(id, name, query, input.pinned ? 1 : 0, ts, ts);
  return { id, name, query, pinned: Boolean(input.pinned), createdAt: ts, updatedAt: ts };
}

export function updateSearchPreset(
  db: DatabaseSync,
  id: string,
  patch: { name?: string; query?: string; pinned?: boolean }
): SavedSearchPreset | null {
  const row = db.prepare('SELECT * FROM saved_search_presets WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!row) return null;
  const nextName = patch.name !== undefined ? String(patch.name).trim().slice(0, 100) : String(row.name);
  const nextQuery = patch.query !== undefined ? String(patch.query).trim().slice(0, 400) : String(row.query);
  const nextPinned = patch.pinned !== undefined ? Boolean(patch.pinned) : Boolean(row.pinned);
  const ts = nowIso();
  db.prepare(
    'UPDATE saved_search_presets SET name = ?, query = ?, pinned = ?, updated_at = ? WHERE id = ?'
  ).run(nextName, nextQuery, nextPinned ? 1 : 0, ts, id);
  return {
    id,
    name: nextName,
    query: nextQuery,
    pinned: nextPinned,
    createdAt: String(row.created_at),
    updatedAt: ts,
  };
}

export function deleteSearchPreset(db: DatabaseSync, id: string): boolean {
  const res = db.prepare('DELETE FROM saved_search_presets WHERE id = ?').run(id);
  return Number(res.changes || 0) > 0;
}
