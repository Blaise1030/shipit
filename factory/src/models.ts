// Which models a run uses (F1.4). Each of build and review comes from the first that sets it:
// the issue's `Models:` line, then the repo's `models` in shipit.yml, then the top-level `models`.
// Names pass through as written; buildkit validates them. They become arguments inside the
// prompt, after `/buildkit #<n>`, never `claude` CLI flags.
import type { Models } from "./config.ts";

/** `Models: build <b> · review <r>` at the start of a line, either half optional. The first such line wins. */
export function modelsFromIssue(body: string): Models {
  const line = /^[ \t]*Models:(.*)$/m.exec(body);
  const models: Models = {};
  if (!line) return models;
  for (const [, role, name] of line[1]!.matchAll(/\b(build|review)[ \t]+([^\s·]+)/g)) {
    models[role as keyof Models] ??= name!;
  }
  return models;
}

export function resolveModels(body: string, repo: Models | undefined, top: Models): Models {
  const issue = modelsFromIssue(body);
  const models: Models = {};
  const build = issue.build ?? repo?.build ?? top.build;
  const review = issue.review ?? repo?.review ?? top.review;
  if (build !== undefined) models.build = build;
  if (review !== undefined) models.review = review;
  return models;
}

/** buildkit's arguments for the prompt, each with a leading space; "" when none is set. */
export function modelArgs(models: Models): string {
  let args = "";
  if (models.build !== undefined) args += ` --build-model ${models.build}`;
  if (models.review !== undefined) args += ` --review-model ${models.review}`;
  return args;
}
