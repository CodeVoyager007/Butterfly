import type { Finding } from '../../shared/types';

/** Shared layout for the finding scenes. Heights come from real daysAdded values, scaled to the largest finding. */
export interface FindingSlot {
  finding: Finding;
  x: number;
  z: number;
  height: number;
  lead: boolean;
  herring: boolean;
}

export function layoutFindingsRing(findings: Finding[]): FindingSlot[] {
  const maxDays = Math.max(1, ...findings.map((item) => item.daysAdded));
  const count = findings.length;
  return findings.map((finding, index) => {
    const angle = count === 1 ? 0 : (index / count) * Math.PI * 2 - Math.PI / 2;
    const radius = count === 1 ? 0 : 3.1;
    return {
      finding,
      x: Math.cos(angle) * radius,
      z: Math.sin(angle) * radius,
      height: 0.45 + (finding.daysAdded / maxDays) * 2.3,
      lead: finding.rank === 1,
      herring: finding.redHerring === true,
    };
  });
}

export function layoutFindingsRow(findings: Finding[]): FindingSlot[] {
  const maxDays = Math.max(1, ...findings.map((item) => item.daysAdded));
  const count = findings.length;
  return findings.map((finding, index) => ({
    finding,
    x: (index - (count - 1) / 2) * 1.25,
    z: 0,
    height: 0.25 + (finding.daysAdded / maxDays) * 3.1,
    lead: finding.rank === 1,
    herring: finding.redHerring === true,
  }));
}
