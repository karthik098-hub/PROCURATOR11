export type FilePreviewKind =
  | 'pdf'
  | 'image'
  | 'video'
  | 'audio'
  | 'markdown'
  | 'csv'
  | 'json'
  | 'code'
  | 'text'
  | 'office'
  | 'zip'
  | 'epub'
  | 'unsupported';

export type UniversalReaderKind =
  | 'pdf'
  | 'word'
  | 'spreadsheet'
  | 'presentation'
  | 'html'
  | 'epub'
  | 'markdown'
  | 'json'
  | 'code'
  | 'text'
  | 'image'
  | 'video'
  | 'audio'
  | 'zip'
  | 'hex'
  | 'unsupported';

export type ReaderThemeMode = 'system' | 'light' | 'dark' | 'sepia';
export type PdfLayoutMode = 'continuous' | 'single';
export type PresentationViewMode = 'slide' | 'continuous' | 'presentation' | 'thumbnail' | 'reading';
export type PresentationFitMode = 'fit-screen' | 'fit-width' | 'fit-height' | 'actual' | 'custom';
export type PresentationEngineMode = 'libreoffice-pdf' | 'builtin-vector' | 'simplified-legacy';

export interface FileReadingProgress {
  fileId: string;
  lastPage: number | null;
  totalPages: number | null;
  lastSlide: number | null;
  totalSlides: number | null;
  lastSheet: string | null;
  scrollOffset: number;
  zoom: number;
  readingTheme: ReaderThemeMode;
  layoutMode: PdfLayoutMode;
  fontSize: number;
  presentationViewMode?: PresentationViewMode;
  presentationFitMode?: PresentationFitMode;
  lastOpenedAt: string;
  updatedAt: string;
}

export interface FileBookmark {
  id: string;
  fileId: string;
  label: string;
  pageNumber: number | null;
  slideNumber: number | null;
  sheetName: string | null;
  rowNumber: number | null;
  scrollOffset: number | null;
  excerpt: string | null;
  createdAt: string;
}

export interface RecentOpenedDocument {
  fileId: string;
  displayName: string;
  mimeType: string;
  sizeBytes: number;
  ownerType: string;
  ownerId: string;
  category: string;
  folderId: string | null;
  readerKind: UniversalReaderKind;
  progress: FileReadingProgress;
}

export interface StorageCapacityInfo {
  freeBytes: number;
  totalBytes: number;
  usedWorkspaceBytes: number;
  maxFileSizeBytes: number;
  recommendedChunkBytes: number;
}

export interface TextChunkResponse {
  fileId: string;
  encoding: string;
  totalBytes: number;
  chunkStartByte: number;
  chunkEndByte: number;
  nextOffset: number | null;
  prevOffset: number | null;
  startLineNumber: number;
  lineCount: number;
  estimatedTotalLines: number;
  truncated: boolean;
  text: string;
}

export interface TextSearchMatch {
  lineNumber: number;
  byteOffset: number;
  column: number;
  excerpt: string;
}

export interface TextSearchResponse {
  fileId: string;
  query: string;
  totalMatches: number;
  capped: boolean;
  matches: TextSearchMatch[];
}

export interface WordHeadingItem {
  id: string;
  level: number;
  text: string;
}

export interface WordDocumentPayload {
  fileId: string;
  format: 'docx' | 'odt' | 'rtf' | 'doc';
  fidelity: 'high' | 'simplified';
  fidelityNote: string;
  title: string;
  headings: WordHeadingItem[];
  headers: string[];
  footers: string[];
  html: string;
  wordCount: number;
  pageBreakCount: number;
  embeddedAssets: Array<{ assetKey: string; mimeType: string; name: string }>;
  warnings: string[];
}

export interface SpreadsheetSheetMeta {
  index: number;
  name: string;
  rowCount: number;
  colCount: number;
  frozenRows: number;
  frozenCols: number;
}

export interface SpreadsheetMetaPayload {
  fileId: string;
  format: 'xlsx' | 'ods' | 'csv' | 'tsv' | 'xls';
  fidelity: 'high' | 'simplified';
  fidelityNote: string;
  sheets: SpreadsheetSheetMeta[];
  hasMacrosIgnored: boolean;
  warnings: string[];
}

export interface SpreadsheetCellValue {
  v: string;
  f?: string;
  t?: 'n' | 's' | 'b' | 'e' | 'd';
}

export interface SpreadsheetRowsPayload {
  fileId: string;
  sheetName: string;
  startRow: number;
  rowCount: number;
  totalRows: number;
  startCol: number;
  colCount: number;
  totalCols: number;
  headers: string[];
  rows: Array<{ rowIndex: number; cells: SpreadsheetCellValue[] }>;
}

export interface SpreadsheetSearchMatch {
  sheetName: string;
  rowIndex: number;
  colIndex: number;
  cellRef: string;
  value: string;
  formula?: string;
}

export interface SpreadsheetSearchPayload {
  fileId: string;
  query: string;
  matches: SpreadsheetSearchMatch[];
  capped: boolean;
}

export interface SlideSummaryItem {
  index: number;
  title: string;
  snippet: string;
  hasNotes: boolean;
  imageCount: number;
}

export interface SlidesMetaPayload {
  fileId: string;
  format: 'pptx' | 'odp' | 'ppt';
  fidelity: 'high' | 'simplified';
  fidelityNote: string;
  slideCount: number;
  aspectRatio: number;
  slideWidthPt?: number;
  slideHeightPt?: number;
  preferredEngine?: PresentationEngineMode;
  libreOfficeAvailable?: boolean;
  slides: SlideSummaryItem[];
  warnings: string[];
}

export interface SlideElementBlock {
  type: 'heading' | 'text' | 'list' | 'table' | 'image';
  text?: string;
  items?: string[];
  rows?: string[][];
  assetKey?: string;
  alt?: string;
  xPct?: number;
  yPct?: number;
  wPct?: number;
  hPct?: number;
}

export interface SlideGradientStop {
  posPct: number;
  color: string;
}

export interface SlideBackgroundSpec {
  color?: string;
  gradient?: {
    angleDeg: number;
    stops: SlideGradientStop[];
  };
  imageAssetKey?: string;
  opacity?: number;
}

export interface SlideFillSpec {
  type: 'none' | 'solid' | 'gradient';
  color?: string;
  opacity?: number;
  gradient?: {
    angleDeg: number;
    stops: SlideGradientStop[];
  };
}

export interface SlideStrokeSpec {
  color: string;
  widthPt: number;
  dash?: 'solid' | 'dash' | 'dot' | 'dashDot';
  headEnd?: 'none' | 'triangle' | 'stealth' | 'oval' | 'diamond' | 'arrow';
  tailEnd?: 'none' | 'triangle' | 'stealth' | 'oval' | 'diamond' | 'arrow';
}

export interface SlideTextRun {
  text?: string;
  mathLatex?: string;
  mathDisplay?: boolean;
  mathHtml?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  superscript?: boolean;
  subscript?: boolean;
  fontFamily?: string;
  fontSizePt?: number;
  color?: string;
  isLineBreak?: boolean;
}

export interface SlideParagraph {
  align?: 'left' | 'center' | 'right' | 'justify';
  bullet?: string;
  bulletColor?: string;
  level?: number;
  indentPt?: number;
  spaceBeforePt?: number;
  spaceAfterPt?: number;
  lineHeight?: number;
  runs: SlideTextRun[];
}

export interface SlideTableCell {
  paragraphs: SlideParagraph[];
  fillColor?: string;
  colSpan?: number;
  rowSpan?: number;
  vAlign?: 'top' | 'middle' | 'bottom';
  borderColor?: string;
  borderWidthPt?: number;
}

export interface SlideTableData {
  colWidthsPct: number[];
  rowHeightsPt?: number[];
  rows: SlideTableCell[][];
}

export interface SlideChartSeries {
  name: string;
  color: string;
  values: number[];
}

export interface SlideChartData {
  chartType: 'bar' | 'col' | 'line' | 'pie' | 'scatter' | 'area';
  title?: string;
  categories: string[];
  series: SlideChartSeries[];
}

export interface SlideCanvasNode {
  id: string;
  kind: 'shape' | 'connector' | 'image' | 'table' | 'chart';
  xPt: number;
  yPt: number;
  wPt: number;
  hPt: number;
  rotDeg?: number;
  flipH?: boolean;
  flipV?: boolean;
  opacity?: number;
  zIndex: number;
  sourceLayer?: 'master' | 'layout' | 'slide';
  // Shape / Connector geometry
  presetGeom?: string;
  customSvgPath?: string;
  customPathW?: number;
  customPathH?: number;
  fill?: SlideFillSpec;
  stroke?: SlideStrokeSpec;
  // Text content inside shapes
  paragraphs?: SlideParagraph[];
  textVAlign?: 'top' | 'middle' | 'bottom';
  textInsetsPt?: { l: number; r: number; t: number; b: number };
  // Image content
  assetKey?: string;
  alt?: string;
  crop?: { lPct: number; tPct: number; rPct: number; bPct: number };
  // Table / Chart content
  table?: SlideTableData;
  chart?: SlideChartData;
}

export interface SlideDetailPayload {
  fileId: string;
  index: number;
  slideCount: number;
  title: string;
  notes: string;
  slideWidthPt?: number;
  slideHeightPt?: number;
  backgroundColor?: string;
  background?: SlideBackgroundSpec;
  layers?: SlideCanvasNode[];
  elements: SlideElementBlock[];
}

export interface PresentationSearchMatch {
  slideIndex: number;
  title: string;
  snippet: string;
  source: 'slide' | 'notes';
}

export interface PresentationSearchPayload {
  fileId: string;
  query: string;
  matches: PresentationSearchMatch[];
  capped: boolean;
}

export interface PreviewCacheStatsPayload {
  entryCount: number;
  totalBytes: number;
  maxBytes: number;
  cacheDir: string;
}

export interface PresentationCapabilitiesPayload {
  libreOfficeAvailable: boolean;
  libreOfficePath: string | null;
  libreOfficeVersion: string | null;
  detectionSource: string;
  supportedConvertExtensions: string[];
  cache: PreviewCacheStatsPayload;
}

export interface SandboxedHtmlPayload {
  fileId: string;
  format: 'html' | 'htm' | 'xhtml';
  title: string;
  sanitizedSrcDoc: string;
  blockedScriptsCount: number;
  blockedExternalUrlsCount: number;
  inlinedLocalAssetsCount: number;
  inlinedAssets?: string[];
  missingAssets?: string[];
  hasInteractiveScriptHint?: boolean;
  warnings: string[];
}

export interface EpubTocItem {
  title: string;
  chapterIndex: number;
  href: string;
  level: number;
}

export interface EpubMetaPayload {
  fileId: string;
  title: string;
  author: string;
  language: string;
  chapterCount: number;
  chapters: Array<{ index: number; title: string; href: string }>;
  toc: EpubTocItem[];
  warnings: string[];
}

export interface EpubChapterPayload {
  fileId: string;
  index: number;
  chapterCount: number;
  title: string;
  sanitizedSrcDoc: string;
  blockedScriptsCount: number;
  blockedExternalUrlsCount: number;
  inlinedAssetsCount: number;
}

export interface HexLineRow {
  offsetHex: string;
  hexBytes: string;
  ascii: string;
}

export interface HexChunkPayload {
  fileId: string;
  offset: number;
  length: number;
  totalBytes: number;
  hexLines: HexLineRow[];
  asciiPreview: string;
  detectedSignature: string;
  detectedMime: string;
  isLikelyText: boolean;
  prevOffset: number | null;
  nextOffset: number | null;
}

export interface SanitizedSvgPayload {
  fileId: string;
  sanitizedSrcDoc: string;
  blockedScriptsCount: number;
  blockedExternalUrlsCount: number;
  warnings: string[];
}

export interface FileInspectionMeta {
  id: string;
  displayName: string;
  mimeType: string;
  sizeBytes: number;
  ownerType: string;
  ownerId: string;
  category: string;
  updatedAt: string;
  existsOnDisk: boolean;
  detectedReaderKind?: UniversalReaderKind;
  detectedMimeType?: string;
  detectedSignature?: string;
  allowExternalOpen?: boolean;
}

const CODE_EXTENSIONS = new Set([
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'py',
  'pyw',
  'c',
  'cpp',
  'cc',
  'cxx',
  'h',
  'hpp',
  'hh',
  'cs',
  'java',
  'rs',
  'go',
  'html',
  'htm',
  'xhtml',
  'css',
  'scss',
  'sass',
  'less',
  'sql',
  'yaml',
  'yml',
  'xml',
  'xsl',
  'xsd',
  'toml',
  'sh',
  'bash',
  'zsh',
  'ps1',
  'bat',
  'cmd',
  'ini',
  'cfg',
  'conf',
  'rb',
  'php',
  'swift',
  'kt',
  'kts',
  'dart',
  'r',
  'm',
  'mm',
  'vue',
  'svelte',
  'dockerfile',
  'makefile',
  'cmake',
  'gradle',
  'lua',
  'jl',
  'zig',
  'tex',
  'latex',
  'bib',
  'cls',
  'sty',
  // ECE / Hardware / Embedded / SPICE / LTspice / KiCad / FPGA source formats
  'ino',
  'pde',
  'v',
  'sv',
  'svh',
  'vh',
  'vhd',
  'vhdl',
  'sp',
  'cir',
  'net',
  'lib',
  'sub',
  'mod',
  'ckt',
  'inc',
  'scs',
  'asc',
  'asy',
  'plt',
  'kicad_sch',
  'kicad_pcb',
  'kicad_mod',
  'kicad_sym',
  'kicad_wks',
  'sch',
  'brd',
  'dcm',
  'tcl',
  'xdc',
  'ucf',
  'sdc',
  'asm',
  's',
]);

const TEXT_EXTENSIONS = new Set(['txt', 'log', 'env', 'gitignore', 'gitattributes', 'editorconfig', 'license', 'readme', 'properties']);
const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'ico', 'svg', 'avif']);
const VIDEO_EXTENSIONS = new Set(['mp4', 'webm', 'm4v', 'mov', 'ogv', 'mkv']);
const AUDIO_EXTENSIONS = new Set(['mp3', 'wav', 'ogg', 'oga', 'm4a', 'aac', 'flac', 'opus']);
const WORD_EXTENSIONS = new Set(['docx', 'doc', 'rtf', 'odt']);
const SPREADSHEET_EXTENSIONS = new Set(['xlsx', 'xls', 'xlsm', 'ods', 'csv', 'tsv']);
const PRESENTATION_EXTENSIONS = new Set(['pptx', 'ppt', 'pptm', 'ppsx', 'potx', 'ppsm', 'potm', 'pps', 'pot', 'odp']);
const HTML_EXTENSIONS = new Set(['html', 'htm', 'xhtml']);
const EPUB_EXTENSIONS = new Set(['epub']);
const OFFICE_EXTENSIONS = new Set([
  'docx',
  'pptx',
  'xlsx',
  'xlsm',
  'pptm',
  'ppsx',
  'potx',
  'ppsm',
  'potm',
  'doc',
  'ppt',
  'pps',
  'pot',
  'xls',
  'odt',
  'odp',
  'ods',
  'rtf',
]);

const DANGEROUS_EXTERNAL_OPEN_EXTENSIONS = new Set([
  'exe', 'msi', 'msix', 'msp', 'com', 'bat', 'cmd', 'scr', 'pif',
  'lnk', 'url', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'wsh',
  'ps1', 'psm1', 'psd1', 'reg', 'hta', 'cpl', 'jar', 'jnlp',
  'sh', 'bash', 'zsh', 'csh', 'ksh', 'app', 'dmg', 'pkg',
  'deb', 'rpm', 'appimage', 'run', 'elf', 'dll', 'sys', 'drv',
  'inf', 'scf', 'application', 'gadget', 'vb', 'chm',
]);

const ECE_SOURCE_LABELS: Record<string, { languageLabel: string; notice: string }> = {
  m: {
    languageLabel: 'MATLAB / Octave Source (.m)',
    notice: 'Read-only source view. Scripts are never executed inside Procurator.',
  },
  ino: {
    languageLabel: 'Arduino Sketch (.ino)',
    notice: 'Read-only source view. Embedded C/C++ sketches are not compiled or executed here.',
  },
  pde: {
    languageLabel: 'Arduino / Processing Sketch (.pde)',
    notice: 'Read-only source view. Code is not executed.',
  },
  v: {
    languageLabel: 'Verilog HDL (.v)',
    notice: 'Read-only hardware description source view. Not simulated or synthesized.',
  },
  sv: {
    languageLabel: 'SystemVerilog HDL (.sv)',
    notice: 'Read-only hardware description source view. Not simulated or synthesized.',
  },
  svh: {
    languageLabel: 'SystemVerilog Header (.svh)',
    notice: 'Read-only hardware description header view.',
  },
  vh: {
    languageLabel: 'Verilog Header (.vh)',
    notice: 'Read-only hardware description header view.',
  },
  vhd: {
    languageLabel: 'VHDL Source (.vhd)',
    notice: 'Read-only hardware description source view. Not simulated or synthesized.',
  },
  vhdl: {
    languageLabel: 'VHDL Source (.vhdl)',
    notice: 'Read-only hardware description source view. Not simulated or synthesized.',
  },
  sp: {
    languageLabel: 'SPICE Netlist (.sp)',
    notice: 'Read-only SPICE netlist text view (no circuit simulation or graphical schematic rendering).',
  },
  cir: {
    languageLabel: 'SPICE Circuit Netlist (.cir)',
    notice: 'Read-only SPICE netlist text view (no circuit simulation or graphical schematic rendering).',
  },
  net: {
    languageLabel: 'SPICE / PCB Netlist (.net)',
    notice: 'Read-only netlist text view (no graphical circuit rendering).',
  },
  lib: {
    languageLabel: 'SPICE / Component Library (.lib)',
    notice: 'Read-only text library view.',
  },
  sub: {
    languageLabel: 'SPICE Subcircuit (.sub)',
    notice: 'Read-only SPICE subcircuit text view.',
  },
  mod: {
    languageLabel: 'SPICE Model (.mod)',
    notice: 'Read-only SPICE model definition view.',
  },
  ckt: {
    languageLabel: 'SPICE Circuit (.ckt)',
    notice: 'Read-only SPICE text view.',
  },
  asc: {
    languageLabel: 'LTspice Schematic Source (.asc)',
    notice: 'Showing raw LTspice schematic text source (searchable read-only text; graphical schematic preview is not rendered).',
  },
  asy: {
    languageLabel: 'LTspice Symbol Source (.asy)',
    notice: 'Showing raw LTspice symbol definition text (searchable read-only text; graphical preview is not rendered).',
  },
  kicad_sch: {
    languageLabel: 'KiCad Schematic S-Expression (.kicad_sch)',
    notice: 'Showing KiCad text schematic source (searchable read-only text; graphical schematic rendering is not performed).',
  },
  kicad_pcb: {
    languageLabel: 'KiCad PCB Layout Source (.kicad_pcb)',
    notice: 'Showing KiCad text PCB layout source (searchable read-only text; graphical board rendering is not performed).',
  },
  kicad_mod: {
    languageLabel: 'KiCad Footprint Source (.kicad_mod)',
    notice: 'Showing KiCad footprint text source (searchable read-only text; graphical rendering is not performed).',
  },
  kicad_sym: {
    languageLabel: 'KiCad Symbol Library (.kicad_sym)',
    notice: 'Showing KiCad symbol library text source (searchable read-only text).',
  },
  kicad_pro: {
    languageLabel: 'KiCad Project Config (.kicad_pro)',
    notice: 'Showing KiCad JSON project configuration (read-only).',
  },
  sch: {
    languageLabel: 'Schematic Source (.sch)',
    notice: 'Showing text schematic source (searchable read-only text; graphical schematic preview is not rendered).',
  },
  brd: {
    languageLabel: 'Board Layout Source (.brd)',
    notice: 'Showing text board file source (searchable read-only text; graphical board preview is not rendered).',
  },
  xdc: {
    languageLabel: 'FPGA Constraints (.xdc)',
    notice: 'Read-only FPGA constraint source view.',
  },
  ucf: {
    languageLabel: 'FPGA User Constraints (.ucf)',
    notice: 'Read-only FPGA constraint source view.',
  },
  sdc: {
    languageLabel: 'Timing Constraints (.sdc)',
    notice: 'Read-only timing constraint source view.',
  },
  tcl: {
    languageLabel: 'Tcl EDA Script (.tcl)',
    notice: 'Read-only script view. Tcl scripts are never executed inside Procurator.',
  },
};

export function getEceSourceNotice(filename: string): { languageLabel: string; notice: string } | null {
  const ext = getLowerExtension(filename);
  return ECE_SOURCE_LABELS[ext] || null;
}

export function isDangerousExternalOpenFile(filename: string, mimeType = ''): boolean {
  const ext = getLowerExtension(filename);
  if (ext && DANGEROUS_EXTERNAL_OPEN_EXTENSIONS.has(ext)) return true;
  const lowerMime = String(mimeType || '').toLowerCase();
  if (
    lowerMime.includes('x-msdownload') ||
    lowerMime.includes('x-msdos-program') ||
    lowerMime.includes('x-executable') ||
    lowerMime.includes('x-sh') ||
    lowerMime.includes('x-bat') ||
    lowerMime.includes('x-msi') ||
    lowerMime.includes('x-dosexec')
  ) {
    return true;
  }
  return false;
}

export function getLowerExtension(filename: string): string {
  const base = String(filename || '').trim().toLowerCase();
  const idx = base.lastIndexOf('.');
  if (idx <= 0 || idx === base.length - 1) return '';
  return base.slice(idx + 1);
}

/**
 * Legacy-compatible preview classifier (preserved for existing callers & tests).
 */
export function classifyPreviewKind(filename: string, mimeType = ''): FilePreviewKind {
  const ext = getLowerExtension(filename);
  const mime = String(mimeType || '').toLowerCase().split(';')[0].trim();

  if (ext === 'pdf' || mime === 'application/pdf') return 'pdf';
  if (EPUB_EXTENSIONS.has(ext) || mime === 'application/epub+zip') return 'epub';
  if (IMAGE_EXTENSIONS.has(ext) || mime.startsWith('image/')) return 'image';
  if (VIDEO_EXTENSIONS.has(ext) || mime === 'video/mp4' || mime === 'video/webm') return 'video';
  if (AUDIO_EXTENSIONS.has(ext) || mime.startsWith('audio/')) return 'audio';
  if (ext === 'md' || ext === 'markdown' || ext === 'mdx' || mime === 'text/markdown') return 'markdown';
  if (ext === 'csv' || ext === 'tsv' || mime === 'text/csv' || mime === 'text/tab-separated-values') return 'csv';
  if (ext === 'json' || ext === 'jsonc' || ext === 'kicad_pro' || mime === 'application/json') return 'json';
  if (ext === 'zip' || mime === 'application/zip' || mime === 'application/x-zip-compressed') return 'zip';
  if (
    OFFICE_EXTENSIONS.has(ext) ||
    mime.includes('officedocument') ||
    mime === 'application/msword' ||
    mime === 'application/vnd.ms-excel' ||
    mime === 'application/vnd.ms-powerpoint' ||
    mime === 'application/rtf' ||
    mime === 'text/rtf'
  ) {
    return 'office';
  }
  if (CODE_EXTENSIONS.has(ext)) return 'code';
  if (TEXT_EXTENSIONS.has(ext) || mime.startsWith('text/')) return 'text';
  return 'unsupported';
}

/**
 * Universal offline reader classifier distinguishing Word, Spreadsheet, Presentation, HTML, EPUB, ECE source, etc.
 */
export function classifyReaderKind(filename: string, mimeType = ''): UniversalReaderKind {
  const ext = getLowerExtension(filename);
  const mime = String(mimeType || '').toLowerCase().split(';')[0].trim();

  if (ext === 'pdf' || mime === 'application/pdf') return 'pdf';
  if (EPUB_EXTENSIONS.has(ext) || mime === 'application/epub+zip') return 'epub';
  if (
    WORD_EXTENSIONS.has(ext) ||
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    mime === 'application/msword' ||
    mime === 'application/vnd.oasis.opendocument.text' ||
    mime === 'application/rtf' ||
    mime === 'text/rtf'
  ) {
    return 'word';
  }
  if (
    SPREADSHEET_EXTENSIONS.has(ext) ||
    mime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
    mime === 'application/vnd.ms-excel' ||
    mime === 'application/vnd.oasis.opendocument.spreadsheet' ||
    mime === 'text/csv' ||
    mime === 'text/tab-separated-values'
  ) {
    return 'spreadsheet';
  }
  if (
    PRESENTATION_EXTENSIONS.has(ext) ||
    mime === 'application/vnd.openxmlformats-officedocument.presentationml.presentation' ||
    mime === 'application/vnd.openxmlformats-officedocument.presentationml.slideshow' ||
    mime === 'application/vnd.openxmlformats-officedocument.presentationml.template' ||
    mime === 'application/vnd.ms-powerpoint.presentation.macroenabled.12' ||
    mime === 'application/vnd.ms-powerpoint' ||
    mime === 'application/vnd.oasis.opendocument.presentation'
  ) {
    return 'presentation';
  }
  if (HTML_EXTENSIONS.has(ext) || mime === 'text/html' || mime === 'application/xhtml+xml') {
    return 'html';
  }
  if (IMAGE_EXTENSIONS.has(ext) || mime.startsWith('image/')) return 'image';
  if (VIDEO_EXTENSIONS.has(ext) || mime.startsWith('video/')) return 'video';
  if (AUDIO_EXTENSIONS.has(ext) || mime.startsWith('audio/')) return 'audio';
  if (ext === 'md' || ext === 'markdown' || ext === 'mdx' || mime === 'text/markdown') return 'markdown';
  if (ext === 'json' || ext === 'jsonc' || ext === 'kicad_pro' || mime === 'application/json') return 'json';
  if (ext === 'zip' || mime === 'application/zip' || mime === 'application/x-zip-compressed') return 'zip';
  if (CODE_EXTENSIONS.has(ext)) return 'code';
  if (TEXT_EXTENSIONS.has(ext) || mime.startsWith('text/')) return 'text';
  return 'unsupported';
}

export function isTextReadablePreviewKind(kind: FilePreviewKind | UniversalReaderKind): boolean {
  return kind === 'text' || kind === 'markdown' || kind === 'csv' || kind === 'json' || kind === 'code';
}

export function columnIndexToLetter(index: number): string {
  let n = index + 1;
  let result = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result || 'A';
}

export function parseCsvRows(text: string, delimiterHint?: string, maxRows = 500): string[][] {
  const rows: string[][] = [];
  const delim = delimiterHint === 'tsv' ? '\t' : ',';
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delim) {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      if (rows.length >= maxRows) return rows;
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      if (rows.length >= maxRows) return rows;
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

export type CodeTokenType = 'plain' | 'keyword' | 'string' | 'comment' | 'number' | 'tag';

export interface CodeToken {
  type: CodeTokenType;
  text: string;
}

const COMMON_KEYWORDS = new Set([
  'import',
  'export',
  'from',
  'default',
  'const',
  'let',
  'var',
  'function',
  'return',
  'if',
  'else',
  'for',
  'while',
  'switch',
  'case',
  'break',
  'continue',
  'try',
  'catch',
  'finally',
  'throw',
  'async',
  'await',
  'class',
  'interface',
  'type',
  'enum',
  'extends',
  'implements',
  'new',
  'this',
  'super',
  'true',
  'false',
  'null',
  'undefined',
  'def',
  'elif',
  'None',
  'True',
  'False',
  'public',
  'private',
  'protected',
  'static',
  'void',
  'int',
  'float',
  'double',
  'char',
  'bool',
  'boolean',
  'string',
  'struct',
  'fn',
  'pub',
  'use',
  'mod',
  'match',
  'include',
  'define',
  'begin',
  'end',
  'section',
  'subsection',
  'documentclass',
  'usepackage',
  'SELECT',
  'FROM',
  'WHERE',
  'INSERT',
  'UPDATE',
  'DELETE',
  'CREATE',
  'TABLE',
  'JOIN',
  'ORDER',
  'GROUP',
  'BY',
  'AS',
  'AND',
  'OR',
  'NOT',
  'IN',
  'select',
  'from',
  'where',
  'insert',
  'update',
  'delete',
  'create',
  'table',
  'join',
]);

export function tokenizeCodeLine(line: string, ext: string): CodeToken[] {
  const tokens: CodeToken[] = [];
  const hashComments = ext === 'py' || ext === 'sh' || ext === 'bash' || ext === 'yaml' || ext === 'yml' || ext === 'toml' || ext === 'r';
  const dashComments = ext === 'sql';
  const percentComments = ext === 'tex' || ext === 'latex';
  let i = 0;

  while (i < line.length) {
    const ch = line[i];

    // Single-line comments
    if (
      (ch === '/' && line[i + 1] === '/') ||
      (hashComments && ch === '#') ||
      (dashComments && ch === '-' && line[i + 1] === '-') ||
      (percentComments && ch === '%')
    ) {
      tokens.push({ type: 'comment', text: line.slice(i) });
      break;
    }

    // HTML/XML tags
    if ((ext === 'html' || ext === 'htm' || ext === 'xhtml' || ext === 'xml' || ext === 'svg') && ch === '<') {
      const endTag = line.indexOf('>', i);
      if (endTag !== -1) {
        tokens.push({ type: 'tag', text: line.slice(i, endTag + 1) });
        i = endTag + 1;
        continue;
      }
    }

    // LaTeX commands
    if (percentComments && ch === '\\') {
      let j = i + 1;
      while (j < line.length && /[A-Za-z*]/.test(line[j])) j += 1;
      tokens.push({ type: 'keyword', text: line.slice(i, j) });
      i = j;
      continue;
    }

    // Strings
    if (ch === '"' || ch === "'" || ch === '`') {
      const quote = ch;
      let j = i + 1;
      while (j < line.length) {
        if (line[j] === '\\') {
          j += 2;
          continue;
        }
        if (line[j] === quote) {
          j += 1;
          break;
        }
        j += 1;
      }
      tokens.push({ type: 'string', text: line.slice(i, j) });
      i = j;
      continue;
    }

    // Numbers
    if (/[0-9]/.test(ch) && (i === 0 || !/[A-Za-z0-9_$]/.test(line[i - 1]))) {
      let j = i + 1;
      while (j < line.length && /[0-9a-fA-FxXbBoO._]/.test(line[j])) j += 1;
      tokens.push({ type: 'number', text: line.slice(i, j) });
      i = j;
      continue;
    }

    // Identifiers / keywords
    if (/[A-Za-z_$]/.test(ch)) {
      let j = i + 1;
      while (j < line.length && /[A-Za-z0-9_$]/.test(line[j])) j += 1;
      const word = line.slice(i, j);
      tokens.push({
        type: COMMON_KEYWORDS.has(word) ? 'keyword' : 'plain',
        text: word,
      });
      i = j;
      continue;
    }

    // Plain run
    let j = i + 1;
    while (
      j < line.length &&
      !/[A-Za-z0-9_$"'`/<\\]/.test(line[j]) &&
      !(hashComments && line[j] === '#') &&
      !(dashComments && line[j] === '-') &&
      !(percentComments && line[j] === '%')
    ) {
      j += 1;
    }
    tokens.push({ type: 'plain', text: line.slice(i, j) });
    i = j;
  }

  return tokens;
}
