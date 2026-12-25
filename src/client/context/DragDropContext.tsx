import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react';

export type DragItemKind = 'file' | 'folder' | 'link' | 'task' | 'note' | 'reminder' | 'mixed';

export interface DragItemPayload {
  id: string;
  name: string;
  kind: DragItemKind;
  sourceModule: string;
  data?: Record<string, unknown>;
}

export interface DragSession {
  sessionId: string;
  itemType: DragItemKind;
  sourceModule: string;
  items: DragItemPayload[];
  operation: 'move' | 'copy';
}

interface DragDropContextType {
  isDragging: boolean;
  activeSession: DragSession | null;
  transferTray: DragItemPayload[];
  startDragSession: (session: Omit<DragSession, 'sessionId'>) => void;
  updateDragOperation: (operation: 'move' | 'copy') => void;
  endDragSession: () => void;
  addToTransferTray: (items: DragItemPayload[]) => void;
  removeFromTransferTray: (id: string) => void;
  clearTransferTray: () => void;
  registerHoverTarget: (targetId: string, onTrigger: () => void, delayMs?: number) => {
    onDragEnter: () => void;
    onDragLeave: () => void;
  };
}

const DragDropContext = createContext<DragDropContextType | undefined>(undefined);

export const DragDropProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [activeSession, setActiveSession] = useState<DragSession | null>(null);
  const [transferTray, setTransferTray] = useState<DragItemPayload[]>([]);
  const hoverTimerRef = useRef<NodeJS.Timeout | null>(null);

  const isDragging = activeSession !== null;

  // Window-level safety: prevent browser from navigating if a file/URL is dropped outside a recognized drop zone
  useEffect(() => {
    const handleWindowDragOver = (e: DragEvent) => {
      e.preventDefault();
      // Track Ctrl / Alt key for copy vs move operation
      if (activeSession) {
        const nextOp = e.ctrlKey || e.altKey ? 'copy' : 'move';
        if (activeSession.operation !== nextOp) {
          setActiveSession((cur) => (cur ? { ...cur, operation: nextOp } : null));
        }
      }
    };

    const handleWindowDrop = (e: DragEvent) => {
      // Prevent browser default behavior (which navigates away or opens file in iframe)
      e.preventDefault();
    };

    window.addEventListener('dragover', handleWindowDragOver);
    window.addEventListener('drop', handleWindowDrop);

    return () => {
      window.removeEventListener('dragover', handleWindowDragOver);
      window.removeEventListener('drop', handleWindowDrop);
    };
  }, [activeSession]);

  const startDragSession = useCallback((session: Omit<DragSession, 'sessionId'>) => {
    setActiveSession({
      ...session,
      sessionId: `drag-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    });
  }, []);

  const updateDragOperation = useCallback((operation: 'move' | 'copy') => {
    setActiveSession((cur) => (cur ? { ...cur, operation } : null));
  }, []);

  const endDragSession = useCallback(() => {
    if (hoverTimerRef.current) {
      clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    setActiveSession(null);
  }, []);

  const addToTransferTray = useCallback((items: DragItemPayload[]) => {
    setTransferTray((prev) => {
      const existingIds = new Set(prev.map((i) => i.id));
      const newItems = items.filter((i) => !existingIds.has(i.id));
      return [...prev, ...newItems];
    });
  }, []);

  const removeFromTransferTray = useCallback((id: string) => {
    setTransferTray((prev) => prev.filter((i) => i.id !== id));
  }, []);

  const clearTransferTray = useCallback(() => {
    setTransferTray([]);
  }, []);

  // Hover-to-open timer helper (600ms default for top nav tabs, breadcrumbs, folder trees)
  const registerHoverTarget = useCallback(
    (_targetId: string, onTrigger: () => void, delayMs = 600) => {
      return {
        onDragEnter: () => {
          if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
          hoverTimerRef.current = setTimeout(() => {
            onTrigger();
          }, delayMs);
        },
        onDragLeave: () => {
          if (hoverTimerRef.current) {
            clearTimeout(hoverTimerRef.current);
            hoverTimerRef.current = null;
          }
        },
      };
    },
    []
  );

  return (
    <DragDropContext.Provider
      value={{
        isDragging,
        activeSession,
        transferTray,
        startDragSession,
        updateDragOperation,
        endDragSession,
        addToTransferTray,
        removeFromTransferTray,
        clearTransferTray,
        registerHoverTarget,
      }}
    >
      {children}
    </DragDropContext.Provider>
  );
};

export function useDragDrop() {
  const context = useContext(DragDropContext);
  if (!context) {
    throw new Error('useDragDrop must be used within a DragDropProvider');
  }
  return context;
}
