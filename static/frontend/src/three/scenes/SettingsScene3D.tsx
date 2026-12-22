import { useMemo, type ReactNode } from 'react';
import { SphereGeometry, TorusGeometry, Vector3 } from 'three';
import { SceneCanvas } from '../SceneCanvas';
import { Butterfly3D, type ButterflyPath } from '../Butterfly3D';
import { useDisposable } from '../common';
import { PALETTE } from '../palette';

/**
 * Settings: one butterfly circling a quiet ring with a soft glow. The lightest scene in the app.
 * Decorative only; it shows no data.
 */

export default function SettingsScene3D({ fallback }: { fallback: ReactNode }) {
  const path = useMemo<ButterflyPath>(
    () => ({
      center: new Vector3(0, 0.3, 0),
      radius: new Vector3(1.05, 0.22, 1.05),
      speed: 0.3,
      phase: 0.8,
      flap: 9,
      variant: 1,
      scale: 0.8,
    }),
    [],
  );
  const ring = useDisposable(() => new TorusGeometry(1.2, 0.012, 8, 120), []);
  const innerRing = useDisposable(() => new TorusGeometry(0.95, 0.008, 8, 120), []);
  const glow = useDisposable(() => new SphereGeometry(0.9, 24, 18), []);
  return (
    <SceneCanvas label="A butterfly circling a quiet ring. Decorative." height={190} fallback={fallback} cameraPosition={[0, 1.4, 5.4]} fov={34}>
      <ambientLight intensity={0.7} />
      <directionalLight position={[3, 5, 4]} intensity={0.6} color="#f4e9ff" />
      <mesh geometry={glow} position={[0, 0.3, 0]}>
        <meshBasicMaterial color={PALETTE.lavenderSoft} transparent opacity={0.03} depthWrite={false} />
      </mesh>
      <mesh geometry={ring} rotation={[Math.PI / 2.4, 0, 0]} position={[0, 0.1, 0]}>
        <meshBasicMaterial color={PALETTE.lavender} transparent opacity={0.4} depthWrite={false} />
      </mesh>
      <mesh geometry={innerRing} rotation={[Math.PI / 2.4, 0, 0]} position={[0, 0.1, 0]}>
        <meshBasicMaterial color={PALETTE.peachSoft} transparent opacity={0.2} depthWrite={false} />
      </mesh>
      <Butterfly3D path={path} />
    </SceneCanvas>
  );
}