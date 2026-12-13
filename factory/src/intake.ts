// Intake (F1): turns the owner's request into an issue labelled request, which the queue then
// claims like a ready issue. `shipit-factory request` calls it, and part 3's UI will too.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { imagesSection, isAttachmentLink, parseImages, type CheckedImage, type ImageLine } from "./attachments.ts";
import type { FactoryConfig } from "./config.ts";
import type { GitHub } from "./github.ts";
import { isModelName } from "./models.ts";
import { checkRepo, describeState, type HealthDeps } from "./repoHealth.ts";

export interface IntakeDeps extends Omit<HealthDeps, "github"> {
  github: Pick<GitHub, "createIssue" | "missingLabels" | "issue" | "setLabels" | "comment">;
  /** Where the images' temporary folder goes: the system's by default. */
  tmpRoot?: string;
  /** The factory log's warning: why an issue with images stays blocked. */
  warn?: (message: string) => void;
}

/** `images`: already checked (attachments.ts's checkImages), in the order the owner added them. */
export interface RequestInput { repo: string; title: string; text: string; buildModel?: string; images?: CheckedImage[] }

/**
 * Created, or why not. With images, `missingImages` names those whose upload failed (images F2.3), and `blocked` says why the
 * issue keeps the blocked label and to remove it to start the run (F1.5).
 */
export type RequestOutcome =
  | { ok: true; number: number; url: string; missingImages?: string[]; blocked?: string }
  | { ok: false; reason: string };

/**
 * The issue body: the Models line first (models.ts reads the first one), then the text under `## Request`, then, with
 * images, the `## Images` section (images F1.2), last so that its parser finds it after any the text has.
 */
export function requestBody(text: string, buildModel?: string, images: ImageLine[] = []): string {
  const models = buildModel === undefined ? "" : `Models: build ${buildModel}\n\n`;
  const section = images.length === 0 ? "" : `\n${imagesSection(images)}`;
  return `${models}## Request\n\n${text.trimEnd()}\n${section}`;
}

/**
 * Creates the request issue, or says why not and creates nothing: the repo must be in shipit.yml
 * and watching (repo health), so the issue's labels exist and the factory will pick it up.
 */
export async function submitRequest(cfg: FactoryConfig, input: RequestInput, deps: IntakeDeps): Promise<RequestOutcome> {
  if (input.title.trim() === "") return { ok: false, reason: "the title must not be empty" };
  if (input.text.trim() === "") return { ok: false, reason: "the request text must not be empty" };
  // The name goes into the run's prompt, so it can carry nothing but a model name (P1-F1.4d).
  if (input.buildModel !== undefined && !isModelName(input.buildModel)) {
    return { ok: false, reason: "--build-model must be 1 to 64 letters, digits, '.', '_' or '-'" };
  }
  // GitHub owner and repo names ignore case.
  const repo = cfg.repos.find((r) => r.github.toLowerCase() === input.repo.toLowerCase());
  if (repo === undefined) return { ok: false, reason: `${input.repo} isn't in shipit.yml` };
  const state = await checkRepo(repo, cfg.labels, deps);
  if (state.kind !== "watching") return { ok: false, reason: `${repo.github} isn't watching: ${describeState(state)}` };
  const images = input.images ?? [];
  if (images.length === 0) {
    const created = await deps.github.createIssue(repo.github, input.title, requestBody(input.text, input.buildModel), [cfg.labels.request]);
    return { ok: true, ...created };
  }
  return createWithImages(cfg, repo.github, input, images, deps);
}

/**
 * F2.3: the images whose line in the created `## Images` has no attachment link, or is gone. Lines are matched to images
 * in order by their alt text (the factory wrote both), so a dropped line doesn't shift the names after it.
 */
function missingImages(images: CheckedImage[], found: ImageLine[]): string[] {
  const missing: string[] = [];
  let next = 0;
  for (const img of images) {
    const at = found.findIndex((l, i) => i >= next && l.alt === img.alt);
    if (at < 0) { missing.push(img.alt); continue; }
    next = at + 1;
    if (!isAttachmentLink(found[at]!.link)) missing.push(img.alt);
  }
  return missing;
}

/**
 * Images F1.2, F1.5, F2.3: writes the images as `1.<ext>`, `2.<ext>`… and a body whose `## Images` lines point at them into a
 * new temporary folder, and has gh create the issue from it with `--attach`, labelled request and blocked together, so no
 * poll starts a run while the uploads are unknown. gh rewrites each line to its attachment link. Then it reads the created
 * body back: with every link there, it removes blocked; otherwise blocked stays and a comment names the missing images.
 * The folder is removed afterwards, whatever happened.
 */
async function createWithImages(cfg: FactoryConfig, repo: string, input: RequestInput, images: CheckedImage[], deps: IntakeDeps): Promise<RequestOutcome> {
  const { request, blocked } = cfg.labels;
  const dir = await mkdtemp(join(deps.tmpRoot ?? tmpdir(), "shipit-request-"));
  // gh reads `--attach <file>#<alt>`, so a '#' in the path would make every upload fail.
  if (dir.includes("#")) {
    await rm(dir, { recursive: true, force: true });
    throw new Error(`the temporary folder ${dir} has a '#', which gh --attach can't take: set TMPDIR to a folder without one`);
  }
  // Stays blocked: say why on the issue and in the log, and in the reply (F1.5).
  const stayBlocked = async (n: number, why: string, comment = why): Promise<string> => {
    deps.warn?.(`${repo}#${n} keeps ${blocked}: ${why}`);
    try {
      await deps.github.comment(repo, n, comment);
    } catch (err) {
      deps.warn?.(`${repo}#${n}: commenting failed (${(err as Error).message}), so only this log says why it keeps ${blocked}: ${why}`);
    }
    return why;
  };
  try {
    const files = images.map((img, i) => join(dir, `${i + 1}.${img.ext}`));
    await Promise.all(images.map((img, i) => writeFile(files[i]!, img.bytes)));
    const lines = images.map((img, i) => ({ alt: img.alt, link: `./${i + 1}.${img.ext}` }));
    const file = join(dir, "body.md");
    await writeFile(file, requestBody(input.text, input.buildModel, lines));
    const created = await deps.github.createIssue(repo, input.title, { file, attach: files }, [request, blocked]);
    const n = created.number;

    let missing: string[];
    try {
      missing = missingImages(images, parseImages((await deps.github.issue(repo, n)).body));
    } catch (err) {
      return { ok: true, ...created, blocked: await stayBlocked(n, `Couldn't read #${n} back to check its images (${(err as Error).message}), so it keeps ${blocked}. Check them in GitHub, then remove the label to start the run.`) };
    }

    if (missing.length > 0) {
      const names = missing.map((m) => `\`${m}\``).join(", ");
      const why = await stayBlocked(
        n,
        `#${n} keeps ${blocked} because some images didn't upload (${missing.join(", ")}): add them to its ## Images section in GitHub if you want them, then remove the label to start the run.`,
        `Some images didn't upload: ${names}.\n\nThis issue keeps \`${blocked}\`, so no run starts without them. To add one, edit this issue in GitHub and drop the image into its \`## Images\` section. Then remove \`${blocked}\` to start the run with the images the issue has.`,
      );
      return { ok: true, ...created, missingImages: missing, blocked: why };
    }

    try {
      await deps.github.setLabels(repo, n, [], [blocked]);
    } catch (err) {
      return { ok: true, ...created, blocked: await stayBlocked(n, `Removing ${blocked} from #${n} failed (${(err as Error).message}), so it stays blocked: remove the label to start the run.`) };
    }
    return { ok: true, ...created };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
