import type {
  AppPreferences,
  KeyboardShortcutCategory,
  KeyboardShortcutDefinition,
  KeyboardShortcutOverride,
  ShortcutId,
} from './types';

export const DEFAULT_KEYBOARD_SHORTCUTS: KeyboardShortcutDefinition[] = [
  // Global
  {
    id: 'global.search',
    label: 'Universal Search & Command Palette',
    description: 'Open Command Palette & quick global search (supports > commands and operators)',
    category: 'global',
    defaultCombo: 'Ctrl+K',
  },
  {
    id: 'global.advancedSearch',
    label: 'Full-Screen Advanced Search',
    description: 'Open the full-screen Advanced Search workspace with visual filter builder & saved presets',
    category: 'global',
    defaultCombo: 'Ctrl+Shift+F',
  },
  {
    id: 'global.quickCreate',
    label: 'Quick Create',
    description: 'Open the Quick Create palette from anywhere in the app',
    category: 'global',
    defaultCombo: 'Ctrl+Shift+Space',
  },
  {
    id: 'global.clipboard',
    label: 'Global Clipboard',
    description: 'Open the Global Clipboard manager',
    category: 'global',
    defaultCombo: 'Ctrl+Shift+V',
  },
  {
    id: 'global.lockApp',
    label: 'Lock Application',
    description: 'Lock Procurator immediately when App Lock is enabled',
    category: 'global',
    defaultCombo: 'Ctrl+Alt+L',
  },
  {
    id: 'global.undo',
    label: 'Undo Last Operation',
    description: 'Undo the most recent reversible file or workspace operation',
    category: 'global',
    defaultCombo: 'Ctrl+Z',
  },
  {
    id: 'global.redo',
    label: 'Redo Undone Operation',
    description: 'Redo the most recently undone reversible operation',
    category: 'global',
    defaultCombo: 'Ctrl+Y',
  },

  // Navigation
  {
    id: 'nav.back',
    label: 'Navigate Back',
    description: 'Navigate backward in workspace & folder history',
    category: 'navigation',
    defaultCombo: 'Alt+ArrowLeft',
  },
  {
    id: 'nav.forward',
    label: 'Navigate Forward',
    description: 'Navigate forward in workspace & folder history',
    category: 'navigation',
    defaultCombo: 'Alt+ArrowRight',
  },
  {
    id: 'nav.up',
    label: 'Go Up One Level',
    description: 'Move up one structural level or parent folder',
    category: 'navigation',
    defaultCombo: 'Alt+ArrowUp',
  },

  // File Explorer & Lists
  {
    id: 'explorer.selectAll',
    label: 'Select All Items',
    description: 'Select all visible files, folders, or list rows in the active view',
    category: 'explorer',
    defaultCombo: 'Ctrl+A',
  },
  {
    id: 'explorer.cut',
    label: 'Cut Selection',
    description: 'Cut selected files/folders to the Universal File Clipboard',
    category: 'explorer',
    defaultCombo: 'Ctrl+X',
  },
  {
    id: 'explorer.copy',
    label: 'Copy Selection',
    description: 'Copy selected files/folders to the Universal File Clipboard',
    category: 'explorer',
    defaultCombo: 'Ctrl+C',
  },
  {
    id: 'explorer.paste',
    label: 'Paste Items',
    description: 'Paste cut or copied files/folders into the current folder',
    category: 'explorer',
    defaultCombo: 'Ctrl+V',
  },
  {
    id: 'explorer.rename',
    label: 'Rename Item',
    description: 'Rename the currently selected file or folder',
    category: 'explorer',
    defaultCombo: 'F2',
  },
  {
    id: 'explorer.newFolder',
    label: 'New Folder',
    description: 'Create a new folder in the active File Explorer location',
    category: 'explorer',
    defaultCombo: 'Ctrl+Shift+N',
  },
  {
    id: 'explorer.delete',
    label: 'Move to Recycle Bin',
    description: 'Move selected files, folders, or records to Recycle Bin (with confirmation)',
    category: 'explorer',
    defaultCombo: 'Delete',
  },
  {
    id: 'explorer.permanentDelete',
    label: 'Permanently Delete',
    description: 'Permanently delete selected files/folders immediately (with confirmation)',
    category: 'explorer',
    defaultCombo: 'Shift+Delete',
  },
  {
    id: 'explorer.refresh',
    label: 'Refresh View',
    description: 'Reload files and folders in the active File Explorer view',
    category: 'explorer',
    defaultCombo: 'F5',
  },

  // Editing & Dialogs
  {
    id: 'editing.save',
    label: 'Save Active Draft',
    description: 'Save the currently focused note or form draft immediately',
    category: 'editing',
    defaultCombo: 'Ctrl+S',
  },
  {
    id: 'editing.escape',
    label: 'Cancel / Clear Selection',
    description: 'Close active menu/modal or clear active multi-item selection',
    category: 'editing',
    defaultCombo: 'Escape',
  },
  {
    id: 'notes.fullscreen',
    label: 'Toggle Full-Screen Notes',
    description: 'Enter or exit full-screen editing mode inside General Notes and Safe Notes',
    category: 'editing',
    defaultCombo: 'Ctrl+Alt+F',
  },
];

export interface ResolvedShortcut extends KeyboardShortcutDefinition {
  combo: string;
  enabled: boolean;
  isModified: boolean;
}

export const SHORTCUT_CATEGORY_LABELS: Record<KeyboardShortcutCategory, string> = {
  global: 'Global Workspace',
  navigation: 'Navigation History',
  explorer: 'File Explorer & Multi-Select',
  editing: 'Editing & Dialogs',
};

const MODIFIER_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'OS', 'CapsLock', 'NumLock', 'ScrollLock']);

export function normalizeKeyboardEventCombo(e: {
  key: string;
  code?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
}): string | null {
  if (!e.key || MODIFIER_KEYS.has(e.key)) return null;

  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('Ctrl');
  if (e.shiftKey) parts.push('Shift');
  if (e.altKey) parts.push('Alt');

  let mainKey = e.key;
  if (e.code === 'Space' || mainKey === ' ') {
    mainKey = 'Space';
  } else if (mainKey.length === 1) {
    mainKey = mainKey.toUpperCase();
  } else if (mainKey === 'Esc') {
    mainKey = 'Escape';
  } else if (mainKey === 'Del') {
    mainKey = 'Delete';
  }
  parts.push(mainKey);
  return parts.join('+');
}

export function normalizeComboString(raw: string): string {
  const tokens = raw
    .split('+')
    .map((t) => t.trim())
    .filter(Boolean);
  let ctrl = false;
  let shift = false;
  let alt = false;
  let main = '';

  for (const tok of tokens) {
    const low = tok.toLowerCase();
    if (low === 'ctrl' || low === 'control' || low === 'cmd' || low === 'meta') ctrl = true;
    else if (low === 'shift') shift = true;
    else if (low === 'alt' || low === 'option') alt = true;
    else if (low === 'left' || low === 'arrowleft') main = 'ArrowLeft';
    else if (low === 'right' || low === 'arrowright') main = 'ArrowRight';
    else if (low === 'up' || low === 'arrowup') main = 'ArrowUp';
    else if (low === 'down' || low === 'arrowdown') main = 'ArrowDown';
    else if (low === 'esc' || low === 'escape') main = 'Escape';
    else if (low === 'del' || low === 'delete') main = 'Delete';
    else if (low === 'space' || low === 'spacebar') main = 'Space';
    else if (tok.length === 1) main = tok.toUpperCase();
    else main = tok;
  }

  if (!main) return '';
  const parts: string[] = [];
  if (ctrl) parts.push('Ctrl');
  if (shift) parts.push('Shift');
  if (alt) parts.push('Alt');
  parts.push(main);
  return parts.join('+');
}

export function formatShortcutDisplay(combo: string): string {
  if (!combo) return 'Disabled';
  return combo
    .split('+')
    .map((part) => {
      if (part === 'ArrowLeft') return 'Left';
      if (part === 'ArrowRight') return 'Right';
      if (part === 'ArrowUp') return 'Up';
      if (part === 'ArrowDown') return 'Down';
      if (part === 'Escape') return 'Esc';
      return part;
    })
    .join(' + ');
}

const ALLOWED_BARE_SHORTCUT_KEYS = new Set([
  'Escape',
  'Delete',
  'Backspace',
  'Insert',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'F1',
  'F2',
  'F3',
  'F4',
  'F5',
  'F6',
  'F7',
  'F8',
  'F9',
  'F10',
  'F11',
  'F12',
]);

/**
 * Returns true if the keyboard event represents an unmodified typing key (Space or single printable character).
 * Unmodified typing keys MUST NEVER be hijacked when focus is inside any text input, heading, or editable control.
 */
export function isUnmodifiedTypingKey(e: {
  key?: string;
  code?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
}): boolean {
  if (e.ctrlKey || e.metaKey || e.altKey) return false;
  if (e.code === 'Space' || e.key === ' ') return true;
  if (typeof e.key === 'string' && e.key.length === 1) return true;
  return false;
}

/**
 * Validates that a shortcut combination cannot hijack normal text typing (e.g. bare Space, Shift+Space, or bare letters).
 * Requires Ctrl/Alt for printable keys and Space; allows bare Function/Delete/Escape/Navigation keys.
 */
export function isSafeShortcutCombo(combo: string): boolean {
  const norm = normalizeComboString(combo);
  if (!norm) return false;
  const parts = norm.split('+');
  const main = parts[parts.length - 1];
  const hasCtrlOrAlt = parts.includes('Ctrl') || parts.includes('Alt');
  if (hasCtrlOrAlt) return true;
  // Bare or Shift-only shortcuts are ONLY safe for non-typing keys (Delete, Shift+Delete, Escape, F1-F12, etc.)
  if (main === 'Space' || main.length === 1) return false;
  return ALLOWED_BARE_SHORTCUT_KEYS.has(main);
}

export function resolveShortcuts(
  prefs?: Pick<AppPreferences, 'keyboardShortcutsEnabled' | 'keyboardShortcuts'> | null
): ResolvedShortcut[] {
  const overrides: Record<string, KeyboardShortcutOverride> = prefs?.keyboardShortcuts || {};
  return DEFAULT_KEYBOARD_SHORTCUTS.map((def) => {
    const ov = overrides[def.id];
    const candidate = ov?.combo !== undefined ? normalizeComboString(ov.combo) : '';
    const combo = candidate && isSafeShortcutCombo(candidate) ? candidate : def.defaultCombo;
    const enabled = ov?.enabled !== undefined ? Boolean(ov.enabled) : true;
    return {
      ...def,
      combo,
      enabled,
      isModified: combo !== def.defaultCombo || !enabled,
    };
  });
}

export function getShortcutCombo(
  id: ShortcutId,
  prefs?: Pick<AppPreferences, 'keyboardShortcutsEnabled' | 'keyboardShortcuts'> | null
): string | null {
  if (prefs?.keyboardShortcutsEnabled === false) return null;
  const resolved = resolveShortcuts(prefs).find((s) => s.id === id);
  if (!resolved || !resolved.enabled) return null;
  return resolved.combo;
}

export function matchesShortcut(
  e: KeyboardEvent,
  id: ShortcutId,
  prefs?: Pick<AppPreferences, 'keyboardShortcutsEnabled' | 'keyboardShortcuts'> | null
): boolean {
  if (prefs?.keyboardShortcutsEnabled === false) return false;
  if (e.isComposing) return false;
  const targetCombo = getShortcutCombo(id, prefs);
  if (!targetCombo || !isSafeShortcutCombo(targetCombo)) return false;
  if (isUnmodifiedTypingKey(e) && isTextEditingElement(e.target, e)) return false;
  const eventCombo = normalizeKeyboardEventCombo(e);
  if (!eventCombo) return false;
  return eventCombo.toLowerCase() === targetCombo.toLowerCase();
}

const NON_TEXT_INPUT_TYPES = new Set([
  'checkbox',
  'radio',
  'button',
  'submit',
  'reset',
  'image',
  'range',
  'color',
  'file',
]);

function checkSingleElementEditable(node: unknown): boolean {
  if (!node || typeof node !== 'object') return false;
  // Handle Text nodes inside contentEditable elements (nodeType === 3)
  let el: Element | null = null;
  if ('nodeType' in node) {
    const n = node as Node;
    if (n.nodeType === 3) {
      el = n.parentElement;
    } else if (n.nodeType === 1) {
      el = n as Element;
    }
  }
  if (!el) return false;

  const tag = (el.tagName || '').toUpperCase();
  if (tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'OPTION') {
    return true;
  }
  if (tag === 'INPUT') {
    const inputType = ((el as HTMLInputElement).type || 'text').toLowerCase();
    return !NON_TEXT_INPUT_TYPES.has(inputType);
  }

  const htmlEl = el as HTMLElement;
  if (htmlEl.isContentEditable) return true;

  const ceAttr = typeof el.getAttribute === 'function' ? el.getAttribute('contenteditable') : null;
  if (ceAttr !== null && ceAttr.toLowerCase() !== 'false') return true;

  const role = typeof el.getAttribute === 'function' ? (el.getAttribute('role') || '').toLowerCase() : '';
  if (role === 'textbox' || role === 'searchbox' || role === 'combobox') return true;

  if (typeof el.closest === 'function') {
    if (
      el.closest(
        'input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="range"]):not([type="color"]):not([type="file"]), textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="searchbox"], [role="combobox"], .ProseMirror, .ql-editor, .CodeMirror'
      )
    ) {
      return true;
    }
  }
  return false;
}

export function isTextEditingElement(
  el: EventTarget | Element | Node | null | undefined,
  event?: { composedPath?: () => EventTarget[] } | null
): boolean {
  if (checkSingleElementEditable(el)) return true;
  if (event && typeof event.composedPath === 'function') {
    try {
      for (const node of event.composedPath()) {
        if (checkSingleElementEditable(node)) return true;
      }
    } catch {
      // ignore composedPath errors in synthetic test environments
    }
  }
  return false;
}

export function detectShortcutConflicts(items: ResolvedShortcut[]): Map<string, ShortcutId[]> {
  const byCombo = new Map<string, ShortcutId[]>();
  for (const item of items) {
    if (!item.enabled || !item.combo) continue;
    const key = item.combo.toLowerCase();
    const list = byCombo.get(key) || [];
    list.push(item.id);
    byCombo.set(key, list);
  }
  const conflicts = new Map<string, ShortcutId[]>();
  for (const [key, ids] of byCombo.entries()) {
    if (ids.length > 1) {
      conflicts.set(key, ids);
    }
  }
  return conflicts;
}
