import { afterEach, describe, expect, it, vi } from "vitest";
import type { GitHub } from "./github.ts";
import { trusted } from "./trust.ts";

type Permission = Awaited<ReturnType<GitHub["permission"]>>;

/** A GitHub whose `ready` on #7 was last added by `actor`, holding `permissions`; counts each read. The factory runs as `factory-bot`. */
function fakeGitHub(actor: string | null, permissions: Record<string, Permission>) {
  const reads = { actor: [] as string[], permission: [] as string[], viewer: 0 };
  const github = {
    async labelActor(repo: string, issue: number, label: string) {
      reads.actor.push(`${repo}#${issue} ${label}`);
      return actor;
    },
    async permission(repo: string, user: string) {
      reads.permission.push(`${repo} ${user}`);
      return permissions[user] ?? "none";
    },
    async viewer() {
      reads.viewer++;
      return "factory-bot";
    },
  } as Partial<GitHub> as GitHub;
  return { github, reads };
}

describe("trusted", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("F9.1: refuses a label whose latest actor has less than write: read, triage, none, or no actor found", async () => {
    for (const level of ["read", "triage", "none"] as const) {
      const { github, reads } = fakeGitHub("mallory", { mallory: level });
      expect(await trusted(github, "acme/widget", 7, "factory:ready"), level).toBe(false);
      expect(reads.actor).toEqual(["acme/widget#7 factory:ready"]);
      expect(reads.permission).toEqual(["acme/widget mallory"]);
    }
    // No event names an actor (a deleted account, a label added before the events kept): not trusted.
    const { github, reads } = fakeGitHub(null, {});
    expect(await trusted(github, "acme/widget", 7, "factory:ready")).toBe(false);
    expect(reads.permission).toEqual([]);
  });

  it("F9.3: accepts a label whose latest actor has write, maintain or admin", async () => {
    for (const level of ["write", "maintain", "admin"] as const) {
      const { github, reads } = fakeGitHub("dev", { dev: level });
      expect(await trusted(github, "acme/widget", 7, "factory:ready"), level).toBe(true);
      expect(reads.permission).toEqual(["acme/widget dev"]);
    }
  });

  it("F9.3: accepts a label the factory's own gh user added last, whatever that user's permission; asks who it is once", async () => {
    const { github, reads } = fakeGitHub("factory-bot", { "factory-bot": "triage" });
    expect(await trusted(github, "acme/widget", 7, "factory:building")).toBe(true);
    expect(await trusted(github, "acme/other", 8, "factory:building")).toBe(true);
    expect(reads.permission).toEqual([]);
    expect(reads.viewer).toBe(1);
  });

  it("F9.1: trusts nothing when GitHub can't say who added the label or what they may do", async () => {
    const down = (what: "labelActor" | "permission" | "viewer") => {
      const { github } = fakeGitHub("dev", { dev: "admin" });
      github[what] = async () => { throw new Error("gh: HTTP 502"); };
      return github;
    };
    await expect(trusted(down("labelActor"), "acme/widget", 7, "factory:ready")).rejects.toThrow("HTTP 502");
    await expect(trusted(down("permission"), "acme/widget", 7, "factory:ready")).rejects.toThrow("HTTP 502");
    await expect(trusted(down("viewer"), "acme/widget", 7, "factory:ready")).rejects.toThrow("HTTP 502");
  });

  it("reads a user's permission on a repo once per 10 minutes, and the label's actor every time", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-10T09:00:00Z"));
    const permissions: Record<string, Permission> = { dev: "write" };
    const { github, reads } = fakeGitHub("dev", permissions);
    expect(await trusted(github, "acme/widget", 7, "factory:ready")).toBe(true);
    // Write taken away: the cached answer holds for the rest of the 10 minutes.
    permissions.dev = "read";
    vi.setSystemTime(new Date("2026-12-10T09:09:59Z"));
    expect(await trusted(github, "acme/widget", 7, "factory:ready")).toBe(true);
    // The same user on another repo is its own permission.
    await trusted(github, "acme/other", 7, "factory:ready");
    expect(reads.permission).toEqual(["acme/widget dev", "acme/other dev"]);
    // Ten minutes on, the lost permission counts.
    vi.setSystemTime(new Date("2026-12-10T09:10:00Z"));
    expect(await trusted(github, "acme/widget", 7, "factory:ready")).toBe(false);
    expect(reads.permission).toEqual(["acme/widget dev", "acme/other dev", "acme/widget dev"]);
    expect(reads.actor).toHaveLength(4);
  });
});
