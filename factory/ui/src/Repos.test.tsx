import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ListedRepo, WatchedRepo } from "../../src/repos.ts";
import { Repos } from "./Repos.tsx";
import { TOKEN_KEY } from "./lib/api.ts";

const NOW = new Date("2026-12-10T12:00:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();

beforeEach(() => vi.useFakeTimers({ now: NOW, toFake: ["Date"] }));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

const WATCHED: WatchedRepo[] = [
  { github: "acme/first", path: "/src/first", state: "watching" },
  { github: "acme/second", path: "/src/second", state: null },
];
const OTHERS: ListedRepo[] = [
  { github: "acme/newer", pushedAt: daysAgo(3) },
  { github: "me/Notes", pushedAt: daysAgo(30) },
];

interface Api { watched?: WatchedRepo[]; github?: { status: number; body: unknown }; post?: { status: number; body: unknown }; del?: { status: number; body: unknown } }

/** GET /api/repos, GET /api/github/repos and POST /api/repos answer from `api`; every call is recorded. */
function stub(api: Api = {}) {
  const fetch = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === "/api/repos" && init?.method === "POST") {
      const reply = api.post ?? { status: 201, body: { ...JSON.parse(init.body as string), state: "watching" } };
      return new Response(JSON.stringify(reply.body), { status: reply.status });
    }
    if (path.startsWith("/api/repos/") && init?.method === "DELETE") {
      const reply = api.del ?? { status: 200, body: { github: path.slice("/api/repos/".length) } };
      return new Response(JSON.stringify(reply.body), { status: reply.status });
    }
    if (path === "/api/repos") return new Response(JSON.stringify(api.watched ?? WATCHED), { status: 200 });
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

async function open(api: Api = {}, live: string[] = ["acme/first", "acme/second"]) {
  const fetch = stub(api);
  render(<Repos token="t" liveRepos={live} onRejected={() => {}} />);
  await act(async () => {});
  return fetch;
}

const watching = () => screen.getByRole("region", { name: "Watching" });
const others = () => screen.getByRole("region", { name: "Your repositories" });
const rowTexts = (region: HTMLElement) => within(region).getAllByRole("listitem").map((li) => li.textContent);

describe("the Repos tab", () => {
  it("F1.1: Watching lists each repo with its state, and waiting for the next poll for one no check has run for", async () => {
    await open();
    const [first, second] = within(watching()).getAllByRole("listitem");
    expect(first!.textContent).toContain("acme/first");
    expect(first!.textContent).toContain("watching");
    expect(second!.textContent).toContain("acme/second");
    expect(second!.textContent).toContain("waiting for the next poll");
  });

  it("F2.5b: a repo the running factory hasn't loaded yet says waiting for the next poll beside its state", async () => {
    await open({}, ["acme/first"]);
    const [first, second] = within(watching()).getAllByRole("listitem");
    expect(first!.textContent).not.toContain("waiting for the next poll");
    expect(first!.textContent).toContain("watching");
    expect(second!.textContent).toContain("waiting for the next poll");
  });

  it("F1.2: Your repositories shows each repo with how long ago it was pushed and an Add button, in the order the server sent", async () => {
    await open();
    const rows = rowTexts(others());
    expect(rows[0]).toContain("acme/newer");
    expect(rows[0]).toContain("pushed 3 days ago");
    expect(rows[1]).toContain("me/Notes");
    expect(rows[1]).toContain("pushed 30 days ago");
    expect(within(others()).getAllByRole("button", { name: "Add" })).toHaveLength(2);
  });

  it("F1.3a: typing narrows the list to repos containing the text, ignoring case, with no request", async () => {
    const fetch = await open();
    const before = calls(fetch).length;
    const search = within(others()).getByRole("searchbox", { name: "Search your repositories" });
    for (const text of ["n", "no", "NOT"]) fireEvent.change(search, { target: { value: text } });
    expect(rowTexts(others())).toHaveLength(1);
    expect(rowTexts(others())[0]).toContain("me/Notes");
    fireEvent.change(search, { target: { value: "zzz" } });
    expect(within(others()).queryAllByRole("listitem")).toHaveLength(0);
    fireEvent.change(search, { target: { value: "" } });
    expect(rowTexts(others())).toHaveLength(2);
    expect(calls(fetch)).toHaveLength(before);
  });

  it("F1.4: a gh failure shows its message in place of the second list only", async () => {
    await open({ github: { status: 502, body: { error: "HTTP 502: bad gateway" } } });
    expect(within(others()).getByRole("alert").textContent).toContain("HTTP 502: bad gateway");
    expect(within(others()).queryAllByRole("listitem")).toHaveLength(0);
    expect(within(watching()).getAllByRole("listitem")).toHaveLength(2);
  });

  it("F1.4: says when the list was cut at 1,000", async () => {
    await open({ github: { status: 200, body: { repos: OTHERS, truncated: true } } });
    expect(others().textContent).toContain("Showing the 1000 most recently pushed; type owner/name to add another");
  });

  it("F1.4: no note when it wasn't cut", async () => {
    await open();
    expect(others().textContent).not.toContain("Showing the 1000");
  });
});

describe("Add (F2.1)", () => {
  const addButton = (name: string) => within(within(others()).getByText(name).closest("li")!).getByRole("button", { name: "Add" });

  it("opens an inline form with an empty local folder, Confirm and Cancel, and no dialog", async () => {
    await open();
    fireEvent.click(addButton("acme/newer"));
    expect(screen.queryByRole("dialog")).toBeNull();
    const row = within(others()).getByText("acme/newer").closest("li")!;
    expect((within(row).getByLabelText("Local folder") as HTMLInputElement).value).toBe("");
    expect(within(row).getByRole("button", { name: "Confirm" })).toBeTruthy();
    expect(within(row).getByRole("button", { name: "Cancel" })).toBeTruthy();
    // Only that row has a form.
    expect(screen.getAllByLabelText("Local folder")).toHaveLength(1);
  });

  it("Cancel closes the form and sends nothing", async () => {
    const fetch = await open();
    const before = calls(fetch).length;
    fireEvent.click(addButton("acme/newer"));
    fireEvent.change(screen.getByLabelText("Local folder"), { target: { value: "/src/newer" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByLabelText("Local folder")).toBeNull();
    expect(calls(fetch)).toHaveLength(before);
    // Opening it again starts empty.
    fireEvent.click(addButton("acme/newer"));
    expect((screen.getByLabelText("Local folder") as HTMLInputElement).value).toBe("");
  });

  it("Confirm sends the repo and folder with the token, then lists it under Watching with its state and drops it from the other list", async () => {
    const fetch = await open();
    fireEvent.click(addButton("acme/newer"));
    fireEvent.change(screen.getByLabelText("Local folder"), { target: { value: "/src/newer" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Confirm" })); });
    const post = (fetch.mock.calls as unknown as [string, RequestInit][]).find(([, init]) => init?.method === "POST")!;
    expect(post[0]).toBe("/api/repos");
    expect(post[1].headers).toMatchObject({ "X-Shipit-Token": "t", "Content-Type": "application/json" });
    expect(JSON.parse(post[1].body as string)).toEqual({ github: "acme/newer", path: "/src/newer" });
    const added = within(watching()).getByText("acme/newer").closest("li")!;
    expect(added.textContent).toContain("watching");
    expect(added.textContent).toContain("waiting for the next poll");
    expect(within(others()).queryByText("acme/newer")).toBeNull();
  });

  it("a refused add shows the server's reason in the row and keeps the form", async () => {
    await open({ post: { status: 400, body: { field: "path", error: "path: the folder's origin is acme/other, not acme/newer" } } });
    fireEvent.click(addButton("acme/newer"));
    fireEvent.change(screen.getByLabelText("Local folder"), { target: { value: "/src/other" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Confirm" })); });
    expect(within(others()).getByRole("alert").textContent).toContain("the folder's origin is acme/other, not acme/newer");
    expect((screen.getByLabelText("Local folder") as HTMLInputElement).value).toBe("/src/other");
    expect(within(watching()).queryByText("acme/newer")).toBeNull();
  });

  it("an empty folder is not sent", async () => {
    const fetch = await open();
    const before = calls(fetch).length;
    fireEvent.click(addButton("acme/newer"));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Confirm" })); });
    expect(calls(fetch)).toHaveLength(before);
    expect(within(others()).getByRole("alert").textContent).toContain("folder");
  });
});

describe("the token", () => {
  it("a 401 on a read calls onRejected", async () => {
    sessionStorage.setItem(TOKEN_KEY, "t");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("Unauthorized", { status: 401 })));
    const onRejected = vi.fn();
    render(<Repos token="t" liveRepos={[]} onRejected={onRejected} />);
    await act(async () => {});
    expect(onRejected).toHaveBeenCalled();
  });
});

describe("Stop watching (F3.1, F3.2)", () => {
  const stopButton = (name: string) => within(within(watching()).getByText(name).closest("li")!).getByRole("button", { name: "Stop watching" });

  it("F3.1: each watched row has a Stop watching button; clicking sends DELETE with the token and drops the row, with no menu or dialog", async () => {
    const fetch = await open();
    expect(within(watching()).getAllByRole("button", { name: "Stop watching" })).toHaveLength(2);
    expect(screen.queryByRole("menu")).toBeNull();
    await act(async () => { fireEvent.click(stopButton("acme/first")); });
    const del = (fetch.mock.calls as unknown as [string, RequestInit][]).find(([, init]) => init?.method === "DELETE")!;
    expect(del[0]).toBe("/api/repos/acme/first");
    expect(del[1].headers).toMatchObject({ "X-Shipit-Token": "t" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(within(watching()).queryByText("acme/first")).toBeNull();
    expect(within(watching()).getByText("acme/second")).toBeTruthy();
  });

  it("F3.2: a 409 shows the server's reason in the row and keeps the row", async () => {
    await open({ del: { status: 409, body: { error: "acme/first has running or in-review issues; stop watching it when they're done" } } });
    await act(async () => { fireEvent.click(stopButton("acme/first")); });
    const row = within(watching()).getByText("acme/first").closest("li")!;
    expect(within(row).getByRole("alert").textContent).toContain("acme/first has running or in-review issues");
    expect(within(watching()).getByText("acme/second")).toBeTruthy();
  });

  it("a 401 calls onRejected", async () => {
    stub({ del: { status: 401, body: {} } });
    const onRejected = vi.fn();
    sessionStorage.setItem(TOKEN_KEY, "t");
    render(<Repos token="t" liveRepos={[]} onRejected={onRejected} />);
    await act(async () => {});
    await act(async () => { fireEvent.click(stopButton("acme/first")); });
    expect(onRejected).toHaveBeenCalled();
  });
});
