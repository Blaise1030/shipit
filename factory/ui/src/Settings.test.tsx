import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Settings as SettingsBody } from "../../src/settings.ts";
import { Settings } from "./Settings.tsx";
import { TOKEN_KEY } from "./lib/api.ts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

const SETTINGS: SettingsBody = {
  concurrency: 2, pollIntervalSeconds: 600, runTimeoutMinutes: 45,
  models: { build: "sonnet", review: "sonnet" },
  repos: [
    { github: "acme/widget", path: "/src/widget", models: { build: "opus" } },
    { github: "acme/gadget", path: "~/src/gadget" },
  ],
};

/** GET answers `read`; each PUT answers the next of `puts`. Records every call. */
function stubApi(read: unknown, puts: { status: number; body?: unknown }[] = []) {
  const fetch = vi.fn(async (_path: string, init?: RequestInit) => {
    if ((init?.method ?? "GET") === "GET") return new Response(JSON.stringify(read), { status: 200 });
    const reply = puts.shift() ?? { status: 204 };
    return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), { status: reply.status });
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

/** The PUTs sent: path, headers and parsed body. */
const puts = (fetch: ReturnType<typeof stubApi>) =>
  (fetch.mock.calls as unknown as [string, RequestInit | undefined][])
    .filter(([, init]) => init?.method === "PUT")
    .map(([path, init]) => ({ path, headers: init!.headers, body: JSON.parse(init!.body as string) as unknown }));

async function open(read: unknown = SETTINGS, replies: { status: number; body?: unknown }[] = [], onRejected = () => {}) {
  const fetch = stubApi(read, replies);
  render(<Settings token="t" onRejected={onRejected} />);
  await act(async () => {});
  return fetch;
}

const value = (el: HTMLElement) => (el as HTMLInputElement).value;
const group = (name: string) => screen.getByRole("group", { name });
const save = async () => { await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save" })); }); };

describe("the Settings tab", () => {
  it("F5.1: shows each setting with its current value, read with the token; an unset budget or model is blank", async () => {
    const fetch = await open();
    expect(fetch.mock.calls[0]).toEqual(["/api/settings", { headers: { "X-Shipit-Token": "t" } }]);
    expect(value(screen.getByLabelText("Concurrency"))).toBe("2");
    expect(value(screen.getByLabelText("Poll interval (seconds)"))).toBe("600");
    expect(value(screen.getByLabelText("Run timeout (minutes)"))).toBe("45");
    expect(value(screen.getByLabelText("Budget (USD)"))).toBe("");
    expect(value(within(group("Default models")).getByLabelText("Build model"))).toBe("sonnet");
    expect(value(within(group("Default models")).getByLabelText("Review model"))).toBe("sonnet");
    const widget = group("acme/widget");
    expect(value(within(widget).getByLabelText("GitHub repo"))).toBe("acme/widget");
    expect(value(within(widget).getByLabelText("Path"))).toBe("/src/widget");
    expect(value(within(widget).getByLabelText("Build model"))).toBe("opus");
    expect(value(within(widget).getByLabelText("Review model"))).toBe("");
    expect(value(within(group("acme/gadget")).getByLabelText("Path"))).toBe("~/src/gadget");
  });

  it("F5.7: shows no label names, worktreeRoot, logDir, allowedTools or ui, and never sends them back", async () => {
    const fetch = await open({ ...SETTINGS, labels: { ready: "factory:go" }, worktreeRoot: "/wt", logDir: "/logs", allowedTools: ["Bash"], ui: { port: 4870 } });
    const text = document.body.textContent ?? "";
    for (const hidden of ["factory:go", "/wt", "/logs", "Bash", "4870", "abel", "orktree", "llowed", "ort"]) expect(text, hidden).not.toContain(hidden);
    // Nor as the value of any field.
    const shown = [...document.querySelectorAll("input, textarea, select")].map((el) => (el as HTMLInputElement).value);
    for (const hidden of ["factory:go", "/wt", "/logs", "Bash", "4870"]) expect(shown, hidden).not.toContain(hidden);
    await save();
    expect(Object.keys(puts(fetch)[0]!.body as object).sort()).toEqual(["concurrency", "models", "pollIntervalSeconds", "repos", "runTimeoutMinutes"]);
  });

  it("F5.2: Save sends every setting in PUT /api/settings with the token, with the changes made, and says it saved", async () => {
    const fetch = await open();
    fireEvent.change(screen.getByLabelText("Concurrency"), { target: { value: "1" } });
    fireEvent.change(screen.getByLabelText("Budget (USD)"), { target: { value: "2.5" } });
    fireEvent.change(within(group("Default models")).getByLabelText("Review model"), { target: { value: "opus" } });
    fireEvent.change(within(group("acme/widget")).getByLabelText("Build model"), { target: { value: "" } });
    fireEvent.change(within(group("acme/gadget")).getByLabelText("Review model"), { target: { value: "haiku" } });
    await save();
    expect(puts(fetch)).toEqual([{
      path: "/api/settings",
      headers: { "X-Shipit-Token": "t", "Content-Type": "application/json" },
      body: {
        concurrency: 1, pollIntervalSeconds: 600, runTimeoutMinutes: 45, budgetUsd: 2.5,
        models: { build: "sonnet", review: "opus" },
        repos: [
          { github: "acme/widget", path: "/src/widget", models: {} },
          { github: "acme/gadget", path: "~/src/gadget", models: { review: "haiku" } },
        ],
      },
    }]);
    expect(screen.getByRole("status").textContent).toBe("Saved to shipit.yml. It applies at the next poll.");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("F5.3: shows each error by field path and marks those fields invalid; a later good save clears them", async () => {
    const errors = [
      { path: "concurrency", message: "must be a whole number greater than 0" },
      { path: "repos[1].path", message: "must be an existing directory" },
      // A path with no field on screen is still listed.
      { path: "labels.blocked", message: "same name as labels.ready" },
    ];
    await open(SETTINGS, [{ status: 400, body: { errors } }, { status: 204 }]);
    fireEvent.change(screen.getByLabelText("Concurrency"), { target: { value: "0" } });
    await save();
    const alert = screen.getByRole("alert");
    expect(within(alert).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "concurrency: must be a whole number greater than 0",
      "repos[1].path: must be an existing directory",
      "labels.blocked: same name as labels.ready",
    ]);
    expect(screen.getByLabelText("Concurrency").getAttribute("aria-invalid")).toBe("true");
    expect(within(group("acme/gadget")).getByLabelText("Path").getAttribute("aria-invalid")).toBe("true");
    expect(within(group("acme/widget")).getByLabelText("Path").getAttribute("aria-invalid")).toBe("false");
    expect(screen.queryByRole("status")).toBeNull();

    await save();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByLabelText("Concurrency").getAttribute("aria-invalid")).toBe("false");
  });

  it("a blank number is sent as null, so the factory refuses it rather than keeping the old value", async () => {
    const fetch = await open();
    fireEvent.change(screen.getByLabelText("Run timeout (minutes)"), { target: { value: "" } });
    await save();
    expect((puts(fetch)[0]!.body as SettingsBody).runTimeoutMinutes).toBeNull();
  });

  it("F1.7: a 401 on save means the factory restarted: it forgets the token and says so, not a field error", async () => {
    sessionStorage.setItem(TOKEN_KEY, "t");
    const onRejected = vi.fn();
    await open(SETTINGS, [{ status: 401 }], onRejected);
    await save();
    expect(onRejected).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(TOKEN_KEY)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("F1.7: a 401 on opening the tab does the same", async () => {
    sessionStorage.setItem(TOKEN_KEY, "t");
    const onRejected = vi.fn();
    const fetch = vi.fn(async () => new Response(null, { status: 401 }));
    vi.stubGlobal("fetch", fetch);
    render(<Settings token="t" onRejected={onRejected} />);
    await act(async () => {});
    expect(onRejected).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(TOKEN_KEY)).toBeNull();
  });
});
