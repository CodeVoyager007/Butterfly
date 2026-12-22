import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CatmullRomCurve3,
  CylinderGeometry,
  Color,
  DoubleSide,
  Group,
  Shape,
  ShapeGeometry,
  SphereGeometry,
  SRGBColorSpace,
  Texture,
  TubeGeometry,
  Vector3,
} from 'three';
import { useSceneState } from './SceneCanvas';
import { useDisposable } from './common';
import { PALETTE } from './palette';

/**
 * A butterfly built from shapes: forewing and hindwing outlines with a lavender-to-peach
 * gradient, eye spots, body and antennae. Each wing hinges on the body and flaps with an
 * asymmetric stroke (quick down, slow up). The whole insect follows a curved path and
 * faces its direction of travel.
 */

export interface ButterflyPath {
  center: Vector3;
  radius: Vector3;
  speed: number;
  phase: number;
  flap: number;
  variant: 0 | 1;
  scale: number;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function wingShape(kind: 'fore' | 'hind'): Shape {
  const s = new Shape();
  if (kind === 'fore') {
    s.moveTo(0, 0);
    s.bezierCurveTo(0.35, 0.12, 0.95, 0.28, 1.12, 0.62);
    s.bezierCurveTo(1.22, 0.88, 0.95, 1.02, 0.7, 0.98);
    s.bezierCurveTo(0.45, 0.94, 0.2, 0.7, 0, 0);
  } else {
    s.moveTo(0, 0);
    s.bezierCurveTo(0.12, -0.2, 0.62, -0.42, 0.78, -0.2);
    s.bezierCurveTo(0.9, 0.02, 0.7, 0.28, 0.42, 0.3);
    s.bezierCurveTo(0.2, 0.3, 0.02, 0.12, 0, 0);
  }
  return s;
}

/**
 * Butterfly colours come from CSS custom properties (--bf-*) in styles.css, so the look can be
 * changed in CSS without touching code. Read once per mount; reload the page to pick up changes.
 */
export interface ButterflyTokens {
  foreInner: string;
  foreOuter: string;
  hindInner: string;
  hindOuter: string;
  vein: string;
  spot: string;
  body: string;
  glow: string;
  margin: string;
}

export function readButterflyTokens(): ButterflyTokens {
  const css = getComputedStyle(document.documentElement);
  const get = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  return {
    foreInner: get('--bf-fore-inner', '#3fa8ff'),
    foreOuter: get('--bf-fore-outer', '#8893b3'),
    hindInner: get('--bf-hind-inner', '#d76c33'),
    hindOuter: get('--bf-hind-outer', '#d6cdc9'),
    vein: get('--bf-vein', '#100c20'),
    spot: get('--bf-spot', '#f4f8ff'),
    body: get('--bf-body', '#926ee5'),
    glow: get('--bf-glow', '#78b4ff'),
    margin: get('--bf-margin', '#401dbe'),
  };
}

/** Converts a #rrggbb token to rgba() with the given alpha. */
export function withAlpha(hex: string, alpha: number): string {
  const c = new Color(hex);
  return `rgba(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)},${alpha})`;
}

/** Wing edge is deeper lavender; the base warms toward peach. */
function wingGeometry(kind: 'fore' | 'hind', variant: 0 | 1, tokens: ButterflyTokens): BufferGeometry {
  const geo = new ShapeGeometry(wingShape(kind), 18);
  const pos = geo.getAttribute('position') as BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  // Forewing: bright blue at the hinge, deep blue at the edge. Hindwing: orange at the base, dark brown at the edge.
  const inner = new Color(kind === 'fore' ? tokens.foreInner : tokens.hindInner);
  const outer = new Color(kind === 'fore' ? tokens.foreOuter : tokens.hindOuter);
  const margin = new Color(tokens.margin);
  const tmp = new Color();
  for (let i = 0; i < pos.count; i += 1) {
    const t = clamp(Math.hypot(pos.getX(i), pos.getY(i)) / 1.2, 0, 1);
    // Morpho look: bright blue scales fade into a dark blue band, then a black margin at the edge.
    tmp.copy(inner).lerp(outer, clamp(t / 0.65, 0, 1));
    if (t > 0.7) tmp.lerp(margin, clamp((t - 0.7) / 0.2, 0, 1));
    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }
  geo.setAttribute('color', new BufferAttribute(colors, 3));

  // UVs run 0..1 across the wing, so the vein texture lands on it regardless of shape size.
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < pos.count; i += 1) {
    minX = Math.min(minX, pos.getX(i));
    maxX = Math.max(maxX, pos.getX(i));
    minY = Math.min(minY, pos.getY(i));
    maxY = Math.max(maxY, pos.getY(i));
  }
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i += 1) {
    uv[i * 2] = (pos.getX(i) - minX) / (maxX - minX);
    uv[i * 2 + 1] = (pos.getY(i) - minY) / (maxY - minY);
  }
  geo.setAttribute('uv', new BufferAttribute(uv, 2));
  return geo;
}

/** Vein pattern drawn on a canvas: a fan of curved veins leaving the wing hinge. Runs in the browser, no image file. */
function veinTexture(kind: 'fore' | 'hind', variant: 0 | 1, tokens: ButterflyTokens): CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  const ctx = canvas.getContext('2d');
  if (!ctx) return texture;

  const baseU = 0.03;
  const baseV = kind === 'fore' ? 0.04 : 0.58;
  const [start, end, reach] = kind === 'fore' ? [0.12, 1.3, 0.95] : [-0.95, 0.75, 0.62];
  const px = (u: number) => u * size;
  const py = (v: number) => (1 - v) * size;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, size, size);
  ctx.lineCap = 'round';
  ctx.strokeStyle = withAlpha(tokens.vein, variant === 0 ? 0.78 : 0.72);
  const veins = 11;
  for (let k = 0; k < veins; k += 1) {
    const angle = start + ((end - start) * k) / (veins - 1);
    const endU = baseU + Math.cos(angle) * reach;
    const endV = baseV + Math.sin(angle) * reach;
    const ctrlU = (baseU + endU) / 2 - Math.sin(angle) * 0.04;
    const ctrlV = (baseV + endV) / 2 + Math.cos(angle) * 0.04;
    ctx.lineWidth = k === 0 || k === veins - 1 ? 2 : 2.4;
    ctx.beginPath();
    ctx.moveTo(px(baseU), py(baseV));
    ctx.quadraticCurveTo(px(ctrlU), py(ctrlV), px(endU), py(endV));
    ctx.stroke();
  }
  texture.needsUpdate = true;
  return texture;
}

function eyeSpotGeometry(): ShapeGeometry {
  const s = new Shape();
  s.absellipse(0, 0, 0.12, 0.09, 0, Math.PI * 2, false, 0);
  return new ShapeGeometry(s, 16);
}

const SPOTS: [number, number][] = [
  [0.58, 0.78],
  [0.8, 0.62],
  [0.98, 0.46],
  [0.62, 0.4],
];

export function Butterfly3D({ path }: { path: ButterflyPath }) {
  const { active, animate } = useSceneState();
  const invalidate = useThree((state) => state.invalidate);
  const root = useRef<Group>(null);
  const leftWing = useRef<Group>(null);
  const rightWing = useRef<Group>(null);

  const tokens = useMemo(() => readButterflyTokens(), []);
  const fore = useDisposable(() => wingGeometry('fore', path.variant, tokens), [path.variant, tokens]);
  const hind = useDisposable(() => wingGeometry('hind', path.variant, tokens), [path.variant, tokens]);
  const foreVein = useDisposable(() => veinTexture('fore', path.variant, tokens), [path.variant, tokens]);
  const hindVein = useDisposable(() => veinTexture('hind', path.variant, tokens), [path.variant, tokens]);
  const eye = useDisposable(() => eyeSpotGeometry(), []);
  const body = useDisposable(() => new CylinderGeometry(0.035, 0.05, 0.9, 10), []);
  const head = useDisposable(() => new SphereGeometry(0.06, 10, 8), []);
  const antenna = useDisposable(() => {
    const curve = new CatmullRomCurve3([
      new Vector3(0, 0.02, 0),
      new Vector3(0.05, 0.14, 0.02),
      new Vector3(0.12, 0.2, 0.02),
    ]);
    return new TubeGeometry(curve, 8, 0.012, 6, false);
  }, []);

  const scratch = useMemo(() => ({ pos: new Vector3(), ahead: new Vector3() }), []);

  /** Places the butterfly on its path and drives the wings. */
  const update = (time: number) => {
    const group = root.current;
    if (!group) return;
    const t = time * path.speed + path.phase;
    const at = (u: number, out: Vector3) =>
      out.set(
        path.center.x + Math.sin(u) * path.radius.x,
        path.center.y + Math.sin(2 * u + 0.6) * path.radius.y,
        path.center.z + Math.cos(u) * path.radius.z,
      );
    group.position.copy(at(t, scratch.pos));
    group.up.set(0, 1, 0);
    group.lookAt(at(t + 0.01, scratch.ahead));

    // Quick down-stroke, slow return. Wings rotate about the body axis (Z), so tips rise and fall.
    const stroke = Math.sin(time * path.flap);
    const angle = 0.3 + (stroke > 0 ? Math.pow(stroke, 0.7) * 0.4 : -Math.pow(-stroke, 1.4) * 0.25);
    if (leftWing.current) leftWing.current.rotation.z = -angle;
    if (rightWing.current) rightWing.current.rotation.z = angle;
  };

  useFrame((state) => {
    if (!active) return;
    // Scale is read every frame so the dashboard field can shrink the butterfly while it sits beside a card.
    if (root.current) root.current.scale.setScalar(path.scale);
    update(animate ? state.clock.elapsedTime : 0);
    if (animate) state.invalidate();
  });

  // Keep the pose correct when the scene is paused, resumed, or switched to reduced motion.
  useEffect(() => {
    if (!animate) {
      update(0);
      if (leftWing.current) leftWing.current.rotation.z = -0.5;
      if (rightWing.current) rightWing.current.rotation.z = 0.5;
    }
    invalidate();
    // update is recreated each render but only reads refs and the stable path.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [animate, invalidate]);

  // Resuming after the scene scrolls back into view needs one frame to restart the loop.
  useEffect(() => {
    if (active) invalidate();
  }, [active, invalidate]);

  const wingMaterial = (map: Texture) => (
    <meshPhysicalMaterial
      map={map}
      vertexColors
      side={DoubleSide}
      transparent
      opacity={0.92}
      roughness={0.3}
      metalness={0}
      clearcoat={0.6}
      clearcoatRoughness={0.25}
      iridescence={0.6}
      iridescenceIOR={1.3}
      iridescenceThicknessRange={[220, 480]}
      emissive="#14224a"
      emissiveIntensity={0.3}
    />
  );
  const spotMaterial = <meshBasicMaterial color={tokens.spot} transparent opacity={0.95} side={DoubleSide} />;
  const bodyMaterial = <meshStandardMaterial color={tokens.body} roughness={0.85} />;
  // White spots near the outer edge of the forewing, as on the reference butterfly.
  const spots = SPOTS.map(([x, y], i) => (
    <mesh key={i} geometry={eye} position={[x, y, 0.01]} scale={i % 2 ? 0.75 : 1}>
      {spotMaterial}
    </mesh>
  ));

  return (
    <group ref={root} scale={path.scale}>
      <mesh geometry={body} rotation={[Math.PI / 2, 0, 0]}>
        {bodyMaterial}
      </mesh>
      <mesh geometry={head} position={[0, 0, 0.46]}>
        {bodyMaterial}
      </mesh>
      <mesh geometry={antenna} position={[0.03, 0, 0.5]}>
        {bodyMaterial}
      </mesh>
      <mesh geometry={antenna} position={[-0.03, 0, 0.5]} rotation={[0, Math.PI, 0]}>
        {bodyMaterial}
      </mesh>

      <group ref={rightWing} position={[0.02, 0, 0.12]}>
        <group rotation={[-Math.PI / 2, 0, 0]}>
          <mesh geometry={hind}>{wingMaterial(hindVein)}</mesh>
          <mesh geometry={fore}>{wingMaterial(foreVein)}</mesh>
          {spots}
        </group>
      </group>
      <group ref={leftWing} position={[-0.02, 0, 0.12]}>
        <group rotation={[-Math.PI / 2, 0, 0]} scale={[-1, 1, 1]}>
          <mesh geometry={hind}>{wingMaterial(hindVein)}</mesh>
          <mesh geometry={fore}>{wingMaterial(foreVein)}</mesh>
          {spots}
        </group>
      </group>
    </group>
  );
}

