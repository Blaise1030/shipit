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
