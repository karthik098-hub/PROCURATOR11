/**
 * Centralized LIFO dialog stack and pure keyboard confirmation evaluator.
 * Guarantees only the topmost dialog handles Enter/Escape, respects IME composition,
 * key-repeat, multiline editors, and safe Cancel defaults for destructive actions.
 */

const activeDialogStack: string[] = [];

export function pushDialogLayer(id: string): void {
  const idx = activeDialogStack.indexOf(id);
  if (idx !== -1) activeDialogStack.splice(idx, 1);
  activeDialogStack.push(id);
}

export function popDialogLayer(id: string): void {
  const idx = activeDialogStack.indexOf(id);
  if (idx !== -1) activeDialogStack.splice(idx, 1);
}

export function isTopDialogLayer(id: string): boolean {
  return activeDialogStack.length > 0 && activeDialogStack[activeDialogStack.length - 1] === id;
}

export function getActiveDialogStack(): readonly string[] {
  return [...activeDialogStack];
}

export function clearDialogStack(): void {
  activeDialogStack.length = 0;
}

export interface KeyEventLike {
  key: string;
  defaultPrevented?: boolean;
  isComposing?: boolean;
  repeat?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  targetTagName?: string;
  targetType?: string;
  targetIsContentEditable?: boolean;
  targetInNoEnterSubmit?: boolean;
  targetIsNativeInteractive?: boolean;
}

export interface DialogKeyPolicy {
  isTopLayer: boolean;
  busy?: boolean;
  disableEscape?: boolean;
  enterConfirms?: boolean;
  allowCtrlEnterSubmit?: boolean;
}

export type DialogKeyDecision = 'ignore' | 'escape' | 'confirm' | 'native';

const NATIVE_INTERACTIVE_TAGS = new Set(['BUTTON', 'A', 'SUMMARY', 'OPTION']);
const MULTILINE_OR_NATIVE_ENTER_TAGS = new Set(['TEXTAREA', 'SELECT']);

export function extractKeyEventTargetInfo(target: EventTarget | null): Pick<
  KeyEventLike,
  'targetTagName' | 'targetType' | 'targetIsContentEditable' | 'targetInNoEnterSubmit' | 'targetIsNativeInteractive'
> {
  if (!target || typeof (target as HTMLElement).tagName !== 'string') {
    return {};
  }
  const el = target as HTMLElement;
  const tagName = el.tagName.toUpperCase();
  const inputType = tagName === 'INPUT' ? ((el as HTMLInputElement).type || '').toLowerCase() : undefined;
  const isContentEditable =
    Boolean(el.isContentEditable) ||
    Boolean(typeof el.closest === 'function' && el.closest('[contenteditable="true"], [contenteditable=""]'));
  const inNoEnterSubmit = Boolean(
    typeof el.closest === 'function' &&
      el.closest('.pr-no-enter-submit, [data-no-enter-submit="true"], [role="combobox"], [role="listbox"]')
  );
  const role = typeof el.getAttribute === 'function' ? el.getAttribute('role') : null;
  const isNativeInteractive =
    NATIVE_INTERACTIVE_TAGS.has(tagName) ||
    role === 'button' ||
    role === 'link' ||
    role === 'menuitem' ||
    (tagName === 'INPUT' && (inputType === 'button' || inputType === 'submit' || inputType === 'reset'));

  return {
    targetTagName: tagName,
    targetType: inputType,
    targetIsContentEditable: isContentEditable,
    targetInNoEnterSubmit: inNoEnterSubmit,
    targetIsNativeInteractive: isNativeInteractive,
  };
}

/**
 * Pure deterministic keyboard policy evaluator for modals and confirmation dialogs.
 */
export function evaluateDialogKeyEvent(ev: KeyEventLike, policy: DialogKeyPolicy): DialogKeyDecision {
  if (!policy.isTopLayer) return 'ignore';
  if (ev.defaultPrevented || ev.isComposing || ev.repeat) return 'ignore';

  if (ev.key === 'Escape') {
    if (policy.disableEscape || policy.busy) return 'ignore';
    return 'escape';
  }

  if (ev.key !== 'Enter') return 'ignore';
  if (policy.busy) return 'ignore';

  const tag = (ev.targetTagName || '').toUpperCase();

  // Ctrl+Enter / Cmd+Enter submits forms even from multiline textareas when enabled
  if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && !ev.shiftKey) {
    if (policy.allowCtrlEnterSubmit) {
      return 'confirm';
    }
    return 'ignore';
  }

  // Never intercept modified Enter (Shift+Enter, Alt+Enter, etc.)
  if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.shiftKey) {
    return 'ignore';
  }

  // Never hijack Enter inside multiline editors, rich text, selects, or dropdowns
  if (ev.targetIsContentEditable || MULTILINE_OR_NATIVE_ENTER_TAGS.has(tag) || ev.targetInNoEnterSubmit) {
    return 'ignore';
  }

  // Respect native button/link activation so pressing Enter on a focused Cancel button cancels safely
  if (ev.targetIsNativeInteractive) {
    return 'native';
  }

  return policy.enterConfirms ? 'confirm' : 'ignore';
}

/**
 * Creates a single-flight async guard that prevents duplicate mutations
 * from rapid double-Enter or double-click invocations.
 */
export function createSingleFlightRunner() {
  let inFlight = false;
  return {
    isBusy: () => inFlight,
    run: async <T>(fn: () => Promise<T> | T): Promise<{ executed: boolean; value?: T }> => {
      if (inFlight) return { executed: false };
      inFlight = true;
      try {
        const value = await fn();
        return { executed: true, value };
      } finally {
        inFlight = false;
      }
    },
  };
}
