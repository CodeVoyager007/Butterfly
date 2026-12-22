# Butterfly

**Find the moment a release slipped, then replay what could have changed.**

Category — Apps for Software Teams

Bonus — Best Agents

## The problem

A release ships late. The board shows testing finished last, so the retrospective focuses on QA. But what if four tickets had stopped moving weeks earlier because nobody answered a question about refund approval?

## What we built

Butterfly reconstructs a release from Jira and linked Confluence history. A team can replay the board, inspect a ranked wait, open its evidence and estimate how delivery changes when that wait is removed.

In the included Payments example, the team waited six days for a decision. The delay also caused rework. Removing the wait and recalculating its dependency chain reduces the estimated delay from 11.4 days to 2.0 days. The team can compare that result with a review delay, then carry a concrete action into its retrospective.

## How it works

A Forge Custom UI project page hosts the React and Three.js replay. A resolver starts an asynchronous analysis job. Forge KVS holds timelines, findings and learned wait patterns. Forge LLM helps label discussions and explain findings. Scheduling code computes the time impact. The estimate depends on recorded history and inferred dependencies, so the interface links back to evidence for human review.

The Forge issue panel surfaces relevant warnings. An hourly trigger checks watched projects for patterns seen in prior releases. Publishing a retrospective requires confirmation and Confluence access.

## Best Agents

Butterfly's Forge Rovo agent can retrieve release findings and live risks, then offer a follow-up Jira ticket or a Confluence retrospective. Its actions use the stored analysis and evidence links. Write actions use the requesting user's Atlassian permissions. The standalone sample illustrates the conversation with prepared answers. Test the connected agent separately in Rovo.

## Demo and credits

The [captioned walkthrough](submission/Butterfly-walkthrough.mp4) uses the built-in sample. [Judge instructions](judges.md) explain how to reproduce it or test a connected version. [Architecture diagram](diagrams/00-devpost-architecture.png).

“Blue Morpho Butterfly” by [vinish.dev](https://vinish.dev/free-3d-models/) is licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Butterfly adapts its orientation, lighting, scale and motion for the release replay.
