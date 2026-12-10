// Only collaborators steer the factory (F9). Anyone with triage access can label an issue, and an
// issue template can add labels on its own; either would start runs on the owner's machine. So
// before the factory acts on a label, it checks who put the label there.
import type { GitHub, Permission } from "./github.ts";
import type { Factory } from "./poll.ts";

const STEERS: readonly Permission[] = ["write", "maintain", "admin"];

/** How long a user's permission on a repo is trusted before it is read again. */
const PERMISSION_TTL_MS = 10 * 60 * 1000;

/** Per GitHub client: `<repo> <user>` → the permission read and when. */
const permissions = new WeakMap<GitHub, Map<string, { permission: Permission; at: number }>>();

/** Per GitHub client: the login it runs as, read once. */
const viewers = new WeakMap<GitHub, string>();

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

async function cachedViewer(gh: GitHub): Promise<string> {
  let login = viewers.get(gh);
  if (login === undefined) viewers.set(gh, (login = await gh.viewer()));
  return login;
}

/**
 * Whether `label` on `issue` was put there by someone with write access or more, or by the
 * factory's own gh user. Call it only when about to act on the label: it reads the issue's events each time.
 */
export async function trusted(gh: GitHub, repo: string, issue: number, label: string): Promise<boolean> {
  const actor = await gh.labelActor(repo, issue, label);
  return actor !== null && trustedActor(gh, repo, actor);
}

/** Whether `actor` is the factory's own gh user or has write access or more on `repo`. */
export async function trustedActor(gh: GitHub, repo: string, actor: string): Promise<boolean> {
  // GitHub logins ignore case.
  if (actor.toLowerCase() === (await cachedViewer(gh)).toLowerCase()) return true;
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

/** How long the factory's own label may stand in for an actor the events feed doesn't show yet. */
const OWN_LABEL_TTL_MS = 2 * 60 * 1000;

/** Per GitHub client (one per factory; a poll's Factory copies share it): `<repo>#<issue> <label>` → when the factory added it. */
const ownLabels = new WeakMap<GitHub, Map<string, number>>();

/**
 * Records that the factory added the stage label `label` to `issue` itself (moving a request to spec,
 * say). GitHub's events feed can lag behind the relabel, so a claim soon after would read no actor and
 * call the label untrusted. For OWN_LABEL_TTL_MS, while the feed shows no actor, mayActOn trusts it;
 * once the feed shows one, or the time is up, the feed decides.
 */
export function noteOwnLabel(f: Factory, repo: string, issue: number, label: string): void {
  let own = ownLabels.get(f.github);
  if (own === undefined) ownLabels.set(f.github, (own = new Map()));
  for (const [key, at] of own) if (Date.now() - at >= OWN_LABEL_TTL_MS) own.delete(key);
  own.set(`${repo}#${issue} ${label}`, Date.now());
}

/** Whether the factory added `key`'s label within OWN_LABEL_TTL_MS; uses the entry up either way. */
function takeOwnLabel(gh: GitHub, key: string): boolean {
  const at = ownLabels.get(gh)?.get(key);
  ownLabels.get(gh)?.delete(key);
  return at !== undefined && Date.now() - at < OWN_LABEL_TTL_MS;
}

/**
 * Whether the factory may act on `label` on `issue`: "yes", "no" (it got its comment once), or
 * "unknown" when GitHub can't answer, with a warning, so one issue can't stop the others.
 */
export async function mayActOn(f: Factory, repo: string, issue: number, label: string): Promise<"yes" | "no" | "unknown"> {
  const key = `${repo}#${issue} ${label}`;
  try {
    const actor = await f.github.labelActor(repo, issue, label);
    const own = takeOwnLabel(f.github, key);
    if (actor === null ? own : await trustedActor(f.github, repo, actor)) return "yes";
    if (await noteUntrusted(f.github, repo, issue, label)) f.log(`${repo}#${issue} ignored: ${label} added without write access`);
    return "no";
  } catch (err) {
    f.warn(`${repo}#${issue} skipped: checking ${label} failed, retrying next poll: ${(err as Error).message}`);
    return "unknown";
  }
}
