import {
  Component,
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useRef,
  useMemo,
  useState,
  type ErrorInfo,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import type { AnalysisResult, Timeline } from '../shared/types';
import { activePointIndex, buildTimelinePoints, type TimelinePoint } from './timelinePoints';
import './liveTimeline.css';

// Three.js is only downloaded when the 3D view is actually shown.
const TimelineScene3D = lazy(() => import('./TimelineScene3D'));

function supportsWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
    if (!gl) return false;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch {
    return false;
  }
}

/** Any render error inside the 3D scene switches to the 2D view instead of a blank panel. */
class SceneBoundary extends Component<{ onError: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    this.props.onError();
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function pointLabel(point: TimelinePoint): string {
  return `Day ${formatDay(point.day)}: ${point.title}`;
}

function formatDay(day: number): string {
  return Number.isInteger(day) ? String(day) : day.toFixed(1);
}

function moveFocus(event: KeyboardEvent<HTMLDivElement>, activeIndex: number, count: number, select: (index: number) => void) {
  if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
  event.preventDefault();
  const next = Math.min(count - 1, Math.max(0, activeIndex + (event.key === 'ArrowRight' ? 1 : -1)));
  select(next);
  event.currentTarget.querySelectorAll<HTMLButtonElement>('button')[next]?.focus();
}

export interface LiveTimelineProps {
  initialEventId?: string;
  timeline: Timeline;
  analysis: AnalysisResult;
  day: number;
  maxDay: number;
  /** Shown as a visible badge, so demo data is never presented as live. */
  sourceLabel: string;
  onSelectDay: (day: number) => void;
}

export function LiveTimeline({ initialEventId, timeline, analysis, day, maxDay, sourceLabel, onSelectDay }: LiveTimelineProps) {
  const points = useMemo(
    () => buildTimelinePoints(timeline, analysis, maxDay),
    [timeline, analysis, maxDay],
  );
  // The point the user clicked. It stays active while the slider sits on its day.
  const [pinnedId, setPinnedId] = useState<string | null>(() =>
    points.find(point => initialEventId && point.eventId === initialEventId)?.id ?? null,
  );
  const railRef = useRef<HTMLDivElement>(null);
  const activeIndex = activePointIndex(points, day, pinnedId);
  const active = activeIndex >= 0 ? points[activeIndex] : undefined;

  const [webgl] = useState(supportsWebGL);
  const [mode, setMode] = useState<'3d' | '2d'>(webgl ? '3d' : '2d');
  useEffect(() => {
    const rail = railRef.current;
    const chip = rail?.children[activeIndex] as HTMLElement | undefined;
    if (!rail || !chip) return;
    const left = chip.getBoundingClientRect().left - rail.getBoundingClientRect().left;
    if (mode === '2d') {
      const top = chip.getBoundingClientRect().top - rail.getBoundingClientRect().top;
      rail.scrollTop += top - (rail.clientHeight - chip.offsetHeight) / 2;
    } else {
      rail.scrollLeft += left - (rail.clientWidth - chip.offsetWidth) / 2;
    }
  }, [activeIndex, mode]);

  const [travelling, setTravelling] = useState(false);
  const [notice, setNotice] = useState(webgl ? '' : '2D replay · Select an event to see the board at that moment.');

  const onTravelChange = useCallback((value: boolean) => setTravelling(value), []);

  const fallBackTo2D = useCallback(() => {
    setTravelling(false);
    setMode('2d');
    setNotice('The 3D view stopped. Showing the 2D timeline.');
  }, []);

  const toggleMode = () => {
    setTravelling(false);
    setNotice('');
    setMode((current) => (current === '3d' ? '2d' : '3d'));
  };

  const selectIndex = (index: number) => {
    const point = points[index];
    if (!point) return;
    setPinnedId(point.id);
    onSelectDay(point.day);
  };

  const rail = (
    <div
      ref={railRef}
      className="live-timeline-rail"
      role="group"
      aria-label="Timeline points"
      onKeyDown={(event) => moveFocus(event, activeIndex, points.length, selectIndex)}
    >
      {points.map((point, index) => (
        <button
          key={point.id}
          type="button"
          aria-label={pointLabel(point)}
          className={`live-timeline-chip kind-${point.kind}`}
          aria-pressed={index === activeIndex}
          onClick={() => selectIndex(index)}
        >
          <span className="live-timeline-chip-day">Day {formatDay(point.day)}</span>
          <span className="live-timeline-chip-title">{point.title}</span>
        </button>
      ))}
    </div>
  );

  return (
    <section className="live-timeline" aria-labelledby="live-timeline-title">
      <div className="live-timeline-head">
        <div>

          <h3 id="live-timeline-title">Release timeline</h3>
          <p>Pick an event to view the board on that day.</p>
        </div>

        <div className="live-timeline-tools">
          <span className="pill pill-warning">{sourceLabel}</span>
          {webgl && (
            <button type="button" className="button button-secondary live-timeline-toggle" onClick={toggleMode}>
              {mode === '3d' ? 'Use 2D view' : 'Use 3D view'}
            </button>
          )}
        </div>
      </div>

      {notice && (
        <p className="live-timeline-notice" role="status">
          {notice}
        </p>
      )}

      {points.length === 0 || !active ? (
        <div className="replay-empty">No timeline events are available for this release yet.</div>
      ) : (
        <>
          {mode === '3d' ? (
            <div className="live-timeline-stage" data-mode="3d" data-travel={travelling ? 'travelling' : 'idle'}>
              <SceneBoundary onError={fallBackTo2D}>
                <Suspense
                  fallback={
                    <div className="live-timeline-loading" role="status">
                      Loading 3D timeline…
                    </div>
                  }
                >
                  <TimelineScene3D
                    points={points}
                    activeIndex={activeIndex}
                    onSelectPoint={selectIndex}
                    onTravelChange={onTravelChange}
                    onContextLost={fallBackTo2D}
                  />
                </Suspense>
              </SceneBoundary>
            </div>
          ) : (
            <div className="live-timeline-stage live-timeline-stage-2d" data-mode="2d">
              {rail}
            </div>
          )}

          {mode === '3d' && rail}

          <div className="live-timeline-card" aria-live="polite">
            <span className="eyebrow">
              POINT {activeIndex + 1} OF {points.length} · DAY {formatDay(active.day)}
            </span>
            <strong>{active.title}</strong>
            <span>{active.detail}</span>
          </div>
        </>
      )}
    </section>
  );
}
