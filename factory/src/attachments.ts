// Images on a request (docs/specs/2026-12-13-factory-request-images.md): the server's checks on an image's bytes, its
// alt text, and the one writer and the one parser of an issue body's `## Images` section.
import { Buffer } from "node:buffer";

/** At most this many images on a request (F2.1), each at most this many bytes. */
export const MAX_IMAGES = 5;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

export type ImageType = "png" | "jpeg" | "gif" | "webp";

/** An image that passed the checks: `alt` is the owner's file name made safe, `ext` its file extension from its bytes. */
export interface CheckedImage { alt: string; ext: string; bytes: Buffer }

/** One `![alt](link)` line of a `## Images` section. */
export interface ImageLine { alt: string; link: string }

const EXT: Record<ImageType, string> = { png: "png", jpeg: "jpg", gif: "gif", webp: "webp" };

const startsWith = (bytes: Uint8Array, at: number, sig: readonly number[]): boolean =>
  bytes.length >= at + sig.length && sig.every((b, i) => bytes[at + i] === b);
const ascii = (s: string): number[] => [...s].map((c) => c.charCodeAt(0));

/**
 * The image's type from its first bytes, never its name or a declared type (F2.2); null for anything else.
 * SVG is text, so it never matches: it can carry script.
 */
export function imageType(bytes: Uint8Array): ImageType | null {
  if (startsWith(bytes, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png";
  if (startsWith(bytes, 0, [0xff, 0xd8, 0xff])) return "jpeg";
  if (startsWith(bytes, 0, ascii("GIF87a")) || startsWith(bytes, 0, ascii("GIF89a"))) return "gif";
  if (startsWith(bytes, 0, ascii("RIFF")) && startsWith(bytes, 8, ascii("WEBP"))) return "webp";
  return null;
}

/**
 * The owner's file name as alt text (F2.2): every character but letters, digits, space, `.`, `_` and `-` becomes `_`,
 * so it can't end the alt text, start a link or break the line. It is never a path or a `gh` argument.
 */
export function safeAlt(name: string): string {
  // NFC first: macOS may store "é" as "e" and a combining mark, which isn't a letter on its own.
  return name.normalize("NFC").replace(/[^\p{L}\p{Nd} ._-]/gu, "_");
}

const ATTACHMENT_LINK = /^https:\/\/github\.com\/user-attachments\/assets\/[0-9a-f-]{36}$/;

/** Whether `link` is what GitHub makes for a file uploaded to an issue, exactly: no query, no fragment. */
export function isAttachmentLink(link: string | undefined): boolean {
  return link !== undefined && ATTACHMENT_LINK.test(link);
}

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const SHAPE = "images: must be a list of { name, data }";

/**
 * The `images` of a POST /api/requests body, checked (F2.2): at most 5, each a PNG, JPEG, GIF or WebP by its bytes and at
 * most 5 MB. The first image that breaks a rule is named, with the rule. No images, or an empty list, is none (F1.3).
 */
export function checkImages(images: unknown): { ok: true; images: CheckedImage[] } | { ok: false; error: string } {
  if (images === undefined) return { ok: true, images: [] };
  if (!Array.isArray(images)) return { ok: false, error: SHAPE };
  if (images.length > MAX_IMAGES) return { ok: false, error: `images: at most ${MAX_IMAGES} images` };
  const checked: CheckedImage[] = [];
  for (const image of images as unknown[]) {
    const { name, data } = (typeof image === "object" && image !== null ? image : {}) as Record<string, unknown>;
    if (typeof name !== "string" || typeof data !== "string") return { ok: false, error: SHAPE };
    const alt = safeAlt(name);
    if (data.length % 4 !== 0 || !BASE64.test(data)) return { ok: false, error: `${alt}: data must be base64` };
    const bytes = Buffer.from(data, "base64");
    const type = imageType(bytes);
    if (type === null) return { ok: false, error: `${alt}: not a PNG, JPEG, GIF or WebP image` };
    if (bytes.length > MAX_IMAGE_BYTES) return { ok: false, error: `${alt}: over 5 MB` };
    checked.push({ alt, ext: EXT[type], bytes });
  }
  return { ok: true, images: checked };
}

/** The `## Images` section: the heading, then one `![alt](link)` line per image, in order. The one writer of it. */
export function imagesSection(lines: ImageLine[]): string {
  return `## Images\n\n${lines.map((l) => `![${l.alt}](${l.link})\n`).join("")}`;
}

const HEADING = /^## Images[ \t]*$/;
const LINE = /^!\[([^\]\n]*)\]\(([^()\s]*)\)[ \t]*$/;

/**
 * The image lines of `body`'s last `## Images` section, up to the next heading, in order; other lines are skipped. The one
 * parser of it. The last section, because the factory writes its own after the request text, which may have one too.
 */
export function parseImages(body: string): ImageLine[] {
  const lines = body.split("\n");
  let start = -1;
  lines.forEach((l, i) => { if (HEADING.test(l)) start = i; });
  if (start < 0) return [];
  const found: ImageLine[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,6}\s/.test(line)) break;
    const m = LINE.exec(line.replace(/\r$/, ""));
    if (m) found.push({ alt: m[1]!, link: m[2]! });
  }
  return found;
}
