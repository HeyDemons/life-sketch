import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, rmSync } from "node:fs";
import {
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import {
  dirname,
  extname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import { fileURLToPath } from "node:url";
import { bundle } from "@remotion/bundler";
import {
  makeCancelSignal,
  renderMedia,
  selectComposition,
} from "@remotion/renderer";
import sharp from "sharp";
import { frameSize } from "../src/frame";
import type { MusicBed, SceneData, Storyboard } from "../src/types";
import { musicFile, musicTrack } from "./music";
import { projectTimeline } from "./timeline";
import type { Aspect, Project } from "./types";

const root = fileURLToPath(new URL("../", import.meta.url));
export class RenderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RenderError";
  }
}
const check = (signal: AbortSignal) => signal.throwIfAborted();
const hash = (buffer: Buffer) =>
  createHash("sha256").update(buffer).digest("hex");

async function safeFile(projectDir: string, path: string) {
  if (isAbsolute(path))
    throw new RenderError("素材必须使用项目内相对路径，请重新导入母图");
  const base = await realpath(projectDir);
  const target = await realpath(resolve(base, path));
  const rel = relative(base, target);
  if (rel.startsWith(`..${sep}`) || rel === ".." || isAbsolute(rel))
    throw new RenderError("素材超出项目目录，请重新导入母图");
  return target;
}

// A whitespace gutter separates handwritten captions from illustration. The
// master is immutable; no OCR, font overlay, or speculative crop is performed.
export async function deriveLayers(
  input: Buffer,
  outputDir: string,
  signal: AbortSignal,
) {
  check(signal);
  const metadata = await sharp(input, {
    limitInputPixels: 40_000_000,
  }).metadata();
  const { width, height } = metadata;
  if (!width || !height) throw new RenderError("无法读取母图，请重新导入");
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
  ) {
    throw new RenderError(
      "逐层绘制需要文字和插画之间有清楚留白。请修正该页母图，或使用保留整页的翻书效果。",
    );
  }
  const scale = height / info.height;
  const captionTop = Math.max(0, Math.floor((inkRows[0] - 4) * scale));
  const captionBottom = Math.min(
    split,
    Math.ceil((inkRows.at(-1)! + 5) * scale),
  );
  await mkdir(outputDir, { recursive: true });
  const text = resolve(outputDir, "text.png");
  const color = resolve(outputDir, "color.png");
  const bw = resolve(outputDir, "bw.png");
  await sharp(input)
    .extract({
      left: 0,
      top: captionTop,
      width,
      height: captionBottom - captionTop,
    })
    .resize(1536, 512, { fit: "contain", background: "#fff" })
    .png()
    .toFile(text);
  check(signal);
  await sharp(input)
    .extract({ left: 0, top: split, width, height: height - split })
    .resize(1024, 1024, { fit: "contain", background: "#fff" })
    .png()
    .toFile(color);
  await sharp(color).greyscale().linear(1.18, 8).sharpen().png().toFile(bw);
  check(signal);
  return {
    text,
    color,
    bw,
    layout: { split, captionTop, captionBottom, width, height },
  };
}

export function runProcess(
  command: string,
  args: string[],
  signal: AbortSignal,
): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    check(signal);
    const child = spawn(command, args, {
      signal,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    let error = "";
    child.stdout.on("data", (b: Buffer) => {
      output += b.toString();
    });
    child.stderr.on("data", (b: Buffer) => {
      error = (error + b.toString()).slice(-8000);
    });
    child.once("error", reject);
    child.once("close", (code) =>
      code === 0
        ? resolvePromise(output)
        : reject(new Error(`${command} 失败 (${code}): ${error}`)),
    );
  });
}

export type VerifyOptions = {
  /** Expected frame size; default 1080x1440 (3:4). */
  width?: number;
  height?: number;
  /** true: exactly one AAC audio stream required; false (default): none allowed. */
  audio?: boolean;
};

export async function verifyVideo(
  path: string,
  expectedFrames: number,
  signal: AbortSignal,
  options: VerifyOptions = {},
) {
  const width = options.width ?? 1080;
  const height = options.height ?? 1440;
  const wantAudio = options.audio === true;
  const result = JSON.parse(
    await runProcess(
      "ffprobe",
      ["-v", "error", "-show_streams", "-show_format", "-of", "json", path],
      signal,
    ),
  );
  const streams = result.streams as {
    codec_type: string;
    codec_name: string;
    width: number;
    height: number;
    r_frame_rate: string;
    nb_frames: string;
    duration?: string;
  }[];
  const video = streams.find((s) => s.codec_type === "video");
  const audio = streams.filter((s) => s.codec_type === "audio");
  const expected = expectedFrames / 30;
  // AAC priming/padding can make the container slightly longer than the
  // picture, so with audio the strict check is on the video stream and the
  // audio stream gets a looser bound.
  const duration = wantAudio
    ? Number(video?.duration ?? result.format.duration)
    : Number(result.format.duration);
  const audioOk = wantAudio
    ? audio.length === 1 &&
      audio[0].codec_name === "aac" &&
      Math.abs(Number(audio[0].duration ?? result.format.duration) - expected) <
        0.25
    : audio.length === 0;
  if (
    !video ||
    video.width !== width ||
    video.height !== height ||
    video.r_frame_rate !== "30/1" ||
    video.codec_name !== "h264" ||
    Number(video.nb_frames) !== expectedFrames ||
    !audioOk ||
    Math.abs(duration - expected) > 0.035
  ) {
    throw new Error(
      wantAudio
        ? "视频尺寸、帧率、编码、帧数、时长或背景音乐音轨检查未通过"
        : "视频尺寸、帧率、编码、帧数、时长或静音检查未通过",
    );
  }
  await runProcess(
    "ffmpeg",
    ["-v", "error", "-xerror", "-i", path, "-f", "null", "-"],
    signal,
  );
  return {
    width: video.width,
    height: video.height,
    fps: 30,
    frames: expectedFrames,
    duration,
    codec: video.codec_name,
    audioStreams: audio.length,
    audioCodec: wantAudio ? audio[0].codec_name : null,
    fullDecode: true,
    checkedAt: new Date().toISOString(),
    visualReview: "pending",
  };
}

// ------------------------------------------------------------ bundle cache

const bundleEntry = resolve(root, "studio/composition.tsx");
const bundleSources = [resolve(root, "src"), bundleEntry];

async function listFiles(path: string): Promise<string[]> {
  const entries = await readdir(path, { withFileTypes: true }).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOTDIR") return null;
      throw error;
    },
  );
  if (!entries) return [path];
  const nested = await Promise.all(
    entries
      .filter((e) => !e.name.startsWith("."))
      .map((e) => listFiles(join(path, e.name))),
  );
  return nested.flat();
}

/** Content hash over files (and directories, recursively), order-independent. */
export async function hashSources(paths: string[]) {
  const files = (await Promise.all(paths.map(listFiles))).flat().sort();
  const digest = createHash("sha256");
  for (const file of files) {
    digest.update(relative(root, file));
    digest.update("\0");
    digest.update(await readFile(file));
    digest.update("\0");
  }
  return digest.digest("hex");
}

let bundleCache: { key: string; dir: Promise<string> } | undefined;
const bundleDirs = new Set<string>();
export const bundleStats = { builds: 0, hits: 0, key: "" };
process.once("exit", () => {
  for (const dir of bundleDirs) rmSync(dir, { recursive: true, force: true });
});

/**
 * Remotion bundle for the studio composition, built once per process and
 * reused while src/** and the entry are unchanged. Callers must copy it before
 * adding per-render public files — the cached directory stays pristine.
 */
export async function cachedBundle(onProgress?: (progress: number) => void) {
  const key = await hashSources(bundleSources);
  if (bundleCache?.key === key) {
    bundleStats.hits++;
    return bundleCache.dir;
  }
  const previous = bundleCache;
  const dir = (async () => {
    const outDir = await mkdtemp(
      join(tmpdir(), `life-sketch-bundle-${key.slice(0, 12)}-`),
    );
    bundleDirs.add(outDir);
    const emptyPublic = await mkdtemp(join(tmpdir(), "life-sketch-public-"));
    try {
      await bundle({
        entryPoint: bundleEntry,
        outDir,
        publicDir: emptyPublic,
        onProgress: (p) => onProgress?.(p / 100),
      });
    } catch (error) {
      bundleDirs.delete(outDir);
      await rm(outDir, { recursive: true, force: true });
      throw error;
    } finally {
      await rm(emptyPublic, { recursive: true, force: true });
    }
    bundleStats.builds++;
    bundleStats.key = key;
    return outDir;
  })();
  bundleCache = { key, dir };
  dir.catch(() => {
    if (bundleCache?.dir === dir) bundleCache = undefined;
  });
  if (previous) {
    // Renders that already received the old bundle copy it immediately; give
    // them a grace period before deleting it.
    previous.dir
      .then((old) => {
        setTimeout(() => {
          bundleDirs.delete(old);
          void rm(old, { recursive: true, force: true });
        }, 60_000).unref();
      })
      .catch(() => {});
  }
  return dir;
}

// ------------------------------------------------------------ frame + music

const probeDuration = async (path: string, signal: AbortSignal) =>
  Number(
    JSON.parse(
      await runProcess(
        "ffprobe",
        ["-v", "error", "-show_entries", "format=duration", "-of", "json", path],
        signal,
      ),
    ).format.duration,
  );

let paperTexture: Promise<Buffer> | undefined;
/** Deterministic, subtle paper grain for the 9:16 frame (cached per process). */
export function paperTexturePng() {
  paperTexture ??= (async () => {
    const { width, height } = frameSize("9:16");
    let seed = 0x5eed1234;
    const random = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    // coarse mottling, upscaled smoothly
    const cw = 54;
    const ch = 96;
    const coarse = Buffer.alloc(cw * ch);
    for (let i = 0; i < coarse.length; i++)
      coarse[i] = 128 + Math.round((random() - 0.5) * 60);
    const mottled = await sharp(coarse, {
      raw: { width: cw, height: ch, channels: 1 },
    })
      .resize(width, height, { kernel: "cubic" })
      .blur(6)
      .raw()
      .toBuffer();
    const rgb = Buffer.alloc(width * height * 3);
    for (let i = 0; i < width * height; i++) {
      const grain = (random() - 0.5) * 10;
      const fibre = random() < 0.004 ? -10 * random() : 0;
      const shade = (mottled[i] - 128) * 0.14 + grain + fibre;
      rgb[i * 3] = Math.max(0, Math.min(255, 243 + shade));
      rgb[i * 3 + 1] = Math.max(0, Math.min(255, 237 + shade));
      rgb[i * 3 + 2] = Math.max(0, Math.min(255, 225 + shade * 1.05));
    }
    return sharp(rgb, { raw: { width, height, channels: 3 } })
      .blur(0.5)
      .png({ compressionLevel: 6 })
      .toBuffer();
  })();
  paperTexture.catch(() => {
    paperTexture = undefined;
  });
  return paperTexture;
}

export const projectAspect = (project: Project): Aspect =>
  project.settings.aspect === "9:16" ? "9:16" : "3:4";

async function prepareMusic(
  project: Project,
  publicDir: string,
  signal: AbortSignal,
): Promise<MusicBed | null> {
  const setting = project.settings.music;
  if (!setting?.track) return null;
  const track = musicTrack(setting.track);
  const file = musicFile(setting.track);
  if (!track || !file)
    throw new RenderError(
      `背景音乐「${setting.track}」不存在，请重新选择或关闭背景音乐`,
    );
  const name = `music-${track.id}${extname(file)}`;
  await copyFile(file, resolve(publicDir, name));
  const seconds = await probeDuration(file, signal);
  if (!Number.isFinite(seconds) || seconds < 1)
    throw new RenderError(`背景音乐「${track.name}」文件已损坏`);
  const volume = Number.isFinite(setting.volume) ? setting.volume : 0.6;
  return {
    src: name,
    volume: Math.max(0, Math.min(1, volume)),
    trackFrames: Math.floor(seconds * 30),
    fadeSec: 1.5,
  };
}

export async function prepareStoryboard(
  project: Project,
  projectDir: string,
  publicDir: string,
  signal: AbortSignal,
): Promise<Storyboard> {
  if (!project.story?.confirmed || !project.storyboard?.scenes.length)
    throw new Error("需要确认故事并生成分镜");
  await mkdir(publicDir, { recursive: true });
  const sceneData: SceneData[] = [];
  for (const scene of project.storyboard.scenes) {
    check(signal);
    const pageLabel = `第 ${project.storyboard.scenes.indexOf(scene) + 1} 页（${scene.id}）`;
    if (!scene.master || scene.status !== "ready")
      throw new RenderError(`${pageLabel}插画尚未完成`);
    const path = await safeFile(projectDir, scene.master.path);
    const bytes = await readFile(path);
    if (hash(bytes) !== scene.master.hash)
      throw new RenderError(`${pageLabel}母图已变化，请重新导入`);
    const masterName = `${scene.id}-master.png`;
    await sharp(bytes)
      .flatten({ background: "#fff" })
      .png()
      .toFile(resolve(publicDir, masterName));
    const base = {
      id: scene.id,
      duration_sec: scene.duration,
      text: scene.text,
      narration: scene.text,
      visual: scene.visual,
      color_hint: null,
      detail_hint: null,
    };
    if (project.settings.transition === "page-flip") {
      sceneData.push({
        ...base,
        shot: "full_generated_page",
        layers: ["color"],
        assets: { color: masterName, bw: null, detail: null },
      });
    } else {
      const cache = resolve(
        projectDir,
        "layers",
        `${scene.id}-${scene.master.hash}`,
      );
      let layers: Awaited<ReturnType<typeof deriveLayers>>;
      try {
        layers = await deriveLayers(bytes, cache, signal);
      } catch (error) {
        if (error instanceof RenderError)
          throw new RenderError(`${pageLabel}：${error.message}`);
        throw error;
      }
      for (const layer of ["text", "color", "bw"] as const)
        await copyFile(
          layers[layer],
          resolve(publicDir, `${scene.id}-${layer}.png`),
        );
      sceneData.push({
        ...base,
        shot: "diary",
        layers: ["text", "bw_full", "color"],
        assets: {
          text_image: `${scene.id}-text.png`,
          color: `${scene.id}-color.png`,
          bw: `${scene.id}-bw.png`,
          detail: null,
        },
      });
    }
  }
  const aspect = projectAspect(project);
  const frame = frameSize(aspect);
  let paper: string | null = null;
  if (aspect === "9:16") {
    paper = "paper-texture.png";
    await writeFile(resolve(publicDir, paper), await paperTexturePng());
  }
  const music = await prepareMusic(project, publicDir, signal);
  return {
    project: {
      title: project.story.title,
      ratio: "3:4",
      aspect,
      width: frame.width,
      height: frame.height,
      fps: 30,
      transition: project.settings.transition,
      transition_sec: 0.7,
      text_mode: "image2",
      style_lock: project.settings.style,
      character_lock: JSON.stringify(project.visual),
      audio: {
        voiceover: "post",
        bgm: "optional_bed_only",
        bgm_follows_text: false,
      },
      music,
      paper_texture: paper,
    },
    scenes: sceneData,
  } as Storyboard;
}

export async function renderProject({
  project,
  projectDir,
  signal,
  onProgress,
}: {
  project: Project;
  projectDir: string;
  signal: AbortSignal;
  onProgress?: (progress: number) => void;
}) {
  const token = randomUUID();
  const workDir = resolve(projectDir, ".render", token);
  // Per-render copy of the cached bundle; assets go into its public/ folder,
  // which Remotion serves at /public for staticFile().
  const bundleDir = resolve(workDir, "bundle");
  const publicDir = resolve(bundleDir, "public");
  const output = `videos/v${project.visualVersion}-t${project.timelineVersion}-${token}.mp4`;
  const outputPath = resolve(projectDir, output);
  const { cancel, cancelSignal } = makeCancelSignal();
  signal.addEventListener("abort", cancel, { once: true });
  try {
    check(signal);
    const board = await prepareStoryboard(
      project,
      projectDir,
      publicDir,
      signal,
    );
    onProgress?.(0.05);
    const cached = await cachedBundle((p) => onProgress?.(0.05 + p * 0.1));
    check(signal);
    await cp(cached, bundleDir, { recursive: true });
    const serveUrl = bundleDir;
    onProgress?.(0.15);
    const macChrome =
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
    const browserExecutable =
      process.env.CHROME_EXECUTABLE ||
      (existsSync(macChrome) ? macChrome : undefined);
    const inputProps = { value: board };
    const composition = await selectComposition({
      serveUrl,
      id: "LifeSketch",
      inputProps,
      browserExecutable,
    });
    check(signal);
    await mkdir(dirname(outputPath), { recursive: true });
    await renderMedia({
      composition,
      serveUrl,
      inputProps,
      outputLocation: outputPath,
      codec: "h264",
      pixelFormat: "yuv420p",
      crf: 18,
      // Silent unless a music bed is set; then one AAC stream.
      muted: !board.project.music,
      ...(board.project.music
        ? {
            audioCodec: "aac" as const,
            audioBitrate: "128k",
            enforceAudioTrack: true,
          }
        : {}),
      concurrency: 1,
      browserExecutable,
      cancelSignal,
      onProgress: ({ progress }) => onProgress?.(0.15 + progress * 0.8),
    });
    check(signal);
    const timeline = projectTimeline(project);
    const audio = Boolean(board.project.music);
    const aspect = projectAspect(project);
    const verification = await verifyVideo(
      outputPath,
      timeline.frames,
      signal,
      { width: timeline.width, height: timeline.height, audio },
    );
    const extra = {
      aspect,
      audio,
      music: board.project.music
        ? {
            track: project.settings.music!.track,
            volume: board.project.music.volume,
          }
        : null,
    };
    await writeFile(
      outputPath.replace(/\.mp4$/, ".json"),
      JSON.stringify(
        {
          projectId: project.id,
          visualVersion: project.visualVersion,
          timelineVersion: project.timelineVersion,
          timeline,
          ...verification,
          ...extra,
        },
        null,
        2,
      ),
    );
    onProgress?.(1);
    return { path: output, ...verification, ...extra };
  } catch (error) {
    await rm(outputPath, { force: true });
    throw error;
  } finally {
    signal.removeEventListener("abort", cancel);
    await rm(workDir, { recursive: true, force: true });
  }
}
