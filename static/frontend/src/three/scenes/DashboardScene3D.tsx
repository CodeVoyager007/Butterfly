import { useMemo, type ReactNode } from 'react';
import { DoubleSide, RingGeometry, CylinderGeometry, SphereGeometry, Vector3 } from 'three';
import type { ThreeEvent } from '@react-three/fiber';
import type { Finding } from '../../shared/types';
import { SceneCanvas } from '../SceneCanvas';
import { Butterfly3D, type ButterflyPath } from '../Butterfly3D';
import { Floor, SceneLights, useDisposable } from '../common';
import { OrbitRig } from '../controls';
import { PALETTE } from '../palette';
import { layoutFindingsRing, type FindingSlot } from './findingLayout';

/**
 * Dashboard: the release's ranked findings in a ring. Column height is the days each
 * wait added to the release. The lead finding (rank 1) has the butterfly flying around it.
 */

export interface DashboardScene3DProps {
  findings: Finding[];
  selectedId?: string;
  onSelect: (waitId: string) => void;
  fallback: ReactNode;
}

function FindingColumn({ slot, selected, onSelect }: { slot: FindingSlot; selected: boolean; onSelect: (id: string) => void }) {
  const color = slot.herring ? PALETTE.herring : slot.lead ? PALETTE.peach : PALETTE.lavender;
  const column = useDisposable(() => new CylinderGeometry(0.11, 0.15, slot.height, 22), [slot.height]);
  const cap = useDisposable(() => new SphereGeometry(0.26, 24, 18), []);
  const ring = useDisposable(() => new RingGeometry(0.36, 0.43, 64), []);

  return (
    <group position={[slot.x, 0, slot.z]}>
      <mesh geometry={column} position={[0, slot.height / 2, 0]}>
        <meshStandardMaterial color={color} roughness={0.4} metalness={0.1} transparent opacity={slot.herring ? 0.4 : 0.92} />
      </mesh>
      <mesh
        geometry={cap}
        position={[0, slot.height + 0.2, 0]}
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
        <meshStandardMaterial color={color} emissive={color} emissiveIntensity={selected ? 0.9 : 0.2} roughness={0.35} />
      </mesh>
      {selected && (
        <mesh geometry={ring} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]}>
          <meshBasicMaterial color={PALETTE.peachSoft} transparent opacity={0.9} side={DoubleSide} />
        </mesh>
      )}
    </group>
  );
}

function LeadButterfly({ slot }: { slot: FindingSlot }) {
  const path = useMemo<ButterflyPath>(
    () => ({
      center: new Vector3(slot.x, slot.height + 1.1, slot.z),
      radius: new Vector3(1.1, 0.35, 1.1),
      speed: 0.55,
      phase: 0,
      flap: 12,
      variant: 0,
      scale: 0.9,
    }),
    [slot.x, slot.height, slot.z],
  );
  return <Butterfly3D path={path} />;
}

export default function DashboardScene3D({ findings, selectedId, onSelect, fallback }: DashboardScene3DProps) {
  const slots = useMemo(() => layoutFindingsRing(findings), [findings]);
  const lead = slots.find((slot) => slot.lead) ?? slots[0];

  return (
    <SceneCanvas
      label="3D ring of ranked findings. Each column's height is the days that wait added to the release. Select a column to open it."
      height={300}
      fallback={fallback}
      cameraPosition={[0, 3.8, 7.4]}
      fov={40}
    >
      <SceneLights />
      <Floor radius={4.2} />
      {slots.map((slot) => (
        <FindingColumn key={slot.finding.waitId} slot={slot} selected={slot.finding.waitId === selectedId} onSelect={onSelect} />
      ))}
      {lead && <LeadButterfly slot={lead} />}
      <OrbitRig target={[0, 1, 0]} minDistance={5} maxDistance={15} />
    </SceneCanvas>
  );
}
