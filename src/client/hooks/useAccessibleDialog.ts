import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  evaluateDialogKeyEvent,
  extractKeyEventTargetInfo,
  isTopDialogLayer,
  popDialogLayer,
  pushDialogLayer,
} from '../utils/dialogKeyboard';

export interface UseAccessibleDialogOptions {
  open: boolean;
  onClose?: () => void;
  /** Alias for onClose */
  onCancel?: () => void;
  onConfirm?: () => void | Promise<void>;
  /** Whether plain Enter confirms the dialog when focus is not on a button/textarea. */
  enterConfirms?: boolean;
  /** Whether Ctrl+Enter / Cmd+Enter submits even when focus is inside a textarea. */
  allowCtrlEnterSubmit?: boolean;
  /** Initial focus preference when the dialog opens. */
  initialFocus?: 'auto' | 'cancel' | 'primary' | 'none';
  /** External busy flag to disable repeated submission or Escape while saving. */
  busy?: boolean;
  /** Prevent Escape from closing (e.g. while an irreversible operation is in progress). */
  disableEscape?: boolean;
  /** Optional accessibility label metadata */
  ariaLabel?: string;
  /** Optional ref to cancel button for safe focus on destructive actions. */
  cancelRef?: React.RefObject<HTMLElement | null>;
  /** Optional ref to primary confirm button. */
  primaryRef?: React.RefObject<HTMLElement | null>;
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'textarea:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

/**
 * Unified accessible dialog hook:
 * - Registers on the global LIFO modal stack (only topmost dialog handles keys)
 * - Focus trap (Tab / Shift+Tab)
 * - Deterministic initial focus & focus restoration on close
 * - Single-flight submission guard preventing duplicate mutations on rapid Enter
 * - Respects multiline textareas, contentEditable, IME composition, and key repeat
 */
export function useAccessibleDialog(options: UseAccessibleDialogOptions) {
  const {
    open,
    onClose,
    onCancel,
    onConfirm,
    enterConfirms = true,
    allowCtrlEnterSubmit = true,
    initialFocus = 'auto',
    busy = false,
    disableEscape = false,
    cancelRef,
    primaryRef,
  } = options;

  const dialogId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const inFlightRef = useRef(false);
  const [submitting, setSubmitting] = useState(false);

  const onCloseRef = useRef(onClose ?? onCancel);
  const onConfirmRef = useRef(onConfirm);
  onCloseRef.current = onClose ?? onCancel;
  onConfirmRef.current = onConfirm;

  const runConfirm = useCallback(async () => {
    if (busy || inFlightRef.current || !onConfirmRef.current) return;
    inFlightRef.current = true;
    setSubmitting(true);
    try {
      await onConfirmRef.current();
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  }, [busy]);

  // Register on LIFO modal stack & manage focus lifecycle
  useEffect(() => {
    if (!open) return;

    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    pushDialogLayer(dialogId);

    const raf = window.requestAnimationFrame(() => {
      if (initialFocus === 'none') return;
      if (initialFocus === 'cancel' && cancelRef?.current) {
        cancelRef.current.focus();
        return;
      }
      if (initialFocus === 'primary' && primaryRef?.current) {
        primaryRef.current.focus();
        return;
      }
      const root = containerRef.current;
      if (!root) return;
      // Respect explicit autoFocus inside the modal if focus is already inside
      if (document.activeElement && root.contains(document.activeElement)) return;
      const focusables = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        (el) => el.offsetParent !== null || el === document.activeElement
      );
      if (focusables.length > 0) {
        focusables[0].focus();
      } else {
        root.focus();
      }
    });

    return () => {
      window.cancelAnimationFrame(raf);
      popDialogLayer(dialogId);
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev.isConnected && typeof prev.focus === 'function') {
        try {
          prev.focus({ preventScroll: true });
        } catch {
          // ignore if element cannot be focused
        }
      }
    };
  }, [open, dialogId, initialFocus, cancelRef, primaryRef]);

  // Global keydown listener gated strictly to the topmost dialog layer
  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isTopDialogLayer(dialogId)) return;

      // Focus trap for Tab / Shift+Tab
      if (e.key === 'Tab' && containerRef.current) {
        const focusables = Array.from(
          containerRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
        ).filter((el) => el.offsetParent !== null);
        if (focusables.length > 0) {
          const first = focusables[0];
          const last = focusables[focusables.length - 1];
          const active = document.activeElement as HTMLElement | null;
          if (e.shiftKey) {
            if (!active || active === first || !containerRef.current.contains(active)) {
              e.preventDefault();
              last.focus();
            }
          } else if (!active || active === last || !containerRef.current.contains(active)) {
            e.preventDefault();
            first.focus();
          }
        }
        return;
      }

      const targetInfo = extractKeyEventTargetInfo(e.target);
      const decision = evaluateDialogKeyEvent(
        {
          key: e.key,
          defaultPrevented: e.defaultPrevented,
          isComposing: e.isComposing,
          repeat: e.repeat,
          ctrlKey: e.ctrlKey,
          metaKey: e.metaKey,
          altKey: e.altKey,
          shiftKey: e.shiftKey,
          ...targetInfo,
        },
        {
          isTopLayer: true,
          busy: busy || inFlightRef.current,
          disableEscape,
          enterConfirms: enterConfirms && Boolean(onConfirmRef.current),
          allowCtrlEnterSubmit,
        }
      );

      if (decision === 'escape') {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current?.();
      } else if (decision === 'confirm') {
        e.preventDefault();
        e.stopPropagation();
        void runConfirm();
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [open, dialogId, busy, disableEscape, enterConfirms, allowCtrlEnterSubmit, runConfirm]);

  return {
    dialogId,
    containerRef,
    submitting: busy || submitting,
    runConfirm,
  };
}
