// Repo health (F5.4–F5.7): whether a watched repo is ready for the factory to claim its issues.
// A repo is checked against its fetched default branch, never the clone's checkout, because that
// is what each run's worktree starts from and what buildkit will read its rules from.
import { posix } from "node:path";
import { allLabels, type FactoryConfig, type Labels, type RepoConfig } from "./config.ts";
import type { GitHub } from "./github.ts";
import type { Factory } from "./poll.ts";

export type RepoState =
  | { kind: "watching" }
  /** No SDLC conventions doc linked from AGENTS.md or CLAUDE.md: buildkit would stop. */
  | { kind: "needsInit" }
  /** The doc's ready or blocked label differs from shipit.yml: buildkit would use the doc's. */
  | { kind: "labelMismatch"; doc: string; mismatches: { role: "ready" | "blocked"; doc: string | null; config: string }[] }
  /** Configured labels GitHub doesn't have; `shipit-factory labels` creates them. */
  | { kind: "missingLabels"; names: string[] }
  /** The check itself failed (fetch, git or gh), so the repo is skipped this time. */
  | { kind: "cantCheck"; reason: string };

export interface HealthDeps {
  github: Pick<GitHub, "missingLabels">;
  fetchDefaultTip(clone: string): Promise<string>;
  readAtCommit(clone: string, commit: string, path: string): Promise<string | null>;
}

const AGENT_FILES = ["AGENTS.md", "CLAUDE.md"];

/** Repo-relative `.md` targets of markdown links, without anchors; links outside the repo are dropped. */
function linkedDocs(markdown: string): string[] {
  const out: string[] = [];
  for (const [, target] of markdown.matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) {
    const path = target!.split("#")[0]!;
    if (!path.endsWith(".md") || /^[a-z][a-z0-9+.-]*:/i.test(path) || path.startsWith("/")) continue;
    const normal = posix.normalize(path);
    if (normal.startsWith("../") || normal === "..") continue;
    if (!out.includes(normal)) out.push(normal);
  }
  return out;
}

/** The ready and blocked labels in a doc's `| Labels |` rule row, or null when it has none. */
function labelsRule(doc: string): { ready: string | null; blocked: string | null } | null {
  const row = /^\|\s*Labels\s*\|(.*)\|\s*$/m.exec(doc)?.[1];
  if (row === undefined) return null;
  const pick = (role: string) => new RegExp(`\\b${role}:\\s*\`([^\`]+)\``).exec(row)?.[1] ?? null;
  return { ready: pick("ready"), blocked: pick("blocked") };
}

export async function checkRepo(repo: RepoConfig, labels: Labels, deps: HealthDeps): Promise<RepoState> {
  try {
    const tip = await deps.fetchDefaultTip(repo.path);
    const read = (path: string) => deps.readAtCommit(repo.path, tip, path);
    // The SDLC doc is the first doc the agent instructions link that has a Labels rule.
    let doc: { path: string; rule: { ready: string | null; blocked: string | null } } | undefined;
    for (const file of AGENT_FILES) {
      const text = await read(file);
      for (const path of text === null ? [] : linkedDocs(text)) {
        const linked = await read(path);
        const rule = linked === null ? null : labelsRule(linked);
        if (rule) { doc = { path, rule }; break; }
      }
      if (doc) break;
    }
    if (!doc) return { kind: "needsInit" };
    const mismatches = (["ready", "blocked"] as const)
      .filter((role) => doc.rule[role] !== labels[role])
      .map((role) => ({ role, doc: doc.rule[role], config: labels[role] }));
    if (mismatches.length) return { kind: "labelMismatch", doc: doc.path, mismatches };
    const missing = await deps.github.missingLabels(repo.github, allLabels(labels));
    if (missing.length) return { kind: "missingLabels", names: missing };
    return { kind: "watching" };
  } catch (err) {
    return { kind: "cantCheck", reason: (err as Error).message.split("\n")[0]! };
  }
}

export function describeState(s: RepoState): string {
  switch (s.kind) {
    case "watching": return "watching";
    case "needsInit": return "needs /shipkit init";
    case "missingLabels": return `missing labels: ${s.names.join(", ")}`;
    case "cantCheck": return `can't check: ${s.reason}`;
    case "labelMismatch":
      return `label mismatch: ${s.mismatches.map((m) => `${m.role} is ${m.doc ?? "not set"} in ${s.doc} but ${m.config} in shipit.yml`).join("; ")}`;
  }
}

/** Each factory's last described state per repo, so a poll logs only changes. */
const lastStates = new WeakMap<Factory, Map<string, string>>();

/**
 * Each factory's last structured state per repo, by lower-case name, as the Repos tab shows it. Unlike
 * `lastStates` it also holds a repo added through the UI before the next poll has loaded it, and a
 * check replaces one repo's entry only, so a check already running doesn't drop that one.
 */
const keptStates = new WeakMap<Factory, Map<string, RepoState>>();

/** Keeps `state` as `repo`'s last check, for the Repos tab (repos.ts's add runs a check at once). */
export function keepState(f: Factory, repo: string, state: RepoState): void {
  let kept = keptStates.get(f);
  if (!kept) keptStates.set(f, (kept = new Map()));
  kept.set(repo.toLowerCase(), state);
}

/** `repo`'s state at its last check, structured, or undefined before one. */
export function keptState(f: Factory, repo: string): RepoState | undefined {
  return keptStates.get(f)?.get(repo.toLowerCase());
}

/** Checks every watched repo and remembers each state: `start` prints these before the first poll. */
export async function checkRepos(f: Factory): Promise<Map<string, string>> {
  const states = new Map<string, string>();
  for (const repo of f.config.repos) {
    const state = await checkRepo(repo, f.config.labels, f);
    keepState(f, repo.github, state);
    states.set(repo.github, describeState(state));
  }
  lastStates.set(f, states);
  return states;
}

/** Whether `repo` was watching at the last check: a poll step other than claim (resume) asks this. */
export function isWatching(f: Factory, repo: string): boolean {
  return lastStates.get(f)?.get(repo) === "watching";
}

/** `repo`'s described state at the last check, or undefined before one: `status` shows this. */
export function lastState(f: Factory, repo: string): string | undefined {
  return lastStates.get(f)?.get(repo);
}

/**
 * A poll step: checks every repo again, logs any whose state changed, and returns the factory
 * narrowed to the repos that are watching, so no other repo's issues are claimed.
 */
export async function healthyOnly(f: Factory): Promise<Factory> {
  const before = lastStates.get(f);
  const states = await checkRepos(f);
  for (const [repo, state] of states) if (before?.get(repo) !== state) f.log(`${repo}  ${state}`);
  // Same claimed and active arrays, so claims made through the view land on the factory.
  return { ...f, config: { ...f.config, repos: f.config.repos.filter((r) => states.get(r.github) === "watching") } };
}

/** F2.6: creates `repo`'s missing labels only, returning each name created (`onCreated` hears each as it is made). */
export async function createRepoLabels(
  repo: string, labels: Labels, github: Pick<GitHub, "missingLabels" | "createLabels">, onCreated: (name: string) => void = () => {},
): Promise<string[]> {
  const missing = await github.missingLabels(repo, allLabels(labels));
  const created: string[] = [];
  for (const name of missing) {
    await github.createLabels(repo, [name]);
    created.push(name);
    onCreated(name);
  }
  return created;
}

/**
 * `shipit-factory labels`: creates each watched repo's missing labels, one line per label created.
 * A repo that fails is reported through `warn` and the rest still run; false when any failed.
 */
export async function createMissingLabels(
  config: FactoryConfig,
  github: Pick<GitHub, "missingLabels" | "createLabels">,
  log: (line: string) => void,
  warn: (line: string) => void,
): Promise<boolean> {
  let ok = true;
  for (const repo of config.repos) {
    try {
      const created = await createRepoLabels(repo.github, config.labels, github, (name) => log(`${repo.github}  created ${name}`));
      if (!created.length) log(`${repo.github}  all labels present`);
    } catch (err) {
      ok = false;
      warn(`${repo.github}  can't create labels: ${(err as Error).message.split("\n")[0]}`);
    }
  }
  return ok;
}
