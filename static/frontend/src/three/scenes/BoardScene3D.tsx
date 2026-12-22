import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { BoxGeometry, type Mesh } from 'three';
import { SceneCanvas, useSceneState } from '../SceneCanvas';
import { Floor, SceneLights, useDisposable } from '../common';
import { OrbitRig } from '../controls';
import { PALETTE } from '../palette';

/**
 * Board replay in 3D. One column per status. Each cube is one issue, so the stacks are the
 * real issue counts at the replay day. When the day changes, the stacks rise and fall smoothly.
 */

export interface BoardColumnCount {
  name: string;
  count: number;
}

export interface BoardScene3DProps {
  columns: BoardColumnCount[];
  day: number;
  fallback: ReactNode;
}

function colorFor(name: string): string {
  if (name === 'Done') return PALETTE.mint;
  if (name === 'In Review') return PALETTE.peach;
  if (name === 'In Progress') return PALETTE.lavender;
  return PALETTE.lavenderDeep;
}

function BoardColumns({ columns, day }: { columns: BoardColumnCount[]; day: number }) {
  const { active, animate } = useSceneState();
  const invalidate = useThree((state) => state.invalidate);
  const maxCount = Math.max(1, ...columns.map((column) => column.count));
  // Cube spacing shrinks when a column is tall, so the tallest stack always fits the frame.
  const step = Math.min(0.36, 4.0 / maxCount);
  const cubeHeight = step * 0.84;
  const cube = useDisposable(() => new BoxGeometry(0.7, 1, 0.7), []);
  const platform = useDisposable(() => new BoxGeometry(1.0, 0.08, 1.0), []);
  const displayed = useRef<number[]>(columns.map(() => 0));
  const meshes = useRef<(Mesh | null)[][]>([]);
  const targetKey = columns.map((column) => column.count).join(',');

  useEffect(() => {
    displayed.current = displayed.current.slice(0, columns.length);
    while (displayed.current.length < columns.length) displayed.current.push(0);
    if (active) invalidate();
    // Re-run when the counts change, not on every object identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetKey, day, active, invalidate]);

  useFrame((state, delta) => {
    if (!active) return;
    delta = Math.min(delta, 0.05);
    let moving = false;
    columns.forEach((column, c) => {
      const current = displayed.current[c] ?? 0;
      const next = animate ? current + (column.count - current) * Math.min(1, delta * 6) : column.count;
      if (Math.abs(next - column.count) > 0.01) moving = true;
      displayed.current[c] = next;
      for (let k = 0; k < maxCount; k += 1) {
        const mesh = meshes.current[c]?.[k];
        if (!mesh) continue;
        const scale = Math.min(1, Math.max(0, next - k));
        mesh.visible = scale > 0.01;
        mesh.scale.y = scale * cubeHeight;
        mesh.position.y = k * step + (cubeHeight * scale) / 2;
      }
    });
    if (moving) state.invalidate();
  });

  return (
    <group>
      {columns.map((column, c) => {
        const x = (c - (columns.length - 1) / 2) * 1.5;
        return (
          <group key={column.name} position={[x, 0, 0]}>
            <mesh geometry={platform} position={[0, 0.04, 0]}>
              <meshStandardMaterial color={colorFor(column.name)} transparent opacity={0.22} roughness={0.8} />
            </mesh>
            {Array.from({ length: maxCount }, (_, k) => (
              <mesh
                key={k}
                ref={(element) => {
                  if (!meshes.current[c]) meshes.current[c] = [];
                  meshes.current[c][k] = element;
                }}
                geometry={cube}
                onPointerOver={(event: ThreeEvent<PointerEvent>) => {
                  event.stopPropagation();
                }}
              >
                <meshStandardMaterial color={colorFor(column.name)} roughness={0.35} metalness={0.12} />
              </mesh>
            ))}
          </group>
        );
      })}
    </group>
  );
}

export default function BoardScene3D({ columns, day, fallback }: BoardScene3DProps) {
  const summary = useMemo(
    () => columns.map((column) => `${column.name} ${column.count}`).join(', '),
    [columns],
  );
  const span = Math.max(3, columns.length * 1.5);

  return (
    <SceneCanvas
      label={`3D board at day ${day}: ${summary}. Each cube is one issue.`}
      height={240}
      fallback={fallback}
      cameraPosition={[0, 3.6, Math.max(8, span + 4)]}
      lookAt={[0, 1.6, 0]}
      fov={38}
    >
      <SceneLights />
      <Floor radius={span / 2 + 2} />
      <BoardColumns columns={columns} day={day} />
      <OrbitRig target={[0, 1.6, 0]} minDistance={4} maxDistance={Math.max(12, span * 2.2)} />
    </SceneCanvas>
  );
}
