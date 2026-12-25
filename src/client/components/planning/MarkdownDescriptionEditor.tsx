import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bold,
  Check,
  CheckSquare,
  Eye,
  Heading2,
  Heading3,
  Italic,
  Link2,
  List,
  ListOrdered,
  Pencil,
} from 'lucide-react';
import {
  isSafeHttpUrl,
  parseMarkdownBlocks,
  toggleChecklistLineInMarkdown,
  tokenizeInlineMarkdown,
} from '../../../shared/markdownLight';

interface MarkdownDescriptionViewProps {
  markdown: string;
  onToggleChecklist?: (updatedMarkdown: string) => void;
  compact?: boolean;
  emptyText?: string;
}

const renderInlineTokens = (line: string) => {
  const tokens = tokenizeInlineMarkdown(line);
  return tokens.map((tok, idx) => {
    if (tok.type === 'bold') {
      return (
        <strong key={idx} className="font-semibold" style={{ color: 'var(--pr-heading)' }}>
          {tok.text}
        </strong>
      );
    }
    if (tok.type === 'italic') {
      return (
        <em key={idx} className="italic">
          {tok.text}
        </em>
      );
    }
    if (tok.type === 'code') {
      return (
        <code
          key={idx}
          className="px-1 py-0.5 rounded text-[11px] font-mono"
          style={{ backgroundColor: 'var(--pr-panel-alt-bg)', color: 'var(--pr-accent)' }}
        >
          {tok.text}
        </code>
      );
    }
    if (tok.type === 'link' && tok.href) {
      return (
        <a
          key={idx}
          href={tok.href}
          target="_blank"
          rel="noopener noreferrer"
          className="underline hover:opacity-80 break-all"
          style={{ color: 'var(--pr-accent)' }}
          onClick={(e) => e.stopPropagation()}
        >
          {tok.text}
        </a>
      );
    }
    return <React.Fragment key={idx}>{tok.text}</React.Fragment>;
  });
};

export const MarkdownDescriptionView: React.FC<MarkdownDescriptionViewProps> = ({
  markdown,
  onToggleChecklist,
  compact = false,
  emptyText,
}) => {
  const blocks = useMemo(() => parseMarkdownBlocks(markdown || ''), [markdown]);

  if (!blocks.length) {
    return emptyText ? (
      <p className="text-xs italic" style={{ color: 'var(--pr-text-muted)' }}>
        {emptyText}
      </p>
    ) : null;
  }

  const textClass = compact ? 'text-xs leading-relaxed' : 'text-[13px] leading-relaxed';

  return (
    <div className={`space-y-1.5 ${textClass}`} style={{ color: 'var(--pr-text-primary)' }}>
      {blocks.map((block, bIdx) => {
        if (block.type === 'h1') {
          return (
            <h4 key={bIdx} className="text-sm font-bold pt-1" style={{ color: 'var(--pr-heading)' }}>
              {renderInlineTokens(block.text || '')}
            </h4>
          );
        }
        if (block.type === 'h2') {
          return (
            <h5 key={bIdx} className="text-[13px] font-semibold pt-0.5" style={{ color: 'var(--pr-heading)' }}>
              {renderInlineTokens(block.text || '')}
            </h5>
          );
        }
        if (block.type === 'h3') {
          return (
            <h6 key={bIdx} className="text-xs font-semibold uppercase tracking-wide pt-0.5" style={{ color: 'var(--pr-text-secondary)' }}>
              {renderInlineTokens(block.text || '')}
            </h6>
          );
        }
        if (block.type === 'ul') {
          return (
            <ul key={bIdx} className="list-disc pl-5 space-y-0.5">
              {(block.items || []).map((item, iIdx) => (
                <li key={iIdx}>{renderInlineTokens(item.text)}</li>
              ))}
            </ul>
          );
        }
        if (block.type === 'ol') {
          return (
            <ol key={bIdx} className="list-decimal pl-5 space-y-0.5">
              {(block.items || []).map((item, iIdx) => (
                <li key={iIdx}>{renderInlineTokens(item.text)}</li>
              ))}
            </ol>
          );
        }
        if (block.type === 'checklist') {
          return (
            <div key={bIdx} className="space-y-1">
              {(block.items || []).map((item, iIdx) => (
                <label
                  key={iIdx}
                  className="flex items-start gap-2 cursor-pointer select-none"
                  onClick={(e) => e.stopPropagation()}
                >
                  <input
                    type="checkbox"
                    checked={Boolean(item.checked)}
                    disabled={!onToggleChecklist}
                    onChange={() => {
                      if (!onToggleChecklist) return;
                      onToggleChecklist(toggleChecklistLineInMarkdown(markdown, item.lineIndex));
                    }}
                    className="mt-0.5 accent-[var(--pr-accent)]"
                  />
                  <span
                    className={item.checked ? 'line-through opacity-65' : ''}
                    style={{ color: item.checked ? 'var(--pr-text-secondary)' : 'var(--pr-text-primary)' }}
                  >
                    {renderInlineTokens(item.text)}
                  </span>
                </label>
              ))}
            </div>
          );
        }
        return (
          <p key={bIdx} className="whitespace-pre-wrap break-words">
            {renderInlineTokens(block.text || '')}
          </p>
        );
      })}
    </div>
  );
};

interface MarkdownDescriptionEditorProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  minRows?: number;
  onAutoSave?: (value: string) => Promise<void> | void;
  autoSaveDelayMs?: number;
}

export const MarkdownDescriptionEditor: React.FC<MarkdownDescriptionEditorProps> = ({
  value,
  onChange,
  placeholder = 'Add details, headings, checklists, or links (https://...)...',
  minRows = 5,
  onAutoSave,
  autoSaveDelayMs = 1200,
}) => {
  const [mode, setMode] = useState<'edit' | 'preview'>('edit');
  const [showLinkBar, setShowLinkBar] = useState(false);
  const [linkLabel, setLinkLabel] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [linkErr, setLinkErr] = useState('');
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const lastSavedRef = useRef<string>(value);

  useEffect(() => {
    if (!onAutoSave) return;
    if (value === lastSavedRef.current) return;
    setSaveState('saving');
    const timer = window.setTimeout(async () => {
      try {
        await onAutoSave(value);
        lastSavedRef.current = value;
        setSaveState('saved');
      } catch {
        setSaveState('idle');
      }
    }, autoSaveDelayMs);
    return () => window.clearTimeout(timer);
  }, [value, onAutoSave, autoSaveDelayMs]);

  const wrapSelection = (before: string, after = '', defaultText = 'text') => {
    const el = textareaRef.current;
    if (!el) {
      onChange(`${value}${before}${defaultText}${after}`);
      return;
    }
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = value.slice(start, end) || defaultText;
    const next = value.slice(0, start) + before + selected + after + value.slice(end);
    onChange(next);
    window.requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + before.length, start + before.length + selected.length);
    });
  };

  const prefixLine = (prefix: string) => {
    const el = textareaRef.current;
    if (!el) {
      onChange(value ? `${value}\n${prefix}` : prefix);
      return;
    }
    const start = el.selectionStart;
    const lineStart = value.lastIndexOf('\n', start - 1) + 1;
    const next = value.slice(0, lineStart) + prefix + value.slice(lineStart);
    onChange(next);
    window.requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + prefix.length, start + prefix.length);
    });
  };

  const insertLink = () => {
    const trimmedUrl = linkUrl.trim();
    if (!isSafeHttpUrl(trimmedUrl)) {
      setLinkErr('Enter a valid http:// or https:// URL');
      return;
    }
    const label = linkLabel.trim() || trimmedUrl;
    wrapSelection(`[${label}](`, ')', trimmedUrl);
    setLinkLabel('');
    setLinkUrl('');
    setLinkErr('');
    setShowLinkBar(false);
  };

  return (
    <div
      className="rounded-lg border overflow-hidden"
      style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
    >
      {/* Toolbar */}
      <div
        className="flex flex-wrap items-center justify-between gap-1 px-2 py-1.5 border-b"
        style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
      >
        <div className="flex flex-wrap items-center gap-0.5">
          <button
            type="button"
            className="p-1.5 rounded hover:opacity-80"
            style={{ color: 'var(--pr-text-secondary)' }}
            title="Heading 2"
            onClick={() => {
              setMode('edit');
              prefixLine('## ');
            }}
          >
            <Heading2 size={14} />
          </button>
          <button
            type="button"
            className="p-1.5 rounded hover:opacity-80"
            style={{ color: 'var(--pr-text-secondary)' }}
            title="Heading 3"
            onClick={() => {
              setMode('edit');
              prefixLine('### ');
            }}
          >
            <Heading3 size={14} />
          </button>
          <button
            type="button"
            className="p-1.5 rounded hover:opacity-80"
            style={{ color: 'var(--pr-text-secondary)' }}
            title="Bold"
            onClick={() => {
              setMode('edit');
              wrapSelection('**', '**', 'bold text');
            }}
          >
            <Bold size={14} />
          </button>
          <button
            type="button"
            className="p-1.5 rounded hover:opacity-80"
            style={{ color: 'var(--pr-text-secondary)' }}
            title="Italic"
            onClick={() => {
              setMode('edit');
              wrapSelection('*', '*', 'italic text');
            }}
          >
            <Italic size={14} />
          </button>
          <button
            type="button"
            className="p-1.5 rounded hover:opacity-80"
            style={{ color: 'var(--pr-text-secondary)' }}
            title="Bullet list"
            onClick={() => {
              setMode('edit');
              prefixLine('- ');
            }}
          >
            <List size={14} />
          </button>
          <button
            type="button"
            className="p-1.5 rounded hover:opacity-80"
            style={{ color: 'var(--pr-text-secondary)' }}
            title="Numbered list"
            onClick={() => {
              setMode('edit');
              prefixLine('1. ');
            }}
          >
            <ListOrdered size={14} />
          </button>
          <button
            type="button"
            className="p-1.5 rounded hover:opacity-80"
            style={{ color: 'var(--pr-text-secondary)' }}
            title="Checklist item"
            onClick={() => {
              setMode('edit');
              prefixLine('- [ ] ');
            }}
          >
            <CheckSquare size={14} />
          </button>
          <button
            type="button"
            className="p-1.5 rounded hover:opacity-80"
            style={{ color: showLinkBar ? 'var(--pr-accent)' : 'var(--pr-text-secondary)' }}
            title="Insert hyperlink"
            onClick={() => {
              setMode('edit');
              setShowLinkBar((prev) => !prev);
              setLinkErr('');
            }}
          >
            <Link2 size={14} />
          </button>
        </div>

        <div className="flex items-center gap-2">
          {onAutoSave && saveState !== 'idle' && (
            <span className="text-[11px] flex items-center gap-1" style={{ color: 'var(--pr-text-muted)' }}>
              {saveState === 'saving' ? (
                'Autosaving...'
              ) : (
                <>
                  <Check size={11} style={{ color: 'var(--pr-success)' }} /> Saved
                </>
              )}
            </span>
          )}
          <div className="flex rounded overflow-hidden border" style={{ borderColor: 'var(--pr-border)' }}>
            <button
              type="button"
              className="px-2 py-0.5 text-[11px] font-medium flex items-center gap-1"
              style={{
                backgroundColor: mode === 'edit' ? 'var(--pr-accent)' : 'transparent',
                color: mode === 'edit' ? '#FFFFFF' : 'var(--pr-text-secondary)',
              }}
              onClick={() => setMode('edit')}
            >
              <Pencil size={11} /> Write
            </button>
            <button
              type="button"
              className="px-2 py-0.5 text-[11px] font-medium flex items-center gap-1"
              style={{
                backgroundColor: mode === 'preview' ? 'var(--pr-accent)' : 'transparent',
                color: mode === 'preview' ? '#FFFFFF' : 'var(--pr-text-secondary)',
              }}
              onClick={() => setMode('preview')}
            >
              <Eye size={11} /> Preview
            </button>
          </div>
        </div>
      </div>

      {/* Inline Link Insertion Bar */}
      {showLinkBar && (
        <div
          className="px-2.5 py-2 border-b flex flex-wrap items-center gap-1.5"
          style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
        >
          <input
            className="pr-input text-xs py-1 flex-1 min-w-[120px]"
            placeholder="Link label (optional)"
            value={linkLabel}
            onChange={(e) => setLinkLabel(e.target.value)}
          />
          <input
            className="pr-input text-xs py-1 flex-[2] min-w-[180px]"
            placeholder="https://example.com"
            value={linkUrl}
            onChange={(e) => {
              setLinkUrl(e.target.value);
              setLinkErr('');
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                insertLink();
              }
            }}
          />
          <button type="button" className="pr-btn-accent text-xs py-1 px-2.5" onClick={insertLink}>
            Insert
          </button>
          {linkErr && (
            <span className="w-full text-[11px]" style={{ color: 'var(--pr-error)' }}>
              {linkErr}
            </span>
          )}
        </div>
      )}

      {/* Editor or Preview */}
      {mode === 'edit' ? (
        <textarea
          ref={textareaRef}
          className="w-full p-2.5 text-[13px] bg-transparent outline-none resize-y leading-relaxed"
          style={{ color: 'var(--pr-text-primary)', minHeight: `${minRows * 22}px` }}
          rows={minRows}
          placeholder={placeholder}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : (
        <div className="p-3 min-h-[110px]">
          <MarkdownDescriptionView
            markdown={value}
            onToggleChecklist={(updated) => onChange(updated)}
            emptyText="Nothing to preview yet."
          />
        </div>
      )}
    </div>
  );
};
