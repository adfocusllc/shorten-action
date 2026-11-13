// What the action does: an AdFoc.us link for each file of a release (or the ones matching `files`), and for any other
// address in `urls`; the links in the job's outputs and summary, and with add-to-release-notes in the release's notes.
// The same address always gives back the same link, so a job run again makes no second link and the notes block is
// replaced, never added twice. Everything it needs comes in through `env` and `io`, so the tests run it whole.
import { AdFocus, AdFocusError } from "./adfocus.js";
import { gitHub, GitHubError } from "./github.js";
export const VERSION = "0.1.0";
export const START = "<!-- adfocus-links:start -->";
export const END = "<!-- adfocus-links:end -->";
/** An input as GitHub hands it over: INPUT_<NAME>, upper case, spaces as underscores. */
export const input = (env, name) => (env[`INPUT_${name.replace(/ /g, "_").toUpperCase()}`] ?? "").trim();
/** A list input: one a line or comma separated, blanks left out. */
export const list = (v) => v
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean);
/** A file name pattern: * is any run of characters, ? one character; a pattern starting with ! leaves names out. */
export function globTest(pattern) {
    const re = new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`);
    return (name) => re.test(name);
}
export function pick(names, patterns) {
    const take = patterns.filter((p) => !p.startsWith("!")).map(globTest);
    const leave = patterns
        .filter((p) => p.startsWith("!"))
        .map((p) => globTest(p.slice(1)));
    return names.filter((n) => (take.length ? take.some((t) => t(n)) : true) && !leave.some((l) => l(n)));
}
/** The release notes with the links block put in: the old block replaced, or the new one added at the end. */
export function withLinks(body, heading, made) {
    const lines = made.map((m) => `- [${m.name.replace(/([[\]])/g, "\\$1")}](${m.short_url})`);
    const block = [START, `**${heading}**`, "", ...lines, END].join("\n");
    const at = body.indexOf(START);
    const end = body.indexOf(END);
    if (at >= 0 && end > at)
        return body.slice(0, at) + block + body.slice(end + END.length);
    return body.trim() ? `${body.trimEnd()}\n\n${block}\n` : `${block}\n`;
}
/** A random end marker for a multi-line output, which no value can contain. */
const marker = () => `ADFOCUS_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
async function setOutput(io, name, value) {
    const file = io.env.GITHUB_OUTPUT;
    if (!file)
        return io.log(`${name}: ${value}`);
    const m = marker();
    await io.appendFile(file, `${name}<<${m}\n${value}\n${m}\n`);
}
const cmd = (io, kind, text) => io.log(`::${kind}::${text.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A")}`);
async function findRelease(io, gh, tag) {
    let event = {};
    if (io.env.GITHUB_EVENT_PATH) {
        try {
            event = JSON.parse(await io.readFile(io.env.GITHUB_EVENT_PATH));
        }
        catch {
            event = {};
        }
    }
    const isPrivate = event.repository?.private === true;
    // read it again rather than trust the event: files are often added to a release after it is published
    if (tag) {
        try {
            return { release: await gh.releaseByTag(tag), isPrivate };
        }
        catch (e) {
            if (e instanceof GitHubError && e.status === 404)
                throw new Error(`No published release has the tag ${tag}.`, { cause: e });
            throw e;
        }
    }
    if (typeof event.release?.id === "number")
        return { release: await gh.release(event.release.id), isPrivate };
    const ref = io.env.GITHUB_REF ?? "";
    if (ref.startsWith("refs/tags/")) {
        try {
            return { release: await gh.releaseByTag(ref.slice("refs/tags/".length)), isPrivate };
        }
        catch (e) {
            // a tag pushed without a release: only the addresses in urls, if any
            if (e instanceof GitHubError && e.status === 404)
                return { release: null, isPrivate };
            throw e;
        }
    }
    return { release: null, isPrivate };
}
/** Runs the action; the exit code (0 done, 1 failed). */
export async function run(io) {
    const key = input(io.env, "api-key");
    // GitHub hides a secret in the log by itself; a key given another way is hidden here before anything is written
    if (key)
        io.log(`::add-mask::${key}`);
    try {
        if (!key)
            throw new Error("api-key is empty. Add your AdFoc.us key as a repository secret and pass it: api-key: ${{ secrets.ADFOCUS_API_KEY }}");
        const patterns = list(input(io.env, "files") || "*");
        const urls = list(input(io.env, "urls"));
        const tag = input(io.env, "tag");
        const notes = input(io.env, "add-to-release-notes").toLowerCase() === "true";
        const heading = input(io.env, "release-notes-heading") || "Downloads";
        const adfocus = new AdFocus({ apiKey: key, baseUrl: input(io.env, "base-url") || undefined, userAgent: `adfocus-github-action/${VERSION}`, fetch: io.fetch, sleep: io.sleep });
        const gh = gitHub({ api: io.env.GITHUB_API_URL ?? "https://api.github.com", repo: io.env.GITHUB_REPOSITORY ?? "", token: input(io.env, "github-token"), userAgent: `adfocus-github-action/${VERSION}`, fetch: io.fetch });
        const { release, isPrivate } = await findRelease(io, gh, tag);
        if (!release && !urls.length)
            throw new Error("No release to read: run this on a release (on: release) or a tag push, or give tag or urls.");
        if (notes && !release)
            throw new Error("add-to-release-notes needs a release: run this on a release, or give tag.");
        const todo = [];
        if (release) {
            const names = pick(release.assets.map((a) => a.name), patterns);
            if (!names.length)
                throw new Error(release.assets.length ? `None of the release's ${release.assets.length} files matches files: ${patterns.join(", ")}.` : `The release ${release.tag_name} has no files yet. Run this after the step that uploads them.`);
            if (isPrivate)
                cmd(io, "warning", "This repository is private, so visitors cannot download its release files. The links are made all the same.");
            for (const n of names) {
                const a = release.assets.find((x) => x.name === n);
                if (a)
                    todo.push({ name: a.name, url: a.browser_download_url });
            }
        }
        // an address's name is its file name when it ends in one (your-mod-1.4.0.jar), else the whole address
        for (const u of urls) {
            const last = u.split(/[?#]/)[0]?.split("/").pop() ?? "";
            todo.push({ name: /\.[a-z0-9]{1,8}$/i.test(last) ? last : u, url: u });
        }
        const made = [];
        let refused = 0;
        for (const t of todo) {
            try {
                const r = await adfocus.links.create(t.url);
                made.push({ name: t.name, url: t.url, short_url: r.link.short_url, existed: r.existed });
                io.log(`${t.name}: ${r.link.short_url}${r.existed ? " (you had this link already)" : ""}`);
            }
            catch (e) {
                // a refused address is named and the rest go on; a key problem or an outage stops at once
                if (!(e instanceof AdFocusError) || e.status === 0 || e.status === 401 || e.status === 403 || e.status === 429 || e.status >= 500)
                    throw e;
                refused++;
                cmd(io, "error", `${t.name}: ${e.message}`);
            }
        }
        if (notes && release && made.length) {
            const body = withLinks(release.body ?? "", heading, made);
            if (body !== (release.body ?? "")) {
                try {
                    await gh.setNotes(release.id, body);
                    io.log(`Added ${made.length} ${made.length === 1 ? "link" : "links"} to the notes of ${release.tag_name}.`);
                }
                catch (e) {
                    if (e instanceof GitHubError && (e.status === 403 || e.status === 404))
                        throw new Error(`Could not write the release notes (${e.message}). Give the job permission: permissions: contents: write`, { cause: e });
                    throw e;
                }
            }
        }
        await setOutput(io, "links", JSON.stringify(made));
        await setOutput(io, "short-urls", made.map((m) => m.short_url).join("\n"));
        await setOutput(io, "short-url", made[0]?.short_url ?? "");
        if (io.env.GITHUB_STEP_SUMMARY && made.length)
            await io.appendFile(io.env.GITHUB_STEP_SUMMARY, ["### AdFoc.us links", "", "| File | Short link |", "|---|---|", ...made.map((m) => `| ${m.name.replace(/\|/g, "\\|")} | ${m.short_url} |`), ""].join("\n") + "\n");
        if (refused) {
            cmd(io, "error", `${refused} of ${todo.length} ${todo.length === 1 ? "address was" : "addresses were"} refused by AdFoc.us.`);
            return 1;
        }
        return 0;
    }
    catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        cmd(io, "error", key ? msg.split(key).join("***") : msg);
        return 1;
    }
}
