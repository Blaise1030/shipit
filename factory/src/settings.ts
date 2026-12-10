// The UI's Settings (part 3, F5; docs/specs/2026-12-10-factory-ui.md § Writes): the queue, the default
// models and the repos, read from and written to shipit.yml. Every other field stays in the file only.
// A save edits the file through yaml's Document API and writes only the values that differ: a changed
// value is spliced into the file's own text, so its comments and spacing stay byte for byte; adding or
// removing a key falls back to the Document's own output, which still keeps every comment. The result
// is checked with config.ts's validate and duplicateLabels before anything is written, then written to
// a temp file and renamed over shipit.yml, so a reader never sees half a file.
import { randomBytes } from "node:crypto";
import { readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync, chmodSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import { isMap as isYamlMap, isScalar, isSeq, parse, parseDocument, Scalar, stringify, type Document, type YAMLMap } from "yaml";
import type { Factory } from "./poll.ts";
import { DEFAULT_LABELS, DEFAULT_QUEUE, duplicateLabels, expandHome, isMap, validate, type Labels, type Models, type Raw, type RepoConfig } from "./config.ts";

export interface Settings { concurrency: number; pollIntervalSeconds: number; runTimeoutMinutes: number; budgetUsd?: number; models: Models; repos: RepoConfig[] }

export interface SettingsError { path: string; message: string }

const QUEUE_KEYS = ["concurrency", "pollIntervalSeconds", "runTimeoutMinutes"] as const;
const SETTINGS_KEYS = [...QUEUE_KEYS, "budgetUsd", "models", "repos"];
const REPO_KEYS = ["github", "path", "models"];
const MODEL_ROLES = ["build", "review"] as const;

/** A `models` mapping's set roles: blank (null or "") means unset, as config.ts reads it. */
function modelsOf(v: unknown): Models {
  const models: Models = {};
  if (!isMap(v)) return models;
  for (const role of MODEL_ROLES) {
    const name = v[role];
    if (name !== undefined && name !== null && name !== "") models[role] = name as string;
  }
  return models;
}

/** One repo as Settings shows it: its path as written (`~` kept), its models only if any is set. */
function repoOf(v: Raw): RepoConfig {
  const repo: RepoConfig = { github: v.github as string, path: v.path as string };
  const models = modelsOf(v.models);
  if (Object.keys(models).length) repo.models = models;
  return repo;
}

function settingsOf(raw: Raw): Settings {
  const settings: Settings = {
    concurrency: (raw.concurrency ?? DEFAULT_QUEUE.concurrency) as number,
    pollIntervalSeconds: (raw.pollIntervalSeconds ?? DEFAULT_QUEUE.pollIntervalSeconds) as number,
    runTimeoutMinutes: (raw.runTimeoutMinutes ?? DEFAULT_QUEUE.runTimeoutMinutes) as number,
    models: modelsOf(raw.models),
    repos: (Array.isArray(raw.repos) ? raw.repos : []).filter(isMap).map(repoOf),
  };
  if (raw.budgetUsd !== undefined && raw.budgetUsd !== null) settings.budgetUsd = raw.budgetUsd as number;
  return settings;
}

/** F5.1, F5.7: the settings in the file at `path`, with defaults for those it leaves out, and nothing else. */
export function readSettings(path: string): Settings {
  const raw: unknown = parse(readFileSync(expandHome(path), "utf8")) ?? {};
  return settingsOf(isMap(raw) ? raw : {});
}

/** What the body must be before any value is looked at: only settings fields (F5.7), each queue field present. */
function shapeErrors(next: unknown): SettingsError[] {
  if (!isMap(next)) return [{ path: "(settings)", message: "must be a mapping" }];
  const errors: SettingsError[] = [];
  const onlyKnown = (v: Raw, known: readonly string[], prefix: string) => {
    for (const key of Object.keys(v)) if (!known.includes(key)) errors.push({ path: `${prefix}${key}`, message: "not a setting" });
  };
  const checkModels = (v: unknown, path: string) => {
    if (v === undefined || v === null) return;
    if (!isMap(v)) errors.push({ path, message: "must be a mapping" });
    else onlyKnown(v, MODEL_ROLES, `${path}.`);
  };
  onlyKnown(next, SETTINGS_KEYS, "");
  for (const key of QUEUE_KEYS) if (next[key] === undefined) errors.push({ path: key, message: "required" });
  checkModels(next.models, "models");
  if (!Array.isArray(next.repos)) errors.push({ path: "repos", message: next.repos === undefined ? "required" : "must be a list" });
  else next.repos.forEach((repo: unknown, i) => {
    if (!isMap(repo)) return void errors.push({ path: `repos[${i}]`, message: "must be a mapping" });
    onlyKnown(repo, REPO_KEYS, `repos[${i}].`);
    checkModels(repo.models, `repos[${i}].models`);
  });
  return errors;
}

/** The edits a save makes: spliced into the source when every one replaces a plain value, else the Document's output. */
interface Edits { doc: Document; splices: { from: number; to: number; text: string }[]; structural: boolean; errors: SettingsError[] }

/** Changing an anchored value would change every alias of it too, which may be a field Settings doesn't edit (F5.7). */
const ANCHORED = "has a YAML anchor that other fields use: edit shipit.yml by hand";

/** Removes `key` from `map`. The comment above it moves to the key after it, or to the end of the map. */
function remove(ed: Edits, map: YAMLMap, key: string): void {
  const i = map.items.findIndex((pair) => (isScalar(pair.key) ? pair.key.value : pair.key) === key);
  if (i < 0) return;
  const [pair] = map.items.splice(i, 1);
  ed.structural = true;
  const comment = isScalar(pair!.key) ? pair!.key.commentBefore : undefined;
  if (!comment) return;
  const after = map.items[i]?.key;
  if (isScalar(after)) after.commentBefore = after.commentBefore ? `${comment}\n${after.commentBefore}` : comment;
  else map.comment = map.comment ? `${map.comment}\n${comment}` : comment;
}

/** `value` as one line of YAML, or null when it isn't a single-line scalar. */
function inline(value: unknown): string | null {
  if (value !== null && !["string", "number", "boolean"].includes(typeof value)) return null;
  const text = stringify(value, { lineWidth: 0 }).replace(/\n$/, "");
  return text.includes("\n") ? null : text;
}

/** Sets `key` in `map` to `want` (undefined: removes it) unless it already has that value, `have`. `at` is its field path. */
function put(ed: Edits, map: YAMLMap, key: string, want: unknown, have: unknown, at: string): void {
  if (want === have) return;
  const node = map.get(key, true);
  if (isScalar(node) && node.anchor) return void ed.errors.push({ path: at, message: ANCHORED });
  if (want === undefined) return remove(ed, map, key);
  // A blank value (`review:`) has no text to replace: the Document writes it instead.
  const plain = isScalar(node) && node.range && node.range[0] < node.range[1] && node.value !== null && node.type !== Scalar.BLOCK_LITERAL && node.type !== Scalar.BLOCK_FOLDED;
  const text = plain ? inline(want) : null;
  if (isScalar(node) && node.range && text !== null) ed.splices.push({ from: node.range[0], to: node.range[1], text });
  else ed.structural = true;
  map.set(key, want);
}

/** Sets a `models` mapping's roles at field path `at`; removes the mapping once no role is set. */
function putModels(ed: Edits, parent: YAMLMap, next: unknown, have: Models, at: string): void {
  const want = modelsOf(next);
  if (MODEL_ROLES.every((role) => want[role] === have[role])) return;
  let models: unknown = parent.get("models", true);
  if ((isYamlMap(models) || isScalar(models)) && models.anchor) return void ed.errors.push({ path: at, message: ANCHORED });
  if (Object.keys(want).length === 0) return remove(ed, parent, "models");
  if (!isYamlMap(models)) {
    const fresh = ed.doc.createNode({}) as YAMLMap;
    // A blank mapping's commented-out lines (`# build: sonnet`) are its comment: keep them above the new roles.
    if (isScalar(models) && models.comment) fresh.commentBefore = models.comment;
    parent.set("models", fresh);
    models = fresh;
    ed.structural = true;
  }
  for (const role of MODEL_ROLES) put(ed, models as YAMLMap, role, want[role], have[role], `${at}.${role}`);
}

const lower = (v: unknown) => (typeof v === "string" ? v.toLowerCase() : null);

/**
 * Edits the repos list in place. Each repo reuses the file's entry with the same `github` (or, renamed,
 * the entry at its index), so the entries kept keep their comments. Answers the indexes whose path is
 * new or changed.
 */
function putRepos(ed: Edits, root: YAMLMap, next: Raw[]): number[] {
  const seq = root.get("repos", true);
  const old = isSeq(seq) ? seq.items : [];
  const used = new Set<number>();
  const changedPaths: number[] = [];
  const items = next.map((repo, i) => {
    const free = (k: number) => !used.has(k) && isYamlMap(old[k]);
    let j = old.findIndex((item, k) => free(k) && lower((item as YAMLMap).get("github")) === lower(repo.github));
    if (j < 0 && free(i) && !next.some((r) => lower(r.github) === lower((old[i] as YAMLMap).get("github")))) j = i;
    if (j < 0) {
      changedPaths.push(i);
      const fresh: Raw = { github: repo.github, path: repo.path };
      const models = modelsOf(repo.models);
      if (Object.keys(models).length) fresh.models = models;
      return ed.doc.createNode(fresh);
    }
    used.add(j);
    const item = old[j] as YAMLMap;
    if (item.anchor) {
      ed.errors.push({ path: `repos[${i}]`, message: ANCHORED });
      return item;
    }
    const have = repoOf(item.toJSON() as Raw);
    if (repo.path !== have.path) changedPaths.push(i);
    put(ed, item, "github", repo.github, have.github, `repos[${i}].github`);
    put(ed, item, "path", repo.path, have.path, `repos[${i}].path`);
    putModels(ed, item, repo.models, have.models ?? {}, `repos[${i}].models`);
    return item;
  });
  if (!isSeq(seq)) {
    root.set("repos", ed.doc.createNode([]));
    ed.structural = true;
  }
  const target = root.get("repos", true) as unknown as { items: unknown[] };
  if (items.length !== old.length || items.some((item, i) => item !== old[i])) {
    target.items = items;
    ed.structural = true;
  }
  return changedPaths;
}

/** `repos[].path` is where the factory runs claude with Bash: a new one must be an absolute path to a directory. */
function pathErrors(repos: Raw[], indexes: number[]): SettingsError[] {
  const errors: SettingsError[] = [];
  for (const i of indexes) {
    const path = repos[i]!.path;
    if (typeof path !== "string" || path === "") continue; // validate reports it
    const full = expandHome(path);
    if (!isAbsolute(full)) errors.push({ path: `repos[${i}].path`, message: "must be an absolute path" });
    else if (!statSync(full, { throwIfNoEntry: false })?.isDirectory()) errors.push({ path: `repos[${i}].path`, message: "must be an existing directory" });
  }
  return errors;
}

/** `<field path>: <what's wrong>`, as validate writes it, split in two. */
function byPath(error: string): SettingsError {
  const at = error.indexOf(": ");
  return at < 0 ? { path: "(file)", message: error } : { path: error.slice(0, at), message: error.slice(at + 2) };
}

/** Writes `text` next to `file` and renames it over it, keeping its mode: a reader sees the old file or the new one. */
function replaceFile(file: string, text: string): void {
  const mode = statSync(file).mode & 0o777;
  const tmp = join(dirname(file), `.${basename(file)}.${randomBytes(6).toString("hex")}.tmp`);
  try {
    writeFileSync(tmp, text, { flag: "wx", mode });
    chmodSync(tmp, mode);
    renameSync(tmp, file);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}

/**
 * F5.2, F5.3: saves `next` into the file at `path`, changing only the values that differ, or answers
 * each error by field path and leaves the file as it was. F5.5: no repo in `busyRepos` (from
 * busyRepos) is removed or moved.
 */
export function writeSettings(path: string, next: Settings, busyRepos: string[]): { ok: true } | { ok: false; errors: SettingsError[] } {
  // `next` comes from the network: its shape is checked before any value is used.
  const shape = shapeErrors(next);
  if (shape.length) return { ok: false, errors: shape };
  // Edit the file a symlink points at, so the link stays a link.
  const file = realpathSync(expandHome(path));
  const source = readFileSync(file, "utf8");
  const doc = parseDocument(source);
  if (doc.errors.length) return { ok: false, errors: [{ path: "(file)", message: doc.errors[0]!.message }] };
  if (!isYamlMap(doc.contents)) return { ok: false, errors: [{ path: "(top level)", message: "must be a mapping" }] };
  const root = doc.contents;
  const have = settingsOf(doc.toJS() as Raw);
  const repos = next.repos as unknown as Raw[];
  const busy = busyErrors(have, repos, busyRepos);
  if (busy.length) return { ok: false, errors: busy };
  const ed: Edits = { doc, splices: [], structural: false, errors: [] };
  for (const key of QUEUE_KEYS) put(ed, root, key, next[key], have[key], key);
  put(ed, root, "budgetUsd", next.budgetUsd ?? undefined, have.budgetUsd, "budgetUsd");
  putModels(ed, root, next.models, have.models, "models");
  const changedPaths = putRepos(ed, root, repos);
  if (ed.errors.length) return { ok: false, errors: ed.errors };
  if (!ed.structural && ed.splices.length === 0) return { ok: true };

  const raw = doc.toJS() as Raw;
  const errors = [...validate(raw).map(byPath), ...pathErrors(repos, changedPaths)];
  if (!errors.length) errors.push(...duplicateLabels({ ...DEFAULT_LABELS, ...(isMap(raw.labels) ? raw.labels as Partial<Labels> : {}) }).map(byPath));
  if (errors.length) return { ok: false, errors };

  let text = doc.toString({ lineWidth: 0 });
  if (!ed.structural) {
    const spliced = [...ed.splices].sort((a, b) => b.from - a.from).reduce((s, e) => s.slice(0, e.from) + e.text + s.slice(e.to), source);
    // The splice must mean what the Document means; if not, the Document's own output is used.
    let same = false;
    try {
      same = JSON.stringify(parse(spliced)) === JSON.stringify(raw);
    } catch {
      // Not valid YAML after all: the Document's output is used.
    }
    if (same) text = spliced;
  }
  replaceFile(file, text);
  return { ok: true };
}

type BusyRole = "building" | "inReview";
/** Per factory, per repo: whether the poll's last read of each label found any issue with it. */
const labelled = new WeakMap<object, Map<string, Record<BusyRole, boolean>>>();

/**
 * F5.5: a poll step read `repo`'s issues labelled `role` (cleanup lists in review, closed ones too; the
 * status step lists building) and found some or none. A read that fails notes nothing, so the last
 * answer stands rather than a busy repo looking idle.
 */
export function noteLabelled(f: object, repo: string, role: BusyRole, any: boolean): void {
  let repos = labelled.get(f);
  if (!repos) labelled.set(f, (repos = new Map()));
  repos.set(repo, { ...(repos.get(repo) ?? { building: false, inReview: false }), [role]: any });
}

/**
 * F5.5: the repos with an issue labelled building or in review, as the poll last read them, or one this
 * factory has claimed or runs (which a poll claims before its status step). In memory: no gh call.
 */
export function busyRepos(f: Pick<Factory, "claimed" | "active">): string[] {
  const busy = new Set([...f.claimed, ...f.active].map((c) => c.repo));
  for (const [repo, roles] of labelled.get(f) ?? []) if (roles.building || roles.inReview) busy.add(repo);
  return [...busy];
}

/** F5.5: each busy repo `next` removes, or whose path it changes, as an error. Names match without case, as GitHub's do. */
function busyErrors(have: Settings, next: Raw[], busy: string[]): SettingsError[] {
  const errors: SettingsError[] = [];
  for (const name of busy) {
    const old = have.repos.find((r) => lower(r.github) === lower(name));
    if (old === undefined) continue;
    const message = `${name} has running or in-review issues; change it when they're done`;
    const i = next.findIndex((r) => lower(r.github) === lower(name));
    const path = i < 0 ? undefined : next[i]!.path;
    if (i < 0) errors.push({ path: "repos", message });
    else if (typeof path !== "string" || expandHome(path) !== expandHome(old.path)) errors.push({ path: `repos[${i}].path`, message });
  }
  return errors;
}
