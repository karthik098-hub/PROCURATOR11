import katex from 'katex';
import { escapeHtml, isSafeHttpUrl, sanitizeHtmlSafe } from './domainLogic';
import { parseSafeWebUrl, trimTrailingUrlPunctuation } from './webLinks';

export type MathPasteMode = 'auto' | 'ask' | 'preserve';

export interface NormalizedLatex {
  latex: string;
  displayMode: boolean;
  recognizedDelimiter: string | null;
  alignment: 'left' | 'center' | 'right';
}

export interface MathSegmentToken {
  type: 'text' | 'inline-math' | 'block-math';
  content: string;
  raw: string;
  displayMode: boolean;
  wasEscaped?: boolean;
  recovered?: boolean;
}

export interface PasteProcessResult {
  html: string;
  plainTextHtml: string;
  hasMath: boolean;
  hasRichMarkdown: boolean;
  isHighConfidence: boolean;
  isMediumConfidence: boolean;
  formulasCount: number;
  validFormulasCount: number;
  invalidFormulasCount: number;
  rawText: string;
}

const DISPLAY_ENV_NAMES =
  'aligned|align\\*?|equation\\*?|eqnarray\\*?|multline\\*?|matrix|bmatrix|pmatrix|vmatrix|Vmatrix|cases|gather\\*?|split|array';

const DISPLAY_ENV_START_RE = new RegExp(`^\\\\begin\\{(?:${DISPLAY_ENV_NAMES})\\}`, 'i');

// Confirmed LaTeX math commands that strongly indicate a genuine mathematical expression
const STRONG_LATEX_CMD_RE =
  /\\(?:frac|dfrac|tfrac|cfrac|int|iint|iiint|oint|sum|prod|coprod|lim|limsup|liminf|sqrt|root|begin|end|left|right|big|Big|bigg|Bigg|mathcal|mathbb|mathfrak|mathbf|mathrm|mathit|mathsf|mathtt|boldsymbol|vec|hat|bar|tilde|dot|ddot|overline|underline|overbrace|underbrace|partial|nabla|infty|alpha|beta|gamma|delta|epsilon|varepsilon|zeta|eta|theta|vartheta|iota|kappa|lambda|mu|nu|xi|pi|varpi|rho|varrho|sigma|varsigma|tau|upsilon|phi|varphi|chi|psi|omega|Gamma|Delta|Theta|Lambda|Xi|Pi|Sigma|Upsilon|Phi|Psi|Omega|sin|cos|tan|cot|sec|csc|arcsin|arccos|arctan|sinh|cosh|tanh|ln|log|exp|det|dim|ker|deg|gcd|min|max|sup|inf|arg|Re|Im|pm|mp|times|div|cdot|ast|star|circ|bullet|oplus|otimes|parallel|perp|angle|triangle|approx|equiv|cong|sim|simeq|propto|neq|ne|leq|le|geq|ge|ll|gg|subset|supset|subseteq|supseteq|in|notin|ni|cup|cap|setminus|emptyset|varnothing|forall|exists|neg|lnot|land|lor|implies|iff|to|rightarrow|leftarrow|leftrightarrow|Rightarrow|Leftarrow|Leftrightarrow|mapsto|therefore|because|ldots|cdots|vdots|ddots|binom|tbinom|dbinom|choose|pmod|bmod|text|operatorname)\b/;

// Math-safe multi-letter identifiers permitted inside un-delimited inline raw LaTeX spans
const ALLOWED_RAW_MATH_WORDS = new Set([
  'sin',
  'cos',
  'tan',
  'cot',
  'sec',
  'csc',
  'arcsin',
  'arccos',
  'arctan',
  'sinh',
  'cosh',
  'tanh',
  'log',
  'ln',
  'exp',
  'lim',
  'det',
  'max',
  'min',
  'sup',
  'inf',
  'arg',
  'mod',
  'gcd',
  'lcm',
  'Re',
  'Im',
  'dx',
  'dy',
  'dz',
  'dt',
  'du',
  'dv',
  'dr',
  'ds',
  'dw',
  'df',
  'dg',
  'dh',
  'dn',
  'dk',
  'dm',
  'dp',
  'dq',
  'in',
  'out',
  'eq',
  'th',
  'rms',
  'dc',
  'ac',
  'sat',
  'ov',
  'gs',
  'ds',
  'be',
  'ce',
  'bc',
  'pi',
]);

// Common ordinary English prose words that must NEVER appear raw inside a standalone LaTeX expression
const ENGLISH_PROSE_WORDS = new Set([
  'the',
  'and',
  'for',
  'that',
  'this',
  'with',
  'from',
  'have',
  'will',
  'your',
  'are',
  'was',
  'were',
  'been',
  'being',
  'into',
  'over',
  'under',
  'then',
  'than',
  'when',
  'where',
  'which',
  'while',
  'what',
  'there',
  'their',
  'they',
  'these',
  'those',
  'using',
  'used',
  'find',
  'evaluate',
  'compute',
  'calculate',
  'solve',
  'solution',
  'step',
  'steps',
  'first',
  'second',
  'third',
  'next',
  'finally',
  'therefore',
  'thus',
  'hence',
  'since',
  'because',
  'given',
  'let',
  'assume',
  'suppose',
  'substitute',
  'substituting',
  'apply',
  'applying',
  'integrate',
  'integrating',
  'integration',
  'differentiate',
  'derivative',
  'antiderivative',
  'equation',
  'equations',
  'formula',
  'formulas',
  'answer',
  'result',
  'gives',
  'equals',
  'equal',
  'becomes',
  'obtain',
  'note',
  'remember',
  'consider',
  'define',
  'following',
  'above',
  'below',
  'between',
  'both',
  'each',
  'every',
  'here',
  'now',
  'also',
  'only',
  'just',
  'very',
  'much',
  'more',
  'most',
  'some',
  'such',
  'about',
  'after',
  'before',
  'through',
  'during',
  'without',
  'within',
  'across',
  'amplifier',
  'voltage',
  'current',
  'impedance',
  'circuit',
  'function',
  'integral',
  'limits',
  'limit',
  'transform',
  'matrix',
  'value',
  'values',
  'terms',
  'term',
  'side',
  'sides',
  'part',
  'parts',
  'method',
  'rule',
  'theorem',
  'property',
  'properties',
]);

/**
 * Decodes named and numeric HTML entities once without double-decoding.
 */
export function decodeHtmlEntities(text: string): string {
  if (!text) return '';
  return text.replace(
    /&(?:#x([0-9a-fA-F]+)|#(\d+)|(amp|lt|gt|quot|apos|nbsp|mdash|ndash|times|minus));/g,
    (match, hex, dec, named) => {
      if (hex) {
        const cp = parseInt(hex, 16);
        if (cp === 0x20 || cp === 0xa0) return ' ';
        if (Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff) {
          return String.fromCodePoint(cp);
        }
        return match;
      }
      if (dec) {
        const cp = parseInt(dec, 10);
        if (cp === 32 || cp === 160) return ' ';
        if (Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff) {
          return String.fromCodePoint(cp);
        }
        return match;
      }
      switch (named) {
        case 'amp':
          return '&';
        case 'lt':
          return '<';
        case 'gt':
          return '>';
        case 'quot':
          return '"';
        case 'apos':
          return "'";
        case 'nbsp':
          return ' ';
        case 'mdash':
          return '—';
        case 'ndash':
          return '–';
        case 'times':
          return '×';
        case 'minus':
          return '−';
        default:
          return match;
      }
    }
  );
}

function canKatexParse(latex: string, displayMode: boolean): boolean {
  if (!latex.trim()) return true;
  try {
    katex.renderToString(latex, {
      throwOnError: true,
      displayMode,
      strict: false,
      trust: false,
      output: 'html',
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Normalizes Markdown-escaped subscripts inside a confirmed math expression ONLY
 * (e.g. Z\_{in} -> Z_{in}, r\_\pi -> r_\pi, C\_{ox} -> C_{ox}), while preserving
 * LaTeX row breaks (\\), escaped braces (\{ \}), and literal \_ inside \text{...}.
 */
function normalizeEscapedMathBody(body: string, escapedContext: boolean): string {
  if (!body) return '';
  let result = body;

  // Protect \text{...} / \mathrm{...} / \texttt{...} segments from underscore unescaping
  const textSlots: string[] = [];
  result = result.replace(/\\(?:text|texttt|textrm|mbox)\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}/g, (full) => {
    const id = textSlots.length;
    textSlots.push(full);
    return `@@PRTEXT_${id}@@`;
  });

  // Only unescape \_ when it unambiguously introduces a LaTeX subscript:
  // 1. \_{...}  (e.g., Z\_{in}, I\_{CQ}, C\_{ox})
  // 2. \_\cmd   (e.g., r\_\pi, v\_\text, g\_\alpha)
  // 3. In escaped-delimiter context (\\( ... \\) or \\[ ... \\]), also identifier\_letter (e.g., r\_o)
  if (result.includes('\\_')) {
    let candidate = result.replace(/\\_(?=\{|\\[a-zA-Z]+)/g, '_');
    if (escapedContext) {
      candidate = candidate.replace(/([A-Za-z0-9}])\\_([A-Za-z0-9])/g, '$1_$2');
    }
    // Validate with KaTeX before adopting candidate so we never corrupt intentional syntax
    const restoredCandidate = candidate.replace(/@@PRTEXT_(\d+)@@/g, (_m, idx) => textSlots[Number(idx)] ?? '');
    if (canKatexParse(restoredCandidate, true) || canKatexParse(restoredCandidate, false)) {
      result = candidate;
    }
  }

  return result.replace(/@@PRTEXT_(\d+)@@/g, (_m, idx) => textSlots[Number(idx)] ?? '');
}

/**
 * Strips \text{...}, \mathrm{...}, \operatorname{...} and LaTeX commands to inspect
 * whether remaining unescaped tokens contain ordinary English prose sentences.
 */
function containsProseOutsideMathText(input: string): boolean {
  if (!input) return false;
  // Remove explicitly wrapped math text commands and LaTeX commands
  const stripped = input
    .replace(/\\(?:text|textrm|textbf|textit|texttt|mbox|operatorname|mathrm|mathbf|mathcal|mathbb|begin|end)\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g, ' ')
    .replace(/\\[a-zA-Z]+/g, ' ')
    .replace(/[_^]\{[^{}]*\}/g, ' ');

  // Multi-sentence structure with sentence-ending period followed by capitalized word
  if (/[a-z]{3,}[.!?]\s+[A-Z][a-z]{2,}/.test(stripped)) return true;
  // Colon-introduced explanatory labels like "Step 1:" or "Therefore:"
  if (/\b(?:Step\s*\d+|Solution|Note|Answer|Example|Proof|Where|Therefore|Thus|Hence)\s*:/i.test(stripped)) {
    return true;
  }

  // Extract raw alphabetic words >= 2 chars
  const words = stripped.match(/\b[a-zA-Z]{2,}\b/g) || [];
  let proseWordCount = 0;
  for (const w of words) {
    const lower = w.toLowerCase();
    if (ENGLISH_PROSE_WORDS.has(lower)) {
      proseWordCount++;
      if (proseWordCount >= 2) return true;
    }
  }

  // Check for 3+ consecutive non-math words (clearly English prose, never a pure formula)
  const wordRuns = stripped.match(/\b[a-zA-Z]{2,}(?:\s+[a-zA-Z]{2,}){2,}\b/g) || [];
  for (const run of wordRuns) {
    const parts = run.split(/\s+/);
    const nonMathParts = parts.filter((p) => !ALLOWED_RAW_MATH_WORDS.has(p) && !ALLOWED_RAW_MATH_WORDS.has(p.toLowerCase()));
    if (nonMathParts.length >= 3) return true;
  }

  return false;
}

/**
 * Determines whether a string is genuinely a standalone mathematical expression
 * (NOT a mixed-content document or explanatory paragraph containing LaTeX).
 *
 * Permanent safety invariant: Never interpret a mixed-content document as a single
 * mathematical expression merely because it contains LaTeX commands.
 */
export function isStandaloneMathExpression(input: string): {
  isStandalone: boolean;
  displayMode: boolean;
  latex: string;
} {
  const trimmed = (input || '').trim();
  if (!trimmed || trimmed.length > 1500) {
    return { isStandalone: false, displayMode: false, latex: '' };
  }
  if (isCurrencyOrFalsePositive(trimmed)) {
    return { isStandalone: false, displayMode: false, latex: '' };
  }

  // Never treat multi-paragraph documents or structured Markdown as a single math expression
  if (/\r?\n\s*\r?\n/.test(trimmed)) {
    return { isStandalone: false, displayMode: false, latex: '' };
  }
  if (hasMarkdownSignals(trimmed)) {
    return { isStandalone: false, displayMode: false, latex: '' };
  }

  // If multiple lines exist, allow ONLY explicit block math ($$, \[, \\[, or \begin{env})
  const hasNewline = /\r?\n/.test(trimmed);
  const hasExplicitBlock =
    (trimmed.startsWith('$$') && trimmed.endsWith('$$')) ||
    (trimmed.startsWith('\\[') && trimmed.endsWith('\\]')) ||
    (trimmed.startsWith('\\\\[') && trimmed.endsWith('\\\\]')) ||
    DISPLAY_ENV_START_RE.test(trimmed);

  if (hasNewline && !hasExplicitBlock) {
    return { isStandalone: false, displayMode: false, latex: '' };
  }

  // Reject any content containing ordinary English prose outside \text{...}
  if (containsProseOutsideMathText(trimmed)) {
    return { isStandalone: false, displayMode: false, latex: '' };
  }

  const norm = normalizeLatexSource(trimmed, hasExplicitBlock);
  if (!norm.latex.trim()) {
    return { isStandalone: false, displayMode: false, latex: '' };
  }

  // Must have either explicit math delimiters or confirmed LaTeX commands
  const hasMathEvidence = norm.recognizedDelimiter !== null || STRONG_LATEX_CMD_RE.test(norm.latex);
  if (!hasMathEvidence) {
    return { isStandalone: false, displayMode: false, latex: '' };
  }

  // For undelimited standalone lines, require KaTeX to actually validate the expression cleanly!
  if (norm.recognizedDelimiter === null) {
    const valid = validateLatex(norm.latex, norm.displayMode).valid;
    if (!valid) {
      return { isStandalone: false, displayMode: false, latex: '' };
    }
  }

  const isDisplay =
    norm.recognizedDelimiter !== null
      ? norm.displayMode
      : norm.displayMode ||
        hasExplicitBlock ||
        /\\(?:int|iint|iiint|oint|sum|prod|lim|dfrac|begin\{)/.test(norm.latex);

  return { isStandalone: true, displayMode: isDisplay, latex: norm.latex };
}

/**
 * Recognizes and strips outer mathematical delimiters:
 * \(..\), \[..\], \\(..\\), \\[..\\], $$..$$, $..$, and partially escaped mixed pairs
 * so that KaTeX receives only pure LaTeX mathematical expressions.
 */
export function normalizeLatexSource(input: string, fallbackDisplay = false): NormalizedLatex {
  if (!input) {
    return { latex: '', displayMode: fallbackDisplay, recognizedDelimiter: null, alignment: 'center' };
  }

  let text = input.trim();
  // Normalize non-breaking spaces and zero-width spaces
  text = text.replace(/[\u00A0\u202F]/g, ' ').replace(/[\u200B-\u200D\uFEFF]/g, '');

  let displayMode = fallbackDisplay;
  let recognizedDelimiter: string | null = null;
  let escapedContext = false;
  const alignment: 'left' | 'center' | 'right' = 'center';

  if (text.startsWith('$$') && text.endsWith('$$') && text.length >= 4) {
    text = text.slice(2, -2).trim();
    displayMode = true;
    recognizedDelimiter = '$$';
  } else if (text.startsWith('\\\\[') && text.endsWith('\\\\]') && text.length >= 6) {
    text = text.slice(3, -3).trim();
    displayMode = true;
    recognizedDelimiter = '\\\\[';
    escapedContext = true;
  } else if (text.startsWith('\\\\[') && text.endsWith('\\]') && text.length >= 5) {
    text = text.slice(3, -2).trim();
    displayMode = true;
    recognizedDelimiter = '\\\\[';
    escapedContext = true;
  } else if (text.startsWith('\\[') && text.endsWith('\\\\]') && text.length >= 5) {
    text = text.slice(2, -3).trim();
    displayMode = true;
    recognizedDelimiter = '\\[';
    escapedContext = true;
  } else if (text.startsWith('\\[') && text.endsWith('\\]') && text.length >= 4) {
    text = text.slice(2, -2).trim();
    displayMode = true;
    recognizedDelimiter = '\\[';
  } else if (text.startsWith('\\\\(') && text.endsWith('\\\\)') && text.length >= 6) {
    text = text.slice(3, -3).trim();
    displayMode = false;
    recognizedDelimiter = '\\\\(';
    escapedContext = true;
  } else if (text.startsWith('\\\\(') && text.endsWith('\\)') && text.length >= 5) {
    text = text.slice(3, -2).trim();
    displayMode = false;
    recognizedDelimiter = '\\\\(';
    escapedContext = true;
  } else if (text.startsWith('\\(') && text.endsWith('\\\\)') && text.length >= 5) {
    text = text.slice(2, -3).trim();
    displayMode = false;
    recognizedDelimiter = '\\(';
    escapedContext = true;
  } else if (text.startsWith('\\(') && text.endsWith('\\)') && text.length >= 4) {
    text = text.slice(2, -2).trim();
    displayMode = false;
    recognizedDelimiter = '\\(';
  } else if (text.startsWith('$') && text.endsWith('$') && text.length >= 2 && !text.slice(1, -1).includes('$')) {
    text = text.slice(1, -1).trim();
    displayMode = false;
    recognizedDelimiter = '$';
  }

  text = normalizeEscapedMathBody(text, escapedContext);

  // Detect standalone display environments
  if (DISPLAY_ENV_START_RE.test(text)) {
    displayMode = true;
  }

  return { latex: text, displayMode, recognizedDelimiter, alignment };
}

/**
 * Validates LaTeX syntax using KaTeX with safe trust: false settings.
 */
export function validateLatex(latex: string, displayMode: boolean): { valid: boolean; error?: string } {
  const norm = normalizeLatexSource(latex, displayMode);
  if (!norm.latex.trim()) return { valid: true };
  try {
    katex.renderToString(norm.latex, {
      throwOnError: true,
      displayMode: norm.displayMode,
      strict: false,
      trust: false,
      output: 'html',
    });
    return { valid: true };
  } catch (err) {
    return { valid: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Renders LaTeX into a standardized, editable, self-contained KaTeX HTML node.
 * Valid equations render cleanly via KaTeX (trust: false, output: 'html').
 * Invalid or unsupported equations preserve editable original source without crashing.
 */
export function renderLatexToHtml(
  rawLatex: string,
  forceDisplayMode?: boolean,
  align: 'left' | 'center' | 'right' = 'center',
  originalRawForFallback?: string
): string {
  const normalized = normalizeLatexSource(rawLatex, Boolean(forceDisplayMode));
  const displayMode = forceDisplayMode !== undefined ? forceDisplayMode : normalized.displayMode;
  const cleanLatex = normalized.latex;

  if (!cleanLatex.trim()) {
    return escapeHtml(originalRawForFallback ?? rawLatex);
  }

  try {
    const renderedHtml = katex.renderToString(cleanLatex, {
      throwOnError: true,
      displayMode,
      strict: false,
      trust: false,
      output: 'html',
    });
    const safeLatexAttr = escapeHtml(cleanLatex);

    if (displayMode) {
      return `<div class="pr-math-node pr-math-block my-2 overflow-x-auto select-all" contenteditable="false" data-latex="${safeLatexAttr}" data-display="1" data-align="${align}" style="text-align:${align};" title="Click or double-click to edit LaTeX equation">${renderedHtml}</div>`;
    }
    return `<span class="pr-math-node pr-math-inline inline-block px-0.5 align-middle select-all" contenteditable="false" data-latex="${safeLatexAttr}" data-display="0" data-align="${align}" title="Click or double-click to edit LaTeX equation">${renderedHtml}</span>`;
  } catch {
    // Preserve ONLY this single invalid formula as editable original source without losing characters
    const preserved = escapeHtml(originalRawForFallback ?? rawLatex);
    return `<code class="pr-math-invalid px-1 py-0.5 rounded font-mono text-xs cursor-pointer" data-invalid-math="1" title="Invalid or unformatted math source — click to edit or reformat">${preserved}</code>`;
  }
}

/**
 * Replaces a rendered math node in raw text or HTML with its original editable delimiter format.
 */
export function formatLatexWithDelimiters(latex: string, displayMode: boolean): string {
  const clean = normalizeLatexSource(latex, displayMode).latex;
  return displayMode ? `$$\n${clean}\n$$` : `$${clean}$`;
}

/**
 * Determines whether a string pattern matches currency or non-math content.
 * Prevents false positives such as "$10 and $20", "C:\foo\bar", "x ** 2 + 10".
 */
export function isCurrencyOrFalsePositive(text: string): boolean {
  const trimmed = text.trim();
  if (/\$\s*\d+(?:[.,]\d+)?/i.test(trimmed)) {
    if (/^\$\s*\d+(?:[.,]\d+)?(?:\s*(?:k|m|b|billion|million|usd|\/mo|\/month|\/yr|\/year))?$/i.test(trimmed)) return true;
    if (/\b(?:and|or|per|to|each|month|mo|year|yr|usd)\b/i.test(trimmed)) return true;
    if (/^\$\s*\d+(?:[.,]\d+)?\s*(?:and|or|to)\s*\$\s*\d+(?:[.,]\d+)?/i.test(trimmed)) return true;
  }
  if (/^https?:\/\/[^\s]+$/i.test(trimmed)) return true;
  if (/^[a-zA-Z]:\\(?:[^\\/:*?"<>|\r\n]+\\)*[^\\/:*?"<>|\r\n]*$/.test(trimmed)) return true;
  if (/(?:^|\s)(?:const|let|var|function|return|import|export|class|interface|type|def|public|private)\s+[a-zA-Z_$]/.test(trimmed)) {
    return true;
  }
  return false;
}

/**
 * Recovers partially malformed delimiters in a text segment ONLY when boundaries
 * can be identified confidently and the resulting expression validates with KaTeX
 * without absorbing surrounding prose:
 * - \( expr )   (missing backslash before closing paren)
 * - \[ expr ]   (missing backslash before closing bracket)
 * - ( expr \)   (missing backslash before opening paren)
 * - [ expr \]   (missing backslash before opening bracket)
 */
function recoverMalformedDelimitersInText(text: string): MathSegmentToken[] {
  if (!text || (!text.includes('\\(') && !text.includes('\\)') && !text.includes('\\[') && !text.includes('\\]'))) {
    return [{ type: 'text', content: text, raw: text, displayMode: false }];
  }

  const tokens: MathSegmentToken[] = [];
  let i = 0;
  let plainStart = 0;

  const pushPlain = (end: number) => {
    if (end > plainStart) {
      const slice = text.slice(plainStart, end);
      tokens.push({ type: 'text', content: slice, raw: slice, displayMode: false });
    }
  };

  while (i < text.length) {
    // Case A: \( ... ) or \[ ... ] with missing backslash on closer
    if (text[i] === '\\' && (text[i + 1] === '(' || text[i + 1] === '[')) {
      const openCh = text[i + 1];
      const closeCh = openCh === '(' ? ')' : ']';
      const displayMode = openCh === '[';
      let depth = 1;
      let j = i + 2;
      let foundClose = -1;
      while (j < text.length) {
        if (text[j] === '\n' && !displayMode) break;
        if (text[j] === '\\' && j + 1 < text.length) {
          // Skip escaped char (e.g. \( or \) or \{)
          if (text[j + 1] === closeCh && depth === 1) {
            // Properly closed — shouldn't normally reach here if standard tokenizer ran first,
            // but handle safely anyway
            foundClose = j + 2;
            break;
          }
          j += 2;
          continue;
        }
        if (text[j] === openCh) depth++;
        else if (text[j] === closeCh) {
          depth--;
          if (depth === 0) {
            foundClose = j + 1;
            break;
          }
        }
        j++;
      }

      if (foundClose !== -1) {
        const raw = text.slice(i, foundClose);
        const closeLen = raw.endsWith(`\\${closeCh}`) ? 2 : 1;
        const inner = normalizeEscapedMathBody(raw.slice(2, raw.length - closeLen).trim(), false);
        if (
          inner &&
          (STRONG_LATEX_CMD_RE.test(inner) || /[_^=\\]/.test(inner)) &&
          !containsProseOutsideMathText(inner) &&
          validateLatex(inner, displayMode).valid
        ) {
          pushPlain(i);
          tokens.push({
            type: displayMode ? 'block-math' : 'inline-math',
            content: inner,
            raw,
            displayMode,
            recovered: true,
          });
          i = foundClose;
          plainStart = i;
          continue;
        }
      }
    }

    // Case B: ( ... \) or [ ... \] with missing backslash on opener
    if (
      (text[i] === '(' || text[i] === '[') &&
      (i === 0 || /[\s,:;—–-]/.test(text[i - 1]))
    ) {
      const openCh = text[i];
      const closeCh = openCh === '(' ? ')' : ']';
      const displayMode = openCh === '[';
      const closeToken = `\\${closeCh}`;
      const closeIdx = text.indexOf(closeToken, i + 1);
      if (closeIdx !== -1 && (displayMode || !text.slice(i, closeIdx).includes('\n'))) {
        const raw = text.slice(i, closeIdx + 2);
        const inner = normalizeEscapedMathBody(text.slice(i + 1, closeIdx).trim(), false);
        if (
          inner &&
          (STRONG_LATEX_CMD_RE.test(inner) || /[_^=\\]/.test(inner)) &&
          !containsProseOutsideMathText(inner) &&
          validateLatex(inner, displayMode).valid
        ) {
          pushPlain(i);
          tokens.push({
            type: displayMode ? 'block-math' : 'inline-math',
            content: inner,
            raw,
            displayMode,
            recovered: true,
          });
          i = closeIdx + 2;
          plainStart = i;
          continue;
        }
      }
    }

    i++;
  }

  pushPlain(text.length);
  return tokens;
}

/**
 * Extracts confident undelimited inline LaTeX expressions embedded inside ordinary English prose
 * (e.g. "Evaluate \int_0^{\pi/2} \sin(x)\,dx using substitution." or "Here y' + P(x)y = \frac{1}{x} is linear.")
 * WITHOUT ever converting surrounding English sentences or Windows paths/URLs/code.
 */
function segmentInlineRawLatexInProse(text: string): MathSegmentToken[] {
  if (!text || !text.includes('\\') || !STRONG_LATEX_CMD_RE.test(text)) {
    return [{ type: 'text', content: text, raw: text, displayMode: false }];
  }
  if (isCurrencyOrFalsePositive(text)) {
    return [{ type: 'text', content: text, raw: text, displayMode: false }];
  }

  // Skip strings that look like Windows file paths (C:\Users\...)
  const windowsPathRanges: Array<[number, number]> = [];
  const winPathRe = /[a-zA-Z]:\\[^\s"'<>|]+/g;
  let wm: RegExpExecArray | null;
  while ((wm = winPathRe.exec(text)) !== null) {
    windowsPathRanges.push([wm.index, wm.index + wm[0].length]);
  }
  const inWinPath = (idx: number) => windowsPathRanges.some(([s, e]) => idx >= s && idx < e);

  const tokens: MathSegmentToken[] = [];
  let plainStart = 0;
  let searchFrom = 0;

  const cmdRe = new RegExp(STRONG_LATEX_CMD_RE.source, 'g');

  while (searchFrom < text.length) {
    cmdRe.lastIndex = searchFrom;
    const m = cmdRe.exec(text);
    if (!m) break;

    const cmdIdx = m.index;
    if (inWinPath(cmdIdx)) {
      searchFrom = cmdIdx + m[0].length;
      continue;
    }

    // 1. Expand backward to capture tight mathematical LHS prefix (e.g. "Z_{in} = ", "f(x) = ", "A_v \approx ")
    let start = cmdIdx;
    const prefixSlice = text.slice(plainStart, cmdIdx);
    const lhsMatch = prefixSlice.match(
      /(?:^|[\s(:;—–])((?:[A-Za-z](?:_\{?[A-Za-z0-9\\]+\}?|'|\([A-Za-z0-9,\s]+\))?\s*(?:[=+\-*/<>]|\\approx|\\equiv)?\s*){1,3})$/
    );
    if (lhsMatch && lhsMatch[1]) {
      const candidateLhs = lhsMatch[1].trimStart();
      // Only attach LHS if it actually contains an operator or math subscript/call (not an English word!)
      if (/[=+\-*/<>_^'(]/.test(candidateLhs) && !containsProseOutsideMathText(candidateLhs)) {
        start = cmdIdx - candidateLhs.length;
      }
    }

    // 2. Scan forward across balanced math syntax, stopping before ordinary English words or sentence ends
    let end = cmdIdx;
    let braceDepth = 0;
    let parenDepth = 0;
    let bracketDepth = 0;

    while (end < text.length) {
      const ch = text[end];

      if (ch === '\n') break;

      // Escaped command or math spacing command
      if (ch === '\\') {
        const rest = text.slice(end);
        const ctrlMatch = rest.match(/^\\(?:[a-zA-Z]+|[,;:!\s\\{}|])/);
        if (ctrlMatch) {
          end += ctrlMatch[0].length;
          continue;
        }
        break;
      }

      if (ch === '{') {
        braceDepth++;
        end++;
        continue;
      }
      if (ch === '}') {
        if (braceDepth > 0) {
          braceDepth--;
          end++;
          continue;
        }
        break;
      }
      if (ch === '(') {
        parenDepth++;
        end++;
        continue;
      }
      if (ch === ')') {
        if (parenDepth > 0) {
          parenDepth--;
          end++;
          continue;
        }
        break;
      }
      if (ch === '[') {
        bracketDepth++;
        end++;
        continue;
      }
      if (ch === ']') {
        if (bracketDepth > 0) {
          bracketDepth--;
          end++;
          continue;
        }
        break;
      }

      // Inside balanced braces (e.g., \text{...} or subscripts), accept characters cleanly
      if (braceDepth > 0) {
        end++;
        continue;
      }

      // Operators, digits, punctuation within math
      if (/[0-9_^=+\-*/<>|!'~]/.test(ch)) {
        end++;
        continue;
      }

      // Spaces: look ahead to see if math continues or if English prose starts!
      if (ch === ' ' || ch === '\t') {
        const afterSpace = text.slice(end).replace(/^[ \t]+/, '');
        if (!afterSpace || afterSpace.startsWith('\n')) break;
        // Stop before prose sentence punctuation or prose words
        const nextWordMatch = afterSpace.match(/^([a-zA-Z]{2,})\b/);
        if (nextWordMatch) {
          const w = nextWordMatch[1];
          if (!ALLOWED_RAW_MATH_WORDS.has(w) && !ALLOWED_RAW_MATH_WORDS.has(w.toLowerCase())) {
            break;
          }
          // Even for a math word like "in", stop if followed by another English word ("in the ...")
          const afterW = afterSpace.slice(w.length).trimStart();
          const secondWord = afterW.match(/^([a-zA-Z]{2,})\b/);
          if (secondWord && ENGLISH_PROSE_WORDS.has(secondWord[1].toLowerCase())) {
            break;
          }
        }
        // Continue if next char starts a LaTeX command, operator, number, bracket, or single math variable
        if (/^(?:\\|[0-9=+\-*/<>_^|(\[{]|[a-zA-Z](?:$|[\s_^=+\-*/<>().,;!?]))/.test(afterSpace)) {
          // Avoid absorbing a single English word "a" or "I" followed by English prose (e.g. "a linear ...")
          const singleLetterProse = afterSpace.match(/^(a|I)\s+([a-zA-Z]{2,})\b/);
          if (singleLetterProse && !ALLOWED_RAW_MATH_WORDS.has(singleLetterProse[2].toLowerCase())) {
            break;
          }
          end++;
          continue;
        }
        break;
      }

      // Single-letter or allowed multi-letter math tokens
      if (/[a-zA-Z]/.test(ch)) {
        const wordMatch = text.slice(end).match(/^[a-zA-Z]+/);
        if (wordMatch) {
          const w = wordMatch[0];
          if (w.length === 1 || ALLOWED_RAW_MATH_WORDS.has(w) || ALLOWED_RAW_MATH_WORDS.has(w.toLowerCase())) {
            end += w.length;
            continue;
          }
        }
        break;
      }

      // Comma or period inside math (e.g. decimals 3.14 or f(x, y)) — stop at sentence-ending period/comma before prose
      if (ch === '.' && /[0-9]/.test(text[end + 1] || '')) {
        end++;
        continue;
      }
      if (ch === ',' && parenDepth > 0) {
        end++;
        continue;
      }

      break;
    }

    // Trim trailing whitespace and unmatched trailing punctuation/operators
    let trimmedEnd = end;
    while (trimmedEnd > start && /[\s,;:.]/.test(text[trimmedEnd - 1])) {
      trimmedEnd--;
    }

    const rawCandidate = text.slice(start, trimmedEnd);
    const cleanCandidate = normalizeEscapedMathBody(rawCandidate, false);

    if (
      cleanCandidate &&
      STRONG_LATEX_CMD_RE.test(cleanCandidate) &&
      !containsProseOutsideMathText(cleanCandidate) &&
      validateLatex(cleanCandidate, false).valid
    ) {
      if (start > plainStart) {
        const plain = text.slice(plainStart, start);
        tokens.push({ type: 'text', content: plain, raw: plain, displayMode: false });
      }
      tokens.push({
        type: 'inline-math',
        content: cleanCandidate,
        raw: rawCandidate,
        displayMode: false,
        recovered: true,
      });
      plainStart = trimmedEnd;
      searchFrom = trimmedEnd;
    } else {
      // Do NOT force invalid raw text into a broken math block — preserve as normal editable prose!
      searchFrom = cmdIdx + m[0].length;
    }
  }

  if (plainStart < text.length) {
    const tail = text.slice(plainStart);
    tokens.push({ type: 'text', content: tail, raw: tail, displayMode: false });
  }

  return tokens;
}

/**
 * Universal mathematical delimiter tokenizer for mixed text.
 * Supports:
 * 1. Standard & Markdown-escaped delimiters:
 *    - $$ ... $$ (display)
 *    - \\[ ... \\], \[ ... \], mixed escaped/unescaped display pairs
 *    - \begin{env} ... \end{env} (display environments including matrices/aligned/cases)
 *    - \\( ... \\), \( ... \), mixed escaped/unescaped inline pairs
 *    - $ ... $ (inline, with strict currency & false-positive rejection)
 * 2. Partially malformed delimiters (e.g. \( x^2 ), ( \frac{1}{2} \), \[ y = mx + b ])
 * 3. Confident inline raw LaTeX expressions inside prose (validated via KaTeX before conversion)
 */
export function tokenizeTextWithMath(input: string): MathSegmentToken[] {
  if (!input) return [];

  const primaryTokens: MathSegmentToken[] = [];
  // Deterministic, unambiguous delimiter matcher (supports standard, double-escaped, and mixed-escaped delimiters)
  const delimiterRegex = new RegExp(
    [
      String.raw`(\$\$[\s\S]+?\$\$)`,
      String.raw`((?<!\\)\\{1,2}\[[\s\S]+?\\{1,2}\])`,
      String.raw`(\\begin\{(?:${DISPLAY_ENV_NAMES})\}[\s\S]+?\\end\{(?:${DISPLAY_ENV_NAMES})\})`,
      String.raw`((?<!\\)\\{1,2}\([\s\S]+?\\{1,2}\))`,
      String.raw`((?<!\\)\$(?!\s)(?!\d+(?:[.,]\d+)?(?:\s|$|[.,;!?]))(?:[^$\n]|\\\$)+?(?<!\s)(?<!\\)\$)`,
    ].join('|'),
    'g'
  );

  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = delimiterRegex.exec(input)) !== null) {
    if (match.index > lastIndex) {
      const textChunk = input.slice(lastIndex, match.index);
      primaryTokens.push({
        type: 'text',
        content: textChunk,
        raw: textChunk,
        displayMode: false,
      });
    }

    const raw = match[0];
    const wasEscaped =
      raw.startsWith('\\\\(') ||
      raw.startsWith('\\\\[') ||
      raw.endsWith('\\\\)') ||
      raw.endsWith('\\\\]');
    const norm = normalizeLatexSource(raw);

    // Reject accidental currency pairs in single-$ matches
    if (raw.startsWith('$') && !raw.startsWith('$$')) {
      const inner = raw.slice(1, -1);
      if (isCurrencyOrFalsePositive(raw) || /^\d+(?:[.,]\d+)?$/.test(inner.trim())) {
        primaryTokens.push({
          type: 'text',
          content: raw,
          raw,
          displayMode: false,
        });
        lastIndex = delimiterRegex.lastIndex;
        continue;
      }
    }

    // Safety guard: if an accidental delimiter match swallowed multiple paragraphs / prose sentences,
    // do NOT treat the entire prose span as a single math token!
    if (norm.latex.includes('\n\n') || (norm.latex.length > 260 && containsProseOutsideMathText(norm.latex))) {
      primaryTokens.push({
        type: 'text',
        content: raw,
        raw,
        displayMode: false,
      });
      lastIndex = delimiterRegex.lastIndex;
      continue;
    }

    primaryTokens.push({
      type: norm.displayMode ? 'block-math' : 'inline-math',
      content: norm.latex,
      raw,
      displayMode: norm.displayMode,
      wasEscaped,
    });

    lastIndex = delimiterRegex.lastIndex;
  }

  if (lastIndex < input.length) {
    const tail = input.slice(lastIndex);
    primaryTokens.push({
      type: 'text',
      content: tail,
      raw: tail,
      displayMode: false,
    });
  }

  // Second pass on remaining text chunks: recover partially malformed delimiters & confident inline raw LaTeX
  const finalTokens: MathSegmentToken[] = [];
  for (const tok of primaryTokens) {
    if (tok.type !== 'text') {
      finalTokens.push(tok);
      continue;
    }
    const recovered = recoverMalformedDelimitersInText(tok.content);
    for (const rTok of recovered) {
      if (rTok.type !== 'text') {
        finalTokens.push(rTok);
        continue;
      }
      const inlineRaw = segmentInlineRawLatexInProse(rTok.content);
      finalTokens.push(...inlineRaw);
    }
  }

  return finalTokens;
}

/**
 * Balanced-tag finder for Node.js environments where DOMParser is unavailable.
 * Locates the exact closing tag matching an opening tag at startIdx without
 * breaking on arbitrarily nested same-name elements (e.g. KaTeX's nested <span> tree).
 */
function findBalancedClosingTagEnd(html: string, startIdx: number, tagName: string): number {
  const lowerTag = tagName.toLowerCase();
  const tagRe = new RegExp(`<(\\/)?${lowerTag}\\b[^>]*>`, 'gi');
  tagRe.lastIndex = startIdx;
  let depth = 0;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(html)) !== null) {
    const isClose = Boolean(m[1]);
    const isSelfClosing = m[0].endsWith('/>');
    if (!isClose && !isSelfClosing) {
      depth++;
    } else if (isClose) {
      depth--;
      if (depth === 0) {
        return m.index + m[0].length;
      }
    }
  }
  return -1;
}

function extractTexFromMathFragment(fragment: string): string | null {
  const annMatch = fragment.match(/<annotation\b[^>]*encoding=["']application\/x-tex["'][^>]*>([\s\S]*?)<\/annotation>/i);
  if (annMatch) return decodeHtmlEntities(annMatch[1]).trim();
  const dataLatexMatch = fragment.match(/data-(?:latex|math|tex)=["']([^"']+)["']/i);
  if (dataLatexMatch) return decodeHtmlEntities(dataLatexMatch[1]).trim();
  const scriptMatch = fragment.match(/<script\b[^>]*type=["']math\/tex[^"']*["'][^>]*>([\s\S]*?)<\/script>/i);
  if (scriptMatch) return decodeHtmlEntities(scriptMatch[1]).trim();
  return null;
}

function renderAndCountLatex(
  rawLatex: string,
  displayMode: boolean,
  counters?: { valid: number; invalid: number },
  originalRawForFallback?: string
): string {
  const norm = normalizeLatexSource(rawLatex, displayMode);
  const valid = validateLatex(norm.latex, displayMode).valid;
  if (counters) {
    if (valid) counters.valid++;
    else counters.invalid++;
  }
  return renderLatexToHtml(rawLatex, displayMode, 'center', originalRawForFallback ?? rawLatex);
}

function extractHtmlMathViaDom(html: string, counters?: { valid: number; invalid: number }): string {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');

  // Remove dangerous/non-content elements upfront
  doc.querySelectorAll('style, iframe, object, embed, base, meta, link').forEach((el) => el.remove());

  const replaceNodeWithMath = (el: Element, latex: string, displayMode: boolean) => {
    const rendered = renderAndCountLatex(latex, displayMode, counters, latex);
    const tpl = doc.createElement('template');
    tpl.innerHTML = rendered;
    const node = tpl.content.firstElementChild;
    if (node && el.parentNode) {
      el.parentNode.replaceChild(node, el);
    }
  };

  // 1. Outermost KaTeX, Gemini (.math-inline / .math-block / [data-math]), and Procurator math containers
  const katexCandidates = Array.from(
    doc.querySelectorAll('.katex-display, .katex, .pr-math-node, .math-block, .math-inline, [data-math], [data-tex]')
  );
  for (const el of katexCandidates) {
    if (!el.isConnected) continue;
    if (el.parentElement?.closest('.katex-display, .katex, .pr-math-node, .math-block, .math-inline, [data-math], [data-tex]')) {
      continue;
    }
    const displayMode =
      el.classList.contains('katex-display') ||
      el.classList.contains('pr-math-block') ||
      el.classList.contains('math-block') ||
      el.getAttribute('data-display') === '1' ||
      el.tagName.toLowerCase() === 'div';
    const ann = el.querySelector('annotation[encoding="application/x-tex"]');
    const latex = (
      ann?.textContent ||
      el.getAttribute('data-latex') ||
      el.getAttribute('data-math') ||
      el.getAttribute('data-tex') ||
      ''
    ).trim();
    if (latex) {
      replaceNodeWithMath(el, latex, displayMode);
    }
  }

  // 2. MathJax v2/v3 containers and scripts
  const mjxCandidates = Array.from(doc.querySelectorAll('mjx-container, .MathJax, .MathJax_Display, script[type^="math/tex"]'));
  for (const el of mjxCandidates) {
    if (!el.isConnected) continue;
    const tag = el.tagName.toLowerCase();
    if (tag === 'script') {
      const typeAttr = (el.getAttribute('type') || '').toLowerCase();
      const displayMode = typeAttr.includes('mode=display');
      const latex = (el.textContent || '').trim();
      const prev = el.previousElementSibling;
      if (prev && (prev.classList.contains('MathJax') || prev.classList.contains('MathJax_Display') || prev.classList.contains('MathJax_Preview'))) {
        prev.remove();
      }
      if (latex) replaceNodeWithMath(el, latex, displayMode);
      continue;
    }
    const displayMode =
      el.getAttribute('display') === 'true' ||
      el.classList.contains('MathJax_Display') ||
      el.getAttribute('jax') === 'display';
    const ann = el.querySelector('annotation[encoding="application/x-tex"]');
    const scriptNext =
      el.nextElementSibling?.tagName.toLowerCase() === 'script' &&
      (el.nextElementSibling.getAttribute('type') || '').startsWith('math/tex')
        ? el.nextElementSibling
        : null;
    const latex = (ann?.textContent || scriptNext?.textContent || el.getAttribute('data-latex') || '').trim();
    if (latex) {
      if (scriptNext) scriptNext.remove();
      replaceNodeWithMath(el, latex, displayMode);
    }
  }

  // 3. Standalone MathML <math> elements containing TeX annotations
  const mathEls = Array.from(doc.querySelectorAll('math'));
  for (const el of mathEls) {
    if (!el.isConnected) continue;
    if (el.closest('.pr-math-node')) continue;
    const ann = el.querySelector('annotation[encoding="application/x-tex"]');
    const latex = (ann?.textContent || '').trim();
    if (latex) {
      const displayMode = el.getAttribute('display') === 'block';
      replaceNodeWithMath(el, latex, displayMode);
    }
  }

  // 4. Clean any leftover orphaned assistive/mathml duplicates outside .pr-math-node
  doc.querySelectorAll('.katex-mathml, .MJX_Assistive_MathML').forEach((el) => {
    if (!el.closest('.pr-math-node')) el.remove();
  });

  // 5. Convert inline/display/recovered LaTeX inside ordinary HTML text nodes (outside code/pre/math)
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  const textNodes: Text[] = [];
  let cur: Node | null;
  while ((cur = walker.nextNode())) {
    const parent = cur.parentElement;
    if (!parent || parent.closest('code, pre, .pr-math-node, script, style')) continue;
    if (cur.nodeValue && (/\\[\(\[]|\$\$|\$|\\[a-zA-Z]{2,}/.test(cur.nodeValue))) {
      textNodes.push(cur as Text);
    }
  }
  for (const tn of textNodes) {
    const val = tn.nodeValue || '';
    const toks = tokenizeTextWithMath(val);
    if (toks.some((t) => t.type !== 'text')) {
      const frag = doc.createDocumentFragment();
      for (const tok of toks) {
        if (tok.type === 'text') {
          frag.appendChild(doc.createTextNode(tok.content));
        } else {
          const tpl = doc.createElement('template');
          tpl.innerHTML = renderAndCountLatex(tok.content, tok.displayMode, counters, tok.raw);
          while (tpl.content.firstChild) frag.appendChild(tpl.content.firstChild);
        }
      }
      tn.parentNode?.replaceChild(frag, tn);
    }
  }

  return doc.body.innerHTML;
}

function extractHtmlMathBalancedFallback(html: string, counters?: { valid: number; invalid: number }): string {
  let out = html;

  const patterns: Array<{ openRe: RegExp; isDisplay: (openTag: string) => boolean }> = [
    {
      openRe: /<(span|div)\b[^>]*\bclass=["'][^"']*\bkatex-display\b[^"']*["'][^>]*>/i,
      isDisplay: () => true,
    },
    {
      openRe: /<(span|div)\b[^>]*\bclass=["'][^"']*\bkatex\b[^"']*["'][^>]*>/i,
      isDisplay: (tag) => /\bkatex-display\b/i.test(tag),
    },
    {
      openRe: /<(span|div)\b[^>]*\b(?:data-math|data-tex)=["'][^"']+["'][^>]*>/i,
      isDisplay: (tag) => /^<div\b/i.test(tag) || /\bmath-block\b/i.test(tag) || /\bdata-display=["']1["']/i.test(tag),
    },
    {
      openRe: /<(mjx-container)\b[^>]*>/i,
      isDisplay: (tag) => /\bdisplay=["']true["']/i.test(tag),
    },
    {
      openRe: /<(span|div)\b[^>]*\bclass=["'][^"']*\bMathJax(?:_Display)?\b[^"']*["'][^>]*>/i,
      isDisplay: (tag) => /\bMathJax_Display\b/i.test(tag),
    },
    {
      openRe: /<(math)\b[^>]*>/i,
      isDisplay: (tag) => /\bdisplay=["']block["']/i.test(tag),
    },
  ];

  // Replace MathJax scripts first if standalone
  out = out.replace(
    /<script\b[^>]*type=["']math\/tex(;\s*mode=display)?["'][^>]*>([\s\S]*?)<\/script>/gi,
    (_m, disp, body) => {
      const tex = decodeHtmlEntities(String(body || '')).trim();
      return tex ? renderAndCountLatex(tex, Boolean(disp), counters, tex) : '';
    }
  );

  for (const { openRe, isDisplay } of patterns) {
    let cursor = 0;
    let rebuilt = '';
    while (cursor < out.length) {
      const slice = out.slice(cursor);
      const m = openRe.exec(slice);
      if (!m) {
        rebuilt += slice;
        break;
      }
      const matchStart = cursor + m.index;
      const tagName = m[1];
      const matchEnd = findBalancedClosingTagEnd(out, matchStart, tagName);
      if (matchEnd === -1) {
        rebuilt += out.slice(cursor, matchStart + m[0].length);
        cursor = matchStart + m[0].length;
        continue;
      }
      const fragment = out.slice(matchStart, matchEnd);
      const tex = extractTexFromMathFragment(fragment);
      if (tex) {
        rebuilt += out.slice(cursor, matchStart);
        rebuilt += renderAndCountLatex(tex, isDisplay(m[0]), counters, tex);
        cursor = matchEnd;
      } else {
        rebuilt += out.slice(cursor, matchStart + m[0].length);
        cursor = matchStart + m[0].length;
      }
    }
    out = rebuilt;
  }

  // Also convert LaTeX tokens inside plain text segments between HTML tags (outside code/pre/pr-math-node)
  let inProtectedDepth = 0;
  let mathNodeDepth = 0;
  const parts = out.split(/(<[^>]+>)/g);
  out = parts
    .map((part) => {
      if (part.startsWith('<')) {
        if (/^<(?:pre|code|script|style)\b/i.test(part) && !part.endsWith('/>')) inProtectedDepth++;
        else if (/^<\/(?:pre|code|script|style)\b/i.test(part)) inProtectedDepth = Math.max(0, inProtectedDepth - 1);
        if (/^<(?:span|div)\b[^>]*\bclass=["'][^"']*\bpr-math-node\b/i.test(part)) mathNodeDepth++;
        else if (mathNodeDepth > 0 && /^<(?:span|div)\b/i.test(part) && !part.endsWith('/>')) mathNodeDepth++;
        else if (mathNodeDepth > 0 && /^<\/(?:span|div)\b/i.test(part)) mathNodeDepth = Math.max(0, mathNodeDepth - 1);
        return part;
      }
      if (inProtectedDepth > 0 || mathNodeDepth > 0 || !part.trim()) return part;
      if (!/\\[\(\[]|\$\$|\$|\\[a-zA-Z]{2,}/.test(part)) return part;
      const decoded = decodeHtmlEntities(part);
      const toks = tokenizeTextWithMath(decoded);
      if (!toks.some((t) => t.type !== 'text')) return part;
      return toks
        .map((t) =>
          t.type === 'text'
            ? escapeHtml(t.content)
            : renderAndCountLatex(t.content, t.displayMode, counters, t.raw)
        )
        .join('');
    })
    .join('');

  return out;
}

function extractAndPreprocessHtmlMathAst(html: string, counters?: { valid: number; invalid: number }): string {
  // Always use the non-fetching balanced/AST path so raw pasted HTML is never parsed into a live/DOMParser DOM tree
  return extractHtmlMathBalancedFallback(html, counters);
}

/**
 * Extracts and deduplicates mathematical equations from HTML copied from AI assistants
 * (ChatGPT, Claude, Gemini, NotebookLM), MathJax, KaTeX, or MathML sources.
 * Uses non-fetching token/balanced AST scanning in both Browser and Node — never attaches fragments to DOM.
 */
export function extractAndPreprocessHtmlMath(
  html: string,
  counters?: { valid: number; invalid: number }
): string {
  if (!html) return '';
  return extractAndPreprocessHtmlMathAst(html, counters);
}

/**
 * Formats inline Markdown (inline code, images, links, bold, italic, strikethrough) around math expressions.
 * Protects code spans and math tokens with sentinels FIRST so emphasis spanning math
 * (e.g. **Input Impedance (\(Z_{in}\)):**) stays completely intact.
 */
export function formatInlineMarkdownAndMath(
  text: string,
  counters?: { valid: number; invalid: number }
): string {
  if (!text) return '';

  const slots: string[] = [];
  const makeSlot = (html: string) => {
    const idx = slots.length;
    slots.push(html);
    return `ZZPRSLOT${idx}ZZ`;
  };

  // 1. Protect inline code `...` first so backticked math or markdown is untouched
  let working = text.replace(/`([^`\n]+)`/g, (_m, code) =>
    makeSlot(`<code class="px-1 py-0.5 rounded font-mono text-[11px] bg-black/20">${escapeHtml(code)}</code>`)
  );

  // 2. Protect Markdown images ![alt](https://...) BEFORE math/links
  working = working.replace(/!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)/g, (_m, alt, url) => {
    const cleanUrl = decodeHtmlEntities(url);
    if (!isSafeHttpUrl(cleanUrl)) return escapeHtml(alt || '');
    return makeSlot(
      `<img src="${escapeHtml(cleanUrl)}" alt="${escapeHtml(alt || '')}" class="my-2 max-w-full rounded-lg border" style="border-color:var(--pr-border);" />`
    );
  });

  // 3. Tokenize math expressions into sentinel slots BEFORE applying bold/italic/links
  const segments = tokenizeTextWithMath(working);
  working = segments
    .map((seg) => {
      if (seg.type === 'inline-math' || seg.type === 'block-math') {
        return makeSlot(renderAndCountLatex(seg.content, seg.displayMode, counters, seg.raw));
      }
      // Decode safe entities in prose (e.g. &#x20;) and escape raw HTML tags
      return escapeHtml(decodeHtmlEntities(seg.content));
    })
    .join('');

  // 4. Apply inline Markdown formatting across prose + math sentinels!
  // Links [title](url) with strict http/https validation — stored in protected slots so bare URL linkifier never double-wraps them
  working = working.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, label, url) => {
    const cleanUrl = decodeHtmlEntities(url);
    const parsed = parseSafeWebUrl(cleanUrl);
    if (!parsed.ok) return label;
    return makeSlot(
      `<a href="${escapeHtml(parsed.href)}" class="pr-web-link" data-pr-web-link="1" rel="noopener noreferrer">${label}</a>`
    );
  });

  // Bare http(s) URLs in prose -> clickable .pr-web-link anchors preserving exact query strings and fragments
  working = working.replace(/(https?:\/\/[^\s<>()[\]"`']+)/gi, (candidate) => {
    const decodedCandidate = decodeHtmlEntities(candidate);
    const { url, trailing } = trimTrailingUrlPunctuation(decodedCandidate);
    const parsed = parseSafeWebUrl(url);
    if (!parsed.ok) return candidate;
    return makeSlot(
      `<a href="${escapeHtml(parsed.href)}" class="pr-web-link" data-pr-web-link="1" rel="noopener noreferrer">${escapeHtml(parsed.href)}</a>${escapeHtml(trailing)}`
    );
  });

  // Bold **...** (can span across math sentinels like **Input Impedance (ZZPRSLOT0ZZ):**)
  working = working.replace(/\*\*([^*\n]+(?:\*(?!\*)[^*\n]+)*)\*\*/g, '<strong>$1</strong>');
  working = working.replace(/(?<![a-zA-Z0-9])__([^_\n]+)__(?![a-zA-Z0-9])/g, '<strong>$1</strong>');

  // Italic *...*
  working = working.replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, '<em>$1</em>');

  // Strikethrough ~~...~~
  working = working.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');

  // Unescape markdown punctuation escapes outside math/code (e.g., \| or \*)
  working = working.replace(/\\([|*#`~])/g, '$1');

  // 5. Restore protected math, images, and inline code slots
  return working.replace(/ZZPRSLOT(\d+)ZZ/g, (_m, idx) => slots[Number(idx)] ?? '');
}

/**
 * Splits a Markdown table row while ignoring escaped pipes (\|) and pipes inside
 * inline code (`...`) or confirmed math delimiters (\(...\), \\(...\\), $...$, \[...\]).
 */
function splitMarkdownTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) trimmed = trimmed.slice(0, -1);

  const cells: string[] = [];
  let current = '';
  let inCode = false;
  let inDollar = false;
  let inParenMath = false;
  let inBracketMath = false;

  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    const next2 = trimmed.slice(i, i + 2);
    const next3 = trimmed.slice(i, i + 3);

    if (ch === '`') {
      inCode = !inCode;
      current += ch;
      continue;
    }

    if (!inCode) {
      if (!inParenMath && !inBracketMath && (next3 === '\\\\(' || next2 === '\\(')) {
        inParenMath = true;
        current += next3 === '\\\\(' ? '\\\\(' : '\\(';
        i += next3 === '\\\\(' ? 2 : 1;
        continue;
      }
      if (inParenMath && (next3 === '\\\\)' || next2 === '\\)')) {
        inParenMath = false;
        current += next3 === '\\\\)' ? '\\\\)' : '\\)';
        i += next3 === '\\\\)' ? 2 : 1;
        continue;
      }
      if (!inParenMath && !inBracketMath && (next3 === '\\\\[' || next2 === '\\[')) {
        inBracketMath = true;
        current += next3 === '\\\\[' ? '\\\\[' : '\\[';
        i += next3 === '\\\\[' ? 2 : 1;
        continue;
      }
      if (inBracketMath && (next3 === '\\\\]' || next2 === '\\]')) {
        inBracketMath = false;
        current += next3 === '\\\\]' ? '\\\\]' : '\\]';
        i += next3 === '\\\\]' ? 2 : 1;
        continue;
      }
      if (!inParenMath && !inBracketMath && ch === '$' && trimmed[i - 1] !== '\\') {
        inDollar = !inDollar;
        current += ch;
        continue;
      }
      if (ch === '\\' && trimmed[i + 1] === '|' && !inDollar && !inParenMath && !inBracketMath) {
        current += '|';
        i++;
        continue;
      }
      if (ch === '|' && !inDollar && !inParenMath && !inBracketMath) {
        cells.push(current.trim());
        current = '';
        continue;
      }
    }

    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('-')) return false;
  const cells = splitMarkdownTableRow(trimmed);
  return cells.length >= 1 && cells.every((c) => /^:?-{2,}:?$/.test(c.trim()));
}

interface ParsedListItem {
  indent: number;
  type: 'ul' | 'ol';
  content: string;
  children: ParsedListItem[];
}

function renderListItemsHtml(
  items: ParsedListItem[],
  counters?: { valid: number; invalid: number }
): string {
  if (items.length === 0) return '';
  const tag = items[0].type;
  const listClass =
    tag === 'ul'
      ? 'my-1.5 ml-5 list-disc space-y-1'
      : 'my-1.5 ml-5 list-decimal space-y-1';
  const body = items
    .map((item) => {
      const innerHtml = formatInlineMarkdownAndMath(item.content, counters);
      const childHtml = item.children.length > 0 ? renderListItemsHtml(item.children, counters) : '';
      return `<li>${innerHtml}${childHtml}</li>`;
    })
    .join('');
  return `<${tag} class="${listClass}">${body}</${tag}>`;
}

function buildNestedListTree(rawItems: Array<{ indent: number; type: 'ul' | 'ol'; content: string }>): ParsedListItem[] {
  const roots: ParsedListItem[] = [];
  const stack: ParsedListItem[] = [];

  for (const raw of rawItems) {
    const node: ParsedListItem = { ...raw, children: [] };
    while (stack.length > 0 && stack[stack.length - 1].indent >= node.indent) {
      stack.pop();
    }
    if (stack.length === 0) {
      roots.push(node);
    } else {
      stack[stack.length - 1].children.push(node);
    }
    stack.push(node);
  }
  return roots;
}

/**
 * Document-level content segmenter & renderer:
 * Divides clipboard explanations into independent semantic components — headings,
 * paragraphs (preserving paragraph & line breaks), numbered & nested bullet lists,
 * blockquotes, horizontal rules, multi-column tables, fenced code blocks, images,
 * hyperlinks, display math blocks, matrices, and inline mathematical expressions —
 * validating and rendering each mathematical expression independently so a single
 * malformed equation never damages surrounding paragraphs or valid formulas.
 */
export function parseMarkdownExplanationToHtml(
  markdown: string,
  counters?: { valid: number; invalid: number }
): string {
  if (!markdown) return '';

  const lines = markdown.split(/\r?\n/);
  const outputBlocks: string[] = [];

  let inCodeBlock = false;
  let codeBlockLines: string[] = [];

  let listBuffer: Array<{ indent: number; type: 'ul' | 'ol'; content: string }> = [];
  let paragraphLines: string[] = [];

  const flushParagraph = () => {
    if (paragraphLines.length === 0) return;
    const renderedLines = paragraphLines.map((pl) => formatInlineMarkdownAndMath(pl, counters));
    const joined = renderedLines.join('<br/>');
    if (joined.includes('class="pr-math-node pr-math-block')) {
      outputBlocks.push(`<div class="my-1.5 leading-relaxed">${joined}</div>`);
    } else {
      outputBlocks.push(`<p class="my-1.5 leading-relaxed">${joined}</p>`);
    }
    paragraphLines = [];
  };

  const flushList = () => {
    if (listBuffer.length === 0) return;
    const tree = buildNestedListTree(listBuffer);
    outputBlocks.push(renderListItemsHtml(tree, counters));
    listBuffer = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    // 1. Fenced code blocks (```)
    if (trimmed.startsWith('```')) {
      if (inCodeBlock) {
        const codeText = escapeHtml(codeBlockLines.join('\n'));
        outputBlocks.push(
          `<pre class="p-3 my-2 rounded-lg font-mono text-xs overflow-x-auto select-all" style="background:#0f172a;color:#e2e8f0;"><code>${codeText}</code></pre>`
        );
        inCodeBlock = false;
        codeBlockLines = [];
      } else {
        flushParagraph();
        flushList();
        inCodeBlock = true;
      }
      continue;
    }

    if (inCodeBlock) {
      codeBlockLines.push(line);
      continue;
    }

    // 2. Standalone multiline display math blocks: $$, \[, \\[, or \begin{env}
    if (trimmed === '$$' || trimmed === '\\[' || trimmed === '\\\\[') {
      flushParagraph();
      flushList();
      const validEndMarkers =
        trimmed === '$$' ? ['$$'] : ['\\]', '\\\\]', ']'];
      const mathLines: string[] = [];
      const startIdx = i;
      let foundClose = false;
      let matchedEndMarker = trimmed === '$$' ? '$$' : '\\]';
      i++;
      while (i < lines.length) {
        const curTrim = lines[i].trim();
        if (validEndMarkers.includes(curTrim)) {
          // Only accept bare ']' if the captured body is genuine math
          if (curTrim === ']' && !STRONG_LATEX_CMD_RE.test(mathLines.join('\n'))) {
            mathLines.push(lines[i]);
            i++;
            continue;
          }
          foundClose = true;
          matchedEndMarker = curTrim === ']' ? '\\]' : curTrim;
          break;
        }
        mathLines.push(lines[i]);
        i++;
      }
      if (foundClose) {
        const rawBlock = `${trimmed}\n${mathLines.join('\n')}\n${matchedEndMarker}`;
        outputBlocks.push(renderAndCountLatex(rawBlock, true, counters, rawBlock));
      } else {
        // Unclosed delimiter — preserve ONLY this line safely without absorbing the rest of the document
        i = startIdx;
        outputBlocks.push(`<p class="my-1.5 leading-relaxed">${escapeHtml(line)}</p>`);
      }
      continue;
    }

    // Multiline \begin{...}...\end{...} standalone block
    const envOpen = trimmed.match(new RegExp(`^\\\\begin\\{(${DISPLAY_ENV_NAMES})\\}`, 'i'));
    if (envOpen) {
      flushParagraph();
      flushList();
      const envName = envOpen[1];
      const endToken = `\\end{${envName}}`;
      if (trimmed.includes(endToken)) {
        outputBlocks.push(renderAndCountLatex(trimmed, true, counters, trimmed));
        continue;
      }
      const blockLines = [line];
      const startIdx = i;
      let foundClose = false;
      while (i + 1 < lines.length) {
        i++;
        blockLines.push(lines[i]);
        if (lines[i].includes(endToken)) {
          foundClose = true;
          break;
        }
      }
      if (foundClose) {
        const rawBlock = blockLines.join('\n');
        outputBlocks.push(renderAndCountLatex(rawBlock, true, counters, rawBlock));
      } else {
        i = startIdx;
        outputBlocks.push(`<p class="my-1.5 leading-relaxed">${escapeHtml(line)}</p>`);
      }
      continue;
    }

    // Single-line display math: $$...$$, \[...\], \\[...\\], or mixed escaped display
    if (
      (trimmed.startsWith('$$') && trimmed.endsWith('$$') && trimmed.length > 4) ||
      (trimmed.startsWith('\\\\[') && (trimmed.endsWith('\\\\]') || trimmed.endsWith('\\]')) && trimmed.length > 5) ||
      (trimmed.startsWith('\\[') && (trimmed.endsWith('\\]') || trimmed.endsWith('\\\\]')) && trimmed.length > 4)
    ) {
      flushParagraph();
      flushList();
      outputBlocks.push(renderAndCountLatex(trimmed, true, counters, trimmed));
      continue;
    }

    // Standalone undelimited LaTeX equation line (e.g. "\int_0^{\pi/2} \sin(x)\,dx = 1")
    // ONLY if the entire line is pure, validated LaTeX with zero English prose!
    if (trimmed && trimmed.includes('\\') && !trimmed.startsWith('#') && !trimmed.startsWith('>') && !trimmed.startsWith('|')) {
      const standaloneLine = isStandaloneMathExpression(trimmed);
      if (standaloneLine.isStandalone && standaloneLine.displayMode) {
        flushParagraph();
        flushList();
        outputBlocks.push(renderAndCountLatex(standaloneLine.latex, true, counters, trimmed));
        continue;
      }
    }

    // 3. Horizontal rules (---, ***, ___)
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      flushParagraph();
      flushList();
      outputBlocks.push('<hr class="my-3 border-t" style="border-color:var(--pr-border);" />');
      continue;
    }

    // 4. Markdown Tables (header line + separator line + body rows)
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1])) {
      flushParagraph();
      flushList();
      const headers = splitMarkdownTableRow(line);
      i++; // advance past separator row
      const bodyRows: string[][] = [];
      while (i + 1 < lines.length) {
        const nextLine = lines[i + 1];
        if (!nextLine.trim() || !nextLine.trim().includes('|')) break;
        i++;
        bodyRows.push(splitMarkdownTableRow(nextLine));
      }

      const colCount = headers.length;
      const theadHtml = `<thead><tr class="border-b" style="border-color:var(--pr-border);background:var(--pr-panel-alt-bg);">${headers
        .map((h) => `<th class="px-3 py-1.5 text-left font-semibold whitespace-nowrap">${formatInlineMarkdownAndMath(h, counters)}</th>`)
        .join('')}</tr></thead>`;

      const tbodyHtml = bodyRows
        .map((cells) => {
          const normalizedCells =
            cells.length < colCount
              ? [...cells, ...Array(colCount - cells.length).fill('')]
              : cells;
          return `<tr class="border-b" style="border-color:var(--pr-border);">${normalizedCells
            .map((c) => `<td class="px-3 py-1.5 align-middle">${formatInlineMarkdownAndMath(c, counters)}</td>`)
            .join('')}</tr>`;
        })
        .join('');

      outputBlocks.push(
        `<div class="my-3 overflow-x-auto"><table class="w-full text-xs border rounded-lg border-collapse" style="border-color:var(--pr-border);">${theadHtml}<tbody>${tbodyHtml}</tbody></table></div>`
      );
      continue;
    }

    // 5. Nested Lists (- item, * item, + item, 1. item)
    const ulMatch = line.match(/^(\s*)[-*+]\s+(.*)$/);
    const olMatch = line.match(/^(\s*)\d+\.\s+(.*)$/);
    if (ulMatch || olMatch) {
      flushParagraph();
      const rawIndent = (olMatch ? olMatch[1] : ulMatch![1]).replace(/\t/g, '  ').length;
      const itemType: 'ul' | 'ol' = olMatch ? 'ol' : 'ul';
      const itemContent = (olMatch ? olMatch[2] : ulMatch![2]).trimEnd();
      listBuffer.push({ indent: rawIndent, type: itemType, content: itemContent });
      continue;
    } else if (listBuffer.length > 0 && trimmed === '') {
      flushList();
      continue;
    } else if (listBuffer.length > 0) {
      flushList();
    }

    // 6. Headings (# H1 .. ###### H6)
    const headingMatch = trimmed.match(/^(#{1,6})\s+(.*)$/);
    if (headingMatch) {
      flushParagraph();
      flushList();
      const level = headingMatch[1].length;
      const text = formatInlineMarkdownAndMath(headingMatch[2], counters);
      const cls =
        level === 1
          ? 'text-lg font-bold my-2'
          : level === 2
          ? 'text-base font-semibold my-2'
          : level === 3
          ? 'text-sm font-semibold my-1.5'
          : 'text-xs font-semibold my-1.5';
      outputBlocks.push(`<h${level} class="${cls}">${text}</h${level}>`);
      continue;
    }

    // 7. Blockquotes (> quote)
    if (trimmed.startsWith('>')) {
      flushParagraph();
      flushList();
      const quote = formatInlineMarkdownAndMath(trimmed.replace(/^>\s*/, ''), counters);
      outputBlocks.push(
        `<blockquote class="pl-3 my-2 border-l-2 italic text-xs" style="border-color:var(--pr-accent);opacity:0.85;">${quote}</blockquote>`
      );
      continue;
    }

    // 8. Empty line separates paragraphs cleanly
    if (!trimmed) {
      flushParagraph();
      flushList();
      continue;
    }

    // 9. Accumulate consecutive non-blank lines into a paragraph (preserving line breaks via <br/>)
    paragraphLines.push(line);
  }

  // Flush remaining open buffers
  flushParagraph();

  if (inCodeBlock && codeBlockLines.length > 0) {
    const codeText = escapeHtml(codeBlockLines.join('\n'));
    outputBlocks.push(
      `<pre class="p-3 my-2 rounded-lg font-mono text-xs overflow-x-auto select-all" style="background:#0f172a;color:#e2e8f0;"><code>${codeText}</code></pre>`
    );
  }

  flushList();

  return sanitizeHtmlSafe(outputBlocks.join('\n'));
}

function countValidMathNodes(html: string): number {
  return (html.match(/class="pr-math-node\b/g) || []).length;
}

function countInvalidMathNodes(html: string): number {
  return (html.match(/class="pr-math-invalid\b/g) || []).length;
}

function hasMarkdownSignals(rawText: string): boolean {
  if (!rawText) return false;
  return (
    /^#{1,6}\s+/m.test(rawText) ||
    (/^\|.+\|/m.test(rawText) && /^\|?\s*:?-{2,}:?\s*\|/m.test(rawText)) ||
    /^\s*[-*+]\s+/m.test(rawText) ||
    /^\s*\d+\.\s+/m.test(rawText) ||
    /^```/m.test(rawText) ||
    /^(?:-{3,}|\*{3,}|_{3,})$/m.test(rawText) ||
    /\*\*[^*\n]+\*\*/.test(rawText) ||
    /^>\s+/m.test(rawText) ||
    /!\[[^\]]*\]\(https?:\/\/[^\s)]+\)/.test(rawText) ||
    /\[[^\]]+\]\(https?:\/\/[^\s)]+\)/.test(rawText)
  );
}

/**
 * Universal paste processor shared across every Notes editing surface
 * (main flow, free writing regions, text boxes, shared child notes, and local Safe Notes).
 *
 * Architecture:
 * 1. Inspects both text/html and text/plain clipboard representations.
 * 2. Never passes an entire mixed-content document into KaTeX.
 * 3. Only permits whole-content math rendering when `isStandaloneMathExpression` confirms
 *    the entire clipboard is a single standalone, validated mathematical expression.
 * 4. Segments multi-paragraph / mixed educational explanations into independent semantic
 *    blocks (headings, paragraphs, lists, tables, code, images, links, display equations,
 *    matrices, and inline equations) and validates every equation independently.
 */
export function processPastedClipboard(
  clipboardData: { html?: string; text?: string },
  mode: MathPasteMode = 'auto'
): PasteProcessResult {
  const rawHtml = clipboardData.html || '';
  const rawText = clipboardData.text || '';
  const plainTextHtml = rawText
    ? escapeHtml(rawText).replace(/\r?\n/g, '<br/>')
    : sanitizeHtmlSafe(rawHtml);

  // 1. Preserve mode (Ctrl+Shift+V or Settings = Preserve): insert plain text without conversion
  if (mode === 'preserve') {
    return {
      html: plainTextHtml,
      plainTextHtml,
      hasMath: false,
      hasRichMarkdown: false,
      isHighConfidence: false,
      isMediumConfidence: false,
      formulasCount: 0,
      validFormulasCount: 0,
      invalidFormulasCount: 0,
      rawText,
    };
  }

  // 2. Fast-path ONLY for genuine standalone single mathematical expressions (never mixed documents!)
  if (rawText && !rawHtml) {
    const standalone = isStandaloneMathExpression(rawText);
    if (standalone.isStandalone) {
      const counters = { valid: 0, invalid: 0 };
      const rendered = sanitizeHtmlSafe(
        renderAndCountLatex(standalone.latex, standalone.displayMode, counters, rawText)
      );
      const total = counters.valid + counters.invalid;
      const shouldAsk = mode === 'ask' && total > 0;
      return {
        html: rendered,
        plainTextHtml,
        hasMath: total > 0,
        hasRichMarkdown: false,
        isHighConfidence: !shouldAsk && counters.valid > 0,
        isMediumConfidence: shouldAsk,
        formulasCount: total,
        validFormulasCount: counters.valid,
        invalidFormulasCount: counters.invalid,
        rawText,
      };
    }
  }

  // 3. Evaluate HTML candidate (ChatGPT, Gemini, Claude, NotebookLM, MathJax, KaTeX, MathML, rich HTML)
  let htmlCandidate: {
    html: string;
    validCount: number;
    invalidCount: number;
    hasStructure: boolean;
  } | null = null;

  if (rawHtml) {
    const looksLikeMathOrRichHtml =
      /<(?:span|div|math|mjx-container|script)\b[^>]*\b(?:katex|MathJax|mathml|math\/tex|pr-math-node|math-inline|math-block|data-math|data-tex)\b/i.test(
        rawHtml
      ) ||
      /application\/x-tex/i.test(rawHtml) ||
      /<(?:h[1-6]|table|ul|ol|pre|blockquote|img|a|p|strong|em)\b/i.test(rawHtml);

    if (looksLikeMathOrRichHtml) {
      const htmlCounters = { valid: 0, invalid: 0 };
      const extracted = sanitizeHtmlSafe(extractAndPreprocessHtmlMath(rawHtml, htmlCounters));
      const validNodes = Math.max(htmlCounters.valid, countValidMathNodes(extracted));
      const invalidNodes = Math.max(htmlCounters.invalid, countInvalidMathNodes(extracted));
      const hasStructure = /<(?:h[1-6]|table|ul|ol|pre|blockquote|img|hr|a|strong|em)\b/i.test(extracted);
      if (validNodes > 0 || invalidNodes > 0 || hasStructure) {
        htmlCandidate = {
          html: extracted,
          validCount: validNodes,
          invalidCount: invalidNodes,
          hasStructure,
        };
      }
    }
  }

  // 4. Evaluate Document-Level Segmented Plain-Text / Markdown + Math candidate
  let textCandidate: {
    html: string;
    validCount: number;
    invalidCount: number;
    hasStructure: boolean;
    hasMultiParagraph: boolean;
  } | null = null;

  if (rawText) {
    const hasMd = hasMarkdownSignals(rawText);
    const hasMultiParagraph = /\r?\n\s*\r?\n/.test(rawText) || rawText.split(/\r?\n/).length >= 2;
    const standalone = isStandaloneMathExpression(rawText);

    if (standalone.isStandalone) {
      const counters = { valid: 0, invalid: 0 };
      const rendered = sanitizeHtmlSafe(
        renderAndCountLatex(standalone.latex, standalone.displayMode, counters, rawText)
      );
      textCandidate = {
        html: rendered,
        validCount: counters.valid,
        invalidCount: counters.invalid,
        hasStructure: false,
        hasMultiParagraph: false,
      };
    } else {
      const counters = { valid: 0, invalid: 0 };
      const rendered = parseMarkdownExplanationToHtml(rawText, counters);
      const totalFormulas = counters.valid + counters.invalid;
      if (hasMd || totalFormulas > 0 || (hasMultiParagraph && (totalFormulas > 0 || hasMd))) {
        textCandidate = {
          html: rendered,
          validCount: counters.valid,
          invalidCount: counters.invalid,
          hasStructure: hasMd || (hasMultiParagraph && totalFormulas > 0),
          hasMultiParagraph,
        };
      }
    }
  }

  // 5. Select the higher-fidelity candidate between HTML extraction and Document-Level Markdown+Math
  const htmlTotal = htmlCandidate ? htmlCandidate.validCount + htmlCandidate.invalidCount : 0;
  const textTotal = textCandidate ? textCandidate.validCount + textCandidate.invalidCount : 0;

  const useHtmlCandidate =
    htmlCandidate !== null &&
    (textCandidate === null ||
      (htmlCandidate.validCount > textCandidate.validCount) ||
      (htmlCandidate.validCount > 0 &&
        htmlCandidate.validCount === textCandidate.validCount &&
        htmlCandidate.invalidCount <= textCandidate.invalidCount &&
        (!textCandidate.hasStructure || htmlCandidate.hasStructure)) ||
      (htmlTotal === 0 && textTotal === 0 && htmlCandidate.hasStructure && !textCandidate.hasStructure));

  if (useHtmlCandidate && htmlCandidate) {
    const total = htmlCandidate.validCount + htmlCandidate.invalidCount;
    const hasMath = total > 0;
    const shouldAsk = mode === 'ask' && (hasMath || htmlCandidate.hasStructure);
    return {
      html: htmlCandidate.html,
      plainTextHtml,
      hasMath,
      hasRichMarkdown: htmlCandidate.hasStructure,
      isHighConfidence: !shouldAsk && (hasMath || htmlCandidate.hasStructure),
      isMediumConfidence: shouldAsk,
      formulasCount: total,
      validFormulasCount: htmlCandidate.validCount,
      invalidFormulasCount: htmlCandidate.invalidCount,
      rawText,
    };
  }

  if (textCandidate && (textTotal > 0 || textCandidate.hasStructure)) {
    const hasMath = textTotal > 0;
    const shouldAsk = mode === 'ask' && (hasMath || textCandidate.hasStructure);
    return {
      html: textCandidate.html,
      plainTextHtml,
      hasMath,
      hasRichMarkdown: textCandidate.hasStructure,
      isHighConfidence: !shouldAsk && (hasMath || textCandidate.hasStructure),
      isMediumConfidence: shouldAsk,
      formulasCount: textTotal,
      validFormulasCount: textCandidate.validCount,
      invalidFormulasCount: textCandidate.invalidCount,
      rawText,
    };
  }

  // 6. Ordinary content without math or markdown structure — NEVER force into KaTeX!
  // Preserve paragraph breaks cleanly if multi-paragraph plain text, or sanitize rich HTML.
  const fallbackHtml = rawHtml
    ? sanitizeHtmlSafe(rawHtml)
    : rawText && /\r?\n\s*\r?\n/.test(rawText)
    ? parseMarkdownExplanationToHtml(rawText)
    : plainTextHtml;

  return {
    html: fallbackHtml,
    plainTextHtml,
    hasMath: false,
    hasRichMarkdown: /<(?:table|pre|h[1-6]|ul|ol|img|a|strong|em)\b/i.test(fallbackHtml),
    isHighConfidence: false,
    isMediumConfidence: false,
    formulasCount: 0,
    validFormulasCount: 0,
    invalidFormulasCount: 0,
    rawText,
  };
}

/**
 * Safely reformats previously pasted `<code class="pr-math-invalid">...</code>` blocks
 * inside saved note HTML (for example, legacy documents flattened into one invalid math block)
 * without duplicating content or modifying valid math nodes.
 */
export function reformatInvalidMathBlocksInHtml(html: string): {
  html: string;
  reformattedCount: number;
} {
  if (!html || !html.includes('pr-math-invalid')) {
    return { html, reformattedCount: 0 };
  }

  let reformattedCount = 0;
  const updated = html.replace(
    /<code\b[^>]*\bclass=["'][^"']*\bpr-math-invalid\b[^"']*["'][^>]*>([\s\S]*?)<\/code>/gi,
    (fullMatch, innerEncoded) => {
      const rawText = decodeHtmlEntities(
        String(innerEncoded || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')
      ).trim();
      if (!rawText) return fullMatch;

      // Re-run the document-level paste engine on the preserved raw text
      const result = processPastedClipboard({ text: rawText }, 'auto');
      // Only replace if reformatting genuinely improved structure or rendered valid math
      const improved =
        result.validFormulasCount > 0 ||
        result.hasRichMarkdown ||
        /<(?:p|h[1-6]|ul|ol|table|pre|blockquote)\b/i.test(result.html);
      if (!improved) {
        return fullMatch;
      }

      reformattedCount++;
      return result.html;
    }
  );

  return { html: sanitizeHtmlSafe(updated), reformattedCount };
}

/**
 * Inspects contentEditable selection during typing to detect when a complete
 * mathematical delimiter was closed ($...$, \(...\), \[...\], $$...$$).
 */
export function detectCompletedMathAtCursor(
  textNode: Text,
  cursorOffset: number
): { startOffset: number; endOffset: number; rawLatex: string; displayMode: boolean } | null {
  const fullText = textNode.nodeValue ?? textNode.textContent ?? '';
  let textBefore = fullText.slice(0, cursorOffset);
  let effectiveEnd = cursorOffset;
  if (textBefore.endsWith(' ')) {
    textBefore = textBefore.slice(0, -1);
    effectiveEnd--;
  }

  const doubleDollarMatch = textBefore.match(/\$\$([^\n$]+?)\$\$$/);
  if (doubleDollarMatch) {
    const rawLatex = doubleDollarMatch[1];
    const startOffset = effectiveEnd - doubleDollarMatch[0].length;
    return { startOffset, endOffset: effectiveEnd, rawLatex, displayMode: true };
  }

  const bracketDisplayMatch = textBefore.match(/\\\[([^\n]+?)\\\]$/);
  if (bracketDisplayMatch) {
    const rawLatex = bracketDisplayMatch[1];
    const startOffset = effectiveEnd - bracketDisplayMatch[0].length;
    return { startOffset, endOffset: effectiveEnd, rawLatex, displayMode: true };
  }

  const parenInlineMatch = textBefore.match(/\\\(([\s\S]+?)\\\)$/);
  if (parenInlineMatch) {
    const rawLatex = parenInlineMatch[1];
    const startOffset = effectiveEnd - parenInlineMatch[0].length;
    return { startOffset, endOffset: effectiveEnd, rawLatex, displayMode: false };
  }

  const singleDollarMatch = textBefore.match(/(?<!\\)\$([^\n$]+?)(?<!\\)\$$/);
  if (singleDollarMatch) {
    const rawLatex = singleDollarMatch[1];
    if (!isCurrencyOrFalsePositive(`$${rawLatex}$`)) {
      const startOffset = effectiveEnd - singleDollarMatch[0].length;
      return { startOffset, endOffset: effectiveEnd, rawLatex, displayMode: false };
    }
  }

  return null;
}
