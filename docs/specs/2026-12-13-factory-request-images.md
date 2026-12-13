# Factory: images on a request

- Status: draft (revision 2: images now upload with `gh --attach`. Revision 1 was approved on 2026-12-13 and stored them on a `shipit-attachments` branch; none of it was built)
- Tracker: #147
- Areas:
  - the form: `factory/ui/src/NewRequest.tsx`, `factory/ui/src/lib/api.ts`
  - the request API: `factory/src/requests.ts`, `factory/src/api.ts` (its body limit), `factory/src/intake.ts` (the issue body)
  - GitHub: `factory/src/github.ts` (the only module that runs `gh`: `--attach` on create, downloading an attachment)
  - images: a new `factory/src/attachments.ts` (type checks, the `## Images` section, downloads before a run)
  - the run: `factory/src/stages.ts` (prompt lines), `factory/src/runner.ts` (the `claude` flags), `factory/src/poll.ts`, `queue.ts`, `resume.ts` (where a run starts), `factory/src/blocked.ts`
  - start-up: `factory/src/cli.ts` (the `gh` version check)
  - skills: `skills/buildit/SKILL.md`, `skills/shipit/SKILL.md` (the `Images:` line)
  - tests and docs: `factory/e2e/harness/` (the fake `gh`), `factory/AGENTS.md`
- Cost: $unknown · model claude-opus-5-5 · review claude-opus-5-5 · generated 2026-12-13

Terms:
- A **request** is the issue that the New request form opens ([factory-intake](2026-12-10-factory-intake.md) F1; the form is [factory-requests-sidebar](2026-12-12-factory-requests-sidebar.md) F2.1).
- A **run** is one `claude` invocation for one issue. Today a run is `claude -p` started by `runner.ts`. The approved [factory-herdr](2026-12-12-factory-herdr.md) spec (not built yet, #143) moves runs into herdr, which starts `claude` with `agent start … -- <flags>`. F3.4's `--add-dir` must reach `claude` either way.
- `logDir` is the shipit.yml folder for run files (default `~/.shipit/logs`).
- An **attachment link** is a link that matches `^https://github\.com/user-attachments/assets/[0-9a-f-]{36}$` exactly, with no query or fragment. That's what GitHub makes when a file is uploaded to an issue, from the browser or with `gh --attach`. A video gets the same kind of link, so the link alone doesn't say it's an image.

## Problem

The owner often has a screenshot of a bug or a mockup of what they want. The New request form takes only a title, text and a model (`NewRequest.tsx`, `requests.ts`), so the picture can't go with the request. The agent then builds from a description of something it could have seen.

## What I checked (2026-12-13, `gh` 2.107.0, a throwaway private repo)

- Since v2.99.0 (2026-09-01), `gh issue create --attach <file>` uploads an image and puts an attachment link in the issue's body. A body line `![alt](./file.png)` is rewritten to the uploaded link, with paths relative to the `--body-file`'s folder. It takes up to 50 files.
- If some uploads fail, `gh` still creates the issue with the ones that worked, prints its URL, and exits non-zero. (From `gh issue create --help`; not triggered in the check.)
- With the body file in a temporary folder referencing `![alt](./1.png)`, and `--attach <that folder>/1.png` (absolute) run from another folder, `gh` rewrote that line in place to an attachment link and appended nothing.
- In a private repo, an attachment link answers 404 without a login. With the `gh` login, `gh api <link>` returns the image's bytes.
- `issue comment`, `issue edit`, `pr create`, `pr comment`, `pr edit` and `pr review` take `--attach` too (from each command's `--help`).

## Flows

```mermaid
flowchart LR
  F[form: pick, drop or paste] --> S[factory checks the bytes] --> G[gh issue create --attach] --> I[issue shows the images]
  I --> R[before a run: gh api each link into logDir] --> P[prompt: Images: paths]
```

### F1: Attach images to a request
`owner adds images to the New request form and sends it → sees the new issue on GitHub with the images in its body`

Acceptance criteria:
- F1.1: Given the New request form, then it has an **Images** field that takes files from a file picker, from drag-and-drop onto the field, and from a paste anywhere in the form. Each added image shows as a thumbnail with its file name and a **Remove** button.
- F1.2: Given images in the form, when the owner sends it, then the created issue's body has a `## Images` section after `## Request`, with one `![<file name>](<attachment link>)` line per image, in the order they were added. The images are uploaded with `gh issue create --attach`, so GitHub shows them as it shows any image dragged into an issue.
- F1.3: Given a request with no images, then the form, the API and the issue body work as they do today, with no `## Images` section and no `--attach`.
- F1.4: Given a request that was created, then the form clears its images along with the title and text. Given one that failed, the form keeps them, so the owner can send again.
- F1.5: Given a request with images, then its issue is created with `factory:request` and `factory:blocked` together, so the poll can't start a run while the uploads are unknown. `factory:blocked` is removed once every image has an attachment link. If that removal fails, the issue stays blocked, and the reply and the form say to remove the label to start the run.

### F2: Refuse what the factory won't take
`owner adds an image the factory won't take, or some uploads fail → sees which image and why, and no run starts without its images`

Acceptance criteria:
- F2.1: Given a file that isn't PNG, JPEG, GIF or WebP, or is over 5 MB, or would be the sixth image, then the form doesn't add it and says which file and why (`<name>: not a PNG, JPEG, GIF or WebP image`, `<name>: over 5 MB`, `at most 5 images`).
- F2.2: Given a body that breaks an F2.1 rule and reaches `POST /api/requests` anyway, then the API answers `400` naming the image and the rule, uploads nothing and creates no issue. The type is read from the file's first bytes, never from its name or a declared type. SVG is refused, because it can carry script. The owner's file names reach the issue only as alt text, with every character other than letters, digits, space, `.`, `_` and `-` replaced by `_`. They are never a path or a `gh` argument.
- F2.3: Given a request whose issue is created but some of its images fail to upload, then the issue keeps the images that worked. An image is missing when its line in the created issue's `## Images` doesn't carry an attachment link. The issue keeps `factory:blocked` (F1.5), and gets a comment naming each missing image. The API answers `201` with the issue and the names of the missing images, and the form shows both. Removing `factory:blocked` lets the run start with the images the issue has. To add a missing one first, the owner edits the issue in GitHub's browser and drops the image into the `## Images` section.
- F2.4: Given a `gh` older than 2.99.0, then `shipit-factory start` prints one line naming the installed version and the one images need. A request with images is answered `422` with the same text, and creates no issue. A request without images works as before.

### F3: The run sees the images
`the factory starts a run on an issue with images → the agent reads them from disk as part of the request`

Acceptance criteria:
- F3.1: Given any run whose issue (the one its prompt names) has a `## Images` section in its body, then before the run starts, the factory empties `<logDir>/<owner>-<repo>/issue-<n>.images/` and downloads the first 5 attachment links in the body's last `## Images` section into it with `gh api`, so the folder holds only those images. The run's prompt then has the line `Images: <absolute path>, …`, in the order of the issue body.
- F3.2: Given a line in `## Images` whose link isn't an attachment link, or is past the fifth, or whose bytes aren't a PNG, JPEG, GIF or WebP, or that is over 5 MB (the download stops reading at 5 MB), then the factory leaves it out of the folder and the `Images:` line, and logs why. It never fetches any other kind of link.
- F3.3: Given an attachment link that answers 404, then the run doesn't start. The issue gets `factory:blocked` and a comment naming the image, as an unstartable run does (`blocked.ts`'s `blockUnstartable`). The comment says the factory's `gh` login can't read the link, and to replace or remove it, then remove the label to retry. Given any other failed download (a network or auth error), then the run doesn't start and the issue isn't blocked: the claim is dropped with a warning and the next poll tries again, as `poll.ts`'s `run()` already does for a run that couldn't start.
- F3.4: Given a run with an `Images:` line, then `claude` gets `--add-dir <that folder>`, so the agent reads the images without a permission prompt. It is given no other folder outside the worktree.
- F3.5: Given the `buildit` and `shipit` skills, then each says that an `Images:` prompt line lists images that are part of the request, to read before starting the work (as each already says for the `Answers:` line).

## Approach

The server checks each image's bytes. Then it writes the images to a temporary folder as `1.<ext>`, `2.<ext>`, …, together with a body file whose `## Images` section reads `![<file name>](./1.png)`. It calls `gh issue create --body-file <folder>/body.md --attach <folder>/1.png … --label factory:request,factory:blocked` with absolute paths, so `gh` uploads the images and rewrites each line to its attachment link. It reads the issue URL even when `gh` exits non-zero (F2.3), checks the created body, and removes `factory:blocked` only when every image has its link (F1.5). Then it removes the folder. One writer and one parser of the `## Images` section live in `attachments.ts`. Before a run, the factory downloads each attachment link with `gh api` into `logDir`, then adds `--add-dir` and the `Images:` line. Both runners already pass the run's flags to `claude`, so this works whichever runner is live.

Rejected:
- **A `shipit-attachments` branch in the repo, pushed with git** (revision 1): it needs an orphan branch, push timeouts and retries when the branch moves, for what `gh` now does in one flag. It does have one advantage, content-addressed files with a hash check, but the type check in F3.2 covers what that check protected.
- **Images only on the factory's machine:** they don't show on GitHub, and they're lost when the factory moves to another machine.
- **Commit to `main` or a feature branch:** it puts binaries in the product's history, and needs a PR to land.

Changed shapes:

```ts
// POST /api/requests body (CHANGED). This route takes up to 36 MB:
// 5 images × 5 MB is about 33.3 MB in base64, plus room for the JSON. Other routes keep 256 KB.
interface RequestBody { repo: string; title: string; text: string; buildModel?: string;
  images?: { name: string; data: string /* base64 */ }[] }

// 201 reply (CHANGED): missingImages only when some uploads failed (F2.3)
interface Created { number: number; url: string; missingImages?: string[] }
```

```markdown
<!-- Issue body (CHANGED): ## Images follows ## Request when there are images -->
## Images

![login-bug.png](https://github.com/user-attachments/assets/<id>)
```

```text
Images: /Users/<you>/.shipit/logs/<owner>-<repo>/issue-<n>.images/1.png, …   (NEW prompt line)
```

**Security:**
- Images come only from the token holder, through the form: `server.ts` checks the token, Host and Origin.
- The type is read from the bytes, and SVG is refused. File names are only ever alt text: the files are named `1.<ext>` and so on.
- A run fetches only attachment links, through `gh api`, and checks the bytes are an allowed image. An attachment link in a body can come from anyone who can edit the issue, and an image can carry text an agent reads, as issue text can today. `trust.ts` still decides who may start a run.
- The PR runs `/security-review`, as every `factory/` PR does.

## Out of scope

- Images in answers, requests for changes, or comments on the request page. `gh issue comment --attach` makes this a small follow-up.
- `shipit-factory request --image <path>` on the CLI. The API shape allows it later.
- Copying a spec request's images into its slices' issues. F3.1 already serves any issue that has a `## Images` section, so this needs only a later change to how `shipit` tracks slices.
- Images pasted into the issue in GitHub's browser outside `## Images`: the run doesn't download them.
- Deleting uploaded images: GitHub keeps them.

## Open questions

None. The owner decided (2026-12-13):
- Images upload with `gh --attach`.
- Only the New request form takes them.
- The limits are PNG, JPEG, GIF or WebP, at most 5 images, at most 5 MB each.
- When some uploads fail, the issue is kept with a comment naming the missing images. F2.3 adds the blocked label to that, so no run starts without them.

## Release notes

You can now add screenshots and mockups to a factory request. They show on the GitHub issue like any image you drag in, and the agent that works on the request reads them.
