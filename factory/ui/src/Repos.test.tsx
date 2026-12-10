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
  { github: "acme/first", path: "/src/first", state: "watching", live: true },
  { github: "acme/second", path: "/src/second", state: null, live: true },
];
const OTHERS: ListedRepo[] = [
  { github: "acme/newer", pushedAt: daysAgo(3) },
  { github: "me/Notes", pushedAt: daysAgo(30) },
];

interface Api { clones?: string[]; watched?: WatchedRepo[]; github?: { status: number; body: unknown }; post?: { status: number; body: unknown }; labels?: { status: number; body: unknown }; del?: { status: number; body: unknown } }

/** GET /api/repos, GET /api/github/repos and POST /api/repos answer from `api`; every call is recorded. */
function stub(api: Api = {}) {
  const fetch = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === "/api/repos/labels" && init?.method === "POST") {
      const reply = api.labels ?? { status: 200, body: { created: [], state: "watching" } };
      return new Response(JSON.stringify(reply.body), { status: reply.status });
    }
    if (path === "/api/repos" && init?.method === "POST") {
      const reply = api.post ?? { status: 201, body: { ...JSON.parse(init.body as string), state: "watching" } };
      return new Response(JSON.stringify(reply.body), { status: reply.status });
    }
    if (path.startsWith("/api/clones?")) return new Response(JSON.stringify({ folders: api.clones ?? [] }), { status: 200 });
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
/** What the page sent, leaving out the read of the clones a row asks for when it opens. */
const sent = (fetch: ReturnType<typeof stub>) => calls(fetch).filter((c) => !c.startsWith("GET /api/clones"));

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
    const before = sent(fetch).length;
    fireEvent.click(addButton("acme/newer"));
    fireEvent.change(screen.getByLabelText("Local folder"), { target: { value: "/src/newer" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByLabelText("Local folder")).toBeNull();
    expect(sent(fetch)).toHaveLength(before);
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
    const before = sent(fetch).length;
    fireEvent.click(addButton("acme/newer"));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Confirm" })); });
    expect(sent(fetch)).toHaveLength(before);
    expect(within(others()).getByRole("alert").textContent).toContain("folder");
  });
});

describe("Add finds the clone (F2.2)", () => {
  const addButton = (name: string) => within(within(others()).getByText(name).closest("li")!).getByRole("button", { name: "Add" });
  const folder = () => (screen.getByLabelText("Local folder") as HTMLInputElement).value;
  const clickAdd = async (name: string) => { await act(async () => { fireEvent.click(addButton(name)); }); };

  it("asks the server for that repo's clones when Add opens, with the token, and prefills the folder when there is exactly one", async () => {
    const fetch = await open({ clones: ["/dev/newer"] });
    await clickAdd("acme/newer");
    const ask = (fetch.mock.calls as unknown as [string, RequestInit][]).find(([path]) => path.startsWith("/api/clones"));
    expect(ask, "the page asked for the clones").toBeDefined();
    expect(ask![0]).toBe("/api/clones?github=acme%2Fnewer");
    expect(ask![1].headers).toMatchObject({ "X-Shipit-Token": "t" });
    expect(folder()).toBe("/dev/newer");
  });

  it("leaves the folder empty with two clones or none", async () => {
    await open({ clones: ["/dev/a", "/dev/b"] });
    await clickAdd("acme/newer");
    expect(folder()).toBe("");
    cleanup();
    await open({ clones: [] });
    await clickAdd("acme/newer");
    expect(folder()).toBe("");
  });

  it("does not overwrite a folder the owner has already typed", async () => {
    await open({ clones: ["/dev/newer"] });
    fireEvent.click(addButton("acme/newer"));
    fireEvent.change(screen.getByLabelText("Local folder"), { target: { value: "/mine" } });
    await act(async () => {});
    expect(folder()).toBe("/mine");
  });
});

describe("Add finds the clone: failures and stale answers (F2.2)", () => {
  it("a failed clones lookup leaves the form open and empty, and Confirm still adds", async () => {
    const fetch = await open();
    const original = fetch.getMockImplementation()!;
    fetch.mockImplementation(async (path: string, init?: RequestInit) => (path.startsWith("/api/clones") ? new Response("boom", { status: 500 }) : original(path, init)));
    const row = within(others()).getByText("acme/newer").closest("li")!;
    await act(async () => { fireEvent.click(within(row).getByRole("button", { name: "Add" })); });
    expect((screen.getByLabelText("Local folder") as HTMLInputElement).value).toBe("");
    fireEvent.change(screen.getByLabelText("Local folder"), { target: { value: "/src/newer" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Confirm" })); });
    expect(within(watching()).getByText("acme/newer")).toBeTruthy();
  });

  it("a slow answer for a repo whose form was closed does not fill the form of another repo", async () => {
    const fetch = await open();
    const original = fetch.getMockImplementation()!;
    let release: () => void = () => {};
    const slow = new Promise<void>((r) => { release = r; });
    fetch.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === "/api/clones?github=acme%2Fnewer") { await slow; return new Response(JSON.stringify({ folders: ["/dev/newer"] }), { status: 200 }); }
      return original(path, init);
    });
    const rowOf = (name: string) => within(others()).getByText(name).closest("li")!;
    fireEvent.click(within(rowOf("acme/newer")).getByRole("button", { name: "Add" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(within(rowOf("me/Notes")).getByRole("button", { name: "Add" }));
    await act(async () => { release(); });
    expect((screen.getByLabelText("Local folder") as HTMLInputElement).value).toBe("");
  });
});

describe("Add a repo that is not in the list (F1.3b)", () => {
  const search = (text: string) => fireEvent.change(screen.getByRole("searchbox", { name: "Search your repositories" }), { target: { value: text } });

  it("offers Add <owner/name> for an exact owner/name that is not listed, and opens the form for it", async () => {
    await open();
    search("someone/else");
    fireEvent.click(within(others()).getByRole("button", { name: "Add someone/else" }));
    expect(screen.getByLabelText("Local folder")).toBeTruthy();
  });

  it("Confirm sends that repo to POST /api/repos, which checks it with gh repo view, and lists it under Watching", async () => {
    const fetch = await open();
    search("someone/else");
    fireEvent.click(within(others()).getByRole("button", { name: "Add someone/else" }));
    fireEvent.change(screen.getByLabelText("Local folder"), { target: { value: "/src/else" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Confirm" })); });
    const post = (fetch.mock.calls as unknown as [string, RequestInit][]).find(([, init]) => init?.method === "POST")!;
    expect(JSON.parse(post[1].body as string)).toEqual({ github: "someone/else", path: "/src/else" });
    expect(within(watching()).getByText("someone/else")).toBeTruthy();
  });

  it("offers nothing for text that is not an owner/name, one already listed (any case) or one already watched", async () => {
    await open();
    for (const text of ["someone", "someone/", "/else", "a b/c", "a/b/c", "--help/x", "ME/notes", "acme/newer", "ACME/First"]) {
      search(text);
      // The row buttons are named just "Add"; any other button starting with Add is an offer.
      expect(within(others()).queryByRole("button", { name: /^Add\s+\S/ }), text).toBeNull();
    }
  });
});

describe("Create labels (F2.6)", () => {
  const MISSING: WatchedRepo[] = [
    { github: "acme/first", path: "/src/first", state: "missing labels: q:review, q:question", live: true },
    { github: "acme/second", path: "/src/second", state: "missing labels: q:spec", live: true },
    { github: "acme/third", path: "/src/third", state: "watching", live: true },
    { github: "acme/fourth", path: "/src/fourth", state: null, live: true },
    { github: "acme/fifth", path: "/src/fifth", state: "needs /shipkit init", live: true },
    { github: "acme/sixth", path: "/src/sixth", state: "can't check: fetch failed", live: true },
  ];
  const row = (name: string) => within(watching()).getByText(name).closest("li")!;

  it("shows Create labels on a row whose state is missing labels, and on no other row", async () => {
    await open({ watched: MISSING }, ["acme/first", "acme/second", "acme/third", "acme/fourth", "acme/fifth", "acme/sixth"]);
    expect(within(row("acme/first")).getByRole("button", { name: "Create labels" })).toBeTruthy();
    expect(within(row("acme/second")).getByRole("button", { name: "Create labels" })).toBeTruthy();
    for (const other of ["acme/third", "acme/fourth", "acme/fifth", "acme/sixth"]) expect(within(row(other)).queryByRole("button", { name: "Create labels" }), other).toBeNull();
  });

  it("sends only that repo, shows each name created and the row's new state", async () => {
    const fetch = await open({ watched: MISSING, labels: { status: 200, body: { github: "acme/first", created: ["q:review", "q:question"], state: "watching" } } });
    await act(async () => { fireEvent.click(within(row("acme/first")).getByRole("button", { name: "Create labels" })); });
    const post = (fetch.mock.calls as unknown as [string, RequestInit][]).find(([path]) => path === "/api/repos/labels")!;
    expect(JSON.parse(post[1].body as string)).toEqual({ github: "acme/first" });
    expect(row("acme/first").textContent).toContain("created q:review, q:question");
    expect(row("acme/first").textContent).toContain("watching");
    expect(row("acme/first").textContent).not.toContain("missing labels");
    expect(within(row("acme/first")).queryByRole("button", { name: "Create labels" })).toBeNull();
    // The other row is untouched.
    expect(row("acme/second").textContent).toContain("missing labels: q:spec");
  });

  it("when creating fails partway, shows the labels already created with the reason, and the row's re-checked state", async () => {
    await open({ watched: MISSING, labels: { status: 502, body: { error: "HTTP 502: bad gateway", created: ["q:review"], state: "missing labels: q:question" } } });
    await act(async () => { fireEvent.click(within(row("acme/first")).getByRole("button", { name: "Create labels" })); });
    expect(within(row("acme/first")).getByRole("alert").textContent).toBe("created q:review; HTTP 502: bad gateway");
    expect(row("acme/first").textContent).toContain("missing labels: q:question");
    expect(row("acme/first").textContent).not.toContain("q:review, q:question");
  });

  it("says nothing needed creating when the server created none", async () => {
    await open({ watched: MISSING, labels: { status: 200, body: { github: "acme/first", created: [], state: "watching" } } });
    await act(async () => { fireEvent.click(within(row("acme/first")).getByRole("button", { name: "Create labels" })); });
    expect(row("acme/first").textContent).toContain("no labels needed creating");
  });

  it("shows the server's reason in the row when it refuses or gh fails, and keeps the button", async () => {
    await open({ watched: MISSING, labels: { status: 502, body: { error: "HTTP 403: no admin rights" } } });
    await act(async () => { fireEvent.click(within(row("acme/first")).getByRole("button", { name: "Create labels" })); });
    expect(within(row("acme/first")).getByRole("alert").textContent).toContain("HTTP 403: no admin rights");
    expect(within(row("acme/first")).getByRole("button", { name: "Create labels" })).toBeTruthy();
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
