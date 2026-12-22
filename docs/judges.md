# Test Butterfly in Jira

Use the Forge installation link supplied with the submission. A site administrator installs Butterfly on a Jira Cloud test site. Include Confluence on the same site for publishing and linked page history. Use a test project whose data can be shared with the app. The project page is the starting point.

## Two-minute sample

1. Open **Butterfly** from a Jira project. Choose **Explore sample release**. This works even if the project has no versions. The sample runs locally with bundled history, prepared findings and example answers. It never writes to Jira or Confluence.
2. On **Overview**, compare **Actual** and **What if?**. PAY v2.3 shipped on December 4 against a November 23 target. The estimate moves to November 25.
3. Select **Replay release**, pause and move the slider. On **Findings**, open the first wait. A day-three question held up four tickets. The evidence links jump to the matching events. Use **2D view** if 3D rendering is unavailable.
4. In **What if**, select the unanswered question and calculate the scenario. The delay falls from 11.4 to 2.0 days. Try a review wait to compare. These are estimates, not promises of delivery.
5. In **Ask Rovo**, choose the first sample question and open the second citation to inspect the answer on PAY-8.
6. Open **Retro** and copy the draft. Publishing is intentionally disabled in the sample. **Return to Jira** restores the connected project.

## Connected test

- Select a Jira version with dated issues, changes and comments. If none exist, create a version, assign issues via Fix Version, add a target date and record status transitions. Reload Butterfly to discover new versions. **Refresh** reruns analysis of the selected version. A small or uneventful version may legitimately have no findings.
- Open a finding and check its Jira or Confluence evidence with a user who has access. The in-app answer panel summarizes stored results. To test the actual Forge agent, open Rovo in an enabled workspace and select the Butterfly agent. Ask why a named version in your project slipped. Verify that the citations refer to your own site.
- Optional write test on a disposable project only. In **Retro**, select **Publish in Confluence**, supply a writable space key, then cancel. No page should exist. Repeat and confirm once. Follow **Open in Confluence**. Leaving the key blank uses the configured default (PAYDOCS unless overridden). Repeating a completed publish as the same user returns the saved page for that release and space.
- An administrator can enable **Watch mode alerts** in Settings. The scheduled job runs hourly. Use an active release with a recurring wait and an analyzed historical version. Open Butterfly on the affected Jira issue to inspect that issue's warnings. A clean issue can have no warnings.
- If consent or a product permission is missing, ask a site administrator to check installation and access. The sample remains independent of live history. For a stale release, refresh after the current job completes.
