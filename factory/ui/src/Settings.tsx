// The Settings tab (F5): the queue, the default models and each repo, as shipit.yml has them now.
// Save sends every setting in one PUT /api/settings; the factory writes only what differs and answers
// any error by field path, which shows beside the list and marks its field. Label names, worktreeRoot,
// logDir, allowedTools and ui stay in the file only (F5.7): the form has no place for them.
import { useEffect, useId, useState, type FormEvent } from "react";
import type { Models } from "../../src/config.ts";
import type { Settings as SettingsBody } from "../../src/settings.ts";
import { fetchSettings, putSettings, TokenRejected, type FieldError } from "./lib/api.ts";

interface RepoForm { legend: string; github: string; path: string; build: string; review: string }
interface Form {
  concurrency: string; pollIntervalSeconds: string; runTimeoutMinutes: string; budgetUsd: string;
  build: string; review: string; repos: RepoForm[];
}

const text = (v: unknown) => (v === undefined || v === null ? "" : String(v));

function toForm(s: SettingsBody): Form {
  return {
    concurrency: text(s.concurrency), pollIntervalSeconds: text(s.pollIntervalSeconds),
    runTimeoutMinutes: text(s.runTimeoutMinutes), budgetUsd: text(s.budgetUsd),
    build: text(s.models?.build), review: text(s.models?.review),
    repos: s.repos.map((r) => ({ legend: r.github, github: text(r.github), path: text(r.path), build: text(r.models?.build), review: text(r.models?.review) })),
  };
}

/** A blank number is null, so the factory refuses it (F5.3) rather than keeping the old value. */
const num = (v: string) => (v.trim() === "" ? null : Number(v)) as number;

/** A blank model is unset. */
function models(build: string, review: string): Models {
  const m: Models = {};
  if (build !== "") m.build = build;
  if (review !== "") m.review = review;
  return m;
}

/** F5.2: every setting, from the form. */
function toSettings(f: Form): SettingsBody {
  const s: SettingsBody = {
    concurrency: num(f.concurrency), pollIntervalSeconds: num(f.pollIntervalSeconds), runTimeoutMinutes: num(f.runTimeoutMinutes),
    models: models(f.build, f.review),
    repos: f.repos.map((r) => ({ github: r.github, path: r.path, models: models(r.build, r.review) })),
  };
  if (f.budgetUsd.trim() !== "") s.budgetUsd = Number(f.budgetUsd);
  return s;
}

function Field({ label, path, value, onChange, invalid, number = false }: {
  label: string; path: string; value: string; onChange: (v: string) => void; invalid: Set<string>; number?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium text-slate-700">{label}</label>
      <input
        id={id} name={path} value={value} onChange={(e) => onChange(e.target.value)}
        type={number ? "number" : "text"} step={number ? "any" : undefined} spellCheck={false}
        aria-invalid={invalid.has(path)}
        className="rounded-md border border-slate-300 px-2 py-1 text-sm aria-[invalid=true]:border-red-500 aria-[invalid=true]:bg-red-50"
      />
    </div>
  );
}

const box = "flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm";
const legend = "px-1 text-sm font-semibold";
const grid = "grid grid-cols-1 gap-3 sm:grid-cols-2";

/** `onRejected`: the factory answered 401, so it restarted with a new token (F1.7). */
export function Settings({ token, onRejected }: { token: string; onRejected: () => void }) {
  const [form, setForm] = useState<Form | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [errors, setErrors] = useState<FieldError[]>([]);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    fetchSettings(token).then(
      (s) => { if (live) setForm(toForm(s)); },
      (err: Error) => {
        if (!live) return;
        if (err instanceof TokenRejected) onRejected();
        else setLoadError(err.message);
      },
    );
    return () => { live = false; };
  }, [token, onRejected]);

  if (loadError !== null) return <p role="alert" className="text-sm text-red-700">Can't read the settings: {loadError}</p>;
  if (form === null) return <p className="text-sm text-slate-500">Loading…</p>;

  const invalid = new Set(errors.map((e) => e.path));
  const edit = (change: Partial<Form>) => { setForm({ ...form, ...change }); setSaved(false); };
  const editRepo = (i: number, change: Partial<RepoForm>) => edit({ repos: form.repos.map((r, k) => (k === i ? { ...r, ...change } : r)) });
  const field = (label: string, key: "concurrency" | "pollIntervalSeconds" | "runTimeoutMinutes" | "budgetUsd") =>
    <Field label={label} path={key} value={form[key]} onChange={(v) => edit({ [key]: v })} invalid={invalid} number />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setSaved(false);
    try {
      const failed = await putSettings(token, toSettings(form));
      setErrors(failed);
      setSaved(failed.length === 0);
    } catch (err) {
      if (err instanceof TokenRejected) return onRejected();
      setErrors([{ path: "(settings)", message: `Can't reach the factory: ${(err as Error).message}` }]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
      <fieldset className={box}>
        <legend className={legend}>Queue</legend>
        <div className={grid}>
          {field("Concurrency", "concurrency")}
          {field("Poll interval (seconds)", "pollIntervalSeconds")}
          {field("Run timeout (minutes)", "runTimeoutMinutes")}
          {field("Budget (USD)", "budgetUsd")}
        </div>
      </fieldset>
      <fieldset className={box}>
        <legend className={legend}>Default models</legend>
        <div className={grid}>
          <Field label="Build model" path="models.build" value={form.build} onChange={(v) => edit({ build: v })} invalid={invalid} />
          <Field label="Review model" path="models.review" value={form.review} onChange={(v) => edit({ review: v })} invalid={invalid} />
        </div>
      </fieldset>
      {form.repos.map((r, i) => (
        <fieldset key={i} className={box}>
          <legend className={legend}>{r.legend}</legend>
          <div className={grid}>
            <Field label="GitHub repo" path={`repos[${i}].github`} value={r.github} onChange={(v) => editRepo(i, { github: v })} invalid={invalid} />
            <Field label="Path" path={`repos[${i}].path`} value={r.path} onChange={(v) => editRepo(i, { path: v })} invalid={invalid} />
            <Field label="Build model" path={`repos[${i}].models.build`} value={r.build} onChange={(v) => editRepo(i, { build: v })} invalid={invalid} />
            <Field label="Review model" path={`repos[${i}].models.review`} value={r.review} onChange={(v) => editRepo(i, { review: v })} invalid={invalid} />
          </div>
        </fieldset>
      ))}
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={busy} className="rounded-md bg-slate-900 px-4 py-1.5 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50">
          Save
        </button>
        {saved && <p role="status" className="text-sm text-emerald-700">Saved to shipit.yml. It applies at the next poll.</p>}
      </div>
      {errors.length > 0 && (
        <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800">
          <p className="font-medium">Not saved; shipit.yml is unchanged:</p>
          <ul className="list-disc pl-5">
            {errors.map((e) => <li key={`${e.path}:${e.message}`}>{e.path}: {e.message}</li>)}
          </ul>
        </div>
      )}
    </form>
  );
}
