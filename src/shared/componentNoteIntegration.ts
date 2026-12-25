import { isSafeHttpUrl } from './domainLogic';

export const PROCURATOR_NOTE_DRAG_MIME = 'application/x-procurator-note-links';
export const PROCURATOR_NOTE_CLIPBOARD_ATTR = 'data-pr-source-note-id';

export interface NoteDragTransferPayload {
  version: 1;
  kind: 'procurator-note-links';
  noteIds: string[];
  notes: Array<{
    id: string;
    title: string;
    folderName?: string | null;
  }>;
}

export interface InternalNoteClipboardRef {
  noteId: string;
  title?: string;
}

const VALID_ENTITY_ID_RE = /^[A-Za-z0-9._-]{2,128}$/;

export function isValidInternalEntityId(value: unknown): value is string {
  return typeof value === 'string' && VALID_ENTITY_ID_RE.test(value.trim());
}

export function serializeNoteDragPayload(
  notes: Array<{ id: string; title: string; folderName?: string | null }>
): string {
  const uniqueMap = new Map<string, { id: string; title: string; folderName?: string | null }>();
  for (const n of notes) {
    if (!isValidInternalEntityId(n.id)) continue;
    const id = n.id.trim();
    if (!uniqueMap.has(id)) {
      uniqueMap.set(id, {
        id,
        title: String(n.title || 'Untitled Note').slice(0, 200),
        folderName: n.folderName ? String(n.folderName).slice(0, 120) : null,
      });
    }
  }
  const cleanNotes = Array.from(uniqueMap.values());
  const payload: NoteDragTransferPayload = {
    version: 1,
    kind: 'procurator-note-links',
    noteIds: cleanNotes.map((n) => n.id),
    notes: cleanNotes,
  };
  return JSON.stringify(payload);
}

export function parseNoteDragPayload(raw: string | null | undefined): NoteDragTransferPayload | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.version !== 1 || parsed.kind !== 'procurator-note-links') return null;
    if (!Array.isArray(parsed.noteIds)) return null;

    const noteIds: string[] = [];
    const seen = new Set<string>();
    for (const rawId of parsed.noteIds) {
      if (!isValidInternalEntityId(rawId)) continue;
      const cleanId = rawId.trim();
      if (!seen.has(cleanId)) {
        seen.add(cleanId);
        noteIds.push(cleanId);
      }
    }
    if (noteIds.length === 0) return null;

    const rawNotes = Array.isArray(parsed.notes) ? parsed.notes : [];
    const noteMetaById = new Map<string, { id: string; title: string; folderName?: string | null }>();
    for (const item of rawNotes) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      if (!isValidInternalEntityId(obj.id)) continue;
      const cleanId = obj.id.trim();
      noteMetaById.set(cleanId, {
        id: cleanId,
        title: typeof obj.title === 'string' && obj.title.trim() ? obj.title.trim().slice(0, 200) : 'Untitled Note',
        folderName: typeof obj.folderName === 'string' ? obj.folderName.slice(0, 120) : null,
      });
    }

    const notes = noteIds.map(
      (id) => noteMetaById.get(id) || { id, title: 'Note', folderName: null }
    );

    return {
      version: 1,
      kind: 'procurator-note-links',
      noteIds,
      notes,
    };
  } catch {
    return null;
  }
}

/**
 * Checks whether a DragEvent carries an internal Procurator note payload (and NOT external OS files).
 */
export function hasInternalNoteDragPayload(dt: DataTransfer | null | undefined): boolean {
  if (!dt) return false;
  const types = Array.from(dt.types || []);
  if (types.includes(PROCURATOR_NOTE_DRAG_MIME)) return true;
  if (types.includes('application/procurator-transfer-tray')) return true;
  return false;
}

/**
 * Extracts validated internal note IDs from a DataTransfer drop event.
 * Returns null if the drop is an external file drop or invalid payload.
 */
export function extractDroppedNoteIds(dt: DataTransfer | null | undefined): {
  noteIds: string[];
  titles: Record<string, string>;
} | null {
  if (!dt) return null;

  // 1. Primary dedicated note drag MIME payload
  const rawNotePayload = dt.getData(PROCURATOR_NOTE_DRAG_MIME);
  if (rawNotePayload) {
    const parsed = parseNoteDragPayload(rawNotePayload);
    if (!parsed) return null;
    const titles: Record<string, string> = {};
    for (const n of parsed.notes) {
      titles[n.id] = n.title;
    }
    return { noteIds: parsed.noteIds, titles };
  }

  // 2. Fallback: Transfer Tray items where kind === 'note'
  const rawTrayPayload = dt.getData('application/procurator-transfer-tray');
  if (rawTrayPayload) {
    try {
      const items = JSON.parse(rawTrayPayload) as Array<{ id?: unknown; kind?: unknown; name?: unknown }>;
      if (!Array.isArray(items)) return null;
      const noteIds: string[] = [];
      const titles: Record<string, string> = {};
      const seen = new Set<string>();
      for (const item of items) {
        if (item?.kind !== 'note' || !isValidInternalEntityId(item.id)) continue;
        const cleanId = item.id.trim();
        if (!seen.has(cleanId)) {
          seen.add(cleanId);
          noteIds.push(cleanId);
          titles[cleanId] = typeof item.name === 'string' && item.name.trim() ? item.name.trim() : 'Note';
        }
      }
      return noteIds.length > 0 ? { noteIds, titles } : null;
    } catch {
      return null;
    }
  }

  return null;
}

/**
 * Detects whether pasted HTML or plain text carries an explicit internal Procurator note reference
 * (e.g. copied from an existing Procurator note via Copy Note Link / Copy Note Reference).
 */
export function extractInternalNoteClipboardRef(
  html: string | null | undefined,
  plainText: string | null | undefined
): InternalNoteClipboardRef | null {
  if (html && typeof html === 'string') {
    const idMatch = html.match(/data-pr-source-note-id=["']([A-Za-z0-9._-]{2,128})["']/i);
    if (idMatch && isValidInternalEntityId(idMatch[1])) {
      const titleMatch = html.match(/data-pr-source-note-title=["']([^"']{1,200})["']/i);
      return {
        noteId: idMatch[1].trim(),
        title: titleMatch ? titleMatch[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&').trim() : undefined,
      };
    }
  }
  if (plainText && typeof plainText === 'string') {
    const trimmed = plainText.trim();
    const uriMatch = trimmed.match(/^procurator:\/\/note\/([A-Za-z0-9._-]{2,128})$/i);
    if (uriMatch && isValidInternalEntityId(uriMatch[1])) {
      return { noteId: uriMatch[1].trim() };
    }
  }
  return null;
}

/**
 * Suggests a concise, editable note title from pasted HTML headings, meaningful plain text,
 * or falls back cleanly to "<Component Name> Notes".
 */
export function suggestComponentNoteTitle(
  componentName: string,
  html?: string | null,
  plainText?: string | null
): string {
  const cleanComp = (componentName || 'Component').trim() || 'Component';

  // 1. Check for H1-H3 heading in pasted HTML
  if (html && typeof html === 'string') {
    const headingMatch = html.match(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/i);
    if (headingMatch) {
      const stripped = headingMatch[1]
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/\s+/g, ' ')
        .trim();
      if (stripped.length >= 2 && stripped.length <= 120) {
        return stripped.slice(0, 96);
      }
    }
  }

  // 2. Check for Markdown heading or short meaningful first line in plain text
  if (plainText && typeof plainText === 'string') {
    const lines = plainText
      .split(/\r?\n/)
      .map((l) => l.replace(/^#+\s*/, '').replace(/^[-*•]\s*/, '').trim())
      .filter((l) => l.length >= 2 && !isSafeHttpUrl(l));

    if (lines.length > 0) {
      const first = lines[0].replace(/\s+/g, ' ').trim();
      if (first.length >= 2 && first.length <= 96) {
        return first;
      }
      if (first.length > 96) {
        const sentence = first.split(/[.!?](?:\s|$)/)[0]?.trim() || first;
        if (sentence.length >= 3 && sentence.length <= 96) {
          return sentence;
        }
        return `${first.slice(0, 84).trim()}…`;
      }
    }
  }

  return `${cleanComp} Notes`;
}
