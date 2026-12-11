import { fireEvent, screen, within } from "@testing-library/react";

/**
 * Open a request the way a mouse does (requests-sidebar F3.1): click its row, by issue title, in the group named for its repo,
 * and return the request page's region. A slice's row opens its parent's page, so the region is the parent's.
 */
export function openRequest({ repo, title }: { repo: string; title: string }): HTMLElement {
  const group = screen.getByRole("group", { name: repo });
  fireEvent.click(within(group).getByRole("button", { name: title }));
  return screen.getByRole("region", { name: new RegExp(`^${repo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} · `) });
}
