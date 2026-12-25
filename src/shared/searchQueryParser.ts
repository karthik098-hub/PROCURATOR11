export type SupportedSearchOperator =
  | 'type'
  | 'subject'
  | 'project'
  | 'status'
  | 'priority'
  | 'due'
  | 'created'
  | 'size'
  | 'tag'
  | 'folder'
  | 'category'
  | 'subcategory'
  | 'amount';

export const SUPPORTED_SEARCH_OPERATORS: ReadonlySet<SupportedSearchOperator> = new Set<SupportedSearchOperator>([
  'type',
  'subject',
  'project',
  'status',
  'priority',
  'due',
  'created',
  'size',
  'tag',
  'folder',
  'category',
  'subcategory',
  'amount',
]);

export interface NumericRangeFilter {
  min?: number;
  max?: number;
  minExclusive?: boolean;
  maxExclusive?: boolean;
}

export interface DateFilterSpec {
  raw: string;
  keyword?: 'today' | 'tomorrow' | 'overdue' | 'this_week' | 'this_month';
  from?: string;
  to?: string;
  exact?: string;
}

export interface ParsedSearchQuery {
  rawQuery: string;
  isCommandMode: boolean;
  commandText: string;
  freeTerms: string[];
  phrases: string[];
  excludedTerms: string[];
  operators: Record<string, string[]>;
  amountFilters: NumericRangeFilter[];
  sizeFilters: NumericRangeFilter[];
  dueFilters: DateFilterSpec[];
  createdFilters: DateFilterSpec[];
  warnings: string[];
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function parseSizeBytes(token: string): number | null {
  const m = /^(\d+(?:\.\d+)?)(b|kb|mb|gb)?$/i.exec(token.trim());
  if (!m) return null;
  const num = Number(m[1]);
  if (!Number.isFinite(num) || num < 0) return null;
  const unit = (m[2] || 'b').toLowerCase();
  const mult =
    unit === 'gb' ? 1024 * 1024 * 1024 : unit === 'mb' ? 1024 * 1024 : unit === 'kb' ? 1024 : 1;
  return Math.round(num * mult);
}

export function parseNumericComparator(
  raw: string,
  unitParser: (s: string) => number | null
): NumericRangeFilter | null {
  const s = raw.trim();
  if (!s) return null;
  if (s.includes('..')) {
    const [left, right] = s.split('..');
    const min = left ? unitParser(left) : undefined;
    const max = right ? unitParser(right) : undefined;
    if ((left && min === null) || (right && max === null)) return null;
    if (min === undefined && max === undefined) return null;
    return {
      min: min ?? undefined,
      max: max ?? undefined,
    };
  }
  if (s.startsWith('>=')) {
    const val = unitParser(s.slice(2));
    return val === null ? null : { min: val };
  }
  if (s.startsWith('<=')) {
    const val = unitParser(s.slice(2));
    return val === null ? null : { max: val };
  }
  if (s.startsWith('>')) {
    const val = unitParser(s.slice(1));
    return val === null ? null : { min: val, minExclusive: true };
  }
  if (s.startsWith('<')) {
    const val = unitParser(s.slice(1));
    return val === null ? null : { max: val, maxExclusive: true };
  }
  const exact = unitParser(s);
  return exact === null ? null : { min: exact, max: exact };
}

function parseRupeesToPaiseToken(raw: string): number | null {
  const cleaned = raw.trim().replace(/^[₹$€£]/, '').replace(/,/g, '');
  if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) return null;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100);
}

export function parseDateOperator(raw: string): DateFilterSpec | null {
  const lower = raw.trim().toLowerCase();
  if (
    lower === 'today' ||
    lower === 'tomorrow' ||
    lower === 'overdue' ||
    lower === 'this_week' ||
    lower === 'this_month'
  ) {
    return { raw, keyword: lower };
  }
  if (lower.includes('..')) {
    const [left, right] = lower.split('..');
    if ((left && !ISO_DATE_RE.test(left)) || (right && !ISO_DATE_RE.test(right))) return null;
    if (!left && !right) return null;
    return { raw, from: left || undefined, to: right || undefined };
  }
  if (lower.startsWith('>=') && ISO_DATE_RE.test(lower.slice(2))) {
    return { raw, from: lower.slice(2) };
  }
  if (lower.startsWith('<=') && ISO_DATE_RE.test(lower.slice(2))) {
    return { raw, to: lower.slice(2) };
  }
  if (lower.startsWith('>') && ISO_DATE_RE.test(lower.slice(1))) {
    return { raw, from: lower.slice(1) };
  }
  if (lower.startsWith('<') && ISO_DATE_RE.test(lower.slice(1))) {
    return { raw, to: lower.slice(1) };
  }
  if (ISO_DATE_RE.test(lower)) {
    return { raw, exact: lower };
  }
  return null;
}

/**
 * Safely parse a search query with quoted phrases, exclusions, and typed operators.
 * Never throws and always reports malformed or unrecognized operator syntax explicitly.
 */
export function parseSearchQuery(rawInput: string): ParsedSearchQuery {
  const rawQuery = String(rawInput || '').trim();
  const result: ParsedSearchQuery = {
    rawQuery,
    isCommandMode: false,
    commandText: '',
    freeTerms: [],
    phrases: [],
    excludedTerms: [],
    operators: {},
    amountFilters: [],
    sizeFilters: [],
    dueFilters: [],
    createdFilters: [],
    warnings: [],
  };

  if (!rawQuery) return result;

  if (rawQuery.startsWith('>')) {
    result.isCommandMode = true;
    result.commandText = rawQuery.slice(1).trim();
    return result;
  }

  // Tokenize respecting double quotes (including op:"quoted value" and -"quoted phrase")
  const tokens: Array<{ raw: string; quoted: boolean }> = [];
  let i = 0;
  const n = rawQuery.length;
  while (i < n) {
    while (i < n && /\s/.test(rawQuery[i])) i++;
    if (i >= n) break;

    let token = '';
    let quoted = false;
    while (i < n && !/\s/.test(rawQuery[i])) {
      if (rawQuery[i] === '"') {
        quoted = true;
        i++; // skip opening quote
        const start = i;
        while (i < n && rawQuery[i] !== '"') {
          token += rawQuery[i];
          i++;
        }
        if (i >= n) {
          result.warnings.push(`Unclosed quote near "${rawQuery.slice(start, Math.min(n, start + 24))}"`);
        } else {
          i++; // skip closing quote
        }
      } else {
        token += rawQuery[i];
        i++;
      }
    }
    if (token) tokens.push({ raw: token, quoted });
  }

  for (const tok of tokens) {
    const t = tok.raw;

    // Exclusion (-term or -"phrase")
    if (t.startsWith('-') && t.length > 1 && !t.includes(':')) {
      const cleaned = t.slice(1).trim();
      if (cleaned) result.excludedTerms.push(cleaned);
      continue;
    }

    // Operator (key:value)
    const colonIdx = t.indexOf(':');
    if (colonIdx > 0 && !t.startsWith('http:') && !t.startsWith('https:')) {
      const key = t.slice(0, colonIdx).toLowerCase();
      const value = t.slice(colonIdx + 1).trim();

      if (!SUPPORTED_SEARCH_OPERATORS.has(key as SupportedSearchOperator)) {
        result.warnings.push(`Unknown search operator "${key}:" — treated as plain text.`);
        result.freeTerms.push(t);
        continue;
      }

      if (!value) {
        result.warnings.push(`Operator "${key}:" is missing a value.`);
        continue;
      }

      if (!result.operators[key]) result.operators[key] = [];
      result.operators[key].push(value);

      if (key === 'amount') {
        const parsed = parseNumericComparator(value, parseRupeesToPaiseToken);
        if (!parsed) {
          result.warnings.push(`Invalid amount filter "amount:${value}" (expected e.g. >500, <=1000, 200..800).`);
        } else {
          result.amountFilters.push(parsed);
        }
      } else if (key === 'size') {
        const parsed = parseNumericComparator(value, parseSizeBytes);
        if (!parsed) {
          result.warnings.push(`Invalid size filter "size:${value}" (expected e.g. >5MB, <500KB).`);
        } else {
          result.sizeFilters.push(parsed);
        }
      } else if (key === 'due') {
        const parsed = parseDateOperator(value);
        if (!parsed) {
          result.warnings.push(`Invalid due date filter "due:${value}" (use today, tomorrow, overdue, this_week, or YYYY-MM-DD).`);
        } else {
          result.dueFilters.push(parsed);
        }
      } else if (key === 'created') {
        const parsed = parseDateOperator(value);
        if (!parsed) {
          result.warnings.push(`Invalid created date filter "created:${value}" (use today, this_week, this_month, or YYYY-MM-DD).`);
        } else {
          result.createdFilters.push(parsed);
        }
      }
      continue;
    }

    if (tok.quoted) {
      result.phrases.push(t);
    } else {
      result.freeTerms.push(t);
    }
  }

  return result;
}

/**
 * Safely quote a user token for SQLite FTS5 MATCH so punctuation or keywords
 * (AND, OR, NOT, NEAR, *, :, ^, ") never cause SQLite FTS syntax errors.
 */
export function buildSafeFtsMatchQuery(parsed: ParsedSearchQuery): string | null {
  const clauses: string[] = [];

  for (const phrase of parsed.phrases) {
    const safe = phrase.replace(/"/g, ' ').trim();
    if (safe) clauses.push(`"${safe}"`);
  }

  for (const term of parsed.freeTerms) {
    // Strip characters that FTS5 unicode61 splits on, then wrap in double quotes with prefix wildcard
    const parts = term
      .replace(/["'*:^()[\]{}]/g, ' ')
      .split(/\s+/)
      .map((p) => p.trim())
      .filter(Boolean);
    for (const p of parts) {
      if (p.length >= 2) {
        clauses.push(`"${p}"*`);
      } else {
        clauses.push(`"${p}"`);
      }
    }
  }

  if (clauses.length === 0) return null;
  return clauses.join(' AND ');
}

export function normalizeEntityTypeAlias(raw: string): string[] {
  const lower = raw.trim().toLowerCase();
  const map: Record<string, string[]> = {
    file: ['file'],
    files: ['file'],
    pdf: ['file'],
    doc: ['file'],
    docx: ['file'],
    document: ['file'],
    folder: ['folder'],
    folders: ['folder'],
    note: ['note'],
    notes: ['note'],
    task: ['task'],
    tasks: ['task'],
    event: ['event'],
    events: ['event'],
    calendar: ['event'],
    reminder: ['reminder'],
    reminders: ['reminder'],
    project: ['project'],
    projects: ['project'],
    subject: ['subject', 'unit', 'section'],
    subjects: ['subject', 'unit', 'section'],
    academics: ['subject', 'unit', 'section'],
    study: ['subject', 'unit', 'section', 'study_log'],
    unit: ['unit'],
    section: ['section'],
    money: ['transaction'],
    expense: ['transaction'],
    expenses: ['transaction'],
    income: ['transaction'],
    transaction: ['transaction'],
    transactions: ['transaction'],
    resource: ['resource'],
    resources: ['resource'],
    tool: ['inventory'],
    tools: ['inventory'],
    component: ['inventory'],
    components: ['inventory'],
    inventory: ['inventory'],
    habit: ['habit'],
    habits: ['habit'],
    skill: ['learning_item'],
    skills: ['learning_item'],
    book: ['learning_item'],
    books: ['learning_item'],
    studylog: ['study_log'],
    log: ['study_log'],
    activity: ['activity'],
    activities: ['activity'],
    future_plan: ['future_plan'],
    future_plans: ['future_plan'],
    future: ['future_plan'],
    plan: ['future_plan'],
    plans: ['future_plan'],
    revision: ['revision'],
    revisions: ['revision'],
  };
  return map[lower] || [lower];
}
