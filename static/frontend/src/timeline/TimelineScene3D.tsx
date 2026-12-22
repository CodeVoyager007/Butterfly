import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CatmullRomCurve3,
  Color,
  DoubleSide,
  Group,
  InstancedMesh,
  Matrix4,
  SphereGeometry,
  TubeGeometry,
  Vector3,
} from 'three';
import type { TimelinePoint, TimelinePointKind } from './timelinePoints';
import { SceneCanvas } from '../three/SceneCanvas';
import { Butterfly3D, type ButterflyPath } from '../three/Butterfly3D';
import { prefersReducedMotion } from '../three/webgl';

/**
 * React Three Fiber scene for the Live Timeline. Loaded lazily from LiveTimeline,
 * so browsers that use the 2D view never download three.js.
 * The selected point and the points around it form the highlighted chain; everything else is
 * smaller and dimmer. One butterfly circles the selected point, and its label floats over it.
 */

const KIND_COLOR: Record<TimelinePointKind, string> = {
  start: '#7ac6ff',
  activity: '#528fca',
  milestone: '#addbff',
  risk: '#f4bfaf',
  finding: '#f4d9a0',
  ship: '#a8e6c4',
};

const HOVER_SCALE = 1.6;
const CHAIN_SCALE = 1.9;
const FAR_SCALE = 0.55;
const FAR_DIM = 0.45;
/** Points within this many steps of the selected point belong to the highlighted chain. */
const CHAIN_RADIUS = 3;

/** How far above the selected point the butterfly flies. */
const BUTTERFLY_HEIGHT = 1.6;

/** Camera sits in front of and above each point, so points read with perspective. */
const CAMERA_OFFSET = new Vector3(1.2, 1.6, 6.2);
const DURATION_MIN = 0.32;
const DURATION_MAX = 1.1;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function cubicBezier(p0: Vector3, p1: Vector3, p2: Vector3, p3: Vector3, t: number, out: Vector3): Vector3 {
  const u = 1 - t;
  return out
    .set(0, 0, 0)
    .addScaledVector(p0, u * u * u)
    .addScaledVector(p1, 3 * u * u * t)
    .addScaledVector(p2, 3 * u * t * t)
    .addScaledVector(p3, t * t * t);
}

interface Tween {
  start: number;
  duration: number;
  fromPos: Vector3;
  c1: Vector3;
  c2: Vector3;
  toPos: Vector3;
  fromLook: Vector3;
  toLook: Vector3;
}

/**
 * Moves the camera along a curved, eased path to the active point. The path
 * rises over the track and dips back down, so the move has depth. A new target
 * starts from wherever the camera is now, so rapid clicks retarget smoothly.
 */
function CameraRig({
  points,
  activeIndex,
  onTravelChange,
}: {
  points: TimelinePoint[];
  activeIndex: number;
  onTravelChange: (travelling: boolean) => void;
}) {
  const { camera, invalidate } = useThree();
  const look = useRef(new Vector3());
  const tween = useRef<Tween | null>(null);
  const primed = useRef(false);

  useEffect(() => {
    const point = points[activeIndex];
    if (!point) return;

    const target = new Vector3(...point.position);
    const toPos = target.clone().add(CAMERA_OFFSET);

    if (!primed.current) {
      primed.current = true;
      camera.position.copy(toPos);
      look.current.copy(target);
      camera.lookAt(look.current);
      invalidate();
      return;
    }

    const distance = camera.position.distanceTo(toPos);
    if (prefersReducedMotion() || distance < 0.02) {
      tween.current = null;
      camera.position.copy(toPos);
      look.current.copy(target);
      camera.lookAt(look.current);
      onTravelChange(false);
      invalidate();
      return;
    }

    const fromPos = camera.position.clone();
    const arc = Math.min(3.5, 0.3 + distance * 0.22);
    tween.current = {
      start: -1,
      duration: clamp(0.9 + distance * 0.11, DURATION_MIN, DURATION_MAX),
      fromPos,
      c1: fromPos.clone().lerp(toPos, 0.3).add(new Vector3(0, arc, 0)),
      c2: fromPos.clone().lerp(toPos, 0.7).add(new Vector3(0, arc * 0.6, 0)),
      toPos,
      fromLook: look.current.clone(),
      toLook: target,
    };
    onTravelChange(true);
    invalidate();
  }, [points, activeIndex, camera, invalidate, onTravelChange]);

  useFrame((state) => {
    const current = tween.current;
    if (!current) return;

    if (current.start < 0) current.start = state.clock.elapsedTime;
    const progress = Math.min(1, (state.clock.elapsedTime - current.start) / current.duration);
    const eased = easeInOutCubic(progress);

    cubicBezier(current.fromPos, current.c1, current.c2, current.toPos, eased, camera.position);
    look.current.lerpVectors(current.fromLook, current.toLook, eased);
    camera.lookAt(look.current);

    if (progress < 1) {
      state.invalidate();
    } else {
      tween.current = null;
      onTravelChange(false);
    }
  });

  return null;
}

/** Every timeline point as one instanced mesh. Chain points are larger; the rest are smaller and dimmer. */
function PointCloud({
  points,
  activeIndex,
  onSelectPoint,
}: {
  points: TimelinePoint[];
  activeIndex: number;
  onSelectPoint: (index: number) => void;
}) {
  const meshRef = useRef<InstancedMesh>(null);
  const [hovered, setHovered] = useState(-1);
  const invalidate = useThree((state) => state.invalidate);
  const geometry = useMemo(() => new SphereGeometry(0.07, 14, 10), []);

  useLayoutEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const matrix = new Matrix4();
    const color = new Color();
    points.forEach((point, index) => {
      const inChain = Math.abs(index - activeIndex) <= CHAIN_RADIUS;
      const scale = index === hovered ? HOVER_SCALE : inChain ? CHAIN_SCALE : FAR_SCALE;
      matrix.makeScale(scale, scale, scale);
      matrix.setPosition(point.position[0], point.position[1], point.position[2]);
      mesh.setMatrixAt(index, matrix);
      color.set(KIND_COLOR[point.kind]);
      if (!inChain && index !== hovered) color.multiplyScalar(FAR_DIM);
      mesh.setColorAt(index, color);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    invalidate();
  }, [points, activeIndex, hovered, invalidate]);

  useEffect(() => () => {
    geometry.dispose();
  }, [geometry]);

  return (
    <instancedMesh
      ref={meshRef}
      args={[geometry, undefined, points.length]}
      frustumCulled={false}
      onClick={(event: ThreeEvent<MouseEvent>) => {
        event.stopPropagation();
        if (event.instanceId !== undefined) onSelectPoint(event.instanceId);
      }}
      onPointerMove={(event: ThreeEvent<PointerEvent>) => {
        event.stopPropagation();
        if (event.instanceId !== undefined && event.instanceId !== hovered) {
          setHovered(event.instanceId);
          document.body.style.cursor = 'pointer';
        }
      }}
      onPointerOut={() => {
        setHovered(-1);
        document.body.style.cursor = '';
      }}
    >
      <meshStandardMaterial emissive="#ffffff" emissiveIntensity={0.18} roughness={0.35} metalness={0.1} />
    </instancedMesh>
  );
}

/** Bright, glowing ring and core around the selected point, so the current moment is obvious at any zoom. */
function ActiveMarker({ point }: { point: TimelinePoint }) {
  const groupRef = useRef<Group>(null);
  const color = KIND_COLOR[point.kind];
  useFrame((state) => {
    const group = groupRef.current;
    if (!group) return;
    const pulse = 1 + Math.sin(state.clock.elapsedTime * 3) * 0.08;
    group.scale.setScalar(pulse);
  });
  return (
    <group ref={groupRef} position={point.position}>
      <mesh>
        <sphereGeometry args={[0.22, 20, 16]} />
        <meshStandardMaterial color={color} emissive={color} emissiveIntensity={1.8} roughness={0.25} />
      </mesh>
      <mesh>
        <sphereGeometry args={[0.5, 24, 18]} />
        <meshBasicMaterial color={color} transparent opacity={0.22} depthWrite={false} blending={AdditiveBlending} />
      </mesh>
      <mesh>
        <ringGeometry args={[0.46, 0.52, 64]} />
        <meshBasicMaterial color={color} transparent opacity={0.9} side={DoubleSide} />
      </mesh>
    </group>
  );
}

/** One butterfly that circles the selected point and glides to the next one when the selection changes. */
function ActiveButterfly({ point }: { point: TimelinePoint }) {
  const path = useMemo<ButterflyPath>(
    () => ({
      center: new Vector3(point.position[0], point.position[1] + BUTTERFLY_HEIGHT, point.position[2]),
      radius: new Vector3(0.75, 0.22, 0.75),
      speed: 0.5,
      phase: 0,
      flap: 11,
      variant: 0,
      scale: 0.42,
    }),
    // The path object is created once; its centre is moved below so the butterfly keeps its orbit.
    [],
  );
  const target = useMemo(() => new Vector3(), []);
  useFrame((_, delta) => {
    target.set(point.position[0], point.position[1] + BUTTERFLY_HEIGHT, point.position[2]);
    path.center.lerp(target, 1 - Math.exp(-delta * 4));
  });
  return <Butterfly3D path={path} />;
}

/** The chain of points around the selection, drawn as a bright tube on top of the faint full track. */
function ChainTrack({ points, activeIndex }: { points: TimelinePoint[]; activeIndex: number }) {
  const geometry = useMemo(() => {
    const from = Math.max(0, activeIndex - CHAIN_RADIUS);
    const to = Math.min(points.length - 1, activeIndex + CHAIN_RADIUS);
    if (to - from < 1) return null;
    const curve = new CatmullRomCurve3(points.slice(from, to + 1).map((p) => new Vector3(...p.position)));
    return new TubeGeometry(curve, 48, 0.04, 8, false);
  }, [points, activeIndex]);

  useEffect(() => () => geometry?.dispose(), [geometry]);

  if (!geometry) return null;
  return (
    <mesh geometry={geometry}>
      <meshBasicMaterial color="#f4d9d0" transparent opacity={0.9} blending={AdditiveBlending} depthWrite={false} />
    </mesh>
  );
}

function TrackLine({ points }: { points: TimelinePoint[] }) {
  const geometry = useMemo(() => {
    if (points.length < 2) return null;
    const curve = new CatmullRomCurve3(points.map((p) => new Vector3(...p.position)));
    return new TubeGeometry(curve, Math.max(64, points.length * 6), 0.018, 6, false);
  }, [points]);

  useEffect(() => () => geometry?.dispose(), [geometry]);

  if (!geometry) return null;

  return (
    <mesh geometry={geometry}>
      <meshBasicMaterial color="#7ac6ff" transparent opacity={0.14} />
    </mesh>
  );
}

/** Moves the DOM label of the selected point to its screen position on every frame. */
function LabelProjector({ point, labelRef }: { point: TimelinePoint; labelRef: RefObject<HTMLDivElement> }) {
  const camera = useThree((state) => state.camera);
  const size = useThree((state) => state.size);
  const scratch = useMemo(() => new Vector3(), []);
  useFrame(() => {
    const el = labelRef.current;
    if (!el) return;
    scratch.set(point.position[0], point.position[1] + 0.62, point.position[2]).project(camera);
    const x = ((scratch.x + 1) / 2) * size.width;
    const y = ((1 - scratch.y) / 2) * size.height;
    el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`;
    el.style.opacity = scratch.z < 1 ? '1' : '0';
  });
  return null;
}

/** Seeded starfield, so the background is the same on every load and gives depth parallax. */
function Starfield() {
  const geometry = useMemo(() => {
    const geo = new BufferGeometry();
    const count = 500;
    const positions = new Float32Array(count * 3);
    let seed = 7;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    for (let i = 0; i < count; i += 1) {
      positions[i * 3] = (random() - 0.5) * 70;
      positions[i * 3 + 1] = (random() - 0.5) * 26 + 4;
      positions[i * 3 + 2] = -6 - random() * 24;
    }
    geo.setAttribute('position', new BufferAttribute(positions, 3));
    return geo;
  }, []);

  useEffect(() => () => geometry.dispose(), [geometry]);

  return (
    <points geometry={geometry}>
      <pointsMaterial color="#addbff" size={0.07} sizeAttenuation transparent opacity={0.6} depthWrite={false} />
    </points>
  );
}

export interface TimelineScene3DProps {
  points: TimelinePoint[];
  activeIndex: number;
  onSelectPoint: (index: number) => void;
  onTravelChange: (travelling: boolean) => void;
  onContextLost: () => void;
}

export default function TimelineScene3D({
  points,
  activeIndex,
  onSelectPoint,
  onTravelChange,
  onContextLost,
}: TimelineScene3DProps) {
  const active = points[activeIndex] ?? points[0];
  const labelRef = useRef<HTMLDivElement>(null);

  return (
    <>
      <SceneCanvas
        label="3D release timeline. Select a point to fly the camera to it."
        fallback={null}
        cameraPosition={[0, 0, 10]}
        fov={42}
        onContextLost={onContextLost}
      >
        <fog attach="fog" args={['#0c1c36', 14, 40]} />
        <ambientLight intensity={0.6} />
        <directionalLight position={[4, 6, 6]} intensity={0.7} color="#f4e9ff" />
        <pointLight position={active.position} intensity={8} distance={14} color="#f4bfaf" />
        <Starfield />
        <gridHelper args={[60, 40, '#244b75', '#192f4a']} position={[0, -2.2, -3]} />
        <TrackLine points={points} />
        <ChainTrack points={points} activeIndex={activeIndex} />
        <PointCloud points={points} activeIndex={activeIndex} onSelectPoint={onSelectPoint} />
        <ActiveMarker point={active} />
        <ActiveButterfly point={active} />
        <LabelProjector point={active} labelRef={labelRef} />
        <CameraRig points={points} activeIndex={activeIndex} onTravelChange={onTravelChange} />
      </SceneCanvas>
      <div ref={labelRef} className="tl3d-label" aria-hidden="true">
        <span>Day {active.day.toFixed(1)}</span>
        <strong>{active.title}</strong>
      </div>
    </>
  );
}