import { escapeHtml, isSafeHttpUrl, sanitizeHtmlSafe } from './domainLogic';
import {
  astElementTextContent,
  astHasClass,
  escapeAttrValue,
  escapeTextContent,
  findDescendantInAst,
  parseHtmlToAst,
  type AstElementNode,
  type AstNode,
} from './htmlAst';
import {
  decodeBase64DataUrlSafely,
  inspectImageBinary,
  NOTE_PASTE_MAX_HTML_CHARS,
  NOTE_PASTE_MAX_IMAGES,
  NOTE_PASTE_MAX_TOTAL_BYTES,
  NOTE_PASTE_MAX_TOTAL_PIXELS,
  type AllowedRasterImageMime,
} from './imageValidation';
import {
  formatInlineMarkdownAndMath,
  isStandaloneMathExpression,
  normalizeLatexSource,
  processPastedClipboard,
  renderLatexToHtml,
  tokenizeTextWithMath,
  validateLatex,
  type MathPasteMode,
} from './intelligentPaste';

export type ImageSourceScheme = 'data_url' | 'blob_url' | 'http_url' | 'file_url' | 'invalid';

export interface PasteImageSlot {
  slotId: string;
  index: number;
  scheme: ImageSourceScheme;
  alt: string;
  displayWidth?: number;
  displayHeight?: number;
  status: 'ready' | 'invalid' | 'unrecoverable';
  bytes?: Uint8Array;
  mimeType?: AllowedRasterImageMime;
  naturalWidth?: number;
  naturalHeight?: number;
  byteLength?: number;
  extension?: string;
  errorCode?: string;
  errorMessage?: string;
  remoteUrl?: string;
}

export interface RichHtmlParseResult {
  pasteId: string;
  htmlWithSlots: string;
  plainTextHtml: string;
  rawText: string;
  slots: PasteImageSlot[];
  validFormulasCount: number;
  invalidFormulasCount: number;
  hasMath: boolean;
  hasRichStructure: boolean;
  schemeCounts: Record<ImageSourceScheme, number>;
  failureCategories: Record<string, number>;
  truncatedHtml: boolean;
}

export type SlotResolution =
  | {
      kind: 'uploaded';
      fileId: string;
      url: string;
      naturalWidth: number;
      naturalHeight: number;
      displayWidth?: number;
      alt: string;
      retryableBytes?: Uint8Array;
    }
  | {
      kind: 'placeholder';
      slotId: string;
      alt: string;
      reasonCode: string;
      message: string;
      retryable?: boolean;
      remoteUrl?: string;
    };

export interface PasteDebugSummary {
  types: string[];
  htmlLength: number;
  fileCount: number;
  imgCount: number;
  schemeCounts: Record<ImageSourceScheme, number>;
  importedCount: number;
  failureCategories: Record<string, number>;
}

const SKIP_SUBTREE_TAGS = new Set([
  'style',
  'iframe',
  'object',
  'embed',
  'form',
  'meta',
  'link',
  'base',
  'applet',
  'template',
  'noscript',
  'svg',
  'canvas',
  'video',
  'audio',
  'input',
  'button',
  'textarea',
  'select',
]);

const STRUCTURAL_HTML_TAGS = new Set([
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'p',
  'ul',
  'ol',
  'li',
  'blockquote',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'caption',
  'pre',
  'code',
  'hr',
  'strong',
  'em',
  'a',
  'figure',
  'figcaption',
]);

function makePasteId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `prp_${globalThis.crypto.randomUUID().replace(/-/g, '')}`;
  }
  return `prp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function classifyImageScheme(src: string): ImageSourceScheme {
  const trimmed = src.trim();
  const normalized = trimmed.replace(/[\s\u0000-\u001f]+/g, '').toLowerCase();
  if (normalized.startsWith('data:')) return 'data_url';
  if (normalized.startsWith('blob:')) return 'blob_url';
  if (normalized.startsWith('https://') || normalized.startsWith('http://')) return 'http_url';
  if (normalized.startsWith('file:')) return 'file_url';
  return 'invalid';
}

function parseBoundedDimension(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!/^\d+(?:\.\d+)?(?:px)?$/i.test(trimmed)) return undefined;
  const num = Math.round(parseFloat(trimmed));
  if (!Number.isFinite(num) || num < 24 || num > 1200) return undefined;
  return num;
}

function isHiddenTrackingImage(el: AstElementNode): boolean {
  const style = (el.attrs.style || '').toLowerCase();
  if (/display\s*:\s*none|visibility\s*:\s*hidden/.test(style)) return true;
  if (Object.prototype.hasOwnProperty.call(el.attrs, 'hidden')) return true;
  const wRaw = el.attrs.width;
  const hRaw = el.attrs.height;
  if ((wRaw === '0' || hRaw === '0') && !(el.attrs.src || '').trim().toLowerCase().startsWith('data:image/')) {
    return true;
  }
  return false;
}

function renderAndTrackMath(
  latex: string,
  displayMode: boolean,
  counters: { valid: number; invalid: number },
  rawFallback?: string
): string {
  const norm = normalizeLatexSource(latex, displayMode);
  const v = validateLatex(norm.latex, displayMode);
  if (v.valid) counters.valid++;
  else counters.invalid++;
  return renderLatexToHtml(latex, displayMode, 'center', rawFallback ?? latex);
}

function extractMathTexFromAstElement(el: AstElementNode): { latex: string; displayMode: boolean } | null {
  const isDisplay =
    astHasClass(el, 'katex-display') ||
    astHasClass(el, 'pr-math-block') ||
    astHasClass(el, 'math-block') ||
    astHasClass(el, 'MathJax_Display') ||
    el.attrs['data-display'] === '1' ||
    el.attrs.display === 'true' ||
    el.attrs.display === 'block' ||
    el.attrs.jax === 'display' ||
    (el.tag === 'div' && (Boolean(el.attrs['data-math']) || Boolean(el.attrs['data-tex'])));

  const ann = findDescendantInAst(
    el,
    (child) =>
      child.tag === 'annotation' &&
      (child.attrs.encoding || '').toLowerCase().includes('x-tex')
  );
  const rawLatex = (
    (ann ? astElementTextContent(ann) : '') ||
    el.attrs['data-latex'] ||
    el.attrs['data-math'] ||
    el.attrs['data-tex'] ||
    ''
  ).trim();

  if (rawLatex) {
    return { latex: rawLatex, displayMode: isDisplay };
  }
  return null;
}

/**
 * Extracts readable fallback text from a KaTeX/MathML node when TeX annotations were stripped,
 * preferring visual .katex-html or readable text without duplicating .katex-mathml.
 */
function extractReadableMathFallbackText(el: AstElementNode): string {
  const visual = findDescendantInAst(el, (c) => astHasClass(c, 'katex-html'));
  if (visual) {
    return astElementTextContent(visual).replace(/\s+/g, ' ').trim();
  }
  // Walk omitting .katex-mathml / .MJX_Assistive_MathML
  const collect = (node: AstNode): string => {
    if (node.type === 'text') return node.text;
    if (astHasClass(node, 'katex-mathml') || astHasClass(node, 'MJX_Assistive_MathML')) {
      return '';
    }
    return node.children.map(collect).join('');
  };
  return collect(el).replace(/\s+/g, ' ').trim();
}

export function buildRecoverableImagePlaceholderHtml(opts: {
  slotId: string;
  alt: string;
  reasonCode: string;
  message: string;
  retryable?: boolean;
  remoteUrl?: string;
}): string {
  const altClean = opts.alt.trim() || 'Missing image';
  const safeRemoteUrl = opts.remoteUrl && isSafeHttpUrl(opts.remoteUrl) ? opts.remoteUrl.trim() : '';
  const retryBtn = opts.retryable
    ? `<button type="button" class="pr-paste-ph-btn" data-pr-ph-action="retry" data-pr-slot-id="${escapeAttrValue(
        opts.slotId
      )}">Retry</button>`
    : '';
  const remoteBtns = safeRemoteUrl
    ? `<button type="button" class="pr-paste-ph-btn pr-paste-ph-btn-primary" data-pr-ph-action="import-remote" data-pr-slot-id="${escapeAttrValue(
        opts.slotId
      )}" data-pr-remote-url="${escapeAttrValue(safeRemoteUrl)}">Import image</button>` +
      `<button type="button" class="pr-paste-ph-btn" data-pr-ph-action="keep-link" data-pr-slot-id="${escapeAttrValue(
        opts.slotId
      )}" data-pr-remote-url="${escapeAttrValue(safeRemoteUrl)}">Keep as link</button>`
    : '';
  const remoteAttr = safeRemoteUrl ? ` data-pr-remote-url="${escapeAttrValue(safeRemoteUrl)}"` : '';
  return (
    `<span class="pr-paste-img-placeholder" contenteditable="false" data-pr-paste-placeholder="1" ` +
    `data-pr-slot-id="${escapeAttrValue(opts.slotId)}" data-pr-placeholder-reason="${escapeAttrValue(opts.reasonCode)}" ` +
    `data-pr-placeholder-alt="${escapeAttrValue(altClean)}"${remoteAttr}>` +
    `<span class="pr-paste-ph-title">Image unavailable: ${escapeTextContent(altClean)}</span>` +
    `<span class="pr-paste-ph-msg">${escapeTextContent(opts.message)}</span>` +
    `<span class="pr-paste-ph-actions">${retryBtn}${remoteBtns}` +
    `<button type="button" class="pr-paste-ph-btn${safeRemoteUrl ? '' : ' pr-paste-ph-btn-primary'}" data-pr-ph-action="attach" data-pr-slot-id="${escapeAttrValue(
      opts.slotId
    )}">Attach image</button></span></span>`
  );
}

/**
 * Parses pasted HTML via non-fetching AST traversal before any base64-stripping sanitization
 * or Markdown conversion. Extracts real images in exact document order into validated in-memory slots
 * and substitutes unique per-paste placeholders.
 */
export function parseRichPasteHtmlToSlots(
  rawHtmlInput: string,
  options?: { pasteId?: string; detectMath?: boolean; rawText?: string }
): RichHtmlParseResult {
  const truncatedHtml = rawHtmlInput.length > NOTE_PASTE_MAX_HTML_CHARS;
  const boundedHtml = truncatedHtml ? rawHtmlInput.slice(0, NOTE_PASTE_MAX_HTML_CHARS) : rawHtmlInput;
  const rawText = options?.rawText || '';
  const plainTextHtml = rawText ? escapeHtml(rawText).replace(/\r?\n/g, '<br/>') : '';
  const pasteId = options?.pasteId || makePasteId();
  const detectMath = options?.detectMath !== false;

  const slots: PasteImageSlot[] = [];
  const schemeCounts: Record<ImageSourceScheme, number> = {
    data_url: 0,
    blob_url: 0,
    http_url: 0,
    file_url: 0,
    invalid: 0,
  };
  const failureCategories: Record<string, number> = {};
  const addFailure = (code: string) => {
    failureCategories[code] = (failureCategories[code] || 0) + 1;
  };

  let totalDecodedBytes = 0;
  let totalDecodedPixels = 0;
  const mathCounters = { valid: 0, invalid: 0 };
  let hasRichStructure = false;

  const ast = parseHtmlToAst(boundedHtml);

  const renderTextChunk = (text: string, inCodeOrPre: boolean): string => {
    if (!text) return '';
    if (inCodeOrPre || !detectMath) {
      return escapeTextContent(text);
    }
    if (!/\\[\(\[]|\$\$|\$|\\[a-zA-Z]{2,}|\\begin\{/.test(text)) {
      return escapeTextContent(text);
    }
    const tokens = tokenizeTextWithMath(text);
    if (!tokens.some((t) => t.type !== 'text')) {
      return escapeTextContent(text);
    }
    return tokens
      .map((tok) =>
        tok.type === 'text'
          ? escapeTextContent(tok.content)
          : renderAndTrackMath(tok.content, tok.displayMode, mathCounters, tok.raw)
      )
      .join('');
  };

  const serializeChildren = (nodes: AstNode[], inCodeOrPre: boolean): string =>
    nodes.map((child) => serializeNode(child, inCodeOrPre)).join('');

  const serializeNode = (node: AstNode, inCodeOrPre: boolean): string => {
    if (node.type === 'text') {
      return renderTextChunk(node.text, inCodeOrPre);
    }

    const tag = node.tag;

    // 1. MathJax script tags (<script type="math/tex">...) before general script skip
    if (tag === 'script') {
      const t = (node.attrs.type || '').toLowerCase();
      if (t.startsWith('math/tex')) {
        const tex = astElementTextContent(node).trim();
        if (tex) {
          hasRichStructure = true;
          return renderAndTrackMath(tex, t.includes('mode=display'), mathCounters, tex);
        }
      }
      return '';
    }

    // 2. Skip active/dangerous elements
    if (SKIP_SUBTREE_TAGS.has(tag)) {
      return '';
    }

    // 3. Skip duplicate assistive MathML trees & existing MathJax preview wrappers
    if (
      astHasClass(node, 'katex-mathml') ||
      astHasClass(node, 'MJX_Assistive_MathML') ||
      astHasClass(node, 'MathJax_Preview')
    ) {
      return '';
    }

    // 4. Preserved Math containers (KaTeX, Gemini data-math, MathJax, Procurator math nodes, MathML)
    const isMathContainer =
      astHasClass(node, 'katex-display') ||
      astHasClass(node, 'katex') ||
      astHasClass(node, 'pr-math-node') ||
      astHasClass(node, 'math-block') ||
      astHasClass(node, 'math-inline') ||
      astHasClass(node, 'MathJax') ||
      astHasClass(node, 'MathJax_Display') ||
      tag === 'mjx-container' ||
      tag === 'math' ||
      Boolean(node.attrs['data-latex']) ||
      Boolean(node.attrs['data-math']) ||
      Boolean(node.attrs['data-tex']);

    if (isMathContainer && !inCodeOrPre) {
      const extracted = extractMathTexFromAstElement(node);
      if (extracted && extracted.latex) {
        hasRichStructure = true;
        return renderAndTrackMath(extracted.latex, extracted.displayMode, mathCounters, extracted.latex);
      }
      // Annotations & TeX stripped by extension: keep readable math text without inventing TeX
      const readable = extractReadableMathFallbackText(node);
      if (readable) {
        const isDisp =
          astHasClass(node, 'katex-display') ||
          astHasClass(node, 'math-block') ||
          node.attrs.display === 'block' ||
          node.attrs.display === 'true';
        return isDisp
          ? `<p>${escapeTextContent(readable)}</p>`
          : `<span>${escapeTextContent(readable)}</span>`;
      }
      return '';
    }

    // Preserve pre-existing invalid math blocks cleanly without duplicating
    if (tag === 'code' && astHasClass(node, 'pr-math-invalid')) {
      const raw = astElementTextContent(node).trim();
      return `<code class="pr-math-invalid px-1 py-0.5 rounded font-mono text-xs">${escapeTextContent(raw)}</code>`;
    }

    // 5. Real HTML <img> elements outside literal <code>/<pre> blocks
    if (tag === 'img' && !inCodeOrPre) {
      if (isHiddenTrackingImage(node)) {
        return '';
      }
      const rawSrc = (node.attrs.src || '').trim();
      const scheme = classifyImageScheme(rawSrc);
      schemeCounts[scheme]++;

      const idx = slots.length;
      const slotId = `${pasteId}_s${idx}`;
      const alt = String(node.attrs.alt || '')
        .replace(/[\r\n\u0000-\u001f]+/g, ' ')
        .trim()
        .slice(0, 240);
      const displayWidth = parseBoundedDimension(node.attrs.width);
      const displayHeight = parseBoundedDimension(node.attrs.height);

      let slot: PasteImageSlot;
      if (slots.length >= NOTE_PASTE_MAX_IMAGES) {
        addFailure('PASTE_IMAGE_COUNT_LIMIT');
        slot = {
          slotId,
          index: idx,
          scheme,
          alt,
          displayWidth,
          displayHeight,
          status: 'invalid',
          errorCode: 'PASTE_IMAGE_COUNT_LIMIT',
          errorMessage: `Skipped image beyond the ${NOTE_PASTE_MAX_IMAGES}-image per-paste limit. Attach remaining images individually.`,
        };
      } else if (scheme === 'data_url') {
        const decoded = decodeBase64DataUrlSafely(rawSrc);
        if (!decoded.ok) {
          addFailure(decoded.code);
          slot = {
            slotId,
            index: idx,
            scheme,
            alt,
            displayWidth,
            displayHeight,
            status: 'invalid',
            errorCode: decoded.code,
            errorMessage: decoded.message,
          };
        } else if (totalDecodedBytes + decoded.bytes.length > NOTE_PASTE_MAX_TOTAL_BYTES) {
          addFailure('PASTE_TOTAL_BYTES_LIMIT');
          slot = {
            slotId,
            index: idx,
            scheme,
            alt,
            displayWidth,
            displayHeight,
            status: 'invalid',
            errorCode: 'PASTE_TOTAL_BYTES_LIMIT',
            errorMessage: `Total pasted images exceed ${Math.round(
              NOTE_PASTE_MAX_TOTAL_BYTES / (1024 * 1024)
            )} MiB in one paste. Attach this image separately.`,
          };
        } else if (totalDecodedPixels + decoded.width * decoded.height > NOTE_PASTE_MAX_TOTAL_PIXELS) {
          addFailure('PASTE_TOTAL_PIXELS_LIMIT');
          slot = {
            slotId,
            index: idx,
            scheme,
            alt,
            displayWidth,
            displayHeight,
            status: 'invalid',
            errorCode: 'PASTE_TOTAL_PIXELS_LIMIT',
            errorMessage: 'Total decoded image pixel budget for this paste was exceeded. Attach this image separately.',
          };
        } else {
          totalDecodedBytes += decoded.bytes.length;
          totalDecodedPixels += decoded.width * decoded.height;
          slot = {
            slotId,
            index: idx,
            scheme,
            alt,
            displayWidth,
            displayHeight,
            status: 'ready',
            bytes: decoded.bytes,
            mimeType: decoded.mimeType,
            naturalWidth: decoded.width,
            naturalHeight: decoded.height,
            byteLength: decoded.bytes.length,
            extension: decoded.extension,
          };
        }
      } else if (scheme === 'blob_url') {
        addFailure('BLOB_UNRECOVERABLE');
        slot = {
          slotId,
          index: idx,
          scheme,
          alt,
          displayWidth,
          displayHeight,
          status: 'unrecoverable',
          errorCode: 'BLOB_UNRECOVERABLE',
          errorMessage:
            'Browser blob image URLs cannot be read from another app. Right-click the image in your browser and choose Copy image (or capture with Win+Shift+S), then press Ctrl+V, or click Attach image.',
        };
      } else if (scheme === 'http_url') {
        addFailure('EXTERNAL_IMAGE_NOT_FETCHED');
        slot = {
          slotId,
          index: idx,
          scheme,
          alt,
          displayWidth,
          displayHeight,
          status: 'unrecoverable',
          errorCode: 'EXTERNAL_IMAGE_NOT_FETCHED',
          errorMessage:
            'Remote image URL was not downloaded automatically. Choose Import image to save a local copy, Keep as link, or Attach image from your device.',
          remoteUrl: isSafeHttpUrl(rawSrc) ? rawSrc : undefined,
        };
      } else if (scheme === 'file_url') {
        addFailure('LOCAL_PATH_BLOCKED');
        slot = {
          slotId,
          index: idx,
          scheme,
          alt,
          displayWidth,
          displayHeight,
          status: 'unrecoverable',
          errorCode: 'LOCAL_PATH_BLOCKED',
          errorMessage: 'Local file paths in pasted HTML are blocked for security. Click Attach image to import it safely.',
        };
      } else {
        addFailure('INVALID_IMAGE_SOURCE');
        slot = {
          slotId,
          index: idx,
          scheme: 'invalid',
          alt,
          displayWidth,
          displayHeight,
          status: 'invalid',
          errorCode: 'INVALID_IMAGE_SOURCE',
          errorMessage: 'Image source was empty or unsupported. Click Attach image to insert manually.',
        };
      }

      slots.push(slot);
      hasRichStructure = true;
      return `<span class="pr-paste-img-slot" data-pr-paste-id="${escapeAttrValue(pasteId)}" data-pr-paste-slot="${escapeAttrValue(
        slotId
      )}"></span>`;
    }

    // 6. Code / preformatted blocks (literal tags inside code stay escaped text)
    if (tag === 'pre') {
      hasRichStructure = true;
      const codeChild = node.children.find((c): c is AstElementNode => c.type === 'element' && c.tag === 'code');
      const rawCode = codeChild ? astElementTextContent(codeChild) : astElementTextContent(node);
      return `<pre class="p-3 my-2 rounded-lg font-mono text-xs overflow-x-auto select-all" style="background:#0f172a;color:#e2e8f0;"><code>${escapeTextContent(
        rawCode
      )}</code></pre>`;
    }
    if (tag === 'code') {
      hasRichStructure = true;
      const rawCode = astElementTextContent(node);
      return `<code class="px-1 py-0.5 rounded font-mono text-[11px] bg-black/20">${escapeTextContent(rawCode)}</code>`;
    }

    // 7. Void typography tags
    if (tag === 'br') return '<br/>';
    if (tag === 'hr') {
      hasRichStructure = true;
      return '<hr/>';
    }

    // 8. Safe Hyperlinks (preserving wrapped images, figures, text!)
    if (tag === 'a') {
      const inner = serializeChildren(node.children, inCodeOrPre);
      const href = (node.attrs.href || '').trim();
      if (isSafeHttpUrl(href)) {
        hasRichStructure = true;
        return `<a href="${escapeAttrValue(href)}" class="pr-web-link" data-pr-web-link="1" rel="noopener noreferrer">${inner || escapeTextContent(href)}</a>`;
      }
      return inner;
    }

    // 9. Semantic containers & inline formatting (strip incoming untrusted classes, IDs, styles, data-cgpt-cwi-vid)
    if (STRUCTURAL_HTML_TAGS.has(tag)) {
      hasRichStructure = true;
    }

    const childrenHtml = serializeChildren(node.children, inCodeOrPre);
    switch (tag) {
      case 'root':
        return childrenHtml;
      case 'h1':
      case 'h2':
      case 'h3':
      case 'h4':
      case 'h5':
      case 'h6':
      case 'p':
      case 'ul':
      case 'ol':
      case 'li':
      case 'blockquote':
      case 'strong':
      case 'em':
      case 'u':
      case 's':
      case 'del':
      case 'ins':
      case 'sub':
      case 'sup':
      case 'table':
      case 'thead':
      case 'tbody':
      case 'tfoot':
      case 'tr':
      case 'th':
      case 'td':
      case 'caption':
      case 'figure':
      case 'figcaption':
        return `<${tag}>${childrenHtml}</${tag}>`;
      case 'b':
        hasRichStructure = true;
        return `<strong>${childrenHtml}</strong>`;
      case 'i':
        hasRichStructure = true;
        return `<em>${childrenHtml}</em>`;
      case 'div':
      case 'section':
      case 'article':
      case 'header':
      case 'footer':
      case 'main':
      case 'aside':
      case 'span': {
        if (tag === 'div' || tag === 'section' || tag === 'article' || tag === 'main') {
          // Avoid redundant nested <div> wrappers when children already contain block elements or when root div wraps flow
          return childrenHtml;
        }
        return childrenHtml;
      }
      default:
        return childrenHtml;
    }
  };

  const assembledHtml = sanitizeHtmlSafe(serializeChildren(ast.children, false));
  const totalFormulas = mathCounters.valid + mathCounters.invalid;

  return {
    pasteId,
    htmlWithSlots: assembledHtml,
    plainTextHtml,
    rawText,
    slots,
    validFormulasCount: mathCounters.valid,
    invalidFormulasCount: mathCounters.invalid,
    hasMath: totalFormulas > 0,
    hasRichStructure: hasRichStructure || slots.length > 0,
    schemeCounts,
    failureCategories,
    truncatedHtml,
  };
}

/**
 * Resolves per-paste `<span class="pr-paste-img-slot">` markers using validated upload/placeholder results.
 * Never resolves markers belonging to another pasteId or unknown slots, and runs final HTML sanitization.
 */
export function resolvePasteSlotsInHtml(
  sanitizedHtmlWithSlots: string,
  expectedPasteId: string,
  resolutions: Record<string, SlotResolution>,
  options?: { useTemporaryPreviewSrcs?: Record<string, string> }
): string {
  if (!sanitizedHtmlWithSlots) return '';
  const ast = parseHtmlToAst(sanitizedHtmlWithSlots);

  const renderSlotReplacement = (slotId: string): string => {
    const res = resolutions[slotId];
    if (!res) return '';
    if (res.kind === 'uploaded') {
      const safeFileId = res.fileId.replace(/[^a-zA-Z0-9._-]/g, '');
      const previewBlob = options?.useTemporaryPreviewSrcs?.[slotId];
      const src = previewBlob || `/api/files/${safeFileId}/content`;
      const alt = escapeAttrValue((res.alt || '').slice(0, 240));
      const widthAttr = res.displayWidth && res.displayWidth >= 24 ? ` width="${Math.round(res.displayWidth)}"` : '';
      return (
        `<img src="${escapeAttrValue(src)}" ` +
        `data-pr-file-id="${escapeAttrValue(safeFileId)}" ` +
        `data-pr-natural-w="${Math.round(res.naturalWidth)}" ` +
        `data-pr-natural-h="${Math.round(res.naturalHeight)}"` +
        `${widthAttr} alt="${alt}" class="pr-note-inline-img" />`
      );
    }
    return buildRecoverableImagePlaceholderHtml(res);
  };

  const serialize = (node: AstNode): string => {
    if (node.type === 'text') return escapeTextContent(node.text);
    const tag = node.tag;

    if (tag === 'span' && astHasClass(node, 'pr-paste-img-slot')) {
      const pId = node.attrs['data-pr-paste-id'] || '';
      const slotId = node.attrs['data-pr-paste-slot'] || '';
      if (pId === expectedPasteId && slotId && Object.prototype.hasOwnProperty.call(resolutions, slotId)) {
        return renderSlotReplacement(slotId);
      }
      return '';
    }

    if (VOID_HTML_TAGS.has(tag)) {
      const attrsStr = serializeTrustedAttrs(node);
      return `<${tag}${attrsStr} />`;
    }
    const attrsStr = serializeTrustedAttrs(node);
    const inner = node.children.map(serialize).join('');
    return `<${tag}${attrsStr}>${inner}</${tag}>`;
  };

  const out = ast.children.map(serialize).join('');
  // If preview uses temporary blob URLs inside the in-memory preview modal only, return without stripping preview blob
  if (options?.useTemporaryPreviewSrcs) {
    return out;
  }
  return sanitizeHtmlSafe(out);
}

const VOID_HTML_TAGS = new Set(['br', 'hr', 'img', 'wbr']);

function serializeTrustedAttrs(el: AstElementNode): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(el.attrs)) {
    if (!/^[a-z][a-z0-9:-]*$/i.test(k)) continue;
    if (k.startsWith('on') || k === 'srcdoc' || k === 'srcset') continue;
    parts.push(` ${k}="${escapeAttrValue(v)}"`);
  }
  return parts.join('');
}

/**
 * Strips live UI-only blob URLs & editor selection artifacts back to durable `/api/files/<id>/content`
 * attachment references BEFORE saving to state, undo snapshots, exports, or SQLite.
 */
export function dehydrateNoteHtmlImages(html: string): string {
  if (!html) return '';
  if (!html.includes('<img') && !html.includes('pr-paste-img-slot') && !html.includes('pr-inline-img-selected')) {
    return sanitizeHtmlSafe(html);
  }
  const ast = parseHtmlToAst(html);

  const serialize = (node: AstNode): string => {
    if (node.type === 'text') return escapeTextContent(node.text);
    const tag = node.tag;

    // Never persist incomplete transient slot markers
    if (tag === 'span' && astHasClass(node, 'pr-paste-img-slot')) {
      return '';
    }

    if (tag === 'img') {
      const fileIdRaw = (node.attrs['data-pr-file-id'] || '').trim();
      const srcRaw = (node.attrs.src || '').trim();
      const matchFromUrl = srcRaw.match(/^\/api\/files\/([a-zA-Z0-9._-]+)\/content$/i);
      const resolvedId = fileIdRaw && /^[a-zA-Z0-9._-]+$/.test(fileIdRaw) ? fileIdRaw : matchFromUrl?.[1] || '';
      if (!resolvedId) {
        // Strip arbitrary non-managed / raw blob / data img elements
        return '';
      }
      const canonicalUrl = `/api/files/${resolvedId}/content`;
      const alt = escapeAttrValue((node.attrs.alt || '').slice(0, 240));
      const rawNatW = Math.round(Number(node.attrs['data-pr-natural-w']) || 0);
      const rawNatH = Math.round(Number(node.attrs['data-pr-natural-h']) || 0);
      const natW = rawNatW > 0 && rawNatW <= 16384 ? rawNatW : 0;
      const natH = rawNatH > 0 && rawNatH <= 16384 ? rawNatH : 0;
      const widthAttr = parseBoundedDimension(node.attrs.width);
      const attrs = [
        `src="${escapeAttrValue(canonicalUrl)}"`,
        `data-pr-file-id="${escapeAttrValue(resolvedId)}"`,
      ];
      if (natW > 0) attrs.push(`data-pr-natural-w="${natW}"`);
      if (natH > 0) attrs.push(`data-pr-natural-h="${natH}"`);
      if (widthAttr) attrs.push(`width="${widthAttr}"`);
      attrs.push(`alt="${alt}"`);
      attrs.push(`class="pr-note-inline-img"`);
      return `<img ${attrs.join(' ')} />`;
    }

    if (VOID_HTML_TAGS.has(tag)) {
      return `<${tag}${serializeTrustedAttrs(node)} />`;
    }
    return `<${tag}${serializeTrustedAttrs(node)}>${node.children.map(serialize).join('')}</${tag}>`;
  };

  return sanitizeHtmlSafe(ast.children.map(serialize).join(''));
}

export interface ClipboardSnapshot {
  types: string[];
  html: string;
  text: string;
  files: File[];
}

export type ClipboardClassification<F = File> =
  | { kind: 'empty' }
  | { kind: 'plain_text'; plainTextHtml: string; rawText: string }
  | { kind: 'single_image_file'; file: F }
  | { kind: 'multi_image_files'; files: F[] }
  | {
      kind: 'rich_html';
      parsed: RichHtmlParseResult;
      askPreview: boolean;
      unmatchedFiles: F[];
    }
  | {
      kind: 'markdown_or_text';
      result: ReturnType<typeof processPastedClipboard>;
      unmatchedFiles: F[];
    };

function hasMeaningfulRichHtmlFeatures(parsed: RichHtmlParseResult): boolean {
  if (parsed.slots.length > 0 || parsed.hasMath) return true;
  if (/<(?:h[1-6]|table|ul|ol|pre|blockquote|hr|strong|em|u|s|del|figure|a\b|p\b|code\b)/i.test(parsed.htmlWithSlots)) {
    return true;
  }
  return false;
}

/**
 * Classifies synchronously captured clipboard data according to ChatGPT Copy with Images v1.3.1 rules:
 * - Ctrl+Shift+V / 'preserve' wins first (plain text only, no image upload)
 * - Rich HTML tree is preferred for mixed content ordering, avoiding duplicate plain-text or fallback screenshots
 * - Single standalone PNG/image with no accompanying rich HTML uses existing standalone canvas workflow
 * - Multiple image files without HTML preserve exact clipboard order
 */
export function classifyClipboardPaste<F extends { name?: string; type?: string; size?: number }>(
  snapshot: { types: string[]; html: string; text: string; files: F[] },
  mode: MathPasteMode
): ClipboardClassification<F> {
  const { html, text, files } = snapshot;

  // 1. Plain-text override first
  if (mode === 'preserve') {
    const fallbackText = text || html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    if (!fallbackText) return { kind: 'empty' };
    return {
      kind: 'plain_text',
      plainTextHtml: escapeHtml(fallbackText).replace(/\r?\n/g, '<br/>'),
      rawText: fallbackText,
    };
  }

  // Filter valid image files cleanly (accept nameless / missing-MIME clipboard blobs so actual bytes can be sniffed)
  const imageFiles = files.filter((f) => {
    if (typeof f.size === 'number' && f.size <= 0) return false;
    const t = (f.type || '').toLowerCase().trim();
    const n = (f.name || '').toLowerCase().trim();
    if (t.startsWith('image/') && t !== 'image/svg+xml') return true;
    if (/\.(png|jpe?g|webp|gif|bmp)$/i.test(n)) return true;
    if ((!t || t === 'application/octet-stream') && (!n || !n.includes('.'))) return true;
    return false;
  });

  // 2. Evaluate rich HTML candidate BEFORE inspecting files blindly so HTML + fallback PNG screenshot does NOT drop text/order!
  if (html && html.trim()) {
    const parsed = parseRichPasteHtmlToSlots(html, { detectMath: true, rawText: text });
    const strippedProse = parsed.htmlWithSlots
      .replace(/<span[^>]*class="pr-paste-img-slot"[^>]*><\/span>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    // If browser right-click "Copy image" (including Microsoft Edge) placed a single <img> wrapper alongside
    // 1 real image file and ZERO prose — even if Edge also put the image URL or alt text in text/plain:
    const trimmedPlainText = text.trim();
    const singleSlot = parsed.slots.length === 1 ? parsed.slots[0] : null;
    const plainTextMatchesDuplicateImageMeta =
      !trimmedPlainText ||
      (singleSlot !== null &&
        (trimmedPlainText === (singleSlot.remoteUrl || '').trim() ||
          (singleSlot.alt.length > 0 && trimmedPlainText === singleSlot.alt) ||
          isSafeHttpUrl(trimmedPlainText)));

    if (
      imageFiles.length === 1 &&
      plainTextMatchesDuplicateImageMeta &&
      !strippedProse &&
      singleSlot !== null &&
      singleSlot.status !== 'ready'
    ) {
      return { kind: 'single_image_file', file: imageFiles[0] };
    }

    const textStandalone = !parsed.slots.length && text ? isStandaloneMathExpression(text) : { isStandalone: false };

    // If HTML is just Chrome's trivial single-line span wrapper around raw Markdown/LaTeX text (no <img>, no headings/tables/lists/katex),
    // compare with Markdown+Math parser cleanly just like processPastedClipboard
    const hasRichHtml = hasMeaningfulRichHtmlFeatures(parsed);
    const mdCandidate = !parsed.slots.length && text ? processPastedClipboard({ text }, mode) : null;
    const textHasSuperiorStructure =
      mdCandidate !== null &&
      parsed.slots.length === 0 &&
      ((mdCandidate.validFormulasCount > parsed.validFormulasCount) ||
        (mdCandidate.hasRichMarkdown && !hasRichHtml) ||
        textStandalone.isStandalone);

    if (!textHasSuperiorStructure && (hasRichHtml || (imageFiles.length === 0 && parsed.htmlWithSlots.trim().length > 0))) {
      let unmatchedFiles: F[] = [];
      if (parsed.slots.length === 0 && imageFiles.length > 0) {
        unmatchedFiles = imageFiles;
      } else if (
        parsed.slots.some((s) => s.status === 'unrecoverable') &&
        imageFiles.length > 0 &&
        parsed.slots.filter((s) => s.status === 'ready').length === 0
      ) {
        unmatchedFiles = imageFiles;
      }

      const askPreview =
        mode === 'ask' &&
        (parsed.hasMath ||
          parsed.hasRichStructure ||
          /<(?:h[1-6]|table|ul|ol|pre|blockquote)/i.test(parsed.htmlWithSlots));

      return {
        kind: 'rich_html',
        parsed,
        askPreview,
        unmatchedFiles,
      };
    }
  }

  // 3. No rich HTML won: check standalone single or multi image files (e.g. screenshot or copied Procurator PNG)
  if (imageFiles.length === 1 && !text.trim()) {
    return { kind: 'single_image_file', file: imageFiles[0] };
  }
  if (imageFiles.length > 0 && !text.trim()) {
    return imageFiles.length === 1
      ? { kind: 'single_image_file', file: imageFiles[0] }
      : { kind: 'multi_image_files', files: imageFiles };
  }

  // 4. Text / Markdown / Math (plus optional unmatched files if both text and multiple image files arrived)
  if (text || html) {
    const res = processPastedClipboard({ html, text }, mode);
    return {
      kind: 'markdown_or_text',
      result: res,
      unmatchedFiles: imageFiles,
    };
  }

  return { kind: 'empty' };
}

export function buildPasteDebugSummary(params: {
  types: string[];
  htmlLength: number;
  fileCount: number;
  slots: PasteImageSlot[];
  importedCount: number;
  extraFailures?: Record<string, number>;
}): PasteDebugSummary {
  const schemeCounts: Record<ImageSourceScheme, number> = {
    data_url: 0,
    blob_url: 0,
    http_url: 0,
    file_url: 0,
    invalid: 0,
  };
  const failureCategories: Record<string, number> = { ...(params.extraFailures || {}) };
  for (const s of params.slots) {
    schemeCounts[s.scheme] = (schemeCounts[s.scheme] || 0) + 1;
    if (s.status !== 'ready' && s.errorCode) {
      failureCategories[s.errorCode] = (failureCategories[s.errorCode] || 0) + 1;
    }
  }
  return {
    types: params.types.map((t) => String(t).slice(0, 64)),
    htmlLength: params.htmlLength,
    fileCount: params.fileCount,
    imgCount: params.slots.length,
    schemeCounts,
    importedCount: params.importedCount,
    failureCategories,
  };
}

export function validateClipboardImageFileBytes(
  bytes: Uint8Array,
  declaredMime?: string
) {
  return inspectImageBinary(bytes, declaredMime);
}
