import { useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useFrame, useThree } from '@react-three/fiber';
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  Line,
  LineBasicMaterial,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  Points,
  PointsMaterial,
  SphereGeometry,
  Vector3,
} from 'three';
import { SceneCanvas, useSceneState } from '../SceneCanvas';
import { readButterflyTokens, withAlpha } from '../Butterfly3D';
import { MorphoButterfly3D, type MorphoPath } from '../MorphoButterfly3D';
import { useDisposable } from '../common';
import { PALETTE } from '../palette';
import {
  getDashboardScene,
  scheduleMeasure,
  subscribeDashboardScene,
  type DashboardSceneState,
} from '../dashboardScene';

/**
 * One persistent butterfly for the whole Dashboard. It flies to each section in order as the
 * page scrolls, rests near the section on screen, and goes to the Root Cause section when a root
 * cause is selected. It stays hidden while the Hero card is on screen, because the Hero has its
 * own butterfly. A soft sparkle orbit in lavender and peach surrounds it.
 */

const CAMERA_Z = 10;
const FOV = 40;
const MAX_LINKS = 6;
const DUST = 170;
const ORBIT_COUNT = 90;
const MAX_SPEED = 2.2;
const TOP_MARGIN = 140;
const SECTIONS = ['finding', 'map', 'card:rewind', 'card:whatif', 'card:watch'] as const;
const Z_AXIS = new Vector3(0, 0, 1);

type Rect = { x: number; y: number; w: number; h: number };
type Anchor = { x: number; y: number; scale: number };

function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

function glowTexture(color: string): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const gradient = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
    gradient.addColorStop(0, withAlpha(color, 0.55));
    gradient.addColorStop(0.4, withAlpha(color, 0.18));
    gradient.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 256, 256);
  }
  return new CanvasTexture(canvas);
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function wrapAngle(a: number) {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

/** Where the butterfly rests for a section, in viewport pixels, beside the text (never on top of it). */
function anchorFor(key: string, rect: Rect, width: number, height: number): Anchor {
  const right = rect.x + rect.w + 56;
  const left = rect.x - 56;
  const x = right + 60 <= width - 28 ? right : rect.x >= 380 ? left : right;
  return {
    x: clamp(x, 28, width - 28),
    y: clamp(rect.y + rect.h * 0.5, TOP_MARGIN, height - 80),
    scale: 0.8,
  };
}

/**
 * Picks the destination. A selected root cause sends the butterfly to Finding (the root cause
 * section). Otherwise it rests at the visible section nearest the reading line, so it moves in
 * page order as the user scrolls.
 */
function pickAnchor(scene: DashboardSceneState, width: number, height: number): Anchor | null {
  const visible = (rect: Rect | undefined) =>
    Boolean(rect) && rect!.y + rect!.h > TOP_MARGIN && rect!.y < height;

  if (scene.focus && visible(scene.rects.finding)) {
    return anchorFor('finding', scene.rects.finding!, width, height);
  }

  const reading = height * 0.45;
  let best: Anchor | null = null;
  let bestDist = Infinity;
  for (const key of SECTIONS) {
    const rect = scene.rects[key];
    if (!visible(rect)) continue;
    const dist = Math.abs(rect!.y + rect!.h / 2 - reading);
    if (dist < bestDist) {
      bestDist = dist;
      best = anchorFor(key, rect!, width, height);
    }
  }
  return best;
}

function linePool(): Line {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(6), 3));
  const line = new Line(
    geometry,
    new LineBasicMaterial({
      color: PALETTE.lavenderSoft,
      transparent: true,
      opacity: 0.28,
      blending: AdditiveBlending,
      depthWrite: false,
    }),
  );
  line.frustumCulled = false;
  line.visible = false;
  return line;
}

function FieldScene() {
  const { animate, active } = useSceneState();
  const invalidate = useThree((state) => state.invalidate);
  const gl = useThree((state) => state.gl);
  const size = useThree((state) => state.size);

  const fly: MorphoPath = useMemo(
    () => ({ center: new Vector3(), vel: new Vector3(), roll: 0, speed: 1, scale: 0.8 }),
    [],
  );
  const position = useMemo(() => new Vector3(), []);
  const velocity = useMemo(() => new Vector3(), []);
  const placed = useRef(false);
  const roll = useRef(0);
  const heading = useRef(0);

  const glowColor = useMemo(() => readButterflyTokens().glow, []);
  const glow = useDisposable(() => glowTexture(glowColor), [glowColor]);
  const dotGeo = useDisposable(() => new SphereGeometry(0.04, 12, 10), []);
  const pool = useMemo(() => Array.from({ length: MAX_LINKS }, () => linePool()), []);
  const dust = useMemo(() => {
    const rand = seeded(7);
    const positions = new Float32Array(DUST * 3);
    for (let i = 0; i < DUST; i += 1) {
      positions[i * 3] = (rand() - 0.5) * 16;
      positions[i * 3 + 1] = (rand() - 0.5) * 10;
      positions[i * 3 + 2] = -0.5 - rand() * 5;
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(positions, 3));
    return new Points(
      geometry,
      new PointsMaterial({
        color: PALETTE.lavenderSoft,
        size: 0.045,
        transparent: true,
        opacity: 0.5,
        depthWrite: false,
        blending: AdditiveBlending,
      }),
    );
  }, []);

  // Sparkle orbit: lavender and peach particles that circle the butterfly, with no hard ring
  const orbitSeeds = useMemo(
    () =>
      Array.from({ length: ORBIT_COUNT }, () => ({
        a: Math.random() * Math.PI * 2,
        r: 1.3 + Math.random() * 0.5,
        s: 0.4 + Math.random() * 0.8,
        z: (Math.random() - 0.5) * 0.4,
      })),
    [],
  );
  const orbitGeo = useMemo(() => {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(ORBIT_COUNT * 3), 3));
    const lavender = new Color(PALETTE.lavenderSoft);
    const peach = new Color(PALETTE.peach);
    const colors = new Float32Array(ORBIT_COUNT * 3);
    for (let i = 0; i < ORBIT_COUNT; i += 1) {
      const c = Math.random() < 0.5 ? lavender : peach;
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }
    g.setAttribute('color', new BufferAttribute(colors, 3));
    return g;
  }, []);
  const orbit = useMemo(
    () =>
      new Points(
        orbitGeo,
        new PointsMaterial({
          vertexColors: true,
          size: 0.05,
          transparent: true,
          opacity: 0.8,
          depthWrite: false,
          blending: AdditiveBlending,
        }),
      ),
    [orbitGeo],
  );

  const dots = useRef<Mesh[]>([]);
  const glowMesh = useRef<Mesh>(null);
  const dustRoot = useRef<Object3D>(null);

  useFrame((state, delta) => {
    const scene = getDashboardScene();
    const { width, height } = size;
    const wpp = (2 * Math.tan(MathUtils.degToRad(FOV / 2)) * CAMERA_Z) / Math.max(1, height);
    const toWorld = (x: number, y: number) =>
      new Vector3((x - width / 2) * wpp, -(y - height / 2) * wpp, 0);
    const clampToScreen = (x: number, y: number) => ({
      x: clamp(x, 28, width - 28),
      y: clamp(y, 28, height - 28),
    });
    const time = state.clock.elapsedTime;

    // Hero has its own butterfly, so the global one stays hidden while the Hero is on screen
    const heroRect = scene.rects.hero;
    const heroOnScreen =
      Boolean(heroRect) && heroRect!.y + heroRect!.h > 0 && heroRect!.y < height * 0.6;
    const anchor = pickAnchor(scene, width, height);
    if (dustRoot.current) dustRoot.current.visible = !heroOnScreen;
    const showFly = !heroOnScreen && Boolean(anchor);

    if (showFly && anchor) {
      const goal = toWorld(anchor.x, anchor.y);

      if (!animate || !placed.current) {
        position.copy(goal);
        velocity.set(0, 0, 0);
        fly.scale = anchor.scale;
        placed.current = true;
      } else {
        fly.scale += (anchor.scale - fly.scale) * (1 - Math.exp(-delta * 2.4));

        const dist = position.distanceTo(goal);
        const near = dist < 0.7;

        // Hovering: a small loop around the focal point once the butterfly has arrived
        const loop = near
          ? new Vector3(Math.cos(time * 0.7) * 0.22, Math.sin(time * 1.3) * 0.14, 0)
          : new Vector3();
        const aim = goal.clone().add(loop).sub(position);

        // Curved approach: the path bows gently in the screen plane instead of a straight line
        if (!near) aim.applyAxisAngle(Z_AXIS, Math.sin(time * 0.9) * 0.35);

        // Slows down as it nears the goal, so it settles without overshooting
        const aimLen = aim.length();
        if (aimLen > 1e-6) {
          aim.multiplyScalar(Math.min(MAX_SPEED, aimLen * 2.2) / aimLen);
        }
        velocity.lerp(aim, 1 - Math.exp(-delta * 2.2));
        position.addScaledVector(velocity, delta);
      }
    }

    if (!showFly) fly.scale = 0;
  orbit.visible = false;
    if (glowMesh.current) glowMesh.current.visible = showFly;

    // Banking: roll follows how fast the heading is turning
    const speedNow = velocity.length();
    const h = speedNow > 0.02 ? Math.atan2(velocity.y, velocity.x) : heading.current;
    const turn = wrapAngle(h - heading.current) / Math.max(delta, 1e-4);
    heading.current = h;
    const rollTarget = animate ? clamp(-turn * 0.08, -0.5, 0.5) : 0;
    roll.current += (rollTarget - roll.current) * (1 - Math.exp(-delta * 3));

    fly.center.copy(position);
    fly.vel.copy(velocity);
    fly.roll = roll.current;
    fly.speed = 0.8 + Math.min(1, speedNow / MAX_SPEED) * 1.2;

    if (glowMesh.current) glowMesh.current.position.set(position.x, position.y, -0.6);

    // Sparkle orbit follows the butterfly
    if (animate) {
      const attr = orbitGeo.getAttribute('position') as BufferAttribute;
      const arr = attr.array as Float32Array;
      orbitSeeds.forEach((p, i) => {
        const a = p.a + time * p.s * 0.6;
        arr[i * 3] = position.x + Math.cos(a) * p.r;
        arr[i * 3 + 1] = position.y + Math.sin(a) * p.r * 0.6;
        arr[i * 3 + 2] = position.z + p.z;
      });
      attr.needsUpdate = true;
    }

    // Dependency lines show only while a root cause is focused or hovered
    const linked = scene.links
      .map((key) => scene.rects[`issue:${key}`])
      .filter((rect): rect is NonNullable<typeof rect> => Boolean(rect))
      .slice(0, MAX_LINKS);

    pool.forEach((line, i) => {
      const rect = linked[i];
      const inView =
        Boolean(rect) &&
        rect!.y + rect!.h > 0 &&
        rect!.y < height &&
        rect!.x + rect!.w > 0 &&
        rect!.x < width;
      line.visible = inView && (scene.focus !== null || scene.hover !== null);
      const dot = dots.current[i];
      if (dot) dot.visible = line.visible && animate;
      if (!rect) return;
      const end = clampToScreen(rect.x + rect.w / 2, rect.y + rect.h / 2);
      const endWorld = toWorld(end.x, end.y);
      const attr = line.geometry.getAttribute('position') as BufferAttribute;
      attr.setXYZ(0, position.x, position.y, position.z);
      attr.setXYZ(1, endWorld.x, endWorld.y, endWorld.z);
      attr.needsUpdate = true;
      if (dot) {
        const k = animate ? (time * 0.45 + i / MAX_LINKS) % 1 : 1;
        dot.position.copy(position).lerp(endWorld, k);
        (dot.material as MeshBasicMaterial).opacity = Math.sin(k * Math.PI) * 0.9;
      }
    });

    if (dustRoot.current && animate) dustRoot.current.rotation.y = Math.sin(time * 0.05) * 0.08;
    if (animate && active) state.invalidate();
  });

  useEffect(() => subscribeDashboardScene(() => invalidate()), [invalidate]);

  useEffect(() => {
    gl.domElement.closest('.scene-canvas')?.setAttribute('data-ready', 'true');
    scheduleMeasure();
  }, [gl]);

  useEffect(() => {
    if (active) invalidate();
  }, [active, invalidate]);

  return (
    <>
      <ambientLight intensity={0.7} />
      <directionalLight position={[2, 3, 6]} intensity={1.1} color="#f4e9ff" />
      <pointLight position={[-3, 0.5, 4]} intensity={6} color={PALETTE.peach} distance={14} />
      <primitive ref={dustRoot} object={dust} />
      <primitive object={orbit} />
      {pool.map((line, i) => (
        <primitive key={`l${i}`} object={line} />
      ))}
      {Array.from({ length: MAX_LINKS }, (_, i) => (
        <mesh
          key={`d${i}`}
          ref={(m) => {
            if (m) dots.current[i] = m;
          }}
          geometry={dotGeo}
          visible={false}
        >
          <meshBasicMaterial
            color={PALETTE.peach}
            transparent
            opacity={0}
            blending={AdditiveBlending}
            depthWrite={false}
          />
        </mesh>
      ))}
      <mesh ref={glowMesh} scale={2.6}>
        <planeGeometry args={[1, 1]} />
        <meshBasicMaterial
          map={glow}
          transparent
          opacity={0.8}
          blending={AdditiveBlending}
          depthWrite={false}
        />
      </mesh>
      <MorphoButterfly3D path={fly} animate={animate && active} baseSize={2.4} />
    </>
  );
}

export default function DashboardField3D() {
  return createPortal(
    <SceneCanvas
      label="Butterfly field across the dashboard. The butterfly moves between sections as you scroll."
      fallback={null}
      cameraPosition={[0, 0, CAMERA_Z]}
      fov={FOV}
      className="dashboard-field"
    >
      <FieldScene />
    </SceneCanvas>,
    document.body,
  );
}