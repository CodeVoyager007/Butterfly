import { useEffect } from 'react';
import { useThree } from '@react-three/fiber';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

/**
 * Drag to orbit. Keep page scrolling available over the chart. Redraws only when the camera actually moves,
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

  const [x, y, z] = target;
  useEffect(() => {
    const controls = new OrbitControls(camera, gl.domElement);
    controls.enablePan = false;
    controls.enableZoom = false;
    controls.minDistance = minDistance;
    controls.maxDistance = maxDistance;
    controls.target.set(x, y, z);
    const redraw = () => invalidate();
    controls.addEventListener('change', redraw);
    controls.update();
    gl.domElement.style.touchAction = 'pan-y';
    return () => {
      controls.removeEventListener('change', redraw);
      controls.dispose();
    };
  }, [camera, gl, invalidate, minDistance, maxDistance, x, y, z]);

  return null;
}
