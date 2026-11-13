// The action run whole against a stand-in for both AdFoc.us (POST /api/v2/links) and GitHub's releases API on this
// computer, with the runner's files in a temporary folder. Nothing reaches adfoc.us or GitHub.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { appendFile, readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { END, pick, run, START, VERSION, withLinks, type Io } from "../src/run.ts";

const KEY = `afk_${"K".repeat(43)}`;
const TOKEN = "ghs_example_token";

interface Seen {
  method: string;
  path: string;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

let server: Server;
let base = "";
const seen: Seen[] = [];
const made = new Map<string, string>();
let release: { id: number; tag_name: string; name: string; body: string | null; draft: boolean; html_url: string; assets: { name: string; browser_download_url: string; size: number }[] };
let notesAllowed = true;

function freshRelease() {
  const asset = (name: string) => ({ name, browser_download_url: `https://github.com/you/your-mod/releases/download/v1.4.0/${name}`, size: 1000 });
  release = { id: 77, tag_name: "v1.4.0", name: "1.4.0", body: "Fixed the crash on start.", draft: false, html_url: "https://github.com/you/your-mod/releases/tag/v1.4.0", assets: ["your-mod-1.4.0.jar", "your-mod-1.4.0-sources.jar", "checksums.txt"].map(asset) };
}

beforeAll(async () => {
  server = createServer((req, res) => {
    const parts: Buffer[] = [];
    req.on("data", (p: Buffer) => parts.push(p));
    req.on("end", () => {
      const body = Buffer.concat(parts).toString("utf8");
      const path = new URL(req.url ?? "/", "http://x").pathname;
      seen.push({ method: req.method ?? "", path, headers: req.headers, body });
      const send = (status: number, v: unknown) => {
        res.writeHead(status, { "Content-Type": "application/json", ...(path.startsWith("/api/v2") ? { "RateLimit-Limit": "30", "RateLimit-Remaining": "29", "RateLimit-Reset": "1" } : {}) });
        res.end(JSON.stringify(v));
      };
      if (path === "/api/v2/links" && req.method === "POST") {
        if (req.headers["x-api-key"] !== KEY) return send(401, { error: { code: "bad_key", message: "No AdFoc.us account has this key." } });
        const url = (JSON.parse(body) as { url: string }).url;
        if (url.includes("linkvertise")) return send(400, { error: { code: "bad_url", message: "That address is on an ad link site." } });
        const had = made.get(url);
        const code = had ?? `x${2000 + made.size}`;
        made.set(url, code);
        return send(had ? 200 : 201, { link: { id: Number(code.slice(1)), code, short_url: `https://adfoc.us/${code}`, destination: url, name: null, site: "github.com", created_at: "2026-11-12T08:00:00Z", blocked: false, today: { views: 0, earned: 0 }, all_time: { views: 0, earned: 0 } }, existed: Boolean(had) });
      }
      if (req.headers.authorization !== `Bearer ${TOKEN}`) return send(401, { message: "Bad credentials" });
      if (path === "/repos/you/your-mod/releases/77" && req.method === "GET") return send(200, release);
      if (path === "/repos/you/your-mod/releases/tags/v1.4.0" && req.method === "GET") return send(200, release);
      if (path.startsWith("/repos/you/your-mod/releases/tags/")) return send(404, { message: "Not Found" });
      if (path === "/repos/you/your-mod/releases/77" && req.method === "PATCH") {
        if (!notesAllowed) return send(403, { message: "Resource not accessible by integration" });
        release.body = (JSON.parse(body) as { body: string }).body;
        return send(200, release);
      }
      return send(404, { message: "Not Found" });
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

let dir: string;
let logs: string[];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "adfocus-action-"));
  logs = [];
  seen.length = 0;
  made.clear();
  notesAllowed = true;
  freshRelease();
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function io(inputs: Record<string, string>, env: Record<string, string> = {}, event: unknown = { release: { id: 77 }, repository: { private: false } }): Io {
  writeFileSync(join(dir, "event.json"), JSON.stringify(event));
  writeFileSync(join(dir, "output"), "");
  writeFileSync(join(dir, "summary"), "");
  const all: Record<string, string> = {
    "api-key": KEY,
    files: "*",
    urls: "",
    tag: "",
    "add-to-release-notes": "false",
    "release-notes-heading": "Downloads",
    "github-token": TOKEN,
    "base-url": base,
    ...inputs,
  };
  return {
    env: {
      ...Object.fromEntries(Object.entries(all).map(([k, v]) => [`INPUT_${k.toUpperCase()}`, v])),
      GITHUB_API_URL: base,
      GITHUB_REPOSITORY: "you/your-mod",
      GITHUB_EVENT_PATH: join(dir, "event.json"),
      GITHUB_OUTPUT: join(dir, "output"),
      GITHUB_STEP_SUMMARY: join(dir, "summary"),
      GITHUB_REF: "refs/tags/v1.4.0",
      ...env,
    },
    readFile: (p) => readFile(p, "utf8"),
    appendFile: (p, t) => appendFile(p, t, "utf8"),
    log: (l) => logs.push(l),
    sleep: async () => {},
  };
}

/** GitHub's output file read back: name -> value. */
function outputs(): Record<string, string> {
  const text = readFileSync(join(dir, "output"), "utf8");
  const out: Record<string, string> = {};
  for (const m of text.matchAll(/^([a-z-]+)<<(\S+)\n([\s\S]*?)\n\2$/gm)) out[m[1] as string] = m[3] as string;
  return out;
}

describe("on a release", () => {
  it("makes a link for each matching file and puts them in the outputs and the summary", async () => {
    const code = await run(io({ files: "*.jar\n!*-sources.jar" }));
    expect(code).toBe(0);
    const o = outputs();
    expect(JSON.parse(o.links ?? "")).toEqual([{ name: "your-mod-1.4.0.jar", url: "https://github.com/you/your-mod/releases/download/v1.4.0/your-mod-1.4.0.jar", short_url: "https://adfoc.us/x2000", existed: false }]);
    expect(o["short-url"]).toBe("https://adfoc.us/x2000");
    expect(o["short-urls"]).toBe("https://adfoc.us/x2000");
    expect(readFileSync(join(dir, "summary"), "utf8")).toContain("| your-mod-1.4.0.jar | https://adfoc.us/x2000 |");
    const post = seen.find((s) => s.path === "/api/v2/links");
    expect(post?.headers["x-api-key"]).toBe(KEY);
    expect(post?.headers["user-agent"]).toBe(`adfocus-github-action/${VERSION}`);
  });

  it("reads the release again by its id (files are often added after it is published)", async () => {
    await run(io({}));
    expect(seen[0]).toMatchObject({ method: "GET", path: "/repos/you/your-mod/releases/77" });
    expect(seen[0]?.headers.authorization).toBe(`Bearer ${TOKEN}`);
  });

  it("adds the links to the notes once; a second run replaces them and makes no new link", async () => {
    expect(await run(io({ files: "*.jar", "add-to-release-notes": "true" }))).toBe(0);
    const first = release.body ?? "";
    expect(first.startsWith("Fixed the crash on start.\n\n")).toBe(true);
    expect(first).toContain(`${START}\n**Downloads**\n\n- [your-mod-1.4.0.jar](https://adfoc.us/x2000)\n- [your-mod-1.4.0-sources.jar](https://adfoc.us/x2001)\n${END}`);
    expect(await run(io({ files: "*.jar", "add-to-release-notes": "true" }))).toBe(0);
    expect(release.body).toBe(first);
    expect(made.size).toBe(2);
    expect(JSON.parse(outputs().links ?? "")[0].existed).toBe(true);
  });

  it("says which permission is missing when it may not write the notes", async () => {
    notesAllowed = false;
    expect(await run(io({ "add-to-release-notes": "true" }))).toBe(1);
    expect(logs.join("\n")).toMatch(/::error::.*permissions: contents: write/);
  });

  it("finds the release by tag on a tag push, or by the tag input", async () => {
    expect(await run(io({}, {}, {}))).toBe(0);
    expect(seen[0]?.path).toBe("/repos/you/your-mod/releases/tags/v1.4.0");
    seen.length = 0;
    expect(await run(io({ tag: "v9.9.9" }, {}, {}))).toBe(1);
    expect(logs.join("\n")).toContain("No published release has the tag v9.9.9.");
  });

  it("fails plainly when no file matches, or the release has none yet", async () => {
    expect(await run(io({ files: "*.zip" }))).toBe(1);
    expect(logs.join("\n")).toContain("None of the release's 3 files matches files: *.zip.");
    release.assets = [];
    expect(await run(io({}))).toBe(1);
    expect(logs.join("\n")).toContain("has no files yet");
  });

  it("warns that a private repository's files cannot be downloaded", async () => {
    await run(io({ files: "*.jar" }, {}, { release: { id: 77 }, repository: { private: true } }));
    expect(logs.some((l) => l.startsWith("::warning::This repository is private"))).toBe(true);
  });
});

describe("addresses of its own", () => {
  it("makes links for urls without a release; a refused one is named and fails the step", async () => {
    const code = await run(io({ urls: "https://cdn.example.com/a.zip\nhttps://linkvertise.com/1" }, { GITHUB_REF: "refs/heads/main" }, {}));
    expect(code).toBe(1);
    expect(JSON.parse(outputs().links ?? "")).toHaveLength(1);
    expect(logs).toContain("::error::https://linkvertise.com/1: That address is on an ad link site.");
    expect(seen.every((s) => !s.path.startsWith("/repos/"))).toBe(true);
  });
});

describe("the key", () => {
  it("is hidden in the log first, and never written in it", async () => {
    await run(io({ "base-url": "http://not-allowed.example" }));
    expect(logs[0]).toBe(`::add-mask::${KEY}`);
    expect(logs.slice(1).join("\n")).not.toContain(KEY);
    expect(logs.join("\n")).toMatch(/::error::The address must start with https/);
  });

  it("an empty key stops before anything is sent", async () => {
    expect(await run(io({ "api-key": "" }))).toBe(1);
    expect(seen).toHaveLength(0);
    expect(logs.join("\n")).toContain("secrets.ADFOCUS_API_KEY");
  });

  it("a refused key stops at once", async () => {
    expect(await run(io({ "api-key": `afk_${"Z".repeat(43)}` }))).toBe(1);
    expect(seen.filter((s) => s.path === "/api/v2/links")).toHaveLength(1);
  });
});

describe("the parts", () => {
  it("picks files by pattern, leaving out ! ones", () => {
    expect(pick(["a.jar", "a-sources.jar", "b.zip"], ["*.jar", "!*-sources.jar"])).toEqual(["a.jar"]);
    expect(pick(["a.jar", "b.zip"], ["!*.zip"])).toEqual(["a.jar"]);
    expect(pick(["mod-1.0.jar"], ["mod-?.?.jar"])).toEqual(["mod-1.0.jar"]);
  });

  it("puts the block into empty notes and keeps text after an old block", () => {
    const one = [{ name: "a [b].jar", url: "u", short_url: "https://adfoc.us/x1", existed: false }];
    expect(withLinks("", "Downloads", one)).toBe(`${START}\n**Downloads**\n\n- [a \\[b\\].jar](https://adfoc.us/x1)\n${END}\n`);
    const old = `Notes\n\n${START}\nold\n${END}\n\nThanks`;
    expect(withLinks(old, "Get it", one)).toBe(`Notes\n\n${START}\n**Get it**\n\n- [a \\[b\\].jar](https://adfoc.us/x1)\n${END}\n\nThanks`);
  });

  it("keeps its copy of the SDK the same as kits/js (the action lives in a repository of its own later)", () => {
    const sdk = new URL("../../js/src/index.ts", import.meta.url);
    if (!existsSync(sdk)) return;
    expect(readFileSync(new URL("../src/adfocus.ts", import.meta.url), "utf8")).toBe(readFileSync(sdk, "utf8"));
  });

  it("the committed build runs as GitHub runs it: node dist/main.js", async () => {
    const env = io({ files: "*.jar\n!*-sources.jar" }).env as Record<string, string>;
    const code = await new Promise<number | null>((resolve) => {
      const p = spawn(process.execPath, [new URL("../dist/main.js", import.meta.url).pathname], { env: { PATH: process.env.PATH ?? "", ...env }, stdio: ["ignore", "pipe", "pipe"] });
      p.stdout.on("data", (d: Buffer) => logs.push(d.toString()));
      p.on("close", resolve);
    });
    expect(code, logs.join("")).toBe(0);
    expect(outputs()["short-url"]).toBe("https://adfoc.us/x2000");
  });

  it("names the built file action.yml runs, on Node 24", () => {
    const yml = readFileSync(new URL("../action.yml", import.meta.url), "utf8");
    expect(yml).toMatch(/using: node24\n\s+main: dist\/main\.js/);
    expect(existsSync(new URL("../dist/main.js", import.meta.url))).toBe(true);
  });
});
