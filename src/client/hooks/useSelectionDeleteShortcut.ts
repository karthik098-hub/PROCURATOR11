import { useEffect } from 'react';
import { isTextEditingElement, matchesShortcut } from '../../shared/shortcuts';
import { useProcurator } from '../context/ProcuratorContext';

export interface UseSelectionDeleteShortcutOptions {
  enabled: boolean;
  hasSelection: boolean;
  /** Optional container ref; if provided, keyboard Delete fires only when focus or pointer selection belongs inside this container (or body when selection is active and no modal steals focus). */
  containerRef?: React.RefObject<HTMLElement | null>;
  onDelete: (shiftKey: boolean) => void;
}

export function useSelectionDeleteShortcut({
  enabled,
  hasSelection,
  containerRef,
  onDelete,
}: UseSelectionDeleteShortcutOptions): void {
  const { preferences } = useProcurator();

  useEffect(() => {
    if (!enabled || !hasSelection) return;

    const handler = (e: KeyboardEvent) => {
      const isPerm = matchesShortcut(e, 'explorer.permanentDelete', preferences);
      const isSoft = !isPerm && matchesShortcut(e, 'explorer.delete', preferences);
      if (!isSoft && !isPerm) return;
      if (isTextEditingElement(e.target) || isTextEditingElement(document.activeElement)) {
        return;
      }
      if (containerRef?.current) {
        const active = document.activeElement as HTMLElement | null;
        const target = e.target as HTMLElement | null;
        const insideContainer =
          (active && containerRef.current.contains(active)) ||
          (target && containerRef.current.contains(target));
        if (!insideContainer) return;
      }
      e.preventDefault();
      e.stopPropagation();
      onDelete(isPerm || e.shiftKey);
    };

    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [enabled, hasSelection, containerRef, onDelete, preferences]);
}

