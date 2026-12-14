// Proves the demo story numbers. Run: npm run demo:check
// If this fails, the pitch ("11 days late", "about 9 days earlier") is not true for our own data.
import * as story from './story-v2.3.mjs';
import { simulate, whatIfAll, round1 } from './schedule.mjs';

let failed = 0;
function check(name, actual, expected, tolerance = 0.5) {
  const ok = Math.abs(actual - expected) <= tolerance;
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}: got ${actual}, want ${expected} (±${tolerance})`);
}

// 1. With no waits at all, the plan finishes on the planned date.
const noWaits = simulate(story, story.WAITS.map((w) => w.id));
check('Plan with no waits ends on planned day', round1(noWaits.endDay), story.PLANNED_END_DAY);

// 2. The real history ends 11 days late.
const { base, perWait } = whatIfAll(story);
check('Actual end day', round1(base.endDay), story.EXPECTED_ACTUAL_END_DAY);
check('Days late', round1(base.endDay - story.PLANNED_END_DAY), 11);

// 3. The butterfly question saves about 9 days (it + its undocumented-decision chain).
const q = perWait.find((p) => p.waitId === 'wait:unanswered_question:Q1');
check('Butterfly what-if days saved', q.daysSaved, 9);
check('Butterfly holds 4 tickets', story.WAITS[0].held.length, 4, 0);

// 4. Ranking: butterfly first.
const ranked = [...perWait].filter((p) => !story.WAITS.find((w) => w.id === p.waitId).parent).sort((a, b) => b.daysSaved - a.daysSaved);
console.log('\nRanking (root waits only):');
ranked.forEach((p, i) => console.log(`  #${i + 1} ${p.waitId}  saves ${p.daysSaved}d  chain=[${p.chain.join(', ')}]`));
check('Butterfly is ranked #1', ranked[0].waitId === 'wait:unanswered_question:Q1' ? 1 : 0, 1, 0);

// 5. Noise wait (long review on PAY-12) saves 0.
check('Long review on PAY-12 saves nothing', perWait.find((p) => p.waitId === 'wait:review_wait:R12').daysSaved, 0, 0.1);

// 6. Red herrings: the P1 Safari bug and QA itself did not delay the release.
const noBug = simulate({ ...story, ISSUES: story.ISSUES.map((i) => (i.key === 'PAY-28' ? { ...i, work: 0, review: 0 } : i)) });
check('Red herring P1 bug PAY-28 saves nothing', round1(base.endDay - noBug.endDay), 0, 0.1);
const qa = base.issues.get('PAY-25');
check('QA took its planned 3 days', round1(qa.done - qa.start), 3, 0);

// 7. Per-issue timeline printout (handy when editing the story).
console.log('\nIssue schedule (actual history):');
for (const [key, r] of base.issues) {
  console.log(`  ${key.padEnd(7)} start ${String(round1(r.start)).padStart(5)}  review ${String(round1(r.reviewStart)).padStart(5)}  done ${String(round1(r.done)).padStart(5)}`);
}

console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll story checks passed.');
process.exit(failed ? 1 : 0);
