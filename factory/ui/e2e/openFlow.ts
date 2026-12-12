import type { Locator, Page } from "@playwright/test";

/** The sidebar item names (sidebar spec F1.2). */
export type FlowName = "Graph" | "Inbox" | "New request" | "Terminal" | "Settings";

/** The sidebar group an item is in: the repo's, `All repos` for Graph and Inbox, `Factory` for Settings. */
export const groupOf = (repo: string | undefined, flow: FlowName): string =>
  repo ?? (flow === "Settings" ? "Factory" : "All repos");

/** The name of the content panel's region (F1.7). */
export const regionName = (repo: string | undefined, flow: FlowName): string => (repo === undefined ? flow : `${repo} · ${flow}`);

/**
 * Open a view the way a mouse does: click the item inside the group named for its repo (two repos' `Inbox` items don't
 * collide, and a badge beside an item doesn't change its name), and return the content region that replaces the tab panel.
 * `timeout` is for the click: the first call waits for the page's first read.
 */
export async function openFlow(page: Page, { repo, flow }: { repo?: string; flow: FlowName }, opts: { timeout?: number } = {}): Promise<Locator> {
  await page.getByRole("group", { name: groupOf(repo, flow), exact: true }).getByRole("button", { name: flow, exact: true }).click(opts);
  return page.getByRole("region", { name: regionName(repo, flow), exact: true });
}

/** Slice 3: open the Add repository dialog from the sidebar's top item, and return the dialog. */
export async function openAddRepo(page: Page, opts: { timeout?: number } = {}): Promise<Locator> {
  await page.locator('[data-slot="sidebar"]').getByRole("button", { name: "Add repository" }).click(opts);
  const dialog = page.getByRole("dialog", { name: "Add repository" });
  await dialog.waitFor();
  return dialog;
}

/** A repo's sidebar group (its header menu, state badge, requests and items). */
export const repoGroup = (page: Page, repo: string): Locator => page.locator('[data-slot="sidebar"]').getByRole("group", { name: repo, exact: true });

/** Open a group's header menu and click one of its items (`Stop watching` or `Create labels`). */
export async function groupMenu(page: Page, repo: string, item: "Stop watching" | "Create labels"): Promise<void> {
  await repoGroup(page, repo).getByRole("button", { name: `${repo} menu` }).click();
  await page.getByRole("menuitem", { name: item }).click();
}
