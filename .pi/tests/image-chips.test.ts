import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createImageChips } from "../agent/extensions/image-chips/attachments.ts";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8VkAAAAASUVORK5CYII=", "base64");
const defaultLimits = { maxTotalMiB: 20, maxAttachments: 10 };

test("pasted files become numbered chips, resolved in prompt order without local paths", async () => {
  const tmp = await mkdtemp(join(tmpdir(), "pi-image-chips-"));
  try {
    const a = join(tmp, "Rex Screenshot.png");
    const b = join(tmp, "Other.png");
    await Promise.all([writeFile(a, png), writeFile(b, png)]);
    const chips = createImageChips(defaultLimits);
    assert.equal(chips.paste(` ${a.replaceAll(" ", "\\ ")}\n'${b}' `), " [Image 1] [Image 2] ");
    assert.deepEqual(await chips.attachments("Compare [Image 2] to [Image 1], especially [Image 2]."), [
      { type: "image", data: png.toString("base64"), mimeType: "image/png" },
      { type: "image", data: png.toString("base64"), mimeType: "image/png" },
    ]);
    assert.equal((await chips.attachments("Keep [Image 2]")).length, 1);
    assert.deepEqual(await chips.attachments("Literal [Image 99]"), []);
    await unlink(a);
    await assert.rejects(chips.attachments("[Image 1]"), /Image 1.*ENOENT/);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});

test("ordinary paste is unchanged and deletion only targets known chips", async () => {
  const tmp = await mkdtemp(join(tmpdir(), "pi-image-chips-"));
  try {
    const pngPath = join(tmp, "A.png");
    const directory = join(tmp, "B.png");
    await Promise.all([writeFile(pngPath, png), mkdir(directory)]);
    const chips = createImageChips(defaultLimits);
    for (const text of ["plain text", `Read ${pngPath}`, `https://example.org/image.png`, `${pngPath}\ntext`, directory]) {
      assert.equal(chips.paste(text), text);
    }
    assert.equal(chips.paste(pngPath), "[Image 1]");
    const line = "one [Image 1] two";
    for (const [column, backward, expected] of [
      [4, true, false],
      [4, false, true],
      [13, true, true],
      [13, false, false],
    ] as const) {
      assert.equal(!!chips.deletion(line, column, backward), expected);
    }
    assert.equal(chips.deletion("[Image 99]", 9, true), undefined);
    const cursor = "\x1b_pi:c\x07\x1b_pi:fc\x07";
    const endCursor = "\x1b_pi:/fc\x07";
    const decorated = `[Image ${cursor}1${endCursor}]`;
    const tint = (label: string) => `<orange>${label}</orange>`;
    assert.equal(
      chips.decorate(`${decorated} [Image 99] [Image 1]`, tint),
      `<orange>${decorated}</orange> [Image 99] <orange>[Image 1]</orange>`,
    );
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});

test("configured attachment limits bound count and report the configured size", async () => {
  const tmp = await mkdtemp(join(tmpdir(), "pi-image-chips-"));
  try {
    const first = join(tmp, "first.png");
    const second = join(tmp, "second.png");
    const large = join(tmp, "large.png");
    await Promise.all([writeFile(first, png), writeFile(second, png), writeFile(large, Buffer.alloc(1024 * 1024 + 1))]);

    const countLimited = createImageChips({ maxTotalMiB: 20, maxAttachments: 1 });
    countLimited.paste(first);
    countLimited.paste(second);
    await assert.rejects(countLimited.attachments("[Image 1] [Image 2]"), /At most 1 image attachment per prompt/);

    const sizeLimited = createImageChips({ maxTotalMiB: 1, maxAttachments: 10 });
    await assert.rejects(sizeLimited.attachments(sizeLimited.paste(large)), /image attachments exceed 1 MiB in total/);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});

test("unsupported bytes do not get submitted as an image", async () => {
  const tmp = await mkdtemp(join(tmpdir(), "pi-image-chips-"));
  try {
    const path = join(tmp, "not.png");
    await writeFile(path, "Not actually an image");
    const chips = createImageChips(defaultLimits);
    await assert.rejects(chips.attachments(chips.paste(path)), /not a supported/);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});
