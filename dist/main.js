// The action's start: run.ts with the runner's settings, files and log.
import { appendFile, readFile } from "node:fs/promises";
import { run } from "./run.js";
run({
    env: process.env,
    readFile: (p) => readFile(p, "utf8"),
    appendFile: (p, t) => appendFile(p, t, "utf8"),
    log: (line) => void process.stdout.write(`${line}\n`),
}).then((code) => {
    process.exitCode = code;
}, (e) => {
    process.stdout.write(`::error::${e instanceof Error ? e.message : String(e)}\n`);
    process.exitCode = 1;
});
