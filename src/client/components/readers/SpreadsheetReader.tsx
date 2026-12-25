import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, ChevronLeft, ChevronRight, Copy, Search, ShieldAlert, X } from 'lucide-react';
import {
  columnIndexToLetter,
  type SpreadsheetCellValue,
  type SpreadsheetMetaPayload,
  type SpreadsheetRowsPayload,
  type SpreadsheetSearchMatch,
} from '../../../shared/filePreview';
import {
  type ClassifiedFileLoadError,
  classifyFileLoadError,
  fetchSpreadsheetMeta,
  fetchSpreadsheetRows,
  searchSpreadsheetRemote,
} from '../../services/authenticatedFiles';

const PAGE_ROW_SIZE = 150;
const PAGE_COL_SIZE = 32;

export interface SpreadsheetReaderProps {
  fileId: string;
  initialSheet?: string | null;
  zoom: number;
  searchOpen?: boolean;
  onCloseSearch?: () => void;
  onSheetChange?: (sheetName: string) => void;
  onError: (err: ClassifiedFileLoadError) => void;
  onStatusChange?: (status: 'opening' | 'loading' | 'ready') => void;
}

export const SpreadsheetReader: React.FC<SpreadsheetReaderProps> = ({
  fileId,
  initialSheet = null,
  zoom,
  searchOpen = false,
  onCloseSearch,
  onSheetChange,
  onError,
  onStatusChange,
}) => {
  const [meta, setMeta] = useState<SpreadsheetMetaPayload | null>(null);
  const [activeSheet, setActiveSheet] = useState<string>('');
  const [startRow, setStartRow] = useState(0);
  const [startCol, setStartCol] = useState(0);
  const [rowsData, setRowsData] = useState<SpreadsheetRowsPayload | null>(null);
  const [loadingWindow, setLoadingWindow] = useState(false);

  const [selectedCell, setSelectedCell] = useState<{
    rowIndex: number;
    colIndex: number;
    ref: string;
    cell: SpreadsheetCellValue;
  } | null>(null);
  const [copiedNotice, setCopiedNotice] = useState(false);

  // Search state
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchMatches, setSearchMatches] = useState<SpreadsheetSearchMatch[]>([]);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
  const [jumpRowInput, setJumpRowInput] = useState('1');

  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const onStatusRef = useRef(onStatusChange);
  onStatusRef.current = onStatusChange;

  // Load workbook metadata
  useEffect(() => {
    let cancelled = false;
    const ctrl = new AbortController();
    setMeta(null);
    setRowsData(null);
    setSelectedCell(null);
    onStatusRef.current?.('loading');

    void fetchSpreadsheetMeta(fileId, ctrl.signal)
      .then((m) => {
        if (cancelled) return;
        setMeta(m);
        const preferred =
          (initialSheet && m.sheets.find((s) => s.name === initialSheet)?.name) || m.sheets[0]?.name || '';
        setActiveSheet(preferred);
        setStartRow(0);
        setStartCol(0);
        setJumpRowInput('1');
        onStatusRef.current?.('ready');
      })
      .catch((err) => {
        if (cancelled) return;
        const classified = classifyFileLoadError(err);
        if (classified.kind !== 'aborted') onErrorRef.current(classified);
      });

    return () => {
      cancelled = true;
      ctrl.abort();
    };
  }, [fileId, initialSheet]);

  // Load paginated row/col window whenever sheet or offsets change
  useEffect(() => {
    if (!meta || !activeSheet) return;
    let cancelled = false;
    const ctrl = new AbortController();
    setLoadingWindow(true);

    void fetchSpreadsheetRows(fileId, {
      sheet: activeSheet,
      startRow,
      rowCount: PAGE_ROW_SIZE,
      startCol,
      colCount: PAGE_COL_SIZE,
      signal: ctrl.signal,
    })
      .then((payload) => {
        if (cancelled) return;
        setRowsData(payload);
      })
      .catch((err) => {
        if (cancelled) return;
        const classified = classifyFileLoadError(err);
        if (classified.kind !== 'aborted') onErrorRef.current(classified);
      })
      .finally(() => {
        if (!cancelled) setLoadingWindow(false);
      });

    return () => {
      cancelled = true;
      ctrl.abort();
    };
  }, [fileId, meta, activeSheet, startRow, startCol]);

  const handleSelectSheet = (sheetName: string) => {
    setActiveSheet(sheetName);
    setStartRow(0);
    setStartCol(0);
    setJumpRowInput('1');
    setSelectedCell(null);
    onSheetChange?.(sheetName);
  };

  const runSearch = useCallback(async () => {
    const q = searchQuery.trim();
    if (!q) {
      setSearchMatches([]);
      setActiveMatchIdx(0);
      return;
    }
    setSearching(true);
    try {
      const res = await searchSpreadsheetRemote(fileId, q, activeSheet || undefined);
      setSearchMatches(res.matches);
      setActiveMatchIdx(0);
      if (res.matches.length > 0) {
        const first = res.matches[0];
        setActiveSheet(first.sheetName);
        setStartRow(Math.max(0, Math.floor(first.rowIndex / PAGE_ROW_SIZE) * PAGE_ROW_SIZE));
        setStartCol(Math.max(0, Math.floor(first.colIndex / PAGE_COL_SIZE) * PAGE_COL_SIZE));
      }
    } finally {
      setSearching(false);
    }
  }, [fileId, searchQuery, activeSheet]);

  const stepMatch = (delta: number) => {
    if (searchMatches.length === 0) return;
    const next = (activeMatchIdx + delta + searchMatches.length) % searchMatches.length;
    setActiveMatchIdx(next);
    const m = searchMatches[next];
    setActiveSheet(m.sheetName);
    setStartRow(Math.max(0, Math.floor(m.rowIndex / PAGE_ROW_SIZE) * PAGE_ROW_SIZE));
    setStartCol(Math.max(0, Math.floor(m.colIndex / PAGE_COL_SIZE) * PAGE_COL_SIZE));
  };

  const copySelectedCell = useCallback(() => {
    if (!selectedCell) return;
    const text = selectedCell.cell.v || selectedCell.cell.f || '';
    void navigator.clipboard?.writeText(text).then(() => {
      setCopiedNotice(true);
      setTimeout(() => setCopiedNotice(false), 1200);
    });
  }, [selectedCell]);

  const currentSheetMeta = meta?.sheets.find((s) => s.name === activeSheet) || meta?.sheets[0];
  const totalRows = rowsData?.totalRows ?? currentSheetMeta?.rowCount ?? 0;
  const totalCols = rowsData?.totalCols ?? currentSheetMeta?.colCount ?? 0;
  const endRow = Math.min(totalRows, startRow + (rowsData?.rows.length || PAGE_ROW_SIZE));
  const activeSearchMatch = searchMatches[activeMatchIdx];

  // Desktop keyboard shortcuts: Arrow cell movement, PageUp/PageDown row windows, Ctrl+C cell copy
  useEffect(() => {
    if (!rowsData) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        Boolean(target?.isContentEditable);
      if (inInput) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && selectedCell && !window.getSelection()?.toString()) {
        e.preventDefault();
        copySelectedCell();
        return;
      }

      if (e.key === 'PageDown') {
        if (startRow + PAGE_ROW_SIZE < totalRows) {
          e.preventDefault();
          const next = startRow + PAGE_ROW_SIZE;
          setStartRow(next);
          setJumpRowInput(String(next + 1));
        }
        return;
      }
      if (e.key === 'PageUp') {
        if (startRow > 0) {
          e.preventDefault();
          const next = Math.max(0, startRow - PAGE_ROW_SIZE);
          setStartRow(next);
          setJumpRowInput(String(next + 1));
        }
        return;
      }

      if (!selectedCell) return;
      let dr = 0;
      let dc = 0;
      if (e.key === 'ArrowDown') dr = 1;
      else if (e.key === 'ArrowUp') dr = -1;
      else if (e.key === 'ArrowRight') dc = 1;
      else if (e.key === 'ArrowLeft') dc = -1;
      else return;

      const nextRowIdx = selectedCell.rowIndex + dr;
      const nextColIdx = selectedCell.colIndex + dc;
      const localRow = nextRowIdx - startRow;
      const localCol = nextColIdx - startCol;
      if (localRow >= 0 && localRow < rowsData.rows.length && localCol >= 0 && localCol < PAGE_COL_SIZE) {
        e.preventDefault();
        const cellVal = rowsData.rows[localRow]?.cells?.[localCol] || { v: '', t: 'e' as const };
        setSelectedCell({
          rowIndex: nextRowIdx,
          colIndex: nextColIdx,
          ref: `${columnIndexToLetter(nextColIdx)}${nextRowIdx + 1}`,
          cell: cellVal,
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [rowsData, selectedCell, startRow, startCol, totalRows, copySelectedCell]);

  return (
    <div className="flex flex-col h-full w-full min-h-0">
      {/* Warning / Macro Safety Strip */}
      {meta && (meta.hasMacrosIgnored || meta.fidelity === 'simplified') && (
        <div
          className="px-3 py-1.5 border-b text-xs flex flex-wrap items-center gap-2 shrink-0"
          style={{
            borderColor: 'var(--pr-border)',
            backgroundColor: 'rgba(245, 158, 11, 0.1)',
          }}
        >
          {meta.hasMacrosIgnored ? (
            <ShieldAlert className="w-3.5 h-3.5 text-amber-500 shrink-0" />
          ) : (
            <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
          )}
          <span>{meta.warnings[0] || meta.fidelityNote}</span>
        </div>
      )}

      {/* Formula Bar & Row Window Navigation */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b text-xs shrink-0"
        style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
      >
        <div className="flex items-center gap-2 flex-1 min-w-[200px]">
          <span
            className="px-2 py-0.5 rounded border font-mono-tabular text-[11px] font-semibold shrink-0"
            style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
          >
            {selectedCell ? selectedCell.ref : 'A1'}
          </span>
          <div
            className="flex-1 min-w-0 truncate font-mono text-[11px] px-2 py-1 rounded border"
            style={{
              borderColor: 'var(--pr-border)',
              backgroundColor: 'var(--pr-panel-bg)',
              color: 'var(--pr-text-primary)',
            }}
            title={
              selectedCell
                ? selectedCell.cell.f
                  ? `Value: ${selectedCell.cell.v} | Formula: ${selectedCell.cell.f}`
                  : selectedCell.cell.v
                : 'Click any cell to inspect its calculated value and formula (Arrow keys to navigate, Ctrl+C to copy)'
            }
          >
            {selectedCell ? (
              selectedCell.cell.f ? (
                <>
                  <span style={{ color: 'var(--pr-accent)' }}>{selectedCell.cell.f}</span>
                  <span className="mx-2 opacity-50">&rarr;</span>
                  <span>{selectedCell.cell.v || '(empty)'}</span>
                </>
              ) : (
                selectedCell.cell.v || '(empty)'
              )
            ) : (
              <span style={{ color: 'var(--pr-text-muted)' }}>
                Tap a cell to inspect stored value &amp; formula
              </span>
            )}
          </div>
          {selectedCell && (
            <button
              type="button"
              onClick={copySelectedCell}
              className="pr-btn min-h-[32px] px-2 text-[11px] flex items-center gap-1 shrink-0"
              title="Copy selected cell value"
            >
              <Copy className="w-3 h-3" /> {copiedNotice ? 'Copied' : 'Copy'}
            </button>
          )}
        </div>

        {/* Paginated Row / Col Window Controls (Handles 100,000+ rows cleanly) */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={startRow <= 0 || loadingWindow}
            onClick={() => setStartRow((r) => Math.max(0, r - PAGE_ROW_SIZE))}
            className="pr-btn min-w-[32px] min-h-[32px] flex items-center justify-center disabled:opacity-40"
            aria-label="Previous rows"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const target = Math.max(1, Math.min(Math.max(1, totalRows), Number.parseInt(jumpRowInput, 10) || 1));
              setStartRow(target - 1);
            }}
            className="flex items-center gap-1"
          >
            <span className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
              Rows
            </span>
            <input
              type="text"
              inputMode="numeric"
              value={jumpRowInput}
              onChange={(e) => setJumpRowInput(e.target.value.replace(/\D/g, ''))}
              className="pr-input w-16 text-center py-0.5 text-[11px] font-mono-tabular"
              aria-label="Jump to row"
            />
            <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
              ({startRow + 1}–{endRow} / {totalRows.toLocaleString()})
            </span>
          </form>
          <button
            type="button"
            disabled={endRow >= totalRows || loadingWindow}
            onClick={() => setStartRow((r) => Math.min(Math.max(0, totalRows - 1), r + PAGE_ROW_SIZE))}
            className="pr-btn min-w-[32px] min-h-[32px] flex items-center justify-center disabled:opacity-40"
            aria-label="Next rows"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
          {totalCols > PAGE_COL_SIZE && (
            <div className="flex items-center gap-1 ml-1">
              <button
                type="button"
                disabled={startCol <= 0}
                onClick={() => setStartCol((c) => Math.max(0, c - PAGE_COL_SIZE))}
                className="pr-btn px-1.5 py-1 text-[10px] disabled:opacity-40"
              >
                &laquo; Cols
              </button>
              <button
                type="button"
                disabled={startCol + PAGE_COL_SIZE >= totalCols}
                onClick={() => setStartCol((c) => c + PAGE_COL_SIZE)}
                className="pr-btn px-1.5 py-1 text-[10px] disabled:opacity-40"
              >
                Cols &raquo;
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Search Bar */}
      {searchOpen && (
        <div
          className="flex flex-wrap items-center gap-2 px-3 py-1.5 border-b text-xs shrink-0"
          style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void runSearch();
            }}
            className="flex items-center gap-1.5 flex-1 max-w-md"
          >
            <Search className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--pr-text-muted)' }} />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search cells or formulas..."
              className="pr-input flex-1 px-2.5 py-1.5 text-xs"
              autoFocus
            />
            <button type="submit" disabled={searching} className="pr-btn-accent px-3 py-1.5 text-xs">
              {searching ? 'Searching...' : 'Find'}
            </button>
          </form>
          {searchMatches.length > 0 && (
            <div className="flex items-center gap-1.5 text-[11px] font-mono-tabular">
              <span>
                {activeMatchIdx + 1} / {searchMatches.length} ({activeSearchMatch?.cellRef})
              </span>
              <button type="button" onClick={() => stepMatch(-1)} className="pr-btn p-1">
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <button type="button" onClick={() => stepMatch(1)} className="pr-btn p-1">
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
          {onCloseSearch && (
            <button type="button" onClick={onCloseSearch} className="ml-auto pr-btn p-1">
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Spreadsheet Grid */}
      <div className="flex-1 overflow-auto min-h-0" style={{ backgroundColor: 'var(--pr-panel-bg)' }}>
        {!rowsData ? (
          <div className="h-full flex items-center justify-center text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
            Loading spreadsheet rows...
          </div>
        ) : (
          <table
            className="border-collapse w-max min-w-full font-mono-tabular"
            style={{ fontSize: `${Math.round(12 * Math.max(0.75, Math.min(1.6, zoom)))}px` }}
          >
            <thead className="sticky top-0 z-10" style={{ backgroundColor: 'var(--pr-panel-alt-bg)' }}>
              <tr>
                <th
                  className="sticky left-0 z-20 px-2.5 py-1.5 border text-right font-medium select-none"
                  style={{
                    borderColor: 'var(--pr-border)',
                    backgroundColor: 'var(--pr-panel-alt-bg)',
                    color: 'var(--pr-text-muted)',
                    minWidth: '52px',
                  }}
                >
                  #
                </th>
                {rowsData.headers.map((colLetter, idx) => (
                  <th
                    key={colLetter}
                    className="px-2.5 py-1.5 border text-left font-semibold select-none whitespace-nowrap"
                    style={{
                      borderColor: 'var(--pr-border)',
                      color: 'var(--pr-text-secondary)',
                      minWidth: '110px',
                    }}
                  >
                    {colLetter || columnIndexToLetter(startCol + idx)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rowsData.rows.map((row) => {
                const isFrozenHeader = row.rowIndex === 0 && (currentSheetMeta?.frozenRows || 0) > 0;
                return (
                  <tr
                    key={row.rowIndex}
                    className={isFrozenHeader ? 'font-semibold' : ''}
                    style={{
                      backgroundColor: isFrozenHeader ? 'var(--pr-panel-alt-bg)' : undefined,
                    }}
                  >
                    <td
                      className="sticky left-0 z-[5] px-2.5 py-1 border text-right select-none"
                      style={{
                        borderColor: 'var(--pr-border)',
                        backgroundColor: 'var(--pr-panel-alt-bg)',
                        color: 'var(--pr-text-muted)',
                      }}
                    >
                      {row.rowIndex + 1}
                    </td>
                    {rowsData.headers.map((_, cOffset) => {
                      const colIndex = startCol + cOffset;
                      const cell = row.cells[cOffset] || { v: '' };
                      const cellRef = `${columnIndexToLetter(colIndex)}${row.rowIndex + 1}`;
                      const isSelected =
                        selectedCell?.rowIndex === row.rowIndex && selectedCell?.colIndex === colIndex;
                      const isMatch =
                        activeSearchMatch?.rowIndex === row.rowIndex && activeSearchMatch?.colIndex === colIndex;
                      return (
                        <td
                          key={colIndex}
                          onClick={() => setSelectedCell({ rowIndex: row.rowIndex, colIndex, ref: cellRef, cell })}
                          className="px-2.5 py-1 border max-w-[320px] truncate cursor-pointer"
                          style={{
                            borderColor: isSelected ? 'var(--pr-accent)' : 'var(--pr-border)',
                            backgroundColor: isMatch
                              ? 'rgba(245, 158, 11, 0.28)'
                              : isSelected
                              ? 'var(--pr-accent-subtle-bg)'
                              : undefined,
                            textAlign: cell.t === 'n' ? 'right' : 'left',
                          }}
                          title={cell.f ? `${cell.v} (${cell.f})` : cell.v}
                        >
                          {cell.v}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Bottom Sheet Tabs */}
      {meta && meta.sheets.length > 0 && (
        <div
          className="flex items-center gap-1 px-2 py-1.5 border-t overflow-x-auto shrink-0"
          style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
        >
          {meta.sheets.map((sheet) => {
            const active = sheet.name === activeSheet;
            return (
              <button
                key={sheet.name}
                type="button"
                onClick={() => handleSelectSheet(sheet.name)}
                className={`px-3 py-1.5 rounded text-xs whitespace-nowrap cursor-pointer border shrink-0 ${
                  active ? 'pr-btn-accent font-semibold' : 'pr-btn'
                }`}
              >
                {sheet.name}
                <span className="ml-1.5 opacity-70 font-mono-tabular text-[10px]">
                  ({sheet.rowCount.toLocaleString()})
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default SpreadsheetReader;
