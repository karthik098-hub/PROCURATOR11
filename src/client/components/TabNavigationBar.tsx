import React, { useState, useRef, useEffect } from 'react';
import {
  Plus,
  X,
  Pin,
  Copy,
  Edit2,
  MoreHorizontal,
  Search,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Layers,
} from 'lucide-react';
import { useProcurator } from '../context/ProcuratorContext';
import { MODULE_LABELS } from '../context/ProcuratorContext';
import type { ModuleId } from '../../shared/types';
import type { TabItem } from '../../shared/tabTypes';

export const TabNavigationBar: React.FC = () => {
  const {
    tabs,
    activeTabId,
    openNewTab,
    closeTab,
    switchTab,
    reorderTabs,
    pinTab,
    unpinTab,
    duplicateTab,
    renameTab,
    reopenClosedTab,
    closeOtherTabs,
    closeTabsToRight,
    recentlyClosedTabs,
  } = useProcurator();

  const [contextMenuTabId, setContextMenuTabId] = useState<string | null>(null);
  const [contextMenuPos, setContextMenuPos] = useState<{ x: number; y: number } | { top: number; left: number } | null>(null);
  const [editingTabId, setEditingTabId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [moduleSelectOpen, setModuleSelectOpen] = useState(false);
  const [tabSearchOpen, setTabSearchOpen] = useState(false);
  const [tabSearchQuery, setTabSearchQuery] = useState('');

  const tabStripRef = useRef<HTMLDivElement | null>(null);
  const contextMenuRef = useRef<HTMLDivElement | null>(null);
  const moduleSelectRef = useRef<HTMLDivElement | null>(null);

  // Close context menu & module menu on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (contextMenuRef.current && !contextMenuRef.current.contains(e.target as Node)) {
        setContextMenuTabId(null);
        setContextMenuPos(null);
      }
      if (moduleSelectRef.current && !moduleSelectRef.current.contains(e.target as Node)) {
        setModuleSelectOpen(false);
      }
    };
    window.addEventListener('mousedown', handleClickOutside);
    return () => window.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleContextMenu = (e: React.MouseEvent, tabId: string) => {
    e.preventDefault();
    setContextMenuTabId(tabId);
    setContextMenuPos({ x: e.clientX, y: e.clientY });
  };

  const startRename = (tab: TabItem) => {
    setEditingTabId(tab.id);
    setEditingTitle(tab.title);
    setContextMenuTabId(null);
    setContextMenuPos(null);
  };

  const saveRename = (tabId: string) => {
    if (editingTitle.trim()) {
      renameTab(tabId, editingTitle.trim());
    }
    setEditingTabId(null);
  };

  const allModules: Array<{ id: ModuleId; label: string }> = [
    { id: 'home', label: 'Home' },
    { id: 'planner', label: 'Planner' },
    { id: 'reminders', label: 'Reminders' },
    { id: 'notes', label: 'Notes' },
    { id: 'bloc', label: 'Bloc' },
    { id: 'study-hub', label: 'Academics' },
    { id: 'projects', label: 'Projects' },
    { id: 'future-plans', label: 'Future Plans' },
    { id: 'resources', label: 'Resources' },
    { id: 'tools-components', label: 'Tools & Components' },
    { id: 'study-log', label: 'Activity Log' },
    { id: 'money-manager', label: 'Money Manager' },
    { id: 'other-skills', label: 'Other Skills' },
    { id: 'revision-review', label: 'Revision & Review' },
    { id: 'progress', label: 'Progress' },
    { id: 'settings', label: 'Settings' },
  ];

  const filteredTabsForSearch = tabs.filter((t) =>
    t.title.toLowerCase().includes(tabSearchQuery.toLowerCase()) ||
    t.moduleId.toLowerCase().includes(tabSearchQuery.toLowerCase())
  );

  return (
    <div
      className="flex items-center h-10 px-2 shrink-0 border-b select-none relative z-30"
      style={{ backgroundColor: 'var(--pr-subtle-bg, #1a1b1e)', borderColor: 'var(--pr-border)' }}
    >
      {/* Scrollable Tab Strip */}
      <div
        ref={tabStripRef}
        className="flex items-center gap-1 overflow-x-auto overflow-y-hidden no-scrollbar flex-1 py-1 pr-2"
        style={{ scrollBehavior: 'smooth' }}
      >
        {tabs.map((tab) => {
          const isActive = tab.id === activeTabId;
          const isEditing = editingTabId === tab.id;

          return (
            <div
              key={tab.id}
              onClick={() => switchTab(tab.id)}
              onContextMenu={(e) => handleContextMenu(e, tab.id)}
              className={`group relative flex items-center gap-2 h-8 px-3 rounded-lg text-xs font-medium transition-all cursor-pointer shrink-0 max-w-[200px] border ${
                isActive
                  ? 'shadow-sm'
                  : 'hover:bg-[var(--pr-button-hover)]'
              }`}
              style={{
                backgroundColor: isActive ? 'var(--pr-card-bg)' : 'transparent',
                borderColor: isActive ? 'var(--pr-accent)' : 'transparent',
                color: isActive ? 'var(--pr-heading)' : 'var(--pr-text-secondary)',
              }}
              title={tab.title}
            >
              {tab.isPinned && <Pin className="w-3 h-3 shrink-0 text-amber-500 fill-amber-500" />}

              {isEditing ? (
                <input
                  type="text"
                  value={editingTitle}
                  onChange={(e) => setEditingTitle(e.target.value)}
                  onBlur={() => saveRename(tab.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') saveRename(tab.id);
                    if (e.key === 'Escape') setEditingTabId(null);
                  }}
                  autoFocus
                  className="bg-[var(--pr-input-bg)] text-[var(--pr-text-primary)] px-1 py-0.5 rounded text-xs outline-none w-24 border border-[var(--pr-accent)]"
                  onClick={(e) => e.stopPropagation()}
                />
              ) : (
                <span className="truncate flex-1">{tab.title}</span>
              )}

              {tab.hasUnsavedChanges && (
                <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" title="Unsaved changes" />
              )}

              {!tab.isPinned && tabs.length > 1 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    closeTab(tab.id);
                  }}
                  className="w-4 h-4 rounded-full flex items-center justify-center opacity-0 group-hover:opacity-100 hover:bg-[var(--pr-hover-bg)] transition-opacity shrink-0"
                  style={{ color: 'var(--pr-text-secondary)' }}
                  aria-label="Close tab"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* Tab Controls: New Tab (+), Module Selector, Tab Search, Overflow Actions */}
      <div className="flex items-center gap-1 pl-2 border-l shrink-0" style={{ borderColor: 'var(--pr-border)' }}>
        <div className="relative" ref={moduleSelectRef}>
          <button
            type="button"
            onClick={() => setModuleSelectOpen(!moduleSelectOpen)}
            className="flex items-center gap-1 h-7 px-2 rounded text-xs font-medium transition-colors hover:bg-[var(--pr-button-hover)] cursor-pointer"
            style={{ color: 'var(--pr-text-primary)' }}
            title="Open module in new tab (Ctrl+T)"
          >
            <Plus className="w-3.5 h-3.5" />
            <span className="hidden md:inline">New Tab</span>
          </button>

          {moduleSelectOpen && (
            <div
              className="absolute right-0 top-8 w-56 rounded-xl shadow-2xl border py-2 z-50 max-h-80 overflow-y-auto"
              style={{ backgroundColor: 'var(--pr-card-bg)', borderColor: 'var(--pr-border)' }}
            >
              <div className="px-3 py-1 text-[10px] font-semibold tracking-wider uppercase" style={{ color: 'var(--pr-text-secondary)' }}>
                Select Module
              </div>
              {allModules.map((mod) => (
                <button
                  key={mod.id}
                  type="button"
                  onClick={() => {
                    openNewTab(mod.id);
                    setModuleSelectOpen(false);
                  }}
                  className="w-full text-left px-3 py-1.5 text-xs flex items-center justify-between hover:bg-[var(--pr-button-hover)] transition-colors cursor-pointer"
                  style={{ color: 'var(--pr-text-primary)' }}
                >
                  <span>{mod.label}</span>
                  <Plus className="w-3 h-3 text-[var(--pr-text-secondary)]" />
                </button>
              ))}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => setTabSearchOpen(true)}
          className="w-7 h-7 rounded flex items-center justify-center transition-colors hover:bg-[var(--pr-button-hover)] cursor-pointer"
          style={{ color: 'var(--pr-text-secondary)' }}
          title="Search open tabs"
          aria-label="Search tabs"
        >
          <Search className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Tab Right-Click Context Menu */}
      {contextMenuTabId && contextMenuPos && (
        <div
          ref={contextMenuRef}
          className="fixed rounded-xl shadow-2xl border py-1.5 z-50 w-48 text-xs"
          style={{
            top: 'y' in contextMenuPos ? contextMenuPos.y : contextMenuPos.top,
            left: 'x' in contextMenuPos ? contextMenuPos.x : contextMenuPos.left,
            backgroundColor: 'var(--pr-card-bg)',
            borderColor: 'var(--pr-border)',
            color: 'var(--pr-text-primary)',
          }}
        >
          {(() => {
            const tab = tabs.find((t) => t.id === contextMenuTabId);
            if (!tab) return null;
            return (
              <>
                <button
                  type="button"
                  onClick={() => {
                    duplicateTab(tab.id);
                    setContextMenuTabId(null);
                  }}
                  className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-button-hover)] cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Duplicate Tab</span>
                </button>
                {recentlyClosedTabs.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      reopenClosedTab();
                      setContextMenuTabId(null);
                    }}
                    className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-button-hover)] cursor-pointer"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>Reopen Closed Tab</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => startRename(tab)}
                  className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-button-hover)] cursor-pointer"
                >
                  <Edit2 className="w-3.5 h-3.5" />
                  <span>Rename Tab</span>
                </button>
                {tab.isPinned ? (
                  <button
                    type="button"
                    onClick={() => {
                      unpinTab(tab.id);
                      setContextMenuTabId(null);
                    }}
                    className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-button-hover)] cursor-pointer"
                  >
                    <Pin className="w-3.5 h-3.5" />
                    <span>Unpin Tab</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      pinTab(tab.id);
                      setContextMenuTabId(null);
                    }}
                    className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-button-hover)] cursor-pointer"
                  >
                    <Pin className="w-3.5 h-3.5" />
                    <span>Pin Tab</span>
                  </button>
                )}
                <div className="my-1 border-t" style={{ borderColor: 'var(--pr-border)' }} />
                <button
                  type="button"
                  onClick={() => {
                    closeOtherTabs(tab.id);
                    setContextMenuTabId(null);
                  }}
                  className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-button-hover)] cursor-pointer"
                >
                  <span>Close Other Tabs</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    closeTabsToRight(tab.id);
                    setContextMenuTabId(null);
                  }}
                  className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-button-hover)] cursor-pointer"
                >
                  <span>Close Tabs to the Right</span>
                </button>
                <div className="my-1 border-t" style={{ borderColor: 'var(--pr-border)' }} />
                <button
                  type="button"
                  onClick={() => {
                    closeTab(tab.id);
                    setContextMenuTabId(null);
                  }}
                  disabled={tabs.length <= 1}
                  className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-rose-500/10 text-rose-500 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Close Tab</span>
                </button>
              </>
            );
          })()}
        </div>
      )}

      {/* Tab Search Modal */}
      {tabSearchOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-start justify-center pt-20 p-4">
          <div
            className="w-full max-w-lg rounded-2xl shadow-2xl border p-4 flex flex-col gap-3"
            style={{ backgroundColor: 'var(--pr-card-bg)', borderColor: 'var(--pr-border)' }}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                Search Open Tabs
              </h3>
              <button
                type="button"
                onClick={() => setTabSearchOpen(false)}
                className="w-6 h-6 rounded flex items-center justify-center hover:bg-[var(--pr-button-hover)] cursor-pointer"
                style={{ color: 'var(--pr-text-secondary)' }}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="relative">
              <Search className="absolute left-3 top-2.5 w-4 h-4 text-[var(--pr-text-secondary)]" />
              <input
                type="text"
                placeholder="Type to filter open tabs..."
                value={tabSearchQuery}
                onChange={(e) => setTabSearchQuery(e.target.value)}
                autoFocus
                className="w-full pl-9 pr-3 py-2 rounded-xl text-xs bg-[var(--pr-input-bg)] text-[var(--pr-text-primary)] border border-[var(--pr-border)] outline-none focus:border-[var(--pr-accent)]"
              />
            </div>
            <div className="max-h-64 overflow-y-auto space-y-1">
              {filteredTabsForSearch.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    switchTab(tab.id);
                    setTabSearchOpen(false);
                  }}
                  className={`w-full text-left px-3 py-2 rounded-xl text-xs flex items-center justify-between transition-colors cursor-pointer ${
                    tab.id === activeTabId ? 'font-semibold' : 'hover:bg-[var(--pr-button-hover)]'
                  }`}
                  style={{
                    color: 'var(--pr-text-primary)',
                    backgroundColor: tab.id === activeTabId ? 'var(--pr-accent-subtle-bg)' : undefined,
                  }}
                >
                  <span className="truncate">{tab.title}</span>
                  <span className="text-[10px] px-2 py-0.5 rounded bg-[var(--pr-subtle-bg)]" style={{ color: 'var(--pr-text-secondary)' }}>
                    {MODULE_LABELS[tab.moduleId] || tab.moduleId}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
