import { useMemo, type ReactNode } from 'react';
import { BoxGeometry, DoubleSide, SphereGeometry } from 'three';
import type { ThreeEvent } from '@react-three/fiber';
import type { Finding } from '../../shared/types';
import { SceneCanvas } from '../SceneCanvas';
import { Floor, SceneLights, useDisposable } from '../common';
import { OrbitRig } from '../controls';
import { PALETTE } from '../palette';
import { layoutFindingsRow, type FindingSlot } from './findingLayout';

/**
 * Find the Butterfly: findings as bars along the release's ranking. Bar height is days added.
 * Red herrings stay visible but dim. Clicking a bar opens that finding in the list.
 */

export interface FindingsScene3DProps {
  findings: Finding[];
  selectedId: string;
  onSelect: (waitId: string) => void;
  fallback: ReactNode;
}

function FindingBar({ slot, selected, onSelect }: { slot: FindingSlot; selected: boolean; onSelect: (id: string) => void }) {
  const color = slot.herring ? PALETTE.herring : slot.lead ? PALETTE.peach : PALETTE.lavender;
  const bar = useDisposable(() => new BoxGeometry(0.62, slot.height, 0.62), [slot.height]);
  const marker = useDisposable(() => new SphereGeometry(0.14, 18, 14), []);

  return (
    <group position={[slot.x, 0, slot.z]}>
      <mesh
        geometry={bar}
        position={[0, slot.height / 2, 0]}
        onClick={(event: ThreeEvent<MouseEvent>) => {
          event.stopPropagation();
          onSelect(slot.finding.waitId);
        }}
        onPointerOver={() => {
          document.body.style.cursor = 'pointer';
        }}
        onPointerOut={() => {
          document.body.style.cursor = '';
        }}
      >
        <meshStandardMaterial
          color={color}
          emissive={selected ? color : '#000000'}
          emissiveIntensity={selected ? 0.35 : 0}
          roughness={0.45}
          metalness={0.08}
          transparent={slot.herring}
          opacity={slot.herring ? 0.4 : 1}
        />
      </mesh>
      {selected && (
        <mesh geometry={marker} position={[0, slot.height + 0.4, 0]}>
          <meshStandardMaterial color={PALETTE.peachSoft} emissive={PALETTE.peachSoft} emissiveIntensity={1} side={DoubleSide} />
        </mesh>
      )}
    </group>
  );
}

export default function FindingsScene3D({ findings, selectedId, onSelect, fallback }: FindingsScene3DProps) {
  const slots = useMemo(() => layoutFindingsRow(findings), [findings]);
  const span = Math.max(3, slots.length * 1.25);

  return (
    <SceneCanvas
      label="3D bar view of findings in rank order. Bar height is the days each wait added. Select a bar to open its finding."
      height={280}
      fallback={fallback}
      cameraPosition={[0, 5.4, Math.max(9, span + 4)]}
      fov={36}
    >
      <SceneLights />
      <Floor radius={span / 2 + 1.6} />
      {slots.map((slot) => (
        <FindingBar key={slot.finding.waitId} slot={slot} selected={slot.finding.waitId === selectedId} onSelect={onSelect} />
      ))}
      <OrbitRig target={[0, 1.9, 0]} minDistance={4} maxDistance={Math.max(12, span * 2)} />
    </SceneCanvas>
  );
}
