// The Add repository dialog (requests-sidebar F1.1, F1.2): the add flow of docs/specs/2026-12-10-factory-repos.md
// (your GitHub list with a search box, the clone found for a repo, an unlisted owner/name) in a dialog. Confirm sends
// POST /api/repos, which checks the folder's origin before writing shipit.yml; the added repo is handed to `onAdded`
// and the dialog closes.
import { useEffect, useId, useState, type FormEvent } from "react";
import type { ListedRepo, WatchedRepo } from "../../src/repos.ts";
import { Button } from "@/components/ui/button.tsx";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog.tsx";
import { Input } from "@/components/ui/input.tsx";
import { fetchClones, fetchGithubRepos, postRepo, TokenRejected } from "./lib/api.ts";

/** The shape of an `owner/name` the server accepts (src/repos.ts): letters, digits, `_`, `.`, `-`, one `/`, no leading `-`. */
const OWNER_NAME = /^(?!-)[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/** `pushed <n> ago`'s `<n> ago`: minutes, hours and days up to 60, then months and years. */
export function ago(iso: string, now = Date.now()): string {
  const seconds = (now - Date.parse(iso)) / 1000;
  if (Number.isNaN(seconds)) return "";
  const unit = (n: number, name: string) => `${Math.floor(n)} ${name}${Math.floor(n) === 1 ? "" : "s"} ago`;
  if (seconds < 60) return "just now";
  if (seconds < 3600) return unit(seconds / 60, "minute");
  if (seconds < 86_400) return unit(seconds / 3600, "hour");
  const days = seconds / 86_400;
  if (days < 60) return unit(days, "day");
  if (days < 730) return unit(days / 30, "month");
  return unit(days / 365, "year");
}

/** The inline form under a row: the clone's local folder, Confirm and Cancel. */
function AddForm({ repo, onDone, onAdded, token, onRejected }: {
  repo: string; onDone: () => void; onAdded: (added: WatchedRepo) => void; token: string; onRejected: () => void;
}) {
  const id = useId();
  const [folder, setFolder] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // F2.2: the server looks for the clone; one found fills the folder, unless the owner has typed something meanwhile.
  useEffect(() => {
    let current = true;
    fetchClones(token, repo).then(
      (folders) => { if (current && folders.length === 1) setFolder((typed) => (typed === "" ? folders[0]! : typed)); },
      (err: Error) => { if (current && err instanceof TokenRejected) onRejected(); },
    );
    return () => { current = false; };
  }, [token, repo, onRejected]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (folder.trim() === "") return setError("folder: type the folder of your clone");
    setBusy(true);
    setError(null);
    try {
      const out = await postRepo(token, { github: repo, path: folder.trim() });
      if ("error" in out) setError(out.error);
      else onAdded(out.repo);
    } catch (err) {
      if (err instanceof TokenRejected) return onRejected();
      setError(`Can't reach the factory: ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form noValidate onSubmit={(e) => void submit(e)} className="mt-2 flex flex-col gap-2">
      <label htmlFor={id} className="text-sm">Local folder</label>
      <Input id={id} value={folder} onChange={(e) => setFolder(e.target.value)} spellCheck={false} placeholder="/path/to/your/clone" />
      <div className="flex gap-2">
        <Button type="submit" disabled={busy}>Confirm</Button>
        <Button type="button" variant="outline" onClick={onDone}>Cancel</Button>
      </div>
      {error !== null && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </form>
  );
}

type Others = { repos: ListedRepo[]; truncated: boolean } | { error: string } | null;

interface Props {
  open: boolean; onOpenChange: (open: boolean) => void; token: string;
  /** The repos already watched: an exact owner/name among them is not offered again. */
  watched: WatchedRepo[]; onAdded: (repo: WatchedRepo) => void; onRejected: () => void;
}

/** The list, mounted only while the dialog is open, so it reads your repositories each time it opens. */
function AddFlow({ token, watched, onAdded, onRejected }: Omit<Props, "open" | "onOpenChange">) {
  const [others, setOthers] = useState<Others>(null);
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    fetchGithubRepos(token).then(
      (out) => { if (current) setOthers(out); },
      (err: Error) => {
        if (!current) return;
        if (err instanceof TokenRejected) onRejected();
        else setOthers({ error: err.message });
      },
    );
    return () => { current = false; };
  }, [token, onRejected]);

  const needle = query.trim().toLowerCase();
  // An exact owner/name nobody lists (not in either list) is offered as an Add of its own.
  const typed = query.trim();
  const unlisted = OWNER_NAME.test(typed) && others !== null && "repos" in others
    && !others.repos.some((r) => r.github.toLowerCase() === typed.toLowerCase())
    && !watched.some((r) => r.github.toLowerCase() === typed.toLowerCase());
  const shown = others !== null && "repos" in others ? others.repos.filter((r) => r.github.toLowerCase().includes(needle)) : [];

  if (others === null) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if ("error" in others) return <p role="alert" className="text-sm text-destructive">{others.error}</p>;
  return (
    <div className="flex max-h-[60vh] flex-col gap-3 overflow-y-auto">
      <Input type="search" aria-label="Search your repositories" placeholder="Search your repositories" value={query} onChange={(e) => setQuery(e.target.value)} spellCheck={false} />
      {others.truncated && <p className="text-sm text-muted-foreground">Showing the 1000 most recently pushed; type owner/name to add another</p>}
      {unlisted && (
        <div className="py-2">
          <Button type="button" variant="outline" onClick={() => setAdding(typed)}>Add {typed}</Button>
          {adding === typed && <AddForm repo={typed} token={token} onRejected={onRejected} onDone={() => setAdding(null)} onAdded={onAdded} />}
        </div>
      )}
      {shown.length === 0 ? <p className="text-sm text-muted-foreground">{others.repos.length === 0 ? "No other repositories." : "No repository matches."}</p> : (
        <ul className="flex flex-col divide-y">
          {shown.map((r) => (
            <li key={r.github} className="py-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{r.github}</span>
                <span className="text-xs text-muted-foreground">pushed {ago(r.pushedAt)}</span>
                <span className="ml-auto"><Button type="button" variant="outline" onClick={() => setAdding(r.github)}>Add</Button></span>
              </div>
              {adding === r.github && <AddForm repo={r.github} token={token} onRejected={onRejected} onDone={() => setAdding(null)} onAdded={onAdded} />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function AddRepoDialog({ open, onOpenChange, token, watched, onAdded, onRejected }: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Add repository</DialogTitle>
          <DialogDescription>Pick one of your GitHub repositories, or type owner/name, then point to its clone.</DialogDescription>
        </DialogHeader>
        <AddFlow token={token} watched={watched} onRejected={onRejected} onAdded={(repo) => { onAdded(repo); onOpenChange(false); }} />
      </DialogContent>
    </Dialog>
  );
}
