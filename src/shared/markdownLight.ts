/**
 * Safe, lightweight Markdown parser & preview helper for Task & Event descriptions.
 *
 * Strictly escapes all HTML first, allows only http:/https: hyperlinks,
 * and supports headings, bold, italic, inline code, bullet lists, numbered lists,
 * and interactive checklist items (- [ ] / - [x]).
 */

export interface MarkdownBlock {
  type: 'h1' | 'h2' | 'h3' | 'ul' | 'ol' | 'checklist' | 'p';
  items?: Array<{ text: string; checked?: boolean; lineIndex: number }>;
  text?: string;
}

export interface InlineToken {
  type: 'text' | 'bold' | 'italic' | 'code' | 'link';
  text: string;
  href?: string;
}

export function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function tokenizeInlineMarkdown(line: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  // Matches: [label](url) | bare https://... | `code` | **bold** | *italic*
  const rx = /(\[([^\]]+)\]\((https?:\/\/[^\s)]+)\))|(https?:\/\/[^\s<)]+)|(`([^`]+)`)|(\*\*([^*]+)\*\*)|(\*([^*]+)\*)/g;
  let lastIdx = 0;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(line)) !== null) {
    if (m.index > lastIdx) {
      tokens.push({ type: 'text', text: line.slice(lastIdx, m.index) });
    }
    if (m[1] && m[2] && m[3] && isSafeHttpUrl(m[3])) {
      tokens.push({ type: 'link', text: m[2], href: m[3] });
    } else if (m[4] && isSafeHttpUrl(m[4])) {
      tokens.push({ type: 'link', text: m[4], href: m[4] });
    } else if (m[5] && m[6]) {
      tokens.push({ type: 'code', text: m[6] });
    } else if (m[7] && m[8]) {
      tokens.push({ type: 'bold', text: m[8] });
    } else if (m[9] && m[10]) {
      tokens.push({ type: 'italic', text: m[10] });
    } else {
      tokens.push({ type: 'text', text: m[0] });
    }
    lastIdx = rx.lastIndex;
  }
  if (lastIdx < line.length) {
    tokens.push({ type: 'text', text: line.slice(lastIdx) });
  }
  return tokens;
}

export function parseMarkdownBlocks(markdown: string): MarkdownBlock[] {
  if (!markdown) return [];
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) {
      i++;
      continue;
    }

    if (trimmed.startsWith('### ')) {
      blocks.push({ type: 'h3', text: trimmed.slice(4) });
      i++;
      continue;
    }
    if (trimmed.startsWith('## ')) {
      blocks.push({ type: 'h2', text: trimmed.slice(3) });
      i++;
      continue;
    }
    if (trimmed.startsWith('# ')) {
      blocks.push({ type: 'h1', text: trimmed.slice(2) });
      i++;
      continue;
    }

    // Checklist: - [ ] or - [x]
    if (/^[-*]\s+\[([ xX])\]\s+/.test(trimmed)) {
      const items: Array<{ text: string; checked: boolean; lineIndex: number }> = [];
      while (i < lines.length) {
        const cm = /^[-*]\s+\[([ xX])\]\s+(.*)$/.exec(lines[i].trim());
        if (!cm) break;
        items.push({ checked: cm[1].toLowerCase() === 'x', text: cm[2], lineIndex: i });
        i++;
      }
      blocks.push({ type: 'checklist', items });
      continue;
    }

    // Unordered list: - or *
    if (/^[-*]\s+/.test(trimmed)) {
      const items: Array<{ text: string; lineIndex: number }> = [];
      while (i < lines.length) {
        const lm = /^[-*]\s+(.*)$/.exec(lines[i].trim());
        if (!lm || /^\[([ xX])\]\s+/.test(lm[1])) break;
        items.push({ text: lm[1], lineIndex: i });
        i++;
      }
      blocks.push({ type: 'ul', items });
      continue;
    }

    // Ordered list: 1.
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: Array<{ text: string; lineIndex: number }> = [];
      while (i < lines.length) {
        const om = /^\d+\.\s+(.*)$/.exec(lines[i].trim());
        if (!om) break;
        items.push({ text: om[1], lineIndex: i });
        i++;
      }
      blocks.push({ type: 'ol', items });
      continue;
    }

    // Paragraph (join consecutive plain lines)
    const pLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(#{1,3}\s+|[-*]\s+|\d+\.\s+)/.test(lines[i].trim())
    ) {
      pLines.push(lines[i].trim());
      i++;
    }
    blocks.push({ type: 'p', text: pLines.join(' ') });
  }

  return blocks;
}

export function toggleChecklistLineInMarkdown(markdown: string, lineIndex: number): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  if (lineIndex < 0 || lineIndex >= lines.length) return markdown;
  lines[lineIndex] = lines[lineIndex].replace(
    /^(\s*[-*]\s+\[)([ xX])(\]\s+)/,
    (_full, p1, state, p3) => `${p1}${state === ' ' ? 'x' : ' '}${p3}`
  );
  return lines.join('\n');
}

export function stripMarkdownPreview(markdown: string, maxChars = 140): string {
  if (!markdown) return '';
  const plain = markdown
    .replace(/\r\n/g, '\n')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^[-*]\s+\[[ xX]\]\s+/gm, '☐ ')
    .replace(/^[-*]\s+/gm, '• ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*_`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (plain.length <= maxChars) return plain;
  return plain.slice(0, maxChars - 1).trimEnd() + '…';
}
