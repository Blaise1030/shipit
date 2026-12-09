// shipit.yml: the factory's settings, read once at start (restart to change them).
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";

/** Model names pass through as written; buildkit validates them. */
export interface Models { build?: string; review?: string }

export interface Labels { ready: string; blocked: string; building: string; inReview: string }

export interface RepoConfig { github: string; path: string; models?: Models }

export interface FactoryConfig {
  pollIntervalSeconds: number;
  concurrency: number;
  /** Fractions allowed (tests use 0.02). */
  runTimeoutMinutes: number;
  budgetUsd?: number;
  worktreeRoot: string;
  logDir: string;
  models: Models;
  labels: Labels;
  allowedTools: string[];
  repos: RepoConfig[];
}

export type LoadResult = { ok: true; config: FactoryConfig } | { ok: false; errors: string[] };

export const DEFAULT_CONFIG_PATH = "~/.shipit/shipit.yml";

const DEFAULT_LABELS: Labels = {
  ready: "factory:ready",
  blocked: "factory:blocked",
  building: "factory:building",
  inReview: "factory:in-review",
};

// Decision 3 in the spec: widened per repo in shipit.yml when needed.
const DEFAULT_ALLOWED_TOOLS = ["Read", "Edit", "Write", "Glob", "Grep", "Agent", "Skill", "Bash(git:*)", "Bash(gh:*)", "Bash(node:*)", "Bash(npm:*)", "Bash(npx:*)"];

/** `~` or `~/…` → under the home directory. */
export function expandHome(path: string): string {
  if (path === "~") return homedir();
  if (path.startsWith("~/")) return join(homedir(), path.slice(2));
  return path;
}

// Happy path only: field validation with paths (F5.2) comes in a later slice.
export function loadConfig(path: string): LoadResult {
  let raw: Record<string, unknown>;
  try {
    raw = (parse(readFileSync(expandHome(path), "utf8")) ?? {}) as Record<string, unknown>;
  } catch (err) {
    return { ok: false, errors: [`${path}: ${(err as Error).message}`] };
  }
  const repos = (raw.repos ?? []) as RepoConfig[];
  const config: FactoryConfig = {
    pollIntervalSeconds: (raw.pollIntervalSeconds as number | undefined) ?? 60,
    concurrency: (raw.concurrency as number | undefined) ?? 3,
    runTimeoutMinutes: (raw.runTimeoutMinutes as number | undefined) ?? 90,
    worktreeRoot: expandHome((raw.worktreeRoot as string | undefined) ?? "~/.shipit/worktrees"),
    logDir: expandHome((raw.logDir as string | undefined) ?? "~/.shipit/logs"),
    models: (raw.models as Models | undefined) ?? {},
    labels: { ...DEFAULT_LABELS, ...(raw.labels as Partial<Labels> | undefined) },
    allowedTools: (raw.allowedTools as string[] | undefined) ?? DEFAULT_ALLOWED_TOOLS,
    repos: repos.map((r) => ({ ...r, path: expandHome(r.path) })),
  };
  if (raw.budgetUsd !== undefined) config.budgetUsd = raw.budgetUsd as number;
  return { ok: true, config };
}
