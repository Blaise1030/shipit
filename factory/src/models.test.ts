import { describe, expect, it } from "vitest";
import type { Models } from "./config.ts";
import { buildModelFromIssue, isModelName, modelArgs, resolveModels } from "./models.ts";

describe("buildModelFromIssue", () => {
  it("reads the build half of a Models: line, and ignores the review half", () => {
    expect(buildModelFromIssue("Intro\n\nModels: build haiku · review opus\n")).toBe("haiku");
    expect(buildModelFromIssue("Models: review opus · build haiku")).toBe("haiku");
    expect(buildModelFromIssue("Models: review opus")).toBeUndefined();
  });

  it("reads a Models: line in a body with CRLF line endings, without the carriage return", () => {
    expect(buildModelFromIssue("Intro\r\nModels: build haiku · review opus\r\nMore")).toBe("haiku");
    expect(buildModelFromIssue("Models: build haiku\r\n")).toBe("haiku");
  });

  it("returns the name as written, so the caller can refuse one that isn't a model name", () => {
    expect(buildModelFromIssue("Models: build claude-sonnet-4-5[1m]")).toBe("claude-sonnet-4-5[1m]");
  });

  it("finds nothing in a body without a Models: line, or with an empty one", () => {
    expect(buildModelFromIssue("Just a description.\nmodels mentioned in passing: build haiku")).toBeUndefined();
    expect(buildModelFromIssue("Models:")).toBeUndefined();
    expect(buildModelFromIssue("")).toBeUndefined();
  });

  it("only reads a Models: line that starts a line, so prose doesn't set a model", () => {
    expect(buildModelFromIssue("We discussed Models: build haiku earlier.")).toBeUndefined();
  });

  it("reads `build` only as its own word, not the end of a hyphenated review name", () => {
    expect(buildModelFromIssue("Models: review pre-build sonnet")).toBeUndefined();
    expect(buildModelFromIssue("Models: review opus-build x · build haiku")).toBe("haiku");
  });
});

describe("isModelName", () => {
  it("accepts 1 to 64 letters, digits, dots, underscores and dashes", () => {
    for (const name of ["haiku", "claude-opus-4-1", "claude_3.5-sonnet", "a", "x".repeat(64)]) expect(isModelName(name)).toBe(true);
  });

  it("refuses anything else: empty, too long, spaces, brackets, shell or prompt characters", () => {
    for (const name of ["", "x".repeat(65), "opus --x", "claude-sonnet-4-5[1m]", "haiku;rm", "$(id)", "a\nb", "a/b", "ópus"]) {
      expect(isModelName(name)).toBe(false);
    }
  });
});

describe("resolveModels", () => {
  it("F1.4a: takes build from the issue, but review never from the issue", () => {
    expect(resolveModels("Models: build haiku · review haiku", undefined, { review: "opus" })).toEqual({ models: { build: "haiku", review: "opus" } });
    expect(resolveModels("Models: build haiku · review haiku", { review: "sonnet" }, {})).toEqual({ models: { build: "haiku", review: "sonnet" } });
    expect(resolveModels("Models: review haiku", undefined, {})).toEqual({ models: {} });
  });

  it("F1.4a: ignores the issue's review half even when it isn't a model name, so it can't block the issue", () => {
    expect(resolveModels("Models: build haiku · review $(id)", undefined, { review: "opus" })).toEqual({ models: { build: "haiku", review: "opus" } });
    expect(resolveModels("Models: review opus;rm", { build: "sonnet" }, {})).toEqual({ models: { build: "sonnet" } });
  });

  it("F1.4b: with only a review half on the issue, build comes from shipit.yml exactly as if the line were absent", () => {
    const top = { build: "opus", review: "opus" };
    const repo = { build: "sonnet" };
    expect(resolveModels("Models: review haiku", repo, top)).toEqual(resolveModels("", repo, top));
    expect(resolveModels("Models: review haiku", repo, top)).toEqual({ models: { build: "sonnet", review: "opus" } });
    expect(resolveModels("Models: review haiku", undefined, top)).toEqual({ models: { build: "opus", review: "opus" } });
  });

  it("F1.4c: refuses an issue whose build value isn't a model name, with the reason", () => {
    for (const body of ["Models: build haiku;rm", "Models: build opus$(id) · review haiku", `Models: build ${"x".repeat(65)}`]) {
      expect(resolveModels(body, undefined, { build: "opus", review: "opus" })).toEqual({ invalid: "invalid build model in Models line" });
    }
  });

  it("takes each shipit.yml model from the repo, then the top level", () => {
    const top = { build: "opus", review: "opus" };
    expect(resolveModels("", { build: "sonnet" }, top)).toEqual({ models: { build: "sonnet", review: "opus" } });
    expect(resolveModels("", { review: "sonnet" }, top)).toEqual({ models: { build: "opus", review: "sonnet" } });
    expect(resolveModels("", undefined, top)).toEqual({ models: { build: "opus", review: "opus" } });
  });

  it("treats a blank model in shipit.yml (null or empty) as unset, so the next level or no flag applies", () => {
    const blank = { build: null, review: "" } as unknown as Models;
    expect(resolveModels("", blank, {})).toEqual({ models: {} });
    expect(resolveModels("", blank, { build: "opus", review: "opus" })).toEqual({ models: { build: "opus", review: "opus" } });
    expect(resolveModels("", undefined, blank)).toEqual({ models: {} });
  });

  it("leaves a model set nowhere unset", () => {
    expect(resolveModels("", undefined, {})).toEqual({ models: {} });
    expect(resolveModels("", { review: "opus" }, {})).toEqual({ models: { review: "opus" } });
  });
});

describe("modelArgs", () => {
  it("renders buildkit's --build-model and --review-model arguments, build first", () => {
    expect(modelArgs({ review: "opus", build: "haiku" })).toBe(" --build-model haiku --review-model opus");
    expect(modelArgs({ build: "sonnet" })).toBe(" --build-model sonnet");
    expect(modelArgs({ review: "opus" })).toBe(" --review-model opus");
  });

  it("renders nothing when no model is set", () => {
    expect(modelArgs({})).toBe("");
  });
});
