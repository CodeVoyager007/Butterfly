import { useState } from 'react';

export function ReviewStack({ copied, submitted, sources }: {
  copied: boolean;
  submitted: boolean;
  sources: number;
}) {
  const [focus, setFocus] = useState(0);
  const sections = ['Summary', 'Evidence', 'Action'];
  return (
    <nav className="review-stack" aria-label="Draft sections">
      <div className="review-paper" aria-hidden="true">
        {sections.map((title, index) => (
          <div key={title} className={index === focus ? "front-sheet" : undefined} style={{
            transform: `translate3d(${(index - focus) * 26}px, ${Math.abs(index - focus) * -9}px, ${-Math.abs(index - focus) * 28}px) rotateZ(${(index - focus) * 10}deg)`,
            zIndex: 3 - Math.abs(index - focus),
          }}>
            <strong>{title}</strong>
            <i /><i /><i />
            <small>{submitted ? 'Submitted' : copied ? 'Copied' : index === 1 ? sources + ' sources' : 'Draft'}</small>
          </div>
        ))}
      </div>
      {sections.map((title, index) => (
        <button key={title} type="button" aria-pressed={index === focus}
          onClick={() => {
            setFocus(index);
            document.getElementById('draft-' + index)?.scrollIntoView({ block: 'nearest' });
          }}>
          {title}
        </button>
      ))}
    </nav>
  );
}

