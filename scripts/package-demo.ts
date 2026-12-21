import { createHash, randomUUID } from "node:crypto";
import {
  lstat,
  mkdir,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { projectTimeline } from "../studio/timeline";
import type { Project } from "../studio/types";

type Asset = { path: string; sha256: string; bytes: number };
type FrozenCase = {
  id: string;
  title: string;
  description: string;
  styleLabel: string;
  transitionLabel: string;
  /** Photo attribution carried into the public story (stock photos). */
  credit?: string;
  project: Project;
  assets: Asset[];
  verified: {
    fullDecode: boolean;
    width: number;
    height: number;
    fps: number;
    audioStreams: number;
  };
};
type PageLayout = { captionTop: number; captionBottom: number; split: number };
type PublicStory = {
  id: string;
  title: string;
  summary: string;
  body: string;
  caseIds: string[];
  credit?: string;
  photos: { id: string; visible: string; uncertain: string }[];
  scenes: { id: string; text: string; visual: string; photoIds: string[] }[];
};
type PublicCase = {
  id: string;
  storyId: string;
  transition: "cut" | "page-flip";
  title: string;
  description: string;
  styleLabel: string;
  transitionLabel: string;
  duration: number;
  width: number;
  height: number;
  fps: number;
  video: string;
  /** True when the film carries a background-music track. */
  audio: boolean;
  photos: {
    id: string;
    name: string;
    thumbnail: string;
    preview: string;
    original: string;
    srcSet: string;
    imageWidth: number;
    imageHeight: number;
  }[];
  scenes: {
    id: string;
    text: string;
    image: string;
    thumbnail: string;
    preview: string;
    imageSrcSet: string;
    imageWidth: number;
    imageHeight: number;
    photoIds: string[];
    from: number;
    duration: number;
    layout?: PageLayout;
  }[];
};

/**
 * Frozen showcase cases, in publication order. Cases rendered from the same
 * story (same photos, story and storyboard) are grouped into one story in
 * cases.json; a new story only needs its case directory listed here.
 */
export const SHOWCASE_CASES = [
  "colored-pencil",
  "watercolor",
  "sunlit-storybook",
] as const;
const caseDirectoryPattern = SHOWCASE_CASES.map((id) =>
  id.replace(/[^a-z0-9-]/g, ""),
).join("|");

const root = fileURLToPath(new URL("../", import.meta.url));
const deployRoot = resolve(root, ".life-sketch/deploy");
const output = resolve(deployRoot, "static-data");
const staging = resolve(deployRoot, `.static-data-${randomUUID()}`);
const digest = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");
function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
const url = (path: string) => `./${path}`;
const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
const manifestEntries: Asset[] = [];
const publicPaths = new Set<string>();
const conversions: {
  kind: string;
  sourceSha256: string;
  output: string;
  width?: number;
  height?: number;
  quality?: number;
  bytes?: number;
  note: string;
}[] = [];
const originalSources = new Map<string, string>();

async function sourceAsset(
  caseRoot: string,
  item: FrozenCase,
  path: string,
  expected?: string,
) {
  assert(
    typeof path === "string" &&
      !isAbsolute(path) &&
      !path.includes("\\") &&
      path.split("/").every((part) => part && part !== "." && part !== ".."),
    "案例包含无效相对素材路径",
  );
  const record = item.assets.find((asset) => asset.path === path);
  assert(
    record && /^[a-f0-9]{64}$/.test(record.sha256),
    "案例素材没有可信校验记录",
  );
  const source = resolve(caseRoot, path);
  assert(
    !(await lstat(source)).isSymbolicLink(),
    "拒绝将案例外部符号链接加入演示",
  );
  assert(
    (await realpath(source)).startsWith((await realpath(caseRoot)) + sep),
    "案例素材越出固定案例目录",
  );
  const bytes = await readFile(source);
  const sha256 = digest(bytes);
  assert(
    sha256 === record.sha256 &&
      bytes.length === record.bytes &&
      (!expected || sha256 === expected),
    "固定案例素材已变化，停止打包",
  );
  originalSources.set(source, sha256);
  return { source, bytes, sha256 };
}

async function save(path: string, bytes: Buffer) {
  assert(
    new RegExp(
      `^(?:assets/(?:photos|${caseDirectoryPattern})/[a-zA-Z0-9_.-]+\\.(?:jpg|webp|mp4)|data/cases\\.json)$`,
    ).test(path),
    "输出文件不在公开演示白名单中",
  );
  assert(!publicPaths.has(path), "静态资源命名冲突");
  publicPaths.add(path);
  const target = resolve(staging, path);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, bytes);
  manifestEntries.push({ path, bytes: bytes.length, sha256: digest(bytes) });
}

async function filesBelow(path: string): Promise<string[]> {
  const entries = await readdir(path, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    assert(!entry.isSymbolicLink(), "输出目录不能包含符号链接");
    const target = resolve(path, entry.name);
    if (entry.isDirectory()) files.push(...(await filesBelow(target)));
    else files.push(target);
  }
  return files;
}

type ImageVariant = {
  path: string;
  width: number;
  height: number;
  bytes: number;
  quality: number;
};
async function imageVariant(
  input: Buffer,
  prefix: string,
  width: number,
  qualities: number[],
  limit?: number,
): Promise<ImageVariant> {
  let bytes: Buffer | undefined;
  let quality = qualities[0];
  for (const candidate of qualities) {
    quality = candidate;
    bytes = await sharp(input, { limitInputPixels: 100_000_000 })
      .rotate()
      .flatten({ background: "#fff" })
      .resize({ width, withoutEnlargement: true })
      .webp({ quality, effort: 6, smartSubsample: true })
      .toBuffer();
    if (!limit || bytes.length <= limit) break;
  }
  assert(bytes, "展示图片编码失败");
  const metadata = await sharp(bytes).metadata();
  assert(
    metadata.width && metadata.height && !metadata.exif && !metadata.xmp,
    "展示图片尺寸或元数据不正确",
  );
  if (limit) assert(bytes.length <= limit, "展示图片超过传输预算");
  const path = `${prefix}-${digest(bytes).slice(0, 20)}-${metadata.width}.webp`;
  await save(path, bytes);
  return {
    path,
    width: metadata.width,
    height: metadata.height,
    bytes: bytes.length,
    quality,
  };
}
function srcSet(variants: ImageVariant[]) {
  return [...new Map(variants.map((item) => [item.width, item])).values()]
    .sort((a, b) => a.width - b.width)
    .map((item) => `${url(item.path)} ${item.width}w`)
    .join(", ");
}

/**
 * The text/art split the film uses for its diary plates (same row-ink scan as
 * deriveLayers in studio/render.ts), published as fractions of the page height
 * so the browser playground can cut the same plates from one display image.
 * Returns undefined when the page has no clear gap; the playground then wipes
 * the whole page as one plate.
 */
export async function pageLayout(
  input: Buffer,
): Promise<PageLayout | undefined> {
  const { height } = await sharp(input, {
    limitInputPixels: 40_000_000,
  }).metadata();
  if (!height) return undefined;
  const { data, info } = await sharp(input)
    .resize({ width: 240 })
    .flatten({ background: "#fff" })
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const rows = Array.from({ length: info.height }, (_, y) => {
    let ink = 0;
    for (let x = 0; x < info.width; x++)
      if (data[y * info.width + x] < 238) ink++;
    return ink / info.width;
  });
  const start = Math.round(info.height * 0.2);
  const end = Math.round(info.height * 0.49);
  let best = { start: 0, end: 0, length: 0 };
  let run = -1;
  for (let y = start; y <= end; y++) {
    if (rows[y] < 0.012 && run === -1) run = y;
    if ((rows[y] >= 0.012 || y === end) && run !== -1) {
      const last = rows[y] >= 0.012 ? y - 1 : y;
      if (last - run + 1 > best.length)
        best = { start: run, end: last, length: last - run + 1 };
      run = -1;
    }
  }
  const split = Math.round(
    (((best.start + best.end) / 2) * height) / info.height,
  );
  const inkRows = rows
    .slice(0, Math.floor((split * info.height) / height))
    .map((r, i) => (r > 0.012 ? i : -1))
    .filter((i) => i >= 0);
  if (
    best.length < Math.max(3, info.height * 0.012) ||
    inkRows.length < 4 ||
    !rows.slice(Math.ceil((split * info.height) / height)).some((r) => r > 0.03)
  )
    return undefined;
  const scale = height / info.height;
  const captionTop = Math.max(0, Math.floor((inkRows[0] - 4) * scale));
  const captionBottom = Math.min(
    split,
    Math.ceil((inkRows.at(-1)! + 5) * scale),
  );
  if (!(captionTop < captionBottom && captionBottom <= split && split < height))
    return undefined;
  const ratio = (value: number) => Number((value / height).toFixed(4));
  return {
    captionTop: ratio(captionTop),
    captionBottom: ratio(captionBottom),
    split: ratio(split),
  };
}

/**
 * 1200×630 share card: the hero photo and its illustration side by side as two
 * taped prints on warm paper. Built only from already-public display copies.
 */
export async function renderOgImage(photo: Buffer, art: Buffer) {
  const W = 1200,
    H = 630;
  const card = async (input: Buffer) => {
    const inner = await sharp(input)
      .rotate()
      .flatten({ background: "#fff" })
      .resize({ width: 351, height: 468, fit: "cover" })
      .toBuffer();
    const pad = 14;
    return sharp({
      create: {
        width: 351 + pad * 2,
        height: 468 + pad * 2 + 20,
        channels: 4,
        background: "#fffdf8",
      },
    })
      .composite([{ input: inner, left: pad, top: pad }])
      .png()
      .toBuffer();
  };
  const placed = async (input: Buffer, angle: number) => {
    const rotated = await sharp(await card(input))
      .rotate(angle, { background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toBuffer();
    const meta = await sharp(rotated).metadata();
    const alpha = await sharp(rotated).extractChannel(3).toBuffer();
    const shadow = await sharp({
      create: {
        width: meta.width!,
        height: meta.height!,
        channels: 3,
        background: "#3a2c1a",
      },
    })
      .joinChannel(
        await sharp(alpha)
          .linear(0.32, 0)
          .blur(14)
          .toBuffer(),
      )
      .png()
      .toBuffer();
    return { rotated, shadow, width: meta.width!, height: meta.height! };
  };
  const left = await placed(photo, -3.2);
  const right = await placed(art, 2.4);
  const leftX = 140,
    rightX = W - 140 - right.width;
  const leftY = Math.round((H - left.height) / 2) - 6;
  const rightY = Math.round((H - right.height) / 2) + 2;
  const tape = (x: number, y: number, angle: number, color: string) =>
    `<rect x="${x - 54}" y="${y - 15}" width="108" height="30" fill="${color}" opacity="0.85" transform="rotate(${angle} ${x} ${y})"/>`;
  const decor = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
  <path d="M548 300 C 574 270, 622 266, 652 292" fill="none" stroke="#c0714f" stroke-width="5" stroke-linecap="round"/>
  <path d="M634 272 L 655 295 L 627 304" fill="none" stroke="#c0714f" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>
  ${tape(leftX + left.width / 2, leftY + 10, -5, "#f1d9a8")}
  ${tape(rightX + right.width / 2, rightY + 10, 4, "#d6e3c8")}
</svg>`);
  const paper = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
  <defs><radialGradient id="g" cx="50%" cy="42%" r="78%"><stop offset="0" stop-color="#fffdf8"/><stop offset="1" stop-color="#efe7d6"/></radialGradient></defs>
  <rect width="100%" height="100%" fill="url(#g)"/>
</svg>`);
  return sharp(paper)
    .composite([
      { input: left.shadow, left: leftX + 6, top: leftY + 16 },
      { input: right.shadow, left: rightX + 6, top: rightY + 16 },
      { input: left.rotated, left: leftX, top: leftY },
      { input: right.rotated, left: rightX, top: rightY },
      { input: decor, left: 0, top: 0 },
    ])
    .flatten({ background: "#fbf8f1" })
    .jpeg({ quality: 84, mozjpeg: true })
    .toBuffer();
}

/** Text-only process data (no notes, corrections or prompts) shared by a story's cases. */
function publicStory(project: Project): Omit<PublicStory, "id" | "caseIds"> {
  const story = project.story!;
  return {
    title: story.title,
    summary: story.summary || "",
    body: story.body,
    photos: [...project.photos]
      .sort((a, b) => a.order - b.order)
      .map((photo) => ({
        id: photo.id,
        visible: photo.visible || "",
        uncertain: photo.uncertain || "",
      })),
    scenes: project.storyboard!.scenes.map((scene) => ({
      id: scene.id,
      text: scene.text,
      visual: scene.visual || "",
      photoIds: [...scene.photoIds],
    })),
  };
}

// Tiny previews travel with the HTML, so even a first visit can show each
// selected photo/page before a separate image request finishes.
async function inlinePreview(input: Buffer) {
  const bytes = await sharp(input, { limitInputPixels: 100_000_000 })
    .rotate()
    .flatten({ background: "#fff" })
    .resize({ width: 96, height: 128, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 42, effort: 6 })
    .toBuffer();
  assert(bytes.length <= 4096, "内嵌预览超过传输预算");
  return `data:image/webp;base64,${bytes.toString("base64")}`;
}

async function performanceReport(
  cases: PublicCase[],
  report: { files: Asset[]; bytes: number },
) {
  const directory = resolve(root, ".life-sketch/verification/performance");
  await mkdir(directory, { recursive: true });
  let baseline:
    | {
        manifest: { files: Asset[]; bytes: number };
        data: { cases: PublicCase[] };
      }
    | undefined;
  try {
    baseline = JSON.parse(
      await readFile(resolve(directory, "assets-baseline.json"), "utf8"),
    );
  } catch {}
  const beforeFiles = baseline?.manifest.files || [];
  const file = (files: Asset[], path: string) =>
    files.find((item) => item.path === path.replace(/^\.\//, ""))?.bytes || 0;
  const imageBytes = (files: Asset[]) =>
    files
      .filter((item) => /\.(?:webp|jpe?g|png)$/.test(item.path))
      .reduce((total, item) => total + item.bytes, 0);
  const reduction = (before: number, after: number) =>
    before ? Number(((1 - after / before) * 100).toFixed(2)) : undefined;
  const rows = cases.map((item) => {
    const before = baseline?.data.cases.find((old) => old.id === item.id);
    const heroPhoto = item.photos.at(-1)!;
    const heroScene = item.scenes.find((scene) =>
      scene.photoIds.includes(heroPhoto.id),
    )!;
    const oldPhoto = before?.photos.at(-1);
    const oldScene = before?.scenes.find(
      (scene) => oldPhoto && scene.photoIds.includes(oldPhoto.id),
    );
    const beforeHero =
      before && oldPhoto && oldScene
        ? file(beforeFiles, oldPhoto.original) +
          file(beforeFiles, oldScene.image)
        : 0;
    const afterHero =
      file(report.files, heroPhoto.original) +
      file(report.files, heroScene.image);
    const firstSrc = (value: string) =>
      value.split(",")[0].trim().split(/\s+/)[0];
    const afterSmallHero =
      file(report.files, firstSrc(heroPhoto.srcSet)) +
      file(report.files, firstSrc(heroScene.imageSrcSet));
    return {
      id: item.id,
      beforeHeroBytes: beforeHero,
      afterHeroLargeBytes: afterHero,
      afterHero480Bytes: afterSmallHero,
      heroReductionLargePercent: reduction(beforeHero, afterHero),
      heroReduction480Percent: reduction(beforeHero, afterSmallHero),
      scenes: item.scenes.map((scene) => ({
        id: scene.id,
        beforeBytes: before
          ? file(
              beforeFiles,
              before.scenes.find((old) => old.id === scene.id)?.image || "",
            )
          : 0,
        displayBytes: file(report.files, scene.image),
        thumbnailBytes: file(report.files, scene.thumbnail),
        width: scene.imageWidth,
        height: scene.imageHeight,
      })),
    };
  });
  const beforeImages = imageBytes(beforeFiles),
    afterImages = imageBytes(report.files);
  await writeFile(
    resolve(directory, "assets.json"),
    json({
      checkedAt: new Date().toISOString(),
      beforeImageBytes: beforeImages,
      afterImageBytes: afterImages,
      allImagesReductionPercent: reduction(beforeImages, afterImages),
      beforePackageBytes: baseline?.manifest.bytes,
      afterPackageBytes: report.bytes,
      cases: rows,
      sourceFilesChecked: originalSources.size,
      sourceImageAndVideoFilesUnchanged: true,
      videoBytesUnchanged: true,
      note: "Only deployment display copies are resized and encoded as quality-controlled WebP. Original private masters and photos are unchanged. Display pixels are not claimed identical; aspect ratios and all frame content are preserved.",
    }),
  );
}

export async function packageDemo() {
  await mkdir(staging, { recursive: true });
  const cases: PublicCase[] = [];
  const stories: PublicStory[] = [];
  const photoOutputs = new Map<
    string,
    {
      original: string;
      thumbnail: string;
      preview: string;
      srcSet: string;
      imageWidth: number;
      imageHeight: number;
    }
  >();
  try {
    for (const id of SHOWCASE_CASES) {
      const caseRoot = resolve(root, ".life-sketch/showcase", id);
      const item = JSON.parse(
        await readFile(resolve(caseRoot, "case.json"), "utf8"),
      ) as FrozenCase;
      const project = item.project;
      assert(
        item.id === id &&
          project.story?.confirmed &&
          project.firstConfirmed &&
          project.storyboard?.scenes.length &&
          project.video,
        "只能打包已确认的完整固定案例",
      );
      assert(
        project.video.visualVersion === project.visualVersion &&
          project.video.timelineVersion === project.timelineVersion,
        "案例影片版本已失效",
      );
      // Silent films have no audio stream; a film with background music has
      // exactly one, and the project must agree about which one it is.
      const audio = project.video.audio === true;
      assert(
        item.verified.fullDecode &&
          item.verified.audioStreams === (audio ? 1 : 0) &&
          (!audio || !!project.settings.music?.track) &&
          item.verified.width === 1080 &&
          item.verified.height === 1440 &&
          item.verified.fps === 30,
        "缺少实际影片验证记录",
      );
      assert(
        item.credit === undefined ||
          (typeof item.credit === "string" &&
            item.credit.trim().length > 0 &&
            item.credit.length <= 120),
        "案例照片署名格式无效",
      );
      const timeline = projectTimeline(project);
      assert(
        Math.abs(timeline.duration - project.video.duration) < 1 / timeline.fps,
        "案例影片与共享时间轴不一致",
      );
      const video = await sourceAsset(caseRoot, item, project.video.path);
      const videoOutput = `assets/${id}/movie-${video.sha256.slice(0, 20)}.mp4`;
      await save(videoOutput, video.bytes);
      conversions.push({
        kind: "video",
        sourceSha256: video.sha256,
        output: videoOutput,
        note: "原始已验证MP4字节完整复制，未重编码",
      });
      const photos: PublicCase["photos"] = [];
      for (const photo of [...project.photos].sort(
        (a, b) => a.order - b.order,
      )) {
        const source = await sourceAsset(caseRoot, item, photo.original);
        let published = photoOutputs.get(source.sha256);
        if (!published) {
          const prefix = `assets/photos/photo-${source.sha256.slice(0, 10)}`;
          const full = await imageVariant(
            source.bytes,
            prefix,
            768,
            [80, 78],
            250 * 1024,
          );
          const small = await imageVariant(source.bytes, prefix, 480, [80]);
          const thumb = await imageVariant(source.bytes, prefix, 240, [74]);
          conversions.push({
            kind: "photo-responsive-webp",
            sourceSha256: source.sha256,
            output: full.path,
            width: full.width,
            height: full.height,
            quality: full.quality,
            bytes: full.bytes,
            note: "仅部署展示副本生成480/768宽WebP和240宽缩略图、去元数据，无裁切；原文件不修改",
          });
          published = {
            original: full.path,
            thumbnail: thumb.path,
            preview: await inlinePreview(source.bytes),
            srcSet: srcSet([small, full]),
            imageWidth: full.width,
            imageHeight: full.height,
          };
          photoOutputs.set(source.sha256, published);
        }
        photos.push({
          id: photo.id,
          name: photo.name,
          original: url(published.original),
          thumbnail: url(published.thumbnail),
          preview: published.preview,
          srcSet: published.srcSet,
          imageWidth: published.imageWidth,
          imageHeight: published.imageHeight,
        });
      }
      const scenes: PublicCase["scenes"] = [];
      for (const [index, scene] of project.storyboard.scenes.entries()) {
        assert(
          scene.status === "ready" && scene.master,
          "固定案例缺少已完成插画",
        );
        assert(
          scene.photoIds.every((photoId) =>
            photos.some((photo) => photo.id === photoId),
          ),
          "插画引用未知照片",
        );
        const source = await sourceAsset(
          caseRoot,
          item,
          scene.master.path,
          scene.master.hash,
        );
        const prefix = `assets/${id}/page-${String(index + 1).padStart(2, "0")}`;
        const full = await imageVariant(
          source.bytes,
          prefix,
          960,
          [88, 86, 84, 82, 80],
          250 * 1024,
        );
        const small = await imageVariant(source.bytes, prefix, 480, [82]);
        const thumbnail = await imageVariant(source.bytes, prefix, 240, [76]);
        const sourceInfo = await sharp(source.bytes).rotate().metadata();
        assert(
          sourceInfo.width &&
            sourceInfo.height &&
            Math.abs(
              full.width / full.height - sourceInfo.width / sourceInfo.height,
            ) < 0.002,
          "插画展示副本比例异常，停止打包",
        );
        conversions.push({
          kind: "illustration-responsive-webp",
          sourceSha256: source.sha256,
          output: full.path,
          width: full.width,
          height: full.height,
          quality: full.quality,
          bytes: full.bytes,
          note: "完整画面无裁切；仅部署展示副本压缩，原始母图保持不变；展示像素不宣称无损相同",
        });
        const segment = timeline.scenes[index];
        const layout = await pageLayout(source.bytes);
        scenes.push({
          id: scene.id,
          text: scene.text,
          image: url(full.path),
          thumbnail: url(thumbnail.path),
          preview: await inlinePreview(source.bytes),
          imageSrcSet: srcSet([small, full]),
          imageWidth: full.width,
          imageHeight: full.height,
          photoIds: scene.photoIds,
          from: segment.from / timeline.fps,
          duration: segment.duration,
          ...(layout ? { layout } : {}),
        });
      }
      const processData = publicStory(project);
      assert(
        processData.photos.every((photo) => photo.visible.trim()),
        "固定案例缺少照片观察",
      );
      const storyId = `story-${digest(Buffer.from(JSON.stringify(processData))).slice(0, 12)}`;
      const existing = stories.find((story) => story.id === storyId);
      if (existing) {
        existing.caseIds.push(id);
        assert(
          (existing.credit || "") === (item.credit || ""),
          "同一故事的照片署名不一致",
        );
      } else
        stories.push({
          id: storyId,
          ...processData,
          caseIds: [id],
          ...(item.credit ? { credit: item.credit.trim() } : {}),
        });
      cases.push({
        id,
        storyId,
        transition: project.settings.transition === "page-flip" ? "page-flip" : "cut",
        title: item.title,
        description: item.description,
        styleLabel: item.styleLabel,
        transitionLabel: item.transitionLabel,
        duration: timeline.duration,
        width: 1080,
        height: 1440,
        fps: 30,
        video: url(videoOutput),
        audio,
        photos,
        scenes,
      });
    }
    const payload = { schema: "life-sketch-static-demo-v2", stories, cases };
    await save("data/cases.json", Buffer.from(json(payload)));
    const files = await filesBelow(staging);
    assert(files.length === manifestEntries.length, "输出包含未登记文件");
    for (const path of files)
      assert(
        publicPaths.has(relative(staging, path).split(sep).join("/")),
        "输出包含未授权文件",
      );
    for (const entry of manifestEntries)
      assert(
        digest(await readFile(resolve(staging, entry.path))) === entry.sha256,
        "输出资源校验失败",
      );
    for (const [source, expected] of originalSources)
      assert(
        digest(await readFile(source)) === expected,
        "原始素材发生变化，停止打包",
      );
    const report = {
      schema: "life-sketch-static-deployment-v1",
      createdAt: new Date().toISOString(),
      output: ".life-sketch/deploy/static-data",
      cases: cases.map((item) => ({
        id: item.id,
        photos: item.photos.length,
        scenes: item.scenes.length,
        duration: item.duration,
      })),
      files: manifestEntries,
      conversions,
      bytes: manifestEntries.reduce((sum, item) => sum + item.bytes, 0),
      excluded: [
        ".env与凭据",
        "可编辑项目",
        "acceptance输入目录",
        "任务与提示词",
        "历史日志与归档",
        ".git",
        "源码与Node依赖",
      ],
      verification: {
        videoBytesUnchanged: true,
        originalMastersAndPhotosUnchanged: true,
        displayImagesCompressedWithoutCropping: true,
        photoMetadataRemoved: true,
        everyPublicAssetChecksummed: true,
      },
    };
    await rm(output, { recursive: true, force: true });
    await rename(staging, output);
    await writeFile(
      resolve(deployRoot, "static-data.manifest.json"),
      json(report),
    );
    await performanceReport(cases, report);
    console.log(
      `静态演示资料已准备：${report.files.length}个文件，${(report.bytes / 1024 / 1024).toFixed(1)} MB；${stories.length}个故事、${cases.length}份影片、${cases.reduce((sum, item) => sum + item.scenes.length, 0)}页插画、${photoOutputs.size}张去重照片。`,
    );
    console.log(
      "资料目录：.life-sketch/deploy/static-data；校验清单：.life-sketch/deploy/static-data.manifest.json",
    );
    return report;
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    throw error;
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  packageDemo().catch((error) => {
    console.error(error instanceof Error ? error.message : "静态资料打包失败");
    process.exitCode = 1;
  });
}
