#!/usr/bin/env node
// shipit-factory: the CLI (docs/specs/2026-12-10-factory-loop.md).
import { constants } from "node:os";
import { DEFAULT_CONFIG_PATH, loadConfig } from "./config.ts";
import { createGitHub } from "./github.ts";
import { createFactory, runLoop, startupReport } from "./poll.ts";
import { checkRepos, createMissingLabels } from "./repoHealth.ts";
import { startRun } from "./runner.ts";
import { attachStatus, claimStatus, releaseStatus, statusCommand, statusPath } from "./status.ts";
import { ensureWorktree, fetchDefaultTip, readAtCommit } from "./worktree.ts";

const HELP = `Usage:
  shipit-factory start [--config <path>] [--max-polls <n>]
      Watch the repos in shipit.yml and build ready issues with /buildkit.
  shipit-factory status
      Show each repo's running, queued, blocked and in-review issues.
  shipit-factory labels [--config <path>]
      Create any missing factory labels in every watched repo.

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
  const onSignal = (signal: NodeJS.Signals) => {
    releaseStatus(claim.holder);
    process.exit(128 + constants.signals[signal]);
  };
  process.once("SIGINT", onSignal).once("SIGTERM", onSignal);
  try {
    const factory = createFactory(loaded.config, {
      github: createGitHub(),
      startRun,
      fetchDefaultTip,
      readAtCommit,
      ensureWorktree,
      log: (line) => process.stdout.write(`${line}\n`),
      warn: (line) => process.stderr.write(`${line}\n`),
    });
    attachStatus(factory, claim.holder);
    process.stdout.write(`${startupReport(loaded.config, await checkRepos(factory))}\n`);
    await runLoop(factory, { maxPolls, sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) });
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

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (command === undefined || command === "--help" || command === "-h" || command === "help") {
    process.stdout.write(HELP);
    return 0;
  }
  if (command === "start") return start(rest);
  if (command === "labels") return labels(rest);
  if (command === "status") return status(rest);
  process.stderr.write(`shipit-factory: unknown command '${command}'\n\n${HELP}`);
  return 2;
}

process.exitCode = await main(process.argv.slice(2));
