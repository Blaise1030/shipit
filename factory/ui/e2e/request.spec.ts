// Slice 2 (#100): New request with the build model dropdown. Pick repo, title, text and a model →
// submit → the new issue's link, the fake gh's Models: line and a row in the graph. Repo default sends
// no Models: line; an unlisted model or an empty title sent to the API gets 400.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { createHarness, type Harness } from "../../e2e/harness/index.ts";

const w = "acme/widget";

let h: Harness;
test.beforeEach(() => {
  h = createHarness();
});
test.afterEach(() => h.cleanup());

test("New request sends the chosen build model as a Models: line, shows the issue's link and a graph row, and the API refuses a bad model or title", async ({ page, request }) => {
  h.writeConfig(`pollIntervalSeconds: 3\nconcurrency: 1\nrepos:\n  - github: ${w}\n    path: ${h.repo}\n`);
  h.setIssues([{ repo: w, number: 6, title: "older", state: "CLOSED", labels: [] }]);
  // The claimed request's run holds, so its row stays put while the test looks.
  const release = join(h.root, "release");
  h.setClaude({ result: "BLOCKED: held", holdUntil: release });

  const factory = h.start(["start"], { timeoutMs: 80_000 });
  try {
    const url = await factory.ui;
    await page.goto(url);
    await page.getByRole("tab", { name: "New request" }).click({ timeout: 15_000 });
    const form = page.getByRole("tabpanel", { name: "New request" });

    // F1.1: the dropdown offers Repo default, then the list, and no free text.
    await form.getByRole("combobox", { name: "Build model" }).click();
    await expect(page.getByRole("option")).toHaveText(["Repo default", "haiku", "sonnet", "opus", "fable"]);
    await page.getByRole("option", { name: "opus" }).click();
    await expect(form.getByRole("textbox", { name: "Build model" })).toHaveCount(0);

    // P3-F4.1: Repo lists the config's repos.
    await form.getByRole("combobox", { name: "Repo" }).click();
    await expect(page.getByRole("option")).toHaveText([w]);
    await page.getByRole("option", { name: w }).click();

    // F1.2, P3-F4.2: submit with opus.
    await form.getByLabel("Title").fill("Add dark mode");
    await form.getByLabel("Request").fill("Follow the system theme.");
    await form.getByRole("button", { name: "Send request" }).click();
    const link = form.getByRole("link", { name: "#7" });
    await expect(link).toHaveAttribute("href", `https://github.com/${w}/issues/7`, { timeout: 15_000 });
    const seven = h.issues().find((i) => i.number === 7)!;
    expect(seven.title).toBe("Add dark mode");
    expect(seven.labels).toContain("factory:request");
    expect(seven.body).toMatch(/^Models: build opus$/m);
    expect(seven.body).toMatch(/^## Request\n\nFollow the system theme\.$/m);

    // The page reads the state again, so the issue's row is in the graph (at the latest after the next poll).
    await page.getByRole("tab", { name: "Graph" }).click();
    await expect(page.getByRole("tabpanel", { name: "Graph" }).getByRole("listitem").filter({ hasText: "#7 Add dark mode" })).toBeVisible({ timeout: 30_000 });

    // F1.2: Repo default sends no Models: line (the form was cleared and keeps its model, so pick Repo default).
    await page.getByRole("tab", { name: "New request" }).click();
    await form.getByRole("combobox", { name: "Build model" }).click();
    await page.getByRole("option", { name: "Repo default" }).click();
    await form.getByLabel("Title").fill("Another");
    await form.getByLabel("Request").fill("No model chosen.");
    await form.getByRole("button", { name: "Send request" }).click();
    await expect(form.getByRole("link", { name: "#8" })).toBeVisible({ timeout: 15_000 });
    expect(h.issues().find((i) => i.number === 8)!.body).not.toMatch(/Models:/);

    // F1.3: the API refuses a model outside the list, and an empty title, naming the field, and creates nothing.
    const origin = new URL(url).origin;
    const token = new URL(url).hash.slice("#token=".length);
    const post = (data: unknown) => request.post(`${origin}/api/requests`, { headers: { "X-Shipit-Token": token }, data });
    const model = await post({ repo: w, title: "T", text: "x", buildModel: "gpt-5" });
    expect(model.status()).toBe(400);
    expect(((await model.json()) as { error: string }).error).toMatch(/^buildModel: /);
    const title = await post({ repo: w, title: "", text: "x" });
    expect(title.status()).toBe(400);
    expect(((await title.json()) as { error: string }).error).toMatch(/^title: /);
    expect(h.issues().filter((i) => i.number > 8)).toEqual([]);
  } finally {
    writeFileSync(release, ""); // let the held runs end, so stop() returns
    await factory.stop();
  }
});
