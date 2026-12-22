import { useMemo, useRef, type ReactNode } from 'react';
import { useFrame } from '@react-three/fiber';
import { SphereGeometry, TorusGeometry, Vector3, type Group, type Mesh } from 'three';
import { SceneCanvas, useSceneState } from '../SceneCanvas';
import { MorphoButterfly3D, type MorphoPath } from '../MorphoButterfly3D';
import { SceneLights, useDisposable } from '../common';

/**
 * Rovo: the assistant's orb. A blue core breathes slowly when idle and turns faster and pulses
 * while a question is running. A Blue Morpho circles it, and each satellite is one real source
 * returned for the answer shown.
 */

export interface RovoOrb3DProps {
  busy: boolean;
  sourceCount: number;
  fallback: ReactNode;
}

const CORE = '#5ec8ff';
const CORE_SOFT = '#7fd6ff';
const SAT_A = '#7fd6ff';
const SAT_B = '#b9a6ff';

function Orb({ busy, sourceCount }: { busy: boolean; sourceCount: number }) {
  const { active, animate } = useSceneState();
  const orbit = useRef<Group>(null);
  const core = useRef<Mesh>(null);
  const halo = useRef<Mesh>(null);
  const ring = useRef<Mesh>(null);
  const speed = useRef(0.35);

  const sphere = useDisposable(() => new SphereGeometry(0.76, 40, 28), []);
  const glow = useDisposable(() => new SphereGeometry(1.15, 32, 24), []);
  const satellite = useDisposable(() => new SphereGeometry(0.11, 16, 12), []);
  const ringGeo = useDisposable(() => new TorusGeometry(1.35, 0.012, 8, 120), []);

  const satellites = useMemo(
    () =>
      Array.from(
        { length: sourceCount },
        (_, i) => (i / Math.max(1, sourceCount)) * Math.PI * 2,
      ),
    [sourceCount],
  );

  const morpho = useMemo<MorphoPath>(
    () => ({
      center: new Vector3(1.9, 0, 0),
      vel: new Vector3(0, 0, 1),
      roll: 0,
      speed: 1,
      scale: 1,
    }),
    [],
  );

  useFrame((state, delta) => {
    if (!animate || !active) return;
    const t = state.clock.elapsedTime;

    const target = busy ? 1.6 : sourceCount ? 0.55 : 0.12;
    speed.current += (target - speed.current) * Math.min(1, delta * 3);

    if (orbit.current) orbit.current.rotation.y += speed.current * delta;

    if (core.current) {
      core.current.scale.setScalar(1 + (busy ? 0.06 : 0.025) * Math.sin(t * (busy ? 4 : 1.2)));
    }
    if (halo.current) {
      halo.current.scale.setScalar(1 + (busy ? 0.08 : 0.04) * Math.sin(t * (busy ? 3.5 : 1.1)));
    }
    if (ring.current) {
      ring.current.rotation.z = t * (busy ? 0.9 : 0.25);
      (ring.current.material as { opacity: number }).opacity =
        (busy ? 0.55 : 0.28) + 0.12 * Math.sin(t * 1.4);
    }

    // Morpho ka orbit: orb ke gird gol chakkar
    const w = -0.5;
    morpho.center.set(Math.cos(t * w) * 1.9, Math.sin(t * 0.8) * 0.25, Math.sin(t * w) * 1.9);
    morpho.vel.set(-Math.sin(t * w) * 0.95, Math.cos(t * 0.8) * 0.2, Math.cos(t * w) * 0.95);
    morpho.roll = 0.2 * Math.sin(t * 0.9);

    if (active) state.invalidate();
  });

  return (
    <group>
      <mesh ref={core} geometry={sphere}>
        <meshStandardMaterial
          color="#205aaf"
          emissive="#0c56ae"
          emissiveIntensity={busy ? 0.7 : 0.4}
          roughness={0.3}
          metalness={0.05}
        />
      </mesh>

      <mesh ref={halo} geometry={glow}>
        <meshBasicMaterial color={CORE_SOFT} transparent opacity={busy ? 0.16 : 0.08} depthWrite={false} />
      </mesh>

      <mesh ref={ring} geometry={ringGeo} rotation={[Math.PI / 2.4, 0, 0]}>
        <meshBasicMaterial color={CORE} transparent opacity={0.3} depthWrite={false} />
      </mesh>

      <group ref={orbit}>
        {Array.from({ length: 9 }, (_, index) => (
          <mesh key={index} geometry={ringGeo} scale={0.8} rotation={[index * 0.28, 0.58, 0.15]}>
            <meshBasicMaterial color={index % 2 ? '#5abfff' : '#8df5ff'} transparent opacity={busy ? 0.95 : 0.55} />
          </mesh>
        ))}
        {satellites.map((angle, i) => (
          <mesh
            key={i}
            geometry={satellite}
            position={[Math.cos(angle) * 1.9, Math.sin(angle * 2) * 0.25, Math.sin(angle) * 1.9]}
          >
            <meshStandardMaterial
              color={i % 2 ? SAT_B : SAT_A}
              emissive={i % 2 ? SAT_B : SAT_A}
              emissiveIntensity={0.6}
            />
          </mesh>
        ))}
      </group>

      <MorphoButterfly3D path={morpho} animate={animate && active} baseSize={1.1} />
    </group>
  );
}

export default function RovoOrb3D({ busy, sourceCount, fallback }: RovoOrb3DProps) {
  return (
    <SceneCanvas
      label={
        busy
          ? 'Rovo is answering. The orb is active.'
          : `Rovo is ready. ${sourceCount} sources in the last answer.`
      }
      height={170}
      fallback={fallback}
      cameraPosition={[0, 1.4, 7.4]}
      fov={38}
    >
      <SceneLights accent={CORE} />
      <Orb busy={busy} sourceCount={sourceCount} />
    </SceneCanvas>
  );
}