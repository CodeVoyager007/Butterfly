import { useEffect, useRef, type ReactNode } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { type Group, MathUtils } from 'three';
import { SceneCanvas, useSceneState } from '../SceneCanvas';
import { SceneLights } from '../common';

interface WhatIfScene3DProps {
  daysLate: number;
  daysSaved: number | null;
  fallback: ReactNode;
}

function DelayTrack({ fraction, color, y }: { fraction: number; color: string; y: number }) {
  const fill = useRef<Group>(null);
  const { active, animate } = useSceneState();
  const invalidate = useThree(state => state.invalidate);
  useEffect(() => {
    if (active) invalidate();
  }, [active, fraction, invalidate]);
  useFrame((state, delta) => {
    delta = Math.min(delta, 0.05);
    if (!fill.current || !active) return;
    const scale = fill.current.scale;
    scale.x = animate ? MathUtils.damp(scale.x, fraction, 6, delta) : fraction;
    if (Math.abs(scale.x - fraction) > 0.001) state.invalidate();
    else scale.x = fraction;
  });
  return (
    <group position={[-3, y, 0]}>
      <mesh position={[3, 0, -0.24]}>
        <boxGeometry args={[6, 0.58, 0.32]} />
        <meshStandardMaterial color="#294976" />
      </mesh>
      <group ref={fill}>
        <mesh position={[3, 0, 0.18]}>
          <boxGeometry args={[6, 0.55, 0.62]} />
          <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.42} />
        </mesh>
      </group>
      {Array.from({ length: 11 }, (_, index) => (
        <mesh key={index} position={[index * 0.6, 0, 0.5]}>
          <boxGeometry args={[0.022, 0.56, 0.02]} />
          <meshBasicMaterial color="#0a1b33" transparent opacity={0.46} />
        </mesh>
      ))}
    </group>
  );
}

export default function WhatIfScene3D({ daysLate, daysSaved, fallback }: WhatIfScene3DProps) {
  const delay = Math.max(0, daysLate);
  const after = Math.max(0, delay - (daysSaved ?? 0));
  return (
    <section className="workbench comparison">
      <div className="work-copy" aria-live="polite">
        <span className="work-caption">Delivery against plan</span>
        <h2>{daysSaved === null ? 'Release delay' : <>{daysSaved} days <em>saved</em></>}</h2>
        <p className="track-key">Actual <strong>{delay.toFixed(1)} days late</strong></p>
        <p className="track-key projected-key">Projected <strong>{daysSaved === null ? 'Run a scenario' : after ? after.toFixed(1) + ' days late' : 'On time'}</strong></p>
      </div>
      <SceneCanvas label="Actual and projected delays on the same scale" height={220}
        fallback={
          <div className="static-tracks">
            <div style={{ width: delay ? '100%' : '0%' }} />
            <div style={{ width: delay ? `${100 * after / delay}%` : '0%', background: daysSaved === null ? '#435d84' : '#41e1c0' }} />
            {fallback}
          </div>
        } cameraPosition={[0, 0, 9]} fov={32}>
        <SceneLights accent="#89beff" />
        <group rotation={[0.36, -0.26, 0.08]}>
          <DelayTrack fraction={delay ? 1 : 0} color="#ffad7c" y={0.74} />
          <DelayTrack fraction={delay ? after / delay : 0} color={daysSaved === null ? '#435d84' : '#41e1c0'} y={-0.74} />
        </group>
      </SceneCanvas>
    </section>
  );
}
