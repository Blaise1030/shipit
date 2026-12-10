import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BUILD_MODELS } from "../../src/models.ts";
import { NewRequest } from "./NewRequest.tsx";
import { TOKEN_KEY } from "./lib/api.ts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

const REPOS = ["acme/widget", "acme/gadget"];

/** The list is a popover, which jsdom keeps out of the accessibility tree (it has no :popover-open), so options are found with hidden: true. */
const HIDDEN = { hidden: true };

/** POST /api/requests answers the next of `replies`; records every call. */
function stubApi(replies: { status: number; body: unknown }[] = [{ status: 201, body: { number: 12, url: "https://github.com/acme/widget/issues/12" } }]) {
  const fetch = vi.fn(async (_path: string, _init?: RequestInit) => {
    const reply = replies.shift() ?? { status: 201, body: {} };
    return new Response(JSON.stringify(reply.body), { status: reply.status });
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

const posts = (fetch: ReturnType<typeof stubApi>) =>
  (fetch.mock.calls as unknown as [string, RequestInit][]).map(([path, init]) => ({ path, method: init.method, headers: init.headers as Record<string, string>, body: JSON.parse(init.body as string) as unknown }));

function open(onRejected = () => {}, onCreated = () => {}) {
  render(<NewRequest token="t" repos={REPOS} onRejected={onRejected} onCreated={onCreated} />);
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
    open();
    expect(await options("Repo")).toEqual(REPOS);
  });

  it("F1.1: Build model is a dropdown of Repo default, then the names in models.ts's list, with no free text", async () => {
    open();
    expect(await options("Build model")).toEqual(["Repo default", ...BUILD_MODELS]);
    // It is a select, not a text field.
    expect(screen.queryByRole("textbox", { name: "Build model" })).toBeNull();
    expect(screen.getByRole("combobox", { name: "Build model" }).tagName).not.toBe("INPUT");
  });

  it("F1.2 and P3-F4.2: submit posts the repo, title, text and the chosen model to /api/requests with the token", async () => {
    sessionStorage.setItem(TOKEN_KEY, "t");
    const fetch = stubApi();
    open();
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
    open();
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
    open(() => {}, onCreated);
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
    open(() => {}, onCreated);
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
    open();
    await submit();
    expect(fetch).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("title");
    type("Title", "T");
    await submit();
    expect(fetch).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("text");
    type("Request", "x");
    await submit();
    expect(screen.getByRole("alert").textContent).toContain("buildModel: must be one of haiku");
  });

  it("F1.7: a 401 tells the page the factory restarted", async () => {
    stubApi([{ status: 401, body: {} }]);
    const onRejected = vi.fn();
    open(onRejected);
    type("Title", "T");
    type("Request", "x");
    await submit();
    expect(onRejected).toHaveBeenCalledTimes(1);
  });
});
