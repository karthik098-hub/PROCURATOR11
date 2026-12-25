import React, { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Heart, Pipette, Search, Trash2, X } from 'lucide-react';
import {
  ALL_NAMED_SWATCHES,
  describeColorName,
  GRAYSCALE_SWATCHES,
  HEX_SPECTRUM_SWATCHES,
  hexToRgb,
  hslToRgb,
  normalizeHex,
  rgbToHex,
  rgbToHsl,
  searchSwatches,
  VIBRANT_SWATCHES,
  type NamedColorSwatch,
} from '../../shared/colors';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog';
import { useProcurator } from '../context/ProcuratorContext';

import { normalizeStrictSixDigitHex } from '../../shared/adaptiveColorEngine';

interface HexColorPickerModalProps {
  open: boolean;
  title: string;
  currentColor: string;
  allowAlpha?: boolean;
  defaultTab?: PickerTab;
  onLiveChange?: (hex: string) => void;
  onApply: (hex: string, name: string) => void;
  onCancel: () => void;
  onReset?: () => void;
}

type PickerTab = 'standard' | 'vibrant' | 'custom' | 'favourites';

export const HexColorPickerModal: React.FC<HexColorPickerModalProps> = ({
  open,
  title,
  currentColor,
  allowAlpha = true,
  defaultTab = 'standard',
  onLiveChange,
  onApply,
  onCancel,
  onReset,
}) => {
  const { favouriteColors, addFavouriteColor, removeFavouriteColor, recentColors, recordRecentColor, toast } =
    useProcurator();

  const [tab, setTab] = useState<PickerTab>(defaultTab);
  const [selectedHex, setSelectedHex] = useState(currentColor);
  const [selectedName, setSelectedName] = useState('');
  const [hovered, setHovered] = useState<NamedColorSwatch | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [showLabels, setShowLabels] = useState(false);

  // Custom input state
  const [hexInput, setHexInput] = useState(currentColor);
  const [customNameInput, setCustomNameInput] = useState('');
  const [hexError, setHexError] = useState('');

  useEffect(() => {
    if (!open) return;
    setTab(defaultTab);
    const norm = allowAlpha
      ? normalizeHex(currentColor) || '#8EAFD2'
      : normalizeStrictSixDigitHex(currentColor) || normalizeHex(currentColor)?.slice(0, 7) || '#8EAFD2';
    setSelectedHex(norm);
    setHexInput(norm);
    const match = ALL_NAMED_SWATCHES.find((s) => s.hex.toUpperCase() === norm.slice(0, 7).toUpperCase());
    if (match) {
      setSelectedName(match.name);
      setCustomNameInput(match.name);
    } else {
      const { r, g, b } = hexToRgb(norm);
      const hsl = rgbToHsl(r, g, b);
      const autoName = describeColorName(hsl.h, hsl.s, hsl.l);
      setSelectedName(autoName);
      setCustomNameInput(autoName);
    }
    setHexError('');
    setSearchQuery('');
  }, [open, currentColor, allowAlpha, defaultTab]);

  const { containerRef } = useAccessibleDialog({
    open,
    onClose: onCancel,
    onConfirm: () => {
      if (hexError) return;
      const norm = normalizeHex(selectedHex);
      if (!norm) return;
      const finalHex = allowAlpha ? norm : norm.slice(0, 7);
      const finalName = customNameInput.trim() || selectedName || finalHex;
      onApply(finalHex, finalName);
    },
    enterConfirms: !hexError,
    allowCtrlEnterSubmit: true,
    initialFocus: 'none',
  });

  const hexRows = useMemo(() => {
    const rows: NamedColorSwatch[][] = Array.from({ length: 15 }, () => []);
    for (const s of HEX_SPECTRUM_SWATCHES) {
      if (s.row !== undefined) rows[s.row].push(s);
    }
    return rows;
  }, []);

  const searchMatchIds = useMemo(() => {
    if (!searchQuery.trim()) return null;
    const matches = searchSwatches(searchQuery);
    return new Set(matches.map((m) => m.id));
  }, [searchQuery]);

  if (!open) return null;

  const rgb = hexToRgb(selectedHex);
  const hsl = rgbToHsl(rgb.r, rgb.g, rgb.b);
  const opacityPct = Math.round(rgb.a * 100);

  const formatColor = (hex: string): string => {
    const norm = normalizeHex(hex) || '#90B5E8';
    return allowAlpha ? norm : norm.slice(0, 7);
  };

  const selectSwatch = (hex: string, name: string) => {
    const norm = formatColor(hex);
    setSelectedHex(norm);
    setSelectedName(name);
    setHexInput(norm);
    setCustomNameInput(name);
    setHexError('');
    onLiveChange?.(norm);
  };

  const handleHexChange = (val: string) => {
    setHexInput(val);
    const norm = allowAlpha ? normalizeHex(val) : normalizeStrictSixDigitHex(val);
    if (norm) {
      const cleaned = allowAlpha ? norm : norm.slice(0, 7);
      setHexError('');
      setSelectedHex(cleaned);
      const cRgb = hexToRgb(cleaned);
      const cHsl = rgbToHsl(cRgb.r, cRgb.g, cRgb.b);
      const desc = describeColorName(cHsl.h, cHsl.s, cHsl.l);
      setSelectedName(desc);
      setCustomNameInput(desc);
      onLiveChange?.(cleaned);
    } else {
      setHexError(allowAlpha ? 'Enter valid #RRGGBB or #RRGGBBAA' : 'Enter a valid 6-digit sRGB HEX (#RRGGBB)');
    }
  };

  const handleRgbChange = (channel: 'r' | 'g' | 'b', val: number) => {
    const next = { ...rgb, [channel]: Math.max(0, Math.min(255, Math.round(val || 0))) };
    const hex = rgbToHex(next.r, next.g, next.b, next.a);
    const cHsl = rgbToHsl(next.r, next.g, next.b);
    selectSwatch(hex, describeColorName(cHsl.h, cHsl.s, cHsl.l));
  };

  const handleHslChange = (channel: 'h' | 's' | 'l', val: number) => {
    const nextHsl = {
      h: channel === 'h' ? Math.max(0, Math.min(360, val || 0)) : hsl.h,
      s: channel === 's' ? Math.max(0, Math.min(100, val || 0)) : hsl.s,
      l: channel === 'l' ? Math.max(0, Math.min(100, val || 0)) : hsl.l,
    };
    const nextRgb = hslToRgb(nextHsl.h, nextHsl.s, nextHsl.l);
    const hex = rgbToHex(nextRgb.r, nextRgb.g, nextRgb.b, rgb.a);
    selectSwatch(hex, describeColorName(nextHsl.h, nextHsl.s, nextHsl.l));
  };

  const handleOpacityChange = (pct: number) => {
    const a = Math.max(0, Math.min(100, pct)) / 100;
    const hex = rgbToHex(rgb.r, rgb.g, rgb.b, a);
    setSelectedHex(hex);
    setHexInput(hex);
  };

  const handleEyedropper = async () => {
    const win = window as unknown as { EyeDropper?: new () => { open: () => Promise<{ sRGBHex: string }> } };
    if (!win.EyeDropper) {
      toast('Eyedropper is not supported in this browser engine', 'warning');
      return;
    }
    try {
      const res = await new win.EyeDropper().open();
      if (res?.sRGBHex) handleHexChange(res.sRGBHex);
    } catch {
      // cancelled
    }
  };

  const handleCopyHex = () => {
    navigator.clipboard?.writeText(selectedHex).catch(() => {});
    toast(`Copied ${selectedHex}`, 'info');
  };

  const handleSaveFavourite = async () => {
    const label = customNameInput.trim() || selectedName || selectedHex;
    await addFavouriteColor(label, selectedHex);
    toast(`Added "${label}" to favourites`, 'success');
  };

  const handleConfirmApply = () => {
    if (hexError) return;
    const finalHex = allowAlpha ? selectedHex : selectedHex.slice(0, 7);
    const label = customNameInput.trim() || selectedName || finalHex;
    recordRecentColor(label, finalHex).catch(() => {});
    onApply(finalHex, label);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 pr-modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={`Colour picker for ${title}`}
    >
      <div
        ref={containerRef}
        tabIndex={-1}
        className="w-full max-w-[660px] pr-modal-panel flex flex-col max-h-[92vh] overflow-hidden focus:outline-none"
      >
        {/* Header */}
        <div
          className="flex items-center justify-between px-4 py-3 border-b"
          style={{ borderColor: 'var(--pr-border)' }}
        >
          <div>
            <h3 className="font-display font-semibold text-sm" style={{ color: 'var(--pr-heading)' }}>
              Colour Picker — {title}
            </h3>
            <p className="text-xs mt-0.5" style={{ color: 'var(--pr-text-secondary)' }}>
              169 hexagonal spectrum + 16 grayscale (185 standard) · 20 vibrant · unlimited custom
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="pr-icon-btn"
            aria-label="Close colour picker"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs & Search */}
        <div
          className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b"
          style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
        >
          <div className="flex items-center gap-1">
            {(
              [
                ['standard', 'Standard (185)'],
                ['vibrant', 'Vibrant (20)'],
                ['custom', 'Custom'],
                ['favourites', `Favourites (${favouriteColors.length})`],
              ] as Array<[PickerTab, string]>
            ).map(([tId, label]) => (
              <button
                key={tId}
                type="button"
                onClick={() => setTab(tId)}
                className="px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap transition-colors"
                style={{
                  backgroundColor: tab === tId ? 'var(--pr-accent)' : 'transparent',
                  color: tab === tId ? 'var(--pr-accent-fg)' : 'var(--pr-text-secondary)',
                }}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <div className="relative">
              <Search
                className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2"
                style={{ color: 'var(--pr-placeholder)' }}
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search name or #HEX"
                className="pr-input pl-8 pr-2.5 py-1 text-xs w-44"
              />
            </div>
            <label className="flex items-center gap-1.5 text-xs cursor-pointer select-none" style={{ color: 'var(--pr-text-secondary)' }}>
              <input
                type="checkbox"
                checked={showLabels}
                onChange={(e) => setShowLabels(e.target.checked)}
                className="accent-[var(--pr-accent)]"
              />
              Labels
            </label>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3">
          {/* Hover / Active readout strip */}
          <div
            className="flex items-center justify-between text-xs px-3 py-1.5 rounded border"
            style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}
          >
            <div className="flex items-center gap-2 min-w-0">
              <span
                className="w-3.5 h-3.5 rounded-full border shrink-0"
                style={{
                  backgroundColor: hovered ? hovered.hex : selectedHex,
                  borderColor: 'var(--pr-border)',
                }}
              />
              <span className="font-medium truncate" style={{ color: 'var(--pr-text-primary)' }}>
                {hovered ? hovered.name : selectedName || 'Custom Colour'}
              </span>
              <span className="font-mono-tabular" style={{ color: 'var(--pr-text-secondary)' }}>
                {hovered ? hovered.hex : selectedHex}
              </span>
            </div>
            <span className="font-mono-tabular shrink-0" style={{ color: 'var(--pr-text-secondary)' }}>
              RGB({rgb.r}, {rgb.g}, {rgb.b}) · HSL({hsl.h}°, {hsl.s}%, {hsl.l}%)
            </span>
          </div>

          {/* TAB 1: STANDARD HEXAGONAL SPECTRUM (169 ROUND BALLS) + 16 GRAYSCALE */}
          {tab === 'standard' && (
            <div className="space-y-3">
              <div
                className="flex flex-col items-center justify-center py-2 px-1 rounded border"
                style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
                aria-label="Hexagonal colour spectrum"
              >
                {hexRows.map((rowSwatches, rIdx) => (
                  <div
                    key={rIdx}
                    className="flex items-center justify-center"
                    style={{ gap: '3px', marginTop: rIdx === 0 ? 0 : '-2px' }}
                  >
                    {rowSwatches.map((swatch) => {
                      const isSelected = selectedHex.slice(0, 7).toUpperCase() === swatch.hex.toUpperCase();
                      const dimmed = searchMatchIds !== null && !searchMatchIds.has(swatch.id);
                      return (
                        <button
                          key={swatch.id}
                          type="button"
                          onClick={() => selectSwatch(swatch.hex, swatch.name)}
                          onMouseEnter={() => setHovered(swatch)}
                          onMouseLeave={() => setHovered(null)}
                          title={`${swatch.name} (${swatch.hex})`}
                          aria-label={`${swatch.name} ${swatch.hex}`}
                          className="rounded-full transition-transform hover:scale-125 focus-visible:scale-125 shrink-0 flex items-center justify-center"
                          style={{
                            width: showLabels ? '28px' : '22px',
                            height: showLabels ? '28px' : '22px',
                            backgroundColor: swatch.hex,
                            opacity: dimmed ? 0.14 : 1,
                            boxShadow: isSelected
                              ? '0 0 0 2px #FFFFFF, 0 0 0 4px var(--pr-accent)'
                              : 'inset 0 0 0 1px rgba(0,0,0,0.22)',
                          }}
                        >
                          {isSelected && <Check className="w-3 h-3 text-white drop-shadow" />}
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>

              {/* 16 Separate Grayscale Round Balls */}
              <div>
                <div className="text-xs mb-1.5" style={{ color: 'var(--pr-text-secondary)' }}>
                  Grayscale (16 shades)
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2 py-2 px-2 rounded border" style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}>
                  {GRAYSCALE_SWATCHES.map((swatch) => {
                    const isSelected = selectedHex.slice(0, 7).toUpperCase() === swatch.hex.toUpperCase();
                    const dimmed = searchMatchIds !== null && !searchMatchIds.has(swatch.id);
                    return (
                      <div key={swatch.id} className="flex flex-col items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => selectSwatch(swatch.hex, swatch.name)}
                          onMouseEnter={() => setHovered(swatch)}
                          onMouseLeave={() => setHovered(null)}
                          title={`${swatch.name} (${swatch.hex})`}
                          aria-label={`${swatch.name} ${swatch.hex}`}
                          className="w-6 h-6 rounded-full transition-transform hover:scale-115 flex items-center justify-center"
                          style={{
                            backgroundColor: swatch.hex,
                            opacity: dimmed ? 0.15 : 1,
                            boxShadow: isSelected
                              ? '0 0 0 2px var(--pr-accent)'
                              : 'inset 0 0 0 1px rgba(128,128,128,0.45)',
                          }}
                        >
                          {isSelected && (
                            <Check className="w-3 h-3" style={{ color: swatch.hsl.l > 55 ? '#111318' : '#FFFFFF' }} />
                          )}
                        </button>
                        {showLabels && (
                          <span className="text-[9px] max-w-[42px] truncate" style={{ color: 'var(--pr-text-secondary)' }}>
                            {swatch.name.split(' ')[0]}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: VIBRANT PALETTE (20 NAMED HIGH-SATURATION SWATCHES) */}
          {tab === 'vibrant' && (
            <div className="grid grid-cols-4 sm:grid-cols-5 gap-2.5">
              {VIBRANT_SWATCHES.filter((s) => !searchMatchIds || searchMatchIds.has(s.id)).map((swatch) => {
                const isSelected = selectedHex.slice(0, 7).toUpperCase() === swatch.hex.toUpperCase();
                return (
                  <button
                    key={swatch.id}
                    type="button"
                    onClick={() => selectSwatch(swatch.hex, swatch.name)}
                    onMouseEnter={() => setHovered(swatch)}
                    onMouseLeave={() => setHovered(null)}
                    className="flex flex-col items-center gap-1.5 p-2 rounded border transition-colors"
                    style={{
                      backgroundColor: 'var(--pr-panel-bg)',
                      borderColor: isSelected ? 'var(--pr-accent)' : 'var(--pr-border)',
                    }}
                  >
                    <span
                      className="w-8 h-8 rounded-full flex items-center justify-center"
                      style={{
                        backgroundColor: swatch.hex,
                        boxShadow: 'inset 0 0 0 1px rgba(0,0,0,0.2)',
                      }}
                    >
                      {isSelected && (
                        <Check className="w-4 h-4" style={{ color: swatch.hsl.l > 55 ? '#111318' : '#FFFFFF' }} />
                      )}
                    </span>
                    <span className="text-xs font-medium text-center leading-tight" style={{ color: 'var(--pr-text-primary)' }}>
                      {swatch.name}
                    </span>
                    <span className="text-[10px] font-mono-tabular" style={{ color: 'var(--pr-text-secondary)' }}>
                      {swatch.hex}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* TAB 3: CUSTOM HEX / RGB / HSL / OPACITY / EYEDROPPER */}
          {tab === 'custom' && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    HEX Value
                  </label>
                  <div className="flex gap-1.5 items-center">
                    <input
                      type="color"
                      value={selectedHex.slice(0, 7)}
                      onChange={(e) => handleHexChange(e.target.value)}
                      aria-label="Visual colour picker"
                      className="w-8 h-8 rounded border cursor-pointer shrink-0 p-0.5"
                      style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-input-bg)' }}
                    />
                    <input
                      type="text"
                      value={hexInput}
                      onChange={(e) => handleHexChange(e.target.value)}
                      className="pr-input px-2.5 py-1.5 text-xs font-mono-tabular flex-1"
                      placeholder="#12B7A6"
                      aria-invalid={Boolean(hexError)}
                    />
                    <button
                      type="button"
                      onClick={handleCopyHex}
                      className="pr-btn px-2.5 py-1.5 text-xs flex items-center gap-1"
                      title="Copy HEX"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={handleEyedropper}
                      className="pr-btn px-2.5 py-1.5 text-xs flex items-center gap-1"
                      title="Pick colour from screen"
                    >
                      <Pipette className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {hexError && (
                    <p className="text-xs mt-1" style={{ color: 'var(--pr-error)' }}>
                      {hexError}
                    </p>
                  )}
                </div>

                <div>
                  <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    Custom Colour Name
                  </label>
                  <input
                    type="text"
                    value={customNameInput}
                    onChange={(e) => setCustomNameInput(e.target.value)}
                    className="pr-input px-2.5 py-1.5 text-xs w-full"
                    placeholder="e.g. Studio Steel Blue"
                  />
                </div>
              </div>

              {/* RGB Controls */}
              <div className="grid grid-cols-3 gap-2.5">
                {(['r', 'g', 'b'] as const).map((ch) => (
                  <div key={ch}>
                    <label className="flex justify-between text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                      <span>{ch.toUpperCase()}</span>
                      <span className="font-mono-tabular">{rgb[ch]}</span>
                    </label>
                    <input
                      type="range"
                      min={0}
                      max={255}
                      value={rgb[ch]}
                      onChange={(e) => handleRgbChange(ch, Number(e.target.value))}
                      className="w-full accent-[var(--pr-accent)]"
                    />
                  </div>
                ))}
              </div>

              {/* HSL Controls */}
              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="flex justify-between text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    <span>Hue</span>
                    <span className="font-mono-tabular">{hsl.h}°</span>
                  </label>
                  <input
                    type="range"
                    min={0}
                    max={360}
                    value={hsl.h}
                    onChange={(e) => handleHslChange('h', Number(e.target.value))}
                    className="w-full accent-[var(--pr-accent)]"
                  />
                </div>
                <div>
                  <label className="flex justify-between text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    <span>Saturation</span>
                    <span className="font-mono-tabular">{hsl.s}%</span>
                  </label>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={hsl.s}
                    onChange={(e) => handleHslChange('s', Number(e.target.value))}
                    className="w-full accent-[var(--pr-accent)]"
                  />
                </div>
                <div>
                  <label className="flex justify-between text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    <span>Lightness</span>
                    <span className="font-mono-tabular">{hsl.l}%</span>
                  </label>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={hsl.l}
                    onChange={(e) => handleHslChange('l', Number(e.target.value))}
                    className="w-full accent-[var(--pr-accent)]"
                  />
                </div>
              </div>

              {/* Opacity (shown only when alpha is permitted) */}
              {allowAlpha && (
                <div>
                  <label className="flex justify-between text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    <span>Opacity</span>
                    <span className="font-mono-tabular">{opacityPct}%</span>
                  </label>
                  <input
                    type="range"
                    min={10}
                    max={100}
                    value={opacityPct}
                    onChange={(e) => handleOpacityChange(Number(e.target.value))}
                    className="w-full accent-[var(--pr-accent)]"
                  />
                </div>
              )}
            </div>
          )}

          {/* TAB 4: FAVOURITES & RECENT */}
          {tab === 'favourites' && (
            <div className="space-y-4">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                    Saved Favourites
                  </span>
                  <button
                    type="button"
                    onClick={handleSaveFavourite}
                    className="pr-btn px-2.5 py-1 text-xs flex items-center gap-1"
                  >
                    <Heart className="w-3 h-3" /> Save Current
                  </button>
                </div>
                {favouriteColors.length === 0 ? (
                  <p className="text-xs py-3 text-center rounded border" style={{ color: 'var(--pr-text-secondary)', borderColor: 'var(--pr-border)' }}>
                    No favourite colours yet. Select any colour and click "Save Current".
                  </p>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {favouriteColors.map((fav) => (
                      <div
                        key={fav.id}
                        className="flex items-center justify-between gap-2 p-2 rounded border"
                        style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
                      >
                        <button
                          type="button"
                          onClick={() => selectSwatch(fav.hex, fav.name)}
                          className="flex items-center gap-2 min-w-0 flex-1 text-left"
                        >
                          <span
                            className="w-5 h-5 rounded-full shrink-0 border"
                            style={{ backgroundColor: fav.hex, borderColor: 'var(--pr-border)' }}
                          />
                          <div className="min-w-0">
                            <div className="text-xs truncate">{fav.name}</div>
                            <div className="text-[10px] font-mono-tabular" style={{ color: 'var(--pr-text-secondary)' }}>
                              {fav.hex}
                            </div>
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => removeFavouriteColor(fav.id)}
                          className="p-1 opacity-70 hover:opacity-100"
                          aria-label={`Remove ${fav.name}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" style={{ color: 'var(--pr-error)' }} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <div className="text-xs font-medium mb-2" style={{ color: 'var(--pr-text-secondary)' }}>
                  Recently Used
                </div>
                {recentColors.length === 0 ? (
                  <p className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                    Applied colours will appear here automatically.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {recentColors.map((rc) => (
                      <button
                        key={rc.hex}
                        type="button"
                        onClick={() => selectSwatch(rc.hex, rc.name)}
                        title={`${rc.name} (${rc.hex})`}
                        className="flex items-center gap-1.5 px-2 py-1 rounded border text-xs"
                        style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
                      >
                        <span className="w-3.5 h-3.5 rounded-full" style={{ backgroundColor: rc.hex }} />
                        <span>{rc.name}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer: Current vs New Preview + Actions */}
        <div
          className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-t"
          style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
        >
          <div className="flex items-center gap-3">
            <div className="flex items-center rounded overflow-hidden border" style={{ borderColor: 'var(--pr-border)' }}>
              <div
                className="w-12 h-8 flex items-center justify-center text-[10px] font-medium"
                style={{ backgroundColor: currentColor, color: hexToRgb(currentColor).r * 0.299 + hexToRgb(currentColor).g * 0.587 + hexToRgb(currentColor).b * 0.114 > 140 ? '#111318' : '#FFFFFF' }}
              >
                Old
              </div>
              <div
                className="w-12 h-8 flex items-center justify-center text-[10px] font-medium"
                style={{ backgroundColor: selectedHex, color: rgb.r * 0.299 + rgb.g * 0.587 + rgb.b * 0.114 > 140 ? '#111318' : '#FFFFFF' }}
              >
                New
              </div>
            </div>
            <button
              type="button"
              onClick={handleSaveFavourite}
              className="pr-btn px-2.5 py-1.5 text-xs flex items-center gap-1"
              title="Bookmark this colour to Favourites"
            >
              <Heart className="w-3.5 h-3.5" /> Favourite
            </button>
            {onReset && (
              <button type="button" onClick={onReset} className="pr-btn px-2.5 py-1.5 text-xs">
                Reset Inherited
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button type="button" onClick={onCancel} className="pr-btn px-3.5 py-1.5 text-xs">
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirmApply}
              disabled={Boolean(hexError)}
              className="pr-btn-accent px-4 py-1.5 text-xs disabled:opacity-50"
            >
              Apply Colour
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
