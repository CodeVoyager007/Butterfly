import {
  Component,
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ErrorInfo,
  type ReactNode,
} from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { prefersReducedMotion, supportsWebGL } from './webgl';
import './scenes.css';

/**
 * The one way the app creates a 3D scene. It handles the parts every scene needs:
 * - demand rendering (frames only when something changes or animates)
 * - pausing when the scene scrolls out of view, to save GPU on integrated graphics
 * - reduced motion (animations stop; the scene still shows the data)
 * - WebGL checks, context loss and render errors, all falling back to `fallback`
 */

interface SceneState {
  /** True while the scene is on screen. Animations stop when it is not. */
  active: boolean;
  /** False when the user prefers reduced motion. */
  animate: boolean;
}

const SceneStateContext = createContext<SceneState>({ active: true, animate: true });

/** Read inside any component rendered in a SceneCanvas. */
export function useSceneState(): SceneState {
  return useContext(SceneStateContext);
}

/** Aims the camera at a fixed point. Without this the camera looks straight down -Z from its position. */
function CameraLookAt({ target }: { target: [number, number, number] }) {
  const camera = useThree((state) => state.camera);
  useEffect(() => {
    camera.lookAt(target[0], target[1], target[2]);
  }, [camera, target]);
  return null;
}

/** Passes state into the Canvas tree (React context does not cross into R3F's root from outside). */
function SceneStateProvider({ value, children }: { value: SceneState; children: ReactNode }) {
  return <SceneStateContext.Provider value={value}>{children}</SceneStateContext.Provider>;
}

class SceneBoundary extends Component<{ onError: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    this.props.onError();
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

export interface SceneCanvasProps {
  /** Accessible name for the scene, since the canvas has no text. */
  label: string;
  /** Pixel height. Omit when the parent controls the height. */
  height?: number;
  /** Rendered instead of the scene when WebGL is missing or the scene fails. Should show the same data as text. */
  fallback: ReactNode;
  cameraPosition?: [number, number, number];
  lookAt?: [number, number, number];
  fov?: number;
  onContextLost?: () => void;
  className?: string;
  children: ReactNode;
}

export function SceneCanvas({
  label,
  height,
  fallback,
  cameraPosition = [0, 2.5, 9],
  lookAt = [0, 0, 0],
  fov = 40,
  onContextLost,
  className,
  children,
}: SceneCanvasProps) {
  const [webgl] = useState(supportsWebGL);
  const [failed, setFailed] = useState(false);
  const [active, setActive] = useState(true);
  const [mounted, setMounted] = useState(() => typeof IntersectionObserver === 'undefined');
  const wrapRef = useRef<HTMLDivElement>(null);
  const animate = !prefersReducedMotion();

  useEffect(() => {
    const element = wrapRef.current;
    if (!element || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) setMounted(true);
      setActive(entry.isIntersecting);
    }, { rootMargin: '120px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, [webgl, failed]);

  if (!webgl || failed) {
    return <div className="scene-fallback">{fallback}</div>;
  }

  return (
    <div ref={wrapRef} className={className ? `scene-canvas ${className}` : 'scene-canvas'} role="img" aria-label={label} style={height ? { height } : undefined}>
      {mounted && <SceneBoundary
        onError={() => {
          setFailed(true);
          onContextLost?.();
        }}
      >
        <Canvas
          frameloop="demand"
          dpr={[1, 1.5]}
          camera={{ fov, near: 0.1, far: 100, position: cameraPosition }}
          gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}
          onCreated={({ gl }) => {
            gl.domElement.addEventListener('webglcontextlost', (event) => {
              event.preventDefault();
              setFailed(true);
              onContextLost?.();
            });
          }}
        >
          <SceneStateProvider value={{ active, animate }}>
            <CameraLookAt target={lookAt} />
            {children}
          </SceneStateProvider>
        </Canvas>
      </SceneBoundary>}
    </div>
  );
}
