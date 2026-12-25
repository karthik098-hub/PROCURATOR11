import { useEffect, useRef } from 'react';
import {
  clampZoom,
  computeAnchoredScrollOffset,
  computePinchZoomNext,
  computeWheelZoomNext,
  getTouchDistance,
  getTouchMidpoint,
} from '../../shared/zoomEngine';

export interface UseLocalSurfaceZoomOptions {
  containerRef: React.RefObject<HTMLElement | null>;
  zoom: number;
  setZoom: (next: number) => void;
  min: number;
  max: number;
  defaultZoom?: number;
  step?: number;
  /** Re-bind listeners when the conditional DOM container mounts/unmounts (e.g. activeNote?.id). */
  mountKey?: string | number | boolean | null;
  /** Keep the content beneath the pointer/pinch center anchored while scrolling. */
  anchorScroll?: boolean;
  /** Handle Ctrl/Cmd + +/-/0 while focus is inside the container. Defaults to true. */
  enableKeyboard?: boolean;
}

/**
 * Attaches smooth mouse (Ctrl/Cmd + Wheel), precision touchpad pinch,
 * Safari gesture pinch, 2-finger touch pinch, and keyboard (Ctrl +/-/0)
 * zoom handling to a local zoomable container marked with data-zoom-surface="local".
 */
export function useLocalSurfaceZoom({
  containerRef,
  zoom,
  setZoom,
  min,
  max,
  defaultZoom = 100,
  step = 10,
  mountKey,
  anchorScroll = true,
  enableKeyboard = true,
}: UseLocalSurfaceZoomOptions): void {
  const zoomRef = useRef<number>(zoom);
  zoomRef.current = zoom;
  const setZoomRef = useRef(setZoom);
  setZoomRef.current = setZoom;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let gestureStartZoom: number | null = null;
    let touchPinchStartDist: number | null = null;
    let touchPinchStartZoom: number = zoomRef.current;

    const applyZoomWithAnchor = (nextRaw: number, clientX?: number, clientY?: number) => {
      const prev = zoomRef.current;
      const next = clampZoom(nextRaw, min, max, defaultZoom);
      if (next === prev) return;

      const shouldAnchor = anchorScroll && typeof clientX === 'number' && typeof clientY === 'number';
      let nextScroll: { scrollLeft: number; scrollTop: number } | null = null;
      if (shouldAnchor) {
        const rect = el.getBoundingClientRect();
        nextScroll = computeAnchoredScrollOffset({
          prevZoom: prev,
          nextZoom: next,
          scrollLeft: el.scrollLeft,
          scrollTop: el.scrollTop,
          pointerOffsetX: clientX - rect.left,
          pointerOffsetY: clientY - rect.top,
        });
      }

      zoomRef.current = next;
      setZoomRef.current(next);

      if (nextScroll) {
        const targetScroll = nextScroll;
        requestAnimationFrame(() => {
          if (containerRef.current === el) {
            el.scrollLeft = targetScroll.scrollLeft;
            el.scrollTop = targetScroll.scrollTop;
          }
        });
      }
    };

    const handleWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      e.stopPropagation();
      const next = computeWheelZoomNext(zoomRef.current, e.deltaY, e.deltaMode, min, max, step);
      applyZoomWithAnchor(next, e.clientX, e.clientY);
    };

    const handleGestureStart = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
      gestureStartZoom = zoomRef.current;
    };

    const handleGestureChange = (e: Event) => {
      if (gestureStartZoom === null) return;
      e.preventDefault();
      e.stopPropagation();
      const ge = e as Event & { scale?: number; clientX?: number; clientY?: number };
      const next = computePinchZoomNext(gestureStartZoom, ge.scale ?? 1, min, max);
      const rect = el.getBoundingClientRect();
      applyZoomWithAnchor(
        next,
        typeof ge.clientX === 'number' ? ge.clientX : rect.left + rect.width / 2,
        typeof ge.clientY === 'number' ? ge.clientY : rect.top + rect.height / 2,
      );
    };

    const handleGestureEnd = () => {
      gestureStartZoom = null;
    };

    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 2) {
        touchPinchStartDist = null;
        return;
      }
      const dist = getTouchDistance(e.touches[0], e.touches[1]);
      if (dist > 8) {
        touchPinchStartDist = dist;
        touchPinchStartZoom = zoomRef.current;
      }
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 2 || touchPinchStartDist === null) return;
      e.preventDefault();
      e.stopPropagation();
      const dist = getTouchDistance(e.touches[0], e.touches[1]);
      if (dist <= 0) return;
      const mid = getTouchMidpoint(e.touches[0], e.touches[1]);
      const next = computePinchZoomNext(touchPinchStartZoom, dist / touchPinchStartDist, min, max);
      applyZoomWithAnchor(next, mid.x, mid.y);
    };

    const handleTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) {
        touchPinchStartDist = null;
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (!enableKeyboard || e.isComposing || !(e.ctrlKey || e.metaKey) || e.altKey) return;
      const targetNode = e.target instanceof Node ? e.target : null;
      const activeNode = document.activeElement instanceof Node ? document.activeElement : null;
      if (!(targetNode && el.contains(targetNode)) && !(activeNode && el.contains(activeNode))) {
        return;
      }
      const rect = el.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      if (e.key === '+' || e.key === '=' || e.code === 'NumpadAdd') {
        e.preventDefault();
        e.stopPropagation();
        const next = Math.floor(zoomRef.current / step) * step + step;
        applyZoomWithAnchor(next, cx, cy);
      } else if (e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract') {
        e.preventDefault();
        e.stopPropagation();
        const next = Math.ceil(zoomRef.current / step) * step - step;
        applyZoomWithAnchor(next, cx, cy);
      } else if (e.key === '0' || e.code === 'Numpad0') {
        e.preventDefault();
        e.stopPropagation();
        applyZoomWithAnchor(defaultZoom, cx, cy);
      }
    };

    el.addEventListener('wheel', handleWheel, { passive: false });
    el.addEventListener('gesturestart', handleGestureStart, { passive: false } as AddEventListenerOptions);
    el.addEventListener('gesturechange', handleGestureChange, { passive: false } as AddEventListenerOptions);
    el.addEventListener('gestureend', handleGestureEnd);
    el.addEventListener('touchstart', handleTouchStart, { passive: true });
    el.addEventListener('touchmove', handleTouchMove, { passive: false });
    el.addEventListener('touchend', handleTouchEnd);
    el.addEventListener('touchcancel', handleTouchEnd);
    if (enableKeyboard) {
      window.addEventListener('keydown', handleKeyDown);
    }

    return () => {
      el.removeEventListener('wheel', handleWheel);
      el.removeEventListener('gesturestart', handleGestureStart);
      el.removeEventListener('gesturechange', handleGestureChange);
      el.removeEventListener('gestureend', handleGestureEnd);
      el.removeEventListener('touchstart', handleTouchStart);
      el.removeEventListener('touchmove', handleTouchMove);
      el.removeEventListener('touchend', handleTouchEnd);
      el.removeEventListener('touchcancel', handleTouchEnd);
      if (enableKeyboard) {
        window.removeEventListener('keydown', handleKeyDown);
      }
    };
  }, [containerRef, min, max, defaultZoom, step, mountKey, anchorScroll, enableKeyboard]);
}
