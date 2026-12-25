import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import express from 'express';
import { verifyBackupArchive } from '../src/server/backupService';
import { ProcuratorDatabase, initStoragePaths } from '../src/server/db';
import { neutralizeCsvFormulaCell } from '../src/server/financeService';
import { createApiRouter } from '../src/server/routes';
import {
  clearDialogStack,
  createSingleFlightRunner,
  evaluateDialogKeyEvent,
  getActiveDialogStack,
  isTopDialogLayer,
  popDialogLayer,
  pushDialogLayer,
} from '../src/client/utils/dialogKeyboard';
import {
  createDefaultAppearanceConfig,
  resolveAppearance,
} from '../src/shared/adaptiveColorEngine';
import { getContrastRatio } from '../src/shared/colors';
import { parseSearchQuery } from '../src/shared/searchQueryParser';
import type { SearchResponseV2 } from '../src/shared/types';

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
    paths: db.paths,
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
  body?: unknown,
  headers?: Record<string, string>
): Promise<{ status: number; data: T; text: string }> {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(headers || {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, data: data as T, text };
}

async function main() {
  console.log('\n=== Procurator Desktop: Themes, Keyboard Safety, Money Manager & Search Engine Suite ===\n');

  // =========================================================================
  // 1. PURE UNIT TESTS: Adaptive Color Engine, Keyboard Policy, CSV & Query Parser
  // =========================================================================
  await test('THEME-01: adaptive-full, accent-only, manual savedTokens & highContrast resolve accurately with WCAG AA', () => {
    const baseCfg = createDefaultAppearanceConfig();

    // Adaptive full ignores stale savedTokens when live seeds change
    const staleSaved = { ...resolveAppearance(baseCfg).resolvedTokens, accent: '#010101', appBg: '#010101' };
    const fullCfg = {
      ...baseCfg,
      customizationScope: 'adaptive-full' as const,
      generationMode: 'automatic' as const,
      basePresetId: 'custom' as const,
      baseSeed: '#1A1128',
      accentSeed: '#FF6B35',
      savedTokens: staleSaved,
    };
    const fullRes = resolveAppearance(fullCfg);
    assert.notEqual(fullRes.resolvedTokens.appBg, '#010101');
    assert.notEqual(fullRes.resolvedTokens.accent, '#010101');
    assert.ok(getContrastRatio(fullRes.resolvedTokens.textPrimary, fullRes.resolvedTokens.appBg) >= 4.5);
    assert.ok(getContrastRatio(fullRes.resolvedTokens.textPrimary, fullRes.resolvedTokens.panelBg) >= 4.5);

    // Accent-only keeps neutral Obsidian surface while shifting accent
    const accentOnlyCfg = {
      ...baseCfg,
      customizationScope: 'accent-only' as const,
      basePresetId: 'preset-obsidian' as const,
      baseSeed: '#551111',
      accentSeed: '#10B981',
    };
    const accentOnlyRes = resolveAppearance(accentOnlyCfg);
    assert.equal(accentOnlyRes.resolvedTokens.appBg, '#0D0F12');
    assert.notEqual(accentOnlyRes.resolvedTokens.accent, fullRes.resolvedTokens.accent);

    // Manual preserves savedTokens, and override hierarchy respects Widget > Module > Global
    const manualCfg = {
      ...baseCfg,
      customizationScope: 'manual' as const,
      generationMode: 'manual' as const,
      savedTokens: staleSaved,
      globalOverrides: { accent: '#3B82F6' },
      moduleOverrides: { planner: { accent: '#8B5CF6' } },
      widgetOverrides: { 'planner:hero': { accent: '#EC4899' } },
    };
    assert.equal(resolveAppearance(manualCfg).resolvedTokens.accent, '#3B82F6');
    assert.equal(resolveAppearance(manualCfg, { moduleId: 'planner' }).resolvedTokens.accent, '#8B5CF6');
    assert.equal(
      resolveAppearance(manualCfg, { moduleId: 'planner', widgetId: 'planner:hero' }).resolvedTokens.accent,
      '#EC4899'
    );

    // High contrast mode boosts text contrast >= 7.0
    const hcRes = resolveAppearance({ ...fullCfg, highContrast: true });
    assert.ok(getContrastRatio(hcRes.resolvedTokens.textPrimary, hcRes.resolvedTokens.appBg) >= 7.0);
  });

  await test('KBD-01: LIFO dialog stack, Enter/Escape safety policy, IME/repeat guards & single-flight lock', async () => {
    clearDialogStack();
    pushDialogLayer('parent-modal');
    pushDialogLayer('confirm-delete');
    assert.deepEqual(getActiveDialogStack(), ['parent-modal', 'confirm-delete']);
    assert.equal(isTopDialogLayer('parent-modal'), false);
    assert.equal(isTopDialogLayer('confirm-delete'), true);

    // Non-top dialog ignores all keys
    assert.equal(
      evaluateDialogKeyEvent({ key: 'Escape' }, { isTopLayer: isTopDialogLayer('parent-modal'), enterConfirms: true }),
      'ignore'
    );

    // IME composition & auto-repeat blocked
    assert.equal(
      evaluateDialogKeyEvent({ key: 'Enter', isComposing: true }, { isTopLayer: true, enterConfirms: true }),
      'ignore'
    );
    assert.equal(
      evaluateDialogKeyEvent({ key: 'Enter', repeat: true }, { isTopLayer: true, enterConfirms: true }),
      'ignore'
    );

    // Textarea / rich text ignore plain Enter, but Ctrl+Enter submits when enabled
    assert.equal(
      evaluateDialogKeyEvent(
        { key: 'Enter', targetTagName: 'TEXTAREA' },
        { isTopLayer: true, enterConfirms: true, allowCtrlEnterSubmit: true }
      ),
      'ignore'
    );
    assert.equal(
      evaluateDialogKeyEvent(
        { key: 'Enter', ctrlKey: true, targetTagName: 'TEXTAREA' },
        { isTopLayer: true, enterConfirms: true, allowCtrlEnterSubmit: true }
      ),
      'confirm'
    );
    assert.equal(
      evaluateDialogKeyEvent(
        { key: 'Enter', targetIsContentEditable: true },
        { isTopLayer: true, enterConfirms: true }
      ),
      'ignore'
    );
    assert.equal(
      evaluateDialogKeyEvent(
        { key: 'Enter', targetInNoEnterSubmit: true },
        { isTopLayer: true, enterConfirms: true }
      ),
      'ignore'
    );

    // Focused native button (e.g. Cancel on destructive dialog) delegates to native click
    assert.equal(
      evaluateDialogKeyEvent(
        { key: 'Enter', targetTagName: 'BUTTON', targetIsNativeInteractive: true },
        { isTopLayer: true, enterConfirms: true }
      ),
      'native'
    );
    // Destructive dialog with enterConfirms=false never confirms on Enter from body
    assert.equal(
      evaluateDialogKeyEvent({ key: 'Enter' }, { isTopLayer: true, enterConfirms: false }),
      'ignore'
    );
    assert.equal(
      evaluateDialogKeyEvent({ key: 'Escape' }, { isTopLayer: true, enterConfirms: false }),
      'escape'
    );

    popDialogLayer('confirm-delete');
    assert.equal(isTopDialogLayer('parent-modal'), true);
    clearDialogStack();

    // Single-flight blocks concurrent double-Enter execution
    const runner = createSingleFlightRunner();
    let count = 0;
    const [r1, r2] = await Promise.all([
      runner.run(async () => {
        await new Promise((r) => setTimeout(r, 25));
        count += 1;
        return 'ok';
      }),
      runner.run(async () => {
        count += 1;
        return 'dup';
      }),
    ]);
    assert.equal(r1.executed, true);
    assert.equal(r2.executed, false);
    assert.equal(count, 1);
  });

  await test('SEARCH-01: Query parser parses phrases, exclusions, comparators, sizes, dates & emits warnings cleanly', () => {
    const parsed = parseSearchQuery(
      'type:task priority:high due:overdue amount:>500 size:>=2MB "gate syllabus" -draft'
    );
    assert.deepEqual(parsed.operators.type, ['task']);
    assert.deepEqual(parsed.operators.priority, ['high']);
    assert.equal(parsed.dueFilters[0]?.keyword, 'overdue');
    assert.equal(parsed.amountFilters[0]?.min, 50000);
    assert.equal(parsed.amountFilters[0]?.minExclusive, true);
    assert.equal(parsed.sizeFilters[0]?.min, 2 * 1024 * 1024);
    assert.deepEqual(parsed.phrases, ['gate syllabus']);
    assert.deepEqual(parsed.excludedTerms, ['draft']);
    assert.equal(parsed.warnings.length, 0);

    const broken = parseSearchQuery('"unclosed phrase amount:xyz badop:1');
    assert.ok(broken.warnings.length >= 2);
  });

  // =========================================================================
  // 2. FULL SERVER + API + RESTART + MIGRATION TESTS
  // =========================================================================
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-tkms-'));
  let ctx = await startTestServer(tmpDir);

  try {
    // --- THEMES & LOCK SCREEN APPEARANCE ---
    await test('THEME-02: Invalid HEX appearance rejected with 400; valid theme CRUD, import/export & lock screen sync persist', async () => {
      const baseCfg = createDefaultAppearanceConfig();
      const badPref = await jsonReq(ctx.baseUrl, 'PUT', '/api/preferences', {
        activeAppearance: { ...baseCfg, accentSeed: 'not-a-hex' },
      });
      assert.equal(badPref.status, 400);
      assert.equal(badPref.data.error, 'INVALID_APPEARANCE');

      const goodCfg = {
        ...baseCfg,
        customizationScope: 'adaptive-full' as const,
        basePresetId: 'custom' as const,
        baseSeed: '#102030',
        accentSeed: '#22C55E',
      };
      const resolved = resolveAppearance(goodCfg);
      const okPref = await jsonReq(ctx.baseUrl, 'PUT', '/api/preferences', {
        activeAppearance: goodCfg,
        activeThemeId: 'theme-custom-emerald',
        confirmEnterForReversibleDelete: false,
      });
      assert.equal(okPref.status, 200);

      // Custom theme create -> update -> import -> reject bad import -> protect builtin
      const createdTheme = await jsonReq<{ id: string; name: string }>(ctx.baseUrl, 'POST', '/api/themes', {
        name: 'Emerald Studio',
        description: 'Custom test theme',
        mode: 'dark',
        config: goodCfg,
        tokens: resolved.resolvedTokens,
      });
      assert.equal(createdTheme.status, 201);

      const updatedTheme = await jsonReq<{ id: string; name: string }>(
        ctx.baseUrl,
        'PUT',
        `/api/themes/${createdTheme.data.id}`,
        { name: 'Emerald Studio v2', tokens: { accent: '#10B981' } }
      );
      assert.equal(updatedTheme.status, 200);
      assert.equal(updatedTheme.data.name, 'Emerald Studio v2');

      const badImport = await jsonReq(ctx.baseUrl, 'POST', '/api/themes/import', {
        name: 'Broken',
        tokens: { appBg: 'javascript:alert(1)' },
      });
      assert.equal(badImport.status, 400);
      assert.equal(badImport.data.error, 'INVALID_THEME_IMPORT');

      const okImport = await jsonReq<{ id: string; name: string }>(ctx.baseUrl, 'POST', '/api/themes/import', {
        name: 'Imported Porcelain',
        mode: 'light',
        tokens: { appBg: '#F4F6FA', panelBg: '#FFFFFF', textPrimary: '#1E293B' },
      });
      assert.equal(okImport.status, 201);

      // Lock screen appearance stays readable and tracks active appearance
      const lockApp = await jsonReq<{ tokens: { appBg: string } }>(
        ctx.baseUrl,
        'GET',
        '/api/security/lock-appearance'
      );
      assert.equal(lockApp.status, 200);
      assert.ok(lockApp.data.tokens.appBg);

      // Built-in theme immutability
      const themesRes = await jsonReq<Array<{ id: string; isBuiltin: boolean }>>(ctx.baseUrl, 'GET', '/api/themes');
      const builtin = themesRes.data.find((t) => t.isBuiltin);
      assert.ok(builtin);
      const editBuiltin = await jsonReq(ctx.baseUrl, 'PUT', `/api/themes/${builtin.id}`, { name: 'Hacked' });
      assert.equal(editBuiltin.status, 400);
      assert.equal(editBuiltin.data.error, 'IMMUTABLE_PRESET');
    });

    // --- MONEY MANAGER UPGRADE ---
    let mainAcctId = '';
    let secAcctId = '';
    let parentFoodId = '';
    let subGroceriesId = '';
    let subCafeId = '';
    let parentTransportId = '';
    let subFuelId = '';
    let multiTxId = '';

    await test('MONEY-01: Two-level categories, subcategory validation mismatch 400, rename propagation & merge', async () => {
      const a1 = await jsonReq<{ id: string }>(ctx.baseUrl, 'POST', '/api/money/accounts', {
        name: 'Primary Bank',
        accountType: 'bank',
        openingBalancePaise: 5000000, // INR 50,000.00
      });
      assert.equal(a1.status, 201);
      mainAcctId = a1.data.id;

      const a2 = await jsonReq<{ id: string }>(ctx.baseUrl, 'POST', '/api/money/accounts', {
        name: 'Cash Wallet',
        accountType: 'cash',
        openingBalancePaise: 100000, // INR 1,000.00
      });
      assert.equal(a2.status, 201);
      secAcctId = a2.data.id;

      const cats = await jsonReq<Array<{ id: string; scope: string; name: string; parentId: string | null }>>(
        ctx.baseUrl,
        'GET',
        '/api/categories?scope=expense'
      );
      const food = cats.data.find((c) => c.name === 'Food' && !c.parentId);
      assert.ok(food);
      parentFoodId = food.id;

      const transport = cats.data.find((c) => c.name === 'Travel' && !c.parentId);
      assert.ok(transport);
      parentTransportId = transport.id;

      const cg = await jsonReq<{ id: string }>(ctx.baseUrl, 'POST', '/api/categories', {
        scope: 'expense',
        name: 'Organic Market',
        parentId: parentFoodId,
      });
      assert.equal(cg.status, 201);
      subGroceriesId = cg.data.id;

      const cc = await jsonReq<{ id: string }>(ctx.baseUrl, 'POST', '/api/categories', {
        scope: 'expense',
        name: 'Coffee Corner',
        parentId: parentFoodId,
      });
      assert.equal(cc.status, 201);
      subCafeId = cc.data.id;

      const cf = await jsonReq<{ id: string }>(ctx.baseUrl, 'POST', '/api/categories', {
        scope: 'expense',
        name: 'Diesel & Petrol',
        parentId: parentTransportId,
      });
      assert.equal(cf.status, 201);
      subFuelId = cf.data.id;

      // Cross-parent mismatch must be rejected
      const badTx = await jsonReq(ctx.baseUrl, 'POST', '/api/money/transactions', {
        txType: 'expense',
        amountPaise: 25000,
        date: '2026-03-15',
        accountId: mainAcctId,
        categoryId: parentFoodId,
        subcategoryId: subFuelId,
        title: 'Invalid pair',
      });
      assert.equal(badTx.status, 400);

      // Valid subcategory expense
      const txCafe = await jsonReq<{ id: string }>(ctx.baseUrl, 'POST', '/api/money/transactions', {
        txType: 'expense',
        amountPaise: 45000,
        date: '2026-03-15',
        accountId: mainAcctId,
        categoryId: parentFoodId,
        subcategoryId: subCafeId,
        title: 'Espresso Beans',
      });
      assert.equal(txCafe.status, 201);

      // Merge Coffee Corner -> Organic Market and confirm reassignment + soft deletion
      const mergePreview = await jsonReq<{ affectedTransactions: number; compatible: boolean }>(
        ctx.baseUrl,
        'GET',
        `/api/categories/${subCafeId}/merge-preview?targetId=${subGroceriesId}`
      );
      assert.equal(mergePreview.status, 200);
      assert.equal(mergePreview.data.affectedTransactions, 1);
      assert.equal(mergePreview.data.compatible, true);

      const merged = await jsonReq(ctx.baseUrl, 'POST', `/api/categories/${subCafeId}/merge`, {
        targetId: subGroceriesId,
      });
      assert.equal(merged.status, 200);

      // Rename Organic Market -> Pantry Supplies and verify transaction string propagated
      const renamed = await jsonReq(ctx.baseUrl, 'PUT', `/api/categories/${subGroceriesId}`, {
        name: 'Pantry Supplies',
      });
      assert.equal(renamed.status, 200);

      const txsAfter = await jsonReq<Array<{ id: string; subcategory: string; subcategoryId: string | null }>>(
        ctx.baseUrl,
        'GET',
        '/api/money/transactions'
      );
      const updated = txsAfter.data.find((t) => t.id === txCafe.data.id);
      assert.ok(updated);
      assert.equal(updated.subcategoryId, subGroceriesId);
      assert.equal(updated.subcategory, 'Pantry Supplies');
    });

    await test('MONEY-02: Day/Week/Month/All/Custom Range, leap-day & year-boundary, exact paise summary across pagination', async () => {
      // Seed across leap day, year boundary, week boundary, transfer, income, multiline 20k description & formula injection title
      const desc20k = [
        'Line 1: Receipt breakdown',
        '• Grocery basket — organic produce ₹620',
        'Line 3 SECRET_LEDGER_NEEDLE_LINE3',
        'Padding: ' + 'αβγ '.repeat(4800),
      ].join('\n');
      assert.ok(desc20k.length > 18000);

      const tx1 = await jsonReq<{ id: string; description: string }>(ctx.baseUrl, 'POST', '/api/money/transactions', {
        txType: 'expense',
        amountPaise: 123456, // 1234.56
        date: '2024-02-29', // leap day!
        accountId: mainAcctId,
        categoryId: parentFoodId,
        subcategoryId: subGroceriesId,
        title: '=SUM(1+1) Formula Attack Cafe',
        expenseNature: 'essential',
        tags: ['leap-day', 'tax-deductible'],
        description: desc20k,
      });
      assert.equal(tx1.status, 201);
      assert.equal(tx1.data.description.length, desc20k.length);
      assert.ok(tx1.data.description.includes('\nLine 3 SECRET_LEDGER_NEEDLE_LINE3'));
      multiTxId = tx1.data.id;

      // Year boundary transactions (Wed Dec 31 2025 -> Thu Jan 1 2026)
      await jsonReq(ctx.baseUrl, 'POST', '/api/money/transactions', {
        txType: 'expense',
        amountPaise: 30000,
        date: '2025-12-31',
        accountId: mainAcctId,
        categoryId: parentTransportId,
        subcategoryId: subFuelId,
        title: 'Year End Ride',
      });
      await jsonReq(ctx.baseUrl, 'POST', '/api/money/transactions', {
        txType: 'income',
        amountPaise: 750000,
        date: '2026-01-01',
        accountId: mainAcctId,
        category: 'Salary',
        title: 'January Stipend',
      });
      // Internal transfer must NEVER affect Income/Expense totals
      await jsonReq(ctx.baseUrl, 'POST', '/api/money/transactions', {
        txType: 'transfer',
        amountPaise: 50000,
        date: '2026-01-01',
        accountId: mainAcctId,
        toAccountId: secAcctId,
        title: 'ATM Withdrawal',
      });

      // Week grouping on 2025-12-31 crosses year cleanly under Monday-first (2025-12-29..2026-01-04)
      const weekMon = await jsonReq<{
        window: { fromDate: string | null; toDate: string | null };
        summary: {
          totalIncomePaise: number;
          totalExpensePaise: number;
          netPaise: number;
          transferVolumePaise: number;
          transactionCount: number;
        };
      }>(ctx.baseUrl, 'GET', '/api/money/transactions/grouped?groupBy=week&date=2025-12-31&weekStart=1');
      assert.equal(weekMon.status, 200);
      assert.equal(weekMon.data.window.fromDate, '2025-12-29');
      assert.equal(weekMon.data.window.toDate, '2026-01-04');
      assert.equal(weekMon.data.summary.totalIncomePaise, 750000);
      assert.equal(weekMon.data.summary.totalExpensePaise, 30000);
      assert.equal(weekMon.data.summary.transferVolumePaise, 50000);
      assert.equal(weekMon.data.summary.netPaise, 720000);

      // Sunday-first week on 2026-01-01 => 2025-12-28..2026-01-03
      const weekSun = await jsonReq<{ window: { fromDate: string; toDate: string } }>(
        ctx.baseUrl,
        'GET',
        '/api/money/transactions/grouped?groupBy=week&date=2026-01-01&weekStart=0'
      );
      assert.equal(weekSun.data.window.fromDate, '2025-12-28');
      assert.equal(weekSun.data.window.toDate, '2026-01-03');

      // Day filter for leap day
      const dayRes = await jsonReq<{ summary: { transactionCount: number; totalExpensePaise: number } }>(
        ctx.baseUrl,
        'GET',
        '/api/money/transactions/grouped?groupBy=day&date=2024-02-29'
      );
      assert.equal(dayRes.data.summary.transactionCount, 1);
      assert.equal(dayRes.data.summary.totalExpensePaise, 123456);

      // All view with pageSize=1 MUST still report exact total summary across all transactions!
      const pagedOne = await jsonReq<{
        pagination: { totalItems: number; totalPages: number };
        summary: { totalIncomePaise: number; totalExpensePaise: number; netPaise: number };
      }>(ctx.baseUrl, 'GET', '/api/money/transactions/grouped?groupBy=all&page=1&pageSize=1');
      assert.equal(pagedOne.data.pagination.totalItems, 5);
      assert.equal(pagedOne.data.pagination.totalPages, 5);
      assert.equal(pagedOne.data.summary.totalIncomePaise, 750000);
      // 45000 + 123456 + 30000 = 198456 paise
      assert.equal(pagedOne.data.summary.totalExpensePaise, 198456);
      assert.equal(pagedOne.data.summary.netPaise, 750000 - 198456);

      // CSV Export neutralizes formula injection (=, +, -, @) and preserves multiline quotes cleanly
      assert.equal(neutralizeCsvFormulaCell('=SUM(1+1)'), "'=SUM(1+1)");
      assert.equal(neutralizeCsvFormulaCell('  +CMD()'), "'  +CMD()");
      assert.equal(neutralizeCsvFormulaCell('@IMPORTXML()'), "'@IMPORTXML()");
      const csvExport = await jsonReq<string>(ctx.baseUrl, 'GET', '/api/money/export?format=csv&groupBy=all');
      assert.equal(csvExport.status, 200);
      assert.ok(csvExport.text.includes("'=SUM(1+1) Formula Attack Cafe"));

      // Bulk reclassify transaction
      const reclass = await jsonReq<{ updatedCount: number }>(
        ctx.baseUrl,
        'POST',
        '/api/money/transactions/bulk-reclassify',
        {
          ids: [multiTxId],
          categoryId: parentTransportId,
          subcategoryId: subFuelId,
        }
      );
      assert.equal(reclass.status, 200);
      assert.equal(reclass.data.updatedCount, 1);
    });

    // --- ADVANCED SEARCH ENGINE & COMMAND PALETTE BACKEND ---
    await test('SEARCH-02: FTS5 indexing, multiline tx needle, TXT/MD line deepLink, fuzzy match, history & saved presets', async () => {
      // Seed Note, Task, Managed TXT file, and Vault Note
      const note = await jsonReq<{ id: string }>(ctx.baseUrl, 'POST', '/api/notes', {
        title: 'Fourier Analysis Lecture Notes',
        document: {
          version: 1,
          blocks: [{ id: 'b1', type: 'paragraph', html: 'Parseval theorem relates time and frequency energy.' }],
          objects: [],
        },
      });
      assert.equal(note.status, 201);

      const task = await jsonReq<{ id: string }>(ctx.baseUrl, 'POST', '/api/tasks', {
        title: 'Submit Thermodynamics Lab Report',
        priority: 'high',
        dueDate: '2026-04-10',
        description: 'Include entropy derivation appendix.',
      });
      assert.equal(task.status, 201);

      // Upload a multi-line markdown/text managed file for document content indexing + line number resolution
      const form = new FormData();
      const txtContent = [
        '# Signals Summary',
        'Line two introduction',
        'Line three mentions Nyquist Sampling Criterion clearly',
        'Line four closing note',
      ].join('\n');
      form.append('files', new Blob([txtContent], { type: 'text/markdown' }), 'signals-cheatsheet.md');
      form.append('ownerType', 'study-section');
      form.append('ownerId', 'sec-semester');
      form.append('category', 'notes');
      const uploadRes = await fetch(`${ctx.baseUrl}/api/files/upload`, { method: 'POST', body: form });
      assert.equal(uploadRes.status, 201);

      // Multiline transaction description search hits 3rd-line needle!
      const txSearch = await jsonReq<SearchResponseV2>(
        ctx.baseUrl,
        'GET',
        '/api/search?format=v2&q=SECRET_LEDGER_NEEDLE_LINE3&recordHistory=1'
      );
      assert.equal(txSearch.status, 200);
      assert.ok(txSearch.data.results.some((r) => r.entityType === 'transaction' && r.entityId === multiTxId));

      // File content search resolves deepLink.line === 3!
      const fileSearch = await jsonReq<SearchResponseV2>(
        ctx.baseUrl,
        'GET',
        '/api/search?format=v2&q=Nyquist%20Sampling'
      );
      assert.equal(fileSearch.status, 200);
      const fileHit = fileSearch.data.results.find((r) => r.entityType === 'file' && r.title === 'signals-cheatsheet.md');
      assert.ok(fileHit);
      assert.equal(fileHit.deepLink.line, 3);

      // Operator search: priority:high type:task
      const opSearch = await jsonReq<SearchResponseV2>(
        ctx.baseUrl,
        'GET',
        '/api/search?format=v2&q=type:task%20priority:high%20Thermodynamics'
      );
      assert.equal(opSearch.status, 200);
      assert.equal(opSearch.data.results.length, 1);
      assert.equal(opSearch.data.results[0].entityId, task.data.id);

      // Fuzzy typo recovery (Thermodinamics -> Thermodynamics)
      const fuzzySearch = await jsonReq<SearchResponseV2>(
        ctx.baseUrl,
        'GET',
        '/api/search?format=v2&q=Thermodinamics&fuzzy=1'
      );
      assert.equal(fuzzySearch.status, 200);
      assert.equal(fuzzySearch.data.fuzzyApplied, true);
      assert.ok(fuzzySearch.data.results.some((r) => r.entityId === task.data.id));

      // Amount comparator
      const amtSearch = await jsonReq<SearchResponseV2>(
        ctx.baseUrl,
        'GET',
        '/api/search?format=v2&q=type:transaction%20amount:%3E5000'
      );
      assert.equal(amtSearch.status, 200);
      assert.ok(amtSearch.data.results.some((r) => r.amountPaise === 750000));

      // Incremental delete removes entity from search index immediately
      await jsonReq(ctx.baseUrl, 'DELETE', `/api/tasks/${task.data.id}`);
      const afterDelSearch = await jsonReq<SearchResponseV2>(
        ctx.baseUrl,
        'GET',
        '/api/search?format=v2&q=Thermodynamics'
      );
      assert.equal(afterDelSearch.data.results.some((r) => r.entityId === task.data.id), false);

      // Search History recorded SECRET_LEDGER_NEEDLE_LINE3, and privateMode suppresses recording
      const hist = await jsonReq<Array<{ id: string; query: string }>>(ctx.baseUrl, 'GET', '/api/search/history');
      assert.equal(hist.status, 200);
      assert.ok(hist.data.some((h) => h.query === 'SECRET_LEDGER_NEEDLE_LINE3'));

      await jsonReq(ctx.baseUrl, 'PUT', '/api/preferences', {
        searchPreferences: {
          clearOnClose: true,
          clearOnNavigation: true,
          historyEnabled: true,
          privateMode: true,
          fuzzyEnabled: true,
          documentContentIndexing: false,
        },
      });
      await jsonReq(ctx.baseUrl, 'GET', '/api/search?format=v2&q=PRIVATE_MODE_CANARY&recordHistory=1');
      const histAfterPriv = await jsonReq<Array<{ query: string }>>(ctx.baseUrl, 'GET', '/api/search/history');
      assert.equal(histAfterPriv.data.some((h) => h.query === 'PRIVATE_MODE_CANARY'), false);

      // Turning off documentContentIndexing removes file body text from index
      const fileContentDisabled = await jsonReq<SearchResponseV2>(
        ctx.baseUrl,
        'GET',
        '/api/search?format=v2&q=Nyquist%20Sampling'
      );
      assert.equal(fileContentDisabled.data.results.length, 0);

      // Saved search presets CRUD + pin
      const preset = await jsonReq<{ id: string; pinned: boolean }>(ctx.baseUrl, 'POST', '/api/search/presets', {
        name: 'High Priority Tasks',
        query: 'type:task priority:high',
        pinned: true,
      });
      assert.equal(preset.status, 201);
      assert.equal(preset.data.pinned, true);

      const statusRes = await jsonReq<{ totalDocuments: number }>(ctx.baseUrl, 'GET', '/api/search/status');
      assert.equal(statusRes.status, 200);
      assert.ok(statusRes.data.totalDocuments >= 3);
    });

    await test('SEARCH-03: Scale benchmark (>=500 documents) p95 latency <= 150ms & Safe Notes Vault + App Lock 423 isolation', async () => {
      // Seed 520 records directly inside SQLite transaction then trigger /api/search/rebuild
      const ts = new Date().toISOString();
      ctx.db.db.exec('BEGIN IMMEDIATE;');
      const insTask = ctx.db.db.prepare(
        `INSERT INTO tasks (id, title, description, priority, status, due_date, completed, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'pending', '2026-05-01', 0, ?, ?)`
      );
      for (let i = 0; i < 520; i++) {
        insTask.run(
          crypto.randomUUID(),
          `Benchmark Task ${i} Quantum_${i % 17}`,
          `Engineering computation pipeline iteration ${i} topic_${i % 29}`,
          i % 3 === 0 ? 'high' : 'medium',
          ts,
          ts
        );
      }
      ctx.db.db.exec('COMMIT;');

      const rebuild = await jsonReq<{ indexedCount: number }>(ctx.baseUrl, 'POST', '/api/search/rebuild', {});
      assert.equal(rebuild.status, 200);
      assert.ok(rebuild.data.indexedCount >= 520);

      const durations: number[] = [];
      for (let i = 0; i < 25; i++) {
        const t0 = performance.now();
        const r = await jsonReq<SearchResponseV2>(
          ctx.baseUrl,
          'GET',
          `/api/search?format=v2&q=Quantum_${i % 17}%20type:task`
        );
        const dt = performance.now() - t0;
        assert.equal(r.status, 200);
        assert.ok(r.data.results.length > 0);
        durations.push(dt);
      }
      durations.sort((a, b) => a - b);
      const p95 = durations[Math.floor(durations.length * 0.95)];
      console.log(`    [Perf] 520+ FTS5 index benchmark: p95=${p95.toFixed(1)}ms`);
      assert.ok(p95 < 150, `Expected p95 < 150ms, got ${p95}ms`);

      // PIN App Lock + Vault Isolation enforcement
      const appSetup = await jsonReq<{ appToken: string }>(ctx.baseUrl, 'POST', '/api/security/app/setup', {
        pin: '649182',
        confirmPin: '649182',
      });
      assert.equal(appSetup.status, 201);
      const appHdr = { 'X-Procurator-App-Token': appSetup.data.appToken };

      const vSetup = await jsonReq<{ vaultToken: string }>(
        ctx.baseUrl,
        'POST',
        '/api/security/vault/setup',
        { useAppPin: false, pin: '314159', confirmPin: '314159' },
        appHdr
      );
      assert.equal(vSetup.status, 201);
      await jsonReq(
        ctx.baseUrl,
        'POST',
        '/api/vault/notes',
        { title: 'ULTRA_VAULT_CONFIDENTIAL_TOKEN', bodyHtml: '<p>Secret vault text</p>' },
        { ...appHdr, 'X-Procurator-Vault-Token': vSetup.data.vaultToken }
      );
      await jsonReq(ctx.baseUrl, 'POST', '/api/search/rebuild', {}, appHdr);

      const vaultLeakCheck = await jsonReq<SearchResponseV2>(
        ctx.baseUrl,
        'GET',
        '/api/search?format=v2&q=ULTRA_VAULT_CONFIDENTIAL_TOKEN',
        undefined,
        appHdr
      );
      assert.equal(vaultLeakCheck.status, 200);
      assert.equal(vaultLeakCheck.data.results.length, 0);

      // Lock app -> all search endpoints reject with 423 APP_LOCKED
      await jsonReq(ctx.baseUrl, 'POST', '/api/security/app/lock', {}, appHdr);
      assert.equal((await jsonReq(ctx.baseUrl, 'GET', '/api/search?format=v2&q=Quantum_1')).status, 423);
      assert.equal((await jsonReq(ctx.baseUrl, 'GET', '/api/search/status')).status, 423);
      assert.equal((await jsonReq(ctx.baseUrl, 'POST', '/api/search/rebuild', {})).status, 423);
      assert.equal((await jsonReq(ctx.baseUrl, 'GET', '/api/search/presets')).status, 423);

      // Unlock app & verify restart persistence for themes, preferences & presets
      await jsonReq(ctx.baseUrl, 'POST', '/api/security/app/unlock', { pin: '649182' });
      await ctx.close();

      ctx = await startTestServer(tmpDir);
      const unlock2 = await jsonReq<{ appToken: string }>(ctx.baseUrl, 'POST', '/api/security/app/unlock', {
        pin: '649182',
      });
      const hdr2 = { 'X-Procurator-App-Token': unlock2.data.appToken };

      const bootAfterRestart = await jsonReq<{
        preferences: {
          confirmEnterForReversibleDelete: boolean;
          activeAppearance?: { baseSeed: string; accentSeed: string };
        };
      }>(ctx.baseUrl, 'GET', '/api/bootstrap', undefined, hdr2);
      assert.equal(bootAfterRestart.status, 200);
      assert.equal(bootAfterRestart.data.preferences.confirmEnterForReversibleDelete, false);
      assert.equal(bootAfterRestart.data.preferences.activeAppearance?.baseSeed, '#102030');

      const presetsAfterRestart = await jsonReq<Array<{ name: string }>>(
        ctx.baseUrl,
        'GET',
        '/api/search/presets',
        undefined,
        hdr2
      );
      assert.ok(presetsAfterRestart.data.some((p) => p.name === 'High Priority Tasks'));
    });

    // =========================================================================
    // 3. MIGRATION v16 -> v17 UPGRADE SAFETY + VERIFIED BACKUP
    // =========================================================================
    await test('MIG-17: Pre-v17 workspace upgrades cleanly with verified backup and preserves exact balances & records', async () => {
      const migTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-mig17-'));
      try {
        const paths16 = initStoragePaths(migTmp, { allowAutoMigrate: false });
        // Bootstrap an initial DB, insert financial data, then downgrade schema snapshot to simulate pre-v17 state
        const db0 = new ProcuratorDatabase(migTmp);
        const now = new Date().toISOString();
        const acctId = 'mig-acct-1';
        db0.db
          .prepare(
            `INSERT INTO money_accounts (id, name, account_type, opening_balance_paise, opening_date, currency, created_at, updated_at)
             VALUES (?, 'Legacy Checking', 'bank', 250000, '2026-01-01', 'INR', ?, ?)`
          )
          .run(acctId, now, now);
        db0.db
          .prepare(
            `INSERT INTO financial_transactions (
              id, tx_type, date, amount_paise, account_id, category, payment_method, currency, description, created_at, updated_at
            ) VALUES ('mig-tx-1', 'expense', '2026-01-15', 45075, ?, 'Food', 'UPI', 'INR', 'Legacy dinner\nSecond line', ?, ?)`
          )
          .run(acctId, now, now);
        db0.close();

        // Simulate pre-v17 database: drop v17 columns/tables and remove migration v17 marker
        const raw = new DatabaseSync(paths16.dbPath);
        raw.exec(`
          DROP TABLE IF EXISTS search_documents_fts;
          DROP TABLE IF EXISTS search_documents;
          DROP TABLE IF EXISTS search_index_meta;
          DROP TABLE IF EXISTS search_history;
          DROP TABLE IF EXISTS saved_search_presets;
          DROP INDEX IF EXISTS idx_categories_scope_parent_name_active;
          DROP INDEX IF EXISTS idx_categories_parent;
          DROP INDEX IF EXISTS idx_tx_date_type;
          DROP INDEX IF EXISTS idx_tx_subcategory_id;
          ALTER TABLE categories DROP COLUMN parent_id;
          ALTER TABLE financial_transactions DROP COLUMN title;
          ALTER TABLE financial_transactions DROP COLUMN subcategory;
          ALTER TABLE financial_transactions DROP COLUMN subcategory_id;
          ALTER TABLE financial_transactions DROP COLUMN expense_nature;
          ALTER TABLE financial_transactions DROP COLUMN tags_json;
          DELETE FROM schema_migrations WHERE version >= 17;
        `);
        raw.close();

        // Re-open ProcuratorDatabase -> must run verified pre-migration backup + apply v17 seamlessly
        const upgraded = new ProcuratorDatabase(migTmp);
        assert.ok(upgraded.getSchemaVersion() >= 17, `Expected schema version >= 17, got ${upgraded.getSchemaVersion()}`);

        const backupFiles = fs.readdirSync(paths16.backupsDir).filter((f) => f.includes('pre-migration-v17'));
        assert.ok(backupFiles.length >= 1, 'Expected pre-migration-v17 backup file');
        const backupPayload = JSON.parse(
          fs.readFileSync(path.join(paths16.backupsDir, backupFiles[0]), 'utf-8')
        );
        const verifyRes = verifyBackupArchive(backupPayload);
        assert.equal(verifyRes.valid, true);

        const txRow = upgraded.db
          .prepare('SELECT amount_paise, description FROM financial_transactions WHERE id = ?')
          .get('mig-tx-1') as { amount_paise: number; description: string } | undefined;
        assert.ok(txRow);
        assert.equal(txRow.amount_paise, 45075);
        assert.ok(txRow.description.includes('Second line'));

        upgraded.close();
      } finally {
        fs.rmSync(migTmp, { recursive: true, force: true });
      }
    });
  } finally {
    await ctx.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log(`\nTheme / Keyboard / Money / Search Summary: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
