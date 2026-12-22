import { useMemo } from 'react';
import { Vector3 } from 'three';
import { SceneCanvas, useSceneState } from '../SceneCanvas';
import { MorphoButterfly3D, type MorphoPath } from '../MorphoButterfly3D';

export default function HeroButterfly() {
  return (
    <SceneCanvas
      label="Blue Morpho butterfly"
      fallback={null}
     cameraPosition={[0, 0, 6.2]}
      fov={40}
      className="hero-butterfly-canvas"
    >
      <HeroScene />
    </SceneCanvas>
  );
}

function HeroScene() {
  const { animate } = useSceneState();
  const path: MorphoPath = useMemo(
    () => ({
      center: new Vector3(-0.6, 0.3, 0),
      vel: new Vector3(0.5, 0, 0),
      roll: 0,
      speed: 1,
      scale: 1,
    }),
    [],
  );

  return (
    <>
      <ambientLight intensity={1.2} />
      <directionalLight position={[2, 3, 4]} intensity={2} />
      <MorphoButterfly3D path={path} animate={animate} baseSize={2.4} />
    </>
  );
}