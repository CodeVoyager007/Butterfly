import { useRef, type ReactNode } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { BoxGeometry, type Group } from 'three';
import { SceneCanvas, useSceneState } from '../SceneCanvas';
import { Floor, SceneLights, useDisposable } from '../common';
import { OrbitRig } from '../controls';
import { PALETTE } from '../palette';

/**
 * What If: days late with the release as planned, next to days late if the chosen wait had been
 * answered sooner. Both come from real data: release.daysLate and the what-if result's daysSaved.
 */

export interface WhatIfScene3DProps {
  daysLate: number;
  /** Days saved by the scenario, or null when no scenario has been run yet. */
  daysSaved: number | null;
  fallback: ReactNode;
}

const BAR_MAX = 3.2;

export default function WhatIfScene3D({ daysLate, daysSaved, fallback }: WhatIfScene3DProps) {
  const scenario = daysSaved === null ? daysLate : Math.max(0, daysLate - daysSaved);
  const scale = Math.max(1, daysLate);
  const targets = [
    Math.max(0.12, (daysLate / scale) * BAR_MAX),
    Math.max(0.12, (scenario / scale) * BAR_MAX),
  ];
  return (
    <SceneCanvas
      label={`3D comparison: ${daysLate} days late as planned, ${scenario} days late in the scenario.`}
      height={240}
      fallback={fallback}
      cameraPosition={[0, 3.2, 7.6]}
      fov={38}
    >
      <SceneLights accent={PALETTE.lavender} />
      <Floor radius={4} />
      <WhatIfBars targets={targets} />
      <OrbitRig target={[0, 1.2, 0]} minDistance={4} maxDistance={12} />
    </SceneCanvas>
  );
}

function WhatIfBars({ targets }: { targets: number[] }) {
  const { active, animate } = useSceneState();
  const invalidate = useThree((state) => state.invalidate);
  const geometry = useDisposable(() => new BoxGeometry(1.1, 1, 1.1), []);
  const bars = useRef<(Group | null)[]>([]);
  const shown = useRef<number[]>([0, 0]);
  const colors = [PALETTE.peach, PALETTE.lavender];
  const xs = [-1.1, 1.1];

  useFrame((state, delta) => {
    if (!active) return;
    let moving = false;
    targets.forEach((target, i) => {
      const current = shown.current[i] ?? 0;
      const next = animate ? current + (target - current) * Math.min(1, delta * 4) : target;
      if (Math.abs(next - target) > 0.002) moving = true;
      shown.current[i] = next;
      const group = bars.current[i];
      if (group) group.scale.y = Math.max(0.001, next);
    });
    if (moving) state.invalidate();
  });

  return (
    <>
      {targets.map((_, i) => (
        <group key={i} ref={(element) => { bars.current[i] = element; }} position={[xs[i], 0, 0]}>
          <mesh geometry={geometry} position={[0, 0.5, 0]}>
            <meshStandardMaterial color={colors[i]} emissive={colors[i]} emissiveIntensity={0.14} roughness={0.42} metalness={0.1} />
          </mesh>
        </group>
      ))}
    </>
  );
}
