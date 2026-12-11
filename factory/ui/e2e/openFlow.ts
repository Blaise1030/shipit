import type { Locator, Page } from "@playwright/test";

/** The sidebar item names (sidebar spec F1.2). */
export type FlowName = "Graph" | "Inbox" | "New request" | "Terminal" | "Repos" | "Settings";

/** The sidebar group an item is in: the repo's, `All repos` for Graph and Inbox, `Factory` for Repos and Settings. */
export const groupOf = (repo: string | undefined, flow: FlowName): string =>
  repo ?? (flow === "Repos" || flow === "Settings" ? "Factory" : "All repos");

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
