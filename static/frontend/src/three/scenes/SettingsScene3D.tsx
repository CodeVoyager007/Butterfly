import { useEffect, useRef, type ReactNode } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { MathUtils, type Group } from 'three';
import { SceneCanvas, useSceneState } from '../SceneCanvas';
import { SceneLights } from '../common';

function Layer({ index, compact, watching }: { index: number; compact: boolean; watching: boolean }) {
  const layer = useRef<Group>(null);
  const { active, animate } = useSceneState();
  const height = (index - 1) * (compact ? 0.34 : 0.75);
  const invalidate = useThree(state => state.invalidate);
  useEffect(() => {
    if (active) invalidate();
  }, [active, height, watching, invalidate]);
  useFrame((state, delta) => {
    delta = Math.min(delta, 0.05);
    if (!layer.current || !active) return;
    const { position, rotation } = layer.current;
    const tilt = -0.46 + (animate ? state.pointer.x * 0.16 : 0);
    position.y = animate ? MathUtils.damp(position.y, height, 8, delta) : height;
    rotation.y = animate ? MathUtils.damp(rotation.y, tilt, 8, delta) : tilt;
    if (Math.abs(position.y - height) + Math.abs(rotation.y - tilt) > 0.002) state.invalidate();
  });
  return (
    <group ref={layer}>
      <mesh>
        <boxGeometry args={[3.2, 0.14, 1.85]} />
        <meshStandardMaterial color={['#366cde', '#4c9af3', '#a2d6ff'][index]} />
      </mesh>
      {index === 2 && <>
        {[0, 1, 2].map(row => (
          <mesh key={row} position={[-0.35, 0.08, row * 0.37 - 0.4]}>
            <boxGeometry args={[1.8 - row * 0.3, 0.03, 0.12]} />
            <meshBasicMaterial color="#2d5687" />
          </mesh>
        ))}
        <mesh position={[1, 0.14, 0]}>
          <sphereGeometry args={[0.23, 24, 16]} />
          <meshStandardMaterial color={watching ? '#48ffe0' : '#60748d'} emissive={watching ? '#04b59e' : '#142036'} />
        </mesh>
      </>}
    </group>
  );
}

export default function SettingsScene3D({ compact, watching, fallback }: {
  compact: boolean; watching: boolean; fallback: ReactNode;
}) {
  return (
    <SceneCanvas label="Dashboard density and alert preview" height={210} fallback={fallback} cameraPosition={[0, 4, 6]} fov={33}>
      <SceneLights accent="#a5ffff" />
      {[0, 1, 2].map(index => <Layer key={index} index={index} compact={compact} watching={watching} />)}
    </SceneCanvas>
  );
}
