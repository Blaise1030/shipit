// shipit.yml: the factory's settings, read at start. A poll re-reads it when it changes and applies
// only the Settings fields (applySettings); every other field needs a restart. settings.ts edits the
// UI's part of it, checked with validate and duplicateLabels.
import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";
import { isModelName } from "./models.ts";

/** Model names: 1 to 64 of [A-Za-z0-9._-], checked at start (F1.4d). */
export interface Models { build?: string; review?: string }

/** Each label role's name on GitHub. request to changesRequested are a request's stages and gates (intake spec § The stages). */
export interface Labels {
  ready: string; blocked: string; building: string; inReview: string;
  request: string; spec: string; plan: string; tracking: string;
  question: string; answered: string; awaitingApproval: string; approved: string; changesRequested: string;
}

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
  /** The local UI (part 3): `port` 0 takes any free port (F1.9). Restart to change. */
  ui: { port: number };
}

export type LoadResult = { ok: true; config: FactoryConfig } | { ok: false; errors: string[] };

export const DEFAULT_CONFIG_PATH = "~/.shipit/shipit.yml";

/** The queue's values when shipit.yml leaves them out. */
export const DEFAULT_QUEUE = { pollIntervalSeconds: 60, concurrency: 3, runTimeoutMinutes: 90 };

/** Where `start` serves the UI unless `ui.port` says otherwise (F1.1). */
export const DEFAULT_UI_PORT = 4870;

export const DEFAULT_LABELS: Labels = {
  ready: "factory:ready",
  blocked: "factory:blocked",
  building: "factory:building",
  inReview: "factory:in-review",
  request: "factory:request",
  spec: "factory:spec",
  plan: "factory:plan",
  tracking: "factory:tracking",
  question: "factory:question",
  answered: "factory:answered",
  awaitingApproval: "factory:awaiting-approval",
  approved: "factory:approved",
  changesRequested: "factory:changes-requested",
};

// Decision 3 in the spec: widened per repo in shipit.yml when needed.
const DEFAULT_ALLOWED_TOOLS = ["Read", "Edit", "Write", "Glob", "Grep", "Agent", "Skill", "Bash(git:*)", "Bash(gh:*)", "Bash(node:*)", "Bash(npm:*)", "Bash(npx:*)"];

/** `~` or `~/…` → under the home directory. */
export function expandHome(path: string): string {
  if (path === "~") return homedir();
  if (path.startsWith("~/")) return join(homedir(), path.slice(2));
  return path;
}

export type Raw = Record<string, unknown>;

export const isMap = (v: unknown): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);
const isPositive = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v > 0;

/** Reports any key of `obj` not in `known`, as `<prefix><key>: unknown key`. */
function unknownKeys(obj: Raw, known: string[], prefix: string, errors: string[]): void {
  for (const key of Object.keys(obj)) if (!known.includes(key)) errors.push(`${prefix}${key}: unknown key`);
}

/** A `models` mapping: build and review, each a name or blank (null or ""), which means unset. */
function checkModels(v: unknown, path: string, errors: string[]): void {
  if (v === undefined || v === null) return; // blank (every child commented out) means unset
  if (!isMap(v)) { errors.push(`${path}: must be a mapping`); return; }
  for (const role of ["build", "review"]) {
    const name = v[role];
    if (name === undefined || name === null || name === "") continue;
    if (typeof name !== "string") errors.push(`${path}.${role}: must be a string`);
    // The name goes into the run's prompt, so it can carry nothing but a model name.
    else if (!isModelName(name)) errors.push(`${path}.${role}: must be 1 to 64 letters, digits, '.', '_' or '-'`);
  }
  unknownKeys(v, ["build", "review"], `${path}.`, errors);
}

const LABEL_ROLES = Object.keys(DEFAULT_LABELS) as (keyof Labels)[];

/** Every configured label name, in role order: what repo health checks and `labels` creates. */
export function allLabels(labels: Labels): string[] {
  return LABEL_ROLES.map((role) => labels[role]);
}

/** Each label must reach gh as one name: setLabels joins names with commas. */
function checkLabels(v: unknown, errors: string[]): void {
  if (v === undefined || v === null) return; // blank means every default
  if (!isMap(v)) { errors.push("labels: must be a mapping"); return; }
  for (const role of LABEL_ROLES) {
    const name = v[role];
    if (name === undefined) continue;
    if (typeof name !== "string") errors.push(`labels.${role}: must be a string`);
    else if (name.trim() === "") errors.push(`labels.${role}: must not be empty`);
    else if (name.includes(",")) errors.push(`labels.${role}: must not contain a comma`);
    else if (name.startsWith("-")) errors.push(`labels.${role}: must not start with -`);
  }
  unknownKeys(v, LABEL_ROLES, "labels.", errors);
}

function checkRepos(v: unknown, errors: string[]): void {
  if (v === undefined || v === null) { errors.push("repos: required"); return; }
  if (!Array.isArray(v)) { errors.push("repos: must be a list"); return; }
  if (v.length === 0) { errors.push("repos: must list at least one repo"); return; }
  // GitHub owner and repo names ignore case.
  const seen = new Map<string, number>();
  v.forEach((repo: unknown, i) => {
    const at = `repos[${i}]`;
    if (!isMap(repo)) { errors.push(`${at}: must be a mapping`); return; }
    if (repo.github === undefined || repo.github === null) errors.push(`${at}.github: required`);
    else if (typeof repo.github !== "string" || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo.github) || repo.github.startsWith("-")) errors.push(`${at}.github: must be owner/name`);
    else if (seen.has(repo.github.toLowerCase())) errors.push(`${at}.github: same repo as repos[${seen.get(repo.github.toLowerCase())}]`);
    else seen.set(repo.github.toLowerCase(), i);
    if (repo.path === undefined || repo.path === null) errors.push(`${at}.path: required`);
    else if (typeof repo.path !== "string" || repo.path === "") errors.push(`${at}.path: must be a string`);
    checkModels(repo.models, `${at}.models`, errors);
    unknownKeys(repo, ["github", "path", "models"], `${at}.`, errors);
  });
}

/** `ui`: a mapping whose `port`, if set, is a TCP port, or 0 for any free one (F1.9). */
function checkUi(v: unknown, errors: string[]): void {
  if (v === undefined || v === null) return; // blank means the default port
  if (!isMap(v)) { errors.push("ui: must be a mapping"); return; }
  if ("port" in v && !(Number.isInteger(v.port) && (v.port as number) >= 0 && (v.port as number) <= 65535)) {
    errors.push("ui.port: must be a whole number from 0 to 65535");
  }
  unknownKeys(v, ["port"], "ui.", errors);
}

/** Every problem in a parsed shipit.yml, each as `<field path>: <what's wrong>`, in the order the README lists the fields. */
export function validate(raw: Raw): string[] {
  const errors: string[] = [];
  for (const key of ["pollIntervalSeconds", "concurrency", "runTimeoutMinutes", "budgetUsd"]) {
    if (raw[key] === undefined || isPositive(raw[key]) && (key !== "concurrency" || Number.isInteger(raw[key]))) continue;
    errors.push(key === "concurrency" ? "concurrency: must be a whole number greater than 0" : `${key}: must be a number greater than 0`);
  }
  for (const key of ["worktreeRoot", "logDir"]) {
    if (raw[key] !== undefined && (typeof raw[key] !== "string" || raw[key] === "")) errors.push(`${key}: must be a string`);
  }
  checkModels(raw.models, "models", errors);
  checkLabels(raw.labels, errors);
  if (raw.allowedTools !== undefined) {
    if (!Array.isArray(raw.allowedTools)) errors.push("allowedTools: must be a list");
    else raw.allowedTools.forEach((t: unknown, i) => { if (typeof t !== "string") errors.push(`allowedTools[${i}]: must be a string`); });
  }
  checkUi(raw.ui, errors);
  unknownKeys(raw, ["pollIntervalSeconds", "concurrency", "runTimeoutMinutes", "budgetUsd", "worktreeRoot", "logDir", "models", "labels", "allowedTools", "repos", "ui"], "", errors);
  checkRepos(raw.repos, errors);
  return errors;
}

/** Two roles sharing one name would make the factory read its own writes as another state. */
export function duplicateLabels(labels: Labels): string[] {
  const errors: string[] = [];
  LABEL_ROLES.forEach((role, i) => {
    const first = LABEL_ROLES.slice(0, i).find((other) => labels[other].toLowerCase() === labels[role].toLowerCase());
    if (first) errors.push(`labels.${role}: same name as labels.${first}`);
  });
  return errors;
}

/** Reads and validates shipit.yml: a config with defaults filled, or every bad field by its path. */
export function loadConfig(path: string): LoadResult {
  let parsed: unknown;
  try {
    parsed = parse(readFileSync(expandHome(path), "utf8")) ?? {};
  } catch (err) {
    return { ok: false, errors: [`${path}: ${(err as Error).message}`] };
  }
  if (!isMap(parsed)) return { ok: false, errors: ["(top level): must be a mapping"] };
  const raw = parsed;
  const errors = validate(raw);
  if (errors.length) return { ok: false, errors };
  const repos = raw.repos as RepoConfig[];
  const config: FactoryConfig = {
    pollIntervalSeconds: (raw.pollIntervalSeconds as number | undefined) ?? DEFAULT_QUEUE.pollIntervalSeconds,
    concurrency: (raw.concurrency as number | undefined) ?? DEFAULT_QUEUE.concurrency,
    runTimeoutMinutes: (raw.runTimeoutMinutes as number | undefined) ?? DEFAULT_QUEUE.runTimeoutMinutes,
    worktreeRoot: expandHome((raw.worktreeRoot as string | undefined) ?? "~/.shipit/worktrees"),
    logDir: expandHome((raw.logDir as string | undefined) ?? "~/.shipit/logs"),
    models: (raw.models as Models | undefined) ?? {},
    labels: { ...DEFAULT_LABELS, ...(raw.labels as Partial<Labels> | undefined) },
    allowedTools: (raw.allowedTools as string[] | undefined) ?? DEFAULT_ALLOWED_TOOLS,
    repos: repos.map((r) => ({ ...r, path: expandHome(r.path) })),
    ui: { port: ((raw.ui as { port?: number } | null | undefined)?.port) ?? DEFAULT_UI_PORT },
  };
  if (raw.budgetUsd !== undefined) config.budgetUsd = raw.budgetUsd as number;
  const duplicates = duplicateLabels(config.labels);
  if (duplicates.length) return { ok: false, errors: duplicates };
  return { ok: true, config };
}

/**
 * shipit.yml's modification time, size and inode, or null when it can't be read: a poll re-reads the
 * file only when this changes (part 3, F5.6). A save renames a new file over it, so its inode changes too.
 */
export function configStamp(path: string): string | null {
  const s = statSync(expandHome(path), { throwIfNoEntry: false });
  return s ? `${s.mtimeMs}:${s.size}:${s.ino}` : null;
}

/** The fields Settings edits (part 3, F5): the only ones a poll applies from a changed shipit.yml. */
const SETTINGS_FIELDS = ["concurrency", "pollIntervalSeconds", "runTimeoutMinutes", "budgetUsd", "models", "repos"] as const;
/** Every other field, which still needs a restart: a renamed label or moved worktreeRoot would orphan work. */
const RESTART_FIELDS = ["worktreeRoot", "logDir", "labels", "allowedTools", "ui"] as const;

/**
 * F5.4, F5.6: `running` with `loaded`'s Settings fields, and the names of the other fields whose value
 * in `loaded` differs from `running`'s, which keep their running value.
 */
export function applySettings(running: FactoryConfig, loaded: FactoryConfig): { config: FactoryConfig; restart: { field: string; value: string }[] } {
  const config: FactoryConfig = { ...running };
  for (const key of SETTINGS_FIELDS) {
    if (loaded[key] === undefined) delete config[key];
    else (config as unknown as Raw)[key] = loaded[key];
  }
  const restart = RESTART_FIELDS
    .map((field) => ({ field, value: JSON.stringify(loaded[field]) }))
    .filter(({ field, value }) => value !== JSON.stringify(running[field]));
  return { config, restart };
}
