import { fireEvent, screen, within } from "@testing-library/react";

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
 */
export function openFlow({ repo, flow }: { repo?: string; flow: FlowName }): HTMLElement {
  const group = screen.getByRole("group", { name: groupOf(repo, flow) });
  fireEvent.click(within(group).getByRole("button", { name: flow }));
  return screen.getByRole("region", { name: regionName(repo, flow) });
}
