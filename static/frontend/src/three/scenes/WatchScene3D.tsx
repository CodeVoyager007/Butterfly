import { useMemo, type ReactNode } from 'react';
import { BoxGeometry, TorusGeometry } from 'three';
import { SceneCanvas } from '../SceneCanvas';
import { Floor, SceneLights, useDisposable } from '../common';
import { OrbitRig } from '../controls';
import { PALETTE } from '../palette';

/**
 * Live Watch: one stack per open warning. Each block is one day that issue has waited (capped at 12).
 * The longest wait is peach; the rest are lavender. Each stack has a glowing base ring in its colour.
 * Shows nothing it has not been given.
 */

export interface WatchTower {
  id: string;
  issueKey: string;
  daysWaiting: number;
}

export interface WatchScene3DProps {
  warnings: WatchTower[];
  fallback: ReactNode;
}

const MAX_BLOCKS = 12;
const BLOCK_HEIGHT = 0.2;
const BLOCK_GAP = 0.06;

function Stack({ x, blocks, color }: { x: number; blocks: number; color: string }) {
  const blockGeo = useDisposable(() => new BoxGeometry(0.7, BLOCK_HEIGHT, 0.7), []);
  const ring = useDisposable(() => new TorusGeometry(0.62, 0.03, 8, 56), []);
  return (
    <group position={[x, 0, 0]}>
      {Array.from({ length: blocks }, (_, i) => (
        <mesh key={i} geometry={blockGeo} position={[0, 0.1 + i * (BLOCK_HEIGHT + BLOCK_GAP), 0]}>
          <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.16 + i * 0.02} roughness={0.35} metalness={0.1} />
        </mesh>
      ))}
      <mesh geometry={ring} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]}>
        <meshBasicMaterial color={color} transparent opacity={0.75} depthWrite={false} />
      </mesh>
    </group>
  );
}

export default function WatchScene3D({ warnings, fallback }: WatchScene3DProps) {
  const stacks = useMemo(() => {
    const longest = Math.max(...warnings.map((item) => item.daysWaiting));
    const count = warnings.length;
    return warnings.map((item, index) => ({
      id: item.id,
      x: (index - (count - 1) / 2) * 1.1,
      blocks: Math.min(MAX_BLOCKS, Math.max(1, Math.round(item.daysWaiting))),
      color: item.daysWaiting === longest ? PALETTE.peach : PALETTE.lavender,
    }));
  }, [warnings]);

  const span = Math.max(3, stacks.length * 1.1);

  return (
    <SceneCanvas
      label="3D view of open Watch warnings. Each stack has one block per day that issue has waited."
      height={220}
      fallback={fallback}
      cameraPosition={[0, 2.4, Math.max(4.6, span + 1.6)]}
      lookAt={[0, 0.9, 0]}
      fov={38}
    >
      <SceneLights accent={PALETTE.lavender} />
      <Floor radius={span / 2 + 2.2} />
      {stacks.map((stack) => (
        <Stack key={stack.id} x={stack.x} blocks={stack.blocks} color={stack.color} />
      ))}
      <OrbitRig target={[0, 0.9, 0]} minDistance={3} maxDistance={Math.max(11, span * 2)} />
    </SceneCanvas>
  );
}