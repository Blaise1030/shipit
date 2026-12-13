# Factory: images on a request

- Status: approved (2026-12-13), with the F4.1 and F4.3 amendments of the plan review (approved 2026-12-13)
- Tracker: #147
- Areas:
  - the form: `factory/ui/src/NewRequest.tsx`, `factory/ui/src/lib/api.ts`
  - the request API: `factory/src/requests.ts`, `factory/src/api.ts` (its body limit), `factory/src/intake.ts` (the issue body)
  - storing and fetching images: a new `factory/src/attachments.ts`, using `worktree.ts`'s per-clone git lock
  - the run: `factory/src/stages.ts` (prompt lines), `factory/src/runner.ts` (the `claude` flags)
  - skills: `skills/buildit/SKILL.md`, `skills/shipit/SKILL.md` (the `Images:` line)
  - tests and docs: `factory/e2e/harness/`, `factory/AGENTS.md`
- Cost: $unknown · model claude-opus-5-5 · review claude-opus-5-5 · generated 2026-12-13

Terms:
- A **request** is the issue that the New request form opens ([factory-intake](2026-12-10-factory-intake.md) F1; the form is [factory-requests-sidebar](2026-12-12-factory-requests-sidebar.md) F2.1).
- A **run** is one `claude` invocation for one issue. Today a run is `claude -p` started by `runner.ts`. The approved [factory-herdr](2026-12-12-factory-herdr.md) spec (not built yet, #143) moves runs into herdr. Both pass the run's flags to `claude`.
- `logDir` is the shipit.yml folder for run files (default `~/.shipit/logs`).
- The **attachments branch** is `shipit-attachments`, a branch in the request's repo that holds only images.

## Problem

The owner often has a screenshot of a bug or a mockup of what they want. The New request form takes only a title, text and a model (`NewRequest.tsx`, `requests.ts`), so the picture can't go with the request. The agent then builds from a description of something it could have seen.

GitHub has no API for attaching an image to an issue: only drag-and-drop in the browser does it. So the factory must store the images itself, somewhere both the owner (on GitHub) and the agent (on disk) can see them.

## Flows

```mermaid
flowchart LR
  F[form: pick, drop or paste] --> S[factory checks the bytes] --> B[git: commit to shipit-attachments, push] --> I[issue body links them]
  I --> R[before a run: fetch to logDir] --> P[prompt: Images: paths]
```

### F1: Attach images to a request
`owner adds images to the New request form and sends it → sees the new issue on GitHub with the images in its body`

- F1.1: Given the New request form, then it has an **Images** field that takes files from a file picker, from drag-and-drop onto the field, and from a paste anywhere in the form. Each added image shows as a thumbnail with its file name and a **Remove** button.
- F1.2: Given images in the form, when the owner sends it, then the created issue's body has a `## Images` section after `## Request`, with one `![<file name>](<link>)` line per image, in the order they were added. Each link points to the image on the attachments branch, so GitHub shows it inline.
- F1.3: Given a request with no images, then the form, the API and the issue body work as they do today, with no `## Images` section.
- F1.4: Given a request that was created, then the form clears its images along with the title and text. Given one that failed, the form keeps them, so the owner can send again.

### F2: Refuse images the factory won't take
`owner adds an image the factory won't take → sees which one and why; nothing is uploaded or created`

- F2.1: Given a file that isn't PNG, JPEG, GIF or WebP, or is over 5 MB, or would be the sixth image, then the form doesn't add it and says which file and why (`<name>: not a PNG, JPEG, GIF or WebP image`, `<name>: over 5 MB`, `at most 5 images`).
- F2.2: Given a body that breaks an F2.1 rule and reaches `POST /api/requests` anyway, then the API answers `400` naming the image and the rule, pushes nothing and creates no issue. The type is read from the file's first bytes, never from its name or a declared type. SVG is refused, because it can carry script.
- F2.3: Given a push that fails, then the API answers `502` with the first line of git's error and creates no issue. A commit that did reach the branch stays there, and sending again reuses its images (F3.2).

### F3: Images are kept on their own branch, never on `main`
`owner opens the repo → sees the images on shipit-attachments, and main untouched`

- F3.1: Given a repo with no attachments branch, when its first image is stored, then the factory creates `shipit-attachments` as a commit with no parent, so it shares no history or files with `main`.
- F3.2: Given an image, then it is stored at `images/<sha256 of its bytes>.<ext>`. An image that is already there isn't added again.
- F3.3: Given two requests storing images in one repo at the same time, then both are created with all their images, and neither push overwrites the other's.
- F3.4: Given any request, then the factory changes no branch except `shipit-attachments`, and doesn't touch the clone's checked-out files or current branch.

### F4: The run sees the images
`the factory starts a run on an issue with images → the agent reads them from disk as part of the request`

- F4.1: Given any run whose issue body has a `## Images` section, then before the run starts, the factory empties `<logDir>/<owner>-<repo>/issue-<n>.images/` and copies each image it links into it, so the folder holds only those images. The run's prompt then has the line `Images: <absolute path>, …`, in the order of the issue body.
- F4.2: Given a line in `## Images` that doesn't link to this repo's attachments branch at `images/<sha256>.<ext>`, then the factory ignores it, logs why and never fetches it.
- F4.3: Given a factory link whose file isn't on the branch, or whose bytes don't hash to its name, then the run doesn't start. The issue gets the blocked label and a comment naming the image and the reason, as an unstartable run does (`blocked.ts`'s `blockUnstartable`), and removing the label retries it. Given a fetch of the branch that fails (a network or auth error), then the run doesn't start and the issue isn't blocked: the next poll tries again, as for other failures a retry can fix.
- F4.4: Given a run with an `Images:` line, then `claude` gets `--add-dir <that folder>`, so the agent reads the images without a permission prompt. It is given no other folder outside the worktree.
- F4.5: Given the `buildit` and `shipit` skills, then each says that an `Images:` prompt line lists images that are part of the request, to read before starting the work (as each already says for the `Answers:` line).

## Approach

The factory stores images with plain `git` in the repo's local clone, which shipit.yml already names. It writes the objects and builds a commit on top of `origin/shipit-attachments`, or with no parent the first time. It pushes that commit to the branch without checking anything out. If the push is refused because the branch moved, it fetches, rebuilds the commit and pushes once more (F3.3). The work runs inside `worktree.ts`'s `oneAtATimeIn`, so it takes turns with the clone's other git commands. Before a run, the factory fetches the branch, copies the linked images into `logDir`, and adds `--add-dir` and the `Images:` line. Both runners already pass the run's flags to `claude`, so this works whichever runner is live.

Rejected:
- **GitHub's file API through `gh`:** more code (stdin for `gh`, a write queue, a fake of the file API in the harness). The harness already gives each repo a real bare `origin` that plain git can push to.
- **Images only on the factory's machine:** they don't show on GitHub, and they're lost when the factory moves to another machine.
- **The owner pastes images into the issue in the browser:** the form gets no upload, and the factory would have to fetch arbitrary user-content links.
- **Commit to `main` or to a feature branch:** it puts binaries in the product's history, and needs a PR to land.
- **Images in a git-ignored folder in the worktree:** that relies on each repo's ignore rules, and an agent's `git add -A` could commit them.

Changed shapes:

```ts
// POST /api/requests body (CHANGED). This route takes up to 36 MB:
// 5 images × 5 MB is about 33.3 MB in base64, plus room for the JSON. Other routes keep 256 KB.
interface RequestBody { repo: string; title: string; text: string; buildModel?: string;
  images?: { name: string; data: string /* base64 */ }[] }
```

```markdown
<!-- Issue body (CHANGED): ## Images follows ## Request when there are images -->
## Images

![login-bug.png](https://github.com/<owner>/<repo>/blob/shipit-attachments/images/<sha256>.png?raw=true)
```

```text
Images: /Users/<you>/.shipit/logs/<owner>-<repo>/issue-<n>.images/<sha256>.png, …   (CHANGED: a new prompt line)
```

**Checked (2026-12-13, a throwaway private repo):** GitHub renders a `blob/…?raw=true` link in a private repo's issue as an inline `<img>` with that same `src` (not proxied), so a member's browser loads it with their GitHub session. Without a login the link answers 404. Not yet seen in a logged-in browser: the owner was asked to confirm. If it ever doesn't show, the link becomes the image's page on GitHub (no `?raw=true`), and the agent is unaffected.

**Security:** images come only from the token holder through the form (`server.ts` checks the token, Host and Origin). The type comes from the bytes, SVG is refused, and file names never become paths. A run reads only content-addressed files from its own repo's attachments branch, and checks each hash. The PR runs `/security-review`, as every `factory/` PR does.

## Out of scope

- Images in answers, requests for changes, or comments on the request page.
- `shipit-factory request --image <path>` on the CLI. The API shape allows it later.
- Copying a spec request's images into its slices' issues. F4.1 already serves any issue that has a `## Images` section, so this needs only a later change to how `shipit` tracks slices.
- Images pasted into the issue in GitHub's browser.
- Deleting images from the attachments branch.

## Open questions

None. The owner approved the spec with these recommendations (2026-12-13): images live on the `shipit-attachments` branch of the request's repo; only the New request form takes them; the limits are PNG, JPEG, GIF or WebP, at most 5 images, at most 5 MB each.

## Release notes

You can now add screenshots and mockups to a factory request. They show on the GitHub issue, and the agent that works on the request reads them.
