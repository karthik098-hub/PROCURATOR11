/**
 * Non-fetching, dependency-free HTML tokenizer and tolerant AST tree builder.
 * Runs identically in Node.js and the browser without ever attaching untrusted
 * fragments to a live DOM or triggering remote fetches / script execution.
 */

export interface AstTextNode {
  type: 'text';
  text: string;
}

export interface AstElementNode {
  type: 'element';
  tag: string;
  attrs: Record<string, string>;
  children: AstNode[];
}

export type AstNode = AstTextNode | AstElementNode;

const VOID_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

const RAW_TEXT_TAGS = new Set(['script', 'style', 'textarea', 'title', 'xmp']);

const BLOCK_TAGS = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'details',
  'dialog',
  'dd',
  'div',
  'dl',
  'dt',
  'fieldset',
  'figcaption',
  'figure',
  'footer',
  'form',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hgroup',
  'hr',
  'li',
  'main',
  'nav',
  'ol',
  'p',
  'pre',
  'section',
  'table',
  'ul',
]);

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  times: '×',
  minus: '−',
  plusmn: '±',
  divide: '÷',
  copy: '©',
  reg: '®',
  trade: '™',
  hellip: '…',
  laquo: '«',
  raquo: '»',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  bull: '•',
  middot: '·',
  deg: '°',
  le: '≤',
  ge: '≥',
  ne: '≠',
  approx: '≈',
  infin: '∞',
  larr: '←',
  rarr: '→',
  uarr: '↑',
  darr: '↓',
  harr: '↔',
};

export function decodeHtmlAttrAndText(raw: string): string {
  if (!raw || !raw.includes('&')) return raw;
  return raw.replace(/&(?:#x([0-9a-fA-F]+)|#(\d+)|([a-zA-Z][a-zA-Z0-9]+));/g, (full, hex, dec, name) => {
    if (hex) {
      const cp = parseInt(hex, 16);
      if (cp === 0x20 || cp === 0xa0) return ' ';
      if (Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff) {
        return String.fromCodePoint(cp);
      }
      return full;
    }
    if (dec) {
      const cp = parseInt(dec, 10);
      if (cp === 32 || cp === 160) return ' ';
      if (Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff) {
        return String.fromCodePoint(cp);
      }
      return full;
    }
    if (name && Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, name)) {
      return NAMED_ENTITIES[name];
    }
    return full;
  });
}

function parseTagAttributes(attrSource: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  let i = 0;
  const len = attrSource.length;

  while (i < len) {
    while (i < len && /[\s/]/.test(attrSource[i])) i++;
    if (i >= len) break;

    const nameStart = i;
    while (i < len && !/[\s=/>]/.test(attrSource[i])) i++;
    const rawName = attrSource.slice(nameStart, i).toLowerCase();
    if (!rawName) {
      i++;
      continue;
    }

    while (i < len && /\s/.test(attrSource[i])) i++;

    let val = '';
    if (i < len && attrSource[i] === '=') {
      i++;
      while (i < len && /\s/.test(attrSource[i])) i++;
      if (i < len && (attrSource[i] === '"' || attrSource[i] === "'")) {
        const quote = attrSource[i];
        i++;
        const valStart = i;
        while (i < len && attrSource[i] !== quote) i++;
        val = decodeHtmlAttrAndText(attrSource.slice(valStart, i));
        if (i < len && attrSource[i] === quote) i++;
      } else {
        const valStart = i;
        while (i < len && !/[\s>]/.test(attrSource[i])) i++;
        val = decodeHtmlAttrAndText(attrSource.slice(valStart, i));
      }
    }

    if (!Object.prototype.hasOwnProperty.call(attrs, rawName)) {
      attrs[rawName] = val;
    }
  }
  return attrs;
}

function findTagClose(html: string, startAfterName: number): { endIdx: number; rawAttrs: string; selfClosing: boolean } {
  let i = startAfterName;
  const len = html.length;
  let quote: string | null = null;
  while (i < len) {
    const ch = html[i];
    if (quote) {
      if (ch === quote) quote = null;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      i++;
      continue;
    }
    if (ch === '>') {
      const inner = html.slice(startAfterName, i);
      const selfClosing = /\/\s*$/.test(inner);
      const rawAttrs = selfClosing ? inner.replace(/\/\s*$/, '') : inner;
      return { endIdx: i + 1, rawAttrs, selfClosing };
    }
    i++;
  }
  return { endIdx: len, rawAttrs: html.slice(startAfterName), selfClosing: false };
}

function pushText(parent: AstElementNode, text: string) {
  if (!text) return;
  const last = parent.children[parent.children.length - 1];
  if (last && last.type === 'text') {
    last.text += text;
  } else {
    parent.children.push({ type: 'text', text });
  }
}

/**
 * Parses an HTML fragment into a safe non-fetching AST root node (`tag: 'root'`).
 */
export function parseHtmlToAst(html: string): AstElementNode {
  const root: AstElementNode = { type: 'element', tag: 'root', attrs: {}, children: [] };
  if (!html) return root;

  const stack: AstElementNode[] = [root];
  const current = () => stack[stack.length - 1];
  const closeIfTop = (tag: string) => {
    if (stack.length > 1 && stack[stack.length - 1].tag === tag) {
      stack.pop();
    }
  };
  const closeUpTo = (tag: string) => {
    for (let k = stack.length - 1; k >= 1; k--) {
      if (stack[k].tag === tag) {
        stack.length = k;
        return;
      }
    }
  };

  let i = 0;
  const len = html.length;

  while (i < len) {
    const lt = html.indexOf('<', i);
    if (lt === -1) {
      pushText(current(), decodeHtmlAttrAndText(html.slice(i)));
      break;
    }
    if (lt > i) {
      pushText(current(), decodeHtmlAttrAndText(html.slice(i, lt)));
      i = lt;
    }

    // Comment <!-- ... -->
    if (html.startsWith('<!--', i)) {
      const endComment = html.indexOf('-->', i + 4);
      i = endComment === -1 ? len : endComment + 3;
      continue;
    }

    // Doctype / Processing instruction / CDATA
    if (html.startsWith('<!', i) || html.startsWith('<?', i)) {
      const endDecl = html.indexOf('>', i + 2);
      i = endDecl === -1 ? len : endDecl + 1;
      continue;
    }

    // Closing tag </tag>
    if (html[i + 1] === '/') {
      const closeMatch = html.slice(i + 2).match(/^([a-zA-Z][a-zA-Z0-9:-]*)\b[^>]*>/);
      if (!closeMatch) {
        pushText(current(), '<');
        i += 1;
        continue;
      }
      const tag = closeMatch[1].toLowerCase();
      closeUpTo(tag);
      i += 2 + closeMatch[0].length;
      continue;
    }

    // Opening tag <tag ...>
    const openMatch = html.slice(i + 1).match(/^([a-zA-Z][a-zA-Z0-9:-]*)(?=[\s/>]|$)/);
    if (!openMatch) {
      pushText(current(), '<');
      i += 1;
      continue;
    }
    const tag = openMatch[1].toLowerCase();
    const afterName = i + 1 + openMatch[1].length;
    const { endIdx, rawAttrs, selfClosing } = findTagClose(html, afterName);
    const attrs = parseTagAttributes(rawAttrs);

    // Implicit HTML structural closures matching standard browser recovery
    if (BLOCK_TAGS.has(tag)) {
      closeIfTop('p');
    }
    if (tag === 'li') {
      closeIfTop('li');
    } else if (tag === 'tr') {
      closeIfTop('td');
      closeIfTop('th');
      closeIfTop('tr');
    } else if (tag === 'td' || tag === 'th') {
      closeIfTop('td');
      closeIfTop('th');
    } else if (tag === 'thead' || tag === 'tbody' || tag === 'tfoot') {
      closeIfTop('td');
      closeIfTop('th');
      closeIfTop('tr');
      closeIfTop('thead');
      closeIfTop('tbody');
      closeIfTop('tfoot');
    }

    const el: AstElementNode = { type: 'element', tag, attrs, children: [] };
    current().children.push(el);
    i = endIdx;

    if (RAW_TEXT_TAGS.has(tag) && !selfClosing) {
      const closeRe = new RegExp(`</${tag}\\s*>`, 'i');
      const m = closeRe.exec(html.slice(i));
      if (m) {
        if (m.index > 0) {
          el.children.push({ type: 'text', text: html.slice(i, i + m.index) });
        }
        i += m.index + m[0].length;
      } else {
        if (i < len) {
          el.children.push({ type: 'text', text: html.slice(i) });
        }
        i = len;
      }
      continue;
    }

    if (!VOID_TAGS.has(tag) && !selfClosing) {
      stack.push(el);
    }
  }

  return root;
}

export function astElementTextContent(node: AstNode): string {
  if (node.type === 'text') return node.text;
  let out = '';
  for (const child of node.children) {
    out += astElementTextContent(child);
  }
  return out;
}

export function astHasClass(node: AstElementNode, cls: string): boolean {
  const raw = node.attrs.class;
  if (!raw) return false;
  return raw.split(/\s+/).includes(cls);
}

export function findDescendantInAst(
  node: AstElementNode,
  predicate: (el: AstElementNode) => boolean
): AstElementNode | null {
  for (const child of node.children) {
    if (child.type === 'element') {
      if (predicate(child)) return child;
      const found = findDescendantInAst(child, predicate);
      if (found) return found;
    }
  }
  return null;
}

export function escapeAttrValue(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function escapeTextContent(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
