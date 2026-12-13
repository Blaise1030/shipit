# Factory: images on a request: slice plan

- Status: approved (2026-12-13), revision 2: `gh --attach` (revision 1, a `shipit-attachments` branch, was approved earlier the same day and never built)
- Spec: [docs/specs/2026-12-13-factory-request-images.md](../specs/2026-12-13-factory-request-images.md)
- Parent: #147
- Cost: $unknown · model claude-opus-5-5 · review claude-opus-5-5 · generated 2026-12-13

```mermaid
flowchart LR
  S1[Slice 1: attach images, see them on the issue] --> S2[Slice 2: the run sees the images]
  S1 --> S3[Slice 3: the form refuses images; gh too old]
```

Slices 2 and 3 run in parallel once slice 1 is merged ([branching.md](../conventions/branching.md): no building on unmerged work).

**Herdr.** Slice 2 touches `runner.ts`, `stages.ts`, `poll.ts`, `queue.ts`, `resume.ts` and `blocked.ts`, and the herdr slices (#144–#146) change most of these files too. Whichever of slice 2 and herdr slice 1 (#144) merges second rebases onto the other. It must also keep F3.4 true for the runner that is live then: `--add-dir` reaches `claude`, through `agent start … -- <flags>` under herdr. Otherwise the agent stops at a permission dialog.

**Fake `gh`.** The fake in `factory/e2e/harness/` grows with the slices:
- Slice 1: `issue create --body-file … --attach … --label …`, which rewrites each `./<file>` reference to a fake attachment link and keeps the bytes, so tests can read them back. A test can mark an upload as failing: the issue is still created, and the fake prints its URL and exits non-zero, as the real `gh` does.
- Slice 2: `gh api <attachment link>`, which serves those bytes, with a 404 or a network error for a link a test names.
- Slice 3: `--version`.

## Slice 1: Attach images to a request and see them on the issue (walking skeleton)

- Tracker: #148
- Depends on: none
- Flow: owner adds images to the New request form and sends it → sees the new issue on GitHub with the images in its body, and no run starts without them
- Acceptance criteria:
  - F1.1: Given the New request form, then it has an **Images** field that takes files from a file picker, from drag-and-drop onto the field, and from a paste anywhere in the form. Each added image shows as a thumbnail with its file name and a **Remove** button.
  - F1.2: Given images in the form, when the owner sends it, then the created issue's body has a `## Images` section after `## Request`, with one `![<file name>](<attachment link>)` line per image, in the order they were added. The images are uploaded with `gh issue create --attach`, so GitHub shows them as it shows any image dragged into an issue.
  - F1.3: Given a request with no images, then the form, the API and the issue body work as they do today, with no `## Images` section and no `--attach`.
  - F1.4: Given a request that was created, then the form clears its images along with the title and text. Given one that failed, the form keeps them, so the owner can send again.
  - F1.5: Given a request with images, then its issue is created with `factory:request` and `factory:blocked` together, so the poll can't start a run while the uploads are unknown. `factory:blocked` is removed once every image has an attachment link. If that removal fails, the issue stays blocked, and the reply and the form say to remove the label to start the run.
  - F2.2: Given a body that breaks an F2.1 rule and reaches `POST /api/requests` anyway, then the API answers `400` naming the image and the rule, uploads nothing and creates no issue. The type is read from the file's first bytes, never from its name or a declared type. SVG is refused, because it can carry script. The owner's file names reach the issue only as alt text, with every character other than letters, digits, space, `.`, `_` and `-` replaced by `_`. They are never a path or a `gh` argument.
  - F2.3: Given a request whose issue is created but some of its images fail to upload, then the issue keeps the images that worked. An image is missing when its line in the created issue's `## Images` doesn't carry an attachment link. The issue keeps `factory:blocked` (F1.5), and gets a comment naming each missing image. The API answers `201` with the issue and the names of the missing images, and the form shows both. Removing `factory:blocked` lets the run start with the images the issue has. To add a missing one first, the owner edits the issue in GitHub's browser and drops the image into the `## Images` section.
- End-to-end test: `factory/ui/e2e/request-images.spec.ts`. Start the factory on a harness repo and open + New request. Choose two PNGs with the file picker, drop a JPEG and paste a GIF, remove one, and send. Then:
  - the fake `gh` got one `issue create` with absolute `--body-file` and `--attach` paths, named `1.<ext>` and so on, and `--label factory:request,factory:blocked`;
  - the issue's body has `## Images` after `## Request`, with three attachment links in the order added, and each alt text is the file's name;
  - `factory:blocked` was removed, and the form is empty.

  Send one with no images: no `--attach`, no `## Images`, and only `factory:request`, as today. Mark one of two images as failing and send: the form shows the issue and the missing image's name; the issue keeps `factory:blocked` and has a comment naming the missing image; no `claude` run starts across two polls; remove the label, and the run starts. Post an SVG, and a text file named `.png`, straight to `/api/requests`: each gets `400` naming the image, and `gh` gets no `issue create`.
- Unit tests:
  - F1.1, F1.4 in `factory/ui/src/NewRequest.test.tsx`
  - F1.2, F1.3, F1.5, F2.3 in `factory/src/requests.test.ts` and `intake.test.ts`, including a failed removal of `factory:blocked`
  - F2.3 also in `github.test.ts`: a non-zero `gh` exit that still printed an issue URL
  - F2.2 in `factory/src/attachments.test.ts` and `requests.test.ts` (no upload, no issue). The checks: each type from its first bytes; SVG; size; count; file names with `[`, `]`, `)`, a backtick, a newline and `](https://example.com)` becoming safe alt text. A round-trip test: the `## Images` writer's output parsed back by its parser, with a `## Images` line in the request text too
- Touches: `factory/ui/src/NewRequest.tsx`, `factory/ui/src/lib/api.ts`, `factory/src/requests.ts`, `factory/src/api.ts` (the route's 36 MB limit), `factory/src/intake.ts`, `factory/src/github.ts` (`createIssue` with a body file and attachments, reading the URL on a non-zero exit), `factory/src/attachments.ts` (new: the checks, and the one writer and parser of `## Images`), `factory/e2e/harness/`, `factory/AGENTS.md`
- Builds: the `POST /api/requests` `images` field and the server's checks; `## Images`, written with `./<n>.<ext>` references that `gh` rewrites; `gh issue create --attach` from a temporary folder that is removed afterwards; the blocked-until-uploaded labels
- Owner: Blaise1030  ·  Shared seams: none
- Not in this slice: the form's own refusals (slice 3: until then, the API's `400` refuses a bad image when the owner sends); the `gh` version check (slice 3); anything at run time (slice 2)
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, and the PR links this item

## Slice 2: The run sees the images

- Tracker: #149
- Depends on: 1
- Flow: the factory starts a run on an issue with images → the agent reads them from disk as part of the request
- Acceptance criteria:
  - F3.1: Given any run whose issue (the one its prompt names) has a `## Images` section in its body, then before the run starts, the factory empties `<logDir>/<owner>-<repo>/issue-<n>.images/` and downloads the first 5 attachment links in the body's last `## Images` section into it with `gh api`, so the folder holds only those images. The run's prompt then has the line `Images: <absolute path>, …`, in the order of the issue body.
  - F3.2: Given a line in `## Images` whose link isn't an attachment link, or is past the fifth, or whose bytes aren't a PNG, JPEG, GIF or WebP, or that is over 5 MB (the download stops reading at 5 MB), then the factory leaves it out of the folder and the `Images:` line, and logs why. It never fetches any other kind of link.
  - F3.3: Given an attachment link that answers 404, then the run doesn't start. The issue gets `factory:blocked` and a comment naming the image, as an unstartable run does (`blocked.ts`'s `blockUnstartable`). The comment says the factory's `gh` login can't read the link, and to replace or remove it, then remove the label to retry. Given any other failed download (a network or auth error), then the run doesn't start and the issue isn't blocked: the claim is dropped with a warning and the next poll tries again, as `poll.ts`'s `run()` already does for a run that couldn't start.
  - F3.4: Given a run with an `Images:` line, then `claude` gets `--add-dir <that folder>`, so the agent reads the images without a permission prompt. It is given no other folder outside the worktree.
  - F3.5: Given the `buildit` and `shipit` skills, then each says that an `Images:` prompt line lists images that are part of the request, to read before starting the work (as each already says for the `Answers:` line).
- End-to-end test: `factory/e2e/images.e2e.test.ts`. Give a request issue a body whose last `## Images` has two attachment links (the fake `gh` serves their bytes), a link to another site, an attachment link serving an SVG and one serving 6 MB. Leave a stale file in the images folder, then start the factory. Then:
  - the fake `claude`'s argv has `--add-dir <logDir>/<owner>-<repo>/issue-<n>.images` and no other `--add-dir`;
  - its prompt has `Images:` with the two paths in body order, and their bytes match;
  - the folder holds only those two files, and the factory log says why each of the other three was left out.

  Second issue: an attachment link that answers 404 → no `claude` run; the issue gets `factory:blocked` and a comment saying to replace or remove the link. Third issue: a network error → no run, no blocked label; clear the error → the next poll runs it. Restart the factory while an issue with images is `building` → the resumed run gets the same `Images:` line.
- Unit tests: F3.1, F3.2, F3.3 in `factory/src/attachments.test.ts`; F3.1 (the prompt line) in `factory/src/stages.test.ts`; F3.4 in `factory/src/runner.test.ts`; F3.5 in `test/` (skill-content tests, as `test/orchestrator-stops.test.js` checks the `Answers:` line)
- Touches:
  - `factory/src/attachments.ts`: uses slice 1's parser
  - `factory/src/github.ts`: downloads an attachment, stops reading at 5 MB, and tells a 404 from other failures
  - `factory/src/stages.ts`, `factory/src/runner.ts`
  - `factory/src/queue.ts` and `factory/src/resume.ts`: the claimed record gets the parsed image links at claim time, as it gets `models` today (`queue.ts` parses the body, and `resume.ts` copies it along)
  - `factory/src/poll.ts`: `run()` is the one place a run starts, for fresh and resumed runs
  - `factory/src/blocked.ts`: F3.3 reuses `blockUnstartable`, with no new block path
  - `skills/buildit/SKILL.md`, `skills/shipit/SKILL.md`, `factory/e2e/harness/`, `factory/AGENTS.md`
- Builds: downloading attachment links before a run; the `Images:` prompt line; `--add-dir` on the run
- Owner: Blaise1030  ·  Shared seams: `factory/e2e/harness/` and `github.ts` with slice 3 (small, separate additions)
- Not in this slice: copying images into a spec request's slice issues (out of scope in the spec)
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, and the PR links this item

## Slice 3: The form refuses images, and an old `gh` is named

- Tracker: #150
- Depends on: 1
- Flow: owner adds an image the factory won't take, or runs a `gh` too old for attachments → sees which image or which version, and why
- Acceptance criteria:
  - F2.1: Given a file that isn't PNG, JPEG, GIF or WebP, or is over 5 MB, or would be the sixth image, then the form doesn't add it and says which file and why (`<name>: not a PNG, JPEG, GIF or WebP image`, `<name>: over 5 MB`, `at most 5 images`).
  - F2.4: Given a `gh` older than 2.99.0, then `shipit-factory start` prints one line naming the installed version and the one images need. A request with images is answered `422` with the same text, and creates no issue. A request without images works as before.
- End-to-end test: `factory/ui/e2e/request-images-refused.spec.ts`. In the form, add a `.txt` renamed to `.png`, a 6 MB PNG, an SVG, and then six valid images: each refused file shows its message, and five images are kept. Then make the fake `gh --version` answer 2.98.0 and restart the factory: `start` prints the version line; a request with images gets `422` and creates no issue; one without images is created.
- Unit tests: F2.1 in `factory/ui/src/NewRequest.test.tsx`; F2.4 in `factory/src/poll.test.ts` (the line from `startupReport`) and `factory/src/requests.test.ts` (the `422`)
- Touches: `factory/ui/src/NewRequest.tsx` (its checks use the same rules and messages as `attachments.ts`, from a small module with no Node imports that both share, as the form already imports `models.ts`), `factory/src/github.ts` (the `gh` version), `factory/src/poll.ts` (`startupReport`), `factory/src/requests.ts`, `factory/e2e/harness/`
- Builds: the form's checks; the `gh` version check
- Owner: Blaise1030  ·  Shared seams: `factory/e2e/harness/` and `github.ts` with slice 2 (small, separate additions)
- Not in this slice: anything at run time (slice 2)
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, and the PR links this item

## Criteria coverage

| Criterion | Slice |
|---|---|
| F1.1, F1.2, F1.3, F1.4, F1.5 | 1 |
| F2.2, F2.3 | 1 |
| F2.1, F2.4 | 3 |
| F3.1, F3.2, F3.3, F3.4, F3.5 | 2 |

Each of the 14 criteria is in exactly one slice.

## Deployment

Merge only: merging to `main` deploys the plugin, and the factory runs from a local clone. After the last slice merges, with no run active, the owner runs `git pull` and `npm install` in `factory/`, then restarts the factory. `gh` must be 2.99.0 or later; this machine has 2.107.0. No deployment item is filed.
