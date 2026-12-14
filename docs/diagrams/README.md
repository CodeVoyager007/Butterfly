# Diagrams

Images exported from the Mermaid diagrams in [architecture.md](../architecture.md) and
[workflow.md](../workflow.md). The `.md` files are the source; these are for Devpost, slides and the video.

| File | What | Use |
| --- | --- | --- |
| `00-devpost-architecture.png` | Simple architecture (source: `00-devpost-architecture.mmd`) | **Devpost architecture image**, video |
| `01-system-architecture` | Full system architecture | Team reference |
| `02-analysis-pipeline` | Analysis sequence (queue, KVS, LLM) | Team reference |
| `03-data-contracts` | Shared types | Team reference |
| `04-ai-labeling-flow` | AI labelling + numbers guard | Devpost "how we built it" |
| `05-rovo-agent` | Rovo agent + human approval | Devpost (Rovo bonus) |
| `06-watch-mode` | Watch mode | Devpost |
| `07-user-journey` | User journey | Devpost, video |
| `08-never-again` | Live warning flow | Team reference |
| `09-team-handoffs` | Who hands what to whom | Team |
| `10-day-by-day` | Gantt plan | Team |
| `11-git-flow-main` | Daily Git routine (everyone pushes to `main`) | Team |

Each diagram comes as `.svg` (sharp at any size) and `.png` (2–3x scale).

## Re-export after changing a diagram

```bash
npm i -g @mermaid-js/mermaid-cli
mmdc -i docs/diagrams/00-devpost-architecture.mmd -o docs/diagrams/00-devpost-architecture.png -s 3 -b white
```

For diagrams inside the `.md` files: paste the block into <https://mermaid.live> and download the image,
keeping the same file name.
