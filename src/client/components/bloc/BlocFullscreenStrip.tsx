import React, { useEffect, useRef, useState } from 'react';
import {
  Box,
  BookOpen,
  Maximize2,
  Minimize2,
  Pin,
  PinOff,
  Play,
  Square,
  X,
} from 'lucide-react';
import type { BlocFullscreenKind } from './useBlocFullscreen';

interface BlocFullscreenStripProps {
  visible: boolean;
  fullscreenKind: BlocFullscreenKind;
  viewMode: '2d' | '3d';
  contentMode: 'readable' | 'presentation' | 'edit';
  title?: string;
  onExitFullscreen: () => void;
  onEndPresentation?: () => void;
  onSwitchViewMode?: (next: '2d' | '3d') => void;
  onSwitchContentMode?: (next: 'readable' | 'presentation') => void;
  onFitView?: () => void;
}

/**
 * Compact auto-hiding floating control strip shown during Bloc Full-Display (Readable & Presentation modes).
 * Uses solid elevated theme tokens (zero backdrop-filter over WebGL) and supports pinning controls visible.
 */
export const BlocFullscreenStrip: React.FC<BlocFullscreenStripProps> = ({
  visible,
  fullscreenKind,
  viewMode,
  contentMode,
  title,
  onExitFullscreen,
  onEndPresentation,
  onSwitchViewMode,
  onSwitchContentMode,
  onFitView,
}) => {
  const [pinned, setPinned] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [revealed, setRevealed] = useState(true);
  const hideTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!visible) return;
    const show = () => {
      setRevealed(true);
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = window.setTimeout(() => {
        setRevealed(false);
      }, 2800);
    };
    show();
    const onMove = () => show();
    const onKey = () => show();
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('keydown', onKey, { passive: true });
    return () => {
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('keydown', onKey);
    };
  }, [visible]);

  if (!visible) return null;

  const isShown = pinned || hovered || revealed;

  return (
    <div
      className={`fixed top-3 right-3 z-[70] transition-opacity duration-200 ${
        isShown ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
      }`}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <div className="flex items-center gap-1.5 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-elevated-bg)] px-2.5 py-1.5 text-[11px] shadow-xl text-[var(--pr-text-primary)]">
        {title && (
          <span className="max-w-[130px] truncate font-medium text-[var(--pr-heading)] pr-1 border-r border-[var(--pr-border)]">
            {title}
          </span>
        )}

        <span
          className="px-1.5 py-0.5 rounded text-[10px] font-medium border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] text-[var(--pr-text-secondary)]"
          title={
            fullscreenKind === 'theater'
              ? 'Browser or OS fullscreen was unavailable; running in expanded Theater Mode.'
              : 'True Full-Display active'
          }
        >
          {fullscreenKind === 'theater' ? 'Theater Mode' : 'Full Screen'}
        </span>

        {onSwitchContentMode && contentMode !== 'edit' && (
          <div className="flex items-center border border-[var(--pr-border)] rounded overflow-hidden">
            <button
              type="button"
              onClick={() => onSwitchContentMode('readable')}
              className={`inline-flex items-center gap-1 px-2 py-0.5 cursor-pointer ${
                contentMode === 'readable'
                  ? 'bg-[var(--pr-accent)] text-[var(--pr-accent-fg)] font-medium'
                  : 'bg-[var(--pr-panel-bg)] text-[var(--pr-text-secondary)] hover:bg-[var(--pr-button-hover)]'
              }`}
              title="Readable Mode (view only, edits disabled)"
            >
              <BookOpen className="w-3 h-3" /> Readable
            </button>
            <button
              type="button"
              onClick={() => onSwitchContentMode('presentation')}
              className={`inline-flex items-center gap-1 px-2 py-0.5 cursor-pointer ${
                contentMode === 'presentation'
                  ? 'bg-[var(--pr-accent)] text-[var(--pr-accent-fg)] font-medium'
                  : 'bg-[var(--pr-panel-bg)] text-[var(--pr-text-secondary)] hover:bg-[var(--pr-button-hover)]'
              }`}
              title="Presentation Mode"
            >
              <Play className="w-3 h-3" /> Present
            </button>
          </div>
        )}

        {onSwitchViewMode && (
          <button
            type="button"
            onClick={() => onSwitchViewMode(viewMode === '3d' ? '2d' : '3d')}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--pr-border)] bg-[var(--pr-panel-bg)] hover:bg-[var(--pr-button-hover)] cursor-pointer"
            title={viewMode === '3d' ? 'Switch to 2D Canvas without leaving Full Screen' : 'Switch to 3D Space without leaving Full Screen'}
          >
            <Box className="w-3 h-3" />
            {viewMode === '3d' ? '2D' : '3D'}
          </button>
        )}

        {onFitView && (
          <button
            type="button"
            onClick={onFitView}
            className="p-1 rounded border border-[var(--pr-border)] bg-[var(--pr-panel-bg)] hover:bg-[var(--pr-button-hover)] cursor-pointer"
            title="Fit to Screen"
          >
            <Maximize2 className="w-3 h-3" />
          </button>
        )}

        <button
          type="button"
          onClick={() => setPinned((p) => !p)}
          className={`p-1 rounded border cursor-pointer ${
            pinned
              ? 'border-[var(--pr-accent-border)] bg-[var(--pr-accent-subtle-bg)] text-[var(--pr-accent)]'
              : 'border-[var(--pr-border)] bg-[var(--pr-panel-bg)] hover:bg-[var(--pr-button-hover)] text-[var(--pr-text-muted)]'
          }`}
          title={pinned ? 'Unpin Controls (auto-hide)' : 'Pin Controls Visible'}
        >
          {pinned ? <Pin className="w-3 h-3" /> : <PinOff className="w-3 h-3" />}
        </button>

        {contentMode === 'presentation' && onEndPresentation && (
          <button
            type="button"
            onClick={onEndPresentation}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--pr-border)] bg-[var(--pr-panel-bg)] hover:bg-[var(--pr-button-hover)] text-[var(--pr-error)] font-medium cursor-pointer"
            title="End Presentation"
          >
            <Square className="w-3 h-3" /> End Pres
          </button>
        )}

        <button
          type="button"
          onClick={onExitFullscreen}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--pr-border)] bg-[var(--pr-panel-bg)] hover:bg-[var(--pr-button-hover)] font-medium cursor-pointer"
          title="Exit Full Screen (F11 / Esc)"
        >
          {fullscreenKind === 'none' ? <X className="w-3 h-3" /> : <Minimize2 className="w-3 h-3" />}
          Exit Full Screen
        </button>
      </div>
    </div>
  );
};
