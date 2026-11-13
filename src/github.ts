// The few GitHub calls the action needs: read a release (by id or tag) and write its notes. GITHUB_API_URL, so it works
// on GitHub Enterprise too; the job's own token.

export interface Asset {
  name: string;
  browser_download_url: string;
  size: number;
}

export interface Release {
  id: number;
  tag_name: string;
  name: string | null;
  body: string | null;
  draft: boolean;
  html_url: string;
  assets: Asset[];
}

export class GitHubError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "GitHubError";
    this.status = status;
  }
}

export interface GitHubOptions {
  api: string;
  repo: string;
  token: string;
  userAgent: string;
  fetch?: typeof fetch;
}

export function gitHub(o: GitHubOptions) {
  const f = o.fetch ?? globalThis.fetch;
  const call = async <T>(method: "GET" | "PATCH", path: string, body?: unknown): Promise<T> => {
    const headers: Record<string, string> = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": o.userAgent };
    if (o.token) headers.Authorization = `Bearer ${o.token}`;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const res = await f(`${o.api.replace(/\/+$/, "")}/repos/${o.repo}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30000) });
    const text = await res.text();
    if (!res.ok) {
      let why: string;
      try {
        why = String((JSON.parse(text) as { message?: unknown }).message ?? "");
      } catch {
        why = text.slice(0, 200);
      }
      throw new GitHubError(res.status, `GitHub answered ${res.status}${why ? `: ${why}` : ""}`);
    }
    return JSON.parse(text) as T;
  };
  return {
    release: (id: number) => call<Release>("GET", `/releases/${id}`),
    releaseByTag: (tag: string) => call<Release>("GET", `/releases/tags/${encodeURIComponent(tag)}`),
    setNotes: (id: number, body: string) => call<Release>("PATCH", `/releases/${id}`, { body }),
  };
}
