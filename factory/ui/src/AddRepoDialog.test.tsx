// The Add repository dialog (requests-sidebar F1.1, F1.2): the add flow of docs/specs/2026-12-10-factory-repos.md in a dialog.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ListedRepo, WatchedRepo } from "../../src/repos.ts";
import { AddRepoDialog } from "./AddRepoDialog.tsx";

const NOW = new Date("2026-12-10T12:00:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();

beforeEach(() => vi.useFakeTimers({ now: NOW, toFake: ["Date"] }));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const WATCHED: WatchedRepo[] = [{ github: "acme/first", path: "/src/first", state: "watching", live: true }];
// Newest push first, as the server sends them: not in name order, so a dialog that re-sorts would show it.
const OTHERS: ListedRepo[] = [
  { github: "me/Notes", pushedAt: daysAgo(3) },
  { github: "acme/newer", pushedAt: daysAgo(30) },
];

interface Api { clones?: string[]; github?: { status: number; body: unknown }; post?: { status: number; body: unknown } }

function stub(api: Api = {}) {
  const fetch = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === "/api/repos" && init?.method === "POST") {
      const reply = api.post ?? { status: 201, body: { github: JSON.parse(init.body as string).github, path: `/real${JSON.parse(init.body as string).path}`, state: null, live: false } };
      return new Response(JSON.stringify(reply.body), { status: reply.status });
    }
    if (path.startsWith("/api/clones?")) return new Response(JSON.stringify({ folders: api.clones ?? [] }), { status: 200 });
    if (path === "/api/github/repos") {
      const reply = api.github ?? { status: 200, body: { repos: OTHERS, truncated: false } };
      return new Response(JSON.stringify(reply.body), { status: reply.status });
    }
    return new Response("{}", { status: 404 });
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

const calls = (fetch: ReturnType<typeof stub>) => (fetch.mock.calls as unknown as [string, RequestInit | undefined][]).map(([path, init]) => `${init?.method ?? "GET"} ${path}`);
const sent = (fetch: ReturnType<typeof stub>) => calls(fetch).filter((c) => !c.startsWith("GET /api/clones"));

async function open(api: Api = {}, over: { onAdded?: (r: WatchedRepo) => void; onOpenChange?: (o: boolean) => void; onRejected?: () => void; isOpen?: boolean } = {}) {
  const fetch = stub(api);
  render(<AddRepoDialog open={over.isOpen ?? true} onOpenChange={over.onOpenChange ?? (() => {})} token="t" watched={WATCHED} onAdded={over.onAdded ?? (() => {})} onRejected={over.onRejected ?? (() => {})} />);
  await act(async () => {});
  return fetch;
}

const dialog = () => screen.getByRole("dialog", { name: "Add repository" });
const rowOf = (name: string) => within(dialog()).getByText(name).closest("li")!;
const rows = () => within(dialog()).getAllByRole("listitem").map((li) => li.textContent);
const search = (text: string) => fireEvent.change(within(dialog()).getByRole("searchbox", { name: "Search your repositories" }), { target: { value: text } });

describe("F1.1: Add repository opens the add flow in a dialog", () => {
  it("is a dialog named Add repository that lists your repositories with how long ago each was pushed and an Add button, in the server's order", async () => {
    await open();
    expect(rows()[0]).toContain("me/Notes");
    expect(rows()[0]).toContain("pushed 3 days ago");
    expect(rows()[1]).toContain("acme/newer");
    expect(rows()[1]).toContain("pushed 30 days ago");
    expect(within(dialog()).getAllByRole("button", { name: "Add" })).toHaveLength(2);
  });

  it("shows nothing and reads nothing while closed", async () => {
    const fetch = await open({}, { isOpen: false });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(calls(fetch)).toEqual([]);
  });

  it("typing narrows the list ignoring case, with no request", async () => {
    const fetch = await open();
    const before = calls(fetch).length;
    for (const text of ["n", "no", "NOT"]) search(text);
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toContain("me/Notes");
    search("zzz");
    expect(within(dialog()).queryAllByRole("listitem")).toHaveLength(0);
    expect(calls(fetch)).toHaveLength(before);
  });

  it("a gh failure shows its message in place of the list", async () => {
    await open({ github: { status: 502, body: { error: "HTTP 502: bad gateway" } } });
    expect(within(dialog()).getByRole("alert").textContent).toContain("HTTP 502: bad gateway");
    expect(within(dialog()).queryAllByRole("listitem")).toHaveLength(0);
  });

  it("says when the list was cut at 1,000", async () => {
    await open({ github: { status: 200, body: { repos: OTHERS, truncated: true } } });
    expect(dialog().textContent).toContain("Showing the 1000 most recently pushed; type owner/name to add another");
  });

  it("Add opens an inline form with an empty folder, Confirm and Cancel; Cancel closes it and sends nothing", async () => {
    const fetch = await open();
    const before = sent(fetch).length;
    fireEvent.click(within(rowOf("acme/newer")).getByRole("button", { name: "Add" }));
    expect((within(rowOf("acme/newer")).getByLabelText("Local folder") as HTMLInputElement).value).toBe("");
    expect(screen.getAllByLabelText("Local folder")).toHaveLength(1);
    fireEvent.click(within(rowOf("acme/newer")).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByLabelText("Local folder")).toBeNull();
    expect(sent(fetch)).toHaveLength(before);
  });

  it("an empty folder is not sent and says so", async () => {
    const fetch = await open();
    const before = sent(fetch).length;
    fireEvent.click(within(rowOf("acme/newer")).getByRole("button", { name: "Add" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Confirm" })); });
    expect(sent(fetch)).toHaveLength(before);
    expect(within(dialog()).getByRole("alert").textContent).toContain("folder");
  });

  it("finds the clone: asks the server when Add opens and prefills the folder when there is exactly one", async () => {
    const fetch = await open({ clones: ["/dev/newer"] });
    await act(async () => { fireEvent.click(within(rowOf("acme/newer")).getByRole("button", { name: "Add" })); });
    const ask = (fetch.mock.calls as unknown as [string, RequestInit][]).find(([path]) => path.startsWith("/api/clones"))!;
    expect(ask[0]).toBe("/api/clones?github=acme%2Fnewer");
    expect(ask[1].headers).toMatchObject({ "X-Shipit-Token": "t" });
    expect((screen.getByLabelText("Local folder") as HTMLInputElement).value).toBe("/dev/newer");
  });

  it("finds the clone: leaves the folder empty with two clones, and keeps what the owner typed", async () => {
    await open({ clones: ["/dev/a", "/dev/b"] });
    await act(async () => { fireEvent.click(within(rowOf("acme/newer")).getByRole("button", { name: "Add" })); });
    expect((screen.getByLabelText("Local folder") as HTMLInputElement).value).toBe("");
    cleanup();
    await open({ clones: ["/dev/newer"] });
    fireEvent.click(within(rowOf("acme/newer")).getByRole("button", { name: "Add" }));
    fireEvent.change(screen.getByLabelText("Local folder"), { target: { value: "/mine" } });
    await act(async () => {});
    expect((screen.getByLabelText("Local folder") as HTMLInputElement).value).toBe("/mine");
  });

  it("offers Add <owner/name> for an exact owner/name that is not listed or watched, and sends that repo", async () => {
    const fetch = await open();
    search("someone/else");
    fireEvent.click(within(dialog()).getByRole("button", { name: "Add someone/else" }));
    fireEvent.change(screen.getByLabelText("Local folder"), { target: { value: "/src/else" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Confirm" })); });
    const post = (fetch.mock.calls as unknown as [string, RequestInit][]).find(([, init]) => init?.method === "POST")!;
    expect(post[0]).toBe("/api/repos");
    expect(post[1].headers).toMatchObject({ "X-Shipit-Token": "t", "Content-Type": "application/json" });
    expect(JSON.parse(post[1].body as string)).toEqual({ github: "someone/else", path: "/src/else" });
  });

  it("offers nothing for text that is not an owner/name, one already listed (any case) or one already watched", async () => {
    await open();
    for (const text of ["someone", "someone/", "/else", "a b/c", "a/b/c", "--help/x", "ME/notes", "acme/newer", "ACME/First"]) {
      search(text);
      expect(within(dialog()).queryByRole("button", { name: /^Add\s+\S/ }), text).toBeNull();
    }
  });

  it("a refused add shows the server's reason in the row, keeps the form and the dialog, and adds nothing", async () => {
    const onAdded = vi.fn();
    const onOpenChange = vi.fn();
    await open({ post: { status: 400, body: { field: "path", error: "path: the folder's origin is acme/other, not acme/newer" } } }, { onAdded, onOpenChange });
    fireEvent.click(within(rowOf("acme/newer")).getByRole("button", { name: "Add" }));
    fireEvent.change(screen.getByLabelText("Local folder"), { target: { value: "/src/other" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Confirm" })); });
    expect(within(rowOf("acme/newer")).getByRole("alert").textContent).toContain("the folder's origin is acme/other");
    expect((screen.getByLabelText("Local folder") as HTMLInputElement).value).toBe("/src/other");
    expect(onAdded).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });

  it("a 401 calls onRejected", async () => {
    const onRejected = vi.fn();
    stub();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("Unauthorized", { status: 401 })));
    render(<AddRepoDialog open onOpenChange={() => {}} token="t" watched={[]} onAdded={() => {}} onRejected={onRejected} />);
    await act(async () => {});
    expect(onRejected).toHaveBeenCalled();
  });
});

describe("F1.2: a repo that is added closes the dialog and is handed over at once", () => {
  it("Confirm sends the repo and folder, then calls onAdded with what the server answered and closes the dialog", async () => {
    const onAdded = vi.fn();
    const onOpenChange = vi.fn();
    await open({}, { onAdded, onOpenChange });
    fireEvent.click(within(rowOf("acme/newer")).getByRole("button", { name: "Add" }));
    fireEvent.change(screen.getByLabelText("Local folder"), { target: { value: "/src/newer" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Confirm" })); });
    expect(onAdded).toHaveBeenCalledWith({ github: "acme/newer", path: "/real/src/newer", state: null, live: false });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
