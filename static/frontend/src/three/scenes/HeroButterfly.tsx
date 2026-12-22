import { useCallback, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { AdditiveBlending, Group, Vector3 } from 'three';
import { SceneCanvas, useSceneState } from '../SceneCanvas';
import { MorphoButterfly3D, type MorphoPath } from '../MorphoButterfly3D';

export default function HeroButterfly({ projected }: { projected: boolean }) {
  const [ready, setReady] = useState(false);
  const showModel = useCallback(() => setReady(true), []);
  return (
    <SceneCanvas
      label="Blue Morpho flying above the release timeline"
      fallback={<div className="flight-poster" />}
      cameraPosition={[0, 0, 6.2]}
      fov={40}
      className={ready ? 'flight-canvas ready' : 'flight-canvas'}
    >
      <Flight projected={projected} onReady={showModel} />
    </SceneCanvas>
  );
}

function Flight({ projected, onReady }: { projected: boolean; onReady: () => void }) {
  const { animate, active } = useSceneState();
  const orbit = useRef<Group>(null);
  const path = useMemo<MorphoPath>(() => ({
    center: new Vector3(), vel: new Vector3(), roll: 0, speed: 0.42, scale: 1,
  }), []);
  // Sample a twisting ribbon with more particles concentrated near its spine.
  const dust = useMemo(() => {
    const positions = new Float32Array(4800 * 3);
    for (let i = 0; i < positions.length; i += 3) {
      const angle = Math.random() * Math.PI * 2;
      const scatter = Math.random() ** 3;
      const radius = 2.18 + scatter * 1.6;
      positions[i] = radius * Math.cos(angle);
      positions[i + 1] = 0.5 * Math.sin(angle * 2) + scatter * (Math.random() - 0.5) * 3;
      positions[i + 2] = radius * Math.sin(angle);
    }
    return positions;
  }, []);
  useFrame(({ clock, pointer, viewport }, delta) => {
    if (!orbit.current || !active) return;
    const t = animate ? clock.elapsedTime : 0;
    const ease = animate ? 1 - Math.exp(-4 * delta) : 1;
    const x = animate ? pointer.x : 0;
    const y = animate ? pointer.y : 0;
    path.center.x += (x * 0.38 - path.center.x) * ease;
    path.center.y += (0.04 + Math.sin(t * 1.4) * 0.1 + y * 0.32 - path.center.y) * ease;
    path.vel.y = y;
    path.vel.x = x + 0.34 * Math.sin(t * 0.58);
    path.roll += ((projected ? -0.22 : 0.31) + x * 0.23 - path.roll) * ease;
    path.scale = Math.min(1, viewport.width / 5.2);
    const radius = projected ? 0.78 : 1;
    orbit.current.scale.setScalar(orbit.current.scale.x + (radius - orbit.current.scale.x) * ease);
    orbit.current.rotation.y = t * 0.055;
    orbit.current.rotation.z = path.roll;
    orbit.current.rotation.x = 0.32 + path.center.y * 0.27;
  });

  const color = projected ? '#50ffdb' : '#70caff';
  return (
    <>
      <ambientLight intensity={1.65} />
      <directionalLight position={[2, 3, 4]} intensity={2.4} />
      <pointLight position={[-2, 0, 2]} color={color} intensity={8} />
      <group ref={orbit}>
        <points>
          <bufferGeometry>
            <bufferAttribute attach="attributes-position" args={[dust, 3]} />
          </bufferGeometry>
          <pointsMaterial size={0.012} color={color} blending={AdditiveBlending} transparent opacity={0.68} depthWrite={false} />
        </points>
        {[2.32, 2.39].map((radius, i) => (
          <group key={radius} rotation={[i * 0.1, i * 2, 0]}>
            <mesh rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[radius, 0.005, 5, 144]} />
              <meshBasicMaterial color={color} transparent opacity={0.2} />
            </mesh>
            <mesh position={[radius, 0, 0]}>
              <sphereGeometry args={[0.04, 12, 8]} />
              <meshBasicMaterial color="#e1faff" />
            </mesh>
          </group>
        ))}
      </group>
      <MorphoButterfly3D path={path} animate={animate && active} onReady={onReady} baseSize={4.45} />
    </>
  );
}
