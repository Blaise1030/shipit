// Slice 4 (#78): approve a spec, or request changes on a plan, from the Inbox.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { createHarness, type FakeIssue, type Harness } from "../../e2e/harness/index.ts";

const w = "acme/widget";
const SPEC = "factory:spec";
const PLAN = "factory:plan";
const AWAITING = "factory:awaiting-approval";
const MARKER = /<!-- shipit-factory:ui requestChanges [0-9a-f]{12} -->$/;

/** The comment the factory posts when a document awaits approval: its `- PR:` line names the feature's PR. */
const awaiting = (doc: string, pr: number) =>
  `<!-- shipit-factory:awaiting -->\nThe ${doc} is ready for your approval.\n\n- Document: \`docs/${doc}s/x.md\`\n- PR: https://github.com/${w}/pull/${pr}\n`;

/** A spec or plan awaiting approval, with the factory's awaiting comment naming `pr`. */
const doc = (number: number, title: string, stage: string, pr: number, createdAt: string, extra: Partial<FakeIssue> = {}): FakeIssue => ({
  repo: w, number, title, createdAt, labels: [stage, AWAITING],
  comments: [awaiting(stage === SPEC ? "spec" : "plan", pr)], commentAuthors: ["factory-bot"], ...extra,
});

/** A feature PR, which GitHub serves as an issue too: `gh issue comment` and `gh issue view` take its number. */
const pr = (number: number): FakeIssue => ({ repo: w, number, title: `PR ${number}`, labels: [] });

let h: Harness;
test.beforeEach(() => {
  h = createHarness();
});
test.afterEach(() => h.cleanup());

test("the Inbox approves a spec, requests changes on a plan, refuses a stale action, and resends after a failed label", async ({ page, request }) => {
  // One poll at start, then none during the test: the pending state stays until the next poll.
  h.writeConfig(`pollIntervalSeconds: 600\nconcurrency: 1\nrepos:\n  - github: ${w}\n    path: ${h.repo}\n`);
  h.setIssues([
    doc(7, "Dark mode", SPEC, 9, "2026-12-01T00:00:00Z"),
    doc(8, "Export to CSV", PLAN, 9, "2026-12-02T00:00:00Z"),
    // #10's first label change fails, after its comment has posted.
    doc(10, "Search", PLAN, 11, "2026-11-30T00:00:00Z", { failEdits: 1 }),
    // #12 lost awaiting approval and is being built: approving it is stale.
    { repo: w, number: 12, title: "Sync", createdAt: "2026-12-04T00:00:00Z", labels: [SPEC] },
    pr(9),
    pr(11),
  ]);
  const issue = (n: number) => h.issues().find((i) => i.number === n)!;
  // #12's run holds until the test ends, so it shows as running.
  const release = join(h.root, "release");
  h.setClaude({ result: "", holdUntil: release });

  const factory = h.start(["start"], { timeoutMs: 80_000 });
  try {
    const url = await factory.ui;
    const origin = new URL(url).origin;
    const token = new URL(url).hash.slice("#token=".length);
    await page.goto(url);
    await page.getByRole("tab", { name: "Inbox" }).click({ timeout: 15_000 });
    const inbox = page.getByRole("tabpanel", { name: "Inbox" });
    const item = (text: string) => inbox.getByRole("listitem").filter({ hasText: text });

    // F3.0: each document awaiting approval, oldest issue first (#10 is the oldest), linking to its issue; #12 waits for nothing from you.
    await expect(inbox.getByRole("listitem")).toHaveCount(3, { timeout: 15_000 });
    await expect(inbox.getByRole("heading")).toHaveText(["#10 Search: Plan", "#7 Dark mode: Spec", "#8 Export to CSV: Plan"]);
    for (const n of [7, 8, 10]) {
      await expect(inbox.getByRole("link", { name: `#${n} on GitHub` })).toHaveAttribute("href", `https://github.com/${w}/issues/${n}`);
    }

    // F3.1: Approve adds approved; the item shows Approved, with no actions left.
    await item("#7 Dark mode").getByRole("button", { name: "Approve" }).click();
    await expect(item("#7 Dark mode")).toContainText("Approved");
    await expect(item("#7 Dark mode").getByRole("button")).toHaveCount(0);
    expect(issue(7).labels).toEqual([SPEC, AWAITING, "factory:approved"]);

    // F3.2: Request changes posts the text on the feature's PR, with the ui marker, then labels the issue.
    await item("#8 Export to CSV").getByRole("textbox", { name: "Changes to request" }).fill("Tie order?");
    await item("#8 Export to CSV").getByRole("button", { name: "Request changes" }).click();
    await expect(item("#8 Export to CSV")).toContainText("Changes requested");
    expect(issue(9).comments).toHaveLength(1);
    expect(issue(9).comments![0]).toMatch(/^Tie order\?/);
    expect(issue(9).comments![0]).toMatch(MARKER);
    expect(issue(8).labels).toEqual([PLAN, AWAITING, "factory:changes-requested"]);

    // F3.8: the comment posts, the label fails: the item says so and keeps its actions; resending labels it, with no second comment.
    await item("#10 Search").getByRole("textbox", { name: "Changes to request" }).fill("Rank by date");
    await item("#10 Search").getByRole("button", { name: "Request changes" }).click();
    await expect(item("#10 Search").getByRole("alert")).toContainText("Comment posted; label not added:");
    expect(issue(11).comments).toHaveLength(1);
    expect(issue(10).labels).toEqual([PLAN, AWAITING]);
    await item("#10 Search").getByRole("button", { name: "Request changes" }).click();
    await expect(item("#10 Search")).toContainText("Changes requested");
    expect(issue(10).labels).toEqual([PLAN, AWAITING, "factory:changes-requested"]);
    expect(issue(11).comments).toHaveLength(1);

    // F3.7: Approve on an issue that lost awaiting approval: 409 with its stage and wait, and nothing changes.
    const api = (data: unknown, headers: Record<string, string> = { "X-Shipit-Token": token }) =>
      request.post(`${origin}/api/actions`, { headers, data });
    const before = issue(12).labels;
    const stale = await api({ repo: w, issue: 12, action: "approve" });
    expect(stale.status()).toBe(409);
    expect(await stale.json()).toEqual({ stage: "spec", wait: "running" });
    expect(issue(12).labels).toEqual(before);
    expect(before).not.toContain("factory:approved");

    // The write route sits behind the same token and Origin checks as the reads.
    expect((await api({ repo: w, issue: 12, action: "approve" }, {})).status()).toBe(401);
    expect((await api({ repo: w, issue: 12, action: "approve" }, { "X-Shipit-Token": token, Origin: "http://evil.test" })).status()).toBe(403);
  } finally {
    writeFileSync(release, "");
    await factory.stop();
  }
});
