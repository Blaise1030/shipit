import type { Locator, Page } from "@playwright/test";

/**
 * Open a request the way a mouse does (requests-sidebar F3.1): click its row, by issue title, in the group named for its repo,
 * and return the request page's region. A slice's row opens its parent's page, so the region is the parent's.
 * `timeout` is for the click: the first call waits for the page's first read.
 */
export async function openRequest(page: Page, { repo, title }: { repo: string; title: string }, opts: { timeout?: number } = {}): Promise<Locator> {
  await page.getByRole("group", { name: repo, exact: true }).getByRole("button", { name: title, exact: true }).click(opts);
  return page.getByRole("region", { name: new RegExp(`^${repo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} · `) });
}

/** Open the request form for `repo` from its group's `+ New request` row (requests-sidebar F2.1), and return its region. */
export async function openNewRequest(page: Page, repo: string, opts: { timeout?: number } = {}): Promise<Locator> {
  await page.getByRole("group", { name: repo, exact: true }).getByRole("button", { name: "+ New request", exact: true }).click(opts);
  return page.getByRole("region", { name: `${repo} · New request`, exact: true });
}
