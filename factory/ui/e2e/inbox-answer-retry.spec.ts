// Slice 5 (#79): answer a question, retry blocked runs, and see a PR in review, from the Inbox.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { createHarness, type Harness } from "../../e2e/harness/index.ts";

const w = "acme/widget";
const MARKER = /<!-- shipit-factory:ui answer [0-9a-f]{12} -->$/;
const UNTRUSTED = "shipit-factory:untrusted-label";

let h: Harness;
test.beforeEach(() => {
  h = createHarness();
});
test.afterEach(() => h.cleanup());

test("the Inbox answers a question, retries a blocked spec and a blocked ready issue, and links a PR in review", async ({ page }) => {
  // A poll every 3 s: the polls after each action act on the labels the UI added.
  h.writeConfig(`pollIntervalSeconds: 3\nconcurrency: 2\nrepos:\n  - github: ${w}\n    path: ${h.repo}\n`);
  h.setIssues([
    { repo: w, number: 20, title: "Sort order", createdAt: "2026-12-01T00:00:00Z", labels: ["factory:request"] },
    // The events feed lags: it shows only the labels each issue had before the UI acted.
    { repo: w, number: 21, title: "Which order?", createdAt: "2026-12-01T01:00:00Z", labels: ["factory:question"], parent: 20,
      labelEvents: [{ event: "labeled", label: "factory:question", actor: "owner" }] },
    { repo: w, number: 30, title: "Themes", createdAt: "2026-12-02T00:00:00Z", labels: ["factory:spec", "factory:blocked"],
      comments: ["shipit-factory: the run is blocked.\n\nTo retry, remove the `factory:blocked` label."], commentAuthors: ["factory-bot"],
      labelEvents: [{ event: "labeled", label: "factory:spec", actor: "owner" }, { event: "labeled", label: "factory:blocked", actor: "factory-bot" }] },
    { repo: w, number: 31, title: "Fix login", createdAt: "2026-12-03T00:00:00Z", labels: ["factory:blocked"],
      labelEvents: [{ event: "labeled", label: "factory:blocked", actor: "factory-bot" }] },
    { repo: w, number: 32, title: "Export", createdAt: "2026-12-04T00:00:00Z", labels: ["factory:in-review"],
      prs: [{ url: `https://github.com/${w}/pull/40`, state: "OPEN" }] },
  ]);
  const issue = (n: number) => h.issues().find((i) => i.number === n)!;
  // Runs the retries start hold until the test ends.
  const release = join(h.root, "release");
  h.setClaude({ result: "", holdUntil: release });

  const factory = h.start(["start"], { timeoutMs: 80_000 });
  try {
    await page.goto(await factory.ui);
    await page.getByRole("tab", { name: "Inbox" }).click({ timeout: 15_000 });
    const inbox = page.getByRole("tabpanel", { name: "Inbox" });
    const item = (text: string) => inbox.getByRole("listitem").filter({ hasText: text });
    await expect(inbox.getByRole("heading")).toHaveText(
      ["#20 Sort order: Question #21", "#30 Themes: Spec", "#31 Fix login: Issue #31", "#32 Export: PR #40"], { timeout: 15_000 });

    // F3.5: the PR in review links to the PR, and nothing offers to merge it.
    await expect(item("#32 Export").getByRole("link", { name: "PR #40 on GitHub" })).toHaveAttribute("href", `https://github.com/${w}/pull/40`);
    await expect(item("#32 Export").getByRole("button")).toHaveCount(0);
    await expect(inbox.getByRole("button", { name: /merge/i })).toHaveCount(0);

    // F3.4: a blocked item says to fix what the factory's latest comment asks, linking to the issue.
    await expect(item("#30 Themes")).toContainText("Fix what the issue's latest factory comment asks first, if anything");
    await expect(item("#30 Themes").getByRole("link", { name: "the issue's latest factory comment" })).toHaveAttribute("href", `https://github.com/${w}/issues/30`);

    // F3.3: Answer posts the answer on the question, with the ui marker, then adds answered.
    await item("Question #21").getByRole("textbox", { name: "Answer" }).fill("Alphabetic");
    await item("Question #21").getByRole("button", { name: "Answer" }).click();
    await expect.poll(() => issue(21).labels).toContain("factory:answered");
    expect(issue(21).comments).toHaveLength(1);
    expect(issue(21).comments![0]).toMatch(/^Alphabetic/);
    expect(issue(21).comments![0]).toMatch(MARKER);
    // The comment went on before answered (a later poll may edit #21 again, so only the first two writes count).
    const writes = h.calls("gh").map((c) => c.argv).filter((a) => a[0] === "issue" && (a[1] === "comment" || a[1] === "edit") && a[2] === "21");
    expect(writes.slice(0, 2).map((a) => a.slice(0, 2).join(" ") + (a.includes("--add-label") ? ` +${a[a.indexOf("--add-label") + 1]}` : ""))).toEqual(["issue comment", "issue edit +factory:answered"]);

    // F3.4: Retry on a blocked spec removes blocked.
    await item("#30 Themes").getByRole("button", { name: "Retry" }).click();
    await expect.poll(() => issue(30).labels).not.toContain("factory:blocked");
    expect(issue(30).labels).toContain("factory:spec");

    // F3.4: Retry on a blocked ready issue adds ready.
    await item("#31 Fix login").getByRole("button", { name: "Retry" }).click();
    const added = (n: number, label: string) => h.calls("gh").some((c) => {
      const a = c.argv;
      return a[0] === "issue" && a[1] === "edit" && a[2] === String(n) && a.includes("--add-label") && a[a.indexOf("--add-label") + 1] === label;
    });
    await expect.poll(() => added(31, "factory:ready")).toBe(true);

    // F3.9: the polls after trust what the UI changed even though the events feed doesn't show it yet:
    // the answered question closes, the spec and the ready issue are claimed (the claim removes the
    // issue's blocked), and none gets the untrusted-label comment.
    await expect.poll(() => issue(21).state, { timeout: 20_000 }).toBe("CLOSED");
    await expect.poll(() => issue(30).labels, { timeout: 20_000 }).toEqual(["factory:spec", "factory:building"]);
    await expect.poll(() => issue(31).labels, { timeout: 20_000 }).toEqual(["factory:building"]);
    for (const n of [21, 30, 31]) expect((issue(n).comments ?? []).some((c) => c.includes(UNTRUSTED))).toBe(false);
  } finally {
    writeFileSync(release, "");
    await factory.stop();
  }
});
