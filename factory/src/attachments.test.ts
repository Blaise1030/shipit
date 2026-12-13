import { describe, expect, it } from "vitest";
import { checkImages, imagesSection, imageType, isAttachmentLink, MAX_IMAGE_BYTES, parseImages, safeAlt } from "./attachments.ts";
import { requestBody } from "./intake.ts";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]);
const GIF87 = Buffer.from("GIF87a\x01\x00", "latin1");
const GIF89 = Buffer.from("GIF89a\x01\x00", "latin1");
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.from([0x24, 0, 0, 0]), Buffer.from("WEBPVP8 ")]);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
const b64 = (b: Buffer) => b.toString("base64");
const LINK = "https://github.com/user-attachments/assets/0f8e5c1a-2b3d-4e5f-8a9b-0c1d2e3f4a5b";

describe("imageType (F2.2): the type from the file's first bytes", () => {
  it("knows PNG, JPEG, GIF (87a and 89a) and WebP by their signatures", () => {
    expect(imageType(PNG)).toBe("png");
    expect(imageType(JPEG)).toBe("jpeg");
    expect(imageType(GIF87)).toBe("gif");
    expect(imageType(GIF89)).toBe("gif");
    expect(imageType(WEBP)).toBe("webp");
  });

  it("refuses SVG, text, a RIFF that isn't WebP, a truncated signature and nothing", () => {
    expect(imageType(SVG)).toBeNull();
    expect(imageType(Buffer.from("just some text"))).toBeNull();
    expect(imageType(Buffer.concat([Buffer.from("RIFF"), Buffer.from([0, 0, 0, 0]), Buffer.from("WAVE")]))).toBeNull();
    expect(imageType(PNG.subarray(0, 7))).toBeNull();
    expect(imageType(Buffer.alloc(0))).toBeNull();
  });
});

describe("checkImages (F2.2): what POST /api/requests takes", () => {
  it("takes up to 5 images, typed by their bytes whatever the name says, numbered by type in the order given", () => {
    const out = checkImages([
      { name: "shot.gif", data: b64(PNG) },
      { name: "b.png", data: b64(JPEG) },
      { name: "c", data: b64(GIF89) },
      { name: "d.webp", data: b64(WEBP) },
      { name: "e.png", data: b64(PNG) },
    ]);
    expect(out).toEqual({
      ok: true,
      images: [
        { alt: "shot.gif", ext: "png", bytes: PNG },
        { alt: "b.png", ext: "jpg", bytes: JPEG },
        { alt: "c", ext: "gif", bytes: GIF89 },
        { alt: "d.webp", ext: "webp", bytes: WEBP },
        { alt: "e.png", ext: "png", bytes: PNG },
      ],
    });
  });

  it("refuses an SVG and a text file named .png, naming the image and the rule", () => {
    expect(checkImages([{ name: "logo.svg", data: b64(SVG) }])).toEqual({ ok: false, error: "logo.svg: not a PNG, JPEG, GIF or WebP image" });
    expect(checkImages([{ name: "ok.png", data: b64(PNG) }, { name: "notes.png", data: b64(Buffer.from("hello")) }]))
      .toEqual({ ok: false, error: "notes.png: not a PNG, JPEG, GIF or WebP image" });
  });

  it("refuses an image over 5 MB and takes one of exactly 5 MB", () => {
    expect(MAX_IMAGE_BYTES).toBe(5 * 1024 * 1024);
    const at = Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024 - PNG.length)]);
    expect(checkImages([{ name: "big.png", data: b64(at) }]).ok).toBe(true);
    expect(checkImages([{ name: "big.png", data: b64(Buffer.concat([at, Buffer.from([0])])) }])).toEqual({ ok: false, error: "big.png: over 5 MB" });
  });

  it("refuses a sixth image", () => {
    const six = Array.from({ length: 6 }, (_, n) => ({ name: `${n}.png`, data: b64(PNG) }));
    expect(checkImages(six)).toEqual({ ok: false, error: "images: at most 5 images" });
  });

  it("refuses a body that isn't a list of { name, data } with base64 data", () => {
    expect(checkImages("x")).toEqual({ ok: false, error: "images: must be a list of { name, data }" });
    expect(checkImages([{ name: "a.png" }])).toEqual({ ok: false, error: "images: must be a list of { name, data }" });
    expect(checkImages([{ name: 3, data: b64(PNG) }])).toEqual({ ok: false, error: "images: must be a list of { name, data }" });
    expect(checkImages([{ name: "a.png", data: "not base64!" }])).toEqual({ ok: false, error: "a.png: data must be base64" });
  });

  it("no images, or an empty list, is no images (F1.3)", () => {
    expect(checkImages(undefined)).toEqual({ ok: true, images: [] });
    expect(checkImages([])).toEqual({ ok: true, images: [] });
  });

  it("a valid image's file name becomes safe alt text, so it can't end the alt text or start a link", () => {
    const out = checkImages([{ name: "a](https://example.com)`\n.png", data: b64(PNG) }]);
    expect(out).toEqual({ ok: true, images: [{ alt: "a__https___example.com___.png", ext: "png", bytes: PNG }] });
  });

  it("the owner's file name becomes safe alt text, in the error too", () => {
    const out = checkImages([{ name: "a](https://example.com).png", data: b64(PNG) }, { name: "x`\n.svg", data: b64(SVG) }]);
    expect(out).toEqual({ ok: false, error: "x__.svg: not a PNG, JPEG, GIF or WebP image" });
  });
});

describe("safeAlt (F2.2)", () => {
  it("keeps letters, digits, space, '.', '_' and '-', and replaces every other character with _", () => {
    expect(safeAlt("login bug_2-final.png")).toBe("login bug_2-final.png");
    expect(safeAlt("a[b]c).png")).toBe("a_b_c_.png");
    expect(safeAlt("tick`.png")).toBe("tick_.png");
    expect(safeAlt("two\nlines.png")).toBe("two_lines.png");
    expect(safeAlt("](https://example.com)")).toBe("__https___example.com_");
    expect(safeAlt("../../etc/passwd")).toBe(".._.._etc_passwd");
  });

  it("keeps an accented letter that macOS stores as a letter and a combining mark", () => {
    expect(safeAlt("re\u0301sume\u0301.png")).toBe("r\u00e9sum\u00e9.png");
  });
});

describe("isAttachmentLink", () => {
  it("is only https://github.com/user-attachments/assets/<36 hex or dash>, nothing before or after", () => {
    expect(isAttachmentLink(LINK)).toBe(true);
    expect(isAttachmentLink("./1.png")).toBe(false);
    expect(isAttachmentLink(`${LINK}?x=1`)).toBe(false);
    expect(isAttachmentLink(`${LINK}#a`)).toBe(false);
    expect(isAttachmentLink("https://example.com/user-attachments/assets/0f8e5c1a-2b3d-4e5f-8a9b-0c1d2e3f4a5b")).toBe(false);
    expect(isAttachmentLink(undefined)).toBe(false);
  });
});

describe("the ## Images section: one writer, one parser", () => {
  it("writes a ## Images heading and one ![alt](link) line per image, in order", () => {
    expect(imagesSection([{ alt: "a.png", link: "./1.png" }, { alt: "b.jpg", link: "./2.jpg" }])).toBe("## Images\n\n![a.png](./1.png)\n![b.jpg](./2.jpg)\n");
  });

  it("round trip: the writer's section, after a request text that has its own ## Images line, parses back to its own lines", () => {
    const text = "Look:\n\n## Images\n\n![trap](https://example.com/x.png)\n\n## Notes\nmore";
    const lines = [{ alt: safeAlt("a](https://example.com).png"), link: LINK }, { alt: "b.gif", link: "./2.gif" }];
    expect(parseImages(requestBody(text, "opus", lines))).toEqual(lines);
  });

  it("reads only the last ## Images section, up to the next heading, skipping lines that aren't images", () => {
    const body = `## Images\n\n![old](./1.png)\n\n## Images\n\n![a](${LINK})\nsome text\n![b](./2.png)\n\n## After\n![c](./3.png)\n`;
    expect(parseImages(body)).toEqual([{ alt: "a", link: LINK }, { alt: "b", link: "./2.png" }]);
    expect(parseImages("## Request\n\nno images")).toEqual([]);
  });
});
