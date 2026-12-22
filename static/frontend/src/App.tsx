import { createContext, useContext, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import timelineFixture from './shared/mock/v2.3-timeline.json';
import analysisFixture from './shared/mock/v2.3-analysis.expected.json';
import warningsFixture from './shared/mock/warnings.mock.json';
import { LiveTimeline } from './timeline/LiveTimeline';
import { FallbackText, SceneSuspense } from './three/SceneSuspense';
import { ReviewStack } from './ReviewStack';
import HeroButterfly from './three/scenes/HeroButterfly';
import {
  BoardScene3D,
  FindingsScene3D,
  RovoOrb3D,
  SettingsScene3D,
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

// The standalone demo uses fixtures. The Forge build uses connected data by default.
const standalone = import.meta.env.DEV || import.meta.env.MODE === 'demo' || import.meta.env.VITE_DEMO_DATA === 'true';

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

const DemoContext = createContext(false);
const sample = analysisFixture as AnalysisResult;

const nav: Page[] = ['Dashboard', 'Rewind', 'Find the Butterfly', 'What If', 'Retro'];
const titles: Record<Page, string> = {
  Dashboard: 'Overview',
  Rewind: 'Replay',
  'Find the Butterfly': 'Findings',
  'What If': 'What if',
  Retro: 'Retro',
  'Rovo Agent': 'Ask Rovo',
  'Settings & Help': 'Settings',
};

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

function shortWait(item: Finding) {
  if (item.waitId === 'wait:unanswered_question:Q1') return 'Refund approval question left unanswered';
  if (item.kind === 'review_wait') {
    const key = item.headline.match(/[A-Z]+-\d+/)?.[0];
    if (key) return `${key} waited for review`;
  }
  return item.headline;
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

async function invokeResolver<T>(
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
    const error = new Error(
      typeof failure === 'string'
        ? failure
        : failure?.message || 'Resolver request failed.',
    ) as Error & { code?: string };
    if (typeof failure === 'object' && failure?.code) error.code = failure.code;
    throw error;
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

async function sampleResolver<T>(name: string, payload: Record<string, unknown> = {}): Promise<T> {
  if (name === 'listReleases') return [sample.release] as T;
  if (name === 'getIssueWarnings') return warningsFixture as T;
  if (name === 'dismissWarning') return undefined as T;
  if (name === 'getWhatIf') {
    const wait = sample.findings.find(item => item.waitId === payload.waitId);
    if (!wait) throw new Error('Choose a wait from this release.');
    return {
      daysSaved: wait.daysSavedIfFixed,
      affectedIssues: wait.heldIssueKeys,
      explanation: wait.explanation,
      sourceLinks: wait.sourceLinks,
    } as T;
  }
  throw new Error('This action requires a connected Jira project.');
}

function IssueWatch({ issue }: { issue: string }) {
  const [warnings, setWarnings] = useState<WatchWarning[]>([]);
  const [status, setStatus] = useState('Checking for delays...');
  useEffect(() => {
    let active = true;
    async function load() {
      const enabled = await invokeResolver<boolean>('getWatchMode');
      const items = enabled ? await invokeResolver<WatchWarning[]>('getIssueWarnings') : [];
      if (!active) return;
      setWarnings(items);
      setStatus(!enabled ? 'Watch is off. A project admin can enable it in Butterfly settings.'
        : items.length ? '' : 'No active warnings for this issue.');
    }
    void load().catch(() => { if (active) setStatus('Could not load warnings. Reopen this panel to retry.'); });
    return () => { active = false; };
  }, [issue]);
  async function dismiss(id: string) {
    try {
      await invokeResolver('dismissWarning', { warningId: id });
      setWarnings(list => list.filter(item => item.id !== id));
      setStatus('Warning dismissed.');
    } catch {
      setStatus('Could not dismiss this warning.');
    }
  }
  return (
    <section className="issue-watch">
      <h2>Watch &middot; {issue}</h2>
      <p role="status">{status}</p>
      {warnings.map(item => <article key={item.id}>
        <p>{item.message}</p>
        {item.sourceLinks.map(link => (
          <button key={link.url} onClick={() => openConnectedSource(link.url)}>{link.label}</button>
        ))}
        <button onClick={() => void dismiss(item.id)}>Dismiss</button>
      </article>)}
    </section>
  );
}

function openConnectedSource(url: string) {
  const resolved = url.replace('{{SITE}}', '');
  if (!/^(https?:\/\/|\/(?![\/\\]))/i.test(resolved)) return;
  void import('@forge/bridge')
    .then(({ router }) => router.open(resolved))
    .catch(() => window.alert('Could not open this source in Jira.'));
}

function App() {
  const [issue, setIssue] = useState<string | null>(standalone ? '' : null);
  useEffect(() => {
    if (standalone) return;
    void import('@forge/bridge')
      .then(({ view }) => view.getContext())
      .then(ctx => setIssue(ctx.moduleKey === 'butterfly-issue-panel' ? ctx.extension.issue?.key ?? '' : ''))
      .catch(() => setIssue(''));
  }, []);
  const [demo, setDemo] = useState(standalone);
  if (issue === null) return <p className="analysis-status" role="status">Connecting to Jira...</p>;
  if (issue) return <IssueWatch issue={issue} />;
  return (
    <DemoContext.Provider value={demo}>
      <Workspace key={demo ? 'sample' : 'jira'} switchMode={() => setDemo(!demo)} />
    </DemoContext.Provider>
  );
}

function Workspace({ switchMode }: { switchMode: () => void }) {
  const isDemo = useContext(DemoContext);
  const callResolver = isDemo ? sampleResolver : invokeResolver;
  const initialAnalysis = isDemo ? sample : EMPTY_ANALYSIS;
  const initialTimeline = isDemo ? timelineFixture as Timeline : EMPTY_TIMELINE;
  const initialWarnings = isDemo ? warningsFixture as WatchWarning[] : [];
  const [page, setPage] = useState<Page>('Dashboard');

  const [timeline, setTimeline] = useState<Timeline>(initialTimeline);
  const [analysis, setAnalysis] =
    useState<AnalysisResult>(initialAnalysis);
  const [selectedFinding, setSelectedFinding] = useState(
    initialAnalysis.findings[0]?.waitId ?? '',
  );

  const [sourceEvent, setSourceEvent] = useState<string>();
  const [day, setDay] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playSpeed, setPlaySpeed] = useState(1);

  const [loadingAnalysis, setLoadingAnalysis] = useState(false);
  const [releases, setReleases] = useState<ReleaseOption[]>([]);
  const [selectedRelease, setSelectedRelease] = useState('');
  const [loadingReleases, setLoadingReleases] = useState(!isDemo);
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

  const [watchEnabled, setWatchEnabled] = useState(isDemo);
  const [watchPending, setWatchPending] = useState(!isDemo);
  const [watchMessage, setWatchMessage] = useState('');
  useEffect(() => {
    if (isDemo) return;
    let active = true;
    void invokeResolver<boolean>('getWatchMode')
      .then(enabled => { if (active) setWatchEnabled(enabled); })
      .catch(() => { if (active) setWatchMessage('Could not load Watch settings.'); })
      .finally(() => { if (active) setWatchPending(false); });
    return () => { active = false; };
  }, [isDemo]);

  async function changeWatch(enabled: boolean) {
    if (watchPending) return;
    if (isDemo) return setWatchEnabled(enabled);
    setWatchPending(true);
    setWatchMessage('');
    try {
      setWatchEnabled(await invokeResolver<boolean>('setWatchMode', { enabled }));
      setWatchMessage('Saved for this Jira project.');
    } catch (error) {
      setWatchMessage(error instanceof Error ? error.message : 'Could not save Watch mode.');
    } finally {
      setWatchPending(false);
    }
  }
  const [watchWarnings, setWatchWarnings] = useState<WarningRecord[]>(
    initialWarnings as WarningRecord[],
  );
  const [watchLoading, setWatchLoading] = useState(false);
  const [dismissedIds, setDismissedIds] = useState<string[]>([]);
  const [watchError, setWatchError] = useState('');

  const publishDialog = useRef<HTMLDialogElement>(null);
  const [approvalLoading, setApprovalLoading] = useState(false);
  const [targetSpace, setTargetSpace] = useState('');
  const [publishedUrl, setPublishedUrl] = useState('');
  const [approvalMessage, setApprovalMessage] = useState('');
  const [approvalError, setApprovalError] = useState('');

  const [compact, setCompact] = useState(false);
  const [retroCopied, setRetroCopied] = useState(false);
  useEffect(() => {
    if (!retroCopied) return;
    const timer = window.setTimeout(() => setRetroCopied(false), 3000);
    return () => window.clearTimeout(timer);
  }, [retroCopied]);

  useEffect(() => {
    setWhatIfResult(null);
    setWhatIfError('');
  }, [selectedFinding]);

  useEffect(() => {
    if (page !== 'Rewind') {
      setSourceEvent(undefined);
      setIsPlaying(false);
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
    document.querySelector('.main-area')?.scrollTo(0, 0);
  }, [page]);

  const release = analysis.release;

  const finding =
    analysis.findings.find((item) => item.waitId === selectedFinding) ??
    analysis.findings[0];

  const maxDay = Math.max(
    1,
    ...timeline.events.map(event => event.day),
  );

  useEffect(() => {
    if (!isPlaying || page !== 'Rewind') return;

    if (day >= maxDay) {
      setIsPlaying(false);
      return;
    }

    const timer = window.setTimeout(() => {
      setDay((current) => Math.min(Math.floor(current) + 1, maxDay));
    }, 1200 / playSpeed);

    return () => window.clearTimeout(timer);
  }, [isPlaying, day, maxDay, playSpeed, page]);

  const loadedReleaseRef = useRef('');

  const runAndWaitForAnalysis = useCallback(
    async (
      payload: Record<string, unknown>,
    ): Promise<AnalysisResult> => {
      const started = await callResolver<{
        jobId: string;
        state?: string;
        error?: string;
        message?: string;
      }>('startAnalysis', payload);
      if (!started?.jobId) {
        throw new Error('Could not start the analysis job.');
      }
      let last = started;
      for (let attempt = 0; attempt < 60; attempt += 1) {
        if (last.state === 'done') break;
        if (last.state === 'failed') {
          throw new Error(last.error || last.message || 'Analysis failed.');
        }
        await new Promise((resolve) => window.setTimeout(resolve, 1500));
        last = await callResolver<{
          jobId: string;
          state?: string;
          error?: string;
          message?: string;
        }>('getJobStatus', { jobId: started.jobId });
      }
      if (last.state !== 'done') {
        throw new Error('Analysis is still running. Please try refresh in a moment.');
      }
      return callResolver<AnalysisResult>('getReleaseAnalysis', payload);
    },
    [],
  );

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

  const changeRelease = useCallback(
    async (releaseId: string, force = false) => {
      if (!releaseId) return;
      if (!force && loadedReleaseRef.current === releaseId) return;
      loadedReleaseRef.current = releaseId;

      const chosen = releases.find((item) => item.versionId === releaseId);
      const payload: Record<string, unknown> = { releaseId };
      if (chosen?.projectKey) payload.projectKey = chosen.projectKey;
      if (chosen?.name) payload.name = chosen.name;

      setSelectedRelease(releaseId);
      setAnswer('');
      setQuestion('');
      setRovoSources([]);
      setRovoError('');
      setSourceEvent(undefined);
      setTimeline(EMPTY_TIMELINE);
      setAnalysis(EMPTY_ANALYSIS);
      setIsPlaying(false);
      setDay(0);
      setWhatIfResult(null);
      setWhatIfError('');
      setReleaseError('');
      setLoadingAnalysis(true);

      try {
        let result: AnalysisResult;
        try {
          result = force
            ? await runAndWaitForAnalysis({ ...payload, force: true })
            : await callResolver<AnalysisResult>('getReleaseAnalysis', payload);
        } catch (error) {
          if (force || (error as { code?: string })?.code !== 'NOT_ANALYZED_YET') throw error;
          result = await runAndWaitForAnalysis(payload);
        }

        if (!result || !Array.isArray(result.findings)) {
          throw new Error('Invalid release analysis response.');
        }

        const loadedTimeline = await callResolver<Timeline>('getTimeline', payload);
        if (!Array.isArray(loadedTimeline?.events) || !Array.isArray(loadedTimeline.initialIssues)) {
          throw new Error('Could not load the release timeline.');
        }
        setTimeline(loadedTimeline);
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
    },
    [releases, runAndWaitForAnalysis],
  );

  useEffect(() => {
    if (isDemo || !selectedRelease) return;
    if (loadedReleaseRef.current === selectedRelease) return;
    void changeRelease(selectedRelease);
  }, [changeRelease, selectedRelease]);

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

        if (event.type === 'issue_created' && !current.has(event.issueKey)) {
          current.set(event.issueKey, {
            issueKey: event.issueKey,
            summary: event.text || event.issueKey,
            issueType: 'Issue',
            status: 'To Do',
            url: event.url,
          });
        }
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
  }, [day, timeline]);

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
    [day, timeline],
  );

  const runWhatIf = async () => {
    if (!finding) {
      setWhatIfError('No finding is available.');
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
    if (isDemo) {
      const match = analysis.findings.find(item => item.sourceLinks.some(link => link.url === url));
      if (match) {
        setIsPlaying(false);
        const event = timeline.events.find(item => item.url === url);
        setSourceEvent(event?.id);
        setDay(event?.day ?? match.day);
        setPage('Rewind');
      }
      return;
    }

    openConnectedSource(url);
  };

  const prompts = [
    `Why did ${release.name} slip?`,
    'What was the biggest blocker?',
    'What should we improve next time?',
  ];

  const askRovo = async (prompt = question) => {
    const trimmedQuestion = prompt.trim();

    if (!trimmedQuestion || busy) return;

    setBusy(true);
    setAnswer('');
    setRovoSources([]);
    setRovoError('');

    try {
      if (isDemo) {
        const example = prompts.indexOf(trimmedQuestion);
        const lead = analysis.findings[0];
        const responses = [
          `The release was ${release.daysLate} days late. ${lead.headline}`,
          `${lead.headline} Resolving it immediately could have saved ${lead.daysSavedIfFixed} days.`,
          'Assign a decision owner when a refund question is raised. Record the answer in the Payments spec so the integration team can work from it.',
        ];
        setAnswer(responses[example] ?? 'Choose a sample question to explore this demo release.');
        setRovoSources(example < 0 ? [] : lead.sourceLinks);
        return;
      }
      const invoke = await getForgeInvoke();

      const response = await invoke<RovoResponse>('askRovo', {
        question: trimmedQuestion,
        releaseId: selectedRelease,
        projectKey: release.projectKey,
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
    if (!watchEnabled || !release.versionId) return;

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

      setWatchWarnings(result.filter(item => !dismissedIds.includes(item.id)));
    } catch (error) {
      setWatchError(
        error instanceof Error
          ? error.message
          : 'Unable to load Watch warnings.',
      );
    } finally {
      setWatchLoading(false);
    }
  }, [watchEnabled, selectedRelease, release.projectKey, release.versionId, dismissedIds, callResolver]);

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

      if (isDemo) setDismissedIds(current => [...current, warning.id]);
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
      .map(link => {
        if (!isDemo) return `- [${link.label}](${link.url})`;
        const event = timeline.events.find(item => item.url === link.url);
        return event ? `- Day ${event.day} · ${link.label}` : `- ${link.label}`;
      })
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
    if (isDemo || approvalLoading || approvalMessage) return;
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
          spaceKey: targetSpace.trim() || undefined,
        },
      );

      const base = result.message || 'Retrospective published.';

      setApprovalMessage(base);
      setPublishedUrl(result.pageUrl ?? '');
    } catch (error) {
      setApprovalError(
        error instanceof Error
          ? error.message
          : 'Could not publish the retrospective.',
      );
    } finally {
      setApprovalLoading(false);
    }
  };

  useEffect(() => {
    setApprovalMessage('');
    setApprovalError('');
    setPublishedUrl('');
    publishDialog.current?.close();
  }, [release.versionId]);

  const copyRetro = async () => {
    try {
      await navigator.clipboard.writeText(retroText);
      setRetroCopied(true);
    } catch {
      window.alert('Unable to copy. Check clipboard permissions.');
    }
  };

  const [expandedColumns, setExpandedColumns] = useState<string[]>([]);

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
    <div className={`app-shell ${page === 'Dashboard' ? 'overview' : ''} ${compact ? 'compact' : ''}`}>
      <header className="mast">
        <div className="mast-inner">
          <button className="wordmark" onClick={() => setPage('Dashboard')} type="button">
            <span className="wing-mark" aria-hidden="true"><i /><i /></span>
            Butterfly
          </button>
          <nav aria-label="Release">
            {nav.map(item => (
              <button key={item} type="button" aria-current={page === item ? 'page' : undefined}
                onClick={() => setPage(item)}>{titles[item]}</button>
            ))}
          </nav>
          <div className="utilities">
            <button type="button" className="ask" aria-current={page === 'Rovo Agent' ? 'page' : undefined}
              onClick={() => setPage('Rovo Agent')}>Ask Rovo</button>
            <button type="button" className="tune" aria-label="Settings & Help" title="Settings & Help"
              aria-current={page === 'Settings & Help' ? 'page' : undefined}
              onClick={() => setPage('Settings & Help')}><i /><i /></button>
          </div>
        </div>
      </header>
      <main className="main-area">
        <div className="page-content">
          {page !== 'Dashboard' && (
            <div className="page-heading">
              <h1>{titles[page]}</h1>
              <span>{isDemo ? 'Demo · ' : ''}{releaseLabel}</span>
            </div>
          )}

          {isDemo && !standalone && (
            <div className="sample-bar">
              <span>Sample release &middot; No Jira changes</span>
              <button type="button" onClick={switchMode}>Return to Jira</button>
            </div>
          )}
          {!isDemo && <div className="release-picker-bar">
            <button type="button" className="sample-link" disabled={approvalLoading} onClick={switchMode}>
              Explore sample release
            </button>
            <div>
              <span className="eyebrow">ACTIVE RELEASE</span>
              <strong>{releaseLabel}</strong>
            </div>

            <select
              aria-label="Select release"
              value={selectedRelease}
              onChange={(event) => void changeRelease(event.target.value)}
              disabled={loadingReleases || loadingAnalysis || busy || whatIfLoading || approvalLoading || releases.length === 0}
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
              onClick={() => selectedRelease ? void changeRelease(selectedRelease, true) : void loadReleases()}
              disabled={loadingReleases || loadingAnalysis || busy || whatIfLoading || approvalLoading}
              type="button"
            >
              {loadingReleases ? 'Loading...' : 'Refresh'}
            </button>
          </div>}

          {!isDemo && (loadingReleases || loadingAnalysis) && (
            <p className="analysis-status" role="status">{loadingReleases ? 'Finding Jira releases...' : 'Building your release timeline and checking for delays...'}</p>
          )}
          {analysisError && <div role="alert" className="inline-error">{analysisError}</div>}
          {releaseError && (
            <div className="inline-error" role="alert">
              <p>{releaseError}</p>
              <button type="button" className="text-button" onClick={() => void changeRelease(selectedRelease, true)}>Retry</button>
            </div>
          )}


          {!isDemo && !loadingAnalysis && !loadingReleases && !releaseError && !analysisError && releases.length === 0 &&
            <section className="empty-release">
              <h1>Explore your first release</h1>
              <p>Create a version in this Jira project and assign issues to it, then refresh. Or explore a sample release without changing Jira.</p>
              <button type="button" onClick={switchMode}>Try the sample</button>
            </section>}
          {(isDemo || (!loadingAnalysis && !releaseError && Boolean(release.versionId))) && <>
          {page === 'Dashboard' && (
            <Dashboard
              analysis={analysis}
              release={release}
              finding={analysis.findings[0]}
              warnings={watchEnabled ? watchWarnings : []}
              watchEnabled={watchEnabled}
              watchLoading={watchLoading}
              watchError={watchError}
              loadingAnalysis={loadingAnalysis}
              analysisError={analysisError}
              releaseName={release.name}
              onRefreshAnalysis={() => void changeRelease(selectedRelease, true)}
              onRefreshWarnings={() => void loadWarnings()}
              onNavigate={next => {
                if (next === 'Rewind') {
                  setDay(0);
                  setIsPlaying(true);
                }
                if (next === 'What If' && analysis.findings.length) setSelectedFinding(analysis.findings[0].waitId);
                setPage(next);
              }}
              onFindingSelect={(id) => {
                setSelectedFinding(id);
                setPage('Find the Butterfly');
              }}
              onDismissWarning={dismissWarning}
            />
          )}

          {page === 'Rewind' && (
            <section className="panel rewind-panel">
              <LiveTimeline
                initialEventId={sourceEvent}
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
                step={0.1}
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

                <div className="event-replay-list" key={day}>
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

                    {column.issues.slice(0, expandedColumns.includes(column.status) ? undefined : 7).map((issue) => (
                      <div className="issue-card" key={issue.issueKey}>
                        <span>{issue.issueKey}</span>
                        <p>{issue.summary}</p>
                        <small>
                          {issue.assignee?.displayName ?? 'Unassigned'}
                        </small>
                      </div>
                    ))}

                    {column.issues.length > 7 && (
                      <button type="button" className="more-issues"
                        aria-expanded={expandedColumns.includes(column.status)}
                        onClick={() => setExpandedColumns(current => current.includes(column.status)
                          ? current.filter(status => status !== column.status)
                          : [...current, column.status])}>
                        {expandedColumns.includes(column.status) ? 'Show fewer' : `Show ${column.issues.length - 7} more issues`}
                      </button>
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
                          fallback={<div className="rovo-still" aria-hidden="true" />}
                        />
                      </SceneSuspense>
                    </div>

                    <div>
                      <span className="eyebrow">{isDemo ? 'SAMPLE ANSWERS' : 'JIRA + CONFLUENCE'}</span>
                      <h2>Ask about {release.name}</h2>
                      <p>
                        {isDemo ? 'Choose a question to see an example answer.' : 'Trace answers to the original discussion.'}
                      </p>
                    </div>
                  </div>

                  <div className="rovo-divider" />

                  <div className="suggestions">

                    {prompts.map((item) => (
                      <button
                        key={item}
                        className={`button button-primary ask-rovo-btn ${busy ? 'is-busy' : ''}`}
                        onClick={() => {
                          setQuestion(item);
                          setAnswer('');
                          setRovoSources([]);
                          setRovoError('');
                          void askRovo(item);
                        }}
                        type="button"
                      >
                        {item}
                      </button>
                    ))}
                  </div>

                  <div className="answer-area" hidden={!answer && !busy && !rovoError} aria-live="polite">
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
                          {isDemo ? 'Demo answer' : 'Rovo answer'}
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
                                {!isDemo && <small>{link.url}</small>}
                              </div>
                            </button>
                          ))
                        ) : (
                          <div className="replay-empty">
                            {isDemo ? 'Sample answers cover the three questions above.' : 'Rovo returned no source links for this answer.'}
                          </div>
                        )}
                      </>
                    ) : null}
                  </div>

                  {!isDemo && <div className="ask-box">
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
                      placeholder="Ask about this release"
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
                  </div>}

                </div>

                <div className="panel evidence-panel">
                  <div className="evidence-heading">
                    <div>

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
                          <strong>{shortWait(item)}</strong>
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

                  <h3 id="draft-0">What happened</h3>
                  <p>
                    The release shipped <strong>{release.daysLate} days</strong>{' '}
                    after its planned date.
                  </p>

                  <h3>Biggest contributing wait</h3>
                  <p>{topFinding?.headline ?? 'No finding available.'}</p>

                  <h3 id="draft-1">Evidence</h3>

                  {(topFinding?.sourceLinks ?? []).map((link) => (
                    <button
                      className="source-link"
                      key={link.url}
                      onClick={() => openSource(link.url)}
                      type="button"
                    >
                      <div>
                        <strong>{link.label}</strong>
                        {!isDemo && <small>{link.url}</small>}
                      </div>
                    </button>
                  ))}

                  <h3 id="draft-2">Improvement</h3>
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
                    onClick={() => publishDialog.current?.showModal()}
                    disabled={isDemo || approvalLoading || Boolean(approvalMessage) || !release.versionId || loadingAnalysis}
                    type="button"
                  >
                    {approvalLoading
                      ? 'Submitting...'
                      : isDemo ? 'Publish in Confluence (live only)' : approvalMessage ? 'Published' : 'Publish in Confluence'}
                  </button>
                </div>

                <dialog className="publish-check" ref={publishDialog} aria-labelledby="publish-title">
                  <h2 id="publish-title">Publish {releaseLabel}?</h2>
                  <p>Anyone with access to this Confluence page can read the retrospective.</p>
                  <label>Confluence space key
                    <input value={targetSpace} onChange={event => setTargetSpace(event.target.value)}
                      maxLength={255} placeholder="Use configured space" />
                  </label>
                  <form method="dialog">
                    <button className="button button-secondary" autoFocus>Cancel</button>
                    <button className="button button-primary" onClick={() => void requestApproval()}>Publish page</button>
                  </form>
                </dialog>
                {approvalMessage && (
                  <div className="inline-success" role="status">
                    {approvalMessage}
                    {publishedUrl && <button type="button" className="text-button" onClick={() => openSource(publishedUrl)}>Open in Confluence</button>}
                  </div>
                )}

                {approvalError && (
                  <div className="inline-error" role="alert">
                    <p>{approvalError}</p>
                  </div>
                )}
              </div>

              <aside className="panel retro-aside">
                <ReviewStack copied={retroCopied} submitted={Boolean(approvalMessage)} sources={topFinding?.sourceLinks.length ?? 0} />
                <h3>{isDemo ? 'Review the draft' : 'Before publishing'}</h3>
                <p>
                  {isDemo ? 'Copy the draft as Markdown. Publishing requires a connected Confluence workspace.' : 'Check the evidence before publishing.'}
                </p>

                <div className="approval-status">
                  <span className="eyebrow">PUBLICATION</span>
                  <strong>
                    {approvalLoading
                      ? 'Submitting'
                      : approvalMessage
                        ? 'Published'
                        : isDemo ? 'Demo draft' : 'Draft'}
                  </strong>
                </div>
              </aside>
            </section>
          )}

          {page === 'Settings & Help' && (
            <section className="settings-page">
              <section className="workbench preferences">
                <div className="work-copy">
                  <span className="work-caption">Dashboard preview</span>
                  <h2>{compact ? 'Compact' : 'Standard'} spacing</h2>
                  <p>{watchEnabled ? 'Watch alerts appear when a wait repeats.' : 'Watch alerts are off.'}</p>
                </div>
                <SceneSuspense>
                  <SettingsScene3D compact={compact} watching={watchEnabled} fallback={null} />
                </SceneSuspense>
              </section>
              <div className="settings-grid">
                <div className="panel settings-card">
                  <div className="settings-card-heading">
                    <div>
                      <h3>Dashboard controls</h3>
                      <p>{isDemo ? 'Sample changes stay in this session.' : 'Watch mode applies to this project. Compact view applies to this session.'}</p>
                    </div>
                  </div>

                  <Toggle
                    label="Watch mode alerts"
                    detail={watchPending ? "Checking Watch settings..." : "Show warnings when a wait pattern repeats."}
                    value={watchEnabled}
                    disabled={watchPending}
                    onChange={changeWatch}
                  />
                  {watchMessage && <p role="status">{watchMessage}</p>}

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
                      <h3>Workspace</h3>
                      <p>Current project and data source.</p>
                    </div>
                    <span className="connection-badge">
                      <i /> {isDemo ? 'DEMO' : 'CONNECTED'}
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
                        <i className="status-dot" /> {isDemo ? 'Demo history' : 'Jira + Confluence'}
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

          </>}
        </div>
      </main>
    </div>
  );
}

function Dashboard({
  analysis,
  release,
  finding,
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
  analysis: AnalysisResult;
  release: AnalysisResult['release'];
  finding?: Finding;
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
}) {
  const findings = analysis.findings ?? [];
  return (
    <>
      <IntelligenceHero
        key={release.versionId + (finding?.waitId ?? '')}
        releaseName={releaseName}
        release={release}
        finding={finding}
        onRewind={() => onNavigate('Rewind')}
        onExplore={() => finding && onFindingSelect(finding.waitId)}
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

      <section className="release-notes">
        <div className="brief-title"><h2>Release findings</h2>
          <button type="button" onClick={() => onNavigate('What If')}>Compare scenarios →</button>
        </div>
        {findings.map(item => (
          <button key={item.waitId} type="button" className="cause-line" onClick={() => onFindingSelect(item.waitId)}>
            <time>Day {item.day}</time>
            <strong>{shortWait(item)}</strong>
            <span>{item.daysAdded ? '+' + item.daysAdded + ' days' : 'No delay'}</span><b>↗</b>
          </button>
        ))}
        <details>
          <summary>View dependencies</summary>
          <WaitingMapView analysis={analysis} onFindingSelect={onFindingSelect} />
        </details>
        <details>
          <summary>Watch alerts <span>{watchEnabled ? warnings.length : 'Off'}</span></summary>
          <div className="watch-preview">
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
        </details>
      </section>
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
          <h2>Waiting map</h2>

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

// Layered splines continue the flight path beyond the bounds of the WebGL canvas.
function FlightTrail() {
  return (
    <svg className="flight-trail" viewBox="0 0 1200 550" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="wing-light">
          <stop stopColor="currentColor" stopOpacity="0" />
          <stop offset=".42" stopColor="currentColor" stopOpacity=".12" />
          <stop offset=".68" stopColor="currentColor" />
          <stop offset=".84" stopColor="#b4eeff" />
          <stop offset="1" stopColor="currentColor" stopOpacity=".25" />
        </linearGradient>
      </defs>
      {[0, 1].map(layer => (
        <g key={layer} fill="none" stroke="url(#wing-light)" strokeWidth=".75">
          {Array.from({ length: 48 }, (_, i) => {
            const t = i / 47;
            return <path key={i} opacity={i % 13 === 0 ? .62 : .23}
              d={layer
                ? `M0 390 C460 ${640-t*160} 570 ${260+t*390} 880 286 S1090 ${250+t*100} 1200 ${150+t*220}`
                : `M0 410 C400 ${430+220*t} 620 ${600-360*t} 865 300 S1100 ${80+245*t} 1200 ${72+t*110}`} />;
          })}
        </g>
      ))}
      {[0, 1].map(layer => (
        <path
          key={`comet-${layer}`}
          className="trail-comet"
          pathLength={100}
          d={layer
            ? 'M0 390 C460 540 570 520 880 286 S1090 300 1200 260'
            : 'M0 410 C400 520 620 420 865 300 S1100 190 1200 130'}
        />
      ))}
    </svg>
  );
}

function IntelligenceHero({
  releaseName, release, finding, onRewind, onExplore,
}: {
  releaseName: string;
  release: AnalysisResult['release'];
  finding?: Finding;
  onRewind: () => void;
  onExplore: () => void;
}) {
  const isDemo = useContext(DemoContext);
  const [preview, setPreview] = useState(false);
  const saving = finding?.daysSavedIfFixed ?? 0;
  const projected = preview && saving > 0;
  const refunds = isDemo && finding?.waitId === 'wait:unanswered_question:Q1';
  const actualTime = Date.parse(release.actualEndDate ?? '');
  const shipTime = actualTime - (projected ? saving * 86_400_000 : 0);
  const shipDate = Number.isFinite(shipTime)
    ? new Date(shipTime).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
    : '—';

  const delay = Math.max(0, release.daysLate - (projected ? saving : 0));
  const start = Date.parse(release.startDate ?? '');
  const target = Date.parse(release.plannedEndDate ?? '');
  const end = Math.max(target, actualTime);
  const hasTrack = Number.isFinite(end) && start < target;
  const position = (time: number) => Math.max(0, Math.min(100, 100 * (time - start) / (end - start))) + '%';
  const heldCount = finding?.heldIssueKeys?.length ?? 0;
  const signalTitle = refunds
    ? 'Refund approval unanswered'
    : humanize(finding?.kind).trim() || 'Waiting point';
  return (
    <section className={projected ? 'cover projected' : 'cover'}>
      <div className="cover-art">
        <FlightTrail />
        <HeroButterfly projected={projected} />
        {finding && (
          <div className="hero-hud" aria-live="polite">
            <span className="hud-eyebrow">
              <i aria-hidden="true" />
              {projected
                ? `Projected · fix day ${Math.floor(finding.day)}`
                : `Critical wait · day ${Math.floor(finding.day)}`}
            </span>
            <strong>
              {projected ? `${fmtDays(saving)} days recovered` : signalTitle}
            </strong>
            <div className="hud-foot">
              <span>
                {projected
                  ? `Ship moves to ${shipDate}`
                  : heldCount > 0
                    ? `${plural(heldCount, 'ticket')} held`
                    : 'Ranked finding'}
              </span>
              <b>{projected ? `−${fmtDays(saving)}d` : `+${fmtDays(saving)}d`}</b>
            </div>
          </div>
        )}
      </div>
      <div className="cover-copy">
        <div className="edition">
          <span className="edition-kicker"><i aria-hidden="true" /> Release intelligence</span>
          <span className="edition-id">{release.projectKey} / {releaseName}</span>
          {isDemo && <span className="edition-demo">Demo</span>}
        </div>
        <h1 aria-live="polite">
          {!Number.isFinite(shipTime) ? 'Release overview' : delay > 0
            ? <>
                {refunds && <>{projected ? 'From ' + fmtDays(release.daysLate) + ' to' : 'Why was ' + releaseName}<br /></>}
                {Number(delay.toFixed(1))} {delay === 1 ? 'day' : 'days'} <em>late{refunds && !projected ? '?' : '.'}</em>
              </>
            : <>On <em>time.</em></>}
        </h1>
        <p>{projected
          ? `${refunds ? 'Answering the question' : 'Resolving the blocker'} on day ${finding?.day} could have saved ${fmtDays(saving)} days and moved delivery to ${shipDate}.`
          : refunds
            ? 'Did refunds need manager approval? Four tickets stalled for six days waiting for an answer.'
            : finding?.headline ?? 'Choose a release to see its history.'}</p>
        <div className="cover-actions">
          <button type="button" onClick={onRewind}><i aria-hidden="true" /> Replay release</button>
          <button type="button" onClick={onExplore}>See the cause <span>→</span></button>
        </div>
        <div className="cover-proof" aria-label="Built into your Atlassian workspace">
          <span><i aria-hidden="true" /> Evidence linked to Jira &amp; Confluence</span>
          <span>Deterministic delay math</span>
        </div>
      </div>
      {saving > 0 && <div className="compare" role="group" aria-label="Compare delivery dates">
        <button type="button" aria-pressed={!projected} onClick={() => setPreview(false)}>Actual</button>
        <button type="button" aria-pressed={projected} onClick={() => setPreview(true)}>What if?</button>
      </div>}
      <div className="delivery">
        {hasTrack && <div className="runway" aria-hidden="true">
          <div className="elapsed" style={{width: position(shipTime)}} />
          {shipTime > target && <div className="overrun" style={{left: position(target), right: `calc(100% - ${position(shipTime)})`}} />}
          <i style={{left: position(target)}} />
          <b style={{left: position(shipTime)}} />
        </div>}
        <dl className="dates">
          <div><dt>Release start</dt><dd>{formatShortDate(release.startDate)}</dd></div>
          <div className="saving"><dt>Possible saving</dt><dd>{finding ? fmtDays(saving) + ' days' : '—'}</dd></div>
          <div><dt>Target date</dt><dd>{formatShortDate(release.plannedEndDate)}</dd></div>
          <div><dt>{projected ? 'Projected' : 'Shipped'}</dt><dd>{shipDate}</dd></div>
        </dl>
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
  const isDemo = useContext(DemoContext);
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
            <h2>All waits</h2>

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
              <strong>{shortWait(item)}</strong>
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
          <h2>Impact</h2>
          <p>{active.explanation}</p>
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
              <b>{isDemo ? 'Rewind' : 'Open'}</b>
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
  const isDemo = useContext(DemoContext);
  const active = selected ?? findings[0];

  return (
    <div className="whatif-page">
      <SceneSuspense>
        <WhatIfScene3D
          daysLate={daysLate}
          daysSaved={result?.daysSaved ?? null}
          fallback={null}
        />
      </SceneSuspense>

      <div className="whatif-layout">
        <section className="panel scenario-panel">
          <div className="scenario-heading"><h2>Which wait would you remove?</h2></div>
          <div className="scenario-selector">
            <label className="field-label" htmlFor="wait-select">
              WAIT TO REMOVE
            </label>

            <select
              id="wait-select"
              value={active?.waitId ?? ''}
              onChange={(event) => onSelect(event.target.value)}
              disabled={!findings.length || loading}
            >
              {findings.map((item) => (
                <option value={item.waitId} key={item.waitId}>
                  Day {item.day} · {shortWait(item)}
                </option>
              ))}
            </select>

          </div>

          {!active && (
            <div className="replay-empty">
              No waits are available for What-if analysis.
            </div>
          )}

          <button
            className="button button-primary"
            onClick={onRun}
            disabled={!active || loading}
            type="button"
          >
            {loading ? 'Calculating...' : 'Calculate scenario'}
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
              {result.daysSaved > 0
                ? <>Removing the wait on day {active?.day} could save <strong>{fmtDays(result.daysSaved)} days</strong>.</>
                : 'This wait was outside the critical path. Removing it would leave the delivery date unchanged.'}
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
                  {isDemo ? 'Estimated from demo data' : 'Resolver-calculated recovery'}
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
              <h3>Impact on delivery</h3>
            </div>
          </div>

          <div className="scenario-steps">
            <div className="scenario-step">
              <div className="step-number">01</div>
              <div className="step-content">
                <strong>Original wait</strong>
                <p>{active?.headline ?? 'No detected wait available'}</p>
              </div>
            </div>

            <div className="scenario-step">
              <div className="step-number">02</div>
              <div className="step-content">
                <strong>What changes</strong>
                <p>
                  The estimate includes the work blocked by this wait.
                </p>
              </div>
            </div>

            <div className="scenario-step">
              <div className="step-number">03</div>
              <div className="step-content">
                <strong>Estimated impact</strong>
                <p>
                  {result
                    ? `${fmtDays(result.daysSaved)} days recovered.`
                    : 'Calculate the scenario to compare delivery dates.'}
                </p>
              </div>
            </div>
          </div>

        </section>
      </div>

    </div>
  );
}

function Toggle({
  label,
  detail,
  value,
  onChange,
  disabled,
}: {
  disabled?: boolean;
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
        disabled={disabled}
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

export default App;
