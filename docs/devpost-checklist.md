# Codegeist release checklist

[Rules](https://codegeist2026.devpost.com/rules) · [Forge distribution](https://developer.atlassian.com/platform/forge/distribute-your-apps/) · [Judge instructions](judges.md) · [Submission copy](devpost.md)

## Local verification

- [x] Production frontend build, TypeScript, lint, backend tests and fixture checks.
- [x] Offline AI label and answer matching checks. These only exercise the local mock.
- [x] Production bundle exercised against local handlers with simulated Forge services.
- [x] Sample release works without a seeded project. Live Jira is separate.
- [x] Development web trigger removed from manifest. Offline manifest validation passed.
- [x] [Overview](submission/overview.jpg), [Replay](submission/replay.jpg), [Findings](submission/evidence.jpg), [What if](submission/scenario.jpg), [sample answer](submission/answer.jpg), [source](submission/source.jpg), [retro](submission/retro.jpg) and [architecture](diagrams/00-devpost-architecture.png).

- [x] [Local captioned walkthrough](submission/Butterfly-walkthrough.mp4) using the offline sample.

## Connected acceptance checks

- [ ] Authenticate the Forge CLI with the registered app contributor account. Run `forge lint` and `forge install list`. Confirm the correct app and environment.
- [ ] Run `npm run build -w static/frontend` before `forge deploy -e development`. Install or upgrade on a test site with Jira and Confluence. Review consent and app access.
- [ ] Follow [both test paths](judges.md). Check a real queued analysis, Forge LLM labels, source visibility, the native Rovo agent, a disposable follow-up ticket, cancel and confirm of a test retro page and one scheduled Watch cycle. Verify results in Forge logs. Remove test records only with the site owner's permission.
- [ ] Deploy the verified version to production. Enable sharing in the developer console, generate an installation link and repeat the judge path on a second site. Supply the link on Devpost.
- [ ] Confirm team eligibility, IP rights and consent to publish. Check the video for private data. Upload a public English YouTube walkthrough under five minutes. Include the model credit from the submission copy.
- [ ] Add the video URL, installation link, English instructions and description. Select Apps for Software Teams and Best Agents if applicable. Confirm submission before December 22, 2026 at 12 PM Pacific time.
