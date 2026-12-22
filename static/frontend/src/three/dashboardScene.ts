import { useSyncExternalStore } from 'react';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface DashboardSceneState {
  /** Viewport rects of every element with data-track. Updated on scroll, resize and DOM changes. */
  rects: Record<string, Rect>;
  /** Selected root cause (wait id). */
  focus: string | null;
  /** Card under the pointer. Wins over focus while hovered. */
  hover: string | null;
  /** Issue keys the focused root cause holds up. */
  links: string[];
  /** Increments only when something actually changed. */
  version: number;
}

type Patch = Partial<Omit<DashboardSceneState, 'version'>>;

const initialState: DashboardSceneState = {
  rects: {},
  focus: null,
  hover: null,
  links: [],
  version: 0,
};

let state: DashboardSceneState = initialState;
const listeners = new Set<() => void>();

let rafId = 0;
let resizeObserver: ResizeObserver | null = null;
let mutationObserver: MutationObserver | null = null;

/* ---------- equality helpers ---------- */

function rectEqual(a: Rect | undefined, b: Rect | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
}

function rectsEqual(a: Record<string, Rect>, b: Record<string, Rect>): boolean {
  const aKeys = Object.keys(a);
  if (aKeys.length !== Object.keys(b).length) return false;
  return aKeys.every((key) => rectEqual(a[key], b[key]));
}

function linksEqual(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}

/* ---------- store core ---------- */

function commit(patch: Patch) {
  let changed = false;
  const next: DashboardSceneState = { ...state };

  if (patch.rects !== undefined && !rectsEqual(state.rects, patch.rects)) {
    next.rects = patch.rects;
    changed = true;
  }
  if (patch.focus !== undefined && patch.focus !== state.focus) {
    next.focus = patch.focus;
    changed = true;
  }
  if (patch.hover !== undefined && patch.hover !== state.hover) {
    next.hover = patch.hover;
    changed = true;
  }
  if (patch.links !== undefined && !linksEqual(state.links, patch.links)) {
    next.links = patch.links;
    changed = true;
  }

  if (!changed) return;

  state = { ...next, version: state.version + 1 };
  listeners.forEach((listener) => listener());
}

/* ---------- measuring ---------- */

export function measureTracks(): void {
  if (typeof document === 'undefined') return;

  const prev = state.rects;
  const next: Record<string, Rect> = {};

  document.querySelectorAll<HTMLElement>('[data-track]').forEach((el) => {
    const key = el.dataset.track;
    if (!key) return;

    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return;

    const candidate: Rect = { x: r.left, y: r.top, w: r.width, h: r.height };
    // Reuse the old object when nothing moved, so hooks on this key don't re-render.
    next[key] = rectEqual(prev[key], candidate) ? prev[key] : candidate;
  });

  commit({ rects: next });
}

export function scheduleMeasure(): void {
  if (typeof requestAnimationFrame === 'undefined' || rafId) return;
  rafId = requestAnimationFrame(() => {
    rafId = 0;
    measureTracks();
  });
}

/* ---------- listeners (attached only while someone subscribes) ---------- */

function attach() {
  if (typeof window === 'undefined') return;

  document.addEventListener('scroll', scheduleMeasure, { capture: true, passive: true });
  window.addEventListener('resize', scheduleMeasure, { passive: true });

  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(scheduleMeasure);
    resizeObserver.observe(document.documentElement);
  }

  if (typeof MutationObserver !== 'undefined') {
    mutationObserver = new MutationObserver(scheduleMeasure);
    mutationObserver.observe(document.body, { childList: true, subtree: true });
  }

  measureTracks();
}

function detach() {
  if (typeof window === 'undefined') return;

  document.removeEventListener('scroll', scheduleMeasure, { capture: true });
  window.removeEventListener('resize', scheduleMeasure);
  resizeObserver?.disconnect();
  mutationObserver?.disconnect();
  resizeObserver = null;
  mutationObserver = null;

  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
}

/* ---------- public API ---------- */

export function getDashboardScene(): DashboardSceneState {
  return state;
}

export function subscribeDashboardScene(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) attach();

  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) detach();
  };
}

export function setDashboardFocus(focus: string | null, links: string[]): void {
  const focusChanged = focus !== state.focus;
  commit({ focus, links: [...links] });
  // Focus can expand a card and move layout, so re-measure.
  if (focusChanged) scheduleMeasure();
}

export function setDashboardHover(hover: string | null): void {
  commit({ hover });
}

/** The track to highlight: hover wins over focus. */
export function getActiveTrack(s: DashboardSceneState = state): string | null {
  return s.hover ?? s.focus;
}

/* ---------- React hooks ---------- */

const getServerSnapshot = () => initialState;

/** Full state. Re-renders on any change. */
export function useDashboardScene(): DashboardSceneState {
  return useSyncExternalStore(subscribeDashboardScene, getDashboardScene, getServerSnapshot);
}

/** Only re-renders when the highlighted track changes. */
export function useActiveTrack(): string | null {
  return useSyncExternalStore(
    subscribeDashboardScene,
    () => getActiveTrack(),
    () => null,
  );
}

/** Only re-renders when this track's rect changes. */
export function useTrackRect(key: string): Rect | undefined {
  return useSyncExternalStore(
    subscribeDashboardScene,
    () => state.rects[key],
    () => undefined,
  );
}

/** True when this track is one of the focused root cause's held issues. */
export function useIsLinked(key: string): boolean {
  return useSyncExternalStore(
    subscribeDashboardScene,
    () => state.links.includes(key),
    () => false,
  );
}

