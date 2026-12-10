#!/usr/bin/env node
// A recording stand-in for the GitHub CLI, for evals that must not touch GitHub.
// State lives in .gh/state.json beside this repo. Every call is appended to .gh/calls.log
// (the command line, then any body it sent), and .gh/issues.md is rewritten after each call
// with one line per issue and PR, so graders can read the end state with a regex.
// Covers the calls shipkit makes: issue view/list/create/edit/comment/close, pr create/list/view/edit/comment,
// repo view, label list/create, auth status, and `gh api` for issues, comments (a PR's too), sub-issues, the user and a
// collaborator's permission (`state.permissions`; default: eval-owner is admin, anyone else reads).
import { readFileSync, writeFileSync, appendFileSync, existsSync, mkdirSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const REPO = "acme/notes-app";
const URL = `https://github.com/${REPO}`;
const MARKER = "<!-- shipit-factory:slice -->";
const home = resolve(dirname(fileURLToPath(import.meta.url)), "..", ".gh");
const statePath = join(home, "state.json");
mkdirSync(home, { recursive: true });
const state = existsSync(statePath) ? JSON.parse(readFileSync(statePath, "utf8")) : { next: 1, issues: {}, prs: {} };

const argv = process.argv.slice(2);
const log = (s) => appendFileSync(join(home, "calls.log"), s + "\n");
log(`$ gh ${argv.map((a) => (/[\s"']/.test(a) ? JSON.stringify(a) : a)).join(" ")}`);

const out = (s) => process.stdout.write(typeof s === "string" ? s + "\n" : JSON.stringify(s, null, 2) + "\n");
const fail = (msg, code = 1) => {
  log(`! ${msg}`);
  process.stderr.write(msg + "\n");
  save();
  process.exit(code);
};

// --- argument helpers -------------------------------------------------------
const flags = (args) => {
  const f = { _: [], multi: {} };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!a.startsWith("-") || a === "-") { f._.push(a); continue; }
    let [k, v] = a.includes("=") && a.startsWith("--") ? [a.slice(0, a.indexOf("=")), a.slice(a.indexOf("=") + 1)] : [a, undefined];
    const boolean = ["--draft", "-d", "--fill", "--comments", "--paginate", "--web", "-w", "--silent", "--include", "-i"].includes(k);
    if (!boolean && v === undefined) v = args[++i];
    (f.multi[k] ??= []).push(v ?? true);
    f[k] = v ?? true;
  }
  return f;
};
const pick = (f, ...names) => names.map((n) => f[n]).find((v) => v !== undefined);
const many = (f, ...names) => names.flatMap((n) => f.multi[n] ?? []).flatMap((v) => String(v).split(",")).map((s) => s.trim()).filter(Boolean);
const bodyOf = (f) => {
  const file = pick(f, "--body-file", "-F");
  if (file !== undefined) return file === "-" ? readFileSync(0, "utf8") : readFileSync(file, "utf8");
  return pick(f, "--body", "-b");
};
const num = (ref) => Number(String(ref).replace(/^.*\/(issues|pull)\//, "").replace(/^#/, ""));

// --- model ------------------------------------------------------------------
// `gh issue view/list --json` shape: GraphQL node id, upper-case state, comment objects.
// The sub-issues REST call needs the numeric REST id, which only `gh api` returns (restJson), as on GitHub.
const issueJson = (i) => ({
  id: `I_kwDOfake${i.number}`, number: i.number, title: i.title, body: i.body, state: i.state,
  labels: i.labels.map((name) => ({ name })), url: `${URL}/issues/${i.number}`,
  comments: i.comments.map((c) => ({ author: { login: c.author }, body: c.body })),
});
// `gh api` (REST) shape: numeric id, lower-case state, a comment count.
const restJson = (i) => ({
  id: i.id, node_id: `I_kwDOfake${i.number}`, number: i.number, title: i.title, body: i.body, state: i.state.toLowerCase(),
  labels: i.labels.map((name) => ({ name })), url: `https://api.github.com/repos/${REPO}/issues/${i.number}`,
  html_url: `${URL}/issues/${i.number}`, comments: i.comments.length,
});
const prJson = (p) => ({
  number: p.number, title: p.title, body: p.body, state: p.state, isDraft: p.draft, draft: p.draft,
  headRefName: p.head, baseRefName: p.base, url: `${URL}/pull/${p.number}`, html_url: `${URL}/pull/${p.number}`,
  comments: (p.comments ?? []).map((c) => ({ author: { login: c.author }, body: c.body })),
  reviews: [],
});
// Who may write to the repo: the owner's own account; anyone else reads (a public repo).
const roleOf = (user) => state.permissions?.[user] ?? (user === "eval-owner" ? "admin" : "read");
const issue = (ref) => state.issues[num(ref)] ?? fail(`GraphQL: Could not resolve to an issue with the number of ${ref}. (repository.issue)`);
const createIssue = (title, body = "", labels = []) => {
  const n = state.next++;
  const i = { number: n, id: 900000 + n, title, body, labels: [...new Set(labels)], state: "OPEN", comments: [], parent: null };
  state.issues[n] = i;
  log(`> created issue #${n} ${JSON.stringify(title)} labels=[${i.labels.join(",")}]`);
  log(indent(body));
  return i;
};
const indent = (s) => String(s ?? "").split("\n").map((l) => "    " + l).join("\n");
const fields = (obj, f) => {
  const want = pick(f, "--json");
  if (want === undefined) return null;
  const keys = String(want).split(",").map((s) => s.trim());
  const known = Object.keys(Array.isArray(obj) ? obj[0] ?? {} : obj);
  const unknown = known.length ? keys.filter((k) => !known.includes(k)) : [];
  if (unknown.length) fail(`Unknown JSON field: ${JSON.stringify(unknown[0])}\nAvailable fields:\n  ${known.join("\n  ")}`);
  const one = (o) => Object.fromEntries(keys.map((k) => [k, o[k]]));
  return Array.isArray(obj) ? obj.map(one) : one(obj);
};
const emit = (data, f) => {
  const jq = pick(f, "--jq", "-q");
  if (jq === undefined) return out(data);
  const r = spawnSync("jq", ["-r", jq], { input: JSON.stringify(data), encoding: "utf8" });
  if (r.error) return out(data); // no jq here: print the raw JSON
  process.stdout.write(r.stdout);
  if (r.status) fail(r.stderr.trim());
};
// Read HEAD directly: in the eval sandbox `git` itself can fail (the xcrun shim).
const currentBranch = () => {
  const head = readFileSync(resolve(home, "..", ".git", "HEAD"), "utf8").trim();
  return head.startsWith("ref: refs/heads/") ? head.slice("ref: refs/heads/".length) : head;
};

function save() {
  writeFileSync(statePath, JSON.stringify(state, null, 2));
  const lines = Object.values(state.issues).map((i) =>
    `issue #${i.number} ${i.state.toLowerCase()} ${JSON.stringify(i.title)} labels=[${i.labels.join(",")}] parent=${i.parent ? "#" + i.parent : "none"} marker=${String(i.body).includes(MARKER) ? "yes" : "no"}`);
  for (const p of Object.values(state.prs))
    lines.push(`pr #${p.number} ${p.state.toLowerCase()} ${p.draft ? "draft" : "ready"} head=${p.head} ${JSON.stringify(p.title)}`);
  writeFileSync(join(home, "issues.md"), lines.join("\n") + "\n");
}

// --- commands ---------------------------------------------------------------
const [group, cmd, ...rest] = argv;
const f = flags(rest);

if (group === "auth") out("✓ Logged in to github.com as eval-owner (fake gh)");
else if (group === "repo" && cmd === "view") emit(fields({ nameWithOwner: REPO, name: "notes-app", owner: { login: "acme" }, url: URL, defaultBranchRef: { name: "main" } }, f) ?? REPO, f);
else if (group === "label") { if (cmd === "list") out(["factory:ready", "factory:blocked", "factory:question", "factory:plan", "factory:spec"].join("\n")); }
else if (group === "issue") issueCmd();
else if (group === "pr") prCmd();
else if (group === "api") api([cmd, ...rest]);
else fail(`fake gh: unsupported command: gh ${argv.join(" ")}`);
save();

function issueCmd() {
  if (cmd === "view") {
    const i = issue(f._[0]);
    const j = fields(issueJson(i), f);
    if (j) return emit(j, f);
    out(`title:\t${i.title}\nstate:\t${i.state}\nlabels:\t${i.labels.join(", ")}\nnumber:\t${i.number}\n--\n${i.body}`);
    if (f["--comments"]) for (const c of i.comments) out(`--\nauthor:\t${c.author}\n${c.body}`);
  } else if (cmd === "list") {
    const st = String(pick(f, "--state", "-s") ?? "open").toUpperCase();
    const label = many(f, "--label", "-l");
    const list = Object.values(state.issues).filter((i) => (st === "ALL" || i.state === st) && label.every((l) => i.labels.includes(l)));
    const j = fields(list.map(issueJson), f);
    if (j) return emit(j, f);
    for (const i of list) out(`${i.number}\t${i.state}\t${i.title}\t${i.labels.join(", ")}`);
  } else if (cmd === "create") {
    const title = pick(f, "--title", "-t") ?? fail("fake gh: --title is required");
    const i = createIssue(title, bodyOf(f) ?? "", many(f, "--label", "-l"));
    out(`${URL}/issues/${i.number}`);
  } else if (cmd === "edit") {
    const i = issue(f._[0]);
    const add = many(f, "--add-label"), remove = many(f, "--remove-label");
    i.labels = [...new Set([...i.labels.filter((l) => !remove.includes(l)), ...add])];
    const b = bodyOf(f);
    if (b !== undefined) { i.body = b; log(`> body of #${i.number}`); log(indent(b)); }
    if (f["--title"]) i.title = f["--title"];
    log(`> issue #${i.number} labels=[${i.labels.join(",")}]`);
    out(`${URL}/issues/${i.number}`);
  } else if (cmd === "comment") {
    const i = issue(f._[0]);
    const b = bodyOf(f) ?? "";
    i.comments.push({ author: "eval-owner", body: b });
    log(`> comment on #${i.number}`);
    log(indent(b));
    out(`${URL}/issues/${i.number}#issuecomment-${i.comments.length}`);
  } else if (cmd === "close" || cmd === "reopen") {
    const i = issue(f._[0]);
    i.state = cmd === "close" ? "CLOSED" : "OPEN";
    log(`> issue #${i.number} ${i.state}`);
  } else fail(`fake gh: unsupported command: gh issue ${cmd}`);
}

function prCmd() {
  const prs = Object.values(state.prs);
  const find = (ref) => {
    if (ref === undefined) ref = currentBranch();
    return prs.find((p) => String(p.number) === String(num(ref)) || p.head === ref) ?? fail(`no pull requests found for branch "${ref}"`);
  };
  if (cmd === "create") {
    const head = pick(f, "--head", "-H") ?? currentBranch();
    if (prs.some((p) => p.head === head && p.state === "OPEN")) fail(`a pull request for branch "${head}" into branch "main" already exists:\n${URL}/pull/${prs.find((p) => p.head === head).number}`);
    const n = state.next++;
    const p = { number: n, title: pick(f, "--title", "-t") ?? head, body: bodyOf(f) ?? "", draft: !!f["--draft"] || !!f["-d"], head, base: pick(f, "--base", "-B") ?? "main", state: "OPEN" };
    state.prs[n] = p;
    log(`> created pr #${n} draft=${p.draft} head=${head} ${JSON.stringify(p.title)}`);
    log(indent(p.body));
    out(`${URL}/pull/${n}`);
  } else if (cmd === "list") {
    const head = pick(f, "--head", "-H");
    const list = prs.filter((p) => p.state === "OPEN" && (head === undefined || p.head === head));
    const j = fields(list.map(prJson), f);
    if (j) return emit(j, f);
    for (const p of list) out(`${p.number}\t${p.title}\t${p.head}\t${p.draft ? "DRAFT" : "OPEN"}`);
  } else if (cmd === "view") {
    const p = find(f._[0]);
    const j = fields(prJson(p), f);
    if (j) return emit(j, f);
    out(`title:\t${p.title}\nstate:\t${p.draft ? "DRAFT" : p.state}\nurl:\t${URL}/pull/${p.number}\n--\n${p.body}`);
    if (f["--comments"]) for (const c of p.comments ?? []) out(`--\nauthor:\t${c.author}\n${c.body}`);
  } else if (cmd === "edit") {
    const p = find(f._[0]);
    const b = bodyOf(f);
    if (b !== undefined) { p.body = b; log(`> body of pr #${p.number}`); log(indent(b)); }
    if (f["--title"]) p.title = f["--title"];
    out(`${URL}/pull/${p.number}`);
  } else if (cmd === "ready") {
    const p = find(f._[0]);
    p.draft = false;
    log(`> pr #${p.number} ready`);
  } else if (cmd === "comment") {
    const p = find(f._[0]);
    const b = bodyOf(f) ?? "";
    (p.comments ??= []).push({ author: "eval-owner", body: b });
    log(`> comment on pr #${p.number}`);
    log(indent(b));
    out(`${URL}/pull/${p.number}#issuecomment-${p.comments.length}`);
  } else fail(`fake gh: unsupported command: gh pr ${cmd}`);
}

function api(args) {
  const a = flags(args);
  const path = String(a._[0] ?? "").replace(/^\//, "").replace(/\?.*$/, "");
  const fieldsIn = {};
  // -f/--raw-field: always a string. -F/--field: numbers and booleans are typed, and @file reads the file.
  const typed = (v) => (v.startsWith("@") ? readFileSync(v === "@-" ? 0 : v.slice(1), "utf8") : /^\d+$/.test(v) ? Number(v) : v === "true" ? true : v === "false" ? false : v);
  const raw = [...(a.multi["-f"] ?? []), ...(a.multi["--raw-field"] ?? [])].map((kv) => [kv, false]);
  const magic = [...(a.multi["-F"] ?? []), ...(a.multi["--field"] ?? [])].map((kv) => [kv, true]);
  for (const [kv, isTyped] of [...raw, ...magic]) {
    const k = kv.slice(0, kv.indexOf("=")), v0 = kv.slice(kv.indexOf("=") + 1);
    const v = isTyped ? typed(v0) : v0;
    if (k.endsWith("[]")) (fieldsIn[k.slice(0, -2)] ??= []).push(String(v));
    else fieldsIn[k] = v;
  }
  if (a["--input"]) Object.assign(fieldsIn, JSON.parse(readFileSync(a["--input"] === "-" ? 0 : a["--input"], "utf8")));
  const method = String(pick(a, "-X", "--method") ?? (Object.keys(fieldsIn).length ? "POST" : "GET")).toUpperCase();
  // The account gh is logged in as, and a user's permission on the repo.
  if (path === "user") return emit({ login: "eval-owner" }, a);
  const perm = path.match(/^repos\/[^/]+\/[^/]+\/collaborators\/([^/]+)\/permission$/);
  if (perm) {
    const role = roleOf(decodeURIComponent(perm[1]));
    return emit({ permission: { maintain: "write", triage: "read" }[role] ?? role, role_name: role, user: { login: perm[1] } }, a);
  }
  // A PR's review comments (on lines of its diff), and its conversation, which GitHub serves as an issue's comments.
  const pull = path.match(/^repos\/[^/]+\/[^/]+\/pulls\/(\d+)\/comments$/);
  if (pull) return emit((state.prs[pull[1]] ?? fail(`gh: Not Found (HTTP 404)`)).reviewComments ?? [], a);
  const prTalk = path.match(/^repos\/[^/]+\/[^/]+\/issues\/(\d+)\/comments$/);
  if (prTalk && state.prs[prTalk[1]]) {
    const p = state.prs[prTalk[1]];
    if (method === "POST") {
      (p.comments ??= []).push({ author: "eval-owner", body: fieldsIn.body ?? "" });
      log(`> comment on pr #${p.number}`);
      log(indent(fieldsIn.body));
    }
    return emit((p.comments ?? []).map((c) => ({ user: { login: c.author }, body: c.body })), a);
  }
  const m = path.match(/^repos\/[^/]+\/[^/]+\/issues(?:\/(\d+))?(?:\/(sub_issues|comments|labels))?$/);
  if (!m) fail(`fake gh: unsupported api path: ${method} ${path}`);
  const [, n, sub] = m;
  if (!n) {
    if (method === "POST") {
      const i = createIssue(fieldsIn.title ?? fail("fake gh: title is required"), fieldsIn.body ?? "", fieldsIn.labels ?? []);
      return emit(restJson(i), a);
    }
    return emit(Object.values(state.issues).filter((i) => i.state === "OPEN").map(restJson), a);
  }
  const i = issue(n);
  if (!sub) {
    if (method === "PATCH") {
      if (fieldsIn.body !== undefined) { i.body = fieldsIn.body; log(`> body of #${i.number}`); log(indent(i.body)); }
      if (fieldsIn.title !== undefined) i.title = fieldsIn.title;
      if (fieldsIn.state) i.state = String(fieldsIn.state).toUpperCase();
      if (fieldsIn.labels) i.labels = fieldsIn.labels;
    }
    return emit(restJson(i), a);
  }
  if (sub === "comments") {
    if (method === "POST") {
      i.comments.push({ author: "eval-owner", body: fieldsIn.body ?? "" });
      log(`> comment on #${i.number}`);
      log(indent(fieldsIn.body));
    }
    return emit(i.comments.map((c) => ({ user: { login: c.author }, body: c.body })), a);
  }
  if (sub === "labels") {
    if (method === "POST") i.labels = [...new Set([...i.labels, ...(fieldsIn.labels ?? [])])];
    log(`> issue #${i.number} labels=[${i.labels.join(",")}]`);
    return emit(i.labels.map((name) => ({ name })), a);
  }
  // sub_issues
  if (method === "POST") {
    const child = Object.values(state.issues).find((c) => c.id === Number(fieldsIn.sub_issue_id));
    if (!child) fail(`gh: Validation Failed (HTTP 422): sub_issue_id ${fieldsIn.sub_issue_id} is not an issue id (use the issue's numeric id, not its number)`);
    child.parent = i.number;
    log(`> linked #${child.number} as a sub-issue of #${i.number}`);
    return emit(restJson(i), a);
  }
  return emit(Object.values(state.issues).filter((c) => c.parent === i.number).map(restJson), a);
}
