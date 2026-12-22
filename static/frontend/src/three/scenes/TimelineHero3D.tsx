import { useEffect, useMemo, useRef, type MutableRefObject, type ReactNode } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import {
  AdditiveBlending,
  Color,
  GridHelper,
  InstancedMesh,
  LineCurve3,
  Matrix4,
  Mesh,
  Object3D,
  Quaternion,
  SphereGeometry,
  TubeGeometry,
  Vector3,
} from 'three';
import type { AnalysisResult, Timeline } from '../../shared/types';
import { SceneCanvas, useSceneState } from '../SceneCanvas';
import { Butterfly3D, type ButterflyPath } from '../Butterfly3D';
import { useDisposable } from '../common';
import { PALETTE } from '../palette';
import { buildTimelinePoints, type TimelinePoint } from '../../timeline/timelinePoints';
import type { HeroCard } from '../../timeline/heroCards';

/**
 * Rewind stage: a glowing release track. Every event is a marker on it, a light travels the rail
 * with a butterfly flying above it, and the cards float over the markers their real day points to.
 * Cards stay inside the frame and are stacked so they never cover each other.
 */

const RAIL_Y = -0.35;
const CARD_OFFSETS = [-60, 60, 0];
const CARD_LIFT = 26;
const CARD_GAP = 12;
const EDGE = 8;

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function markerPosition(p: TimelinePoint): Vector3 {
  return new Vector3(p.position[0], RAIL_Y + 0.08 + p.position[1] * 0.35, p.position[2] * 0.35);
}

function nearestPoint(points: TimelinePoint[], day: number): TimelinePoint | null {
  let best: TimelinePoint | null = null;
  for (const p of points) {
    if (!best || Math.abs(p.day - day) < Math.abs(best.day - day)) best = p;
  }
  return best;
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

function overlaps(a: Box, b: Box) {
  return a.x < b.x + b.w + CARD_GAP / 2 && b.x < a.x + a.w + CARD_GAP / 2 && a.y < b.y + b.h + CARD_GAP / 2 && b.y < a.y + a.h + CARD_GAP / 2;
}

function TimelineScene({
  points,
  cards,
  anchors,
  labels,
}: {
  points: TimelinePoint[];
  cards: HeroCard[];
  anchors: MutableRefObject<Object3D[]>;
  labels: MutableRefObject<(HTMLElement | null)[]>;
}) {
  const { animate, active } = useSceneState();
  const invalidate = useThree((state) => state.invalidate);
  const camera = useThree((state) => state.camera);
  const size = useThree((state) => state.size);
  const markers = useRef<InstancedMesh>(null);
  const glows = useRef<InstancedMesh>(null);
  const head = useRef<Mesh>(null);
  const scratch = useMemo(() => new Vector3(), []);

  const xs = points.map((p) => p.position[0]);
  const minX = xs.length ? Math.min(...xs) : -1;
  const maxX = xs.length ? Math.max(...xs) : 1;
  const riskPoints = useMemo(() => points.filter((p) => p.kind === 'risk'), [points]);

  const rail = useDisposable(
    () => new TubeGeometry(new LineCurve3(new Vector3(minX - 0.4, RAIL_Y, 0), new Vector3(maxX + 0.4, RAIL_Y, 0)), 2, 0.03, 8, false),
    [minX, maxX],
  );
  const markerGeo = useDisposable(() => new SphereGeometry(0.075, 14, 12), []);
  const glowGeo = useDisposable(() => new SphereGeometry(0.2, 16, 12), []);
  const headGeo = useDisposable(() => new SphereGeometry(0.12, 16, 12), []);
  const grid = useMemo(() => {
    const g = new GridHelper(24, 24, PALETTE.herring, PALETTE.ink);
    g.position.y = RAIL_Y - 0.6;
    return g;
  }, []);

  const flight = useMemo<ButterflyPath>(
    () => ({ center: new Vector3(minX, RAIL_Y + 0.55, 0.3), radius: new Vector3(0.12, 0.06, 0.1), speed: 0.4, phase: 0, flap: 10, variant: 0, scale: 0.5 }),
    [minX],
  );

  useEffect(() => {
    const mesh = markers.current;
    if (!mesh) return;
    const m = new Matrix4();
    const color = new Color();
    const q = new Quaternion();
    points.forEach((p, i) => {
      const s = p.kind === 'risk' || p.kind === 'start' ? 2.4 : 1.25;
      m.compose(markerPosition(p), q, new Vector3(s, s, s));
      mesh.setMatrixAt(i, m);
      color.set(p.kind === 'risk' ? PALETTE.peach : p.kind === 'finding' || p.kind === 'ship' ? PALETTE.mint : PALETTE.lavenderSoft);
      mesh.setColorAt(i, color);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    invalidate();
  }, [points, invalidate]);

  useEffect(() => {
    const mesh = glows.current;
    if (!mesh) return;
    const m = new Matrix4();
    const q = new Quaternion();
    riskPoints.forEach((p, i) => {
      m.compose(markerPosition(p), q, new Vector3(1, 1, 1));
      mesh.setMatrixAt(i, m);
    });
    mesh.instanceMatrix.needsUpdate = true;
    invalidate();
  }, [riskPoints, invalidate]);

  const cardAnchors = useMemo(
    () =>
      cards.map((card) => {
        const o = new Object3D();
        const p = nearestPoint(points, card.day);
        if (p) o.position.copy(markerPosition(p)).add(new Vector3(0, 0.22, 0));
        return o;
      }),
    [cards, points],
  );

  useEffect(() => {
    anchors.current = cardAnchors;
  }, [anchors, cardAnchors]);

  useFrame((state) => {
    if (!active) return;
    const t = state.clock.elapsedTime;
    const headX = minX + (animate ? ((t * 0.07) % 1) : 0) * (maxX - minX);
    if (head.current) head.current.position.x = headX;
    flight.center.set(headX, RAIL_Y + 0.55 + (animate ? Math.sin(t * 1.3) * 0.05 : 0), 0.3);

    // Place each card over its marker, keep it inside the frame, and lift it out of any card it would cover.
    const W = size.width;
    const H = size.height;
    const boxes: { el: HTMLElement; x: number; y: number; w: number; h: number; visible: boolean }[] = [];
    anchors.current.forEach((anchor, i) => {
      const el = labels.current[i];
      if (!anchor || !el) return;
      anchor.getWorldPosition(scratch).project(camera);
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      const nudge = CARD_OFFSETS[i % CARD_OFFSETS.length];
      const cx = ((scratch.x + 1) / 2) * W + nudge;
      const cy = ((1 - scratch.y) / 2) * H;
      boxes.push({
        el,
        x: clamp(cx - w / 2, EDGE, W - w - EDGE),
        y: clamp(cy - h - CARD_LIFT, EDGE, H - h - EDGE),
        w,
        h,
        visible: scratch.z < 1,
      });
    });
    boxes.sort((a, b) => a.x - b.x);
    const placed: Box[] = [];
    for (const b of boxes) {
      let y = b.y;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const hit = placed.find((p) => overlaps(p, { x: b.x, y, w: b.w, h: b.h }));
        if (!hit) break;
        const above = hit.y - b.h - CARD_GAP;
        y = above >= EDGE ? above : clamp(hit.y + hit.h + CARD_GAP, EDGE, H - b.h - EDGE);
      }
      placed.push({ x: b.x, y, w: b.w, h: b.h });
      b.el.style.transform = `translate(${b.x.toFixed(1)}px, ${y.toFixed(1)}px)`;
      b.el.style.opacity = b.visible ? '1' : '0';
    }

    if (animate) state.invalidate();
  });

  useEffect(() => {
    if (active) invalidate();
  }, [active, invalidate]);

  return (
    <>
      <primitive object={grid} />
      <mesh geometry={rail}>
        <meshBasicMaterial color={PALETTE.lavender} transparent opacity={0.85} />
      </mesh>
      <instancedMesh key={`m${points.length}`} ref={markers} args={[markerGeo, undefined, points.length]}>
        <meshBasicMaterial />
      </instancedMesh>
      <instancedMesh key={`g${riskPoints.length}`} ref={glows} args={[glowGeo, undefined, riskPoints.length]}>
        <meshBasicMaterial color={PALETTE.peach} transparent opacity={0.3} blending={AdditiveBlending} depthWrite={false} />
      </instancedMesh>
      <mesh ref={head} geometry={headGeo} position={[minX, RAIL_Y + 0.02, 0]}>
        <meshBasicMaterial color={PALETTE.amber} transparent opacity={0.95} blending={AdditiveBlending} depthWrite={false} />
      </mesh>
      <Butterfly3D path={flight} />
      {cardAnchors.map((o, i) => (
        <primitive key={`a${i}`} object={o} />
      ))}
    </>
  );
}

export interface TimelineHero3DProps {
  timeline: Timeline;
  analysis: AnalysisResult | null;
  maxDay: number;
  cards: HeroCard[];
  fallback: ReactNode;
}

export default function TimelineHero3D({ timeline, analysis, maxDay, cards, fallback }: TimelineHero3DProps) {
  const points = useMemo(() => buildTimelinePoints(timeline, analysis, maxDay), [timeline, analysis, maxDay]);
  const anchors = useRef<Object3D[]>([]);
  const cardRefs = useRef<(HTMLElement | null)[]>([]);

  return (
    <div className="timeline-hero">
      <SceneCanvas
        label="3D release timeline. Each event is a marker on the track, a butterfly rides the playhead, and event cards float over their markers."
        fallback={fallback}
        cameraPosition={[0, 3.2, 15]}
        lookAt={[0, -0.2, 0]}
        fov={36}
        className="timeline-hero-scene"
      >
        <TimelineScene points={points} cards={cards} anchors={anchors} labels={cardRefs} />
      </SceneCanvas>
      <div className="timeline-hero-cards" aria-hidden="true">
        {cards.map((card, i) => (
          <div key={card.id} className="hero-card" ref={(el) => { cardRefs.current[i] = el; }}>
            <span className="hero-card-label">{card.label}</span>
            <strong>{card.title}</strong>
            <span className="hero-card-day">Day {Number.isInteger(card.day) ? card.day : card.day.toFixed(1)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}