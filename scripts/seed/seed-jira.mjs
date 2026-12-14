// Seeds the dev site with the demo story so every link in the demo opens something real.
//
//   npm run demo:seed -- setup    create PAY project + PAYDOCS space if missing (new site)
//   npm run demo:seed -- check    read-only: is the site ready? (run first)
//   npm run demo:seed -- v2.3     create PAY-1..PAY-28 + spec pages (once, in a FRESH project)
//   npm run demo:seed -- v2.4     create the live sprint + the unanswered question (Dec 18/19)
//
// Needs .env (see .env.example). Run it yourself: it uses YOUR API token, never commit it.
// Writes scripts/seed/.seed-state.json (gitignored) with real page ids for FixtureHistorySource.
//
// Note: timestamps will be "now". The v2.3 history is replayed from the fixture (demo mode);
// these tickets exist so keys and links are real. See docs/demo-data.md.
//
// Status: untested on the dev site yet. Test on Dec 16 and fix field names if the project uses a
// different issue type scheme.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as story from './story-v2.3.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const statePath = join(here, '.seed-state.json');

// --- tiny .env loader (no dependency) ---
const envPath = join(here, '..', '..', '.env');
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}
const { ATLASSIAN_SITE, ATLASSIAN_EMAIL, ATLASSIAN_API_TOKEN } = process.env;
const PROJECT_KEY = process.env.DEMO_JIRA_PROJECT_KEY ?? story.PROJECT.key;
const SPACE_KEY = process.env.DEMO_CONFLUENCE_SPACE_KEY ?? 'PAYDOCS';
if (!ATLASSIAN_SITE || !ATLASSIAN_EMAIL || !ATLASSIAN_API_TOKEN) {
  console.error('Missing ATLASSIAN_SITE / ATLASSIAN_EMAIL / ATLASSIAN_API_TOKEN in .env');
  process.exit(1);
}
const auth = 'Basic ' + Buffer.from(`${ATLASSIAN_EMAIL}:${ATLASSIAN_API_TOKEN}`).toString('base64');

async function api(method, path, body) {
  const res = await fetch(`${ATLASSIAN_SITE}${path}`, {
    method,
    headers: { Authorization: auth, Accept: 'application/json', 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status}: ${text.slice(0, 500)}`);
  return text ? JSON.parse(text) : null;
}

const adf = (text) => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const state = existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : {};
const save = () => writeFileSync(statePath, JSON.stringify(state, null, 2));

async function ensureVersion(name) {
  const versions = await api('GET', `/rest/api/3/project/${PROJECT_KEY}/versions`);
  const found = versions.find((v) => v.name === name);
  if (found) return found;
  const project = await api('GET', `/rest/api/3/project/${PROJECT_KEY}`);
  return api('POST', '/rest/api/3/version', { name, projectId: Number(project.id) });
}

async function createIssue({ summary, type, versionId, description }) {
  const r = await api('POST', '/rest/api/3/issue', {
    fields: {
      project: { key: PROJECT_KEY },
      summary,
      issuetype: { name: type },
      fixVersions: [{ id: versionId }],
      ...(description ? { description: adf(description) } : {}),
    },
  });
  return r.key;
}

async function ensureSpecPage() {
  if (state.specPageId) return state.specPageId;
  const space = (await api('GET', `/wiki/api/v2/spaces?keys=${SPACE_KEY}`)).results[0];
  if (!space) throw new Error(`Confluence space ${SPACE_KEY} not found. Create it first.`);
  const page = await api('POST', '/wiki/api/v2/pages', {
    spaceId: space.id,
    status: 'current',
    title: story.SPEC_PAGE.title,
    body: { representation: 'storage', value: '<p>Refunds: full and partial refunds, admin panel, notification emails.</p>' },
  });
  state.specPageId = page.id;
  state.spaceId = space.id;
  save();
  return page.id;
}

async function linkPage(issueKey, pageId, title) {
  await api('POST', `/rest/api/3/issue/${issueKey}/remotelink`, {
    object: { url: `${ATLASSIAN_SITE}/wiki/pages/viewpage.action?pageId=${pageId}`, title },
  });
}

async function countIssues() {
  const r = await api('POST', '/rest/api/3/search/approximate-count', { jql: `project = ${PROJECT_KEY}` });
  return r.count;
}

// Creates the PAY Jira project and PAYDOCS Confluence space if they are missing.
// Run once on a new dev site: npm run demo:seed -- setup
async function setup() {
  const me = await api('GET', '/rest/api/3/myself');
  try {
    await api('GET', `/rest/api/3/project/${PROJECT_KEY}`);
    console.log(`OK   Jira project ${PROJECT_KEY} already exists`);
  } catch {
    await api('POST', '/rest/api/3/project', {
      key: PROJECT_KEY,
      name: story.PROJECT.name,
      projectTypeKey: 'software',
      projectTemplateKey: 'com.pyxis.greenhopper.jira:gh-simplified-scrum-classic', // company-managed Scrum
      leadAccountId: me.accountId,
      assigneeType: 'UNASSIGNED',
      description: 'Butterfly demo project (v2.3 story + v2.4 live sprint)',
    });
    console.log(`DONE created Jira project ${PROJECT_KEY} (${story.PROJECT.name})`);
  }
  const space = (await api('GET', `/wiki/api/v2/spaces?keys=${SPACE_KEY}`)).results[0];
  if (space) console.log(`OK   Confluence space ${SPACE_KEY} already exists`);
  else {
    await api('POST', '/wiki/api/v2/spaces', { key: SPACE_KEY, name: 'Payments Docs' });
    console.log(`DONE created Confluence space ${SPACE_KEY}`);
  }
  console.log('\nNext: npm run demo:seed -- check');
}

// Read-only. Run first: npm run demo:seed -- check
async function check() {
  let ok = true;
  const fail = (msg) => { ok = false; console.log('FAIL ', msg); };
  const me = await api('GET', '/rest/api/3/myself');
  console.log('OK   signed in as', me.displayName);
  let project;
  try {
    project = await api('GET', `/rest/api/3/project/${PROJECT_KEY}`);
    console.log(`OK   Jira project ${PROJECT_KEY} exists (${project.name}, ${project.style ?? 'unknown style'})`);
  } catch {
    fail(`Jira project ${PROJECT_KEY} not found. Create it in Jira (Scrum, key ${PROJECT_KEY}).`);
  }
  if (project) {
    const types = (project.issueTypes ?? []).map((t) => t.name);
    for (const t of new Set(story.ISSUES.map((i) => i.type))) {
      if (types.includes(t)) console.log(`OK   issue type "${t}" available`);
      else fail(`issue type "${t}" missing in ${PROJECT_KEY} (has: ${types.join(', ')})`);
    }
    const n = await countIssues();
    if (state.v23) console.log(`OK   v2.3 already seeded earlier (${state.v23.keys?.length ?? 0} issues)`);
    else if (n === 0) console.log(`OK   project is empty, so keys will be PAY-1..PAY-${story.ISSUES.length}`);
    else fail(`project already has ${n} issues, so keys will not match the story. Use a new empty project.`);
  }
  const space = (await api('GET', `/wiki/api/v2/spaces?keys=${SPACE_KEY}`)).results[0];
  if (space) console.log(`OK   Confluence space ${SPACE_KEY} exists (${space.name})`);
  else fail(`Confluence space ${SPACE_KEY} not found. Create it in Confluence with key ${SPACE_KEY}.`);
  console.log(ok ? '\nReady. Next: npm run demo:seed -- v2.3' : '\nFix the FAIL lines, then run the check again.');
  process.exitCode = ok ? 0 : 1;
}

async function seedV23() {
  const progress = state.v23 ?? { keys: [] };
  if (progress.keys.length === story.ISSUES.length) return console.log('v2.3 already seeded:', progress);
  if (progress.keys.length === 0 && (await countIssues()) > 0) {
    throw new Error(`${PROJECT_KEY} already has issues; keys would not match. Run: npm run demo:seed -- check`);
  }
  const version = await ensureVersion(story.PROJECT.versionName);
  const specPageId = await ensureSpecPage();
  progress.versionId = version.id;
  // Resumable: issues created in an earlier, interrupted run are skipped.
  for (const issue of story.ISSUES.slice(progress.keys.length)) {
    const key = await createIssue({ summary: issue.summary, type: issue.type, versionId: version.id });
    if (key !== issue.key) console.warn(`WARNING: created ${key}, story expects ${issue.key}.`);
    if (issue.pages?.includes('spec')) await linkPage(key, specPageId, story.SPEC_PAGE.title);
    progress.keys.push(key);
    state.v23 = progress;
    save();
    console.log('created', key, issue.summary);
  }
  console.log(`\nv2.3 seeded: ${progress.keys.length} issues, spec page ${specPageId}`);
}

async function seedV24() {
  if (state.v24) return console.log('v2.4 already seeded:', state.v24);
  const version = await ensureVersion(story.LIVE_SPRINT.versionName);
  const specPageId = await ensureSpecPage();
  const keys = [];
  for (const i of story.LIVE_SPRINT.issues) {
    keys.push(await createIssue({ summary: i.summary, type: i.type, versionId: version.id }));
  }
  for (const idx of story.LIVE_SPRINT.question.heldIssueIndexes) await linkPage(keys[idx], specPageId, story.SPEC_PAGE.title);
  const c = await api('POST', '/wiki/api/v2/footer-comments', {
    pageId: specPageId,
    body: { representation: 'storage', value: `<p>${story.LIVE_SPRINT.question.text}</p>` },
  });
  // A blocker comment on the held ticket so watch mode can tie the question to it.
  await api('POST', `/rest/api/3/issue/${keys[0]}/comment`, {
    body: adf('Waiting on the partial refund approval question on the spec page before starting.'),
  });
  state.v24 = { versionId: version.id, keys, questionCommentId: c.id, seededAt: new Date().toISOString() };
  save();
  console.log('v2.4 seeded:', state.v24);
}

const which = process.argv[2] ?? 'check';
if (which === 'setup') await setup();
else if (which === 'check') await check();
else if (which === 'v2.3') await seedV23();
else if (which === 'v2.4') await seedV24();
else console.error('Usage: npm run demo:seed -- setup | check | v2.3 | v2.4');
