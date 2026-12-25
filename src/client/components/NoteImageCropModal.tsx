import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Crop, RotateCcw, X } from 'lucide-react';
import type { NoteImageCrop } from '../../shared/types';
import { normalizeImageCrop } from '../../shared/noteLayout';
import { useAuthenticatedObjectUrl } from './AuthenticatedMedia';

interface NoteImageCropModalProps {
  open: boolean;
  imageUrl: string;
  initialCrop?: NoteImageCrop | null;
  naturalWidth?: number;
  naturalHeight?: number;
  onApply: (crop: NoteImageCrop | null) => void;
  onClose: () => void;
}

const DEFAULT_CROP: NoteImageCrop = { x: 0, y: 0, width: 1, height: 1 };

export const NoteImageCropModal: React.FC<NoteImageCropModalProps> = ({
  open,
  imageUrl,
  initialCrop,
  naturalWidth,
  naturalHeight,
  onApply,
  onClose,
}) => {
  const [crop, setCrop] = useState<NoteImageCrop>(() => initialCrop || DEFAULT_CROP);
  const [aspectPreset, setAspectPreset] = useState<'free' | '1:1' | '4:3' | '16:9'>('free');
  const { resolvedUrl: resolvedImageUrl } = useAuthenticatedObjectUrl(imageUrl, { enabled: open });
  const stageRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    mode: 'move' | 'nw' | 'ne' | 'sw' | 'se';
    startX: number;
    startY: number;
    startCrop: NoteImageCrop;
  } | null>(null);

  useEffect(() => {
    if (open) {
      setCrop(initialCrop || DEFAULT_CROP);
      setAspectPreset('free');
    }
  }, [open, initialCrop, imageUrl]);

  const applyPreset = useCallback(
    (preset: 'free' | '1:1' | '4:3' | '16:9') => {
      setAspectPreset(preset);
      if (preset === 'free') return;
      const ratioMap = { '1:1': 1, '4:3': 4 / 3, '16:9': 16 / 9 };
      const targetRatio = ratioMap[preset];
      const imgRatio = naturalWidth && naturalHeight ? naturalWidth / naturalHeight : 1;
      const desiredNormRatio = targetRatio / imgRatio;
      let w = Math.min(0.85, crop.width);
      let h = w / desiredNormRatio;
      if (h > 0.85) {
        h = 0.85;
        w = h * desiredNormRatio;
      }
      w = Math.max(0.1, Math.min(1, w));
      h = Math.max(0.1, Math.min(1, h));
      const x = Math.max(0, Math.min(1 - w, (1 - w) / 2));
      const y = Math.max(0, Math.min(1 - h, (1 - h) / 2));
      setCrop({ x, y, width: w, height: h });
    },
    [crop.width, naturalWidth, naturalHeight]
  );

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const ds = dragStateRef.current;
      const stage = stageRef.current;
      if (!ds || !stage) return;
      const rect = stage.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const dx = (e.clientX - ds.startX) / rect.width;
      const dy = (e.clientY - ds.startY) / rect.height;
      const sc = ds.startCrop;
      let next: NoteImageCrop = { ...sc };

      if (ds.mode === 'move') {
        next.x = Math.max(0, Math.min(1 - sc.width, sc.x + dx));
        next.y = Math.max(0, Math.min(1 - sc.height, sc.y + dy));
      } else {
        let left = sc.x;
        let top = sc.y;
        let right = sc.x + sc.width;
        let bottom = sc.y + sc.height;

        if (ds.mode.includes('w')) left = Math.max(0, Math.min(right - 0.06, sc.x + dx));
        if (ds.mode.includes('e')) right = Math.min(1, Math.max(left + 0.06, sc.x + sc.width + dx));
        if (ds.mode.includes('n')) top = Math.max(0, Math.min(bottom - 0.06, sc.y + dy));
        if (ds.mode.includes('s')) bottom = Math.min(1, Math.max(top + 0.06, sc.y + sc.height + dy));

        next = { x: left, y: top, width: right - left, height: bottom - top };
      }
      setCrop(next);
    };

    const onUp = () => {
      dragStateRef.current = null;
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, []);

  if (!open) return null;

  const startDrag = (mode: 'move' | 'nw' | 'ne' | 'sw' | 'se', e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragStateRef.current = {
      mode,
      startX: e.clientX,
      startY: e.clientY,
      startCrop: { ...crop },
    };
  };

  return (
    <div
      className="fixed inset-0 z-[75] flex items-center justify-center p-4 pr-modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="pr-modal-panel w-full max-w-2xl p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Crop size={16} style={{ color: 'var(--pr-accent)' }} />
            <h3 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
              Non-Destructive Image Crop
            </h3>
          </div>
          <button type="button" onClick={onClose} className="pr-btn px-2 py-1 text-xs">
            <X size={13} />
          </button>
        </div>

        <p className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
          Drag the highlight frame or corners to adjust the visible region. The original unmodified image file stays preserved on disk and can be restored anytime.
        </p>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span style={{ color: 'var(--pr-text-secondary)' }}>Aspect Ratio:</span>
          {(['free', '1:1', '4:3', '16:9'] as const).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => applyPreset(p)}
              className={`px-2.5 py-1 rounded border text-[11px] font-medium ${
                aspectPreset === p ? 'pr-btn-accent' : 'pr-btn'
              }`}
            >
              {p === 'free' ? 'Freeform' : p}
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              setAspectPreset('free');
              setCrop(DEFAULT_CROP);
            }}
            className="ml-auto pr-btn px-2.5 py-1 text-[11px] flex items-center gap-1"
          >
            <RotateCcw size={12} /> Reset Full Image
          </button>
        </div>

        <div
          className="flex items-center justify-center p-4 rounded-lg border overflow-hidden"
          style={{
            backgroundColor: 'var(--pr-app-bg)',
            borderColor: 'var(--pr-border)',
            minHeight: '280px',
            maxHeight: '55vh',
          }}
        >
          <div ref={stageRef} className="relative inline-block select-none max-w-full max-h-[48vh]">
            {resolvedImageUrl ? (
              <img
                src={resolvedImageUrl}
                alt="Crop source preview"
                draggable={false}
                className="block max-w-full max-h-[48vh] object-contain pointer-events-none"
              />
            ) : (
              <div className="w-64 h-48 flex items-center justify-center text-xs opacity-60">
                Loading image...
              </div>
            )}
            <div
              onMouseDown={(e) => startDrag('move', e)}
              className="absolute border-2 cursor-move"
              style={{
                left: `${crop.x * 100}%`,
                top: `${crop.y * 100}%`,
                width: `${crop.width * 100}%`,
                height: `${crop.height * 100}%`,
                borderColor: 'var(--pr-accent)',
                boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.52)',
              }}
            >
              {(['nw', 'ne', 'sw', 'se'] as const).map((corner) => (
                <div
                  key={corner}
                  onMouseDown={(e) => startDrag(corner, e)}
                  className="absolute w-3.5 h-3.5 rounded-sm border bg-white"
                  style={{
                    borderColor: 'var(--pr-accent)',
                    left: corner.includes('w') ? '-7px' : undefined,
                    right: corner.includes('e') ? '-7px' : undefined,
                    top: corner.includes('n') ? '-7px' : undefined,
                    bottom: corner.includes('s') ? '-7px' : undefined,
                    cursor: corner === 'nw' || corner === 'se' ? 'nwse-resize' : 'nesw-resize',
                  }}
                />
              ))}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-4 gap-2 text-[11px]">
          <label className="space-y-1">
            <span style={{ color: 'var(--pr-text-muted)' }}>Left %</span>
            <input
              type="number"
              min={0}
              max={95}
              value={Math.round(crop.x * 100)}
              onChange={(e) => {
                const v = Math.max(0, Math.min(95, Number(e.target.value) || 0)) / 100;
                setCrop((c) => ({ ...c, x: v, width: Math.min(c.width, 1 - v) }));
              }}
              className="pr-input w-full text-xs"
            />
          </label>
          <label className="space-y-1">
            <span style={{ color: 'var(--pr-text-muted)' }}>Top %</span>
            <input
              type="number"
              min={0}
              max={95}
              value={Math.round(crop.y * 100)}
              onChange={(e) => {
                const v = Math.max(0, Math.min(95, Number(e.target.value) || 0)) / 100;
                setCrop((c) => ({ ...c, y: v, height: Math.min(c.height, 1 - v) }));
              }}
              className="pr-input w-full text-xs"
            />
          </label>
          <label className="space-y-1">
            <span style={{ color: 'var(--pr-text-muted)' }}>Width %</span>
            <input
              type="number"
              min={5}
              max={100}
              value={Math.round(crop.width * 100)}
              onChange={(e) => {
                const v = Math.max(5, Math.min(100, Number(e.target.value) || 100)) / 100;
                setCrop((c) => ({ ...c, width: Math.min(v, 1 - c.x) }));
              }}
              className="pr-input w-full text-xs"
            />
          </label>
          <label className="space-y-1">
            <span style={{ color: 'var(--pr-text-muted)' }}>Height %</span>
            <input
              type="number"
              min={5}
              max={100}
              value={Math.round(crop.height * 100)}
              onChange={(e) => {
                const v = Math.max(5, Math.min(100, Number(e.target.value) || 100)) / 100;
                setCrop((c) => ({ ...c, height: Math.min(v, 1 - c.y) }));
              }}
              className="pr-input w-full text-xs"
            />
          </label>
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="pr-btn text-xs">
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onApply(normalizeImageCrop(crop))}
            className="pr-btn-accent text-xs px-3 py-1.5 flex items-center gap-1.5"
          >
            <Check size={13} /> Apply Crop
          </button>
        </div>
      </div>
    </div>
  );
};
