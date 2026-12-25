import React, { useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Download,
  EyeOff,
  Maximize2,
  Minimize2,
  Table as TableIcon,
  BarChart2,
  X,
} from 'lucide-react';
import { exportChartAsPng, exportChartAsSvg } from '../../utils/chartExport';

interface ChartCardProps {
  id?: string;
  title: string;
  subtitle?: string;
  rangeLabel: string;
  scopeLabel?: string;
  headerRight?: React.ReactNode;
  children: React.ReactNode;
  tableView?: React.ReactNode;
  empty?: boolean;
  emptyMessage?: string;
  className?: string;
  minHeight?: number;
  exportFilename?: string;
  // Optional widget layout customization controls
  canCustomize?: boolean;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  onHide?: () => void;
  onToast?: (msg: string, tone?: 'success' | 'info' | 'error') => void;
}

export const ChartCard: React.FC<ChartCardProps> = ({
  id,
  title,
  subtitle,
  rangeLabel,
  scopeLabel,
  headerRight,
  children,
  tableView,
  empty = false,
  emptyMessage = 'No recorded activity in the selected period.',
  className = '',
  minHeight = 250,
  exportFilename,
  canCustomize = false,
  canMoveUp = false,
  canMoveDown = false,
  onMoveUp,
  onMoveDown,
  onHide,
  onToast,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [showTable, setShowTable] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [showExportMenu, setShowExportMenu] = useState(false);

  const safeSlug = (exportFilename || title)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');

  const handleExportSvg = () => {
    setShowExportMenu(false);
    const ok = exportChartAsSvg(containerRef.current, `procurator-${safeSlug}`);
    if (onToast) {
      onToast(ok ? 'Exported chart as SVG' : 'No SVG chart available to export', ok ? 'success' : 'error');
    }
  };

  const handleExportPng = async () => {
    setShowExportMenu(false);
    const ok = await exportChartAsPng(containerRef.current, `procurator-${safeSlug}`);
    if (onToast) {
      onToast(ok ? 'Exported chart as PNG' : 'No chart available to export as PNG', ok ? 'success' : 'error');
    }
  };

  const renderBody = (isModal: boolean) => (
    <div
      ref={isModal ? undefined : containerRef}
      style={{ minHeight: isModal ? 420 : minHeight }}
      className="w-full flex flex-col justify-center"
    >
      {empty ? (
        <div
          className="flex flex-col items-center justify-center text-center py-10 px-4 rounded-lg border border-dashed"
          style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-muted)' }}
        >
          <p className="text-xs font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
            {emptyMessage}
          </p>
        </div>
      ) : showTable && tableView ? (
        <div className="overflow-auto max-h-72 text-xs">{tableView}</div>
      ) : (
        children
      )}
    </div>
  );

  return (
    <>
      <section
        id={id}
        className={`pr-panel p-4 flex flex-col gap-3 print-avoid-break ${className}`}
        aria-label={title}
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h3
              className="text-sm font-semibold leading-snug truncate"
              style={{ color: 'var(--pr-heading)' }}
              title={title}
            >
              {title}
            </h3>
            <p className="text-[11px] mt-0.5 truncate" style={{ color: 'var(--pr-text-muted)' }}>
              <span>{rangeLabel}</span>
              {scopeLabel ? <span> · {scopeLabel}</span> : null}
              {subtitle ? <span> · {subtitle}</span> : null}
            </p>
          </div>

          <div className="flex items-center gap-1 shrink-0 no-print">
            {headerRight}
            {tableView && !empty && (
              <button
                type="button"
                className="pr-icon-btn"
                title={showTable ? 'Show chart view' : 'Show accessible table view'}
                aria-label={showTable ? `Show chart for ${title}` : `Show data table for ${title}`}
                onClick={() => setShowTable((v) => !v)}
              >
                {showTable ? <BarChart2 className="w-3.5 h-3.5" /> : <TableIcon className="w-3.5 h-3.5" />}
              </button>
            )}
            {!empty && !showTable && (
              <div className="relative">
                <button
                  type="button"
                  className="pr-icon-btn"
                  title="Export chart (SVG / PNG)"
                  aria-label={`Export ${title}`}
                  onClick={() => setShowExportMenu((v) => !v)}
                >
                  <Download className="w-3.5 h-3.5" />
                </button>
                {showExportMenu && (
                  <div
                    className="absolute right-0 mt-1 w-32 rounded-lg border py-1 z-30 shadow-lg"
                    style={{ backgroundColor: 'var(--pr-dropdown-bg)', borderColor: 'var(--pr-border)' }}
                  >
                    <button
                      type="button"
                      onClick={handleExportSvg}
                      className="w-full text-left px-3 py-1.5 text-xs hover:opacity-80"
                      style={{ color: 'var(--pr-text-primary)' }}
                    >
                      Export SVG
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleExportPng()}
                      className="w-full text-left px-3 py-1.5 text-xs hover:opacity-80"
                      style={{ color: 'var(--pr-text-primary)' }}
                    >
                      Export PNG
                    </button>
                  </div>
                )}
              </div>
            )}
            <button
              type="button"
              className="pr-icon-btn"
              title="Expand chart"
              aria-label={`Expand ${title}`}
              onClick={() => setExpanded(true)}
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
            {canCustomize && (
              <>
                <button
                  type="button"
                  className="pr-icon-btn"
                  disabled={!canMoveUp}
                  title="Move card up"
                  aria-label={`Move ${title} up`}
                  onClick={onMoveUp}
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  className="pr-icon-btn"
                  disabled={!canMoveDown}
                  title="Move card down"
                  aria-label={`Move ${title} down`}
                  onClick={onMoveDown}
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  className="pr-icon-btn"
                  title="Hide optional chart"
                  aria-label={`Hide ${title}`}
                  onClick={onHide}
                >
                  <EyeOff className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>
        </div>

        {renderBody(false)}
      </section>

      {expanded && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-6 pr-modal-backdrop no-print"
          role="dialog"
          aria-modal="true"
          aria-label={`Expanded view: ${title}`}
          onClick={() => setExpanded(false)}
        >
          <div
            className="pr-modal-panel w-full max-w-5xl max-h-[88vh] flex flex-col p-5 gap-3 overflow-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold" style={{ color: 'var(--pr-heading)' }}>
                  {title}
                </h2>
                <p className="text-xs mt-0.5" style={{ color: 'var(--pr-text-muted)' }}>
                  {rangeLabel}
                  {scopeLabel ? ` · ${scopeLabel}` : ''}
                  {subtitle ? ` · ${subtitle}` : ''}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                {!empty && (
                  <>
                    <button type="button" className="pr-btn text-xs" onClick={handleExportSvg}>
                      SVG
                    </button>
                    <button type="button" className="pr-btn text-xs" onClick={() => void handleExportPng()}>
                      PNG
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className="pr-icon-btn"
                  onClick={() => setExpanded(false)}
                  aria-label="Close expanded chart"
                >
                  {expanded ? <Minimize2 className="w-4 h-4" /> : <X className="w-4 h-4" />}
                </button>
              </div>
            </div>
            {renderBody(true)}
          </div>
        </div>
      )}
    </>
  );
};
