// The few GitHub calls the action needs: read a release (by id or tag) and write its notes. GITHUB_API_URL, so it works
// on GitHub Enterprise too; the job's own token.
export class GitHubError extends Error {
    status;
    constructor(status, message) {
        super(message);
        this.name = "GitHubError";
        this.status = status;
    }
}
export function gitHub(o) {
    const f = o.fetch ?? globalThis.fetch;
    const call = async (method, path, body) => {
        const headers = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": o.userAgent };
        if (o.token)
            headers.Authorization = `Bearer ${o.token}`;
        if (body !== undefined)
            headers["Content-Type"] = "application/json";
        const res = await f(`${o.api.replace(/\/+$/, "")}/repos/${o.repo}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30000) });
        const text = await res.text();
        if (!res.ok) {
            let why;
            try {
                why = String(JSON.parse(text).message ?? "");
            }
            catch {
                why = text.slice(0, 200);
            }
            throw new GitHubError(res.status, `GitHub answered ${res.status}${why ? `: ${why}` : ""}`);
        }
        return JSON.parse(text);
    };
    return {
        release: (id) => call("GET", `/releases/${id}`),
        releaseByTag: (tag) => call("GET", `/releases/tags/${encodeURIComponent(tag)}`),
        setNotes: (id, body) => call("PATCH", `/releases/${id}`, { body }),
    };
}
