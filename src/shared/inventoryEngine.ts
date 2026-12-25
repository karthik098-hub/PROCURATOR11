/**
 * Shared pure domain logic for Procurator Tools & Components:
 * - SI-unit-aware engineering value parsing & search matching (10 F != 10 µF != 10 mF != 100 F)
 * - Exact integer minor-unit decimal math (zero float rounding drift)
 * - Official versioned portable inventory interchange format ("procurator-inventory" v1)
 * - Safe untrusted JSON/fenced-JSON/CSV parser, validator, fingerprint, Format Guide & AI Prompt generator
 * - 3-column spreadsheet paste parser for rapid Multiple-group variant entry
 */

export const INVENTORY_PORTABLE_FORMAT = 'procurator-inventory' as const;
export const INVENTORY_PORTABLE_SCHEMA_VERSION = 1 as const;

export const INVENTORY_IMPORT_LIMITS = {
  maxInputBytes: 12 * 1024 * 1024, // 12 MB
  maxNestingDepth: 16,
  maxItems: 5000,
  maxVariantsPerItem: 5000,
  maxTotalRows: 10000,
  maxStockLotsPerEntry: 50,
  maxPathDepth: 12,
  maxNameLength: 200,
  maxModelLength: 200,
  maxDescriptionLength: 8000,
  maxNotesLength: 16000,
  maxSpecEntries: 64,
  maxSpecValueLength: 500,
  maxIntegerQty: 100_000_000,
  maxPriceDigits: 14,
} as const;

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const ISO_CURRENCY_RE = /^[A-Z]{3}$/;
const DECIMAL_RE = /^\d{1,14}(?:\.\d{1,4})?$/;

export interface PortablePrice {
  amount: string;
  currency: string;
  basis: 'unit' | 'total';
}

export interface PortableStockEntry {
  toolboxPath: string[] | null;
  binLabel?: string | null;
  quantity: number | null;
  price: PortablePrice | null;
  supplier?: string | null;
  notes?: string | null;
}

export interface PortableVariant {
  model: string;
  categoryPath?: string[] | null;
  description?: string | null;
  notes?: string | null;
  condition?: string | null;
  supplier?: string | null;
  specifications?: Record<string, string>;
  stock: PortableStockEntry[];
  externalRef?: string | null;
  isAiUnverified?: boolean;
}

export interface PortableInventoryItem {
  mode: 'single' | 'multiple';
  name: string;
  model?: string | null;
  categoryPath?: string[] | null;
  description?: string | null;
  notes?: string | null;
  condition?: string | null;
  supplier?: string | null;
  unit?: string | null;
  specifications?: Record<string, string>;
  stock?: PortableStockEntry[];
  variants?: PortableVariant[];
  externalRef?: string | null;
  isAiUnverified?: boolean;
}

export interface PortableInventoryPayload {
  format: typeof INVENTORY_PORTABLE_FORMAT;
  schemaVersion: typeof INVENTORY_PORTABLE_SCHEMA_VERSION;
  items: PortableInventoryItem[];
}

export interface InventoryImportIssue {
  fieldPath: string;
  message: string;
  offendingValue?: string;
}

export interface InventoryImportParseResult {
  ok: boolean;
  sourceKind: 'procurator-inventory-json' | 'procurator-inventory-fenced' | 'csv' | 'invalid';
  payload: PortableInventoryPayload | null;
  fingerprint: string;
  stats: {
    items: number;
    singleItems: number;
    multipleGroups: number;
    variants: number;
    stockEntries: number;
    unknownQtyCount: number;
    unknownPriceCount: number;
  };
  warnings: string[];
  errors: InventoryImportIssue[];
}

// ---------------------------------------------------------------------------
// Exact Decimal Money Arithmetic (Integer Minor Units / Paise)
// ---------------------------------------------------------------------------

export function parseDecimalToMinorUnits(raw: string | number | null | undefined, minorScale = 2): number | null {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  if (!s) return null;
  if (!/^\d+(?:\.\d+)?$/.test(s)) return null;
  const [intPart, fracPart = ''] = s.split('.');
  const padded = (fracPart + '0'.repeat(minorScale + 1)).slice(0, minorScale + 1);
  const mainFrac = padded.slice(0, minorScale);
  const roundDigit = Number(padded[minorScale] || '0');
  let total = Number(intPart) * Math.pow(10, minorScale) + Number(mainFrac);
  if (roundDigit >= 5) total += 1;
  if (!Number.isSafeInteger(total) || total < 0) return null;
  return total;
}

export function formatMinorUnitsDecimal(minor: number | null | undefined, minorScale = 2): string {
  if (minor === null || minor === undefined || !Number.isFinite(minor)) return '';
  const safe = Math.round(minor);
  const sign = safe < 0 ? '-' : '';
  const abs = Math.abs(safe);
  const div = Math.pow(10, minorScale);
  const whole = Math.floor(abs / div);
  const frac = String(abs % div).padStart(minorScale, '0');
  return `${sign}${whole}.${frac}`;
}

export function computeUnitAndTotalPaise(
  amountMinor: number | null,
  basis: 'unit' | 'total',
  quantity: number | null
): { unitPaise: number | null; totalPaise: number | null; flag?: string } {
  if (amountMinor === null || !Number.isFinite(amountMinor) || amountMinor < 0) {
    return { unitPaise: null, totalPaise: null };
  }
  const safeAmount = Math.round(amountMinor);
  if (basis === 'unit') {
    if (quantity === null) {
      return { unitPaise: safeAmount, totalPaise: null, flag: 'qty_unknown' };
    }
    return {
      unitPaise: safeAmount,
      totalPaise: Math.round(safeAmount * Math.max(0, quantity)),
    };
  }
  // basis === 'total'
  if (quantity === null) {
    return { unitPaise: null, totalPaise: safeAmount, flag: 'qty_unknown_cannot_compute_unit' };
  }
  if (quantity <= 0) {
    return { unitPaise: null, totalPaise: safeAmount, flag: 'zero_qty_cannot_compute_unit' };
  }
  return {
    unitPaise: Math.round(safeAmount / quantity),
    totalPaise: safeAmount,
  };
}

// ---------------------------------------------------------------------------
// SI-Unit-Aware Engineering Value Normalization & Matching
// ---------------------------------------------------------------------------

export interface ParsedEngineeringValue {
  /** Exact canonical key preserving SI prefix magnitude, e.g. "10|F" vs "10|uF" vs "10|mF" */
  canonicalKey: string;
  /** Numeric value in base SI unit (Farads, Ohms, Henrys, Volts, Amps, Hz, Watts, etc.) */
  baseValue: number;
  baseUnit: string;
  displayText: string;
}

const SI_PREFIX_FACTORS: Record<string, { factor: number; norm: string }> = {
  p: { factor: 1e-12, norm: 'p' },
  n: { factor: 1e-9, norm: 'n' },
  u: { factor: 1e-6, norm: 'u' },
  µ: { factor: 1e-6, norm: 'u' }, // U+00B5 micro sign
  μ: { factor: 1e-6, norm: 'u' }, // U+03BC Greek mu
  m: { factor: 1e-3, norm: 'm' }, // milli (case-sensitive!)
  '': { factor: 1, norm: '' },
  k: { factor: 1e3, norm: 'k' },
  K: { factor: 1e3, norm: 'k' },
  M: { factor: 1e6, norm: 'M' }, // mega (case-sensitive! NEVER equals 'm'!)
  G: { factor: 1e9, norm: 'G' },
};

const BASE_UNIT_ALIASES: Record<string, string> = {
  f: 'F',
  farad: 'F',
  farads: 'F',
  ohm: 'Ω',
  ohms: 'Ω',
  ω: 'Ω',
  Ω: 'Ω',
  v: 'V',
  volt: 'V',
  volts: 'V',
  a: 'A',
  amp: 'A',
  amps: 'A',
  h: 'H',
  henry: 'H',
  hz: 'Hz',
  w: 'W',
  watt: 'W',
  watts: 'W',
  s: 's',
  sec: 's',
  mah: 'mAh',
};

function normalizeNumberString(n: number): string {
  if (!Number.isFinite(n)) return '0';
  const rounded = Number(n.toPrecision(12));
  return String(rounded);
}

/**
 * Extracts all engineering quantity values from text while preserving case-sensitive SI prefixes!
 * Examples:
 *  "10F" / "10 F" -> 10 F (baseValue: 10, baseUnit: 'F')
 *  "10 µF" / "10μF" / "10uF" / "10 uF" -> 10 uF (baseValue: 1e-5, baseUnit: 'F')
 *  "10 mF" -> 10 mF (baseValue: 0.01, baseUnit: 'F')
 *  "1 MΩ" -> 1 MΩ (baseValue: 1e6, baseUnit: 'Ω') != "1 mΩ" (baseValue: 0.001, baseUnit: 'Ω')
 */
export function extractEngineeringValues(rawText: string): ParsedEngineeringValue[] {
  if (!rawText) return [];
  const text = String(rawText).replace(/\u00B5|\u03BC/g, 'µ');
  // Match number + optional space + optional single SI prefix + known base unit, guarded by non-letter boundaries
  const re = /(^|[^A-Za-z0-9.])(\d+(?:\.\d+)?)\s*(p|n|µ|u|m|k|K|M|G)?(farads?|ohms?|volts?|amps?|henrys?|watts?|Hz|Ω|ω|F|f|V|v|A|a|H|h|W|w)(?=$|[^A-Za-z])/g;
  const out: ParsedEngineeringValue[] = [];
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const num = Number(match[2]);
    if (!Number.isFinite(num)) continue;
    const rawPrefix = match[3] || '';
    const rawUnit = match[4];
    const unitKey = rawUnit.toLowerCase();
    // Guard against bare words or "m" consumed as prefix for "Hz" when unit is F/V/etc.
    const baseUnit = BASE_UNIT_ALIASES[unitKey] || rawUnit;
    const prefixInfo = SI_PREFIX_FACTORS[rawPrefix];
    if (!prefixInfo) continue;

    // Distinguish 10mF vs 10MF vs 10µF vs 10F precisely!
    const baseValue = num * prefixInfo.factor;
    const canonicalKey = `${normalizeNumberString(baseValue)}|${baseUnit}`;
    out.push({
      canonicalKey,
      baseValue,
      baseUnit,
      displayText: `${match[2]} ${prefixInfo.norm === 'u' ? 'µ' : prefixInfo.norm}${baseUnit}`,
    });
  }
  return out;
}

/**
 * Checks whether a short query is strictly a single engineering value (e.g. "10F", "10 µF", "4.7kΩ").
 */
export function parseStandaloneEngineeringQuery(query: string): ParsedEngineeringValue | null {
  const trimmed = String(query || '').trim().replace(/\u00B5|\u03BC/g, 'µ');
  if (!trimmed || trimmed.length > 32) return null;
  const re = /^(\d+(?:\.\d+)?)\s*(p|n|µ|u|m|k|K|M|G)?(farads?|ohms?|volts?|amps?|henrys?|watts?|Hz|Ω|ω|F|f|V|v|A|a|H|h|W|w)$/;
  const m = trimmed.match(re);
  if (!m) return null;
  const vals = extractEngineeringValues(trimmed);
  return vals.length === 1 ? vals[0] : null;
}

export function normalizeTextForSearch(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/\u00B5|\u03BC/g, 'u')
    .replace(/\u03A9|\u03C9/g, 'ohm')
    .replace(/[\u00B1]/g, '+/-')
    .replace(/\s+/g, ' ')
    .trim();
}

export function engineeringValuesMatchExactly(a: ParsedEngineeringValue, b: ParsedEngineeringValue): boolean {
  if (a.baseUnit !== b.baseUnit) return false;
  if (a.baseValue === 0 && b.baseValue === 0) return true;
  if (a.baseValue === 0 || b.baseValue === 0) return false;
  const relDiff = Math.abs(a.baseValue - b.baseValue) / Math.max(Math.abs(a.baseValue), Math.abs(b.baseValue));
  return relDiff < 1e-9;
}

export interface SearchRankResult {
  tier: 'exact' | 'prefix' | 'partial' | 'description' | 'related';
  score: number;
  reason: string;
}

export function scoreInventoryItemMatch(
  query: string,
  candidate: {
    name: string;
    modelType: string;
    parentGroupName?: string | null;
    category: string;
    binLabel?: string;
    storageLocation?: string;
    toolboxPathText?: string;
    description?: string;
    notes?: string;
    specsText?: string;
  }
): SearchRankResult | null {
  const qRaw = String(query || '').trim();
  if (!qRaw) return null;

  const qNorm = normalizeTextForSearch(qRaw);
  const qCompact = qNorm.replace(/\s+/g, '');
  const engQuery = parseStandaloneEngineeringQuery(qRaw);

  const nameNorm = normalizeTextForSearch(candidate.name);
  const modelNorm = normalizeTextForSearch(candidate.modelType);
  const modelCompact = modelNorm.replace(/\s+/g, '');
  const groupNorm = normalizeTextForSearch(candidate.parentGroupName || '');
  const catNorm = normalizeTextForSearch(candidate.category);
  const locNorm = normalizeTextForSearch(
    [candidate.toolboxPathText, candidate.binLabel, candidate.storageLocation].filter(Boolean).join(' ')
  );
  const specsNorm = normalizeTextForSearch(candidate.specsText || '');
  const descNorm = normalizeTextForSearch([candidate.description, candidate.notes].filter(Boolean).join(' '));

  // If the query is strictly an engineering value (e.g. "10F", "10 F", "10 µF"), enforce strict SI prefix precision!
  if (engQuery) {
    const primaryEngValues = [
      ...extractEngineeringValues(candidate.modelType),
      ...extractEngineeringValues(candidate.name),
    ];
    if (primaryEngValues.some((v) => engineeringValuesMatchExactly(engQuery, v))) {
      return { tier: 'exact', score: 1000, reason: `Exact value match (${engQuery.displayText})` };
    }
    const specEngValues = extractEngineeringValues(candidate.specsText || '');
    if (specEngValues.some((v) => engineeringValuesMatchExactly(engQuery, v))) {
      return { tier: 'exact', score: 920, reason: `Exact specification match (${engQuery.displayText})` };
    }
    // Same base unit & same mantissa digits but different prefix (e.g. 10 µF when searching 10 F) -> related ONLY, NEVER exact!
    const allCandVals = [...primaryEngValues, ...specEngValues];
    const hasSameUnitDiffScale = allCandVals.some((v) => v.baseUnit === engQuery.baseUnit);
    if (hasSameUnitDiffScale) {
      const sameDigits = allCandVals.some((v) => {
        if (v.baseUnit !== engQuery.baseUnit || v.baseValue <= 0 || engQuery.baseValue <= 0) return false;
        const ratio = Math.log10(v.baseValue / engQuery.baseValue);
        const nearest = Math.round(ratio);
        return Math.abs(ratio - nearest) < 1e-6 && nearest % 3 === 0 && nearest !== 0;
      });
      if (sameDigits) {
        return { tier: 'related', score: 250, reason: `Different SI prefix (${engQuery.baseUnit})` };
      }
    }
    // Lower-priority mention in description/notes only if exact token appears (case-sensitive prefix!)
    const descEngValues = extractEngineeringValues([candidate.description, candidate.notes].filter(Boolean).join(' '));
    if (descEngValues.some((v) => engineeringValuesMatchExactly(engQuery, v))) {
      return { tier: 'description', score: 180, reason: `Mentioned in description/notes (${engQuery.displayText})` };
    }
    return null;
  }

  // Exact name / model match
  if (nameNorm === qNorm || (modelNorm && modelNorm === qNorm) || (modelCompact && modelCompact === qCompact)) {
    return { tier: 'exact', score: 1000, reason: 'Exact name or model match' };
  }
  if (`${groupNorm} ${modelNorm}`.trim() === qNorm) {
    return { tier: 'exact', score: 980, reason: 'Exact group + model match' };
  }

  // Prefix match on name or model
  if (
    nameNorm.startsWith(qNorm) ||
    (modelNorm && modelNorm.startsWith(qNorm)) ||
    (modelCompact && modelCompact.startsWith(qCompact))
  ) {
    return { tier: 'prefix', score: 780, reason: 'Name/model prefix match' };
  }

  // Multi-token AND match across primary identity fields
  const tokens = qNorm.split(' ').filter(Boolean);
  const primaryText = [nameNorm, modelNorm, groupNorm, catNorm, locNorm, specsNorm].join(' ');
  const primaryCompact = primaryText.replace(/\s+/g, '');

  if (
    nameNorm.includes(qNorm) ||
    modelNorm.includes(qNorm) ||
    modelCompact.includes(qCompact) ||
    groupNorm.includes(qNorm)
  ) {
    return { tier: 'partial', score: 620, reason: 'Model, name, or family match' };
  }

  if (locNorm.includes(qNorm)) {
    return { tier: 'partial', score: 560, reason: 'Toolbox or bin location match' };
  }

  if (catNorm.includes(qNorm)) {
    return { tier: 'partial', score: 520, reason: 'Category match' };
  }

  if (specsNorm.includes(qNorm)) {
    return { tier: 'partial', score: 480, reason: 'Specification match' };
  }

  if (tokens.length > 1 && tokens.every((t) => primaryText.includes(t) || primaryCompact.includes(t))) {
    return { tier: 'partial', score: 440, reason: 'All query terms matched' };
  }

  if (descNorm.includes(qNorm)) {
    return { tier: 'description', score: 220, reason: 'Mentioned in description/notes' };
  }

  if (tokens.length > 1 && tokens.every((t) => `${primaryText} ${descNorm}`.includes(t))) {
    return { tier: 'description', score: 160, reason: 'Matched across metadata & notes' };
  }

  return null;
}

// ---------------------------------------------------------------------------
// 3-Column Spreadsheet Paste Parser (Multiple Group Rapid Add)
// ---------------------------------------------------------------------------

export interface ParsedVariantPasteRow {
  lineNumber: number;
  model: string;
  quantity: number | null;
  priceAmount: string | null;
  error?: string;
}

export function parseThreeColumnVariantPaste(rawText: string): ParsedVariantPasteRow[] {
  const lines = String(rawText || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0);

  const out: ParsedVariantPasteRow[] = [];
  lines.forEach((line, idx) => {
    // Support TSV (preferred from Excel/Sheets), pipe-markdown tables, or CSV
    let cells: string[];
    if (line.includes('\t')) {
      cells = line.split('\t').map((c) => c.trim());
    } else if (line.trim().startsWith('|') && line.includes('|')) {
      cells = line
        .trim()
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .split('|')
        .map((c) => c.trim());
      if (cells.every((c) => /^[-:]+$/.test(c))) return; // skip markdown separator row
    } else {
      cells = splitCsvLine(line).map((c) => c.trim());
    }
    const model = (cells[0] || '').trim();
    const rawQty = (cells[1] || '').trim();
    const rawPrice = (cells[2] || '').trim();

    // Skip obvious header line on row 0
    if (
      idx === 0 &&
      /^(type|model|variant|name)/i.test(model) &&
      /^(no\.?|qty|quantity|pieces|count)/i.test(rawQty)
    ) {
      return;
    }

    if (!model) {
      out.push({ lineNumber: idx + 1, model: '', quantity: null, priceAmount: null, error: 'Missing Type / Model.' });
      return;
    }

    let quantity: number | null = null;
    if (rawQty !== '' && !/^(\?|unknown|n\/a|-|—)$/i.test(rawQty)) {
      if (!/^\d+$/.test(rawQty)) {
        out.push({
          lineNumber: idx + 1,
          model,
          quantity: null,
          priceAmount: null,
          error: `Invalid piece count "${rawQty}" (expected nonnegative integer or blank).`,
        });
        return;
      }
      quantity = Number(rawQty);
    }

    let priceAmount: string | null = null;
    const cleanedPrice = rawPrice.replace(/[₹$€£,\s]/g, '');
    if (cleanedPrice !== '' && !/^(\?|unknown|n\/a|-|—)$/i.test(rawPrice)) {
      if (!DECIMAL_RE.test(cleanedPrice)) {
        out.push({
          lineNumber: idx + 1,
          model,
          quantity,
          priceAmount: null,
          error: `Invalid price "${rawPrice}" (expected nonnegative decimal or blank).`,
        });
        return;
      }
      priceAmount = cleanedPrice;
    }

    out.push({ lineNumber: idx + 1, model, quantity, priceAmount });
  });
  return out;
}

// ---------------------------------------------------------------------------
// Portable Inventory Interchange Format (v1): Sample, Reference, Prompt, Parser
// ---------------------------------------------------------------------------

export function getInventorySamplePayload(): PortableInventoryPayload {
  return {
    format: INVENTORY_PORTABLE_FORMAT,
    schemaVersion: INVENTORY_PORTABLE_SCHEMA_VERSION,
    items: [
      {
        mode: 'multiple',
        name: 'Capacitor',
        categoryPath: ['Passive Components', 'Capacitors'],
        description: 'Common capacitor family notes',
        variants: [
          {
            model: '10 F / 2.7 V',
            description: 'Supercapacitor',
            specifications: { capacitance: '10 F', voltage: '2.7 V' },
            stock: [
              {
                toolboxPath: ['Room Shelf', 'Electronics Box', 'Bin A'],
                quantity: 5,
                price: { amount: '12.50', currency: 'INR', basis: 'unit' },
              },
              {
                toolboxPath: ['Purse', 'Small Pouch'],
                quantity: 2,
                price: null,
              },
            ],
          },
        ],
      },
      {
        mode: 'single',
        name: 'MPU6050',
        model: 'GY-521',
        categoryPath: ['Sensors'],
        description: 'IMU module',
        stock: [
          {
            toolboxPath: ['Room Shelf', 'Electronics Box', 'Bin B'],
            quantity: 2,
            price: { amount: '160.00', currency: 'INR', basis: 'total' },
          },
        ],
      },
    ],
  };
}

export function getInventoryFormatReferenceText(): string {
  return [
    `Format: "${INVENTORY_PORTABLE_FORMAT}" | Schema Version: ${INVENTORY_PORTABLE_SCHEMA_VERSION}`,
    '',
    'Top-level JSON object:',
    `- format: string (REQUIRED, exact value "${INVENTORY_PORTABLE_FORMAT}")`,
    `- schemaVersion: integer (REQUIRED, exact value ${INVENTORY_PORTABLE_SCHEMA_VERSION})`,
    '- items: array of Item objects (REQUIRED)',
    '',
    'Item object:',
    '- mode: "single" | "multiple" (REQUIRED)',
    '- name: nonempty string (REQUIRED)',
    '- model: string | null (Single only; optional)',
    '- categoryPath: string[] | null (optional ordered path from root category to subcategory; null/omitted = Uncategorized)',
    '- description: string | null (optional plain text)',
    '- notes: string | null (optional plain text note attached on import only if approved)',
    '- condition: string | null (optional, e.g. "New", "Used")',
    '- supplier: string | null (optional)',
    '- unit: string | null (optional, defaults to "pcs")',
    '- specifications: Record<string, string> (optional string-to-string key/value specs)',
    '- stock: StockEntry[] (Single items only; do NOT store stock on a Multiple parent group)',
    '- variants: Variant[] (Multiple items only; empty [] creates an empty family group)',
    '- externalRef: string | null (optional reference for deduplication only — internal IDs are ignored)',
    '- isAiUnverified: boolean (optional; set true if technical info is an unverified AI suggestion)',
    '',
    'Variant object (inside Multiple.variants):',
    '- model: nonempty free-text string (REQUIRED; preserve Unicode like µ, Ω, ± and exact SI prefixes)',
    '- categoryPath: string[] | null (optional override; inherits parent group category when omitted)',
    '- description, notes, condition, supplier, specifications, externalRef, isAiUnverified: optional',
    '- stock: StockEntry[] (REQUIRED; empty [] allowed)',
    '',
    'StockEntry object:',
    '- toolboxPath: string[] | null (ordered path from outermost/root container to innermost compartment; null = Unassigned Storage; NEVER split names on slashes)',
    '- binLabel: string | null (optional separate bin text)',
    '- quantity: nonnegative integer | null (REQUIRED; 0 = known out of stock, null = unknown)',
    '- price: { amount: decimal string, currency: ISO 4217 code e.g. "INR", basis: "unit" | "total" } | null (null = unknown; "100 for 10" MUST use basis "total")',
    '- supplier, notes: optional',
    '',
    'VALID SAMPLE PAYLOAD (structure illustration ONLY — do NOT output sample items in real inventory):',
    JSON.stringify(getInventorySamplePayload(), null, 2),
  ].join('\n');
}

export function buildInventoryAiPrompt(opts?: {
  userInventoryText?: string;
  includeExistingPaths?: {
    toolboxPaths?: string[][];
    categoryPaths?: string[][];
  } | null;
}): string {
  const userSection = opts?.userInventoryText?.trim()
    ? opts.userInventoryText.trim()
    : '[Paste my actual list, types/models, quantities, toolbox or bin locations, prices, and descriptions here. If I provide pictures or a spreadsheet, use only the reliably readable details.]';

  const contextLines: string[] = [];
  if (opts?.includeExistingPaths?.toolboxPaths && opts.includeExistingPaths.toolboxPaths.length > 0) {
    contextLines.push(
      'EXISTING TOOLBOX PATHS (reuse exact spelling when an item belongs in one of these):',
      ...opts.includeExistingPaths.toolboxPaths.map((p) => `- ${JSON.stringify(p)}`),
      ''
    );
  }
  if (opts?.includeExistingPaths?.categoryPaths && opts.includeExistingPaths.categoryPaths.length > 0) {
    contextLines.push(
      'EXISTING CATEGORY PATHS (reuse exact spelling when applicable):',
      ...opts.includeExistingPaths.categoryPaths.map((p) => `- ${JSON.stringify(p)}`),
      ''
    );
  }

  return [
    'Convert my inventory description into a complete, valid Procurator Tools & Components inventory JSON file.',
    '',
    'MY INVENTORY:',
    userSection,
    '',
    ...(contextLines.length > 0 ? contextLines : []),
    'Use Single for an individual component or tool with one primary model, even if it has several pieces. Use Multiple for a family such as Capacitor, Resistor or Transistor when I describe multiple distinct variants/models in that family. Group related variants appropriately without merging different electrical ratings or model numbers. Every variant must retain its exact type/model and all known physical stock locations. Store full storage and category paths as ordered arrays of names. Use names and labels I provide. If a location or category is unknown, leave it unassigned; do not invent a physical location, preset category, quantity, purchase price or piece count.',
    '',
    'Separate unknown values from zero. A price must specify its currency and whether it is per piece or for the entire batch. If my wording is ambiguous about the price basis, ask a concise clarifying question or leave that price unresolved rather than guessing. Preserve exact values and units, including distinctions between F, mF and µF, and between m and M. Do not count the same physical stock multiple times. If a model is kept in two locations, keep the stock breakdown for both locations.',
    '',
    'Preserve my supplied component information in description, specifications and optional notes. If I explicitly request additional technical background, label AI-supplied uncertain details as unverified and do not fabricate specifications, stock or prices. Ask for clarification when an item cannot be reliably identified from my input.',
    '',
    'Follow this exact current Procurator inventory format and example. Use the provided field names, JSON types and supported schema version.',
    '',
    getInventoryFormatReferenceText(),
    '',
    'Return one complete downloadable .procurator-inventory.json or .json file containing strict JSON. If you cannot attach a file, return the entire payload in a single JSON code block. Do not output only a prose explanation, incomplete snippet, placeholder inventory record or unrelated format. Validate it before returning, including quantities, price basis, paths, item mode and variants. The final file should contain only the inventory I actually asked to import, not the sample data.',
  ].join('\n');
}

export function stripSingleMarkdownCodeFence(raw: string): { text: string; stripped: boolean } {
  const trimmed = String(raw || '').trim();
  const m = trimmed.match(/^```(?:json|procurator-inventory)?\s*\n([\s\S]*?)\n```$/i);
  if (m) {
    return { text: m[1].trim(), stripped: true };
  }
  return { text: trimmed, stripped: false };
}

function checkForbiddenKeysAndDepth(value: unknown, fieldPath: string, depth: number, errors: InventoryImportIssue[]): boolean {
  if (depth > INVENTORY_IMPORT_LIMITS.maxNestingDepth) {
    errors.push({ fieldPath, message: `JSON nesting exceeds maximum allowed depth of ${INVENTORY_IMPORT_LIMITS.maxNestingDepth}.` });
    return false;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      if (!checkForbiddenKeysAndDepth(value[i], `${fieldPath}[${i}]`, depth + 1, errors)) return false;
    }
    return true;
  }
  if (value && typeof value === 'object') {
    for (const k of Object.keys(value as Record<string, unknown>)) {
      if (FORBIDDEN_KEYS.has(k)) {
        errors.push({ fieldPath: `${fieldPath}.${k}`, message: `Forbidden key "${k}" detected.` });
        return false;
      }
      if (!checkForbiddenKeysAndDepth((value as Record<string, unknown>)[k], `${fieldPath}.${k}`, depth + 1, errors)) {
        return false;
      }
    }
  }
  return true;
}

function validatePathArray(raw: unknown, fieldPath: string, errors: InventoryImportIssue[]): string[] | null {
  if (raw === null || raw === undefined) return null;
  if (!Array.isArray(raw)) {
    errors.push({ fieldPath, message: 'Expected an array of nonempty path names or null.' });
    return null;
  }
  if (raw.length === 0) return null;
  if (raw.length > INVENTORY_IMPORT_LIMITS.maxPathDepth) {
    errors.push({ fieldPath, message: `Path exceeds max depth of ${INVENTORY_IMPORT_LIMITS.maxPathDepth}.` });
    return null;
  }
  const out: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    const seg = raw[i];
    if (typeof seg !== 'string' || !seg.trim() || seg.trim().length > INVENTORY_IMPORT_LIMITS.maxNameLength) {
      errors.push({ fieldPath: `${fieldPath}[${i}]`, message: 'Path segment must be a nonempty string.', offendingValue: String(seg) });
      return null;
    }
    out.push(seg.trim());
  }
  return out;
}

function validateSpecs(raw: unknown, fieldPath: string, errors: InventoryImportIssue[]): Record<string, string> | undefined {
  if (raw === null || raw === undefined) return undefined;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    errors.push({ fieldPath, message: 'specifications must be a plain string-to-string object.' });
    return undefined;
  }
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length > INVENTORY_IMPORT_LIMITS.maxSpecEntries) {
    errors.push({ fieldPath, message: `Too many specifications (max ${INVENTORY_IMPORT_LIMITS.maxSpecEntries}).` });
    return undefined;
  }
  const out: Record<string, string> = {};
  for (const [k, v] of entries) {
    const key = k.trim();
    if (!key || FORBIDDEN_KEYS.has(key)) continue;
    if (typeof v !== 'string' && typeof v !== 'number' && typeof v !== 'boolean') {
      errors.push({ fieldPath: `${fieldPath}.${key}`, message: 'Specification value must be a string.' });
      continue;
    }
    out[key.slice(0, 120)] = String(v).slice(0, INVENTORY_IMPORT_LIMITS.maxSpecValueLength);
  }
  return out;
}

function validateStockArray(
  raw: unknown,
  fieldPath: string,
  errors: InventoryImportIssue[],
  warnings: string[]
): PortableStockEntry[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    errors.push({ fieldPath, message: 'stock must be an array.' });
    return [];
  }
  if (raw.length > INVENTORY_IMPORT_LIMITS.maxStockLotsPerEntry) {
    errors.push({ fieldPath, message: `stock exceeds max ${INVENTORY_IMPORT_LIMITS.maxStockLotsPerEntry} entries per item.` });
    return [];
  }
  const out: PortableStockEntry[] = [];
  raw.forEach((entry, idx) => {
    const ep = `${fieldPath}[${idx}]`;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      errors.push({ fieldPath: ep, message: 'Each stock entry must be an object.' });
      return;
    }
    const obj = entry as Record<string, unknown>;
    const toolboxPath = validatePathArray(obj.toolboxPath, `${ep}.toolboxPath`, errors);
    let quantity: number | null = null;
    if (obj.quantity === null || obj.quantity === undefined) {
      quantity = null;
    } else if (
      typeof obj.quantity === 'number' &&
      Number.isInteger(obj.quantity) &&
      obj.quantity >= 0 &&
      obj.quantity <= INVENTORY_IMPORT_LIMITS.maxIntegerQty
    ) {
      quantity = obj.quantity;
    } else {
      errors.push({
        fieldPath: `${ep}.quantity`,
        message: 'quantity must be a nonnegative integer or null (unknown).',
        offendingValue: String(obj.quantity),
      });
      return;
    }

    let price: PortablePrice | null = null;
    if (obj.price !== null && obj.price !== undefined) {
      if (typeof obj.price !== 'object' || Array.isArray(obj.price)) {
        errors.push({ fieldPath: `${ep}.price`, message: 'price must be an object or null.' });
        return;
      }
      const pObj = obj.price as Record<string, unknown>;
      const rawAmt = typeof pObj.amount === 'number' ? String(pObj.amount) : typeof pObj.amount === 'string' ? pObj.amount.trim() : '';
      if (!DECIMAL_RE.test(rawAmt)) {
        errors.push({
          fieldPath: `${ep}.price.amount`,
          message: 'price.amount must be a nonnegative decimal string (e.g. "12.50").',
          offendingValue: String(pObj.amount),
        });
        return;
      }
      const currency = typeof pObj.currency === 'string' ? pObj.currency.trim().toUpperCase() : '';
      if (!ISO_CURRENCY_RE.test(currency)) {
        errors.push({
          fieldPath: `${ep}.price.currency`,
          message: 'price.currency must be a 3-letter ISO currency code (e.g. "INR", "USD").',
          offendingValue: String(pObj.currency),
        });
        return;
      }
      const basis = pObj.basis;
      if (basis !== 'unit' && basis !== 'total') {
        errors.push({
          fieldPath: `${ep}.price.basis`,
          message: 'price.basis must be "unit" or "total".',
          offendingValue: String(basis),
        });
        return;
      }
      if (basis === 'total' && (quantity === null || quantity === 0)) {
        warnings.push(`${ep}: total price provided with ${quantity === null ? 'unknown' : 'zero'} quantity — unit cost cannot be derived.`);
      }
      price = { amount: rawAmt, currency, basis };
    }

    out.push({
      toolboxPath,
      binLabel: typeof obj.binLabel === 'string' ? obj.binLabel.trim().slice(0, INVENTORY_IMPORT_LIMITS.maxNameLength) : null,
      quantity,
      price,
      supplier: typeof obj.supplier === 'string' ? obj.supplier.trim().slice(0, INVENTORY_IMPORT_LIMITS.maxNameLength) : null,
      notes: typeof obj.notes === 'string' ? obj.notes.slice(0, INVENTORY_IMPORT_LIMITS.maxNotesLength) : null,
    });
  });
  return out;
}

/**
 * Deterministic portable FNV-1a + length fingerprint for duplicate batch detection.
 * Works identically in browser and Node.js without platform-specific crypto imports.
 */
export function computeInventoryImportFingerprint(payload: PortableInventoryPayload): string {
  const canonical = JSON.stringify({
    format: payload.format,
    schemaVersion: payload.schemaVersion,
    items: payload.items,
  });
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < canonical.length; i++) {
    const ch = canonical.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const hex1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const hex2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `inv-${payload.items.length}-${canonical.length}-${hex1}${hex2}`;
}

export function parseUntrustedInventoryImport(rawInput: string): InventoryImportParseResult {
  const emptyStats = {
    items: 0,
    singleItems: 0,
    multipleGroups: 0,
    variants: 0,
    stockEntries: 0,
    unknownQtyCount: 0,
    unknownPriceCount: 0,
  };
  const raw = String(rawInput || '');
  const bytes = new TextEncoder().encode(raw).length;
  if (bytes === 0 || !raw.trim()) {
    return {
      ok: false,
      sourceKind: 'invalid',
      payload: null,
      fingerprint: '',
      stats: emptyStats,
      warnings: [],
      errors: [{ fieldPath: '$', message: 'Import content is empty.' }],
    };
  }
  if (bytes > INVENTORY_IMPORT_LIMITS.maxInputBytes) {
    return {
      ok: false,
      sourceKind: 'invalid',
      payload: null,
      fingerprint: '',
      stats: emptyStats,
      warnings: [],
      errors: [{ fieldPath: '$', message: `Import exceeds max size of ${Math.round(INVENTORY_IMPORT_LIMITS.maxInputBytes / (1024 * 1024))} MB.` }],
    };
  }

  const { text, stripped } = stripSingleMarkdownCodeFence(raw);
  // Explicit prototype-pollution string check prior to JSON.parse
  if (/"__proto__"\s*:|"constructor"\s*:|"prototype"\s*:/i.test(text)) {
    return {
      ok: false,
      sourceKind: 'invalid',
      payload: null,
      fingerprint: '',
      stats: emptyStats,
      warnings: [],
      errors: [{ fieldPath: '$', message: 'Rejected unsafe object key (__proto__ / constructor / prototype).' }],
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    return {
      ok: false,
      sourceKind: 'invalid',
      payload: null,
      fingerprint: '',
      stats: emptyStats,
      warnings: [],
      errors: [{ fieldPath: '$', message: `Invalid JSON: ${err instanceof Error ? err.message : 'parse error'}` }],
    };
  }

  const errors: InventoryImportIssue[] = [];
  const warnings: string[] = [];
  if (!checkForbiddenKeysAndDepth(parsed, '$', 0, errors)) {
    return { ok: false, sourceKind: 'invalid', payload: null, fingerprint: '', stats: emptyStats, warnings, errors };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      sourceKind: 'invalid',
      payload: null,
      fingerprint: '',
      stats: emptyStats,
      warnings,
      errors: [{ fieldPath: '$', message: 'Top-level value must be a JSON object.' }],
    };
  }

  const root = parsed as Record<string, unknown>;
  if (root.format !== INVENTORY_PORTABLE_FORMAT) {
    errors.push({
      fieldPath: '$.format',
      message: `Unsupported format. Expected "${INVENTORY_PORTABLE_FORMAT}".`,
      offendingValue: String(root.format),
    });
  }
  if (root.schemaVersion !== INVENTORY_PORTABLE_SCHEMA_VERSION) {
    errors.push({
      fieldPath: '$.schemaVersion',
      message: `Unsupported schemaVersion. Expected integer ${INVENTORY_PORTABLE_SCHEMA_VERSION}.`,
      offendingValue: String(root.schemaVersion),
    });
  }
  if (!Array.isArray(root.items)) {
    errors.push({ fieldPath: '$.items', message: 'items must be an array.' });
  }
  if (errors.length > 0) {
    return { ok: false, sourceKind: 'invalid', payload: null, fingerprint: '', stats: emptyStats, warnings, errors };
  }

  const rawItems = root.items as unknown[];
  if (rawItems.length > INVENTORY_IMPORT_LIMITS.maxItems) {
    return {
      ok: false,
      sourceKind: 'invalid',
      payload: null,
      fingerprint: '',
      stats: emptyStats,
      warnings,
      errors: [{ fieldPath: '$.items', message: `Exceeds max ${INVENTORY_IMPORT_LIMITS.maxItems} top-level items.` }],
    };
  }

  const normalizedItems: PortableInventoryItem[] = [];
  let totalRows = 0;
  let singleItems = 0;
  let multipleGroups = 0;
  let variantsTotal = 0;
  let stockEntriesTotal = 0;
  let unknownQtyCount = 0;
  let unknownPriceCount = 0;

  rawItems.forEach((entry, idx) => {
    const ip = `$.items[${idx}]`;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      errors.push({ fieldPath: ip, message: 'Each item must be an object.' });
      return;
    }
    const obj = entry as Record<string, unknown>;
    const mode = obj.mode;
    if (mode !== 'single' && mode !== 'multiple') {
      errors.push({ fieldPath: `${ip}.mode`, message: 'mode must be "single" or "multiple".', offendingValue: String(mode) });
      return;
    }
    const name = typeof obj.name === 'string' ? obj.name.trim() : '';
    if (!name || name.length > INVENTORY_IMPORT_LIMITS.maxNameLength) {
      errors.push({ fieldPath: `${ip}.name`, message: 'Item name must be a nonempty string.' });
      return;
    }
    const categoryPath = validatePathArray(obj.categoryPath, `${ip}.categoryPath`, errors);
    const specs = validateSpecs(obj.specifications, `${ip}.specifications`, errors);

    if (mode === 'single') {
      singleItems++;
      totalRows++;
      const stock = validateStockArray(obj.stock, `${ip}.stock`, errors, warnings);
      stockEntriesTotal += stock.length;
      for (const s of stock) {
        if (s.quantity === null) unknownQtyCount++;
        if (s.price === null) unknownPriceCount++;
      }
      normalizedItems.push({
        mode: 'single',
        name,
        model: typeof obj.model === 'string' ? obj.model.trim().slice(0, INVENTORY_IMPORT_LIMITS.maxModelLength) : null,
        categoryPath,
        description: typeof obj.description === 'string' ? obj.description.slice(0, INVENTORY_IMPORT_LIMITS.maxDescriptionLength) : null,
        notes: typeof obj.notes === 'string' ? obj.notes.slice(0, INVENTORY_IMPORT_LIMITS.maxNotesLength) : null,
        condition: typeof obj.condition === 'string' ? obj.condition.trim().slice(0, 80) : null,
        supplier: typeof obj.supplier === 'string' ? obj.supplier.trim().slice(0, INVENTORY_IMPORT_LIMITS.maxNameLength) : null,
        unit: typeof obj.unit === 'string' && obj.unit.trim() ? obj.unit.trim().slice(0, 32) : 'pcs',
        specifications: specs,
        stock,
        externalRef: typeof obj.externalRef === 'string' ? obj.externalRef.trim().slice(0, 120) : null,
        isAiUnverified: Boolean(obj.isAiUnverified),
      });
    } else {
      multipleGroups++;
      if (Array.isArray(obj.stock) && obj.stock.length > 0) {
        warnings.push(`${ip}: Multiple group "${name}" should not hold parent-level stock; ignored.`);
      }
      const rawVariants = obj.variants === undefined ? [] : obj.variants;
      if (!Array.isArray(rawVariants)) {
        errors.push({ fieldPath: `${ip}.variants`, message: 'variants must be an array for mode "multiple".' });
        return;
      }
      if (rawVariants.length > INVENTORY_IMPORT_LIMITS.maxVariantsPerItem) {
        errors.push({ fieldPath: `${ip}.variants`, message: `Exceeds max ${INVENTORY_IMPORT_LIMITS.maxVariantsPerItem} variants.` });
        return;
      }
      const variants: PortableVariant[] = [];
      rawVariants.forEach((vEntry, vIdx) => {
        const vp = `${ip}.variants[${vIdx}]`;
        if (!vEntry || typeof vEntry !== 'object' || Array.isArray(vEntry)) {
          errors.push({ fieldPath: vp, message: 'Each variant must be an object.' });
          return;
        }
        const vo = vEntry as Record<string, unknown>;
        const model = typeof vo.model === 'string' ? vo.model.trim() : '';
        if (!model || model.length > INVENTORY_IMPORT_LIMITS.maxModelLength) {
          errors.push({ fieldPath: `${vp}.model`, message: 'Variant model must be a nonempty string.' });
          return;
        }
        const vCatPath = validatePathArray(vo.categoryPath, `${vp}.categoryPath`, errors);
        const vSpecs = validateSpecs(vo.specifications, `${vp}.specifications`, errors);
        const vStock = validateStockArray(vo.stock, `${vp}.stock`, errors, warnings);
        stockEntriesTotal += vStock.length;
        for (const s of vStock) {
          if (s.quantity === null) unknownQtyCount++;
          if (s.price === null) unknownPriceCount++;
        }
        variantsTotal++;
        totalRows++;
        variants.push({
          model,
          categoryPath: vCatPath,
          description: typeof vo.description === 'string' ? vo.description.slice(0, INVENTORY_IMPORT_LIMITS.maxDescriptionLength) : null,
          notes: typeof vo.notes === 'string' ? vo.notes.slice(0, INVENTORY_IMPORT_LIMITS.maxNotesLength) : null,
          condition: typeof vo.condition === 'string' ? vo.condition.trim().slice(0, 80) : null,
          supplier: typeof vo.supplier === 'string' ? vo.supplier.trim().slice(0, INVENTORY_IMPORT_LIMITS.maxNameLength) : null,
          specifications: vSpecs,
          stock: vStock,
          externalRef: typeof vo.externalRef === 'string' ? vo.externalRef.trim().slice(0, 120) : null,
          isAiUnverified: Boolean(vo.isAiUnverified),
        });
      });

      if (totalRows > INVENTORY_IMPORT_LIMITS.maxTotalRows) {
        errors.push({ fieldPath: ip, message: `Import exceeds maximum ${INVENTORY_IMPORT_LIMITS.maxTotalRows} total rows.` });
        return;
      }

      normalizedItems.push({
        mode: 'multiple',
        name,
        categoryPath,
        description: typeof obj.description === 'string' ? obj.description.slice(0, INVENTORY_IMPORT_LIMITS.maxDescriptionLength) : null,
        notes: typeof obj.notes === 'string' ? obj.notes.slice(0, INVENTORY_IMPORT_LIMITS.maxNotesLength) : null,
        condition: typeof obj.condition === 'string' ? obj.condition.trim().slice(0, 80) : null,
        supplier: typeof obj.supplier === 'string' ? obj.supplier.trim().slice(0, INVENTORY_IMPORT_LIMITS.maxNameLength) : null,
        unit: typeof obj.unit === 'string' && obj.unit.trim() ? obj.unit.trim().slice(0, 32) : 'pcs',
        specifications: specs,
        variants,
        externalRef: typeof obj.externalRef === 'string' ? obj.externalRef.trim().slice(0, 120) : null,
        isAiUnverified: Boolean(obj.isAiUnverified),
      });
    }
  });

  if (errors.length > 0) {
    return {
      ok: false,
      sourceKind: 'invalid',
      payload: null,
      fingerprint: '',
      stats: emptyStats,
      warnings,
      errors,
    };
  }

  const payload: PortableInventoryPayload = {
    format: INVENTORY_PORTABLE_FORMAT,
    schemaVersion: INVENTORY_PORTABLE_SCHEMA_VERSION,
    items: normalizedItems,
  };

  return {
    ok: true,
    sourceKind: stripped ? 'procurator-inventory-fenced' : 'procurator-inventory-json',
    payload,
    fingerprint: computeInventoryImportFingerprint(payload),
    stats: {
      items: normalizedItems.length,
      singleItems,
      multipleGroups,
      variants: variantsTotal,
      stockEntries: stockEntriesTotal,
      unknownQtyCount,
      unknownPriceCount,
    },
    warnings,
    errors: [],
  };
}

// ---------------------------------------------------------------------------
// CSV Adapter -> Portable Inventory Payload
// ---------------------------------------------------------------------------

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

export function inventoryCsvSafeCell(v: unknown): string {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function parseInventoryCsvToPayload(
  rawCsv: string,
  defaultCurrency = 'INR'
): InventoryImportParseResult {
  const lines = String(rawCsv || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    return {
      ok: false,
      sourceKind: 'invalid',
      payload: null,
      fingerprint: '',
      stats: { items: 0, singleItems: 0, multipleGroups: 0, variants: 0, stockEntries: 0, unknownQtyCount: 0, unknownPriceCount: 0 },
      warnings: [],
      errors: [{ fieldPath: '$', message: 'CSV requires a header row and at least one data row.' }],
    };
  }
  const headers = splitCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
  const colIdx = (...candidates: string[]) => headers.findIndex((h) => candidates.includes(h));

  const iMode = colIdx('mode', 'kind');
  const iName = colIdx('name', 'item', 'group', 'component');
  const iModel = colIdx('model', 'type', 'variant', 'value');
  const iCat = colIdx('category', 'categorypath', 'category_path');
  const iBox = colIdx('toolbox', 'toolboxpath', 'toolbox_path', 'location', 'storage');
  const iBin = colIdx('bin', 'binlabel', 'bin_label', 'compartment');
  const iQty = colIdx('quantity', 'qty', 'pieces', 'count');
  const iPrice = colIdx('price', 'amount', 'unitprice', 'unit_price');
  const iCurrency = colIdx('currency');
  const iBasis = colIdx('basis', 'pricebasis', 'price_basis');
  const iDesc = colIdx('description', 'notes');

  if (iName < 0) {
    return {
      ok: false,
      sourceKind: 'invalid',
      payload: null,
      fingerprint: '',
      stats: { items: 0, singleItems: 0, multipleGroups: 0, variants: 0, stockEntries: 0, unknownQtyCount: 0, unknownPriceCount: 0 },
      warnings: [],
      errors: [{ fieldPath: '$[0]', message: 'CSV must include a "name" (or "item"/"group"/"component") column.' }],
    };
  }

  const singleList: PortableInventoryItem[] = [];
  const groupMap = new Map<string, PortableInventoryItem>();
  const errors: InventoryImportIssue[] = [];

  for (let r = 1; r < lines.length; r++) {
    const cells = splitCsvLine(lines[r]);
    const name = (cells[iName] || '').trim();
    if (!name) continue;
    const rawMode = iMode >= 0 ? (cells[iMode] || '').trim().toLowerCase() : 'single';
    const isMultiple = rawMode === 'multiple' || rawMode === 'group' || rawMode === 'variant';
    const model = iModel >= 0 ? (cells[iModel] || '').trim() : '';
    const rawCat = iCat >= 0 ? (cells[iCat] || '').trim() : '';
    const rawBox = iBox >= 0 ? (cells[iBox] || '').trim() : '';
    const binLabel = iBin >= 0 ? (cells[iBin] || '').trim() : '';
    const rawQty = iQty >= 0 ? (cells[iQty] || '').trim() : '';
    const rawPrice = iPrice >= 0 ? (cells[iPrice] || '').trim().replace(/[₹$€£,\s]/g, '') : '';
    const currency = (iCurrency >= 0 ? (cells[iCurrency] || '').trim().toUpperCase() : '') || defaultCurrency;
    const rawBasis = iBasis >= 0 ? (cells[iBasis] || '').trim().toLowerCase() : 'unit';
    const basis: 'unit' | 'total' = rawBasis === 'total' || rawBasis === 'batch' ? 'total' : 'unit';
    const desc = iDesc >= 0 ? (cells[iDesc] || '').trim() : '';

    let quantity: number | null = null;
    if (rawQty !== '') {
      if (!/^\d+$/.test(rawQty)) {
        errors.push({ fieldPath: `row[${r}].quantity`, message: `Invalid quantity "${rawQty}"`, offendingValue: rawQty });
        continue;
      }
      quantity = Number(rawQty);
    }

    let price: PortablePrice | null = null;
    if (rawPrice !== '') {
      if (!DECIMAL_RE.test(rawPrice)) {
        errors.push({ fieldPath: `row[${r}].price`, message: `Invalid price "${rawPrice}"`, offendingValue: rawPrice });
        continue;
      }
      price = { amount: rawPrice, currency: ISO_CURRENCY_RE.test(currency) ? currency : defaultCurrency, basis };
    }

    const catPath = rawCat ? rawCat.split(/\s*>\s*/).map((s) => s.trim()).filter(Boolean) : null;
    const boxPath = rawBox ? rawBox.split(/\s*>\s*/).map((s) => s.trim()).filter(Boolean) : null;
    const stockEntry: PortableStockEntry = {
      toolboxPath: boxPath && boxPath.length > 0 ? boxPath : null,
      binLabel: binLabel || null,
      quantity,
      price,
    };

    if (isMultiple) {
      let grp = groupMap.get(name.toLowerCase());
      if (!grp) {
        grp = {
          mode: 'multiple',
          name,
          categoryPath: catPath,
          variants: [],
        };
        groupMap.set(name.toLowerCase(), grp);
      }
      if (model) {
        grp.variants!.push({
          model,
          categoryPath: catPath,
          description: desc || null,
          stock: [stockEntry],
        });
      }
    } else {
      singleList.push({
        mode: 'single',
        name,
        model: model || null,
        categoryPath: catPath,
        description: desc || null,
        stock: [stockEntry],
      });
    }
  }

  if (errors.length > 0) {
    return {
      ok: false,
      sourceKind: 'invalid',
      payload: null,
      fingerprint: '',
      stats: { items: 0, singleItems: 0, multipleGroups: 0, variants: 0, stockEntries: 0, unknownQtyCount: 0, unknownPriceCount: 0 },
      warnings: [],
      errors,
    };
  }

  const combined = [...singleList, ...Array.from(groupMap.values())];
  const res = parseUntrustedInventoryImport(
    JSON.stringify({
      format: INVENTORY_PORTABLE_FORMAT,
      schemaVersion: INVENTORY_PORTABLE_SCHEMA_VERSION,
      items: combined,
    })
  );
  return { ...res, sourceKind: 'csv' };
}
