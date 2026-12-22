import { useEffect, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import modelUrl from '../assets/blue-morpho-butterfly.glb?url';

// Model ko upright karne ke liye (lying flat / underside fix).
const TILT: [number, number, number] = [Math.PI / 3, 3, 0];

export type MorphoPath = {
  center: THREE.Vector3;
  vel: THREE.Vector3;
  roll: number;
  speed: number;
  scale: number;
};

type Props = {
  path: MorphoPath;
  animate?: boolean;
  baseSize?: number;
};

function clamp(v: number, min: number, max: number) {
  return Math.min(max, Math.max(min, v));
}

export function MorphoButterfly3D({ path, animate = true, baseSize = 2.4 }: Props) {
  const groupRef = useRef<THREE.Group>(null);
  const mixerRef = useRef<THREE.AnimationMixer | null>(null);
  const actionRef = useRef<THREE.AnimationAction | null>(null);
  const energy = useRef(0);
  const yaw = useRef(0);
  const pitch = useRef(0);
  const reduced = useRef(false);

  // Model load + animation setup
  useEffect(() => {
    const group = groupRef.current;
    if (!group) return;

    let disposed = false;
    const loader = new GLTFLoader();

    loader.load(
      modelUrl,
      (gltf) => {
        if (disposed) return;

        const scene = gltf.scene;
        scene.rotation.set(...TILT);
        scene.updateMatrixWorld(true);

        const box = new THREE.Box3().setFromObject(scene);
        const size = box.getSize(new THREE.Vector3());
        const k = baseSize / (Math.max(size.x, size.y, size.z) || 1);
        scene.scale.setScalar(k);
        scene.updateMatrixWorld(true);

        const box2 = new THREE.Box3().setFromObject(scene);
        const c = box2.getCenter(new THREE.Vector3());
        scene.position.sub(c);

        group.add(scene);

        const mixer = new THREE.AnimationMixer(scene);
        const clip =
          THREE.AnimationClip.findByName(gltf.animations, 'Fly') ?? gltf.animations[0];
        if (clip) {
          const action = mixer.clipAction(clip);
          action.play();
          actionRef.current = action;
        }
        mixerRef.current = mixer;
      },
      undefined,
      (err) => {
        console.error('Blue Morpho GLB load failed:', err);
      },
    );

    return () => {
      disposed = true;
      mixerRef.current?.stopAllAction();
      mixerRef.current = null;
      actionRef.current = null;
      while (group.children.length) {
        group.remove(group.children[0]);
      }
    };
  }, [baseSize]);

  // Reduced motion check
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    reduced.current = mq?.matches ?? false;
  }, []);

  // Scroll se energy (flap speed aur lean) badhana
  useEffect(() => {
    let lastY = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      const d = Math.abs(y - lastY);
      lastY = y;
      energy.current = Math.min(1, energy.current + d / 300);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useFrame((state, delta) => {
    const g = groupRef.current;
    if (!g) return;

    g.position.copy(path.center);
    g.scale.setScalar(path.scale);

    // Static pose: reduced motion ya animate=false
    if (!animate || reduced.current) {
     g.rotation.set(0, 0, 0);
      return;
    }

    energy.current *= 0.95;

    if (actionRef.current) {
      actionRef.current.timeScale = path.speed;
    }
    mixerRef.current?.update(delta);

    const targetYaw = 0;
    const targetPitch = -0.2 + clamp(-path.vel.y * 0.2, -0.35, 0.35);
    yaw.current += (targetYaw - yaw.current) * Math.min(1, delta * 4);
    pitch.current += (targetPitch - pitch.current) * Math.min(1, delta * 4);

    g.rotation.set(pitch.current, yaw.current, path.roll);

    state.invalidate();
  });

  return <group ref={groupRef} />;
}
