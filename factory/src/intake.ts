// Intake (F1): turns the owner's request into an issue labelled request, which the queue then
// claims like a ready issue. `shipit-factory request` calls it, and part 3's UI will too.
import { imagesSection, type ImageLine } from "./attachments.ts";
import type { FactoryConfig } from "./config.ts";
import type { GitHub } from "./github.ts";
import { isModelName } from "./models.ts";
import { checkRepo, describeState, type HealthDeps } from "./repoHealth.ts";

export interface IntakeDeps extends Omit<HealthDeps, "github"> {
  github: Pick<GitHub, "createIssue" | "missingLabels">;
}

export interface RequestInput { repo: string; title: string; text: string; buildModel?: string }

export type RequestOutcome = { ok: true; number: number; url: string } | { ok: false; reason: string };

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
  const created = await deps.github.createIssue(repo.github, input.title, requestBody(input.text, input.buildModel), [cfg.labels.request]);
  return { ok: true, ...created };
}
