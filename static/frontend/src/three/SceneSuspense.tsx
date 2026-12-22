import { Suspense, type ReactNode } from 'react';

/** Shows a small placeholder while a lazily loaded scene's code downloads. Kept free of three.js imports. */
export function SceneSuspense({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<div className="scene-loading" role="status">Loading 3D view…</div>}>
      {children}
    </Suspense>
  );
}

/** Shown in place of a scene when WebGL is unavailable. Carries the same information as text. */
export function FallbackText({ children }: { children: ReactNode }) {
  return <p className="scene-fallback-text">{children}</p>;
}

/** Decorative scenes show nothing while their code loads, so no placeholder text appears. */
export function SilentSceneSuspense({ children }: { children: ReactNode }) {
  return <Suspense fallback={null}>{children}</Suspense>;
}
