import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, ArrowUp, ChevronRight, MoreHorizontal, Pin, PinOff, Search, Trash2 } from 'lucide-react';
import type { BreadcrumbSegment } from '../../shared/navigationEngine';
import { MODULE_LABELS, useProcurator } from '../context/ProcuratorContext';

export const NavigationToolbar: React.FC = () => {
  const {
    activeModule,
    currentLocation,
    navigate,
    goBack,
    goForward,
    goUp,
    canGoBack,
    canGoForward,
    canGoUp,
    setSearchOpen,
    setRecycleBinOpen,
    currentQuickAccessTarget,
    isCurrentLocationPinned,
    togglePinCurrentLocation,
    toast,
  } = useProcurator();

  const [collapsedOpen, setCollapsedOpen] = useState(false);
  const menuRef = useRef<HTMLLIElement | null>(null);

  useEffect(() => {
    if (!collapsedOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setCollapsedOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCollapsedOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [collapsedOpen]);

  const segments = useMemo<BreadcrumbSegment[]>(() => {
    if (currentLocation.breadcrumbs && currentLocation.breadcrumbs.length > 0) {
      return currentLocation.breadcrumbs;
    }
    const base: BreadcrumbSegment[] = [{ id: 'home', label: 'Home', moduleId: 'home' }];
    if (activeModule !== 'home') {
      base.push({
        id: activeModule,
        label: MODULE_LABELS[activeModule] || activeModule,
        moduleId: activeModule,
      });
      if (currentLocation.label && currentLocation.label !== MODULE_LABELS[activeModule]) {
        base.push({
          id: currentLocation.entityId || 'current',
          label: currentLocation.label,
          moduleId: activeModule,
          entityId: currentLocation.entityId ?? null,
          params: currentLocation.params,
        });
      }
    }
    return base;
  }, [activeModule, currentLocation]);

  // Truncate middle segments gracefully when deeper than 4 levels: Home > ... > Parent > Current
  const shouldTruncate = segments.length > 4;
  const firstSegment = segments[0];
  const hiddenSegments = shouldTruncate ? segments.slice(1, segments.length - 2) : [];
  const trailingSegments = shouldTruncate ? segments.slice(segments.length - 2) : segments.slice(1);

  const handleSegmentClick = (seg: BreadcrumbSegment) => {
    setCollapsedOpen(false);
    navigate(seg.moduleId, {
      entityId: seg.entityId ?? null,
      params: seg.params,
      label: seg.label,
    });
  };

  return (
    <div
      className="flex items-center justify-between gap-2 px-4 h-8 shrink-0 border-b no-print select-none"
      style={{
        backgroundColor: 'var(--pr-panel-bg)',
        borderColor: 'var(--pr-border)',
      }}
      role="navigation"
      aria-label="Explorer navigation toolbar"
    >
      {/* Left: Explorer History & Parent Controls + Breadcrumbs */}
      <div className="flex items-center gap-1 min-w-0 flex-1">
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={goBack}
            disabled={!canGoBack}
            className="w-6 h-6 rounded flex items-center justify-center transition-colors disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer hover:bg-[var(--pr-button-hover)]"
            style={{ color: canGoBack ? 'var(--pr-text-primary)' : 'var(--pr-text-secondary)' }}
            title="Back (Alt+Left)"
            aria-label="Go back"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={goForward}
            disabled={!canGoForward}
            className="w-6 h-6 rounded flex items-center justify-center transition-colors disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer hover:bg-[var(--pr-button-hover)]"
            style={{ color: canGoForward ? 'var(--pr-text-primary)' : 'var(--pr-text-secondary)' }}
            title="Forward (Alt+Right)"
            aria-label="Go forward"
          >
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={goUp}
            disabled={!canGoUp}
            className="w-6 h-6 rounded flex items-center justify-center transition-colors disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer hover:bg-[var(--pr-button-hover)]"
            style={{ color: canGoUp ? 'var(--pr-text-primary)' : 'var(--pr-text-secondary)' }}
            title="Up one level (Alt+Up)"
            aria-label="Go up one level"
          >
            <ArrowUp className="w-3.5 h-3.5" />
          </button>
        </div>

        <span
          className="w-px h-3.5 mx-1.5 shrink-0"
          style={{ backgroundColor: 'var(--pr-border)' }}
          aria-hidden="true"
        />

        {/* Address / Breadcrumb Bar */}
        <ol className="flex items-center gap-0.5 min-w-0 flex-1 text-xs overflow-hidden" aria-label="Breadcrumb">
          {firstSegment && (
            <li className="flex items-center min-w-0 shrink-0">
              {segments.length === 1 ? (
                <span
                  className="px-1.5 py-0.5 font-medium truncate max-w-[160px]"
                  style={{ color: 'var(--pr-heading)' }}
                  aria-current="page"
                >
                  {firstSegment.label}
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => handleSegmentClick(firstSegment)}
                  className="px-1.5 py-0.5 rounded hover:bg-[var(--pr-button-hover)] transition-colors cursor-pointer truncate max-w-[140px]"
                  style={{ color: 'var(--pr-text-secondary)' }}
                >
                  {firstSegment.label}
                </button>
              )}
            </li>
          )}

          {shouldTruncate && hiddenSegments.length > 0 && (
            <li className="flex items-center shrink-0 relative" ref={menuRef}>
              <ChevronRight className="w-3 h-3 shrink-0 opacity-50" style={{ color: 'var(--pr-text-secondary)' }} />
              <button
                type="button"
                onClick={() => setCollapsedOpen((v) => !v)}
                className="px-1.5 py-0.5 rounded hover:bg-[var(--pr-button-hover)] transition-colors cursor-pointer flex items-center"
                style={{ color: 'var(--pr-text-secondary)' }}
                title="Show intermediate path segments"
                aria-label="Show intermediate breadcrumbs"
                aria-expanded={collapsedOpen}
              >
                <MoreHorizontal className="w-3.5 h-3.5" />
              </button>
              {collapsedOpen && (
                <div
                  className="absolute left-0 top-full mt-1 z-50 min-w-[180px] max-w-[260px] rounded-md border shadow-lg py-1"
                  style={{
                    backgroundColor: 'var(--pr-panel-bg)',
                    borderColor: 'var(--pr-border)',
                  }}
                >
                  {hiddenSegments.map((seg) => (
                    <button
                      key={`${seg.id}-${seg.label}`}
                      type="button"
                      onClick={() => handleSegmentClick(seg)}
                      className="w-full text-left px-3 py-1.5 text-xs hover:bg-[var(--pr-button-hover)] truncate cursor-pointer"
                      style={{ color: 'var(--pr-text-primary)' }}
                    >
                      {seg.label}
                    </button>
                  ))}
                </div>
              )}
            </li>
          )}

          {trailingSegments.map((seg, idx) => {
            const isLast = idx === trailingSegments.length - 1;
            return (
              <li key={`${seg.id}-${idx}`} className="flex items-center min-w-0 shrink">
                <ChevronRight className="w-3 h-3 shrink-0 opacity-50" style={{ color: 'var(--pr-text-secondary)' }} />
                {isLast ? (
                  <span
                    className="px-1.5 py-0.5 font-medium truncate max-w-[260px]"
                    style={{ color: 'var(--pr-heading)' }}
                    title={seg.label}
                    aria-current="page"
                  >
                    {seg.label}
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleSegmentClick(seg)}
                    className="px-1.5 py-0.5 rounded hover:bg-[var(--pr-button-hover)] transition-colors cursor-pointer truncate max-w-[180px]"
                    style={{ color: 'var(--pr-text-secondary)' }}
                    title={seg.label}
                  >
                    {seg.label}
                  </button>
                )}
              </li>
            );
          })}
        </ol>
      </div>

      {/* Right: Quick contextual actions */}
      <div className="flex items-center gap-1 shrink-0">
        {currentQuickAccessTarget && !currentLocation.sensitive && activeModule !== 'home' && (
          <button
            type="button"
            onClick={() => {
              const wasPinned = isCurrentLocationPinned;
              togglePinCurrentLocation()
                .then(() =>
                  toast(
                    wasPinned
                      ? `Unpinned "${currentQuickAccessTarget.label}" from Quick Access`
                      : `Pinned "${currentQuickAccessTarget.label}" to Quick Access`,
                    'info'
                  )
                )
                .catch(() => toast('Could not update Quick Access pin', 'error'));
            }}
            className="flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] hover:bg-[var(--pr-button-hover)] transition-colors cursor-pointer"
            style={{ color: isCurrentLocationPinned ? 'var(--pr-accent)' : 'var(--pr-text-secondary)' }}
            title={
              isCurrentLocationPinned
                ? `Unpin "${currentQuickAccessTarget.label}" from Quick Access`
                : `Pin "${currentQuickAccessTarget.label}" to Quick Access`
            }
            aria-label={isCurrentLocationPinned ? 'Unpin from Quick Access' : 'Pin to Quick Access'}
            aria-pressed={isCurrentLocationPinned}
            data-testid="nav-pin-quick-access"
          >
            {isCurrentLocationPinned ? <PinOff className="w-3 h-3" /> : <Pin className="w-3 h-3" />}
            <span className="hidden xl:inline">{isCurrentLocationPinned ? 'Pinned' : 'Pin'}</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => setRecycleBinOpen(true)}
          className="hidden md:flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] hover:bg-[var(--pr-button-hover)] transition-colors cursor-pointer"
          style={{ color: 'var(--pr-text-secondary)' }}
          title="Open Central Recycle Bin"
        >
          <Trash2 className="w-3 h-3" />
          <span>Recycle Bin</span>
        </button>
        <button
          type="button"
          onClick={() => setSearchOpen(true)}
          className="flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] hover:bg-[var(--pr-button-hover)] transition-colors cursor-pointer"
          style={{ color: 'var(--pr-text-secondary)' }}
          title="Search workspace (Ctrl+K)"
          aria-label="Quick Search"
        >
          <Search className="w-3 h-3" />
          <span className="hidden lg:inline">Search</span>
        </button>
      </div>
    </div>
  );
};
