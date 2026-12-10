#!/usr/bin/env node
// shipit-factory: the CLI (docs/specs/2026-12-10-factory-loop.md).
import { constants } from "node:os";
import { fileURLToPath } from "node:url";
import { configStamp, DEFAULT_CONFIG_PATH, expandHome, loadConfig } from "./config.ts";
import { createGitHub } from "./github.ts";
import { createFactory, runLoop, startupReport } from "./poll.ts";
import { submitRequest } from "./intake.ts";
import { checkRepos, createMissingLabels } from "./repoHealth.ts";
import { startRun } from "./runner.ts";
import { newToken, startServer, uiLine } from "./server.ts";
import { attachStatus, claimStatus, releaseStatus, statusCommand, statusPath } from "./status.ts";
import { ensureWorktree, fetchDefaultTip, readAtCommit } from "./worktree.ts";

/** The built UI: `npm install` in factory/ runs `build:ui`, which writes it here. */
const UI_DIR = fileURLToPath(new URL("../ui/dist", import.meta.url));

const HELP = `Usage:
  shipit-factory start [--config <path>] [--max-polls <n>]
      Watch the repos in shipit.yml and build ready issues with /buildkit.
      Serves a local UI and prints its URL (UI: http://127.0.0.1:<port>/#token=…).
  shipit-factory status
      Show each repo's running, queued, blocked and in-review issues.
  shipit-factory labels [--config <path>]
      Create any missing factory labels in every watched repo.
  shipit-factory request --repo <owner/name> --title <title> [--build-model <model>] [--config <path>] <text>
      Open an issue labelled request in a watched repo, for the factory to build; prints its URL.

Options:
  -h, --help  Show this help.
`;

function fail(message: string): number {
  process.stderr.write(`${message}\n`);
  return 2;
}

async function start(args: string[]): Promise<number> {
  let configPath = DEFAULT_CONFIG_PATH;
  let maxPolls: number | undefined;
  for (let i = 0; i < args.length; i++) {
    const value = args[i + 1];
    if (args[i] === "--config" && value !== undefined) {
      configPath = value;
      i++;
    } else if (args[i] === "--max-polls" && value !== undefined && /^[1-9]\d*$/.test(value)) {
      maxPolls = Number(value);
      i++;
    } else {
      return fail(`shipit-factory start: bad argument '${args[i]}'\n\n${HELP}`);
    }
  }
  // Before the read: a change made after it is then one the first poll applies (F5.6).
  const stamp = configStamp(configPath);
  const loaded = loadConfig(configPath);
  if (!loaded.ok) {
    process.stderr.write(loaded.errors.map((e) => `${e}\n`).join(""));
    return 1;
  }
  // One factory at a time (F6.3): refuse before checking a repo or claiming anything.
  const claim = claimStatus(statusPath());
  if (!claim.ok) {
    process.stderr.write(`shipit-factory is already running (pid ${claim.pid}); see shipit-factory status\n`);
    return 1;
  }
  // Ctrl-C and SIGTERM skip `finally`: release the file first, or it names a pid the OS can reuse.
  let endSessions: (() => void) | undefined;
  const onSignal = (signal: NodeJS.Signals) => {
    endSessions?.();
    releaseStatus(claim.holder);
    // A tick later, so the close frames sent to the open Terminal pages leave first (F3.4).
    setTimeout(() => process.exit(128 + constants.signals[signal]), 100);
  };
  process.once("SIGINT", onSignal).once("SIGTERM", onSignal);
  try {
    const github = createGitHub();
    const factory = createFactory(loaded.config, {
      github,
      catalog: github,
      startRun,
      fetchDefaultTip,
      readAtCommit,
      ensureWorktree,
      log: (line) => process.stdout.write(`${line}\n`),
      warn: (line) => process.stderr.write(`${line}\n`),
    });
    factory.configPath = expandHome(configPath);
    factory.configStamp = stamp;
    attachStatus(factory, claim.holder);
    // F1.1: the UI and its API, before the first poll; the token is new on every start.
    // F1.5: a port that can't be used stops start here, before any repo is checked or issue claimed.
    const token = newToken();
    let ui: Awaited<ReturnType<typeof startServer>>;
    try {
      ui = await startServer(factory, { port: loaded.config.ui.port, token, uiDir: UI_DIR });
    } catch (err) {
      process.stderr.write(`${(err as Error).message}\n`);
      return 1;
    }
    endSessions = ui.endSessions;
    try {
      // F1.8: without a built UI, how to build it instead of the URL; the API is served either way.
      process.stdout.write(`${uiLine(ui.port, token, UI_DIR)}\n`);
      process.stdout.write(`${startupReport(loaded.config, await checkRepos(factory))}\n`);
      await runLoop(factory, { maxPolls, sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) });
    } finally {
      await ui.close();
    }
    return 0;
  } finally {
    process.off("SIGINT", onSignal).off("SIGTERM", onSignal);
    releaseStatus(claim.holder);
  }
}

/** `status`: what the running factory is doing, from the file its polls write. */
function status(args: string[]): number {
  if (args.length) return fail(`shipit-factory status: bad argument '${args[0]}'\n\n${HELP}`);
  const out = statusCommand(statusPath(), new Date());
  process.stdout.write(out.stdout);
  process.stderr.write(out.stderr);
  return out.code;
}

/** `labels`: creates the configured labels any watched repo lacks, printing each one created. */
async function labels(args: string[]): Promise<number> {
  let configPath = DEFAULT_CONFIG_PATH;
  if (args.length === 2 && args[0] === "--config") configPath = args[1]!;
  else if (args.length) return fail(`shipit-factory labels: bad argument '${args[0]}'\n\n${HELP}`);
  const loaded = loadConfig(configPath);
  if (!loaded.ok) {
    process.stderr.write(loaded.errors.map((e) => `${e}\n`).join(""));
    return 1;
  }
  const ok = await createMissingLabels(
    loaded.config,
    createGitHub(),
    (line) => process.stdout.write(`${line}\n`),
    (line) => process.stderr.write(`${line}\n`),
  );
  return ok ? 0 : 1;
}

/** `request`: opens a request issue in a watched repo (F1); nothing when the repo isn't watching. */
async function request(args: string[]): Promise<number> {
  let configPath = DEFAULT_CONFIG_PATH;
  const flags: Record<string, string> = {};
  const texts: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const flag = args[i]!;
    if (["--repo", "--title", "--build-model", "--config"].includes(flag)) {
      const value = args[++i];
      if (value === undefined || flag in flags) return fail(`shipit-factory request: bad argument '${flag}'\n\n${HELP}`);
      flags[flag] = value;
    } else if (flag === "--") {
      // Everything after -- is text, so a request can start with "-".
      texts.push(...args.slice(i + 1));
      break;
    } else if (flag.startsWith("-")) {
      return fail(`shipit-factory request: bad argument '${flag}'\n\n${HELP}`);
    } else {
      texts.push(flag);
    }
  }
  const repo = flags["--repo"];
  const title = flags["--title"];
  if (repo === undefined || title === undefined || texts.length !== 1) {
    return fail(`shipit-factory request: needs --repo, --title and one request text\n\n${HELP}`);
  }
  if (flags["--config"] !== undefined) configPath = flags["--config"];
  const loaded = loadConfig(configPath);
  if (!loaded.ok) {
    process.stderr.write(loaded.errors.map((e) => `${e}\n`).join(""));
    return 1;
  }
  const out = await submitRequest(
    loaded.config,
    { repo, title, text: texts[0]!, ...(flags["--build-model"] === undefined ? {} : { buildModel: flags["--build-model"] }) },
    { github: createGitHub(), fetchDefaultTip, readAtCommit },
  );
  if (!out.ok) {
    process.stderr.write(`shipit-factory request: ${out.reason}; nothing created\n`);
    return 1;
  }
  process.stdout.write(`${out.url}\n`);
  return 0;
}

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (command === undefined || command === "--help" || command === "-h" || command === "help") {
    process.stdout.write(HELP);
    return 0;
  }
  if (command === "start") return start(rest);
  if (command === "labels") return labels(rest);
  if (command === "status") return status(rest);
  if (command === "request") return request(rest);
  process.stderr.write(`shipit-factory: unknown command '${command}'\n\n${HELP}`);
  return 2;
}

process.exitCode = await main(process.argv.slice(2));
