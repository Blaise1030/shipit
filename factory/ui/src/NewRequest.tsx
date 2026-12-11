// New request (part 3 F4, terminal spec F1, sidebar F2.3): the sidebar item's repo, title, text and a build model from a list.
// Submit sends POST /api/requests, and the new issue's link shows beside the form. The model list is
// models.ts's BUILD_MODELS, the one the API checks against; Repo default sends none.
import { useState, type FormEvent } from "react";
import { BUILD_MODELS } from "../../src/models.ts";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select.tsx";
import { Textarea } from "@/components/ui/textarea.tsx";
import { postRequest, TokenRejected } from "./lib/api.ts";

/** The Select's value for "no model": never sent, so the issue has no Models: line. */
const REPO_DEFAULT = "repo-default";

/**
 * `repo`: the sidebar item's repo (sidebar F2.3), fixed here. `onCreated`: an issue was made, so the page reads the state
 * again. `onRejected`: a 401, the factory restarted (F1.7). The sidebar disables the item of a repo that isn't live yet.
 */
export function NewRequest({ repo, token, onCreated, onRejected }: { repo: string; token: string; onCreated: () => void; onRejected: () => void }) {
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [model, setModel] = useState(REPO_DEFAULT);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ number: number; url: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setCreated(null);
    if (title.trim() === "") return setError("title: give the request a title");
    if (text.trim() === "") return setError("text: say what you want built");
    setBusy(true);
    setError(null);
    try {
      const out = await postRequest(token, { repo, title, text, ...(model === REPO_DEFAULT ? {} : { buildModel: model }) });
      if ("error" in out) return setError(out.error);
      setCreated(out);
      setTitle("");
      setText("");
      onCreated();
    } catch (err) {
      if (err instanceof TokenRejected) return onRejected();
      setError(`Can't reach the factory: ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form noValidate onSubmit={(e) => void submit(e)} className="flex max-w-xl flex-col gap-4">
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="request-repo">Repo</FieldLabel>
          <Input id="request-repo" value={repo} readOnly />
        </Field>
        <Field>
          <FieldLabel htmlFor="request-title">Title</FieldLabel>
          <Input id="request-title" value={title} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <Field>
          <FieldLabel htmlFor="request-text">Request</FieldLabel>
          <Textarea id="request-text" value={text} onChange={(e) => setText(e.target.value)} rows={6} />
        </Field>
        <Field>
          <FieldLabel id="request-model-label">Build model</FieldLabel>
          <Select
            items={[{ value: REPO_DEFAULT, label: "Repo default" }, ...BUILD_MODELS.map((m) => ({ value: m, label: m }))]}
            value={model} onValueChange={(v) => setModel(v as string)}
          >
            <SelectTrigger aria-labelledby="request-model-label"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={REPO_DEFAULT}>Repo default</SelectItem>
              {BUILD_MODELS.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}
            </SelectContent>
          </Select>
        </Field>
      </FieldGroup>
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={busy}>Send request</Button>
        {created !== null && (
          <p role="status" className="text-sm">
            Created <a href={created.url} target="_blank" rel="noreferrer" className="underline">#{created.number}</a>
          </p>
        )}
      </div>
      {error !== null && <FieldError role="alert">{error}</FieldError>}
    </form>
  );
}
