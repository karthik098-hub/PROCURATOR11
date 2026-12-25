import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { ProcuratorDatabase } from '../src/server/db';
import { createApiRouter } from '../src/server/routes';
import {
  ACCENT_PRESETS,
  BASE_THEME_PRESETS,
  createDefaultAppearanceConfig,
  normalizeStrictSixDigitHex,
  resolveAppearance,
  resolveCanonicalActiveThemeId,
  validateAppearancePatch,
} from '../src/shared/adaptiveColorEngine';
import { getContrastRatio, hexToRgb } from '../src/shared/colors';
import { ALLOWED_THEME_TOKEN_KEYS, tokensToCssVars } from '../src/shared/themes';
import type { AppearanceConfig, AppPreferences } from '../src/shared/types';
import { getChartPalette } from '../src/client/utils/chartExport';

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL  ${name}`);
    console.error(err);
  }
}

async function startTestServer(dataDir: string) {
  const db = new ProcuratorDatabase(dataDir);
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/api', createApiRouter(db));
  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;
  return {
    db,
    server,
    baseUrl,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
    },
  };
}

async function jsonReq<T = Record<string, unknown>>(
  baseUrl: string,
  method: string,
  urlPath: string,
  body?: unknown
): Promise<{ status: number; data: T }> {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, data: data as T };
}

function makeCustomConfig(hex: string, mode: 'dark' | 'light' = 'dark'): AppearanceConfig {
  const norm = normalizeStrictSixDigitHex(hex);
  assert.ok(norm, `Expected valid 6-digit hex, got ${hex}`);
  return {
    ...createDefaultAppearanceConfig(),
    appearanceMode: mode,
    basePresetId: 'custom',
    baseSeed: norm,
    lastCustomBaseSeed: norm,
    accentPresetId: 'custom',
    accentSeed: norm,
    lastCustomAccentSeed: norm,
    customizationScope: 'adaptive-full',
  };
}

function assertOpaqueSixDigitHex(value: string, label: string) {
  assert.match(value, /^#[0-9A-F]{6}$/i, `${label} must be an opaque 6-digit HEX, got ${value}`);
}

function assertNeutralRgb(hex: string, label: string) {
  const rgb = hexToRgb(hex);
  assert.ok(rgb, `${label} must be valid hex: ${hex}`);
  assert.ok(
    Math.abs(rgb.r - rgb.g) <= 2 && Math.abs(rgb.g - rgb.b) <= 2,
    `${label} (${hex} -> rgb(${rgb.r},${rgb.g},${rgb.b})) must stay strictly neutral`
  );
}

async function run() {
  console.log('\nProcurator Custom Theme Regression Suite\n');

  await test('1. Exact 1-unit RGB preservation (#12B7A6 -> #13B7A6) in dark and light modes', () => {
    for (const mode of ['dark', 'light'] as const) {
      const resA = resolveAppearance(makeCustomConfig('#12B7A6', mode));
      const resB = resolveAppearance(makeCustomConfig('#13B7A6', mode));

      assert.equal(resA.resolvedTokens.accent, '#12B7A6');
      assert.equal(resB.resolvedTokens.accent, '#13B7A6');

      const rgbA = hexToRgb(resA.resolvedTokens.accent)!;
      const rgbB = hexToRgb(resB.resolvedTokens.accent)!;
      assert.deepEqual({ r: rgbA.r, g: rgbA.g, b: rgbA.b }, { r: 18, g: 183, b: 166 });
      assert.deepEqual({ r: rgbB.r, g: rgbB.g, b: rgbB.b }, { r: 19, g: 183, b: 166 });

      const cssA = tokensToCssVars(resA.resolvedTokens);
      const cssB = tokensToCssVars(resB.resolvedTokens);
      assert.equal(cssA['--pr-accent'], '#12B7A6');
      assert.equal(cssB['--pr-accent'], '#13B7A6');

      // Primary button foreground contrast must be >= 4.5:1 without mutating accent fill
      assert.ok(
        getContrastRatio(resA.resolvedTokens.accent, resA.resolvedTokens.accentForeground) >= 4.5,
        `#12B7A6 (${mode}) foreground contrast must be >= 4.5:1`
      );
      assert.ok(
        getContrastRatio(resB.resolvedTokens.accent, resB.resolvedTokens.accentForeground) >= 4.5,
        `#13B7A6 (${mode}) foreground contrast must be >= 4.5:1`
      );
    }
  });

  await test('2. Custom selection remains Custom even when HEX matches a built-in preset', () => {
    for (const preset of BASE_THEME_PRESETS) {
      const cfg = makeCustomConfig(preset.recommendedAccentHex, preset.mode);
      assert.equal(cfg.basePresetId, 'custom');
      assert.equal(cfg.accentPresetId, 'custom');
      assert.equal(resolveCanonicalActiveThemeId(cfg), 'custom');

      const matchingBaseCfg: AppearanceConfig = {
        ...createDefaultAppearanceConfig(),
        appearanceMode: preset.mode,
        basePresetId: 'custom',
        baseSeed: preset.baseSeed,
        lastCustomBaseSeed: preset.baseSeed,
        accentPresetId: 'custom',
        accentSeed: preset.recommendedAccentHex,
        lastCustomAccentSeed: preset.recommendedAccentHex,
      };
      assert.equal(resolveCanonicalActiveThemeId(matchingBaseCfg), 'custom');
    }
    for (const acc of ACCENT_PRESETS) {
      const cfg: AppearanceConfig = {
        ...createDefaultAppearanceConfig(),
        basePresetId: 'preset-obsidian',
        accentPresetId: 'custom',
        accentSeed: acc.hex,
        lastCustomAccentSeed: acc.hex,
      };
      assert.equal(resolveCanonicalActiveThemeId(cfg), 'custom');
    }
  });

  await test('3. Distinct custom colours (#FF6B35 vs #845EF7) shift coordinated surfaces, borders, nav, focus & charts', () => {
    for (const mode of ['dark', 'light'] as const) {
      const orange = resolveAppearance(makeCustomConfig('#FF6B35', mode));
      const violet = resolveAppearance(makeCustomConfig('#845EF7', mode));

      assert.equal(orange.resolvedMode, mode);
      assert.equal(violet.resolvedMode, mode);
      assert.equal(orange.resolvedTokens.accent, '#FF6B35');
      assert.equal(violet.resolvedTokens.accent, '#845EF7');

      const coordinatedKeys = [
        'appBg',
        'sidebarBg',
        'panelBg',
        'border',
        'navTabActiveBg',
        'accentHover',
        'accentActive',
        'accentSubtleBg',
        'accentSelectedBg',
        'accentBorder',
        'focusRing',
        'progressFill',
        'chartSeries1',
      ] as const;

      for (const key of coordinatedKeys) {
        assert.notEqual(
          orange.resolvedTokens[key],
          violet.resolvedTokens[key],
          `Token ${key} (${mode}) must shift between #FF6B35 and #845EF7`
        );
      }

      // Surface depth hierarchy preserved
      assert.notEqual(orange.resolvedTokens.appBg, orange.resolvedTokens.panelBg);
      assert.notEqual(orange.resolvedTokens.panelBg, orange.resolvedTokens.panelElevatedBg);

      // Synchronous chart palette reflects the new theme immediately
      const chartOrange = getChartPalette(orange.resolvedTokens);
      const chartViolet = getChartPalette(violet.resolvedTokens);
      assert.equal(chartOrange.accent, orange.resolvedTokens.chartSeries1);
      assert.equal(chartViolet.accent, violet.resolvedTokens.chartSeries1);
      assert.notEqual(chartOrange.accent, chartViolet.accent);
      assert.notEqual(chartOrange.panelBg, chartViolet.panelBg);
    }
  });

  await test('4. Extreme neutrals (#FFFFFF, #000000, #808080) stay neutral, readable, visible, and opaque', () => {
    for (const hex of ['#FFFFFF', '#000000', '#808080']) {
      for (const mode of ['dark', 'light'] as const) {
        const res = resolveAppearance(makeCustomConfig(hex, mode));
        const t = res.resolvedTokens;

        assert.equal(t.accent, hex, `Exact accent must stay ${hex} in ${mode} mode`);
        assertNeutralRgb(t.appBg, `${hex} ${mode} appBg`);
        assertNeutralRgb(t.sidebarBg, `${hex} ${mode} sidebarBg`);
        assertNeutralRgb(t.panelBg, `${hex} ${mode} panelBg`);
        assertNeutralRgb(t.panelElevatedBg, `${hex} ${mode} panelElevatedBg`);
        assertNeutralRgb(t.border, `${hex} ${mode} border`);

        // Contrast guarantees
        assert.ok(
          getContrastRatio(t.accent, t.accentForeground) >= 4.5,
          `${hex} ${mode} accentForeground contrast`
        );
        assert.ok(
          getContrastRatio(t.panelBg, t.link) >= 4.5,
          `${hex} ${mode} link contrast against panelBg`
        );
        assert.ok(
          getContrastRatio(t.panelBg, t.textPrimary) >= 7.0,
          `${hex} ${mode} textPrimary contrast`
        );
        assert.ok(
          getContrastRatio(t.panelBg, t.focusRing) >= 3.1,
          `${hex} ${mode} focusRing visibility`
        );
        assert.ok(
          getContrastRatio(t.panelBg, t.progressFill) >= 3.1,
          `${hex} ${mode} progressFill visibility`
        );
        assert.ok(
          getContrastRatio(t.panelBg, t.chartSeries1) >= 3.1,
          `${hex} ${mode} chartSeries1 visibility`
        );

        // Opaque menus, dropdowns, dialogs, panels
        assertOpaqueSixDigitHex(t.modalBg, `${hex} ${mode} modalBg`);
        assertOpaqueSixDigitHex(t.dropdownBg, `${hex} ${mode} dropdownBg`);
        assertOpaqueSixDigitHex(t.panelBg, `${hex} ${mode} panelBg`);
        assertOpaqueSixDigitHex(t.panelElevatedBg, `${hex} ${mode} panelElevatedBg`);

        // Semantic success / warning / error preserved as distinct meaningful colours
        assert.notEqual(t.success, t.warning);
        assert.notEqual(t.warning, t.error);
        assert.notEqual(t.success, t.error);
        assert.ok(getContrastRatio(t.panelBg, t.success) >= 3.0);
        assert.ok(getContrastRatio(t.panelBg, t.warning) >= 3.0);
        assert.ok(getContrastRatio(t.panelBg, t.error) >= 3.0);
      }
    }
  });

  await test('5. Strict 6-digit HEX validation rejects malformed inputs without overwriting saved colour', () => {
    assert.equal(normalizeStrictSixDigitHex('#12b7a6'), '#12B7A6');
    assert.equal(normalizeStrictSixDigitHex('13b7a6'), '#13B7A6');
    assert.equal(normalizeStrictSixDigitHex('#123'), null);
    assert.equal(normalizeStrictSixDigitHex('#12B7A'), null);
    assert.equal(normalizeStrictSixDigitHex('#12B7A6FF'), null);
    assert.equal(normalizeStrictSixDigitHex('#GGGGGG'), null);
    assert.equal(normalizeStrictSixDigitHex('rgb(18,183,166)'), null);

    const bad = validateAppearancePatch(
      { ...makeCustomConfig('#12B7A6'), accentSeed: '#123' },
      ALLOWED_THEME_TOKEN_KEYS
    );
    assert.equal(bad.valid, false);
  });

  await test('6. Full server persistence, invalid-save rejection, restart restoration, 6-preset roundtrip & legacy workspace migration', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-custom-theme-'));
    try {
      // Launch 1: save #12B7A6, then update to #13B7A6, then verify invalid write is rejected without overwriting #13B7A6
      const s1 = await startTestServer(tmpDir);
      try {
        const saveA = await jsonReq<AppPreferences>(s1.baseUrl, 'PUT', '/api/preferences', {
          activeThemeId: 'custom',
          activeAppearance: makeCustomConfig('#12B7A6', 'dark'),
        });
        assert.equal(saveA.status, 200);
        assert.equal(saveA.data.activeThemeId, 'custom');
        assert.equal(saveA.data.activeAppearance?.accentSeed, '#12B7A6');
        assert.equal(saveA.data.activeAppearance?.lastCustomAccentSeed, '#12B7A6');

        const saveB = await jsonReq<AppPreferences>(s1.baseUrl, 'PUT', '/api/preferences', {
          activeThemeId: 'custom',
          activeAppearance: makeCustomConfig('#13B7A6', 'dark'),
        });
        assert.equal(saveB.status, 200);
        assert.equal(saveB.data.activeThemeId, 'custom');
        assert.equal(saveB.data.activeAppearance?.accentSeed, '#13B7A6');

        // Invalid HEX rejected with 400 and does NOT overwrite #13B7A6
        const badSave = await jsonReq(s1.baseUrl, 'PUT', '/api/preferences', {
          activeAppearance: {
            ...makeCustomConfig('#13B7A6', 'dark'),
            accentSeed: '#ZZZZZZ',
          },
        });
        assert.equal(badSave.status, 400);

        // Verify lock-screen appearance endpoint serves exact #13B7A6
        const lockApp = await jsonReq<{ activeThemeId: string; tokens: Record<string, string> }>(
          s1.baseUrl,
          'GET',
          '/api/security/lock-appearance'
        );
        assert.equal(lockApp.status, 200);
        assert.equal(lockApp.data.activeThemeId, 'custom');
        assert.equal(lockApp.data.tokens.accent, '#13B7A6');
      } finally {
        await s1.close();
      }

      // Launch 2 (fresh DB + server instance): verify #13B7A6 & Custom restored across restart
      const s2 = await startTestServer(tmpDir);
      try {
        const boot = await jsonReq<{ preferences: AppPreferences }>(s2.baseUrl, 'GET', '/api/bootstrap');
        assert.equal(boot.status, 200);
        assert.equal(boot.data.preferences.activeThemeId, 'custom');
        assert.equal(boot.data.preferences.activeAppearance?.basePresetId, 'custom');
        assert.equal(boot.data.preferences.activeAppearance?.accentPresetId, 'custom');
        assert.equal(boot.data.preferences.activeAppearance?.accentSeed, '#13B7A6');
        assert.equal(boot.data.preferences.activeAppearance?.lastCustomBaseSeed, '#13B7A6');
        assert.equal(boot.data.preferences.activeAppearance?.lastCustomAccentSeed, '#13B7A6');

        // Cycle through all 6 built-in presets, confirming each preset preserves its exact design
        // AND retains lastCustomBaseSeed / lastCustomAccentSeed
        let lastSaved = boot.data.preferences.activeAppearance!;
        for (const preset of BASE_THEME_PRESETS) {
          const presetConfig: AppearanceConfig = {
            ...lastSaved,
            appearanceMode: preset.mode,
            basePresetId: preset.id,
            baseSeed: preset.baseSeed,
            accentPresetId: preset.recommendedAccentId,
            accentSeed: preset.recommendedAccentHex,
            lastCustomBaseSeed: '#13B7A6',
            lastCustomAccentSeed: '#13B7A6',
          };
          const res = await jsonReq<AppPreferences>(s2.baseUrl, 'PUT', '/api/preferences', {
            activeThemeId: preset.id,
            activeAppearance: presetConfig,
          });
          assert.equal(res.status, 200);
          assert.equal(res.data.activeThemeId, preset.id);
          const resolvedPreset = resolveAppearance(res.data.activeAppearance!);
          assert.equal(resolvedPreset.resolvedTokens.appBg, preset.appBg);
          assert.equal(resolvedPreset.resolvedTokens.panelBg, preset.panelBg);
          assert.equal(resolvedPreset.resolvedTokens.headerBg, preset.headerBg);
          assert.equal(resolvedPreset.resolvedTokens.border, preset.border);
          assert.equal(resolvedPreset.resolvedTokens.accent, preset.recommendedAccentHex);
          assert.equal(res.data.activeAppearance?.lastCustomBaseSeed, '#13B7A6');
          assert.equal(res.data.activeAppearance?.lastCustomAccentSeed, '#13B7A6');
          lastSaved = res.data.activeAppearance!;
        }

        // Switch back to Custom recovering remembered #13B7A6
        const recoveredHex = lastSaved.lastCustomBaseSeed || lastSaved.lastCustomAccentSeed!;
        assert.equal(recoveredHex, '#13B7A6');
        const backToCustom = await jsonReq<AppPreferences>(s2.baseUrl, 'PUT', '/api/preferences', {
          activeThemeId: 'custom',
          activeAppearance: makeCustomConfig(recoveredHex, 'dark'),
        });
        assert.equal(backToCustom.status, 200);
        assert.equal(backToCustom.data.activeThemeId, 'custom');
        assert.equal(backToCustom.data.activeAppearance?.accentSeed, '#13B7A6');

        // Verify Custom matching Obsidian's Ice Blue (#90B5E8) still persists as activeThemeId === 'custom'
        const sameAsPreset = await jsonReq<AppPreferences>(s2.baseUrl, 'PUT', '/api/preferences', {
          activeThemeId: 'preset-obsidian', // even if a stale client tried passing a preset ID
          activeAppearance: makeCustomConfig('#90B5E8', 'dark'),
        });
        assert.equal(sameAsPreset.status, 200);
        assert.equal(sameAsPreset.data.activeThemeId, 'custom');
        assert.equal(sameAsPreset.data.activeAppearance?.accentSeed, '#90B5E8');
      } finally {
        await s2.close();
      }

      // Launch 3: Legacy preferences row without activeAppearance must restore activeThemeId without resetting to Obsidian
      const legacyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-legacy-theme-'));
      try {
        const sLegacyInit = await startTestServer(legacyDir);
        sLegacyInit.db.db
          .prepare('UPDATE preferences SET value_json = ? WHERE key = ?')
          .run(JSON.stringify({ activeThemeId: 'preset-deep-forest', profileName: 'Legacy User' }), 'app_preferences');
        await sLegacyInit.close();

        const sLegacyRestart = await startTestServer(legacyDir);
        try {
          const boot = await jsonReq<{ preferences: AppPreferences }>(
            sLegacyRestart.baseUrl,
            'GET',
            '/api/bootstrap'
          );
          assert.equal(boot.status, 200);
          assert.equal(boot.data.preferences.activeThemeId, 'preset-deep-forest');
          assert.equal(boot.data.preferences.profileName, 'Legacy User');
          assert.equal(boot.data.preferences.activeAppearance?.basePresetId, 'preset-deep-forest');
          const deepForestPreset = BASE_THEME_PRESETS.find((p) => p.id === 'preset-deep-forest')!;
          assert.equal(
            boot.data.preferences.activeAppearance?.accentPresetId,
            deepForestPreset.recommendedAccentId
          );
        } finally {
          await sLegacyRestart.close();
        }
      } finally {
        fs.rmSync(legacyDir, { recursive: true, force: true });
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  console.log(`\nSummary: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
