// Run after the production build. Replace only the Forge transport and external services.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { createBackendHandlers, createMemoryDeps } from '../src/backend/resolver.ts';
import { parseJobEvent, runAnalysisJob } from '../src/backend/jobs.ts';

const build = 'static/frontend/build';
const chunks = readdirSync(build + '/assets').filter(name => name.endsWith('.js'));
const bridge = chunks.find(name => {
  const code = readFileSync(build + '/assets/' + name, 'utf8');
  return code.includes('NavigationTarget') && code.includes('invoke');
});
assert(bridge, 'Build the Forge frontend first');
const jobs = [], writes = [], calls = [], errors = [];
const deps = createMemoryDeps({
  canManageWatch: async key => key === 'PAY',
  queue: { async push(event) { jobs.push(event); } },
  writer: { async createPage(input) {
    writes.push(input);
    return { id: '123', url: 'https://example.invalid/page' };
  } },
});
const handlers = createBackendHandlers(deps);
let project = 'EMPTY';
let issuePanel = false;
const browser = await chromium.launch({ channel: 'chrome', args: ['--disable-webgl'] });
try {
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  page.setDefaultTimeout(12000);
  page.on('pageerror', err => errors.push(err.message));
  await page.exposeFunction('context', () => issuePanel
    ? { moduleKey: 'butterfly-issue-panel', extension: { issue: { key: 'PAY-42' } } }
    : { moduleKey: 'butterfly-project-page', extension: { project: { key: project } } });
  await page.exposeFunction('bridgeCall', async (name, payload) => {
    if (name === 'getJobStatus' && jobs.length) {
      await runAnalysisJob(parseJobEvent(jobs.shift()), deps);
    }
    calls.push({ name, payload });
    return handlers[name](payload, { extension: { project: { key: project } } });
  });
  await page.route('**/*', route => {
    const { origin, pathname } = new URL(route.request().url());
    const file = pathname === '/' ? '/index.html' : pathname;
    if (origin !== 'http://localhost:5151' || !/^\/[a-zA-Z0-9_./-]+$/.test(file) || file.includes('..')) {
      return route.abort();
    }
    if (file === '/assets/' + bridge) {
      return route.fulfill({
        contentType: 'application/javascript',
        body: 'export const i={view:{getContext:()=>window.context()},invoke:(name,payload)=>window.bridgeCall(name,payload)}',
      });
    }
    return route.fulfill({ path: build + file });
  });
  const go = name => page.locator('.mast').getByRole('button', { name, exact: true }).click();
  const click = name => page.getByRole('button', { name, exact: true }).click();
  const ready = () => page.locator('.dates').waitFor();
  await page.goto('http://localhost:5151/');
  await page.locator('.empty-release').waitFor();
  const before = calls.length;
  await click('Explore sample release');
  await ready();
  await click('What if?');
  assert.match(await page.locator('.dates').innerText(), /Nov 25/);
  await go('Retro');
  assert(await page.getByRole('button', { name: /live only/ }).isDisabled());
  assert.equal(calls.length, before, 'sample must stay offline');
  project = 'PAY';
  await click('Return to Jira');
  await ready();
  assert.match(await page.locator('.cover h1').innerText(), /11\.4/);
  await click('Refresh');
  await ready();
  assert.equal(calls.filter(c => c.name === 'startAnalysis' && c.payload.force).length, 1);
  await go('What if');
  await click('Calculate scenario');
  await page.getByText('9.4 days saved', { exact: false }).first().waitFor();
  assert.match(await page.locator('.work-copy').first().innerText(), /2(\.0)? days late/);
  await go('Ask Rovo');
  await click('Why did v2.3 slip?');
  await page.locator('.answer-area .source-link').first().waitFor();
  assert.match(await page.locator('.answer-area').innerText(), /11\.4 days late/);
  await go('Retro');
  await click('Publish in Confluence');
  assert.equal(writes.length, 0);
  await page.getByLabel('Confluence space key').fill('TEAMDOCS');
  await click('Publish page');
  await page.getByText('Open in Confluence').waitFor();
  assert.equal(writes.length, 1);
  assert.equal(writes[0].spaceKey, 'TEAMDOCS');
  await go('Settings & Help');
  const watch = page.getByRole('switch', { name: 'Watch mode alerts' });
  await watch.click();
  await page.getByText('Saved for this Jira project.').waitFor();
  await page.reload();
  await ready();
  await go('Settings & Help');
  assert.equal(await watch.getAttribute('aria-checked'), 'false');
  issuePanel = true;
  await page.setViewportSize({ width: 360, height: 560 });
  await page.reload();
  await page.getByText(/Watch is off/).waitFor();
  assert.match(await page.locator('.issue-watch').innerText(), /PAY-42/);
  assert.deepEqual(errors, []);
  console.log('Passed sample isolation, queued analysis, refresh, what-if, citations, simulated publish and Watch persistence.');
} finally {
  await browser.close();
}
