// adfocus: AdFoc.us API v2 for JavaScript and TypeScript (Node 18+ and modern browsers, the built-in fetch, no
// dependencies). One file on purpose: the GitHub Action keeps a copy of it so it can live in a repository of its own,
// and a test there checks the two are the same.
//
// What the API does is written in its OpenAPI file (https://adfoc.us/api/v2/openapi.json); the names,
// fields and error codes here are the same ones. The key is read from the `apiKey` option or ADFOCUS_API_KEY, sent in
// the X-API-Key header only, and never logged or put in an error message.
export const VERSION = "0.1.0";
/* ---------- errors ---------- */
/**
 * Every failure: `code` is the API's own error code (bad_url, rate_limited, missing_scope, ...) or one of the SDK's:
 * missing_key, bad_key (before anything is sent), network_error, timeout, not_json, insecure_address. `status` is the
 * HTTP status, 0 when no answer came.
 */
export class AdFocusError extends Error {
    status;
    code;
    /** seconds AdFoc.us asked to wait (429), or null */
    retryAfter;
    constructor(status, code, message, retryAfter = null) {
        super(message);
        this.name = "AdFocusError";
        this.status = status;
        this.code = code;
        this.retryAfter = retryAfter;
    }
}
export const DEFAULT_BASE_URL = "https://adfoc.us";
const KEY_RE = /^afk_[A-Za-z0-9_-]{43}$/;
const RETRY_STATUS = new Set([429, 500, 502, 503, 504]);
const processEnv = () => globalThis.process?.env ?? {};
const inBrowser = () => typeof globalThis.document !== "undefined";
/** The site's address without a trailing /api/v2 or slash; only https, except this computer (for tests). */
export function siteAddress(raw) {
    let u;
    try {
        u = new URL(raw.trim());
    }
    catch {
        throw new AdFocusError(0, "insecure_address", `"${raw.slice(0, 100)}" is not a web address.`);
    }
    const local = u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname === "[::1]";
    if (u.protocol !== "https:" && !(u.protocol === "http:" && local))
        throw new AdFocusError(0, "insecure_address", "The address must start with https:// so the key is never sent in the open.");
    if (u.username || u.password)
        throw new AdFocusError(0, "insecure_address", "Give the test site's password as gate (or ADFOCUS_GATE), not in the address.");
    return `${u.origin}${u.pathname.replace(/\/+$/, "").replace(/\/api\/v2$/, "")}`;
}
/** Seconds from a Retry-After header (a number of seconds or a date), or null. */
export function retryAfterOf(h, now = Date.now()) {
    if (h === null || h.trim() === "")
        return null;
    if (/^\d+$/.test(h.trim()))
        return Number(h.trim());
    const at = Date.parse(h);
    return Number.isNaN(at) ? null : Math.max(0, Math.ceil((at - now) / 1000));
}
export class AdFocus {
    baseUrl;
    maxRetries;
    maxRetryWait;
    timeout;
    /** the RateLimit-* headers of the last answer, or null before the first */
    lastRateLimit = null;
    // private fields: console.log(client) and JSON.stringify(client) never show the key
    #key;
    #gate;
    #fetch;
    #sleep;
    #ua;
    links;
    constructor(options = {}) {
        const env = processEnv();
        this.baseUrl = siteAddress(options.baseUrl ?? env.ADFOCUS_BASE_URL ?? DEFAULT_BASE_URL);
        this.#key = (options.apiKey ?? env.ADFOCUS_API_KEY)?.trim() || undefined;
        this.#gate = options.gate ?? (env.ADFOCUS_GATE || undefined);
        this.maxRetries = Math.max(0, Math.floor(options.maxRetries ?? 3));
        this.maxRetryWait = Math.max(0, options.maxRetryWait ?? 60);
        this.timeout = Math.max(1, options.timeout ?? 30000);
        const f = options.fetch ?? globalThis.fetch;
        if (typeof f !== "function")
            throw new Error("No fetch here: use Node 18 or newer, or pass the fetch option.");
        this.#fetch = f.bind(globalThis);
        this.#sleep = options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
        this.#ua = options.userAgent ?? `adfocus-js/${VERSION}`;
        this.links = {
            list: (p = {}) => this.#call("GET", "/links", { q: p.q, site: p.site, filter: p.filter, sort: p.sort, dir: p.dir, page: p.page }),
            all: (p = {}) => this.#all(p),
            get: (id) => this.#call("GET", `/links/${encodeURIComponent(String(id))}`),
            create: (url) => this.#call("POST", "/links", undefined, { url }),
        };
    }
    /** True when a key was given (the option or ADFOCUS_API_KEY). */
    get hasKey() {
        return this.#key !== undefined;
    }
    /** Who this key belongs to: the account, the key's name and what it may do, the limits and the site. */
    me() {
        return this.#call("GET", "/me");
    }
    /** Money and views for a range (today unless asked), the same days just before, a row per period, and with `by` a breakdown. */
    earnings(params = {}) {
        const p = params;
        return this.#call("GET", "/earnings", { range: p.range, from: p.from, to: p.to, group: p.group, by: p.by, sort: p.sort, dir: p.dir, page: p.page });
    }
    /** Make a link and get its short address: the same as links.create. */
    shorten(url) {
        return this.links.create(url);
    }
    /** The OpenAPI file that describes every request (no key needed). */
    openapi() {
        return this.#call("GET", "/openapi.json", undefined, undefined, false);
    }
    toJSON() {
        return { baseUrl: this.baseUrl, hasKey: this.hasKey };
    }
    async *#all(p) {
        for (let page = 1;; page++) {
            const r = await this.links.list({ ...p, page });
            yield* r.data;
            if (!r.has_more || !r.data.length)
                return;
        }
    }
    async #call(method, path, query, body, needKey = true) {
        if (needKey) {
            if (!this.#key)
                throw new AdFocusError(0, "missing_key", "No API key: pass apiKey or set ADFOCUS_API_KEY. Make one under Tools in your AdFoc.us dashboard.");
            if (!KEY_RE.test(this.#key))
                throw new AdFocusError(0, "bad_key", "That is not an AdFoc.us API key. Keys start with afk_.");
        }
        const u = new URL(`${this.baseUrl}/api/v2${path}`);
        for (const [k, v] of Object.entries(query ?? {}))
            if (v !== undefined && v !== "")
                u.searchParams.set(k, String(v));
        const headers = { Accept: "application/json" };
        if (needKey && this.#key)
            headers["X-API-Key"] = this.#key;
        // the test site's password gate uses Authorization, which is why the key always goes in X-API-Key
        if (this.#gate)
            headers.Authorization = `Basic ${btoa(this.#gate)}`;
        if (!inBrowser())
            headers["User-Agent"] = this.#ua;
        if (body !== undefined)
            headers["Content-Type"] = "application/json";
        const payload = body === undefined ? undefined : JSON.stringify(body);
        for (let attempt = 0;; attempt++) {
            let res;
            try {
                // never follow a redirect: fetch keeps X-API-Key on a redirect to another site
                res = await this.#fetch(u, { method, headers, body: payload, redirect: "error", signal: AbortSignal.timeout(this.timeout) });
            }
            catch (e) {
                const timedOut = e.name === "TimeoutError";
                const err = new AdFocusError(0, timedOut ? "timeout" : "network_error", timedOut ? `AdFoc.us did not answer within ${Math.round(this.timeout / 1000)} seconds.` : "Could not reach AdFoc.us. Check the connection and try again.");
                const wait = this.#backoff(attempt, null);
                if (attempt < this.maxRetries && wait !== null) {
                    await this.#sleep(wait * 1000);
                    continue;
                }
                throw err;
            }
            const limit = res.headers.get("RateLimit-Limit");
            if (limit !== null)
                this.lastRateLimit = { limit: Number(limit), remaining: Number(res.headers.get("RateLimit-Remaining") ?? 0), reset: Number(res.headers.get("RateLimit-Reset") ?? 0) };
            const text = await res.text();
            let parsed;
            try {
                parsed = text === "" ? null : JSON.parse(text);
            }
            catch {
                parsed = undefined;
            }
            if (res.ok && parsed !== undefined)
                return parsed;
            const after = retryAfterOf(res.headers.get("Retry-After"));
            const apiErr = parsed?.error;
            const err = apiErr && typeof apiErr.code === "string"
                ? new AdFocusError(res.status, apiErr.code, typeof apiErr.message === "string" ? apiErr.message : apiErr.code, after)
                : res.ok
                    ? new AdFocusError(res.status, "not_json", `AdFoc.us answered ${res.status} without JSON.`)
                    : new AdFocusError(res.status, res.status === 401 && this.#gate ? "bad_gate" : res.status >= 500 ? "server_error" : "not_json", res.status === 401 && this.#gate ? "The test site's password was refused (gate or ADFOCUS_GATE)." : `AdFoc.us answered ${res.status} without JSON.`, after);
            if (RETRY_STATUS.has(res.status) && attempt < this.maxRetries) {
                const wait = this.#backoff(attempt, after);
                if (wait !== null) {
                    await this.#sleep(wait * 1000);
                    continue;
                }
            }
            throw err;
        }
    }
    /** Seconds to wait before the next try: Retry-After when sent, else 0.5, 1, 2, 4 ... (at most 8) with a little
     *  jitter; null when Retry-After asks for longer than maxRetryWait. */
    #backoff(attempt, retryAfter) {
        if (retryAfter !== null)
            return retryAfter > this.maxRetryWait ? null : retryAfter;
        const base = Math.min(8, 0.5 * 2 ** attempt);
        return Math.min(this.maxRetryWait, base * (0.75 + Math.random() * 0.5));
    }
}
/** A client: `new AdFocus(options)`. */
export const createClient = (options) => new AdFocus(options);
