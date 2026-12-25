import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import type {
  AcademicSubject,
  AcademicUnit,
  StudyGroup,
  StudyMaterialCategory,
  StudyRestoreDefaultsPreview,
  StudySection,
  StudySectionStats,
  StudySectionTemplate,
} from '../shared/types';
import { ServiceError } from './categoryService';
import { newId, nowIso } from './db';
import { type BatchLogFn, buildManagedFolderPath } from './deletionService';
import { generateKeepBothName } from './fileOpsService';

export const VALID_SECTION_TEMPLATES = new Set<StudySectionTemplate>([
  'semester',
  'exam',
  'learning',
  'files',
  'blank',
]);

export const DEFAULT_SEMESTER_MATERIAL_CATS = ['Notes', 'Textbooks', 'PYQs', 'Question Bank'];
export const DEFAULT_GATE_SUBJECT_CATS = ['GATE Books'];
export const DEFAULT_GATE_TOPIC_CATS = ['Notes', 'PYQs', 'Question Bank', 'GATE Books', 'Formulae', 'My Notes'];
export const DEFAULT_LEARNING_ITEM_CATS = [
  'Notes',
  'Textbooks',
  'Question Bank',
  'Formulae',
  'My Notes',
  'Course Materials',
];
export const DEFAULT_BLANK_SUBJECT_CATS = ['Notes', 'Files'];
export const DEFAULT_CUSTOM_SECTION_FILES_CATS = ['Files', 'Notes', 'Resources'];

function slugKey(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'cat';
}

export function getDefaultMaterialCategoryNames(ownerType: string, templateHint?: StudySectionTemplate | string | null): string[] {
  if (ownerType === 'semester_subject') return DEFAULT_SEMESTER_MATERIAL_CATS;
  if (ownerType === 'gate_subject') return DEFAULT_GATE_SUBJECT_CATS;
  if (ownerType === 'gate_topic') return DEFAULT_GATE_TOPIC_CATS;
  if (ownerType === 'learning_item') return DEFAULT_LEARNING_ITEM_CATS;
  if (ownerType === 'study_section') {
    return templateHint === 'files' ? DEFAULT_CUSTOM_SECTION_FILES_CATS : ['Files'];
  }
  if (ownerType === 'study_subject') {
    if (templateHint === 'semester') return DEFAULT_SEMESTER_MATERIAL_CATS;
    if (templateHint === 'exam') return DEFAULT_GATE_SUBJECT_CATS;
    return DEFAULT_BLANK_SUBJECT_CATS;
  }
  if (ownerType === 'study_unit') {
    if (templateHint === 'exam') return DEFAULT_GATE_TOPIC_CATS;
    return ['Notes', 'Formulae', 'Question Bank', 'My Notes'];
  }
  return ['Files'];
}

export function mapStudySectionRow(r: Record<string, unknown>, stats?: StudySectionStats): StudySection {
  return {
    id: String(r.id),
    internalKey: r.internal_key ? (String(r.internal_key) as StudySection['internalKey']) : null,
    templateType: (VALID_SECTION_TEMPLATES.has(String(r.template_type) as StudySectionTemplate)
      ? String(r.template_type)
      : 'blank') as StudySectionTemplate,
    name: String(r.name),
    description: String(r.description || ''),
    icon: String(r.icon || 'layers'),
    accentColor: String(r.accent_color || ''),
    sortOrder: Number(r.sort_order || 0),
    archived: Boolean(r.archived),
    isDefault: Boolean(r.is_default),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at || r.created_at),
    deletedAt: r.deleted_at ? String(r.deleted_at) : null,
    deleteBatchId: r.delete_batch_id ? String(r.delete_batch_id) : null,
    stats,
  };
}

export function mapStudyGroupRow(r: Record<string, unknown>, subjectCount?: number): StudyGroup {
  return {
    id: String(r.id),
    sectionId: String(r.section_id),
    groupKey: r.group_key ? String(r.group_key) : null,
    semesterNumber:
      r.semester_number !== null && r.semester_number !== undefined ? Number(r.semester_number) : null,
    name: String(r.name),
    description: String(r.description || ''),
    sortOrder: Number(r.sort_order || 0),
    archived: Boolean(r.archived),
    isDefault: Boolean(r.is_default),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at || r.created_at),
    deletedAt: r.deleted_at ? String(r.deleted_at) : null,
    subjectCount,
  };
}

export function mapMaterialCategoryRow(
  r: Record<string, unknown>,
  counts?: { fileCount: number; folderCount: number; totalBytes: number }
): StudyMaterialCategory {
  return {
    id: String(r.id),
    ownerType: String(r.owner_type),
    ownerId: String(r.owner_id),
    internalKey: r.internal_key ? String(r.internal_key) : null,
    name: String(r.name),
    sortOrder: Number(r.sort_order || 0),
    archived: Boolean(r.archived),
    isDefault: Boolean(r.is_default),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at || r.created_at),
    deletedAt: r.deleted_at ? String(r.deleted_at) : null,
    fileCount: counts?.fileCount,
    folderCount: counts?.folderCount,
    totalBytes: counts?.totalBytes,
  };
}

export function mapAcademicUnitRow(r: Record<string, unknown>): AcademicUnit {
  return {
    id: String(r.id),
    subjectId: String(r.subject_id),
    parentUnitId: r.parent_unit_id ? String(r.parent_unit_id) : null,
    title: String(r.title),
    progress: Number(r.progress || 0),
    assessed: Boolean(r.assessed || Number(r.progress || 0) > 0 || Boolean(r.completed)),
    completed: Boolean(r.completed),
    sortOrder: Number(r.sort_order || 0),
    updatedAt: r.updated_at ? String(r.updated_at) : undefined,
    deletedAt: r.deleted_at ? String(r.deleted_at) : null,
  };
}

export function mapAcademicSubjectRow(r: Record<string, unknown>): AcademicSubject {
  return {
    id: String(r.id),
    scope: String(r.scope),
    sectionId: r.section_id ? String(r.section_id) : null,
    groupId: r.group_id ? String(r.group_id) : null,
    semesterNumber:
      r.semester_number !== null && r.semester_number !== undefined ? Number(r.semester_number) : null,
    name: String(r.name),
    code: String(r.code || ''),
    description: String(r.description || ''),
    sortOrder: Number(r.sort_order || 0),
    createdAt: String(r.created_at),
    updatedAt: r.updated_at ? String(r.updated_at) : String(r.created_at),
    deletedAt: r.deleted_at ? String(r.deleted_at) : null,
  };
}

export function collectSectionOwners(db: DatabaseSync, sectionId: string, templateType: string, internalKey: string | null) {
  const subjects = db
    .prepare('SELECT id, scope FROM academic_subjects WHERE section_id = ? AND deleted_at IS NULL')
    .all(sectionId) as Array<{ id: string; scope: string }>;
  const subjectIds = subjects.map((s) => s.id);
  const unitRows =
    subjectIds.length > 0
      ? (db
          .prepare(
            `SELECT id, subject_id FROM academic_units WHERE deleted_at IS NULL AND subject_id IN (${subjectIds
              .map(() => '?')
              .join(',')})`
          )
          .all(...subjectIds) as Array<{ id: string; subject_id: string }>)
      : [];
  const unitIds = unitRows.map((u) => u.id);

  const isLearningSection = internalKey === 'others' || templateType === 'learning';
  const learningIds = isLearningSection
    ? (
        db.prepare('SELECT id FROM learning_items WHERE deleted_at IS NULL').all() as Array<{ id: string }>
      ).map((l) => l.id)
    : [];

  const ownerPairs: Array<{ ownerType: string; ownerId: string }> = [
    { ownerType: 'study_section', ownerId: sectionId },
  ];
  for (const s of subjects) {
    ownerPairs.push({
      ownerType: s.scope === 'gate' ? 'gate_subject' : s.scope === 'semester' ? 'semester_subject' : 'study_subject',
      ownerId: s.id,
    });
    // Also include study_subject alias in case user added custom subject files
    if (s.scope === 'gate' || s.scope === 'semester') {
      ownerPairs.push({ ownerType: 'study_subject', ownerId: s.id });
    }
  }
  for (const uid of unitIds) {
    ownerPairs.push({ ownerType: 'gate_topic', ownerId: uid });
    ownerPairs.push({ ownerType: 'study_unit', ownerId: uid });
  }
  for (const lid of learningIds) {
    ownerPairs.push({ ownerType: 'learning_item', ownerId: lid });
  }

  return { subjectIds, unitIds, learningIds, ownerPairs };
}

export function computeSectionStats(
  db: DatabaseSync,
  section: { id: string; templateType: string; internalKey: string | null }
): StudySectionStats {
  const groupCount = (
    db
      .prepare('SELECT COUNT(*) as c FROM study_groups WHERE section_id = ? AND deleted_at IS NULL')
      .get(section.id) as { c: number }
  ).c;

  const { subjectIds, unitIds, learningIds, ownerPairs } = collectSectionOwners(
    db,
    section.id,
    section.templateType,
    section.internalKey
  );

  let categoryCount = 0;
  let fileCount = 0;
  let folderCount = 0;
  let totalBytes = 0;

  // Deduplicate owner pairs cleanly
  const seenOwners = new Set<string>();
  const uniqueOwners = ownerPairs.filter((o) => {
    const k = `${o.ownerType}::${o.ownerId}`;
    if (seenOwners.has(k)) return false;
    seenOwners.add(k);
    return true;
  });

  if (uniqueOwners.length > 0) {
    const catStmt = db.prepare(
      'SELECT COUNT(*) as c FROM study_material_categories WHERE owner_type = ? AND owner_id = ? AND deleted_at IS NULL'
    );
    const fileStmt = db.prepare(
      'SELECT COUNT(*) as c, COALESCE(SUM(size_bytes), 0) as bytes FROM managed_files WHERE owner_type = ? AND owner_id = ? AND deleted_at IS NULL'
    );
    const folderStmt = db.prepare(
      'SELECT COUNT(*) as c FROM managed_folders WHERE owner_type = ? AND owner_id = ? AND deleted_at IS NULL'
    );

    for (const o of uniqueOwners) {
      categoryCount += (catStmt.get(o.ownerType, o.ownerId) as { c: number }).c;
      const fr = fileStmt.get(o.ownerType, o.ownerId) as { c: number; bytes: number };
      fileCount += Number(fr.c || 0);
      totalBytes += Number(fr.bytes || 0);
      folderCount += (folderStmt.get(o.ownerType, o.ownerId) as { c: number }).c;
    }
  }

  return {
    groupCount,
    subjectCount: subjectIds.length,
    unitCount: unitIds.length,
    learningItemCount: learningIds.length,
    categoryCount,
    fileCount,
    folderCount,
    totalBytes,
  };
}

export function listStudySections(
  db: DatabaseSync,
  opts: { includeArchived?: boolean; includeStats?: boolean } = {}
): StudySection[] {
  const where = opts.includeArchived === false ? 'deleted_at IS NULL AND archived = 0' : 'deleted_at IS NULL';
  const rows = db
    .prepare(`SELECT * FROM study_sections WHERE ${where} ORDER BY sort_order ASC, name ASC`)
    .all() as Array<Record<string, unknown>>;
  return rows.map((r) => {
    const stats =
      opts.includeStats !== false
        ? computeSectionStats(db, {
            id: String(r.id),
            templateType: String(r.template_type || 'blank'),
            internalKey: r.internal_key ? String(r.internal_key) : null,
          })
        : undefined;
    return mapStudySectionRow(r, stats);
  });
}

export function resolveSectionForSubjectScope(
  db: DatabaseSync,
  scopeOrSectionId: string
): { id: string; name: string; internalKey: string | null; templateType: StudySectionTemplate; icon: string } {
  const byId = db
    .prepare('SELECT id, name, internal_key, template_type, icon FROM study_sections WHERE id = ? AND deleted_at IS NULL')
    .get(scopeOrSectionId) as
    | { id: string; name: string; internal_key: string | null; template_type: string; icon: string }
    | undefined;
  if (byId) {
    return {
      id: byId.id,
      name: byId.name,
      internalKey: byId.internal_key,
      templateType: (VALID_SECTION_TEMPLATES.has(byId.template_type as StudySectionTemplate)
        ? byId.template_type
        : 'blank') as StudySectionTemplate,
      icon: byId.icon,
    };
  }
  const byKey = db
    .prepare(
      'SELECT id, name, internal_key, template_type, icon FROM study_sections WHERE internal_key = ? AND deleted_at IS NULL LIMIT 1'
    )
    .get(scopeOrSectionId) as
    | { id: string; name: string; internal_key: string | null; template_type: string; icon: string }
    | undefined;
  if (byKey) {
    return {
      id: byKey.id,
      name: byKey.name,
      internalKey: byKey.internal_key,
      templateType: (VALID_SECTION_TEMPLATES.has(byKey.template_type as StudySectionTemplate)
        ? byKey.template_type
        : 'blank') as StudySectionTemplate,
      icon: byKey.icon,
    };
  }
  const fallback = scopeOrSectionId === 'gate' ? 'GATE' : scopeOrSectionId === 'others' ? 'Others' : scopeOrSectionId === 'semester' ? 'Semester' : 'Study Hub';
  return {
    id: scopeOrSectionId === 'gate' ? 'sec-gate' : scopeOrSectionId === 'others' ? 'sec-others' : 'sec-semester',
    name: fallback,
    internalKey: scopeOrSectionId === 'gate' || scopeOrSectionId === 'others' || scopeOrSectionId === 'semester' ? scopeOrSectionId : null,
    templateType: scopeOrSectionId === 'gate' ? 'exam' : scopeOrSectionId === 'others' ? 'learning' : 'semester',
    icon: 'layers',
  };
}

export function createStudySection(
  db: DatabaseSync,
  input: {
    name: string;
    description?: string;
    icon?: string;
    accentColor?: string;
    templateType?: StudySectionTemplate;
  },
  logChange?: BatchLogFn
): StudySection {
  const name = String(input.name || '').trim();
  if (!name) {
    throw new ServiceError(400, 'VALIDATION', 'Section name is required.');
  }
  const dup = db
    .prepare('SELECT id, name FROM study_sections WHERE LOWER(name) = LOWER(?) AND deleted_at IS NULL')
    .get(name) as { id: string; name: string } | undefined;
  if (dup) {
    throw new ServiceError(409, 'DUPLICATE_NAME', `A section named "${dup.name}" already exists.`);
  }

  const templateType = VALID_SECTION_TEMPLATES.has(input.templateType as StudySectionTemplate)
    ? (input.templateType as StudySectionTemplate)
    : 'blank';

  const maxSort = (
    db.prepare('SELECT COALESCE(MAX(sort_order), 0) as m FROM study_sections WHERE deleted_at IS NULL').get() as {
      m: number;
    }
  ).m;

  const id = newId();
  const ts = nowIso();
  db.exec('BEGIN;');
  try {
    db.prepare(
      `INSERT INTO study_sections (
        id, internal_key, template_type, name, description, icon, accent_color,
        sort_order, archived, is_default, created_at, updated_at, deleted_at, delete_batch_id
      ) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, NULL, NULL)`
    ).run(
      id,
      templateType,
      name,
      String(input.description || '').trim(),
      String(input.icon || (templateType === 'files' ? 'folder' : templateType === 'exam' ? 'layers' : 'book-open')).trim(),
      String(input.accentColor || '').trim(),
      maxSort + 10,
      ts,
      ts
    );

    if (templateType === 'files') {
      ensureMaterialCategoriesForWorkspace(db, 'study_section', id, 'files');
    }

    if (logChange) {
      logChange('Study Hub', 'create', 'study_section', id, `Created Study Hub section "${name}"`, null, { id, name, templateType }, false);
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  const created = db.prepare('SELECT * FROM study_sections WHERE id = ?').get(id) as Record<string, unknown>;
  return mapStudySectionRow(created, computeSectionStats(db, { id, templateType, internalKey: null }));
}

export function updateStudySection(
  db: DatabaseSync,
  id: string,
  patch: {
    name?: string;
    description?: string;
    icon?: string;
    accentColor?: string;
    archived?: boolean;
    sortOrder?: number;
  },
  logChange?: BatchLogFn
): StudySection {
  const existing = db
    .prepare('SELECT * FROM study_sections WHERE id = ? AND deleted_at IS NULL')
    .get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    throw new ServiceError(404, 'NOT_FOUND', 'Study Hub section not found.');
  }

  const nextName = patch.name !== undefined ? String(patch.name).trim() : String(existing.name);
  if (!nextName) {
    throw new ServiceError(400, 'VALIDATION', 'Section name cannot be empty.');
  }

  if (nextName.toLowerCase() !== String(existing.name).toLowerCase()) {
    const dup = db
      .prepare('SELECT id, name FROM study_sections WHERE LOWER(name) = LOWER(?) AND deleted_at IS NULL AND id != ?')
      .get(nextName, id) as { id: string; name: string } | undefined;
    if (dup) {
      throw new ServiceError(409, 'DUPLICATE_NAME', `Another section named "${dup.name}" already exists.`);
    }
  }

  const nextDesc = patch.description !== undefined ? String(patch.description).trim() : String(existing.description || '');
  const nextIcon = patch.icon !== undefined ? String(patch.icon).trim() || 'layers' : String(existing.icon || 'layers');
  const nextAccent = patch.accentColor !== undefined ? String(patch.accentColor).trim() : String(existing.accent_color || '');
  const nextArchived = patch.archived !== undefined ? (patch.archived ? 1 : 0) : Number(existing.archived || 0);
  const nextSort = patch.sortOrder !== undefined ? Number(patch.sortOrder) : Number(existing.sort_order || 0);
  const ts = nowIso();

  db.prepare(
    `UPDATE study_sections
     SET name = ?, description = ?, icon = ?, accent_color = ?, archived = ?, sort_order = ?, updated_at = ?
     WHERE id = ?`
  ).run(nextName, nextDesc, nextIcon, nextAccent, nextArchived, nextSort, ts, id);

  if (logChange && (nextName !== String(existing.name) || nextArchived !== Number(existing.archived || 0))) {
    logChange(
      'Study Hub',
      'update',
      'study_section',
      id,
      nextName !== String(existing.name)
        ? `Renamed Study Hub section "${String(existing.name)}" to "${nextName}"`
        : `${nextArchived ? 'Archived' : 'Unarchived'} section "${nextName}"`,
      { name: existing.name, archived: Boolean(existing.archived) },
      { name: nextName, archived: Boolean(nextArchived) },
      false
    );
  }

  const updated = db.prepare('SELECT * FROM study_sections WHERE id = ?').get(id) as Record<string, unknown>;
  return mapStudySectionRow(
    updated,
    computeSectionStats(db, {
      id,
      templateType: String(updated.template_type || 'blank'),
      internalKey: updated.internal_key ? String(updated.internal_key) : null,
    })
  );
}

export function reorderStudySections(db: DatabaseSync, orderedIds: string[]): StudySection[] {
  const ts = nowIso();
  db.exec('BEGIN;');
  try {
    const stmt = db.prepare('UPDATE study_sections SET sort_order = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL');
    orderedIds.forEach((id, idx) => {
      stmt.run((idx + 1) * 10, ts, id);
    });
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
  return listStudySections(db, { includeArchived: true });
}

export function getStudySectionImpact(db: DatabaseSync, id: string) {
  const existing = db
    .prepare('SELECT * FROM study_sections WHERE id = ? AND deleted_at IS NULL')
    .get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    throw new ServiceError(404, 'NOT_FOUND', 'Study Hub section not found.');
  }
  const stats = computeSectionStats(db, {
    id,
    templateType: String(existing.template_type || 'blank'),
    internalKey: existing.internal_key ? String(existing.internal_key) : null,
  });
  const otherSections = db
    .prepare('SELECT id, name, template_type as templateType, internal_key as internalKey FROM study_sections WHERE id != ? AND deleted_at IS NULL ORDER BY sort_order ASC, name ASC')
    .all(id) as Array<{ id: string; name: string; templateType: string; internalKey: string | null }>;

  return {
    section: mapStudySectionRow(existing, stats),
    stats,
    compatibleTargets: otherSections.filter((s) => s.internalKey !== 'others' && s.templateType !== 'learning'),
  };
}

export function softDeleteStudySection(
  db: DatabaseSync,
  id: string,
  opts: { moveChildrenToSectionId?: string | null },
  logChange: BatchLogFn
): { deleted: true; batchId: string; movedChildrenToSectionId?: string | null } {
  const existing = db
    .prepare('SELECT * FROM study_sections WHERE id = ? AND deleted_at IS NULL')
    .get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    throw new ServiceError(404, 'NOT_FOUND', 'Study Hub section not found.');
  }

  const targetSecId = opts.moveChildrenToSectionId ? String(opts.moveChildrenToSectionId) : null;
  let targetSection: Record<string, unknown> | undefined;
  if (targetSecId) {
    if (targetSecId === id) {
      throw new ServiceError(400, 'VALIDATION', 'Cannot move children into the same section being deleted.');
    }
    targetSection = db
      .prepare('SELECT * FROM study_sections WHERE id = ? AND deleted_at IS NULL')
      .get(targetSecId) as Record<string, unknown> | undefined;
    if (!targetSection) {
      throw new ServiceError(404, 'NOT_FOUND', 'Destination section for moving children not found.');
    }
  }

  const batchId = newId();
  const ts = nowIso();
  const batchItems: Array<{ entityType: string; id: string; title: string }> = [];

  db.exec('BEGIN;');
  try {
    if (targetSecId && targetSection) {
      // Reassign groups & subjects safely (avoiding name collisions on groups)
      const groups = db
        .prepare('SELECT id, name FROM study_groups WHERE section_id = ? AND deleted_at IS NULL')
        .all(id) as Array<{ id: string; name: string }>;
      for (const g of groups) {
        const nextGrpName = generateKeepBothName(g.name, 'folder', (cand) =>
          Boolean(
            db
              .prepare(
                'SELECT id FROM study_groups WHERE section_id = ? AND LOWER(name) = LOWER(?) AND deleted_at IS NULL'
              )
              .get(targetSecId, cand)
          )
        );
        db.prepare('UPDATE study_groups SET section_id = ?, name = ?, updated_at = ? WHERE id = ?').run(
          targetSecId,
          nextGrpName,
          ts,
          g.id
        );
      }

      const targetInternalKey = targetSection.internal_key ? String(targetSection.internal_key) : null;
      const targetScope = targetInternalKey === 'gate' ? 'gate' : targetInternalKey === 'semester' ? 'semester' : null;
      if (targetScope) {
        db.prepare('UPDATE academic_subjects SET section_id = ?, scope = ?, updated_at = ? WHERE section_id = ? AND deleted_at IS NULL').run(
          targetSecId,
          targetScope,
          ts,
          id
        );
      } else {
        db.prepare('UPDATE academic_subjects SET section_id = ?, updated_at = ? WHERE section_id = ? AND deleted_at IS NULL').run(
          targetSecId,
          ts,
          id
        );
      }
      db.prepare('UPDATE study_sessions SET section_id = ? WHERE section_id = ? AND deleted_at IS NULL').run(targetSecId, id);
      db.prepare('UPDATE revision_plans SET section_id = ? WHERE section_id = ? AND deleted_at IS NULL').run(targetSecId, id);
    } else {
      // Cascade soft-delete active groups, subjects, units, and attached categories/files/folders cleanly with shared delete_batch_id
      const activeGroups = db
        .prepare('SELECT id, name FROM study_groups WHERE section_id = ? AND deleted_at IS NULL')
        .all(id) as Array<{ id: string; name: string }>;
      for (const g of activeGroups) {
        db.prepare('UPDATE study_groups SET deleted_at = ?, delete_batch_id = ?, updated_at = ? WHERE id = ?').run(
          ts,
          batchId,
          ts,
          g.id
        );
        batchItems.push({ entityType: 'study_group', id: g.id, title: g.name });
      }

      const activeSubjects = db
        .prepare('SELECT id, name FROM academic_subjects WHERE section_id = ? AND deleted_at IS NULL')
        .all(id) as Array<{ id: string; name: string }>;
      for (const s of activeSubjects) {
        const units = db
          .prepare('SELECT id, title FROM academic_units WHERE subject_id = ? AND deleted_at IS NULL')
          .all(s.id) as Array<{ id: string; title: string }>;
        for (const u of units) {
          db.prepare('UPDATE academic_units SET deleted_at = ?, delete_batch_id = ?, updated_at = ? WHERE id = ?').run(
            ts,
            batchId,
            ts,
            u.id
          );
          batchItems.push({ entityType: 'academic_unit', id: u.id, title: u.title });
          softDeleteOwnerFilesAndCategories(db, ['gate_topic', 'study_unit'], u.id, ts, batchId, batchItems);
        }
        db.prepare('UPDATE academic_subjects SET deleted_at = ?, delete_batch_id = ?, updated_at = ? WHERE id = ?').run(
          ts,
          batchId,
          ts,
          s.id
        );
        batchItems.push({ entityType: 'subject', id: s.id, title: s.name });
        softDeleteOwnerFilesAndCategories(
          db,
          ['semester_subject', 'gate_subject', 'study_subject'],
          s.id,
          ts,
          batchId,
          batchItems
        );
      }

      softDeleteOwnerFilesAndCategories(db, ['study_section'], id, ts, batchId, batchItems);
    }

    db.prepare('UPDATE study_sections SET deleted_at = ?, delete_batch_id = ?, updated_at = ? WHERE id = ?').run(
      ts,
      batchId,
      ts,
      id
    );
    batchItems.unshift({ entityType: 'study_section', id, title: String(existing.name) });

    const summary = `Moved Study Hub section "${String(existing.name)}" to Recycle Bin`;
    db.prepare(
      `INSERT INTO deletion_batches (id, module, summary, items_json, created_at, undone_at)
       VALUES (?, 'Study Hub', ?, ?, ?, NULL)`
    ).run(batchId, summary, JSON.stringify(batchItems), ts);

    logChange('Study Hub', 'delete', 'study_section', id, summary, { batchId }, null, true, batchId);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  return { deleted: true, batchId, movedChildrenToSectionId: targetSecId };
}

function softDeleteOwnerFilesAndCategories(
  db: DatabaseSync,
  ownerTypes: string[],
  ownerId: string,
  ts: string,
  batchId: string,
  batchItems: Array<{ entityType: string; id: string; title: string }>
): void {
  const placeholders = ownerTypes.map(() => '?').join(',');
  const cats = db
    .prepare(
      `SELECT id, name FROM study_material_categories
       WHERE owner_type IN (${placeholders}) AND owner_id = ? AND deleted_at IS NULL`
    )
    .all(...ownerTypes, ownerId) as Array<{ id: string; name: string }>;
  for (const c of cats) {
    db.prepare(
      'UPDATE study_material_categories SET deleted_at = ?, delete_batch_id = ?, updated_at = ? WHERE id = ?'
    ).run(ts, batchId, ts, c.id);
    batchItems.push({ entityType: 'study_material_category', id: c.id, title: c.name });
  }

  const folders = db
    .prepare(
      `SELECT id, name, category, parent_id FROM managed_folders
       WHERE owner_type IN (${placeholders}) AND owner_id = ? AND deleted_at IS NULL`
    )
    .all(...ownerTypes, ownerId) as Array<{ id: string; name: string; category: string; parent_id: string | null }>;
  for (const f of folders) {
    const origPath = buildManagedFolderPath(db, f.parent_id, f.category);
    db.prepare(
      `UPDATE managed_folders
       SET deleted_at = ?, delete_batch_id = ?, original_parent_id = COALESCE(original_parent_id, ?), original_path = COALESCE(original_path, ?), updated_at = ?
       WHERE id = ?`
    ).run(ts, batchId, f.parent_id, origPath, ts, f.id);
    batchItems.push({ entityType: 'managed_folder', id: f.id, title: f.name });
  }

  const files = db
    .prepare(
      `SELECT id, display_name, category, folder_id FROM managed_files
       WHERE owner_type IN (${placeholders}) AND owner_id = ? AND deleted_at IS NULL`
    )
    .all(...ownerTypes, ownerId) as Array<{
    id: string;
    display_name: string;
    category: string;
    folder_id: string | null;
  }>;
  for (const f of files) {
    const origPath = buildManagedFolderPath(db, f.folder_id, f.category);
    db.prepare(
      `UPDATE managed_files
       SET deleted_at = ?, delete_batch_id = ?, original_folder_id = COALESCE(original_folder_id, ?), original_path = COALESCE(original_path, ?), updated_at = ?
       WHERE id = ?`
    ).run(ts, batchId, f.folder_id, origPath, ts, f.id);
    batchItems.push({ entityType: 'file', id: f.id, title: f.display_name });
  }
}

// --- STUDY GROUPS ---

export function listStudyGroups(
  db: DatabaseSync,
  sectionId?: string | null,
  opts: { includeArchived?: boolean } = {}
): StudyGroup[] {
  const parts = ['deleted_at IS NULL'];
  const params: SQLInputValue[] = [];
  if (sectionId) {
    parts.push('section_id = ?');
    params.push(sectionId);
  }
  if (opts.includeArchived === false) {
    parts.push('archived = 0');
  }
  const rows = db
    .prepare(`SELECT * FROM study_groups WHERE ${parts.join(' AND ')} ORDER BY sort_order ASC, semester_number ASC, name ASC`)
    .all(...params) as Array<Record<string, unknown>>;

  const subjCountStmt = db.prepare('SELECT COUNT(*) as c FROM academic_subjects WHERE group_id = ? AND deleted_at IS NULL');
  const learnCountStmt = db.prepare('SELECT COUNT(*) as c FROM learning_items WHERE (group_id = ? OR (? = \'others-group-course\' AND type = \'course\' AND group_id IS NULL) OR (? = \'others-group-skill\' AND type = \'skill\' AND group_id IS NULL) OR (? = \'others-group-book\' AND type = \'book\' AND group_id IS NULL)) AND deleted_at IS NULL');

  return rows.map((r) => {
    const gid = String(r.id);
    const sid = String(r.section_id);
    let count = (subjCountStmt.get(gid) as { c: number }).c;
    if (sid === 'sec-others') {
      count += (learnCountStmt.get(gid, gid, gid, gid) as { c: number }).c;
    }
    return mapStudyGroupRow(r, count);
  });
}

export function createStudyGroup(
  db: DatabaseSync,
  input: { sectionId: string; name: string; description?: string; semesterNumber?: number | null },
  logChange?: BatchLogFn
): StudyGroup {
  const section = db
    .prepare('SELECT id, internal_key, template_type FROM study_sections WHERE id = ? AND deleted_at IS NULL')
    .get(input.sectionId) as { id: string; internal_key: string | null; template_type: string } | undefined;
  if (!section) {
    throw new ServiceError(404, 'NOT_FOUND', 'Parent Study Hub section not found.');
  }
  const name = String(input.name || '').trim();
  if (!name) {
    throw new ServiceError(400, 'VALIDATION', 'Group name is required.');
  }
  const dup = db
    .prepare('SELECT id, name FROM study_groups WHERE section_id = ? AND LOWER(name) = LOWER(?) AND deleted_at IS NULL')
    .get(input.sectionId, name) as { id: string; name: string } | undefined;
  if (dup) {
    throw new ServiceError(409, 'DUPLICATE_NAME', `A group named "${dup.name}" already exists in this section.`);
  }

  let semNum = input.semesterNumber ?? null;
  if (semNum === null && (section.template_type === 'semester' || section.internal_key === 'semester')) {
    const maxSem = (
      db
        .prepare('SELECT COALESCE(MAX(semester_number), 0) as m FROM study_groups WHERE section_id = ?')
        .get(input.sectionId) as { m: number }
    ).m;
    const match = /\b(\d+)\b/.exec(name);
    semNum = match ? Number(match[1]) : maxSem + 1;
  }

  const maxSort = (
    db
      .prepare('SELECT COALESCE(MAX(sort_order), 0) as m FROM study_groups WHERE section_id = ? AND deleted_at IS NULL')
      .get(input.sectionId) as { m: number }
  ).m;

  const id = newId();
  const ts = nowIso();
  db.prepare(
    `INSERT INTO study_groups (
      id, section_id, group_key, semester_number, name, description,
      sort_order, archived, is_default, created_at, updated_at, deleted_at, delete_batch_id
    ) VALUES (?, ?, NULL, ?, ?, ?, ?, 0, 0, ?, ?, NULL, NULL)`
  ).run(id, input.sectionId, semNum, name, String(input.description || '').trim(), maxSort + 10, ts, ts);

  if (logChange) {
    logChange('Study Hub', 'create', 'study_group', id, `Created group "${name}"`, null, { id, name }, false);
  }
  return mapStudyGroupRow(db.prepare('SELECT * FROM study_groups WHERE id = ?').get(id) as Record<string, unknown>, 0);
}

export function updateStudyGroup(
  db: DatabaseSync,
  id: string,
  patch: { name?: string; description?: string; archived?: boolean; sortOrder?: number; semesterNumber?: number | null },
  logChange?: BatchLogFn
): StudyGroup {
  const existing = db
    .prepare('SELECT * FROM study_groups WHERE id = ? AND deleted_at IS NULL')
    .get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    throw new ServiceError(404, 'NOT_FOUND', 'Study group not found.');
  }
  const sectionId = String(existing.section_id);
  const nextName = patch.name !== undefined ? String(patch.name).trim() : String(existing.name);
  if (!nextName) {
    throw new ServiceError(400, 'VALIDATION', 'Group name cannot be empty.');
  }
  if (nextName.toLowerCase() !== String(existing.name).toLowerCase()) {
    const dup = db
      .prepare(
        'SELECT id, name FROM study_groups WHERE section_id = ? AND LOWER(name) = LOWER(?) AND deleted_at IS NULL AND id != ?'
      )
      .get(sectionId, nextName, id) as { id: string; name: string } | undefined;
    if (dup) {
      throw new ServiceError(409, 'DUPLICATE_NAME', `A group named "${dup.name}" already exists in this section.`);
    }
  }

  const nextDesc = patch.description !== undefined ? String(patch.description).trim() : String(existing.description || '');
  const nextArchived = patch.archived !== undefined ? (patch.archived ? 1 : 0) : Number(existing.archived || 0);
  const nextSort = patch.sortOrder !== undefined ? Number(patch.sortOrder) : Number(existing.sort_order || 0);
  const nextSem = patch.semesterNumber !== undefined ? patch.semesterNumber : (existing.semester_number as number | null);
  const ts = nowIso();

  db.prepare(
    `UPDATE study_groups SET name = ?, description = ?, archived = ?, sort_order = ?, semester_number = ?, updated_at = ? WHERE id = ?`
  ).run(nextName, nextDesc, nextArchived, nextSort, nextSem, ts, id);

  if (logChange && nextName !== String(existing.name)) {
    logChange(
      'Study Hub',
      'update',
      'study_group',
      id,
      `Renamed group "${String(existing.name)}" to "${nextName}"`,
      { name: existing.name },
      { name: nextName },
      false
    );
  }
  const updated = db.prepare('SELECT * FROM study_groups WHERE id = ?').get(id) as Record<string, unknown>;
  const count = (
    db.prepare('SELECT COUNT(*) as c FROM academic_subjects WHERE group_id = ? AND deleted_at IS NULL').get(id) as { c: number }
  ).c;
  return mapStudyGroupRow(updated, count);
}

export function reorderStudyGroups(db: DatabaseSync, sectionId: string, orderedIds: string[]): StudyGroup[] {
  const ts = nowIso();
  db.exec('BEGIN;');
  try {
    const stmt = db.prepare(
      'UPDATE study_groups SET sort_order = ?, updated_at = ? WHERE id = ? AND section_id = ? AND deleted_at IS NULL'
    );
    orderedIds.forEach((id, idx) => stmt.run((idx + 1) * 10, ts, id, sectionId));
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
  return listStudyGroups(db, sectionId);
}

export function getStudyGroupImpact(db: DatabaseSync, id: string) {
  const existing = db
    .prepare('SELECT * FROM study_groups WHERE id = ? AND deleted_at IS NULL')
    .get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    throw new ServiceError(404, 'NOT_FOUND', 'Study group not found.');
  }
  const subjectCount = (
    db.prepare('SELECT COUNT(*) as c FROM academic_subjects WHERE group_id = ? AND deleted_at IS NULL').get(id) as {
      c: number;
    }
  ).c;
  const learningItemCount = (
    db.prepare('SELECT COUNT(*) as c FROM learning_items WHERE group_id = ? AND deleted_at IS NULL').get(id) as {
      c: number;
    }
  ).c;
  const otherGroups = db
    .prepare('SELECT id, name FROM study_groups WHERE section_id = ? AND id != ? AND deleted_at IS NULL ORDER BY sort_order ASC')
    .all(String(existing.section_id), id) as Array<{ id: string; name: string }>;
  return {
    group: mapStudyGroupRow(existing, subjectCount + learningItemCount),
    subjectCount,
    learningItemCount,
    targetGroups: otherGroups,
  };
}

export function softDeleteStudyGroup(
  db: DatabaseSync,
  id: string,
  opts: { moveSubjectsToGroupId?: string | null },
  logChange: BatchLogFn
): { deleted: true; batchId: string; movedToGroupId?: string | null } {
  const existing = db
    .prepare('SELECT * FROM study_groups WHERE id = ? AND deleted_at IS NULL')
    .get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    throw new ServiceError(404, 'NOT_FOUND', 'Study group not found.');
  }
  const targetGroupId = opts.moveSubjectsToGroupId ? String(opts.moveSubjectsToGroupId) : null;
  let targetGroup: Record<string, unknown> | undefined;
  if (targetGroupId) {
    if (targetGroupId === id) {
      throw new ServiceError(400, 'VALIDATION', 'Cannot move subjects to the group being deleted.');
    }
    targetGroup = db
      .prepare('SELECT * FROM study_groups WHERE id = ? AND deleted_at IS NULL')
      .get(targetGroupId) as Record<string, unknown> | undefined;
    if (!targetGroup) {
      throw new ServiceError(404, 'NOT_FOUND', 'Destination study group not found.');
    }
  }

  const batchId = newId();
  const ts = nowIso();
  const batchItems: Array<{ entityType: string; id: string; title: string }> = [];

  db.exec('BEGIN;');
  try {
    if (targetGroupId && targetGroup) {
      const targetSem = targetGroup.semester_number !== null ? Number(targetGroup.semester_number) : null;
      db.prepare(
        'UPDATE academic_subjects SET group_id = ?, section_id = ?, semester_number = COALESCE(?, semester_number), updated_at = ? WHERE group_id = ? AND deleted_at IS NULL'
      ).run(targetGroupId, String(targetGroup.section_id), targetSem, ts, id);
      db.prepare('UPDATE learning_items SET group_id = ?, updated_at = ? WHERE group_id = ? AND deleted_at IS NULL').run(
        targetGroupId,
        ts,
        id
      );
    } else {
      const subjects = db
        .prepare('SELECT id, name FROM academic_subjects WHERE group_id = ? AND deleted_at IS NULL')
        .all(id) as Array<{ id: string; name: string }>;
      for (const s of subjects) {
        const units = db
          .prepare('SELECT id, title FROM academic_units WHERE subject_id = ? AND deleted_at IS NULL')
          .all(s.id) as Array<{ id: string; title: string }>;
        for (const u of units) {
          db.prepare('UPDATE academic_units SET deleted_at = ?, delete_batch_id = ?, updated_at = ? WHERE id = ?').run(
            ts,
            batchId,
            ts,
            u.id
          );
          batchItems.push({ entityType: 'academic_unit', id: u.id, title: u.title });
          softDeleteOwnerFilesAndCategories(db, ['gate_topic', 'study_unit'], u.id, ts, batchId, batchItems);
        }
        db.prepare('UPDATE academic_subjects SET deleted_at = ?, delete_batch_id = ?, updated_at = ? WHERE id = ?').run(
          ts,
          batchId,
          ts,
          s.id
        );
        batchItems.push({ entityType: 'subject', id: s.id, title: s.name });
        softDeleteOwnerFilesAndCategories(
          db,
          ['semester_subject', 'gate_subject', 'study_subject'],
          s.id,
          ts,
          batchId,
          batchItems
        );
      }
      db.prepare('UPDATE learning_items SET group_id = NULL, updated_at = ? WHERE group_id = ? AND deleted_at IS NULL').run(
        ts,
        id
      );
    }

    db.prepare('UPDATE study_groups SET deleted_at = ?, delete_batch_id = ?, updated_at = ? WHERE id = ?').run(
      ts,
      batchId,
      ts,
      id
    );
    batchItems.unshift({ entityType: 'study_group', id, title: String(existing.name) });

    const summary = `Moved study group "${String(existing.name)}" to Recycle Bin`;
    db.prepare(
      `INSERT INTO deletion_batches (id, module, summary, items_json, created_at, undone_at)
       VALUES (?, 'Study Hub', ?, ?, ?, NULL)`
    ).run(batchId, summary, JSON.stringify(batchItems), ts);

    logChange('Study Hub', 'delete', 'study_group', id, summary, { batchId }, null, true, batchId);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  return { deleted: true, batchId, movedToGroupId: targetGroupId };
}

// --- SUBJECT & UNIT OPERATIONS ---

export function moveAcademicSubject(
  db: DatabaseSync,
  subjectId: string,
  opts: { targetSectionId: string; targetGroupId?: string | null },
  logChange?: BatchLogFn
): AcademicSubject {
  const existing = db
    .prepare('SELECT * FROM academic_subjects WHERE id = ? AND deleted_at IS NULL')
    .get(subjectId) as Record<string, unknown> | undefined;
  if (!existing) {
    throw new ServiceError(404, 'NOT_FOUND', 'Subject not found.');
  }
  const targetSection = db
    .prepare('SELECT * FROM study_sections WHERE id = ? AND deleted_at IS NULL')
    .get(opts.targetSectionId) as Record<string, unknown> | undefined;
  if (!targetSection) {
    throw new ServiceError(404, 'NOT_FOUND', 'Destination Study Hub section not found.');
  }
  if (targetSection.internal_key === 'others' || targetSection.template_type === 'learning') {
    throw new ServiceError(400, 'VALIDATION', 'Cannot move academic subjects into a Learning Items section.');
  }

  let targetGroupId = opts.targetGroupId ? String(opts.targetGroupId) : null;
  let nextSemNum = existing.semester_number !== null ? Number(existing.semester_number) : null;
  if (targetGroupId) {
    const grp = db
      .prepare('SELECT id, section_id, semester_number FROM study_groups WHERE id = ? AND deleted_at IS NULL')
      .get(targetGroupId) as { id: string; section_id: string; semester_number: number | null } | undefined;
    if (!grp || grp.section_id !== opts.targetSectionId) {
      throw new ServiceError(404, 'NOT_FOUND', 'Destination group does not belong to the chosen section.');
    }
    if (grp.semester_number !== null) nextSemNum = grp.semester_number;
  }

  const nextScope =
    targetSection.internal_key === 'gate'
      ? 'gate'
      : targetSection.internal_key === 'semester'
      ? 'semester'
      : String(existing.scope || 'semester');

  const ts = nowIso();
  db.prepare(
    'UPDATE academic_subjects SET section_id = ?, group_id = ?, scope = ?, semester_number = ?, updated_at = ? WHERE id = ?'
  ).run(opts.targetSectionId, targetGroupId, nextScope, nextSemNum, ts, subjectId);

  if (logChange) {
    logChange(
      'Study Hub',
      'update',
      'subject',
      subjectId,
      `Moved subject "${String(existing.name)}" to "${String(targetSection.name)}"`,
      { sectionId: existing.section_id, groupId: existing.group_id },
      { sectionId: opts.targetSectionId, groupId: targetGroupId },
      false
    );
  }
  return mapAcademicSubjectRow(
    db.prepare('SELECT * FROM academic_subjects WHERE id = ?').get(subjectId) as Record<string, unknown>
  );
}

export function softDeleteAcademicSubject(
  db: DatabaseSync,
  subjectId: string,
  logChange: BatchLogFn
): { deleted: true; batchId: string } {
  const existing = db
    .prepare('SELECT * FROM academic_subjects WHERE id = ? AND deleted_at IS NULL')
    .get(subjectId) as Record<string, unknown> | undefined;
  if (!existing) {
    throw new ServiceError(404, 'NOT_FOUND', 'Subject not found.');
  }
  const batchId = newId();
  const ts = nowIso();
  const batchItems: Array<{ entityType: string; id: string; title: string }> = [
    { entityType: 'subject', id: subjectId, title: String(existing.name) },
  ];

  db.exec('BEGIN;');
  try {
    const units = db
      .prepare('SELECT id, title FROM academic_units WHERE subject_id = ? AND deleted_at IS NULL')
      .all(subjectId) as Array<{ id: string; title: string }>;
    for (const u of units) {
      db.prepare('UPDATE academic_units SET deleted_at = ?, delete_batch_id = ?, updated_at = ? WHERE id = ?').run(
        ts,
        batchId,
        ts,
        u.id
      );
      batchItems.push({ entityType: 'academic_unit', id: u.id, title: u.title });
      softDeleteOwnerFilesAndCategories(db, ['gate_topic', 'study_unit'], u.id, ts, batchId, batchItems);
    }
    softDeleteOwnerFilesAndCategories(
      db,
      ['semester_subject', 'gate_subject', 'study_subject'],
      subjectId,
      ts,
      batchId,
      batchItems
    );
    db.prepare('UPDATE academic_subjects SET deleted_at = ?, delete_batch_id = ?, updated_at = ? WHERE id = ?').run(
      ts,
      batchId,
      ts,
      subjectId
    );
    const summary = `Moved subject "${String(existing.name)}" to Recycle Bin`;
    db.prepare(
      `INSERT INTO deletion_batches (id, module, summary, items_json, created_at, undone_at)
       VALUES (?, 'Study Hub', ?, ?, ?, NULL)`
    ).run(batchId, summary, JSON.stringify(batchItems), ts);
    logChange('Study Hub', 'delete', 'subject', subjectId, summary, { batchId }, null, true, batchId);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
  return { deleted: true, batchId };
}

export function softDeleteAcademicUnit(
  db: DatabaseSync,
  unitId: string,
  logChange: BatchLogFn
): { deleted: true; batchId: string } {
  const existing = db
    .prepare('SELECT * FROM academic_units WHERE id = ? AND deleted_at IS NULL')
    .get(unitId) as Record<string, unknown> | undefined;
  if (!existing) {
    throw new ServiceError(404, 'NOT_FOUND', 'Unit/Topic not found.');
  }
  const batchId = newId();
  const ts = nowIso();
  const batchItems: Array<{ entityType: string; id: string; title: string }> = [];
  const queue = [unitId];
  const seen = new Set<string>();

  db.exec('BEGIN;');
  try {
    while (queue.length > 0) {
      const curId = queue.shift()!;
      if (seen.has(curId)) continue;
      seen.add(curId);
      const row = db
        .prepare('SELECT id, title FROM academic_units WHERE id = ? AND deleted_at IS NULL')
        .get(curId) as { id: string; title: string } | undefined;
      if (!row) continue;
      db.prepare('UPDATE academic_units SET deleted_at = ?, delete_batch_id = ?, updated_at = ? WHERE id = ?').run(
        ts,
        batchId,
        ts,
        curId
      );
      batchItems.push({ entityType: 'academic_unit', id: curId, title: row.title });
      softDeleteOwnerFilesAndCategories(db, ['gate_topic', 'study_unit'], curId, ts, batchId, batchItems);
      const children = db
        .prepare('SELECT id FROM academic_units WHERE parent_unit_id = ? AND deleted_at IS NULL')
        .all(curId) as Array<{ id: string }>;
      for (const c of children) queue.push(c.id);
    }

    const summary = `Moved topic "${String(existing.title)}" to Recycle Bin`;
    db.prepare(
      `INSERT INTO deletion_batches (id, module, summary, items_json, created_at, undone_at)
       VALUES (?, 'Study Hub', ?, ?, ?, NULL)`
    ).run(batchId, summary, JSON.stringify(batchItems), ts);
    logChange('Study Hub', 'delete', 'academic_unit', unitId, summary, { batchId }, null, true, batchId);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
  return { deleted: true, batchId };
}

// --- MATERIAL CATEGORIES (STABLE ID-BACKED) ---

export function ensureMaterialCategoriesForWorkspace(
  db: DatabaseSync,
  ownerType: string,
  ownerId: string,
  templateHint?: StudySectionTemplate | string | null
): void {
  // CRITICAL: Check ALL rows (including soft-deleted) so deleted defaults NEVER resurrect!
  const anyRowCount = (
    db
      .prepare('SELECT COUNT(*) as c FROM study_material_categories WHERE owner_type = ? AND owner_id = ?')
      .get(ownerType, ownerId) as { c: number }
  ).c;
  if (anyRowCount > 0) return;

  let resolvedTemplate = templateHint;
  if (!resolvedTemplate && (ownerType === 'study_subject' || ownerType === 'study_unit')) {
    const subjRow =
      ownerType === 'study_subject'
        ? (db
            .prepare(
              'SELECT s.template_type FROM academic_subjects sub JOIN study_sections s ON s.id = sub.section_id WHERE sub.id = ?'
            )
            .get(ownerId) as { template_type: string } | undefined)
        : (db
            .prepare(
              'SELECT s.template_type FROM academic_units u JOIN academic_subjects sub ON sub.id = u.subject_id JOIN study_sections s ON s.id = sub.section_id WHERE u.id = ?'
            )
            .get(ownerId) as { template_type: string } | undefined);
    if (subjRow?.template_type) resolvedTemplate = subjRow.template_type;
  }

  const defaults = getDefaultMaterialCategoryNames(ownerType, resolvedTemplate);
  const ts = nowIso();
  const stmt = db.prepare(
    `INSERT OR IGNORE INTO study_material_categories (
      id, owner_type, owner_id, internal_key, name, sort_order, archived, is_default, created_at, updated_at, deleted_at, delete_batch_id
    ) VALUES (?, ?, ?, ?, ?, ?, 0, 1, ?, ?, NULL, NULL)`
  );
  defaults.forEach((name, idx) => {
    stmt.run(newId(), ownerType, ownerId, slugKey(name), name, (idx + 1) * 10, ts, ts);
  });
}

export function listMaterialCategories(
  db: DatabaseSync,
  ownerType: string,
  ownerId: string,
  opts: { includeArchived?: boolean; templateHint?: string | null } = {}
): StudyMaterialCategory[] {
  ensureMaterialCategoriesForWorkspace(db, ownerType, ownerId, opts.templateHint);
  const where =
    opts.includeArchived === false
      ? 'owner_type = ? AND owner_id = ? AND deleted_at IS NULL AND archived = 0'
      : 'owner_type = ? AND owner_id = ? AND deleted_at IS NULL';
  const rows = db
    .prepare(`SELECT * FROM study_material_categories WHERE ${where} ORDER BY sort_order ASC, name ASC`)
    .all(ownerType, ownerId) as Array<Record<string, unknown>>;

  const fileCountStmt = db.prepare(
    'SELECT COUNT(*) as c, COALESCE(SUM(size_bytes), 0) as bytes FROM managed_files WHERE owner_type = ? AND owner_id = ? AND (material_category_id = ? OR LOWER(category) = LOWER(?)) AND deleted_at IS NULL'
  );
  const folderCountStmt = db.prepare(
    'SELECT COUNT(*) as c FROM managed_folders WHERE owner_type = ? AND owner_id = ? AND (material_category_id = ? OR LOWER(category) = LOWER(?)) AND deleted_at IS NULL'
  );

  return rows.map((r) => {
    const id = String(r.id);
    const name = String(r.name);
    const fr = fileCountStmt.get(ownerType, ownerId, id, name) as { c: number; bytes: number };
    const fo = folderCountStmt.get(ownerType, ownerId, id, name) as { c: number };
    return mapMaterialCategoryRow(r, {
      fileCount: Number(fr.c || 0),
      folderCount: Number(fo.c || 0),
      totalBytes: Number(fr.bytes || 0),
    });
  });
}

export function createMaterialCategory(
  db: DatabaseSync,
  input: {
    ownerType: string;
    ownerId: string;
    name: string;
    applyToSectionId?: string | null;
  },
  logChange?: BatchLogFn
): { category: StudyMaterialCategory; appliedCount: number; skippedDuplicates: string[] } {
  const name = String(input.name || '').trim();
  if (!name) {
    throw new ServiceError(400, 'VALIDATION', 'Category name is required.');
  }
  ensureMaterialCategoriesForWorkspace(db, input.ownerType, input.ownerId);

  const dup = db
    .prepare(
      'SELECT id, name FROM study_material_categories WHERE owner_type = ? AND owner_id = ? AND LOWER(name) = LOWER(?) AND deleted_at IS NULL'
    )
    .get(input.ownerType, input.ownerId, name) as { id: string; name: string } | undefined;
  if (dup) {
    throw new ServiceError(409, 'DUPLICATE_NAME', `Category "${dup.name}" already exists in this workspace.`);
  }

  const maxSort = (
    db
      .prepare(
        'SELECT COALESCE(MAX(sort_order), 0) as m FROM study_material_categories WHERE owner_type = ? AND owner_id = ? AND deleted_at IS NULL'
      )
      .get(input.ownerType, input.ownerId) as { m: number }
  ).m;

  const id = newId();
  const ts = nowIso();
  const skippedDuplicates: string[] = [];
  let appliedCount = 1;

  db.exec('BEGIN;');
  try {
    db.prepare(
      `INSERT INTO study_material_categories (
        id, owner_type, owner_id, internal_key, name, sort_order, archived, is_default, created_at, updated_at, deleted_at, delete_batch_id
      ) VALUES (?, ?, ?, NULL, ?, ?, 0, 0, ?, ?, NULL, NULL)`
    ).run(id, input.ownerType, input.ownerId, name, maxSort + 10, ts, ts);

    if (input.applyToSectionId) {
      const siblingSubjects = db
        .prepare('SELECT id, name, scope FROM academic_subjects WHERE section_id = ? AND deleted_at IS NULL')
        .all(input.applyToSectionId) as Array<{ id: string; name: string; scope: string }>;

      for (const s of siblingSubjects) {
        const sibOwnerType =
          input.ownerType === 'semester_subject' || input.ownerType === 'gate_subject' || input.ownerType === 'study_subject'
            ? s.scope === 'gate'
              ? 'gate_subject'
              : s.scope === 'semester'
              ? 'semester_subject'
              : 'study_subject'
            : input.ownerType;
        if (sibOwnerType === input.ownerType && s.id === input.ownerId) continue;
        if (
          sibOwnerType !== 'semester_subject' &&
          sibOwnerType !== 'gate_subject' &&
          sibOwnerType !== 'study_subject'
        ) {
          continue;
        }
        ensureMaterialCategoriesForWorkspace(db, sibOwnerType, s.id);
        const sibDup = db
          .prepare(
            'SELECT id FROM study_material_categories WHERE owner_type = ? AND owner_id = ? AND LOWER(name) = LOWER(?) AND deleted_at IS NULL'
          )
          .get(sibOwnerType, s.id, name);
        if (sibDup) {
          skippedDuplicates.push(s.name);
          continue;
        }
        const sibMax = (
          db
            .prepare(
              'SELECT COALESCE(MAX(sort_order), 0) as m FROM study_material_categories WHERE owner_type = ? AND owner_id = ? AND deleted_at IS NULL'
            )
            .get(sibOwnerType, s.id) as { m: number }
        ).m;
        db.prepare(
          `INSERT INTO study_material_categories (
            id, owner_type, owner_id, internal_key, name, sort_order, archived, is_default, created_at, updated_at, deleted_at, delete_batch_id
          ) VALUES (?, ?, ?, NULL, ?, ?, 0, 0, ?, ?, NULL, NULL)`
        ).run(newId(), sibOwnerType, s.id, name, sibMax + 10, ts, ts);
        appliedCount += 1;
      }
    }

    if (logChange) {
      logChange(
        'Study Hub',
        'create',
        'study_material_category',
        id,
        `Added material category "${name}"`,
        null,
        { id, name, ownerType: input.ownerType, ownerId: input.ownerId, appliedCount },
        false
      );
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  const created = db.prepare('SELECT * FROM study_material_categories WHERE id = ?').get(id) as Record<string, unknown>;
  return {
    category: mapMaterialCategoryRow(created, { fileCount: 0, folderCount: 0, totalBytes: 0 }),
    appliedCount,
    skippedDuplicates,
  };
}

export function previewApplyMaterialCategoryToSection(
  db: DatabaseSync,
  sectionId: string,
  name: string,
  excludeOwnerId?: string
): {
  sectionName: string;
  willAddTo: Array<{ ownerType: string; ownerId: string; subjectName: string }>;
  alreadyHas: Array<{ ownerType: string; ownerId: string; subjectName: string }>;
} {
  const sec = db
    .prepare('SELECT id, name FROM study_sections WHERE id = ? AND deleted_at IS NULL')
    .get(sectionId) as { id: string; name: string } | undefined;
  if (!sec) {
    throw new ServiceError(404, 'NOT_FOUND', 'Study Hub section not found.');
  }
  const cleanName = String(name || '').trim();
  const subjects = db
    .prepare('SELECT id, name, scope FROM academic_subjects WHERE section_id = ? AND deleted_at IS NULL ORDER BY name ASC')
    .all(sectionId) as Array<{ id: string; name: string; scope: string }>;

  const willAddTo: Array<{ ownerType: string; ownerId: string; subjectName: string }> = [];
  const alreadyHas: Array<{ ownerType: string; ownerId: string; subjectName: string }> = [];

  for (const s of subjects) {
    if (excludeOwnerId && s.id === excludeOwnerId) continue;
    const ownerType = s.scope === 'gate' ? 'gate_subject' : s.scope === 'semester' ? 'semester_subject' : 'study_subject';
    ensureMaterialCategoriesForWorkspace(db, ownerType, s.id);
    const exists = db
      .prepare(
        'SELECT id FROM study_material_categories WHERE owner_type = ? AND owner_id = ? AND LOWER(name) = LOWER(?) AND deleted_at IS NULL'
      )
      .get(ownerType, s.id, cleanName);
    if (exists) {
      alreadyHas.push({ ownerType, ownerId: s.id, subjectName: s.name });
    } else {
      willAddTo.push({ ownerType, ownerId: s.id, subjectName: s.name });
    }
  }
  return { sectionName: sec.name, willAddTo, alreadyHas };
}

export function updateMaterialCategory(
  db: DatabaseSync,
  id: string,
  patch: { name?: string; archived?: boolean; sortOrder?: number },
  logChange?: BatchLogFn
): StudyMaterialCategory {
  const existing = db
    .prepare('SELECT * FROM study_material_categories WHERE id = ? AND deleted_at IS NULL')
    .get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    throw new ServiceError(404, 'NOT_FOUND', 'Material category not found.');
  }
  const ownerType = String(existing.owner_type);
  const ownerId = String(existing.owner_id);
  const oldName = String(existing.name);
  const nextName = patch.name !== undefined ? String(patch.name).trim() : oldName;
  if (!nextName) {
    throw new ServiceError(400, 'VALIDATION', 'Category name cannot be empty.');
  }
  if (nextName.toLowerCase() !== oldName.toLowerCase()) {
    const dup = db
      .prepare(
        'SELECT id, name FROM study_material_categories WHERE owner_type = ? AND owner_id = ? AND LOWER(name) = LOWER(?) AND deleted_at IS NULL AND id != ?'
      )
      .get(ownerType, ownerId, nextName, id) as { id: string; name: string } | undefined;
    if (dup) {
      throw new ServiceError(409, 'DUPLICATE_NAME', `Category "${dup.name}" already exists in this workspace.`);
    }
  }

  const nextArchived = patch.archived !== undefined ? (patch.archived ? 1 : 0) : Number(existing.archived || 0);
  const nextSort = patch.sortOrder !== undefined ? Number(patch.sortOrder) : Number(existing.sort_order || 0);
  const ts = nowIso();

  db.exec('BEGIN;');
  try {
    db.prepare(
      'UPDATE study_material_categories SET name = ?, archived = ?, sort_order = ?, updated_at = ? WHERE id = ?'
    ).run(nextName, nextArchived, nextSort, ts, id);

    // Sync category labels on managed files/folders without touching storage_key or disk bytes!
    if (nextName !== oldName) {
      db.prepare(
        `UPDATE managed_files
         SET category = ?, material_category_id = ?, updated_at = ?
         WHERE owner_type = ? AND owner_id = ? AND (material_category_id = ? OR LOWER(category) = LOWER(?))`
      ).run(nextName, id, ts, ownerType, ownerId, id, oldName);
      db.prepare(
        `UPDATE managed_folders
         SET category = ?, material_category_id = ?, updated_at = ?
         WHERE owner_type = ? AND owner_id = ? AND (material_category_id = ? OR LOWER(category) = LOWER(?))`
      ).run(nextName, id, ts, ownerType, ownerId, id, oldName);
    }

    if (logChange && nextName !== oldName) {
      logChange(
        'Study Hub',
        'update',
        'study_material_category',
        id,
        `Renamed material category "${oldName}" to "${nextName}"`,
        { name: oldName },
        { name: nextName },
        false
      );
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  const row = db.prepare('SELECT * FROM study_material_categories WHERE id = ?').get(id) as Record<string, unknown>;
  const fr = db
    .prepare(
      'SELECT COUNT(*) as c, COALESCE(SUM(size_bytes), 0) as bytes FROM managed_files WHERE owner_type = ? AND owner_id = ? AND (material_category_id = ? OR LOWER(category) = LOWER(?)) AND deleted_at IS NULL'
    )
    .get(ownerType, ownerId, id, nextName) as { c: number; bytes: number };
  const fo = db
    .prepare(
      'SELECT COUNT(*) as c FROM managed_folders WHERE owner_type = ? AND owner_id = ? AND (material_category_id = ? OR LOWER(category) = LOWER(?)) AND deleted_at IS NULL'
    )
    .get(ownerType, ownerId, id, nextName) as { c: number };
  return mapMaterialCategoryRow(row, {
    fileCount: Number(fr.c || 0),
    folderCount: Number(fo.c || 0),
    totalBytes: Number(fr.bytes || 0),
  });
}

export function reorderMaterialCategories(
  db: DatabaseSync,
  ownerType: string,
  ownerId: string,
  orderedIds: string[]
): StudyMaterialCategory[] {
  const ts = nowIso();
  db.exec('BEGIN;');
  try {
    const stmt = db.prepare(
      'UPDATE study_material_categories SET sort_order = ?, updated_at = ? WHERE id = ? AND owner_type = ? AND owner_id = ? AND deleted_at IS NULL'
    );
    orderedIds.forEach((id, idx) => stmt.run((idx + 1) * 10, ts, id, ownerType, ownerId));
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
  return listMaterialCategories(db, ownerType, ownerId);
}

export function softDeleteMaterialCategory(
  db: DatabaseSync,
  id: string,
  opts: { moveFilesToCategoryId?: string | null },
  logChange: BatchLogFn
): { deleted: true; batchId: string; movedToCategoryName?: string | null } {
  const existing = db
    .prepare('SELECT * FROM study_material_categories WHERE id = ? AND deleted_at IS NULL')
    .get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    throw new ServiceError(404, 'NOT_FOUND', 'Material category not found.');
  }
  const ownerType = String(existing.owner_type);
  const ownerId = String(existing.owner_id);
  const catName = String(existing.name);

  let targetCat: { id: string; name: string } | undefined;
  if (opts.moveFilesToCategoryId) {
    if (opts.moveFilesToCategoryId === id) {
      throw new ServiceError(400, 'VALIDATION', 'Destination category must differ from the category being deleted.');
    }
    targetCat = db
      .prepare(
        'SELECT id, name FROM study_material_categories WHERE id = ? AND owner_type = ? AND owner_id = ? AND deleted_at IS NULL'
      )
      .get(opts.moveFilesToCategoryId, ownerType, ownerId) as { id: string; name: string } | undefined;
    if (!targetCat) {
      throw new ServiceError(404, 'NOT_FOUND', 'Destination material category not found.');
    }
  }

  const batchId = newId();
  const ts = nowIso();
  const batchItems: Array<{ entityType: string; id: string; title: string }> = [
    { entityType: 'study_material_category', id, title: catName },
  ];

  db.exec('BEGIN;');
  try {
    const folders = db
      .prepare(
        `SELECT id, name, parent_id, category FROM managed_folders
         WHERE owner_type = ? AND owner_id = ? AND (material_category_id = ? OR LOWER(category) = LOWER(?)) AND deleted_at IS NULL`
      )
      .all(ownerType, ownerId, id, catName) as Array<{
      id: string;
      name: string;
      parent_id: string | null;
      category: string;
    }>;

    const files = db
      .prepare(
        `SELECT id, display_name, folder_id, category FROM managed_files
         WHERE owner_type = ? AND owner_id = ? AND (material_category_id = ? OR LOWER(category) = LOWER(?)) AND deleted_at IS NULL`
      )
      .all(ownerType, ownerId, id, catName) as Array<{
      id: string;
      display_name: string;
      folder_id: string | null;
      category: string;
    }>;

    if (targetCat) {
      for (const fo of folders) {
        const safeName = generateKeepBothName(fo.name, 'folder', (cand) =>
          Boolean(
            db
              .prepare(
                `SELECT id FROM managed_folders
                 WHERE owner_type = ? AND owner_id = ? AND category = ? AND COALESCE(parent_id, '') = ? AND LOWER(name) = LOWER(?) AND deleted_at IS NULL`
              )
              .get(ownerType, ownerId, targetCat.name, fo.parent_id || '', cand)
          )
        );
        db.prepare(
          'UPDATE managed_folders SET category = ?, material_category_id = ?, name = ?, updated_at = ? WHERE id = ?'
        ).run(targetCat.name, targetCat.id, safeName, ts, fo.id);
      }
      for (const fi of files) {
        const safeName = generateKeepBothName(fi.display_name, 'file', (cand) =>
          Boolean(
            db
              .prepare(
                `SELECT id FROM managed_files
                 WHERE owner_type = ? AND owner_id = ? AND category = ? AND COALESCE(folder_id, '') = ? AND LOWER(display_name) = LOWER(?) AND deleted_at IS NULL`
              )
              .get(ownerType, ownerId, targetCat.name, fi.folder_id || '', cand)
          )
        );
        db.prepare(
          'UPDATE managed_files SET category = ?, material_category_id = ?, display_name = ?, updated_at = ? WHERE id = ?'
        ).run(targetCat.name, targetCat.id, safeName, ts, fi.id);
      }
    } else {
      for (const fo of folders) {
        const origPath = buildManagedFolderPath(db, fo.parent_id, fo.category);
        db.prepare(
          `UPDATE managed_folders
           SET deleted_at = ?, delete_batch_id = ?, original_parent_id = COALESCE(original_parent_id, ?), original_path = COALESCE(original_path, ?), updated_at = ?
           WHERE id = ?`
        ).run(ts, batchId, fo.parent_id, origPath, ts, fo.id);
        batchItems.push({ entityType: 'managed_folder', id: fo.id, title: fo.name });
      }
      for (const fi of files) {
        const origPath = buildManagedFolderPath(db, fi.folder_id, fi.category);
        db.prepare(
          `UPDATE managed_files
           SET deleted_at = ?, delete_batch_id = ?, original_folder_id = COALESCE(original_folder_id, ?), original_path = COALESCE(original_path, ?), updated_at = ?
           WHERE id = ?`
        ).run(ts, batchId, fi.folder_id, origPath, ts, fi.id);
        batchItems.push({ entityType: 'file', id: fi.id, title: fi.display_name });
      }
    }

    db.prepare(
      'UPDATE study_material_categories SET deleted_at = ?, delete_batch_id = ?, updated_at = ? WHERE id = ?'
    ).run(ts, batchId, ts, id);

    const summary = `Moved material category "${catName}" to Recycle Bin`;
    db.prepare(
      `INSERT INTO deletion_batches (id, module, summary, items_json, created_at, undone_at)
       VALUES (?, 'Study Hub', ?, ?, ?, NULL)`
    ).run(batchId, summary, JSON.stringify(batchItems), ts);
    logChange('Study Hub', 'delete', 'study_material_category', id, summary, { batchId }, null, true, batchId);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  return { deleted: true, batchId, movedToCategoryName: targetCat?.name || null };
}

// --- EXPLICIT RESTORE DEFAULTS (NEVER RUN AUTOMATICALLY ON RESTART) ---

const DEFAULT_SECTION_SPECS: Array<{
  seedKey: string;
  id: string;
  internalKey: 'semester' | 'gate' | 'others';
  templateType: StudySectionTemplate;
  name: string;
  description: string;
  icon: string;
  sortOrder: number;
}> = [
  {
    seedKey: 'study-section-semester',
    id: 'sec-semester',
    internalKey: 'semester',
    templateType: 'semester',
    name: 'Semester',
    description: 'Semesters & terms · Directly clickable subjects · Unit progress sliders · Editable material categories',
    icon: 'graduation-cap',
    sortOrder: 10,
  },
  {
    seedKey: 'study-section-gate',
    id: 'sec-gate',
    internalKey: 'gate',
    templateType: 'exam',
    name: 'GATE',
    description: 'Subject hubs · Editable syllabus topics · Notes, PYQs, Question Bank, Books, Formulae, My Notes',
    icon: 'layers',
    sortOrder: 20,
  },
  {
    seedKey: 'study-section-others',
    id: 'sec-others',
    internalKey: 'others',
    templateType: 'learning',
    name: 'Others',
    description: 'Courses, Skills, and Books · Shared records with Other Skills and Personal Learning',
    icon: 'book-open',
    sortOrder: 30,
  },
];

export function previewRestoreStudyDefaults(db: DatabaseSync): StudyRestoreDefaultsPreview {
  const sectionsToCreate: StudyRestoreDefaultsPreview['sectionsToCreate'] = [];
  const sectionsToRestore: StudyRestoreDefaultsPreview['sectionsToRestore'] = [];
  const groupsToCreate: StudyRestoreDefaultsPreview['groupsToCreate'] = [];
  const groupsToRestore: StudyRestoreDefaultsPreview['groupsToRestore'] = [];
  const skippedConflicts: StudyRestoreDefaultsPreview['skippedConflicts'] = [];

  for (const spec of DEFAULT_SECTION_SPECS) {
    const byId = db.prepare('SELECT id, name, deleted_at FROM study_sections WHERE id = ?').get(spec.id) as
      | { id: string; name: string; deleted_at: string | null }
      | undefined;
    if (byId) {
      if (byId.deleted_at) {
        const dup = db
          .prepare('SELECT id, name FROM study_sections WHERE LOWER(name) = LOWER(?) AND deleted_at IS NULL AND id != ?')
          .get(byId.name, byId.id) as { id: string; name: string } | undefined;
        if (dup) {
          skippedConflicts.push({
            kind: 'section',
            name: byId.name,
            reason: `Active section "${dup.name}" already uses that name.`,
          });
        } else {
          sectionsToRestore.push({ id: byId.id, name: byId.name });
        }
      }
      continue;
    }
    const dup = db
      .prepare('SELECT id, name FROM study_sections WHERE LOWER(name) = LOWER(?) AND deleted_at IS NULL')
      .get(spec.name) as { id: string; name: string } | undefined;
    if (dup) {
      skippedConflicts.push({
        kind: 'section',
        name: spec.name,
        reason: `Active section "${dup.name}" already uses that name.`,
      });
    } else {
      sectionsToCreate.push({ seedKey: spec.seedKey, name: spec.name, templateType: spec.templateType });
    }
  }

  for (let sem = 1; sem <= 8; sem += 1) {
    const gid = `sem-group-${sem}`;
    const gName = `Semester ${sem}`;
    const byId = db.prepare('SELECT id, name, deleted_at FROM study_groups WHERE id = ?').get(gid) as
      | { id: string; name: string; deleted_at: string | null }
      | undefined;
    if (byId) {
      if (byId.deleted_at) {
        const dup = db
          .prepare(
            "SELECT id, name FROM study_groups WHERE section_id = 'sec-semester' AND LOWER(name) = LOWER(?) AND deleted_at IS NULL AND id != ?"
          )
          .get(byId.name, gid) as { id: string; name: string } | undefined;
        if (dup) {
          skippedConflicts.push({
            kind: 'group',
            name: byId.name,
            reason: `Active group "${dup.name}" already uses that name.`,
          });
        } else {
          groupsToRestore.push({ id: byId.id, name: byId.name });
        }
      }
      continue;
    }
    const dup = db
      .prepare(
        "SELECT id, name FROM study_groups WHERE section_id = 'sec-semester' AND LOWER(name) = LOWER(?) AND deleted_at IS NULL"
      )
      .get(gName) as { id: string; name: string } | undefined;
    if (!dup) {
      groupsToCreate.push({ seedKey: `study-group-semester-${sem}`, name: gName, sectionName: 'Semester' });
    }
  }

  return {
    sectionsToCreate,
    sectionsToRestore,
    groupsToCreate,
    groupsToRestore,
    skippedConflicts,
  };
}

export function applyRestoreStudyDefaults(
  db: DatabaseSync,
  logChange?: BatchLogFn
): { restoredSections: number; createdSections: number; restoredGroups: number; createdGroups: number } {
  const ts = nowIso();
  let restoredSections = 0;
  let createdSections = 0;
  let restoredGroups = 0;
  let createdGroups = 0;

  db.exec('BEGIN;');
  try {
    for (const spec of DEFAULT_SECTION_SPECS) {
      const byId = db.prepare('SELECT id, name, deleted_at FROM study_sections WHERE id = ?').get(spec.id) as
        | { id: string; name: string; deleted_at: string | null }
        | undefined;
      if (byId) {
        if (byId.deleted_at) {
          const dup = db
            .prepare(
              'SELECT id FROM study_sections WHERE LOWER(name) = LOWER(?) AND deleted_at IS NULL AND id != ?'
            )
            .get(byId.name, byId.id);
          if (!dup) {
            db.prepare(
              'UPDATE study_sections SET deleted_at = NULL, delete_batch_id = NULL, archived = 0, updated_at = ? WHERE id = ?'
            ).run(ts, byId.id);
            restoredSections += 1;
          }
        }
        continue;
      }
      const dup = db
        .prepare('SELECT id FROM study_sections WHERE LOWER(name) = LOWER(?) AND deleted_at IS NULL')
        .get(spec.name);
      if (!dup) {
        db.prepare(
          `INSERT INTO study_sections (
            id, internal_key, template_type, name, description, icon, accent_color,
            sort_order, archived, is_default, created_at, updated_at, deleted_at, delete_batch_id
          ) VALUES (?, ?, ?, ?, ?, ?, '', ?, 0, 1, ?, ?, NULL, NULL)`
        ).run(spec.id, spec.internalKey, spec.templateType, spec.name, spec.description, spec.icon, spec.sortOrder, ts, ts);
        createdSections += 1;
      }
    }

    for (let sem = 1; sem <= 8; sem += 1) {
      const gid = `sem-group-${sem}`;
      const gName = `Semester ${sem}`;
      const byId = db.prepare('SELECT id, name, deleted_at FROM study_groups WHERE id = ?').get(gid) as
        | { id: string; name: string; deleted_at: string | null }
        | undefined;
      if (byId) {
        if (byId.deleted_at) {
          const dup = db
            .prepare(
              "SELECT id FROM study_groups WHERE section_id = 'sec-semester' AND LOWER(name) = LOWER(?) AND deleted_at IS NULL AND id != ?"
            )
            .get(byId.name, gid);
          if (!dup) {
            db.prepare(
              'UPDATE study_groups SET deleted_at = NULL, delete_batch_id = NULL, archived = 0, updated_at = ? WHERE id = ?'
            ).run(ts, gid);
            restoredGroups += 1;
          }
        }
        continue;
      }
      const dup = db
        .prepare(
          "SELECT id FROM study_groups WHERE section_id = 'sec-semester' AND LOWER(name) = LOWER(?) AND deleted_at IS NULL"
        )
        .get(gName);
      if (!dup) {
        db.prepare(
          `INSERT INTO study_groups (
            id, section_id, group_key, semester_number, name, description,
            sort_order, archived, is_default, created_at, updated_at, deleted_at, delete_batch_id
          ) VALUES (?, 'sec-semester', ?, ?, ?, '', ?, 0, 1, ?, ?, NULL, NULL)`
        ).run(gid, `semester-${sem}`, sem, gName, sem * 10, ts, ts);
        createdGroups += 1;
      }
    }

    if (logChange && restoredSections + createdSections + restoredGroups + createdGroups > 0) {
      logChange(
        'Study Hub',
        'restore',
        'study_section',
        'defaults',
        `Restored Study Hub defaults (${restoredSections + createdSections} sections, ${restoredGroups + createdGroups} groups)`,
        null,
        { restoredSections, createdSections, restoredGroups, createdGroups },
        false
      );
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  return { restoredSections, createdSections, restoredGroups, createdGroups };
}
