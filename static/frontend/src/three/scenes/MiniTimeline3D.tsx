import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { SceneCanvas, useSceneState } from '../SceneCanvas';

export type MiniMarker = { t: number; color: string };

type Props = { markers: MiniMarker[] };

const TUBE_SEGMENTS = 96;
const RADIAL_SEGMENTS = 12;

// Line ko cyan se pink gradient rang dena
function gradientTube(
  curve: THREE.Curve<THREE.Vector3>,
  radius: number,
  from: string,
  to: string,
) {
  const geo = new THREE.TubeGeometry(curve, TUBE_SEGMENTS, radius, RADIAL_SEGMENTS, false);
  const count = geo.attributes.position.count;
  const colors = new Float32Array(count * 3);
  const a = new THREE.Color(from);
  const b = new THREE.Color(to);
  const c = new THREE.Color();
  const ring = RADIAL_SEGMENTS + 1;

  for (let v = 0; v < count; v++) {
    const i = Math.floor(v / ring);
    c.copy(a).lerp(b, i / TUBE_SEGMENTS);
    colors[v * 3] = c.r;
    colors[v * 3 + 1] = c.g;
    colors[v * 3 + 2] = c.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

function Track({ markers }: Props) {
  const { animate, active } = useSceneState();
  const orbRef = useRef<THREE.Mesh>(null);
  const timeRef = useRef(0);

  const curve = useMemo(
    () =>
      new THREE.CatmullRomCurve3([
        new THREE.Vector3(-3, 0, 0),
        new THREE.Vector3(-0.45, 0.1, 0),
        new THREE.Vector3(0.49, -0.08, 0),
        new THREE.Vector3(3, 0, 0),
      ]),
    [],
  );

  const tubeGeo = useMemo(
    () => gradientTube(curve, 0.018, '#5ec8ff', '#ff5fa2'),
    [curve],
  );

  const glowGeo = useMemo(
    () => gradientTube(curve, 0.05, '#105071', '#a85779'),
    [curve],
  );

  const markerPoints = useMemo(
    () => markers.map((m) => ({ color: m.color, pos: curve.getPointAt(m.t) })),
    [markers, curve],
  );

  useFrame((state, delta) => {
    if (!animate || !active) return;
    timeRef.current = (timeRef.current + delta * 0.12) % 1;
    const p = curve.getPointAt(timeRef.current);
    if (orbRef.current) {
      orbRef.current.position.copy(p);
      const pulse = 1 + Math.sin(state.clock.elapsedTime * 4) * 0.12;
      orbRef.current.scale.setScalar(pulse);
    }
    state.invalidate();
  });

  return (
    <>
      <mesh geometry={glowGeo} renderOrder={0}>
        <meshBasicMaterial vertexColors transparent opacity={0.16} depthWrite={false} />
      </mesh>
      <mesh geometry={tubeGeo} renderOrder={1}>
        <meshBasicMaterial vertexColors transparent opacity={0.95} depthTest={false} />
      </mesh>

      {markerPoints.map((m, i) => (
        <group key={i} position={m.pos}>
          <mesh renderOrder={2}>
            <sphereGeometry args={[0.13, 24, 24]} />
            <meshBasicMaterial
              color={m.color}
              transparent
              opacity={0.2}
              depthWrite={false}
              depthTest={false}
            />
          </mesh>
          <mesh renderOrder={3}>
            <sphereGeometry args={[0.06, 24, 24]} />
            <meshBasicMaterial color={m.color} depthTest={false} />
          </mesh>
        </group>
      ))}

      <mesh ref={orbRef} renderOrder={4}>
        <sphereGeometry args={[0.05, 24, 24]} />
        <meshBasicMaterial color="#eef4ff" depthTest={false} />
      </mesh>
    </>
  );
}

export default function MiniTimeline3D({ markers }: Props) {
  return (
    <SceneCanvas
      className="mini-timeline-canvas"
      cameraPosition={[0, 0, 3.2]}
      fov={36}
      label="Release timeline"
      fallback={<span>Release timeline</span>}
    >
      <ambientLight intensity={1} />
      <Track markers={markers} />
    </SceneCanvas>
  );
}