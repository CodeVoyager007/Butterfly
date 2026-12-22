import { useEffect, useMemo, type DependencyList } from 'react';
import { CircleGeometry } from 'three';
import { PALETTE } from './palette';

/** Creates a Three.js resource once and disposes it when the component unmounts or deps change. */
export function useDisposable<T extends { dispose: () => void }>(factory: () => T, deps: DependencyList): T {
  const value = useMemo(factory, deps);
  useEffect(() => () => value.dispose(), [value]);
  return value;
}

export function SceneLights({ accent = PALETTE.peach }: { accent?: string }) {
  return (
    <>
      <hemisphereLight args={['#f4e9ff', '#1a1528', 0.9]} />
      <directionalLight position={[4, 7, 6]} intensity={1.1} color="#f4e9ff" />
      <pointLight position={[-4, 3.5, 4]} intensity={9} distance={16} color={accent} />
    </>
  );
}

/** Dark floor disc with a soft contact shadow. Real shadow maps are skipped to keep low-end GPUs cool. */
export function Floor({ radius = 4.6, y = 0 }: { radius?: number; y?: number }) {
  const geometry = useDisposable(() => new CircleGeometry(radius, 72), [radius]);
  const shadow = useDisposable(() => new CircleGeometry(radius * 0.62, 72), [radius]);
  return (
    <group position={[0, y, 0]}>
      <mesh geometry={shadow} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.003, 0]}>
        <meshBasicMaterial color="#0b0912" transparent opacity={0.12} depthWrite={false} />
      </mesh>
      <mesh geometry={geometry} rotation={[-Math.PI / 2, 0, 0]}>
        <meshStandardMaterial color="#223d61" roughness={0.95} metalness={0} />
      </mesh>
    </group>
  );
}
