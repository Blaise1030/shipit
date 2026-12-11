// The Terminal (part 4, docs/specs/2026-12-10-factory-terminal.md): pick a watched repo's folder, Start,
// and a real `claude` runs there in a PTY on the server. xterm.js is loaded when this tab first opens, not
// with the page (its own chunk), and a session is ended by closing its websocket: leaving the page does it.
import "@xterm/xterm/css/xterm.css";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button.tsx";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select.tsx";
import { fetchTerminal, postTerminal, TokenRejected, type TerminalInfo } from "./lib/api.ts";

/** What a closed websocket means when `claude` didn't say it exited (F3.4: 1012 is the server stopping). */
function closeMessage(code: number): string {
  if (code === 1012) return "The factory restarted: open the URL it printed";
  if (code === 4401) return "The factory refused this page's token: open the URL it printed";
  if (code === 4409) return "This session is already open in another page";
  return "The connection to the session closed";
}

/** The model list's first entry is the default (no flag); `Other…` is a full ID typed in (F2.1b). */
const OTHER = "Other…";

interface Live { close(): void }

/** `repo`: the sidebar item's repo (sidebar F2.4): Folder lists only its path and its factory worktrees. One of these stays mounted per repo (F2.5). */
export default function TerminalTab({ repo, token, onRejected }: { repo: string; token: string; onRejected: () => void }) {
  const idLabel = useId();
  const [info, setInfo] = useState<TerminalInfo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [folder, setFolder] = useState("");
  const [model, setModel] = useState("");
  const [otherId, setOtherId] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [shown, setShown] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const live = useRef<Live | null>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    fetchTerminal(token).then(
      (got) => {
        if (!alive.current) return;
        // The server names each folder's repo (folderRepos), so the path convention is never parsed here.
        const mine = got.folders.filter((p) => got.folderRepos[p] === repo);
        setInfo({ ...got, folders: mine });
        setFolder(mine[0] ?? "");
        setModel(got.models[0] ?? "");
      },
      (err: Error) => {
        if (!alive.current) return;
        if (err instanceof TokenRejected) onRejected();
        else setLoadError(err.message);
      },
    );
    // Leaving the tab or the page closes the websocket, and the server kills `claude` (F2.4).
    return () => { alive.current = false; live.current?.close(); };
  }, [token, repo, onRejected]);

  const isDefault = info !== null && model === info.models[0];
  /** What the server is asked to pass as `--model`: nothing for the default, the typed ID for Other…. */
  const chosenModel = isDefault ? null : model === OTHER ? otherId.trim() : model;

  async function start() {
    live.current?.close();
    live.current = null;
    setBusy(true);
    setMessage(null);
    try {
      const made = await postTerminal(token, folder, chosenModel);
      if (!alive.current) return;
      if ("error" in made) return void setMessage(made.error);
      const [{ Terminal }, { FitAddon }] = await Promise.all([import("@xterm/xterm"), import("@xterm/addon-fit")]);
      if (!alive.current || container.current === null) return;
      setShown(true);
      const term = new Terminal({ cursorBlink: true, fontSize: 13, fontFamily: "ui-monospace, Menlo, Consolas, monospace" });
      const fit = new FitAddon();
      term.loadAddon(fit);
      term.open(container.current);
      const refit = () => { if (container.current !== null && container.current.clientWidth > 0) fit.fit(); };
      refit();
      const ws = new WebSocket(`${window.location.protocol === "https:" ? "wss" : "ws"}://${window.location.host}/api/terminal/${made.id}`);
      ws.binaryType = "arraybuffer";
      let exited = false;
      let failed = false;
      let closing = false;
      const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(refit);
      observer?.observe(container.current);
      live.current = {
        close() {
          closing = true;
          observer?.disconnect();
          ws.close();
          term.dispose();
        },
      };
      // F3.2: the token is the first message, never part of the URL.
      ws.onopen = () => ws.send(JSON.stringify({ type: "auth", token, cols: term.cols, rows: term.rows }));
      ws.onmessage = (e: MessageEvent<string | ArrayBuffer>) => {
        if (typeof e.data !== "string") return term.write(new Uint8Array(e.data));
        const msg = JSON.parse(e.data) as { type: string; code?: number; message?: string };
        if (msg.type === "ready") {
          term.focus();
        } else if (msg.type === "exit") {
          exited = true;
          setMessage(`Session ended (exit ${msg.code})`);
        } else if (msg.type === "idle") {
          exited = true; // the server's reason, so the generic close message doesn't replace it (F2.6b)
          setMessage("Session ended: no input or output for 30 minutes");
        } else if (msg.type === "error") {
          failed = true;
          setMessage(msg.message ?? "The session failed to start");
        }
      };
      ws.onclose = (e: CloseEvent) => {
        if (closing || !alive.current) return;
        if (!exited && !failed) setMessage(closeMessage(e.code));
        setBusy(false);
      };
      const encoder = new TextEncoder();
      term.onData((data) => { if (ws.readyState === WebSocket.OPEN) ws.send(encoder.encode(data)); });
      term.onResize(({ cols, rows }) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "resize", cols, rows })); });
    } catch (err) {
      if (err instanceof TokenRejected) onRejected();
      else if (alive.current) setMessage((err as Error).message);
    } finally {
      // The session keeps Start disabled until it ends (onclose); a start that failed frees it now.
      if (alive.current && live.current === null) setBusy(false);
    }
  }

  if (loadError !== null) return <p role="alert" className="text-sm text-red-700">Can't read the terminal's settings: {loadError}</p>;
  if (info === null) return <p className="text-sm text-slate-500">Loading…</p>;

  const shown_command = chosenModel === null ? info.command : `${info.command} --model ${model === OTHER && chosenModel === "" ? "<model ID>" : chosenModel}`;
  return (
    <div className="flex flex-col gap-3">
      {!info.available && <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3">Terminal unavailable: {info.reason}</p>}
      <div className="flex flex-wrap items-end gap-3">
        <FieldGroup className="flex-row flex-wrap items-end">
          <Field className="w-auto">
            <FieldLabel id={`${idLabel}-folder`}>Folder</FieldLabel>
            <Select items={info.folders} value={folder} onValueChange={(v) => setFolder(v as string)} disabled={busy}>
              <SelectTrigger aria-labelledby={`${idLabel}-folder`}><SelectValue /></SelectTrigger>
              <SelectContent>{info.folders.map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field className="w-auto">
            <FieldLabel id={`${idLabel}-model`}>Model</FieldLabel>
            <Select items={info.models} value={model} onValueChange={(v) => setModel(v as string)} disabled={busy}>
              <SelectTrigger aria-labelledby={`${idLabel}-model`}><SelectValue /></SelectTrigger>
              <SelectContent>{info.models.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          {model === OTHER && (
            <Field className="w-auto">
              <FieldLabel htmlFor={`${idLabel}-id`}>Model ID</FieldLabel>
              <Input id={`${idLabel}-id`} value={otherId} onChange={(e) => setOtherId(e.target.value)} placeholder="claude-opus-5-5" disabled={busy} />
            </Field>
          )}
        </FieldGroup>
        <Button onClick={() => void start()} disabled={!info.available || folder === "" || busy || (model === OTHER && chosenModel === "")}>Start</Button>
      </div>
      <p className="text-sm text-slate-600">Runs <code className="rounded bg-slate-100 px-1">{shown_command}</code> in the folder.</p>
      {message !== null && <p role="status" className="text-sm text-slate-800">{message}</p>}
      <div ref={container} hidden={!shown} className="h-[28rem] w-full overflow-hidden rounded-lg bg-black p-2" data-testid="terminal" />
    </div>
  );
}
