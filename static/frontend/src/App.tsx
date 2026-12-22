import { useCallback, useEffect, useMemo, useState } from 'react';

import timelineFixture from './shared/mock/v2.3-timeline.json';
import analysisFixture from './shared/mock/v2.3-analysis.expected.json';
import warningsFixture from './shared/mock/warnings.mock.json';
import { LiveTimeline } from './timeline/LiveTimeline';
import { FallbackText, SceneSuspense, SilentSceneSuspense } from './three/SceneSuspense';
import { buildHeroCards, networkKeysFor } from './timeline/heroCards';
import { DashboardField } from './three/DashboardField';
import { setDashboardHover } from './three/dashboardScene';
import HeroButterfly from './three/scenes/HeroButterfly';
import MiniTimeline3D from './three/scenes/MiniTimeline3D';
import {
  BoardScene3D,
  DashboardScene3D,
  FindingsScene3D,
  TimelineHero3D,
  RovoOrb3D,
  SettingsScene3D,
  WatchScene3D,
  WhatIfScene3D,
} from './three';

import type {
  AnalysisResult,
  Finding,
  IssueSnapshot,
  Timeline,
  WatchWarning,
} from './shared/types';

type Page =
  | 'Dashboard'
  | 'Rewind'
  | 'Find the Butterfly'
  | 'What If'
  | 'Rovo Agent'
  | 'Retro'
  | 'Settings & Help';

type RovoSource = {
  label: string;
  url: string;
};

type RovoResponse = {
  answer: string;
  sources?: RovoSource[];
};

type ReleaseOption = {
  versionId: string;
  projectKey: string;
  name: string;
  status?: string;
  startDate?: string;
  releaseDate?: string;
};

type WhatIfResult = {
  daysSaved: number;
  originalEndDate?: string;
  projectedEndDate?: string;
  affectedIssues?: string[];
  explanation?: string;
  sourceLinks?: RovoSource[];
};

type ApprovalResult = {
  approvalId?: string;
  pageUrl?: string;
  status?: string;
  message?: string;
};

type ResolverResponse<T> =
  | T
  | { ok: true; data: T }
  | {
      ok: false;
      error: { code?: string; message?: string } | string;
    }
  | {
      success?: boolean;
      data?: T;
      result?: T;
      error?: string;
      message?: string;
    };

type WarningRecord = WatchWarning & {
  id?: string;
  issueKey?: string;
  title?: string;
  message?: string;
  severity?: string;
  dismissed?: boolean;
};

type WaitView = {
  id: string;
  kind?: string;
  daysWaited?: number;
  locationIssueKey?: string;
  locationPageId?: string;
};

// Demo mode: dev server par ya VITE_DEMO_DATA=true hone par hi mock data.
// Production build mein fake numbers nahi dikhenge.
const isDemo = import.meta.env.DEV || import.meta.env.VITE_DEMO_DATA === 'true';

const EMPTY_TIMELINE = { events: [], initialIssues: [] } as unknown as Timeline;

const EMPTY_ANALYSIS = {
  algorithmVersion: '—',
  release: {
    projectKey: '—',
    name: 'No release loaded',
    daysLate: 0,
    startDate: null,
    plannedEndDate: null,
    actualEndDate: null,
  },
  findings: [],
  waitingMap: { waits: [], edges: [], criticalPath: [] },
} as unknown as AnalysisResult;

const timeline = (isDemo ? timelineFixture : EMPTY_TIMELINE) as Timeline;
const initialAnalysis = (isDemo ? analysisFixture : EMPTY_ANALYSIS) as AnalysisResult;
const initialWarnings = (isDemo ? warningsFixture : []) as WatchWarning[];

const nav: { label: Page; group: string }[] = [
  { label: 'Dashboard', group: 'WORKSPACE' },
  { label: 'Rewind', group: 'WORKSPACE' },
  { label: 'Find the Butterfly', group: 'INTELLIGENCE' },
  { label: 'What If', group: 'INTELLIGENCE' },
  { label: 'Rovo Agent', group: 'INTELLIGENCE' },
  { label: 'Retro', group: 'WORKSPACE' },
  { label: 'Settings & Help', group: 'PREFERENCES' },
];

function formatShortDate(value?: string | null) {
  if (!value) return '—';

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';

  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: '2-digit',
    timeZone: 'UTC',
  });
}

function humanize(value?: string) {
  return (value ?? '').replaceAll('_', ' ');
}

function fmtDays(value?: number) {
  return typeof value === 'number' && Number.isFinite(value)
    ? value.toFixed(1)
    : '—';
}

function plural(count: number, word: string) {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

function waitLabel(analysis: AnalysisResult, waitId: string): string {
  const finding = analysis.findings.find((item) => item.waitId === waitId);
  if (finding) return finding.headline;

  const wait = analysis.waitingMap?.waits?.find(
    (item) => item.id === waitId,
  ) as WaitView | undefined;

  if (!wait) return 'Unknown wait';

  const where = wait.locationIssueKey ?? wait.locationPageId ?? 'release';
  const days = wait.daysWaited ?? 0;

  return `${humanize(wait.kind)} on ${where} (${days} days)`;
}

type ForgeInvoke = <T = unknown>(
  resolverName: string,
  payload?: Record<string, unknown>,
) => Promise<T>;

async function getForgeInvoke(): Promise<ForgeInvoke> {
  try {
    const bridge = await import('@forge/bridge');

    if (typeof bridge.invoke !== 'function') {
      throw new Error('Forge invoke is unavailable.');
    }

    return bridge.invoke as ForgeInvoke;
  } catch {
    throw new Error(
      'Forge bridge unavailable. Open Butterfly inside Atlassian or run Forge tunneling.',
    );
  }
}

async function callResolver<T>(
  resolverName: string,
  payload: Record<string, unknown> = {},
): Promise<T> {
  const invoke = await getForgeInvoke();

  const response = await invoke<ResolverResponse<T>>(
    resolverName,
    payload,
  );

  if (response == null) {
    throw new Error(`${resolverName} returned an empty response.`);
  }

  if (typeof response === 'object' && 'ok' in response) {
    if (response.ok === true) return response.data as T;
    const failure = response.error;
    throw new Error(
      typeof failure === 'string'
        ? failure
        : failure?.message || 'Resolver request failed.',
    );
  }

  if (typeof response === 'object') {
    if ('success' in response && response.success === false) {
      throw new Error(
        response.error || response.message || 'Resolver request failed.',
      );
    }

    if ('error' in response && typeof response.error === 'string') {
      throw new Error(response.error);
    }

    if ('data' in response && response.data !== undefined) {
      return response.data as T;
    }

    if ('result' in response && response.result !== undefined) {
      return response.result as T;
    }
  }

  return response as T;
}

function App() {
  const [page, setPage] = useState<Page>('Dashboard');

  const [analysis, setAnalysis] =
    useState<AnalysisResult>(initialAnalysis);
  const [selectedFinding, setSelectedFinding] = useState(
    initialAnalysis.findings[0]?.waitId ?? '',
  );

  const [day, setDay] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playSpeed, setPlaySpeed] = useState(1);

  const [loadingAnalysis, setLoadingAnalysis] = useState(false);
  const [releases, setReleases] = useState<ReleaseOption[]>([]);
  const [selectedRelease, setSelectedRelease] = useState('');
  const [loadingReleases, setLoadingReleases] = useState(false);
  const [releaseError, setReleaseError] = useState('');
  const [analysisError, setAnalysisError] = useState('');

  const [whatIfResult, setWhatIfResult] =
    useState<WhatIfResult | null>(null);
  const [whatIfLoading, setWhatIfLoading] = useState(false);
  const [whatIfError, setWhatIfError] = useState('');

  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [rovoSources, setRovoSources] = useState<RovoSource[]>([]);
  const [rovoError, setRovoError] = useState('');
  const [busy, setBusy] = useState(false);

  const [watchEnabled, setWatchEnabled] = useState(true);
  const [watchWarnings, setWatchWarnings] = useState<WarningRecord[]>(
    initialWarnings as WarningRecord[],
  );
  const [watchLoading, setWatchLoading] = useState(false);
  const [watchError, setWatchError] = useState('');

  const [approvalLoading, setApprovalLoading] = useState(false);
  const [approvalMessage, setApprovalMessage] = useState('');
  const [approvalError, setApprovalError] = useState('');

  const [compact, setCompact] = useState(false);
  const [retroCopied, setRetroCopied] = useState(false);

  const release = analysis.release;

  const finding =
    analysis.findings.find((item) => item.waitId === selectedFinding) ??
    analysis.findings[0];

  const daysPotential =
    whatIfResult && Number.isFinite(whatIfResult.daysSaved)
      ? whatIfResult.daysSaved
      : finding?.daysSavedIfFixed;

  const maxDay = Math.max(
    1,
    Math.ceil(Math.max(0, ...timeline.events.map((event) => event.day))),
  );

  useEffect(() => {
    if (!isPlaying) return;

    if (day >= maxDay) {
      setIsPlaying(false);
      return;
    }

    const timer = window.setTimeout(() => {
      setDay((current) => Math.min(current + 1, maxDay));
    }, 1200 / playSpeed);

    return () => window.clearTimeout(timer);
  }, [isPlaying, day, maxDay, playSpeed]);

  const loadReleases = useCallback(async () => {
    setAnalysisError('');
    setLoadingReleases(true);

    try {
      const result = await callResolver<ReleaseOption[]>(
        'listReleases',
        {},
      );

      if (!Array.isArray(result)) {
        throw new Error('Invalid release list returned.');
      }

      setReleases(result);

      if (result.length > 0) {
        setSelectedRelease((current) =>
          current && result.some((item) => item.versionId === current)
            ? current
            : result[0].versionId,
        );
      }
    } catch (error) {
      setAnalysisError(
        error instanceof Error
          ? error.message
          : 'Unable to load releases.',
      );
    } finally {
      setLoadingReleases(false);
    }
  }, []);

  useEffect(() => {
    void loadReleases();
  }, [loadReleases]);

  const changeRelease = async (releaseId: string) => {
    if (!releaseId || releaseId === selectedRelease) return;

    setSelectedRelease(releaseId);
    setIsPlaying(false);
    setDay(0);
    setWhatIfResult(null);
    setWhatIfError('');
    setReleaseError('');
    setLoadingAnalysis(true);

    try {
      const result = await callResolver<AnalysisResult>(
        'getReleaseAnalysis',
        { releaseId },
      );

      if (!result || !Array.isArray(result.findings)) {
        throw new Error('Invalid release analysis response.');
      }

      setAnalysis(result);
      setSelectedFinding(result.findings[0]?.waitId ?? '');
    } catch (error) {
      setReleaseError(
        error instanceof Error
          ? error.message
          : 'Unable to load release analysis.',
      );
    } finally {
      setLoadingAnalysis(false);
    }
  };

  const board = useMemo(() => {
    const current = new Map<string, IssueSnapshot>(
      timeline.initialIssues.map((issue) => [
        issue.issueKey,
        { ...issue },
      ]),
    );

    timeline.events
      .filter((event) => event.day <= day)
      .forEach((event) => {
        if (!event.issueKey) return;

        const issue = current.get(event.issueKey);
        if (!issue) return;

        if (event.type === 'status_change' && event.to) {
          issue.status = event.to;
        }

        if (event.type === 'assignee_change' && event.to) {
          issue.assignee = {
            accountId: event.to,
            displayName: event.to,
          };
        }
      });

    return [...current.values()];
  }, [day]);

  const grouped = useMemo(
    () =>
      ['To Do', 'In Progress', 'In Review', 'Done'].map((status) => ({
        status,
        issues: board.filter((issue) => issue.status === status),
      })),
    [board],
  );

  const visibleEvents = useMemo(
    () => timeline.events.filter((event) => event.day <= day),
    [day],
  );

  const runWhatIf = async () => {
    if (!finding) {
      setWhatIfError('No eligible finding is available.');
      return;
    }

    setWhatIfLoading(true);
    setWhatIfError('');
    setWhatIfResult(null);

    try {
      const result = await callResolver<WhatIfResult>('getWhatIf', {
        releaseId: selectedRelease || release.projectKey,
        waitId: finding.waitId,
      });

      if (
        !result ||
        typeof result.daysSaved !== 'number' ||
        !Number.isFinite(result.daysSaved)
      ) {
        throw new Error('The What-if resolver returned an invalid result.');
      }

      setWhatIfResult(result);
    } catch (error) {
      setWhatIfError(
        error instanceof Error
          ? error.message
          : 'Unable to calculate What-if scenario.',
      );
    } finally {
      setWhatIfLoading(false);
    }
  };

  const openSource = (url: string) => {
    if (!url?.trim()) return;

    const resolved = url.replace('{{SITE}}', '');

    if (/^https?:\/\//i.test(resolved)) {
      window.open(resolved, '_blank', 'noopener,noreferrer');
      return;
    }

    void callResolver('openSourceLink', { url: resolved }).catch(() => {
      window.alert('This source link requires the Butterfly Forge app.');
    });
  };

  const askRovo = async () => {
    const trimmedQuestion = question.trim();

    if (!trimmedQuestion || busy) return;

    setBusy(true);
    setAnswer('');
    setRovoSources([]);
    setRovoError('');

    try {
      const invoke = await getForgeInvoke();

      const response = await invoke<RovoResponse>('askRovo', {
        question: trimmedQuestion,
      });

      if (
        !response ||
        typeof response.answer !== 'string' ||
        !response.answer.trim()
      ) {
        throw new Error('Rovo returned no answer.');
      }

      setAnswer(response.answer);
      setRovoSources(
        Array.isArray(response.sources) ? response.sources : [],
      );
    } catch (error) {
      setRovoError(
        error instanceof Error ? error.message : 'Unable to connect to Rovo.',
      );
    } finally {
      setBusy(false);
    }
  };

  const loadWarnings = useCallback(async () => {
    if (!watchEnabled) return;

    setWatchLoading(true);
    setWatchError('');

    try {
      const result = await callResolver<WatchWarning[]>(
        'getIssueWarnings',
        {
          releaseId: selectedRelease,
          projectKey: release.projectKey,
        },
      );

      if (!Array.isArray(result)) {
        throw new Error('Invalid warnings response.');
      }

      setWatchWarnings(result as WarningRecord[]);
    } catch (error) {
      setWatchError(
        error instanceof Error
          ? error.message
          : 'Unable to load Watch warnings.',
      );
    } finally {
      setWatchLoading(false);
    }
  }, [watchEnabled, selectedRelease, release.projectKey]);

  useEffect(() => {
    if (watchEnabled) {
      void loadWarnings();
    }
  }, [watchEnabled, selectedRelease, loadWarnings]);

  const dismissWarning = async (warning: WarningRecord) => {
    if (!warning.id) {
      setWatchError('This warning has no resolver ID.');
      return;
    }

    try {
      await callResolver('dismissWarning', {
        warningId: warning.id,
        releaseId: selectedRelease,
      });

      setWatchWarnings((current) =>
        current.filter((item) => item.id !== warning.id),
      );
    } catch (error) {
      setWatchError(
        error instanceof Error
          ? error.message
          : 'Unable to dismiss warning.',
      );
    }
  };

  const topFinding = analysis.findings[0];

  const evidenceLines =
    (topFinding?.sourceLinks ?? [])
      .map((link) => `- ${link.label}: ${link.url}`)
      .join('\n') || 'No source links.';

  const retroText = `# Release retrospective — ${release.projectKey} / ${release.name}

## What happened
The release shipped ${release.daysLate} days after its planned date.

## Biggest contributing wait
${topFinding?.headline ?? 'No ranked finding available.'}

## Evidence
${evidenceLines}

## Improvement
Assign a backup reviewer and ensure spec questions are answered in the source of truth.
`;

  const requestApproval = async () => {
    setApprovalLoading(true);
    setApprovalMessage('');
    setApprovalError('');

    try {
      const result = await callResolver<ApprovalResult>(
        'requestConfluenceApproval',
        {
          releaseId: selectedRelease,
          projectKey: release.projectKey,
          releaseName: release.name,
          content: retroText,
        },
      );

      const base =
        result.message ||
        `Approval request submitted${result.approvalId ? ` (${result.approvalId})` : ''}.`;

      setApprovalMessage(result.pageUrl ? `${base} ${result.pageUrl}` : base);
    } catch (error) {
      setApprovalError(
        error instanceof Error
          ? error.message
          : 'Unable to submit Confluence approval.',
      );
    } finally {
      setApprovalLoading(false);
    }
  };

  const copyRetro = async () => {
    try {
      await navigator.clipboard.writeText(retroText);
      setRetroCopied(true);
    } catch {
      window.alert('Unable to copy. Check clipboard permissions.');
    }
  };

  const restartReplay = () => {
    setIsPlaying(false);
    setDay(0);
  };

  const toggleReplay = () => {
    if (isPlaying) {
      setIsPlaying(false);
      return;
    }

    if (day >= maxDay) setDay(0);

    setIsPlaying(true);
  };

  const releaseLabel = `${release.projectKey} / ${release.name}`;

  return (
    <div className={`app-shell ${compact ? 'compact' : ''}`}>
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">B</div>
          <div>
            <strong>Butterfly</strong>
            <span>RELEASE INTELLIGENCE</span>
          </div>
        </div>

        <div className="workspace-switch">
          <div className="workspace-avatar">{release.projectKey.slice(0, 1)}</div>
          <div>
            <strong>{release.projectKey} project</strong>
            <span>Jira project</span>
          </div>
          <span className="chevron" />
        </div>

        {['WORKSPACE', 'INTELLIGENCE', 'PREFERENCES'].map((group) => (
          <div className="nav-group" key={group}>
            <div className="nav-label">{group}</div>

            {nav
              .filter((item) => item.group === group)
              .map((item) => (
                <button
                  key={item.label}
                  className={`nav-item ${page === item.label ? 'active' : ''}`}
                  onClick={() => setPage(item.label)}
                  aria-current={page === item.label ? 'page' : undefined}
                  type="button"
                >
                  <span>{item.label}</span>

                  {item.label === 'Find the Butterfly' && (
                    <i className="nav-dot" />
                  )}
                </button>
              ))}
          </div>
        ))}

        <div className="sidebar-bottom">
          <div className="connection">
            <span className="pulse" />
            {releaseError
              ? 'Jira connection issue'
              : releases.length > 0
                ? 'Connected to Jira'
                : 'Connecting to Jira…'}
          </div>

          <div className="profile">
            <div className="profile-avatar">B</div>
            <div>
              <strong>Butterfly</strong>
              <span>Release analysis</span>
            </div>
            <span className="more" />
          </div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumbs">
            <span>{release.projectKey}</span>
            <b>/</b>
            <strong>{page}</strong>
          </div>

          <div className="top-actions">
            <span className="sync">
              <i />{' '}
              {analysisError
                ? 'Analysis failed'
                : loadingAnalysis
                  ? 'Syncing…'
                  : 'Analysis loaded'}
            </span>

          <button className="icon-button" aria-label="Notifications" type="button">
           ✦
          <i className="notification-dot" />
          </button>

            <div className="top-avatar">B</div>
          </div>
        </header>

        <div className="page-content">
          <div className="page-heading">
            <div>
              <div className="eyebrow">
                RELEASE INTELLIGENCE <span>·</span> {release.projectKey}
              </div>

              <h1>
                {page === 'Dashboard'
                  ? 'Find the Butterfly. Ship Earlier.'
                  : page}
              </h1>

              <p>{pageDescription(page)}</p>
            </div>

            
            
            <div className="heading-actions">
              <button
                className="button button-secondary"
                onClick={() => setPage('Rewind')}
                type="button"
              >
                Rewind release
              </button>

              <button
                className="button button-primary"
                onClick={() => setPage('Find the Butterfly')}
                type="button"
              >
                View insights
              </button>
            </div>
          </div>

          

          <div className="release-picker-bar">
            <div>
              <span className="eyebrow">ACTIVE RELEASE</span>
              <strong>{releaseLabel}</strong>
            </div>

            <select
              aria-label="Select release"
              value={selectedRelease}
              onChange={(event) => void changeRelease(event.target.value)}
              disabled={loadingReleases || loadingAnalysis || releases.length === 0}
            >
              {releases.length === 0 && (
                <option value="">
                  {loadingReleases
                    ? 'Loading releases...'
                    : 'No connected releases'}
                </option>
              )}

              {releases.map((item) => (
                <option key={item.versionId} value={item.versionId}>
                  {item.projectKey} · {item.name}
                </option>
              ))}
            </select>

            <button
              className="button button-secondary"
              onClick={() => void loadReleases()}
              disabled={loadingReleases}
              type="button"
            >
              {loadingReleases ? 'Loading...' : 'Refresh'}
            </button>
          </div>

          {releaseError && (
            <div className="inline-error" role="alert">
              <p>{releaseError}</p>
            </div>
          )}

          {loadingAnalysis && (
            <div className="inline-loading" role="status" aria-live="polite">
              Loading selected release analysis...
            </div>
          )}

          <div style={{ display: page === 'Dashboard' ? 'block' : 'none' }}>
            <Dashboard
              fieldActive={page === 'Dashboard'}
              analysis={analysis}
              release={release}
              finding={finding}
              timeline={timeline}
              warnings={watchEnabled ? watchWarnings : []}
              watchEnabled={watchEnabled}
              watchLoading={watchLoading}
              watchError={watchError}
              loadingAnalysis={loadingAnalysis}
              analysisError={analysisError}
              releaseName={release.name}
              daysPotential={daysPotential}
              onRefreshAnalysis={() => void changeRelease(selectedRelease)}
              onRefreshWarnings={() => void loadWarnings()}
              onNavigate={setPage}
              onFindingSelect={(id) => {
                setSelectedFinding(id);
                setPage('Find the Butterfly');
              }}
              onDismissWarning={dismissWarning}
            />
          </div>

          {page === 'Rewind' && (
            <section className="panel rewind-panel">
              <div className="section-title">
                <div>
                  <h2>Release timeline</h2>
                  <p>Replay the release, one day at a time.</p>
                </div>

                <span className="pill pill-neutral">{releaseLabel}</span>
              </div>

              <SceneSuspense>
                <TimelineHero3D
                  timeline={timeline}
                  analysis={analysis}
                  maxDay={maxDay}
                  cards={buildHeroCards(timeline, analysis)}
                  fallback={
                    <div className="timeline-hero-fallback">
                      {buildHeroCards(timeline, analysis).map((card) => (
                        <FallbackText key={card.id}>{card.label}: {card.title} (Day {card.day})</FallbackText>
                      ))}
                    </div>
                  }
                />
              </SceneSuspense>

              <LiveTimeline
  timeline={timeline}
  analysis={analysis}
  day={day}
  maxDay={maxDay}
 sourceLabel={isDemo ? 'Demo data' : 'Live data'}
  onSelectDay={(next) => {
    setIsPlaying(false);
    setDay(next);
  }}
/>

              <div className="timeline-toolbar">
                <span>
                  DAY <strong>{day}</strong>
                  <span className="muted"> / {maxDay}</span>
                </span>

                <div className="timeline-controls">
                  <button
                    className="button button-secondary"
                    onClick={restartReplay}
                    type="button"
                  >
                    Reset
                  </button>

                  <button
                    className="button button-primary"
                    onClick={toggleReplay}
                    type="button"
                  >
                    {isPlaying ? 'Pause' : 'Play'}
                  </button>

                  <select
                    aria-label="Playback speed"
                    value={playSpeed}
                    onChange={(event) =>
                      setPlaySpeed(Number(event.target.value))
                    }
                  >
                    <option value={1}>1×</option>
                    <option value={2}>2×</option>
                    <option value={4}>4×</option>
                  </select>
                </div>

                <span
                  className={
                    day >= (timeline.fellBehindOnDay ?? 999)
                      ? 'text-danger'
                      : 'text-good'
                  }
                >
                  {day >= (timeline.fellBehindOnDay ?? 999)
                    ? 'Release falling behind'
                    : 'On planned track'}
                </span>
              </div>

              <input
                className="timeline-slider"
                type="range"
                min={0}
                max={maxDay}
                step={1}
                value={day}
                onChange={(event) => {
                  setIsPlaying(false);
                  setDay(Number(event.target.value));
                }}
                aria-label="Replay release day"
                aria-valuetext={`Day ${day} of ${maxDay}`}
              />

              <div className="slider-labels">
                <span>{formatShortDate(release.startDate)} · Start</span>
                <span>{formatShortDate(release.plannedEndDate)} · Planned</span>
                <span>{formatShortDate(release.actualEndDate)} · Shipped</span>
              </div>

              <div className="event-replay">
                <div className="event-replay-heading">
                  <div>
                    <h3>Event replay</h3>
                    <p>Release events recorded up to the selected day.</p>
                  </div>

                  <span className="pill pill-purple">
                    {visibleEvents.length} / {timeline.events.length} events
                  </span>
                </div>

                <div className="event-replay-list">
                  {visibleEvents
                    .slice()
                    .reverse()
                    .map((event) => (
                      <article className="replay-event" key={event.id}>
                        <span className="replay-event-marker" />

                        <div className="replay-event-content">
                          <div className="replay-event-meta">
                            <strong>
                              {event.issueKey ??
                                event.pageTitle ??
                                'Release event'}
                            </strong>
                            <span>Day {event.day}</span>
                          </div>

                          <p>
                            {humanize(event.type)}
                            {event.from && event.to
                              ? `: ${event.from} → ${event.to}`
                              : event.to
                                ? `: ${event.to}`
                                : ''}
                          </p>

                          {event.text && <small>{event.text}</small>}

                          <span className="replay-event-author">
                            {event.author?.displayName ?? 'Unknown'}
                          </span>
                        </div>
                      </article>
                    ))}

                  {visibleEvents.length === 0 && (
                    <div className="replay-empty">
                      No events yet. Press Play or move the slider.
                    </div>
                  )}
                </div>
              </div>

              <div className="board-header">
                <h3>Board replay</h3>
                <span>
                  {board.length} issues · state at day {day}
                </span>
              </div>

              <SceneSuspense>
                <BoardScene3D
                  columns={grouped.map((column) => ({
                    name: column.status,
                    count: column.issues.length,
                  }))}
                  day={day}
                  fallback={<FallbackText>Board columns are listed below.</FallbackText>}
                />
              </SceneSuspense>

              <div className="board-grid">
                {grouped.map((column) => (
                  <div className="board-column" key={column.status}>
                    <div className="column-heading">
                      <span>{column.status}</span>
                      <b>{column.issues.length}</b>
                    </div>

                    {column.issues.slice(0, 7).map((issue) => (
                      <div className="issue-card" key={issue.issueKey}>
                        <span>{issue.issueKey}</span>
                        <p>{issue.summary}</p>
                        <small>
                          {issue.assignee?.displayName ?? 'Unassigned'}
                        </small>
                      </div>
                    ))}

                    {column.issues.length > 7 && (
                      <div className="more-issues">
                        + {column.issues.length - 7} more issues
                      </div>
                    )}

                    {column.issues.length === 0 && (
                      <div className="replay-empty">
                        No issues in this status.
                      </div>
                    )}
                  </div>
                ))}
              </div>

              <div className="timeline-note">
                <span className="note-marker" />
                Day {timeline.fellBehindOnDay ?? '—'} — release first
                projected to miss its planned date.
              </div>
            </section>
          )}

          {page === 'Find the Butterfly' && (
            <Findings
              analysis={analysis}
              findings={analysis.findings}
              selected={selectedFinding}
              onSelect={setSelectedFinding}
              onSource={openSource}
            />
          )}

          {page === 'What If' && (
            <WhatIf
              releaseLabel={releaseLabel}
              daysLate={analysis.release.daysLate}
              findings={analysis.findings}
              selected={finding}
              finding={finding}
              result={whatIfResult}
              loading={whatIfLoading}
              error={whatIfError}
              onSelect={setSelectedFinding}
              onRun={runWhatIf}
              onSource={openSource}
            />
          )}

          {page === 'Rovo Agent' && (
            <section className="rovo-page">
              <div className="rovo-layout">
                <div className="panel rovo-chat">
                  <div className="rovo-hero">
                    <div className="rovo-orb-scene">
                      <SceneSuspense>
                        <RovoOrb3D
                          busy={busy}
                          sourceCount={rovoSources.length}
                          fallback={<div className="rovo-orb">b</div>}
                        />
                      </SceneSuspense>
                    </div>

                    <div>
                      <span className="eyebrow">BUTTERFLY INTELLIGENCE</span>
                      <h2>Ask Rovo about your release</h2>
                      <p>
                        Get answers grounded in Jira and Confluence evidence.
                      </p>
                    </div>
                  </div>

                  <div className="rovo-divider" />

                  <div className="suggestions">
                    <span className="suggestion-label">TRY ASKING</span>

                    {[
                      'Why did v2.3 slip?',
                      'What was the biggest blocker?',
                      'What should we improve next time?',
                    ].map((item) => (
                      <button
                        key={item}
                        className={`button button-primary ask-rovo-btn ${busy ? 'is-busy' : ''}`}
                        onClick={() => {
                          setQuestion(item);
                          setRovoError('');
                        }}
                        type="button"
                      >
                        {item}
                      </button>
                    ))}
                  </div>

                  <div className="answer-area" aria-live="polite">
                    {busy ? (
                      <div className="empty-answer is-loading" role="status">
                        <span className="loading-dot" aria-hidden="true" />
                        <strong>Rovo is reading this release…</strong>
                        <p>Answers come from the release history and its findings.</p>
                      </div>
                    ) : rovoError ? (
                      <div className="empty-answer">
                        <div className="empty-answer-icon" />
                        <strong>Rovo connection unavailable</strong>
                        <p>{rovoError}</p>
                      </div>
                    ) : answer ? (
                      <>
                        <div className="answer-label">ROVO RESPONSE</div>

                        <p>{answer}</p>

                        <span className="pill pill-purple">
                          Resolver response
                        </span>

                        {rovoSources.length > 0 ? (
                          rovoSources.map((link) => (
                            <button
                              className="source-link"
                              key={link.url}
                              onClick={() => openSource(link.url)}
                              type="button"
                            >
                              <div>
                                <strong>{link.label}</strong>
                                <small>{link.url}</small>
                              </div>
                            </button>
                          ))
                        ) : (
                          <div className="replay-empty">
                            Rovo returned no source links for this answer.
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="empty-answer">
                        <div className="empty-answer-icon" />
                        <strong>Your release assistant is ready.</strong>
                        <p>
                          Ask about blockers delays and dependencies in your
                          release history.
                        </p>
                      </div>
                    )}
                  </div>

                  <div className="ask-box">
                    <input
                      value={question}
                      onChange={(event) => {
                        setQuestion(event.target.value);
                        setRovoError('');
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' && !event.shiftKey) {
                          event.preventDefault();
                          void askRovo();
                        }
                      }}
                      placeholder="Ask about delays, blockers, dependencies..."
                      aria-label="Ask Rovo a question"
                    />

                    <button
                      className="button button-primary"
                      onClick={() => void askRovo()}
                      disabled={busy || !question.trim()}
                      type="button"
                    >
                      {busy ? 'Thinking…' : 'Ask Rovo'}
                    </button>
                  </div>

                  <div className="rovo-security-note">
                    Answers are displayed only when returned by the connected
                    Rovo resolver.
                  </div>
                </div>

                <div className="panel evidence-panel">
                  <div className="evidence-heading">
                    <div>
                      <span className="eyebrow">KNOWLEDGE CONTEXT</span>
                      <h3>Available evidence</h3>
                    </div>

                    <span className="evidence-count">
                      {String(analysis.findings.length).padStart(2, '0')}
                    </span>
                  </div>

                  <p className="muted">
                    Analysis sources available in this workspace
                  </p>

                  <div className="evidence-list">
                    {analysis.findings.slice(0, 3).map((item) => (
                      <div className="evidence-row" key={item.waitId}>
                        <div className="evidence-icon" />
                        <div className="evidence-content">
                          <strong>{item.headline}</strong>
                          <div className="evidence-meta">
                            <span>
                              {item.sourceLinks?.length ?? 0} source links
                            </span>
                            <span className="evidence-separator">·</span>
                            <span
                              className={
                                item.confidence === 'confirmed'
                                  ? 'confidence-confirmed'
                                  : 'confidence-likely'
                              }
                            >
                              {item.confidence}
                            </span>
                          </div>
                        </div>
                      </div>
                    ))}

                    {analysis.findings.length === 0 && (
                      <div className="replay-empty">
                        No analysis evidence is available.
                      </div>
                    )}
                  </div>

                  <button
                    className="text-button evidence-action"
                    onClick={() => setPage('Find the Butterfly')}
                    type="button"
                  >
                    Explore all findings
                  </button>

                  <div className="evidence-footer">
                    <span>
                      <i /> ANALYSIS AVAILABLE
                    </span>
                    <span>{releaseLabel}</span>
                  </div>
                </div>
              </div>
            </section>
          )}

          {page === 'Retro' && (
            <section className="retro-layout">
              <div className="panel retro-preview">
                <div className="section-title">
                  <div>
                    <h2>Release retrospective</h2>
                    <p>
                      Draft generated from the analyzed release. Review before
                      publishing.
                    </p>
                  </div>

                  <span className="pill pill-warning">Draft</span>
                </div>

                <div className="retro-document">
                  <div className="eyebrow">
                    {release.projectKey} · RELEASE {release.name}
                  </div>

                  <h2>Release retrospective</h2>

                  <h3>What happened</h3>
                  <p>
                    The release shipped <strong>{release.daysLate} days</strong>{' '}
                    after its planned date.
                  </p>

                  <h3>Biggest contributing wait</h3>
                  <p>{topFinding?.headline ?? 'No finding available.'}</p>

                  <h3>Evidence</h3>

                  {(topFinding?.sourceLinks ?? []).map((link) => (
                    <button
                      className="source-link"
                      key={link.url}
                      onClick={() => openSource(link.url)}
                      type="button"
                    >
                      <div>
                        <strong>{link.label}</strong>
                        <small>{link.url}</small>
                      </div>
                    </button>
                  ))}

                  <h3>Improvement</h3>
                  <p>
                    Assign a backup reviewer and ensure spec questions are
                    answered in the source of truth.
                  </p>
                </div>

                <div className="retro-actions">
                  <button
                    className="button button-secondary"
                    onClick={() => void copyRetro()}
                    type="button"
                  >
                    {retroCopied ? 'Copied draft' : 'Copy markdown'}
                  </button>

                  <button
                    className="button button-primary"
                    onClick={() => void requestApproval()}
                    disabled={approvalLoading}
                    type="button"
                  >
                    {approvalLoading
                      ? 'Submitting...'
                      : 'Request Confluence approval'}
                  </button>
                </div>

                {approvalMessage && (
                  <div className="inline-success" role="status">
                    {approvalMessage}
                  </div>
                )}

                {approvalError && (
                  <div className="inline-error" role="alert">
                    <p>{approvalError}</p>
                  </div>
                )}
              </div>

              <aside className="panel retro-aside">
                <h3>Before publishing</h3>
                <p>
                  Butterfly never publishes a retrospective without human
                  approval.
                </p>

                <div className="check-row">
                  <span>Evidence-linked finding</span>
                </div>

                <div className="check-row">
                  <span>Release impact included</span>
                </div>

                <div className="check-row">
                  <span>Human review and approval</span>
                </div>

                <div className="approval-status">
                  <span className="eyebrow">APPROVAL STATUS</span>
                  <strong>
                    {approvalLoading
                      ? 'Submitting'
                      : approvalMessage
                        ? 'Request submitted'
                        : 'Awaiting submission'}
                  </strong>
                </div>
              </aside>
            </section>
          )}

          {page === 'Settings & Help' && (
            <section className="settings-page">
              <div className="settings-hero panel">
                <div className="settings-hero-scene">
                  <SceneSuspense>
                    <SettingsScene3D fallback={null} />
                  </SceneSuspense>
                </div>
                <div className="settings-hero-content">
                  <span className="eyebrow">WORKSPACE CONFIGURATION</span>

                  <h2>
                    Make Butterfly <span>yours.</span>
                  </h2>

                  <p>
                    Fine-tune your release intelligence experience and manage
                    your connected workspace.
                  </p>
                </div>

                <div className="settings-hero-tag">
                  <span /> WORKSPACE ACTIVE
                </div>
              </div>

              <div className="settings-section-heading">
                <div>
                  <span className="eyebrow">PREFERENCES</span>
                  <h2>Workspace preferences</h2>
                  <p>Control how Butterfly presents release intelligence.</p>
                </div>

                <span className="pill pill-purple">PERSONAL SETTINGS</span>
              </div>

              <div className="settings-grid">
                <div className="panel settings-card">
                  <div className="settings-card-heading">
                    <div>
                      <h3>Intelligence experience</h3>
                      <p>Customize your monitoring experience.</p>
                    </div>
                  </div>

                  <Toggle
                    label="Watch mode alerts"
                    detail="Show warnings when a wait pattern repeats."
                    value={watchEnabled}
                    onChange={setWatchEnabled}
                  />

                  <div className="settings-divider" />

                  <Toggle
                    label="Compact dashboard"
                    detail="Reduce spacing across dashboard cards."
                    value={compact}
                    onChange={setCompact}
                  />
                </div>

                <div className="panel settings-card">
                  <div className="settings-card-heading">
                    <div>
                      <h3>Connected workspace</h3>
                      <p>Your active release intelligence environment.</p>
                    </div>
                    <span className="connection-badge">
                      <i /> CONNECTED
                    </span>
                  </div>

                  <div className="settings-info-list">
                    <div className="settings-info-row">
                      <span>Workspace</span>
                      <strong>{release.projectKey}</strong>
                    </div>
                    <div className="settings-info-row">
                      <span>Release in focus</span>
                      <strong>{release.name}</strong>
                    </div>
                    <div className="settings-info-row">
                      <span>Data source</span>
                      <strong>
                        <i className="status-dot" /> Jira + Confluence
                      </strong>
                    </div>
                    <div className="settings-info-row">
                      <span>Analysis version</span>
                      <strong>v{analysis.algorithmVersion}</strong>
                    </div>
                  </div>
                </div>

                <div className="panel settings-card settings-help-card">
                  <div className="settings-card-heading">
                    <div>
                      <h3>Need a hand?</h3>
                      <p>Discover what Butterfly can do for your team.</p>
                    </div>
                  </div>

                  <p className="settings-help-description">
                    Butterfly traces release delays through Jira issue history,
                    dependencies and Confluence discussions. Explore your
                    evidence and discover opportunities to ship earlier.
                  </p>

                  <button
                    className="settings-action"
                    onClick={() => setPage('Rewind')}
                    type="button"
                  >
                    <span>Explore the release replay</span>
                  </button>

                  <button
                    className="settings-action"
                    onClick={() => setPage('Find the Butterfly')}
                    type="button"
                  >
                    <span>Understand your findings</span>
                  </button>
                </div>
              </div>
            </section>
          )}

          <footer className="footer">
            <span>
              Butterfly <b>·</b> Find the Butterfly. Ship Earlier.
            </span>
            <span>{releaseLabel}</span>
          </footer>
        </div>
      </main>
    </div>
  );
}

function pageDescription(page: Page) {
  const descriptions: Record<Page, string> = {
    Dashboard:
      'Uncover what slowed your release down and what to change next time.',
    Rewind:
      'Step through the release history and see exactly when work stopped moving.',
    'Find the Butterfly':
      'Ranked causes, waiting dependencies and the evidence behind every insight.',
    'What If':
      'Explore how much earlier the release could have shipped if a wait was removed.',
    'Rovo Agent':
      'Ask questions about your release and get evidence-backed answers.',
    Retro:
      'Turn the findings into a retrospective your team can review and approve.',
    'Settings & Help':
      'Manage your workspace experience and connected release context.',
  };

  return descriptions[page];
}

// Dashboard page: intelligence hero, root cause, waiting map,
// rewind preview, what-if preview and live watch panel.
function Dashboard({
  fieldActive,
  daysPotential,
  analysis,
  release,
  finding,
  timeline,
  warnings,
  watchEnabled,
  watchLoading,
  watchError,
  loadingAnalysis,
  analysisError,
  releaseName,
  onRefreshAnalysis,
  onRefreshWarnings,
  onNavigate,
  onFindingSelect,
  onDismissWarning,
}: {
  daysPotential?: number;
  analysis: AnalysisResult;
  release: AnalysisResult['release'];
  finding?: Finding;
  timeline: Timeline;
  warnings: WarningRecord[];
  watchEnabled: boolean;
  watchLoading: boolean;
  watchError: string;
  loadingAnalysis: boolean;
  analysisError: string;
  releaseName: string;
  onRefreshAnalysis: () => void;
  onRefreshWarnings: () => void;
  onNavigate: (page: Page) => void;
  onFindingSelect: (id: string) => void;
  onDismissWarning: (warning: WarningRecord) => void;
  fieldActive: boolean;
}) {
  const findings = analysis.findings ?? [];
  const events = timeline.events ?? [];

  const maxDay = Math.max(
    1,
    ...events.map((event) => (Number.isFinite(event.day) ? event.day : 0)),
  );

    const fellT = timeline.fellBehindOnDay
    ? Math.min(1, timeline.fellBehindOnDay / maxDay)
    : 0.6;
  const miniMarkers = [
    { t: 0, color: '#ffd166' },
    { t: fellT, color: '#ff5fa2' },
    { t: 1, color: '#5ec8ff' },
  ];

  return (
    <>
      {fieldActive && (
        <DashboardField
          focusId={finding ? `wait:${finding.waitId}` : null}
          links={finding ? networkKeysFor(analysis, finding.waitId) : []}
        />
      )}
      <IntelligenceHero
        releaseName={releaseName}
        onExplore={() => onNavigate('Find the Butterfly')}
      />

      {!loadingAnalysis && analysisError && (
        <div className="inline-error" role="alert">
          <p>{analysisError}</p>
          <button
            className="text-button"
            type="button"
            onClick={onRefreshAnalysis}
          >
            Retry analysis
          </button>
        </div>
      )}

      {!loadingAnalysis && !analysisError && findings.length === 0 && (
        <div className="replay-empty" role="status">
          No ranked findings are available for this release.
        </div>
      )}

      <div className="dashboard-grid">
        <div className="panel butterfly-panel" data-track="finding">
          <div className="section-title">
            <div>
              <span className="eyebrow">THE BIGGEST CONTRIBUTOR</span>
              <h2>We found your butterfly.</h2>
            </div>
            <span className="pill pill-purple">#1 ROOT CAUSE</span>
          </div>

          {finding ? (
            <div className="finding-highlight">
              <div className="butterfly-symbol" />
              <div>
                <h3>{finding.headline}</h3>
                <p>{finding.explanation}</p>
                <div className="finding-meta">
                  <span
                    className={
                      finding.confidence === 'confirmed'
                        ? 'confidence-confirmed'
                        : 'confidence-likely'
                    }
                  >
                    {finding.confidence}
                  </span>
                  <span>·</span>
                  <span>
                    {plural(finding.heldIssueKeys?.length ?? 0, 'ticket')} held
                  </span>
                  <span>·</span>
                  <span>{fmtDays(daysPotential)} days potential</span>
                </div>
              </div>
            </div>
          ) : (
            <div className="replay-empty">No root cause is available yet.</div>
          )}

          {analysis.findings.length > 0 && (
            <SceneSuspense>
              <DashboardScene3D
                findings={analysis.findings}
                selectedId={finding?.waitId}
                onSelect={onFindingSelect}
                fallback={<FallbackText>Ranked findings are listed in Find the Butterfly.</FallbackText>}
              />
            </SceneSuspense>
          )}

          <div className="panel-footer">
            <button
              className="text-button"
              onClick={() => onNavigate('Find the Butterfly')}
              type="button"
            >
              Explore root cause & evidence
            </button>
            <button
              className="text-button"
              onClick={() => onNavigate('What If')}
              type="button"
            >
              Run what-if
            </button>
          </div>
        </div>

        <WaitingMapView
          analysis={analysis}
          onFindingSelect={onFindingSelect}
        />

        <div
          className="panel rewind-preview"
          data-track="card:rewind"
          onPointerEnter={() => setDashboardHover('card:rewind')}
          onPointerLeave={() => setDashboardHover(null)}
        >
          <div className="section-title">
            <div>
              <span className="eyebrow">RELEASE HISTORY</span>
              <h2>Rewind the release</h2>
              <p>
                {events.length} events across {maxDay} days of delivery.
              </p>
            </div>
            <button
  className="subtle-icon"
  onClick={() => onNavigate('Rewind')}
  type="button"
  aria-label="Open release rewind"
>
  ↗
</button>
          </div>

                    <div className="mini-timeline">
            <SceneSuspense>
              <MiniTimeline3D markers={miniMarkers} />
            </SceneSuspense>

            <div className="mini-dates">
              <span>{formatShortDate(release.startDate)}</span>
              <span>{formatShortDate(release.plannedEndDate)}</span>
              <span>{formatShortDate(release.actualEndDate)}</span>
            </div>
          </div>
          <button
            className="text-button"
            onClick={() => onNavigate('Rewind')}
            type="button"
          >
            Open interactive rewind
          </button>
        </div>

               <WhatIfPreview
          daysPotential={daysPotential}
          startDate={release.startDate}
          shippedDate={release.actualEndDate}
          onNavigate={onNavigate}
        />

        <div
          className="panel watch-preview"
          data-track="card:watch"
          onPointerEnter={() => setDashboardHover('card:watch')}
          onPointerLeave={() => setDashboardHover(null)}
        >
          <div className="section-title">
            <div>
              <span className="eyebrow">NEVER AGAIN</span>
              <h2>Live Watch</h2>
            </div>
            <span className="live-indicator">
              <i />
              {!watchEnabled
                ? 'DISABLED'
                : watchLoading
                  ? 'LOADING'
                  : watchError
                    ? 'ERROR'
                    : 'WATCHING'}
            </span>
          </div>

          {watchEnabled && warnings.length > 0 && (
            <SceneSuspense>
              <WatchScene3D
                warnings={warnings.map((item) => ({
                  id: item.id,
                  issueKey: item.issueKey,
                  daysWaiting: item.daysWaiting,
                }))}
                fallback={<FallbackText>Open warnings are listed below.</FallbackText>}
              />
            </SceneSuspense>
          )}

          <div className="watch-alert">
            <span className="alert-icon" />
            <div>
              <strong>
                {plural(watchEnabled ? warnings.length : 0, 'active warning')}
              </strong>
              <p>
                Monitor unanswered questions and review waits before they
                become release blockers.
              </p>
            </div>
          </div>

          <div className="watch-warning-list">
            {!watchEnabled && (
              <div className="replay-empty">
                Live Watch is currently disabled.
              </div>
            )}

            {watchEnabled && watchLoading && (
              <div className="replay-empty" role="status">
                Loading live warnings...
              </div>
            )}

            {watchEnabled && !watchLoading && watchError && (
              <div className="inline-error" role="alert">
                <p>{watchError}</p>
                <button
                  className="text-button"
                  type="button"
                  onClick={onRefreshWarnings}
                >
                  Retry loading warnings
                </button>
              </div>
            )}

            {watchEnabled &&
              !watchLoading &&
              !watchError &&
              warnings.length === 0 && (
                <div className="replay-empty">No active warnings found.</div>
              )}

            {watchEnabled &&
              !watchLoading &&
              !watchError &&
              warnings.slice(0, 3).map((warning, index) => (
                <div
                  className="watch-warning-item"
                  key={warning.id ?? String(index)}
                >
                  <div>
                    <strong>
                      {warning.title ?? warning.issueKey ?? 'Watch warning'}
                    </strong>
                    <p>
                      {warning.message ?? 'Potential release risk detected.'}
                    </p>
                  </div>
                  <button
                    className="text-button"
                    type="button"
                    onClick={() => onDismissWarning(warning)}
                  >
                    Dismiss
                  </button>
                </div>
              ))}
          </div>

          <button
            className="text-button"
            onClick={() => onNavigate('Settings & Help')}
            type="button"
          >
            Configure watch mode
          </button>
        </div>
      </div>
    </>
  );
}

function WaitingMapView({
  analysis,
  onFindingSelect,
}: {
  analysis: AnalysisResult;
  onFindingSelect: (waitId: string) => void;
}) {
  const waits = (analysis.waitingMap?.waits ?? []) as WaitView[];
  const edges = analysis.waitingMap?.edges ?? [];
  const criticalPath = analysis.waitingMap?.criticalPath ?? [];

  const criticalWaitIds = useMemo(
    () =>
      new Set(
        criticalPath
          .filter((node) => node.type === 'wait')
          .map((node) => node.id),
      ),
    [criticalPath],
  );

  const criticalIssueKeys = useMemo(
    () =>
      new Set(
        criticalPath
          .filter((node) => node.type === 'issue')
          .map((node) => node.key),
      ),
    [criticalPath],
  );

  return (
       <section className="panel waiting-map-panel" data-track="map">
      <div className="section-title">
        <div>
          <span className="eyebrow">DEPENDENCY INTELLIGENCE</span>
          <h2>Waiting Map</h2>
          <p>Upstream waits and the downstream issues they held.</p>
        </div>
        <span className="pill pill-purple">
          {plural(criticalWaitIds.size, 'critical wait')}
        </span>
      </div>

      <div className="waiting-map-legend">
        <span>
          <i className="legend-critical" /> Critical path
        </span>
        <span>
          <i className="legend-normal" /> Other waits
        </span>
        <span>
          <i className="legend-ticket" /> Downstream issue
        </span>
      </div>

      <div className="waiting-map-list">
        {waits.map((wait) => {
          const critical = criticalWaitIds.has(wait.id);
          const waitDays = wait.daysWaited ?? 0;

          const relatedFinding = analysis.findings.find(
            (item) => item.waitId === wait.id,
          );

          const downstream = edges
            .filter(
              (edge) =>
                edge.from.type === 'wait' &&
                edge.from.id === wait.id &&
                edge.to.type === 'issue',
            )
            .map((edge) => edge.to.key)
            .filter(Boolean);

          return (
            <button
              type="button"
              key={wait.id}
              data-track={`wait:${wait.id}`}
              className={`waiting-map-row ${critical ? 'critical' : ''}`}
              onClick={() => {
                if (relatedFinding) onFindingSelect(wait.id);
              }}
              disabled={!relatedFinding}
            >
              <span className="waiting-map-status">
                {critical ? 'CRITICAL PATH' : 'WAIT'}
              </span>

              <strong>{waitLabel(analysis, wait.id)}</strong>

              <span className="waiting-map-meta">
                {waitDays.toFixed(1)} days · {plural(downstream.length, 'downstream issue')}
              </span>

              <span className="ticket-chips">
                {downstream.map((key, index) => (
                  <span
                    key={`${key}-${index}`}
                    data-track={`issue:${key}`}
                    className={
                      criticalIssueKeys.has(key) ? 'critical-ticket' : ''
                    }
                  >
                    {key}
                  </span>
                ))}
              </span>

              {downstream.length === 0 && (
                <small>No downstream issue edge recorded.</small>
              )}
            </button>
          );
        })}

        {waits.length === 0 && (
          <div className="replay-empty">
            No waiting dependencies are available.
          </div>
        )}
      </div>

      <div className="critical-path-summary">
        <span className="eyebrow">CRITICAL PATH</span>
        <strong>{plural(criticalPath.length, 'connected path node')}</strong>

        <div className="critical-path-chain">
          {criticalPath.map((node, index) => (
            <div
              className={`critical-path-node ${
                node.type === 'wait' ? 'critical-wait-node' : ''
              }`}
              key={`critical-node-${index}`}
            >
              <strong>
                {node.type === 'wait'
                  ? waitLabel(analysis, node.id)
                  : node.type === 'issue'
                    ? node.key
                    : 'Critical path node'}
              </strong>
            </div>
          ))}

          {criticalPath.length === 0 && (
            <p>No critical path is defined in the analysis.</p>
          )}
        </div>
      </div>
    </section>
  );
}

function IntelligenceHero({
  releaseName,
  onExplore,
}: {
  releaseName: string;
  onExplore: () => void;
}) {
  return (
    <section className="intel-hero">
      <div className="intel-copy">
        <div className="intel-eyebrow">
          <span className="intel-separator"></span>
        </div>

        <h2 className="intel-headline">
          Every delay has
          <br />
          a <span>hidden cause.</span>
        </h2>

        <p className="intel-description">
          Discover the smallest blockers creating the biggest release impact.
        </p>

        <div className="intel-release">
          TRACKING RELEASE <strong>{releaseName}</strong>
        </div>

        <button className="intel-cta" onClick={onExplore} type="button">
          <span>Explore intelligence</span>
        </button>
      </div>

            <div className="intel-visual" data-track="hero" aria-hidden="true">
        <div className="real-butterfly" />
        <HeroButterfly />
      </div>
      <div className="intel-footer">
        <span>
          <i /> FIND THE ROOT CAUSE
        </span>
        <span className="intel-footer-divider">/</span>
        <span>SHIP EARLIER</span>
      </div>
    </section>
  );
}

function Findings({
  analysis,
  findings,
  selected,
  onSelect,
  onSource,
}: {
  analysis: AnalysisResult;
  findings: Finding[];
  selected: string;
  onSelect: (id: string) => void;
  onSource: (url: string) => void;
}) {
  const active =
    findings.find((item) => item.waitId === selected) ?? findings[0];

  return (
    <>
      <SceneSuspense>
        <FindingsScene3D
          findings={findings}
          selectedId={active?.waitId ?? ''}
          onSelect={onSelect}
          fallback={null}
        />
      </SceneSuspense>

    <div className="findings-layout">
      <div className="panel findings-list">
        <div className="section-title">
          <div>
            <h2>Ranked contributors</h2>
            <p>Ranked by impact on the release end date.</p>
          </div>
          <span className="pill pill-neutral">
            {plural(findings.length, 'finding')}
          </span>
        </div>

        {findings.length === 0 && (
          <div className="replay-empty" role="status">
            No ranked findings are available for this release.
          </div>
        )}

        {findings.map((item) => (
          <button
            key={item.waitId}
            className={`finding-row ${
              selected === item.waitId ? 'selected' : ''
            } ${item.redHerring ? 'red-herring' : ''}`}
            onClick={() => onSelect(item.waitId)}
            type="button"
          >
            <div className="rank-number">
              {String(item.rank).padStart(2, '0')}
            </div>

            <div className="finding-row-content">
              <strong>{item.headline}</strong>
              <span>
                {humanize(item.kind)} · Day {Math.floor(item.day)}
              </span>

              <div className="finding-row-bottom">
                <span
                  className={
                    item.confidence === 'confirmed'
                      ? 'confidence-confirmed'
                      : 'confidence-likely'
                  }
                >
                  {item.confidence}
                </span>

                {item.redHerring && (
                  <span className="pill pill-neutral">Red herring</span>
                )}
              </div>
            </div>

            <div className="impact-value">
              {fmtDays(item.daysSavedIfFixed)}d
              <small>potential</small>
            </div>
          </button>
        ))}
      </div>

      {active && (
        <div className="panel finding-detail">
          <span className="eyebrow">
            FINDING #{active.rank} · DAY {Math.floor(active.day)}
          </span>

          <h2>{active.headline}</h2>
          <p>{active.explanation}</p>

          <div className="detail-stats">
            <div>
              <strong>{fmtDays(active.daysAdded)}d</strong>
              <small>Days added</small>
            </div>
            <div>
              <strong>{fmtDays(active.daysSavedIfFixed)}d</strong>
              <small>Potential savings</small>
            </div>
            <div>
              <strong>{active.heldIssueKeys?.length ?? 0}</strong>
              <small>Held tickets</small>
            </div>
          </div>

          <h3>Held issues</h3>

          <div className="ticket-chips">
            {(active.heldIssueKeys ?? []).map((key) => (
              <span key={key}>{key}</span>
            ))}

            {(active.heldIssueKeys ?? []).length === 0 && (
              <span>No held issues listed</span>
            )}
          </div>

          {(active.chainWaitIds ?? []).length > 0 && (
            <>
              <h3>Waiting chain</h3>

              <div className="critical-path-chain">
                <span className="critical-path-node critical-wait-node">
                  <strong>Day {Math.floor(active.day)} wait</strong>
                </span>

                {(active.chainWaitIds ?? []).map((id) => (
                  <span className="critical-path-node" key={id}>
                    <strong>{waitLabel(analysis, id)}</strong>
                  </span>
                ))}
              </div>
            </>
          )}

          <h3>Evidence & source links</h3>

          {(active.sourceLinks ?? []).map((link) => (
            <button
              className="source-link"
              key={link.url}
              onClick={() => onSource(link.url)}
              type="button"
            >
              <div>
                <strong>{link.label}</strong>
                <small>{humanize(link.kind)}</small>
              </div>
              <b>Open</b>
            </button>
          ))}

          {(active.sourceLinks ?? []).length === 0 && (
            <div className="replay-empty">
              No source links are attached to this finding.
            </div>
          )}

          <div className="confidence-note">
            <span
              className={
                active.confidence === 'confirmed'
                  ? 'confidence-confirmed'
                  : 'confidence-likely'
              }
            >
              {active.confidence}
            </span>
            <p>
              {active.confidence === 'confirmed'
                ? 'This wait is supported by observed delivery data and is on the critical path.'
                : 'This finding includes an AI-detected signal. Review the linked source before treating it as confirmed.'}
            </p>
          </div>
        </div>
      )}

      {!active && (
        <div className="panel finding-detail">
          <div className="replay-empty">
            Select a finding to see its details.
          </div>
        </div>
      )}
    </div>
    </>
  );
}

function WhatIf({
  releaseLabel,
  daysLate,
  findings,
  selected,
  finding,
  result,
  loading,
  error,
  onSource,
  onSelect,
  onRun,
}: {
  releaseLabel: string;
  daysLate: number;
  findings: Finding[];
  selected?: Finding;
  finding?: Finding;
  result: WhatIfResult | null;
  loading: boolean;
  error: string;
  onSelect: (id: string) => void;
  onRun: () => void;
  onSource: (url: string) => void;
}) {
  const eligible = findings.filter((item) => !item.redHerring);

  const active =
    selected && eligible.some((item) => item.waitId === selected.waitId)
      ? selected
      : eligible[0];

  return (
    <div className="whatif-page">
      <SceneSuspense>
        <WhatIfScene3D
          daysLate={daysLate}
          daysSaved={result?.daysSaved ?? null}
          fallback={<FallbackText>Days late are shown in the scenario panel.</FallbackText>}
        />
      </SceneSuspense>

      <div className="whatif-layout">
        <section className="panel scenario-panel">
          <div className="scenario-topline">
            <span className="eyebrow">COUNTERFACTUAL SCENARIO</span>
            <span className="pill pill-purple">LIVE RESOLVER</span>
          </div>

          <div className="scenario-heading">
            <div>
              <h2>
                Remove a wait.
                <br />
                <span>See the difference.</span>
              </h2>
              <p>
                Calculate how removing a specific blocker could change the
                delivery timeline.
              </p>
            </div>
          </div>

          <div className="scenario-selector">
            <label className="field-label" htmlFor="wait-select">
              WAIT TO REMOVE
            </label>

            <select
              id="wait-select"
              value={active?.waitId ?? ''}
              onChange={(event) => onSelect(event.target.value)}
              disabled={!eligible.length || loading}
            >
              {eligible.map((item) => (
                <option value={item.waitId} key={item.waitId}>
                  {item.headline}
                </option>
              ))}
            </select>

            <span className="selector-hint">
              Select a detected wait from the release analysis.
            </span>
          </div>

          {!active && (
            <div className="replay-empty">
              No eligible waits are available for What-if analysis.
            </div>
          )}

          <button
            className="button button-primary"
            onClick={onRun}
            disabled={!active || loading}
            type="button"
          >
            {loading ? 'Calculating...' : 'Calculate live scenario'}
          </button>

          {error && (
            <div className="inline-error" role="alert">
              <p>{error}</p>
              <button
                className="text-button"
                type="button"
                onClick={onRun}
                disabled={!active || loading}
              >
                Retry calculation
              </button>
            </div>
          )}

          {result && !loading && !error && (
            <p className="whatif-sentence">
              Answered on day {Math.floor(finding?.day ?? 0)}, you could ship{' '}
              <strong>{fmtDays(result.daysSaved)} days</strong> earlier.
            </p>
          )}

          {result && !loading && !error && (
            <div className="scenario-result">
              <div className="saved-result">
                <span className="result-label">ESTIMATED TIME SAVED</span>
                <div className="saved-number">
                  {fmtDays(result.daysSaved)}
                  <small>days</small>
                </div>
                <span className="result-caption">
                  Resolver-calculated recovery
                </span>
              </div>

              <div className="scenario-arrow" />

              <div className="held-result">
                <span className="result-label">AFFECTED TICKETS</span>
                <div className="held-number">
                  {result.affectedIssues?.length ?? 0}
                </div>
                <span className="result-caption">Downstream issues</span>
              </div>
            </div>
          )}

          {!result && !loading && !error && (
            <div className="scenario-footnote">
              Select a wait and calculate to retrieve a live result.
            </div>
          )}

          {result?.explanation && (
            <div className="scenario-footnote">{result.explanation}</div>
          )}

          {(result?.sourceLinks ?? []).map((source) => (
            <button
              className="source-link"
              type="button"
              key={source.url}
              onClick={() => onSource(source.url)}
            >
              {source.label}
            </button>
          ))}
        </section>

        <section className="panel scenario-explain">
          <div className="explain-heading">
            <div>
              <span className="eyebrow">SCENARIO BREAKDOWN</span>
              <h3>How to read this scenario</h3>
            </div>
          </div>

          <div className="scenario-steps">
            <div className="scenario-step">
              <div className="step-number">01</div>
              <div className="step-content">
                <strong>Original wait</strong>
                <p>{active?.headline ?? 'No detected wait available'}</p>
                <span className="step-tag">DETECTED BLOCKER</span>
              </div>
            </div>

            <div className="scenario-step">
              <div className="step-number">02</div>
              <div className="step-content">
                <strong>What changes</strong>
                <p>
                  The selected wait and its linked downstream chain are
                  evaluated by the resolver.
                </p>
                <span className="step-tag">COUNTERFACTUAL CHANGE</span>
              </div>
            </div>

            <div className="scenario-step">
              <div className="step-number">03</div>
              <div className="step-content">
                <strong>Estimated impact</strong>
                <p>
                  {result
                    ? `${fmtDays(result.daysSaved)} days recovered according to the live result.`
                    : 'Run the scenario to retrieve its calculated outcome.'}
                </p>
                <span className="step-tag">RESOLVER OUTCOME</span>
              </div>
            </div>
          </div>

          <div className="explain-footer">
            <span className="confidence-confirmed">Resolver-backed</span>
            <span>{releaseLabel}</span>
          </div>
        </section>
      </div>

      <div className="whatif-bottom">
        <div>
          <span className="eyebrow">BUTTERFLY INTELLIGENCE</span>
          <strong>One unanswered question can hold an entire release.</strong>
        </div>
        <span>FIND THE ROOT CAUSE</span>
      </div>
    </div>
  );
}

function Toggle({
  label,
  detail,
  value,
  onChange,
}: {
  label: string;
  detail: string;
  value: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <div className="toggle-row">
      <div>
        <strong>{label}</strong>
        <p>{detail}</p>
      </div>

      <button
        type="button"
        role="switch"
        aria-label={label}
        aria-checked={value}
        className={`toggle ${value ? 'on' : ''}`}
        onClick={() => onChange(!value)}
      >
        <span />
      </button>
    </div>

);
}

function WhatIfPreview({
  daysPotential,
  startDate,
  shippedDate,
  onNavigate,
}: {
  daysPotential?: number;
  startDate?: string | null;
  shippedDate?: string | null;
  onNavigate: (page: Page) => void;
}) {
  const start = startDate ? new Date(startDate).getTime() : NaN;
  const end = shippedDate ? new Date(shippedDate).getTime() : NaN;
  const totalDays =
    Number.isFinite(start) && Number.isFinite(end) && end > start
      ? (end - start) / 86400000
      : 0;
  const saved =
    typeof daysPotential === 'number' && Number.isFinite(daysPotential)
      ? daysPotential
      : 0;
  const projectedPct =
    totalDays > 0
      ? Math.max(0, Math.min(100, ((totalDays - saved) / totalDays) * 100))
      : 100;
  const projectedDate =
    Number.isFinite(end) && saved > 0
      ? new Date(end - saved * 86400000).toISOString()
      : undefined;

  return (
    <div
      className="panel whatif-preview"
      data-track="card:whatif"
      onPointerEnter={() => setDashboardHover('card:whatif')}
      onPointerLeave={() => setDashboardHover(null)}
    >
      <div className="whatif-eyebrow">COUNTERFACTUAL ANALYSIS</div>
      <h2 className="whatif-title">What if we answered sooner?</h2>

      <div className="whatif-stat">
        <b>{fmtDays(daysPotential)}</b>
        <span>days potential</span>
        {saved > 0 && <span className="whatif-delta">−{saved.toFixed(1)} days</span>}
      </div>

      <div className="whatif-compare">
        <div className="whatif-row">
          <div className="whatif-row-head">
            <span>Actual ship date</span>
            <strong>{formatShortDate(shippedDate)}</strong>
          </div>
          <div className="whatif-bar">
            <div className="whatif-fill actual" />
          </div>
        </div>

        <div className="whatif-row">
          <div className="whatif-row-head">
            <span>Projected with wait removed</span>
            <strong>{formatShortDate(projectedDate)}</strong>
          </div>
          <div className="whatif-bar">
            <div className="whatif-fill projected" style={{ width: `${projectedPct}%` }} />
            <div className="whatif-gap" style={{ left: `${projectedPct}%` }} />
          </div>
        </div>

        <div className="whatif-scale">
          <span>{formatShortDate(startDate)}</span>
          <span>{formatShortDate(shippedDate)}</span>
        </div>
      </div>

      <p className="whatif-text">
        Explore a live scenario using the connected What-if resolver.
      </p>

      <div className="whatif-footer">
        <button
          className="whatif-link"
          onClick={() => onNavigate('What If')}
          type="button"
        >
          Explore scenario →
        </button>
      </div>
    </div>
  );
}

export default App;


