import type { ReactNode } from 'react';
import type { Finding } from '../../shared/types';

interface FindingsScene3DProps {
  findings: Finding[];
  selectedId: string;
  onSelect: (waitId: string) => void;
  fallback: ReactNode;
}

// Keep the event text and controls in the DOM, including during depth transitions.
export default function FindingsScene3D({ findings, selectedId, onSelect, fallback }: FindingsScene3DProps) {
  const selected = Math.max(0, findings.findIndex(item => item.waitId === selectedId));
  const active = findings[selected];
  if (!active) return fallback;
  return (
    <section className="workbench causes">
      <div className="work-copy">
        <span className="work-caption">Day {active.day} · {active.kind.replaceAll('_', ' ')}</span>
        <h2>{active.daysAdded > 0 ? <>{active.daysAdded} days <em>added</em></> : 'No delivery delay'}</h2>
        <p>{active.headline}</p>
        <div className="deck-nav">
          <button type="button" disabled={!selected} onClick={() => onSelect(findings[selected - 1].waitId)} aria-label="Previous finding">←</button>
          <span>{selected + 1} / {findings.length}</span>
          <button type="button" disabled={selected === findings.length - 1} onClick={() => onSelect(findings[selected + 1].waitId)} aria-label="Next finding">→</button>
        </div>
      </div>
      <div className="ticket-deck" aria-label="Ranked waits" role="group">
        {findings.map((item, index) => {
          const step = index - selected;
          const offset = Math.sign(step) * Math.min(Math.abs(step), 2);
          return (
            <button
              type="button"
              key={item.waitId}
              onClick={() => onSelect(item.waitId)}
              aria-pressed={!step}
              aria-label={item.headline}
              tabIndex={Math.abs(step) > 2 ? -1 : 0}
              className="evidence-ticket"
              style={{
                zIndex: findings.length - Math.abs(step),
                visibility: Math.abs(step) > 2 ? 'hidden' : 'visible',
                transform: `translate3d(${offset * 21}%, ${Math.abs(offset) * 3}%, ${-Math.abs(offset) * 90}px) rotateY(${offset * -13 - 9}deg) rotateZ(${offset * 7 - 4}deg)`,
              }}
            >
              <span>Day {item.day} <b>#{item.rank}</b></span>
              <strong>{item.kind.replaceAll('_', ' ')}</strong>
              <small>{item.heldIssueKeys.join(' · ') || 'No downstream tickets'}</small>
              <span>{item.daysAdded}d impact <b>{item.confidence}</b></span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
