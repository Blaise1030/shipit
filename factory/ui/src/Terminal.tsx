// The Terminal tab (part 4, docs/specs/2026-12-10-factory-terminal.md): pick a watched repo's folder, Start,
// and a real `claude` runs there in a PTY on the server. xterm.js is loaded when this tab first opens, not
// with the page (its own chunk), and a session is ended by closing its websocket: leaving the page does it.
import "@xterm/xterm/css/xterm.css";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button.tsx";
import { fetchTerminal, postTerminal, TokenRejected, type TerminalInfo } from "./lib/api.ts";

/** What a closed websocket means when `claude` didn't say it exited (F3.4: 1012 is the server stopping). */
function closeMessage(code: number): string {
  if (code === 1012) return "The factory restarted: open the URL it printed";
  if (code === 4401) return "The factory refused this page's token: open the URL it printed";
  if (code === 4409) return "This session is already open in another page";
  return "The connection to the session closed";
}

interface Live { close(): void }

export default function TerminalTab({ token, onRejected }: { token: string; onRejected: () => void }) {
  const folderId = useId();
  const modelId = useId();
  const [info, setInfo] = useState<TerminalInfo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [folder, setFolder] = useState("");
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
        setInfo(got);
        setFolder(got.folders[0] ?? "");
      },
      (err: Error) => {
        if (!alive.current) return;
        if (err instanceof TokenRejected) onRejected();
        else setLoadError(err.message);
      },
    );
    // Leaving the tab or the page closes the websocket, and the server kills `claude` (F2.4).
    return () => { alive.current = false; live.current?.close(); };
  }, [token, onRejected]);

  async function start() {
    live.current?.close();
    live.current = null;
    setBusy(true);
    setMessage(null);
    try {
      const made = await postTerminal(token, folder);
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

  const field = "rounded-md border border-slate-300 bg-white px-2 py-1 text-sm";
  return (
    <div className="flex flex-col gap-3">
      {!info.available && <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3">Terminal unavailable: {info.reason}</p>}
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1">
          <label htmlFor={folderId} className="text-sm font-medium text-slate-700">Folder</label>
          <select id={folderId} value={folder} onChange={(e) => setFolder(e.target.value)} className={field} disabled={busy}>
            {info.folders.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={modelId} className="text-sm font-medium text-slate-700">Model</label>
          <select id={modelId} defaultValue={info.models[0]} className={field} disabled={busy}>
            {info.models.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        </div>
        <Button onClick={() => void start()} disabled={!info.available || folder === "" || busy}>Start</Button>
      </div>
      <p className="text-sm text-slate-600">Runs <code className="rounded bg-slate-100 px-1">{info.command}</code> in the folder.</p>
      {message !== null && <p role="status" className="text-sm text-slate-800">{message}</p>}
      <div ref={container} hidden={!shown} className="h-[28rem] w-full overflow-hidden rounded-lg bg-black p-2" data-testid="terminal" />
    </div>
  );
}
