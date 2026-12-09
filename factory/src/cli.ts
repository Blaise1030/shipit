#!/usr/bin/env node
// shipit-factory: command skeleton. Each command is filled in by a later slice
// of docs/plans/2026-12-10-factory-loop.md.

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

function main(argv: string[]): number {
  const [command] = argv;
  if (command === undefined || command === "--help" || command === "-h" || command === "help") {
    process.stdout.write(HELP);
    return 0;
  }
  if (COMMANDS.has(command)) {
    process.stderr.write(`shipit-factory ${command}: not implemented yet\n`);
    return 1;
  }
  process.stderr.write(`shipit-factory: unknown command '${command}'\n\n${HELP}`);
  return 2;
}

process.exitCode = main(process.argv.slice(2));
