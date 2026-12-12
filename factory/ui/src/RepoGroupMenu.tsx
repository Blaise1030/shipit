// A group's header menu (requests-sidebar F2.4): Stop watching and Create labels, moved from the Repos page
// (docs/specs/2026-12-10-factory-repos.md F2.6, F3). What they did last shows in the group, under its label.
import { useState } from "react";
import { Ellipsis } from "lucide-react";
import type { WatchedRepo } from "../../src/repos.ts";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu.tsx";
import { SidebarGroupAction } from "@/components/ui/sidebar.tsx";
import { deleteRepo, postCreateLabels, TokenRejected } from "./lib/api.ts";

interface Props {
  repo: WatchedRepo; token: string;
  /** Create labels re-checked the repo: its new state. */
  onState: (github: string, state: string) => void;
  /** The server stopped watching the repo. */
  onStopped: (github: string) => void;
  /** A 401 (sidebar F3.2). */
  onRejected: () => void;
}

export function RepoGroupMenu({ repo, token, onState, onStopped, onRejected }: Props) {
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const missing = repo.state?.startsWith("missing labels") === true;

  const createLabels = async () => {
    setBusy(true);
    try {
      const out = await postCreateLabels(token, repo.github);
      const made = out.created.length ? `created ${out.created.join(", ")}` : "no labels needed creating";
      if ("error" in out) setNote({ text: out.created.length ? `${made}; ${out.error}` : out.error, error: true });
      else setNote({ text: made, error: false });
      if (out.state !== null) onState(repo.github, out.state);
    } catch (err) {
      if (err instanceof TokenRejected) return onRejected();
      setNote({ text: `Can't reach the factory: ${(err as Error).message}`, error: true });
    } finally {
      setBusy(false);
    }
  };

  // A refusal (409) shows its reason and keeps the repo.
  const stop = async () => {
    setBusy(true);
    setNote(null);
    try {
      const why = await deleteRepo(token, repo.github);
      if (why !== null) setNote({ text: why, error: true });
      else onStopped(repo.github);
    } catch (err) {
      if (err instanceof TokenRejected) return onRejected();
      setNote({ text: `Can't reach the factory: ${(err as Error).message}`, error: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={<SidebarGroupAction aria-label={`${repo.github} menu`} />}><Ellipsis /></DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          <DropdownMenuItem disabled={!missing || busy} onClick={() => void createLabels()}>Create labels</DropdownMenuItem>
          <DropdownMenuItem disabled={busy} onClick={() => void stop()}>Stop watching</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {note !== null && <p role={note.error ? "alert" : "status"} className={`px-2 text-xs ${note.error ? "text-destructive" : "text-muted-foreground"}`}>{note.text}</p>}
    </>
  );
}
