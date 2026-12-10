# Factory: add repos from GitHub

- Status: draft
- Tracker: none yet (filed with the plan)
- Areas: `factory/src/` (`api.ts`, `server.ts`, `github.ts`, `settings.ts`, `repoHealth.ts`, NEW `repos.ts`), `factory/ui/` (NEW Repos tab), `factory/e2e/harness/` (fake `gh repo list`), `factory/AGENTS.md`
- Part 5. Builds on [factory-ui](2026-12-10-factory-ui.md) (**P3**): P3-F5 edits the repos already in `shipit.yml` but can't add one, so New request lists one repo. Ids **P1-F…**, **P3-F…** are in [factory-loop](2026-12-10-factory-loop.md) and P3. This is the shipit factory's dashboard; tabsh's factory mode is separate.

## Problem

The factory watches only the repos listed in `shipit.yml`. Adding one means editing the file by hand and restarting, so the New request form shows one repo, and you can't see which of your GitHub repos the factory could watch.

## Flows

```mermaid
flowchart LR
  L[Repos tab] -->|search your GitHub repos| P[pick one + its local folder]
  P -->|server checks the clone| A[added to shipit.yml]
  A -->|next poll| W[watching, or why not]
```

### F1: See and search your GitHub repos
`owner opens the Repos tab → sees the repos being watched and, below, their other GitHub repos with a search box`

- F1.1: Given the Repos tab, when it opens, then **Watching** lists each repo in `shipit.yml` with its state from the last poll (`watching`, `label mismatch`, `missing labels`, `needs /shipkit init`: P1-F5.4–F5.6, the words `describeState` uses), most recently active first.
- F1.2: Given the tab, when it opens, then **Your repositories** lists the repos the factory's `gh` login can see that aren't already watched, from `gh repo list` (the login's own repos and its organisations'), most recently pushed first, each as `owner/name` with `pushed <n> ago` and an **Add** button. Archived repos are left out.
- F1.3: Given the search box, when the owner types, then the list narrows to repos whose `owner/name` contains the text (case-insensitive), in the page, with no request per keystroke.
- F1.4: Given `GET /api/github/repos`, then the answer is cached in memory for 60 seconds, holds at most 200 repos, and a `gh` failure answers `502` with its message word for word, which the tab shows in place of the list. The other lists still show.

### F2: Add a repo
`owner clicks Add on a repo, confirms its local folder → the factory writes it to shipit.yml and watches it`

- F2.1: Given **Add**, when clicked, then a dialog asks for the **local folder** of the clone. It is prefilled when exactly one folder is found by F2.2, empty otherwise.
- F2.2: Given a repo `owner/name`, when the dialog opens, then the server looks for a clone only in the parent folders of the repos already watched and in `~/Developer`, one level deep, and returns a folder whose `origin` is that repo. It never lists any other folder to the browser, and answers at most 3 candidates.
- F2.3: Given a folder and a repo, when the owner confirms, then `POST /api/repos` `{ github, path }` checks the folder is a git clone whose `origin` is that repo (the check P3-F5.3 already makes), adds it through the settings writer (`settings.ts`), keeping the file's comments (P3 § Writes), and answers `201`.
- F2.4: Given a repo already watched, a repo not in `gh repo list`, an unreadable folder, or a folder whose `origin` is another repo, when it's posted, then the API answers `400` naming the field and `shipit.yml` is unchanged.
- F2.5: Given an added repo, when the next poll starts, then it is checked like any watched repo (P1-F5.4–F5.6). Until then its state is `waiting for the next poll`. The New request form lists it as soon as the add succeeds.
- F2.6: Given an added repo that is `missing labels`, when the owner clicks **Create labels**, then the factory creates the missing ones as `shipit-factory labels` does (`createMissingLabels`) and the tab shows each name created. It creates no others.

### F3: Stop watching a repo
`owner removes a repo from the list → the factory stops watching it, unless work is in flight`

- F3.1: Given a watched repo, when the owner picks **Stop watching** in its ⋮ menu, then it is removed from `shipit.yml` and the next poll skips it. Its issues, labels and worktrees on GitHub and on disk are left as they are.
- F3.2: Given a repo with an issue `building` or `inReview` (P3-F5.5), when **Stop watching** is clicked, then the API answers `409` with the reason and nothing changes.

### F4: Only the owner can change the list
`another web page, or someone without the token → can't add or remove a repo`

- F4.1: Given `GET /api/github/repos`, `POST /api/repos` and `DELETE /api/repos/<owner>/<name>`, then each needs the start token and passes the `Host` and `Origin` checks (P3-F1.3, F1.4), like every `/api/` route.
- F4.2: Given an added repo, then the factory acts on it only as it does on any watched repo: P1's trust check (P2-F9) still gates every run, so adding a repo does not let a stranger's label start one.

## Approach

**Server.** A new `repos.ts` holds the list, add, remove and clone-finding functions, and `api.ts` routes them. `github.ts` gains `listRepos` (`gh repo list <login-or-org> --json nameWithOwner,pushedAt,isArchived --limit 200`, one call per owner from `gh api user/orgs`, merged and sorted). Adding and removing call the existing `writeSettings`, so validation, the comment-preserving write and the busy-repo refusal are reused, not rewritten. The file's modification-time reload (P3-F5.6) picks the change up for the next poll.

**UI.** A Repos tab with the shadcn components as shipped (`input`, `button`, `card`, `dialog`, `dropdown-menu`, `badge`): a **Watching** list and a **Your repositories** list in the shape of the design the owner shared (a search box, rows with a name, a time and an action button, a ⋮ menu for the watched ones).

**Not a filesystem browser.** The browser never picks or lists a path: F2.2 finds candidates on the server from fixed places, and F2.3 re-checks whatever path comes back.

**Slicing.** 1: Add a repo end to end: list and search (F1), add with a typed folder (F2.1, F2.3, F2.4, F2.5), the token checks (F4). 2: the finishing flows: finding the clone (F2.2), Create labels (F2.6), Stop watching (F3). Both pass `/security-review`.

**Tests.** Unit per criterion. End to end (Playwright, with the fake `gh` extended with `repo list` and `api user/orgs`): open the Repos tab → see the harness repo as watched and two others → search narrows → Add one with its folder → `shipit.yml` has it with its comments intact → it appears in the New request form; a folder with the wrong `origin` is refused 400; with an `inReview` issue, Stop watching is refused 409.

Rejected:
- **A folder picker that browses the disk:** it would hand the browser a view of the owner's files.
- **Cloning the repo for the owner:** `git clone` of any repo through a web request is a wider surface than a folder check; the owner already has clones.
- **Watching every repo automatically:** every watched repo can start agent runs on its labelled issues.

## Out of scope

- Cloning repos, creating repos, or editing `labels`, `worktreeRoot` or the other file-only fields (P3 out of scope stays).
- Starting the factory's checks on demand: a new repo waits for the next poll.
- A `gh` login switch, or repos the login can't see.

## Open questions

Two decisions for the owner, each with my recommendation:
1. The clone is found only in the watched repos' parent folders and `~/Developer` (recommended), or anywhere under the home folder (slower, wider).
2. **Create labels** is a button in the tab (recommended), or an automatic step of Add (it would write to a repo before the owner has looked at its state).

## Release notes

A new Repos tab lists the repos you watch and, with a search box, the rest of your GitHub repos. Add one by confirming its local folder, create its missing labels with a click, or stop watching it, without editing `shipit.yml`.
