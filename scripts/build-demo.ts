import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { build } from "vite";
import { packageDemo, renderOgImage } from "./package-demo";
import {HERO_PHOTO_SIZES, HERO_ART_SIZES} from '../demo/model';

const root = fileURLToPath(new URL("../", import.meta.url));
// Link previews need absolute URLs; override for a staging host if needed.
const SITE_URL = (
  process.env.DEMO_SITE_URL || "https://life-sketch.demonsovo.me"
).replace(/\/+$/, "");
const output = resolve(root, "dist-demo");
const source = resolve(root, ".life-sketch/deploy/static-data");

/**
 * Regenerate the hand-writing font subset (demo/fonts/MaShanZheng-demo.woff2)
 * from every character the demo can show: the demo sources plus the text in
 * cases.json, so a new story title or page caption never falls back to a
 * system font. Needs fontTools' pyftsubset (with brotli for WOFF2) on PATH;
 * without it the committed subset is kept and a warning is printed.
 */
async function subsetHandFont(payload: unknown) {
  const target = resolve(root, "demo/fonts/MaShanZheng-demo.woff2");
  const font = resolve(root, "public/fonts/MaShanZheng-Regular.ttf");
  const characters = new Set<string>();
  const add = (text: string) => {
    for (const character of text)
      if ((character.codePointAt(0) ?? 0) >= 0x20) characters.add(character);
  };
  for (let code = 0x20; code < 0x7f; code++)
    characters.add(String.fromCharCode(code));
  add("·…—–“”‘’《》「」『』（）【】、。，！？：；～→←✦№");
  const sources = [
    ...(await readdir(resolve(root, "demo")))
      .filter((name) => /\.(?:tsx?|html|css)$/.test(name) && !name.includes(".test."))
      .map((name) => resolve(root, "demo", name)),
    resolve(root, "app/motion.tsx"),
  ];
  for (const path of sources) add(await readFile(path, "utf8"));
  // Every published string except inline image data, asset URLs and the long
  // prose fields the demo always sets in the body font (photo observations,
  // story body, scene visual notes) — those alone would add ~90 KB of glyphs.
  const proseOnly = new Set(["visible", "uncertain", "body", "visual"]);
  const walk = (value: unknown): void => {
    if (typeof value === "string") {
      if (!value.startsWith("data:") && !value.startsWith("./assets/"))
        add(value);
    } else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === "object")
      for (const [key, item] of Object.entries(value))
        if (!proseOnly.has(key)) walk(item);
  };
  walk(payload);
  const keep = (reason: string) =>
    console.warn(
      `警告：未能重新生成手写字体子集（${reason}），继续使用已提交的 demo/fonts/MaShanZheng-demo.woff2；新出现的文字可能显示为备用字体。`,
    );
  const probe = spawnSync("pyftsubset", ["--help"], { stdio: "ignore" });
  if (probe.error || probe.status !== 0)
    return keep("PATH 中没有可用的 pyftsubset");
  const work = await mkdtemp(resolve(tmpdir(), "life-sketch-font-"));
  try {
    const textFile = resolve(work, "characters.txt");
    const result = resolve(work, "subset.woff2");
    await writeFile(textFile, [...characters].sort().join(""), "utf8");
    const run = spawnSync(
      "pyftsubset",
      [
        font,
        `--text-file=${textFile}`,
        "--flavor=woff2",
        "--no-hinting",
        `--output-file=${result}`,
      ],
      { encoding: "utf8" },
    );
    if (run.error || run.status !== 0)
      return keep(
        (run.stderr || run.error?.message || "pyftsubset 失败")
          .trim()
          .split("\n")
          .at(-1) || "pyftsubset 失败",
      );
    const bytes = await readFile(result);
    if (bytes.length < 1024 || bytes.subarray(0, 4).toString("latin1") !== "wOF2")
      return keep("输出不是有效的 WOFF2");
    const before = await readFile(target).catch(() => undefined);
    if (before && before.equals(bytes)) {
      console.log(`手写字体子集未变化：${characters.size} 个字符。`);
      return;
    }
    await writeFile(`${target}.tmp`, bytes);
    await rename(`${target}.tmp`, target);
    console.log(
      `手写字体子集已更新：${characters.size} 个字符，${(bytes.length / 1024).toFixed(0)} KB。`,
    );
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

await packageDemo();
await subsetHandFont(
  JSON.parse(await readFile(resolve(source, "data/cases.json"), "utf8")),
);
await build({ configFile: resolve(root, "vite.demo.config.ts") });
await cp(resolve(source, "data"), resolve(output, "data"), { recursive: true });
await cp(resolve(source, "assets"), resolve(output, "assets"), {
  recursive: true,
});
// Publish the same small public dataset in the document so the hero does not
// wait for a second network round trip before discovering its image URLs.
const payload = JSON.parse(await readFile(resolve(source, 'data/cases.json'), 'utf8'));
const active = payload.cases[0];
const photo = active.photos.at(-1);
const scene = active.scenes.find((item: {photoIds: string[]}) => item.photoIds.includes(photo.id));
const escapeAttribute = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const imageHint = (url: string, srcset: string | undefined, sizes: string) => `<link rel="preload" as="image" href="${escapeAttribute(url)}"${srcset ? ` imagesrcset="${escapeAttribute(srcset)}" imagesizes="${escapeAttribute(sizes)}"` : ''} fetchpriority="high">`;
const inlineData = JSON.stringify(payload).replace(/</g, '\\u003c');
// Share card: hero photo + its illustration, content-hashed so caches and
// link-preview services pick up a new card whenever the artwork changes.
const og = await renderOgImage(
  await readFile(resolve(source, photo.original)),
  await readFile(resolve(source, scene.image)),
);
const ogName = `og-${createHash("sha256").update(og).digest("hex").slice(0, 16)}.jpg`;
await writeFile(resolve(output, ogName), og);
const ogUrl = escapeAttribute(`${SITE_URL}/${ogName}`);
const shareTags = [
  `<meta property="og:url" content="${escapeAttribute(`${SITE_URL}/`)}">`,
  `<meta property="og:image" content="${ogUrl}">`,
  `<meta property="og:image:type" content="image/jpeg">`,
  `<meta property="og:image:width" content="1200">`,
  `<meta property="og:image:height" content="630">`,
  `<meta property="og:image:alt" content="${escapeAttribute(`一张生活照片与它对应的${active.styleLabel}手绘页`)}">`,
  `<meta name="twitter:image" content="${ogUrl}">`,
].join('\n');
const indexPath = resolve(output, 'index.html');
const html = await readFile(indexPath, 'utf8');
await writeFile(indexPath, html.replace('</head>', () => `${shareTags}\n${imageHint(photo.original, photo.srcSet, HERO_PHOTO_SIZES)}\n${imageHint(scene.image, scene.imageSrcSet, HERO_ART_SIZES)}\n<script id="demo-data" type="application/json">${inlineData}</script>\n</head>`)); // function replacer: story text may contain "$"
// Still not indexed (noindex meta + Disallow for everyone else), but link
// preview fetchers that honour robots.txt may read the page and its card.
const previewBots = ["Twitterbot", "facebookexternalhit", "Slackbot-LinkExpanding", "LinkedInBot", "Discordbot", "TelegramBot", "WhatsApp"];
await writeFile(
  resolve(output, "robots.txt"),
  `${previewBots.map((bot) => `User-agent: ${bot}\nAllow: /\n`).join("\n")}\nUser-agent: *\nDisallow: /\n`,
);
await cp(
  resolve(root, "THIRD_PARTY_NOTICES.md"),
  resolve(output, "THIRD_PARTY_NOTICES.txt"),
);
await cp(resolve(root, "LICENSE"), resolve(output, "LICENSE.txt"));
await cp(
  resolve(root, "public/fonts/OFL-MaShanZheng.txt"),
  resolve(output, "OFL-MaShanZheng.txt"),
);
async function files(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const groups = await Promise.all(
    entries.map((e) =>
      e.isDirectory()
        ? files(resolve(dir, e.name))
        : Promise.resolve([resolve(dir, e.name)]),
    ),
  );
  return groups.flat();
}
const entries = await Promise.all(
  (await files(output)).map(async (path) => {
    const bytes = await readFile(path);
    return {
      path: relative(output, path),
      bytes: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    };
  }),
);
const evidence = resolve(root, ".life-sketch/deploy");
await mkdir(evidence, { recursive: true });
await writeFile(
  resolve(evidence, "release-manifest.json"),
  JSON.stringify(
    { builtAt: new Date().toISOString(), root: "dist-demo", files: entries },
    null,
    2,
  ),
);
console.log(
  `演示站已构建：${entries.length} 个静态文件，${(entries.reduce((n, f) => n + f.bytes, 0) / 1024 / 1024).toFixed(1)} MB。`,
);
