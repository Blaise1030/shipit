# Factory: add repos from GitHub

- Status: draft
- Tracker: none yet (filed with the plan)
- Areas: `factory/src/` (`api.ts`, `server.ts`, `github.ts`, `settings.ts`, `repoHealth.ts`, `graph.ts`, NEW `repos.ts`), `factory/ui/` (NEW Repos tab, New request form's repo list, `App.tsx` tab shell), `factory/e2e/harness/` (fake `gh repo list`, `gh api user/orgs`, `gh repo view`), `factory/AGENTS.md`
- Part 5. Builds on [factory-ui](2026-12-10-factory-ui.md) (**P3**): P3-F5 edits the repos already in `shipit.yml` but can't add one, so New request lists one repo. Ids **P1-F…**, **P2-F…**, **P3-F…** are in [factory-loop](2026-12-10-factory-loop.md), [factory-intake](2026-12-10-factory-intake.md) and P3. This is the shipit factory's dashboard; tabsh's factory mode is separate.

Terms: a **watched** repo is one in `shipit.yml` § `repos`; a **clone** is the owner's local git checkout of it; a repo's **state** is what `describeState` says after a health check (`watching`, `label mismatch`, `missing labels`, `needs /shipkit init`: P1-F5.4–F5.6).

## Problem

The factory watches only the repos listed in `shipit.yml`. Adding one means editing the file by hand, and the New request form shows only those repos. You can't see which of your GitHub repos the factory could watch.

## Flows

```mermaid
flowchart LR
  L[Repos tab] -->|search your GitHub repos| P[pick one + its local folder]
  P -->|server checks the clone| A[added to shipit.yml]
  A -->|checked at once| W[watching, or why not]
```

### F1: See and search your GitHub repos
`owner opens the Repos tab → sees the repos being watched and, below, their other GitHub repos with a search box`

- F1.1: Given the Repos tab, when it opens, then **Watching** lists each repo in `shipit.yml` with its state (`waiting for the next poll` if no check has run for it yet), sorted by `owner/name`.
- F1.2: Given the tab, when it opens, then **Your repositories** lists the repos the factory's `gh` login can see that aren't watched, most recently pushed first: for the login and for each organisation it belongs to, `gh repo list <owner> --json nameWithOwner,pushedAt,isArchived --limit 1000`, merged. Each row shows `owner/name`, `pushed <n> ago` and an **Add** button. Archived repos are left out.
- F1.3: Given the search box, when the owner types, then the list narrows in the page to repos whose `owner/name` contains the text (case-insensitive), with no request per keystroke. When the text is an exact `owner/name` that isn't in the list (a login with more than 1,000 repos, or one `gh repo list` doesn't show), the tab offers `Add <owner/name>`, which F2 then checks with `gh repo view`.
- F1.4: Given `GET /api/github/repos`, then a `gh` failure answers `502` with its message word for word, and the tab shows it in place of the second list only. If the list was cut at 1,000 for any owner, the tab says `Showing the 1000 most recently pushed; type owner/name to add another`.
- F1.5: Given `GET /api/repos` (new; the Repos tab and the New request form both read it), then it returns each watched repo's `github`, `path` and state from `shipit.yml` and the last health check, and runs no `gh` command. It replaces `State.repos` as the form's source, so a repo added since the last poll is listed at once.

### F2: Add a repo
`owner clicks Add on a repo, confirms its local folder → the factory writes it to shipit.yml and checks it`

- F2.1: Given **Add**, when clicked, then the row opens an inline form (not a dialog) with the **local folder** of the clone, prefilled when F2.2 finds exactly one, empty otherwise, and **Confirm** and **Cancel** buttons.
- F2.2: Given a repo `owner/name`, when the row opens, then the server looks for a clone only in the parent folders of the watched repos' paths and in `~/Developer`, one level deep, and returns the folders whose `origin` is that repo (at most 3). It never lists any other folder to the browser.
- F2.3 (the origin check is new code): Given a folder, then `repos.ts`'s `cloneOrigin(path)` runs `git -C <path> remote get-url origin` (fixed argv, no shell), and turns the URL (`https://github.com/o/n.git`, `git@github.com:o/n.git`, with or without `.git`, any case) into `o/n`. A folder is a clone of a repo when that matches the repo case-insensitively. This is the only place the factory reads a clone's remote.
- F2.4: Given `POST /api/repos` `{ github, path }`, when it arrives, then the server checks: `gh repo view <github>` succeeds; `github` isn't already watched; `path` is an absolute, existing, readable folder; `cloneOrigin(path)` is `github`. Any failure answers `400` naming the field (or `502` with `gh`'s message when `gh` itself failed), and `shipit.yml` is unchanged. This check applies to Add only; the Settings tab's `PUT` keeps P3-F5.3's checks, which don't read `origin`.
- F2.5: Given the checks pass, then the server adds the repo through `readSettings` then `writeSettings` (P3 § Writes: comments and spacing kept, temp file then rename), under a lock shared with Settings `PUT` so the two can't interleave, and answers `201`. It then runs one health check on that repo alone (`checkRepo`, the same read-only calls as a poll) and keeps the result, so the tab and the form show its state at once. The live poll picks the repo up at its next start, as it does any change to the file (P3-F5.6). A hand edit made between the read and the write is overwritten; P3 has the same gap.
- F2.6: Given a watched repo whose state is `missing labels`, when the owner clicks **Create labels**, then the factory creates that repo's missing labels as `shipit-factory labels` does and shows each name created. It creates nothing else, and nothing in any other repo (`createMissingLabels` gets a form for one repo).

### F3: Stop watching a repo
`owner stops watching a repo → the factory stops polling it, unless work is in flight`

- F3.1: Given a watched repo, when the owner clicks **Stop watching** (a button on its row; no menu), then `DELETE /api/repos/<owner>/<name>` removes it from `shipit.yml` through the same read, write and lock as F2.5 and the next poll skips it. Its issues, labels and worktrees are left as they are.
- F3.2: Given a repo with an issue `building` or `inReview` as the factory last saw it, or with a run claimed or active (`busyRepos`), when **Stop watching** is clicked, then the API answers `409` with the reason and nothing changes. "Last saw" means as of the last poll, so an issue labelled since then, up to one poll interval ago, isn't caught; that is accepted, and the Settings tab's removal has the same window (P3-F5.5).

### F4: Only the owner can change the list
`another web page, or someone without the token → can't add or remove a repo`

- F4.1a: Given `GET /api/github/repos`, `GET /api/repos` and `POST /api/repos`, then each needs the start token and passes the `Host` and `Origin` checks (P3-F1.3, F1.4).
- F4.1b: Given `DELETE /api/repos/<owner>/<name>`, then the same checks apply.
- F4.2: Given an added repo, then the factory acts on it only as on any watched repo: P2-F9's trust check still gates every run, so adding a repo doesn't let a stranger's label start one.
- F4.3 (P3-F6.1 amended): `GET /api/state` still runs no `gh` command. The routes of this spec that do are `GET /api/github/repos`, `POST /api/repos` and the Create labels action; the comment at the top of `api.ts` and P3-F6.1 say so.

## Approach

**Server.** A new `repos.ts` holds `listGithubRepos`, `findClones`, `cloneOrigin`, `addRepo`, `removeRepo` and `createLabelsFor`, and `api.ts` routes them. `github.ts` (the only module that runs `gh`) gains `listRepos(owner)`, `listOwners()` (`gh api user` and `gh api user/orgs`) and `repoExists(repo)` (`gh repo view`); `cloneOrigin` and `findClones` run `git`, so they live in `repos.ts` and use `worktree.ts`'s way of running git. Add and remove reuse `readSettings` and `writeSettings`: validation and the comment-preserving write come from there. Adding the lock means both the Settings `PUT` and these routes take it. `repoHealth.ts`'s `createMissingLabels` gets a one-repo form; `lastState` keeps the result of F2.5's check.

**UI.** A Repos tab, built from shadcn components added with the CLI and used as shipped: `input`, `button`, `card`, `badge` (all already there). No `dialog` and no `dropdown-menu`: Add opens an inline form in the row and Stop watching is a button, which keeps the page's JavaScript near today's 244.9 KB gzipped against the 300 KB budget (P3-F6.5, enforced by `bundleSize.ts`). The layout follows the owner's reference (a search box, rows with a name, a time and an action). `App.tsx` gains the tab, and the New request form reads `GET /api/repos` (F1.5).

**Not a filesystem browser.** The browser never lists or chooses a folder: F2.2 finds candidates on the server from fixed places, and F2.3 and F2.4 re-check whatever folder comes back.

**Slicing** (by flow; both slices have an end-to-end test and pass `/security-review`). 1: Add a repo end to end: F1, F2.1, F2.3, F2.4, F2.5 (typed folder), F4.1a, F4.2, F4.3. 2: the finishing flows: F2.2 (finding the clone), F2.6 (Create labels), F3 and F4.1b (the `DELETE` route and its checks).

**Tests.** Unit per criterion, with `cloneOrigin` tested on the URL shapes in F2.3. End to end (Playwright, with the fake `gh` extended with `repo list`, `api user`, `api user/orgs` and `repo view`): open Repos → see the harness repo watched and two others → search narrows → Add one with its folder → `shipit.yml` has it with its comments intact → its state shows and it appears in New request; a folder whose `origin` is another repo is refused 400 and the file is unchanged; a failing `gh repo list` shows its message and Watching still renders; with an `inReview` issue, Stop watching is refused 409.

Rejected:
- **A folder picker that browses the disk:** it would hand the browser a view of the owner's files.
- **Cloning the repo for the owner:** `git clone` of any repo through a web request is a wider surface than a folder check; the owner already has clones.
- **Watching every repo automatically:** every watched repo can start agent runs on its labelled issues.
- **A dialog and a ⋮ menu:** the design's menu and a modal would add two components and their JavaScript to a page near its budget; an inline form and a button do the same job.
- **Applying the new repo to the live config at add time:** the poll owns `f.config`, and swapping it mid-poll risks a half-new state; the file plus one health check is enough.
- **A cache of the GitHub list:** one `gh repo list` per owner when the tab opens is cheap enough; a cache would only add staleness.

## Out of scope

- Cloning repos, creating repos, editing `labels`, `worktreeRoot` or the other file-only fields (P3's out of scope stays).
- Running the full poll on demand: a new repo's first poll comes at the next interval.
- Switching the `gh` login, or repos the login can't see.
- Making the Settings tab's `PUT` read `origin` (F2.4).

## Open questions

Two decisions for the owner, each with my recommendation:
1. Look for the clone only in the watched repos' parent folders and `~/Developer` (recommended), or anywhere under the home folder (slower, wider).
2. **Create labels** is a button on the repo's row (recommended), or an automatic step of Add (it would write to a repo before the owner has seen its state).

## Release notes

A new Repos tab lists the repos you watch and, with a search box, the rest of your GitHub repos. Add one by confirming its local folder, create its missing labels with a click, or stop watching it, without editing `shipit.yml`.
