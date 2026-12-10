import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BUILD_MODELS } from "../../src/models.ts";
import type { WatchedRepo } from "../../src/repos.ts";
import { NewRequest } from "./NewRequest.tsx";
import { TOKEN_KEY } from "./lib/api.ts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

/** GET /api/repos answers this: `acme/gadget` is in shipit.yml but not yet loaded by the running factory (repos F1.5). */
const WATCHED: WatchedRepo[] = [
  { github: "acme/widget", path: "/src/widget", state: "watching", live: true },
  { github: "acme/gadget", path: "/src/gadget", state: null, live: false },
];

/** The list is a popover, which jsdom keeps out of the accessibility tree (it has no :popover-open), so options are found with hidden: true. */
const HIDDEN = { hidden: true };

/** POST /api/requests answers the next of `replies`; records every call. */
function stubApi(replies: { status: number; body: unknown }[] = [{ status: 201, body: { number: 12, url: "https://github.com/acme/widget/issues/12" } }], watched: () => WatchedRepo[] = () => WATCHED) {
  const fetch = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === "/api/repos" && init?.method === undefined) return new Response(JSON.stringify(watched()), { status: 200 });
    const reply = replies.shift() ?? { status: 201, body: {} };
    return new Response(JSON.stringify(reply.body), { status: reply.status });
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

const posts = (fetch: ReturnType<typeof stubApi>) =>
  (fetch.mock.calls as unknown as [string, RequestInit][]).filter(([path]) => path === "/api/requests").map(([path, init]) => ({ path, method: init.method, headers: init.headers as Record<string, string>, body: JSON.parse(init.body as string) as unknown }));

async function open(onRejected = () => {}, onCreated = () => {}) {
  if (!vi.isMockFunction(fetch)) stubApi();
  render(<NewRequest token="t" onRejected={onRejected} onCreated={onCreated} />);
  await act(async () => {}); // GET /api/repos
}

/** Opens a Select's list by its label and returns the option names. */
async function options(label: string): Promise<string[]> {
  await act(async () => { fireEvent.click(screen.getByRole("combobox", { name: label })); });
  return screen.getAllByRole("option", HIDDEN).map((o) => o.textContent!.trim());
}

async function choose(label: string, option: string) {
  await act(async () => { fireEvent.click(screen.getByRole("combobox", { name: label })); });
  await act(async () => { fireEvent.click(screen.getByRole("option", { name: option, ...HIDDEN })); });
}

const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const submit = async () => { await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send request" })); }); };

describe("the New request form", () => {
  it("P3-F4.1: Repo lists the repos in shipit.yml", async () => {
    stubApi();
    await open();
    expect(await options("Repo")).toEqual(["acme/widget", "acme/gadget Available after the next poll"]);
  });

  it("F1.5: a repo that isn't live is disabled with Available after the next poll, and the first live repo is the one chosen", async () => {
    stubApi([], () => [WATCHED[1]!, WATCHED[0]!]);
    await open();
    await act(async () => { fireEvent.click(screen.getByRole("combobox", { name: "Repo" })); });
    const gadget = screen.getByRole("option", { name: /acme\/gadget/, ...HIDDEN });
    expect(gadget.textContent).toContain("Available after the next poll");
    expect(gadget.hasAttribute("data-disabled")).toBe(true);
    expect(screen.getByRole("option", { name: "acme/widget", ...HIDDEN }).hasAttribute("data-disabled")).toBe(false);
    expect(screen.getByRole("combobox", { name: "Repo" }).textContent).toContain("acme/widget");
  });

  it("F1.5: after a poll loads the repo the next read makes it selectable, and a request for it is sent", async () => {
    vi.useFakeTimers();
    let live = false;
    const fetch = stubApi(undefined, () => [{ ...WATCHED[1]!, live }]);
    await open();
    expect(screen.getByRole("combobox", { name: "Repo" }).textContent).not.toContain("acme/gadget");
    live = true;
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    await choose("Repo", "acme/gadget");
    type("Title", "T");
    type("Request", "x");
    await submit();
    expect(posts(fetch)[0]!.body).toMatchObject({ repo: "acme/gadget" });
    vi.useRealTimers();
  });

  it("F1.5: with no live repo nothing is sent", async () => {
    const fetch = stubApi([], () => [WATCHED[1]!]);
    await open();
    type("Title", "T");
    type("Request", "x");
    await submit();
    expect(posts(fetch)).toEqual([]);
    expect(screen.getByRole("alert").textContent).toContain("no live repo");
  });

  it("F1.1: Build model is a dropdown of Repo default, then the names in models.ts's list, with no free text", async () => {
    await open();
    expect(await options("Build model")).toEqual(["Repo default", ...BUILD_MODELS]);
    // It is a select, not a text field.
    expect(screen.queryByRole("textbox", { name: "Build model" })).toBeNull();
    expect(screen.getByRole("combobox", { name: "Build model" }).tagName).not.toBe("INPUT");
  });

  it("F1.2 and P3-F4.2: submit posts the repo, title, text and the chosen model to /api/requests with the token", async () => {
    sessionStorage.setItem(TOKEN_KEY, "t");
    const fetch = stubApi(undefined, () => WATCHED.map((r) => ({ ...r, live: true })));
    await open();
    await choose("Repo", "acme/gadget");
    type("Title", "Add dark mode");
    type("Request", "Follow the system theme.");
    await choose("Build model", "opus");
    await submit();
    expect(posts(fetch)).toEqual([{
      path: "/api/requests", method: "POST",
      headers: { "X-Shipit-Token": "t", "Content-Type": "application/json" },
      body: { repo: "acme/gadget", title: "Add dark mode", text: "Follow the system theme.", buildModel: "opus" },
    }]);
  });

  it("F1.2: Repo default sends no buildModel", async () => {
    const fetch = stubApi();
    await open();
    type("Title", "T");
    type("Request", "x");
    await submit();
    const [call] = posts(fetch);
    expect(call!.body).toEqual({ repo: "acme/widget", title: "T", text: "x" });
    expect(call!.body).not.toHaveProperty("buildModel");
  });

  it("P3-F4.2: shows the new issue's number as a link, and tells the page so it can read the state again", async () => {
    stubApi();
    const onCreated = vi.fn();
    await open(() => {}, onCreated);
    type("Title", "T");
    type("Request", "x");
    await submit();
    const link = screen.getByRole("link", { name: "#12" });
    expect(link.getAttribute("href")).toBe("https://github.com/acme/widget/issues/12");
    expect(onCreated).toHaveBeenCalledTimes(1);
    // The form is cleared for the next request.
    expect((screen.getByLabelText("Title") as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText("Request") as HTMLTextAreaElement).value).toBe("");
  });

  it("P3-F4.4: shows the API's reason word for word, keeps what was typed, and shows no link", async () => {
    stubApi([{ status: 422, body: { error: "acme/widget isn't watching: missing labels" } }]);
    const onCreated = vi.fn();
    await open(() => {}, onCreated);
    type("Title", "T");
    type("Request", "keep me");
    await submit();
    expect(within(screen.getByRole("alert")).getByText("acme/widget isn't watching: missing labels")).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
    expect((screen.getByLabelText("Request") as HTMLTextAreaElement).value).toBe("keep me");
    expect(onCreated).not.toHaveBeenCalled();
  });

  it("P3-F4.3: shows a 400's field message, and an empty title or text is not sent at all", async () => {
    const fetch = stubApi([{ status: 400, body: { error: "buildModel: must be one of haiku" } }]);
    await open();
    await submit();
    expect(posts(fetch)).toEqual([]);
    expect(screen.getByRole("alert").textContent).toContain("title");
    type("Title", "T");
    await submit();
    expect(posts(fetch)).toEqual([]);
    expect(screen.getByRole("alert").textContent).toContain("text");
    type("Request", "x");
    await submit();
    expect(screen.getByRole("alert").textContent).toContain("buildModel: must be one of haiku");
  });

  it("F1.7: a 401 tells the page the factory restarted", async () => {
    stubApi([{ status: 401, body: {} }]);
    const onRejected = vi.fn();
    await open(onRejected);
    type("Title", "T");
    type("Request", "x");
    await submit();
    expect(onRejected).toHaveBeenCalledTimes(1);
  });
});
