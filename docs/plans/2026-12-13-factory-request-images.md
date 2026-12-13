# Factory: images on a request: slice plan

- Status: draft
- Spec: [docs/specs/2026-12-13-factory-request-images.md](../specs/2026-12-13-factory-request-images.md)
- Parent: <filed when tracked>
- Cost: $unknown · model claude-opus-5-5 · review claude-opus-5-5 · generated 2026-12-13

```mermaid
flowchart LR
  S1[Slice 1: attach images, see them on the issue] --> S2[Slice 2: the run sees the images]
  S1 --> S3[Slice 3: refused images and failed pushes]
```

Slices 2 and 3 run in parallel once slice 1 is merged ([branching.md](../conventions/branching.md): no building on unmerged work). Slice 2 touches `runner.ts`, `stages.ts`, `poll.ts`, `queue.ts`, `resume.ts` and `blocked.ts`. The herdr slices (#144–#146) change most of these files too. Whichever merges second rebases onto the other. Neither waits for the other, because both runners pass the run's flags to `claude` the same way.

**Before slice 1 starts:** check that a `blob/…?raw=true` link shows inline in a private repo's issue for a member (spec § Approach, "Not checked yet"). The link form is then settled before slice 1 writes it and slice 2 parses it. If it doesn't show, the spec's fallback link form is used from the start.

## Slice 1: Attach images to a request and see them on the issue (walking skeleton)

- Tracker: <filed when tracked>
- Depends on: none
- Flow: owner adds images to the New request form and sends it → sees the new issue on GitHub with the images in its body
- Acceptance criteria:
  - F1.1: Given the New request form, then it has an **Images** field that takes files from a file picker, from drag-and-drop onto the field, and from a paste anywhere in the form. Each added image shows as a thumbnail with its file name and a **Remove** button.
  - F1.2: Given images in the form, when the owner sends it, then the created issue's body has a `## Images` section after `## Request`, with one `![<file name>](<link>)` line per image, in the order they were added. Each link points to the image on the attachments branch, so GitHub shows it inline.
  - F1.3: Given a request with no images, then the form, the API and the issue body work as they do today, with no `## Images` section.
  - F1.4: Given a request that was created, then the form clears its images along with the title and text. Given one that failed, the form keeps them, so the owner can send again.
  - F3.1: Given a repo with no attachments branch, when its first image is stored, then the factory creates `shipit-attachments` as a commit with no parent, so it shares no history or files with `main`.
  - F3.2: Given an image, then it is stored at `images/<sha256 of its bytes>.<ext>`. An image that is already there isn't added again.
  - F3.4: Given any request, then the factory changes no branch except `shipit-attachments`, and doesn't touch the clone's checked-out files or current branch.
  - F2.2: Given a body that breaks an F2.1 rule and reaches `POST /api/requests` anyway, then the API answers `400` naming the image and the rule, pushes nothing and creates no issue. The type is read from the file's first bytes, never from its name or a declared type. SVG is refused, because it can carry script.
- End-to-end test: `factory/ui/e2e/request-images.spec.ts`: start the factory on a harness repo; open + New request; choose two PNGs with the file picker, drop a third, and paste a fourth; remove one; send. Then: the fake `gh` issue's body has `## Images` with three links in the order added; the bare `origin` has `shipit-attachments` with no parent, holding `images/<sha256>.png` for each image; `main` and the clone's checked-out branch and files are unchanged; the form is empty. Send a second request with one of the same images: the branch gets no new file for it. Send one with no images: the body has no `## Images`. Post an SVG, and a text file named `.png`, straight to `/api/requests`: each gets `400` naming the image; nothing is pushed, and no issue is created.
- Unit tests: F1.1, F1.4 in `factory/ui/src/NewRequest.test.tsx`; F1.2, F1.3 in `factory/src/requests.test.ts` and `intake.test.ts`; F3.1, F3.2, F3.4 in `factory/src/attachments.test.ts` (a real temp clone with a bare origin); F2.2 in `attachments.test.ts` (each type from its first bytes, SVG, size, count) and `requests.test.ts` (no push, no issue)
- Touches: `factory/ui/src/NewRequest.tsx`, `factory/ui/src/lib/api.ts`, `factory/src/requests.ts`, `factory/src/api.ts` (the route's 36 MB limit), `factory/src/intake.ts`, `factory/src/attachments.ts` (new), `factory/AGENTS.md`
- Builds: the `POST /api/requests` `images` field and the server's image checks (the extension comes from the bytes, never the name); the `## Images` issue-body section and its link form; storing on `shipit-attachments` with git, inside `oneAtATimeIn`: fetch `origin/shipit-attachments`, build the commit without a checkout, push it to the branch. The factory has never pushed before, so every `git` fetch and push this adds runs with `GIT_TERMINAL_PROMPT=0` and a 60-second timeout. A push that asks for credentials or stalls then fails, instead of holding the clone's lock.
- Owner: Blaise1030  ·  Shared seams: none
- Not in this slice: the form's own refusals (slice 3: until then a bad image is refused by the API's `400` when sending); a failed or raced push (slice 3); anything at run time (slice 2)
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, and the PR links this item

## Slice 2: The run sees the images

- Tracker: <filed when tracked>
- Depends on: 1
- Flow: the factory starts a run on an issue with images → the agent reads them from disk as part of the request
- Acceptance criteria:
  - F4.1: Given any run whose issue body has a `## Images` section, then before the run starts, the factory empties `<logDir>/<owner>-<repo>/issue-<n>.images/` and copies each image it links into it, so the folder holds only those images. The run's prompt then has the line `Images: <absolute path>, …`, in the order of the issue body.
  - F4.2: Given a line in `## Images` that doesn't link to this repo's attachments branch at `images/<sha256>.<ext>`, then the factory ignores it, logs why and never fetches it.
  - F4.3: Given a factory link whose file isn't on the branch, or whose bytes don't hash to its name, then the run doesn't start. The issue gets the blocked label and a comment naming the image and the reason, as an unstartable run does (`blocked.ts`'s `blockUnstartable`), and removing the label retries it. Given a fetch of the branch that fails (a network or auth error), then the run doesn't start and the issue isn't blocked: the next poll tries again, as for other failures a retry can fix.
  - F4.4: Given a run with an `Images:` line, then `claude` gets `--add-dir <that folder>`, so the agent reads the images without a permission prompt. It is given no other folder outside the worktree.
  - F4.5: Given the `buildit` and `shipit` skills, then each says that an `Images:` prompt line lists images that are part of the request, to read before starting the work (as each already says for the `Answers:` line).
- End-to-end test: `factory/e2e/images.e2e.test.ts`: push two images to the harness origin's `shipit-attachments` (with slice 1's code), and give a request issue a body linking them plus one link to another site. Start the factory. Then: the fake `claude`'s argv has `--add-dir <logDir>/<owner>-<repo>/issue-<n>.images` and no other `--add-dir`; its prompt has `Images:` with the two paths in body order; the files' bytes match; the folder holds no file for the other link, and the factory log says why it was ignored. A stale file left in the folder beforehand is gone. Second issue: a link whose file on the branch doesn't hash to its name → no `claude` run, the issue gets the blocked label and a comment naming the image; fix the file, remove the label, and the run starts. Third issue: make the origin unreachable → no run, no blocked label; restore it → the next poll runs it. Restart the factory while an issue with images is `building` → the resumed run gets the same `Images:` line.
- Unit tests: F4.1, F4.2, F4.3 in `factory/src/attachments.test.ts`; F4.1 (the prompt line) in `factory/src/stages.test.ts`; F4.4 in `factory/src/runner.test.ts`; F4.5 in `test/` (skill-content tests, as `test/orchestrator-stops.test.js` checks the `Answers:` line)
- Touches: `factory/src/attachments.ts`, `factory/src/worktree.ts` (a byte-returning `readAtCommit`, under the same lock), `factory/src/stages.ts`, `factory/src/runner.ts`, `factory/src/poll.ts` (`run()`, the one place a run starts, for fresh and resumed runs), the claimed record in `factory/src/queue.ts` and `factory/src/resume.ts` (it needs the issue body), `factory/src/blocked.ts` (F4.3 reuses `blockUnstartable`; no new block path), `skills/buildit/SKILL.md`, `skills/shipit/SKILL.md`, `factory/e2e/harness/` (if the fake `claude` must record `--add-dir`), `factory/AGENTS.md`
- Builds: the `Images:` prompt line; reading images back from the branch with their hash check; `--add-dir` on the run. Fetches use slice 1's no-prompt timeout.
- Owner: Blaise1030  ·  Shared seams: none
- Not in this slice: copying images into a spec request's slice issues (out of scope in the spec)
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, and the PR links this item

## Slice 3: Refused images and failed pushes

- Tracker: <filed when tracked>
- Depends on: 1
- Flow: owner adds an image the factory won't take, or sends while a push fails or races another → sees which image and why, and nothing half-made
- Acceptance criteria:
  - F2.1: Given a file that isn't PNG, JPEG, GIF or WebP, or is over 5 MB, or would be the sixth image, then the form doesn't add it and says which file and why (`<name>: not a PNG, JPEG, GIF or WebP image`, `<name>: over 5 MB`, `at most 5 images`).
  - F2.3: Given a push that fails, then the API answers `502` with the first line of git's error and creates no issue. A commit that did reach the branch stays there, and sending again reuses its images (F3.2).
  - F3.3: Given two requests storing images in one repo at the same time, then both are created with all their images, and neither push overwrites the other's.
- End-to-end test: `factory/ui/e2e/request-images-refused.spec.ts`: in the form, add a `.txt` renamed to `.png`, a 6 MB PNG, an SVG, and six valid images, and see each message, with five images kept. Give the bare origin a `pre-receive` hook that refuses pushes: send from the form → the form shows the `502` with git's first line, keeps its images, and no issue exists; remove the hook and send again → created. Make the push stall (a hook that sleeps past the timeout) → `502`, and the clone's next git command still runs. Make the hook push a new commit to `shipit-attachments` from another clone just before the factory's push lands, so the factory's first push is refused: the request is still created, and the branch holds both the other clone's image and the request's. Send two requests at once, each with a different image: both issues exist with their images.
- Unit tests: F2.1 in `factory/ui/src/NewRequest.test.tsx`; F2.3 and F3.3 in `factory/src/attachments.test.ts` (a refused push; a push rejected because the branch moved, then fetched, rebuilt and pushed once more)
- Touches: `factory/ui/src/NewRequest.tsx`, `factory/src/requests.ts`, `factory/src/attachments.ts`
- Builds: the form's checks, with the same rules and messages as slice 1's API checks; the one fetch-rebuild-push retry when the branch moved
- Owner: Blaise1030  ·  Shared seams: none
- Not in this slice: anything at run time (slice 2)
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, and the PR links this item

## Criteria coverage

| Criterion | Slice |
|---|---|
| F1.1, F1.2, F1.3, F1.4 | 1 |
| F2.2 | 1 |
| F2.1, F2.3 | 3 |
| F3.1, F3.2, F3.4 | 1 |
| F3.3 | 3 |
| F4.1, F4.2, F4.3, F4.4, F4.5 | 2 |

Each of the 16 criteria is in exactly one slice.

## Deployment

Merge only: merging to `main` deploys the plugin, and the factory runs from a local clone. After the last slice merges, with no run active, the owner runs `git pull` and `npm install` in `factory/`, then restarts the factory. No deployment item is filed.
