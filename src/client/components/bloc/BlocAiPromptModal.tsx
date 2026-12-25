import React, { useMemo, useRef, useState } from 'react';
import { BookOpen, Check, Copy, Download, Eye, EyeOff, Sparkles, X } from 'lucide-react';
import {
  BLOC_PORTABLE_FORMAT,
  BLOC_PORTABLE_SCHEMA_VERSION,
  buildBlocAiPrompt,
  getBlocFormatReferenceText,
  getMinimalKnownGoodBlocHtml,
} from '../../../shared/blocSchema';
import { useAccessibleDialog } from '../../hooks/useAccessibleDialog';

interface BlocAiPromptModalProps {
  open: boolean;
  onClose: () => void;
  initialTopic?: string;
  onToast?: (msg: string, tone?: 'info' | 'success' | 'error' | 'warning') => void;
}

export const BlocAiPromptModal: React.FC<BlocAiPromptModalProps> = ({
  open,
  onClose,
  initialTopic = '',
  onToast,
}) => {
  const [activeTab, setActiveTab] = useState<'prompt' | 'guide'>('prompt');
  const [topic, setTopic] = useState(initialTopic);
  const [diagramType, setDiagramType] = useState('Block diagram');
  const [detailLevel, setDetailLevel] = useState<'overview' | 'standard' | 'detailed'>('standard');
  const [language, setLanguage] = useState('');
  const [showExactPrompt, setShowExactPrompt] = useState(false);
  const [copied, setCopied] = useState(false);
  const [clipboardFallback, setClipboardFallback] = useState(false);
  const fallbackRef = useRef<HTMLTextAreaElement | null>(null);

  const { containerRef } = useAccessibleDialog({
    open,
    onClose,
    ariaLabel: 'Copy AI Prompt & Format Guide',
  });

  const promptText = useMemo(
    () =>
      buildBlocAiPrompt({
        topic: topic.trim() || undefined,
        diagramType: diagramType || undefined,
        detailLevel,
        language: language.trim() || undefined,
      }),
    [topic, diagramType, detailLevel, language]
  );

  const formatReference = useMemo(() => getBlocFormatReferenceText(), []);

  if (!open) return null;

  const handleCopyPrompt = async () => {
    setClipboardFallback(false);
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(promptText);
        setCopied(true);
        onToast?.('AI prompt copied to clipboard — paste it into any AI tool.', 'success');
        window.setTimeout(() => setCopied(false), 2600);
        return;
      }
      throw new Error('Clipboard API unavailable');
    } catch {
      // Honest Select & Copy fallback
      setShowExactPrompt(true);
      setClipboardFallback(true);
      onToast?.('Direct clipboard write was blocked. Select and copy the prompt below.', 'warning');
      window.setTimeout(() => {
        fallbackRef.current?.focus();
        fallbackRef.current?.select();
      }, 40);
    }
  };

  const handleDownloadMinimalSample = () => {
    const html = getMinimalKnownGoodBlocHtml();
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'procurator-bloc-minimal-sample.html';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    onToast?.('Downloaded minimal working Bloc HTML sample.', 'success');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(0, 0, 0, 0.55)' }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={containerRef}
        role="dialog"
        aria-modal="true"
        aria-label="Copy AI Prompt & Format Guide"
        className="w-full max-w-3xl max-h-[88vh] flex flex-col rounded-xl border shadow-2xl overflow-hidden"
        style={{
          backgroundColor: 'var(--pr-panel-bg)',
          borderColor: 'var(--pr-border)',
          color: 'var(--pr-text-primary)',
        }}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between gap-3 px-4 py-3 border-b shrink-0"
          style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles className="w-4 h-4 shrink-0" style={{ color: 'var(--pr-accent)' }} />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold truncate" style={{ color: 'var(--pr-heading)' }}>
                Copy AI Prompt &amp; Portable Format Guide
              </h2>
              <p className="text-[11px] truncate" style={{ color: 'var(--pr-text-secondary)' }}>
                Generate charts with any external AI tool and import them cleanly into Bloc ({BLOC_PORTABLE_FORMAT} v
                {BLOC_PORTABLE_SCHEMA_VERSION})
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="pr-icon-btn"
            aria-label="Close AI Prompt modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div
          className="flex items-center gap-1 px-4 pt-2 border-b shrink-0"
          style={{ borderColor: 'var(--pr-border)' }}
        >
          <button
            type="button"
            onClick={() => setActiveTab('prompt')}
            className="px-3 py-1.5 text-xs font-medium border-b-2 transition-colors cursor-pointer"
            style={{
              borderColor: activeTab === 'prompt' ? 'var(--pr-accent)' : 'transparent',
              color: activeTab === 'prompt' ? 'var(--pr-heading)' : 'var(--pr-text-secondary)',
            }}
          >
            AI Prompt Builder
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('guide')}
            className="px-3 py-1.5 text-xs font-medium border-b-2 transition-colors cursor-pointer flex items-center gap-1.5"
            style={{
              borderColor: activeTab === 'guide' ? 'var(--pr-accent)' : 'transparent',
              color: activeTab === 'guide' ? 'var(--pr-heading)' : 'var(--pr-text-secondary)',
            }}
          >
            <BookOpen className="w-3.5 h-3.5" />
            Format Guide &amp; Sample
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {activeTab === 'prompt' ? (
            <>
              <div
                className="rounded-lg border p-3 text-xs leading-relaxed"
                style={{
                  backgroundColor: 'var(--pr-panel-alt-bg)',
                  borderColor: 'var(--pr-border)',
                  color: 'var(--pr-text-secondary)',
                }}
              >
                Click <strong style={{ color: 'var(--pr-heading)' }}>Copy AI Prompt</strong> below, paste it into ChatGPT,
                Claude, Gemini, or any AI assistant, then save or paste the returned <code className="font-mono">.html</code>{' '}
                file into <strong style={{ color: 'var(--pr-heading)' }}>Import Chart</strong>. No personal workspace data is
                included in the prompt.
              </div>

              {/* Optional Prompt Builder Fields */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    Topic (optional — leave blank to type your topic in the AI chat)
                  </label>
                  <input
                    type="text"
                    value={topic}
                    onChange={(e) => setTopic(e.target.value)}
                    placeholder="e.g., Closed-loop PID motor speed controller, HTTP request lifecycle, Cell respiration..."
                    className="pr-input w-full px-3 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    Diagram Type
                  </label>
                  <select
                    value={diagramType}
                    onChange={(e) => setDiagramType(e.target.value)}
                    className="pr-input w-full px-2.5 py-1.5 text-xs"
                  >
                    <option value="Block diagram">Block diagram</option>
                    <option value="Control system">Control system (feedback loop)</option>
                    <option value="Flowchart / Decision tree">Flowchart / Decision tree</option>
                    <option value="System architecture">System architecture</option>
                    <option value="Concept map / Study summary">Concept map / Study summary</option>
                    <option value="Signal processing pipeline">Signal processing pipeline</option>
                    <option value="Project dependency graph">Project dependency graph</option>
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-medium mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                      Detail Level
                    </label>
                    <select
                      value={detailLevel}
                      onChange={(e) => setDetailLevel(e.target.value as 'overview' | 'standard' | 'detailed')}
                      className="pr-input w-full px-2.5 py-1.5 text-xs"
                    >
                      <option value="overview">Overview</option>
                      <option value="standard">Standard</option>
                      <option value="detailed">Detailed</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                      Language (optional)
                    </label>
                    <input
                      type="text"
                      value={language}
                      onChange={(e) => setLanguage(e.target.value)}
                      placeholder="English, Tamil..."
                      className="pr-input w-full px-2.5 py-1.5 text-xs"
                    />
                  </div>
                </div>
              </div>

              {/* Exact Prompt Preview Toggle */}
              <div className="flex items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowExactPrompt((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer hover:underline"
                  style={{ color: 'var(--pr-link)' }}
                >
                  {showExactPrompt ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  {showExactPrompt ? 'Hide Exact Prompt' : 'View Exact Prompt'}
                </button>
                <span className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                  {promptText.length.toLocaleString()} characters · Live schema v{BLOC_PORTABLE_SCHEMA_VERSION}
                </span>
              </div>

              {(showExactPrompt || clipboardFallback) && (
                <div className="space-y-1.5">
                  {clipboardFallback && (
                    <div className="text-xs font-medium" style={{ color: 'var(--pr-warning)' }}>
                      Press Ctrl+C (or Cmd+C) to copy the selected prompt text below:
                    </div>
                  )}
                  <textarea
                    ref={fallbackRef}
                    readOnly
                    value={promptText}
                    rows={14}
                    onFocus={(e) => e.currentTarget.select()}
                    className="pr-input w-full p-3 font-mono text-[11px] leading-relaxed resize-y"
                  />
                </div>
              )}
            </>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                  Authoritative portable schema validated directly by Bloc&apos;s importer (zero external dependencies).
                </p>
                <button
                  type="button"
                  onClick={handleDownloadMinimalSample}
                  className="pr-btn text-xs px-3 py-1.5 inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download Minimal HTML Sample
                </button>
              </div>
              <pre
                className="p-3 rounded-lg border font-mono text-[11px] leading-relaxed overflow-x-auto whitespace-pre-wrap"
                style={{
                  backgroundColor: 'var(--pr-panel-alt-bg)',
                  borderColor: 'var(--pr-border)',
                  color: 'var(--pr-text-primary)',
                }}
              >
                {formatReference}
              </pre>
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          className="flex items-center justify-between gap-2 px-4 py-3 border-t shrink-0"
          style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
        >
          <button
            type="button"
            onClick={handleDownloadMinimalSample}
            className="pr-btn text-xs px-3 py-1.5 inline-flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            Sample HTML
          </button>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} className="pr-btn text-xs px-3 py-1.5">
              Close
            </button>
            <button
              type="button"
              onClick={() => void handleCopyPrompt()}
              className="pr-btn pr-btn-primary text-xs px-4 py-1.5 inline-flex items-center gap-1.5"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied!' : 'Copy AI Prompt'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
