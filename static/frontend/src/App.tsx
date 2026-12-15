import { useMemo, useState } from 'react';
import { invoke } from '@forge/bridge';
import timelineFixture from '../../../src/shared/mock/v2.3-timeline.json';
import analysisFixture from '../../../src/shared/mock/v2.3-analysis.expected.json';
import warningsFixture from '../../../src/shared/mock/warnings.mock.json';
import type { AnalysisResult, Finding, IssueSnapshot, Timeline, WatchWarning } from '../../../src/shared/types';

type Page = 'Dashboard' | 'Rewind' | 'Find the Butterfly' | 'What If' | 'Rovo Agent' | 'Retro' | 'Settings & Help';
const timeline = timelineFixture as Timeline;
const analysis = analysisFixture as AnalysisResult;
const warnings = warningsFixture as WatchWarning[];
const nav: { label: Page; icon: string; group: string }[] = [
  { label: 'Dashboard', icon: '◫', group: 'WORKSPACE' },
  { label: 'Rewind', icon: '↶', group: 'WORKSPACE' },
  { label: 'Find the Butterfly', icon: '✳', group: 'INTELLIGENCE' },
  { label: 'What If', icon: '⌁', group: 'INTELLIGENCE' },
  { label: 'Rovo Agent', icon: '✧', group: 'INTELLIGENCE' },
  { label: 'Retro', icon: '▤', group: 'WORKSPACE' },
  { label: 'Settings & Help', icon: '⚙', group: 'PREFERENCES' },
];

function App() {
  const [page, setPage] = useState<Page>('Dashboard');
  const [day, setDay] = useState(0);
  const [selectedFinding, setSelectedFinding] = useState(analysis.findings[0]?.waitId ?? '');
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [busy, setBusy] = useState(false);
  const [watchEnabled, setWatchEnabled] = useState(true);
  const [compact, setCompact] = useState(false);
  const [retroCopied, setRetroCopied] = useState(false);

  const release = analysis.release;
  const finding = analysis.findings.find((item) => item.waitId === selectedFinding) ?? analysis.findings[0];
  const maxDay = Math.ceil(Math.max(...timeline.events.map((event) => event.day)));
  const board = useMemo(() => {
    const current = new Map<string, IssueSnapshot>(timeline.initialIssues.map((issue) => [issue.issueKey, { ...issue }]));
    timeline.events.filter((event) => event.day <= day).forEach((event) => {
      if (!event.issueKey) return;
      const issue = current.get(event.issueKey);
      if (!issue) return;
      if (event.type === 'status_change' && event.to) issue.status = event.to;
      if (event.type === 'assignee_change' && event.to) issue.assignee = { accountId: event.to, displayName: event.to };
    });
    return [...current.values()];
  }, [day]);
  const grouped = ['To Do', 'In Progress', 'In Review', 'Done'].map((status) => ({
    status, issues: board.filter((issue) => issue.status === status),
  }));

  const openSource = (url: string) => {
    const resolved = url.replace('{{SITE}}', '');
    if (/^https?:\/\//.test(resolved)) window.open(resolved, '_blank', 'noopener,noreferrer');
    else void invoke('openSourceLink', { url }).catch(() => undefined);
  };

  const askRovo = async () => {
    if (!question.trim()) return;
    setBusy(true);
    setAnswer('');
    try {
      const response = await invoke<{ answer?: string }>('askRovo', { question });
      if (response?.answer) setAnswer(response.answer);
      else throw new Error('Rovo resolver is not connected yet.');
    } catch {
      const first = analysis.findings[0];
      setAnswer(first ? `Based on the v2.3 analysis: ${first.headline} ${first.explanation} Evidence: ${first.sourceLinks.map((link) => link.label).join('; ')}.` : 'No analyzed findings are available yet.');
    } finally {
      setBusy(false);
    }
  };

  const retroText = `# Release retrospective — ${release.projectKey} / ${release.name}

## What happened
The release shipped ${release.daysLate} days after its planned date.

## Biggest contributing wait
${analysis.findings[0]?.headline ?? 'No ranked finding available.'}

## Evidence
${analysis.findings[0]?.sourceLinks.map((link) => `- ${link.label}: ${link.url}`).join('\n') ?? 'No source links.'}

## Improvement
Assign a backup reviewer and ensure spec questions are answered in the source of truth.
`;

  const copyRetro = async () => {
    await navigator.clipboard?.writeText(retroText);
    setRetroCopied(true);
  };

  return (
    <div className={`app-shell ${compact ? 'compact' : ''}`}>
      <aside className="sidebar">
        <div className="brand"><div className="brand-mark">b</div><div><strong>butterfly</strong><span>RELEASE INTELLIGENCE</span></div></div>
        <div className="workspace-switch"><div className="workspace-avatar">P</div><div><strong>Payments team</strong><span>PAY · Jira workspace</span></div><span className="chevron">⌄</span></div>
        {['WORKSPACE', 'INTELLIGENCE', 'PREFERENCES'].map((group) => (
          <div className="nav-group" key={group}><div className="nav-label">{group}</div>
            {nav.filter((item) => item.group === group).map((item) => (
              <button key={item.label} className={`nav-item ${page === item.label ? 'active' : ''}`} onClick={() => setPage(item.label)}>
                <span className="nav-icon">{item.icon}</span><span>{item.label}</span>{item.label === 'Find the Butterfly' && <i className="nav-dot" />}
              </button>
            ))}
          </div>
        ))}
        <div className="sidebar-bottom"><div className="connection"><span className="pulse" /> Connected to Jira</div><div className="profile"><div className="profile-avatar">S</div><div><strong>Sadaqat</strong><span>Frontend lead</span></div><span className="more">···</span></div></div>
      </aside>

      <main className="main-area">
        <header className="topbar"><div className="breadcrumbs"><span>Payments</span><b>/</b><strong>{page}</strong></div><div className="top-actions"><span className="sync"><i /> Synced just now</span><button className="icon-button" aria-label="Notifications">♧<i className="notification-dot" /></button><div className="top-avatar">S</div></div></header>
        <div className="page-content">
          <div className="page-heading"><div><div className="eyebrow">RELEASE INTELLIGENCE <span>·</span> PAYMENTS</div><h1>{page === 'Dashboard' ? 'Find the Butterfly. Ship Earlier.' : page}</h1><p>{pageDescription(page)}</p></div><div className="heading-actions"><button className="button button-secondary" onClick={() => setPage('Rewind')}>↶ &nbsp;Rewind release</button><button className="button button-primary" onClick={() => setPage('Find the Butterfly')}>✳ &nbsp;View insights</button></div></div>
          {page === 'Dashboard' && <Dashboard release={release} finding={analysis.findings[0]} waits={analysis.waitingMap.waits.length} warnings={warnings} onNavigate={setPage} />}
          {page === 'Rewind' && <section className="panel rewind-panel"><div className="section-title"><div><h2>Release timeline</h2><p>Replay the release, one day at a time.</p></div><span className="pill pill-neutral">PAY / {release.name}</span></div><div className="timeline-toolbar"><span>DAY <strong>{day.toFixed(0)}</strong> <span className="muted">/ {maxDay}</span></span><span className={day >= (timeline.fellBehindOnDay ?? 999) ? 'text-danger' : 'text-good'}>{day >= (timeline.fellBehindOnDay ?? 999) ? '● Release falling behind' : '● On planned track'}</span></div><input className="timeline-slider" type="range" min="0" max={maxDay} step="1" value={day} onChange={(event) => setDay(Number(event.target.value))}/><div className="slider-labels"><span>Nov 02 · Start</span><span>Nov 23 · Planned</span><span>Dec 04 · Shipped</span></div><div className="board-header"><h3>Board replay</h3><span>{board.length} issues · state at day {day}</span></div><div className="board-grid">{grouped.map((column) => <div className="board-column" key={column.status}><div className="column-heading"><span>{column.status}</span><b>{column.issues.length}</b></div>{column.issues.slice(0, 7).map((issue) => <div className="issue-card" key={issue.issueKey}><span>{issue.issueKey}</span><p>{issue.summary}</p><small>{issue.assignee?.displayName ?? 'Unassigned'}</small></div>)}{column.issues.length > 7 && <div className="more-issues">+ {column.issues.length - 7} more issues</div>}</div>)}</div><div className="timeline-note"><span className="note-marker" /> Day {timeline.fellBehindOnDay} — release first projected to miss its planned date.</div></section>}
          {page === 'Find the Butterfly' && <Findings findings={analysis.findings} selected={selectedFinding} onSelect={setSelectedFinding} onSource={openSource} />}
          {page === 'What If' && <WhatIf findings={analysis.findings} selected={finding} onSelect={setSelectedFinding} />}
          {page === 'Rovo Agent' && <section className="rovo-layout"><div className="panel rovo-chat"><div className="rovo-hero"><div className="rovo-orb">✧</div><div><span className="eyebrow">BUTTERFLY INTELLIGENCE</span><h2>Ask Rovo about your release</h2><p>Get answers grounded in Jira and Confluence evidence.</p></div></div><div className="suggestions"><span>TRY ASKING</span>{['Why did v2.3 slip?', 'What was the biggest blocker?', 'What should we improve next time?'].map((q) => <button key={q} onClick={() => setQuestion(q)}>{q} ↗</button>)}</div><div className="answer-area">{answer ? <><div className="answer-label">✧ ROVO RESPONSE</div><p>{answer}</p><span className="pill pill-purple">Grounded in v2.3 analysis</span></> : <div className="empty-answer">Your release assistant is ready. Ask a question to get started.</div>}</div><div className="ask-box"><input value={question} onChange={(event) => setQuestion(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && void askRovo()} placeholder="Ask about delays, blockers, dependencies..." /><button className="button button-primary" onClick={() => void askRovo()} disabled={busy || !question.trim()}>{busy ? 'Thinking…' : 'Ask Rovo ↗'}</button></div></div><div className="panel evidence-panel"><h3>Available evidence</h3><p className="muted">Analysis sources available to Rovo</p>{analysis.findings.slice(0, 3).map((item) => <div className="evidence-row" key={item.waitId}><span className="evidence-icon">✳</span><div><strong>{item.headline}</strong><small>{item.sourceLinks.length} source links · {item.confidence}</small></div></div>)}</div></section>}
          {page === 'Retro' && <section className="retro-layout"><div className="panel retro-preview"><div className="section-title"><div><h2>Release retrospective</h2><p>Draft generated from the analyzed release. Review before publishing.</p></div><span className="pill pill-warning">Draft</span></div><div className="retro-document"><div className="eyebrow">PAYMENTS · RELEASE {release.name}</div><h2>Release retrospective</h2><h3>What happened</h3><p>The release shipped <strong>{release.daysLate} days</strong> after its planned date.</p><h3>Biggest contributing wait</h3><p>{analysis.findings[0]?.headline}</p><h3>Evidence</h3>{analysis.findings[0]?.sourceLinks.map((link) => <p className="source-line" key={link.url}>↗ {link.label}</p>)}<h3>Improvement</h3><p>Assign a backup reviewer and ensure spec questions are answered in the source of truth.</p></div><div className="retro-actions"><button className="button button-secondary" onClick={() => void copyRetro()}>{retroCopied ? '✓ Copied draft' : 'Copy markdown'}</button><button className="button button-primary" onClick={() => window.alert('Publishing requires the approved Confluence Rovo action. No page was created.')}>Request Confluence approval ↗</button></div></div><aside className="panel retro-aside"><h3>Before publishing</h3><p>Butterfly never publishes a retrospective without human approval.</p><div className="check-row">✓ <span>Evidence-linked finding</span></div><div className="check-row">✓ <span>Release impact included</span></div><div className="check-row">○ <span>Human review and approval</span></div></aside></section>}
          {page === 'Settings & Help' && <section className="settings-grid"><div className="panel settings-card"><h2>Workspace preferences</h2><p>Control how Butterfly presents release intelligence.</p><Toggle label="Watch mode alerts" detail="Show warnings when a wait pattern repeats." value={watchEnabled} onChange={setWatchEnabled}/><Toggle label="Compact dashboard" detail="Reduce spacing across dashboard cards." value={compact} onChange={setCompact}/></div><div className="panel settings-card"><h2>Connected workspace</h2><div className="setting-info"><span>Workspace</span><strong>Payments · PAY</strong></div><div className="setting-info"><span>Release in focus</span><strong>{release.name}</strong></div><div className="setting-info"><span>Data source</span><strong><i className="status-dot"/> Jira + Confluence</strong></div><div className="setting-info"><span>Analysis version</span><strong>v{analysis.algorithmVersion}</strong></div></div><div className="panel settings-card help-card"><h2>Need a hand?</h2><p>Butterfly traces release delays through Jira issue history, dependencies and Confluence discussions.</p><button className="text-button" onClick={() => setPage('Rewind')}>Explore the release replay ↗</button><button className="text-button" onClick={() => setPage('Find the Butterfly')}>Understand your findings ↗</button></div></section>}
          <footer className="footer"><span>Butterfly <b>·</b> Find the Butterfly. Ship Earlier.</span><span>Demo workspace · PAY / v2.3</span></footer>
        </div>
      </main>
    </div>
  );
}

function pageDescription(page: Page) {
  const descriptions: Record<Page, string> = {
    Dashboard: 'Uncover what slowed your release down — and what to change next time.',
    Rewind: 'Step through the release history and see exactly when work stopped moving.',
    'Find the Butterfly': 'Ranked causes, waiting dependencies and the evidence behind every insight.',
    'What If': 'Explore how much earlier the release could have shipped if a wait was removed.',
    'Rovo Agent': 'Ask questions about your release and get evidence-backed answers.',
    Retro: 'Turn the findings into a retrospective your team can review and approve.',
    'Settings & Help': 'Manage your workspace experience and connected release context.',
  };
  return descriptions[page];
}

function Dashboard({ release, finding, waits, warnings, onNavigate }: { release: Timeline['release']; finding?: Finding; waits: number; warnings: WatchWarning[]; onNavigate: (page: Page) => void }) {
  const metrics = [
    { label: 'RELEASE DELAY', value: `${release.daysLate}d`, detail: 'past planned ship date', icon: '◷', tone: 'purple' },
    { label: 'POTENTIAL SAVINGS', value: finding ? `${finding.daysSavedIfFixed.toFixed(1)}d` : '—', detail: 'if top wait was resolved', icon: '↗', tone: 'blue' },
    { label: 'TOTAL ISSUES', value: String(release.issueKeys.length), detail: 'tracked in this release', icon: '▤', tone: 'cyan' },
    { label: 'KEY WAITS FOUND', value: String(waits), detail: 'across the dependency chain', icon: '✳', tone: 'pink' },
  ];
  return <><div className="release-strip"><div className="release-badge">PAY</div><div><strong>Payments · {release.name}</strong><span>Nov 02 – Dec 04, 2026</span></div><span className="pill pill-danger">11 days late</span><span className="release-spacer"/><span className="pill pill-neutral">Analysis complete</span><button className="select-release" onClick={() => onNavigate('Rewind')}>View release ↗</button></div><div className="metric-grid">{metrics.map((metric) => <div className="metric-card" key={metric.label}><div className="metric-top"><span>{metric.label}</span><i className={`metric-icon ${metric.tone}`}>{metric.icon}</i></div><strong>{metric.value}</strong><small>{metric.detail}</small></div>)}</div><div className="dashboard-grid"><div className="panel butterfly-panel"><div className="section-title"><div><span className="eyebrow">THE BIGGEST CONTRIBUTOR</span><h2>We found your butterfly.</h2></div><span className="pill pill-purple">#1 ROOT CAUSE</span></div><div className="finding-highlight"><div className="butterfly-symbol">✳</div><div><h3>{finding?.headline}</h3><p>{finding?.explanation}</p><div className="finding-meta"><span className={finding?.confidence === 'confirmed' ? 'confidence-confirmed' : 'confidence-likely'}>● {finding?.confidence === 'confirmed' ? 'Confirmed' : 'Likely'}</span><span>·</span><span>{finding?.heldIssueKeys.length ?? 0} tickets held</span><span>·</span><span>{finding?.daysSavedIfFixed.toFixed(1)} days potential</span></div></div></div><div className="panel-footer"><button className="text-button" onClick={() => onNavigate('Find the Butterfly')}>Explore root cause & evidence ↗</button><button className="text-button" onClick={() => onNavigate('What If')}>Run what-if →</button></div></div><div className="panel wait-panel"><div className="section-title"><div><span className="eyebrow">DEPENDENCY INTELLIGENCE</span><h2>Waiting map</h2></div><button className="subtle-icon" onClick={() => onNavigate('Find the Butterfly')}>↗</button></div><div className="wait-chain"><div className="chain-node wait-node"><span>?</span><div><strong>Spec question unanswered</strong><small>6 days · AI detected</small></div><b>6d</b></div><div className="chain-connector"/><div className="chain-node"><span className="ticket-dot">P</span><div><strong>PAY-7 · Refund API</strong><small>Held by the open question</small></div></div><div className="chain-connector"/><div className="chain-node"><span className="ticket-dot">P</span><div><strong>PAY-8 · Approval workflow</strong><small>Held by the open question</small></div></div><div className="chain-connector"/><div className="chain-node"><span className="ticket-dot">P</span><div><strong>PAY-11 · Integration</strong><small>Downstream dependency</small></div></div></div><button className="text-button" onClick={() => onNavigate('Find the Butterfly')}>View full dependency graph ↗</button></div><div className="panel rewind-preview"><div className="section-title"><div><span className="eyebrow">RELEASE HISTORY</span><h2>Rewind the release</h2><p>152 events across 33 days of delivery.</p></div><button className="subtle-icon" onClick={() => onNavigate('Rewind')}>↗</button></div><div className="mini-timeline"><div className="mini-track"><span className="mini-progress"/><i className="mini-marker marker-purple"/><i className="mini-marker marker-red"/><i className="mini-marker marker-end"/></div><div className="mini-dates"><span>Nov 02</span><span>Nov 23 planned</span><span>Dec 04 actual</span></div></div><button className="text-button" onClick={() => onNavigate('Rewind')}>Open interactive rewind ↗</button></div><div className="panel whatif-preview"><div className="section-title"><div><span className="eyebrow">COUNTERFACTUAL ANALYSIS</span><h2>What if we answered sooner?</h2></div><span className="metric-icon blue">⌁</span></div><div className="whatif-number">{finding?.daysSavedIfFixed.toFixed(1) ?? '—'} <small>days earlier</small></div><p>Answering the original spec question on day 3 could have shortened the wait chain.</p><button className="text-button" onClick={() => onNavigate('What If')}>Explore scenario ↗</button></div><div className="panel watch-preview"><div className="section-title"><div><span className="eyebrow">NEVER AGAIN</span><h2>Live Watch</h2></div><span className="live-indicator"><i/> WATCHING</span></div><div className="watch-alert"><span className="alert-icon">!</span><div><strong>{warnings.length} pattern alerts in demo data</strong><p>Monitor unanswered questions and review waits before they become release blockers.</p></div></div><button className="text-button" onClick={() => onNavigate('Settings & Help')}>Configure watch mode ↗</button></div></div></>;
}

function Findings({ findings, selected, onSelect, onSource }: { findings: Finding[]; selected: string; onSelect: (id: string) => void; onSource: (url: string) => void }) {
  const active = findings.find((item) => item.waitId === selected) ?? findings[0];
  return <div className="findings-layout"><div className="panel findings-list"><div className="section-title"><div><h2>Ranked contributors</h2><p>Ranked by impact on the release end date.</p></div><span className="pill pill-neutral">{findings.length} findings</span></div>{findings.map((item) => <button key={item.waitId} className={`finding-row ${selected === item.waitId ? 'selected' : ''} ${item.redHerring ? 'red-herring' : ''}`} onClick={() => onSelect(item.waitId)}><div className="rank-number">{item.rank.toString().padStart(2, '0')}</div><div className="finding-row-content"><strong>{item.headline}</strong><span>{item.kind.replaceAll('_', ' ')} · Day {Math.floor(item.day)}</span><div className="finding-row-bottom"><span className={item.confidence === 'confirmed' ? 'confidence-confirmed' : 'confidence-likely'}>● {item.confidence}</span>{item.redHerring && <span className="pill pill-neutral">Red herring</span>}</div></div><div className="impact-value">{item.daysSavedIfFixed.toFixed(1)}d<small>potential</small></div></button>)}</div>{active && <div className="panel finding-detail"><span className="eyebrow">FINDING #{active.rank} · DAY {Math.floor(active.day)}</span><h2>{active.headline}</h2><p>{active.explanation}</p><div className="detail-stats"><div><strong>{active.daysAdded.toFixed(1)}d</strong><small>Days added</small></div><div><strong>{active.daysSavedIfFixed.toFixed(1)}d</strong><small>Potential savings</small></div><div><strong>{active.heldIssueKeys.length}</strong><small>Held tickets</small></div></div><h3>Held issues</h3><div className="ticket-chips">{active.heldIssueKeys.map((key) => <span key={key}>{key}</span>)}</div><h3>Evidence & source links</h3>{active.sourceLinks.map((link) => <button className="source-link" key={link.url} onClick={() => onSource(link.url)}><span>↗</span><div><strong>{link.label}</strong><small>{link.kind.replaceAll('_', ' ')}</small></div><b>Open</b></button>)}<div className="confidence-note"><span className={active.confidence === 'confirmed' ? 'confidence-confirmed' : 'confidence-likely'}>● {active.confidence}</span><p>{active.confidence === 'confirmed' ? 'This wait is supported by observed delivery data and is on the critical path.' : 'This finding includes an AI-detected signal. Review the linked source before treating it as confirmed.'}</p></div></div>}</div>;
}

function WhatIf({ findings, selected, onSelect }: { findings: Finding[]; selected?: Finding; onSelect: (id: string) => void }) {
  return <div className="whatif-layout"><div className="panel scenario-panel"><span className="eyebrow">COUNTERFACTUAL SCENARIO</span><h2>Remove a wait. See the difference.</h2><p>Select a detected wait to inspect the saved-time estimate from the release analysis.</p><label className="field-label" htmlFor="wait-select">WAIT TO REMOVE</label><select id="wait-select" value={selected?.waitId ?? ''} onChange={(event) => onSelect(event.target.value)}>{findings.filter((item) => !item.redHerring).map((item) => <option value={item.waitId} key={item.waitId}>{item.headline.slice(0, 90)}</option>)}</select><div className="scenario-result"><div><span>ESTIMATED TIME SAVED</span><strong>{selected?.daysSavedIfFixed.toFixed(1) ?? '—'} <small>days</small></strong></div><div className="scenario-arrow">→</div><div><span>HELD TICKETS</span><strong>{selected?.heldIssueKeys.length ?? 0}</strong></div></div><div className="scenario-footnote">Estimate is sourced from the shared analysis fixture. It is not a live recalculation.</div></div><div className="panel scenario-explain"><h3>How to read this scenario</h3><div className="scenario-step"><b>01</b><div><strong>Original wait</strong><p>{selected?.headline}</p></div></div><div className="scenario-step"><b>02</b><div><strong>What changes</strong><p>The selected wait and its linked downstream chain are removed from the counterfactual.</p></div></div><div className="scenario-step"><b>03</b><div><strong>Estimated impact</strong><p>{selected?.daysSavedIfFixed.toFixed(1)} days of potential release time recovered, according to the analysis result.</p></div></div></div></div>;
}

function Toggle({ label, detail, value, onChange }: { label: string; detail: string; value: boolean; onChange: (value: boolean) => void }) {
  return <div className="toggle-row"><div><strong>{label}</strong><p>{detail}</p></div><button role="switch" aria-checked={value} className={`toggle ${value ? 'on' : ''}`} onClick={() => onChange(!value)}><span/></button></div>;
}

export default App;
