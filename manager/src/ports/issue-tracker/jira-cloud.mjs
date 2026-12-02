import { httpJson } from "../http.mjs";

function requireCreds(env) {
  const baseUrl = env.JIRA_BASE_URL;
  const email = env.JIRA_EMAIL;
  const token = env.JIRA_API_TOKEN;
  if (!baseUrl || !email || !token) {
    throw new Error(
      'Jira issue tracker enabled but JIRA_BASE_URL / JIRA_EMAIL / JIRA_API_TOKEN are incomplete; set them or remove "jira" from defaults.issueTrackers',
    );
  }
  return {
    baseUrl: baseUrl.replace(/\/$/, ""),
    auth: Buffer.from(`${email}:${token}`).toString("base64"),
  };
}

function mapIssue(raw) {
  return {
    key: raw.key,
    title: raw.fields?.summary ?? raw.key,
    description:
      typeof raw.fields?.description === "string"
        ? raw.fields.description
        : raw.fields?.description?.content
          ? JSON.stringify(raw.fields.description)
          : "",
    version: String(raw.fields?.updated ?? raw.id ?? "1"),
    status: raw.fields?.status?.name,
    assignee: raw.fields?.assignee?.emailAddress ?? raw.fields?.assignee?.displayName,
    comments: [],
    tracker: "jira",
  };
}

/**
 * Jira Cloud REST adapter (Basic auth email + API token).
 */
export function createJiraCloudIssueTracker({
  baseUrl,
  email,
  apiToken,
  fetchImpl = fetch,
  env = process.env,
} = {}) {
  const creds =
    baseUrl && email && apiToken
      ? {
          baseUrl: baseUrl.replace(/\/$/, ""),
          auth: Buffer.from(`${email}:${apiToken}`).toString("base64"),
        }
      : requireCreds(env);

  const headers = {
    Authorization: `Basic ${creds.auth}`,
    Accept: "application/json",
  };

  async function api(path, opts = {}) {
    return httpJson(`${creds.baseUrl}${path}`, {
      ...opts,
      headers: { ...headers, ...opts.headers },
      fetchImpl,
    });
  }

  return {
    kind: "jira",
    async listAssigned() {
      const data = await api(`/rest/api/3/search`, {
        method: "POST",
        body: {
          jql: "assignee = currentUser() AND resolution = Unresolved ORDER BY updated DESC",
          maxResults: 50,
          fields: ["summary", "description", "status", "assignee", "updated"],
        },
      });
      return (data.issues ?? []).map(mapIssue);
    },

    async get(key) {
      try {
        const raw = await api(
          `/rest/api/3/issue/${encodeURIComponent(key)}?fields=summary,description,status,assignee,updated`,
        );
        return mapIssue(raw);
      } catch (err) {
        if (err.status === 404) return null;
        throw err;
      }
    },

    async comment(key, body) {
      const entry = await api(`/rest/api/3/issue/${encodeURIComponent(key)}/comment`, {
        method: "POST",
        body: {
          body: {
            type: "doc",
            version: 1,
            content: [
              {
                type: "paragraph",
                content: [{ type: "text", text: body }],
              },
            ],
          },
        },
      });
      return {
        id: String(entry.id),
        body,
        author: "jarvis",
        createdAt: entry.created,
      };
    },
  };
}

export function createJiraCloudIssueTrackerFactory({
  env = process.env,
  fetchImpl,
  apiBase,
} = {}) {
  return () =>
    createJiraCloudIssueTracker({
      env,
      fetchImpl,
      baseUrl: apiBase ?? env.JIRA_BASE_URL,
      email: env.JIRA_EMAIL,
      apiToken: env.JIRA_API_TOKEN,
    });
}
