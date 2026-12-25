import React, { useEffect, useState } from 'react';
import {
  Bell,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileText,
  Folder,
  GripVertical,
  Layers,
  Link,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import { useDragDrop } from '../context/DragDropContext';

interface StagedDesktopFile {
  fileId: string;
  name: string;
  fullPath: string;
}

export const DragTransferTray: React.FC = () => {
  const {
    isDragging,
    activeSession,
    transferTray,
    addToTransferTray,
    removeFromTransferTray,
    clearTransferTray,
    startDragSession,
    endDragSession,
  } = useDragDrop();
  const [expanded, setExpanded] = useState(false);
  const [isTrayDropTarget, setIsTrayDropTarget] = useState(false);
  const [stagedFiles, setStagedFiles] = useState<StagedDesktopFile[]>([]);
  const [stagingOsFiles, setStagingOsFiles] = useState(false);

  const desktopBridge = (
    window as unknown as {
      procuratorDesktop?: {
        isDesktop?: boolean;
        startNativeFileDrag?: (stagedFilePath: string) => Promise<boolean>;
      };
    }
  ).procuratorDesktop;
  const isElectronDesktop = Boolean(desktopBridge?.isDesktop && typeof desktopBridge?.startNativeFileDrag === 'function');

  useEffect(() => {
    if (!isElectronDesktop) return;
    const fileIds = transferTray.filter((i) => i.kind === 'file').map((i) => i.id);
    const folderIds = transferTray.filter((i) => i.kind === 'folder').map((i) => i.id);
    if (fileIds.length === 0 && folderIds.length === 0) {
      setStagedFiles([]);
      setStagingOsFiles(false);
      return;
    }
    let cancelled = false;
    setStagingOsFiles(true);
    const timer = window.setTimeout(() => {
      void api
        .post<{ stagedFiles: StagedDesktopFile[] }>('/api/files/stage-export', { fileIds, folderIds })
        .then((res) => {
          if (!cancelled) {
            setStagedFiles(Array.isArray(res?.stagedFiles) ? res.stagedFiles : []);
            setStagingOsFiles(false);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setStagedFiles([]);
            setStagingOsFiles(false);
          }
        });
    }, 150);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isElectronDesktop, transferTray]);

  // If tray is empty and not dragging, hide tray
  if (transferTray.length === 0 && !isDragging) {
    return null;
  }

  const handleTrayDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (!isTrayDropTarget) setIsTrayDropTarget(true);
  };

  const handleTrayDragLeave = () => {
    setIsTrayDropTarget(false);
  };

  const handleTrayDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsTrayDropTarget(false);
    if (activeSession && activeSession.items.length > 0) {
      addToTransferTray(activeSession.items);
      endDragSession();
    }
  };

  const handleDragOutStart = (e: React.DragEvent) => {
    if (transferTray.length === 0) return;
    e.dataTransfer.setData('application/procurator-transfer-tray', JSON.stringify(transferTray));
    e.dataTransfer.effectAllowed = 'copyMove';

    startDragSession({
      itemType: 'mixed',
      sourceModule: 'transfer-tray',
      items: transferTray,
      operation: e.ctrlKey || e.altKey ? 'copy' : 'move',
    });
  };

  const getItemIcon = (kind: string) => {
    switch (kind) {
      case 'folder':
        return <Folder className="w-3.5 h-3.5 text-amber-500 shrink-0" />;
      case 'link':
        return <Link className="w-3.5 h-3.5 text-blue-500 shrink-0" />;
      case 'task':
        return <CheckSquare className="w-3.5 h-3.5 text-emerald-500 shrink-0" />;
      case 'reminder':
        return <Bell className="w-3.5 h-3.5 text-indigo-500 shrink-0" />;
      case 'note':
      case 'file':
      default:
        return <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />;
    }
  };

  return (
    <div
      onDragOver={handleTrayDragOver}
      onDragLeave={handleTrayDragLeave}
      onDrop={handleTrayDrop}
      className={`fixed bottom-4 right-6 z-50 rounded-lg shadow-xl border transition-all text-xs select-none ${
        isTrayDropTarget
          ? 'scale-105 border-[var(--pr-accent)] bg-[var(--pr-accent-subtle-bg)] ring-2 ring-[var(--pr-accent)]'
          : 'border-[var(--pr-border)] bg-[var(--pr-panel-elevated-bg)]'
      }`}
      style={{
        boxShadow: '0 8px 30px rgba(0, 0, 0, 0.25)',
      }}
    >
      {/* Header / Dock Handle */}
      <div className="flex items-center justify-between gap-3 px-3 py-2 border-b border-[var(--pr-border)]">
        <div
          draggable={transferTray.length > 0}
          onDragStart={handleDragOutStart}
          onDragEnd={endDragSession}
          className={`flex items-center gap-2 ${
            transferTray.length > 0 ? 'cursor-grab active:cursor-grabbing hover:opacity-80' : ''
          }`}
          title={transferTray.length > 0 ? 'Drag collected items anywhere in Procurator' : 'Transfer Tray'}
        >
          {transferTray.length > 0 && <GripVertical className="w-3.5 h-3.5 text-[var(--pr-text-secondary)]" />}
          <div className="flex items-center gap-1.5">
            <Layers className="w-4 h-4" style={{ color: 'var(--pr-accent)' }} />
            <span className="font-semibold" style={{ color: 'var(--pr-heading)' }}>
              Transfer Tray
            </span>
            <span
              className="text-[10px] font-mono px-1.5 py-0.2 rounded-full font-bold"
              style={{
                backgroundColor: 'var(--pr-accent)',
                color: '#FFFFFF',
              }}
            >
              {transferTray.length}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1">
          {transferTray.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => setExpanded((v) => !v)}
                className="p-1 rounded hover:bg-[var(--pr-button-hover)] text-[var(--pr-text-secondary)]"
                title={expanded ? 'Collapse tray' : 'Expand tray'}
              >
                {expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
              </button>

              <button
                type="button"
                onClick={clearTransferTray}
                className="p-1 rounded hover:bg-[var(--pr-button-hover)] text-red-500 hover:text-red-600"
                title="Clear tray"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Drop hint when dragging */}
      {isDragging && transferTray.length === 0 && (
        <div className="px-4 py-3 text-center text-xs text-[var(--pr-text-secondary)]">
          <p className="font-medium text-[var(--pr-accent)]">Drop here to collect</p>
          <p className="text-[10px]">Stash items to move across modules</p>
        </div>
      )}

      {/* Electron OS Native Drag Handle (for staged files/folders) */}
      {isElectronDesktop && (stagedFiles.length > 0 || stagingOsFiles) && (
        <div
          className="px-3 py-1.5 border-b flex items-center justify-between gap-2 text-[11px]"
          style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
        >
          {stagingOsFiles ? (
            <span style={{ color: 'var(--pr-text-secondary)' }}>Staging files for OS drag...</span>
          ) : (
            <div
              draggable
              onDragStart={(e) => {
                e.preventDefault();
                if (stagedFiles[0]?.fullPath) {
                  void desktopBridge?.startNativeFileDrag?.(stagedFiles[0].fullPath);
                }
              }}
              className="flex items-center gap-1.5 cursor-grab active:cursor-grabbing font-medium"
              style={{ color: 'var(--pr-accent)' }}
              title="Drag out to Windows Explorer, Desktop, or another desktop app"
            >
              <ExternalLink className="w-3 h-3 shrink-0" />
              <span>Drag to Desktop ({stagedFiles.length} staged)</span>
            </div>
          )}
        </div>
      )}

      {/* Expanded item listing */}
      {expanded && transferTray.length > 0 && (
        <div className="max-h-48 overflow-y-auto p-2 space-y-1 divide-y divide-[var(--pr-border)]">
          {transferTray.map((item) => {
            const stagedMatch = stagedFiles.find((sf) => sf.fileId === item.id);
            return (
              <div key={item.id} className="flex items-center justify-between gap-2 pt-1 text-xs">
                <div
                  draggable={Boolean(isElectronDesktop && stagedMatch)}
                  onDragStart={(e) => {
                    if (isElectronDesktop && stagedMatch) {
                      e.preventDefault();
                      void desktopBridge?.startNativeFileDrag?.(stagedMatch.fullPath);
                    }
                  }}
                  className={`flex items-center gap-1.5 min-w-0 ${
                    isElectronDesktop && stagedMatch ? 'cursor-grab active:cursor-grabbing' : ''
                  }`}
                  title={isElectronDesktop && stagedMatch ? 'Drag to Desktop / Explorer' : item.name}
                >
                  {getItemIcon(item.kind)}
                  <span className="truncate max-w-[160px]" style={{ color: 'var(--pr-text-primary)' }}>
                    {item.name}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => removeFromTransferTray(item.id)}
                  className="p-0.5 rounded hover:bg-[var(--pr-button-hover)] text-[var(--pr-text-secondary)] hover:text-red-500"
                  title="Remove item"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
