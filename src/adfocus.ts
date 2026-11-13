// adfocus: AdFoc.us API v2 for JavaScript and TypeScript (Node 18+ and modern browsers, the built-in fetch, no
// dependencies). One file on purpose: the GitHub Action keeps a copy of it so it can live in a repository of its own,
// and a test there checks the two are the same.
//
// What the API does is written in its OpenAPI file (https://adfoc.us/api/v2/openapi.json); the names,
// fields and error codes here are the same ones. The key is read from the `apiKey` option or ADFOCUS_API_KEY, sent in
// the X-API-Key header only, and never logged or put in an error message.

export const VERSION = "0.1.0";

/* ---------- what the API answers ---------- */

export type Scope = "read" | "links";
export type LinkFilter = "all" | "today" | "blocked";
export type LinkSort = "made" | "name" | "views_today" | "earned_today" | "views" | "earned";
export type Dir = "desc" | "asc";
export type Range = "today" | "yesterday" | "last7" | "last30" | "month" | "lastmonth" | "last90" | "thisyear" | "last12m" | "all" | "custom";
export type Group = "hour" | "day" | "week" | "month" | "year";
export type Breakdown = "link" | "country" | "device" | "browser" | "source" | "hour" | "referral";
export type BreakdownSort = "views" | "earned" | "name";

/** Views and US dollars (to 5 decimal places, as AdFoc.us records pay). */
export interface Counts {
  views: number;
  earned: number;
}

export interface Me {
  publisher: {
    id: number;
    name: string;
    /** YYYY-MM-DD */
    joined: string;
    payment_method: string | null;
    automatic_payments: boolean;
    links: number;
    views_all_time: number | null;
    earned_all_time: number | null;
  };
  key: { id: number; name: string; prefix: string; scopes: Scope[]; created_at: string; last_used_at: string | null };
  limits: { per_minute: number; at_once: number };
  /** the site this key works on: adfoc.us, or the test site's name */
  site: string;
}

export interface Link {
  id: number;
  code: string;
  short_url: string;
  destination: string;
  name: string | null;
  site: string;
  created_at: string;
  blocked: boolean;
  /** on the test site only: a link kept there, which does not open an ad page */
  staging?: boolean;
  today: Counts;
  all_time: Counts;
}

export interface LinkPage {
  data: Link[];
  page: number;
  per_page: number;
  total: number;
  has_more: boolean;
  query: { q: string; site: string; filter: LinkFilter; sort: LinkSort; dir: Dir };
  today: Counts;
  taken_at: string;
}

export interface LinkDetail extends Link {
  today_detail: {
    views: number;
    earned: number;
    views_per_minute_last_hour: number[];
    journey: { opened: number; saw: number; waited: number; went: number } | null;
    countries: { code: string; name: string; share: number }[];
    devices: { device: string; name: string; share: number }[];
    recent: { at: string; country: string; device: string; browser: string; from: string; earned: number }[];
  } | null;
  taken_at: string;
}

export interface Created {
  link: Link;
  /** true when you already had a link to exactly this address: you get that one back */
  existed: boolean;
}

export interface Earnings {
  timezone: string;
  range: { key: Range; from: string; to: string; days: number; label: string; ends_now: boolean };
  group: Group;
  groups: Group[];
  totals: Counts;
  before: { from: string; to: string; label: string; until: string | null; views: number; earned: number } | null;
  series: { period: string; label: string; views: number; earned: number }[];
  /** only when `by` was asked for */
  breakdown?: {
    by: Breakdown;
    rows: { key: string; name: string; detail?: string; views: number; earned: number }[];
    total_rows: number;
    page: number;
    per_page: number;
    sort: BreakdownSort;
    dir: Dir;
  } | null;
  taken_at: string;
}

export interface ListLinksParams {
  /** words in the address or the short code (100 characters at most) */
  q?: string;
  /** only links to this site, lower case, such as modrinth.com */
  site?: string;
  filter?: LinkFilter;
  sort?: LinkSort;
  dir?: Dir;
  page?: number;
}

export interface EarningsParams {
  range?: Range;
  /** YYYY-MM-DD, a Pacific day; with `to`, the range is custom */
  from?: string;
  to?: string;
  group?: Group;
  by?: Breakdown;
  sort?: BreakdownSort;
  dir?: Dir;
  page?: number;
}

/** The last RateLimit-* headers AdFoc.us sent: the bucket's size, what is left, and seconds until it is full. */
export interface RateLimitInfo {
  limit: number;
  remaining: number;
  reset: number;
}

/* ---------- errors ---------- */

/**
 * Every failure: `code` is the API's own error code (bad_url, rate_limited, missing_scope, ...) or one of the SDK's:
 * missing_key, bad_key (before anything is sent), network_error, timeout, not_json, insecure_address. `status` is the
 * HTTP status, 0 when no answer came.
 */
export class AdFocusError extends Error {
  readonly status: number;
  readonly code: string;
  /** seconds AdFoc.us asked to wait (429), or null */
  readonly retryAfter: number | null;
  constructor(status: number, code: string, message: string, retryAfter: number | null = null) {
    super(message);
    this.name = "AdFocusError";
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

/* ---------- the client ---------- */

export interface AdFocusOptions {
  /** an API key (afk_...); left out, ADFOCUS_API_KEY. Make one under Tools in your AdFoc.us dashboard. */
  apiKey?: string;
  /** the site, https://adfoc.us unless ADFOCUS_BASE_URL says otherwise */
  baseUrl?: string;
  /** the test site's password as user:password (sent as Authorization: Basic); left out, ADFOCUS_GATE */
  gate?: string;
  /** tries after the first when AdFoc.us is busy (429) or has a problem (5xx, no answer); 3 unless set */
  maxRetries?: number;
  /** the longest wait in seconds before a try; a longer Retry-After is not waited for (60 unless set) */
  maxRetryWait?: number;
  /** milliseconds one request may take, 30,000 unless set */
  timeout?: number;
  /** "adfocus-js/<version>" unless set (the CLI and the GitHub Action name themselves); browsers keep their own */
  userAgent?: string;
  fetch?: typeof fetch;
  /** for tests: how a wait is waited */
  sleep?: (ms: number) => Promise<void>;
}

export const DEFAULT_BASE_URL = "https://adfoc.us";
const KEY_RE = /^afk_[A-Za-z0-9_-]{43}$/;
const RETRY_STATUS = new Set([429, 500, 502, 503, 504]);

type Env = Record<string, string | undefined>;
const processEnv = (): Env => (globalThis as { process?: { env?: Env } }).process?.env ?? {};
const inBrowser = () => typeof (globalThis as { document?: unknown }).document !== "undefined";

/** The site's address without a trailing /api/v2 or slash; only https, except this computer (for tests). */
export function siteAddress(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new AdFocusError(0, "insecure_address", `"${raw.slice(0, 100)}" is not a web address.`);
  }
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname === "[::1]";
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) throw new AdFocusError(0, "insecure_address", "The address must start with https:// so the key is never sent in the open.");
  if (u.username || u.password) throw new AdFocusError(0, "insecure_address", "Give the test site's password as gate (or ADFOCUS_GATE), not in the address.");
  return `${u.origin}${u.pathname.replace(/\/+$/, "").replace(/\/api\/v2$/, "")}`;
}

/** Seconds from a Retry-After header (a number of seconds or a date), or null. */
export function retryAfterOf(h: string | null, now = Date.now()): number | null {
  if (h === null || h.trim() === "") return null;
  if (/^\d+$/.test(h.trim())) return Number(h.trim());
  const at = Date.parse(h);
  return Number.isNaN(at) ? null : Math.max(0, Math.ceil((at - now) / 1000));
}

type Query = Record<string, string | number | undefined>;

export class AdFocus {
  readonly baseUrl: string;
  readonly maxRetries: number;
  readonly maxRetryWait: number;
  readonly timeout: number;
  /** the RateLimit-* headers of the last answer, or null before the first */
  lastRateLimit: RateLimitInfo | null = null;
  // private fields: console.log(client) and JSON.stringify(client) never show the key
  readonly #key: string | undefined;
  readonly #gate: string | undefined;
  readonly #fetch: typeof fetch;
  readonly #sleep: (ms: number) => Promise<void>;
  readonly #ua: string;

  readonly links: {
    /** One page of your links (50 a page), newest first unless sorted otherwise. */
    list: (params?: ListLinksParams) => Promise<LinkPage>;
    /** Every link, page after page (the newest-first list goes 2,000 pages deep, a sorted or searched one 200). */
    all: (params?: Omit<ListLinksParams, "page">) => AsyncGenerator<Link>;
    /** One link with today's numbers. Another publisher's link is not_found, as one that does not exist. */
    get: (id: number) => Promise<LinkDetail>;
    /** Make a link (a key that can create links). The same address gives back the link you have (existed: true). */
    create: (url: string) => Promise<Created>;
  };

  constructor(options: AdFocusOptions = {}) {
    const env = processEnv();
    this.baseUrl = siteAddress(options.baseUrl ?? env.ADFOCUS_BASE_URL ?? DEFAULT_BASE_URL);
    this.#key = (options.apiKey ?? env.ADFOCUS_API_KEY)?.trim() || undefined;
    this.#gate = options.gate ?? (env.ADFOCUS_GATE || undefined);
    this.maxRetries = Math.max(0, Math.floor(options.maxRetries ?? 3));
    this.maxRetryWait = Math.max(0, options.maxRetryWait ?? 60);
    this.timeout = Math.max(1, options.timeout ?? 30000);
    const f = options.fetch ?? globalThis.fetch;
    if (typeof f !== "function") throw new Error("No fetch here: use Node 18 or newer, or pass the fetch option.");
    this.#fetch = f.bind(globalThis);
    this.#sleep = options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.#ua = options.userAgent ?? `adfocus-js/${VERSION}`;
    this.links = {
      list: (p = {}) => this.#call<LinkPage>("GET", "/links", { q: p.q, site: p.site, filter: p.filter, sort: p.sort, dir: p.dir, page: p.page }),
      all: (p = {}) => this.#all(p),
      get: (id) => this.#call<LinkDetail>("GET", `/links/${encodeURIComponent(String(id))}`),
      create: (url) => this.#call<Created>("POST", "/links", undefined, { url }),
    };
  }

  /** True when a key was given (the option or ADFOCUS_API_KEY). */
  get hasKey(): boolean {
    return this.#key !== undefined;
  }

  /** Who this key belongs to: the account, the key's name and what it may do, the limits and the site. */
  me(): Promise<Me> {
    return this.#call<Me>("GET", "/me");
  }

  /** Money and views for a range (today unless asked), the same days just before, a row per period, and with `by` a breakdown. */
  earnings(params: EarningsParams = {}): Promise<Earnings> {
    const p = params;
    return this.#call<Earnings>("GET", "/earnings", { range: p.range, from: p.from, to: p.to, group: p.group, by: p.by, sort: p.sort, dir: p.dir, page: p.page });
  }

  /** Make a link and get its short address: the same as links.create. */
  shorten(url: string): Promise<Created> {
    return this.links.create(url);
  }

  /** The OpenAPI file that describes every request (no key needed). */
  openapi(): Promise<Record<string, unknown>> {
    return this.#call<Record<string, unknown>>("GET", "/openapi.json", undefined, undefined, false);
  }

  toJSON() {
    return { baseUrl: this.baseUrl, hasKey: this.hasKey };
  }

  async *#all(p: Omit<ListLinksParams, "page">): AsyncGenerator<Link> {
    for (let page = 1; ; page++) {
      const r = await this.links.list({ ...p, page });
      yield* r.data;
      if (!r.has_more || !r.data.length) return;
    }
  }

  async #call<T>(method: "GET" | "POST", path: string, query?: Query, body?: unknown, needKey = true): Promise<T> {
    if (needKey) {
      if (!this.#key) throw new AdFocusError(0, "missing_key", "No API key: pass apiKey or set ADFOCUS_API_KEY. Make one under Tools in your AdFoc.us dashboard.");
      if (!KEY_RE.test(this.#key)) throw new AdFocusError(0, "bad_key", "That is not an AdFoc.us API key. Keys start with afk_.");
    }
    const u = new URL(`${this.baseUrl}/api/v2${path}`);
    for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined && v !== "") u.searchParams.set(k, String(v));
    const headers: Record<string, string> = { Accept: "application/json" };
    if (needKey && this.#key) headers["X-API-Key"] = this.#key;
    // the test site's password gate uses Authorization, which is why the key always goes in X-API-Key
    if (this.#gate) headers.Authorization = `Basic ${btoa(this.#gate)}`;
    if (!inBrowser()) headers["User-Agent"] = this.#ua;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const payload = body === undefined ? undefined : JSON.stringify(body);

    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        // never follow a redirect: fetch keeps X-API-Key on a redirect to another site
        res = await this.#fetch(u, { method, headers, body: payload, redirect: "error", signal: AbortSignal.timeout(this.timeout) });
      } catch (e) {
        const timedOut = (e as { name?: string }).name === "TimeoutError";
        const err = new AdFocusError(0, timedOut ? "timeout" : "network_error", timedOut ? `AdFoc.us did not answer within ${Math.round(this.timeout / 1000)} seconds.` : "Could not reach AdFoc.us. Check the connection and try again.");
        const wait = this.#backoff(attempt, null);
        if (attempt < this.maxRetries && wait !== null) {
          await this.#sleep(wait * 1000);
          continue;
        }
        throw err;
      }
      const limit = res.headers.get("RateLimit-Limit");
      if (limit !== null) this.lastRateLimit = { limit: Number(limit), remaining: Number(res.headers.get("RateLimit-Remaining") ?? 0), reset: Number(res.headers.get("RateLimit-Reset") ?? 0) };
      const text = await res.text();
      let parsed: unknown;
      try {
        parsed = text === "" ? null : JSON.parse(text);
      } catch {
        parsed = undefined;
      }
      if (res.ok && parsed !== undefined) return parsed as T;
      const after = retryAfterOf(res.headers.get("Retry-After"));
      const apiErr = (parsed as { error?: { code?: unknown; message?: unknown } } | undefined)?.error;
      const err =
        apiErr && typeof apiErr.code === "string"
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
  #backoff(attempt: number, retryAfter: number | null): number | null {
    if (retryAfter !== null) return retryAfter > this.maxRetryWait ? null : retryAfter;
    const base = Math.min(8, 0.5 * 2 ** attempt);
    return Math.min(this.maxRetryWait, base * (0.75 + Math.random() * 0.5));
  }
}

/** A client: `new AdFocus(options)`. */
export const createClient = (options?: AdFocusOptions) => new AdFocus(options);
