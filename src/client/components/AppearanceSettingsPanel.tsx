import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Edit3,
  Heart,
  Layers,
  Monitor,
  Moon,
  Palette,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Sliders,
  Sparkles,
  Sun,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import {
  ACCENT_PRESETS,
  BASE_THEME_PRESETS,
  buildExportThemePayload,
  COLOR_ENGINE_ALGORITHM_VERSION,
  createDefaultAppearanceConfig,
  deriveAppearanceConfigFromTheme,
  evaluateContrastChecks,
  getTokenOrigin,
  normalizeStrictSixDigitHex,
  resolveAppearance,
  resolveCanonicalActiveThemeId,
} from '../../shared/adaptiveColorEngine';
import {
  BUILTIN_THEMES,
  HOME_WIDGET_IDS,
  HOME_WIDGET_LABELS,
  THEME_TOKEN_CATALOG,
} from '../../shared/themes';
import type {
  AccentPresetId,
  AppearanceConfig,
  AppearanceMode,
  AppPreferences,
  BasePresetId,
  GenerationMode,
  IntensityControls,
  ModuleId,
  ThemeCustomizationScope,
  ThemeRecord,
  ThemeTokenKey,
} from '../../shared/types';
import { MODULE_LABELS, useProcurator } from '../context/ProcuratorContext';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog';
import { AppearanceLivePreview } from './AppearanceLivePreview';
import { HexColorPickerModal } from './HexColorPickerModal';

type EditorScope = 'global' | 'module' | 'widget';

function cloneAppearance(cfg: AppearanceConfig): AppearanceConfig {
  return JSON.parse(JSON.stringify(cfg)) as AppearanceConfig;
}

function appearanceEquals(a: AppearanceConfig, b: AppearanceConfig): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

const ORIGIN_BADGE_LABELS: Record<string, string> = {
  preset: 'Preset',
  generated: 'Generated',
  manual: 'Manual',
  'global-override': 'Global',
  'module-override': 'Module',
  'widget-override': 'Widget',
};

export const AppearanceSettingsPanel: React.FC = () => {
  const {
    preferences,
    updatePreferences,
    themes,
    activeTheme,
    systemPrefersDark,
    committedAppearance,
    previewAppearance,
    setPreviewAppearance,
    commitAppearance,
    cancelAppearancePreview,
    createTheme,
    saveTheme,
    duplicateTheme,
    toggleFavouriteTheme,
    importTheme,
    restoreBuiltinThemes,
    deleteTheme,
    toast,
  } = useProcurator();

  const draft = previewAppearance ?? committedAppearance;
  const isDirty = previewAppearance !== null && !appearanceEquals(previewAppearance, committedAppearance);

  const [scope, setScope] = useState<EditorScope>('global');
  const [scopeModule, setScopeModule] = useState<ModuleId>('home');
  const [scopeWidget, setScopeWidget] = useState<string>('quick-access');
  const [tokenSearch, setTokenSearch] = useState('');
  const [showTonalScales, setShowTonalScales] = useState(true);
  const [recommendedAccentHint, setRecommendedAccentHint] = useState<{
    baseName: string;
    accentId: AccentPresetId;
    accentName: string;
    accentHex: string;
  } | null>(null);

  // Complete Procurator Hexagonal Colour Picker modal state
  const [pickerState, setPickerState] = useState<
    | { kind: 'custom-theme'; title: string; currentHex: string; rollbackDraft: AppearanceConfig | null }
    | { kind: 'accent-seed'; title: string; currentHex: string; rollbackDraft: AppearanceConfig | null }
    | { kind: 'token'; tokenKey: ThemeTokenKey; title: string; currentHex: string; rollbackDraft: AppearanceConfig | null }
    | null
  >(null);

  // Synchronized inline HEX input fields for Custom Theme and Custom Accent
  const rememberedCustomThemeHex =
    (draft.basePresetId === 'custom'
      ? draft.baseSeed
      : draft.lastCustomBaseSeed || draft.lastCustomAccentSeed || '#12B7A6'
    ).toUpperCase();
  const rememberedCustomAccentHex =
    (draft.accentPresetId === 'custom'
      ? draft.accentSeed
      : draft.lastCustomAccentSeed || draft.accentSeed
    ).toUpperCase();

  const [customThemeHexInput, setCustomThemeHexInput] = useState(rememberedCustomThemeHex);
  const [customThemeHexError, setCustomThemeHexError] = useState<string | null>(null);
  const [customAccentHexInput, setCustomAccentHexInput] = useState(rememberedCustomAccentHex);
  const [customAccentHexError, setCustomAccentHexError] = useState<string | null>(null);

  useEffect(() => {
    setCustomThemeHexInput(rememberedCustomThemeHex);
    setCustomThemeHexError(null);
  }, [rememberedCustomThemeHex]);

  useEffect(() => {
    setCustomAccentHexInput(rememberedCustomAccentHex);
    setCustomAccentHexError(null);
  }, [rememberedCustomAccentHex]);

  // Save as New Theme modal state
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [saveThemeName, setSaveThemeName] = useState('');
  const [saveThemeDesc, setSaveThemeDesc] = useState('');

  // Inline rename state for custom themes
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');

  // Confirmation dialog for destructive resets / deletes
  const [confirmAction, setConfirmAction] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    destructive?: boolean;
    onConfirm: () => Promise<void> | void;
  } | null>(null);

  const importFileRef = useRef<HTMLInputElement | null>(null);
  const layoutRootRef = useRef<HTMLDivElement | null>(null);
  const [useSideRail, setUseSideRail] = useState(true);

  useEffect(() => {
    const el = layoutRootRef.current;
    if (!el) return;
    const measure = () => {
      setUseSideRail(el.clientWidth >= 860);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const [sliderDraft, setSliderDraft] = useState<IntensityControls>(draft.intensity);
  useEffect(() => {
    setSliderDraft(draft.intensity);
  }, [draft.intensity]);

  const updateDraft = (updater: (prev: AppearanceConfig) => AppearanceConfig) => {
    setPreviewAppearance((prev) => updater(cloneAppearance(prev ?? committedAppearance)));
  };

  const activeBasePreset = useMemo(
    () => BASE_THEME_PRESETS.find((p) => p.id === draft.basePresetId),
    [draft.basePresetId]
  );

  const activeAccentPreset = useMemo(
    () => ACCENT_PRESETS.find((a) => a.id === draft.accentPresetId),
    [draft.accentPresetId]
  );

  const resolvedGlobal = useMemo(
    () => resolveAppearance(draft, { systemPrefersDark }),
    [draft, systemPrefersDark]
  );

  const resolvedScoped = useMemo(
    () =>
      resolveAppearance(draft, {
        systemPrefersDark,
        moduleId: scope === 'module' ? scopeModule : scope === 'widget' ? 'home' : undefined,
        widgetId: scope === 'widget' ? scopeWidget : undefined,
      }),
    [draft, systemPrefersDark, scope, scopeModule, scopeWidget]
  );

  const contrastChecks = useMemo(
    () => evaluateContrastChecks(resolvedScoped.resolvedTokens),
    [resolvedScoped.resolvedTokens]
  );
  const failingContrastCount = contrastChecks.filter((c) => !c.passes).length;

  const overrideCounts = useMemo(() => {
    const globalCount = Object.keys(draft.globalOverrides || {}).length;
    const moduleCount = Object.values(draft.moduleOverrides || {}).reduce(
      (sum, rec) => sum + Object.keys(rec || {}).length,
      0
    );
    const widgetCount = Object.values(draft.widgetOverrides || {}).reduce(
      (sum, rec) => sum + Object.keys(rec || {}).length,
      0
    );
    return { globalCount, moduleCount, widgetCount, total: globalCount + moduleCount + widgetCount };
  }, [draft.globalOverrides, draft.moduleOverrides, draft.widgetOverrides]);

  const tokenGroups = useMemo(() => {
    const q = tokenSearch.trim().toLowerCase();
    const map = new Map<string, typeof THEME_TOKEN_CATALOG>();
    for (const item of THEME_TOKEN_CATALOG) {
      if (
        q &&
        !item.label.toLowerCase().includes(q) &&
        !item.category.toLowerCase().includes(q) &&
        !item.key.toLowerCase().includes(q)
      ) {
        continue;
      }
      if (!map.has(item.category)) map.set(item.category, []);
      map.get(item.category)!.push(item);
    }
    return Array.from(map.entries());
  }, [tokenSearch]);

  const builtinThemes = useMemo(() => themes.filter((t) => t.isBuiltin), [themes]);
  const customThemes = useMemo(() => themes.filter((t) => !t.isBuiltin), [themes]);
  const activeSavedCustomTheme = useMemo(
    () => themes.find((t) => !t.isBuiltin && t.id === preferences.activeThemeId) || null,
    [themes, preferences.activeThemeId]
  );
  const resolvedCommitted = useMemo(
    () => resolveAppearance(committedAppearance, { systemPrefersDark }),
    [committedAppearance, systemPrefersDark]
  );
  const [overrideNoticeVisible, setOverrideNoticeVisible] = useState(false);
  const [applyingTheme, setApplyingTheme] = useState(false);
  const saveCancelRef = useRef<HTMLButtonElement | null>(null);
  const confirmCancelRef = useRef<HTMLButtonElement | null>(null);
  const confirmPrimaryRef = useRef<HTMLButtonElement | null>(null);

  const effectiveScope: ThemeCustomizationScope =
    draft.customizationScope || (draft.generationMode === 'manual' ? 'manual' : 'adaptive-full');

  // --- Handlers ---

  const handleCustomizationScopeChange = (nextScope: ThemeCustomizationScope) => {
    updateDraft((prev) => {
      if (nextScope === 'manual') {
        return {
          ...prev,
          customizationScope: 'manual',
          generationMode: 'manual',
          savedTokens: { ...resolvedGlobal.resolvedTokens },
        };
      }
      const hasOv =
        Object.keys(prev.globalOverrides).length > 0 ||
        Object.keys(prev.moduleOverrides).length > 0 ||
        Object.keys(prev.widgetOverrides).length > 0;
      return {
        ...prev,
        customizationScope: nextScope,
        generationMode: hasOv ? 'automatic-with-overrides' : 'automatic',
        savedTokens: undefined,
      };
    });
  };

  const handleSelectBasePreset = (presetId: BasePresetId) => {
    const preset = BASE_THEME_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    if (overrideCounts.total > 0) setOverrideNoticeVisible(true);

    let shouldOfferRecommendedHint = false;
    updateDraft((prev) => {
      const hasOv =
        Object.keys(prev.globalOverrides).length > 0 ||
        Object.keys(prev.moduleOverrides).length > 0 ||
        Object.keys(prev.widgetOverrides).length > 0;
      const savedCustomBase =
        prev.basePresetId === 'custom' ? prev.baseSeed : prev.lastCustomBaseSeed;
      const savedCustomAccent =
        prev.accentPresetId === 'custom' ? prev.accentSeed : prev.lastCustomAccentSeed;
      const prevBasePreset = BASE_THEME_PRESETS.find((p) => p.id === prev.basePresetId);
      const shouldRestorePresetAccent =
        prev.basePresetId === 'custom' ||
        prev.accentPresetId === 'custom' ||
        (prevBasePreset && prev.accentPresetId === prevBasePreset.recommendedAccentId);
      shouldOfferRecommendedHint =
        !shouldRestorePresetAccent && prev.accentPresetId !== preset.recommendedAccentId;

      return {
        ...prev,
        basePresetId: presetId,
        baseSeed: preset.baseSeed,
        lastCustomBaseSeed: savedCustomBase,
        accentPresetId: shouldRestorePresetAccent ? preset.recommendedAccentId : prev.accentPresetId,
        accentSeed: shouldRestorePresetAccent ? preset.recommendedAccentHex : prev.accentSeed,
        lastCustomAccentSeed: savedCustomAccent,
        customizationScope:
          prev.customizationScope === 'accent-only' ? 'accent-only' : 'adaptive-full',
        generationMode: hasOv ? 'automatic-with-overrides' : 'automatic',
        savedTokens: undefined,
        appearanceMode:
          prev.appearanceMode === 'system' || prev.appearanceMode === 'auto'
            ? prev.appearanceMode
            : preset.mode,
      };
    });

    const recAccent = ACCENT_PRESETS.find((a) => a.id === preset.recommendedAccentId);
    if (recAccent && shouldOfferRecommendedHint) {
      setRecommendedAccentHint({
        baseName: preset.name,
        accentId: recAccent.id,
        accentName: recAccent.name,
        accentHex: recAccent.hex,
      });
    } else {
      setRecommendedAccentHint(null);
    }
  };

  const applyCustomThemeColor = (hex: string) => {
    const normalized = normalizeStrictSixDigitHex(hex);
    if (!normalized) return;
    setRecommendedAccentHint(null);
    if (overrideCounts.total > 0) setOverrideNoticeVisible(true);
    updateDraft((prev) => {
      const hasOv =
        Object.keys(prev.globalOverrides).length > 0 ||
        Object.keys(prev.moduleOverrides).length > 0 ||
        Object.keys(prev.widgetOverrides).length > 0;
      return {
        ...prev,
        basePresetId: 'custom',
        baseSeed: normalized,
        lastCustomBaseSeed: normalized,
        accentPresetId: 'custom',
        accentSeed: normalized,
        lastCustomAccentSeed: normalized,
        customizationScope:
          prev.customizationScope === 'accent-only' ? 'accent-only' : 'adaptive-full',
        generationMode: hasOv ? 'automatic-with-overrides' : 'automatic',
        savedTokens: undefined,
      };
    });
  };

  const applyCustomAccentColor = (hex: string) => {
    const normalized = normalizeStrictSixDigitHex(hex);
    if (!normalized) return;
    setRecommendedAccentHint(null);
    if (overrideCounts.total > 0) setOverrideNoticeVisible(true);
    updateDraft((prev) => {
      const hasOv =
        Object.keys(prev.globalOverrides).length > 0 ||
        Object.keys(prev.moduleOverrides).length > 0 ||
        Object.keys(prev.widgetOverrides).length > 0;
      return {
        ...prev,
        accentPresetId: 'custom',
        accentSeed: normalized,
        lastCustomAccentSeed: normalized,
        customizationScope:
          prev.customizationScope === 'accent-only' ? 'accent-only' : 'adaptive-full',
        generationMode: hasOv ? 'automatic-with-overrides' : 'automatic',
        savedTokens: undefined,
      };
    });
  };

  const handleCustomThemeHexInputChange = (raw: string) => {
    const upper = raw.toUpperCase();
    setCustomThemeHexInput(upper);
    const trimmed = upper.trim();
    const strict = normalizeStrictSixDigitHex(trimmed);
    if (strict) {
      setCustomThemeHexError(null);
      applyCustomThemeColor(strict);
      return;
    }
    // Allow partial typing (#, #1, #12B, etc.) without overwriting last valid colour
    if (/^#?[0-9A-F]{0,6}$/.test(trimmed)) {
      setCustomThemeHexError(null);
    } else {
      setCustomThemeHexError('Enter a valid 6-digit HEX colour (e.g. #12B7A6).');
    }
  };

  const handleCustomThemeHexInputBlur = () => {
    const strict = normalizeStrictSixDigitHex(customThemeHexInput);
    if (strict) {
      setCustomThemeHexInput(strict);
      setCustomThemeHexError(null);
      applyCustomThemeColor(strict);
    } else {
      setCustomThemeHexError('Invalid HEX — keeping last valid colour ' + rememberedCustomThemeHex);
    }
  };

  const handleCustomAccentHexInputChange = (raw: string) => {
    const upper = raw.toUpperCase();
    setCustomAccentHexInput(upper);
    const trimmed = upper.trim();
    const strict = normalizeStrictSixDigitHex(trimmed);
    if (strict) {
      setCustomAccentHexError(null);
      applyCustomAccentColor(strict);
      return;
    }
    if (/^#?[0-9A-F]{0,6}$/.test(trimmed)) {
      setCustomAccentHexError(null);
    } else {
      setCustomAccentHexError('Enter a valid 6-digit HEX colour (e.g. #12B7A6).');
    }
  };

  const handleCustomAccentHexInputBlur = () => {
    const strict = normalizeStrictSixDigitHex(customAccentHexInput);
    if (strict) {
      setCustomAccentHexInput(strict);
      setCustomAccentHexError(null);
      applyCustomAccentColor(strict);
    } else {
      setCustomAccentHexError('Invalid HEX — keeping last valid colour ' + rememberedCustomAccentHex);
    }
  };

  const handleSelectAccentPreset = (accentId: AccentPresetId) => {
    const acc = ACCENT_PRESETS.find((a) => a.id === accentId);
    if (!acc) return;
    setRecommendedAccentHint(null);
    if (overrideCounts.total > 0) setOverrideNoticeVisible(true);
    updateDraft((prev) => {
      const hasOv =
        Object.keys(prev.globalOverrides).length > 0 ||
        Object.keys(prev.moduleOverrides).length > 0 ||
        Object.keys(prev.widgetOverrides).length > 0;
      const savedCustomAccent =
        prev.accentPresetId === 'custom' ? prev.accentSeed : prev.lastCustomAccentSeed;
      return {
        ...prev,
        accentPresetId: accentId,
        accentSeed: acc.hex,
        lastCustomAccentSeed: savedCustomAccent,
        customizationScope:
          prev.customizationScope === 'accent-only' ? 'accent-only' : 'adaptive-full',
        generationMode: hasOv ? 'automatic-with-overrides' : 'automatic',
        savedTokens: undefined,
      };
    });
  };

  const handleSliderChange = (key: keyof IntensityControls, value: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(value)));
    const nextIntensity = { ...sliderDraft, [key]: clamped };
    setSliderDraft(nextIntensity);
    updateDraft((prev) => ({
      ...prev,
      intensity: nextIntensity,
      savedTokens: prev.customizationScope === 'manual' ? prev.savedTokens : undefined,
    }));
  };

  const handleGenerationModeChange = (mode: GenerationMode) => {
    updateDraft((prev) => {
      if (mode === 'manual') {
        return {
          ...prev,
          customizationScope: 'manual',
          generationMode: 'manual',
          savedTokens: { ...resolvedGlobal.resolvedTokens },
        };
      }
      return {
        ...prev,
        customizationScope: prev.customizationScope === 'accent-only' ? 'accent-only' : 'adaptive-full',
        generationMode: mode,
        savedTokens: undefined,
      };
    });
  };

  const handleRegenerateFromSeeds = () => {
    updateDraft((prev) => {
      const fresh = resolveAppearance(prev, { systemPrefersDark, forceRegenerate: true });
      if (prev.generationMode === 'manual') {
        return {
          ...prev,
          algorithmVersion: COLOR_ENGINE_ALGORITHM_VERSION,
          savedTokens: { ...fresh.generatedTokens },
        };
      }
      return {
        ...prev,
        algorithmVersion: COLOR_ENGINE_ALGORITHM_VERSION,
        savedTokens: undefined,
      };
    });
    toast('Regenerated palette from active base & accent seeds (overrides preserved)', 'info');
  };

  const handleApplyTokenOverride = (tokenKey: ThemeTokenKey, hex: string) => {
    updateDraft((prev) => {
      if (scope === 'global') {
        if (prev.generationMode === 'manual') {
          return {
            ...prev,
            savedTokens: { ...(prev.savedTokens || resolvedGlobal.resolvedTokens), [tokenKey]: hex },
          };
        }
        return {
          ...prev,
          generationMode: prev.generationMode === 'automatic' ? 'automatic-with-overrides' : prev.generationMode,
          globalOverrides: { ...prev.globalOverrides, [tokenKey]: hex },
        };
      }
      if (scope === 'module') {
        return {
          ...prev,
          generationMode: prev.generationMode === 'automatic' ? 'automatic-with-overrides' : prev.generationMode,
          moduleOverrides: {
            ...prev.moduleOverrides,
            [scopeModule]: { ...(prev.moduleOverrides[scopeModule] || {}), [tokenKey]: hex },
          },
        };
      }
      return {
        ...prev,
        generationMode: prev.generationMode === 'automatic' ? 'automatic-with-overrides' : prev.generationMode,
        widgetOverrides: {
          ...prev.widgetOverrides,
          [scopeWidget]: { ...(prev.widgetOverrides[scopeWidget] || {}), [tokenKey]: hex },
        },
      };
    });
  };

  const handleResetTokenOverride = (tokenKey: ThemeTokenKey) => {
    updateDraft((prev) => {
      if (scope === 'global') {
        const nextGlobal = { ...prev.globalOverrides };
        delete nextGlobal[tokenKey];
        if (prev.generationMode === 'manual' && prev.savedTokens) {
          const fresh = resolveAppearance(prev, { systemPrefersDark, forceRegenerate: true });
          return {
            ...prev,
            globalOverrides: nextGlobal,
            savedTokens: { ...prev.savedTokens, [tokenKey]: fresh.generatedTokens[tokenKey] },
          };
        }
        return { ...prev, globalOverrides: nextGlobal };
      }
      if (scope === 'module') {
        const nextMod = { ...(prev.moduleOverrides[scopeModule] || {}) };
        delete nextMod[tokenKey];
        const allMods = { ...prev.moduleOverrides };
        if (Object.keys(nextMod).length === 0) delete allMods[scopeModule];
        else allMods[scopeModule] = nextMod;
        return { ...prev, moduleOverrides: allMods };
      }
      const nextWid = { ...(prev.widgetOverrides[scopeWidget] || {}) };
      delete nextWid[tokenKey];
      const allWids = { ...prev.widgetOverrides };
      if (Object.keys(nextWid).length === 0) delete allWids[scopeWidget];
      else allWids[scopeWidget] = nextWid;
      return { ...prev, widgetOverrides: allWids };
    });
    toast('Token reset to inherited value', 'info');
  };

  const handleApplyThemeCommit = async () => {
    if (applyingTheme) return;
    setApplyingTheme(true);
    try {
      const cleanedDraft: AppearanceConfig = {
        ...cloneAppearance(draft),
        algorithmVersion: COLOR_ENGINE_ALGORITHM_VERSION,
        savedTokens: effectiveScope === 'manual' ? { ...resolvedGlobal.resolvedTokens } : undefined,
      };
      const matchedPresetId = resolveCanonicalActiveThemeId(
        cleanedDraft,
        activeSavedCustomTheme?.id
      );
      await commitAppearance(cleanedDraft, matchedPresetId);
      setOverrideNoticeVisible(false);
      toast('Appearance changes applied and saved', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to save theme changes', 'error');
    } finally {
      setApplyingTheme(false);
    }
  };

  const handleUpdateActiveCustomTheme = async () => {
    if (!activeSavedCustomTheme || applyingTheme) return;
    setApplyingTheme(true);
    try {
      const updatedConfig: AppearanceConfig = {
        ...cloneAppearance(draft),
        algorithmVersion: COLOR_ENGINE_ALGORITHM_VERSION,
        savedTokens: effectiveScope === 'manual' ? { ...resolvedGlobal.resolvedTokens } : undefined,
      };
      await saveTheme({
        ...activeSavedCustomTheme,
        mode: resolvedGlobal.resolvedMode,
        algorithmVersion: COLOR_ENGINE_ALGORITHM_VERSION,
        config: updatedConfig,
        tokens: { ...resolvedGlobal.resolvedTokens },
        globalOverrides: { ...draft.globalOverrides },
        moduleOverrides: JSON.parse(JSON.stringify(draft.moduleOverrides)),
        widgetOverrides: JSON.parse(JSON.stringify(draft.widgetOverrides)),
      });
      await commitAppearance(updatedConfig, activeSavedCustomTheme.id);
      setOverrideNoticeVisible(false);
      toast(`Updated and applied "${activeSavedCustomTheme.name}"`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to update custom theme', 'error');
    } finally {
      setApplyingTheme(false);
    }
  };

  const handleSaveAsNewTheme = async () => {
    const name = saveThemeName.trim();
    if (!name) {
      toast('Please enter a name for the new theme', 'warning');
      return;
    }
    try {
      const snapshotConfig: AppearanceConfig = {
        ...cloneAppearance(draft),
        algorithmVersion: COLOR_ENGINE_ALGORITHM_VERSION,
        savedTokens: effectiveScope === 'manual' ? { ...resolvedGlobal.resolvedTokens } : undefined,
      };
      const created = await createTheme({
        name,
        description: saveThemeDesc.trim(),
        mode: resolvedGlobal.resolvedMode,
        isFavourite: false,
        algorithmVersion: COLOR_ENGINE_ALGORITHM_VERSION,
        config: snapshotConfig,
        tokens: { ...resolvedGlobal.resolvedTokens },
        globalOverrides: { ...draft.globalOverrides },
        moduleOverrides: JSON.parse(JSON.stringify(draft.moduleOverrides)),
        widgetOverrides: JSON.parse(JSON.stringify(draft.widgetOverrides)),
      });
      await commitAppearance(snapshotConfig, created.id);
      setSaveDialogOpen(false);
      setSaveThemeName('');
      setSaveThemeDesc('');
      toast(`Saved and activated theme "${created.name}"`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not save custom theme', 'error');
    }
  };

  const handleLoadSavedTheme = (theme: ThemeRecord) => {
    const nextConfig = deriveAppearanceConfigFromTheme(theme);
    setPreviewAppearance(nextConfig);
    setRecommendedAccentHint(null);
    setOverrideNoticeVisible(false);
    toast(`Previewing "${theme.name}" — click Apply to commit`, 'info');
  };

  const saveDialog = useAccessibleDialog({
    open: saveDialogOpen,
    onClose: () => setSaveDialogOpen(false),
    onConfirm: handleSaveAsNewTheme,
    enterConfirms: true,
    allowCtrlEnterSubmit: true,
    cancelRef: saveCancelRef,
  });

  const confirmDialog = useAccessibleDialog({
    open: Boolean(confirmAction),
    onClose: () => setConfirmAction(null),
    onConfirm: async () => {
      if (!confirmAction) return;
      const fn = confirmAction.onConfirm;
      setConfirmAction(null);
      await fn();
    },
    enterConfirms: !confirmAction?.destructive,
    initialFocus: confirmAction?.destructive ? 'cancel' : 'primary',
    cancelRef: confirmCancelRef,
    primaryRef: confirmPrimaryRef,
  });

  const handleExportTheme = (theme: ThemeRecord) => {
    const payload = buildExportThemePayload(theme);
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${theme.name.replace(/[^a-zA-Z0-9_-]+/g, '_')}.procurator-theme.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast(`Exported "${theme.name}"`, 'success');
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const rawText = await file.text();
      const parsed = JSON.parse(rawText);
      const created = await importTheme(parsed);
      handleLoadSavedTheme(created);
      toast(`Imported "${created.name}" into your Saved Themes`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Invalid theme file — import rejected safely', 'error');
    } finally {
      e.target.value = '';
    }
  };

  const copyHex = (hex: string, label: string) => {
    navigator.clipboard?.writeText(hex).catch(() => {});
    toast(`Copied ${label} (${hex})`, 'info');
  };

  const renderActionPanel = (rail: boolean) => (
    <aside
      data-testid="appearance-action-panel"
      aria-label="Appearance actions"
      className={`pr-panel p-4 space-y-3 ${rail ? 'sticky top-4 self-start' : ''}`}
      style={{
        backgroundColor: 'var(--pr-panel-elevated-bg)',
        borderColor: isDirty ? 'var(--pr-accent-border)' : 'var(--pr-border)',
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold" style={{ color: 'var(--pr-heading)' }}>
          Theme Status
        </span>
        {isDirty ? (
          <span
            className="text-[10px] font-semibold px-2 py-0.5 rounded border whitespace-nowrap"
            style={{
              backgroundColor: 'var(--pr-accent-subtle-bg)',
              borderColor: 'var(--pr-accent-border)',
              color: 'var(--pr-link)',
            }}
          >
            Live Preview Draft
          </span>
        ) : (
          <span
            className="text-[10px] font-medium px-2 py-0.5 rounded border truncate max-w-[140px]"
            style={{
              backgroundColor: 'var(--pr-panel-alt-bg)',
              borderColor: 'var(--pr-border)',
              color: 'var(--pr-text-secondary)',
            }}
            title={activeTheme.name}
          >
            Saved · {activeTheme.name}
          </span>
        )}
      </div>

      {/* Compact current theme summary */}
      <div
        className="rounded-md border p-2.5 space-y-1.5 text-[11px]"
        style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}
      >
        <div className="flex items-center justify-between gap-2">
          <span style={{ color: 'var(--pr-text-secondary)' }}>Base</span>
          <span className="flex items-center gap-1.5 font-medium truncate" style={{ color: 'var(--pr-heading)' }}>
            <span
              className="w-3 h-3 rounded-sm border shrink-0"
              style={{ backgroundColor: draft.baseSeed, borderColor: 'var(--pr-border)' }}
            />
            <span className="truncate">
              {activeBasePreset ? activeBasePreset.name : `Custom (${draft.baseSeed})`}
            </span>
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span style={{ color: 'var(--pr-text-secondary)' }}>Accent</span>
          <span className="flex items-center gap-1.5 font-medium truncate" style={{ color: 'var(--pr-heading)' }}>
            <span
              className="w-3 h-3 rounded-full border shrink-0"
              style={{ backgroundColor: draft.accentSeed, borderColor: 'var(--pr-border)' }}
            />
            <span className="truncate">
              {activeAccentPreset ? activeAccentPreset.name : `Custom (${draft.accentSeed})`}
            </span>
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span style={{ color: 'var(--pr-text-secondary)' }}>Mode</span>
          <span className="font-mono-tabular" style={{ color: 'var(--pr-text-primary)' }}>
            {draft.appearanceMode.toUpperCase()} ({resolvedGlobal.resolvedMode})
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span style={{ color: 'var(--pr-text-secondary)' }}>Overrides</span>
          <span className="font-mono-tabular" style={{ color: 'var(--pr-text-primary)' }}>
            {overrideCounts.total}
          </span>
        </div>
      </div>

      {/* Action buttons — prominent Apply + Save / Update / Restore / Cancel */}
      <div className={rail ? 'flex flex-col gap-2' : 'flex flex-wrap items-center gap-2'}>
        <button
          type="button"
          onClick={handleApplyThemeCommit}
          disabled={!isDirty || applyingTheme}
          className={`pr-btn-accent text-xs px-3.5 py-2 justify-center disabled:opacity-45 ${rail ? 'w-full' : ''}`}
        >
          <Check size={13} /> {applyingTheme ? 'Applying...' : 'Apply'}
        </button>
        {activeSavedCustomTheme && isDirty && (
          <button
            type="button"
            onClick={handleUpdateActiveCustomTheme}
            disabled={applyingTheme}
            className={`pr-btn text-xs justify-center disabled:opacity-45 ${rail ? 'w-full' : ''}`}
          >
            <RefreshCw size={13} /> Update “{activeSavedCustomTheme.name}”
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            setSaveThemeName(
              activeBasePreset ? `${activeBasePreset.name} Custom` : 'Custom Adaptive Theme'
            );
            setSaveThemeDesc('');
            setSaveDialogOpen(true);
          }}
          className={`pr-btn text-xs justify-center ${rail ? 'w-full' : ''}`}
        >
          <Save size={13} /> Save as New Theme
        </button>
        <button
          type="button"
          onClick={() =>
            setConfirmAction({
              title: 'Restore Default Appearance?',
              message:
                'This resets your active workspace appearance to Obsidian + Ice Blue with default intensities and clears active global, module, and widget overrides. Saved custom themes in your library will not be deleted.',
              confirmLabel: 'Restore Defaults',
              destructive: true,
              onConfirm: async () => {
                const def = createDefaultAppearanceConfig();
                await commitAppearance(def, 'preset-obsidian');
                setRecommendedAccentHint(null);
                toast('Restored default Obsidian + Ice Blue appearance', 'info');
              },
            })
          }
          className={`pr-btn text-xs justify-center ${rail ? 'w-full' : ''}`}
        >
          <RotateCcw size={13} /> Restore Defaults
        </button>
        {isDirty && (
          <button
            type="button"
            onClick={() => {
              cancelAppearancePreview();
              setRecommendedAccentHint(null);
              toast('Preview cancelled — restored committed appearance', 'info');
            }}
            className={`pr-btn text-xs justify-center ${rail ? 'w-full' : ''}`}
          >
            <X size={13} /> Cancel
          </button>
        )}
      </div>
    </aside>
  );

  return (
    <div ref={layoutRootRef} className="space-y-5 pb-8 w-full min-w-0">
      {/* Normal Page Header (never floats over colour controls while scrolling) */}
      <div className="min-w-0">
        <h1 className="text-base font-semibold" style={{ color: 'var(--pr-heading)' }}>
          Appearance & Adaptive Colour Engine
        </h1>
        <p className="text-xs mt-0.5" style={{ color: 'var(--pr-text-secondary)' }}>
          Customize base surfaces, independent accent colour, perceptual OKLCH tonal scales, and 4-level overrides with live preview.
        </p>
      </div>

      {!useSideRail && renderActionPanel(false)}

      {/* Responsive Two-Column Desktop Layout: Left Editing Column (minmax(0,1fr)) + Dedicated Right Action Rail (264px) */}
      <div
        className={
          useSideRail
            ? 'grid grid-cols-[minmax(0,1fr)_264px] gap-5 items-start'
            : 'space-y-5'
        }
      >
        <div className="min-w-0 space-y-5" data-testid="appearance-editor-column">
      {/* CUSTOMIZATION MODE & CONTRAST BAR */}
      <section className="pr-panel p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
              Customization Scope & Accessibility
            </h2>
            <p className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
              Choose whether custom colours retheme the full workspace, update accents only, or lock manual token snapshots.
            </p>
          </div>
          <label className="flex items-center gap-2 text-xs cursor-pointer select-none" style={{ color: 'var(--pr-text-primary)' }}>
            <input
              type="checkbox"
              checked={Boolean(draft.highContrast)}
              onChange={(e) =>
                updateDraft((prev) => ({
                  ...prev,
                  highContrast: e.target.checked,
                  savedTokens: prev.customizationScope === 'manual' ? prev.savedTokens : undefined,
                }))
              }
            />
            High-Contrast Text & Borders
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {(
            [
              {
                id: 'adaptive-full' as ThemeCustomizationScope,
                label: 'Adaptive Full Theme',
                desc: 'Derives harmonious backgrounds, panels, borders, text, and accents from your chosen colours.',
              },
              {
                id: 'accent-only' as ThemeCustomizationScope,
                label: 'Accent Only',
                desc: 'Keeps neutral workspace surfaces and updates buttons, links, active tabs, focus rings, and highlights.',
              },
              {
                id: 'manual' as ThemeCustomizationScope,
                label: 'Advanced Manual',
                desc: 'Freezes current palette tokens for direct per-token editing without automatic regeneration.',
              },
            ] as const
          ).map((item) => {
            const active = effectiveScope === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleCustomizationScopeChange(item.id)}
                className="rounded-lg border p-2.5 text-left transition-colors space-y-0.5"
                style={{
                  backgroundColor: active ? 'var(--pr-accent-selected-bg)' : 'var(--pr-panel-alt-bg)',
                  borderColor: active ? 'var(--pr-accent)' : 'var(--pr-border)',
                }}
              >
                <div className="text-xs font-semibold flex items-center justify-between" style={{ color: 'var(--pr-heading)' }}>
                  <span>{item.label}</span>
                  {active && <Check size={12} style={{ color: 'var(--pr-accent)' }} />}
                </div>
                <div className="text-[11px] leading-snug" style={{ color: 'var(--pr-text-secondary)' }}>
                  {item.desc}
                </div>
              </button>
            );
          })}
        </div>

        {overrideNoticeVisible && overrideCounts.total > 0 && (
          <div
            className="rounded-md border px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
            style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-warning)' }}
          >
            <span className="flex items-center gap-1.5" style={{ color: 'var(--pr-text-primary)' }}>
              <AlertTriangle size={13} style={{ color: 'var(--pr-warning)' }} />
              {overrideCounts.total} manual token override{overrideCounts.total > 1 ? 's are' : ' is'} active and may mask parts of your new colour palette.
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setOverrideNoticeVisible(false)}
                className="pr-btn text-[11px] py-1 px-2"
              >
                Keep Overrides
              </button>
              <button
                type="button"
                onClick={() => {
                  updateDraft((prev) => ({
                    ...prev,
                    globalOverrides: {},
                    moduleOverrides: {},
                    widgetOverrides: {},
                    generationMode: 'automatic',
                    savedTokens: undefined,
                  }));
                  setOverrideNoticeVisible(false);
                  toast('Cleared manual overrides so the new palette applies cleanly', 'info');
                }}
                className="pr-btn-accent text-[11px] py-1 px-2.5"
              >
                Reset Overrides
              </button>
            </div>
          </div>
        )}
      </section>

      {/* SECTION 1: BASE THEME (6 IMMUTABLE BUILT-INS + 7TH CUSTOM ADAPTIVE THEME) */}
      <section className="pr-panel p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
              1. Base Theme
            </h2>
            <p className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
              Choose one of 6 calibrated built-in foundations or generate an entire adaptive theme from any custom seed colour. Changing base theme preserves your chosen accent.
            </p>
          </div>
          {recommendedAccentHint && (
            <button
              type="button"
              onClick={() => handleSelectAccentPreset(recommendedAccentHint.accentId)}
              className="pr-btn text-xs flex items-center gap-1.5"
              style={{ borderColor: 'var(--pr-accent-border)' }}
            >
              <span
                className="w-3 h-3 rounded-full border"
                style={{ backgroundColor: recommendedAccentHint.accentHex, borderColor: 'var(--pr-border)' }}
              />
              Use {recommendedAccentHint.baseName} recommended accent ({recommendedAccentHint.accentName})
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          {BASE_THEME_PRESETS.map((preset) => {
            const selected = draft.basePresetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => handleSelectBasePreset(preset.id)}
                className="rounded-lg border p-2.5 text-left transition-all flex flex-col gap-2"
                style={{
                  backgroundColor: selected ? 'var(--pr-accent-selected-bg)' : 'var(--pr-panel-alt-bg)',
                  borderColor: selected ? 'var(--pr-accent)' : 'var(--pr-border)',
                  boxShadow: selected ? '0 0 0 1px var(--pr-accent)' : undefined,
                }}
              >
                {/* Miniature App Preview */}
                <div
                  className="rounded border overflow-hidden h-14 flex flex-col"
                  style={{ backgroundColor: preset.appBg, borderColor: preset.border }}
                >
                  <div
                    className="h-3.5 px-1.5 flex items-center justify-between border-b"
                    style={{ backgroundColor: preset.headerBg, borderColor: preset.border }}
                  >
                    <span className="w-5 h-1.5 rounded-full" style={{ backgroundColor: preset.recommendedAccentHex }} />
                    <span className="flex gap-0.5">
                      <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: preset.textSecondary }} />
                      <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: preset.recommendedAccentHex }} />
                    </span>
                  </div>
                  <div className="flex-1 p-1.5 grid grid-cols-3 gap-1">
                    <div
                      className="col-span-2 rounded border p-1 flex flex-col justify-between"
                      style={{ backgroundColor: preset.panelBg, borderColor: preset.border }}
                    >
                      <span className="w-8 h-1 rounded" style={{ backgroundColor: preset.textPrimary }} />
                      <span className="w-12 h-1 rounded opacity-70" style={{ backgroundColor: preset.textSecondary }} />
                    </div>
                    <div
                      className="rounded border p-1 flex flex-col justify-end"
                      style={{ backgroundColor: preset.headerBg, borderColor: preset.border }}
                    >
                      <span className="w-full h-1.5 rounded" style={{ backgroundColor: preset.recommendedAccentHex }} />
                    </div>
                  </div>
                </div>

                <div className="flex items-start justify-between gap-1">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
                      <span className="truncate">{preset.name}</span>
                      {selected && <Check size={12} style={{ color: 'var(--pr-accent)' }} />}
                    </div>
                    <div className="text-[10px] font-mono-tabular" style={{ color: 'var(--pr-text-secondary)' }}>
                      {preset.appBg} · {preset.mode === 'light' ? 'Light' : 'Dark'}
                    </div>
                  </div>
                </div>
              </button>
            );
          })}

          {/* 7th Choice: Independent Custom Theme (exact sRGB colour + coordinated runtime theme) */}
          <div
            data-testid="custom-theme-card"
            data-selected={draft.basePresetId === 'custom' ? 'true' : 'false'}
            className="sm:col-span-2 lg:col-span-2 rounded-lg border p-3 text-left transition-all flex flex-col justify-between gap-2.5"
            style={{
              backgroundColor:
                draft.basePresetId === 'custom' ? 'var(--pr-accent-selected-bg)' : 'var(--pr-panel-alt-bg)',
              borderColor:
                draft.basePresetId === 'custom' ? 'var(--pr-focus-ring)' : 'var(--pr-border)',
              boxShadow:
                draft.basePresetId === 'custom' ? '0 0 0 1px var(--pr-focus-ring)' : undefined,
            }}
          >
            <div className="flex items-start justify-between gap-2">
              <button
                type="button"
                onClick={() => applyCustomThemeColor(rememberedCustomThemeHex)}
                className="flex items-center gap-2.5 text-left min-w-0 flex-1 cursor-pointer"
              >
                <span
                  className="w-9 h-9 rounded-full flex items-center justify-center shrink-0 border"
                  style={{
                    background:
                      'conic-gradient(from 0deg, #F43F5E, #FBBF24, #34D399, #00E5FF, #2979FF, #A78BFA, #F43F5E)',
                    borderColor: 'var(--pr-border)',
                  }}
                >
                  <span
                    data-testid="custom-theme-swatch"
                    className="w-6 h-6 rounded-full flex items-center justify-center border"
                    style={{
                      backgroundColor: rememberedCustomThemeHex,
                      borderColor: 'rgba(127,127,127,0.35)',
                    }}
                  >
                    <Palette
                      size={11}
                      style={{ color: '#FFFFFF', filter: 'drop-shadow(0 1px 1px rgba(0,0,0,0.75))' }}
                    />
                  </span>
                </span>
                <div className="min-w-0">
                  <div
                    className="text-xs font-semibold flex items-center gap-1.5"
                    style={{ color: 'var(--pr-heading)' }}
                  >
                    <span>Custom</span>
                    {draft.basePresetId === 'custom' && (
                      <Check size={12} style={{ color: 'var(--pr-link)' }} />
                    )}
                  </div>
                  <div className="text-[10px]" style={{ color: 'var(--pr-text-secondary)' }}>
                    Exact 24-bit HEX colour · coordinated surfaces, borders & highlights
                  </div>
                </div>
              </button>
              <button
                type="button"
                onClick={() => {
                  const rollback = previewAppearance ? cloneAppearance(previewAppearance) : null;
                  if (draft.basePresetId !== 'custom') {
                    applyCustomThemeColor(rememberedCustomThemeHex);
                  }
                  setPickerState({
                    kind: 'custom-theme',
                    title: 'Custom Theme Colour',
                    currentHex: rememberedCustomThemeHex,
                    rollbackDraft: rollback,
                  });
                }}
                className="pr-btn text-[11px] px-2.5 py-1 shrink-0"
              >
                <Wand2 size={12} /> Full Picker
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label
                className="flex items-center gap-1.5 px-2 py-1 rounded-md border cursor-pointer shrink-0"
                style={{
                  backgroundColor: 'var(--pr-input-bg)',
                  borderColor: 'var(--pr-input-border)',
                }}
                title="Pick any 24-bit sRGB colour"
              >
                <input
                  type="color"
                  aria-label="Custom theme colour picker"
                  value={rememberedCustomThemeHex.toLowerCase()}
                  onChange={(e) => {
                    setCustomThemeHexError(null);
                    setCustomThemeHexInput(e.target.value.toUpperCase());
                    applyCustomThemeColor(e.target.value);
                  }}
                  className="w-6 h-5 p-0 border-0 bg-transparent cursor-pointer"
                />
                <span className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                  Picker
                </span>
              </label>

              <input
                type="text"
                aria-label="Custom theme HEX colour"
                data-testid="custom-theme-hex-input"
                value={customThemeHexInput}
                onChange={(e) => handleCustomThemeHexInputChange(e.target.value)}
                onBlur={handleCustomThemeHexInputBlur}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleCustomThemeHexInputBlur();
                  }
                }}
                placeholder="#12B7A6"
                spellCheck={false}
                maxLength={7}
                className="pr-input font-mono-tabular text-xs py-1 px-2.5 w-28"
                style={{
                  borderColor: customThemeHexError ? 'var(--pr-error)' : undefined,
                }}
              />

              <button
                type="button"
                onClick={() => applyCustomThemeColor(rememberedCustomThemeHex)}
                className={`text-[11px] px-2.5 py-1 ${
                  draft.basePresetId === 'custom' ? 'pr-btn-accent' : 'pr-btn'
                }`}
              >
                {draft.basePresetId === 'custom' ? 'Custom Active' : 'Use Custom'}
              </button>
            </div>

            {customThemeHexError && (
              <div
                role="alert"
                className="text-[11px] flex items-center gap-1"
                style={{ color: 'var(--pr-error)' }}
              >
                <AlertTriangle size={11} className="shrink-0" />
                <span>{customThemeHexError}</span>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* SECTION 2: ACCENT COLOUR (8 BUILT-INS + 9TH CUSTOM ADAPTIVE ACCENT) */}
      <section className="pr-panel p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
              2. Accent Colour
            </h2>
            <p className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
              Independent of base theme — combine any of 8 built-in accents or any custom 24-bit colour with any base theme.
            </p>
          </div>
          <div className="flex items-center gap-2 text-[11px]">
            <span
              className="px-2.5 py-1 rounded font-semibold flex items-center gap-1.5"
              style={{
                backgroundColor: resolvedGlobal.resolvedTokens.accent,
                color: resolvedGlobal.resolvedTokens.accentForeground,
              }}
            >
              Active Button Ink
            </span>
            <span className="font-mono-tabular" style={{ color: 'var(--pr-text-secondary)' }}>
              Seed {draft.accentSeed}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {ACCENT_PRESETS.map((acc) => {
            const selected = draft.accentPresetId === acc.id;
            return (
              <button
                key={acc.id}
                type="button"
                onClick={() => handleSelectAccentPreset(acc.id)}
                className="flex flex-col items-center gap-1.5 px-2.5 py-2 rounded-lg border transition-all min-w-[82px]"
                style={{
                  backgroundColor: selected ? 'var(--pr-accent-selected-bg)' : 'var(--pr-panel-alt-bg)',
                  borderColor: selected ? 'var(--pr-accent)' : 'var(--pr-border)',
                }}
                title={`${acc.name} (${acc.hex})`}
              >
                <span
                  className="w-7 h-7 rounded-full flex items-center justify-center border"
                  style={{
                    backgroundColor: acc.hex,
                    borderColor: 'rgba(255,255,255,0.2)',
                    boxShadow: selected ? '0 0 0 2px var(--pr-panel-bg), 0 0 0 4px var(--pr-accent)' : undefined,
                  }}
                >
                  {selected && (
                    <Check size={13} style={{ color: resolvedGlobal.resolvedTokens.accentForeground }} />
                  )}
                </span>
                <span className="text-[11px] font-medium leading-tight" style={{ color: 'var(--pr-text-primary)' }}>
                  {acc.name}
                </span>
                <span className="text-[9px] font-mono-tabular" style={{ color: 'var(--pr-text-muted)' }}>
                  {acc.hex}
                </span>
              </button>
            );
          })}

          {/* 9th Option: Custom Adaptive Accent */}
          <div
            data-testid="custom-accent-card"
            data-selected={draft.accentPresetId === 'custom' ? 'true' : 'false'}
            className="flex flex-col gap-1.5 px-3 py-2 rounded-lg border transition-all min-w-[200px]"
            style={{
              backgroundColor:
                draft.accentPresetId === 'custom' ? 'var(--pr-accent-selected-bg)' : 'var(--pr-panel-alt-bg)',
              borderColor:
                draft.accentPresetId === 'custom' ? 'var(--pr-focus-ring)' : 'var(--pr-border)',
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => applyCustomAccentColor(rememberedCustomAccentHex)}
                className="flex items-center gap-2 text-left cursor-pointer"
              >
                <span
                  className="w-7 h-7 rounded-full p-[2px] flex items-center justify-center shrink-0"
                  style={{
                    background:
                      'conic-gradient(from 0deg, #F43F5E, #FBBF24, #34D399, #00E5FF, #2979FF, #A78BFA, #F43F5E)',
                  }}
                >
                  <span
                    className="w-full h-full rounded-full flex items-center justify-center"
                    style={{ backgroundColor: rememberedCustomAccentHex }}
                  >
                    {draft.accentPresetId === 'custom' ? (
                      <Check size={12} style={{ color: resolvedGlobal.resolvedTokens.accentForeground }} />
                    ) : (
                      <Palette size={11} style={{ color: '#FFFFFF', filter: 'drop-shadow(0 1px 1px rgba(0,0,0,0.65))' }} />
                    )}
                  </span>
                </span>
                <div>
                  <div className="text-[11px] font-semibold leading-tight" style={{ color: 'var(--pr-heading)' }}>
                    Custom Accent
                  </div>
                  <div className="text-[9px] font-mono-tabular" style={{ color: 'var(--pr-text-muted)' }}>
                    {rememberedCustomAccentHex}
                  </div>
                </div>
              </button>
              <button
                type="button"
                onClick={() => {
                  const rollback = previewAppearance ? cloneAppearance(previewAppearance) : null;
                  if (draft.accentPresetId !== 'custom') {
                    applyCustomAccentColor(rememberedCustomAccentHex);
                  }
                  setPickerState({
                    kind: 'accent-seed',
                    title: 'Custom Accent Colour',
                    currentHex: rememberedCustomAccentHex,
                    rollbackDraft: rollback,
                  });
                }}
                className="pr-btn text-[10px] py-0.5 px-2"
              >
                Picker
              </button>
            </div>
            <div className="flex items-center gap-1.5">
              <input
                type="color"
                aria-label="Custom accent colour picker"
                value={rememberedCustomAccentHex.toLowerCase()}
                onChange={(e) => {
                  setCustomAccentHexError(null);
                  setCustomAccentHexInput(e.target.value.toUpperCase());
                  applyCustomAccentColor(e.target.value);
                }}
                className="w-7 h-6 p-0 border rounded cursor-pointer bg-transparent shrink-0"
                style={{ borderColor: 'var(--pr-input-border)' }}
              />
              <input
                type="text"
                aria-label="Custom accent HEX colour"
                data-testid="custom-accent-hex-input"
                value={customAccentHexInput}
                onChange={(e) => handleCustomAccentHexInputChange(e.target.value)}
                onBlur={handleCustomAccentHexInputBlur}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleCustomAccentHexInputBlur();
                  }
                }}
                placeholder="#12B7A6"
                spellCheck={false}
                maxLength={7}
                className="pr-input font-mono-tabular text-[11px] py-0.5 px-2 w-24"
                style={{ borderColor: customAccentHexError ? 'var(--pr-error)' : undefined }}
              />
            </div>
            {customAccentHexError && (
              <div role="alert" className="text-[10px]" style={{ color: 'var(--pr-error)' }}>
                {customAccentHexError}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* SECTION 3: ADAPTIVE COLOUR ENGINE CONTROLS & TONAL SCALES */}
      <section className="pr-panel p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
              <Sliders size={14} style={{ color: 'var(--pr-accent)' }} />
              3. Adaptive Colour Engine (OKLCH)
            </h2>
            <p className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
              Deterministic perceptual colour generation with automatic contrast protection and independent base/accent tonal scales.
            </p>
          </div>
          <button
            type="button"
            onClick={handleRegenerateFromSeeds}
            className="pr-btn text-xs"
            title="Regenerate derived tokens from active seeds while preserving your overrides"
          >
            <RefreshCw size={12} /> Regenerate Palette
          </button>
        </div>

        {/* Appearance Mode & Generation Mode */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <div className="text-xs font-medium flex items-center justify-between" style={{ color: 'var(--pr-text-secondary)' }}>
              <span>Appearance Mode</span>
              <span className="text-[11px] font-mono-tabular" style={{ color: 'var(--pr-link)' }}>
                Resolved: {resolvedGlobal.resolvedMode === 'dark' ? 'Dark' : 'Light'}
                {draft.appearanceMode === 'system' ? ` (OS: ${systemPrefersDark ? 'Dark' : 'Light'})` : ''}
              </span>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {(
                [
                  ['dark', 'Dark', Moon],
                  ['light', 'Light', Sun],
                  ['system', 'System', Monitor],
                  ['auto', 'Auto', Sparkles],
                ] as Array<[AppearanceMode, string, React.FC<{ size?: number }>]>
              ).map(([modeId, label, Icon]) => {
                const active = draft.appearanceMode === modeId;
                return (
                  <button
                    key={modeId}
                    type="button"
                    onClick={() => updateDraft((p) => ({ ...p, appearanceMode: modeId }))}
                    className="px-2.5 py-2 rounded border text-xs font-medium flex items-center justify-center gap-1.5 transition-colors"
                    style={{
                      backgroundColor: active ? 'var(--pr-accent)' : 'var(--pr-panel-alt-bg)',
                      borderColor: active ? 'var(--pr-accent)' : 'var(--pr-border)',
                      color: active ? 'var(--pr-accent-fg)' : 'var(--pr-text-primary)',
                    }}
                  >
                    <Icon size={12} /> {label}
                  </button>
                );
              })}
            </div>
            <p className="text-[10px]" style={{ color: 'var(--pr-text-muted)' }}>
              Auto selects Light when base seed OKLCH lightness ≥ 0.68, otherwise Dark. System follows your OS dark/light preference live.
            </p>
          </div>

          <div className="space-y-1.5">
            <div className="text-xs font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
              Generation Mode
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  ['automatic', 'Automatic'],
                  ['automatic-with-overrides', 'Auto + Overrides'],
                  ['manual', 'Fully Manual'],
                ] as Array<[GenerationMode, string]>
              ).map(([gMode, label]) => {
                const active = draft.generationMode === gMode;
                return (
                  <button
                    key={gMode}
                    type="button"
                    onClick={() => handleGenerationModeChange(gMode)}
                    className="px-2.5 py-2 rounded border text-xs font-medium transition-colors"
                    style={{
                      backgroundColor: active ? 'var(--pr-accent)' : 'var(--pr-panel-alt-bg)',
                      borderColor: active ? 'var(--pr-accent)' : 'var(--pr-border)',
                      color: active ? 'var(--pr-accent-fg)' : 'var(--pr-text-primary)',
                    }}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
            <p className="text-[10px]" style={{ color: 'var(--pr-text-muted)' }}>
              Auto + Overrides preserves all Global/Module/Widget overrides whenever seeds or sliders change. Fully Manual freezes tokens until you edit or click Regenerate.
            </p>
          </div>
        </div>

        {/* 4 Independent Intensity Sliders (0–100%) */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t" style={{ borderColor: 'var(--pr-divider)' }}>
          {(
            [
              [
                'themeColorIntensity',
                'Theme Colour Intensity',
                'Controls how strongly the base hue tints panels, sidebars, and headers.',
              ],
              [
                'accentIntensity',
                'Accent Intensity',
                'Controls interactive accent chroma and vividness across buttons and highlights.',
              ],
              [
                'surfaceContrast',
                'Surface Contrast',
                'Adjusts depth separation between app background, cards, elevated surfaces, and borders.',
              ],
              [
                'neutralization',
                'Neutralization',
                'Pulls structural surfaces toward calm neutral grey (scales effective surface chroma down by up to 85%).',
              ],
            ] as Array<[keyof IntensityControls, string, string]>
          ).map(([key, label, hint]) => (
            <div key={key} className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium" style={{ color: 'var(--pr-heading)' }}>
                  {label}
                </span>
                <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--pr-link)' }}>
                  {sliderDraft[key]}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={sliderDraft[key]}
                onChange={(e) => handleSliderChange(key, Number(e.target.value))}
                className="w-full accent-[var(--pr-accent)]"
                aria-label={label}
              />
              <div className="text-[10px]" style={{ color: 'var(--pr-text-muted)' }}>
                {hint}
              </div>
            </div>
          ))}
        </div>

        {/* Automatic Tonal Scales (50–950) */}
        <div className="pt-2 border-t space-y-3" style={{ borderColor: 'var(--pr-divider)' }}>
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold" style={{ color: 'var(--pr-heading)' }}>
              Automatic Tonal Scales (50 – 950)
            </span>
            <button
              type="button"
              onClick={() => setShowTonalScales((v) => !v)}
              className="text-[11px] font-medium"
              style={{ color: 'var(--pr-link)' }}
            >
              {showTonalScales ? 'Hide Swatches' : 'Show Swatches'}
            </button>
          </div>
          {showTonalScales && (
            <div className="space-y-3">
              {[
                { title: 'Base Tonal Scale', swatches: resolvedGlobal.baseScale },
                { title: 'Accent Tonal Scale', swatches: resolvedGlobal.accentScale },
              ].map((scale) => (
                <div key={scale.title} className="space-y-1.5">
                  <div className="text-[11px] font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                    {scale.title}
                  </div>
                  <div className="grid grid-cols-11 gap-1">
                    {scale.swatches.map((sw) => (
                      <button
                        key={sw.step}
                        type="button"
                        onClick={() => copyHex(sw.hex, `${scale.title} ${sw.step} (${sw.name})`)}
                        title={`${sw.step} · ${sw.name} (${sw.hex}) — Click to copy`}
                        className="group flex flex-col items-center gap-1 text-center"
                      >
                        <span
                          className="w-full h-8 rounded border transition-transform group-hover:scale-105"
                          style={{ backgroundColor: sw.hex, borderColor: 'var(--pr-border)' }}
                        />
                        <span className="text-[9px] font-semibold font-mono-tabular" style={{ color: 'var(--pr-text-primary)' }}>
                          {sw.step}
                        </span>
                        <span className="text-[8px] font-mono-tabular truncate w-full" style={{ color: 'var(--pr-text-muted)' }}>
                          {sw.hex}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* SECTION 4: LIVE PREVIEW */}
      <AppearanceLivePreview
        config={draft}
        resolved={resolvedGlobal}
        currentResolved={resolvedCommitted}
        systemPrefersDark={systemPrefersDark}
      />

      {/* SECTION 5: INDIVIDUAL COLOUR CUSTOMIZATION (4-LEVEL INHERITANCE + CONTRAST GUARD) */}
      <section className="pr-panel p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
              <Layers size={14} style={{ color: 'var(--pr-accent)' }} />
              4. Individual Colour Customization (4-Level Overrides)
            </h2>
            <p className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
              Precedence: Widget Override &gt; Module Override &gt; Global Override &gt; Generated / Preset Token.
            </p>
          </div>
          {overrideCounts.total > 0 && (
            <button
              type="button"
              onClick={() =>
                setConfirmAction({
                  title: 'Clear All Overrides?',
                  message: `This removes all ${overrideCounts.total} Global, Module, and Widget colour overrides and reverts them to generated/preset values.`,
                  confirmLabel: 'Reset All Overrides',
                  destructive: true,
                  onConfirm: () => {
                    updateDraft((prev) => ({
                      ...prev,
                      globalOverrides: {},
                      moduleOverrides: {},
                      widgetOverrides: {},
                    }));
                    toast('Cleared all colour overrides', 'info');
                  },
                })
              }
              className="pr-btn text-xs"
              style={{ color: 'var(--pr-warning)' }}
            >
              <RotateCcw size={12} /> Reset All Overrides ({overrideCounts.total})
            </button>
          )}
        </div>

        {/* Contrast Health Strip */}
        <div
          className="rounded-md border p-3 space-y-2"
          style={{
            backgroundColor: 'var(--pr-panel-alt-bg)',
            borderColor: failingContrastCount > 0 ? 'var(--pr-warning)' : 'var(--pr-border)',
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
              {failingContrastCount > 0 ? (
                <AlertTriangle size={13} style={{ color: 'var(--pr-warning)' }} />
              ) : (
                <CheckCircle2 size={13} style={{ color: 'var(--pr-success)' }} />
              )}
              WCAG 2.1 Contrast Guard ({contrastChecks.length - failingContrastCount}/{contrastChecks.length} pairs pass AA)
            </span>
            <span className="text-[10px]" style={{ color: 'var(--pr-text-secondary)' }}>
              Non-destructive — warns and offers one-click accessible alternatives
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {contrastChecks.map((chk) => (
              <div
                key={chk.id}
                className="px-2.5 py-1.5 rounded border flex items-center justify-between gap-2 text-[11px]"
                style={{
                  backgroundColor: 'var(--pr-panel-bg)',
                  borderColor: chk.passes ? 'var(--pr-border)' : 'var(--pr-warning)',
                }}
              >
                <div className="min-w-0">
                  <div className="truncate font-medium" style={{ color: 'var(--pr-text-primary)' }}>
                    {chk.label}
                  </div>
                  <div
                    className="text-[10px] font-mono-tabular"
                    style={{ color: chk.passes ? 'var(--pr-success)' : 'var(--pr-warning)' }}
                  >
                    {chk.ratio.toFixed(2)}:1 {chk.passes ? 'AA OK' : `< ${chk.target}:1`}
                  </div>
                </div>
                {!chk.passes && chk.suggestionHex && (
                  <button
                    type="button"
                    onClick={() => {
                      handleApplyTokenOverride(chk.fgKey, chk.suggestionHex!);
                      toast(`Applied accessible suggestion ${chk.suggestionHex} to ${chk.label}`, 'success');
                    }}
                    className="pr-btn text-[10px] px-2 py-1 shrink-0"
                  >
                    Fix
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Scope Selector & Search */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {(
              [
                ['global', `Global (${overrideCounts.globalCount})`],
                ['module', `Module (${overrideCounts.moduleCount})`],
                ['widget', `Widget (${overrideCounts.widgetCount})`],
              ] as Array<[EditorScope, string]>
            ).map(([sc, lbl]) => (
              <button
                key={sc}
                type="button"
                onClick={() => setScope(sc)}
                className="px-2.5 py-1.5 rounded border text-xs font-medium transition-colors"
                style={{
                  backgroundColor: scope === sc ? 'var(--pr-accent)' : 'var(--pr-panel-alt-bg)',
                  borderColor: scope === sc ? 'var(--pr-accent)' : 'var(--pr-border)',
                  color: scope === sc ? 'var(--pr-accent-fg)' : 'var(--pr-text-primary)',
                }}
              >
                {lbl}
              </button>
            ))}

            {scope === 'module' && (
              <>
                <select
                  value={scopeModule}
                  onChange={(e) => setScopeModule(e.target.value as ModuleId)}
                  className="pr-input text-xs py-1.5"
                >
                  {Object.entries(MODULE_LABELS).map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </select>
                {Object.keys(draft.moduleOverrides[scopeModule] || {}).length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      updateDraft((prev) => {
                        const copy = { ...prev.moduleOverrides };
                        delete copy[scopeModule];
                        return { ...prev, moduleOverrides: copy };
                      })
                    }
                    className="pr-btn text-[11px] py-1"
                  >
                    Reset {MODULE_LABELS[scopeModule]}
                  </button>
                )}
              </>
            )}

            {scope === 'widget' && (
              <>
                <select
                  value={scopeWidget}
                  onChange={(e) => setScopeWidget(e.target.value)}
                  className="pr-input text-xs py-1.5"
                >
                  {HOME_WIDGET_IDS.map((wid) => (
                    <option key={wid} value={wid}>
                      {HOME_WIDGET_LABELS[wid] || wid}
                    </option>
                  ))}
                </select>
                {Object.keys(draft.widgetOverrides[scopeWidget] || {}).length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      updateDraft((prev) => {
                        const copy = { ...prev.widgetOverrides };
                        delete copy[scopeWidget];
                        return { ...prev, widgetOverrides: copy };
                      })
                    }
                    className="pr-btn text-[11px] py-1"
                  >
                    Reset {HOME_WIDGET_LABELS[scopeWidget] || scopeWidget}
                  </button>
                )}
              </>
            )}
          </div>

          <div className="relative">
            <Search
              size={12}
              className="absolute left-2.5 top-1/2 -translate-y-1/2"
              style={{ color: 'var(--pr-placeholder)' }}
            />
            <input
              type="text"
              value={tokenSearch}
              onChange={(e) => setTokenSearch(e.target.value)}
              placeholder="Filter 68 tokens..."
              className="pr-input pl-7 pr-2.5 py-1.5 text-xs w-48"
            />
          </div>
        </div>

        {/* Categorized Token Swatch Grid */}
        <div className="space-y-4 max-h-[540px] overflow-y-auto pr-1">
          {tokenGroups.map(([groupName, metas]) => (
            <div key={groupName} className="space-y-2">
              <div
                className="text-[11px] font-semibold uppercase tracking-wider sticky top-0 py-1 z-10"
                style={{ color: 'var(--pr-text-secondary)', backgroundColor: 'var(--pr-panel-bg)' }}
              >
                {groupName}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {metas.map((meta) => {
                  const currentVal = resolvedScoped.resolvedTokens[meta.key];
                  const origin = getTokenOrigin(
                    draft,
                    meta.key,
                    scope === 'module' ? scopeModule : scope === 'widget' ? 'home' : undefined,
                    scope === 'widget' ? scopeWidget : undefined
                  );
                  const overriddenAtCurrentScope =
                    (scope === 'global' && Boolean(draft.globalOverrides[meta.key])) ||
                    (scope === 'module' && Boolean(draft.moduleOverrides[scopeModule]?.[meta.key])) ||
                    (scope === 'widget' && Boolean(draft.widgetOverrides[scopeWidget]?.[meta.key]));

                  return (
                    <div
                      key={meta.key}
                      className="px-2.5 py-2 rounded border flex items-center justify-between gap-2 transition-colors"
                      style={{
                        borderColor: overriddenAtCurrentScope ? 'var(--pr-accent)' : 'var(--pr-border)',
                        backgroundColor: 'var(--pr-panel-alt-bg)',
                      }}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setPickerState({
                            kind: 'token',
                            tokenKey: meta.key,
                            title: `${meta.label} (${scope})`,
                            currentHex: currentVal,
                            rollbackDraft: previewAppearance ? cloneAppearance(previewAppearance) : null,
                          })
                        }
                        className="flex items-center gap-2.5 min-w-0 flex-1 text-left"
                      >
                        <span
                          className="w-6 h-6 rounded-full border shrink-0"
                          style={{ backgroundColor: currentVal, borderColor: 'var(--pr-border)' }}
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-medium truncate" style={{ color: 'var(--pr-heading)' }}>
                            {meta.label}
                          </div>
                          <div className="flex items-center gap-1.5 text-[10px] font-mono-tabular" style={{ color: 'var(--pr-text-secondary)' }}>
                            <span>{currentVal}</span>
                            <span
                              className="px-1 rounded text-[9px] font-sans"
                              style={{
                                backgroundColor:
                                  origin === 'preset' || origin === 'generated'
                                    ? 'var(--pr-panel-bg)'
                                    : 'var(--pr-accent-subtle-bg)',
                                color:
                                  origin === 'preset' || origin === 'generated'
                                    ? 'var(--pr-text-muted)'
                                    : 'var(--pr-link)',
                              }}
                            >
                              {ORIGIN_BADGE_LABELS[origin] || origin}
                            </span>
                          </div>
                        </div>
                      </button>

                      {overriddenAtCurrentScope && (
                        <button
                          type="button"
                          onClick={() => handleResetTokenOverride(meta.key)}
                          className="p-1 rounded hover:opacity-100 opacity-75 shrink-0"
                          title="Reset this token to inherited value"
                          aria-label={`Reset ${meta.label}`}
                        >
                          <RotateCcw size={12} style={{ color: 'var(--pr-text-secondary)' }} />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* SECTION 6: TYPOGRAPHY & INTERFACE DENSITY */}
      <section className="pr-panel p-4 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
        <div>
          <label className="block mb-1 font-medium" style={{ color: 'var(--pr-heading)' }}>
            Font Size Scale
          </label>
          <select
            value={preferences.fontSize}
            onChange={(e) => updatePreferences({ fontSize: e.target.value as AppPreferences['fontSize'] })}
            className="pr-input w-full"
          >
            <option value="compact">Compact</option>
            <option value="normal">Normal</option>
            <option value="comfortable">Comfortable</option>
          </select>
        </div>
        <div>
          <label className="block mb-1 font-medium" style={{ color: 'var(--pr-heading)' }}>
            Interface Density
          </label>
          <select
            value={preferences.density}
            onChange={(e) => updatePreferences({ density: e.target.value as AppPreferences['density'] })}
            className="pr-input w-full"
          >
            <option value="compact">Compact</option>
            <option value="normal">Normal</option>
            <option value="comfortable">Comfortable</option>
          </select>
        </div>
      </section>

      {/* SECTION 7: SAVED THEMES LIBRARY & IMPORT / EXPORT */}
      <section className="pr-panel p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
              5. Saved Themes & JSON Import / Export
            </h2>
            <p className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
              Built-in presets are immutable. Duplicate any preset or save your current setup to create custom themes.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={async () => {
                await restoreBuiltinThemes();
                toast('Verified & restored all 6 built-in preset themes', 'info');
              }}
              className="pr-btn text-xs"
            >
              <RotateCcw size={12} /> Restore Built-in Presets
            </button>
            <button
              type="button"
              onClick={() => importFileRef.current?.click()}
              className="pr-btn text-xs"
            >
              <Upload size={12} /> Import Theme JSON
            </button>
            <input
              ref={importFileRef}
              type="file"
              accept=".json"
              className="hidden"
              onChange={handleImportFile}
            />
          </div>
        </div>

        {/* Custom Themes */}
        <div className="space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--pr-text-secondary)' }}>
            Custom Themes ({customThemes.length})
          </div>
          {customThemes.length === 0 ? (
            <div
              className="text-xs px-3 py-4 rounded border text-center"
              style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
            >
              No custom saved themes yet. Customize any base or accent above and click <strong>Save as New Theme</strong>, or import a validated theme JSON file.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {customThemes.map((t) => {
                const isActive = t.id === activeTheme.id;
                const isRenaming = renamingId === t.id;
                return (
                  <div
                    key={t.id}
                    className="p-3 rounded-lg border flex flex-col gap-2"
                    style={{
                      backgroundColor: 'var(--pr-panel-alt-bg)',
                      borderColor: isActive ? 'var(--pr-accent)' : 'var(--pr-border)',
                    }}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <span
                          className="w-6 h-6 rounded-full border shrink-0 flex items-center justify-center"
                          style={{ backgroundColor: t.tokens.appBg, borderColor: t.tokens.accent }}
                        >
                          <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: t.tokens.accent }} />
                        </span>
                        <div className="min-w-0 flex-1">
                          {isRenaming ? (
                            <div className="flex items-center gap-1">
                              <input
                                value={renameText}
                                onChange={(e) => setRenameText(e.target.value)}
                                className="pr-input text-xs py-0.5 px-1.5 flex-1"
                                autoFocus
                              />
                              <button
                                type="button"
                                onClick={async () => {
                                  if (renameText.trim()) {
                                    await saveTheme({ ...t, name: renameText.trim() });
                                    toast('Theme renamed', 'success');
                                  }
                                  setRenamingId(null);
                                }}
                                className="pr-btn text-[10px] py-0.5 px-1.5"
                              >
                                Save
                              </button>
                            </div>
                          ) : (
                            <div className="text-xs font-semibold truncate" style={{ color: 'var(--pr-heading)' }}>
                              {t.name}
                            </div>
                          )}
                          <div className="text-[10px] truncate" style={{ color: 'var(--pr-text-secondary)' }}>
                            {t.description || `${t.mode === 'light' ? 'Light' : 'Dark'} · ${t.algorithmVersion || 'oklch-v1'}`}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => toggleFavouriteTheme(t)}
                        className="p-1 rounded"
                        title={t.isFavourite ? 'Remove from favourites' : 'Mark as favourite'}
                      >
                        <Heart
                          size={13}
                          fill={t.isFavourite ? 'currentColor' : 'none'}
                          style={{ color: t.isFavourite ? 'var(--pr-accent)' : 'var(--pr-text-muted)' }}
                        />
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t" style={{ borderColor: 'var(--pr-divider)' }}>
                      <button type="button" onClick={() => handleLoadSavedTheme(t)} className="pr-btn text-[11px] py-1 px-2">
                        Preview
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            const cfg = deriveAppearanceConfigFromTheme(t);
                            await commitAppearance(cfg, t.id);
                            toast(`Applied "${t.name}"`, 'success');
                          } catch (err) {
                            toast(err instanceof Error ? err.message : 'Could not apply saved theme', 'error');
                          }
                        }}
                        className="pr-btn text-[11px] py-1 px-2"
                      >
                        <Check size={11} /> Apply
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRenamingId(t.id);
                          setRenameText(t.name);
                        }}
                        className="pr-btn text-[11px] py-1 px-2"
                        title="Rename"
                      >
                        <Edit3 size={11} />
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const dup = await duplicateTheme(t);
                          toast(`Duplicated as "${dup.name}"`, 'success');
                        }}
                        className="pr-btn text-[11px] py-1 px-2"
                        title="Duplicate"
                      >
                        <Copy size={11} />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleExportTheme(t)}
                        className="pr-btn text-[11px] py-1 px-2"
                        title="Export JSON"
                      >
                        <Download size={11} />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmAction({
                            title: `Delete "${t.name}"?`,
                            message: 'This permanently deletes the custom theme from your local library.',
                            confirmLabel: 'Delete Theme',
                            destructive: true,
                            onConfirm: async () => {
                              await deleteTheme(t.id);
                              toast(`Deleted "${t.name}"`, 'info');
                            },
                          })
                        }
                        className="pr-btn text-[11px] py-1 px-2 ml-auto"
                        style={{ color: 'var(--pr-error)' }}
                        title="Delete"
                      >
                        <Trash2 size={11} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Built-in Immutable Presets List */}
        <div className="space-y-2 pt-2 border-t" style={{ borderColor: 'var(--pr-divider)' }}>
          <div className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--pr-text-secondary)' }}>
            Built-in Presets (Immutable · {builtinThemes.length})
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {(builtinThemes.length > 0 ? builtinThemes : BUILTIN_THEMES).map((t) => (
              <div
                key={t.id}
                className="px-3 py-2 rounded border flex items-center justify-between gap-2"
                style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="w-4 h-4 rounded-full border shrink-0"
                    style={{ backgroundColor: t.tokens.appBg, borderColor: t.tokens.accent }}
                  />
                  <span className="text-xs font-medium truncate" style={{ color: 'var(--pr-heading)' }}>
                    {t.name}
                  </span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => toggleFavouriteTheme(t)}
                    className="p-1 rounded"
                    title="Toggle favourite"
                  >
                    <Heart
                      size={12}
                      fill={t.isFavourite ? 'currentColor' : 'none'}
                      style={{ color: t.isFavourite ? 'var(--pr-accent)' : 'var(--pr-text-muted)' }}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const dup = await duplicateTheme(t, `${t.name} Custom`);
                      handleLoadSavedTheme(dup);
                      toast(`Duplicated built-in preset as "${dup.name}"`, 'success');
                    }}
                    className="pr-btn text-[10px] py-0.5 px-2"
                    title="Duplicate to create editable custom theme"
                  >
                    <Copy size={10} /> Duplicate
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportTheme(t)}
                    className="pr-btn text-[10px] py-0.5 px-1.5"
                    title="Export JSON"
                  >
                    <Download size={10} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* PROCURATOR COMPLETE HEXAGONAL COLOUR PICKER MODAL */}
      <HexColorPickerModal
        open={Boolean(pickerState)}
        title={pickerState?.title || 'Choose Colour'}
        currentColor={pickerState?.currentHex || '#90B5E8'}
        allowAlpha={pickerState?.kind === 'token'}
        defaultTab={pickerState?.kind === 'token' ? 'standard' : 'custom'}
        onLiveChange={(hex) => {
          if (!pickerState) return;
          if (pickerState.kind === 'custom-theme') {
            applyCustomThemeColor(hex);
          } else if (pickerState.kind === 'accent-seed') {
            applyCustomAccentColor(hex);
          } else {
            handleApplyTokenOverride(pickerState.tokenKey, hex);
          }
        }}
        onCancel={() => {
          if (pickerState) {
            setPreviewAppearance(pickerState.rollbackDraft);
          }
          setPickerState(null);
        }}
        onReset={
          pickerState?.kind === 'token'
            ? () => {
                handleResetTokenOverride(pickerState.tokenKey);
                setPickerState(null);
              }
            : undefined
        }
        onApply={(hex) => {
          if (!pickerState) return;
          if (pickerState.kind === 'custom-theme') {
            applyCustomThemeColor(hex);
          } else if (pickerState.kind === 'accent-seed') {
            applyCustomAccentColor(hex);
          } else {
            handleApplyTokenOverride(pickerState.tokenKey, hex);
          }
          setPickerState(null);
        }}
      />
        </div>

        {useSideRail && renderActionPanel(true)}
      </div>

      {/* SAVE AS NEW THEME MODAL */}
      {saveDialogOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 pr-modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSaveDialogOpen(false);
          }}
        >
          <div
            ref={saveDialog.containerRef}
            role="dialog"
            aria-modal="true"
            aria-label="Save as New Custom Theme"
            tabIndex={-1}
            className="w-full max-w-md pr-modal-panel p-5 space-y-4 focus:outline-none"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                Save as New Custom Theme
              </h3>
              <button type="button" onClick={() => setSaveDialogOpen(false)} className="pr-icon-btn">
                <X size={14} />
              </button>
            </div>
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                void saveDialog.runConfirm();
              }}
            >
              <div className="space-y-3 text-xs">
                <div>
                  <label className="block mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    Theme Name
                  </label>
                  <input
                    value={saveThemeName}
                    onChange={(e) => setSaveThemeName(e.target.value)}
                    placeholder="e.g. Forest Cyan Focus"
                    className="pr-input w-full"
                    autoFocus
                  />
                </div>
                <div>
                  <label className="block mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    Description (Optional)
                  </label>
                  <input
                    value={saveThemeDesc}
                    onChange={(e) => setSaveThemeDesc(e.target.value)}
                    placeholder="Short note about this palette..."
                    className="pr-input w-full"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  ref={saveCancelRef}
                  type="button"
                  onClick={() => setSaveDialogOpen(false)}
                  className="pr-btn text-xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saveDialog.submitting}
                  className="pr-btn-accent text-xs px-4 disabled:opacity-50"
                >
                  Save & Apply
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CONFIRMATION DIALOG FOR DESTRUCTIVE ACTIONS */}
      {confirmAction && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 pr-modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget && !confirmDialog.submitting) setConfirmAction(null);
          }}
        >
          <div
            ref={confirmDialog.containerRef}
            role="alertdialog"
            aria-modal="true"
            aria-label={confirmAction.title}
            tabIndex={-1}
            className="w-full max-w-md pr-modal-panel p-5 space-y-4 focus:outline-none"
          >
            <h3 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
              {confirmAction.title}
            </h3>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--pr-text-secondary)' }}>
              {confirmAction.message}
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                ref={confirmCancelRef}
                type="button"
                onClick={() => setConfirmAction(null)}
                disabled={confirmDialog.submitting}
                className="pr-btn text-xs"
              >
                Cancel
              </button>
              <button
                ref={confirmPrimaryRef}
                type="button"
                onClick={() => void confirmDialog.runConfirm()}
                disabled={confirmDialog.submitting}
                className="pr-btn text-xs px-3.5 disabled:opacity-50"
                style={{
                  backgroundColor: confirmAction.destructive ? 'var(--pr-error)' : 'var(--pr-accent)',
                  color: confirmAction.destructive ? '#FFFFFF' : 'var(--pr-accent-fg)',
                  borderColor: 'transparent',
                }}
              >
                {confirmAction.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
