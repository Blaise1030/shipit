// POST /api/requests (part 3 F4, terminal spec F1): the New request form's write. It checks the
// body, then calls submitRequest (intake.ts), which creates the issue or says why not.
// server.ts has already checked the Host, Origin and token.
import { submitRequest } from "./intake.ts";
import { BUILD_MODELS, isBuildModel } from "./models.ts";
import type { Factory } from "./poll.ts";

export type RequestReply =
  | { status: 201; body: { number: number; url: string } }
  | { status: 400 | 422 | 502; body: { error: string } };

const bad = (error: string): RequestReply => ({ status: 400, body: { error } });

/**
 * Creates the request issue and answers 201 with its number and link; 400 naming the field for a bad
 * body, a model outside the list or an empty title or text, with no issue created (F1.3, P3-F4.3); 422
 * with submitRequest's reason for a repo it refuses (P3-F4.4); 502 with the first line of a gh failure.
 */
export async function createRequest(f: Factory, body: unknown): Promise<RequestReply> {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return bad("body must be a JSON object");
  const { repo, title, text, buildModel } = body as Record<string, unknown>;
  if (typeof repo !== "string" || repo === "") return bad("repo: choose a repo");
  if (typeof title !== "string" || title.trim() === "") return bad("title: give the request a title");
  if (typeof text !== "string" || text.trim() === "") return bad("text: say what you want built");
  if (buildModel !== undefined && !isBuildModel(buildModel)) return bad(`buildModel: must be one of ${BUILD_MODELS.join(", ")}, or left out for the repo's default`);
  try {
    const out = await submitRequest(
      f.config,
      { repo, title, text, ...(buildModel === undefined ? {} : { buildModel }) },
      { github: f.github, fetchDefaultTip: f.fetchDefaultTip, readAtCommit: f.readAtCommit },
    );
    if (!out.ok) return { status: 422, body: { error: out.reason } };
    return { status: 201, body: { number: out.number, url: out.url } };
  } catch (err) {
    const why = (err as Error).message.split("\n")[0]!;
    f.warn(`UI request failed: ${why}`);
    return { status: 502, body: { error: why } };
  }
}
