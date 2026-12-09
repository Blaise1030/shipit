import { describe, expect, it } from "vitest";
import type { Models } from "./config.ts";
import { modelArgs, modelsFromIssue, resolveModels } from "./models.ts";

describe("modelsFromIssue", () => {
  it("reads both halves of a Models: line", () => {
    expect(modelsFromIssue("Intro\n\nModels: build haiku · review opus\n")).toEqual({ build: "haiku", review: "opus" });
  });

  it("reads a Models: line in a body with CRLF line endings, without the carriage return", () => {
    expect(modelsFromIssue("Intro\r\nModels: build haiku · review opus\r\nMore")).toEqual({ build: "haiku", review: "opus" });
    expect(modelsFromIssue("Models: review opus\r\n")).toEqual({ review: "opus" });
  });

  it("reads either half alone", () => {
    expect(modelsFromIssue("Models: build haiku")).toEqual({ build: "haiku" });
    expect(modelsFromIssue("Models: review opus")).toEqual({ review: "opus" });
  });

  it("passes names through as written, unvalidated", () => {
    expect(modelsFromIssue("Models: build claude-sonnet-4-5[1m] · review some-unknown-model")).toEqual({
      build: "claude-sonnet-4-5[1m]",
      review: "some-unknown-model",
    });
  });

  it("finds nothing in a body without a Models: line, or with an empty one", () => {
    expect(modelsFromIssue("Just a description.\nmodels mentioned in passing: build haiku")).toEqual({});
    expect(modelsFromIssue("Models:")).toEqual({});
    expect(modelsFromIssue("")).toEqual({});
  });

  it("only reads a Models: line that starts a line, so prose doesn't set a model", () => {
    expect(modelsFromIssue("We discussed Models: build haiku earlier.")).toEqual({});
  });
});

describe("resolveModels", () => {
  it("takes each model from the issue, then the repo, then the top level", () => {
    const top = { build: "opus", review: "opus" };
    const repo = { build: "sonnet" };
    expect(resolveModels("Models: build haiku", repo, top)).toEqual({ build: "haiku", review: "opus" });
    expect(resolveModels("", repo, top)).toEqual({ build: "sonnet", review: "opus" });
    expect(resolveModels("", undefined, top)).toEqual({ build: "opus", review: "opus" });
    expect(resolveModels("Models: review haiku", undefined, top)).toEqual({ build: "opus", review: "haiku" });
  });

  it("resolves review in the same order: issue, then repo, then top level", () => {
    const top = { review: "opus" };
    const repo = { review: "sonnet" };
    expect(resolveModels("Models: review haiku", repo, top)).toEqual({ review: "haiku" });
    expect(resolveModels("", repo, top)).toEqual({ review: "sonnet" });
  });

  it("treats a blank model in shipit.yml (null or empty) as unset, so the next level or no flag applies", () => {
    const blank = { build: null, review: "" } as unknown as Models;
    expect(resolveModels("", blank, {})).toEqual({});
    expect(resolveModels("", blank, { build: "opus", review: "opus" })).toEqual({ build: "opus", review: "opus" });
    expect(resolveModels("", undefined, blank)).toEqual({});
  });

  it("leaves a model set nowhere unset", () => {
    expect(resolveModels("", undefined, {})).toEqual({});
    expect(resolveModels("", { review: "opus" }, {})).toEqual({ review: "opus" });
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
