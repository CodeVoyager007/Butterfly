// Reference scheduler for the demo story.
//
// It replays the story as a simple schedule: each issue starts when its dependencies are done and
// no wait holds it, then spends `work` days In Progress and `review` days In Review.
// Removing a wait (and its chained children) and re-running gives the "what if" days saved.
//
// This is NOT the production algorithm (Faria Mustaqim's works from raw Jira events). It is the oracle:
// on the demo fixture, the production algorithm must give the same days (±0.5).

export function simulate(story, removedWaitIds = []) {
  const removed = new Set(removedWaitIds);
  // Remove chained children of removed waits too.
  let changed = true;
  while (changed) {
    changed = false;
    for (const w of story.WAITS) {
      if (w.parent && removed.has(w.parent) && !removed.has(w.id)) {
        removed.add(w.id);
        changed = true;
      }
    }
  }
  const active = story.WAITS.filter((w) => !removed.has(w.id));
  const byKey = new Map(story.ISSUES.map((i) => [i.key, i]));
  const result = new Map(); // key → { start, reviewStart, firstDone, done, reworkStart? }

  const visiting = new Set();
  function plan(key) {
    if (result.has(key)) return result.get(key);
    if (visiting.has(key)) throw new Error(`Dependency cycle at ${key}`);
    visiting.add(key);
    const issue = byKey.get(key);
    if (!issue) throw new Error(`Unknown issue ${key}`);

    let start = issue.earliest ?? 0;
    for (const d of issue.deps ?? []) start = Math.max(start, plan(d).done);
    if (issue.anchor) start = Math.max(start, plan(issue.anchor.key).start + issue.anchor.offset);

    let extraReview = 0;
    let rework = 0;
    for (const w of active) {
      if (!w.held.includes(key)) continue;
      // A held issue cannot make progress until the wait ends.
      if (w.effect === 'hold') start = Math.max(start, w.endDay);
      if (w.effect === 'extraReview') extraReview += w.extraDays;
      if (w.effect === 'rework') rework += w.extraDays;
    }
    const reviewStart = start + issue.work;
    const firstDone = reviewStart + issue.review + extraReview;
    const done = firstDone + rework;
    const r = { start, reviewStart, reviewEnd: firstDone, firstDone, done, rework, extraReview };
    visiting.delete(key);
    result.set(key, r);
    return r;
  }

  for (const i of story.ISSUES) plan(i.key);
  const endDay = Math.max(...[...result.values()].map((r) => r.done));
  return { issues: result, endDay, removed: [...removed] };
}

/** Days saved by removing each root wait (a wait with no parent), plus red herring issues. */
export function whatIfAll(story) {
  const base = simulate(story);
  const roots = story.WAITS.filter((w) => !w.parent);
  const perWait = story.WAITS.map((w) => {
    const s = simulate(story, [w.id]);
    return { waitId: w.id, daysSaved: round1(base.endDay - s.endDay), chain: s.removed.filter((id) => id !== w.id) };
  });
  return { base, roots, perWait };
}

export const round1 = (n) => Math.round(n * 10) / 10;
