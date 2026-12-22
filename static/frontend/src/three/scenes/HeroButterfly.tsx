import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CatmullRomCurve3,
  Color,
  Group,
  Mesh,
  ShaderMaterial,
  SphereGeometry,
  TorusGeometry,
  Vector3,
} from 'three';
import { SceneCanvas, useSceneState } from '../SceneCanvas';
import { MorphoButterfly3D, type MorphoPath } from '../MorphoButterfly3D';
import { useDisposable } from '../common';

const GLOW_VERTEX = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const GLOW_FRAGMENT = `
  uniform vec3 uColor;
  uniform float uTime;
  varying vec2 vUv;
  void main() {
    vec2 p = (vUv - 0.5) * vec2(1.0, 1.18);
    float d = length(p);
    float core = smoothstep(0.5, 0.02, d);
    float ring = smoothstep(0.48, 0.36, d) * smoothstep(0.2, 0.36, d);
    float pulse = 0.88 + 0.12 * sin(uTime * 0.85);
    float alpha = (core * core * 0.36 + ring * 0.1) * pulse;
    gl_FragColor = vec4(uColor, alpha);
  }
`;

const PARTICLE_VERTEX = `
  uniform float uTime;
  attribute float aSeed;
  attribute float aSize;
  varying float vAlpha;
  void main() {
    vec3 p = position;
    float t = uTime * 0.2 + aSeed * 6.2831;
    p.x += cos(t * 0.7) * 0.24;
    p.y += sin(t * 1.15) * 0.2;
    p.z += sin(t * 0.55) * 0.16;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = clamp(aSize * (190.0 / max(1.0, -mv.z)), 1.5, 9.0);
    vAlpha = 0.3 + 0.7 * (0.5 + 0.5 * sin(t * 2.1));
  }
`;

const PARTICLE_FRAGMENT = `
  uniform vec3 uColor;
  varying float vAlpha;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    if (d > 0.5) discard;
    float a = smoothstep(0.5, 0.0, d);
    gl_FragColor = vec4(uColor, a * a * vAlpha * 0.9);
  }
`;

function seededRandom(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

function buildFlightCurves() {
  const configs = [
    { radiusX: 2.72, radiusY: 1.42, depth: 0.52, phase: 0.3, tilt: 0.2 },
    { radiusX: 2.95, radiusY: 1.58, depth: 0.68, phase: 2.1, tilt: -0.22 },
    { radiusX: 2.5, radiusY: 1.28, depth: 0.42, phase: 4.2, tilt: 0.38 },
  ];
  return configs.map(({ radiusX, radiusY, depth, phase }) => {
    const points: Vector3[] = [];
    for (let i = 0; i < 26; i += 1) {
      const t = (i / 26) * Math.PI * 2 + phase;
      points.push(
        new Vector3(
          Math.cos(t) * radiusX + Math.sin(t * 3 + phase) * 0.1,
          Math.sin(t) * radiusY + Math.cos(t * 2 + phase) * 0.08,
          Math.sin(t * 2 + phase) * depth - 0.45,
        ),
      );
    }
    return new CatmullRomCurve3(points, true, 'catmullrom', 0.55);
  });
}

export default function HeroButterfly({ projected }: { projected: boolean }) {
  const [ready, setReady] = useState(false);
  const showModel = useCallback(() => setReady(true), []);
  return (
    <SceneCanvas
      label="Blue Morpho flying through a glowing 3D release flight path"
      fallback={<div className="flight-poster" />}
      cameraPosition={[0, 0, 6.2]}
      fov={40}
      className={ready ? 'flight-canvas ready' : 'flight-canvas'}
    >
      <Flight projected={projected} onReady={showModel} />
    </SceneCanvas>
  );
}

function Flight({ projected, onReady }: { projected: boolean; onReady: () => void }) {
  const { animate, active } = useSceneState();
  const invalidate = useThree(state => state.invalidate);
  const camera = useThree(state => state.camera);
  const orbit = useRef<Group>(null);
  const trails = useRef<Group>(null);
  const glowMaterial = useRef<ShaderMaterial>(null);
  const particleMaterial = useRef<ShaderMaterial>(null);
  const comets = useRef<(Mesh | null)[]>([]);
  const scratch = useMemo(() => new Vector3(), []);

  const color = projected ? '#50ffdb' : '#70caff';
  const path = useMemo<MorphoPath>(
    () => ({
      center: new Vector3(),
      vel: new Vector3(),
      roll: 0,
      speed: 0.46,
      scale: 1,
    }),
    [],
  );

  const curves = useMemo(() => buildFlightCurves(), []);
  const trailGeometries = useMemo(
    () => curves.map(curve => new BufferGeometry().setFromPoints(curve.getPoints(180))),
    [curves],
  );
  useEffect(() => () => trailGeometries.forEach(geometry => geometry.dispose()), [trailGeometries]);

  const rings = useMemo(
    () => [
      new TorusGeometry(2.58, 0.0045, 6, 180),
      new TorusGeometry(3.22, 0.003, 6, 180),
    ],
    [],
  );
  useEffect(() => () => rings.forEach(ring => ring.dispose()), [rings]);

  const cometGeometry = useDisposable(() => new SphereGeometry(0.042, 12, 10), []);
  const glowUniforms = useMemo(
    () => ({ uColor: { value: new Color('#70caff') }, uTime: { value: 0 } }),
    [],
  );
  const particleUniforms = useMemo(
    () => ({ uColor: { value: new Color('#70caff') }, uTime: { value: 0 } }),
    [],
  );

  // Sample a twisting ribbon with more particles concentrated near its spine.
  const dust = useMemo(() => {
    const random = seededRandom(91);
    const positions = new Float32Array(1600 * 3);
    for (let i = 0; i < positions.length; i += 3) {
      const angle = random() * Math.PI * 2;
      const scatter = random() ** 3;
      const radius = 2.18 + scatter * 1.6;
      positions[i] = radius * Math.cos(angle);
      positions[i + 1] = 0.5 * Math.sin(angle * 2) + scatter * (random() - 0.5) * 3;
      positions[i + 2] = radius * Math.sin(angle) * 0.55 - 0.4;
    }
    return positions;
  }, []);

  const motes = useMemo(() => {
    const random = seededRandom(37);
    const count = 260;
    const positions = new Float32Array(count * 3);
    const seeds = new Float32Array(count);
    const sizes = new Float32Array(count);
    for (let i = 0; i < count; i += 1) {
      positions[i * 3] = (random() - 0.5) * 7.2;
      positions[i * 3 + 1] = (random() - 0.5) * 4.6;
      positions[i * 3 + 2] = (random() - 0.5) * 2.4 - 0.2;
      seeds[i] = random();
      sizes[i] = 0.35 + random() * 0.85;
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(positions, 3));
    geometry.setAttribute('aSeed', new BufferAttribute(seeds, 1));
    geometry.setAttribute('aSize', new BufferAttribute(sizes, 1));
    return geometry;
  }, []);
  useEffect(() => () => motes.dispose(), [motes]);

  useEffect(() => {
    glowUniforms.uColor.value.set(color);
    particleUniforms.uColor.value.set(color);
  }, [color, glowUniforms, particleUniforms]);

  useFrame(({ clock, pointer, viewport }, delta) => {
    if (!orbit.current || !active) return;
    const t = animate ? clock.elapsedTime : 0;
    const ease = animate ? 1 - Math.exp(-4 * delta) : 1;
    const px = animate ? pointer.x : 0;
    const py = animate ? pointer.y : 0;

    path.center.x += (px * 0.4 + Math.sin(t * 0.33) * 0.05 - path.center.x) * ease;
    path.center.y += (
      (projected ? 0.18 : 0.04) + Math.sin(t * 1.4) * 0.1 + py * 0.32 - path.center.y
    ) * ease;
    path.vel.y = py;
    path.vel.x = px + 0.34 * Math.sin(t * 0.58);
    path.roll += ((projected ? -0.22 : 0.28) + px * 0.23 + Math.sin(t * 0.7) * 0.04 - path.roll) * ease;
    path.speed = path.speed + ((projected ? 0.7 : 0.46) - path.speed) * ease;
    path.scale = Math.min(1, viewport.width / 5.2);

    const radius = projected ? 0.82 : 1;
    orbit.current.scale.setScalar(orbit.current.scale.x + (radius - orbit.current.scale.x) * ease);
    orbit.current.rotation.y = t * 0.055;
    orbit.current.rotation.z = path.roll;
    orbit.current.rotation.x = 0.32 + path.center.y * 0.27;

    if (trails.current) {
      trails.current.rotation.z = -0.22 + Math.sin(t * 0.16) * 0.07;
      trails.current.rotation.y = -0.26 + Math.cos(t * 0.12) * 0.08;
      trails.current.rotation.x = 0.16 + Math.sin(t * 0.19) * 0.04;
      const trailScale = projected ? 1.04 : 1;
      trails.current.scale.setScalar(
        trails.current.scale.x + (trailScale - trails.current.scale.x) * ease,
      );
    }

    curves.forEach((curve, index) => {
      const comet = comets.current[index];
      if (!comet) return;
      const offset = index * 0.27;
      const u = animate ? (t * (projected ? 0.085 : 0.06) + offset) % 1 : offset;
      curve.getPointAt(u, scratch);
      comet.position.copy(scratch);
      comet.position.z += 0.4;
    });

    if (glowMaterial.current) glowMaterial.current.uniforms.uTime.value = t;
    if (particleMaterial.current) particleMaterial.current.uniforms.uTime.value = t;

    // A restrained pointer-led camera drift adds depth without fighting the page scroll.
    const targetX = animate ? px * 0.3 : 0;
    const targetY = animate ? py * 0.18 : 0;
    const targetZ = projected ? 6.06 : 6.2;
    camera.position.x += (targetX - camera.position.x) * ease * 0.55;
    camera.position.y += (targetY - camera.position.y) * ease * 0.55;
    camera.position.z += (targetZ - camera.position.z) * ease * 0.55;
    camera.lookAt(0, 0, 0);

    if (animate) invalidate();
  });

  return (
    <>
      <ambientLight intensity={1.6} />
      <directionalLight position={[2.6, 3.4, 4.2]} intensity={2.7} color="#eef7ff" />
      <directionalLight position={[-3.4, -1.4, 2]} intensity={1.25} color={color} />
      <pointLight position={[-2, 0.2, 2.2]} color={color} intensity={9} />
      <pointLight position={[2.4, -1.2, 1.8]} color={projected ? '#8fffdc' : '#a9dcff'} intensity={5} />

      <mesh position={[0.15, 0.04, -2.1]} renderOrder={-2}>
        <planeGeometry args={[10.2, 8]} />
        <shaderMaterial
          ref={glowMaterial}
          uniforms={glowUniforms}
          vertexShader={GLOW_VERTEX}
          fragmentShader={GLOW_FRAGMENT}
          transparent
          depthWrite={false}
          blending={AdditiveBlending}
        />
      </mesh>

      <points geometry={motes}>
        <shaderMaterial
          ref={particleMaterial}
          uniforms={particleUniforms}
          vertexShader={PARTICLE_VERTEX}
          fragmentShader={PARTICLE_FRAGMENT}
          transparent
          depthWrite={false}
          blending={AdditiveBlending}
        />
      </points>

      <group ref={trails} position={[0.12, 0.02, 0]}>
        {trailGeometries.map((geometry, index) => (
          <group key={index}>
            <lineLoop geometry={geometry}>
              <lineBasicMaterial
                color={color}
                transparent
                opacity={index === 1 ? 0.24 : 0.16}
                blending={AdditiveBlending}
                depthWrite={false}
                toneMapped={false}
              />
            </lineLoop>
            {index === 1 && (
              <points geometry={geometry}>
                <pointsMaterial
                  color="#c4efff"
                  size={0.016}
                  transparent
                  opacity={0.48}
                  blending={AdditiveBlending}
                  depthWrite={false}
                  sizeAttenuation
                />
              </points>
            )}
            <mesh
              ref={node => {
                comets.current[index] = node;
              }}
              geometry={cometGeometry}
            >
              <meshBasicMaterial
                color={projected ? '#9dffeb' : '#d9f4ff'}
                transparent
                opacity={0.9}
                blending={AdditiveBlending}
                depthWrite={false}
                toneMapped={false}
              />
            </mesh>
          </group>
        ))}
        {rings.map((geometry, index) => (
          <mesh
            key={index}
            geometry={geometry}
            rotation={[Math.PI / 2 + index * 0.24, index * 0.18, index * 0.42]}
          >
            <meshBasicMaterial
              color={color}
              transparent
              opacity={index === 0 ? 0.16 : 0.1}
              blending={AdditiveBlending}
              depthWrite={false}
              toneMapped={false}
            />
          </mesh>
        ))}
      </group>

      <group ref={orbit}>
        <points>
          <bufferGeometry>
            <bufferAttribute attach="attributes-position" args={[dust, 3]} />
          </bufferGeometry>
          <pointsMaterial
            size={0.017}
            color={color}
            blending={AdditiveBlending}
            transparent
            opacity={0.62}
            depthWrite={false}
            toneMapped={false}
          />
        </points>
      </group>

      <MorphoButterfly3D path={path} animate={animate && active} onReady={onReady} baseSize={4.65} />
    </>
  );
}
