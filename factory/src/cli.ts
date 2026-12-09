#!/usr/bin/env node
// shipit-factory: the CLI. Commands not built yet are filled in by later slices of
// docs/plans/2026-12-10-factory-loop.md.
import { DEFAULT_CONFIG_PATH, loadConfig } from "./config.ts";
import { createGitHub } from "./github.ts";
import { createFactory, runLoop, startupReport } from "./poll.ts";
import { checkRepos, createMissingLabels } from "./repoHealth.ts";
import { startRun } from "./runner.ts";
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

const COMMANDS = new Set(["start", "status", "labels"]);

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
  const factory = createFactory(loaded.config, {
    github: createGitHub(),
    startRun,
    fetchDefaultTip,
    readAtCommit,
    ensureWorktree,
    log: (line) => process.stdout.write(`${line}\n`),
    warn: (line) => process.stderr.write(`${line}\n`),
  });
  process.stdout.write(`${startupReport(loaded.config, await checkRepos(factory))}\n`);
  await runLoop(factory, { maxPolls, sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) });
  return 0;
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
  try {
    await createMissingLabels(loaded.config, createGitHub(), (line) => process.stdout.write(`${line}\n`));
  } catch (err) {
    process.stderr.write(`shipit-factory labels: ${(err as Error).message}\n`);
    return 1;
  }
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
  if (COMMANDS.has(command)) {
    process.stderr.write(`shipit-factory ${command}: not implemented yet\n`);
    return 1;
  }
  process.stderr.write(`shipit-factory: unknown command '${command}'\n\n${HELP}`);
  return 2;
}

process.exitCode = await main(process.argv.slice(2));
