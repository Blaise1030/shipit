// Which models a run uses (F1.4). Build comes from the first that sets it: the issue's `Models:`
// line, then the repo's `models` in shipit.yml, then the top-level `models`. Review comes only from
// shipit.yml, so an issue's `review` half never becomes the flag. Every name must match
// MODEL_NAME, so it can't add text or arguments to the prompt (config.ts checks shipit.yml at
// start; resolveModels refuses an issue's). They become
// arguments inside the prompt, after `/buildkit #<n>`, never `claude` CLI flags.
import type { Models } from "./config.ts";

const MODEL_NAME = /^[A-Za-z0-9._-]{1,64}$/;

export const INVALID_ISSUE_BUILD_MODEL = "invalid build model in Models line";

/** The build models the New request form offers: the names buildkit accepts. The form and POST /api/requests both read this one list. */
export const BUILD_MODELS = ["haiku", "sonnet", "opus", "fable"] as const;

export function isBuildModel(name: unknown): name is (typeof BUILD_MODELS)[number] {
  return typeof name === "string" && (BUILD_MODELS as readonly string[]).includes(name);
}

export function isModelName(name: string): boolean {
  return MODEL_NAME.test(name);
}

/** The build half of `Models: build <b> · review <r>` at the start of a line, as written. The first such line wins. */
export function buildModelFromIssue(body: string): string | undefined {
  const line = /^[ \t]*Models:(.*)$/m.exec(body);
  if (!line) return undefined;
  // `build` as its own word: after the colon, a space or the `·`, never inside `pre-build`.
  return /(?:^|[\s·])build[ \t]+([^\s·]+)/.exec(line[1]!)?.[1];
}

/** The run's models, or why the issue can't run: its build value isn't a model name. */
export function resolveModels(body: string, repo: Models | undefined, top: Models): { models: Models } | { invalid: string } {
  const fromIssue = buildModelFromIssue(body);
  if (fromIssue !== undefined && !isModelName(fromIssue)) return { invalid: INVALID_ISSUE_BUILD_MODEL };
  const levels: Record<keyof Models, (string | null | undefined)[]> = {
    build: [fromIssue, repo?.build, top.build],
    review: [repo?.review, top.review],
  };
  const models: Models = {};
  for (const role of ["build", "review"] as const) {
    // A blank YAML value (`build:` → null, or "") sets nothing, so the next level applies.
    const name = levels[role].find((n) => n != null && n !== "");
    if (name != null) models[role] = name;
  }
  return { models };
}

/** buildkit's arguments for the prompt, each with a leading space; "" when none is set. */
export function modelArgs(models: Models): string {
  let args = "";
  if (models.build !== undefined) args += ` --build-model ${models.build}`;
  if (models.review !== undefined) args += ` --review-model ${models.review}`;
  return args;
}
