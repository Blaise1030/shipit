import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BUILD_MODELS } from "../../src/models.ts";
import { NewRequest } from "./NewRequest.tsx";
import { TOKEN_KEY } from "./lib/api.ts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

/** The list is a popover, which jsdom keeps out of the accessibility tree (it has no :popover-open), so options are found with hidden: true. */
const HIDDEN = { hidden: true };

/** POST /api/requests answers the next of `replies`; records every call. The repo comes from the sidebar item, so nothing here reads GET /api/repos. */
function stubApi(replies: { status: number; body: unknown }[] = [{ status: 201, body: { number: 12, url: "https://github.com/acme/widget/issues/12" } }]) {
  const fetch = vi.fn(async (_path: string, _init?: RequestInit) => {
    const reply = replies.shift() ?? { status: 201, body: {} };
    return new Response(JSON.stringify(reply.body), { status: reply.status });
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

const posts = (fetch: ReturnType<typeof stubApi>) =>
  (fetch.mock.calls as unknown as [string, RequestInit][]).filter(([path]) => path === "/api/requests").map(([path, init]) => ({ path, method: init.method, headers: init.headers as Record<string, string>, body: JSON.parse(init.body as string) as unknown }));

async function open(onRejected = () => {}, onCreated = () => {}, repo = "acme/widget") {
  if (!vi.isMockFunction(fetch)) stubApi();
  render(<NewRequest repo={repo} token="t" onRejected={onRejected} onCreated={onCreated} />);
  await act(async () => {});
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
  it("sidebar F2.3: Repo is the repo of the sidebar item and can't be changed", async () => {
    await open(() => {}, () => {}, "acme/gadget");
    const field = screen.getByLabelText("Repo") as HTMLInputElement;
    expect(field.value).toBe("acme/gadget");
    expect(field.readOnly || field.disabled).toBe(true);
    expect(screen.queryByRole("combobox", { name: "Repo" })).toBeNull();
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
    const fetch = stubApi();
    await open(() => {}, () => {}, "acme/gadget");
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

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const image = (name: string, tail: number, type = "image/png") => new File([new Uint8Array([...PNG, tail])], name, { type });
const base64 = (tail: number) => btoa(String.fromCharCode(...PNG, tail));
const imagesField = () => screen.getByRole("group", { name: "Images" });
const thumbnails = () => within(imagesField()).queryAllByRole("img");

async function pick(...files: File[]) {
  await act(async () => { fireEvent.change(screen.getByLabelText("Images", { selector: "input" }), { target: { files } }); });
  await waitFor(() => expect(within(imagesField()).getByRole("img", { name: files.at(-1)!.name })).toBeTruthy());
}

describe("images on the New request form", () => {
  it("images F1.1: takes files from the picker, a drop on the field and a paste anywhere in the form; each shows a thumbnail, its name and Remove", async () => {
    await open();
    await pick(image("a.png", 1), image("b.png", 2));
    await act(async () => { fireEvent.drop(imagesField(), { dataTransfer: { files: [image("c.png", 3)] } }); });
    await waitFor(() => expect(thumbnails()).toHaveLength(3));
    await act(async () => { fireEvent.paste(screen.getByLabelText("Title"), { clipboardData: { files: [image("d.png", 4)] } }); });
    await waitFor(() => expect(thumbnails()).toHaveLength(4));
    expect(thumbnails().map((t) => t.getAttribute("alt"))).toEqual(["a.png", "b.png", "c.png", "d.png"]);
    expect(thumbnails().every((t) => t.getAttribute("src")!.startsWith("data:"))).toBe(true);
    for (const name of ["a.png", "b.png", "c.png", "d.png"]) {
      expect(within(imagesField()).getByText(name)).toBeTruthy();
      expect(within(imagesField()).getByRole("button", { name: `Remove ${name}` }).textContent).toBe("Remove");
    }
    await act(async () => { fireEvent.click(within(imagesField()).getByRole("button", { name: "Remove b.png" })); });
    expect(thumbnails().map((t) => t.getAttribute("alt"))).toEqual(["a.png", "c.png", "d.png"]);
  });

  it("images F1.1: a paste with no files is left to the text field", async () => {
    await open();
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.assign(event, { clipboardData: { files: [] } });
    await act(async () => { screen.getByLabelText("Request").dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(false);
    expect(thumbnails()).toEqual([]);
  });

  it("images F1.2: sends each image's name and base64 bytes, in the order added; F1.3: none sends no images field", async () => {
    const fetch = stubApi([{ status: 201, body: { number: 12, url: "u" } }, { status: 201, body: { number: 13, url: "v" } }]);
    await open();
    await pick(image("b.png", 2));
    await act(async () => { fireEvent.drop(imagesField(), { dataTransfer: { files: [image("a.png", 1)] } }); });
    await waitFor(() => expect(thumbnails()).toHaveLength(2));
    type("Title", "T");
    type("Request", "x");
    await submit();
    expect(posts(fetch)[0]!.body).toEqual({ repo: "acme/widget", title: "T", text: "x", images: [{ name: "b.png", data: base64(2) }, { name: "a.png", data: base64(1) }] });
    type("Title", "T2");
    type("Request", "y");
    await submit();
    expect(posts(fetch)[1]!.body).toEqual({ repo: "acme/widget", title: "T2", text: "y" });
  });

  it("images F1.4: a created request clears its images with the title and text", async () => {
    stubApi();
    await open();
    await pick(image("a.png", 1));
    type("Title", "T");
    type("Request", "x");
    await submit();
    expect(screen.getByRole("link", { name: "#12" })).toBeTruthy();
    expect(thumbnails()).toEqual([]);
    expect((screen.getByLabelText("Title") as HTMLInputElement).value).toBe("");
  });

  it("images F1.4: a failed request keeps its images, so sending again sends them again", async () => {
    const fetch = stubApi([{ status: 400, body: { error: "a.png: not a PNG, JPEG, GIF or WebP image" } }, { status: 502, body: { error: "gh: boom" } }]);
    await open();
    await pick(image("a.png", 1));
    type("Title", "T");
    type("Request", "x");
    await submit();
    expect(screen.getByRole("alert").textContent).toContain("a.png: not a PNG, JPEG, GIF or WebP image");
    expect(thumbnails().map((t) => t.getAttribute("alt"))).toEqual(["a.png"]);
    await submit();
    expect(posts(fetch).map((p) => (p.body as { images?: unknown }).images)).toEqual([[{ name: "a.png", data: base64(1) }], [{ name: "a.png", data: base64(1) }]]);
    expect(thumbnails()).toHaveLength(1);
  });

  it("images F2.3: some uploads failed: shows the issue, the missing images' names, and why it stays blocked", async () => {
    stubApi([{ status: 201, body: { number: 12, url: "https://github.com/acme/widget/issues/12", missingImages: ["broken.png"], blocked: "#12 keeps factory:blocked: remove the label to start the run." } }]);
    await open();
    await pick(image("works.png", 1), image("broken.png", 2));
    type("Title", "T");
    type("Request", "x");
    await submit();
    const status = screen.getByRole("status");
    expect(within(status).getByRole("link", { name: "#12" })).toBeTruthy();
    expect(status.textContent).toContain("broken.png");
    expect(status.textContent).not.toContain("works.png");
    expect(status.textContent).toContain("#12 keeps factory:blocked: remove the label to start the run.");
    // F1.4: the issue was created, so the form clears; sending again would make a second issue.
    expect(thumbnails()).toEqual([]);
    expect((screen.getByLabelText("Title") as HTMLInputElement).value).toBe("");
  });

  it("images F1.5: removing blocked failed: shows the reply's message to remove the label", async () => {
    stubApi([{ status: 201, body: { number: 12, url: "u", blocked: "Removing factory:blocked from #12 failed, so it stays blocked: remove the label to start the run." } }]);
    await open();
    await pick(image("a.png", 1));
    type("Title", "T");
    type("Request", "x");
    await submit();
    expect(screen.getByRole("status").textContent).toContain("remove the label to start the run.");
  });
});

describe("images on the New request form, while reading and sending", () => {
  it("images F1.4: an image added while a request is being sent stays for the next one; only the sent ones clear", async () => {
    let answer: (r: Response) => void = () => {};
    const fetch = vi.fn(() => new Promise<Response>((resolve) => { answer = resolve; }));
    vi.stubGlobal("fetch", fetch);
    await open();
    await pick(image("sent.png", 1));
    type("Title", "T");
    type("Request", "x");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send request" })); });
    await act(async () => { fireEvent.paste(screen.getByLabelText("Title"), { clipboardData: { files: [image("later.png", 2)] } }); });
    await waitFor(() => expect(thumbnails()).toHaveLength(2));
    await act(async () => { answer(new Response(JSON.stringify({ number: 12, url: "u" }), { status: 201 })); });
    await waitFor(() => expect(screen.getByRole("link", { name: "#12" })).toBeTruthy());
    expect(thumbnails().map((t) => t.getAttribute("alt"))).toEqual(["later.png"]);
  });

  it("images F1.1: a file that can't be read is named, and the others from the same drop are kept, until a request is created", async () => {
    const real = FileReader.prototype.readAsDataURL;
    vi.spyOn(FileReader.prototype, "readAsDataURL").mockImplementation(function (this: FileReader, blob: Blob) {
      if ((blob as File).name === "bad.png") { setTimeout(() => this.onerror?.(new ProgressEvent("error") as ProgressEvent<FileReader>)); return; }
      real.call(this, blob);
    });
    stubApi([{ status: 502, body: { error: "gh: boom" } }, { status: 201, body: { number: 12, url: "u" } }]);
    await open();
    await act(async () => { fireEvent.drop(imagesField(), { dataTransfer: { files: [image("a.png", 1), image("bad.png", 2), image("c.png", 3)] } }); });
    await waitFor(() => expect(thumbnails().map((t) => t.getAttribute("alt"))).toEqual(["a.png", "c.png"]));
    expect(imagesField().textContent).toContain("Couldn't read bad.png");
    type("Title", "T");
    type("Request", "x");
    await submit();
    // A failed send keeps the message, so the owner still knows that image isn't in the request.
    expect(imagesField().textContent).toContain("Couldn't read bad.png");
    await submit();
    expect(imagesField().textContent).not.toContain("Couldn't read bad.png");
    vi.restoreAllMocks();
  });
});
