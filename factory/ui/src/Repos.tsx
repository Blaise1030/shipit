// The Repos tab (docs/specs/2026-12-10-factory-repos.md): the repos shipit.yml watches with their state, and below
// them your other GitHub repos with a search box and an Add button. Add opens an inline form for the clone's
// folder (no dialog); Confirm sends POST /api/repos, which checks the folder's origin before writing shipit.yml.
import { useEffect, useId, useState, type FormEvent } from "react";
import type { ListedRepo, WatchedRepo } from "../../src/repos.ts";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card.tsx";
import { Input } from "@/components/ui/input.tsx";
import { deleteRepo, fetchClones, fetchGithubRepos, fetchRepos, postCreateLabels, postRepo, TokenRejected } from "./lib/api.ts";

/** How often the tab reads the watched repos again, so a poll's new state shows (no gh behind it). */
const REFRESH_MS = 5_000;

/** The shape of an `owner/name` the server accepts (src/repos.ts): letters, digits, `_`, `.`, `-`, one `/`, no leading `-`. */
const OWNER_NAME = /^(?!-)[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

const WAITING = "waiting for the next poll";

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

const byName = (a: WatchedRepo, b: WatchedRepo) => a.github.toLowerCase().localeCompare(b.github.toLowerCase());

type Others = { repos: ListedRepo[]; truncated: boolean } | { error: string } | null;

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

/** `liveRepos`: the repos the running factory has loaded (the page's state), so a repo added since says it waits for the next poll. `onRejected`: a 401 (F1.7). */
export function Repos({ token, liveRepos, onRejected }: { token: string; liveRepos: string[]; onRejected: () => void }) {
  const [watched, setWatched] = useState<WatchedRepo[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [others, setOthers] = useState<Others>(null);
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState<string | null>(null);
  // F2.6: per repo, what Create labels last did: the names it created, or why it didn't.
  const [labelNotes, setLabelNotes] = useState<Record<string, { text: string; error: boolean }>>({});
  const [creating, setCreating] = useState<ReadonlySet<string>>(new Set());
  const [stopping, setStopping] = useState<string | null>(null);
  const [stopError, setStopError] = useState<{ repo: string; message: string } | null>(null);
  const watchingId = useId();
  const othersId = useId();
  const live = new Set(liveRepos.map((r) => r.toLowerCase()));

  // F1.1: the watched repos now, and again every few seconds (a poll's check changes a state).
  useEffect(() => {
    let current = true;
    const read = () => fetchRepos(token).then(
      (list) => { if (current) { setWatched(list); setLoadError(null); } },
      (err: Error) => {
        if (!current) return;
        if (err instanceof TokenRejected) onRejected();
        else setLoadError(err.message);
      },
    );
    void read();
    const timer = setInterval(() => void read(), REFRESH_MS);
    return () => { current = false; clearInterval(timer); };
  }, [token, onRejected]);

  // F1.2, F1.4: your other repos, once when the tab opens.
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

  const added = (repo: WatchedRepo) => {
    setWatched((list) => [...(list ?? []).filter((r) => r.github.toLowerCase() !== repo.github.toLowerCase()), repo].sort(byName));
    setOthers((o) => (o !== null && "repos" in o ? { ...o, repos: o.repos.filter((r) => r.github.toLowerCase() !== repo.github.toLowerCase()) } : o));
    setAdding(null);
  };

  const createLabels = async (repo: string) => {
    setCreating((c) => new Set(c).add(repo));
    const note = (text: string, error: boolean) => setLabelNotes((n) => ({ ...n, [repo]: { text, error } }));
    const keep = (state: string | null) => state !== null && setWatched((list) => (list ?? []).map((r) => (r.github === repo ? { ...r, state } : r)));
    try {
      const out = await postCreateLabels(token, repo);
      const made = out.created.length ? `created ${out.created.join(", ")}` : "no labels needed creating";
      if ("error" in out) note(out.created.length ? `${made}; ${out.error}` : out.error, true);
      else note(made, false);
      keep(out.state);
    } catch (err) {
      if (err instanceof TokenRejected) return onRejected();
      note(`Can't reach the factory: ${(err as Error).message}`, true);
    } finally {
      setCreating((c) => { const next = new Set(c); next.delete(repo); return next; });
    }
  };

  // F3.1, F3.2: Stop watching; a refusal (409) shows its reason in the row and keeps it.
  const stop = async (repo: string) => {
    setStopping(repo);
    setStopError(null);
    try {
      const why = await deleteRepo(token, repo);
      if (why !== null) setStopError({ repo, message: why });
      else setWatched((list) => (list ?? []).filter((r) => r.github.toLowerCase() !== repo.toLowerCase()));
    } catch (err) {
      if (err instanceof TokenRejected) return onRejected();
      setStopError({ repo, message: `Can't reach the factory: ${(err as Error).message}` });
    } finally {
      setStopping(null);
    }
  };

  const needle = query.trim().toLowerCase();
  // F1.3b: text that is exactly an owner/name nobody lists (not in either list) is offered as an Add of its own.
  const typed = query.trim();
  const unlisted = OWNER_NAME.test(typed) && others !== null && "repos" in others
    && !others.repos.some((r) => r.github.toLowerCase() === typed.toLowerCase())
    && !(watched ?? []).some((r) => r.github.toLowerCase() === typed.toLowerCase());
  const shown = others !== null && "repos" in others ? others.repos.filter((r) => r.github.toLowerCase().includes(needle)) : [];

  return (
    <div className="flex flex-col gap-4">
      <section aria-labelledby={watchingId}>
        <Card>
          <CardHeader><CardTitle><h2 id={watchingId}>Watching</h2></CardTitle></CardHeader>
          <CardContent>
            {loadError !== null ? <p role="alert" className="text-sm text-destructive">Can't read the watched repos: {loadError}</p>
              : watched === null ? <p className="text-sm text-muted-foreground">Loading…</p>
              : watched.length === 0 ? <p className="text-sm text-muted-foreground">No repo is watched yet.</p>
              : (
                <ul className="flex flex-col divide-y">
                  {watched.map((r) => (
                    <li key={r.github} className="py-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{r.github}</span>
                        <span className="text-xs text-muted-foreground">{r.path}</span>
                        <span className="ml-auto flex items-center gap-2">
                          {r.state !== null && <Badge variant="outline">{r.state}</Badge>}
                          {(r.state === null || !live.has(r.github.toLowerCase())) && <Badge variant="secondary">{WAITING}</Badge>}
                          {r.state?.startsWith("missing labels") && (
                            <Button type="button" variant="outline" disabled={creating.has(r.github)} onClick={() => void createLabels(r.github)}>Create labels</Button>
                          )}
                          <Button type="button" variant="outline" disabled={stopping === r.github} onClick={() => void stop(r.github)}>Stop watching</Button>
                        </span>
                      </div>
                      {labelNotes[r.github] !== undefined && (
                        <p role={labelNotes[r.github]!.error ? "alert" : "status"} className={`mt-2 text-sm ${labelNotes[r.github]!.error ? "text-destructive" : "text-muted-foreground"}`}>{labelNotes[r.github]!.text}</p>
                      )}
                      {stopError?.repo === r.github && <p role="alert" className="mt-2 text-sm text-destructive">{stopError.message}</p>}
                    </li>
                  ))}
                </ul>
              )}
          </CardContent>
        </Card>
      </section>
      <section aria-labelledby={othersId}>
        <Card>
          <CardHeader><CardTitle><h2 id={othersId}>Your repositories</h2></CardTitle></CardHeader>
          <CardContent>
            {others === null ? <p className="text-sm text-muted-foreground">Loading…</p>
              : "error" in others ? <p role="alert" className="text-sm text-destructive">{others.error}</p>
              : (
                <div className="flex flex-col gap-3">
                  <Input type="search" aria-label="Search your repositories" placeholder="Search your repositories" value={query} onChange={(e) => setQuery(e.target.value)} spellCheck={false} />
                  {others.truncated && <p className="text-sm text-muted-foreground">Showing the 1000 most recently pushed; type owner/name to add another</p>}
                  {unlisted && (
                    <div className="py-2">
                      <Button type="button" variant="outline" onClick={() => setAdding(typed)}>Add {typed}</Button>
                      {adding === typed && <AddForm repo={typed} token={token} onRejected={onRejected} onDone={() => setAdding(null)} onAdded={added} />}
                    </div>
                  )}
                  {shown.length === 0 ? <p className="text-sm text-muted-foreground">{others.repos.length === 0 ? "No other repositories." : "No repository matches."}</p> : (
                    <ul className="flex flex-col divide-y">
                      {shown.map((r) => (
                        <li key={r.github} className="py-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium">{r.github}</span>
                            <span className="text-xs text-muted-foreground">pushed {ago(r.pushedAt)}</span>
                            <span className="ml-auto">
                              <Button type="button" variant="outline" onClick={() => setAdding(r.github)}>Add</Button>
                            </span>
                          </div>
                          {adding === r.github && <AddForm repo={r.github} token={token} onRejected={onRejected} onDone={() => setAdding(null)} onAdded={added} />}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
          </CardContent>
        </Card>
      </section>
    </div>
  );
}
