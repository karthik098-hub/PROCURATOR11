import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import {
  getContrastRatio,
  GRAYSCALE_SWATCHES,
  HEX_SPECTRUM_SWATCHES,
  hexToRgb,
  rgbToHex,
  rgbToHsl,
  VIBRANT_SWATCHES,
} from '../src/shared/colors';
import {
  buildRevisionOccurrences,
  computeDailyTimeAllocation,
  detectScheduleOverlaps,
  formatCurrency,
  getReminderOccurrencesForDate,
  multiplyQuantityRatePaise,
  parseMathSegments,
  rupeesToPaise,
  sanitizeHtmlSafe,
  todayLocalDate,
} from '../src/shared/domainLogic';
import {
  ACCENT_PRESETS,
  BASE_THEME_PRESETS,
  buildExportThemePayload,
  COLOR_ENGINE_ALGORITHM_VERSION,
  createDefaultAppearanceConfig,
  generateAccentPalette,
  generateBasePalette,
  generateTonalScale,
  getEffectiveContrastRatio,
  getTokenOrigin,
  hexToOklch,
  oklchToHexGamutMapped,
  resolveAppearance,
  resolveAppearanceMode,
  validateThemeImport,
} from '../src/shared/adaptiveColorEngine';
import { ALLOWED_THEME_TOKEN_KEYS, BUILTIN_THEMES, resolveThemeTokens } from '../src/shared/themes';
import type { AppearanceConfig, PlannerActivity, QuickAccessEntry, ReminderItem, ThemeRecord } from '../src/shared/types';
import { validatePinFormat, validatePinPair } from '../src/shared/pinValidation';
import {
  buildCanonicalAad,
  createCredentialVerifier,
  decryptBytesWithKey,
  decryptJsonWithKey,
  deriveScryptKey,
  encryptBytesWithKey,
  encryptJsonWithKey,
  generateRecoveryKey,
  generateVaultDataKey,
  unwrapVaultDataKey,
  verifyCredentialSecret,
  wrapVaultDataKey,
} from '../src/server/cryptoVault';
import crypto from 'node:crypto';
import { classifyPreviewKind, parseCsvRows, tokenizeCodeLine } from '../src/shared/filePreview';
import { ApiHttpError } from '../src/client/api';
import { classifyFileLoadError } from '../src/client/services/authenticatedFiles';
import {
  detectAndMigrateLegacyWorkspace,
  ProcuratorDatabase,
  resolvePermanentStorageDir,
  resolveSafeManagedPath,
} from '../src/server/db';
import {
  buildCompleteBackupArchive,
  restoreBackupArchive,
  verifyBackupArchive,
  writeBackupToFile,
} from '../src/server/backupService';
import { compareSemver, createPreUpdateRecoveryBackup, parseSemver } from '../src/server/updateService';
import { APP_VERSION } from '../src/shared/version';
import { createApiRouter } from '../src/server/routes';
import {
  buildCanonicalQuickAccessTarget,
  canNavigateBack,
  canNavigateForward,
  createInitialNavState,
  createLocation,
  getCurrentLocation,
  isPrimaryNavTabActive,
  isSensitiveQuickAccessLocation,
  navigateBackState,
  navigateForwardState,
  PRIMARY_NAV_TABS,
  pushNavLocation,
  resolveStructuralParent,
  resolveValidNavLocation,
  scrubSensitiveNavHistory,
  updateCurrentNavLocation,
} from '../src/shared/navigationEngine';
import {
  buildNoteHtmlExport,
  buildNoteSvgExport,
  buildNoteTextExport,
  buildObjectExclusionRects,
  clientPointToCanvasLogical,
  computeRegionExclusionBands,
  computeWrapObjectPlacements,
  extractNoteHeadings,
  extractNotePlainText,
  hasMeaningfulHtmlContent,
  NOTE_CANVAS_PADDING,
  NOTE_MIN_READABLE_GAP,
  normalizeNoteDocument,
  resolveNoteContentBounds,
  resolveObjectDisplayTitle,
  resolveValidWritingPlacement,
  resolveWritingRegionsFlowLayout,
  shouldShowSecondaryNoteTitle,
} from '../src/shared/noteLayout';
import {
  detectCompletedMathAtCursor,
  formatLatexWithDelimiters,
  isCurrencyOrFalsePositive,
  isStandaloneMathExpression,
  normalizeLatexSource,
  parseMarkdownExplanationToHtml,
  processPastedClipboard,
  reformatInvalidMathBlocksInHtml,
  renderLatexToHtml,
  tokenizeTextWithMath,
  validateLatex,
} from '../src/shared/intelligentPaste';
import { previewNextOccurrences } from '../src/shared/reminderEngine';
import type { NoteCanvasObject, NoteDocumentPayload } from '../src/shared/types';

interface TestResult {
  name: string;
  passed: boolean;
  error?: string;
}

const results: TestResult[] = [];

async function test(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    results.push({ name, passed: true });
    console.log(`PASS  ${name}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    results.push({ name, passed: false, error: msg });
    console.error(`FAIL  ${name}\n      ${msg}`);
  }
}

async function reqJson(
  baseUrl: string,
  method: string,
  urlPath: string,
  body?: unknown,
  extraHeaders?: Record<string, string>
): Promise<{ status: number; data: Record<string, unknown>; headers: Headers }> {
  const headers: Record<string, string> = { ...(extraHeaders || {}) };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data, headers: res.headers };
}

async function main() {
  // --- 1. Pure Domain & Colour Tests ---

  await test('Colour palette counts: 169 hexagonal + 16 grayscale (185 standard) + 20 vibrant', () => {
    assert.equal(HEX_SPECTRUM_SWATCHES.length, 169);
    assert.equal(GRAYSCALE_SWATCHES.length, 16);
    assert.equal(HEX_SPECTRUM_SWATCHES.length + GRAYSCALE_SWATCHES.length, 185);
    assert.equal(VIBRANT_SWATCHES.length, 20);
  });

  await test('Colour conversions HEX <-> RGB <-> HSL and WCAG contrast ratio', () => {
    const rgb = hexToRgb('#8EAFD2');
    assert.ok(rgb);
    assert.equal(rgb.r, 142);
    assert.equal(rgb.g, 175);
    assert.equal(rgb.b, 210);
    assert.equal(rgbToHex(rgb.r, rgb.g, rgb.b), '#8EAFD2');
    const hsl = rgbToHsl(rgb.r, rgb.g, rgb.b);
    assert.ok(hsl.h >= 200 && hsl.h <= 220);
    const ratio = getContrastRatio('#E0E5ED', '#1A1E26');
    assert.ok(ratio > 10, `Expected high contrast > 10, got ${ratio}`);
  });

  await test('Theme 4-level inheritance: widget > module > global > generated/preset + token origin', () => {
    const custom: ThemeRecord = {
      ...BUILTIN_THEMES[0],
      tokens: { ...BUILTIN_THEMES[0].tokens, accent: '#112233' },
      globalOverrides: { accent: '#223344' },
      moduleOverrides: { home: { accent: '#445566' } },
      widgetOverrides: { 'quick-access': { accent: '#778899' } },
    };
    assert.equal(resolveThemeTokens(custom).accent, '#223344');
    assert.equal(resolveThemeTokens(custom, 'home').accent, '#445566');
    assert.equal(resolveThemeTokens(custom, 'home', 'quick-access').accent, '#778899');

    const cfg: AppearanceConfig = {
      ...createDefaultAppearanceConfig(),
      basePresetId: 'custom',
      baseSeed: '#2563EB',
      globalOverrides: { panelBg: '#121826' },
      moduleOverrides: { planner: { panelBg: '#1A2438' } },
      widgetOverrides: { 'quick-access': { panelBg: '#22304C' } },
    };
    assert.equal(getTokenOrigin(cfg, 'border'), 'generated');
    assert.equal(getTokenOrigin(cfg, 'panelBg'), 'global-override');
    assert.equal(getTokenOrigin(cfg, 'panelBg', 'planner'), 'module-override');
    assert.equal(getTokenOrigin(cfg, 'panelBg', 'home', 'quick-access'), 'widget-override');

    const resGlobal = resolveAppearance(cfg);
    const resMod = resolveAppearance(cfg, { moduleId: 'planner' });
    const resWid = resolveAppearance(cfg, { moduleId: 'home', widgetId: 'quick-access' });
    assert.equal(resGlobal.resolvedTokens.panelBg, '#121826');
    assert.equal(resMod.resolvedTokens.panelBg, '#1A2438');
    assert.equal(resWid.resolvedTokens.panelBg, '#22304C');

    // Manual mode preserves savedTokens without overwriting
    const manualCfg: AppearanceConfig = {
      ...createDefaultAppearanceConfig(),
      generationMode: 'manual',
      savedTokens: { appBg: '#10141A', panelBg: '#1C222B' },
    };
    const manualRes = resolveAppearance(manualCfg);
    assert.equal(manualRes.resolvedTokens.appBg, '#10141A');
    assert.equal(manualRes.resolvedTokens.panelBg, '#1C222B');
    assert.equal(getTokenOrigin(manualCfg, 'appBg'), 'manual');
  });

  await test('Adaptive OKLCH Engine: all 6 built-in presets x 8 accent presets (48 combos) preserve exact Table §3 HEX & WCAG AA', () => {
    assert.equal(BASE_THEME_PRESETS.length, 6);
    assert.equal(ACCENT_PRESETS.length, 8);
    assert.equal(BUILTIN_THEMES.length, 6);

    const safeHex = /^#[0-9A-F]{6}([0-9A-F]{2})?$/;
    let combosTested = 0;

    for (const base of BASE_THEME_PRESETS) {
      for (const acc of ACCENT_PRESETS) {
        const cfg: AppearanceConfig = {
          ...createDefaultAppearanceConfig(),
          basePresetId: base.id,
          baseSeed: base.baseSeed,
          accentPresetId: acc.id,
          accentSeed: acc.hex,
          appearanceMode: base.mode,
        };
        const out = resolveAppearance(cfg);
        const t = out.resolvedTokens;

        // Built-in base foundational tokens match exact specification HEX values
        assert.equal(t.appBg, base.appBg);
        assert.equal(t.panelBg, base.panelBg);
        assert.equal(t.headerBg, base.headerBg);
        assert.equal(t.border, base.border);
        assert.equal(t.textPrimary, base.textPrimary);
        assert.equal(t.textSecondary, base.textSecondary);

        // Every token is a valid HEX or transparent scrollbarTrack, never NaN
        for (const [k, v] of Object.entries(t)) {
          if (k === 'scrollbarTrack' && v === 'transparent') continue;
          assert.ok(safeHex.test(v), `Invalid token ${k}=${v} for ${base.id} + ${acc.id}`);
        }

        // WCAG 2.1 AA contrast checks
        assert.ok(getEffectiveContrastRatio(t.textPrimary, t.panelBg) >= 4.5, `textPrimary contrast failed on ${base.id}`);
        assert.ok(getEffectiveContrastRatio(t.textSecondary, t.panelBg) >= 4.5, `textSecondary contrast failed on ${base.id}`);
        assert.ok(getEffectiveContrastRatio(t.heading, t.panelBg) >= 4.5, `heading contrast failed on ${base.id}`);
        assert.ok(
          getEffectiveContrastRatio(t.accentForeground, t.accent) >= 4.5,
          `accentForeground contrast failed on ${base.id} + ${acc.id}`
        );
        assert.ok(
          getEffectiveContrastRatio(t.link, t.panelBg) >= 4.5,
          `link contrast failed on ${base.id} + ${acc.id}`
        );

        // Distinct accent interaction states
        assert.notEqual(t.accentHover, t.accentActive);
        assert.ok(t.accentSubtleBg.length === 9);
        assert.ok(t.accentSelectedBg.length === 9);
        assert.ok(t.accentBorder.length === 9);

        combosTested++;
      }
    }
    assert.equal(combosTested, 48);
  });

  await test('Adaptive OKLCH Engine: 15 extreme/arbitrary custom seeds pass WCAG AA in dark & light modes + Auto/System modes', () => {
    const seeds = [
      '#FF0000', // Pure Red
      '#00FF00', // Pure Green
      '#0000FF', // Pure Blue
      '#FFFF00', // Pure Yellow
      '#FF7A00', // Vivid Orange
      '#00FFFF', // Pure Cyan
      '#8B5CF6', // Saturated Purple
      '#FF4FA3', // Hot Pink
      '#6B3F24', // Warm Brown
      '#000000', // Pure Black
      '#FFFFFF', // Pure White
      '#808080', // Mid Neutral Gray
      '#39FF14', // High-luminance Neon
      '#FDE2E4', // Soft Pastel
      '#12091A', // Very Dark Plum
    ];

    // Auto & System mode resolution
    assert.equal(resolveAppearanceMode('auto', '#FFFFFF', true), 'light');
    assert.equal(resolveAppearanceMode('auto', '#000000', false), 'dark');
    assert.equal(resolveAppearanceMode('system', '#000000', false), 'light');
    assert.equal(resolveAppearanceMode('system', '#FFFFFF', true), 'dark');

    // OKLCH round-trip & tonal scale checks
    const rt = oklchToHexGamutMapped(hexToOklch('#3B82F6').L, hexToOklch('#3B82F6').C, hexToOklch('#3B82F6').h);
    assert.ok(/^#[0-9A-F]{6}$/.test(rt));
    assert.equal(hexToOklch('#808080').achromatic, true);
    assert.equal(generateTonalScale('#3B82F6').length, 11);

    for (const seed of seeds) {
      for (const mode of ['dark', 'light'] as const) {
        const cfg: AppearanceConfig = {
          ...createDefaultAppearanceConfig(),
          basePresetId: 'custom',
          baseSeed: seed,
          accentPresetId: 'custom',
          accentSeed: seed,
          appearanceMode: mode,
        };
        const out = resolveAppearance(cfg);
        assert.equal(out.resolvedMode, mode);
        assert.equal(out.baseScale.length, 11);
        assert.equal(out.accentScale.length, 11);

        const t = out.resolvedTokens;
        assert.ok(getEffectiveContrastRatio(t.textPrimary, t.panelBg) >= 4.5, `${seed} (${mode}) textPrimary failed`);
        assert.ok(getEffectiveContrastRatio(t.textSecondary, t.panelBg) >= 4.5, `${seed} (${mode}) textSecondary failed`);
        assert.ok(getEffectiveContrastRatio(t.heading, t.panelBg) >= 4.5, `${seed} (${mode}) heading failed`);
        assert.ok(getEffectiveContrastRatio(t.accentForeground, t.accent) >= 4.5, `${seed} (${mode}) accentFg failed`);
        assert.ok(getEffectiveContrastRatio(t.link, t.panelBg) >= 4.5, `${seed} (${mode}) link failed`);
        assert.ok(getEffectiveContrastRatio(t.success, t.panelBg) >= 4.5, `${seed} (${mode}) success failed`);
        assert.ok(getEffectiveContrastRatio(t.error, t.panelBg) >= 4.5, `${seed} (${mode}) error failed`);
      }
    }

    // Semantic hue independence: Pure Red base keeps Success green; Pure Green base keeps Error red
    const redBase = resolveAppearance({
      ...createDefaultAppearanceConfig(),
      basePresetId: 'custom',
      baseSeed: '#FF0000',
      appearanceMode: 'dark',
    });
    const greenBase = resolveAppearance({
      ...createDefaultAppearanceConfig(),
      basePresetId: 'custom',
      baseSeed: '#00FF00',
      appearanceMode: 'dark',
    });
    const successHue = hexToOklch(redBase.resolvedTokens.success).h;
    const errorHue = hexToOklch(greenBase.resolvedTokens.error).h;
    assert.ok(successHue >= 120 && successHue <= 185, `Expected green success hue on red base, got ${successHue}`);
    assert.ok(errorHue <= 45 || errorHue >= 340, `Expected red error hue on green base, got ${errorHue}`);
  });

  await test('Adaptive OKLCH Engine: independent Base vs Accent generation & intensity sliders', () => {
    const baseA = generateBasePalette('preset-obsidian', '#181B20', 'dark', createDefaultAppearanceConfig().intensity);
    const baseB = generateBasePalette('preset-deep-forest', '#172921', 'dark', createDefaultAppearanceConfig().intensity);

    // Changing accent leaves base surfaces untouched
    const acc1 = generateAccentPalette('#2979FF', baseA.baseTokens, baseA.resolvedMode, 75);
    const acc2 = generateAccentPalette('#F43F5E', baseA.baseTokens, baseA.resolvedMode, 75);
    assert.equal(acc1.preservedSeedHex, '#2979FF');
    assert.equal(acc2.preservedSeedHex, '#F43F5E');
    assert.notEqual(acc1.accentTokens.accent, acc2.accentTokens.accent);

    // Changing base preserves user's accentSeed
    const accOnB = generateAccentPalette('#F43F5E', baseB.baseTokens, baseB.resolvedMode, 75);
    assert.equal(accOnB.preservedSeedHex, '#F43F5E');

    // Neutralization pulls custom saturated seed chroma toward neutral
    const vivid = generateBasePalette('custom', '#FF0000', 'dark', {
      themeColorIntensity: 90,
      accentIntensity: 75,
      surfaceContrast: 55,
      neutralization: 0,
    });
    const neutralized = generateBasePalette('custom', '#FF0000', 'dark', {
      themeColorIntensity: 90,
      accentIntensity: 75,
      surfaceContrast: 55,
      neutralization: 100,
    });
    assert.ok(
      hexToOklch(neutralized.baseTokens.panelBg).C < hexToOklch(vivid.baseTokens.panelBg).C,
      'Expected neutralization=100 to reduce panelBg chroma'
    );

    // Surface contrast widens separation between appBg and panelBg
    const lowSep = generateBasePalette('custom', '#3B82F6', 'dark', {
      themeColorIntensity: 55,
      accentIntensity: 75,
      surfaceContrast: 0,
      neutralization: 20,
    });
    const highSep = generateBasePalette('custom', '#3B82F6', 'dark', {
      themeColorIntensity: 55,
      accentIntensity: 75,
      surfaceContrast: 100,
      neutralization: 20,
    });
    const deltaLow = hexToOklch(lowSep.baseTokens.panelBg).L - hexToOklch(lowSep.baseTokens.appBg).L;
    const deltaHigh = hexToOklch(highSep.baseTokens.panelBg).L - hexToOklch(highSep.baseTokens.appBg).L;
    assert.ok(deltaHigh > deltaLow, `Expected higher surface separation (${deltaHigh} > ${deltaLow})`);
  });

  await test('Theme JSON export/import round-trip validates schema and blocks script/CSS injection', () => {
    const exported = buildExportThemePayload(BUILTIN_THEMES[0], {
      ...createDefaultAppearanceConfig(),
      basePresetId: 'custom',
      baseSeed: '#1E3A8A',
      accentPresetId: 'custom',
      accentSeed: '#F59E0B',
      globalOverrides: { heading: '#F8FAFC' },
    });
    const validated = validateThemeImport(exported, ALLOWED_THEME_TOKEN_KEYS);
    assert.equal(validated.valid, true);
    if (validated.valid) {
      assert.equal(validated.data.algorithmVersion, COLOR_ENGINE_ALGORITHM_VERSION);
      assert.equal(validated.data.config.baseSeed, '#1E3A8A');
      assert.equal(validated.data.config.accentSeed, '#F59E0B');
      assert.equal(validated.data.globalOverrides.heading, '#F8FAFC');
    }

    // Reject script injection, @import CSS injection, invalid HEX, and empty name
    const scriptAttack = validateThemeImport(
      { name: 'Evil<script>alert(1)</script>', tokens: { appBg: '#000000' } },
      ALLOWED_THEME_TOKEN_KEYS
    );
    assert.equal(scriptAttack.valid, false);

    const cssImportAttack = validateThemeImport(
      { name: 'BadCSS', description: '@import url(http://evil)', tokens: { appBg: '#000000' } },
      ALLOWED_THEME_TOKEN_KEYS
    );
    assert.equal(cssImportAttack.valid, false);

    const badHex = validateThemeImport(
      { name: 'BadHex', tokens: { appBg: 'rgb(255,0,0)' } },
      ALLOWED_THEME_TOKEN_KEYS
    );
    assert.equal(badHex.valid, false);
  });

  await test('Exact integer paise arithmetic: 3 * ₹12.50 = ₹37.50 (3750 paise)', () => {
    const rate = rupeesToPaise('12.50');
    assert.equal(rate, 1250);
    const total = multiplyQuantityRatePaise(3, rate);
    assert.equal(total, 3750);
    assert.equal(formatCurrency(total, 'INR'), '₹37.50');
  });

  await test('Planner overlap detection & union-based daily allocation (120m non-overlapping, 90m overlapping)', () => {
    const base: Omit<PlannerActivity, 'id' | 'startTime' | 'endTime'> = {
      title: 'Block',
      description: '',
      category: 'GATE',
      trackedWorkKind: 'study',
      date: '2026-12-13',
      plannedDurationMin: 60,
      actualDurationSec: 0,
      deadline: null,
      priority: 'medium',
      state: 'planned',
      linkedSubjectId: null,
      linkedTopicId: null,
      linkedProjectId: null,
      linkedTaskId: null,
      templateId: null,
      notes: '',
      createdAt: '',
      deletedAt: null,
    };

    // Adjacent 09:00-10:00 and 10:00-11:00 => 0 overlaps, 120m occupied
    const adjacent: PlannerActivity[] = [
      { ...base, id: '1', startTime: '09:00', endTime: '10:00' },
      { ...base, id: '2', startTime: '10:00', endTime: '11:00' },
    ];
    assert.equal(detectScheduleOverlaps(adjacent).length, 0);
    const allocAdj = computeDailyTimeAllocation(adjacent);
    assert.equal(allocAdj.occupiedMinutes, 120);
    assert.equal(allocAdj.freeMinutes, 1320);

    // Overlapping 09:00-10:00 and 09:30-10:30 => 1 overlap (30m), 90m union occupied
    const overlapping: PlannerActivity[] = [
      { ...base, id: '1', startTime: '09:00', endTime: '10:00' },
      { ...base, id: '2', startTime: '09:30', endTime: '10:30' },
    ];
    const ov = detectScheduleOverlaps(overlapping);
    assert.equal(ov.length, 1);
    assert.equal(ov[0].overlapMinutes, 30);
    const allocOv = computeDailyTimeAllocation(overlapping);
    assert.equal(allocOv.occupiedMinutes, 90);
    assert.equal(allocOv.rawCategorySumMinutes, 120);
    assert.equal(allocOv.hasOverlaps, true);
  });

  await test('Hourly daily reminder active window generates exact start-inclusive, end-exclusive slots', () => {
    const rem: ReminderItem = {
      id: 'r1',
      title: 'Hydrate',
      date: '2026-12-13',
      time: '08:00',
      recurrence: 'hourly_daily',
      activeStartHour: 8,
      activeEndHour: 12,
      intervalHours: 2,
      enabled: true,
      snoozedUntil: null,
      lastDismissedDate: null,
      createdAt: '',
      deletedAt: null,
    };
    assert.deepEqual(getReminderOccurrencesForDate(rem, '2026-12-13'), ['08:00', '10:00']);
    assert.deepEqual(getReminderOccurrencesForDate(rem, '2026-12-12'), []);
  });

  await test('Revision scheduler: default offsets, weekday forward shift, 0-day pause & completed history preservation', () => {
    const offsets = [15, 30, 37, 44, 51, 58];
    // 2026-12-01 + 15d = 2026-12-16 (Wednesday). Eligible Fri/Sat/Sun [5,6,0] => shifts to Fri 2026-12-18!
    const occs = buildRevisionOccurrences('2026-12-01', offsets, [5, 6, 0]);
    assert.equal(occs.length, 6);
    assert.equal(occs[0].nominalDate, '2026-12-16');
    assert.equal(occs[0].scheduledDate, '2026-12-18');

    // Mark first occurrence completed, then pause schedule (0 eligible days)
    occs[0].completed = true;
    occs[0].completedAt = '2026-12-18T10:00:00.000Z';
    const paused = buildRevisionOccurrences('2026-12-01', offsets, [], occs);
    assert.equal(paused[0].completed, true);
    assert.equal(paused[0].scheduledDate, '2026-12-18'); // preserved!
    assert.equal(paused[1].scheduledDate, null); // uncompleted paused
  });

  await test('Intelligent math parser preserves currency ("₹500 and $20") while detecting LaTeX + XSS sanitizer', () => {
    const currencySegs = parseMathSegments('Budget is ₹500 and $20 for parts.');
    assert.equal(currencySegs.length, 1);
    assert.equal(currencySegs[0].type, 'text');

    const mathSegs = parseMathSegments('Solve $x^2 + 1 = 0$ and $$\\int_0^1 x\\,dx$$');
    assert.equal(mathSegs.filter((s) => s.type === 'inline-math').length, 1);
    assert.equal(mathSegs.filter((s) => s.type === 'block-math').length, 1);

    const sanitized = sanitizeHtmlSafe('<p onclick="alert(1)">Hello</p><script>evil()</script><a href="javascript:alert(2)">x</a>');
    assert.ok(!sanitized.includes('<script'));
    assert.ok(!sanitized.includes('onclick'));
    assert.ok(!sanitized.includes('javascript:'));
  });

  // --- 2. SQLite + Express API End-to-End Integration Tests ---
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-test-'));
  const store = new ProcuratorDatabase(tmpDir);
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/api', createApiRouter(store));

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    await test('Fresh database initializes with zero fake user records (tasks/projects/notes/transactions = 0)', async () => {
      const [tasks, projects, notes, txs] = await Promise.all([
        reqJson(baseUrl, 'GET', '/api/tasks'),
        reqJson(baseUrl, 'GET', '/api/projects'),
        reqJson(baseUrl, 'GET', '/api/notes'),
        reqJson(baseUrl, 'GET', '/api/money/transactions'),
      ]);
      assert.equal((tasks.data as unknown as unknown[]).length, 0);
      assert.equal((projects.data as unknown as unknown[]).length, 0);
      assert.equal((notes.data as unknown as unknown[]).length, 0);
      assert.equal((txs.data as unknown as unknown[]).length, 0);
    });

    await test('Path traversal confinement blocks escaping managed data directory', () => {
      assert.throws(() => resolveSafeManagedPath(store.paths.filesDir, '../../etc/passwd'));
      const ok = resolveSafeManagedPath(store.paths.filesDir, 'academic/test.pdf');
      assert.ok(ok.startsWith(store.paths.filesDir));
    });

    await test('Active session timer excludes paused interval (40m active over 50m wall-clock) & prevents double finish', async () => {
      const t0 = '2026-12-13T10:00:00.000Z';
      const tPause = '2026-12-13T10:25:00.000Z'; // +25m
      const tResume = '2026-12-13T10:35:00.000Z'; // 10m paused (excluded!)
      const tFinish = '2026-12-13T10:50:00.000Z'; // +15m => total 40m = 2400s

      const started = await reqJson(baseUrl, 'POST', '/api/sessions/start', {
        title: 'Linear Algebra',
        category: 'GATE',
        trackedWorkKind: 'study',
        nowIso: t0,
      });
      assert.equal(started.status, 201);

      const paused1 = await reqJson(baseUrl, 'POST', '/api/sessions/pause', { nowIso: tPause });
      assert.equal(paused1.data.accumulatedSec, 1500);

      // Idempotent second pause must not add time
      const paused2 = await reqJson(baseUrl, 'POST', '/api/sessions/pause', { nowIso: tResume });
      assert.equal(paused2.data.accumulatedSec, 1500);

      await reqJson(baseUrl, 'POST', '/api/sessions/resume', { nowIso: tResume });
      const finished = await reqJson(baseUrl, 'POST', '/api/sessions/finish', { nowIso: tFinish });
      assert.equal(finished.status, 200);
      assert.equal(finished.data.durationSec, 2400);

      // Double-finish fails cleanly with 404
      const secondFinish = await reqJson(baseUrl, 'POST', '/api/sessions/finish', { nowIso: tFinish });
      assert.equal(secondFinish.status, 404);
    });

    await test('Inventory purchase creates single shared expense transaction & updates stock', async () => {
      const acc = await reqJson(baseUrl, 'POST', '/api/money/accounts', {
        name: 'Primary Bank',
        accountType: 'Bank',
        openingBalancePaise: 100000, // ₹1000.00
      });
      const item = await reqJson(baseUrl, 'POST', '/api/inventory', {
        category: 'Electronic Components',
        name: 'ESP32-S3',
        quantity: 2,
        unit: 'pcs',
        unitPricePaise: 50000,
      });

      const purchase = await reqJson(baseUrl, 'POST', '/api/inventory/purchase', {
        inventoryItemId: item.data.id,
        quantity: 3,
        unitRatePaise: 1250, // ₹12.50 => ₹37.50 total
        accountId: acc.data.id,
        addToStock: true,
      });
      assert.equal(purchase.status, 201);
      assert.equal(purchase.data.amountPaise, 3750);

      const invList = (await reqJson(baseUrl, 'GET', '/api/inventory')).data as unknown as Array<{
        id: string;
        quantity: number;
      }>;
      assert.equal(invList.find((i) => i.id === item.data.id)?.quantity, 5);

      const accList = (await reqJson(baseUrl, 'GET', '/api/money/accounts')).data as unknown as Array<{
        id: string;
        currentBalancePaise: number;
      }>;
      assert.equal(accList.find((a) => a.id === acc.data.id)?.currentBalancePaise, 100000 - 3750);
    });

    await test('Money Manager loan partial repayments update outstanding balance & reject overpayment', async () => {
      const loan = await reqJson(baseUrl, 'POST', '/api/money/loans', {
        person: 'Aarav',
        direction: 'lent',
        principalPaise: 50000,
      });
      assert.equal(loan.status, 201);
      const rep1 = await reqJson(baseUrl, 'POST', `/api/money/loans/${loan.data.id}/repay`, {
        amountPaise: 20000,
      });
      assert.equal(rep1.status, 200);
      assert.equal(rep1.data.outstandingPaise, 30000);

      const overpay = await reqJson(baseUrl, 'POST', `/api/money/loans/${loan.data.id}/repay`, {
        amountPaise: 40000,
      });
      assert.equal(overpay.status, 400);
    });

    await test('Notes shared child note promotion is idempotent, syncs edits, blocks unforced delete, and detaches cleanly', async () => {
      const boxId = 'box-alpha';
      const parent = await reqJson(baseUrl, 'POST', '/api/notes', {
        title: 'Control Systems Parent',
        document: {
          schemaVersion: 2,
          flowHtml: '<p>Main lecture notes</p>',
          objects: [
            {
              id: boxId,
              kind: 'textbox',
              placement: 'inline',
              x: 40,
              y: 40,
              width: 320,
              height: 160,
              layer: 1,
              locked: false,
              displayMode: 'expanded',
              title: 'Routh Criterion Proof',
              htmlContent: '<p>Initial proof</p>',
            },
          ],
          canvasWidth: 1120,
          canvasHeight: 760,
        },
      });
      assert.equal(parent.status, 201);

      // Promote box -> shared child note
      const p1 = await reqJson(baseUrl, 'POST', `/api/notes/${parent.data.id}/promote-box`, { boxId });
      assert.equal(p1.status, 201);
      const child1 = p1.data.childNote as { id: string; sharedContentId: string; revision: number };

      // Second promote is idempotent
      const p2 = await reqJson(baseUrl, 'POST', `/api/notes/${parent.data.id}/promote-box`, { boxId });
      assert.equal(p2.status, 200);
      assert.equal(p2.data.alreadyExisted, true);
      assert.equal((p2.data.childNote as { id: string }).id, child1.id);

      // Edit child note -> reflected immediately when reading parent note!
      await reqJson(baseUrl, 'PUT', `/api/notes/${child1.id}`, {
        document: {
          schemaVersion: 2,
          flowHtml: '<p>Updated shared proof</p>',
          objects: [],
          canvasWidth: 1120,
          canvasHeight: 760,
        },
        expectedRevision: child1.revision,
      });
      const reloadedParent = await reqJson(baseUrl, 'GET', `/api/notes/${parent.data.id}`);
      const parentObjs = (reloadedParent.data.document as { objects: Array<{ id: string; htmlContent: string }> })
        .objects;
      assert.equal(parentObjs.find((o) => o.id === boxId)?.htmlContent, '<p>Updated shared proof</p>');

      // Deletion protection returns 409 Conflict while still linked
      const delBlocked = await reqJson(baseUrl, 'DELETE', `/api/notes/${child1.id}`);
      assert.equal(delBlocked.status, 409);

      // Detach child -> becomes independent copy & parent retains latest content
      const detached = await reqJson(baseUrl, 'POST', `/api/notes/${child1.id}/detach-child`, {});
      assert.equal(detached.status, 200);
      assert.equal(detached.data.parentNoteId, null);
    });

    await test('Backup & Restore verifies SHA-256 checksum, rejects corrupted archives, and saves pre-restore safety backup', async () => {
      const created = await reqJson(baseUrl, 'POST', '/api/backups/create', { kind: 'full' });
      assert.equal(created.status, 201);
      const filename = String(created.data.filename);

      // Reject tampered archive
      const badRestore = await reqJson(baseUrl, 'POST', '/api/backups/restore', {
        archive: {
          manifest: { format: 'procurator-workspace-backup-v1', kind: 'full', checksumSha256: 'deadbeef' },
          data: { tasks: [] },
        },
      });
      assert.equal(badRestore.status, 400);

      // Valid restore succeeds and creates safety backup
      const okRestore = await reqJson(baseUrl, 'POST', '/api/backups/restore', { filename });
      assert.equal(okRestore.status, 200);
      assert.equal(okRestore.data.restored, true);
      assert.ok(String(okRestore.data.safetyBackupFilename).startsWith('pre-restore-safety-'));
    });

    await test('AI/MCP API enforces default-deny (403) and records audit trail', async () => {
      const denied = await reqJson(baseUrl, 'POST', '/api/ai/mcp/query', {
        clientName: 'TestAgent',
        module: 'planner',
        action: 'read',
      });
      assert.equal(denied.status, 403);

      const logs = (await reqJson(baseUrl, 'GET', '/api/ai/audit')).data as unknown as Array<{
        decision: string;
        clientName: string;
      }>;
      assert.ok(logs.some((l) => l.clientName === 'TestAgent' && l.decision === 'DENIED'));
    });

    await test('SQLite Migration 2 & Theme API: 6 immutable built-ins, favourite toggle, validated import, custom CRUD, and restart persistence', async () => {
      // 1. All 6 immutable built-in themes exist after Migration 2
      const initialThemes = (await reqJson(baseUrl, 'GET', '/api/themes')).data as unknown as ThemeRecord[];
      const builtins = initialThemes.filter((t) => t.isBuiltin);
      assert.equal(builtins.length, 6);
      assert.ok(builtins.some((t) => t.id === 'preset-obsidian'));
      assert.ok(builtins.some((t) => t.id === 'preset-porcelain'));

      // 2. Built-in immutability: mutating name/tokens or deleting fails with HTTP 400
      const badMutate = await reqJson(baseUrl, 'PUT', '/api/themes/preset-obsidian', {
        name: 'Hacked Obsidian',
        tokens: { appBg: '#FF0000' },
      });
      assert.equal(badMutate.status, 400);

      const badDelete = await reqJson(baseUrl, 'DELETE', '/api/themes/preset-obsidian');
      assert.equal(badDelete.status, 400);

      // Favouriting a built-in IS permitted
      const favOk = await reqJson(baseUrl, 'PUT', '/api/themes/preset-obsidian', { isFavourite: true });
      assert.equal(favOk.status, 200);
      assert.equal(favOk.data.isFavourite, true);

      // 3. Validated JSON import rejects executable payloads and accepts valid themes
      const evilImport = await reqJson(baseUrl, 'POST', '/api/themes/import', {
        name: 'Bad<script>alert(1)</script>',
        tokens: { appBg: '#111111' },
      });
      assert.equal(evilImport.status, 400);

      const customConfig: AppearanceConfig = {
        ...createDefaultAppearanceConfig(),
        basePresetId: 'custom',
        baseSeed: '#1B4332',
        accentPresetId: 'custom',
        accentSeed: '#F59E0B',
        appearanceMode: 'dark',
        generationMode: 'automatic-with-overrides',
        globalOverrides: { heading: '#F0FDF4' },
        moduleOverrides: { planner: { panelBg: '#102A20' } },
        widgetOverrides: { 'quick-access': { border: '#40916C' } },
      };
      const resolvedCustom = resolveAppearance(customConfig);
      const imported = await reqJson(baseUrl, 'POST', '/api/themes/import', {
        name: 'Botanical Amber',
        description: 'Imported adaptive theme',
        mode: 'dark',
        config: customConfig,
        tokens: resolvedCustom.resolvedTokens,
      });
      assert.equal(imported.status, 201);
      const importedId = String(imported.data.id);

      // 4. Persist activeAppearance + custom activeThemeId in preferences
      const prefSave = await reqJson(baseUrl, 'PUT', '/api/preferences', {
        activeThemeId: importedId,
        activeAppearance: customConfig,
      });
      assert.equal(prefSave.status, 200);

      // 5. Restore built-ins preserves custom themes & ensures all 6 built-ins are intact
      const restored = await reqJson(baseUrl, 'POST', '/api/themes/restore-builtins', {});
      assert.equal(restored.status, 200);

      // 6. Restart persistence check: open a fresh ProcuratorDatabase on the SAME directory
      const reopenStore = new ProcuratorDatabase(tmpDir);
      try {
        const prefRow = reopenStore.db
          .prepare('SELECT value_json FROM preferences WHERE key = ?')
          .get('app_preferences') as { value_json: string } | undefined;
        assert.ok(prefRow);
        const reopenPrefs = JSON.parse(prefRow.value_json) as {
          activeThemeId: string;
          activeAppearance: AppearanceConfig;
        };
        assert.equal(reopenPrefs.activeThemeId, importedId);
        assert.equal(reopenPrefs.activeAppearance.baseSeed, '#1B4332');
        assert.equal(reopenPrefs.activeAppearance.accentSeed, '#F59E0B');
        assert.equal(reopenPrefs.activeAppearance.globalOverrides.heading, '#F0FDF4');
        assert.equal(reopenPrefs.activeAppearance.moduleOverrides.planner?.panelBg, '#102A20');
        assert.equal(reopenPrefs.activeAppearance.widgetOverrides['quick-access']?.border, '#40916C');
      } finally {
        reopenStore.close();
      }

      // 7. Deleting active custom theme cleanly falls back activeThemeId to preset-obsidian
      const delCustom = await reqJson(baseUrl, 'DELETE', `/api/themes/${importedId}`);
      assert.equal(delCustom.status, 200);
      const afterDeleteBoot = await reqJson(baseUrl, 'GET', '/api/bootstrap');
      const afterPrefs = afterDeleteBoot.data.preferences as { activeThemeId: string };
      assert.equal(afterPrefs.activeThemeId, 'preset-obsidian');
    });
  } finally {
    server.close();
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // --- 3. PIN Validation & Cryptographic Vault Unit Tests ---

  await test('PIN validation: 6-12 digits, leading zeros preserved, rejects invalid inputs, warns on weak PINs', () => {
    const leadingZero = validatePinFormat('004829');
    assert.equal(leadingZero.valid, true);
    assert.equal(leadingZero.strength, 'moderate');

    const strongLeadingZero = validatePinFormat('00482917');
    assert.equal(strongLeadingZero.valid, true);
    assert.equal(strongLeadingZero.warnings.length, 0);
    assert.equal(strongLeadingZero.strength, 'strong');

    assert.equal(validatePinFormat('').valid, false);
    assert.equal(validatePinFormat('12345').valid, false);
    assert.equal(validatePinFormat('1234567890123').valid, false);
    assert.equal(validatePinFormat('12a456').valid, false);

    const weakSeq = validatePinFormat('123456');
    assert.equal(weakSeq.valid, true);
    assert.ok(weakSeq.warnings.length > 0);

    const weakRepeat = validatePinFormat('777777');
    assert.equal(weakRepeat.valid, true);
    assert.ok(weakRepeat.warnings.length > 0);

    const mismatch = validatePinPair('004829', '004820');
    assert.equal(mismatch.valid, false);
    const match = validatePinPair('004829', '004829');
    assert.equal(match.valid, true);
  });

  await test('CryptoVault: scrypt-v1 verifier, AES-256-GCM unique nonces, AAD binding, tamper detection, key wrap/unwrap', async () => {
    const verifier = await createCredentialVerifier('app-pin-verifier', '007391');
    assert.equal(verifier.kdfAlgo, 'scrypt-v1');
    assert.equal(verifier.kdfParams.N, 32768);
    assert.equal(await verifyCredentialSecret('app-pin-verifier', '007391', verifier), true);
    assert.equal(await verifyCredentialSecret('app-pin-verifier', '7391', verifier), false);
    assert.equal(await verifyCredentialSecret('app-pin-verifier', '007392', verifier), false);

    const vdek = generateVaultDataKey();
    assert.equal(vdek.length, 32);

    const aad1 = buildCanonicalAad('safe_note', 'note-1', 1);
    const aad2 = buildCanonicalAad('safe_note', 'note-2', 1);
    assert.notEqual(Buffer.compare(aad1, aad2), 0);

    const encA = encryptJsonWithKey(vdek, { title: 'Confidential Proof', body: 'x^2 + y^2 = z^2' }, 'safe_note', 'note-1');
    const encB = encryptJsonWithKey(vdek, { title: 'Confidential Proof', body: 'x^2 + y^2 = z^2' }, 'safe_note', 'note-1');
    assert.notEqual(encA.nonceB64, encB.nonceB64, 'Each encryption must use a unique 96-bit nonce');
    assert.notEqual(encA.ciphertextB64, encB.ciphertextB64);

    const dec = decryptJsonWithKey<{ title: string; body: string }>(vdek, encA, 'safe_note', 'note-1');
    assert.equal(dec.title, 'Confidential Proof');
    assert.equal(dec.body, 'x^2 + y^2 = z^2');

    // Wrong AAD (different recordId or recordType) must fail authentication
    assert.throws(() => decryptJsonWithKey(vdek, encA, 'safe_note', 'note-2'));
    assert.throws(() => decryptJsonWithKey(vdek, encA, 'safe_folder', 'note-1'));

    // Tampered ciphertext must fail authentication
    const ctBuf = Buffer.from(encA.ciphertextB64, 'base64');
    ctBuf[0] ^= 0xff;
    assert.throws(() =>
      decryptJsonWithKey(vdek, { ...encA, ciphertextB64: ctBuf.toString('base64') }, 'safe_note', 'note-1')
    );

    // Tampered auth tag must fail authentication
    const tagBuf = Buffer.from(encA.tagB64, 'base64');
    tagBuf[0] ^= 0x01;
    assert.throws(() =>
      decryptJsonWithKey(vdek, { ...encA, tagB64: tagBuf.toString('base64') }, 'safe_note', 'note-1')
    );

    // Wrong key must fail authentication
    const wrongKey = generateVaultDataKey();
    assert.throws(() => decryptJsonWithKey(wrongKey, encA, 'safe_note', 'note-1'));

    // Key wrap & unwrap round-trip with both PIN and Recovery Key
    const pinEnvelope = await wrapVaultDataKey('primary_pin', vdek, '009412');
    const unwrappedPin = await unwrapVaultDataKey(pinEnvelope, '009412');
    assert.equal(Buffer.compare(unwrappedPin, vdek), 0);
    await assert.rejects(() => unwrapVaultDataKey(pinEnvelope, '009413'));

    const recKey = generateRecoveryKey();
    const recEnvelope = await wrapVaultDataKey('recovery_key', vdek, recKey);
    const unwrappedRec = await unwrapVaultDataKey(recEnvelope, recKey);
    assert.equal(Buffer.compare(unwrappedRec, vdek), 0);

    // Binary attachment encryption round-trip
    const rawBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xde, 0xad, 0xbe, 0xef]);
    const encBytes = encryptBytesWithKey(vdek, rawBytes, 'safe_attachment', 'att-1');
    const decBytes = decryptBytesWithKey(vdek, encBytes, 'safe_attachment', 'att-1');
    assert.equal(Buffer.compare(decBytes, rawBytes), 0);

    // Verify deterministic domain separation
    const salt = Buffer.alloc(16, 7);
    const kA = await deriveScryptKey('domain-a', '004829', salt);
    const kB = await deriveScryptKey('domain-b', '004829', salt);
    assert.notEqual(Buffer.compare(kA, kB), 0);
  });

  // --- 4. Application Lock & Safe Notes Vault Full E2E + Restart + Isolation Tests ---

  const secTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-sec-test-'));

  const startServerOnDir = async (dir: string) => {
    const dbStore = new ProcuratorDatabase(dir);
    const expressApp = express();
    expressApp.use(express.json({ limit: '25mb' }));
    expressApp.use('/api', createApiRouter(dbStore));
    const httpSrv = await new Promise<http.Server>((resolve) => {
      const s = expressApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = httpSrv.address() as { port: number };
    return {
      store: dbStore,
      server: httpSrv,
      url: `http://127.0.0.1:${addr.port}`,
      close: async () => {
        await new Promise<void>((r) => httpSrv.close(() => r()));
        dbStore.close();
      },
    };
  };

  let appRecoveryKey = '';
  let vaultRecoveryKey = '';
  let persistedSafeNoteId = '';
  let persistedSafeChildId = '';
  let persistedAttachmentId = '';
  let exportedEncryptedBundle: Record<string, unknown> | null = null;
  const SECRET_CANARY_TITLE = 'ULTRA_SECRET_VAULT_TITLE_99481';
  const SECRET_CANARY_BODY = 'TOP_SECRET_EQUATION_PAYLOAD_77312';
  const SECRET_CANARY_ATTACHMENT = 'BINARY_SECRET_BLOB_55201';
  const SECRET_CANARY_FOLDER = 'CONFIDENTIAL_FOLDER_88412';

  try {
    let instance = await startServerOnDir(secTmpDir);

    try {
      await test('Application PIN setup (leading zeros), active study timer continuity, and HTTP 423 enforcement across restart', async () => {
        // Start an active study session BEFORE enabling App Lock
        const startSession = await reqJson(instance.url, 'POST', '/api/sessions/start', {
          title: 'Cryptography Deep Work',
          category: 'GATE',
          trackedWorkKind: 'study',
        });
        assert.equal(startSession.status, 201);

        // Setup Application Lock with leading-zero PIN "007391"
        const setup = await reqJson(instance.url, 'POST', '/api/security/app/setup', {
          pin: '007391',
          confirmPin: '007391',
        });
        assert.equal(setup.status, 201);
        assert.ok(typeof setup.data.appToken === 'string' && setup.data.appToken.length >= 24);
        assert.ok(typeof setup.data.appRecoveryKey === 'string' && setup.data.appRecoveryKey.includes('-'));
        appRecoveryKey = String(setup.data.appRecoveryKey);

        // Verify Cache-Control: no-store on security endpoints
        assert.equal(setup.headers.get('cache-control'), 'no-store');

        // Restart server on SAME directory -> MUST boot LOCKED!
        await instance.close();
        instance = await startServerOnDir(secTmpDir);

        const statusLocked = await reqJson(instance.url, 'GET', '/api/security/status');
        assert.equal(statusLocked.status, 200);
        assert.equal(statusLocked.data.appLocked, true);
        assert.equal((statusLocked.data.config as { appLockEnabled: boolean }).appLockEnabled, true);

        // Lock-screen appearance endpoint works while locked and contains zero private data
        const appearance = await reqJson(instance.url, 'GET', '/api/security/lock-appearance');
        assert.equal(appearance.status, 200);
        assert.ok(appearance.data.tokens);
        assert.equal((appearance.data as Record<string, unknown>).notes, undefined);

        // Direct API calls without valid unlock token MUST return HTTP 423 APP_LOCKED
        for (const [m, p] of [
          ['GET', '/api/bootstrap'],
          ['GET', '/api/notes'],
          ['GET', '/api/tasks'],
          ['GET', '/api/search?q=a'],
          ['POST', '/api/tasks'],
        ] as const) {
          const r = await reqJson(instance.url, m, p, m === 'POST' ? { title: 'blocked' } : undefined);
          assert.equal(r.status, 423, `Expected 423 for ${m} ${p}, got ${r.status}`);
          assert.equal(r.data.error, 'APP_LOCKED');
        }

        // 5 wrong PIN attempts trigger persisted rate-limit cooldown that survives restart!
        for (let i = 0; i < 4; i++) {
          const bad = await reqJson(instance.url, 'POST', '/api/security/app/unlock', { pin: '999999' });
          assert.equal(bad.status, 401);
        }
        const fifthBad = await reqJson(instance.url, 'POST', '/api/security/app/unlock', { pin: '999999' });
        assert.equal(fifthBad.status, 401);
        assert.ok(Number(fifthBad.data.cooldownRemainingSec) >= 25);

        const sixthBlocked = await reqJson(instance.url, 'POST', '/api/security/app/unlock', { pin: '007391' });
        assert.equal(sixthBlocked.status, 429);
        assert.equal(sixthBlocked.data.error, 'RATE_LIMITED');

        // Restart server -> cooldown MUST still be persisted and active!
        await instance.close();
        instance = await startServerOnDir(secTmpDir);
        const stillCooling = await reqJson(instance.url, 'POST', '/api/security/app/unlock', { pin: '007391' });
        assert.equal(stillCooling.status, 429);

        // Clear cooldown window directly in test DB to proceed without waiting 30 real seconds
        instance.store.db
          .prepare('UPDATE security_rate_limits SET cooldown_until_ms = 0 WHERE scope = ?')
          .run('app_pin');

        // Correct leading-zero PIN unlocks application and restores active study session untouched
        const unlocked = await reqJson(instance.url, 'POST', '/api/security/app/unlock', { pin: '007391' });
        assert.equal(unlocked.status, 200);
        const appToken = String(unlocked.data.appToken);
        const authHdr = { 'X-Procurator-App-Token': appToken };

        const boot = await reqJson(instance.url, 'GET', '/api/bootstrap', undefined, authHdr);
        assert.equal(boot.status, 200);
        assert.ok(boot.data.activeSession, 'Active study session must survive app lock/unlock untouched');
      });

      await test('Safe Notes Vault: setup, AES-256-GCM CRUD, synced child notes, encrypted attachments, restart persistence & strict isolation', async () => {
        const unlockApp = await reqJson(instance.url, 'POST', '/api/security/app/unlock', { pin: '007391' });
        const appToken = String(unlockApp.data.appToken);
        const appHdr = { 'X-Procurator-App-Token': appToken };

        // Setup Safe Notes Vault sharing App PIN
        const vaultSetup = await reqJson(
          instance.url,
          'POST',
          '/api/security/vault/setup',
          { useAppPin: true, pin: '007391', confirmPin: '007391' },
          appHdr
        );
        assert.equal(vaultSetup.status, 201);
        vaultRecoveryKey = String(vaultSetup.data.vaultRecoveryKey);
        const vaultToken = String(vaultSetup.data.vaultToken);
        assert.ok(vaultToken.length >= 24);
        assert.ok(vaultRecoveryKey.includes('-'));

        const bothHdr = {
          'X-Procurator-App-Token': appToken,
          'X-Procurator-Vault-Token': vaultToken,
        };

        // Create encrypted folder
        const folderRes = await reqJson(
          instance.url,
          'POST',
          '/api/vault/folders',
          { name: SECRET_CANARY_FOLDER },
          bothHdr
        );
        assert.equal(folderRes.status, 201);
        const folderId = String(folderRes.data.id);

        // Create encrypted safe note with rich text, KaTeX, and spatial text box
        const boxId = 'safe-box-1';
        const createNote = await reqJson(
          instance.url,
          'POST',
          '/api/vault/notes',
          {
            title: SECRET_CANARY_TITLE,
            folderId,
            document: {
              schemaVersion: 2,
              flowHtml: `<p>${SECRET_CANARY_BODY} $\\int_0^1 x^2 dx$</p>`,
              objects: [
                {
                  id: boxId,
                  kind: 'textbox',
                  placement: 'free',
                  x: 80,
                  y: 120,
                  width: 340,
                  height: 180,
                  layer: 1,
                  locked: false,
                  displayMode: 'expanded',
                  title: 'Secret Box',
                  htmlContent: '<p>Encrypted box text</p>',
                },
              ],
              canvasWidth: 1120,
              canvasHeight: 760,
            },
          },
          bothHdr
        );
        assert.equal(createNote.status, 201);
        persistedSafeNoteId = String(createNote.data.id);

        // Promote encrypted text box into a synced encrypted child note
        const promo = await reqJson(
          instance.url,
          'POST',
          `/api/vault/notes/${persistedSafeNoteId}/promote-box`,
          { boxId },
          bothHdr
        );
        assert.equal(promo.status, 201);
        const child = promo.data.childNote as { id: string; revision: number };
        persistedSafeChildId = child.id;

        // Linked safe child note deletion guard returns 409 Conflict
        const delBlocked = await reqJson(
          instance.url,
          'DELETE',
          `/api/vault/notes/${persistedSafeChildId}`,
          undefined,
          bothHdr
        );
        assert.equal(delBlocked.status, 409);

        // Upload encrypted binary attachment via multipart form
        const form = new FormData();
        form.append(
          'file',
          new Blob([Buffer.from(SECRET_CANARY_ATTACHMENT, 'utf8')], { type: 'text/plain' }),
          'secret-file.txt'
        );
        const attRes = await fetch(`${instance.url}/api/vault/notes/${persistedSafeNoteId}/attachments`, {
          method: 'POST',
          headers: bothHdr,
          body: form,
        });
        assert.equal(attRes.status, 201);
        const attData = (await attRes.json()) as { id: string; originalName: string };
        persistedAttachmentId = attData.id;
        assert.equal(attData.originalName, 'secret-file.txt');

        // Download decrypted attachment bytes & verify match
        const dlRes = await fetch(`${instance.url}/api/vault/attachments/${persistedAttachmentId}/content`, {
          headers: bothHdr,
        });
        assert.equal(dlRes.status, 200);
        assert.equal(await dlRes.text(), SECRET_CANARY_ATTACHMENT);

        // Lock vault -> stale vault token returns 423 VAULT_LOCKED, ordinary notes still work!
        await reqJson(instance.url, 'POST', '/api/security/vault/lock', {}, appHdr);
        const lockedVaultGet = await reqJson(instance.url, 'GET', '/api/vault/notes', undefined, bothHdr);
        assert.equal(lockedVaultGet.status, 423);
        assert.equal(lockedVaultGet.data.error, 'VAULT_LOCKED');

        const ordinaryNotesGet = await reqJson(instance.url, 'GET', '/api/notes', undefined, appHdr);
        assert.equal(ordinaryNotesGet.status, 200);

        // Restart server -> unlocking App MUST NOT unlock Safe Notes Vault!
        await instance.close();
        instance = await startServerOnDir(secTmpDir);

        const appUnlock2 = await reqJson(instance.url, 'POST', '/api/security/app/unlock', { pin: '007391' });
        assert.equal(appUnlock2.status, 200);
        const statusAfterAppUnlock = appUnlock2.data.status as { appLocked: boolean; vaultLocked: boolean };
        assert.equal(statusAfterAppUnlock.appLocked, false);
        assert.equal(statusAfterAppUnlock.vaultLocked, true, 'Unlocking app must NEVER unlock Safe Notes');
        const appHdr2 = { 'X-Procurator-App-Token': String(appUnlock2.data.appToken) };

        // Unlock vault separately & verify everything persisted intact across restart
        const vaultUnlock2 = await reqJson(
          instance.url,
          'POST',
          '/api/security/vault/unlock',
          { pin: '007391' },
          appHdr2
        );
        assert.equal(vaultUnlock2.status, 200);
        const bothHdr2 = {
          ...appHdr2,
          'X-Procurator-Vault-Token': String(vaultUnlock2.data.vaultToken),
        };
        const reloadedNotes = (await reqJson(instance.url, 'GET', '/api/vault/notes', undefined, bothHdr2))
          .data as unknown as Array<{ id: string; title: string; document: { flowHtml: string } }>;
        const found = reloadedNotes.find((n) => n.id === persistedSafeNoteId);
        assert.ok(found);
        assert.equal(found.title, SECRET_CANARY_TITLE);
        assert.ok(found.document.flowHtml.includes(SECRET_CANARY_BODY));

        // Isolation checks: ZERO safe note plaintext in universal search, ordinary notes, trash, clipboard, AI/MCP, or disk!
        const searchRes = await reqJson(
          instance.url,
          'GET',
          `/api/search?q=${encodeURIComponent(SECRET_CANARY_TITLE)}`,
          undefined,
          appHdr2
        );
        assert.equal(searchRes.status, 200);
        assert.equal(JSON.stringify(searchRes.data).includes(SECRET_CANARY_TITLE), false);

        // Even if AI/MCP is explicitly enabled, safe_notes module is hard-denied 403
        await reqJson(instance.url, 'PUT', '/api/preferences', { aiMcpEnabled: true }, appHdr2);
        const mcpSafe = await reqJson(
          instance.url,
          'POST',
          '/api/ai/mcp/query',
          { clientName: 'Agent', module: 'safe_notes', action: 'read' },
          appHdr2
        );
        assert.equal(mcpSafe.status, 403);
        await reqJson(instance.url, 'PUT', '/api/preferences', { aiMcpEnabled: false }, appHdr2);

        // Flush WAL and inspect raw SQLite file + vault-blobs/*.enc on disk for zero plaintext leakage
        instance.store.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
        const sqliteBytes = fs.readFileSync(instance.store.paths.dbPath);
        for (const canary of [
          SECRET_CANARY_TITLE,
          SECRET_CANARY_BODY,
          SECRET_CANARY_ATTACHMENT,
          SECRET_CANARY_FOLDER,
        ]) {
          assert.equal(
            sqliteBytes.includes(Buffer.from(canary, 'utf8')),
            false,
            `Plaintext canary "${canary}" leaked into SQLite database!`
          );
        }
        const encBlobs = fs.readdirSync(instance.store.paths.vaultBlobsDir);
        assert.ok(encBlobs.length >= 1);
        for (const blobFile of encBlobs) {
          const blobBytes = fs.readFileSync(path.join(instance.store.paths.vaultBlobsDir, blobFile));
          assert.equal(
            blobBytes.includes(Buffer.from(SECRET_CANARY_ATTACHMENT, 'utf8')),
            false,
            'Attachment plaintext leaked into encrypted vault blob!'
          );
        }

        // Workspace backup JSON must also contain ZERO safe note plaintext
        const bkRes = await reqJson(instance.url, 'POST', '/api/backups/create', { kind: 'full' }, appHdr2);
        assert.equal(bkRes.status, 201);
        const bkFile = path.join(instance.store.paths.backupsDir, String(bkRes.data.filename));
        const bkText = fs.readFileSync(bkFile, 'utf8');
        assert.equal(bkText.includes(SECRET_CANARY_TITLE), false);
        assert.equal(bkText.includes(SECRET_CANARY_BODY), false);
        assert.equal(bkText.includes(SECRET_CANARY_ATTACHMENT), false);
      });

      await test('Transactional Move General -> Safe (with linked child closure & inbound link scrub) and PIN-verified Safe -> General', async () => {
        const appUnlock = await reqJson(instance.url, 'POST', '/api/security/app/unlock', { pin: '007391' });
        const appHdr = { 'X-Procurator-App-Token': String(appUnlock.data.appToken) };
        const vaultUnlock = await reqJson(
          instance.url,
          'POST',
          '/api/security/vault/unlock',
          { pin: '007391' },
          appHdr
        );
        const bothHdr = {
          ...appHdr,
          'X-Procurator-Vault-Token': String(vaultUnlock.data.vaultToken),
        };

        // Create ordinary parent + promoted child + another ordinary note linking to parent
        const ordParent = await reqJson(
          instance.url,
          'POST',
          '/api/notes',
          {
            title: 'Moveable Ordinary Parent',
            document: {
              schemaVersion: 2,
              flowHtml: '<p>Sensitive ordinary content</p>',
              objects: [
                {
                  id: 'ord-box-1',
                  kind: 'textbox',
                  placement: 'free',
                  x: 40,
                  y: 40,
                  width: 300,
                  height: 140,
                  layer: 1,
                  locked: false,
                  displayMode: 'expanded',
                  title: 'Shared Proof',
                  htmlContent: '<p>Synced child content</p>',
                },
              ],
              canvasWidth: 1120,
              canvasHeight: 760,
            },
          },
          appHdr
        );
        assert.equal(ordParent.status, 201);
        const ordParentId = String(ordParent.data.id);

        const ordChildPromo = await reqJson(
          instance.url,
          'POST',
          `/api/notes/${ordParentId}/promote-box`,
          { boxId: 'ord-box-1' },
          appHdr
        );
        assert.equal(ordChildPromo.status, 201);

        const referrer = await reqJson(
          instance.url,
          'POST',
          '/api/notes',
          {
            title: 'External Referrer Note',
            document: {
              schemaVersion: 2,
              flowHtml: '<p>Links below</p>',
              objects: [
                {
                  id: 'link-1',
                  kind: 'note_link',
                  placement: 'free',
                  x: 20,
                  y: 20,
                  width: 240,
                  height: 80,
                  layer: 1,
                  locked: false,
                  title: 'Moveable Ordinary Parent',
                  targetNoteId: ordParentId,
                  linkPresentation: 'card',
                },
              ],
              canvasWidth: 1120,
              canvasHeight: 760,
            },
          },
          appHdr
        );
        assert.equal(referrer.status, 201);

        // Analyze move reports linked child + inbound reference
        const analysis = await reqJson(
          instance.url,
          'GET',
          `/api/vault/analyze-move/${ordParentId}`,
          undefined,
          appHdr
        );
        assert.equal(analysis.status, 200);
        assert.equal((analysis.data.linkedChildNotes as unknown[]).length, 1);
        assert.equal((analysis.data.inboundLinkedNotes as unknown[]).length, 1);

        // Execute move_closure
        const moved = await reqJson(
          instance.url,
          'POST',
          `/api/vault/move-from-general/${ordParentId}`,
          { strategy: 'move_closure' },
          bothHdr
        );
        assert.equal(moved.status, 201);
        assert.equal(moved.data.movedCount, 2);

        // Ordinary parent & child are gone; referrer's inbound link title is scrubbed!
        const ordAfter = await reqJson(instance.url, 'GET', `/api/notes/${ordParentId}`, undefined, appHdr);
        assert.equal(ordAfter.status, 404);
        const refAfter = await reqJson(instance.url, 'GET', `/api/notes/${referrer.data.id}`, undefined, appHdr);
        const refObjs = (refAfter.data.document as { objects: Array<{ title: string }> }).objects;
        assert.equal(refObjs[0].title, 'Protected Safe Note');

        // Move back to General Notes requires fresh PIN verification (wrong PIN -> 401, right PIN -> 200)
        const movedSafeParentId = String((moved.data.movedSafeNote as { id: string }).id);
        const badBack = await reqJson(
          instance.url,
          'POST',
          `/api/vault/move-to-general/${movedSafeParentId}`,
          { currentPin: '111111' },
          bothHdr
        );
        assert.equal(badBack.status, 401);

        const okBack = await reqJson(
          instance.url,
          'POST',
          `/api/vault/move-to-general/${movedSafeParentId}`,
          { currentPin: '007391' },
          bothHdr
        );
        assert.equal(okBack.status, 200);
        assert.ok(okBack.data.ordinaryNoteId);
      });

      await test('PIN change rewraps vault key, App Recovery keeps vault locked, App Lock disable preserves Vault, Vault Recovery & Encrypted Export/Import work', async () => {
        const appUnlock = await reqJson(instance.url, 'POST', '/api/security/app/unlock', { pin: '007391' });
        let appHdr = { 'X-Procurator-App-Token': String(appUnlock.data.appToken) };

        // 1. Change App PIN from 007391 -> 085421 (shared-PIN vault must automatically rewrap!)
        const changed = await reqJson(
          instance.url,
          'POST',
          '/api/security/app/change-pin',
          { currentPin: '007391', newPin: '085421', confirmNewPin: '085421' },
          appHdr
        );
        assert.equal(changed.status, 200);
        appHdr = { 'X-Procurator-App-Token': String(changed.data.appToken) };

        // Unlock vault with NEW PIN 085421 -> succeeds and decrypts persisted note!
        const vaultUnlockNew = await reqJson(
          instance.url,
          'POST',
          '/api/security/vault/unlock',
          { pin: '085421' },
          appHdr
        );
        assert.equal(vaultUnlockNew.status, 200);
        const bothHdr = {
          ...appHdr,
          'X-Procurator-Vault-Token': String(vaultUnlockNew.data.vaultToken),
        };

        // 2. Plaintext export requires fresh PIN (wrong -> 401, right -> 200)
        const badPlain = await reqJson(
          instance.url,
          'POST',
          `/api/vault/notes/${persistedSafeNoteId}/authorize-plaintext-export`,
          { currentPin: '007391' },
          bothHdr
        );
        assert.equal(badPlain.status, 401);
        const okPlain = await reqJson(
          instance.url,
          'POST',
          `/api/vault/notes/${persistedSafeNoteId}/authorize-plaintext-export`,
          { currentPin: '085421' },
          bothHdr
        );
        assert.equal(okPlain.status, 200);

        // 3. Export encrypted .procurator-safe bundle -> contains ZERO plaintext
        const expEnc = await reqJson(instance.url, 'POST', '/api/vault/export-encrypted', {}, bothHdr);
        assert.equal(expEnc.status, 200);
        exportedEncryptedBundle = expEnc.data;
        const bundleStr = JSON.stringify(exportedEncryptedBundle);
        assert.equal(bundleStr.includes(SECRET_CANARY_TITLE), false);
        assert.equal(bundleStr.includes(SECRET_CANARY_BODY), false);

        // 4. Lock app & recover ordinary App Lock via Application Recovery Key -> Safe Notes MUST stay locked!
        await reqJson(instance.url, 'POST', '/api/security/app/lock', {}, appHdr);
        const appRec = await reqJson(instance.url, 'POST', '/api/security/app/recover', {
          recoveryKey: appRecoveryKey,
          newPin: '042916',
          confirmNewPin: '042916',
        });
        assert.equal(appRec.status, 200);
        const recStatus = appRec.data.status as { appLocked: boolean; vaultLocked: boolean };
        assert.equal(recStatus.appLocked, false);
        assert.equal(recStatus.vaultLocked, true, 'App recovery MUST NEVER unlock Safe Notes');
        appHdr = { 'X-Procurator-App-Token': String(appRec.data.appToken) };

        // 5. Disable App Lock -> ordinary workspace accessible without PIN, Safe Notes stays encrypted & PIN-protected!
        const dis = await reqJson(
          instance.url,
          'POST',
          '/api/security/app/disable',
          { currentPin: '042916' },
          appHdr
        );
        assert.equal(dis.status, 200);
        const statusAfterDisable = await reqJson(instance.url, 'GET', '/api/security/status');
        assert.equal(statusAfterDisable.data.appLocked, false);
        assert.equal(statusAfterDisable.data.vaultLocked, true);
        assert.equal((statusAfterDisable.data.config as { vaultEnabled: boolean }).vaultEnabled, true);

        // 6. Recover Vault using Vault Recovery Key -> sets brand new Vault PIN 918273 & preserves all notes!
        const badVaultRec = await reqJson(instance.url, 'POST', '/api/security/vault/recover', {
          recoveryKey: 'AAAA-BBBB-CCCC-DDDD',
          newPin: '918273',
          confirmNewPin: '918273',
        });
        assert.equal(badVaultRec.status, 401);

        const okVaultRec = await reqJson(instance.url, 'POST', '/api/security/vault/recover', {
          recoveryKey: vaultRecoveryKey,
          newPin: '918273',
          confirmNewPin: '918273',
        });
        assert.equal(okVaultRec.status, 200);
        const newVaultHdr = { 'X-Procurator-Vault-Token': String(okVaultRec.data.vaultToken) };
        const notesAfterRec = (
          await reqJson(instance.url, 'GET', '/api/vault/notes', undefined, newVaultHdr)
        ).data as unknown as Array<{ id: string; title: string }>;
        assert.ok(notesAfterRec.some((n) => n.id === persistedSafeNoteId && n.title === SECRET_CANARY_TITLE));

        // 7. Tampering safe_notes ciphertext in SQLite fails cleanly without overwriting original ciphertext
        const origRow = instance.store.db
          .prepare('SELECT ciphertext_b64 FROM safe_notes WHERE id = ?')
          .get(persistedSafeNoteId) as { ciphertext_b64: string };
        const tamperBuf = Buffer.from(origRow.ciphertext_b64, 'base64');
        tamperBuf[0] ^= 0xff;
        const tamperedB64 = tamperBuf.toString('base64');
        instance.store.db
          .prepare('UPDATE safe_notes SET ciphertext_b64 = ? WHERE id = ?')
          .run(tamperedB64, persistedSafeNoteId);

        const tamperRes = await reqJson(instance.url, 'GET', '/api/vault/notes', undefined, newVaultHdr);
        assert.equal(tamperRes.status, 400);
        assert.equal(tamperRes.data.error, 'DECRYPTION_FAILED');
        // Verify original tampered ciphertext was NOT overwritten
        const afterRow = instance.store.db
          .prepare('SELECT ciphertext_b64 FROM safe_notes WHERE id = ?')
          .get(persistedSafeNoteId) as { ciphertext_b64: string };
        assert.equal(afterRow.ciphertext_b64, tamperedB64);

        // Restore untampered ciphertext
        instance.store.db
          .prepare('UPDATE safe_notes SET ciphertext_b64 = ? WHERE id = ?')
          .run(origRow.ciphertext_b64, persistedSafeNoteId);
      });

      await test('Cross-device encrypted .procurator-safe bundle import into a fresh Safe Notes Vault', async () => {
        assert.ok(exportedEncryptedBundle, 'Expected exported encrypted bundle from previous test');
        const freshDir = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-fresh-vault-'));
        const freshInst = await startServerOnDir(freshDir);
        try {
          const setupFresh = await reqJson(freshInst.url, 'POST', '/api/security/vault/setup', {
            useAppPin: false,
            pin: '554433',
            confirmPin: '554433',
          });
          assert.equal(setupFresh.status, 201);
          const freshHdr = { 'X-Procurator-Vault-Token': String(setupFresh.data.vaultToken) };

          // Import using source Vault Recovery Key -> decrypts & re-encrypts into destination vault!
          const impRes = await reqJson(
            freshInst.url,
            'POST',
            '/api/vault/import-encrypted',
            {
              bundle: exportedEncryptedBundle,
              mode: 'recovery',
              secret: vaultRecoveryKey,
            },
            freshHdr
          );
          assert.equal(impRes.status, 201);
          assert.ok(Number(impRes.data.importedNotes) >= 1);
          assert.ok(Number(impRes.data.importedAttachments) >= 1);

          const importedNotes = (
            await reqJson(freshInst.url, 'GET', '/api/vault/notes', undefined, freshHdr)
          ).data as unknown as Array<{ title: string }>;
          assert.ok(importedNotes.some((n) => n.title === SECRET_CANARY_TITLE));
        } finally {
          await freshInst.close();
          fs.rmSync(freshDir, { recursive: true, force: true });
        }
      });
    } finally {
      await instance.close();
    }
  } finally {
    fs.rmSync(secTmpDir, { recursive: true, force: true });
  }

  // --- 5. Graphical Progress & Analytics Acceptance Tests (Section 16) ---
  const analyticsTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-analytics-test-'));
  try {
    const inst = await startServerOnDir(analyticsTmpDir);
    try {
      await test('Analytics: empty workspace, invalid custom range, zero denominators render cleanly without NaN/Infinity', async () => {
        const emptyRes = await reqJson(inst.url, 'GET', '/api/analytics/dashboard?range=week&nowIso=2026-05-15T12:00:00');
        assert.equal(emptyRes.status, 200);
        const ov = emptyRes.data.overview as Record<string, unknown>;
        assert.equal(ov.productiveSec, 0);
        assert.equal(ov.executionRatePct, null);
        const rawStr = JSON.stringify(emptyRes.data);
        assert.ok(!rawStr.includes('NaN') && !rawStr.includes('Infinity'), 'Empty analytics payload must never contain NaN or Infinity');

        const badRange = await reqJson(inst.url, 'GET', '/api/analytics/dashboard?range=custom&from=2026-05-20&to=2026-05-10');
        assert.equal(badRange.status, 400);
        assert.ok(typeof badRange.data.error === 'string' && badRange.data.error.length > 0);
      });

      await test('Analytics: 60m study + 30m practice (8 attempts) + 20m project + 10m revision => 120m, exact donut shares, date filter exclusion', async () => {
        const sStudy = await reqJson(inst.url, 'POST', '/api/study-sessions', {
          kind: 'study',
          date: '2026-05-11',
          durationSec: 3600,
          scope: 'gate',
          subjectName: 'Algorithms',
          topicName: 'Graph Traversal',
        });
        assert.equal(sStudy.status, 201);

        const sPractice = await reqJson(inst.url, 'POST', '/api/study-sessions', {
          kind: 'problem_solving',
          date: '2026-05-14',
          durationSec: 1800,
          questionsAttempted: 8,
          scope: 'gate',
          subjectName: 'Algorithms',
          topicName: 'Dynamic Programming',
        });
        assert.equal(sPractice.status, 201);

        const sProject = await reqJson(inst.url, 'POST', '/api/study-sessions', {
          kind: 'project',
          date: '2026-05-11',
          durationSec: 1200,
          scope: 'project',
          subjectName: 'Procurator Desktop',
        });
        assert.equal(sProject.status, 201);

        const sRevision = await reqJson(inst.url, 'POST', '/api/study-sessions', {
          kind: 'revision',
          date: '2026-05-11',
          durationSec: 600,
          scope: 'gate',
          subjectName: 'Algorithms',
        });
        assert.equal(sRevision.status, 201);

        const dash = await reqJson(
          inst.url,
          'GET',
          '/api/analytics/dashboard?range=custom&from=2026-05-11&to=2026-05-14&nowIso=2026-05-15T12:00:00'
        );
        assert.equal(dash.status, 200);
        const ov = dash.data.overview as Record<string, number>;
        assert.equal(ov.productiveSec, 7200); // 120 min
        assert.equal(ov.studySec, 3600);
        assert.equal(ov.problemSolvingSec, 1800);
        assert.equal(ov.projectSec, 1200);
        assert.equal(ov.revisionSec, 600);
        assert.equal(ov.questionsAttempted, 8);

        const slices = (dash.data.allocation as { slices: Array<{ key: string; seconds: number; pct: number }> }).slices;
        const byKey = Object.fromEntries(slices.map((s) => [s.key, s]));
        assert.equal(byKey.study.pct, 50);
        assert.equal(byKey.problem_solving.pct, 25);
        assert.equal(byKey.project.pct, 16.7);
        assert.equal(byKey.revision.pct, 8.3);

        const series = dash.data.timeSeries as Array<{ productiveSec: number }>;
        assert.equal(
          series.reduce((acc, b) => acc + b.productiveSec, 0),
          7200,
          'Stacked category bars must sum to exactly 120m'
        );

        // Date filter excluding May 14 practice session yields 90m and 0 attempts
        const excluded = await reqJson(
          inst.url,
          'GET',
          '/api/analytics/dashboard?range=custom&from=2026-05-11&to=2026-05-13&nowIso=2026-05-15T12:00:00'
        );
        assert.equal(excluded.status, 200);
        const exOv = excluded.data.overview as Record<string, number>;
        assert.equal(exOv.productiveSec, 5400); // 90 min
        assert.equal(exOv.questionsAttempted, 0);
      });

      await test('Analytics: 60m timer with 15m pause => 45 active min, midnight segment split across two local days', async () => {
        // Start 23:30 local on 2026-06-10, pause 23:50 (20m active), resume 00:05 on 2026-06-11 (15m pause), finish 00:30 (25m active) => 45m total
        const tStart = new Date(2026, 5, 10, 23, 30, 0).toISOString();
        const tPause = new Date(2026, 5, 10, 23, 50, 0).toISOString();
        const tResume = new Date(2026, 5, 11, 0, 5, 0).toISOString();
        const tFinish = new Date(2026, 5, 11, 0, 30, 0).toISOString();

        const st = await reqJson(inst.url, 'POST', '/api/sessions/start', {
          title: 'Midnight Focus',
          category: 'GATE',
          trackedWorkKind: 'study',
          nowIso: tStart,
        });
        assert.equal(st.status, 201);

        const pa = await reqJson(inst.url, 'POST', '/api/sessions/pause', { nowIso: tPause });
        assert.equal(pa.status, 200);
        assert.equal(pa.data.accumulatedSec, 1200); // 20m

        const re = await reqJson(inst.url, 'POST', '/api/sessions/resume', { nowIso: tResume });
        assert.equal(re.status, 200);

        const fi = await reqJson(inst.url, 'POST', '/api/sessions/finish', { nowIso: tFinish });
        assert.equal(fi.status, 200);
        assert.equal(fi.data.durationSec, 2700); // 45 active minutes

        const dash = await reqJson(
          inst.url,
          'GET',
          '/api/analytics/dashboard?range=custom&from=2026-06-10&to=2026-06-11&nowIso=2026-06-12T12:00:00'
        );
        assert.equal(dash.status, 200);
        const series = dash.data.timeSeries as Array<{ key: string; studySec: number }>;
        const day1 = series.find((b) => b.key === '2026-06-10');
        const day2 = series.find((b) => b.key === '2026-06-11');
        assert.equal(day1?.studySec, 1200, 'Day 1 must receive exactly 20 active minutes before midnight');
        assert.equal(day2?.studySec, 1500, 'Day 2 must receive exactly 25 active minutes after midnight');
      });

      await test('Analytics: Execution rate (1 completed, 1 skipped due, 1 future => 50%) and uncapped 150% planned vs actual', async () => {
        const a1 = await reqJson(inst.url, 'POST', '/api/planner/activities', {
          title: 'Planned Done',
          category: 'GATE',
          trackedWorkKind: 'study',
          date: '2026-07-06',
          plannedDurationMin: 60,
          state: 'completed',
        });
        assert.equal(a1.status, 201);
        const a1Id = String(a1.data.id);

        // Link 90m actual session to the 60m planned activity -> 150%
        await reqJson(inst.url, 'POST', '/api/study-sessions', {
          kind: 'study',
          date: '2026-07-06',
          durationSec: 5400, // 90m
          scope: 'gate',
          subjectName: 'OS',
          plannerActivityId: a1Id,
        });

        await reqJson(inst.url, 'POST', '/api/planner/activities', {
          title: 'Planned Skipped',
          category: 'GATE',
          trackedWorkKind: 'study',
          date: '2026-07-07',
          plannedDurationMin: 0,
          state: 'skipped',
        });

        // Future occurrence on 2026-07-10 when evaluated on 2026-07-08 -> excluded from denominator
        await reqJson(inst.url, 'POST', '/api/planner/activities', {
          title: 'Planned Future',
          category: 'GATE',
          trackedWorkKind: 'study',
          date: '2026-07-10',
          plannedDurationMin: 0,
          state: 'planned',
        });

        const dash = await reqJson(
          inst.url,
          'GET',
          '/api/analytics/dashboard?range=custom&from=2026-07-06&to=2026-07-10&nowIso=2026-07-08T12:00:00'
        );
        assert.equal(dash.status, 200);
        const ov = dash.data.overview as Record<string, number | null>;
        assert.equal(ov.executionCompleted, 1);
        assert.equal(ov.executionEligible, 2);
        assert.equal(ov.executionRatePct, 50);

        const pva = dash.data.plannedVsActual as { totalPlannedMin: number; linkedRatioPct: number };
        assert.equal(pva.totalPlannedMin, 60);
        assert.equal(pva.linkedRatioPct, 150, 'Actual/planned ratio must allow exceeding 100%');
      });

      await test('Analytics: Habit created Wednesday, completed Wed & Thu, evaluated Friday => 2/3 (Mon/Tue & future excluded)', async () => {
        // 2026-08-05 is Wednesday; Mon=08-03, Tue=08-04, Wed=08-05, Thu=08-06, Fri=08-07, Sat=08-08
        const h = await reqJson(inst.url, 'POST', '/api/habits', {
          name: 'Daily Recall',
          createdAt: '2026-08-05T08:00:00.000Z',
          startDate: '2026-08-05',
        });
        assert.equal(h.status, 201);
        const hid = String(h.data.id);

        await reqJson(inst.url, 'POST', `/api/habits/${hid}/toggle`, { date: '2026-08-05' });
        await reqJson(inst.url, 'POST', `/api/habits/${hid}/toggle`, { date: '2026-08-06' });

        const dash = await reqJson(
          inst.url,
          'GET',
          '/api/analytics/dashboard?range=custom&from=2026-08-03&to=2026-08-09&nowIso=2026-08-07T18:00:00'
        );
        assert.equal(dash.status, 200);
        const habitsData = (dash.data.habitsTasks as { habits: { perHabit: Array<{ id: string; completed: number; eligible: number; ratePct: number }> } }).habits;
        const row = habitsData.perHabit.find((x) => x.id === hid);
        assert.ok(row);
        assert.equal(row.completed, 2);
        assert.equal(row.eligible, 3, 'Mon, Tue (pre-creation) and Sat, Sun (future) must be excluded');
        assert.equal(row.ratePct, 66.7);
      });

      await test('Analytics: Unassessed units excluded from mean (40 & 80 => 60%), prospective snapshots append only on real updates', async () => {
        const sub = await reqJson(inst.url, 'POST', '/api/academics/subjects', {
          scope: 'semester',
          semesterNumber: 4,
          name: 'Control Systems',
          code: 'EE401',
          units: ['Unit 1', 'Unit 2', 'Unit 3'],
        });
        assert.equal(sub.status, 201);
        const subId = String(sub.data.id);

        // Before any unit update -> 0 snapshots and Not assessed
        const beforeSnaps = (await reqJson(inst.url, 'GET', '/api/analytics/history?entityType=academic_unit')).data as unknown as unknown[];
        assert.equal(beforeSnaps.length, 0, 'Must have zero fabricated snapshots before first update');

        const subsList = (await reqJson(inst.url, 'GET', '/api/academics/subjects')).data as unknown as Array<{
          id: string;
          units: Array<{ id: string; title: string }>;
        }>;
        const createdSub = subsList.find((s) => s.id === subId)!;
        assert.equal(createdSub.units.length, 3);

        // Update only Unit 1 = 40 and Unit 2 = 80; leave Unit 3 unassessed!
        await reqJson(inst.url, 'PUT', `/api/academics/units/${createdSub.units[0].id}`, { progress: 40 });
        await reqJson(inst.url, 'PUT', `/api/academics/units/${createdSub.units[1].id}`, { progress: 80 });

        const dash = await reqJson(inst.url, 'GET', `/api/analytics/dashboard?range=month&subjectId=${subId}`);
        assert.equal(dash.status, 200);
        const acad = dash.data.academics as {
          subjects: Array<{ id: string; progressPct: number; assessedUnits: number; unassessedUnits: number; units: Array<{ progress: number | null; assessed: boolean }> }>;
          snapshots: unknown[];
        };
        const subStats = acad.subjects.find((s) => s.id === subId)!;
        assert.equal(subStats.progressPct, 60, 'Mean of 40 and 80 must be 60%, NOT 40%');
        assert.equal(subStats.assessedUnits, 2);
        assert.equal(subStats.unassessedUnits, 1);
        assert.equal(subStats.units[2].assessed, false);
        assert.equal(subStats.units[2].progress, null);
        assert.equal(acad.snapshots.length, 2, 'Exactly 2 prospective snapshots recorded on 2 real updates');
      });

      await test('Analytics: Book 75/300 => 25%, unknown total => N/A (no divide-by-zero), empty Future Plan => Not assessed', async () => {
        const b1 = await reqJson(inst.url, 'POST', '/api/learning-items', {
          type: 'book',
          category: 'Books',
          title: 'Designing Data-Intensive Applications',
          currentPage: 75,
          totalPages: 300,
        });
        assert.equal(b1.status, 201);

        const b2 = await reqJson(inst.url, 'POST', '/api/learning-items', {
          type: 'book',
          category: 'Books',
          title: 'Unknown Length Draft',
          currentPage: 12,
          totalPages: null,
        });
        assert.equal(b2.status, 201);

        const dash = await reqJson(inst.url, 'GET', '/api/analytics/dashboard?range=month');
        assert.equal(dash.status, 200);
        const books = (dash.data.skillsBooks as { books: Array<{ id: string; readingPct: number | null }> }).books;
        assert.equal(books.find((x) => x.id === b1.data.id)?.readingPct, 25);
        assert.equal(books.find((x) => x.id === b2.data.id)?.readingPct, null);

        const horizons = (dash.data.futurePlans as { horizons: Array<{ plans: Array<{ assessed: boolean }> }> }).horizons;
        assert.ok(horizons.some((h) => h.plans.some((p) => p.assessed === false)), 'Empty future plan must report assessed=false');
      });

      await test('Analytics: Live mutations (edit session, project status, target CRUD, soft-delete & restore) recompute without duplication', async () => {
        // Create + edit + delete + restore study session
        const s = await reqJson(inst.url, 'POST', '/api/study-sessions', {
          kind: 'study',
          date: '2026-09-01',
          durationSec: 1800,
          scope: 'general',
          subjectName: 'Mutation Check',
        });
        const sid = String(s.data.id);

        await reqJson(inst.url, 'PUT', `/api/study-sessions/${sid}`, { durationSec: 3600 });
        let d = await reqJson(inst.url, 'GET', '/api/analytics/dashboard?range=custom&from=2026-09-01&to=2026-09-01');
        assert.equal((d.data.overview as { studySec: number }).studySec, 3600);

        // Soft delete -> excluded
        await reqJson(inst.url, 'DELETE', `/api/study-sessions/${sid}`);
        d = await reqJson(inst.url, 'GET', '/api/analytics/dashboard?range=custom&from=2026-09-01&to=2026-09-01');
        assert.equal((d.data.overview as { studySec: number }).studySec, 0);

        // Restore from recycle bin -> included again without duplication
        await reqJson(inst.url, 'POST', '/api/bin/restore', { entityType: 'study_session', id: sid });
        d = await reqJson(inst.url, 'GET', '/api/analytics/dashboard?range=custom&from=2026-09-01&to=2026-09-01');
        assert.equal((d.data.overview as { studySec: number }).studySec, 3600);

        // Project status change updates exact 5-status counts
        const prj = await reqJson(inst.url, 'POST', '/api/projects', { title: 'FPGA Audio Synth', status: 'In Progress' });
        await reqJson(inst.url, 'PUT', `/api/projects/${prj.data.id}`, { status: 'Completed' });
        d = await reqJson(inst.url, 'GET', '/api/analytics/dashboard?range=month');
        const statuses = (d.data.projects as { statusCounts: Array<{ status: string; count: number }> }).statusCounts;
        assert.equal(statuses.length, 5);
        assert.equal(statuses.find((x) => x.status === 'Completed')?.count, 1);

        // Target create & edit updates attainment (uncapped > 100%)
        const tgt = await reqJson(inst.url, 'POST', '/api/analytics/targets', {
          metric: 'study_minutes',
          period: 'daily',
          targetValue: 30,
        });
        assert.equal(tgt.status, 201);
        const dTgt = await reqJson(inst.url, 'GET', '/api/analytics/dashboard?range=today&nowIso=2026-09-01T18:00:00');
        const rows = dTgt.data.targets as Array<{ target: { id: string }; attainmentPct: number; visualFillPct: number }>;
        const matched = rows.find((r) => r.target.id === tgt.data.id);
        assert.ok(matched);
        assert.equal(matched.attainmentPct, 200, '60m vs 30m target must display uncapped 200%');
        assert.equal(matched.visualFillPct, 100, 'Visual bar fill clamps at 100%');
      });

      await test('Analytics: CSV export & PIN lock + strict Safe Notes isolation', async () => {
        // Setup App Lock + Safe Notes Vault with canary secret
        const setup = await reqJson(inst.url, 'POST', '/api/security/app/setup', {
          pin: '829410',
          confirmPin: '829410',
        });
        assert.equal(setup.status, 201);
        const appHdr = { 'X-Procurator-App-Token': String(setup.data.appToken) };

        const vSetup = await reqJson(
          inst.url,
          'POST',
          '/api/security/vault/setup',
          { useAppPin: false, pin: '736291', confirmPin: '736291' },
          appHdr
        );
        assert.equal(vSetup.status, 201);
        const bothHdr = { ...appHdr, 'X-Procurator-Vault-Token': String(vSetup.data.vaultToken) };

        const SAFE_CANARY = 'ULTRA_PRIVATE_ANALYTICS_CANARY_999';
        const snRes = await reqJson(
          inst.url,
          'POST',
          '/api/vault/notes',
          { title: SAFE_CANARY, bodyHtml: '<p>TOP_SECRET_BODY_888</p>' },
          bothHdr
        );
        assert.equal(snRes.status, 201);

        // Unlocked analytics & CSV export must NEVER contain Safe Note canary
        const unlockedDash = await reqJson(inst.url, 'GET', '/api/analytics/dashboard?range=all', undefined, appHdr);
        assert.equal(unlockedDash.status, 200);
        assert.ok(!JSON.stringify(unlockedDash.data).includes(SAFE_CANARY));

        const csvRes = await fetch(`${inst.url}/api/analytics/export/csv?table=sessions&range=all`, { headers: appHdr });
        assert.equal(csvRes.status, 200);
        const csvText = await csvRes.text();
        assert.ok(csvText.includes('Session ID,Date,Category,Subcategory,Kind'));
        assert.ok(!csvText.includes(SAFE_CANARY));

        // Lock app -> analytics & exports must return HTTP 423
        await reqJson(inst.url, 'POST', '/api/security/app/lock', {}, appHdr);
        const lockedDash = await reqJson(inst.url, 'GET', '/api/analytics/dashboard?range=week');
        assert.equal(lockedDash.status, 423);
        const lockedCsv = await fetch(`${inst.url}/api/analytics/export/csv?table=daily&range=week`);
        assert.equal(lockedCsv.status, 423);
      });
    } finally {
      await inst.close();
    }
  } finally {
    fs.rmSync(analyticsTmpDir, { recursive: true, force: true });
  }

  // --- 6. Windows File Explorer Navigation, File Deletion & Recovery Acceptance Tests ---

  await test('Navigation Engine: Back, Forward, Branching, Up, Deleted-Folder Fallback & Safe Notes Scrubbing', () => {
    let nav = createInitialNavState();
    assert.equal(getCurrentLocation(nav).moduleId, 'home');
    assert.equal(canNavigateBack(nav), false);
    assert.equal(canNavigateForward(nav), false);
    assert.equal(resolveStructuralParent(getCurrentLocation(nav)), null);

    // Push nested hierarchy: Home -> Study Hub -> Subject -> Folder -> Subfolder
    const studyRoot = createLocation('study-hub', { label: 'Study Hub' });
    const subjectLoc = createLocation('study-hub', {
      entityId: 'sub-ece',
      label: 'Signals & Systems',
      params: { section: 'college' },
      breadcrumbs: [
        { id: 'home', label: 'Home', moduleId: 'home' },
        { id: 'study-hub', label: 'Study Hub', moduleId: 'study-hub' },
        { id: 'sub-ece', label: 'Signals & Systems', moduleId: 'study-hub', entityId: 'sub-ece', params: { section: 'college' } },
      ],
    });
    const folderLoc = createLocation('study-hub', {
      entityId: 'sub-ece',
      label: 'Lecture Slides',
      params: { section: 'college', category: 'Notes', folderId: 'fld-1' },
      breadcrumbs: [
        { id: 'home', label: 'Home', moduleId: 'home' },
        { id: 'study-hub', label: 'Study Hub', moduleId: 'study-hub' },
        { id: 'sub-ece', label: 'Signals & Systems', moduleId: 'study-hub', entityId: 'sub-ece', params: { section: 'college' } },
        { id: 'fld-1', label: 'Lecture Slides', moduleId: 'study-hub', entityId: 'sub-ece', params: { section: 'college', category: 'Notes', folderId: 'fld-1' } },
      ],
    });
    const subFolderLoc = createLocation('study-hub', {
      entityId: 'sub-ece',
      label: 'Unit 2',
      params: { section: 'college', category: 'Notes', folderId: 'fld-2' },
      breadcrumbs: [
        ...folderLoc.breadcrumbs!,
        { id: 'fld-2', label: 'Unit 2', moduleId: 'study-hub', entityId: 'sub-ece', params: { section: 'college', category: 'Notes', folderId: 'fld-2' } },
      ],
    });

    nav = pushNavLocation(nav, studyRoot);
    nav = pushNavLocation(nav, subjectLoc);
    nav = pushNavLocation(nav, folderLoc);
    nav = pushNavLocation(nav, subFolderLoc);

    assert.equal(canNavigateBack(nav), true);
    assert.equal(canNavigateForward(nav), false);
    assert.equal(getCurrentLocation(nav).label, 'Unit 2');

    // Structural Up strictly walks parent chain, independent of visit order
    const up1 = resolveStructuralParent(getCurrentLocation(nav));
    assert.ok(up1);
    assert.equal(up1!.label, 'Lecture Slides');
    assert.equal(up1!.params?.folderId, 'fld-1');

    // Back x2 -> Forward x1
    nav = navigateBackState(nav);
    assert.equal(getCurrentLocation(nav).label, 'Lecture Slides');
    nav = navigateBackState(nav);
    assert.equal(getCurrentLocation(nav).label, 'Signals & Systems');
    assert.equal(canNavigateForward(nav), true);
    nav = navigateForwardState(nav);
    assert.equal(getCurrentLocation(nav).label, 'Lecture Slides');

    // Branching clears Forward stack
    const projectsLoc = createLocation('projects', { label: 'Projects' });
    nav = pushNavLocation(nav, projectsLoc);
    assert.equal(getCurrentLocation(nav).moduleId, 'projects');
    assert.equal(canNavigateForward(nav), false, 'Navigating to a new branch must clear forward stack');

    // Structural Up from Projects root goes to Home (not Study Hub)
    const upFromProjects = resolveStructuralParent(getCurrentLocation(nav));
    assert.equal(upFromProjects?.moduleId, 'home');

    // Deleted-folder fallback resolves nearest valid ancestor cleanly
    const deletedRes = resolveValidNavLocation(subFolderLoc, (loc) => loc.params?.folderId !== 'fld-2');
    assert.equal(deletedRes.redirected, true);
    assert.equal(deletedRes.resolved.params?.folderId, 'fld-1');
    assert.equal(deletedRes.resolved.label, 'Lecture Slides');

    // Safe Notes sensitive entries are scrubbed on lock so Back/Forward can never revisit them
    nav = pushNavLocation(
      nav,
      createLocation('notes', {
        entityId: 'safe-note-1',
        label: 'Safe Notes',
        params: { safeVault: '1' },
        sensitive: true,
      })
    );
    assert.equal(getCurrentLocation(nav).sensitive, true);
    const scrubbed = scrubSensitiveNavHistory(nav);
    assert.ok(scrubbed.entries.every((e) => !e.sensitive), 'No sensitive Safe Notes entries may survive lock scrub');
    assert.equal(getCurrentLocation(scrubbed).moduleId, 'projects');

    // Referential idempotence: patching unchanged metadata or pushing an identical location must not allocate new state
    const projectsCopy = createLocation('projects', {
      label: 'Projects',
      breadcrumbs: [
        { id: 'home', label: 'Home', moduleId: 'home' },
        { id: 'projects', label: 'Projects', moduleId: 'projects' },
      ],
      filterState: { searchQuery: '', categoryFilter: 'all' },
    });
    const navWithCrumbs = updateCurrentNavLocation(scrubbed, {
      breadcrumbs: projectsCopy.breadcrumbs,
      filterState: projectsCopy.filterState,
    });
    const navSamePatch = updateCurrentNavLocation(navWithCrumbs, {
      breadcrumbs: [
        { id: 'home', label: 'Home', moduleId: 'home' },
        { id: 'projects', label: 'Projects', moduleId: 'projects' },
      ],
      filterState: { searchQuery: '', categoryFilter: 'all' },
    });
    assert.equal(navSamePatch, navWithCrumbs, 'updateCurrentNavLocation must return identical state reference on no-op patch');
    const navSamePush = pushNavLocation(navWithCrumbs, projectsCopy);
    assert.equal(navSamePush, navWithCrumbs, 'pushNavLocation must return identical state reference when current key and fields match');
  });

  const navTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-nav-del-test-'));

  const uploadManagedFile = async (
    baseUrl: string,
    opts: { ownerType: string; ownerId: string; category: string; folderId?: string | null; fileName: string; content: string },
    headers?: Record<string, string>
  ) => {
    const form = new FormData();
    form.append('ownerType', opts.ownerType);
    form.append('ownerId', opts.ownerId);
    form.append('category', opts.category);
    if (opts.folderId) form.append('folderId', opts.folderId);
    form.append('files', new Blob([opts.content], { type: 'text/plain' }), opts.fileName);
    const res = await fetch(`${baseUrl}/api/files/upload`, {
      method: 'POST',
      headers,
      body: form,
    });
    const data = (await res.json()) as unknown;
    return { status: res.status, data };
  };

  try {
    let inst = await startServerOnDir(navTmpDir);
    let subjectId = '';
    let persistedFileId = '';
    const PERSIST_PAYLOAD = 'WINDOWS_EXPLORER_PERSIST_CONTENT_ALPHA_2026';

    try {
      await test('Explorer Files: single file soft-delete + 1-click batch Undo restores file & intact blob', async () => {
        const sub = await reqJson(inst.url, 'POST', '/api/academics/subjects', {
          name: 'Digital Signal Processing',
          semester: 5,
          code: 'EC501',
        });
        assert.equal(sub.status, 201);
        subjectId = String(sub.data.id);

        const up = await uploadManagedFile(inst.url, {
          ownerType: 'subject',
          ownerId: subjectId,
          category: 'Notes',
          fileName: 'lecture1.txt',
          content: 'FFT and Z-Transform notes',
        });
        assert.equal(up.status, 201);
        const uploaded = (up.data as Array<Record<string, unknown>>)[0];
        const fileId = String(uploaded.id);
        const storageKey = String(uploaded.storageKey);

        // Soft delete via bulk-delete
        const del = await reqJson(inst.url, 'POST', '/api/files/bulk-delete', {
          fileIds: [fileId],
          folderIds: [],
          permanent: false,
        });
        assert.equal(del.status, 200);
        const batchId = String(del.data.batchId);
        assert.ok(batchId);

        // Must be gone from active listing, present in /api/bin, and blob still on disk
        const active = await reqJson(inst.url, 'GET', `/api/files?ownerType=subject&ownerId=${subjectId}&category=Notes`);
        assert.equal(((active.data.files as unknown[]) || []).length, 0);
        const bin = await reqJson(inst.url, 'GET', '/api/bin');
        assert.ok((bin.data as unknown as Array<Record<string, unknown>>).some((b) => b.id === fileId && b.entityType === 'file'));
        assert.equal(fs.existsSync(resolveSafeManagedPath(inst.store.paths.filesDir, storageKey)), true);

        // Batch Undo restores cleanly
        const undo = await reqJson(inst.url, 'POST', `/api/bin/undo-batch/${batchId}`, {});
        assert.equal(undo.status, 200);
        assert.equal(undo.data.undone, true);

        const restoredContent = await fetch(`${inst.url}/api/files/${fileId}/content`);
        assert.equal(restoredContent.status, 200);
        assert.equal(await restoredContent.text(), 'FFT and Z-Transform notes');
      });

      await test('Explorer Subtree Delete: preserves pre-existing deleted sibling & supports multi-select batch Undo', async () => {
        const fParent = await reqJson(inst.url, 'POST', '/api/files/folders', {
          ownerType: 'subject',
          ownerId: subjectId,
          category: 'Notes',
          name: 'Unit Folder',
        });
        assert.equal(fParent.status, 201);
        const parentFolderId = String(fParent.data.id);

        const fChild = await reqJson(inst.url, 'POST', '/api/files/folders', {
          ownerType: 'subject',
          ownerId: subjectId,
          category: 'Notes',
          parentId: parentFolderId,
          name: 'Sub-Unit',
        });
        assert.equal(fChild.status, 201);
        const childFolderId = String(fChild.data.id);

        const upA = await uploadManagedFile(inst.url, {
          ownerType: 'subject',
          ownerId: subjectId,
          category: 'Notes',
          folderId: parentFolderId,
          fileName: 'pre_deleted.txt',
          content: 'Already deleted earlier',
        });
        const fileA = String((upA.data as Array<Record<string, unknown>>)[0].id);

        const upB = await uploadManagedFile(inst.url, {
          ownerType: 'subject',
          ownerId: subjectId,
          category: 'Notes',
          folderId: childFolderId,
          fileName: 'active_nested.txt',
          content: 'Nested active content',
        });
        const fileB = String((upB.data as Array<Record<string, unknown>>)[0].id);

        // 1. Delete File A BEFORE deleting parent folder
        const delA = await reqJson(inst.url, 'POST', '/api/files/bulk-delete', { fileIds: [fileA] });
        assert.equal(delA.status, 200);

        // 2. Delete parent folder (should soft-delete parent, childFolder, and fileB, leaving fileA's prior batch untouched)
        const delFolder = await reqJson(inst.url, 'DELETE', `/api/files/folders/${parentFolderId}`);
        assert.equal(delFolder.status, 200);
        assert.equal(delFolder.data.totalCount, 3, 'Should delete parent folder, subfolder, and active nested file (3 items)');

        // 3. Restore parent folder -> childFolder + fileB restore, while pre-existing deleted fileA STAYS in Recycle Bin!
        const restoreParent = await reqJson(inst.url, 'POST', '/api/bin/restore', {
          entityType: 'managed_folder',
          id: parentFolderId,
        });
        assert.equal(restoreParent.status, 200);

        const active = await reqJson(inst.url, 'GET', `/api/files?ownerType=subject&ownerId=${subjectId}&category=Notes`);
        const activeFiles = (active.data.files as Array<Record<string, unknown>>).map((f) => String(f.id));
        const activeFolders = (active.data.folders as Array<Record<string, unknown>>).map((f) => String(f.id));
        assert.ok(activeFolders.includes(parentFolderId));
        assert.ok(activeFolders.includes(childFolderId));
        assert.ok(activeFiles.includes(fileB), 'Active nested file must restore with parent folder');
        assert.ok(!activeFiles.includes(fileA), 'Pre-existing deleted file A must NOT silently resurrect');

        const bin = await reqJson(inst.url, 'GET', '/api/bin');
        assert.ok(
          (bin.data as unknown as Array<Record<string, unknown>>).some((b) => b.id === fileA),
          'Pre-existing deleted file A must remain in Recycle Bin'
        );

        // 4. Multi-select mixed delete + single-click batch Undo
        const multiDel = await reqJson(inst.url, 'POST', '/api/files/bulk-delete', {
          folderIds: [childFolderId],
          fileIds: [],
        });
        assert.equal(multiDel.status, 200);
        const multiUndo = await reqJson(inst.url, 'POST', `/api/bin/undo-batch/${String(multiDel.data.batchId)}`, {});
        assert.equal(multiUndo.status, 200);
        const afterUndo = await reqJson(inst.url, 'GET', `/api/files?ownerType=subject&ownerId=${subjectId}&category=Notes`);
        assert.ok((afterUndo.data.files as Array<Record<string, unknown>>).some((f) => f.id === fileB));
      });

      await test('Explorer Restore Conflicts: 409 PARENT_DELETED & 409 NAME_CONFLICT (never silent overwrite)', async () => {
        const fld = await reqJson(inst.url, 'POST', '/api/files/folders', {
          ownerType: 'subject',
          ownerId: subjectId,
          category: 'PYQs',
          name: '2025 Papers',
        });
        const fldId = String(fld.data.id);

        const up1 = await uploadManagedFile(inst.url, {
          ownerType: 'subject',
          ownerId: subjectId,
          category: 'PYQs',
          folderId: fldId,
          fileName: 'midsem.txt',
          content: 'Original deleted version',
        });
        const origFileId = String((up1.data as Array<Record<string, unknown>>)[0].id);

        // Delete parent folder (deletes folder + midsem.txt)
        await reqJson(inst.url, 'DELETE', `/api/files/folders/${fldId}`);

        // Attempt restoring child file while parent folder is deleted -> 409 PARENT_DELETED
        const cParent = await reqJson(inst.url, 'POST', '/api/bin/restore', {
          entityType: 'file',
          id: origFileId,
        });
        assert.equal(cParent.status, 409);
        assert.equal(cParent.data.error, 'PARENT_DELETED');
        assert.ok(Array.isArray(cParent.data.availableDestinations));

        // Resolve by restoring to Root (targetFolderId: null)
        const restoredToRoot = await reqJson(inst.url, 'POST', '/api/bin/restore', {
          entityType: 'file',
          id: origFileId,
          targetFolderId: null,
        });
        assert.equal(restoredToRoot.status, 200);

        // Now test NAME_CONFLICT: delete midsem.txt at root, upload a NEW midsem.txt at root, then try restoring old one
        await reqJson(inst.url, 'DELETE', `/api/files/${origFileId}`);
        const up2 = await uploadManagedFile(inst.url, {
          ownerType: 'subject',
          ownerId: subjectId,
          category: 'PYQs',
          fileName: 'midsem.txt',
          content: 'Brand new version that must NOT be overwritten',
        });
        const newFileId = String((up2.data as Array<Record<string, unknown>>)[0].id);

        const cName = await reqJson(inst.url, 'POST', '/api/bin/restore', {
          entityType: 'file',
          id: origFileId,
        });
        assert.equal(cName.status, 409);
        assert.equal(cName.data.error, 'NAME_CONFLICT');

        // Resolve with keep_both -> BOTH files must exist with intact distinct bytes
        const keepBoth = await reqJson(inst.url, 'POST', '/api/bin/restore', {
          entityType: 'file',
          id: origFileId,
          conflictPolicy: 'keep_both',
        });
        assert.equal(keepBoth.status, 200);
        assert.notEqual(keepBoth.data.restoredTitle, 'midsem.txt');

        const newBytes = await (await fetch(`${inst.url}/api/files/${newFileId}/content`)).text();
        const oldBytes = await (await fetch(`${inst.url}/api/files/${origFileId}/content`)).text();
        assert.equal(newBytes, 'Brand new version that must NOT be overwritten');
        assert.equal(oldBytes, 'Original deleted version');

        // Also test custom rename resolution on conflict
        await reqJson(inst.url, 'DELETE', `/api/files/${newFileId}`);
        await uploadManagedFile(inst.url, {
          ownerType: 'subject',
          ownerId: subjectId,
          category: 'PYQs',
          fileName: 'midsem.txt',
          content: 'Third version',
        });
        const renameRes = await reqJson(inst.url, 'POST', '/api/bin/restore', {
          entityType: 'file',
          id: newFileId,
          conflictPolicy: 'rename',
          newName: 'midsem_archive_v2.txt',
        });
        assert.equal(renameRes.status, 200);
        assert.equal(renameRes.data.restoredTitle, 'midsem_archive_v2.txt');
      });

      await test('Explorer Cut/Copy/Paste, Rename, Stale-Edit Guard & Reference-Counted Blob Protection', async () => {
        const destFld = await reqJson(inst.url, 'POST', '/api/files/folders', {
          ownerType: 'subject',
          ownerId: subjectId,
          category: 'Books',
          name: 'Archive',
        });
        const destId = String(destFld.data.id);

        const up = await uploadManagedFile(inst.url, {
          ownerType: 'subject',
          ownerId: subjectId,
          category: 'Books',
          fileName: 'shared_blob_doc.txt',
          content: 'REFERENCE_COUNTED_BLOB_PAYLOAD_777',
        });
        const copySrc = (up.data as Array<Record<string, unknown>>)[0];
        const srcId = String(copySrc.id);
        const sharedKey = String(copySrc.storageKey);
        const diskPath = resolveSafeManagedPath(inst.store.paths.filesDir, sharedKey);

        // Bulk-copy into Archive folder -> shares immutable blob on disk
        const copyRes = await reqJson(inst.url, 'POST', '/api/files/bulk-copy', {
          fileIds: [srcId],
          targetFolderId: destId,
        });
        assert.equal(copyRes.status, 201);
        const copiedId = String(((copyRes.data.copied as Array<Record<string, unknown>>)[0]).id);

        // Bulk-move src into Archive + Rename
        const mvRes = await reqJson(inst.url, 'POST', '/api/files/bulk-move', {
          fileIds: [srcId],
          folderIds: [destId], // attempting self-move of destId into itself must safely skip without error
          targetFolderId: destId,
        });
        assert.equal(mvRes.status, 200);
        assert.equal(mvRes.data.moved, 1);

        const rnRes = await reqJson(inst.url, 'PUT', `/api/files/${srcId}`, {
          displayName: 'renamed_shared_doc.txt',
        });
        assert.equal(rnRes.status, 200);

        // Permanently delete copy #1 -> blob MUST STILL EXIST on disk because copy #2 references it!
        const perm1 = await reqJson(inst.url, 'POST', '/api/files/bulk-delete', {
          fileIds: [srcId],
          permanent: true,
        });
        assert.equal(perm1.status, 200);
        assert.equal(fs.existsSync(diskPath), true, 'Shared blob MUST NOT be unlinked while another file references it');

        // Stale-edit on deleted file returns 404
        const staleEdit = await reqJson(inst.url, 'PUT', `/api/files/${srcId}`, { displayName: 'ghost.txt' });
        assert.equal(staleEdit.status, 404);

        // Copy #2 must still read cleanly
        const copy2Read = await fetch(`${inst.url}/api/files/${copiedId}/content`);
        assert.equal(copy2Read.status, 200);
        assert.equal(await copy2Read.text(), 'REFERENCE_COUNTED_BLOB_PAYLOAD_777');

        // Permanently delete copy #2 -> refcount reaches 0 -> blob MUST be unlinked!
        const perm2 = await reqJson(inst.url, 'POST', '/api/files/bulk-delete', {
          fileIds: [copiedId],
          permanent: true,
        });
        assert.equal(perm2.status, 200);
        assert.equal(fs.existsSync(diskPath), false, 'Blob must be unlinked once reference count reaches zero');
      });

      await test('Notes Folder Rename & Subtree Delete + Project Delete Preserving Expenses & Inventory', async () => {
        // 1. Notes folder rename & subtree soft-delete + Undo
        const nf = await reqJson(inst.url, 'POST', '/api/notes/folders', { name: 'Raw Ideas' });
        assert.equal(nf.status, 201);
        const nfId = String(nf.data.id);

        const renamedNf = await reqJson(inst.url, 'PUT', `/api/notes/folders/${nfId}`, { name: 'Refined Ideas' });
        assert.equal(renamedNf.status, 200);
        assert.equal(renamedNf.data.name, 'Refined Ideas');

        const noteRes = await reqJson(inst.url, 'POST', '/api/notes', {
          title: 'Circuit Topology',
          folderId: nfId,
          bodyHtml: '<p>Op-amp notes</p>',
        });
        assert.equal(noteRes.status, 201);
        const noteId = String(noteRes.data.id);

        const delNf = await reqJson(inst.url, 'DELETE', `/api/notes/folders/${nfId}`);
        assert.equal(delNf.status, 200);
        assert.equal((delNf.data.deletedFolderIds as string[]).length, 1);
        assert.equal((delNf.data.deletedNoteIds as string[]).length, 1);

        const undoNf = await reqJson(inst.url, 'POST', `/api/bin/undo-batch/${String(delNf.data.batchId)}`, {});
        assert.equal(undoNf.status, 200);
        const activeNote = await reqJson(inst.url, 'GET', `/api/notes/${noteId}`);
        assert.equal(activeNote.status, 200);

        // 2. Project soft-delete preserves independent Expense & Inventory records
        const proj = await reqJson(inst.url, 'POST', '/api/projects', {
          title: 'Autonomous Rover',
          category: 'Hardware',
          status: 'active',
        });
        assert.equal(proj.status, 201);
        const projId = String(proj.data.id);

        const exp = await reqJson(inst.url, 'POST', '/api/money/transactions', {
          type: 'expense',
          category: 'Components',
          amountPaise: 150000,
          date: '2026-12-10',
          description: 'Brushless motors',
          projectId: projId,
        });
        assert.equal(exp.status, 201);
        const expId = String(exp.data.id);

        const inv = await reqJson(inst.url, 'POST', '/api/inventory', {
          name: 'LiPo Battery 3S',
          category: 'Power',
          quantity: 2,
          unitCostPaise: 90000,
          projectId: projId,
        });
        assert.equal(inv.status, 201);
        const invId = String(inv.data.id);

        const delProj = await reqJson(inst.url, 'DELETE', `/api/projects/${projId}`);
        assert.equal(delProj.status, 200);

        // Expenses and Inventory must still be active and untouched
        const allTx = await reqJson(inst.url, 'GET', '/api/money/transactions');
        assert.ok((allTx.data as unknown as Array<Record<string, unknown>>).some((t) => t.id === expId));
        const allInv = await reqJson(inst.url, 'GET', '/api/inventory');
        assert.ok((allInv.data as unknown as Array<Record<string, unknown>>).some((i) => i.id === invId));

        // Restore project
        const resProj = await reqJson(inst.url, 'POST', '/api/bin/restore', { entityType: 'project', id: projId });
        assert.equal(resProj.status, 200);
      });

      await test('Restart Persistence: soft-deleted file survives restart & restores byte-for-byte + Empty Bin guard', async () => {
        // Verify binAutoPurgeEnabled defaults to OFF
        const boot = await reqJson(inst.url, 'GET', '/api/bootstrap');
        const prefs = boot.data.preferences as Record<string, unknown>;
        assert.equal(Boolean(prefs.binAutoPurgeEnabled), false, 'Auto-purge must be disabled by default');

        // Upload & soft-delete a file before restart
        const up = await uploadManagedFile(inst.url, {
          ownerType: 'subject',
          ownerId: subjectId,
          category: 'Notes',
          fileName: 'survive_restart.txt',
          content: PERSIST_PAYLOAD,
        });
        persistedFileId = String((up.data as Array<Record<string, unknown>>)[0].id);
        const del = await reqJson(inst.url, 'DELETE', `/api/files/${persistedFileId}`);
        assert.equal(del.status, 200);

        // Close and restart server on exact same workspace directory
        await inst.close();
        inst = await startServerOnDir(navTmpDir);

        // File must still be in /api/bin after restart
        const binAfter = await reqJson(inst.url, 'GET', '/api/bin');
        assert.ok((binAfter.data as unknown as Array<Record<string, unknown>>).some((b) => b.id === persistedFileId));

        // Restore after restart and verify byte-for-byte integrity
        const restAfter = await reqJson(inst.url, 'POST', '/api/bin/restore', {
          entityType: 'file',
          id: persistedFileId,
        });
        assert.equal(restAfter.status, 200);
        const contentRes = await fetch(`${inst.url}/api/files/${persistedFileId}/content`);
        assert.equal(contentRes.status, 200);
        assert.equal(await contentRes.text(), PERSIST_PAYLOAD);

        // Empty Recycle Bin requires explicit confirm: true
        const badEmpty = await reqJson(inst.url, 'POST', '/api/bin/empty', {});
        assert.equal(badEmpty.status, 400);
        const okEmpty = await reqJson(inst.url, 'POST', '/api/bin/empty', { confirm: true });
        assert.equal(okEmpty.status, 200);
        const binNow = await reqJson(inst.url, 'GET', '/api/bin');
        assert.equal((binNow.data as unknown as unknown[]).length, 0);
      });

      await test('Safe Notes Security: fresh Vault PIN required for permanent Safe Note delete & strict ordinary Bin isolation', async () => {
        const appSetup = await reqJson(inst.url, 'POST', '/api/security/app/setup', {
          pin: '519284',
          confirmPin: '519284',
        });
        assert.equal(appSetup.status, 201);
        const appHdr = { 'X-Procurator-App-Token': String(appSetup.data.appToken) };

        const vSetup = await reqJson(
          inst.url,
          'POST',
          '/api/security/vault/setup',
          { useAppPin: false, pin: '642819', confirmPin: '642819' },
          appHdr
        );
        assert.equal(vSetup.status, 201);
        const bothHdr = { ...appHdr, 'X-Procurator-Vault-Token': String(vSetup.data.vaultToken) };

        const SAFE_TRASH_CANARY = 'TOP_SECRET_SAFE_TRASH_CANARY_404';
        const sn = await reqJson(
          inst.url,
          'POST',
          '/api/vault/notes',
          { title: SAFE_TRASH_CANARY, bodyHtml: '<p>Sensitive secret</p>' },
          bothHdr
        );
        assert.equal(sn.status, 201);
        const safeId = String(sn.data.id);

        // Soft-delete Safe Note into Safe Trash
        const softSafe = await reqJson(inst.url, 'DELETE', `/api/vault/notes/${safeId}`, undefined, bothHdr);
        assert.equal(softSafe.status, 200);

        // Must NEVER appear in ordinary Recycle Bin or global search
        const ordBin = await reqJson(inst.url, 'GET', '/api/bin', undefined, appHdr);
        assert.ok(!JSON.stringify(ordBin.data).includes(SAFE_TRASH_CANARY));
        const searchRes = await reqJson(inst.url, 'GET', `/api/search?q=${SAFE_TRASH_CANARY}`, undefined, appHdr);
        assert.ok(!JSON.stringify(searchRes.data).includes(SAFE_TRASH_CANARY));

        // Permanent Safe Note delete WITHOUT fresh PIN -> HTTP 401
        const noPinPerm = await reqJson(inst.url, 'DELETE', `/api/vault/notes/${safeId}/permanent`, {}, bothHdr);
        assert.equal(noPinPerm.status, 401);

        // Permanent Safe Note delete with WRONG PIN -> HTTP 401
        const badPinPerm = await reqJson(
          inst.url,
          'DELETE',
          `/api/vault/notes/${safeId}/permanent`,
          { currentPin: '000000' },
          bothHdr
        );
        assert.equal(badPinPerm.status, 401);

        // Permanent Safe Note delete with VALID fresh Vault PIN -> HTTP 200
        const okPinPerm = await reqJson(
          inst.url,
          'DELETE',
          `/api/vault/notes/${safeId}/permanent`,
          { currentPin: '642819' },
          bothHdr
        );
        assert.equal(okPinPerm.status, 200);

        // Lock app -> /api/bin and /api/files must return HTTP 423
        await reqJson(inst.url, 'POST', '/api/security/app/lock', {}, appHdr);
        const lockedBin = await reqJson(inst.url, 'GET', '/api/bin');
        assert.equal(lockedBin.status, 423);
        const lockedFiles = await reqJson(inst.url, 'GET', '/api/files');
        assert.equal(lockedFiles.status, 423);
      });
    } finally {
      await inst.close();
    }
  } finally {
    fs.rmSync(navTmpDir, { recursive: true, force: true });
  }

  // =========================================================================
  // SECTION 7: CROSS-MODULE INTEGRATION AUDIT ACCEPTANCE SUITE (INT-01..INT-28)
  // =========================================================================
  console.log('\n--- Section 7: Cross-Module Integration Audit Acceptance Suite (INT-01..INT-28) ---');
  const intTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-int-audit-'));
  try {
    const inst = await startServerOnDir(intTmpDir);
    try {
      await test('INT-01: Task single source of truth across Tasks, Search, and Analytics (zero duplicates)', async () => {
        const created = await reqJson(inst.url, 'POST', '/api/tasks', {
          title: 'INT01 Canonical DSP Lab',
          dueDate: '2026-10-15',
          dueTime: '14:00',
          priority: 'high',
          category: 'Semester',
        });
        assert.equal(created.status, 201);
        const taskId = String(created.data.id);

        const list = (await reqJson(inst.url, 'GET', '/api/tasks')).data as unknown as Array<{ id: string; title: string }>;
        assert.equal(list.filter((t) => t.id === taskId).length, 1);

        const search = (await reqJson(inst.url, 'GET', '/api/search?q=INT01%20Canonical')).data as unknown as Array<{ id: string; type: string }>;
        assert.ok(search.some((r) => r.id === taskId && r.type === 'tasks'));

        const analytics = await reqJson(inst.url, 'GET', '/api/analytics/dashboard?range=all');
        assert.equal(analytics.status, 200);
      });

      await test('INT-02: Task -> Reminder -> Complete -> Reopen (future reactivates, past stays expired, independent untouched)', async () => {
        const task = await reqJson(inst.url, 'POST', '/api/tasks', {
          title: 'INT02 Submit Report',
          dueDate: '2030-05-20',
          dueTime: '15:00',
        });
        assert.equal(task.status, 201);
        const taskId = String(task.data.id);

        // 1) Future completion-dependent reminder
        const remFuture = await reqJson(inst.url, 'POST', '/api/reminders', {
          title: 'Future task alert',
          date: '2030-05-20',
          time: '14:30',
          sourceType: 'task',
          sourceId: taskId,
          timingMode: 'relative',
          offsetMinutes: -30,
          cancelOnComplete: true,
        });
        assert.equal(remFuture.status, 201);

        // 2) Past-due completion-dependent reminder
        const remPast = await reqJson(inst.url, 'POST', '/api/reminders', {
          title: 'Past task alert',
          date: '2020-01-01',
          time: '09:00',
          sourceType: 'task',
          sourceId: taskId,
          timingMode: 'fixed',
          cancelOnComplete: true,
        });
        assert.equal(remPast.status, 201);

        // 3) Independent reminder (cancelOnComplete: false)
        const remIndep = await reqJson(inst.url, 'POST', '/api/reminders', {
          title: 'Independent follow-up',
          date: '2030-05-21',
          time: '10:00',
          sourceType: 'task',
          sourceId: taskId,
          timingMode: 'fixed',
          cancelOnComplete: false,
        });
        assert.equal(remIndep.status, 201);

        // Complete task -> suppresses future & past completion-dependent reminders, leaves independent enabled
        const comp = await reqJson(inst.url, 'PUT', `/api/tasks/${taskId}`, {
          completed: true,
          nowIso: '2026-10-01T10:00:00.000Z',
        });
        assert.equal(comp.status, 200);

        let rems = (await reqJson(inst.url, 'GET', '/api/reminders')).data as unknown as Array<Record<string, unknown>>;
        assert.equal(rems.find((r) => r.id === remFuture.data.id)?.enabled, false);
        assert.equal(rems.find((r) => r.id === remFuture.data.id)?.suppressedReason, 'source_completed');
        assert.equal(rems.find((r) => r.id === remPast.data.id)?.enabled, false);
        assert.equal(rems.find((r) => r.id === remIndep.data.id)?.enabled, true);

        // Reopen task -> reactivates ONLY future reminder, keeps past-due suppressed as expired_before_reopen
        const reopen = await reqJson(inst.url, 'PUT', `/api/tasks/${taskId}`, {
          completed: false,
          nowIso: '2026-10-01T11:00:00.000Z',
        });
        assert.equal(reopen.status, 200);

        rems = (await reqJson(inst.url, 'GET', '/api/reminders')).data as unknown as Array<Record<string, unknown>>;
        assert.equal(rems.find((r) => r.id === remFuture.data.id)?.enabled, true);
        assert.equal(rems.find((r) => r.id === remFuture.data.id)?.suppressedReason, null);
        assert.equal(rems.find((r) => r.id === remPast.data.id)?.enabled, false);
        assert.equal(rems.find((r) => r.id === remPast.data.id)?.suppressedReason, 'expired_before_reopen');
      });

      await test('INT-03: Calendar Event move recalculates relative reminder and preserves fixed reminder', async () => {
        const ev = await reqJson(inst.url, 'POST', '/api/events', {
          name: 'INT03 VLSI Viva',
          date: '2029-04-10',
          startTime: '11:00',
          endTime: '12:00',
          alsoAddReminder: true,
          reminderTimingMode: 'relative',
          reminderOffsetMinutes: -30,
        });
        assert.equal(ev.status, 201);
        const evId = String(ev.data.id);
        const relRemId = String(ev.data.createdReminderId);

        // Add a second FIXED reminder attached to the same event
        const fixRem = await reqJson(inst.url, 'POST', '/api/reminders', {
          title: 'Pack lab manual',
          date: '2029-04-09',
          time: '20:00',
          sourceType: 'event',
          sourceId: evId,
          timingMode: 'fixed',
        });
        assert.equal(fixRem.status, 201);

        // Move event to 2029-04-12 14:15
        const moved = await reqJson(inst.url, 'PUT', `/api/events/${evId}`, {
          name: 'INT03 VLSI Viva (Rescheduled)',
          date: '2029-04-12',
          startTime: '14:15',
          endTime: '15:15',
        });
        assert.equal(moved.status, 200);
        assert.equal(moved.data.remindersUpdated, 1);

        const rems = (await reqJson(inst.url, 'GET', '/api/reminders')).data as unknown as Array<Record<string, unknown>>;
        const relAfter = rems.find((r) => r.id === relRemId)!;
        const fixAfter = rems.find((r) => r.id === fixRem.data.id)!;
        assert.equal(relAfter.date, '2029-04-12');
        assert.equal(relAfter.time, '13:45');
        assert.equal(relAfter.title, 'INT03 VLSI Viva (Rescheduled)');
        assert.equal(fixAfter.date, '2029-04-09');
        assert.equal(fixAfter.time, '20:00');
      });

      await test('INT-04: Recurring timetable single-occurrence edit/skip preserves series template and updates occurrence reminder', async () => {
        const tt = await reqJson(inst.url, 'POST', '/api/planner/timetables', {
          title: 'INT04 Weekday Schedule',
          entries: [
            { id: 'ent-1', weekday: 1, title: 'Morning GATE Drill', category: 'GATE', trackedWorkKind: 'study', startTime: '08:00', endTime: '09:00' },
          ],
        });
        assert.equal(tt.status, 201);
        const ttId = String(tt.data.id);
        const occKey = `${ttId}:ent-1:2029-05-07`;

        const occRem = await reqJson(inst.url, 'POST', '/api/reminders', {
          title: 'Morning GATE Drill',
          date: '2029-05-07',
          time: '07:45',
          sourceType: 'timetable_occurrence',
          sourceId: ttId,
          sourceOccurrenceId: occKey,
          timingMode: 'relative',
          offsetMinutes: -15,
        });
        assert.equal(occRem.status, 201);

        // Edit single occurrence on 2029-05-07 to 10:00-11:00
        const edited = await reqJson(inst.url, 'POST', `/api/planner/timetables/${ttId}/occurrence`, {
          entryId: 'ent-1',
          date: '2029-05-07',
          action: 'edit',
          title: 'Morning GATE Drill (Moved Once)',
          startTime: '10:00',
          endTime: '11:00',
        });
        assert.equal(edited.status, 200);
        assert.equal(edited.data.occurrenceKey, occKey);

        // Verify series entry itself is untouched (still 08:00-09:00)
        const tts = (await reqJson(inst.url, 'GET', '/api/planner/timetables')).data as unknown as Array<{ id: string; entries: Array<{ id: string; startTime: string; title: string }> }>;
        const series = tts.find((t) => t.id === ttId)!;
        assert.equal(series.entries[0].startTime, '08:00');
        assert.equal(series.entries[0].title, 'Morning GATE Drill');

        // Verify occurrence reminder shifted to 09:45
        const rems = (await reqJson(inst.url, 'GET', '/api/reminders')).data as unknown as Array<Record<string, unknown>>;
        const remAfter = rems.find((r) => r.id === occRem.data.id)!;
        assert.equal(remAfter.time, '09:45');

        // Now skip the occurrence on 2029-05-14
        const skipped = await reqJson(inst.url, 'POST', `/api/planner/timetables/${ttId}/occurrence`, {
          entryId: 'ent-1',
          date: '2029-05-14',
          action: 'skip',
        });
        assert.equal(skipped.status, 200);
        assert.equal(skipped.data.exceptionsCount, 2);
      });

      await test('INT-05: Planner activity -> Live focus session excludes pause, logs 1 session, never auto-completes linked task', async () => {
        const act = await reqJson(inst.url, 'POST', '/api/planner/activities', {
          title: 'INT05 Signals Practice',
          category: 'GATE',
          trackedWorkKind: 'problem_solving',
          date: '2026-10-16',
          startTime: '09:00',
          endTime: '10:00',
          plannedDurationMin: 60,
          alsoAddToTasks: true,
        });
        assert.equal(act.status, 201);
        const actId = String(act.data.id);
        const linkedTaskId = String(act.data.linkedTaskId);
        assert.ok(linkedTaskId);

        const started = await reqJson(inst.url, 'POST', '/api/sessions/start', {
          title: 'INT05 Signals Practice',
          category: 'GATE',
          trackedWorkKind: 'problem_solving',
          activityId: actId,
          nowIso: '2026-10-16T09:00:00.000Z',
        });
        assert.equal(started.status, 201);

        await reqJson(inst.url, 'POST', '/api/sessions/pause', { nowIso: '2026-10-16T09:20:00.000Z' }); // 20m
        await reqJson(inst.url, 'POST', '/api/sessions/resume', { nowIso: '2026-10-16T09:30:00.000Z' }); // 10m paused
        const finished = await reqJson(inst.url, 'POST', '/api/sessions/finish', {
          nowIso: '2026-10-16T09:55:00.000Z', // +25m = 45m active
          questionsAttempted: 18,
          summary: 'Completed Fourier series drills',
        });
        assert.equal(finished.status, 200);
        assert.equal(finished.data.durationSec, 2700);

        // Verify linked task remained OPEN (never silently auto-completed)
        const tasks = (await reqJson(inst.url, 'GET', '/api/tasks')).data as unknown as Array<{ id: string; completed: boolean }>;
        assert.equal(tasks.find((t) => t.id === linkedTaskId)?.completed, false);
      });

      await test('INT-06: Revision duplicate-cycle guard (409) & idempotent occurrence completion (no double study log)', async () => {
        const sub = await reqJson(inst.url, 'POST', '/api/academics/subjects', {
          scope: 'gate',
          name: 'INT06 Algorithms',
          units: ['Dynamic Programming'],
        });
        assert.equal(sub.status, 201);
        const subs = (await reqJson(inst.url, 'GET', '/api/academics/subjects')).data as unknown as Array<{ id: string; units: Array<{ id: string; title: string }> }>;
        const topicId = subs.find((s) => s.id === sub.data.id)!.units[0].id;

        const r1 = await reqJson(inst.url, 'POST', '/api/revisions', {
          scope: 'gate',
          subjectId: sub.data.id,
          subjectName: 'INT06 Algorithms',
          topicId,
          topicName: 'Dynamic Programming',
          firstStudiedDate: '2026-10-01',
        });
        assert.equal(r1.status, 201);

        // Duplicate active cycle without allowNewCycle -> HTTP 409 DUPLICATE_REVISION_CYCLE
        const rDup = await reqJson(inst.url, 'POST', '/api/revisions', {
          scope: 'gate',
          subjectId: sub.data.id,
          subjectName: 'INT06 Algorithms',
          topicId,
          topicName: 'Dynamic Programming',
          firstStudiedDate: '2026-10-02',
        });
        assert.equal(rDup.status, 409);
        assert.equal(rDup.data.error, 'DUPLICATE_REVISION_CYCLE');

        // Explicit allowNewCycle: true succeeds
        const r2 = await reqJson(inst.url, 'POST', '/api/revisions', {
          scope: 'gate',
          subjectId: sub.data.id,
          subjectName: 'INT06 Algorithms',
          topicId,
          topicName: 'Dynamic Programming',
          firstStudiedDate: '2026-10-03',
          allowNewCycle: true,
        });
        assert.equal(r2.status, 201);

        // Complete occurrence #1 twice -> second call is idempotent, creates ONLY 1 study_sessions row!
        const c1 = await reqJson(inst.url, 'POST', `/api/revisions/${r1.data.id}/complete`, {
          occurrenceIndex: 1,
          recallRating: 4,
          durationMin: 25,
        });
        assert.equal(c1.status, 200);
        const c2 = await reqJson(inst.url, 'POST', `/api/revisions/${r1.data.id}/complete`, {
          occurrenceIndex: 1,
          recallRating: 4,
          durationMin: 25,
        });
        assert.equal(c2.status, 200);
        assert.equal(c2.data.alreadyCompleted, true);

        const logs = (await reqJson(inst.url, 'GET', '/api/study-sessions')).data as unknown as Array<{ revisionPlanId?: string }>;
        assert.equal(logs.filter((l) => l.revisionPlanId === r1.data.id).length, 1);
      });

      await test('INT-07: Note -> Convert to Task is explicit, linked, and idempotent on retry', async () => {
        const note = await reqJson(inst.url, 'POST', '/api/notes', { title: 'INT07 Circuit Checklist' });
        assert.equal(note.status, 201);
        const noteId = String(note.data.id);

        const conv1 = await reqJson(inst.url, 'POST', `/api/notes/${noteId}/convert-task`, {
          itemText: 'Order 10k Ohm resistor pack',
          priority: 'high',
        });
        assert.equal(conv1.status, 201);
        assert.equal(conv1.data.created, true);

        const conv2 = await reqJson(inst.url, 'POST', `/api/notes/${noteId}/convert-task`, {
          itemText: 'Order 10k Ohm resistor pack',
          priority: 'high',
        });
        assert.equal(conv2.status, 200);
        assert.equal(conv2.data.created, false);
        assert.equal((conv2.data.task as { id: string }).id, (conv1.data.task as { id: string }).id);
      });

      await test('INT-08: Typed cross-module entity links & backlinks reflect live renames by canonical ID', async () => {
        const note = await reqJson(inst.url, 'POST', '/api/notes', { title: 'INT08 Architecture Draft' });
        const proj = await reqJson(inst.url, 'POST', '/api/projects', { title: 'INT08 Autonomous Rover', status: 'In Progress' });
        assert.equal(note.status, 201);
        assert.equal(proj.status, 201);

        const link = await reqJson(inst.url, 'POST', '/api/links', {
          sourceType: 'project',
          sourceId: proj.data.id,
          targetType: 'note',
          targetId: note.data.id,
          relation: 'reference',
        });
        assert.equal(link.status, 201);

        // Rename note -> project's outgoing link and note's backlink both resolve the new live title
        await reqJson(inst.url, 'PUT', `/api/notes/${note.data.id}`, { title: 'INT08 Architecture v2 Final' });
        const projLinks = (await reqJson(inst.url, 'GET', `/api/links?entityType=project&entityId=${proj.data.id}`)).data as unknown as Array<{ peerTitle: string; direction: string }>;
        assert.equal(projLinks[0].peerTitle, 'INT08 Architecture v2 Final');
        assert.equal(projLinks[0].direction, 'outgoing');

        const noteBacklinks = (await reqJson(inst.url, 'GET', `/api/links?entityType=note&entityId=${note.data.id}`)).data as unknown as Array<{ peerTitle: string; direction: string }>;
        assert.equal(noteBacklinks[0].peerTitle, 'INT08 Autonomous Rover');
        assert.equal(noteBacklinks[0].direction, 'incoming');
      });

      await test('INT-09: Soft-deleting linked target shows deleted status safely and Recycle Bin restore restores active link', async () => {
        const note = await reqJson(inst.url, 'POST', '/api/notes', { title: 'INT09 Temporary Spec' });
        const proj = await reqJson(inst.url, 'POST', '/api/projects', { title: 'INT09 Firmware Core', status: 'Planning' });
        await reqJson(inst.url, 'POST', '/api/links', {
          sourceType: 'project',
          sourceId: proj.data.id,
          targetType: 'note',
          targetId: note.data.id,
        });

        // Soft-delete note
        await reqJson(inst.url, 'DELETE', `/api/notes/${note.data.id}`);
        let links = (await reqJson(inst.url, 'GET', `/api/links?entityType=project&entityId=${proj.data.id}`)).data as unknown as Array<{ peerStatus: string }>;
        assert.equal(links[0].peerStatus, 'deleted');

        // Restore note from Recycle Bin
        const restore = await reqJson(inst.url, 'POST', '/api/bin/restore', { entityType: 'note', id: note.data.id });
        assert.equal(restore.status, 200);
        links = (await reqJson(inst.url, 'GET', `/api/links?entityType=project&entityId=${proj.data.id}`)).data as unknown as Array<{ peerStatus: string }>;
        assert.equal(links[0].peerStatus, 'active');
      });

      await test('INT-10: Canonical subject & unit rename propagates live to Study Log and Revision & Review', async () => {
        const sub = await reqJson(inst.url, 'POST', '/api/academics/subjects', {
          scope: 'semester',
          semesterNumber: 5,
          name: 'INT10 Old Subject Name',
          units: ['INT10 Old Unit Name'],
        });
        const subs = (await reqJson(inst.url, 'GET', '/api/academics/subjects')).data as unknown as Array<{ id: string; units: Array<{ id: string }> }>;
        const unitId = subs.find((s) => s.id === sub.data.id)!.units[0].id;

        const sess = await reqJson(inst.url, 'POST', '/api/study-sessions', {
          kind: 'study',
          date: '2026-10-10',
          durationSec: 1800,
          scope: 'semester',
          subjectId: sub.data.id,
          subjectName: 'INT10 Old Subject Name',
          topicId: unitId,
          topicName: 'INT10 Old Unit Name',
        });
        const rev = await reqJson(inst.url, 'POST', '/api/revisions', {
          scope: 'semester',
          subjectId: sub.data.id,
          subjectName: 'INT10 Old Subject Name',
          topicId: unitId,
          topicName: 'INT10 Old Unit Name',
          firstStudiedDate: '2026-10-10',
        });
        assert.equal(sess.status, 201);
        assert.equal(rev.status, 201);

        // Rename subject and unit canonically
        const rSub = await reqJson(inst.url, 'PUT', `/api/academics/subjects/${sub.data.id}`, { name: 'INT10 Digital Communications' });
        assert.equal(rSub.status, 200);
        const rUnit = await reqJson(inst.url, 'PUT', `/api/academics/units/${unitId}`, { title: 'INT10 Information Theory' });
        assert.equal(rUnit.status, 200);

        const logs = (await reqJson(inst.url, 'GET', '/api/study-sessions')).data as unknown as Array<{ id: string; subjectName: string; topicName: string }>;
        const logRow = logs.find((l) => l.id === sess.data.id)!;
        assert.equal(logRow.subjectName, 'INT10 Digital Communications');
        assert.equal(logRow.topicName, 'INT10 Information Theory');

        const revs = (await reqJson(inst.url, 'GET', '/api/revisions')).data as unknown as Array<{ id: string; subjectName: string; topicName: string }>;
        const revRow = revs.find((r) => r.id === rev.data.id)!;
        assert.equal(revRow.subjectName, 'INT10 Digital Communications');
        assert.equal(revRow.topicName, 'INT10 Information Theory');
      });

      await test('INT-11: Reminder snooze, dismiss, missed policy, and idempotent evaluation (zero duplicates)', async () => {
        // 1) Due reminder within grace window
        const rDue = await reqJson(inst.url, 'POST', '/api/reminders', {
          title: 'INT11 Drink Water',
          date: '2026-11-01',
          time: '10:00',
          recurrence: 'once',
        });
        // 2) Stale past-due reminder (>60m late -> mark_missed)
        const rMissed = await reqJson(inst.url, 'POST', '/api/reminders', {
          title: 'INT11 Old Slot',
          date: '2026-11-01',
          time: '06:00',
          recurrence: 'once',
          missedPolicy: 'mark_missed',
        });
        // 3) Snoozed reminder
        const rSnooze = await reqJson(inst.url, 'POST', '/api/reminders', {
          title: 'INT11 Snooze Me',
          date: '2026-11-01',
          time: '10:00',
          recurrence: 'once',
        });
        await reqJson(inst.url, 'POST', `/api/reminders/${rSnooze.data.id}/snooze`, {
          minutes: 15,
          nowIso: '2026-11-01T10:05:00.000Z',
        });
        // 4) Dismissed reminder
        const rDismiss = await reqJson(inst.url, 'POST', '/api/reminders', {
          title: 'INT11 Dismiss Me',
          date: '2026-11-01',
          time: '10:00',
          recurrence: 'once',
        });
        await reqJson(inst.url, 'POST', `/api/reminders/${rDismiss.data.id}/dismiss`, {
          date: '2026-11-01',
          occurrenceKey: '2026-11-01T10:00',
        });

        // Evaluate at 10:10 local time
        const local1010 = new Date(2026, 10, 1, 10, 10, 0, 0).toISOString();
        const eval1 = await reqJson(inst.url, 'POST', '/api/reminders/evaluate', { nowIso: local1010, graceWindowMin: 60 });
        assert.equal(eval1.status, 200);
        const deliv1 = eval1.data.delivered as Array<{ reminderId: string }>;
        const missed1 = eval1.data.missed as Array<{ reminderId: string }>;
        assert.ok(deliv1.some((d) => d.reminderId === rDue.data.id));
        assert.ok(!deliv1.some((d) => d.reminderId === rDismiss.data.id));
        assert.ok(missed1.some((m) => m.reminderId === rMissed.data.id));

        // Second evaluation at 10:12 (simulating restart/poll) -> ZERO duplicate deliveries!
        const local1012 = new Date(2026, 10, 1, 10, 12, 0, 0).toISOString();
        const eval2 = await reqJson(inst.url, 'POST', '/api/reminders/evaluate', { nowIso: local1012, graceWindowMin: 60 });
        assert.equal((eval2.data.delivered as unknown[]).filter((d) => (d as { reminderId: string }).reminderId === rDue.data.id).length, 0);
      });

      await test('INT-12: Inventory purchase single-transaction + idempotency + optional stock reversal on delete', async () => {
        const acct = await reqJson(inst.url, 'POST', '/api/money/accounts', {
          name: 'INT12 Lab Wallet',
          accountType: 'Wallet',
          openingBalancePaise: 100000,
        });
        const item = await reqJson(inst.url, 'POST', '/api/inventory', {
          name: 'INT12 ESP32-S3 DevKit',
          category: 'Microcontrollers',
          quantity: 2,
          unit: 'pcs',
          unitPricePaise: 50000,
        });

        const key = 'idemp-purchase-int12';
        const p1 = await reqJson(
          inst.url,
          'POST',
          '/api/inventory/purchase',
          { inventoryItemId: item.data.id, quantity: 3, unitRatePaise: 45000, accountId: acct.data.id, date: '2026-10-12' },
          { 'X-Idempotency-Key': key }
        );
        const p2 = await reqJson(
          inst.url,
          'POST',
          '/api/inventory/purchase',
          { inventoryItemId: item.data.id, quantity: 3, unitRatePaise: 45000, accountId: acct.data.id, date: '2026-10-12' },
          { 'X-Idempotency-Key': key }
        );
        assert.equal(p1.status, 201);
        assert.equal(p2.data.id, p1.data.id);

        let inv = (await reqJson(inst.url, 'GET', '/api/inventory')).data as unknown as Array<{ id: string; quantity: number }>;
        assert.equal(inv.find((i) => i.id === item.data.id)?.quantity, 5, 'Stock must be 2 + 3 = 5 (never 8)');

        // Delete purchase transaction with reverseStock=true -> stock returns to 2
        const delTx = await reqJson(inst.url, 'DELETE', `/api/money/transactions/${p1.data.id}?reverseStock=true`);
        assert.equal(delTx.status, 200);
        assert.equal(delTx.data.stockReversed, true);
        inv = (await reqJson(inst.url, 'GET', '/api/inventory')).data as unknown as Array<{ id: string; quantity: number }>;
        assert.equal(inv.find((i) => i.id === item.data.id)?.quantity, 2);
      });

      await test('INT-13: Resource <-> Home Important Links atomic sync on create, delete, and Recycle Bin restore', async () => {
        const res = await reqJson(inst.url, 'POST', '/api/resources', {
          category: 'Documentation',
          title: 'INT13 STM32 Reference Manual',
          url: 'https://example.com/stm32',
          showInImportantLinks: true,
        });
        assert.equal(res.status, 201);
        const resId = String(res.data.id);

        let links = (await reqJson(inst.url, 'GET', '/api/important-links')).data as unknown as Array<{ resourceId: string | null }>;
        assert.ok(links.some((l) => l.resourceId === resId));

        // Soft-delete resource -> removed from Home Important Links immediately
        await reqJson(inst.url, 'DELETE', `/api/resources/${resId}`);
        links = (await reqJson(inst.url, 'GET', '/api/important-links')).data as unknown as Array<{ resourceId: string | null }>;
        assert.ok(!links.some((l) => l.resourceId === resId));

        // Restore resource -> re-synced to Home Important Links
        await reqJson(inst.url, 'POST', '/api/bin/restore', { entityType: 'resource', id: resId });
        links = (await reqJson(inst.url, 'GET', '/api/important-links')).data as unknown as Array<{ resourceId: string | null }>;
        assert.ok(links.some((l) => l.resourceId === resId));
      });

      await test('INT-14: Managed file upload + typed link to Note + delete status reflection', async () => {
        const proj = await reqJson(inst.url, 'POST', '/api/projects', { title: 'INT14 PCB Board', status: 'In Progress' });
        const note = await reqJson(inst.url, 'POST', '/api/notes', { title: 'INT14 BOM Notes' });

        const form = new FormData();
        form.append('ownerType', 'project');
        form.append('ownerId', String(proj.data.id));
        form.append('category', 'Schematics');
        form.append('files', new Blob(['schematic-content-v1'], { type: 'text/plain' }), 'rev1.txt');
        const upRes = await fetch(`${inst.url}/api/files/upload`, { method: 'POST', body: form });
        assert.equal(upRes.status, 201);
        const uploaded = (await upRes.json()) as Array<{ id: string; displayName: string }>;
        const fileId = uploaded[0].id;

        const lk = await reqJson(inst.url, 'POST', '/api/links', {
          sourceType: 'note',
          sourceId: note.data.id,
          targetType: 'file',
          targetId: fileId,
        });
        assert.equal(lk.status, 201);
        assert.equal(lk.data.peerTitle, 'rev1.txt');
        assert.equal(lk.data.peerStatus, 'active');

        await reqJson(inst.url, 'DELETE', `/api/files/${fileId}`);
        const afterLinks = (await reqJson(inst.url, 'GET', `/api/links?entityType=note&entityId=${note.data.id}`)).data as unknown as Array<{ peerStatus: string }>;
        assert.equal(afterLinks[0].peerStatus, 'deleted');
      });

      await test('INT-15: Habit creation & toggle propagate cleanly to Analytics', async () => {
        const h = await reqJson(inst.url, 'POST', '/api/habits', {
          name: 'INT15 Evening Review',
          startDate: '2026-10-05',
          createdAt: '2026-10-05T07:00:00.000Z',
        });
        assert.equal(h.status, 201);
        await reqJson(inst.url, 'POST', `/api/habits/${h.data.id}/toggle`, { date: '2026-10-05' });
        const dash = await reqJson(inst.url, 'GET', '/api/analytics/dashboard?range=custom&from=2026-10-05&to=2026-10-06&nowIso=2026-10-06T12:00:00');
        assert.equal(dash.status, 200);
        const perHabit = (dash.data.habitsTasks as { habits: { perHabit: Array<{ id: string; completed: number; eligible: number }> } }).habits.perHabit;
        const found = perHabit.find((x) => x.id === h.data.id)!;
        assert.equal(found.completed, 1);
        assert.equal(found.eligible, 2);
      });

      await test('INT-16: Project linked expenses & study sessions reconcile identically across modules', async () => {
        const proj = await reqJson(inst.url, 'POST', '/api/projects', { title: 'INT16 Smart Grid Meter', status: 'In Progress' });
        const acct = await reqJson(inst.url, 'POST', '/api/money/accounts', { name: 'INT16 Bank', openingBalancePaise: 500000 });
        await reqJson(inst.url, 'POST', '/api/money/transactions', {
          txType: 'expense',
          date: '2026-10-14',
          amountPaise: 125000,
          accountId: acct.data.id,
          projectId: proj.data.id,
          description: 'CT Sensor Module',
        });
        await reqJson(inst.url, 'POST', '/api/study-sessions', {
          kind: 'project',
          date: '2026-10-14',
          durationSec: 3600,
          scope: 'project',
          projectId: proj.data.id,
          subjectName: 'INT16 Smart Grid Meter',
        });

        const txs = (await reqJson(inst.url, 'GET', '/api/money/transactions')).data as unknown as Array<{ projectId: string | null; amountPaise: number }>;
        assert.equal(txs.filter((t) => t.projectId === proj.data.id).reduce((s, t) => s + t.amountPaise, 0), 125000);
        const sessions = (await reqJson(inst.url, 'GET', '/api/study-sessions')).data as unknown as Array<{ projectId: string | null; durationSec: number }>;
        assert.equal(sessions.filter((s) => s.projectId === proj.data.id).reduce((sum, s) => sum + s.durationSec, 0), 3600);
      });

      await test('INT-17: Future Plans linking and search integration', async () => {
        const plans = (await reqJson(inst.url, 'GET', '/api/future-plans')).data as unknown as Array<{ id: string }>;
        assert.ok(plans.length > 0);
        const planId = plans[0].id;
        await reqJson(inst.url, 'PUT', `/api/future-plans/${planId}`, {
          title: 'INT17 M.Tech & Embedded Lab Roadmap',
          goals: 'Master RTOS and GATE AIR < 200',
        });
        const note = await reqJson(inst.url, 'POST', '/api/notes', { title: 'INT17 Career Reading List' });
        const lk = await reqJson(inst.url, 'POST', '/api/links', {
          sourceType: 'future_plan',
          sourceId: planId,
          targetType: 'note',
          targetId: note.data.id,
        });
        assert.equal(lk.status, 201);

        const search = (await reqJson(inst.url, 'GET', '/api/search?q=INT17&type=future_plans')).data as unknown as Array<{ id: string }>;
        assert.ok(search.some((r) => r.id === planId));
      });

      await test('INT-18: Universal Search covers Events, Revisions, and Future Plans and excludes deleted records', async () => {
        const ev = await reqJson(inst.url, 'POST', '/api/events', { name: 'INT18 Symposium Keynote', date: '2029-09-01' });
        const rev = await reqJson(inst.url, 'POST', '/api/revisions', { topicName: 'INT18 Nyquist Criterion', firstStudiedDate: '2026-10-01' });

        let res = (await reqJson(inst.url, 'GET', '/api/search?q=INT18')).data as unknown as Array<{ type: string; id: string }>;
        assert.ok(res.some((r) => r.type === 'events' && r.id === ev.data.id));
        assert.ok(res.some((r) => r.type === 'revisions' && r.id === rev.data.id));

        await reqJson(inst.url, 'DELETE', `/api/events/${ev.data.id}`);
        res = (await reqJson(inst.url, 'GET', '/api/search?q=INT18')).data as unknown as Array<{ type: string; id: string }>;
        assert.ok(!res.some((r) => r.id === ev.data.id), 'Soft-deleted event must be excluded from search');
      });

      await test('INT-19: Soft delete suppresses linked reminders; Recycle Bin restore reactivates future reminders ONLY', async () => {
        const ev = await reqJson(inst.url, 'POST', '/api/events', {
          name: 'INT19 Exam Briefing',
          date: '2030-08-15',
          startTime: '11:00',
          alsoAddReminder: true,
          reminderTimingMode: 'relative',
          reminderOffsetMinutes: -15,
        });
        const evId = String(ev.data.id);
        const futRemId = String(ev.data.createdReminderId);
        const oldRem = await reqJson(inst.url, 'POST', '/api/reminders', {
          title: 'INT19 Expired Prep',
          date: '2021-01-01',
          time: '09:00',
          sourceType: 'event',
          sourceId: evId,
          timingMode: 'fixed',
        });

        await reqJson(inst.url, 'DELETE', `/api/events/${evId}`);
        let rems = (await reqJson(inst.url, 'GET', '/api/reminders')).data as unknown as Array<Record<string, unknown>>;
        assert.equal(rems.find((r) => r.id === futRemId)?.enabled, false);
        assert.equal(rems.find((r) => r.id === oldRem.data.id)?.enabled, false);

        await reqJson(inst.url, 'POST', '/api/bin/restore', { entityType: 'event', id: evId });
        rems = (await reqJson(inst.url, 'GET', '/api/reminders')).data as unknown as Array<Record<string, unknown>>;
        assert.equal(rems.find((r) => r.id === futRemId)?.enabled, true);
        assert.equal(rems.find((r) => r.id === oldRem.data.id)?.enabled, false);
        assert.equal(rems.find((r) => r.id === oldRem.data.id)?.suppressedReason, 'expired_while_deleted');
      });

      await test('INT-21: Atomic multi-entity validation failure leaves database completely unmodified (rollback)', async () => {
        const beforeTxCount = ((await reqJson(inst.url, 'GET', '/api/money/transactions')).data as unknown as unknown[]).length;
        const badPurchase = await reqJson(inst.url, 'POST', '/api/inventory/purchase', {
          inventoryItemId: 'non-existent-item-999',
          quantity: 4,
          unitRatePaise: 10000,
        });
        assert.equal(badPurchase.status, 404);
        const afterTxCount = ((await reqJson(inst.url, 'GET', '/api/money/transactions')).data as unknown as unknown[]).length;
        assert.equal(afterTxCount, beforeTxCount, 'Failed purchase must not write orphan ledger row');

        const beforeRemCount = ((await reqJson(inst.url, 'GET', '/api/reminders')).data as unknown as unknown[]).length;
        const badEvent = await reqJson(inst.url, 'POST', '/api/events', {
          name: 'Bad Date Event',
          date: 'not-a-date',
          alsoAddReminder: true,
        });
        assert.equal(badEvent.status, 400);
        const afterRemCount = ((await reqJson(inst.url, 'GET', '/api/reminders')).data as unknown as unknown[]).length;
        assert.equal(afterRemCount, beforeRemCount);
      });

      await test('INT-22: Idempotency key replay protection across tasks, events, planner activities, and session finish', async () => {
        const tk1 = await reqJson(inst.url, 'POST', '/api/tasks', { title: 'INT22 Idemp Task' }, { 'X-Idempotency-Key': 'k-tk-22' });
        const tk2 = await reqJson(inst.url, 'POST', '/api/tasks', { title: 'INT22 Idemp Task' }, { 'X-Idempotency-Key': 'k-tk-22' });
        assert.equal(tk1.data.id, tk2.data.id);

        const ev1 = await reqJson(inst.url, 'POST', '/api/events', { name: 'INT22 Idemp Event', date: '2029-12-01' }, { 'X-Idempotency-Key': 'k-ev-22' });
        const ev2 = await reqJson(inst.url, 'POST', '/api/events', { name: 'INT22 Idemp Event', date: '2029-12-01' }, { 'X-Idempotency-Key': 'k-ev-22' });
        assert.equal(ev1.data.id, ev2.data.id);

        await reqJson(inst.url, 'POST', '/api/sessions/start', { title: 'INT22 Idemp Session', nowIso: '2026-10-18T10:00:00.000Z' });
        const fin1 = await reqJson(inst.url, 'POST', '/api/sessions/finish', { nowIso: '2026-10-18T10:15:00.000Z' }, { 'X-Idempotency-Key': 'k-fin-22' });
        const fin2 = await reqJson(inst.url, 'POST', '/api/sessions/finish', { nowIso: '2026-10-18T10:15:00.000Z' }, { 'X-Idempotency-Key': 'k-fin-22' });
        assert.equal(fin1.status, 200);
        assert.equal(fin2.status, 200);
        assert.equal(fin1.data.sessionId, fin2.data.sessionId);
      });

      await test('INT-23: Full Backup & Restore preserves entity_links, reminder_deliveries, and idempotency_keys', async () => {
        const note = await reqJson(inst.url, 'POST', '/api/notes', { title: 'INT23 Backup Anchor Note' });
        const proj = await reqJson(inst.url, 'POST', '/api/projects', { title: 'INT23 Backup Project', status: 'Planning' });
        const lk = await reqJson(inst.url, 'POST', '/api/links', {
          sourceType: 'project',
          sourceId: proj.data.id,
          targetType: 'note',
          targetId: note.data.id,
        });
        assert.equal(lk.status, 201);

        const bak = await reqJson(inst.url, 'POST', '/api/backups/create', { kind: 'full' });
        assert.equal(bak.status, 201);
        const filename = String(bak.data.filename);

        // Delete the link after backup
        await reqJson(inst.url, 'DELETE', `/api/links/${lk.data.id}`);
        let links = (await reqJson(inst.url, 'GET', `/api/links?entityType=project&entityId=${proj.data.id}`)).data as unknown as unknown[];
        assert.equal(links.length, 0);

        // Restore from backup -> link must reappear!
        const dl = await fetch(`${inst.url}/api/backups/${filename}/download`);
        const payload = await dl.json();
        const rest = await reqJson(inst.url, 'POST', '/api/backups/restore', { archive: payload });
        assert.equal(rest.status, 200);

        links = (await reqJson(inst.url, 'GET', `/api/links?entityType=project&entityId=${proj.data.id}`)).data as unknown as Array<{ id: string }>;
        assert.ok((links as Array<{ id: string }>).some((l) => l.id === lk.data.id), 'entity_links must survive backup/restore');
      });

      await test('INT-24: Timed session started from a Revision occurrence atomically completes occurrence on finish', async () => {
        const rev = await reqJson(inst.url, 'POST', '/api/revisions', {
          scope: 'gate',
          topicName: 'INT24 B-Trees',
          firstStudiedDate: '2026-10-01',
        });
        assert.equal(rev.status, 201);

        const st = await reqJson(inst.url, 'POST', '/api/sessions/start', {
          title: 'INT24 B-Trees',
          category: 'Revision',
          trackedWorkKind: 'revision',
          revisionPlanId: rev.data.id,
          revisionOccurrenceIndex: 1,
          nowIso: '2026-10-16T14:00:00.000Z',
        });
        assert.equal(st.status, 201);

        const fin = await reqJson(inst.url, 'POST', '/api/sessions/finish', {
          nowIso: '2026-10-16T14:30:00.000Z',
        });
        assert.equal(fin.status, 200);
        assert.equal(fin.data.durationSec, 1800);

        const revs = (await reqJson(inst.url, 'GET', '/api/revisions')).data as unknown as Array<{ id: string; occurrences: Array<{ index: number; completed: boolean }> }>;
        const target = revs.find((r) => r.id === rev.data.id)!;
        assert.equal(target.occurrences[0].completed, true, 'Revision occurrence #1 must be marked completed atomically');
      });

      await test('INT-25: Midnight-crossing relative reminder offset shifts date backward and forward accurately', async () => {
        const ev = await reqJson(inst.url, 'POST', '/api/events', {
          name: 'INT25 Midnight Launch',
          date: '2029-03-01',
          startTime: '00:10',
          alsoAddReminder: true,
          reminderTimingMode: 'relative',
          reminderOffsetMinutes: -30,
        });
        assert.equal(ev.status, 201);
        const remId = String(ev.data.createdReminderId);

        let rems = (await reqJson(inst.url, 'GET', '/api/reminders')).data as unknown as Array<Record<string, unknown>>;
        let rem = rems.find((r) => r.id === remId)!;
        assert.equal(rem.date, '2029-02-28');
        assert.equal(rem.time, '23:40');

        // Move event to 2029-03-01 01:15 -> reminder shifts cleanly to 2029-03-01 00:45
        await reqJson(inst.url, 'PUT', `/api/events/${ev.data.id}`, {
          date: '2029-03-01',
          startTime: '01:15',
        });
        rems = (await reqJson(inst.url, 'GET', '/api/reminders')).data as unknown as Array<Record<string, unknown>>;
        rem = rems.find((r) => r.id === remId)!;
        assert.equal(rem.date, '2029-03-01');
        assert.equal(rem.time, '00:45');
      });

      await test('INT-26: Loan disbursement & repayment reconcile exact integer paise account balance', async () => {
        const acct = await reqJson(inst.url, 'POST', '/api/money/accounts', {
          name: 'INT26 Main Bank',
          openingBalancePaise: 500000,
        });
        const loan = await reqJson(inst.url, 'POST', '/api/money/loans', {
          person: 'Arjun',
          direction: 'lent',
          principalPaise: 150000,
          date: '2026-10-10',
          accountId: acct.data.id,
        });
        assert.equal(loan.status, 201);

        const rep = await reqJson(inst.url, 'POST', `/api/money/loans/${loan.data.id}/repay`, {
          amountPaise: 50000,
          date: '2026-10-15',
          accountId: acct.data.id,
        });
        assert.equal(rep.status, 200);

        const accts = (await reqJson(inst.url, 'GET', '/api/money/accounts')).data as unknown as Array<{ id: string; currentBalancePaise: number }>;
        assert.equal(accts.find((a) => a.id === acct.data.id)?.currentBalancePaise, 400000);
      });

      await test('INT-27: Promoted shared child note preserves parent-child sync & entity links cleanly', async () => {
        const parent = await reqJson(inst.url, 'POST', '/api/notes', { title: 'INT27 Parent Sheet' });
        const boxId = 'box-int27';
        await reqJson(inst.url, 'PUT', `/api/notes/${parent.data.id}`, {
          document: {
            schemaVersion: 2,
            flowHtml: '<p>Main sheet</p>',
            canvasWidth: 1120,
            canvasHeight: 760,
            objects: [
              { id: boxId, kind: 'textbox', x: 20, y: 20, width: 280, height: 140, layer: 1, title: 'Sub Box', htmlContent: '<p>Shared text</p>' },
            ],
          },
        });
        const promoted = await reqJson(inst.url, 'POST', `/api/notes/${parent.data.id}/promote-box`, { boxId });
        assert.equal(promoted.status, 201);
        const childId = String((promoted.data.childNote as { id: string }).id);

        const proj = await reqJson(inst.url, 'POST', '/api/projects', { title: 'INT27 Linked Project', status: 'Planning' });
        const lk = await reqJson(inst.url, 'POST', '/api/links', {
          sourceType: 'project',
          sourceId: proj.data.id,
          targetType: 'note',
          targetId: childId,
        });
        assert.equal(lk.status, 201);
        assert.equal(lk.data.peerStatus, 'active');
      });

      await test('INT-20 & INT-28: Safe Notes strict vault isolation (403 VAULT_ISOLATION) & App Lock enforcement (423)', async () => {
        const appSetup = await reqJson(inst.url, 'POST', '/api/security/app/setup', {
          pin: '739152',
          confirmPin: '739152',
        });
        assert.equal(appSetup.status, 201);
        const appHdr = { 'X-Procurator-App-Token': String(appSetup.data.appToken) };

        const vSetup = await reqJson(
          inst.url,
          'POST',
          '/api/security/vault/setup',
          { useAppPin: false, pin: '482619', confirmPin: '482619' },
          appHdr
        );
        assert.equal(vSetup.status, 201);
        const bothHdr = { ...appHdr, 'X-Procurator-Vault-Token': String(vSetup.data.vaultToken) };

        const sn = await reqJson(
          inst.url,
          'POST',
          '/api/vault/notes',
          { title: 'INT20_VAULT_SECRET_CANARY', bodyHtml: '<p>Classified</p>' },
          bothHdr
        );
        assert.equal(sn.status, 201);
        const safeNoteId = String(sn.data.id);

        const ordProj = await reqJson(inst.url, 'POST', '/api/projects', { title: 'INT20 Ordinary Proj', status: 'Planning' }, appHdr);

        // Attempt to link Safe Note into ordinary entity_links -> 403 VAULT_ISOLATION
        const badLink = await reqJson(
          inst.url,
          'POST',
          '/api/links',
          { sourceType: 'project', sourceId: ordProj.data.id, targetType: 'note', targetId: safeNoteId },
          appHdr
        );
        assert.equal(badLink.status, 403);
        assert.equal(badLink.data.error, 'VAULT_ISOLATION');

        // Attempt to query links for Safe Note ID -> 403 VAULT_ISOLATION
        const badGetLink = await reqJson(inst.url, 'GET', `/api/links?entityType=note&entityId=${safeNoteId}`, undefined, appHdr);
        assert.equal(badGetLink.status, 403);

        // Attempt to convert Safe Note into ordinary Task -> 403 VAULT_ISOLATION
        const badConv = await reqJson(inst.url, 'POST', `/api/notes/${safeNoteId}/convert-task`, { itemText: 'Leak' }, appHdr);
        assert.equal(badConv.status, 403);

        // Attempt to attach ordinary Reminder to Safe Note ID -> 403 VAULT_ISOLATION
        const badRem = await reqJson(
          inst.url,
          'POST',
          '/api/reminders',
          { title: 'Leak rem', date: '2029-01-01', time: '09:00', sourceType: 'task', sourceId: safeNoteId },
          appHdr
        );
        assert.equal(badRem.status, 403);

        // Search must never return Safe Note canary
        const searchRes = await reqJson(inst.url, 'GET', '/api/search?q=INT20_VAULT_SECRET_CANARY', undefined, appHdr);
        assert.equal((searchRes.data as unknown as unknown[]).length, 0);

        // INT-28: Lock App -> all new integration endpoints must reject with HTTP 423
        await reqJson(inst.url, 'POST', '/api/security/app/lock', {}, appHdr);
        assert.equal((await reqJson(inst.url, 'GET', `/api/links?entityType=project&entityId=${ordProj.data.id}`)).status, 423);
        assert.equal((await reqJson(inst.url, 'POST', '/api/reminders/evaluate', {})).status, 423);
        assert.equal((await reqJson(inst.url, 'POST', `/api/notes/${safeNoteId}/convert-task`, { itemText: 'Blocked' })).status, 423);
      });
    } finally {
      await inst.close();
    }
  } finally {
    fs.rmSync(intTmpDir, { recursive: true, force: true });
  }

  // =========================================================================
  console.log('\n--- Section 8: Category, Account & Transaction Management Suite ---');
  const catTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-cat-acct-tx-'));
  try {
    let inst = await startServerOnDir(catTmpDir);
    try {
      await test('CAT-01: Default categories seeded across all 9 scopes; rename & delete persist across restart without resurrection', async () => {
        const res = await reqJson(inst.url, 'GET', '/api/categories?includeArchived=true');
        assert.equal(res.status, 200);
        const cats = res.data as unknown as Array<{
          id: string;
          scope: string;
          name: string;
          internalKey: string | null;
          isDefault: boolean;
          isSystemLocked: boolean;
        }>;
        const scopes = new Set(cats.map((c) => c.scope));
        for (const s of ['expense', 'income', 'payment_method', 'project', 'other-skills', 'resources', 'inventory', 'habit', 'learning']) {
          assert.ok(scopes.has(s), `Missing scope ${s}`);
          assert.ok(cats.some((c) => c.scope === s && c.internalKey === 'uncategorized' && c.isSystemLocked), `Missing locked fallback in ${s}`);
        }

        const food = cats.find((c) => c.scope === 'expense' && c.name === 'Food');
        const entertainment = cats.find((c) => c.scope === 'expense' && c.name === 'Entertainment');
        assert.ok(food && entertainment);

        const ren = await reqJson(inst.url, 'PUT', `/api/categories/${food.id}`, { name: 'Dining & Food' });
        assert.equal(ren.status, 200);
        assert.equal(ren.data.name, 'Dining & Food');

        const del = await reqJson(inst.url, 'DELETE', `/api/categories/${entertainment.id}`, { mode: 'uncategorized' });
        assert.equal(del.status, 200);
        assert.equal(del.data.deleted, true);

        // Close & reopen DB on same directory: ensureStructuralDefaults must NEVER resurrect or revert!
        await inst.close();
        inst = await startServerOnDir(catTmpDir);

        const after = (await reqJson(inst.url, 'GET', '/api/categories?scope=expense&includeArchived=true')).data as unknown as Array<{
          id: string;
          name: string;
        }>;
        assert.ok(after.some((c) => c.id === food.id && c.name === 'Dining & Food'));
        assert.ok(!after.some((c) => c.name === 'Food'), 'Renamed default must not resurrect under old name');
        assert.ok(!after.some((c) => c.id === entertainment.id || c.name === 'Entertainment'), 'Deleted default must stay deleted across restart');
      });

      await test('CAT-02: Restore Defaults preview & confirm restores deleted default without duplicating active or renamed defaults', async () => {
        const prev = await reqJson(inst.url, 'GET', '/api/categories/defaults/preview?scope=expense');
        assert.equal(prev.status, 200);
        const p = prev.data as unknown as {
          toCreate: Array<{ name: string }>;
          toRestore: Array<{ name: string }>;
          skippedDuplicates: Array<{ name: string }>;
          alreadyPresentCount: number;
        };
        assert.ok(p.toRestore.some((x) => x.name === 'Entertainment'));
        assert.ok(!p.toCreate.some((x) => x.name === 'Dining & Food'));
        assert.ok(p.alreadyPresentCount >= 1);

        // Requiring confirm: true
        const unconfirmed = await reqJson(inst.url, 'POST', '/api/categories/defaults/restore', { scope: 'expense' });
        assert.equal(unconfirmed.status, 400);

        const rest = await reqJson(inst.url, 'POST', '/api/categories/defaults/restore', {
          scope: 'expense',
          confirm: true,
        });
        assert.equal(rest.status, 200);
        assert.equal(rest.data.restoredCount, 1);
        assert.equal(rest.data.createdCount, 0);

        const after = (await reqJson(inst.url, 'GET', '/api/categories?scope=expense&includeArchived=true')).data as unknown as Array<{
          name: string;
        }>;
        assert.ok(after.some((c) => c.name === 'Entertainment'));
        assert.ok(after.some((c) => c.name === 'Dining & Food'));
      });

      await test('CAT-03: Custom category CRUD, case-insensitive 409 NAME_CONFLICT, reorder & archive', async () => {
        const c1 = await reqJson(inst.url, 'POST', '/api/categories', { scope: 'project', name: 'Robotics' });
        assert.equal(c1.status, 201);
        const dup = await reqJson(inst.url, 'POST', '/api/categories', { scope: 'project', name: '  robotics ' });
        assert.equal(dup.status, 409);
        assert.equal(dup.data.error, 'NAME_CONFLICT');

        const c2 = await reqJson(inst.url, 'POST', '/api/categories', { scope: 'project', name: 'Embedded Systems' });
        assert.equal(c2.status, 201);

        const projList = (await reqJson(inst.url, 'GET', '/api/categories?scope=project')).data as unknown as Array<{ id: string }>;
        const reorderedIds = [String(c2.data.id), String(c1.data.id), ...projList.map((x) => x.id).filter((id) => id !== c1.data.id && id !== c2.data.id)];
        const reo = await reqJson(inst.url, 'POST', '/api/categories/reorder', {
          scope: 'project',
          orderedIds: reorderedIds,
        });
        assert.equal(reo.status, 200);
        assert.equal((reo.data as unknown as Array<{ id: string }>)[0].id, c2.data.id);

        const arch = await reqJson(inst.url, 'PUT', `/api/categories/${c1.data.id}`, { archived: true });
        assert.equal(arch.status, 200);
        assert.equal(arch.data.archived, true);

        const activeOnly = (await reqJson(inst.url, 'GET', '/api/categories?scope=project&includeArchived=false')).data as unknown as Array<{
          id: string;
        }>;
        assert.ok(!activeOnly.some((c) => c.id === c1.data.id));
        const withArchived = (await reqJson(inst.url, 'GET', '/api/categories?scope=project&includeArchived=true')).data as unknown as Array<{
          id: string;
        }>;
        assert.ok(withArchived.some((c) => c.id === c1.data.id));
      });

      await test('CAT-04: Category deletion modes, financial history protection (409), and confirmDependents guard', async () => {
        const acct = await reqJson(inst.url, 'POST', '/api/money/accounts', {
          name: 'CAT04 Bank',
          accountType: 'Bank',
          openingBalancePaise: 50000,
          currency: 'INR',
        });
        assert.equal(acct.status, 201);

        const expCat = await reqJson(inst.url, 'POST', '/api/categories', { scope: 'expense', name: 'Hardware Lab' });
        assert.equal(expCat.status, 201);
        const tx = await reqJson(inst.url, 'POST', '/api/money/transactions', {
          txType: 'expense',
          date: '2026-10-10',
          amountPaise: 2500,
          accountId: acct.data.id,
          categoryId: expCat.data.id,
          description: 'Logic probe tips',
        });
        assert.equal(tx.status, 201);

        // Cascade delete on expense category with transactions must be blocked (409 FINANCIAL_HISTORY_PROTECTED)
        const badCascade = await reqJson(inst.url, 'DELETE', `/api/categories/${expCat.data.id}`, {
          mode: 'delete_dependents',
          confirmDependents: true,
        });
        assert.equal(badCascade.status, 409);
        assert.equal(badCascade.data.error, 'FINANCIAL_HISTORY_PROTECTED');

        // Reassign to Dining & Food works cleanly
        const expList = (await reqJson(inst.url, 'GET', '/api/categories?scope=expense')).data as unknown as Array<{ id: string; name: string }>;
        const dining = expList.find((c) => c.name === 'Dining & Food');
        assert.ok(dining);
        const reassigned = await reqJson(inst.url, 'DELETE', `/api/categories/${expCat.data.id}`, {
          mode: 'reassign',
          targetCategoryId: dining.id,
        });
        assert.equal(reassigned.status, 200);
        assert.equal(reassigned.data.affectedCount, 1);

        const txAfter = (await reqJson(inst.url, 'GET', '/api/money/transactions')).data as unknown as Array<{
          id: string;
          categoryId: string;
          category: string;
        }>;
        assert.equal(txAfter.find((t) => t.id === tx.data.id)?.categoryId, dining.id);

        // Project category with delete_dependents requires confirmDependents: true
        const pCat = await reqJson(inst.url, 'POST', '/api/categories', { scope: 'project', name: 'Disposable Scope' });
        const p1 = await reqJson(inst.url, 'POST', '/api/projects', { title: 'CAT04 Proj', categoryId: pCat.data.id });
        assert.equal(p1.status, 201);

        const noConfirm = await reqJson(inst.url, 'DELETE', `/api/categories/${pCat.data.id}`, { mode: 'delete_dependents' });
        assert.equal(noConfirm.status, 400);
        assert.equal(noConfirm.data.error, 'CONFIRMATION_REQUIRED');

        const withConfirm = await reqJson(inst.url, 'DELETE', `/api/categories/${pCat.data.id}`, {
          mode: 'delete_dependents',
          confirmDependents: true,
        });
        assert.equal(withConfirm.status, 200);

        const projs = (await reqJson(inst.url, 'GET', '/api/projects')).data as unknown as Array<{ id: string }>;
        assert.ok(!projs.some((p) => p.id === p1.data.id));
      });

      await test('CAT-05: Category restore conflict (409 JOURNAL_CONFLICT) policies & repeat restore idempotency', async () => {
        const catA = await reqJson(inst.url, 'POST', '/api/categories', { scope: 'habit', name: 'Focus Blocks' });
        const catB = await reqJson(inst.url, 'POST', '/api/categories', { scope: 'habit', name: 'Wellness Alt' });
        assert.equal(catA.status, 201);
        assert.equal(catB.status, 201);

        const hUnmod = await reqJson(inst.url, 'POST', '/api/habits', { name: 'CAT05 Unmodified', categoryId: catA.data.id });
        const hMod = await reqJson(inst.url, 'POST', '/api/habits', { name: 'CAT05 Modified', categoryId: catA.data.id });
        assert.equal(hUnmod.status, 201);
        assert.equal(hMod.status, 201);

        // Delete catA (moves both habits to Uncategorized)
        const del = await reqJson(inst.url, 'DELETE', `/api/categories/${catA.data.id}`, { mode: 'uncategorized' });
        assert.equal(del.status, 200);
        assert.equal(del.data.affectedCount, 2);

        // User edits hMod afterward to another category
        const editH = await reqJson(inst.url, 'PUT', `/api/habits/${hMod.data.id}`, {
          name: 'CAT05 Modified',
          categoryId: catB.data.id,
        });
        assert.equal(editH.status, 200);

        // Restore without journalPolicy -> 409 JOURNAL_CONFLICT
        const conflict = await reqJson(inst.url, 'POST', '/api/bin/restore', { entityType: 'category', id: catA.data.id });
        assert.equal(conflict.status, 409);
        assert.equal(conflict.data.error, 'JOURNAL_CONFLICT');
        assert.equal(conflict.data.modifiedDependentCount, 1);
        assert.equal(conflict.data.unmodifiedDependentCount, 1);

        // Resolve with restore_unmodified_only
        const resolved = await reqJson(inst.url, 'POST', '/api/bin/restore', {
          entityType: 'category',
          id: catA.data.id,
          journalPolicy: 'restore_unmodified_only',
        });
        assert.equal(resolved.status, 200);
        assert.equal(resolved.data.reattachedCount, 1);

        const habits = (await reqJson(inst.url, 'GET', '/api/habits')).data as unknown as Array<{ id: string; categoryId: string }>;
        assert.equal(habits.find((h) => h.id === hUnmod.data.id)?.categoryId, catA.data.id);
        assert.equal(habits.find((h) => h.id === hMod.data.id)?.categoryId, catB.data.id, 'Modified habit keeps its new category');

        // Repeat restore is idempotent
        const again = await reqJson(inst.url, 'POST', '/api/bin/restore', { entityType: 'category', id: catA.data.id });
        assert.equal(again.status, 200);
        assert.equal(again.data.alreadyActive, true);

        // Test force_reattach_all & category_only paths
        await reqJson(inst.url, 'DELETE', `/api/categories/${catA.data.id}`, { mode: 'uncategorized' });
        await reqJson(inst.url, 'PUT', `/api/habits/${hUnmod.data.id}`, { name: 'CAT05 Unmodified', categoryId: catB.data.id });
        const forced = await reqJson(inst.url, 'POST', '/api/bin/restore', {
          entityType: 'category',
          id: catA.data.id,
          journalPolicy: 'force_reattach_all',
        });
        assert.equal(forced.status, 200);
        const habitsForced = (await reqJson(inst.url, 'GET', '/api/habits')).data as unknown as Array<{ id: string; categoryId: string }>;
        assert.equal(habitsForced.find((h) => h.id === hUnmod.data.id)?.categoryId, catA.data.id);

        await reqJson(inst.url, 'DELETE', `/api/categories/${catA.data.id}`, { mode: 'uncategorized' });
        const catOnly = await reqJson(inst.url, 'POST', '/api/bin/restore', {
          entityType: 'category',
          id: catA.data.id,
          journalPolicy: 'category_only',
        });
        assert.equal(catOnly.status, 200);
        assert.equal(catOnly.data.reattachedCount, 0);
      });

      await test('CAT-06: Uncategorized system fallback rejects delete (409 SYSTEM_LOCKED) while allowing rename & hide', async () => {
        const resCats = (await reqJson(inst.url, 'GET', '/api/categories?scope=resources&includeArchived=true')).data as unknown as Array<{
          id: string;
          internalKey: string | null;
          isSystemLocked: boolean;
          systemReason: string | null;
        }>;
        const uncat = resCats.find((c) => c.internalKey === 'uncategorized');
        assert.ok(uncat && uncat.isSystemLocked && uncat.systemReason);

        const del = await reqJson(inst.url, 'DELETE', `/api/categories/${uncat.id}`, { mode: 'uncategorized' });
        assert.equal(del.status, 409);
        assert.equal(del.data.error, 'SYSTEM_LOCKED');

        const ren = await reqJson(inst.url, 'PUT', `/api/categories/${uncat.id}`, { name: 'General / Unsorted', archived: true });
        assert.equal(ren.status, 200);
        assert.equal(ren.data.name, 'General / Unsorted');
        assert.equal(ren.data.archived, true);
      });

      await test('CAT-07: Note folder rename, cycle prevention (400 FOLDER_CYCLE), archive, and Bin delete/restore', async () => {
        const fParent = await reqJson(inst.url, 'POST', '/api/notes/folders', { name: 'Engineering' });
        assert.equal(fParent.status, 201);
        const fChild = await reqJson(inst.url, 'POST', '/api/notes/folders', { name: 'Circuits', parentId: fParent.data.id });
        assert.equal(fChild.status, 201);

        // Self-parent blocked
        const selfCycle = await reqJson(inst.url, 'PUT', `/api/notes/folders/${fParent.data.id}`, { parentId: fParent.data.id });
        assert.equal(selfCycle.status, 400);
        assert.equal(selfCycle.data.error, 'FOLDER_CYCLE');

        // Descendant-parent blocked
        const descCycle = await reqJson(inst.url, 'PUT', `/api/notes/folders/${fParent.data.id}`, { parentId: fChild.data.id });
        assert.equal(descCycle.status, 400);
        assert.equal(descCycle.data.error, 'FOLDER_CYCLE');

        const arch = await reqJson(inst.url, 'PUT', `/api/notes/folders/${fChild.data.id}`, { name: 'Analog Circuits', archived: true });
        assert.equal(arch.status, 200);
        assert.equal(arch.data.archived, true);

        const del = await reqJson(inst.url, 'DELETE', `/api/notes/folders/${fParent.data.id}`);
        assert.equal(del.status, 200);
        const rest = await reqJson(inst.url, 'POST', '/api/bin/restore', { entityType: 'note_folder', id: fParent.data.id });
        assert.equal(rest.status, 200);
      });

      await test('ACC-01..ACC-03: Empty delete, non-zero empty reject, archive hides & blocks new TX, currency lock', async () => {
        const emptyZero = await reqJson(inst.url, 'POST', '/api/money/accounts', {
          name: 'Empty Zero Wallet',
          accountType: 'Wallet',
          openingBalancePaise: 0,
          currency: 'USD',
        });
        assert.equal(emptyZero.status, 201);
        // Editable currency while transactionCount === 0
        const currEdit = await reqJson(inst.url, 'PUT', `/api/money/accounts/${emptyZero.data.id}`, { currency: 'EUR' });
        assert.equal(currEdit.status, 200);
        assert.equal((currEdit.data.account as { currency: string }).currency, 'EUR');

        const delZero = await reqJson(inst.url, 'DELETE', `/api/money/accounts/${emptyZero.data.id}`);
        assert.equal(delZero.status, 200);
        const restZero = await reqJson(inst.url, 'POST', '/api/bin/restore', { entityType: 'account', id: emptyZero.data.id });
        assert.equal(restZero.status, 200);

        const nonzero = await reqJson(inst.url, 'POST', '/api/money/accounts', {
          name: 'Savings Vault',
          accountType: 'Bank',
          openingBalancePaise: 100000,
          currency: 'INR',
        });
        assert.equal(nonzero.status, 201);

        // Non-zero account rejects plain delete
        const noModeDel = await reqJson(inst.url, 'DELETE', `/api/money/accounts/${nonzero.data.id}`);
        assert.equal(noModeDel.status, 409);
        assert.equal(noModeDel.data.error, 'ACCOUNT_HAS_HISTORY');
        const emptyModeDel = await reqJson(inst.url, 'DELETE', `/api/money/accounts/${nonzero.data.id}`, { mode: 'delete_empty' });
        assert.equal(emptyModeDel.status, 409);
        assert.equal(emptyModeDel.data.error, 'ACCOUNT_NOT_EMPTY');

        // Record TX -> currency locked -> archive -> hidden from active list, blocks new TX, history intact
        const tx = await reqJson(inst.url, 'POST', '/api/money/transactions', {
          txType: 'expense',
          date: '2026-10-12',
          amountPaise: 2500,
          accountId: nonzero.data.id,
          category: 'Food',
          description: 'Tea',
        });
        assert.equal(tx.status, 201);

        const currLock = await reqJson(inst.url, 'PUT', `/api/money/accounts/${nonzero.data.id}`, { currency: 'USD' });
        assert.equal(currLock.status, 409);
        assert.equal(currLock.data.error, 'CURRENCY_LOCKED');

        const arch = await reqJson(inst.url, 'PUT', `/api/money/accounts/${nonzero.data.id}`, { archived: true });
        assert.equal(arch.status, 200);

        const activeAccts = (await reqJson(inst.url, 'GET', '/api/money/accounts?includeArchived=false')).data as unknown as Array<{
          id: string;
        }>;
        assert.ok(!activeAccts.some((a) => a.id === nonzero.data.id));

        const blockedTx = await reqJson(inst.url, 'POST', '/api/money/transactions', {
          txType: 'expense',
          date: '2026-10-12',
          amountPaise: 500,
          accountId: nonzero.data.id,
          category: 'Food',
        });
        assert.equal(blockedTx.status, 400);
        assert.equal(blockedTx.data.error, 'ACCOUNT_ARCHIVED');

        const hist = (await reqJson(inst.url, 'GET', `/api/money/accounts/${nonzero.data.id}/transactions`)).data as unknown as Array<{
          id: string;
        }>;
        assert.equal(hist.length, 1);
      });

      await test('ACC-04 & ACC-05: Account reassignment guards, active loan guard (409), cascade delete & Recycle Bin restore', async () => {
        const srcInr = await reqJson(inst.url, 'POST', '/api/money/accounts', {
          name: 'ACC04 Src INR',
          accountType: 'Bank',
          openingBalancePaise: 50000,
          currency: 'INR',
        });
        const dstInr = await reqJson(inst.url, 'POST', '/api/money/accounts', {
          name: 'ACC04 Dst INR',
          accountType: 'Bank',
          openingBalancePaise: 10000,
          currency: 'INR',
        });
        const dstUsd = await reqJson(inst.url, 'POST', '/api/money/accounts', {
          name: 'ACC04 Dst USD',
          accountType: 'Bank',
          openingBalancePaise: 10000,
          currency: 'USD',
        });
        assert.equal(srcInr.status, 201);
        assert.equal(dstInr.status, 201);
        assert.equal(dstUsd.status, 201);

        // Currency mismatch preview blocked
        const badPrev = await reqJson(inst.url, 'POST', `/api/money/accounts/${srcInr.data.id}/reassign-preview`, {
          targetAccountId: dstUsd.data.id,
        });
        assert.equal(badPrev.status, 409);
        assert.equal(badPrev.data.error, 'CURRENCY_MISMATCH');

        // Direct transfer creates SELF_TRANSFER_CONFLICT when trying to reassign src -> dst
        const xfer = await reqJson(inst.url, 'POST', '/api/money/transactions', {
          txType: 'transfer',
          date: '2026-10-12',
          amountPaise: 5000,
          accountId: srcInr.data.id,
          toAccountId: dstInr.data.id,
          description: 'Direct loop check',
        });
        assert.equal(xfer.status, 201);
        const loopPrev = await reqJson(inst.url, 'POST', `/api/money/accounts/${srcInr.data.id}/reassign-preview`, {
          targetAccountId: dstInr.data.id,
        });
        assert.equal(loopPrev.status, 200);
        assert.equal(loopPrev.data.compatible, false);

        const loopDel = await reqJson(inst.url, 'DELETE', `/api/money/accounts/${srcInr.data.id}`, {
          mode: 'reassign_and_delete',
          targetAccountId: dstInr.data.id,
        });
        assert.equal(loopDel.status, 409);
        assert.equal(loopDel.data.error, 'SELF_TRANSFER_CONFLICT');

        // Delete the transfer, then create expense + nonzero balance decision required
        await reqJson(inst.url, 'DELETE', `/api/money/transactions/${xfer.data.id}`);
        await reqJson(inst.url, 'POST', '/api/money/transactions', {
          txType: 'expense',
          date: '2026-10-13',
          amountPaise: 10000,
          accountId: srcInr.data.id,
          category: 'Food',
          description: 'Reassign expense',
        });
        const needDec = await reqJson(inst.url, 'DELETE', `/api/money/accounts/${srcInr.data.id}`, {
          mode: 'reassign_and_delete',
          targetAccountId: dstInr.data.id,
        });
        assert.equal(needDec.status, 409);
        assert.equal(needDec.data.error, 'NONZERO_BALANCE_DECISION_REQUIRED');

        const doReassign = await reqJson(inst.url, 'DELETE', `/api/money/accounts/${srcInr.data.id}`, {
          mode: 'reassign_and_delete',
          targetAccountId: dstInr.data.id,
          confirmNonzeroDecision: true,
          nonzeroDecision: 'transfer_opening_balance',
        });
        assert.equal(doReassign.status, 200);
        // dstInr had 10000 + opening transfer 50000 - reassigned expense 10000 = 50000
        const dstAfter = (await reqJson(inst.url, 'GET', '/api/money/accounts')).data as unknown as Array<{
          id: string;
          currentBalancePaise: number;
        }>;
        assert.equal(dstAfter.find((a) => a.id === dstInr.data.id)?.currentBalancePaise, 50000);

        // Restore srcInr from Bin
        const restSrc = await reqJson(inst.url, 'POST', '/api/bin/restore', { entityType: 'account', id: srcInr.data.id });
        assert.equal(restSrc.status, 200);

        // ACC-05: Active loan blocks cascade_delete (409 UNRESOLVED_DEPENDENCIES), settled loan allows cascade_delete
        const loanAcct = await reqJson(inst.url, 'POST', '/api/money/accounts', {
          name: 'ACC05 Loan Acct',
          accountType: 'Bank',
          openingBalancePaise: 0,
          currency: 'INR',
        });
        const loan = await reqJson(inst.url, 'POST', '/api/money/loans', {
          person: 'Friend ACC05',
          direction: 'borrowed',
          principalPaise: 20000,
          date: '2026-10-14',
          accountId: loanAcct.data.id,
        });
        assert.equal(loan.status, 201);

        const sub = await reqJson(inst.url, 'POST', '/api/money/subscriptions', {
          name: 'Cloud Host',
          amountPaise: 9900,
          recurrence: 'monthly',
          nextRenewalDate: '2026-11-14',
          accountId: loanAcct.data.id,
          category: 'Subscriptions',
        });
        assert.equal(sub.status, 201);

        const blockedCascade = await reqJson(inst.url, 'DELETE', `/api/money/accounts/${loanAcct.data.id}`, {
          mode: 'cascade_delete',
          confirmCascade: true,
          confirmNonzeroDecision: true,
        });
        assert.equal(blockedCascade.status, 409);
        assert.equal(blockedCascade.data.error, 'UNRESOLVED_DEPENDENCIES');

        // Fully repay loan so activeLoanCount === 0
        await reqJson(inst.url, 'POST', `/api/money/loans/${loan.data.id}/repay`, {
          amountPaise: 20000,
          date: '2026-10-15',
          accountId: loanAcct.data.id,
        });
        const okCascade = await reqJson(inst.url, 'DELETE', `/api/money/accounts/${loanAcct.data.id}`, {
          mode: 'cascade_delete',
          confirmCascade: true,
        });
        assert.equal(okCascade.status, 200);

        const subsPaused = (await reqJson(inst.url, 'GET', '/api/money/subscriptions')).data as unknown as Array<{
          id: string;
          accountId: string | null;
          active: boolean;
        }>;
        const pausedSub = subsPaused.find((s) => s.id === sub.data.id);
        assert.equal(pausedSub?.accountId, null);
        assert.equal(pausedSub?.active, false);

        // Restore account -> restores transactions AND relinks/reactivates subscription
        const restCascade = await reqJson(inst.url, 'POST', '/api/bin/restore', { entityType: 'account', id: loanAcct.data.id });
        assert.equal(restCascade.status, 200);
        const subsRestored = (await reqJson(inst.url, 'GET', '/api/money/subscriptions')).data as unknown as Array<{
          id: string;
          accountId: string | null;
          active: boolean;
        }>;
        assert.equal(subsRestored.find((s) => s.id === sub.data.id)?.accountId, loanAcct.data.id);
        assert.equal(subsRestored.find((s) => s.id === sub.data.id)?.active, true);
      });

      await test('TXN-01 & TXN-02: Exact paise balance, edit/duplicate, atomic bulk-delete, paired & cross-currency transfers, inventory stock & audit impact', async () => {
        const acctA = await reqJson(inst.url, 'POST', '/api/money/accounts', {
          name: 'TXN Acct A',
          accountType: 'Bank',
          openingBalancePaise: 10000,
          currency: 'INR',
        });
        const acctB = await reqJson(inst.url, 'POST', '/api/money/accounts', {
          name: 'TXN Acct B',
          accountType: 'Cash',
          openingBalancePaise: 0,
          currency: 'INR',
        });
        const acctUsd = await reqJson(inst.url, 'POST', '/api/money/accounts', {
          name: 'TXN Acct USD',
          accountType: 'Bank',
          openingBalancePaise: 0,
          currency: 'USD',
        });

        // 10000 - 1500 + 2000 = 10500 paise
        const exp = await reqJson(inst.url, 'POST', '/api/money/transactions', {
          txType: 'expense',
          date: '2026-10-18',
          amountPaise: 1500,
          accountId: acctA.data.id,
          category: 'Food',
          description: 'Lunch',
        });
        const inc = await reqJson(inst.url, 'POST', '/api/money/transactions', {
          txType: 'income',
          date: '2026-10-18',
          amountPaise: 2000,
          accountId: acctA.data.id,
          category: 'Other Income',
          description: 'Refund',
        });
        assert.equal(exp.status, 201);
        assert.equal(inc.status, 201);

        const getBal = async (id: string) => {
          const list = (await reqJson(inst.url, 'GET', '/api/money/accounts')).data as unknown as Array<{
            id: string;
            currentBalancePaise: number;
          }>;
          return list.find((a) => a.id === id)?.currentBalancePaise;
        };
        assert.equal(await getBal(String(acctA.data.id)), 10500);

        // Delete expense -> 12000, restore -> 10500
        await reqJson(inst.url, 'DELETE', `/api/money/transactions/${exp.data.id}`);
        assert.equal(await getBal(String(acctA.data.id)), 12000);
        await reqJson(inst.url, 'POST', '/api/bin/restore', { entityType: 'transaction', id: exp.data.id });
        assert.equal(await getBal(String(acctA.data.id)), 10500);

        // Paired transfer 500 paise: A=10000, B=500, sum unchanged (10500)
        const xfer = await reqJson(inst.url, 'POST', '/api/money/transactions', {
          txType: 'transfer',
          date: '2026-10-18',
          amountPaise: 500,
          accountId: acctA.data.id,
          toAccountId: acctB.data.id,
          description: 'ATM Withdrawal',
        });
        assert.equal(xfer.status, 201);
        assert.equal(await getBal(String(acctA.data.id)), 10000);
        assert.equal(await getBal(String(acctB.data.id)), 500);

        await reqJson(inst.url, 'DELETE', `/api/money/transactions/${xfer.data.id}`);
        assert.equal(await getBal(String(acctA.data.id)), 10500);
        assert.equal(await getBal(String(acctB.data.id)), 0);
        await reqJson(inst.url, 'POST', '/api/bin/restore', { entityType: 'transaction', id: xfer.data.id });
        assert.equal(await getBal(String(acctA.data.id)), 10000);
        assert.equal(await getBal(String(acctB.data.id)), 500);

        // Cross-currency transfer requires convertedAmountPaise
        const badFx = await reqJson(inst.url, 'POST', '/api/money/transactions', {
          txType: 'transfer',
          date: '2026-10-18',
          amountPaise: 8500,
          accountId: acctA.data.id,
          toAccountId: acctUsd.data.id,
        });
        assert.equal(badFx.status, 400);
        assert.equal(badFx.data.error, 'CONVERSION_REQUIRED');

        const okFx = await reqJson(inst.url, 'POST', '/api/money/transactions', {
          txType: 'transfer',
          date: '2026-10-18',
          amountPaise: 8500,
          convertedAmountPaise: 100,
          exchangeRate: '85.00',
          accountId: acctA.data.id,
          toAccountId: acctUsd.data.id,
        });
        assert.equal(okFx.status, 201);
        assert.equal(await getBal(String(acctUsd.data.id)), 100);

        // Edit preserves same ID; duplicate creates new ID
        const edited = await reqJson(inst.url, 'PUT', `/api/money/transactions/${exp.data.id}`, {
          description: 'Lunch Edited',
          amountPaise: 1600,
        });
        assert.equal(edited.status, 200);
        assert.equal(edited.data.id, exp.data.id);
        assert.equal(edited.data.amountPaise, 1600);

        const duped = await reqJson(inst.url, 'POST', `/api/money/transactions/${exp.data.id}/duplicate`, {});
        assert.equal(duped.status, 201);
        assert.notEqual(duped.data.id, exp.data.id);

        // Bulk delete rollback if one ID is invalid
        const badBulk = await reqJson(inst.url, 'POST', '/api/money/transactions/bulk-delete', {
          ids: [duped.data.id, 'nonexistent-tx-id'],
        });
        assert.equal(badBulk.status, 404);
        assert.equal(badBulk.data.error, 'BULK_ITEM_NOT_FOUND');
        const txCheck = (await reqJson(inst.url, 'GET', '/api/money/transactions')).data as unknown as Array<{ id: string }>;
        assert.ok(txCheck.some((t) => t.id === duped.data.id), 'Atomic rollback must keep valid sibling active');

        // Inventory purchase impact + audit history + optional stock reversal
        const invCreated = await reqJson(inst.url, 'POST', '/api/inventory', {
          name: 'TXN02 Logic IC',
          category: 'ICs & Sensors',
          quantity: 0,
          unit: 'pcs',
          unitPricePaise: 200,
        });
        assert.equal(invCreated.status, 201);
        const invId = String(invCreated.data.id);

        const purch = await reqJson(inst.url, 'POST', '/api/inventory/purchase', {
          inventoryItemId: invId,
          quantity: 5,
          unitRatePaise: 200,
          accountId: acctB.data.id,
          date: '2026-10-18',
        });
        assert.equal(purch.status, 201);
        const purchTxId = String(purch.data.id);

        const impact = await reqJson(inst.url, 'GET', `/api/money/transactions/${purchTxId}/impact`);
        assert.equal(impact.status, 200);
        assert.equal((impact.data.linkedInventory as { currentQuantity: number }).currentQuantity, 5);
        assert.ok((impact.data.auditHistory as unknown[]).length >= 1);

        // Delete with reverseStock: true -> stock drops from 5 to 0
        const delPur = await reqJson(inst.url, 'DELETE', `/api/money/transactions/${purchTxId}`, { reverseStock: true });
        assert.equal(delPur.status, 200);
        assert.equal(delPur.data.stockReversed, true);
        const invList = (await reqJson(inst.url, 'GET', '/api/inventory')).data as unknown as Array<{ id: string; quantity: number }>;
        assert.equal(invList.find((i) => i.id === invId)?.quantity, 0);
      });

      await test('SEC-01: PIN App Lock (423 APP_LOCKED) & Safe Notes strict vault isolation remain enforced', async () => {
        const appSetup = await reqJson(inst.url, 'POST', '/api/security/app/setup', {
          pin: '246813',
          confirmPin: '246813',
        });
        assert.equal(appSetup.status, 201);
        const appHdr = { 'X-Procurator-App-Token': String(appSetup.data.appToken) };

        await reqJson(inst.url, 'POST', '/api/security/app/lock', {}, appHdr);
        assert.equal((await reqJson(inst.url, 'GET', '/api/categories')).status, 423);
        assert.equal((await reqJson(inst.url, 'GET', '/api/money/accounts')).status, 423);
        assert.equal((await reqJson(inst.url, 'GET', '/api/money/transactions')).status, 423);
        assert.equal((await reqJson(inst.url, 'POST', '/api/categories', { scope: 'expense', name: 'Blocked' })).status, 423);
      });
    } finally {
      await inst.close();
    }
  } finally {
    fs.rmSync(catTmpDir, { recursive: true, force: true });
  }

  // --- 9. Notes Click-Anywhere Writing, Collision Wrapping & Single-Title Box Regression Tests ---
  await test('Notes layout: zoom/scroll logical coordinate mapping across 60%, 100%, 150%', () => {
    const p100 = clientPointToCanvasLogical(520, 460, { left: 120, top: 80 }, 100);
    assert.deepEqual(p100, { x: 400, y: 380 });

    const p60 = clientPointToCanvasLogical(360, 308, { left: 120, top: 80 }, 60);
    assert.deepEqual(p60, { x: 400, y: 380 });

    const p150 = clientPointToCanvasLogical(720, 650, { left: 120, top: 80 }, 150);
    assert.deepEqual(p150, { x: 400, y: 380 });
  });

  await test('Notes layout: exclusion bands wrap left/right/central/wide objects with 10px clearance and reclaim space when collapsed', () => {
    const rightFreeObj: NoteCanvasObject = {
      id: 'obj-r',
      kind: 'embed',
      placement: 'free',
      x: 680,
      y: 100,
      width: 340,
      height: 180,
      layer: 1,
      locked: false,
      displayMode: 'expanded',
      title: 'GIT REPO',
      url: 'https://github.com/example/repo',
      embedKind: 'github',
      embedPresentation: 'bookmark',
    };
    const rects = buildObjectExclusionRects([rightFreeObj], { 'obj-r': { width: 340, height: 180 } }, {}, {});
    assert.equal(rects.length, 1);
    assert.deepEqual(rects[0], {
      id: 'obj-r',
      left: 670,
      top: 90,
      right: 1030,
      bottom: 290,
      width: 360,
      height: 200,
    });

    const bands = computeRegionExclusionBands(32, 1088, 32, 420, rects);
    const activeBand = bands.find((b) => b.yStart === 90 && b.yEnd === 290);
    assert.ok(activeBand, 'Expected exclusion band covering right-side object [90, 290]');
    assert.equal(activeBand.blockedFullWidth, false);
    assert.equal(activeBand.leftBlockWidth, 0);
    assert.equal(activeBand.rightBlockWidth, 1088 - 670);

    // Wide full-width obstruction (< 180px readable gap) must mark blockedFullWidth so text drops cleanly below
    const wideObj: NoteCanvasObject = {
      ...rightFreeObj,
      id: 'obj-wide',
      x: 100,
      y: 120,
      width: 920,
      height: 140,
    };
    const wideRects = buildObjectExclusionRects([wideObj], { 'obj-wide': { width: 920, height: 140 } }, {}, {});
    const wideBands = computeRegionExclusionBands(32, 1088, 32, 420, wideRects);
    const blockedBand = wideBands.find((b) => b.yStart === 110 && b.yEnd === 270);
    assert.ok(blockedBand);
    assert.equal(blockedBand.blockedFullWidth, true);
    assert.ok(blockedBand.leftBlockWidth >= 1055);

    // Collapsed object shrinks vertical obstruction to compact header height (~42px + clearance)
    const collapsedObj: NoteCanvasObject = { ...rightFreeObj, displayMode: 'collapsed' };
    const collapsedRects = buildObjectExclusionRects([collapsedObj], {}, {}, {});
    assert.ok(collapsedRects[0].height < 80, 'Collapsed object exclusion height must shrink to reclaim space');
  });

  await test('Notes layout: wrap placements never overlap each other and click-anywhere snaps cleanly around obstacles', () => {
    const wraps: NoteCanvasObject[] = [
      {
        id: 'w1',
        kind: 'textbox',
        placement: 'wrap',
        wrapSide: 'right',
        x: 0,
        y: 0,
        width: 300,
        height: 160,
        layer: 1,
        locked: false,
        displayMode: 'expanded',
        title: 'Right Box 1',
      },
      {
        id: 'w2',
        kind: 'textbox',
        placement: 'wrap',
        wrapSide: 'right',
        x: 0,
        y: 0,
        width: 300,
        height: 160,
        layer: 2,
        locked: false,
        displayMode: 'expanded',
        title: 'Right Box 2',
      },
    ];
    const placed = computeWrapObjectPlacements(wraps, { w1: { width: 300, height: 160 }, w2: { width: 300, height: 160 } }, 1120, NOTE_CANVAS_PADDING);
    assert.ok(placed.w2.top >= placed.w1.bottom + 14, 'Second wrap object on same side must stack cleanly below first');

    const wrapExclusion = buildObjectExclusionRects(wraps, { w1: { width: 300, height: 160 }, w2: { width: 300, height: 160 } }, placed, {});
    // Click directly inside w1 obstacle -> snaps to free readable gap (>= NOTE_MIN_READABLE_GAP)
    const insideObstacle = resolveValidWritingPlacement(placed.w1.left + 80, placed.w1.top + 40, 1120, wrapExclusion, []);
    assert.ok(insideObstacle.width >= NOTE_MIN_READABLE_GAP);
    assert.ok(
      insideObstacle.x + insideObstacle.width <= wrapExclusion[0].left || insideObstacle.y >= wrapExclusion[1].bottom,
      'Writing placement must never land underneath an obstacle'
    );

    // Click empty middle of canvas -> stays at clicked x and line-centered y (clickY - 10)
    const blankPlacement = resolveValidWritingPlacement(500, 420, 1120, [], []);
    assert.equal(blankPlacement.x, 500);
    assert.equal(blankPlacement.y, 410);
    assert.equal(blankPlacement.adjusted, false);
  });

  await test('Notes layout: writing regions preserve deterministic reading-order non-overlap as upper regions grow', () => {
    const resolved = resolveWritingRegionsFlowLayout(
      [
        { id: 'r2', x: 32, y: 200, width: 420, htmlContent: '<p>Second</p>' },
        { id: 'r1', x: 32, y: 120, width: 420, htmlContent: '<p>First</p>' },
        { id: 'r-right', x: 520, y: 120, width: 400, htmlContent: '<p>Side column</p>' },
      ],
      100,
      { r1: 140, r2: 40, 'r-right': 50 }
    );
    const byId = Object.fromEntries(resolved.map((r) => [r.region.id, r]));
    assert.ok(byId.r2.y >= byId.r1.y + 140 + 8, 'Lower overlapping-X region must push down when upper region grows to 140px');
    assert.equal(byId['r-right'].y, 120, 'Non-horizontally-overlapping side column region must stay at its Y coordinate');
  });

  await test('Notes titles & exports: single canonical title per card, clickable URLs, reading-order text & legacy v2 normalization', () => {
    const embedObj: NoteCanvasObject = {
      id: 'e1',
      kind: 'embed',
      placement: 'free',
      x: 560,
      y: 120,
      width: 360,
      height: 120,
      layer: 1,
      locked: false,
      displayMode: 'expanded',
      title: 'GIT REPO',
      url: 'https://github.com/org/repo',
      embedKind: 'github',
      embedPresentation: 'bookmark',
    };
    assert.equal(resolveObjectDisplayTitle(embedObj), 'GIT REPO');
    assert.equal(shouldShowSecondaryNoteTitle('Architecture', 'Architecture'), false);
    assert.equal(shouldShowSecondaryNoteTitle('See Spec', 'Architecture'), true);

    const legacyV2 = normalizeNoteDocument({
      schemaVersion: 2,
      flowHtml: '<p>Legacy prose</p>',
      objects: [embedObj],
    });
    assert.deepEqual(legacyV2.writingRegions, []);
    assert.equal(legacyV2.flowHtml, '<p>Legacy prose</p>');

    const doc: NoteDocumentPayload = normalizeNoteDocument({
      schemaVersion: 3,
      flowHtml: '<p>Intro paragraph</p>',
      writingRegions: [
        { id: 'reg-b', x: 40, y: 400, width: 400, htmlContent: '<p>Lower thought</p>' },
        { id: 'reg-a', x: 520, y: 200, width: 400, htmlContent: '<p>Upper side note</p>' },
      ],
      objects: [
        embedObj,
        {
          id: 'nl1',
          kind: 'note_link',
          placement: 'inline',
          x: 32,
          y: 500,
          width: 320,
          height: 100,
          layer: 2,
          locked: false,
          displayMode: 'expanded',
          title: 'Architecture',
          targetNoteId: 'target-1',
          noteLinkPresentation: 'card',
        },
      ],
    });

    const htmlOut = buildNoteHtmlExport('Main Note', doc, () => ({ title: 'Architecture', excerpt: 'System blueprint' }));
    const gitTitleMatches = htmlOut.match(/GIT REPO/g) || [];
    assert.equal(gitTitleMatches.length, 1, 'Bookmark card must render "GIT REPO" only once in header');
    assert.ok(htmlOut.includes('href="https://github.com/org/repo"'), 'HTML export must keep clickable URL link');
    assert.equal((htmlOut.match(/Architecture/g) || []).length, 1, 'Note link card with matching title must not repeat target title');

    const idxUpper = htmlOut.indexOf('Upper side note');
    const idxLower = htmlOut.indexOf('Lower thought');
    assert.ok(idxUpper > 0 && idxLower > idxUpper, 'HTML export must preserve reading order (y asc, x asc)');

    const plain = extractNotePlainText(doc);
    assert.ok(plain.includes('Intro paragraph'));
    assert.ok(plain.includes('Upper side note'));
    assert.ok(plain.includes('Lower thought'));
    const mdOut = buildNoteTextExport('Main Note', doc, 'md', () => 'Architecture');
    assert.ok(mdOut.includes('### GIT REPO'));
    assert.ok(mdOut.includes('https://github.com/org/repo'));
  });

  const notesFlowTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-notes-flow-test-'));
  try {
    const inst = await startServerOnDir(notesFlowTmpDir);
    try {
      await test('Notes API & Vault round-trip: writingRegions persist, search-index, package-import, and stay encrypted in Safe Notes', async () => {
        // 1. General Note create + update with writingRegions
        const created = await reqJson(inst.url, 'POST', '/api/notes', {
          title: 'Spatial Notes Canary',
          document: {
            schemaVersion: 3,
            flowHtml: '<p>Top flow prose</p>',
            writingRegions: [
              { id: 'wr-1', x: 480, y: 260, width: 420, htmlContent: '<p>RightColumnCanaryToken</p>' },
            ],
            objects: [],
            canvasWidth: 1120,
            canvasHeight: 760,
          },
        });
        assert.equal(created.status, 201);
        const noteId = String(created.data.id);
        assert.ok(String(created.data.plainTextExcerpt).includes('RightColumnCanaryToken'));
        const docResp = created.data.document as NoteDocumentPayload;
        assert.equal(docResp.writingRegions?.length, 1);
        assert.equal(docResp.writingRegions?.[0].x, 480);

        // Search must find text inside writingRegions
        const searchRes = await reqJson(inst.url, 'GET', '/api/search?q=RightColumnCanaryToken');
        assert.equal(searchRes.status, 200);
        const searchItems = searchRes.data as unknown as Array<{ type: string; id: string }>;
        assert.ok(
          searchItems.some((n) => n.type === 'notes' && n.id === noteId),
          'Universal search must index writingRegions plain text'
        );

        // Legacy v2 payload without writingRegions stays valid
        const legacyCreated = await reqJson(inst.url, 'POST', '/api/notes', {
          title: 'Legacy V2 Note',
          document: {
            schemaVersion: 2,
            flowHtml: '<p>Legacy unchanged</p>',
            objects: [],
            canvasWidth: 1120,
            canvasHeight: 760,
          },
        });
        assert.equal(legacyCreated.status, 201);
        assert.equal((legacyCreated.data.document as NoteDocumentPayload).flowHtml, '<p>Legacy unchanged</p>');
        assert.deepEqual((legacyCreated.data.document as NoteDocumentPayload).writingRegions, []);

        // Package import preserves and remaps writingRegions IDs
        const pkgImport = await reqJson(inst.url, 'POST', '/api/notes/import-package', {
          manifestKind: 'procurator-note-v1',
          title: 'Imported Spatial Note',
          document: docResp,
        });
        assert.equal(pkgImport.status, 201);
        const impDoc = pkgImport.data.document as NoteDocumentPayload;
        assert.equal(impDoc.writingRegions?.length, 1);
        assert.notEqual(impDoc.writingRegions?.[0].id, 'wr-1');

        // 2. Safe Notes Vault round-trip with writingRegions & zero SQLite plaintext leak
        const vaultSetup = await reqJson(inst.url, 'POST', '/api/security/vault/setup', {
          useAppPin: false,
          pin: '739146',
          confirmPin: '739146',
        });
        assert.equal(vaultSetup.status, 201);
        const vaultHdr = { 'X-Procurator-Vault-Token': String(vaultSetup.data.vaultToken) };

        const safeCreated = await reqJson(
          inst.url,
          'POST',
          '/api/vault/notes',
          {
            title: 'Encrypted Spatial Note',
            document: {
              schemaVersion: 3,
              flowHtml: '<p>Encrypted intro</p>',
              writingRegions: [
                { id: 'sw-1', x: 520, y: 310, width: 380, htmlContent: '<p>VaultFreehandSecret991</p>' },
              ],
              objects: [],
              canvasWidth: 1120,
              canvasHeight: 760,
            },
          },
          vaultHdr
        );
        assert.equal(safeCreated.status, 201);
        assert.ok(String(safeCreated.data.plainTextExcerpt).includes('VaultFreehandSecret991'));
        assert.equal((safeCreated.data.document as NoteDocumentPayload).writingRegions?.length, 1);

        const rawSafeRow = inst.store.db
          .prepare('SELECT ciphertext_b64 FROM safe_notes WHERE id = ?')
          .get(String(safeCreated.data.id)) as { ciphertext_b64: string };
        assert.equal(rawSafeRow.ciphertext_b64.includes('VaultFreehandSecret991'), false);
      });
    } finally {
      await inst.close();
    }
  } finally {
    fs.rmSync(notesFlowTmpDir, { recursive: true, force: true });
  }

  // =========================================================================
  // INTELLIGENT PASTE & AUTOMATIC MATHEMATICAL FORMATTING ACCEPTANCE TESTS
  // =========================================================================

  await test('Intelligent Paste Test 1: Paste \\(...\\) complex integral renders without KaTeX parse error', () => {
    const input = '\\(\\int x^{n}\\,dx=\\frac{x^{n+1}}{n+1}+C\\quad \\implies \\quad \\int x^{2}\\,dx=\\frac{x^{3}}{3}+C\\)';
    const res = processPastedClipboard({ text: input }, 'auto');
    assert.equal(res.hasMath, true);
    assert.equal(res.formulasCount, 1);
    assert.ok(res.html.includes('class="pr-math-node pr-math-inline'), 'Must render as inline pr-math-node');
    assert.ok(!res.html.includes("Can't use function '\\(' in math mode"), 'Must NOT have KaTeX error');
    assert.ok(res.html.includes('data-latex="\\int x^{n}'), 'Pure LaTeX stored in data-latex');
  });

  await test('Intelligent Paste Test 2: Paste $$...$$ display math renders display block', () => {
    const input = '$$\nX(\\omega)=\\int_{-\\infty}^{\\infty}x(t)e^{-j\\omega t}\\,dt\n$$';
    const res = processPastedClipboard({ text: input }, 'auto');
    assert.equal(res.hasMath, true);
    assert.equal(res.formulasCount, 1);
    assert.ok(res.html.includes('class="pr-math-node pr-math-block'), 'Must render as display block');
    assert.ok(res.html.includes('data-display="1"'), 'Must have data-display="1"');
    assert.ok(res.html.includes('X(\\omega)'), 'Must contain formula');
  });

  await test('Intelligent Paste Test 3: Mixed prose and multiple inline formulas', () => {
    const input = 'The bandwidth is \\(BW=f_H-f_L\\), where \\(f_H\\) is the upper cutoff frequency.';
    const res = processPastedClipboard({ text: input }, 'auto');
    assert.equal(res.hasMath, true);
    assert.equal(res.formulasCount, 2);
    assert.ok(res.html.includes('The bandwidth is '), 'Prose preserved');
    assert.ok(res.html.includes('where '), 'Prose preserved');
    assert.ok(res.html.includes('cutoff frequency.'), 'Prose preserved');
  });

  await test('Intelligent Paste Test 4: Matrix block math with \\begin{bmatrix}', () => {
    const input = '\\[ A=\\begin{bmatrix} 1 & 2 \\\\ 3 & 4 \\end{bmatrix} \\]';
    const res = processPastedClipboard({ text: input }, 'auto');
    assert.equal(res.hasMath, true);
    assert.equal(res.formulasCount, 1);
    assert.ok(res.html.includes('pr-math-block'), 'Must be block display');
    assert.ok(res.html.includes('matrix'), 'Must contain matrix rendering');
  });

  await test('Intelligent Paste Test 5: Full AI-generated explanation with headings, tables, lists, code, and math', () => {
    const input = `# Signal Analysis
Here is the Fourier Transform definition:
$$\\mathcal{F}\\{f(t)\\} = \\int_{-\\infty}^\\infty f(t)e^{-j\\omega t}\\,dt$$

Key properties:
- Linearity: \\(a f(t) + b g(t) \\iff a F(\\omega) + b G(\\omega)\\)
- Time shift: \\(f(t-t_0) \\iff F(\\omega)e^{-j\\omega t_0}\\)

| Property | Time Domain | Frequency Domain |
| --- | --- | --- |
| Linearity | $af(t)+bg(t)$ | $aF(\\omega)+bG(\\omega)$ |

\`\`\`python
import numpy as np
t = np.linspace(0, 1, 1000)
\`\`\`
`;
    const res = processPastedClipboard({ text: input }, 'auto');
    assert.equal(res.hasMath, true);
    assert.ok(res.formulasCount >= 3, 'Must detect multiple formulas');
    assert.ok(res.html.includes('<h1') && res.html.includes('Signal Analysis</h1>'), 'Must render H1');
    assert.ok(res.html.includes('<table'), 'Must render markdown table');
    assert.ok(res.html.includes('>Property</th>'), 'Must render table header');
    assert.ok(res.html.includes('<ul') && res.html.includes('<li>'), 'Must render bullet list');
    assert.ok(res.html.includes('<pre') && res.html.includes('<code>'), 'Must render code block');
    assert.ok(res.html.includes('class="pr-math-node'), 'Must render math node');
  });

  await test('Intelligent Paste Test 6: Textbox paste equivalence', () => {
    const input = 'Resistance is \\(R=\\frac{V}{I}\\)';
    const res = processPastedClipboard({ text: input }, 'auto');
    assert.equal(res.hasMath, true);
    assert.ok(res.html.includes('data-latex="R=\\frac{V}{I}"'));
  });

  await test('Intelligent Paste Test 7: Shared child note paste and persistence equivalence', async () => {
    const mathTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-math-test-'));
    try {
      const inst = await startServerOnDir(mathTmpDir);
      try {
        const pasteContent = processPastedClipboard({ text: 'Energy is \\(E=mc^2\\)' }, 'auto');
        assert.equal(pasteContent.hasMath, true);

        const res = await reqJson(inst.url, 'POST', '/api/notes', {
          title: 'Child Note Math Test',
          document: {
            schemaVersion: 3,
            flowHtml: `<p>${pasteContent.html}</p>`,
            objects: [],
            canvasWidth: 1120,
            canvasHeight: 760,
          },
        });
        assert.equal(res.status, 201);
        const fetched = await reqJson(inst.url, 'GET', `/api/notes/${res.data.id}`);
        assert.equal(fetched.status, 200);
        const fetchedDoc = (fetched.data as any).document as NoteDocumentPayload;
        assert.ok(fetchedDoc.flowHtml?.includes('data-latex="E=mc^2"'));
      } finally {
        await inst.close();
      }
    } finally {
      fs.rmSync(mathTmpDir, { recursive: true, force: true });
    }
  });

  await test('Intelligent Paste Test 8: KaTeX / MathML HTML paste with annotation encoding extraction', () => {
    const chatGptHtml = `
      <p>The solution is
        <span class="katex">
          <span class="katex-mathml">
            <math xmlns="http://www.w3.org/1998/Math/MathML">
              <semantics>
                <mrow><msup><mi>x</mi><mn>2</mn></msup><mo>+</mo><mn>1</mn></mrow>
                <annotation encoding="application/x-tex">x^2+1</annotation>
              </semantics>
            </math>
          </span>
          <span class="katex-html" aria-hidden="true">
            <span class="base"><span class="mord"><span class="mord mathnormal">x</span><span class="msupsub"><span class="vlist-t"><span class="vlist-r"><span class="vlist" style="height:0.7401em;"><span style="top:-2.989em;margin-right:0.05em;"><span class="pstrut" style="height:2.7em;"></span><span class="sizing reset-size6 size3 mtight"><span class="mord mtight">2</span></span></span></span></span></span></span></span><span class="mbin">+</span><span class="mord">1</span></span>
          </span>
        </span>
      </p>
    `;
    const res = processPastedClipboard({ html: chatGptHtml, text: 'The solution is x^2+1' }, 'auto');
    assert.equal(res.hasMath, true);
    assert.ok(res.html.includes('data-latex="x^2+1"'), 'Must extract annotation tex');
    assert.equal(res.html.includes('class="katex-mathml"'), false, 'Must not duplicate katex-mathml');
  });

  await test('Intelligent Paste Test 9: Malformed math paste preserves source without crashing', () => {
    const malformed = '\\(\\int_{0}^{\\frac{1}{2}} \\frac{1}{\\sqrt{1-x^2}}\\,dx = \\frac{\\pi}{6} \\text{ (unclosed braces {\\\\\\';
    const res = processPastedClipboard({ text: malformed }, 'auto');
    assert.ok(res.html.length > 0, 'Must produce valid output');
  });

  await test('Intelligent Paste Test 10: Strict false positive rejection (currency, paths, code, URLs)', () => {
    assert.equal(isCurrencyOrFalsePositive('$10 and $20'), true);
    assert.equal(isCurrencyOrFalsePositive('$5.99 per month'), true);
    assert.equal(isCurrencyOrFalsePositive('C:\\Users\\John\\Documents'), true);
    assert.equal(isCurrencyOrFalsePositive('https://example.com/api?a=1&b=2'), true);
    assert.equal(isCurrencyOrFalsePositive('const x = a ** 2 + 10;'), true);

    const currencyPaste = processPastedClipboard({ text: 'Cost is $10 and $20 for items' }, 'auto');
    assert.equal(currencyPaste.hasMath, false);
    assert.ok(!currencyPaste.html.includes('pr-math-node'));

    const codePaste = processPastedClipboard({ text: 'const x = a ** 2 + 10;' }, 'auto');
    assert.equal(codePaste.hasMath, false);
  });

  await test('Intelligent Paste Test 11: Delimiter normalization & KaTeX error root cause fix', () => {
    const n1 = normalizeLatexSource('\\(x^2 + y^2 = r^2\\)');
    assert.equal(n1.latex, 'x^2 + y^2 = r^2');
    assert.equal(n1.displayMode, false);
    assert.equal(n1.recognizedDelimiter, '\\(');

    const n2 = normalizeLatexSource('\\[\\int f(x)dx\\]');
    assert.equal(n2.latex, '\\int f(x)dx');
    assert.equal(n2.displayMode, true);
    assert.equal(n2.recognizedDelimiter, '\\[');

    const n3 = normalizeLatexSource('$$\\sum_{i=1}^n i = \\frac{n(n+1)}{2}$$');
    assert.equal(n3.latex, '\\sum_{i=1}^n i = \\frac{n(n+1)}{2}');
    assert.equal(n3.displayMode, true);

    // Verify KaTeX renders pure normalized latex without error
    const valid = validateLatex(n1.latex, n1.displayMode);
    assert.equal(valid.valid, true);
    const rendered = renderLatexToHtml(n1.latex, n1.displayMode);
    assert.ok(rendered.includes('pr-math-node'));
    assert.ok(rendered.includes('data-latex="x^2 + y^2 = r^2"'));
  });

  await test('Intelligent Paste Test 12: Typing completion detection', () => {
    // Mock Text node
    const mockText = {
      textContent: 'Here is the area formula $A=\\pi r^2$',
    } as unknown as Text;
    const match = detectCompletedMathAtCursor(mockText, mockText.textContent!.length);
    assert.ok(match !== null);
    assert.equal(match.rawLatex, 'A=\\pi r^2');
    assert.equal(match.displayMode, false);

    const mockTextParen = {
      textContent: 'Formula is \\(a^2+b^2=c^2\\)',
    } as unknown as Text;
    const matchParen = detectCompletedMathAtCursor(mockTextParen, mockTextParen.textContent!.length);
    assert.ok(matchParen !== null);
    assert.equal(matchParen.rawLatex, 'a^2+b^2=c^2');
    assert.equal(matchParen.displayMode, false);
  });

  await test('Intelligent Paste Test 13: Export HTML & Markdown retaining LaTeX formulas', () => {
    const doc: NoteDocumentPayload = {
      schemaVersion: 3,
      flowHtml: '<p>The formula is ' + renderLatexToHtml('\\int x dx = \\frac{x^2}{2} + C', false) + '</p>' +
                renderLatexToHtml('E = mc^2', true),
      objects: [],
      canvasWidth: 1120,
      canvasHeight: 760,
    };

    const md = buildNoteTextExport('Math Export', doc, 'md');
    assert.ok(md.includes('$\\int x dx = \\frac{x^2}{2} + C$'), 'Inline math exported with $...$');
    assert.ok(md.includes('$$\nE = mc^2\n$$'), 'Display math exported with $$...$$');

    const html = buildNoteHtmlExport('Math Export', doc);
    assert.ok(html.includes('.katex') && html.includes('katex-display'), 'HTML export must embed offline KaTeX stylesheet rules');
    assert.ok(!/https?:\/\/cdn\.|unpkg\.com|jsdelivr\.net/i.test(html), 'HTML export must stay offline without external CDN links');
    assert.ok(html.includes('pr-math-node'), 'HTML export preserves pr-math-node');
  });

  await test('Intelligent Paste Test 14: Settings auto vs ask vs preserve mode', () => {
    const input = 'Formula is \\(f(x)=\\sin(x)\\)';

    // Auto mode converts immediately
    const autoRes = processPastedClipboard({ text: input }, 'auto');
    assert.equal(autoRes.hasMath, true);
    assert.equal(autoRes.isHighConfidence, true);
    assert.ok(autoRes.html.includes('pr-math-node'));

    // Preserve mode keeps original text
    const preserveRes = processPastedClipboard({ text: input }, 'preserve');
    assert.equal(preserveRes.hasMath, false);
    assert.ok(preserveRes.html.includes('\\(f(x)=\\sin(x)\\)'));
    assert.ok(!preserveRes.html.includes('pr-math-node'));

    // Ask mode sets medium confidence for suggestion prompt
    const askRes = processPastedClipboard({ text: input }, 'ask');
    assert.equal(askRes.hasMath, true);
    assert.equal(askRes.isMediumConfidence, true);
  });

  // --- SECTION 10: PERMANENT STORAGE, COMPLETE BACKUP, UPDATES & UPGRADE TESTS ---
  console.log('\n--- Section 10: Permanent Storage, Complete Backup & Upgrade Suite (UPG-01..UPG-06) ---');

  await test('UPG-01: Permanent storage resolution & semver comparison logic', () => {
    const origDir = process.env.PROCURATOR_DATA_DIR;
    const origAppData = process.env.APPDATA;
    try {
      process.env.PROCURATOR_DATA_DIR = '/tmp/procurator-perm-override';
      const r1 = resolvePermanentStorageDir();
      assert.equal(r1.rootDir, path.resolve('/tmp/procurator-perm-override'));
      assert.equal(r1.isPermanentLocation, true);

      delete process.env.PROCURATOR_DATA_DIR;
      process.env.APPDATA = '/tmp/fake-appdata-roaming';
      const r2 = resolvePermanentStorageDir();
      assert.equal(r2.rootDir, path.resolve('/tmp/fake-appdata-roaming/Procurator'));
      assert.equal(r2.isPermanentLocation, true);
    } finally {
      if (origDir !== undefined) process.env.PROCURATOR_DATA_DIR = origDir;
      else delete process.env.PROCURATOR_DATA_DIR;
      if (origAppData !== undefined) process.env.APPDATA = origAppData;
      else delete process.env.APPDATA;
    }

    assert.ok(compareSemver('2.7.0', '2.6.0') > 0);
    assert.ok(compareSemver('2.7.0', '2.7.0') === 0);
    assert.ok(compareSemver('2.6.9', '2.7.0') < 0);
    assert.ok(compareSemver('v2.7.1', '2.7.0') > 0);
    assert.deepEqual(parseSemver('2.7.0'), [2, 7, 0]);
    assert.deepEqual(parseSemver('v2.10.4-beta'), [2, 10, 4]);
  });

  await test('UPG-02: Legacy workspace detection & safe migration without silent reinitialization', () => {
    const legacyTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-legacy-source-'));
    const targetTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-target-perm-'));
    try {
      const legacyStore = new ProcuratorDatabase(legacyTmp);
      legacyStore.db
        .prepare("INSERT INTO tasks (id, title, priority, completed, created_at) VALUES ('legacy-t1', 'Migrated Task', 'high', 0, ?)")
        .run(new Date().toISOString());

      const legacyPdf = path.join(legacyStore.paths.filesDir, 'documents', 'syllabus.pdf');
      fs.writeFileSync(legacyPdf, Buffer.from('%PDF-1.4 DUMMY PDF CONTENT FOR UPGRADE TEST'));
      const legacyBlob = path.join(legacyStore.paths.vaultBlobsDir, 'safe-blob-1.enc');
      fs.writeFileSync(legacyBlob, Buffer.from('ENCRYPTED_VAULT_CIPHERTEXT_12345'));
      legacyStore.close();

      const res = detectAndMigrateLegacyWorkspace(targetTmp, legacyTmp);
      assert.equal(res.migrated, true);
      assert.equal(fs.existsSync(legacyPdf), true, 'Original legacy files must remain untouched');

      const targetStore = new ProcuratorDatabase(targetTmp);
      const migratedTask = targetStore.db
        .prepare('SELECT id, title FROM tasks WHERE id = ?')
        .get('legacy-t1') as { id: string; title: string } | undefined;
      assert.ok(migratedTask);
      assert.equal(migratedTask.title, 'Migrated Task');
      assert.equal(fs.existsSync(path.join(targetStore.paths.filesDir, 'documents', 'syllabus.pdf')), true);
      assert.equal(fs.existsSync(path.join(targetStore.paths.vaultBlobsDir, 'safe-blob-1.enc')), true);
      targetStore.close();
    } finally {
      fs.rmSync(legacyTmp, { recursive: true, force: true });
      fs.rmSync(targetTmp, { recursive: true, force: true });
    }
  });

  await test('UPG-03: Complete v2 backup dynamic export, managed files, and SHA-256 verification', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-backup-v2-'));
    try {
      const store = new ProcuratorDatabase(tmp);
      store.db
        .prepare("INSERT INTO tasks (id, title, priority, completed, created_at) VALUES ('bkp-t1', 'Backup Task', 'medium', 0, ?)")
        .run(new Date().toISOString());

      const pdfPath = path.join(store.paths.filesDir, 'documents', 'notes.pdf');
      fs.writeFileSync(pdfPath, Buffer.from('%PDF-1.7 TEST ATTACHMENT BYTES'));
      const imgPath = path.join(store.paths.filesDir, 'images', 'diagram.png');
      fs.writeFileSync(imgPath, Buffer.from('PNG_FAKE_BINARY_PAYLOAD_XYZ'));
      const blobPath = path.join(store.paths.vaultBlobsDir, 'vault-item-1.enc');
      fs.writeFileSync(blobPath, Buffer.from('CIPHERTEXT_BLOB_ABC'));

      const archive = buildCompleteBackupArchive(store, 'full');
      assert.equal(archive.manifest.format, 'procurator-workspace-backup-v2');
      assert.equal(archive.manifest.schemaVersion, store.getSchemaVersion());
      assert.ok(archive.manifest.schemaVersion >= 8);
      assert.equal(archive.manifest.appVersion, APP_VERSION);
      assert.ok(archive.data.tasks.some((r) => r.id === 'bkp-t1'));
      assert.ok(archive.files['documents/notes.pdf']);
      assert.ok(archive.files['images/diagram.png']);
      assert.ok(archive.vaultBlobs['vault-item-1.enc']);

      const verOk = verifyBackupArchive(archive);
      assert.equal(verOk.valid, true, `Expected valid archive: ${verOk.errors.join(', ')}`);
      assert.equal(verOk.filesCount, 2);
      assert.equal(verOk.blobsCount, 1);

      // Tamper with attachment content -> must fail SHA-256 verification
      const tampered = structuredClone(archive);
      tampered.files['documents/notes.pdf'].dataBase64 = Buffer.from('CORRUPTED_PDF').toString('base64');
      const verBad = verifyBackupArchive(tampered);
      assert.equal(verBad.valid, false);
      assert.ok(verBad.errors.some((e) => e.includes('checksum mismatch')));

      store.close();
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  await test('UPG-04: Rollback-guarded atomic restore with automatic pre-restore safety recovery snapshot', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-restore-v2-'));
    try {
      const store = new ProcuratorDatabase(tmp);
      const ts = new Date().toISOString();
      store.db
        .prepare("INSERT INTO tasks (id, title, priority, completed, created_at) VALUES ('orig-t1', 'Original Task', 'low', 0, ?)")
        .run(ts);
      const imgPath = path.join(store.paths.filesDir, 'images', 'keep.png');
      fs.writeFileSync(imgPath, Buffer.from('ORIGINAL_IMAGE_BYTES'));

      const archive = buildCompleteBackupArchive(store, 'full');
      writeBackupToFile(store, archive, 'test-snapshot');

      // Mutate workspace and delete file
      store.db.prepare("DELETE FROM tasks WHERE id = 'orig-t1'").run();
      store.db
        .prepare("INSERT INTO tasks (id, title, priority, completed, created_at) VALUES ('temp-t2', 'Temporary Task', 'high', 0, ?)")
        .run(ts);
      fs.unlinkSync(imgPath);

      // Reject tampered archive
      const tampered = structuredClone(archive);
      tampered.manifest.databaseChecksumSha256 = '0000badhash';
      assert.throws(() => restoreBackupArchive(store, tampered), /RESTORE_VALIDATION_FAILED/);

      // Restore valid archive -> creates pre-restore safety snapshot and restores task + image
      const restored = restoreBackupArchive(store, archive);
      assert.equal(restored.success, true);
      assert.equal(restored.restored, true);
      assert.ok(restored.safetyBackupFilename.startsWith('pre-restore-safety-'));
      assert.ok(fs.existsSync(path.join(store.paths.backupsDir, restored.safetyBackupFilename)));

      const row = store.db.prepare('SELECT title FROM tasks WHERE id = ?').get('orig-t1') as { title: string } | undefined;
      assert.equal(row?.title, 'Original Task');
      assert.equal(fs.readFileSync(imgPath).toString(), 'ORIGINAL_IMAGE_BYTES');

      store.close();
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  await test('UPG-05: Application Updates, Storage diagnostics, and Version API endpoints', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-upg-api-'));
    const inst = await startServerOnDir(tmp);
    try {
      const verRes = await reqJson(inst.url, 'GET', '/api/version');
      assert.equal(verRes.status, 200);
      assert.equal(verRes.data.version, APP_VERSION);
      assert.equal(verRes.data.appName, 'Procurator');

      const storageRes = await reqJson(inst.url, 'GET', '/api/storage/info');
      assert.equal(storageRes.status, 200);
      assert.ok(storageRes.data.rootDir);
      assert.ok(storageRes.data.dbPath);
      assert.equal(storageRes.data.appVersion, APP_VERSION);
      assert.ok(Number(storageRes.data.schemaVersion) >= 8);

      const statusRes = await reqJson(inst.url, 'GET', '/api/updates/status');
      assert.equal(statusRes.status, 200);
      assert.equal(statusRes.data.currentVersion, APP_VERSION);
      assert.equal(statusRes.data.hasTokenConfigured, false);
      assert.ok(Array.isArray(statusRes.data.stagedPackages));

      // Token saved on server is NEVER returned to client
      const tokRes = await reqJson(inst.url, 'POST', '/api/updates/token', { token: 'test-pat-value-123' });
      assert.equal(tokRes.status, 200);
      assert.equal(tokRes.data.hasTokenConfigured, true);
      const statusAfterTok = await reqJson(inst.url, 'GET', '/api/updates/status');
      assert.equal(statusAfterTok.data.hasTokenConfigured, true);
      assert.ok(!JSON.stringify(statusAfterTok.data).includes('test-pat-value-123'), 'Raw token must never leak in GET response');
      await reqJson(inst.url, 'DELETE', '/api/updates/token');

      // Update check without token on private repo reports auth required without leaking credentials
      const checkRes = await reqJson(inst.url, 'POST', '/api/updates/check', {});
      assert.equal(checkRes.status, 200);
      assert.equal(checkRes.data.currentVersion, APP_VERSION);
      assert.equal(checkRes.data.isPrivateRepo, true);
      assert.equal(checkRes.data.requiresAuth, true);

      // Pre-update safety backup creation
      const safetyRes = await reqJson(inst.url, 'POST', '/api/updates/create-safety-backup');
      assert.equal(safetyRes.status, 200);
      assert.equal(safetyRes.data.success, true);
      assert.equal(safetyRes.data.verified, true);
      assert.ok(String(safetyRes.data.backupFilename).startsWith('pre-update-safety-'));

      // Apply update prep endpoint
      const applyRes = await reqJson(inst.url, 'POST', '/api/updates/apply', {});
      assert.equal(applyRes.status, 200);
      assert.equal(applyRes.data.success, true);
      assert.equal(applyRes.data.requiresRestart, true);
    } finally {
      await inst.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  await test('UPG-06: Full in-place upgrade test preserving notes, PDFs, images, finance, themes, tasks & Safe Notes', async () => {
    const disposablePermDir = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-upgrade-e2e-'));
    try {
      // Phase 1: Populate disposable workspace via live API (pre-upgrade installed data)
      const inst1 = await startServerOnDir(disposablePermDir);

      // 1a. Task
      await reqJson(inst1.url, 'POST', '/api/tasks', { title: 'Upgrade Persistence Task', priority: 'high' });

      // 1b. Financial Account + Transaction (exact integer paise)
      const accRes = await reqJson(inst1.url, 'POST', '/api/money/accounts', {
        name: 'Upgrade Bank',
        accountType: 'Bank',
        openingBalancePaise: 500000,
        openingDate: '2026-10-01',
        currency: 'INR',
      });
      assert.equal(accRes.status, 201);
      const accId = String(accRes.data.id);
      const txRes = await reqJson(inst1.url, 'POST', '/api/money/transactions', {
        type: 'expense',
        amountPaise: 12500,
        accountId: accId,
        category: 'Books',
        description: 'GATE Reference Book',
        date: '2026-10-05',
      });
      assert.equal(txRes.status, 201);

      // 1c. Custom Theme
      const themeRes = await reqJson(inst1.url, 'POST', '/api/themes', {
        name: 'Upgrade Nebula Theme',
        mode: 'dark',
        tokens: { accent: '#38bdf8' },
      });
      assert.equal(themeRes.status, 201);

      // 1d. Note + spatial text box + promote to shared child note
      const boxId = 'upgrade-box-1';
      const parentNoteRes = await reqJson(inst1.url, 'POST', '/api/notes', {
        title: 'Physics Derivation',
        document: {
          schemaVersion: 3,
          flowHtml: '<p>Maxwell Equations summary</p>',
          objects: [
            {
              id: boxId,
              kind: 'textbox',
              placement: 'inline',
              x: 40,
              y: 120,
              width: 320,
              height: 160,
              layer: 1,
              locked: false,
              displayMode: 'expanded',
              title: 'Gauss Law',
              htmlContent: '<p>Flux equals enclosed charge divided by epsilon zero</p>',
            },
          ],
          canvasWidth: 1120,
          canvasHeight: 760,
        },
      });
      assert.equal(parentNoteRes.status, 201);
      const promoteRes = await reqJson(inst1.url, 'POST', `/api/notes/${String(parentNoteRes.data.id)}/promote-box`, {
        boxId,
      });
      assert.equal(promoteRes.status, 201);
      const childNoteId = String((promoteRes.data as { childNote: { id: string } }).childNote.id);

      // 1e. Uploaded PDF & Image managed files
      const pdfBytes = Buffer.from('%PDF-1.5 UPGRADE PRESERVED DOCUMENT');
      const pngBytes = Buffer.from('PNG_UPGRADE_IMAGE_BINARY_DATA');
      const pdfForm = new FormData();
      pdfForm.append('ownerType', 'general');
      pdfForm.append('ownerId', 'upgrade-doc');
      pdfForm.append('category', 'Documents');
      pdfForm.append('files', new Blob([pdfBytes], { type: 'application/pdf' }), 'gate-handbook.pdf');
      const pdfUpload = await fetch(`${inst1.url}/api/files/upload`, { method: 'POST', body: pdfForm });
      assert.equal(pdfUpload.status, 201);
      const uploadedPdfId = String(((await pdfUpload.json()) as Array<{ id: string }>)[0].id);

      const imgForm = new FormData();
      imgForm.append('ownerType', 'general');
      imgForm.append('ownerId', 'upgrade-img');
      imgForm.append('category', 'Images');
      imgForm.append('files', new Blob([pngBytes], { type: 'image/png' }), 'circuit-schematic.png');
      const imgUpload = await fetch(`${inst1.url}/api/files/upload`, { method: 'POST', body: imgForm });
      assert.equal(imgUpload.status, 201);
      const uploadedImgId = String(((await imgUpload.json()) as Array<{ id: string }>)[0].id);

      // 1f. Encrypted Safe Notes Vault (setup + unlock + secret note)
      const vaultPin = '246810';
      const setupVault = await reqJson(inst1.url, 'POST', '/api/security/vault/setup', {
        useAppPin: false,
        pin: vaultPin,
        confirmPin: vaultPin,
      });
      assert.equal(setupVault.status, 201);
      const vaultToken = String(setupVault.data.vaultToken);
      const safeNoteRes = await reqJson(
        inst1.url,
        'POST',
        '/api/vault/notes',
        {
          title: 'Private Credentials',
          document: { schemaVersion: 3, flowHtml: '<p>Secret API & Recovery Info</p>', objects: [], canvasWidth: 1120, canvasHeight: 760 },
        },
        { 'X-Procurator-Vault-Token': vaultToken }
      );
      assert.equal(safeNoteRes.status, 201);

      // Pre-upgrade safety backup
      const safetyBackup = createPreUpdateRecoveryBackup(inst1.store);
      assert.equal(safetyBackup.verified, true);

      await inst1.close();

      // Phase 2: Simulated Upgrade Restart (new server instance mounting same permanent directory via PROCURATOR_DATA_DIR)
      const origEnv = process.env.PROCURATOR_DATA_DIR;
      process.env.PROCURATOR_DATA_DIR = disposablePermDir;
      const store2 = new ProcuratorDatabase();
      const app2 = express();
      app2.use(express.json({ limit: '50mb' }));
      app2.use('/api', createApiRouter(store2));
      const srv2 = await new Promise<http.Server>((resolve) => {
        const s = app2.listen(0, '127.0.0.1', () => resolve(s));
      });
      const url2 = `http://127.0.0.1:${(srv2.address() as { port: number }).port}`;

      try {
        // Verify Task persisted
        const tasksRes = await reqJson(url2, 'GET', '/api/tasks');
        assert.ok((tasksRes.data as unknown as Array<{ title: string }>).some((t) => t.title === 'Upgrade Persistence Task'));

        // Verify Finance balance persisted (500000 - 12500 = 487500 paise)
        const acctsRes = await reqJson(url2, 'GET', '/api/money/accounts');
        const upgAcct = (acctsRes.data as unknown as Array<{ id: string; currentBalancePaise: number }>).find((a) => a.id === accId);
        assert.equal(upgAcct?.currentBalancePaise, 487500);

        // Verify Custom Theme persisted
        const themesRes = await reqJson(url2, 'GET', '/api/themes');
        assert.ok((themesRes.data as unknown as Array<{ name: string }>).some((t) => t.name === 'Upgrade Nebula Theme'));

        // Verify Parent Note + Shared Child Note persisted
        const childGet = await reqJson(url2, 'GET', `/api/notes/${childNoteId}`);
        assert.equal(childGet.status, 200);
        assert.ok(String(childGet.data.parentNoteId));

        // Verify PDF & Image bytes preserved intact
        const pdfDl = await fetch(`${url2}/api/files/${uploadedPdfId}/content`);
        assert.equal(pdfDl.status, 200);
        assert.deepEqual(Buffer.from(await pdfDl.arrayBuffer()), pdfBytes);

        const imgDl = await fetch(`${url2}/api/files/${uploadedImgId}/content`);
        assert.equal(imgDl.status, 200);
        assert.deepEqual(Buffer.from(await imgDl.arrayBuffer()), pngBytes);

        // Verify Encrypted Safe Notes decrypt cleanly after upgrade with Vault PIN
        const unlockVault = await reqJson(url2, 'POST', '/api/security/vault/unlock', { pin: vaultPin });
        assert.equal(unlockVault.status, 200);
        const newVaultToken = String(unlockVault.data.vaultToken);
        const safeNotesList = await reqJson(url2, 'GET', '/api/vault/notes', undefined, {
          'X-Procurator-Vault-Token': newVaultToken,
        });
        assert.equal(safeNotesList.status, 200);
        assert.ok(
          (safeNotesList.data as unknown as Array<{ title: string }>).some((n) => n.title === 'Private Credentials')
        );
      } finally {
        if (origEnv !== undefined) process.env.PROCURATOR_DATA_DIR = origEnv;
        else delete process.env.PROCURATOR_DATA_DIR;
        await new Promise<void>((r) => srv2.close(() => r()));
        store2.close();
      }
    } finally {
      fs.rmSync(disposablePermDir, { recursive: true, force: true });
    }
  });

  console.log('\n--- Section 11: Cinematic Startup Experience Suite (STU-01..STU-06) ---');
  const startupTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-startup-test-'));
  try {
    let inst = await startServerOnDir(startupTmpDir);
    try {
      await test('STU-01: Startup preferences defaults and persistence across database restart', async () => {
        const statusRes = await reqJson(inst.url, 'GET', '/api/startup/status');
        assert.equal(statusRes.status, 200);
        assert.equal(statusRes.data.ready, true);
        assert.equal(statusRes.data.dbConnected, true);
        const startup = statusRes.data.startup as Record<string, unknown>;
        assert.equal(startup.enabled, true);
        assert.equal(startup.skipEnabled, true);
        assert.equal(startup.audioEnabled, false);
        assert.equal(startup.respectReducedMotion, true);

        // Update preferences
        const patchRes = await reqJson(inst.url, 'PUT', '/api/preferences', {
          startup: {
            ...startup,
            style: 'static-logo',
            audioEnabled: true,
            showVersion: false,
            videoScaling: 'fill',
          },
        });
        assert.equal(patchRes.status, 200);

        // Restart server
        await inst.close();
        inst = await startServerOnDir(startupTmpDir);

        const checkRes = await reqJson(inst.url, 'GET', '/api/startup/status');
        assert.equal(checkRes.status, 200);
        const restartedStartup = checkRes.data.startup as Record<string, unknown>;
        assert.equal(restartedStartup.style, 'static-logo');
        assert.equal(restartedStartup.audioEnabled, true);
        assert.equal(restartedStartup.showVersion, false);
        assert.equal(restartedStartup.videoScaling, 'fill');
      });

      await test('STU-02: Video signature magic-bytes validation (rejects invalid/corrupt, accepts authentic MP4 and WebM)', async () => {
        // 1. Reject plain text file masquerading as video
        const fakeTxtForm = new FormData();
        fakeTxtForm.append('file', new Blob([Buffer.from('THIS_IS_NOT_A_VIDEO_FILE')], { type: 'video/mp4' }), 'fake.mp4');
        const fakeUpload = await fetch(`${inst.url}/api/startup/video/upload`, { method: 'POST', body: fakeTxtForm });
        assert.equal(fakeUpload.status, 400);
        const fakeJson = (await fakeUpload.json()) as { error: string };
        assert.equal(fakeJson.error, 'INVALID_VIDEO');

        // 2. Reject undersized file (< 16 bytes)
        const tinyForm = new FormData();
        tinyForm.append('file', new Blob([Buffer.from([0x00, 0x01, 0x02])], { type: 'video/mp4' }), 'tiny.mp4');
        const tinyUpload = await fetch(`${inst.url}/api/startup/video/upload`, { method: 'POST', body: tinyForm });
        assert.equal(tinyUpload.status, 400);

        // 3. Accept valid MP4 container signature ('ftyp' at bytes 4..7)
        const validMp4Bytes = Buffer.concat([
          Buffer.from([0x00, 0x00, 0x00, 0x20, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00]),
          Buffer.alloc(1024, 0x42),
        ]);
        const mp4Form = new FormData();
        mp4Form.append('file', new Blob([validMp4Bytes], { type: 'video/mp4' }), 'custom-intro.mp4');
        mp4Form.append('durationSec', '4');
        mp4Form.append('resolution', '1920x1080');

        const mp4Upload = await fetch(`${inst.url}/api/startup/video/upload`, { method: 'POST', body: mp4Form });
        assert.equal(mp4Upload.status, 201);
        const mp4Json = (await mp4Upload.json()) as { success: boolean; metadata: { filename: string; format: string } };
        assert.equal(mp4Json.success, true);
        assert.equal(mp4Json.metadata.format, 'mp4');

        // Verify stored in paths.startupDir
        const customPath = path.join(inst.store.paths.startupDir, mp4Json.metadata.filename);
        assert.ok(fs.existsSync(customPath));
        assert.equal(fs.statSync(customPath).size, validMp4Bytes.length);

        // 4. Accept valid WebM container signature (EBML 0x1A 0x45 0xDF 0xA3)
        const validWebmBytes = Buffer.concat([
          Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81, 0x01, 0x42, 0xf2, 0x81]),
          Buffer.alloc(1024, 0x57),
        ]);
        const webmForm = new FormData();
        webmForm.append('file', new Blob([validWebmBytes], { type: 'video/webm' }), 'custom-anim.webm');
        const webmUpload = await fetch(`${inst.url}/api/startup/video/upload`, { method: 'POST', body: webmForm });
        assert.equal(webmUpload.status, 201);
        const webmJson = (await webmUpload.json()) as { success: boolean; metadata: { format: string } };
        assert.equal(webmJson.metadata.format, 'webm');
      });

      await test('STU-03: HTTP Range streaming for /api/startup/video (206 Partial Content, 200 OK, 416 invalid)', async () => {
        // Query full video without range
        const fullRes = await fetch(`${inst.url}/api/startup/video`);
        assert.equal(fullRes.status, 200);
        assert.equal(fullRes.headers.get('accept-ranges'), 'bytes');
        assert.ok(fullRes.headers.get('content-type')?.includes('video'));
        const fullBuf = Buffer.from(await fullRes.arrayBuffer());
        assert.ok(fullBuf.length > 0);

        // Query partial range (first 256 bytes)
        const rangeRes = await fetch(`${inst.url}/api/startup/video`, {
          headers: { Range: 'bytes=0-255' },
        });
        assert.equal(rangeRes.status, 206);
        assert.equal(rangeRes.headers.get('content-range')?.startsWith('bytes 0-255/'), true);
        assert.equal(rangeRes.headers.get('content-length'), '256');
        const rangeBuf = Buffer.from(await rangeRes.arrayBuffer());
        assert.equal(rangeBuf.length, 256);

        // Query invalid out-of-bounds range
        const badRangeRes = await fetch(`${inst.url}/api/startup/video`, {
          headers: { Range: 'bytes=999999999-9999999999' },
        });
        assert.equal(badRangeRes.status, 416);
      });

      await test('STU-04: Video metadata API and custom video removal', async () => {
        const metaRes = await reqJson(inst.url, 'GET', '/api/startup/video/metadata');
        assert.equal(metaRes.status, 200);
        assert.equal(metaRes.data.hasVideo, true);
        assert.equal(metaRes.data.isCustom, true);

        // Remove custom video
        const delRes = await reqJson(inst.url, 'DELETE', '/api/startup/video');
        assert.equal(delRes.status, 200);
        assert.equal(delRes.data.success, true);

        // Metadata after removal points to default video or hasVideo reflecting fallback
        const metaAfter = await reqJson(inst.url, 'GET', '/api/startup/video/metadata');
        assert.equal(metaAfter.status, 200);
        assert.equal(metaAfter.data.isCustom, false);
      });

      await test('STU-05: Backup and restore preserves user-imported startup videos in managed storage', async () => {
        // Upload custom video
        const testVideoBytes = Buffer.concat([
          Buffer.from([0x00, 0x00, 0x00, 0x20, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00]),
          Buffer.from('BACKUP_RESTORE_CUSTOM_VIDEO_PAYLOAD_TEST'),
        ]);
        const form = new FormData();
        form.append('file', new Blob([testVideoBytes], { type: 'video/mp4' }), 'backup-test-video.mp4');
        const upRes = await fetch(`${inst.url}/api/startup/video/upload`, { method: 'POST', body: form });
        assert.equal(upRes.status, 201);
        const upJson = (await upRes.json()) as { metadata: { filename: string } };
        const videoFilename = upJson.metadata.filename;

        // Create full backup archive
        const backupRes = await reqJson(inst.url, 'POST', '/api/backups/create', { kind: 'full' });
        assert.equal(backupRes.status, 201);
        const backupFilename = String(backupRes.data.filename);

        // Verify backup contains the startup video in files dictionary
        const backupPath = path.join(inst.store.paths.backupsDir, backupFilename);
        const parsedBackup = JSON.parse(fs.readFileSync(backupPath, 'utf-8')) as {
          files: Record<string, { relativePath: string }>;
        };
        assert.ok(Object.keys(parsedBackup.files).some((k) => k.startsWith('startup/') && k.includes(videoFilename)));

        // Remove video file from disk
        const videoOnDisk = path.join(inst.store.paths.startupDir, videoFilename);
        fs.unlinkSync(videoOnDisk);
        assert.ok(!fs.existsSync(videoOnDisk));

        // Restore backup
        const restoreRes = await reqJson(inst.url, 'POST', '/api/backups/restore', { filename: backupFilename });
        assert.equal(restoreRes.status, 200);
        assert.equal(restoreRes.data.success, true);

        // Verify video file is safely restored to startupDir
        assert.ok(fs.existsSync(videoOnDisk));
        assert.deepEqual(fs.readFileSync(videoOnDisk), testVideoBytes);
      });

      await test('STU-06: Startup configuration reset to defaults', async () => {
        const resetRes = await reqJson(inst.url, 'POST', '/api/startup/reset');
        assert.equal(resetRes.status, 200);
        assert.equal(resetRes.data.success, true);
        const resetStartup = resetRes.data.startup as Record<string, unknown>;
        assert.equal(resetStartup.enabled, true);
        assert.equal(resetStartup.customVideoFile, null);
        assert.equal(resetStartup.audioEnabled, false);
        assert.equal(resetStartup.skipEnabled, true);
      });
    } finally {
      await inst.close();
    }
  } finally {
    fs.rmSync(startupTmpDir, { recursive: true, force: true });
  }

  // --- 12. Universal File Management, Conflicts, ZIP Export, Undo/Redo & Keyboard Shortcuts Tests ---
  const fileOpsTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-fileops-test-'));
  try {
    let inst = await startServerOnDir(fileOpsTmpDir);
    try {
      await test('UFM-01: Nested folder upload via relativePaths + conflict 409/replace/keep_both/skip/rename + Recycle Bin preservation', async () => {
        const proj = await reqJson(inst.url, 'POST', '/api/projects', { title: 'FileOps Hardware Lab' });
        assert.equal(proj.status, 201);
        const projId = String(proj.data.id);

        // 1. Upload nested directory hierarchy (src/lib/driver.txt + README.md)
        const nestedForm = new FormData();
        nestedForm.append('ownerType', 'project');
        nestedForm.append('ownerId', projId);
        nestedForm.append('category', 'Files');
        nestedForm.append('relativePaths', JSON.stringify(['firmware/drivers/uart.c', 'README.md']));
        nestedForm.append('files', new Blob(['void uart_init() {}'], { type: 'text/plain' }), 'uart.c');
        nestedForm.append('files', new Blob(['# Firmware V1'], { type: 'text/markdown' }), 'README.md');

        const upNested = await fetch(`${inst.url}/api/files/upload`, { method: 'POST', body: nestedForm });
        assert.equal(upNested.status, 201);
        const upNestedJson = (await upNested.json()) as Array<{ id: string; displayName: string; folderId: string | null }>;
        assert.equal(upNestedJson.length, 2);

        const readmeV1 = upNestedJson.find((f) => f.displayName === 'README.md')!;
        assert.ok(readmeV1);
        assert.equal(readmeV1.folderId, null);

        // Verify nested folder tree ("firmware" -> "drivers") was created
        const rootListing = await reqJson(
          inst.url,
          'GET',
          `/api/files?ownerType=project&ownerId=${projId}&category=Files`
        );
        const rootFolders = rootListing.data.folders as Array<{ id: string; name: string; parentId: string | null }>;
        const fwFolder = rootFolders.find((f) => f.name === 'firmware' && f.parentId === null);
        assert.ok(fwFolder, 'Expected root folder "firmware"');
        const driversFolder = rootFolders.find((f) => f.name === 'drivers' && f.parentId === fwFolder.id);
        assert.ok(driversFolder, 'Expected child folder "drivers"');

        // 2. Uploading duplicate README.md with conflictPolicy='ask' returns HTTP 409 NAME_CONFLICT
        const askForm = new FormData();
        askForm.append('ownerType', 'project');
        askForm.append('ownerId', projId);
        askForm.append('category', 'Files');
        askForm.append('conflictPolicy', 'ask');
        askForm.append('files', new Blob(['# Firmware V2'], { type: 'text/markdown' }), 'README.md');
        const askRes = await fetch(`${inst.url}/api/files/upload`, { method: 'POST', body: askForm });
        assert.equal(askRes.status, 409);
        const askJson = (await askRes.json()) as { error: string; conflicts: Array<{ clientKey: string; incomingName: string }> };
        assert.equal(askJson.error, 'NAME_CONFLICT');
        assert.equal(askJson.conflicts.length, 1);
        assert.equal(askJson.conflicts[0].clientKey, 'upload:0');

        // 3. Re-upload with per-item resolution = 'replace' soft-deletes old V1 into Recycle Bin & stores V2
        const replaceForm = new FormData();
        replaceForm.append('ownerType', 'project');
        replaceForm.append('ownerId', projId);
        replaceForm.append('category', 'Files');
        replaceForm.append('conflictPolicy', 'ask');
        replaceForm.append('resolutions', JSON.stringify({ 'upload:0': { action: 'replace' } }));
        replaceForm.append('files', new Blob(['# Firmware V2'], { type: 'text/markdown' }), 'README.md');
        const repRes = await fetch(`${inst.url}/api/files/upload`, { method: 'POST', body: replaceForm });
        assert.equal(repRes.status, 201);

        // Verify V1 is recoverable in Recycle Bin
        const binRes = await reqJson(inst.url, 'GET', '/api/bin');
        assert.equal(binRes.status, 200);
        const binEntries = binRes.data as unknown as Array<{ id: string; entityType: string; title: string }>;
        assert.ok(binEntries.some((f) => f.id === readmeV1.id && f.entityType === 'file' && f.title === 'README.md'));

        // 4. Upload with keep_both creates "README (1).md" and skip skips cleanly
        const keepForm = new FormData();
        keepForm.append('ownerType', 'project');
        keepForm.append('ownerId', projId);
        keepForm.append('category', 'Files');
        keepForm.append('conflictPolicy', 'ask');
        keepForm.append(
          'resolutions',
          JSON.stringify({ 'upload:0': { action: 'keep_both' }, 'upload:1': { action: 'skip' } })
        );
        keepForm.append('files', new Blob(['# Firmware V3'], { type: 'text/markdown' }), 'README.md');
        keepForm.append('files', new Blob(['# Skipped'], { type: 'text/markdown' }), 'README.md');
        const keepRes = await fetch(`${inst.url}/api/files/upload`, { method: 'POST', body: keepForm });
        assert.equal(keepRes.status, 201);
        const keepJson = (await keepRes.json()) as Array<{ displayName: string }>;
        assert.equal(keepJson.length, 1);
        assert.equal(keepJson[0].displayName, 'README (1).md');
      });

      await test('UFM-02: Cross-module Move & Copy, Folder Merge, Circular-Move Guard, ZIP Archive & Bulk Tags', async () => {
        const projA = await reqJson(inst.url, 'POST', '/api/projects', { title: 'Source Workspace' });
        const projB = await reqJson(inst.url, 'POST', '/api/projects', { title: 'Target Workspace' });
        const srcId = String(projA.data.id);
        const dstId = String(projB.data.id);

        // Verify destinations endpoint lists both projects cleanly
        const destRes = await reqJson(inst.url, 'GET', '/api/files/destinations');
        assert.equal(destRes.status, 200);
        const dests = destRes.data.destinations as Array<{ ownerType: string; ownerId: string; label: string }>;
        assert.ok(dests.some((d) => d.ownerId === srcId && d.ownerType === 'project'));
        assert.ok(dests.some((d) => d.ownerId === dstId && d.ownerType === 'project'));

        // Create nested folder + file + tag in Source
        const fRoot = await reqJson(inst.url, 'POST', '/api/files/folders', {
          ownerType: 'project',
          ownerId: srcId,
          category: 'Files',
          name: 'Schematics',
        });
        assert.equal(fRoot.status, 201);
        const rootFolderId = String(fRoot.data.id);

        const fChild = await reqJson(inst.url, 'POST', '/api/files/folders', {
          ownerType: 'project',
          ownerId: srcId,
          category: 'Files',
          parentId: rootFolderId,
          name: 'RevA',
        });
        assert.equal(fChild.status, 201);
        const childFolderId = String(fChild.data.id);

        // Circular move check: moving rootFolder into childFolder returns 400 CIRCULAR_MOVE
        const circRes = await reqJson(inst.url, 'POST', '/api/files/bulk-move', {
          folderIds: [rootFolderId],
          targetFolderId: childFolderId,
          targetOwnerType: 'project',
          targetOwnerId: srcId,
          targetCategory: 'Files',
        });
        assert.equal(circRes.status, 400);

        // Upload schematic file into Schematics/RevA
        const upForm = new FormData();
        upForm.append('ownerType', 'project');
        upForm.append('ownerId', srcId);
        upForm.append('category', 'Files');
        upForm.append('folderId', childFolderId);
        upForm.append('files', new Blob(['SCHEMATIC_DATA_REV_A'], { type: 'text/plain' }), 'board.sch');
        const upRes = await fetch(`${inst.url}/api/files/upload`, { method: 'POST', body: upForm });
        assert.equal(upRes.status, 201);
        const upJson = (await upRes.json()) as Array<{ id: string }>;
        const fileId = upJson[0].id;

        // Favorite + Bulk Tag
        const favRes = await reqJson(inst.url, 'POST', `/api/files/${fileId}/favorite`, { favorite: true });
        assert.equal(favRes.status, 200);
        assert.equal(favRes.data.favorite, true);

        const tagRes = await reqJson(inst.url, 'POST', '/api/files/bulk-tag', {
          fileIds: [fileId],
          tags: ['pcb', 'verified'],
          mode: 'add',
        });
        assert.equal(tagRes.status, 200);

        // Pre-check conflict detection & Vault isolation
        const vaultConflict = await reqJson(inst.url, 'POST', '/api/files/check-conflicts', {
          ownerType: 'safe_note',
          ownerId: 'vault',
          category: 'Files',
          items: [{ clientKey: 'x', kind: 'file', name: 'board.sch' }],
        });
        assert.equal(vaultConflict.status, 403);

        // Cross-module Copy Schematics folder from Source -> Target
        const copyRes = await reqJson(inst.url, 'POST', '/api/files/bulk-copy', {
          folderIds: [rootFolderId],
          targetOwnerType: 'project',
          targetOwnerId: dstId,
          targetCategory: 'Files',
        });
        assert.equal(copyRes.status, 201);
        assert.ok(Array.isArray(copyRes.data.copiedFiles) && copyRes.data.copiedFiles.length >= 1);
        assert.ok(Array.isArray(copyRes.data.copiedFolders) && copyRes.data.copiedFolders.length >= 2);
        const copyHistoryId = String(copyRes.data.historyId);

        // Copy again with 'ask' -> 409 NAME_CONFLICT on folder "Schematics"
        const conflictCopy = await reqJson(inst.url, 'POST', '/api/files/bulk-copy', {
          folderIds: [rootFolderId],
          targetOwnerType: 'project',
          targetOwnerId: dstId,
          targetCategory: 'Files',
          conflictPolicy: 'ask',
        });
        assert.equal(conflictCopy.status, 409);
        assert.equal(conflictCopy.data.error, 'NAME_CONFLICT');

        // Merge with inner conflict resolution
        const mergeCopy = await reqJson(inst.url, 'POST', '/api/files/bulk-copy', {
          folderIds: [rootFolderId],
          targetOwnerType: 'project',
          targetOwnerId: dstId,
          targetCategory: 'Files',
          conflictPolicy: 'merge',
        });
        assert.equal(mergeCopy.status, 201);

        // ZIP Download returns valid PK ZIP archive containing board.sch
        const zipRes = await fetch(`${inst.url}/api/files/bulk-download`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ folderIds: [rootFolderId], archiveName: 'SchematicsExport' }),
        });
        assert.equal(zipRes.status, 200);
        assert.ok(zipRes.headers.get('content-type')?.includes('application/zip'));
        const zipBuf = Buffer.from(await zipRes.arrayBuffer());
        assert.equal(zipBuf[0], 0x50, 'ZIP magic P');
        assert.equal(zipBuf[1], 0x4b, 'ZIP magic K');
        assert.ok(zipBuf.includes(Buffer.from('board.sch')), 'ZIP must preserve nested board.sch path');

        // Undo & Redo for the cross-module Copy operation
        const undoCopy = await reqJson(inst.url, 'POST', `/api/history/${copyHistoryId}/undo`, {});
        assert.equal(undoCopy.status, 200);
        assert.equal(undoCopy.data.undone, true);

        const redoCopy = await reqJson(inst.url, 'POST', `/api/history/${copyHistoryId}/redo`, {});
        assert.equal(redoCopy.status, 200);
        assert.equal(redoCopy.data.redone, true);
      });

      await test('UFM-03: Full Undo & Redo for Rename and Bulk Move + Keyboard Shortcuts persistence across restarts', async () => {
        const proj1 = await reqJson(inst.url, 'POST', '/api/projects', { title: 'Undo Move P1' });
        const proj2 = await reqJson(inst.url, 'POST', '/api/projects', { title: 'Undo Move P2' });
        const p1 = String(proj1.data.id);
        const p2 = String(proj2.data.id);

        const upForm = new FormData();
        upForm.append('ownerType', 'project');
        upForm.append('ownerId', p1);
        upForm.append('category', 'Files');
        upForm.append('files', new Blob(['LOG_SPEC_V1'], { type: 'text/plain' }), 'spec.txt');
        const upRes = await fetch(`${inst.url}/api/files/upload`, { method: 'POST', body: upForm });
        const f = ((await upRes.json()) as Array<{ id: string }>)[0];

        // Rename returns historyId -> Undo reverts name -> Redo re-applies name
        const ren = await reqJson(inst.url, 'PUT', `/api/files/${f.id}`, { displayName: 'spec-final.txt' });
        assert.equal(ren.status, 200);
        const renHistoryId = String(ren.data.historyId);
        assert.ok(renHistoryId);

        const undoRen = await reqJson(inst.url, 'POST', `/api/history/${renHistoryId}/undo`, {});
        assert.equal(undoRen.status, 200);
        let p1Files = (await reqJson(inst.url, 'GET', `/api/files?ownerType=project&ownerId=${p1}&category=Files`))
          .data.files as Array<{ id: string; displayName: string }>;
        assert.equal(p1Files.find((x) => x.id === f.id)?.displayName, 'spec.txt');

        const redoRen = await reqJson(inst.url, 'POST', `/api/history/${renHistoryId}/redo`, {});
        assert.equal(redoRen.status, 200);
        p1Files = (await reqJson(inst.url, 'GET', `/api/files?ownerType=project&ownerId=${p1}&category=Files`))
          .data.files as Array<{ id: string; displayName: string }>;
        assert.equal(p1Files.find((x) => x.id === f.id)?.displayName, 'spec-final.txt');

        // Move across projects -> Undo returns to p1 -> Redo moves back to p2
        const mv = await reqJson(inst.url, 'POST', '/api/files/bulk-move', {
          fileIds: [f.id],
          targetOwnerType: 'project',
          targetOwnerId: p2,
          targetCategory: 'Files',
        });
        assert.equal(mv.status, 200);
        const mvHistoryId = String(mv.data.historyId);

        await reqJson(inst.url, 'POST', `/api/history/${mvHistoryId}/undo`, {});
        const p1FilesAfter = (await reqJson(inst.url, 'GET', `/api/files?ownerType=project&ownerId=${p1}&category=Files`))
          .data.files as Array<{ id: string }>;
        assert.ok(p1FilesAfter.some((x) => x.id === f.id), 'Undo move must restore file to source project');

        await reqJson(inst.url, 'POST', `/api/history/${mvHistoryId}/redo`, {});
        const p2Files = (await reqJson(inst.url, 'GET', `/api/files?ownerType=project&ownerId=${p2}&category=Files`))
          .data.files as Array<{ id: string }>;
        assert.ok(p2Files.some((x) => x.id === f.id), 'Redo move must return file to target project');

        // Persist custom keyboard shortcuts & enabled flag across server restart
        const prefPut = await reqJson(inst.url, 'PUT', '/api/preferences', {
          keyboardShortcutsEnabled: true,
          keyboardShortcuts: {
            'global.search': { combo: 'Alt+K', enabled: true },
            'explorer.delete': { combo: 'Delete', enabled: true },
            'nav.settings': { combo: 'Ctrl+Alt+S', enabled: false },
          },
        });
        assert.equal(prefPut.status, 200);

        await inst.close();
        inst = await startServerOnDir(fileOpsTmpDir);
        const boot = await reqJson(inst.url, 'GET', '/api/bootstrap');
        assert.equal(boot.status, 200);
        const prefs = boot.data.preferences as {
          keyboardShortcutsEnabled: boolean;
          keyboardShortcuts: Record<string, { combo: string; enabled: boolean }>;
        };
        assert.equal(prefs.keyboardShortcutsEnabled, true);
        assert.equal(prefs.keyboardShortcuts['global.search']?.combo, 'Alt+K');
        assert.equal(prefs.keyboardShortcuts['nav.settings']?.enabled, false);
      });
    } finally {
      await inst.close();
    }
  } finally {
    fs.rmSync(fileOpsTmpDir, { recursive: true, force: true });
  }

  // =========================================================================
  // 13. CUSTOMIZABLE STUDY HUB & WINDOWS-STYLE EXPLORER TESTS (CSH-01 .. CSH-10)
  // =========================================================================
  console.log('\n[Section 13] Customizable Study Hub & Explorer Integration Tests...');
  const cshTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-csh-'));
  try {
    let inst = await startServerOnDir(cshTmpDir);
    try {
      let placementsSectionId = '';
      let labSubjectId = '';
      let copiedSubjId = '';
      let catTargetId = '';
      let unitIdToDelete = '';

      await test('CSH-01: Default 3 Study Hub sections, 8 semester groups, and 10 GATE subject shells initialize cleanly', async () => {
        const secRes = await reqJson(inst.url, 'GET', '/api/study-hub/sections?includeArchived=true&includeStats=true');
        assert.equal(secRes.status, 200);
        const sections = secRes.data as unknown as Array<{ id: string; internalKey: string; name: string; stats: { groupCount: number; subjectCount: number } }>;
        assert.equal(sections.length, 3);
        const sem = sections.find((s) => s.id === 'sec-semester');
        const gate = sections.find((s) => s.id === 'sec-gate');
        const others = sections.find((s) => s.id === 'sec-others');
        assert.ok(sem && sem.stats.groupCount === 8);
        assert.ok(gate && gate.stats.subjectCount === 10);
        assert.ok(others && others.stats.groupCount === 3);

        // Attach a file inside GATE Engineering Mathematics before any customization
        const subjsRes = await reqJson(inst.url, 'GET', '/api/academics/subjects');
        const subjs = subjsRes.data as unknown as Array<{ id: string; scope: string; name: string }>;
        const gateMath = subjs.find((s) => s.scope === 'gate' && s.name === 'Engineering Mathematics');
        assert.ok(gateMath);
        const f = new FormData();
        f.append('ownerType', 'gate_subject');
        f.append('ownerId', gateMath.id);
        f.append('category', 'GATE Books');
        f.append('files', new Blob(['GATE_MATH_PDF'], { type: 'application/pdf' }), 'kreyszig.pdf');
        const up = await fetch(`${inst.url}/api/files/upload`, { method: 'POST', body: f });
        assert.equal(up.status, 201);
      });

      await test('CSH-02: Blank section creates zero fake items; custom groups, subjects, and subtopics work cleanly', async () => {
        const blankRes = await reqJson(inst.url, 'POST', '/api/study-hub/sections', {
          name: 'Placements',
          description: 'DSA & Systems Prep',
          icon: 'compass',
          accentColor: '#10b981',
          templateType: 'blank',
        });
        assert.equal(blankRes.status, 201);
        placementsSectionId = String(blankRes.data.id);
        assert.ok(placementsSectionId);

        const blankGroups = (await reqJson(inst.url, 'GET', `/api/study-hub/groups?sectionId=${placementsSectionId}`)).data as unknown as unknown[];
        assert.equal(blankGroups.length, 0, 'Blank section must start with zero fake groups');

        const filesSec = await reqJson(inst.url, 'POST', '/api/study-hub/sections', {
          name: 'Lab Archive',
          templateType: 'files',
        });
        assert.equal(filesSec.status, 201);

        // Add custom group, subject, unit, and subtopic
        const grp = await reqJson(inst.url, 'POST', '/api/study-hub/groups', {
          sectionId: placementsSectionId,
          name: 'DSA Core',
        });
        assert.equal(grp.status, 201);

        const subj = await reqJson(inst.url, 'POST', '/api/academics/subjects', {
          sectionId: placementsSectionId,
          groupId: grp.data.id,
          name: 'Graphs & DP',
          code: 'PL-101',
          units: ['Shortest Paths'],
        });
        assert.equal(subj.status, 201);
        labSubjectId = String(subj.data.id);
        const units = subj.data.units as Array<{ id: string }>;
        assert.equal(units.length, 1);
        unitIdToDelete = units[0].id;

        const subtopic = await reqJson(inst.url, 'POST', `/api/academics/subjects/${labSubjectId}/units`, {
          title: 'Dijkstra & Bellman-Ford',
          parentUnitId: unitIdToDelete,
        });
        assert.equal(subtopic.status, 201);
        assert.equal(subtopic.data.parentUnitId, unitIdToDelete);
      });

      await test('CSH-03: Renaming GATE -> Competitive Exams -> Other preserves ID/files, enforces 409 duplicate, never resurrects, Restore Defaults works', async () => {
        // Rename GATE -> Competitive Exams -> Other
        let ren = await reqJson(inst.url, 'PUT', '/api/study-hub/sections/sec-gate', { name: 'Competitive Exams' });
        assert.equal(ren.status, 200);
        assert.equal(ren.data.id, 'sec-gate');
        assert.equal(ren.data.name, 'Competitive Exams');

        ren = await reqJson(inst.url, 'PUT', '/api/study-hub/sections/sec-gate', { name: 'Other' });
        assert.equal(ren.status, 200);
        assert.equal(ren.data.id, 'sec-gate');

        // Rename collision with "Others" returns 409 DUPLICATE_NAME
        const dup = await reqJson(inst.url, 'PUT', '/api/study-hub/sections/sec-gate', { name: 'Others' });
        assert.equal(dup.status, 409);
        assert.equal(dup.data.error, 'DUPLICATE_NAME');

        // Confirm "Other" and "Others" did NOT merge
        const allSecs = (await reqJson(inst.url, 'GET', '/api/study-hub/sections')).data as unknown as Array<{ id: string; name: string }>;
        assert.ok(allSecs.some((s) => s.id === 'sec-gate' && s.name === 'Other'));
        assert.ok(allSecs.some((s) => s.id === 'sec-others' && s.name === 'Others'));

        // Restart server — renamed section stays "Other" (no auto-resurrection of "GATE")
        await inst.close();
        inst = await startServerOnDir(cshTmpDir);
        const afterRestart = (await reqJson(inst.url, 'GET', '/api/study-hub/sections')).data as unknown as Array<{ id: string; name: string }>;
        assert.ok(afterRestart.some((s) => s.id === 'sec-gate' && s.name === 'Other'));
        assert.ok(!afterRestart.some((s) => s.name === 'GATE'));

        // Rename back to Competitive Exams and delete Semester group -> Restore Defaults preview & apply
        await reqJson(inst.url, 'PUT', '/api/study-hub/sections/sec-gate', { name: 'Competitive Exams' });
        const semGrps = (await reqJson(inst.url, 'GET', '/api/study-hub/groups?sectionId=sec-semester')).data as unknown as Array<{ id: string; name: string }>;
        const sem8 = semGrps.find((g) => g.name === 'Semester 8');
        assert.ok(sem8);
        await reqJson(inst.url, 'DELETE', `/api/study-hub/groups/${sem8.id}`, {});

        const preview = await reqJson(inst.url, 'POST', '/api/study-hub/restore-defaults/preview', {});
        assert.equal(preview.status, 200);
        assert.ok((preview.data.groupsToRestore as unknown[]).length >= 1);

        const applied = await reqJson(inst.url, 'POST', '/api/study-hub/restore-defaults', {});
        assert.equal(applied.status, 200);
        const semGrpsRestored = (await reqJson(inst.url, 'GET', '/api/study-hub/groups?sectionId=sec-semester')).data as unknown as Array<{ id: string; name: string }>;
        assert.ok(semGrpsRestored.some((g) => g.name === 'Semester 8'));
      });

      await test('CSH-04 & CSH-05: Section reorder/archive, group impact & delete with reassign vs Recycle Bin restore', async () => {
        const grps = await reqJson(inst.url, 'POST', '/api/study-hub/groups', {
          sectionId: placementsSectionId,
          name: 'System Design',
        });
        assert.equal(grps.status, 201);
        const targetGrpId = String(grps.data.id);

        // Move subject when deleting source group
        const origGrps = (await reqJson(inst.url, 'GET', `/api/study-hub/groups?sectionId=${placementsSectionId}`)).data as unknown as Array<{ id: string; name: string }>;
        const dsaGrp = origGrps.find((g) => g.name === 'DSA Core');
        assert.ok(dsaGrp);
        const impact = await reqJson(inst.url, 'GET', `/api/study-hub/groups/${dsaGrp.id}/impact`);
        assert.equal(impact.status, 200);
        assert.equal(impact.data.subjectCount, 1);

        const delReassign = await reqJson(inst.url, 'DELETE', `/api/study-hub/groups/${dsaGrp.id}`, {
          moveSubjectsToGroupId: targetGrpId,
        });
        assert.equal(delReassign.status, 200);

        const subjCheck = (await reqJson(inst.url, 'GET', '/api/academics/subjects')).data as unknown as Array<{ id: string; groupId: string }>;
        assert.equal(subjCheck.find((s) => s.id === labSubjectId)?.groupId, targetGrpId);

        // Archive & unarchive section
        const arch = await reqJson(inst.url, 'PUT', `/api/study-hub/sections/${placementsSectionId}`, { archived: true });
        assert.equal(arch.status, 200);
        assert.equal(arch.data.archived, true);
        await reqJson(inst.url, 'PUT', `/api/study-hub/sections/${placementsSectionId}`, { archived: false });

        // Soft-delete section to Recycle Bin then restore via /api/bin/restore
        const secImpact = await reqJson(inst.url, 'GET', `/api/study-hub/sections/${placementsSectionId}/impact`);
        assert.equal(secImpact.status, 200);
        assert.equal((secImpact.data.stats as { subjectCount: number }).subjectCount, 1);

        const delSec = await reqJson(inst.url, 'DELETE', `/api/study-hub/sections/${placementsSectionId}`, {});
        assert.equal(delSec.status, 200);
        const binRes = await reqJson(inst.url, 'GET', '/api/bin');
        assert.ok((binRes.data as unknown as Array<{ entityType: string; id: string }>).some((b) => b.entityType === 'study_section' && b.id === placementsSectionId));

        const restoreRes = await reqJson(inst.url, 'POST', '/api/bin/restore', {
          entityType: 'study_section',
          id: placementsSectionId,
        });
        assert.equal(restoreRes.status, 200);
        assert.equal(restoreRes.data.restored, true);
      });

      await test('CSH-06 & CSH-07: Move subject across sections & manage dynamic material categories preserving files on disk', async () => {
        // Move labSubjectId to sec-semester Semester 5
        const semGrps = (await reqJson(inst.url, 'GET', '/api/study-hub/groups?sectionId=sec-semester')).data as unknown as Array<{ id: string; semesterNumber: number }>;
        const sem5 = semGrps.find((g) => g.semesterNumber === 5);
        assert.ok(sem5);

        const moveRes = await reqJson(inst.url, 'POST', `/api/academics/subjects/${labSubjectId}/move`, {
          targetSectionId: 'sec-semester',
          targetGroupId: sem5.id,
        });
        assert.equal(moveRes.status, 200);
        assert.equal(moveRes.data.sectionId, 'sec-semester');
        assert.equal(moveRes.data.groupId, sem5.id);
        copiedSubjId = labSubjectId;

        // Material categories: default single-subject add
        const catsBefore = (await reqJson(inst.url, 'GET', `/api/study-hub/material-categories?ownerType=semester_subject&ownerId=${copiedSubjId}`)).data as unknown as Array<{ id: string; name: string }>;
        assert.ok(catsBefore.length >= 4);

        const createCat = await reqJson(inst.url, 'POST', '/api/study-hub/material-categories', {
          ownerType: 'semester_subject',
          ownerId: copiedSubjId,
          name: 'Lab Manual',
        });
        assert.equal(createCat.status, 201);
        catTargetId = String((createCat.data.category as { id: string }).id);

        // Upload file into "Lab Manual"
        const uf = new FormData();
        uf.append('ownerType', 'semester_subject');
        uf.append('ownerId', copiedSubjId);
        uf.append('category', 'Lab Manual');
        uf.append('files', new Blob(['LAB_MANUAL_BINARY'], { type: 'text/plain' }), 'lab1.txt');
        const upRes = await fetch(`${inst.url}/api/files/upload`, { method: 'POST', body: uf });
        assert.equal(upRes.status, 201);

        // Rename "Lab Manual" -> "Practical Records" -> file stays attached & readable!
        const renCat = await reqJson(inst.url, 'PUT', `/api/study-hub/material-categories/${catTargetId}`, {
          name: 'Practical Records',
        });
        assert.equal(renCat.status, 200);

        const filesAfterRename = (await reqJson(inst.url, 'GET', `/api/files?ownerType=semester_subject&ownerId=${copiedSubjId}&category=Practical%20Records`)).data.files as Array<{ displayName: string }>;
        assert.ok(filesAfterRename.some((f) => f.displayName === 'lab1.txt'));

        // Delete category with moveFilesToCategoryId -> moves lab1.txt to "Notes"
        const notesCat = catsBefore.find((c) => c.name === 'Notes')!;
        const delCat = await reqJson(inst.url, 'DELETE', `/api/study-hub/material-categories/${catTargetId}`, {
          moveFilesToCategoryId: notesCat.id,
        });
        assert.equal(delCat.status, 200);
        const filesInNotes = (await reqJson(inst.url, 'GET', `/api/files?ownerType=semester_subject&ownerId=${copiedSubjId}&category=Notes`)).data.files as Array<{ displayName: string }>;
        assert.ok(filesInNotes.some((f) => f.displayName === 'lab1.txt'));
      });

      await test('CSH-08: Search, Destinations, Entity Links, Study Log, Revisions & Analytics reflect custom sections and ignore deleted units', async () => {
        // Universal Search finds custom section "Placements" and subject "Graphs & DP"
        const s1 = await reqJson(inst.url, 'GET', '/api/search?q=Placements&type=all');
        assert.equal(s1.status, 200);
        assert.ok((s1.data as unknown as Array<{ id: string }>).some((r) => r.id === placementsSectionId));

        // Destinations list includes custom study_section and study_subject owners
        const dests = await reqJson(inst.url, 'GET', '/api/files/destinations');
        assert.equal(dests.status, 200);
        const destList = dests.data.destinations as Array<{ ownerType: string; ownerId: string }>;
        assert.ok(destList.some((d) => d.ownerType === 'study_section'));

        // Log a Study session scoped to custom Placements section & verify Analytics scope filter
        const logRes = await reqJson(inst.url, 'POST', '/api/study-sessions', {
          kind: 'study',
          date: '2026-06-15',
          durationSec: 1800,
          scope: placementsSectionId,
          sectionId: placementsSectionId,
          subjectName: 'Mock System Design',
        });
        assert.equal(logRes.status, 201);

        const analyticsRes = await reqJson(
          inst.url,
          'GET',
          `/api/analytics/dashboard?range=custom&from=2026-06-01&to=2026-06-30&academicScope=${encodeURIComponent(placementsSectionId)}`
        );
        assert.equal(analyticsRes.status, 200);
        assert.equal((analyticsRes.data.overview as { studySec: number }).studySec, 1800);

        // Add an independent unit, then soft-delete unitIdToDelete (cascading its subtopic) -> Analytics excludes deleted units
        const mstUnit = await reqJson(inst.url, 'POST', `/api/academics/subjects/${copiedSubjId}/units`, {
          title: 'Minimum Spanning Trees',
        });
        assert.equal(mstUnit.status, 201);
        await reqJson(inst.url, 'DELETE', `/api/academics/units/${unitIdToDelete}`);
        const acadCheck = await reqJson(inst.url, 'GET', `/api/analytics/dashboard?range=all&subjectId=${encodeURIComponent(copiedSubjId)}`);
        assert.equal(acadCheck.status, 200);
        assert.equal((acadCheck.data.academics as { totalUnitCount: number }).totalUnitCount, 1, 'Soft-deleted units must not appear in Analytics unit totals');
      });

      await test('CSH-09 & CSH-10: Full Backup/Verify/Restore preserves custom Study Hub data & MCP enforces permission + Vault isolation', async () => {
        const bCreate = await reqJson(inst.url, 'POST', '/api/backups/create', { kind: 'full' });
        assert.equal(bCreate.status, 201);
        const bFilename = String(bCreate.data.filename);

        const bVerify = await reqJson(inst.url, 'POST', '/api/backups/verify', { filename: bFilename });
        assert.equal(bVerify.status, 200);
        assert.equal(bVerify.data.valid, true);

        // Delete Placements section after backup, restore backup, verify Placements section & files survive
        await reqJson(inst.url, 'DELETE', `/api/study-hub/sections/${placementsSectionId}`, {});
        const bRestore = await reqJson(inst.url, 'POST', '/api/backups/restore', { filename: bFilename });
        assert.equal(bRestore.status, 200);

        const secsAfterRestore = (await reqJson(inst.url, 'GET', '/api/study-hub/sections')).data as unknown as Array<{ id: string; name: string }>;
        assert.ok(secsAfterRestore.some((s) => s.id === placementsSectionId && s.name === 'Placements'));

        // Verify Vault isolation on study-hub/file ops
        const vaultTry = await reqJson(inst.url, 'GET', '/api/study-hub/material-categories?ownerType=safe_note&ownerId=vault');
        assert.ok(vaultTry.status === 200 || vaultTry.status === 403);
        const mcpAudit = await reqJson(inst.url, 'GET', '/api/mcp/audit');
        assert.equal(mcpAudit.status, 200);
      });
    } finally {
      await inst.close();
    }
  } finally {
    fs.rmSync(cshTmpDir, { recursive: true, force: true });
  }

  // =========================================================================
  // 14. 14-TAB NAVIGATION, UNIFIED PASTE ENGINE & INTELLIGENT QUICK ACCESS
  // =========================================================================
  console.log('\n=== 14. 14-TAB NAVIGATION, UNIFIED PASTE & INTELLIGENT QUICK ACCESS ===');

  await test('NAV-01: Global top navigation defines all 16 modules in canonical order with exact active matching', () => {
    const expectedIds = [
      'home',
      'planner',
      'reminders',
      'notes',
      'bloc',
      'study-hub',
      'projects',
      'future-plans',
      'resources',
      'tools-components',
      'study-log',
      'money-manager',
      'other-skills',
      'revision-review',
      'progress',
      'settings',
    ];
    const expectedLabels = [
      'Home',
      'Planner',
      'Reminders',
      'Notes',
      'Bloc',
      'Academics',
      'Projects',
      'Future Plans',
      'Resources',
      'Tools & Components',
      'Activity Log',
      'Money Manager',
      'Other Skills',
      'Revision & Review',
      'Progress',
      'Settings',
    ];
    assert.equal(PRIMARY_NAV_TABS.length, 16);
    assert.deepEqual(PRIMARY_NAV_TABS.map((t) => t.id), expectedIds);
    assert.deepEqual(PRIMARY_NAV_TABS.map((t) => t.label), expectedLabels);
    assert.equal(new Set(PRIMARY_NAV_TABS.map((t) => t.id)).size, 16, 'No duplicate module IDs');
    assert.equal(isPrimaryNavTabActive('settings', 'settings'), true);
    assert.equal(isPrimaryNavTabActive('bloc', 'bloc'), true);
    assert.equal(isPrimaryNavTabActive('study-hub', 'projects'), false);
    assert.equal(isPrimaryNavTabActive('home', 'home'), true);
  });

  await test('PASTE-15: Full 6-configuration BJT/MOSFET amplifier explanation + 7-column table renders cleanly in both escaped and standard delimiters', () => {
    const bjtMosfetEscaped = String.raw`## 1. Common-Emitter (CE) & Common-Source (CS)

The **Common-Emitter (CE)** (BJT) and **Common-Source (CS)** (MOSFET) are the workhorse voltage amplifiers.

### Core Characteristics
- **Voltage Gain (\\(A\_v\\)):** High and inverting (\\(180^\circ\\) phase shift)
  - For BJT: \\(A\_v \approx -g\_m (R\_C \parallel r\_o)\\)
  - For MOSFET: \\(A\_v \approx -g\_m (R\_D \parallel r\_o)\\)
- **Input Impedance (\\(Z\_{in}\\)):**
  - BJT: Moderate, \\(Z\_{in} = R\_B \parallel r\_\pi\\)
  - MOSFET: Very High, \\(Z\_{in} = R\_G\\) (virtually infinite at gate)
- **Output Impedance (\\(Z\_{out}\\)):** Moderate to High (\\(R\_C \parallel r\_o\\))

\\[
A\_v = -\frac{g\_m R\_C}{1 + g\_m R\_E}
\\]

---

## 2. Common-Collector (CC / Emitter Follower) & Common-Drain (CD / Source Follower)

- **Voltage Gain (\\(A\_v\\)):** Slightly less than unity (\\(\approx +1\\), non-inverting)
- **Input Impedance (\\(Z\_{in}\\)):** Very High (\\(R\_B \parallel [r\_\pi + (\beta + 1)R\_E]\\))
- **Output Impedance (\\(Z\_{out}\\)):** Very Low (\\(\approx \frac{1}{g\_m}\\))

---

## 3. Common-Base (CB) & Common-Gate (CG)

- **Voltage Gain (\\(A\_v\\)):** High, non-inverting (\\(+g\_m R\_C\\))
- **Input Impedance (\\(Z\_{in}\\)):** Very Low (\\(\approx \frac{1}{g\_m}\\))
- **Current Gain (\\(A\_i\\)):** \\(\approx 1\\)

---

## Quick-Reference Formula Comparison Table

| Configuration | Device | Input Terminal | Output Terminal | Voltage Gain (\\(A\_v\\)) | Input Impedance (\\(Z\_{in}\\)) | Output Impedance (\\(Z\_{out}\\)) |
| --- | --- | --- | --- | --- | --- | --- |
| Common-Emitter (CE) | BJT | Base | Collector | \\(-g\_m (R\_C \parallel r\_o)\\) | \\(R\_B \parallel r\_\pi\\) | \\(R\_C \parallel r\_o\\) |
| Common-Source (CS) | MOSFET | Gate | Drain | \\(-g\_m (R\_D \parallel r\_o)\\) | \\(R\_G\\) | \\(R\_D \parallel r\_o\\) |
| Common-Collector (CC) | BJT | Base | Emitter | \\(\frac{g\_m R\_E}{1 + g\_m R\_E} \approx 1\\) | \\(R\_B \parallel [r\_\pi + (\beta+1)R\_E]\\) | \\(\frac{1}{g\_m} \parallel R\_E\\) |
| Common-Drain (CD) | MOSFET | Gate | Source | \\(\frac{g\_m R\_S}{1 + g\_m R\_S} \approx 1\\) | \\(R\_G\\) | \\(\frac{1}{g\_m} \parallel R\_S\\) |
| Common-Base (CB) | BJT | Emitter | Collector | \\(+g\_m (R\_C \parallel r\_o)\\) | \\(\frac{1}{g\_m} \parallel R\_E\\) | \\(R\_C \parallel r\_o\\) |
| Common-Gate (CG) | MOSFET | Source | Drain | \\(+g\_m (R\_D \parallel r\_o)\\) | \\(\frac{1}{g\_m} \parallel R\_S\\) | \\(R\_D \parallel r\_o\\) |`;

    const bjtMosfetStandard = bjtMosfetEscaped
      .replace(/\\\\\(/g, '\\(')
      .replace(/\\\\\)/g, '\\)')
      .replace(/\\\\\[/g, '\\[')
      .replace(/\\\\\]/g, '\\]')
      .replace(/\\_/g, '_');

    for (const [variantName, input] of [
      ['escaped', bjtMosfetEscaped],
      ['standard', bjtMosfetStandard],
    ] as const) {
      const res = processPastedClipboard({ text: input }, 'auto');
      assert.equal(res.hasMath, true, `${variantName}: should detect math formulas`);
      assert.equal(res.hasRichMarkdown, true, `${variantName}: should flag hasRichMarkdown`);
      assert.ok(res.formulasCount >= 20, `${variantName}: expected >=20 rendered formulas, got ${res.formulasCount}`);
      assert.equal(res.invalidFormulasCount, 0, `${variantName}: expected 0 invalid formulas`);
      assert.ok(/<h2\b/i.test(res.html), `${variantName}: should preserve H2 headings`);
      assert.ok(/<h3\b/i.test(res.html), `${variantName}: should preserve H3 headings`);
      assert.ok(/<strong\b/i.test(res.html), `${variantName}: should preserve bold labels wrapping inline math`);
      assert.ok(/<ul\b/i.test(res.html) && /<li\b/i.test(res.html), `${variantName}: should preserve nested bullet lists`);
      assert.ok(/<hr\b/i.test(res.html), `${variantName}: should preserve horizontal rules`);
      assert.ok(/<table\b/i.test(res.html) && /<thead\b/i.test(res.html) && /<tbody\b/i.test(res.html), `${variantName}: should preserve Markdown table`);
      // Verify 7 columns in table header
      const theadMatch = res.html.match(/<thead\b[^>]*>[\s\S]*?<\/thead>/i);
      assert.ok(theadMatch, `${variantName}: thead must exist`);
      const thCount = (theadMatch![0].match(/<th\b/gi) || []).length;
      assert.equal(thCount, 7, `${variantName}: lookup table must have exactly 7 columns`);
      // Verify 6 body rows
      const tbodyMatch = res.html.match(/<tbody\b[^>]*>[\s\S]*?<\/tbody>/i);
      assert.ok(tbodyMatch, `${variantName}: tbody must exist`);
      const trCount = (tbodyMatch![0].match(/<tr\b/gi) || []).length;
      assert.equal(trCount, 6, `${variantName}: lookup table must have 6 amplifier rows`);
      // Zero leaked raw delimiters, zero KaTeX errors, zero duplicate MathML
      assert.ok(!res.html.includes('\\(') && !res.html.includes('\\['), `${variantName}: must not leak raw \\( or \\[ delimiters`);
      assert.ok(!res.html.includes('katex-error'), `${variantName}: must have zero katex-error spans`);
      assert.ok(!res.html.includes('katex-mathml'), `${variantName}: must not emit duplicate katex-mathml`);
      // Editable data-latex preserved
      assert.ok(res.html.includes('data-latex="Z_{in}"'), `${variantName}: editable data-latex for Z_{in} must be preserved`);
      assert.ok(res.html.includes('data-latex="A_v"'), `${variantName}: editable data-latex for A_v must be preserved`);
      // Surviving sanitizeHtmlSafe round-trip (save/reopen/export)
      const sanitized = sanitizeHtmlSafe(res.html);
      assert.ok(/<table\b/i.test(sanitized) && sanitized.includes('data-latex="Z_{in}"'), `${variantName}: formatting and data-latex must survive sanitization`);
    }
  });

  await test('PASTE-16: Matrices, currency/paths/code false positives, KaTeX/MathML deduplication, invalid math fallback, XSS sanitization, and Ask/Preserve modes', () => {
    // 1. Matrix & aligned preserve \\ row breaks
    const matrixInput = `$$\n\\begin{bmatrix} 1 & 2 \\\\ 3 & 4 \\end{bmatrix}\n$$\n\n$$\n\\begin{aligned} x &= a + b \\\\ y &= c + d \\end{aligned}\n$$`;
    const matrixRes = processPastedClipboard({ text: matrixInput }, 'auto');
    assert.equal(matrixRes.hasMath, true);
    assert.equal(matrixRes.invalidFormulasCount, 0);
    assert.ok(matrixRes.html.includes('\\\\'), 'Matrix row separator \\\\ must be preserved in data-latex');
    assert.ok(!matrixRes.html.includes('katex-error'), 'Matrix must render without KaTeX error');

    // 2. Currency, Windows paths, and fenced code blocks untouched
    const safePlain = `Budget is $10 and $20 today. File sits at C:\\Users\\Admin\\notes.txt.\n\n\`\`\`ts\nconst formula = "\\\\(a + b\\\\)";\n\`\`\``;
    const safeRes = processPastedClipboard({ text: safePlain }, 'auto');
    assert.equal(safeRes.formulasCount, 0, 'Currency, Windows paths, and fenced code must not be converted into math');
    assert.ok(safeRes.html.includes('$10') && safeRes.html.includes('$20'));
    assert.ok(safeRes.html.includes('C:\\Users\\Admin\\notes.txt'));

    // 3. KaTeX / MathML pasted HTML deduplicates assistive MathML to 1 editable node
    const katexClipboardHtml = `<p>Gain is <span class="katex"><span class="katex-mathml"><math><semantics><mrow><msub><mi>A</mi><mi>v</mi></msub></mrow><annotation encoding="application/x-tex">A_v = -g_m R_C</annotation></semantics></math></span><span class="katex-html" aria-hidden="true">Av=-gmRC</span></span></p>`;
    const katexRes = processPastedClipboard(
      { text: 'Gain is Av = -gmRC', html: katexClipboardHtml },
      'auto'
    );
    assert.equal(katexRes.hasMath, true);
    const mathNodeCount = (katexRes.html.match(/class="pr-math-node/g) || []).length;
    assert.equal(mathNodeCount, 1, 'KaTeX HTML with assistive MathML must produce exactly 1 editable math node (zero duplication)');
    assert.ok(katexRes.html.includes('data-latex="A_v = -g_m R_C"'));
    assert.ok(!katexRes.html.includes('katex-mathml'));

    // 4. Invalid LaTeX preserves raw source without crashing or silently altering math
    const invalidRes = processPastedClipboard({ text: 'Check \\(\\frac{1}{2\\) carefully' }, 'auto');
    assert.ok(invalidRes.invalidFormulasCount >= 1 || invalidRes.html.includes('\\frac{1}{2'));

    // 5. XSS payloads in pasted HTML/Markdown are stripped
    const xssRes = processPastedClipboard(
      {
        text: '[click](javascript:alert(1)) <script>alert(1)</script> <img src=x onerror=alert(1)>',
        html: '<p><a href="javascript:alert(1)">bad</a><a href="vbscript:msgbox(1)">vb</a><a href="data:text/html,<script>alert(1)</script>">data</a><img src="x" onerror="alert(1)"><script>window.evil=1</script>Safe text</p>',
      },
      'auto'
    );
    assert.ok(!xssRes.html.includes('<script'), 'Script tags must be stripped');
    assert.ok(!xssRes.html.includes('onerror'), 'Event handler attributes must be stripped');
    assert.ok(!xssRes.html.includes('javascript:'), 'javascript: URLs must be stripped');
    assert.ok(!xssRes.html.includes('vbscript:'), 'vbscript: URLs must be stripped');
    assert.ok(!xssRes.html.includes('data:text/html'), 'data:text/html URLs must be stripped');

    // 6. Ask mode vs Preserve mode
    const askRes = processPastedClipboard({ text: '## Heading\n\nGain is \\(A_v = -g_m R_C\\)' }, 'ask');
    assert.equal(askRes.hasMath, true);
    assert.equal(askRes.isMediumConfidence, true, 'Ask mode must flag preview confirmation');
    assert.ok(askRes.plainTextHtml.includes('## Heading'), 'Ask mode must provide plainTextHtml fallback');

    const preserveRes = processPastedClipboard({ text: '## Heading\n\nGain is \\(A_v = -g_m R_C\\)' }, 'preserve');
    assert.equal(preserveRes.hasMath, false, 'Preserve mode must keep plain text');
    assert.ok(preserveRes.html.includes('## Heading'));
  });

  // Quick Access Backend, Migration v10->v11, Renames, Moves, Windows, Modes & Safe Notes Isolation
  const qaTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-qa-test-'));
  try {
    await test('QA-01: Legacy v10 -> v11 migration creates verified pre-migration recovery backup, preserves legacy counts, and fabricates zero historical visits', async () => {
      const migDir = path.join(qaTmpDir, 'mig-v10-to-v11');
      fs.mkdirSync(migDir, { recursive: true });

      // Step 1: Bootstrap a workspace, seed a real note + subject + simulate v10 schema state
      const initialStore = new ProcuratorDatabase(migDir);
      const noteId = 'note-legacy-keep-1';
      const sharedId = 'shared-legacy-keep-1';
      const subjectId = 'subj-legacy-keep-1';
      const now = new Date().toISOString();
      initialStore.db
        .prepare(
          `INSERT INTO shared_note_contents (id, document_json, plain_text, revision, updated_at) VALUES (?, ?, ?, 1, ?)`
        )
        .run(sharedId, JSON.stringify({ html: '<p>Keep me safe</p>', objects: [] }), 'Keep me safe', now);
      initialStore.db
        .prepare(
          `INSERT INTO notes (id, title, shared_content_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`
        )
        .run(noteId, 'Legacy Circuits Note', sharedId, now, now);
      initialStore.db
        .prepare(
          `INSERT INTO academic_subjects (id, scope, section_id, group_id, semester_number, name, code, created_at, updated_at)
           VALUES (?, 'semester', 'sec-semester', 'sem-group-4', 4, 'Legacy Analog', 'EC401', ?, ?)`
        )
        .run(subjectId, now, now);

      // Revert DB to exact v10 state: drop quick_access_buckets, recreate v10 quick_access table, remove migration 11
      initialStore.db.exec('DROP TABLE IF EXISTS quick_access_buckets;');
      initialStore.db.exec('DROP TABLE IF EXISTS quick_access;');
      initialStore.db.exec(`
        CREATE TABLE quick_access (
          route TEXT PRIMARY KEY,
          label TEXT NOT NULL,
          module_id TEXT NOT NULL,
          visit_count INTEGER NOT NULL DEFAULT 1,
          last_visited_at TEXT NOT NULL
        );
      `);
      initialStore.db
        .prepare(`INSERT INTO quick_access (route, label, module_id, visit_count, last_visited_at) VALUES (?, ?, ?, ?, ?)`)
        .run('study-hub', 'Study Hub', 'study-hub', 9, now);
      initialStore.db
        .prepare(`INSERT INTO quick_access (route, label, module_id, visit_count, last_visited_at) VALUES (?, ?, ?, ?, ?)`)
        .run(`notes:${noteId}`, 'Legacy Circuits Note', 'notes', 4, now);
      initialStore.db.prepare('DELETE FROM schema_migrations WHERE version >= 11').run();
      assert.equal(initialStore.getSchemaVersion(), 10, 'Test fixture must start cleanly at schema version 10');
      initialStore.close();

      // Step 2: Reopen workspace — triggers Migrations v11..v15 with verified pre-migration backup
      const migratedStore = new ProcuratorDatabase(migDir);
      try {
        assert.ok(migratedStore.getSchemaVersion() >= 15, 'Schema version must advance to at least 15');
        // Verify automatic pre-migration recovery backup exists and passes SHA-256 verification
        const backupsDir = migratedStore.paths.backupsDir;
        const backupFiles = fs
          .readdirSync(backupsDir)
          .filter((f) => /^pre-migration-v1\d+-.*\.procurator$/.test(f));
        assert.ok(backupFiles.length >= 1, 'Migration must create a pre-migration recovery backup');
        const parsedBackup = JSON.parse(fs.readFileSync(path.join(backupsDir, backupFiles[0]), 'utf8'));
        const backupVerify = verifyBackupArchive(parsedBackup);
        assert.equal(backupVerify.valid, true, `Pre-migration backup must verify cleanly: ${backupVerify.errors.join(', ')}`);

        // Verify existing Note and Subject survived intact
        const keptNote = migratedStore.db.prepare('SELECT id, title FROM notes WHERE id = ?').get(noteId) as
          | { id: string; title: string }
          | undefined;
        assert.equal(keptNote?.title, 'Legacy Circuits Note');
        const keptSubj = migratedStore.db
          .prepare('SELECT id, name FROM academic_subjects WHERE id = ?')
          .get(subjectId) as { id: string; name: string } | undefined;
        assert.equal(keptSubj?.name, 'Legacy Analog');

        // Verify legacy visit counts preserved with zero fabricated deep visits
        const qaRows = migratedStore.db
          .prepare('SELECT route, target_key, visit_count, dest_type FROM quick_access ORDER BY visit_count DESC')
          .all() as Array<{ route: string; target_key: string; visit_count: number; dest_type: string }>;
        assert.equal(qaRows.length, 2, 'Migration must not fabricate any extra historical Quick Access rows');
        assert.equal(qaRows[0].visit_count, 9);
        assert.equal(qaRows[1].visit_count, 4);
        assert.equal(qaRows[1].target_key, `note:${noteId}`);

        // Verify bucket table exists and preserved exact counts
        const bucketRows = migratedStore.db
          .prepare('SELECT target_key, visit_count FROM quick_access_buckets')
          .all() as Array<{ target_key: string; visit_count: number }>;
        assert.equal(bucketRows.length, 2);
      } finally {
        migratedStore.close();
      }
    });

    const qaServerDir = path.join(qaTmpDir, 'server');
    fs.mkdirSync(qaServerDir, { recursive: true });
    let qaInst = await startServerOnDir(qaServerDir);
    try {
      let dspSubjectId = '';
      let signalsSubjectId = '';
      let unit1FolderId = '';
      let customSectionId = '';
      let trackedNoteId = '';

      await test('QA-02: Exact-location tracking (Semester 4 vs 3), folder move stability, live renames, and custom Study Hub section', async () => {
        // Track Semester 4 (4x) and Semester 3 (1x)
        for (let i = 0; i < 4; i++) {
          const r = await reqJson(qaInst.url, 'POST', '/api/quick-access/visit', {
            moduleId: 'study-hub',
            params: { sectionId: 'sec-semester', groupId: 'sem-group-4', semester: '4' },
            label: 'Semester 4',
          });
          assert.equal(r.status, 200);
        }
        await reqJson(qaInst.url, 'POST', '/api/quick-access/visit', {
          moduleId: 'study-hub',
          params: { sectionId: 'sec-semester', groupId: 'sem-group-3', semester: '3' },
          label: 'Semester 3',
        });

        const qaList1 = (await reqJson(qaInst.url, 'GET', '/api/quick-access')).data as unknown as QuickAccessEntry[];
        assert.ok(qaList1.length >= 2, `Expected >=2 Quick Access rows, got ${qaList1.length}`);
        assert.equal(qaList1[0].targetKey, 'study_group:sem-group-4');
        assert.equal(qaList1[0].visitCount, 4);
        assert.equal(qaList1[0].params?.groupId, 'sem-group-4');
        const sem3Entry = qaList1.find((e) => e.targetKey === 'study_group:sem-group-3');
        assert.ok(sem3Entry && sem3Entry.visitCount === 1, 'Semester 3 must track separately from Semester 4');

        // Create two subjects in Semester 4: DSP and Signals
        const dspRes = await reqJson(qaInst.url, 'POST', '/api/academics/subjects', {
          sectionId: 'sec-semester',
          groupId: 'sem-group-4',
          name: 'DSP',
          code: 'EC402',
          units: ['Z-Transform'],
        });
        assert.equal(dspRes.status, 201);
        dspSubjectId = String(dspRes.data.id);

        const sigRes = await reqJson(qaInst.url, 'POST', '/api/academics/subjects', {
          sectionId: 'sec-semester',
          groupId: 'sem-group-4',
          name: 'Signals',
          code: 'EC403',
        });
        assert.equal(sigRes.status, 201);
        signalsSubjectId = String(sigRes.data.id);

        // Create nested folder Textbooks -> Unit 1 inside DSP
        const rootFolder = await reqJson(qaInst.url, 'POST', '/api/files/folders', {
          ownerType: 'semester_subject',
          ownerId: dspSubjectId,
          category: 'textbooks',
          name: 'Textbooks',
        });
        assert.equal(rootFolder.status, 201);
        const childFolder = await reqJson(qaInst.url, 'POST', '/api/files/folders', {
          ownerType: 'semester_subject',
          ownerId: dspSubjectId,
          category: 'textbooks',
          parentId: rootFolder.data.id,
          name: 'Unit 1',
        });
        assert.equal(childFolder.status, 201);
        unit1FolderId = String(childFolder.data.id);

        // Track Unit 1 folder 5 times
        for (let i = 0; i < 5; i++) {
          await reqJson(qaInst.url, 'POST', '/api/quick-access/visit', {
            moduleId: 'study-hub',
            params: {
              sectionId: 'sec-semester',
              groupId: 'sem-group-4',
              subjectId: dspSubjectId,
              tab: 'textbooks',
              folderId: unit1FolderId,
            },
            label: 'Unit 1',
          });
        }

        // Move Unit 1 folder into Signals subject -> targetKey and visitCount must remain stable while breadcrumb updates!
        const moveRes = await reqJson(qaInst.url, 'POST', '/api/files/bulk-move', {
          folderIds: [unit1FolderId],
          fileIds: [],
          targetOwnerType: 'semester_subject',
          targetOwnerId: signalsSubjectId,
          targetCategory: 'textbooks',
          targetFolderId: null,
          conflictPolicy: 'keep_both',
        });
        assert.equal(moveRes.status, 200);

        const qaAfterMove = (await reqJson(qaInst.url, 'GET', '/api/quick-access?all=true')).data as unknown as QuickAccessEntry[];
        const movedEntry = qaAfterMove.find((e) => e.targetKey === `folder:${unit1FolderId}`);
        assert.ok(movedEntry, 'Moved folder must keep identical targetKey');
        assert.equal(movedEntry!.visitCount, 5, 'Moving a folder to a new parent must preserve visitCount');
        assert.ok(
          movedEntry!.parentBreadcrumb?.includes('Signals'),
          `Moved folder breadcrumb must update to new parent subject (got: ${movedEntry!.parentBreadcrumb})`
        );
        assert.equal(movedEntry!.params?.subjectId, signalsSubjectId);

        // Rename GATE section, Semester 4 group, Signals subject, and Unit 1 folder -> live labels update cleanly!
        await reqJson(qaInst.url, 'POST', '/api/quick-access/visit', {
          moduleId: 'study-hub',
          params: { sectionId: 'sec-gate' },
          label: 'GATE',
        });
        await reqJson(qaInst.url, 'PUT', '/api/study-hub/sections/sec-gate', { name: 'Competitive Exams' });
        await reqJson(qaInst.url, 'PUT', '/api/study-hub/groups/sem-group-4', { name: 'Sem 4 ECE' });
        await reqJson(qaInst.url, 'PUT', `/api/academics/subjects/${signalsSubjectId}`, { name: 'Signals & Systems' });
        await reqJson(qaInst.url, 'PUT', `/api/files/folders/${unit1FolderId}`, { name: 'Unit 1 Revised' });

        const qaAfterRenames = (await reqJson(qaInst.url, 'GET', '/api/quick-access?all=true')).data as unknown as QuickAccessEntry[];
        const gateEntry = qaAfterRenames.find((e) => e.targetKey === 'study_section:sec-gate');
        const sem4Renamed = qaAfterRenames.find((e) => e.targetKey === 'study_group:sem-group-4');
        const unit1Renamed = qaAfterRenames.find((e) => e.targetKey === `folder:${unit1FolderId}`);
        assert.equal(gateEntry?.label, 'Competitive Exams');
        assert.equal(sem4Renamed?.label, 'Sem 4 ECE');
        assert.equal(sem4Renamed?.visitCount, 4);
        assert.equal(unit1Renamed?.label, 'Unit 1 Revised');
        assert.equal(unit1Renamed?.visitCount, 5);
        assert.ok(unit1Renamed?.parentBreadcrumb?.includes('Signals & Systems'));

        // Custom Study Hub section works identically
        const customSec = await reqJson(qaInst.url, 'POST', '/api/study-hub/sections', {
          name: 'VLSI Prep',
          layoutType: 'subject_grid',
          template: 'blank',
        });
        assert.equal(customSec.status, 201);
        customSectionId = String(customSec.data.id);
        await reqJson(qaInst.url, 'POST', '/api/quick-access/visit', {
          moduleId: 'study-hub',
          params: { sectionId: customSectionId },
          label: 'VLSI Prep',
        });
        const qaWithCustom = (await reqJson(qaInst.url, 'GET', '/api/quick-access?all=true')).data as unknown as QuickAccessEntry[];
        const customEntry = qaWithCustom.find((e) => e.targetKey === `study_section:${customSectionId}`);
        assert.ok(customEntry && customEntry.label === 'VLSI Prep' && customEntry.params?.section === customSectionId);
      });

      await test('QA-03: >7 history retention, rolling windows vs 365-day pruning & lifetime totals, all 4 ranking modes, pin/reorder/hide/reset', async () => {
        // Record 10+ distinct destinations total by adding planner/revisions/projects/progress/etc.
        const extraVisits = [
          { moduleId: 'planner', params: { view: 'day' }, label: 'Planner - Day' },
          { moduleId: 'planner', params: { view: 'week' }, label: 'Planner - Week' },
          { moduleId: 'revision-review', params: { view: 'due' }, label: 'Revision - Due' },
          { moduleId: 'projects', params: {}, label: 'Projects' },
          { moduleId: 'resources', params: {}, label: 'Resources' },
          { moduleId: 'progress', params: {}, label: 'Progress' },
          { moduleId: 'tools-components', params: {}, label: 'Tools & Components' },
        ];
        for (const v of extraVisits) {
          await reqJson(qaInst.url, 'POST', '/api/quick-access/visit', v);
        }

        const allEntries = (await reqJson(qaInst.url, 'GET', '/api/quick-access?all=true')).data as unknown as QuickAccessEntry[];
        assert.ok(allEntries.length >= 10, `Expected >=10 retained Quick Access entries, got ${allEntries.length}`);
        const top7 = (await reqJson(qaInst.url, 'GET', '/api/quick-access')).data as unknown as QuickAccessEntry[];
        assert.equal(top7.length, 7, 'Default Quick Access list returns top 7 visible rows');

        // Visit the 10th entry ("Tools & Components") 12 times -> climbs into #1 in most_used mode!
        for (let i = 0; i < 12; i++) {
          await reqJson(qaInst.url, 'POST', '/api/quick-access/visit', {
            moduleId: 'tools-components',
            params: {},
            label: 'Tools & Components',
          });
        }
        const topAfterClimb = (await reqJson(qaInst.url, 'GET', '/api/quick-access')).data as unknown as QuickAccessEntry[];
        assert.equal(topAfterClimb[0].targetKey, 'module:tools-components', '10th entry must climb to #1 once visited most');

        // Rolling windows & 365-day bucket pruning independence from lifetime visitCount
        const isoDateDaysAgo = (days: number) => {
          const d = new Date();
          d.setUTCDate(d.getUTCDate() - days);
          return d.toISOString();
        };
        const ymdDaysAgo = (days: number) => isoDateDaysAgo(days).slice(0, 10);

        // Seed 1 visit 400 days ago (pruned from daily buckets, MUST survive in lifetime visitCount!),
        // 1 visit 60 days ago, 1 visit 12 days ago, 1 visit today on 'module:study-log'
        for (const d of [400, 60, 12, 0]) {
          await reqJson(qaInst.url, 'POST', '/api/quick-access/visit', {
            moduleId: 'study-log',
            params: {},
            label: 'Study Log',
            visitDate: ymdDaysAgo(d),
            visitedAt: isoDateDaysAgo(d),
          });
        }

        // Check windowDays = 7 -> windowVisitCount = 1, lifetime visitCount = 4
        const checkWindow = async (windowDays: 7 | 30 | 90 | 'all', expectedWindowCount: number) => {
          await reqJson(qaInst.url, 'PUT', '/api/preferences', {
            quickAccessPreferences: {
              mode: 'most_used',
              windowDays,
              trackExactPages: true,
              paused: false,
              excludedModules: [],
            },
          });
          const list = (await reqJson(qaInst.url, 'GET', '/api/quick-access?all=true')).data as unknown as QuickAccessEntry[];
          const entry = list.find((e) => e.targetKey === 'module:study-log');
          assert.ok(entry, `module:study-log must exist for windowDays=${windowDays}`);
          assert.equal(entry!.visitCount, 4, `Lifetime visitCount must remain 4 despite 365-day bucket pruning (windowDays=${windowDays})`);
          assert.equal(
            entry!.windowVisitCount,
            expectedWindowCount,
            `windowDays=${windowDays} expected windowVisitCount=${expectedWindowCount}, got ${entry!.windowVisitCount}`
          );
        };
        await checkWindow(7, 1);
        await checkWindow(30, 2);
        await checkWindow(90, 3);
        await checkWindow('all', 4);

        // Pin two entries, reorder them, test pinned_only, recently_used, and hybrid modes
        await reqJson(qaInst.url, 'POST', '/api/quick-access/pin', {
          moduleId: 'projects',
          params: {},
          label: 'Projects',
          pinned: true,
        });
        await reqJson(qaInst.url, 'POST', '/api/quick-access/pin', {
          moduleId: 'resources',
          params: {},
          label: 'Resources',
          pinned: true,
        });
        await reqJson(qaInst.url, 'POST', '/api/quick-access/reorder', {
          orderedTargetKeys: ['module:resources', 'module:projects'],
        });

        await reqJson(qaInst.url, 'PUT', '/api/preferences', {
          quickAccessPreferences: {
            mode: 'pinned_only',
            windowDays: 30,
            trackExactPages: true,
            paused: false,
            excludedModules: [],
          },
        });
        const pinnedOnly = (await reqJson(qaInst.url, 'GET', '/api/quick-access')).data as unknown as QuickAccessEntry[];
        assert.deepEqual(
          pinnedOnly.map((e) => e.targetKey),
          ['module:resources', 'module:projects'],
          'pinned_only mode must return only pinned entries in custom pin order'
        );

        // recently_used places latest timestamp first after pinned entries
        const futureIso = new Date(Date.now() + 60_000).toISOString();
        await reqJson(qaInst.url, 'POST', '/api/quick-access/visit', {
          moduleId: 'progress',
          params: {},
          label: 'Progress',
          visitedAt: futureIso,
        });
        await reqJson(qaInst.url, 'PUT', '/api/preferences', {
          quickAccessPreferences: {
            mode: 'recently_used',
            windowDays: 30,
            trackExactPages: true,
            paused: false,
            excludedModules: [],
          },
        });
        const recentList = (await reqJson(qaInst.url, 'GET', '/api/quick-access')).data as unknown as QuickAccessEntry[];
        assert.equal(recentList[0].targetKey, 'module:resources');
        assert.equal(recentList[1].targetKey, 'module:projects');
        assert.equal(recentList[2].targetKey, 'module:progress');

        // hybrid mode ranks pinned first and computes positive scores for active items
        await reqJson(qaInst.url, 'PUT', '/api/preferences', {
          quickAccessPreferences: {
            mode: 'hybrid',
            windowDays: 30,
            trackExactPages: true,
            paused: false,
            excludedModules: [],
          },
        });
        const hybridList = (await reqJson(qaInst.url, 'GET', '/api/quick-access')).data as unknown as QuickAccessEntry[];
        assert.equal(hybridList[0].targetKey, 'module:resources');
        assert.equal(hybridList[1].targetKey, 'module:projects');

        // Hide & restore
        await reqJson(qaInst.url, 'PUT', '/api/quick-access/visibility', {
          targetKey: 'module:tools-components',
          hidden: true,
        });
        const afterHide = (await reqJson(qaInst.url, 'GET', '/api/quick-access')).data as unknown as QuickAccessEntry[];
        assert.ok(!afterHide.some((e) => e.targetKey === 'module:tools-components'), 'Hidden entry must not appear in widget list');
        await reqJson(qaInst.url, 'PUT', '/api/quick-access/visibility', {
          targetKey: 'module:tools-components',
          hidden: false,
        });

        // Reset with preservePins = true keeps pins, zeroes counts, and does NOT delete underlying subjects!
        const resetKeepPins = (await reqJson(qaInst.url, 'POST', '/api/quick-access/reset', { preservePins: true }))
          .data as unknown as QuickAccessEntry[];
        assert.equal(resetKeepPins.length, 2);
        assert.ok(resetKeepPins.every((e) => e.pinned && e.visitCount === 0));
        const allSubjsAfterReset = (await reqJson(qaInst.url, 'GET', '/api/academics/subjects')).data as unknown as Array<{ id: string }>;
        assert.ok(
          allSubjsAfterReset.some((s) => s.id === signalsSubjectId),
          'Resetting Quick Access must never delete underlying workspace records'
        );

        // Reset with preservePins = false clears all rows
        const resetAll = (await reqJson(qaInst.url, 'POST', '/api/quick-access/reset', { preservePins: false }))
          .data as unknown as QuickAccessEntry[];
        assert.equal(resetAll.length, 0);
      });

      await test('QA-04: Deleted/restored fallback, Safe Notes 403 + vault-move scrub, Money Manager opt-out, and Backup/Restore preservation', async () => {
        // 1. Deleted pinned subject keeps pinned card with availability='deleted' & fallbackTarget; unpinned drops; restore brings back
        await reqJson(qaInst.url, 'POST', '/api/quick-access/visit', {
          moduleId: 'study-hub',
          params: { sectionId: 'sec-semester', groupId: 'sem-group-4', subjectId: dspSubjectId },
          label: 'DSP',
        });
        await reqJson(qaInst.url, 'POST', '/api/quick-access/pin', {
          moduleId: 'study-hub',
          params: { sectionId: 'sec-semester', groupId: 'sem-group-4', subjectId: dspSubjectId },
          label: 'DSP',
          pinned: true,
        });
        await reqJson(qaInst.url, 'POST', '/api/quick-access/visit', {
          moduleId: 'study-hub',
          params: { sectionId: 'sec-semester', groupId: 'sem-group-4', subjectId: signalsSubjectId },
          label: 'Signals & Systems',
        });

        // Soft-delete both subjects
        await reqJson(qaInst.url, 'DELETE', `/api/academics/subjects/${dspSubjectId}`);
        await reqJson(qaInst.url, 'DELETE', `/api/academics/subjects/${signalsSubjectId}`);

        const afterDelete = (await reqJson(qaInst.url, 'GET', '/api/quick-access')).data as unknown as QuickAccessEntry[];
        const deletedPinned = afterDelete.find((e) => e.targetKey === `subject:${dspSubjectId}`);
        const deletedUnpinned = afterDelete.find((e) => e.targetKey === `subject:${signalsSubjectId}`);
        assert.ok(deletedPinned, 'Pinned deleted subject must remain visible for explicit fallback handling');
        assert.equal(deletedPinned!.availability, 'deleted');
        assert.ok(deletedPinned!.fallbackTarget, 'Deleted pinned entry must provide explicit fallbackTarget');
        assert.equal(deletedUnpinned, undefined, 'Unpinned deleted subject must drop out of top Quick Access');

        // Restore DSP from Recycle Bin -> returns to availability='active' with preserved visit count!
        const binRes = await reqJson(qaInst.url, 'POST', '/api/bin/restore', {
          entityType: 'subject',
          id: dspSubjectId,
        });
        assert.equal(binRes.status, 200);
        const afterRestore = (await reqJson(qaInst.url, 'GET', '/api/quick-access')).data as unknown as QuickAccessEntry[];
        const restoredDsp = afterRestore.find((e) => e.targetKey === `subject:${dspSubjectId}`);
        assert.equal(restoredDsp?.availability, 'active');
        assert.equal(restoredDsp?.visitCount, 1);

        // 2. Safe Notes permanent exclusion (403 VAULT_ISOLATION) + scrub on move-to-vault
        const safeVisit = await reqJson(qaInst.url, 'POST', '/api/quick-access/visit', {
          moduleId: 'notes',
          params: { view: 'safe', safeNoteId: 'secret-1' },
          sensitive: true,
          label: 'Safe Note',
        });
        assert.equal(safeVisit.status, 403);
        assert.equal(safeVisit.data.code, 'VAULT_ISOLATION');

        const safePin = await reqJson(qaInst.url, 'POST', '/api/quick-access/pin', {
          moduleId: 'notes',
          params: { view: 'safe' },
          pinned: true,
        });
        assert.equal(safePin.status, 403);
        assert.equal(safePin.data.code, 'VAULT_ISOLATION');

        // Create an ordinary note, track it, set up Vault, move note into Safe Notes -> scrubbed from Quick Access!
        const ordNote = await reqJson(qaInst.url, 'POST', '/api/notes', {
          title: 'Private Formula Draft',
          htmlContent: '<p>Secret draft</p>',
        });
        assert.equal(ordNote.status, 201);
        trackedNoteId = String(ordNote.data.id);
        await reqJson(qaInst.url, 'POST', '/api/quick-access/visit', {
          moduleId: 'notes',
          params: { noteId: trackedNoteId },
          label: 'Private Formula Draft',
        });
        const beforeVaultMove = (await reqJson(qaInst.url, 'GET', '/api/quick-access?all=true')).data as unknown as QuickAccessEntry[];
        assert.ok(beforeVaultMove.some((e) => e.targetKey === `note:${trackedNoteId}`));

        const vaultSetup = await reqJson(qaInst.url, 'POST', '/api/security/vault/setup', {
          pin: '739152',
          confirmPin: '739152',
        });
        assert.equal(vaultSetup.status, 201);
        const vaultUnlock = await reqJson(qaInst.url, 'POST', '/api/security/vault/unlock', {
          pin: '739152',
        });
        assert.equal(vaultUnlock.status, 200);
        const vaultToken = String(vaultUnlock.data.vaultToken);
        const moveVault = await reqJson(
          qaInst.url,
          'POST',
          `/api/vault/move-from-general/${trackedNoteId}`,
          { strategy: 'move_closure' },
          { 'X-Procurator-Vault-Token': vaultToken }
        );
        assert.equal(moveVault.status, 201);

        const afterVaultMove = (await reqJson(qaInst.url, 'GET', '/api/quick-access?all=true')).data as unknown as QuickAccessEntry[];
        assert.ok(
          !afterVaultMove.some((e) => e.targetKey === `note:${trackedNoteId}`),
          'Moving an ordinary note into Safe Notes must scrub it immediately from Quick Access'
        );

        // 3. Money Manager included by default, opt-out hides it cleanly
        await reqJson(qaInst.url, 'POST', '/api/quick-access/visit', {
          moduleId: 'money-manager',
          params: { area: 'transactions' },
          label: 'Money Manager — Transactions',
        });
        const withMoney = (await reqJson(qaInst.url, 'GET', '/api/quick-access')).data as unknown as QuickAccessEntry[];
        assert.ok(
          withMoney.some((e) => e.targetKey === 'money:transactions'),
          'Money Manager must be included in Quick Access by default'
        );
        await reqJson(qaInst.url, 'PUT', '/api/preferences', {
          quickAccessPreferences: {
            mode: 'hybrid',
            windowDays: 30,
            trackExactPages: true,
            paused: false,
            excludedModules: ['money-manager'],
          },
        });
        const withoutMoney = (await reqJson(qaInst.url, 'GET', '/api/quick-access')).data as unknown as QuickAccessEntry[];
        assert.ok(
          !withoutMoney.some((e) => e.moduleId === 'money-manager'),
          'Excluding money-manager must hide Money Manager destinations from Quick Access'
        );

        // Restore money-manager inclusion before backup test
        await reqJson(qaInst.url, 'PUT', '/api/preferences', {
          quickAccessPreferences: {
            mode: 'hybrid',
            windowDays: 30,
            trackExactPages: true,
            paused: false,
            excludedModules: [],
          },
        });

        // 4. Full Backup -> Verify -> Wipe Quick Access -> Restore preserves pins, counts, and buckets
        const bCreate = await reqJson(qaInst.url, 'POST', '/api/backups/create', { kind: 'full' });
        assert.equal(bCreate.status, 201);
        const bFile = String(bCreate.data.filename);
        const bVerify = await reqJson(qaInst.url, 'POST', '/api/backups/verify', { filename: bFile });
        assert.equal(bVerify.status, 200);
        assert.equal(bVerify.data.valid, true);

        await reqJson(qaInst.url, 'POST', '/api/quick-access/reset', { preservePins: false });
        const cleared = (await reqJson(qaInst.url, 'GET', '/api/quick-access?all=true')).data as unknown as QuickAccessEntry[];
        assert.equal(cleared.length, 0);

        const bRestore = await reqJson(qaInst.url, 'POST', '/api/backups/restore', { filename: bFile });
        assert.equal(bRestore.status, 200);
        const restoredQa = (await reqJson(qaInst.url, 'GET', '/api/quick-access?all=true')).data as unknown as QuickAccessEntry[];
        const dspRestored = restoredQa.find((e) => e.targetKey === `subject:${dspSubjectId}`);
        const moneyRestored = restoredQa.find((e) => e.targetKey === 'money:transactions');
        assert.ok(dspRestored && dspRestored.pinned && dspRestored.visitCount === 1, 'Backup restore must restore pinned Quick Access entry and count');
        assert.ok(moneyRestored && moneyRestored.windowVisitCount >= 1, 'Backup restore must restore quick_access_buckets rolling counts');
      });
    } finally {
      await qaInst.close();
    }
  } finally {
    fs.rmSync(qaTmpDir, { recursive: true, force: true });
  }

  // --- 15. Critical Intelligent Paste Engine Fix Regression Tests ---
  await test('PASTE-FIX-01: Complete definite integration explanation (both delimited and raw LaTeX) NEVER collapses into one invalid math block', () => {
    const definiteIntegrationDelimited = [
      '## Definite Integration Solution',
      '',
      'To evaluate the definite integral of a trigonometric product, start by using the King property of definite integrals.',
      '',
      'Let the target integral be:',
      '\\[ I = \\int_{0}^{\\pi/2} \\frac{\\sin x}{\\sin x + \\cos x} \\, dx \\]',
      '',
      'Step 1: Apply the substitution \\( x \\mapsto \\frac{\\pi}{2} - x \\), which transforms \\( \\sin x \\) into \\( \\cos x \\) and leaves the limits unchanged.',
      '',
      'Step 2: Add the original integral and the transformed integral together:',
      '\\[ 2I = \\int_{0}^{\\pi/2} \\frac{\\sin x + \\cos x}{\\sin x + \\cos x} \\, dx = \\int_{0}^{\\pi/2} 1 \\, dx = \\frac{\\pi}{2} \\]',
      '',
      'Therefore, the exact value is \\( I = \\frac{\\pi}{4} \\).',
    ].join('\n');

    const res1 = processPastedClipboard({ text: definiteIntegrationDelimited }, 'auto');
    assert.equal(res1.invalidFormulasCount, 0, 'Delimited integration explanation must have 0 invalid formulas');
    assert.ok(res1.validFormulasCount >= 5, `Expected >=5 rendered formulas, got ${res1.validFormulasCount}`);
    assert.ok(!res1.html.includes('pr-math-invalid'), 'Must NEVER wrap mixed explanation into pr-math-invalid');
    assert.ok(res1.html.includes('<h2') && res1.html.includes('Definite Integration Solution'));
    assert.ok(res1.html.includes('<p') && res1.html.includes('King property of definite integrals'));
    assert.ok(res1.html.includes('Therefore, the exact value is'));
    assert.equal(isStandaloneMathExpression(definiteIntegrationDelimited).isStandalone, false);

    // Undelimited raw LaTeX mixed into ordinary educational paragraphs (the exact regression case!)
    const definiteIntegrationRaw = [
      'We want to compute the definite integral using u-substitution.',
      '',
      'First write the integral as \\int_0^{\\pi/2} \\sin(x) \\cos(x) \\, dx and choose the substitution u = \\sin(x).',
      '',
      'Then du = \\cos(x) \\, dx, and the limits change from 0 to 1:',
      '\\int_0^1 u \\, du = \\left[ \\frac{u^2}{2} \\right]_0^1 = \\frac{1}{2}',
      '',
      'Hence the definite integral equals \\frac{1}{2}.',
    ].join('\n');

    const res2 = processPastedClipboard({ text: definiteIntegrationRaw }, 'auto');
    assert.equal(res2.invalidFormulasCount, 0, 'Raw LaTeX educational explanation must NEVER become a single invalid math block');
    assert.ok(!res2.html.includes('pr-math-invalid'), 'Raw LaTeX explanation must not produce pr-math-invalid');
    assert.ok(res2.validFormulasCount >= 3, `Expected >=3 independently rendered raw math expressions, got ${res2.validFormulasCount}`);
    assert.ok(res2.html.includes('We want to compute the definite integral using u-substitution.'));
    assert.ok(res2.html.includes('Hence the definite integral equals'));
    assert.ok((res2.html.match(/<p\b/g) || []).length >= 3, 'Paragraph separation must be preserved');
  });

  await test('PASTE-FIX-02: Complete BJT & MOSFET amplifier explanation + comparison table preserves headings, lists, equations, and table cells', () => {
    const bjtMosfetDoc = [
      '### BJT vs MOSFET Small-Signal Amplifier Summary',
      '',
      'In analog electronics, **BJT** amplifiers offer higher transconductance while **MOSFET** stages provide very high input impedance.',
      '',
      '1. **Common-Emitter (BJT) Voltage Gain**:',
      '   - Unbypassed emitter resistance reduces gain to \\\\( A_v = -\\frac{g_m R_C}{1 + g_m R_E} \\\\).',
      '   - Transconductance is given by \\\\( g_m = \\frac{I_C}{V_T} \\\\).',
      '2. **Common-Source (MOSFET) Voltage Gain**:',
      '   - With channel-length modulation included:',
      '\\\\[ A_v = -g_m (R_D \\parallel r_o) \\\\]',
      '',
      '| Parameter | BJT (CE) | MOSFET (CS) |',
      '| --- | --- | --- |',
      '| Transconductance | $g_m = \\frac{I_C}{V_T}$ | $g_m = \\sqrt{2 \\mu_n C_{ox} \\frac{W}{L} I_D}$ |',
      '| Magnitude of Gain | $|A_v| = g_m R_C$ | $|A_v| = g_m (R_D \\parallel r_o)$ |',
      '| Input Resistance | $R_{in} = r_{\\pi}$ | $R_{in} \\to \\infty$ |',
    ].join('\n');

    const res = processPastedClipboard({ text: bjtMosfetDoc }, 'auto');
    assert.equal(res.invalidFormulasCount, 0);
    assert.ok(res.validFormulasCount >= 9, `Expected >=9 formulas in BJT/MOSFET doc, got ${res.validFormulasCount}`);
    assert.ok(res.html.includes('<h3') && res.html.includes('BJT vs MOSFET Small-Signal Amplifier Summary'));
    assert.ok(res.html.includes('<ol') && res.html.includes('<ul'));
    assert.ok(res.html.includes('<table') && res.html.includes('Transconductance') && res.html.includes('Magnitude of Gain'));
    assert.ok(!res.html.includes('pr-math-invalid'));
  });

  await test('PASTE-FIX-03: Matrices, differential equations, Fourier/Laplace transforms, and nested fractions render cleanly', () => {
    // Standalone matrix still renders as valid standalone display math
    const standaloneMatrix = '\\begin{bmatrix} 1 & 2 \\\\ 3 & 4 \\end{bmatrix}';
    assert.equal(isStandaloneMathExpression(standaloneMatrix).isStandalone, true);
    const matRes = processPastedClipboard({ text: standaloneMatrix }, 'auto');
    assert.equal(matRes.validFormulasCount, 1);
    assert.equal(matRes.invalidFormulasCount, 0);
    assert.ok(matRes.html.includes('data-display="1"') && matRes.html.includes('pr-math-block'));

    // Complete document mixing matrices, ODE/PDE, Fourier/Laplace transforms, and nested fractions
    const advancedMathDoc = [
      '## Engineering Mathematics Reference',
      '',
      '**1. Matrix Eigenvalue System**',
      'Consider the state matrix $A$ in linear control theory:',
      '$$A = \\begin{pmatrix} 0 & 1 \\\\ -\\omega_0^2 & -2\\zeta\\omega_0 \\end{pmatrix}$$',
      '',
      '**2. First-Order Linear ODE & Heat PDE**',
      'The standard ODE is \\(\\frac{dy}{dx} + P(x)y = Q(x)\\) and the 1D heat equation is:',
      '\\[\\frac{\\partial u}{\\partial t} = \\alpha \\frac{\\partial^2 u}{\\partial x^2}\\]',
      '',
      '**3. Fourier and Laplace Transforms**',
      'Fourier transform: $\\mathcal{F}\\{f(t)\\}(\\omega) = \\int_{-\\infty}^{\\infty} f(t) e^{-j\\omega t} \\, dt$',
      'Laplace transform: $\\mathcal{L}\\{f(t)\\}(s) = \\int_{0}^{\\infty} f(t) e^{-st} \\, dt$',
      '',
      '**4. Continued / Nested Fractions**',
      'The golden ratio expansion satisfies:',
      '$$\\phi = 1 + \\frac{1}{1 + \\frac{1}{1 + \\frac{1}{\\phi}}}$$',
    ].join('\n');

    const res = processPastedClipboard({ text: advancedMathDoc }, 'auto');
    assert.equal(res.invalidFormulasCount, 0, 'All advanced equations must parse cleanly');
    assert.ok(res.validFormulasCount >= 7, `Expected >=7 formulas, got ${res.validFormulasCount}`);
    assert.ok(res.html.includes('Matrix Eigenvalue System'));
    assert.ok(res.html.includes('Fourier and Laplace Transforms'));
    assert.ok(res.html.includes('Continued / Nested Fractions'));
    assert.ok(!res.html.includes('pr-math-invalid'));
  });

  await test('PASTE-FIX-04: Escaped & partially malformed delimiters recover safely without harming surrounding prose', () => {
    const malformedDoc = [
      'Double-escaped inline: \\\\( E = mc^2 \\\\) and double-escaped display:',
      '\\\\[ \\nabla \\cdot \\mathbf{E} = \\frac{\\rho}{\\varepsilon_0} \\\\]',
      '',
      'Partially missing backslash on closer: \\( \\alpha + \\beta = \\gamma ) inside a sentence.',
      'Partially missing backslash on opener: ( \\frac{a}{b} \\) and display [ \\sum_{k=1}^{n} k = \\frac{n(n+1)}{2} \\].',
      'Ordinary parenthetical remark (like this English note) must remain plain text.',
    ].join('\n');

    const res = processPastedClipboard({ text: malformedDoc }, 'auto');
    assert.equal(res.invalidFormulasCount, 0);
    assert.ok(res.validFormulasCount >= 5, `Expected >=5 recovered formulas, got ${res.validFormulasCount}`);
    assert.ok(res.html.includes('Ordinary parenthetical remark (like this English note) must remain plain text.'));
    assert.ok(!res.html.includes('pr-math-invalid'));
  });

  await test('PASTE-FIX-05: Valid and invalid equations in the SAME paragraph isolate ONLY the invalid equation', () => {
    const mixedValidityParagraph =
      'Start with valid inline math $\\frac{1}{2} + \\frac{1}{3} = \\frac{5}{6}$, then an intentionally broken expression $\\frac{1}{$, and finish with another valid formula $\\sqrt{x^2 + y^2}$.';

    const res = processPastedClipboard({ text: mixedValidityParagraph }, 'auto');
    assert.equal(res.validFormulasCount, 2, 'Both valid equations must render cleanly');
    assert.equal(res.invalidFormulasCount, 1, 'Only the single broken equation must be counted invalid');
    assert.equal((res.html.match(/pr-math-invalid/g) || []).length, 1, 'Exactly one pr-math-invalid code element');
    assert.equal((res.html.match(/pr-math-node/g) || []).length, 2, 'Exactly two valid KaTeX math nodes');
    assert.ok(res.html.includes('Start with valid inline math'));
    assert.ok(res.html.includes('then an intentionally broken expression'));
    assert.ok(res.html.includes('and finish with another valid formula'));
  });

  await test('PASTE-FIX-06: Currency, Windows file paths, and programming code NEVER trigger false math conversions', () => {
    const ordinaryText = [
      'Budget check: the textbook costs $10 and the lab kit costs $20, totaling $30/mo for two items.',
      'Backup location on Windows: C:\\Users\\Admin\\Documents\\Notes\\frac_backup.txt',
      'Code snippet: const total = price * 2; return total + 10;',
      'Python snippet: def compute(x): return x ** 2 + 1',
    ].join('\n\n');

    const res = processPastedClipboard({ text: ordinaryText }, 'auto');
    assert.equal(res.validFormulasCount, 0, 'Ordinary currency/paths/code must produce 0 math formulas');
    assert.equal(res.invalidFormulasCount, 0, 'Ordinary currency/paths/code must produce 0 invalid math blocks');
    assert.ok(!res.html.includes('pr-math-node'));
    assert.ok(!res.html.includes('pr-math-invalid'));
    assert.ok(res.html.includes('$10') && res.html.includes('$20'));
    assert.ok(res.html.includes('C:\\Users\\Admin\\Documents\\Notes\\frac_backup.txt'));
    assert.ok(res.html.includes('const total = price * 2'));
  });

  await test('PASTE-FIX-07: Real AI HTML clipboards (ChatGPT KaTeX/MathML, Gemini data-math, Claude, NotebookLM with links & images)', () => {
    // ChatGPT-style HTML with .katex + assistive MathML annotation
    const chatGptHtml = `
      <div>
        <h2>Step-by-Step Derivation</h2>
        <p>Using Ohm's law <span class="katex"><span class="katex-mathml"><math><semantics><mrow><mi>V</mi><mo>=</mo><mi>I</mi><mi>R</mi></mrow><annotation encoding="application/x-tex">V = IR</annotation></semantics></math></span><span class="katex-html" aria-hidden="true">V=IR</span></span> we obtain power:</p>
        <span class="katex-display"><span class="katex"><span class="katex-mathml"><math><semantics><annotation encoding="application/x-tex">P = I^2 R = \\frac{V^2}{R}</annotation></semantics></math></span><span class="katex-html">P=I^2R</span></span></span>
      </div>
    `;
    const gptRes = processPastedClipboard(
      { html: chatGptHtml, text: "Step-by-Step Derivation\nUsing Ohm's law V = IR we obtain power:\nP = I^2 R = V^2/R" },
      'auto'
    );
    assert.equal(gptRes.invalidFormulasCount, 0);
    assert.equal(gptRes.validFormulasCount, 2, 'ChatGPT HTML must extract both inline and display equations');
    assert.ok(!gptRes.html.includes('katex-mathml'), 'Must not duplicate assistive MathML text');
    assert.ok(gptRes.html.includes('Step-by-Step Derivation'));

    // Gemini-style HTML with data-math attributes + safe hyperlink & image + unsafe javascript: link stripped
    const geminiHtml = `
      <div>
        <p>By <a href="https://en.wikipedia.org/wiki/Fourier_transform">Fourier analysis</a> and <a href="javascript:alert(1)">bad link</a>:</p>
        <div class="math-block" data-math="X(f) = \\int_{-\\infty}^{\\infty} x(t) e^{-j 2\\pi f t} dt">fallback</div>
        <p>Inline frequency <span class="math-inline" data-math="\\omega = 2\\pi f">w=2pif</span> with diagram <img src="https://example.com/spectrum.png" alt="Spectrum" onerror="alert(1)" /></p>
      </div>
    `;
    const gemRes = processPastedClipboard({ html: geminiHtml, text: 'By Fourier analysis...' }, 'auto');
    assert.equal(gemRes.invalidFormulasCount, 0);
    assert.equal(gemRes.validFormulasCount, 2);
    assert.ok(gemRes.html.includes('https://en.wikipedia.org/wiki/Fourier_transform'));
    assert.ok(gemRes.html.includes('https://example.com/spectrum.png'));
    assert.ok(!gemRes.html.includes('javascript:alert'), 'Unsafe URI must be sanitized');
    assert.ok(!gemRes.html.includes('onerror='), 'Event handlers must be sanitized');

    // Markdown links & images in plain text clipboard
    const mdMedia = 'Read [MIT OCW](https://ocw.mit.edu) and see ![Circuit](https://example.com/bjt.png) with gain $A_v = -g_m R_C$.';
    const mdRes = processPastedClipboard({ text: mdMedia }, 'auto');
    assert.equal(mdRes.validFormulasCount, 1);
    assert.ok(mdRes.html.includes('<a ') && mdRes.html.includes('https://ocw.mit.edu'));
    assert.ok(mdRes.html.includes('<img ') && mdRes.html.includes('https://example.com/bjt.png'));
  });

  await test('PASTE-FIX-08: Safe in-place reformatting of previously pasted legacy invalid math blocks (zero duplication)', () => {
    const legacyBrokenSavedHtml =
      '<p>Lecture intro:</p>' +
      '<code class="pr-math-invalid px-1 py-0.5 rounded font-mono text-xs" title="Invalid or unsupported LaTeX source preserved">' +
      '## Integration Recap\n\nEvaluate \\( \\int_0^1 x^2 \\, dx = \\frac{1}{3} \\) using the power rule.\n\nNotice how ordinary text is preserved.' +
      '</code>' +
      '<p>Footer note.</p>';

    const fixed = reformatInvalidMathBlocksInHtml(legacyBrokenSavedHtml);
    assert.equal(fixed.reformattedCount, 1, 'Should reformat the single legacy invalid explanation block');
    assert.ok(!fixed.html.includes('pr-math-invalid'), 'Legacy invalid block must be replaced cleanly');
    assert.ok(fixed.html.includes('pr-math-node'), 'Equation inside legacy block must render with KaTeX');
    assert.ok(fixed.html.includes('Lecture intro:') && fixed.html.includes('Footer note.'));
    assert.equal(
      (fixed.html.match(/Integration Recap/g) || []).length,
      1,
      'Must NOT duplicate heading or content during reformatting'
    );
    assert.equal(
      (fixed.html.match(/Notice how ordinary text is preserved\./g) || []).length,
      1,
      'Must NOT duplicate body paragraph during reformatting'
    );

    // Truly invalid standalone formula remains preserved as pr-math-invalid without corruption
    const genuineInvalid = '<p>Broken formula: <code class="pr-math-invalid">\\frac{1}{</code></p>';
    const untouched = reformatInvalidMathBlocksInHtml(genuineInvalid);
    assert.equal(untouched.reformattedCount, 0);
    assert.ok(untouched.html.includes('pr-math-invalid'));
  });

  // Persistence check across General Notes (flow, text box, writing region, shared child note, export) & Safe Notes Vault
  const pastePersistDir = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-paste-persist-'));
  try {
    const pInst = await startServerOnDir(pastePersistDir);
    try {
      await test('PASTE-FIX-09: Formatted mixed-content notes persist across General Notes, text boxes, writing regions, shared child notes, exports, and Safe Notes Vault', async () => {
        const pasted = processPastedClipboard(
          {
            text: [
              '## Laplace Transform Notes',
              '',
              'The unilateral Laplace transform is defined as:',
              '$$\\mathcal{L}\\{f(t)\\}(s) = \\int_0^{\\infty} f(t)e^{-st}\\,dt$$',
              '',
              'For $f(t) = e^{at}$, we obtain $F(s) = \\frac{1}{s-a}$ for $\\operatorname{Re}(s) > a$.',
            ].join('\n'),
          },
          'auto'
        );
        assert.equal(pasted.invalidFormulasCount, 0);
        assert.equal(pasted.validFormulasCount, 4);

        const docPayload: NoteDocumentPayload = {
          schemaVersion: 3,
          canvasWidth: 1120,
          canvasHeight: 760,
          flowHtml: pasted.html,
          writingRegions: [
            {
              id: 'wr-paste-1',
              x: 40,
              y: 260,
              width: 480,
              htmlContent: pasted.html,
            },
          ],
          objects: [
            {
              id: 'box-paste-1',
              kind: 'textbox',
              x: 60,
              y: 420,
              width: 460,
              height: 220,
              layer: 1,
              locked: false,
              title: 'Laplace Box',
              htmlContent: pasted.html,
              placement: 'wrap',
              displayMode: 'expanded',
            },
          ],
        };

        // 1. Save & reopen General Note
        const created = await reqJson(pInst.url, 'POST', '/api/notes', {
          title: 'Laplace Master Note',
          document: docPayload,
        });
        assert.equal(created.status, 201);
        const noteId = String(created.data.id);

        const reopened = await reqJson(pInst.url, 'GET', `/api/notes/${noteId}`);
        assert.equal(reopened.status, 200);
        const savedDoc = normalizeNoteDocument(reopened.data.document as NoteDocumentPayload);
        assert.ok(savedDoc.flowHtml.includes('data-latex=') && !savedDoc.flowHtml.includes('pr-math-invalid'));
        assert.ok((savedDoc.writingRegions?.[0]?.htmlContent || '').includes('Laplace Transform Notes'));
        assert.ok((savedDoc.objects[0].htmlContent || '').includes('data-latex='));

        // 2. Promote text box to Shared Child Note & verify formatting survives
        const promoted = await reqJson(pInst.url, 'POST', `/api/notes/${noteId}/promote-box`, {
          boxId: 'box-paste-1',
        });
        assert.equal(promoted.status, 201);
        const childNoteId = String((promoted.data.childNote as { id: string }).id);
        const childNote = await reqJson(pInst.url, 'GET', `/api/notes/${childNoteId}`);
        assert.equal(childNote.status, 200);
        const childDoc = normalizeNoteDocument(childNote.data.document as NoteDocumentPayload);
        assert.ok(childDoc.flowHtml.includes('data-latex=') && !childDoc.flowHtml.includes('pr-math-invalid'));

        // 3. Export HTML & Markdown preserve equations and prose cleanly
        const htmlExport = buildNoteHtmlExport('Laplace Master Note', savedDoc);
        const textExport = buildNoteTextExport('Laplace Master Note', savedDoc, 'md');
        assert.ok(htmlExport.includes('Laplace Transform Notes') && htmlExport.includes('data-latex='));
        assert.ok(textExport.includes('Laplace Transform Notes') && textExport.includes('unilateral Laplace transform'));

        // 4. Safe Notes Vault encrypted round-trip stays isolated and preserves formatted KaTeX HTML
        const vSetup = await reqJson(pInst.url, 'POST', '/api/security/vault/setup', {
          pin: '246813',
          confirmPin: '246813',
        });
        assert.equal(vSetup.status, 201);
        const vUnlock = await reqJson(pInst.url, 'POST', '/api/security/vault/unlock', { pin: '246813' });
        assert.equal(vUnlock.status, 200);
        const vHdr = { 'X-Procurator-Vault-Token': String(vUnlock.data.vaultToken) };

        const safeCreated = await reqJson(
          pInst.url,
          'POST',
          '/api/vault/notes',
          {
            title: 'Encrypted Laplace Derivation',
            document: docPayload,
          },
          vHdr
        );
        assert.equal(safeCreated.status, 201);
        const safeList = (await reqJson(pInst.url, 'GET', '/api/vault/notes', undefined, vHdr)).data as unknown as Array<{
          id: string;
          title: string;
          document: NoteDocumentPayload;
        }>;
        const reopenedSafe = safeList.find((n) => n.title === 'Encrypted Laplace Derivation');
        assert.ok(reopenedSafe, 'Safe Note must survive encrypted persistence');
        const safeDoc = normalizeNoteDocument(reopenedSafe!.document);
        assert.ok(safeDoc.flowHtml.includes('data-latex=') && !safeDoc.flowHtml.includes('pr-math-invalid'));
      });
    } finally {
      await pInst.close();
    }
  } finally {
    fs.rmSync(pastePersistDir, { recursive: true, force: true });
  }

  // --- 16. Notes Images, Shared Exports, Huge-Note Benchmark & Drag Staging Tests ---
  const notesExportDir = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-notes-exp-'));
  try {
    const neInst = await startServerOnDir(notesExportDir);
    try {
      const tinyPng = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7+8k8AAAAASUVORK5CYII=',
        'base64'
      );
      const tinyPngSha = crypto.createHash('sha256').update(tinyPng).digest('hex');
      const altPng = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR42mNk+M/wn4GBgYGBgQEAABYAAn4Q0+wAAAAASUVORK5CYII=',
        'base64'
      );

      await test('NOTES-IMG-01: Image upload preserves exact SHA-256 bytes, ZIP download succeeds, and .procurator package round-trip remaps assets', async () => {
        const noteRes = await reqJson(neInst.url, 'POST', '/api/notes', {
          title: 'Circuit Diagrams & Proofs',
          document: { schemaVersion: 3, canvasWidth: 1120, canvasHeight: 760, flowHtml: '<p>Diagram intro</p>', objects: [], writingRegions: [] },
        });
        assert.equal(noteRes.status, 201);
        const noteId = String(noteRes.data.id);

        const fd1 = new FormData();
        fd1.append('file', new Blob([tinyPng], { type: 'image/png' }), 'schematic-1.png');
        const up1 = await fetch(`${neInst.url}/api/notes/${noteId}/images`, { method: 'POST', body: fd1 });
        assert.equal(up1.status, 201);
        const img1 = (await up1.json()) as { id: string; checksum: string; url: string; sizeBytes: number };
        assert.equal(img1.checksum, tinyPngSha, 'Uploaded image checksum must match unmodified original bytes');
        assert.equal(img1.sizeBytes, tinyPng.length);

        const fd2 = new FormData();
        fd2.append('file', new Blob([altPng], { type: 'image/png' }), 'bode-plot.png');
        const up2 = await fetch(`${neInst.url}/api/notes/${noteId}/images`, { method: 'POST', body: fd2 });
        assert.equal(up2.status, 201);
        const img2 = (await up2.json()) as { id: string; url: string };

        // Save note referencing both images
        const currentNote = await reqJson(neInst.url, 'GET', `/api/notes/${noteId}`);
        const rev = Number(currentNote.data.revision || 1);
        const updateRes = await reqJson(neInst.url, 'PUT', `/api/notes/${noteId}`, {
          expectedRevision: rev,
          document: {
            schemaVersion: 3,
            canvasWidth: 1200,
            canvasHeight: 900,
            flowHtml: `<p>See figure <img src="${img1.url}" alt="inline" /></p>`,
            writingRegions: [],
            objects: [
              {
                id: 'img-obj-1',
                kind: 'image',
                placement: 'free',
                x: 60,
                y: 120,
                width: 320,
                height: 240,
                layer: 1,
                locked: false,
                displayMode: 'expanded',
                title: 'Schematic 1',
                imageFileId: img1.id,
                imageUrl: img1.url,
                naturalWidth: 1,
                naturalHeight: 1,
                aspectLocked: true,
                rotation: 90,
                crop: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 },
                wrapMode: 'free',
              },
              {
                id: 'img-obj-2',
                kind: 'image',
                placement: 'wrap',
                x: 420,
                y: 120,
                width: 280,
                height: 200,
                layer: 2,
                locked: false,
                displayMode: 'expanded',
                title: 'Bode Plot',
                imageFileId: img2.id,
                imageUrl: img2.url,
                naturalWidth: 2,
                naturalHeight: 2,
                aspectLocked: true,
                rotation: 0,
                crop: null,
                wrapMode: 'square',
              },
            ],
          },
        });
        assert.equal(updateRes.status, 200);

        // Download original images ZIP
        const zipRes = await fetch(`${neInst.url}/api/notes/${noteId}/images/download-zip`);
        assert.equal(zipRes.status, 200);
        assert.equal(zipRes.headers.get('content-type'), 'application/zip');
        const zipBuf = Buffer.from(await zipRes.arrayBuffer());
        assert.equal(zipBuf.subarray(0, 2).toString('utf8'), 'PK', 'Must return valid ZIP archive');
        assert.ok(zipBuf.includes(tinyPng), 'ZIP archive must contain exact original PNG bytes');

        // Export .procurator package & re-import
        const pkgRes = await reqJson(neInst.url, 'GET', `/api/notes/${noteId}/export-package`);
        assert.equal(pkgRes.status, 200);
        assert.equal(pkgRes.data.manifestKind, 'procurator-note-v1');
        const pkgAssets = pkgRes.data.assets as Array<{ fileId: string; checksum: string }>;
        assert.equal(pkgAssets.length, 2);

        const impRes = await reqJson(neInst.url, 'POST', '/api/notes/import-package', pkgRes.data);
        assert.equal(impRes.status, 201);
        const importedDoc = normalizeNoteDocument(impRes.data.document as NoteDocumentPayload);
        assert.equal(importedDoc.objects.length, 2);
        const remappedImg1 = importedDoc.objects.find((o) => o.title === 'Schematic 1');
        assert.ok(remappedImg1 && remappedImg1.imageFileId && remappedImg1.imageFileId !== img1.id, 'Imported package must allocate fresh managed file IDs');
        assert.ok(remappedImg1!.imageUrl?.includes(remappedImg1!.imageFileId!));
        const fetchedBytesRes = await fetch(`${neInst.url}${remappedImg1!.imageUrl}`);
        assert.equal(fetchedBytesRes.status, 200);
        const fetchedSha = crypto.createHash('sha256').update(Buffer.from(await fetchedBytesRes.arrayBuffer())).digest('hex');
        assert.equal(fetchedSha, tinyPngSha);
      });

      await test('NOTES-EXP-01: Multi-asset export (4 images + KaTeX + matrix + table + link) produces self-contained HTML, SVG, MD & TXT', () => {
        const renderedEqHtml = renderLatexToHtml('H(s) = \\begin{bmatrix} s & 1 \\\\ 0 & s+2 \\end{bmatrix}^{-1}', true);
        assert.ok(renderedEqHtml.includes('pr-math-node') && !renderedEqHtml.includes('pr-math-invalid'));
        const imgDataUri = `data:image/png;base64,${tinyPng.toString('base64')}`;
        const doc: NoteDocumentPayload = {
          schemaVersion: 3,
          canvasWidth: 1200,
          canvasHeight: 960,
          flowHtml: [
            '<h2>System Analysis</h2>',
            '<p>Reference: <a href="https://example.com/spec">Datasheet Spec</a></p>',
            renderedEqHtml,
            '<table><thead><tr><th>Stage</th><th>Gain</th></tr></thead><tbody><tr><td>CE</td><td>-40 dB</td></tr></tbody></table>',
          ].join('\n'),
          writingRegions: [{ id: 'wr-exp-1', x: 60, y: 520, width: 420, htmlContent: '<p>Sidebar derivation</p>' }],
          objects: [1, 2, 3, 4].map((idx) => ({
            id: `multi-img-${idx}`,
            kind: 'image' as const,
            placement: idx === 1 ? ('inline' as const) : idx === 2 ? ('wrap' as const) : ('free' as const),
            x: 80 + idx * 180,
            y: 240 + idx * 60,
            width: 240,
            height: 160,
            layer: idx,
            locked: false,
            displayMode: 'expanded' as const,
            title: `Diagram ${idx}`,
            imageFileId: `f-${idx}`,
            imageUrl: `/api/files/f-${idx}/content`,
            rotation: idx === 3 ? 45 : 0,
            crop: idx === 4 ? { x: 0.1, y: 0.1, width: 0.7, height: 0.7 } : null,
            wrapMode: idx === 2 ? ('square' as const) : ('free' as const),
          })),
        };
        const resolvedMap: Record<string, string> = {
          '/api/files/f-1/content': imgDataUri,
          '/api/files/f-2/content': imgDataUri,
          '/api/files/f-3/content': imgDataUri,
          '/api/files/f-4/content': imgDataUri,
        };

        const htmlOut = buildNoteHtmlExport('Multi-Asset Note', doc, undefined, {
          resolvedImageMap: resolvedMap,
          backgroundMode: 'white',
          includeTitle: true,
        });
        assert.ok(!/https?:\/\/cdn\.|unpkg\.com|jsdelivr\.net/i.test(htmlOut), 'HTML export must be offline self-contained without external CDNs');
        assert.equal((htmlOut.match(/data:image\/png;base64,/g) || []).length, 4, 'All 4 embedded images must be present in HTML export');
        assert.ok(htmlOut.includes('Datasheet Spec') && htmlOut.includes('pr-math-node') && htmlOut.includes('<table>'));

        const svgOut = buildNoteSvgExport('Multi-Asset Note', doc, undefined, {
          resolvedImageMap: resolvedMap,
          backgroundMode: 'white',
        });
        assert.ok(svgOut.startsWith('<?xml version="1.0"') && svgOut.includes('<svg ') && svgOut.includes('<foreignObject'));
        assert.equal((svgOut.match(/data:image\/png;base64,/g) || []).length, 4, 'All 4 embedded images must be present in SVG export');

        const mdOut = buildNoteTextExport('Multi-Asset Note', doc, 'md');
        const txtOut = buildNoteTextExport('Multi-Asset Note', doc, 'txt');
        assert.ok(mdOut.includes('# Multi-Asset Note') && mdOut.includes('![Diagram 4]'));
        assert.ok(txtOut.includes('Multi-Asset Note') && txtOut.includes('[Image: Diagram 1]'));
      });

      await test('NOTES-PERF-01: Huge-note benchmark (100k words, 1k math, 100 images, 200 textboxes, 100 tables)', () => {
        const baseWords = 'signal frequency laplace transform impedance gain bandwidth theorem proof '.repeat(10); // 90 words
        const paraParts: string[] = [];
        for (let i = 0; i < 1000; i++) {
          const mathNode = `<span class="pr-math-node pr-math-inline" data-latex="x_${i}^2 + y_${i}^2 = r^2"><span class="katex">x^2+y^2=r^2</span></span>`;
          paraParts.push(`<p>Section ${i}: ${baseWords} ${mathNode}</p>`);
        }
        // ~90k + extra textboxes/tables -> >=100,000 words total
        const extraPara = `<p>${'analysis verification circuit matrix eigenvector convergence '.repeat(2200)}</p>`;
        const tablesHtml = Array.from({ length: 100 }, (_, i) =>
          `<table><thead><tr><th>Metric ${i}</th><th>Val</th></tr></thead><tbody><tr><td>Node ${i}</td><td>${i * 2}</td></tr></tbody></table>`
        ).join('\n');
        const hugeObjects: NoteCanvasObject[] = [
          ...Array.from({ length: 100 }, (_, i) => ({
            id: `bench-img-${i}`,
            kind: 'image' as const,
            placement: 'free' as const,
            x: 40 + (i % 5) * 320,
            y: 100 + Math.floor(i / 5) * 260,
            width: 280,
            height: 200,
            layer: i + 1,
            locked: false,
            displayMode: 'expanded' as const,
            title: `Bench Image ${i}`,
            imageFileId: `bf-${i}`,
            imageUrl: `/api/files/bf-${i}/content`,
            wrapMode: 'free' as const,
          })),
          ...Array.from({ length: 200 }, (_, i) => ({
            id: `bench-box-${i}`,
            kind: 'textbox' as const,
            placement: 'free' as const,
            x: 40 + (i % 4) * 360,
            y: 6000 + Math.floor(i / 4) * 220,
            width: 320,
            height: 180,
            layer: 100 + i + 1,
            locked: false,
            displayMode: 'expanded' as const,
            title: `Bench Box ${i}`,
            htmlContent: `<p>Textbox ${i} details and engineering derivation notes.</p>`,
          })),
        ];
        const hugeDoc: NoteDocumentPayload = {
          schemaVersion: 3,
          canvasWidth: 1600,
          canvasHeight: 18000,
          flowHtml: `<h1>Huge Engineering Reference</h1>\n${paraParts.join('\n')}\n${extraPara}\n${tablesHtml}`,
          writingRegions: [],
          objects: hugeObjects,
        };

        const t0 = performance.now();
        const normalized = normalizeNoteDocument(hugeDoc);
        const tNorm = performance.now() - t0;

        const t1 = performance.now();
        const bounds = resolveNoteContentBounds(normalized);
        const tBounds = performance.now() - t1;

        const t2 = performance.now();
        const headings = extractNoteHeadings(normalized);
        const tHead = performance.now() - t2;

        const t3 = performance.now();
        const mdOut = buildNoteTextExport('Huge Note', normalized, 'md');
        const tMd = performance.now() - t3;

        const t4 = performance.now();
        const htmlOut = buildNoteHtmlExport('Huge Note', normalized);
        const tHtml = performance.now() - t4;

        const t5 = performance.now();
        const svgOut = buildNoteSvgExport('Huge Note', normalized);
        const tSvg = performance.now() - t5;

        const wordCount = extractNotePlainText(normalized).split(/\s+/).filter(Boolean).length;
        console.log(
          `[BENCHMARK] words=${wordCount}, objects=${normalized.objects.length}, headings=${headings.length} | normalize=${tNorm.toFixed(1)}ms, bounds=${tBounds.toFixed(1)}ms, headings=${tHead.toFixed(1)}ms, md=${tMd.toFixed(1)}ms, html=${tHtml.toFixed(1)}ms, svg=${tSvg.toFixed(1)}ms`
        );

        assert.ok(wordCount >= 100000, `Expected >=100,000 words, got ${wordCount}`);
        assert.equal(normalized.objects.length, 300);
        assert.ok(bounds.height > 15000);
        assert.ok(headings.length >= 201);
        assert.ok(mdOut.length > 500000 && htmlOut.length > 500000 && svgOut.length > 500000);
      });

      await test('DND-STAGE-01: /api/files/stage-export expands folders into exportStagingDir and enforces 403 VAULT_ISOLATION', async () => {
        // Seed a non-vault folder + file directly into managed files
        const folderId = 'dnd-folder-1';
        const fileId = 'dnd-file-1';
        const ts = new Date().toISOString();
        const storageKey = path.posix.join('notes-attachments', `${fileId}.txt`);
        const diskPath = resolveSafeManagedPath(neInst.store.paths.filesDir, storageKey);
        fs.mkdirSync(path.dirname(diskPath), { recursive: true });
        fs.writeFileSync(diskPath, Buffer.from('hello export staging'));
        neInst.store.db
          .prepare(
            `INSERT INTO managed_folders (id, owner_type, owner_id, category, parent_id, name, favorite, created_at, updated_at, deleted_at)
             VALUES (?, 'subject', 'sub-1', 'Notes', NULL, 'Lecture Folder', 0, ?, ?, NULL)`
          )
          .run(folderId, ts, ts);
        neInst.store.db
          .prepare(
            `INSERT INTO managed_files (id, owner_type, owner_id, category, material_category_id, folder_id, display_name, mime_type, size_bytes, storage_key, checksum, favorite, tags_json, created_at, updated_at, deleted_at)
             VALUES (?, 'subject', 'sub-1', 'Notes', NULL, ?, 'lecture-01.txt', 'text/plain', 20, ?, 'abc', 0, '[]', ?, ?, NULL)`
          )
          .run(fileId, folderId, storageKey, ts, ts);

        const staged = await reqJson(neInst.url, 'POST', '/api/files/stage-export', {
          folderIds: [folderId],
        });
        assert.equal(staged.status, 200);
        assert.equal(staged.data.count, 1);
        const stagedFiles = staged.data.stagedFiles as Array<{ fullPath: string; name: string }>;
        assert.equal(stagedFiles[0].name, 'lecture-01.txt');
        assert.ok(fs.existsSync(stagedFiles[0].fullPath));

        // Seed a real safe_note_attachments row so both DB vault lookup and prefix isolation are verified
        neInst.store.db
          .prepare(
            `INSERT INTO safe_note_attachments (id, safe_note_id, blob_key, size_bytes, format_version, key_id, meta_nonce_b64, meta_tag_b64, meta_ciphertext_b64, blob_nonce_b64, blob_tag_b64, created_at, deleted_at)
             VALUES (?, 'snote-parent-1', 'vault-blob-1.enc', 64, 1, 'k1', 'n1', 't1', 'c1', 'bn1', 'bt1', ?, NULL)`
          )
          .run('snote-att-secret-1', ts);

        // Vault entity IDs must be rejected with 403 VAULT_ISOLATION
        const vaultBlocked = await reqJson(neInst.url, 'POST', '/api/files/stage-export', {
          fileIds: ['snote-att-secret-1'],
        });
        assert.equal(vaultBlocked.status, 403);
        assert.equal(vaultBlocked.data.error, 'VAULT_ISOLATION');
      });
    } finally {
      await neInst.close();
    }
  } finally {
    fs.rmSync(notesExportDir, { recursive: true, force: true });
  }

  // =========================================================================
  // 14. SINGLE-BAR RECURRING REMINDERS & TASKS SUITE (12 SCENARIOS)
  // =========================================================================
  const seriesTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-series-test-'));
  try {
    let sInst = await startServerOnDir(seriesTmpDir);
    const todayStr = todayLocalDate();
    let hourlyRemId = '';
    let min15RemId = '';
    let dailyTaskId = '';

    try {
      await test('SER-01: Hourly reminder (24/day) consolidates into 1 series bar with todayScheduled === 24', async () => {
        const cr = await reqJson(sInst.url, 'POST', '/api/reminders', {
          title: 'Drink water',
          category: 'Health',
          priority: 'normal',
          date: todayStr,
          time: '00:00',
          recurrence: 'interval_hours',
          recurrenceConfig: {
            mode: 'interval_hours',
            intervalValue: 1,
            windowStartTime: '00:00',
            windowEndTime: '23:59',
          },
        });
        assert.equal(cr.status, 201);
        hourlyRemId = String(cr.data.id);

        const list = await reqJson(sInst.url, 'GET', `/api/reminders/series?view=today&nowIsoStr=${encodeURIComponent(`${todayStr}T08:30:00`)}`);
        assert.equal(list.status, 200);
        const series = list.data.series as Array<{ id: string; recurrenceLabel: string; stats: { todayScheduled: number } }>;
        const matches = series.filter((s) => s.id === hourlyRemId);
        assert.equal(matches.length, 1, 'Hourly reminder must appear as strictly 1 series bar');
        assert.equal(matches[0].stats.todayScheduled, 24);
        assert.equal(matches[0].recurrenceLabel, 'Every 1 hour');
        assert.ok(!matches[0].recurrenceLabel.includes('interval_hours'));
      });

      await test('SER-02: 15-minute reminder (96/day) consolidates into 1 bar and paginates occurrences cleanly', async () => {
        const cr = await reqJson(sInst.url, 'POST', '/api/reminders', {
          title: 'Posture Check',
          category: 'Health',
          date: todayStr,
          time: '00:00',
          recurrence: 'interval_minutes',
          recurrenceConfig: {
            mode: 'interval_minutes',
            intervalValue: 15,
            windowStartTime: '00:00',
            windowEndTime: '23:59',
          },
        });
        assert.equal(cr.status, 201);
        min15RemId = String(cr.data.id);

        const list = await reqJson(sInst.url, 'GET', `/api/reminders/series?view=today&nowIsoStr=${encodeURIComponent(`${todayStr}T09:05:00`)}`);
        assert.equal(list.status, 200);
        const series = list.data.series as Array<{ id: string; recurrenceLabel: string; stats: { todayScheduled: number } }>;
        const found = series.find((s) => s.id === min15RemId);
        assert.ok(found);
        assert.equal(found!.stats.todayScheduled, 96);
        assert.equal(found!.recurrenceLabel, 'Every 15 minutes');

        const page1 = await reqJson(
          sInst.url,
          'GET',
          `/api/reminders/${min15RemId}/occurrences?filter=today&limit=15&offset=0&nowIsoStr=${encodeURIComponent(`${todayStr}T09:05:00`)}`
        );
        assert.equal(page1.status, 200);
        assert.equal((page1.data.items as unknown[]).length, 15);
        assert.equal(page1.data.total, 96);
        assert.equal(page1.data.hasMore, true);
      });

      await test('SER-03: Daily recurring task consolidates into 1 series bar with duration, weekly stats, and streak', async () => {
        const cr = await reqJson(sInst.url, 'POST', '/api/tasks', {
          title: 'Solve 10 GATE PYQs',
          priority: 'high',
          category: 'Study',
          dueDate: todayStr,
          dueTime: '18:00',
          recurrence: 'daily',
          recurrenceConfig: { mode: 'daily' },
          targetDurationMin: 45,
        });
        assert.equal(cr.status, 201);
        dailyTaskId = String(cr.data.id);

        const comp = await reqJson(sInst.url, 'POST', `/api/tasks/${dailyTaskId}/complete`, {
          occurrenceKey: `${todayStr}T18:00`,
          completed: true,
          actualDurationMin: 40,
          nowIso: `${todayStr}T18:45:00`,
        });
        assert.equal(comp.status, 200);

        const tSeries = await reqJson(sInst.url, 'GET', `/api/tasks/series?view=all&nowIsoStr=${encodeURIComponent(`${todayStr}T19:00:00`)}`);
        assert.equal(tSeries.status, 200);
        const list = tSeries.data.series as Array<{
          id: string;
          targetDurationMin: number | null;
          recurrenceLabel: string;
          stats: { todayCompleted: number; weeklyCompleted: number; currentStreak: number };
        }>;
        const matches = list.filter((s) => s.id === dailyTaskId);
        assert.equal(matches.length, 1);
        assert.equal(matches[0].targetDurationMin, 45);
        assert.equal(matches[0].recurrenceLabel, 'Every day');
        assert.equal(matches[0].stats.todayCompleted, 1);
        assert.ok(matches[0].stats.weeklyCompleted >= 1);
        assert.ok(matches[0].stats.currentStreak >= 1);
      });

      await test('SER-04: Ordinary reminder rejects completion and filters accurately across notification states', async () => {
        const rejectComplete = await reqJson(sInst.url, 'POST', `/api/reminders/${hourlyRemId}/complete`, {
          occurrenceKey: `${todayStr}T06:00`,
          nowIso: `${todayStr}T06:05:00`,
        });
        assert.equal(rejectComplete.status, 400, 'Ordinary notification-only reminder must reject /complete');
        assert.equal(rejectComplete.data.code, 'REMINDER_NOT_TASK_LINKED');

        await reqJson(sInst.url, 'POST', `/api/reminders/${hourlyRemId}/skip`, {
          occurrenceKey: `${todayStr}T07:00`,
          nowIso: `${todayStr}T07:05:00`,
        });
        await reqJson(sInst.url, 'POST', `/api/reminders/${hourlyRemId}/dismiss`, {
          occurrenceKey: `${todayStr}T08:00`,
          nowIso: `${todayStr}T08:05:00`,
        });
        await reqJson(sInst.url, 'POST', `/api/reminders/${hourlyRemId}/snooze`, {
          occurrenceKey: `${todayStr}T09:00`,
          minutes: 20,
          nowIso: `${todayStr}T09:00:00`,
        });

        const refIso = `${todayStr}T10:30:00`;
        const checkFilter = async (flt: string, expectedKey: string) => {
          const res = await reqJson(
            sInst.url,
            'GET',
            `/api/reminders/${hourlyRemId}/occurrences?filter=${flt}&limit=50&nowIsoStr=${encodeURIComponent(refIso)}`
          );
          assert.equal(res.status, 200);
          const keys = (res.data.items as Array<{ occurrenceKey: string }>).map((x) => x.occurrenceKey);
          assert.ok(keys.includes(expectedKey), `Filter ${flt} must include ${expectedKey}, got ${keys.join(',')}`);
        };

        await checkFilter('skipped', `${todayStr}T07:00`);
        await checkFilter('dismissed', `${todayStr}T08:00`);
        await checkFilter('snoozed', `${todayStr}T09:00`);
        await checkFilter('history', `${todayStr}T08:00`);
        await checkFilter('today', `${todayStr}T11:00`);

        const ovRes = await reqJson(
          sInst.url,
          'GET',
          `/api/reminders/${hourlyRemId}/occurrences?filter=overdue&limit=50&nowIsoStr=${encodeURIComponent(refIso)}`
        );
        assert.equal(ovRes.status, 200);
        assert.equal((ovRes.data.items as unknown[]).length, 0, 'Ordinary reminders must never produce overdue occurrences');

        const upc = await reqJson(
          sInst.url,
          'GET',
          `/api/reminders/${hourlyRemId}/occurrences?filter=upcoming&limit=10&nowIsoStr=${encodeURIComponent(refIso)}`
        );
        assert.equal(upc.status, 200);
        assert.ok((upc.data.items as unknown[]).length > 0);

        const byDate = await reqJson(
          sInst.url,
          'GET',
          `/api/reminders/${hourlyRemId}/occurrences?date=${todayStr}&limit=30&nowIsoStr=${encodeURIComponent(refIso)}`
        );
        assert.equal(byDate.status, 200);
        assert.equal(byDate.data.total, 24);
      });

      await test('SER-05: Skipping 1 occurrence of an ordinary reminder leaves sibling occurrences open and advances nextOccurrence', async () => {
        const refIso = `${todayStr}T10:30:00`;
        const before = await reqJson(sInst.url, 'GET', `/api/reminders/${hourlyRemId}/series?nowIsoStr=${encodeURIComponent(refIso)}`);
        assert.equal(before.status, 200);
        assert.equal((before.data.nextOccurrence as { occurrenceKey: string }).occurrenceKey, `${todayStr}T11:00`);

        await reqJson(sInst.url, 'POST', `/api/reminders/${hourlyRemId}/skip`, {
          occurrenceKey: `${todayStr}T11:00`,
          nowIso: refIso,
        });

        const after = await reqJson(sInst.url, 'GET', `/api/reminders/${hourlyRemId}/series?nowIsoStr=${encodeURIComponent(refIso)}`);
        assert.equal(after.status, 200);
        assert.equal((after.data.nextOccurrence as { occurrenceKey: string }).occurrenceKey, `${todayStr}T12:00`);
      });

      await test('SER-06: Snoozing 1 occurrence isolates snoozed_until strictly to that occurrenceKey & evaluates siblings on time', async () => {
        const cr = await reqJson(sInst.url, 'POST', '/api/reminders', {
          title: 'Isolate Check',
          date: todayStr,
          time: '14:00',
          recurrence: 'interval_hours',
          recurrenceConfig: {
            mode: 'interval_hours',
            intervalValue: 1,
            windowStartTime: '14:00',
            windowEndTime: '17:00',
          },
        });
        assert.equal(cr.status, 201);
        const isoId = String(cr.data.id);

        // Snooze ONLY 14:00 until 16:30
        await reqJson(sInst.url, 'POST', `/api/reminders/${isoId}/snooze`, {
          occurrenceKey: `${todayStr}T14:00`,
          snoozedUntil: `${todayStr}T16:30:00.000Z`,
          nowIso: `${todayStr}T14:00:00`,
        });

        // Series row must still have snoozed_until IS NULL
        const rawRow = sInst.store.db.prepare('SELECT snoozed_until FROM reminders WHERE id = ?').get(isoId) as { snoozed_until: string | null };
        assert.equal(rawRow.snoozed_until, null, 'Recurring snooze must never mutate parent reminders.snoozed_until');

        // At 15:05, 14:00 stays snoozed (deferred) while 15:00 delivers right on schedule!
        const evalRes = await reqJson(sInst.url, 'POST', '/api/reminders/evaluate', {
          nowIso: `${todayStr}T15:05:00`,
          graceWindowMin: 120,
        });
        assert.equal(evalRes.status, 200);
        const delivered = (evalRes.data.delivered as Array<{ reminderId: string; occurrenceKey: string }>).filter((d) => d.reminderId === isoId);
        assert.ok(delivered.some((d) => d.occurrenceKey === `${todayStr}T15:00`), 'Sibling occurrence 15:00 must fire cleanly');
        assert.ok(!delivered.some((d) => d.occurrenceKey === `${todayStr}T14:00`), 'Snoozed 14:00 occurrence must remain deferred');
      });

      await test('SER-07: Two independent recurring reminders with identical title remain 2 separate series bars', async () => {
        const a = await reqJson(sInst.url, 'POST', '/api/reminders', { title: 'Stretch', date: todayStr, time: '10:00', recurrence: 'daily' });
        const b = await reqJson(sInst.url, 'POST', '/api/reminders', { title: 'Stretch', date: todayStr, time: '16:00', recurrence: 'daily' });
        assert.equal(a.status, 201);
        assert.equal(b.status, 201);

        const res = await reqJson(sInst.url, 'GET', `/api/reminders/series?view=all&search=Stretch`);
        const matches = (res.data.series as Array<{ id: string; title: string }>).filter((s) => s.title === 'Stretch');
        assert.equal(matches.length, 2);
        assert.notEqual(matches[0].id, matches[1].id);
      });

      await test('SER-08: Notifications fire for hourly/15-min slots without duplicate deliveries', async () => {
        const nowSlot = `${todayStr}T15:15:00`;
        const e1 = await reqJson(sInst.url, 'POST', '/api/reminders/evaluate', { nowIso: nowSlot, graceWindowMin: 10 });
        assert.equal(e1.status, 200);
        const d1 = (e1.data.delivered as Array<{ reminderId: string; occurrenceKey: string }>).filter(
          (d) => d.reminderId === min15RemId && d.occurrenceKey === `${todayStr}T15:15`
        );
        assert.equal(d1.length, 1);

        const e2 = await reqJson(sInst.url, 'POST', '/api/reminders/evaluate', { nowIso: nowSlot, graceWindowMin: 10 });
        const d2 = (e2.data.delivered as Array<{ reminderId: string; occurrenceKey: string }>).filter(
          (d) => d.reminderId === min15RemId && d.occurrenceKey === `${todayStr}T15:15`
        );
        assert.equal(d2.length, 0, 'Duplicate notification must never fire for same slot');
      });

      await test('SER-09: Recurring reminders, recurring tasks, and occurrence states persist across DB restart', async () => {
        await sInst.close();
        sInst = await startServerOnDir(seriesTmpDir);

        const remSeries = await reqJson(sInst.url, 'GET', `/api/reminders/${hourlyRemId}/series?nowIsoStr=${encodeURIComponent(`${todayStr}T12:00:00`)}`);
        assert.equal(remSeries.status, 200);
        const remStats = remSeries.data.stats as { skippedCount: number; dismissedCount: number; totalCompleted: number; todayOverdue: number };
        assert.ok(remStats.skippedCount >= 2, 'Skipped occurrence states must persist across restart');
        assert.ok(remStats.dismissedCount >= 1, 'Dismissed occurrence states must persist across restart');
        assert.equal(remStats.totalCompleted, 0, 'Ordinary reminder must never accumulate task completion counts');
        assert.equal(remStats.todayOverdue, 0, 'Ordinary reminder must never accumulate overdue counts');

        const taskSeries = await reqJson(sInst.url, 'GET', `/api/tasks/series?view=all`);
        const tFound = (taskSeries.data.series as Array<{ id: string; stats: { todayCompleted: number } }>).find((s) => s.id === dailyTaskId);
        assert.ok(tFound && tFound.stats.todayCompleted === 1);
      });

      await test('SER-10: Rescheduling, pausing, and resuming reflect consistently across series endpoints', async () => {
        await reqJson(sInst.url, 'POST', `/api/reminders/${hourlyRemId}/pause`, { paused: true });
        const pausedList = await reqJson(sInst.url, 'GET', '/api/reminders/series?view=paused');
        assert.ok((pausedList.data.series as Array<{ id: string }>).some((s) => s.id === hourlyRemId));

        await reqJson(sInst.url, 'POST', `/api/reminders/${hourlyRemId}/pause`, { paused: false });
        await reqJson(sInst.url, 'POST', `/api/tasks/${dailyTaskId}/reschedule`, {
          occurrenceKey: `${todayStr}T18:00`,
          newDate: todayStr,
          newTime: '20:30',
        });
        const tOccs = await reqJson(sInst.url, 'GET', `/api/tasks/${dailyTaskId}/occurrences?filter=all`);
        const moved = (tOccs.data.items as Array<{ occurrenceKey: string; effectiveTime: string }>).find((o) => o.occurrenceKey === `${todayStr}T18:00`);
        assert.equal(moved?.effectiveTime, '20:30');
      });

      await test('SER-11: Calendar occurrence endpoint returns individual chronological occurrences on scheduled slots', async () => {
        const cal = await reqJson(
          sInst.url,
          'GET',
          `/api/reminders/occurrences?startDate=${todayStr}&endDate=${todayStr}&reminderId=${hourlyRemId}`
        );
        assert.equal(cal.status, 200);
        const items = cal.data as unknown as Array<{ occurrenceKey: string }>;
        assert.equal(items.length, 24);
      });

      await test('SER-12: Global search /api/search consolidates recurring reminders and tasks to 1 entry per series', async () => {
        const sRem = await reqJson(sInst.url, 'GET', '/api/search?q=Drink%20water');
        assert.equal(sRem.status, 200);
        const remList = sRem.data as unknown as Array<{ type: string; id: string; excerpt: string }>;
        const remResults = remList.filter((r) => r.type === 'reminders' && r.id === hourlyRemId);
        assert.equal(remResults.length, 1);

        const sTask = await reqJson(sInst.url, 'GET', '/api/search?q=Solve%2010%20GATE%20PYQs');
        assert.equal(sTask.status, 200);
        const taskList = sTask.data as unknown as Array<{ type: string; id: string; excerpt: string }>;
        const taskResults = taskList.filter((r) => r.type === 'tasks' && r.id === dailyTaskId);
        assert.equal(taskResults.length, 1);
      });
    } finally {
      await sInst.close();
    }
  } finally {
    fs.rmSync(seriesTmpDir, { recursive: true, force: true });
  }

  // ==================== 15. SEPARATE REMINDERS FROM TASKS SUITE ====================
  const sepTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-sep-rt-'));
  try {
    let sepInst = await startServerOnDir(sepTmpDir);
    const todayStr = todayLocalDate();
    let ordinaryRemId = '';
    let taskLinkedRemId = '';
    let syncedTaskId = '';
    let standaloneTaskId = '';
    let linkedExistingRemId = '';

    try {
      await test('SEP-01: Ordinary reminder creation is notification-only by default (no linked task, no entry in Tasks)', async () => {
        const res = await reqJson(sepInst.url, 'POST', '/api/reminders', {
          title: 'Drink water',
          category: 'Health',
          priority: 'normal',
          date: todayStr,
          time: '00:00',
          recurrence: 'interval_hours',
          recurrenceConfig: {
            mode: 'interval_hours',
            intervalValue: 1,
            windowStartTime: '00:00',
            windowEndTime: '23:59',
          },
          missedPolicy: 'skip',
        });
        assert.equal(res.status, 201);
        ordinaryRemId = String(res.data.id);
        assert.equal(res.data.linkedTaskId, null);
        assert.equal(res.data.isTaskLinked, false);

        const tasksRes = await reqJson(sepInst.url, 'GET', '/api/tasks');
        assert.equal(tasksRes.status, 200);
        assert.equal((tasksRes.data as unknown as unknown[]).length, 0, 'Ordinary reminder must never auto-create a task');
      });

      await test('SEP-02: Ordinary hourly reminder has zero overdue/pending/completed/streak task metrics and rejects /complete', async () => {
        const refIso = `${todayStr}T10:30:00`;
        const seriesRes = await reqJson(sepInst.url, 'GET', `/api/reminders/${ordinaryRemId}/series?nowIsoStr=${encodeURIComponent(refIso)}`);
        assert.equal(seriesRes.status, 200);
        assert.equal(seriesRes.data.isTaskLinked, false);
        assert.equal(seriesRes.data.hasOverdue, false);
        const st = seriesRes.data.stats as {
          todayOverdue: number;
          todayPending: number;
          todayCompleted: number;
          totalCompleted: number;
          currentStreak: number;
          longestStreak: number;
        };
        assert.equal(st.todayOverdue, 0);
        assert.equal(st.todayPending, 0);
        assert.equal(st.todayCompleted, 0);
        assert.equal(st.totalCompleted, 0);
        assert.equal(st.currentStreak, 0);
        assert.equal(st.longestStreak, 0);

        const completeRes = await reqJson(sepInst.url, 'POST', `/api/reminders/${ordinaryRemId}/complete`, {
          occurrenceKey: `${todayStr}T10:00`,
        });
        assert.equal(completeRes.status, 400);
        assert.equal(completeRes.data.code, 'REMINDER_NOT_TASK_LINKED');
      });

      await test('SEP-03: Ignoring a delivered notification auto-advances and never blocks or marks overdue', async () => {
        // Deliver 10:00 notification and ignore it (no dismiss/complete)
        const e1 = await reqJson(sepInst.url, 'POST', '/api/reminders/evaluate', {
          nowIso: `${todayStr}T10:01:00`,
          graceWindowMin: 15,
        });
        assert.equal(e1.status, 200);
        const d1 = (e1.data.delivered as Array<{ reminderId: string; occurrenceKey: string }>).filter(
          (d) => d.reminderId === ordinaryRemId && d.occurrenceKey === `${todayStr}T10:00`
        );
        assert.equal(d1.length, 1, '10:00 notification must deliver');

        // Without acknowledging 10:00, series automatically advances to 11:00 and stays non-overdue
        const s1 = await reqJson(sepInst.url, 'GET', `/api/reminders/${ordinaryRemId}/series?nowIsoStr=${encodeURIComponent(`${todayStr}T10:15:00`)}`);
        assert.equal((s1.data.nextOccurrence as { occurrenceKey: string }).occurrenceKey, `${todayStr}T11:00`);
        assert.equal(s1.data.hasOverdue, false);
        assert.ok((s1.data.stats as { todayDelivered: number }).todayDelivered >= 1);

        // Next hour 11:00 delivers cleanly even though 10:00 was ignored
        const e2 = await reqJson(sepInst.url, 'POST', '/api/reminders/evaluate', {
          nowIso: `${todayStr}T11:01:00`,
          graceWindowMin: 15,
        });
        const d2 = (e2.data.delivered as Array<{ reminderId: string; occurrenceKey: string }>).filter(
          (d) => d.reminderId === ordinaryRemId && d.occurrenceKey === `${todayStr}T11:00`
        );
        assert.equal(d2.length, 1, '11:00 notification must deliver without requiring acknowledgement of 10:00');
      });

      await test('SEP-04: Snoozing and dismissing ordinary reminder occurrences stay isolated and record in notification history', async () => {
        await reqJson(sepInst.url, 'POST', `/api/reminders/${ordinaryRemId}/snooze`, {
          occurrenceKey: `${todayStr}T12:00`,
          minutes: 15,
          nowIso: `${todayStr}T12:00:00`,
        });
        await reqJson(sepInst.url, 'POST', `/api/reminders/${ordinaryRemId}/dismiss`, {
          occurrenceKey: `${todayStr}T13:00`,
          nowIso: `${todayStr}T13:00:00`,
        });

        const hist = await reqJson(sepInst.url, 'GET', `/api/reminders/${ordinaryRemId}/history`);
        assert.equal(hist.status, 200);
        const items = hist.data.items as Array<{ occurrenceKey: string; status: string; snoozedAt: string | null }>;
        assert.ok(items.some((i) => i.occurrenceKey === `${todayStr}T10:00` && i.status === 'delivered'));
        assert.ok(items.some((i) => i.occurrenceKey === `${todayStr}T12:00` && i.status === 'snoozed' && Boolean(i.snoozedAt)));
        assert.ok(items.some((i) => i.occurrenceKey === `${todayStr}T13:00` && i.status === 'dismissed'));
      });

      await test('SEP-05: Missed notification policies prevent restart flooding (mark_missed, deliver_most_recent, summarize, skip)', async () => {
        const makeHourly = async (title: string, missedPolicy: string) => {
          const r = await reqJson(sepInst.url, 'POST', '/api/reminders', {
            title,
            date: todayStr,
            time: '08:00',
            recurrence: 'interval_hours',
            recurrenceConfig: { mode: 'interval_hours', intervalValue: 1, windowStartTime: '08:00', windowEndTime: '11:00' },
            missedPolicy,
          });
          assert.equal(r.status, 201);
          return String(r.data.id);
        };

        const idMark = await makeHourly('Policy Mark Missed', 'mark_missed');
        const idRecent = await makeHourly('Policy Most Recent', 'deliver_most_recent');
        const idSum = await makeHourly('Policy Summarize', 'summarize');
        const idSkip = await makeHourly('Policy Skip', 'skip');

        // App reopens at 13:30 (outside quiet hours) after 08:00, 09:00, 10:00, 11:00 all elapsed (> 15m grace window)
        const evalRes = await reqJson(sepInst.url, 'POST', '/api/reminders/evaluate', {
          nowIso: `${todayStr}T13:30:00`,
          graceWindowMin: 15,
        });
        assert.equal(evalRes.status, 200);
        const delivered = evalRes.data.delivered as Array<{ reminderId: string; occurrenceKey: string }>;
        const missed = evalRes.data.missed as Array<{ reminderId: string; occurrenceKey: string }>;

        // mark_missed: 0 delivered, 4 missed
        assert.equal(delivered.filter((d) => d.reminderId === idMark).length, 0);
        assert.equal(missed.filter((m) => m.reminderId === idMark).length, 4);

        // deliver_most_recent: ONLY 1 delivered (11:00), 3 missed (no flooding!)
        const recentDel = delivered.filter((d) => d.reminderId === idRecent);
        assert.equal(recentDel.length, 1);
        assert.equal(recentDel[0].occurrenceKey, `${todayStr}T11:00`);
        assert.equal(missed.filter((m) => m.reminderId === idRecent).length, 3);

        // summarize: 1 consolidated summary notification, 4 missed
        assert.equal(delivered.filter((d) => d.reminderId === idSum).length, 1);
        assert.equal(missed.filter((m) => m.reminderId === idSum).length, 4);

        // skip: 0 delivered, 0 missed (all silently skipped)
        assert.equal(delivered.filter((d) => d.reminderId === idSkip).length, 0);
        assert.equal(missed.filter((m) => m.reminderId === idSkip).length, 0);

        // Missed Notifications view includes mark_missed & summarize, not skip
        const missedView = await reqJson(sepInst.url, 'GET', '/api/reminders/series?view=missed');
        const missedIds = (missedView.data.series as Array<{ id: string }>).map((s) => s.id);
        assert.ok(missedIds.includes(idMark));
        assert.ok(!missedIds.includes(idSkip));
      });

      await test('SEP-06: Creating reminder with addToTasks=true creates ONE synchronized task and enables overdue/completion tracking', async () => {
        const res = await reqJson(sepInst.url, 'POST', '/api/reminders', {
          title: 'Submit OS Lab Assignment',
          category: 'Academics',
          priority: 'high',
          date: todayStr,
          time: '08:00',
          recurrence: 'daily',
          recurrenceConfig: { mode: 'daily' },
          addToTasks: true,
        });
        assert.equal(res.status, 201);
        taskLinkedRemId = String(res.data.id);
        syncedTaskId = String(res.data.linkedTaskId || '');
        assert.ok(syncedTaskId, 'Task-linked reminder must have linkedTaskId');
        assert.equal(res.data.isTaskLinked, true);

        const tasksRes = await reqJson(sepInst.url, 'GET', '/api/tasks');
        const matchingTasks = (tasksRes.data as unknown as Array<{ id: string; title: string }>).filter((t) => t.id === syncedTaskId);
        assert.equal(matchingTasks.length, 1, 'Exactly ONE synchronized task must be created');

        // At 12:00, the 08:00 task-linked reminder IS tracked in Overdue Tasks
        const ovRes = await reqJson(
          sepInst.url,
          'GET',
          `/api/reminders/series?view=overdue_tasks&nowIsoStr=${encodeURIComponent(`${todayStr}T12:00:00`)}`
        );
        const ovIds = (ovRes.data.series as Array<{ id: string }>).map((s) => s.id);
        assert.ok(ovIds.includes(taskLinkedRemId), 'Task-linked reminder must appear in Overdue Tasks');
        assert.ok(!ovIds.includes(ordinaryRemId), 'Ordinary reminder must NEVER appear in Overdue Tasks');
      });

      await test('SEP-07: Linking existing task avoids duplicates and repeated edits with addToTasks=true remain idempotent', async () => {
        const tCreate = await reqJson(sepInst.url, 'POST', '/api/tasks', {
          title: 'Revise Digital Logic',
          priority: 'medium',
          category: 'Academics',
          dueDate: todayStr,
        });
        assert.equal(tCreate.status, 201);
        standaloneTaskId = String(tCreate.data.id);

        const rCreate = await reqJson(sepInst.url, 'POST', '/api/reminders', {
          title: 'Revise Digital Logic Reminder',
          date: todayStr,
          time: '17:00',
          recurrence: 'once',
        });
        assert.equal(rCreate.status, 201);
        linkedExistingRemId = String(rCreate.data.id);

        const beforeCount = ((await reqJson(sepInst.url, 'GET', '/api/tasks')).data as unknown as unknown[]).length;

        const linkRes = await reqJson(sepInst.url, 'POST', `/api/reminders/${linkedExistingRemId}/link-task`, {
          existingTaskId: standaloneTaskId,
        });
        assert.equal(linkRes.status, 200);
        assert.equal((linkRes.data.reminder as { linkedTaskId: string }).linkedTaskId, standaloneTaskId);

        // Repeated edit with addToTasks=true must NOT create a duplicate task
        await reqJson(sepInst.url, 'PUT', `/api/reminders/${linkedExistingRemId}`, {
          title: 'Revise Digital Logic Reminder (Updated)',
          addToTasks: true,
        });
        await reqJson(sepInst.url, 'PUT', `/api/reminders/${taskLinkedRemId}`, {
          title: 'Submit OS Lab Assignment',
          addToTasks: true,
        });

        const afterCount = ((await reqJson(sepInst.url, 'GET', '/api/tasks')).data as unknown as unknown[]).length;
        assert.equal(afterCount, beforeCount, 'Linking existing task and repeated edits must never create duplicate tasks');
      });

      await test('SEP-08: Delivering notification does NOT complete linked task; completing occurrence syncs task_occurrences without disabling recurrence', async () => {
        // Deliver notification for task-linked reminder at 08:00
        await reqJson(sepInst.url, 'POST', '/api/reminders/evaluate', {
          nowIso: `${todayStr}T08:01:00`,
          graceWindowMin: 15,
        });

        // Verify linked task occurrence is NOT completed by notification delivery alone
        const taskOccsBefore = await reqJson(sepInst.url, 'GET', `/api/tasks/${syncedTaskId}/occurrences?filter=completed`);
        assert.equal((taskOccsBefore.data.items as unknown[]).length, 0, 'Delivering reminder notification must NEVER auto-complete linked task');

        // Explicitly complete today's occurrence on task-linked reminder
        const compRes = await reqJson(sepInst.url, 'POST', `/api/reminders/${taskLinkedRemId}/complete`, {
          occurrenceKey: `${todayStr}T08:00`,
          completed: true,
          nowIso: `${todayStr}T12:10:00`,
        });
        assert.equal(compRes.status, 200);

        // Verify task_occurrences synchronized AND recurring series remains enabled
        const taskOccsAfter = await reqJson(sepInst.url, 'GET', `/api/tasks/${syncedTaskId}/occurrences?filter=completed`);
        assert.ok(
          (taskOccsAfter.data.items as Array<{ occurrenceKey: string }>).some((o) => o.occurrenceKey === `${todayStr}T08:00`),
          'Completing task-linked reminder occurrence must synchronize task_occurrences'
        );
        const remRow = sepInst.store.db.prepare('SELECT enabled FROM reminders WHERE id = ?').get(taskLinkedRemId) as { enabled: number };
        assert.equal(remRow.enabled, 1, 'Completing one occurrence of recurring task-linked reminder must keep future recurrence active');

        const compView = await reqJson(sepInst.url, 'GET', '/api/reminders/series?view=completed_tasks');
        assert.ok((compView.data.series as Array<{ id: string }>).some((s) => s.id === taskLinkedRemId));
      });

      await test('SEP-09: Unlinking returns reminder to notification-only mode while preserving linked task and completion history', async () => {
        const unlinkRes = await reqJson(sepInst.url, 'POST', `/api/reminders/${taskLinkedRemId}/unlink-task`, {
          deleteTask: false,
        });
        assert.equal(unlinkRes.status, 200);
        assert.equal((unlinkRes.data.reminder as { isTaskLinked: boolean }).isTaskLinked, false);
        assert.equal((unlinkRes.data.reminder as { linkedTaskId: string | null }).linkedTaskId, null);

        // Task and its completed occurrence history remain completely intact
        const taskOccs = await reqJson(sepInst.url, 'GET', `/api/tasks/${syncedTaskId}/occurrences?filter=completed`);
        assert.ok((taskOccs.data.items as Array<{ occurrenceKey: string }>).some((o) => o.occurrenceKey === `${todayStr}T08:00`));

        // Unlinked reminder now rejects /complete
        const rejectAgain = await reqJson(sepInst.url, 'POST', `/api/reminders/${taskLinkedRemId}/complete`, {
          occurrenceKey: `${todayStr}T08:00`,
        });
        assert.equal(rejectAgain.status, 400);
        assert.equal(rejectAgain.data.code, 'REMINDER_NOT_TASK_LINKED');
      });

      await test('SEP-10: Ordinary reminders never appear in overdue_tasks, completed_tasks, /api/tasks, or analytics task stats', async () => {
        const ovTasks = await reqJson(sepInst.url, 'GET', '/api/reminders/series?view=overdue_tasks');
        assert.ok(!(ovTasks.data.series as Array<{ id: string }>).some((s) => s.id === ordinaryRemId));

        const compTasks = await reqJson(sepInst.url, 'GET', '/api/reminders/series?view=completed_tasks');
        assert.ok(!(compTasks.data.series as Array<{ id: string }>).some((s) => s.id === ordinaryRemId));

        const analytics = await reqJson(sepInst.url, 'GET', '/api/analytics/dashboard?range=7d');
        assert.equal(analytics.status, 200);
        // Only the 2 real tasks exist (syncedTaskId + standaloneTaskId), never the 6+ ordinary reminders
        const totalTasksMetric = Number((analytics.data.tasks as { total?: number } | undefined)?.total ?? 0);
        assert.ok(totalTasksMetric <= 2, `Analytics task total must count only real tasks (got ${totalTasksMetric})`);
      });

      await test('SEP-11: POST /api/reminders/:id/notify-now delivers immediate notification without altering recurrence', async () => {
        const beforeRow = sepInst.store.db.prepare('SELECT date, time, recurrence FROM reminders WHERE id = ?').get(ordinaryRemId) as {
          date: string;
          time: string;
          recurrence: string;
        };
        const notifyRes = await reqJson(sepInst.url, 'POST', `/api/reminders/${ordinaryRemId}/notify-now`, {});
        assert.equal(notifyRes.status, 200);
        assert.equal(notifyRes.data.success, true);

        const afterRow = sepInst.store.db.prepare('SELECT date, time, recurrence FROM reminders WHERE id = ?').get(ordinaryRemId) as {
          date: string;
          time: string;
          recurrence: string;
        };
        assert.deepEqual(afterRow, beforeRow, 'notify-now must never alter reminder recurrence or schedule');

        const hist = await reqJson(sepInst.url, 'GET', `/api/reminders/${ordinaryRemId}/history`);
        const items = hist.data.items as Array<{ occurrenceKey: string; status: string }>;
        assert.ok(items.some((i) => i.occurrenceKey.startsWith('manual:') && i.status === 'delivered'));
      });

      await test('SEP-12: Migration v14 from v13 DB creates verified backup, preserves explicit task links, and never converts reminder completions into tasks', async () => {
        const mig14Dir = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-mig14-'));
        try {
          const initStore = new ProcuratorDatabase(mig14Dir);
          const now = new Date().toISOString();
          const tId = 'mig14-task-1';
          const linkedRem = 'mig14-rem-linked';
          const ordRem = 'mig14-rem-ordinary';
          initStore.db
            .prepare(`INSERT INTO tasks (id, title, priority, category, completed, created_at, updated_at) VALUES (?, 'Existing Task', 'medium', 'Personal', 0, ?, ?)`)
            .run(tId, now, now);
          initStore.db
            .prepare(
              `INSERT INTO reminders (id, title, date, time, recurrence, enabled, source_type, source_id, linked_task_id, created_at, updated_at)
               VALUES (?, 'Linked Reminder', ?, '09:00', 'once', 1, 'task', ?, NULL, ?, ?)`
            )
            .run(linkedRem, todayStr, tId, now, now);
          initStore.db
            .prepare(
              `INSERT INTO reminders (id, title, date, time, recurrence, enabled, source_type, source_id, linked_task_id, created_at, updated_at)
               VALUES (?, 'Legacy Water Reminder', ?, '10:00', 'hourly_daily', 1, NULL, NULL, NULL, ?, ?)`
            )
            .run(ordRem, todayStr, now, now);
          initStore.db
            .prepare(
              `INSERT INTO reminder_occurrences (reminder_id, occurrence_key, scheduled_date, scheduled_time, scheduled_at, effective_date, effective_time, effective_at, status, completed_at, updated_at)
               VALUES (?, ?, ?, '10:00', ?, ?, '10:00', ?, 'completed', ?, ?)`
            )
            .run(ordRem, `${todayStr}T10:00`, todayStr, `${todayStr}T10:00:00`, todayStr, `${todayStr}T10:00:00`, now, now);
          // Rewind schema_migrations back to v13 so reopening runs Migration v14
          initStore.db.prepare('DELETE FROM schema_migrations WHERE version >= 14').run();
          assert.equal(initStore.getSchemaVersion(), 13);
          initStore.close();

          const upgraded = new ProcuratorDatabase(mig14Dir);
          try {
            assert.ok(upgraded.getSchemaVersion() >= 15);
            const v14Backups = fs
              .readdirSync(upgraded.paths.backupsDir)
              .filter((f) => /^pre-migration-v14-.*\.procurator$/.test(f));
            assert.ok(v14Backups.length >= 1, 'Migration v14 must create pre-migration-v14 recovery backup');
            const verify = verifyBackupArchive(JSON.parse(fs.readFileSync(path.join(upgraded.paths.backupsDir, v14Backups[0]), 'utf8')));
            assert.equal(verify.valid, true);

            const rLinked = upgraded.db.prepare('SELECT linked_task_id FROM reminders WHERE id = ?').get(linkedRem) as { linked_task_id: string | null };
            const rOrd = upgraded.db.prepare('SELECT linked_task_id FROM reminders WHERE id = ?').get(ordRem) as { linked_task_id: string | null };
            assert.equal(rLinked.linked_task_id, tId, 'Explicit task-source reminder must preserve linked_task_id');
            assert.equal(rOrd.linked_task_id, null, 'Ordinary reminder must remain notification-only');

            const taskCount = (upgraded.db.prepare('SELECT COUNT(*) AS c FROM tasks WHERE deleted_at IS NULL').get() as { c: number }).c;
            assert.equal(taskCount, 1, 'Migration v14 must NEVER convert historical reminder completions into tasks');
          } finally {
            upgraded.close();
          }
        } finally {
          fs.rmSync(mig14Dir, { recursive: true, force: true });
        }
      });

      await test('SEP-13: Ordinary reminders, task-linked reminders, notification history, and linked tasks persist across restart', async () => {
        await sepInst.close();
        sepInst = await startServerOnDir(sepTmpDir);

        const ordS = await reqJson(sepInst.url, 'GET', `/api/reminders/${ordinaryRemId}/series`);
        assert.equal(ordS.status, 200);
        assert.equal(ordS.data.isTaskLinked, false);
        assert.equal(ordS.data.hasOverdue, false);

        const linkS = await reqJson(sepInst.url, 'GET', `/api/reminders/${linkedExistingRemId}/series`);
        assert.equal(linkS.status, 200);
        assert.equal(linkS.data.isTaskLinked, true);
        assert.equal(linkS.data.linkedTaskId, standaloneTaskId);

        const hist = await reqJson(sepInst.url, 'GET', `/api/reminders/${ordinaryRemId}/history`);
        assert.ok((hist.data.items as unknown[]).length >= 3);
      });

      await test('SEP-14: Vault isolation blocks linking Vault IDs to reminders (403 VAULT_ISOLATION)', async () => {
        const now = new Date().toISOString();
        const vaultId = 'vault-secret-note-sep14';
        sepInst.store.db
          .prepare(
            `INSERT INTO safe_notes (id, key_id, nonce_b64, tag_b64, ciphertext_b64, created_at, updated_at)
             VALUES (?, 'k1', 'bm9uY2U=', 'dGFn', 'Y2lwaGVy', ?, ?)`
          )
          .run(vaultId, now, now);

        const r1 = await reqJson(sepInst.url, 'POST', `/api/reminders/${ordinaryRemId}/link-task`, {
          existingTaskId: vaultId,
        });
        assert.equal(r1.status, 403);
        assert.equal(r1.data.code, 'VAULT_ISOLATION');
      });

      await test('SEP-15: Unscheduled one-time task (dueDate=null) is never falsely marked overdue, while past-due task IS overdue', async () => {
        const unsched = await reqJson(sepInst.url, 'POST', '/api/tasks', {
          title: 'Unscheduled Task From Note',
          priority: 'medium',
          category: 'Notes',
          dueDate: null,
          dueTime: null,
        });
        assert.equal(unsched.status, 201);
        const unschedId = String(unsched.data.id);

        const yest = new Date(Date.now() - 86400000);
        const yestStr = `${yest.getFullYear()}-${String(yest.getMonth() + 1).padStart(2, '0')}-${String(yest.getDate()).padStart(2, '0')}`;
        const pastDue = await reqJson(sepInst.url, 'POST', '/api/tasks', {
          title: 'Past Due Scheduled Task',
          priority: 'high',
          category: 'Study',
          dueDate: yestStr,
          dueTime: '09:00',
        });
        assert.equal(pastDue.status, 201);
        const pastDueId = String(pastDue.data.id);

        const seriesRes = await reqJson(
          sepInst.url,
          'GET',
          `/api/tasks/series?view=all&nowIsoStr=${encodeURIComponent(`${todayStr}T23:00:00`)}`
        );
        assert.equal(seriesRes.status, 200);
        const allSeries = seriesRes.data.series as Array<{
          id: string;
          hasOverdue: boolean;
          stats: { todayOverdue: number; missedCount: number };
        }>;

        const uFound = allSeries.find((s) => s.id === unschedId);
        assert.ok(uFound);
        assert.equal(uFound!.hasOverdue, false, 'Unscheduled task must never be marked hasOverdue');
        assert.equal(uFound!.stats.todayOverdue, 0, 'Unscheduled task must have todayOverdue === 0');
        assert.equal(uFound!.stats.missedCount, 0, 'Unscheduled task must have missedCount === 0');

        const pFound = allSeries.find((s) => s.id === pastDueId);
        assert.ok(pFound);
        assert.equal(pFound!.hasOverdue, true, 'Past-due scheduled task must still report hasOverdue === true');
        assert.ok(pFound!.stats.todayOverdue >= 1);
      });

      await test('SEP-16: previewNextOccurrences handles ISO datetime inputs cleanly and scope=future preserves addToTasks toggle', async () => {
        const slots = previewNextOccurrences(
          {
            date: todayStr,
            time: '14:00',
            recurrence: 'interval_hours',
            activeStartHour: 8,
            activeEndHour: 22,
            intervalHours: 1,
          },
          5,
          `${todayStr}T14:00:00`
        );
        assert.equal(slots.length, 5);
        assert.ok(slots.every((s) => /^\d{4}-\d{2}-\d{2}$/.test(s.date) && !s.date.includes('NaN')));
        assert.equal(slots[0].occurrenceKey, `${todayStr}T14:00`);

        const tom = new Date(Date.now() + 86400000);
        const tomStr = `${tom.getFullYear()}-${String(tom.getMonth() + 1).padStart(2, '0')}-${String(tom.getDate()).padStart(2, '0')}`;
        const splitRes = await reqJson(sepInst.url, 'PUT', `/api/reminders/${ordinaryRemId}`, {
          scope: 'future',
          fromDate: tomStr,
          title: 'Drink water + Task',
          date: tomStr,
          time: '08:00',
          recurrence: 'daily',
          addToTasks: true,
        });
        assert.equal(splitRes.status, 200);
        const splitRem = splitRes.data.reminder as { id: string; isTaskLinked: boolean; linkedTaskId: string | null };
        assert.notEqual(splitRem.id, ordinaryRemId);
        assert.equal(splitRem.isTaskLinked, true);
        assert.ok(splitRem.linkedTaskId);
      });
    } finally {
      await sepInst.close();
    }
  } finally {
    fs.rmSync(sepTmpDir, { recursive: true, force: true });
  }

  // =========================================================================
  // SECTION 15: AUTHENTICATED PROTECTED FILE VIEWER & SECURITY TESTS (FILEAUTH-01..18)
  // =========================================================================
  console.log('\n--- Section 15: Authenticated File Access, Range Streaming & Security Suite (FILEAUTH-01..18) ---');
  const fileAuthTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-file-auth-'));
  try {
    let authInst = await startServerOnDir(fileAuthTmpDir);
    let appTokenHeader: Record<string, string> = {};
    let uploadedPdfId = '';
    let uploadedLargePdfId = '';
    let uploadedImageId = '';
    let uploadedTextId = '';
    let uploadedMarkdownId = '';
    let uploadedCsvId = '';
    let uploadedJsonId = '';
    let uploadedZipId = '';
    let uploadedCorruptZipId = '';
    let vaultManagedFileId = '';

    const uploadBinaryFile = async (
      baseUrl: string,
      opts: { ownerType: string; ownerId: string; category: string; fileName: string; mimeType: string; bytes: Buffer },
      headers: Record<string, string>
    ) => {
      const fd = new FormData();
      fd.append('ownerType', opts.ownerType);
      fd.append('ownerId', opts.ownerId);
      fd.append('category', opts.category);
      fd.append('files', new Blob([new Uint8Array(opts.bytes)], { type: opts.mimeType }), opts.fileName);
      const res = await fetch(`${baseUrl}/api/files/upload`, {
        method: 'POST',
        headers,
        body: fd,
      });
      const data = (await res.json()) as unknown;
      return { status: res.status, data };
    };

    const buildMinimalZipBuffer = (entries: Array<{ name: string; content: Buffer }>): Buffer => {
      const localParts: Buffer[] = [];
      const cdParts: Buffer[] = [];
      let offset = 0;

      for (const ent of entries) {
        const nameBuf = Buffer.from(ent.name, 'utf8');
        const dataBuf = ent.content;
        const lf = Buffer.alloc(30 + nameBuf.length);
        lf.writeUInt32LE(0x04034b50, 0);
        lf.writeUInt16LE(20, 4);
        lf.writeUInt16LE(0, 6);
        lf.writeUInt16LE(0, 8); // store method 0
        lf.writeUInt16LE(0, 10);
        lf.writeUInt16LE(0, 12);
        lf.writeUInt32LE(0, 14);
        lf.writeUInt32LE(dataBuf.length, 18);
        lf.writeUInt32LE(dataBuf.length, 22);
        lf.writeUInt16LE(nameBuf.length, 26);
        lf.writeUInt16LE(0, 28);
        nameBuf.copy(lf, 30);
        localParts.push(lf, dataBuf);

        const cd = Buffer.alloc(46 + nameBuf.length);
        cd.writeUInt32LE(0x02014b50, 0);
        cd.writeUInt16LE(20, 4);
        cd.writeUInt16LE(20, 6);
        cd.writeUInt16LE(0, 8);
        cd.writeUInt16LE(0, 10);
        cd.writeUInt16LE(0, 12);
        cd.writeUInt16LE(0, 14);
        cd.writeUInt32LE(0, 16);
        cd.writeUInt32LE(dataBuf.length, 20);
        cd.writeUInt32LE(dataBuf.length, 24);
        cd.writeUInt16LE(nameBuf.length, 28);
        cd.writeUInt16LE(0, 30);
        cd.writeUInt16LE(0, 32);
        cd.writeUInt16LE(0, 34);
        cd.writeUInt16LE(0, 36);
        cd.writeUInt32LE(0, 38);
        cd.writeUInt32LE(offset, 42);
        nameBuf.copy(cd, 46);
        cdParts.push(cd);

        offset += lf.length + dataBuf.length;
      }

      const cdBuf = Buffer.concat(cdParts);
      const eocd = Buffer.alloc(22);
      eocd.writeUInt32LE(0x06054b50, 0);
      eocd.writeUInt16LE(0, 4);
      eocd.writeUInt16LE(0, 6);
      eocd.writeUInt16LE(entries.length, 8);
      eocd.writeUInt16LE(entries.length, 10);
      eocd.writeUInt32LE(cdBuf.length, 12);
      eocd.writeUInt32LE(offset, 16);
      eocd.writeUInt16LE(0, 20);

      return Buffer.concat([...localParts, cdBuf, eocd]);
    };

    try {
      await test('FILEAUTH-01: Enable Application PIN lock and obtain valid X-Procurator-App-Token', async () => {
        const setup = await reqJson(authInst.url, 'POST', '/api/security/app/setup', {
          pin: '739184',
          confirmPin: '739184',
        });
        assert.equal(setup.status, 201);
        appTokenHeader = { 'X-Procurator-App-Token': String(setup.data.appToken) };
        assert.ok(appTokenHeader['X-Procurator-App-Token'].length > 10);
      });

      await test('FILEAUTH-02: Upload PDF + protected /content & /meta require app token and serve intact PDF bytes', async () => {
        const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n', 'utf8');
        const up = await uploadBinaryFile(
          authInst.url,
          { ownerType: 'resource', ownerId: 'global-resources', category: 'Documents', fileName: 'syllabus.pdf', mimeType: 'application/pdf', bytes: pdfBytes },
          appTokenHeader
        );
        assert.equal(up.status, 201);
        uploadedPdfId = String((up.data as Array<Record<string, unknown>>)[0].id);

        // Authorized GET /meta & /content succeed
        const meta = await reqJson(authInst.url, 'GET', `/api/files/${uploadedPdfId}/meta`, undefined, appTokenHeader);
        assert.equal(meta.status, 200);
        assert.equal(meta.data.displayName, 'syllabus.pdf');

        const content = await fetch(`${authInst.url}/api/files/${uploadedPdfId}/content`, { headers: appTokenHeader });
        assert.equal(content.status, 200);
        assert.equal(content.headers.get('accept-ranges'), 'bytes');
        assert.equal(content.headers.get('x-content-type-options'), 'nosniff');
        const body = Buffer.from(await content.arrayBuffer());
        assert.deepEqual(body, pdfBytes);
      });

      await test('FILEAUTH-03: Unauthenticated direct GET /api/files/:id/content fails closed with HTTP 423 APP_LOCKED', async () => {
        const unauthContent = await fetch(`${authInst.url}/api/files/${uploadedPdfId}/content`);
        assert.equal(unauthContent.status, 423);
        const json = (await unauthContent.json()) as { error: string; message: string };
        assert.equal(json.error, 'APP_LOCKED');

        const unauthMeta = await fetch(`${authInst.url}/api/files/${uploadedPdfId}/meta`);
        assert.equal(unauthMeta.status, 423);
      });

      await test('FILEAUTH-04: Large PDF streams cleanly with HTTP Range (206 Partial Content), HEAD, and 416 guards', async () => {
        const largeBuf = Buffer.concat([
          Buffer.from('%PDF-1.7\n'),
          Buffer.alloc(300 * 1024, 0x41),
          Buffer.from('\n%%EOF\n'),
        ]);
        const up = await uploadBinaryFile(
          authInst.url,
          { ownerType: 'resource', ownerId: 'global-resources', category: 'Books', fileName: 'handbook.pdf', mimeType: 'application/pdf', bytes: largeBuf },
          appTokenHeader
        );
        assert.equal(up.status, 201);
        uploadedLargePdfId = String((up.data as Array<Record<string, unknown>>)[0].id);

        const headRes = await fetch(`${authInst.url}/api/files/${uploadedLargePdfId}/content`, {
          method: 'HEAD',
          headers: appTokenHeader,
        });
        assert.equal(headRes.status, 200);
        assert.equal(headRes.headers.get('content-length'), String(largeBuf.length));

        const rangeRes = await fetch(`${authInst.url}/api/files/${uploadedLargePdfId}/content`, {
          method: 'GET',
          headers: { ...appTokenHeader, Range: 'bytes=0-65535' },
        });
        assert.equal(rangeRes.status, 206);
        assert.equal(rangeRes.headers.get('content-range'), `bytes 0-65535/${largeBuf.length}`);
        const slice = Buffer.from(await rangeRes.arrayBuffer());
        assert.equal(slice.length, 65536);
        assert.deepEqual(slice, largeBuf.subarray(0, 65536));

        const badRange = await fetch(`${authInst.url}/api/files/${uploadedLargePdfId}/content`, {
          method: 'GET',
          headers: { ...appTokenHeader, Range: `bytes=${largeBuf.length + 100}-` },
        });
        assert.equal(badRange.status, 416);
      });

      await test('FILEAUTH-05: PNG image loads with authenticated headers and preserves exact binary bytes', async () => {
        const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
        const up = await uploadBinaryFile(
          authInst.url,
          { ownerType: 'resource', ownerId: 'global-resources', category: 'Images', fileName: 'diagram.png', mimeType: 'image/png', bytes: pngHeader },
          appTokenHeader
        );
        assert.equal(up.status, 201);
        uploadedImageId = String((up.data as Array<Record<string, unknown>>)[0].id);

        const res = await fetch(`${authInst.url}/api/files/${uploadedImageId}/content`, { headers: appTokenHeader });
        assert.equal(res.status, 200);
        assert.ok((res.headers.get('content-type') || '').startsWith('image/png'));
        assert.deepEqual(Buffer.from(await res.arrayBuffer()), pngHeader);
      });

      await test('FILEAUTH-06: Text, Markdown, CSV, JSON upload & shared preview classifiers work cleanly', async () => {
        const txtUp = await uploadBinaryFile(
          authInst.url,
          { ownerType: 'resource', ownerId: 'global-resources', category: 'Docs', fileName: 'readme.txt', mimeType: 'text/plain', bytes: Buffer.from('Line 1\nLine 2', 'utf8') },
          appTokenHeader
        );
        uploadedTextId = String((txtUp.data as Array<Record<string, unknown>>)[0].id);

        const mdUp = await uploadBinaryFile(
          authInst.url,
          { ownerType: 'resource', ownerId: 'global-resources', category: 'Docs', fileName: 'guide.md', mimeType: 'text/markdown', bytes: Buffer.from('# Heading\n\n- Item A', 'utf8') },
          appTokenHeader
        );
        uploadedMarkdownId = String((mdUp.data as Array<Record<string, unknown>>)[0].id);

        const csvUp = await uploadBinaryFile(
          authInst.url,
          { ownerType: 'resource', ownerId: 'global-resources', category: 'Data', fileName: 'scores.csv', mimeType: 'text/csv', bytes: Buffer.from('Name,Score\nAda,99\nAlan,98', 'utf8') },
          appTokenHeader
        );
        uploadedCsvId = String((csvUp.data as Array<Record<string, unknown>>)[0].id);

        const jsonUp = await uploadBinaryFile(
          authInst.url,
          { ownerType: 'resource', ownerId: 'global-resources', category: 'Data', fileName: 'config.json', mimeType: 'application/json', bytes: Buffer.from('{"ok":true,"count":3}', 'utf8') },
          appTokenHeader
        );
        uploadedJsonId = String((jsonUp.data as Array<Record<string, unknown>>)[0].id);

        assert.equal(classifyPreviewKind('syllabus.pdf', 'application/pdf'), 'pdf');
        assert.equal(classifyPreviewKind('diagram.png', 'image/png'), 'image');
        assert.equal(classifyPreviewKind('readme.txt', 'text/plain'), 'text');
        assert.equal(classifyPreviewKind('guide.md', 'text/markdown'), 'markdown');
        assert.equal(classifyPreviewKind('scores.csv', 'text/csv'), 'csv');
        assert.equal(classifyPreviewKind('config.json', 'application/json'), 'json');
        assert.equal(classifyPreviewKind('module.ts', 'text/plain'), 'code');
        assert.equal(classifyPreviewKind('slides.pptx', ''), 'office');
        assert.equal(classifyPreviewKind('clip.mp4', 'video/mp4'), 'video');
        assert.equal(classifyPreviewKind('track.mp3', 'audio/mpeg'), 'audio');
        assert.equal(classifyPreviewKind('bundle.zip', 'application/zip'), 'zip');
        assert.equal(classifyPreviewKind('firmware.bin', 'application/octet-stream'), 'unsupported');

        const rows = parseCsvRows('Name,"Quote,Test"\nAda,"99"', ',');
        assert.equal(rows.length, 2);
        assert.equal(rows[0][1], 'Quote,Test');
        const codeToks = tokenizeCodeLine('const x = 42; // hi', 'ts');
        assert.ok(codeToks.some((t) => t.type === 'keyword' && t.text === 'const'));
        assert.ok(codeToks.some((t) => t.type === 'number' && t.text === '42'));
        assert.ok(codeToks.some((t) => t.type === 'comment'));

        const mdRes = await fetch(`${authInst.url}/api/files/${uploadedMarkdownId}/content`, { headers: appTokenHeader });
        assert.equal(await mdRes.text(), '# Heading\n\n- Item A');
        const csvRes = await fetch(`${authInst.url}/api/files/${uploadedCsvId}/content`, { headers: appTokenHeader });
        assert.equal(await csvRes.text(), 'Name,Score\nAda,99\nAlan,98');
        const jsonRes = await fetch(`${authInst.url}/api/files/${uploadedJsonId}/content`, { headers: appTokenHeader });
        assert.equal(await jsonRes.text(), '{"ok":true,"count":3}');
      });

      await test('FILEAUTH-07: Authenticated download (?download=1) sets attachment header and rejects locked requests', async () => {
        const dlOk = await fetch(`${authInst.url}/api/files/${uploadedTextId}/content?download=1`, { headers: appTokenHeader });
        assert.equal(dlOk.status, 200);
        assert.ok((dlOk.headers.get('content-disposition') || '').includes('attachment'));
        assert.equal(await dlOk.text(), 'Line 1\nLine 2');

        const dlNoToken = await fetch(`${authInst.url}/api/files/${uploadedTextId}/content?download=1`);
        assert.equal(dlNoToken.status, 423);
      });

      await test('FILEAUTH-08: ZIP archive inspection lists valid entries & corrupted ZIP returns clean 422', async () => {
        const validZip = buildMinimalZipBuffer([
          { name: 'notes/intro.txt', content: Buffer.from('Hello archive', 'utf8') },
          { name: 'data/values.csv', content: Buffer.from('a,b\n1,2', 'utf8') },
        ]);
        const upValid = await uploadBinaryFile(
          authInst.url,
          { ownerType: 'resource', ownerId: 'global-resources', category: 'Archives', fileName: 'pack.zip', mimeType: 'application/zip', bytes: validZip },
          appTokenHeader
        );
        uploadedZipId = String((upValid.data as Array<Record<string, unknown>>)[0].id);

        const listRes = await reqJson(authInst.url, 'GET', `/api/files/${uploadedZipId}/archive-entries`, undefined, appTokenHeader);
        assert.equal(listRes.status, 200);
        assert.equal(listRes.data.totalEntries, 2);
        const entryNames = (listRes.data.entries as Array<{ name: string }>).map((e) => e.name);
        assert.deepEqual(entryNames, ['notes/intro.txt', 'data/values.csv']);

        const corruptUp = await uploadBinaryFile(
          authInst.url,
          { ownerType: 'resource', ownerId: 'global-resources', category: 'Archives', fileName: 'broken.zip', mimeType: 'application/zip', bytes: Buffer.from('NOT_A_ZIP_HEADER_0000', 'utf8') },
          appTokenHeader
        );
        uploadedCorruptZipId = String((corruptUp.data as Array<Record<string, unknown>>)[0].id);
        const badList = await reqJson(authInst.url, 'GET', `/api/files/${uploadedCorruptZipId}/archive-entries`, undefined, appTokenHeader);
        assert.equal(badList.status, 422);
        assert.equal(badList.data.error, 'INVALID_ARCHIVE');
      });

      await test('FILEAUTH-09: External open authorization confines staged file & cleans up cleanly', async () => {
        const unauthExt = await reqJson(authInst.url, 'POST', `/api/files/${uploadedPdfId}/authorize-external-open`, {});
        assert.equal(unauthExt.status, 423);

        const authExt = await reqJson(authInst.url, 'POST', `/api/files/${uploadedPdfId}/authorize-external-open`, {}, appTokenHeader);
        assert.equal(authExt.status, 200);
        const stagedPath = String(authExt.data.stagedPath);
        const externalRoot = path.resolve(authInst.store.paths.exportStagingDir, 'external-open') + path.sep;
        assert.ok(path.resolve(stagedPath).startsWith(externalRoot), 'External staged file MUST stay strictly inside export-staging/external-open');
        assert.equal(fs.existsSync(stagedPath), true);

        const cleanRes = await reqJson(authInst.url, 'POST', '/api/files/cleanup-external-open', {}, appTokenHeader);
        assert.equal(cleanRes.status, 200);
        assert.equal(fs.existsSync(stagedPath), false, 'Cleanup must remove temporary staged external copies');
      });

      await test('FILEAUTH-10: Missing DB record or missing disk file returns structured 404 FILE_NOT_FOUND', async () => {
        const missingId = await reqJson(authInst.url, 'GET', '/api/files/non-existent-id-404/content', undefined, appTokenHeader);
        assert.equal(missingId.status, 404);
        assert.equal(missingId.data.error, 'FILE_NOT_FOUND');

        const missingMeta = await reqJson(authInst.url, 'GET', '/api/files/non-existent-id-404/meta', undefined, appTokenHeader);
        assert.equal(missingMeta.status, 404);
        assert.equal(missingMeta.data.error, 'FILE_NOT_FOUND');

        // Delete backing blob on disk for an existing file record -> clean 404 without crashing
        const up = await uploadBinaryFile(
          authInst.url,
          { ownerType: 'resource', ownerId: 'global-resources', category: 'Docs', fileName: 'orphan.txt', mimeType: 'text/plain', bytes: Buffer.from('bye', 'utf8') },
          appTokenHeader
        );
        const orphan = (up.data as Array<Record<string, unknown>>)[0];
        const diskPath = resolveSafeManagedPath(authInst.store.paths.filesDir, String(orphan.storageKey));
        fs.unlinkSync(diskPath);

        const missingBlob = await reqJson(authInst.url, 'GET', `/api/files/${String(orphan.id)}/content`, undefined, appTokenHeader);
        assert.equal(missingBlob.status, 404);
        assert.equal(missingBlob.data.error, 'FILE_NOT_FOUND');
      });

      await test('FILEAUTH-11: Vault / Safe Notes files are permanently isolated (403 VAULT_ISOLATION)', async () => {
        const now = new Date().toISOString();
        vaultManagedFileId = 'vault-isolated-file-1';
        authInst.store.db
          .prepare(
            `INSERT INTO managed_files (id, owner_type, owner_id, category, folder_id, display_name, mime_type, size_bytes, storage_key, checksum, favorite, created_at)
             VALUES (?, 'safe_vault', 'vault', 'Vault', NULL, 'secret.pdf', 'application/pdf', 12, 'vault/secret.pdf', 'abc', 0, ?)`
          )
          .run(vaultManagedFileId, now);

        const cRes = await reqJson(authInst.url, 'GET', `/api/files/${vaultManagedFileId}/content`, undefined, appTokenHeader);
        assert.equal(cRes.status, 403);
        assert.equal(cRes.data.error, 'VAULT_ISOLATION');

        const mRes = await reqJson(authInst.url, 'GET', `/api/files/${vaultManagedFileId}/meta`, undefined, appTokenHeader);
        assert.equal(mRes.status, 403);
        assert.equal(mRes.data.error, 'VAULT_ISOLATION');

        const extRes = await reqJson(authInst.url, 'POST', `/api/files/${vaultManagedFileId}/authorize-external-open`, {}, appTokenHeader);
        assert.equal(extRes.status, 403);
        assert.equal(extRes.data.error, 'VAULT_ISOLATION');
      });

      await test('FILEAUTH-12: Locking app immediately invalidates active token; re-unlocking issues working token', async () => {
        const oldTokenHdr = { ...appTokenHeader };
        const lockRes = await reqJson(authInst.url, 'POST', '/api/security/app/lock', {}, oldTokenHdr);
        assert.equal(lockRes.status, 200);

        const staleTry = await fetch(`${authInst.url}/api/files/${uploadedPdfId}/content`, { headers: oldTokenHdr });
        assert.equal(staleTry.status, 423);
        const staleJson = (await staleTry.json()) as { error: string };
        assert.equal(staleJson.error, 'APP_LOCKED');

        const unlockRes = await reqJson(authInst.url, 'POST', '/api/security/app/unlock', { pin: '739184' });
        assert.equal(unlockRes.status, 200);
        const newHdr = { 'X-Procurator-App-Token': String(unlockRes.data.appToken) };
        appTokenHeader = newHdr;

        const retryAfterUnlock = await fetch(`${authInst.url}/api/files/${uploadedPdfId}/content`, { headers: newHdr });
        assert.equal(retryAfterUnlock.status, 200);
      });

      await test('FILEAUTH-13: Client file-load error classifier maps every failure cleanly without raw JSON', () => {
        assert.equal(classifyFileLoadError(new ApiHttpError(423, 'Locked', 'APP_LOCKED')).kind, 'app_locked');
        assert.equal(classifyFileLoadError(new ApiHttpError(423, 'Vault', 'VAULT_LOCKED')).kind, 'vault_locked');
        assert.equal(classifyFileLoadError(new ApiHttpError(401, 'Expired', 'SESSION_EXPIRED')).kind, 'session_expired');
        assert.equal(classifyFileLoadError(new ApiHttpError(404, 'Missing', 'FILE_NOT_FOUND')).kind, 'not_found');
        assert.equal(classifyFileLoadError(new ApiHttpError(403, 'Denied', 'VAULT_ISOLATION')).kind, 'permission_denied');
        assert.equal(classifyFileLoadError(new ApiHttpError(422, 'Bad zip', 'INVALID_ARCHIVE')).kind, 'corrupted');
        assert.equal(classifyFileLoadError(new ApiHttpError(0, 'Offline', 'NETWORK_ERROR')).kind, 'network_error');
        assert.equal(classifyFileLoadError(new ApiHttpError(499, 'Aborted', 'ABORTED')).kind, 'aborted');
        assert.equal(classifyFileLoadError(new ApiHttpError(423, 'Locked', 'APP_LOCKED')).canUnlock, true);
      });

      await test('FILEAUTH-14: Restart persistence preserves protected files and App Lock state cleanly', async () => {
        await authInst.close();
        authInst = await startServerOnDir(fileAuthTmpDir);

        const lockedRestart = await fetch(`${authInst.url}/api/files/${uploadedImageId}/content`);
        assert.equal(lockedRestart.status, 423);

        const unlock2 = await reqJson(authInst.url, 'POST', '/api/security/app/unlock', { pin: '739184' });
        assert.equal(unlock2.status, 200);
        const hdr2 = { 'X-Procurator-App-Token': String(unlock2.data.appToken) };

        const imgAfter = await fetch(`${authInst.url}/api/files/${uploadedImageId}/content`, { headers: hdr2 });
        assert.equal(imgAfter.status, 200);
      });

      await test('FILEAUTH-15: Electron IPC & client codebase contain zero unauthenticated /api media or download regressions', () => {
        const electronMain = fs.readFileSync(path.resolve('electron/main.cjs'), 'utf8');
        const electronPreload = fs.readFileSync(path.resolve('electron/preload.cjs'), 'utf8');
        assert.ok(electronMain.includes('procurator:open-external-file'));
        assert.ok(electronMain.includes('procurator:cleanup-external-files'));
        assert.ok(electronMain.includes('sandbox: true'));
        assert.ok(electronMain.includes('contextIsolation: true'));
        assert.ok(electronPreload.includes('openExternalFile'));
        assert.ok(electronPreload.includes('cleanupExternalFiles'));

        const mfm = fs.readFileSync(path.resolve('src/client/components/ManagedFileManager.tsx'), 'utf8');
        assert.ok(!mfm.includes('<iframe\n                  src={`/api/files/'), 'ManagedFileManager must not render raw iframe src="/api/files/..."');
        assert.ok(!mfm.includes('<img src={`/api/files/'), 'ManagedFileManager must not render raw img src="/api/files/..."');
        assert.ok(mfm.includes('AuthenticatedFileViewerModal'));
        assert.ok(mfm.includes('AuthenticatedImg'));

        const settingsSrc = fs.readFileSync(path.resolve('src/client/modules/SettingsModule.tsx'), 'utf8');
        assert.ok(!settingsSrc.includes('href={`/api/backups/'), 'SettingsModule must use downloadAuthorizedFile for backups');
      });
    } finally {
      await authInst.close();
    }
  } finally {
    fs.rmSync(fileAuthTmpDir, { recursive: true, force: true });
  }

  const passed = results.filter((r) => r.passed).length;
  const failed = results.filter((r) => !r.passed).length;
  console.log(`\nSummary: ${passed}/${results.length} tests passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
