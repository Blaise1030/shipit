// Only collaborators steer the factory (F9). Anyone with triage access can label an issue, and an
// issue template can add labels on its own; either would start runs on the owner's machine. So
// before the factory acts on a label it doesn't add itself, it checks who put the label there.
import type { GitHub, Permission } from "./github.ts";

const STEERS: readonly Permission[] = ["write", "maintain", "admin"];

/** How long a user's permission on a repo is trusted before it is read again. */
const PERMISSION_TTL_MS = 10 * 60 * 1000;

/** Per GitHub client: `<repo> <user>` → the permission read and when. */
const permissions = new WeakMap<GitHub, Map<string, { permission: Permission; at: number }>>();

async function cachedPermission(gh: GitHub, repo: string, user: string): Promise<Permission> {
  let cache = permissions.get(gh);
  if (cache === undefined) permissions.set(gh, (cache = new Map()));
  const key = `${repo} ${user}`;
  const hit = cache.get(key);
  if (hit !== undefined && Date.now() - hit.at < PERMISSION_TTL_MS) return hit.permission;
  const permission = await gh.permission(repo, user);
  cache.set(key, { permission, at: Date.now() });
  return permission;
}

/**
 * Whether `label` on `issue` was put there by someone with write access or more. Call it only when
 * about to act on the label: it reads the issue's events each time.
 */
export async function trusted(gh: GitHub, repo: string, issue: number, label: string): Promise<boolean> {
  const actor = await gh.labelActor(repo, issue, label);
  if (actor === null) return false;
  return STEERS.includes(await cachedPermission(gh, repo, actor));
}

export const UNTRUSTED_MARKER = "<!-- shipit-factory:untrusted-label -->";

/** Says once per issue, in a marked comment, that `label` was ignored. True if it commented now. */
export async function noteUntrusted(gh: GitHub, repo: string, issue: number, label: string): Promise<boolean> {
  if (await gh.hasCommentWithMarker(repo, issue, UNTRUSTED_MARKER)) return false;
  await gh.comment(
    repo,
    issue,
    `${UNTRUSTED_MARKER}\nThe factory ignored \`${label}\` here: whoever added it last doesn't have write access to this repo. A collaborator with write access must add it for the factory to act on it.`,
  );
  return true;
}
