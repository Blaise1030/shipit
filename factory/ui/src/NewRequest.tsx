// New request (part 3 F4, terminal spec F1, sidebar F2.3): the sidebar item's repo, title, text and a build model from a list.
// Submit sends POST /api/requests, and the new issue's link shows beside the form. The model list is
// models.ts's BUILD_MODELS, the one the API checks against; Repo default sends none. Images (images spec F1.1): from the
// file picker, a drop on the field or a paste anywhere in the form, each a thumbnail with its name and Remove; the API
// checks them (F2.2) until the form's own checks come (slice 3).
import { useRef, useState, type ClipboardEvent, type DragEvent, type FormEvent } from "react";
import { BUILD_MODELS } from "../../src/models.ts";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select.tsx";
import { Textarea } from "@/components/ui/textarea.tsx";
import { postRequest, TokenRejected, type Created } from "./lib/api.ts";

/** The Select's value for "no model": never sent, so the issue has no Models: line. */
const REPO_DEFAULT = "repo-default";

/** An added image: its file name and its bytes as a data: URL, which is both its thumbnail and, after the comma, what is sent. */
interface Added { id: number; name: string; dataUrl: string }

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error(`can't read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

/**
 * `repo`: the sidebar item's repo (sidebar F2.3), fixed here. `onCreated`: an issue was made, so the page reads the state
 * again. `onRejected`: a 401, the factory restarted (F1.7). The sidebar disables the item of a repo that isn't live yet.
 */
export function NewRequest({ repo, token, onCreated, onRejected }: { repo: string; token: string; onCreated: () => void; onRejected: () => void }) {
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [model, setModel] = useState(REPO_DEFAULT);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<Created | null>(null);
  const [busy, setBusy] = useState(false);
  const [images, setImages] = useState<Added[]>([]);
  // Files are read one event after another, so images keep the order they were added in even when reads finish out of order.
  const reading = useRef<Promise<void>>(Promise.resolve());
  const latest = useRef<Added[]>([]);
  const nextId = useRef(0);
  const update = (next: Added[]) => { latest.current = next; setImages(next); };

  // A file that can't be read is named here and left out; the others from the same pick, drop or paste are kept.
  const [unreadable, setUnreadable] = useState<string[]>([]);
  const add = (files: FileList | File[] | null | undefined) => {
    const list = [...(files ?? [])];
    if (list.length === 0) return;
    reading.current = reading.current.then(async () => {
      const results = await Promise.allSettled(list.map(readAsDataUrl));
      const read = results.flatMap((r, i) => (r.status === "fulfilled" ? [{ id: nextId.current++, name: list[i]!.name, dataUrl: r.value }] : []));
      const failed = results.flatMap((r, i) => (r.status === "rejected" ? [list[i]!.name] : []));
      update([...latest.current, ...read]);
      if (failed.length) setUnreadable((u) => [...u, ...failed]);
    });
  };
  const remove = (id: number) => update(latest.current.filter((i) => i.id !== id));
  const onDrop = (e: DragEvent) => { e.preventDefault(); add(e.dataTransfer?.files); };
  // Only a paste that carries files is taken; text pastes into the field as usual.
  const onPaste = (e: ClipboardEvent) => {
    const files = e.clipboardData?.files;
    if (!files || files.length === 0) return;
    e.preventDefault();
    add(files);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setCreated(null);
    if (title.trim() === "") return setError("title: give the request a title");
    if (text.trim() === "") return setError("text: say what you want built");
    setBusy(true);
    setError(null);
    try {
      await reading.current;
      const sending = latest.current;
      const sent = sending.map((i) => ({ name: i.name, data: i.dataUrl.slice(i.dataUrl.indexOf(",") + 1) }));
      const out = await postRequest(token, {
        repo, title, text, ...(model === REPO_DEFAULT ? {} : { buildModel: model }), ...(sent.length ? { images: sent } : {}),
      });
      if ("error" in out) return setError(out.error);
      setCreated(out);
      setTitle("");
      setText("");
      // Only the images sent: one added while this request was on its way stays for the next.
      update(latest.current.filter((i) => !sending.includes(i)));
      setUnreadable([]);
      onCreated();
    } catch (err) {
      if (err instanceof TokenRejected) return onRejected();
      setError(`Can't reach the factory: ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form noValidate onSubmit={(e) => void submit(e)} onPaste={onPaste} className="flex max-w-xl flex-col gap-4">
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
        <Field aria-labelledby="request-images-label" onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
          <FieldLabel id="request-images-label" htmlFor="request-images">Images</FieldLabel>
          <Input
            id="request-images" type="file" multiple accept="image/png,image/jpeg,image/gif,image/webp"
            onChange={(e) => { add(e.target.files); e.target.value = ""; }}
          />
          <FieldDescription>Choose, drop or paste screenshots and mockups.</FieldDescription>
          {unreadable.length > 0 && <FieldError>Couldn't read {unreadable.join(", ")}: add it again.</FieldError>}
          {images.length > 0 && (
            <ul className="flex flex-wrap gap-3">
              {images.map((i) => (
                <li key={i.id} className="flex w-28 flex-col items-start gap-1">
                  <img src={i.dataUrl} alt={i.name} className="h-20 w-28 rounded-md border object-cover" />
                  <span className="w-full truncate text-xs" title={i.name}>{i.name}</span>
                  <Button type="button" variant="outline" size="sm" aria-label={`Remove ${i.name}`} onClick={() => remove(i.id)}>Remove</Button>
                </li>
              ))}
            </ul>
          )}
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
          <div role="status" className="text-sm">
            <p>Created <a href={created.url} target="_blank" rel="noreferrer" className="underline">#{created.number}</a></p>
            {created.missingImages !== undefined && <p>These images didn't upload: {created.missingImages.join(", ")}</p>}
            {created.blocked !== undefined && <p>{created.blocked}</p>}
          </div>
        )}
      </div>
      {error !== null && <FieldError role="alert">{error}</FieldError>}
    </form>
  );
}
