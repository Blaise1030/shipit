// End-to-end harness for shipit-factory: a temp git repo with a bare `origin`,
// fake `gh` and `claude` first on PATH, and `shipit-factory` linked the way
// `npm link` would. Every fake records each call to <root>/calls/<name>.jsonl.
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const PACKAGE_DIR = resolve(fileURLToPath(import.meta.url), "../../..");

/** The file package.json's `bin` names for shipit-factory: the one `npm link` puts on PATH. */
function cliFromPackageBin(): string {
  const pkg = JSON.parse(readFileSync(join(PACKAGE_DIR, "package.json"), "utf8")) as { bin?: Record<string, string> };
  const target = pkg.bin?.["shipit-factory"];
  if (!target) throw new Error("package.json has no bin entry for shipit-factory");
  return resolve(PACKAGE_DIR, target);
}

export interface Call { argv: string[]; cwd: string }
export interface RunOutput { code: number | null; stdout: string; stderr: string }

export interface Harness {
  root: string;
  /** Local clone with one commit on `main`, pushed to `origin`. */
  repo: string;
  /** Bare repository the clone pushes to. */
  origin: string;
  /** Isolated HOME, so nothing reads or writes the real ~/.shipit. */
  home: string;
  env: NodeJS.ProcessEnv;
  /** Runs `shipit-factory <args>` from the temp repo. */
  run(args: string[]): RunOutput;
  /** Runs any command with the harness PATH and HOME, from the temp repo. */
  exec(cmd: string, args: string[]): RunOutput;
  /** Calls the fake `name` received, in order. */
  calls(name: "gh" | "claude"): Call[];
  cleanup(): void;
}

// A stub for now: it records its call and exits 0. Later slices give it fixtures.
function fakeScript(name: string, callsDir: string): string {
  const log = JSON.stringify(join(callsDir, `${name}.jsonl`));
  return `#!/usr/bin/env node
require("node:fs").appendFileSync(${log}, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd() }) + "\\n");
`;
}

/**
 * The caller's environment minus anything that points gh or git elsewhere: GH_* and
 * GITHUB_* (tokens, hosts), and GIT_* (GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE… are set
 * inside git hooks and would aim every git command at the caller's repo). Git config
 * is the harness's own, never the developer's.
 */
function isolatedEnv(): NodeJS.ProcessEnv {
  const kept = Object.entries(process.env).filter(([key]) => !/^(GH_|GITHUB_|GIT_)/.test(key));
  return { ...Object.fromEntries(kept), GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
}

function git(cwd: string, args: string[]): string {
  return execFileSync("git", ["-c", "user.name=factory-e2e", "-c", "user.email=factory-e2e@example.invalid", "-c", "commit.gpgsign=false", "-c", "init.defaultBranch=main", ...args], {
    cwd,
    encoding: "utf8",
    env: isolatedEnv(),
  });
}

export function createHarness(): Harness {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "shipit-factory-e2e-")));
  const origin = join(root, "origin.git");
  const repo = join(root, "repo");
  const home = join(root, "home");
  const binDir = join(root, "bin");
  const callsDir = join(root, "calls");
  for (const dir of [repo, home, binDir, callsDir]) mkdirSync(dir);

  git(root, ["init", "--bare", "-b", "main", origin]);
  git(repo, ["init", "-b", "main"]);
  writeFileSync(join(repo, "README.md"), "# fixture\n");
  git(repo, ["add", "README.md"]);
  git(repo, ["commit", "-m", "init"]);
  git(repo, ["remote", "add", "origin", origin]);
  git(repo, ["push", "-q", "-u", "origin", "main"]);

  for (const name of ["gh", "claude"]) {
    const path = join(binDir, name);
    writeFileSync(path, fakeScript(name, callsDir));
    chmodSync(path, 0o755);
  }
  symlinkSync(cliFromPackageBin(), join(binDir, "shipit-factory"));

  // The isolated environment, with the fakes first on PATH and a throwaway HOME.
  const env: NodeJS.ProcessEnv = {
    ...isolatedEnv(),
    PATH: `${binDir}${delimiter}${process.env.PATH ?? ""}`,
    HOME: home,
  };

  const exec = (cmd: string, args: string[]): RunOutput => {
    const r = spawnSync(cmd, args, { cwd: repo, env, encoding: "utf8" });
    // A command that can't start (missing, not executable) is a failed run, not a crash.
    if (r.error) return { code: null, stdout: "", stderr: String(r.error) };
    return { code: r.status, stdout: r.stdout, stderr: r.stderr };
  };

  return {
    root,
    repo,
    origin,
    home,
    env,
    run: (args) => exec("shipit-factory", args),
    exec,
    calls(name) {
      const file = join(callsDir, `${name}.jsonl`);
      if (!existsSync(file)) return [];
      return readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line) as Call);
    },
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}
