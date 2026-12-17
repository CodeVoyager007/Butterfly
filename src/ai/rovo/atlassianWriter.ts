/**
 * The only two writes Butterfly makes: one Jira issue and one Confluence page, both from Rovo
 * CREATE actions, both run AS THE USER (asUser), so the user's own permissions apply.
 * Rovo shows the user a confirmation card before a CREATE action runs.
 *
 * Kept behind an interface so tests use a fake writer and never touch a real site.
 */
import api, { route } from '@forge/api';

/** Atlassian Document Format document (Jira description). */
export type AdfDoc = Record<string, unknown>;

export interface CreatedThing {
  id: string;
  key?: string;
  url: string;
}

export interface AtlassianWriter {
  createIssue(input: {
    projectKey: string;
    summary: string;
    description: AdfDoc;
    labels: string[];
  }): Promise<CreatedThing>;
  createPage(input: { spaceKey: string; title: string; storageBody: string }): Promise<CreatedThing>;
}

export class AtlassianWriteError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'AtlassianWriteError';
  }
}

async function failText(res: { status: number; text(): Promise<string> }): Promise<string> {
  try {
    return (await res.text()).slice(0, 300);
  } catch {
    return '';
  }
}

/** Real writer for Forge. Needs scopes write:jira-work, read:space:confluence, write:page:confluence. */
export function forgeWriter(): AtlassianWriter {
  return {
    async createIssue({ projectKey, summary, description, labels }) {
      const typeId = await pickIssueTypeId(projectKey);
      const res = await api.asUser().requestJira(route`/rest/api/3/issue`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fields: {
            project: { key: projectKey },
            issuetype: typeId ? { id: typeId } : { name: 'Task' },
            summary,
            description,
            labels,
          },
        }),
      });
      if (!res.ok) {
        throw new AtlassianWriteError(`Jira create issue failed (${res.status}): ${await failText(res)}`, res.status);
      }
      const body = (await res.json()) as { id: string; key: string; self: string };
      const base = body.self.split('/rest/')[0];
      return { id: body.id, key: body.key, url: `${base}/browse/${body.key}` };
    },

    async createPage({ spaceKey, title, storageBody }) {
      const spaceRes = await api
        .asUser()
        .requestConfluence(route`/wiki/api/v2/spaces?keys=${spaceKey}&limit=1`, {
          headers: { Accept: 'application/json' },
        });
      if (!spaceRes.ok) {
        throw new AtlassianWriteError(`Confluence space lookup failed (${spaceRes.status})`, spaceRes.status);
      }
      const spaces = (await spaceRes.json()) as { results: Array<{ id: string }> };
      const spaceId = spaces.results?.[0]?.id;
      if (!spaceId) throw new AtlassianWriteError(`No Confluence space with key ${spaceKey}`, 404);

      const res = await api.asUser().requestConfluence(route`/wiki/api/v2/pages`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          spaceId,
          status: 'current',
          title,
          body: { representation: 'storage', value: storageBody },
        }),
      });
      if (!res.ok) {
        throw new AtlassianWriteError(`Confluence create page failed (${res.status}): ${await failText(res)}`, res.status);
      }
      const page = (await res.json()) as { id: string; _links?: { base?: string; webui?: string } };
      const url = `${page._links?.base ?? ''}${page._links?.webui ?? `/pages/viewpage.action?pageId=${page.id}`}`;
      return { id: page.id, url };
    },
  };
}

/** Prefer "Task", then any non-subtask type. undefined = let Jira try the name "Task". */
async function pickIssueTypeId(projectKey: string): Promise<string | undefined> {
  try {
    const res = await api
      .asUser()
      .requestJira(route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes`, {
        headers: { Accept: 'application/json' },
      });
    if (!res.ok) return undefined;
    const body = (await res.json()) as {
      issueTypes?: Array<{ id: string; name: string; subtask?: boolean }>;
      values?: Array<{ id: string; name: string; subtask?: boolean }>;
    };
    const types = (body.issueTypes ?? body.values ?? []).filter((t) => !t.subtask);
    return (types.find((t) => t.name.toLowerCase() === 'task') ?? types[0])?.id;
  } catch {
    return undefined;
  }
}
