/**
 * Unified mouse wheel, precision touchpad pinch, touch pinch, and keyboard
 * zoom math shared across Global Workspace Zoom, Notes/Safe Notes, inline note
 * editors, and interactive canvases.
 */

export const APP_ZOOM_MIN = 50;
export const APP_ZOOM_MAX = 200;
export const APP_ZOOM_DEFAULT = 100;
export const APP_ZOOM_STEP = 10;

export const NOTES_ZOOM_MIN = 10;
export const NOTES_ZOOM_MAX = 400;
export const NOTES_ZOOM_DEFAULT = 100;
export const NOTES_ZOOM_STEP = 10;

export const INLINE_NOTE_ZOOM_MIN = 50;
export const INLINE_NOTE_ZOOM_MAX = 250;
export const INLINE_NOTE_ZOOM_DEFAULT = 100;
export const INLINE_NOTE_ZOOM_STEP = 10;

export const APP_ZOOM_STORAGE_KEY = 'procurator_app_zoom';
export const LOCAL_ZOOM_SURFACE_ATTR = 'data-zoom-surface';
export const LOCAL_ZOOM_SURFACE_SELECTOR = '[data-zoom-surface="local"]';

export function clampZoom(
  value: number,
  min: number = APP_ZOOM_MIN,
  max: number = APP_ZOOM_MAX,
  fallback: number = APP_ZOOM_DEFAULT,
): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

export function clampZoomFloat(
  value: number,
  min: number,
  max: number,
  fallback: number = 1,
): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

/**
 * Normalizes WheelEvent deltaY across pixel (0), line (1), and page (2) modes
 * into CSS pixels.
 */
export function normalizeWheelDeltaY(deltaY: number, deltaMode: number = 0): number {
  if (!Number.isFinite(deltaY) || deltaY === 0) return 0;
  if (deltaMode === 1) return deltaY * 24;
  if (deltaMode === 2) return deltaY * 120;
  return deltaY;
}

/**
 * Computes the next zoom percentage (integer) for either:
 * - Precision touchpad pinch-to-zoom (small continuous pixel deltas with ctrlKey),
 *   producing smooth exponential scaling, OR
 * - Mouse Ctrl/Cmd + Scroll Wheel notches (larger discrete deltas),
 *   producing clean step increments.
 */
export function computeWheelZoomNext(
  currentZoom: number,
  deltaY: number,
  deltaMode: number = 0,
  min: number = APP_ZOOM_MIN,
  max: number = APP_ZOOM_MAX,
  discreteStep: number = APP_ZOOM_STEP,
): number {
  const safeCurrent = clampZoom(currentZoom, min, max, 100);
  const normalized = normalizeWheelDeltaY(deltaY, deltaMode);
  if (normalized === 0) return safeCurrent;

  const isContinuousPinch = deltaMode === 0 && Math.abs(normalized) < 48;
  if (isContinuousPinch) {
    // Precision touchpad pinch fires small continuous deltas (~-15..+15).
    // Exponential scaling feels linear to human perception across all zoom levels.
    const clampedDelta = Math.max(-48, Math.min(48, normalized));
    const scaleFactor = Math.exp(-clampedDelta * 0.0085);
    const rawNext = safeCurrent * scaleFactor;
    let rounded = Math.round(rawNext);
    // Ensure a deliberate micro-pinch still nudges by at least 1% when not at bounds.
    if (rounded === safeCurrent && Math.abs(clampedDelta) >= 1.2) {
      rounded = safeCurrent + (clampedDelta < 0 ? 1 : -1);
    }
    return clampZoom(rounded, min, max, safeCurrent);
  }

  // Discrete mouse wheel notch (Ctrl/Cmd + Scroll)
  const direction = normalized < 0 ? 1 : -1;
  // Scale step gently at high note zooms (>200%) while keeping standard step elsewhere
  const effectiveStep = safeCurrent >= 200 && max > 200 ? Math.max(discreteStep, 15) : discreteStep;
  const snapped =
    direction > 0
      ? Math.floor(safeCurrent / effectiveStep) * effectiveStep + effectiveStep
      : Math.ceil(safeCurrent / effectiveStep) * effectiveStep - effectiveStep;
  const next = snapped === safeCurrent ? safeCurrent + direction * effectiveStep : snapped;
  return clampZoom(next, min, max, safeCurrent);
}

/**
 * Computes the next continuous scale factor (e.g. 0.1..4.0) for 2D canvas views
 * like BlocEditor2D so both mouse wheel notches and trackpad pinch feel smooth.
 */
export function computeWheelScaleFactor(
  currentScale: number,
  deltaY: number,
  deltaMode: number = 0,
  minScale: number = 0.15,
  maxScale: number = 4,
): number {
  const safeCurrent = clampZoomFloat(currentScale, minScale, maxScale, 1);
  const normalized = normalizeWheelDeltaY(deltaY, deltaMode);
  if (normalized === 0) return safeCurrent;

  const isContinuousPinch = deltaMode === 0 && Math.abs(normalized) < 48;
  const factor = isContinuousPinch
    ? Math.exp(-Math.max(-48, Math.min(48, normalized)) * 0.009)
    : normalized < 0
      ? 1.12
      : 1 / 1.12;
  return clampZoomFloat(safeCurrent * factor, minScale, maxScale, safeCurrent);
}

/**
 * Computes the next zoom percentage from a 2-finger touch pinch gesture or
 * Safari GestureEvent scale ratio.
 */
export function computePinchZoomNext(
  startZoom: number,
  scaleRatio: number,
  min: number = APP_ZOOM_MIN,
  max: number = APP_ZOOM_MAX,
): number {
  if (!Number.isFinite(scaleRatio) || scaleRatio <= 0) {
    return clampZoom(startZoom, min, max, 100);
  }
  return clampZoom(startZoom * scaleRatio, min, max, 100);
}

export function getTouchDistance(
  t1: { clientX: number; clientY: number },
  t2: { clientX: number; clientY: number },
): number {
  return Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
}

export function getTouchMidpoint(
  t1: { clientX: number; clientY: number },
  t2: { clientX: number; clientY: number },
): { x: number; y: number } {
  return {
    x: (t1.clientX + t2.clientX) / 2,
    y: (t1.clientY + t2.clientY) / 2,
  };
}

export interface AnchoredScrollInput {
  prevZoom: number;
  nextZoom: number;
  scrollLeft: number;
  scrollTop: number;
  /** Pointer coordinate relative to the scroll container's visible viewport left edge */
  pointerOffsetX: number;
  /** Pointer coordinate relative to the scroll container's visible viewport top edge */
  pointerOffsetY: number;
}

/**
 * Computes the new scrollLeft/scrollTop after changing CSS scale from prevZoom
 * to nextZoom so that the canvas content directly under the pointer/pinch center
 * remains anchored in place.
 */
export function computeAnchoredScrollOffset(input: AnchoredScrollInput): {
  scrollLeft: number;
  scrollTop: number;
} {
  const { prevZoom, nextZoom, scrollLeft, scrollTop, pointerOffsetX, pointerOffsetY } = input;
  if (!Number.isFinite(prevZoom) || prevZoom <= 0 || !Number.isFinite(nextZoom) || nextZoom <= 0) {
    return { scrollLeft: Math.max(0, scrollLeft), scrollTop: Math.max(0, scrollTop) };
  }
  const ratio = nextZoom / prevZoom;
  const contentX = scrollLeft + pointerOffsetX;
  const contentY = scrollTop + pointerOffsetY;
  return {
    scrollLeft: Math.max(0, Math.round(contentX * ratio - pointerOffsetX)),
    scrollTop: Math.max(0, Math.round(contentY * ratio - pointerOffsetY)),
  };
}

/**
 * Returns true if the event target lies inside a specialized local zoom surface
 * (Notes canvas, Safe Notes canvas, inline note editor, Bloc 2D/3D, PDF viewer,
 * Image viewer, Presentation reader) so global workspace zoom yields cleanly.
 */
export function isInsideLocalZoomSurface(target: EventTarget | null): boolean {
  if (!target || typeof Element === 'undefined') return false;
  if (target instanceof Element) {
    return Boolean(target.closest(LOCAL_ZOOM_SURFACE_SELECTOR));
  }
  if (typeof Node !== 'undefined' && target instanceof Node && target.parentElement) {
    return Boolean(target.parentElement.closest(LOCAL_ZOOM_SURFACE_SELECTOR));
  }
  return false;
}
