import { useEffect, useMemo } from 'react';
import { useThree } from '@react-three/fiber';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

/**
 * Drag to orbit, wheel to zoom. Redraws only when the camera actually moves,
 * so an idle scene uses no GPU time.
 */
export function OrbitRig({
  target = [0, 0.8, 0],
  minDistance = 4,
  maxDistance = 16,
}: {
  target?: [number, number, number];
  minDistance?: number;
  maxDistance?: number;
}) {
  const { camera, gl, invalidate } = useThree();

  const controls = useMemo(() => {
    const instance = new OrbitControls(camera, gl.domElement);
    instance.enablePan = false;
    instance.enableDamping = false;
    instance.minDistance = minDistance;
    instance.maxDistance = maxDistance;
    instance.target.set(...target);
    instance.update();
    return instance;
    // target is read once per scene; it does not change while the scene is mounted.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camera, gl, minDistance, maxDistance]);

  useEffect(() => {
    const onChange = () => invalidate();
    controls.addEventListener('change', onChange);
    return () => {
      controls.removeEventListener('change', onChange);
      controls.dispose();
    };
  }, [controls, invalidate]);

  return null;
}
