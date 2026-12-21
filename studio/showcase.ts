import { createHash, randomUUID } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, resolve, sep } from "node:path";
import { Store, StudioError, fail } from "./store";
import type { Project } from "./types";
import type { ShowcaseCase, ShowcaseResponse } from "./showcase-types";

export type ShowcaseSource = {
  id: string;
  title: string;
  description: string;
  styleLabel: string;
  transitionLabel: string;
  snapshot: string;
  verification: string;
  /** Groups cases rendered from the same photos and story. */
  storyId?: string;
  /** Attribution for third-party photos, shown wherever the case's photos appear. */
  credit?: string;
};
const defaultSources: ShowcaseSource[] = [
  {
    id: "colored-pencil",
    title: "秋意留在透明伞上 · 彩铅",
    description: "从九张生活照片，到四页彩铅日记与30秒逐层绘制影片。",
    styleLabel: "彩铅日记",
    transitionLabel: "逐层绘制",
    snapshot: "acceptance/colored-pencil-final/project.json",
    verification: "acceptance/colored-pencil-final/verification.json",
    storyId: "autumn-umbrella",
  },
  {
    id: "watercolor",
    title: "秋意留在透明伞上 · 水彩",
    description: "同一组照片与故事，用淡彩笔触和翻书效果重新呈现。",
    styleLabel: "情绪叙事水彩",
    transitionLabel: "翻书",
    snapshot: "acceptance/watercolor-run/final-project.json",
    verification: "acceptance/watercolor-run/verification.json",
    storyId: "autumn-umbrella",
  },
  {
    id: "sunlit-storybook",
    title: "一起包出来的饺子 · 暖光童画",
    description:
      "九张周末厨房照片，经真实图像 API 画成七页暖光童画绘本，配上原创音乐与翻书效果的30秒短片。",
    styleLabel: "暖光童画绘本",
    transitionLabel: "翻书",
    snapshot: "showcase/_sources/sunlit-storybook/project.json",
    verification: "showcase/_sources/sunlit-storybook/verification.json",
    storyId: "weekend-dumplings",
    credit: "照片：Gustavo Fring / Pexels（Pexels License）",
  },
];
export const showcaseBoundaries = [
  "已实测：真实生活照片、文本视觉服务、Agent内置生图、真实图像 API 生图、三种画风、两种动画与原创配乐。",
  "人物故事中两位人物在各页之间外观一致，但发色等细节与原照片仍有出入。",
  "固定案例保留已完成版本；现场修改请先创建演示副本，样片不会随副本变化。",
];
type AssetRecord = { path: string; sha256: string; bytes: number };
type StoredCase = Omit<ShowcaseCase, "assetBase"> & {
  format: "life-sketch-showcase-v1";
  assets: AssetRecord[];
};
const digest = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");
function relativePath(path: string) {
  fail(
    typeof path === "string" &&
      !!path &&
      !isAbsolute(path) &&
      !path.includes("\\") &&
      !path.split("/").some((part) => part === ".." || part === "." || !part),
    "案例素材路径无效",
  );
  return path;
}
function within(root: string, path: string) {
  const result = resolve(root, relativePath(path));
  fail(result.startsWith(resolve(root) + sep), "案例素材路径无效");
  if (existsSync(result))
    fail(
      realpathSync(result).startsWith(realpathSync(root) + sep),
      "案例素材路径无效",
    );
  return result;
}

/** Immutable case files live outside editable projects; only clone creates a writable project. */
export class Showcase {
  readonly root: string;
  readonly dataRoot: string;
  constructor(
    readonly store: Store,
    readonly sources = defaultSources,
  ) {
    this.dataRoot = resolve(store.root, "..");
    this.root = resolve(this.dataRoot, "showcase");
  }
  private source(id: string) {
    const source = this.sources.find((item) => item.id === id);
    if (!source) throw new StudioError(404, "完整案例不存在");
    return source;
  }
  private dir(id: string) {
    this.source(id);
    return resolve(this.root, id);
  }
  private ensure(id: string): StoredCase {
    const source = this.source(id);
    const finalDir = this.dir(id),
      manifestPath = resolve(finalDir, "case.json");
    if (existsSync(manifestPath)) {
      const stored = JSON.parse(
        readFileSync(manifestPath, "utf8"),
      ) as StoredCase;
      fail(
        stored.format === "life-sketch-showcase-v1" && stored.id === id,
        "案例记录格式无效",
        409,
      );
      fail(
        stored.assets.every(
          (asset) =>
            existsSync(within(finalDir, asset.path)) &&
            statSync(within(finalDir, asset.path)).size === asset.bytes,
        ),
        "完整案例素材缺失，请从本机验收档案重新准备",
        409,
      );
      return stored;
    }
    const snapshotPath = within(this.dataRoot, source.snapshot);
    fail(existsSync(snapshotPath), "本机尚未准备此完整案例", 404);
    const snapshot = readFileSync(snapshotPath);
    const project = JSON.parse(snapshot.toString("utf8")) as Project;
    fail(
      project.story?.confirmed &&
        project.storyboard?.scenes.length &&
        project.firstConfirmed &&
        project.video &&
        project.video.visualVersion === project.visualVersion &&
        project.video.timelineVersion === project.timelineVersion &&
        project.storyboard.scenes.every(
          (scene) => scene.status === "ready" && !!scene.master,
        ),
      "案例必须来自完整且版本一致的已完成档案",
      409,
    );
    const verification = project.video.verification as
      | Record<string, unknown>
      | undefined;
    // A silent film has no audio stream; a film with background music has
    // exactly one (AAC), and both the video and its settings must say so.
    const withMusic = project.video.audio === true;
    const audioStreams = withMusic ? 1 : 0;
    fail(
      verification?.fullDecode === true &&
        verification.width === 1080 &&
        verification.height === 1440 &&
        verification.fps === 30 &&
        verification.audioStreams === audioStreams &&
        (!withMusic ||
          (verification.audioCodec === "aac" &&
            !!project.settings.music?.track)),
      "案例缺少完整影片验证记录",
      409,
    );
    const verificationPath = within(this.dataRoot, source.verification);
    fail(existsSync(verificationPath), "案例缺少独立影片验证档案", 409);
    const verifiedFile = JSON.parse(readFileSync(verificationPath, "utf8"));
    const videoHash = verifiedFile.videoSha256 ?? verifiedFile.downloadSha256;
    fail(
      typeof videoHash === "string" && /^[a-f0-9]{64}$/.test(videoHash),
      "案例缺少影片校验值",
      409,
    );
    const sourceDir = this.store.dir(project.id);
    const files = new Map<string, string | undefined>();
    for (const photo of project.photos) {
      files.set(photo.original, undefined);
      files.set(photo.thumbnail, undefined);
    }
    for (const scene of project.storyboard.scenes)
      files.set(scene.master!.path, scene.master!.hash);
    for (const character of project.visual.characters)
      if (character.reference)
        files.set(character.reference.path, character.reference.hash);
    files.set(project.video.path, videoHash);
    for (const task of project.tasks)
      for (const ref of task.references)
        if (existsSync(within(sourceDir, ref.path)))
          if (!files.has(ref.path)) files.set(ref.path, undefined);
    mkdirSync(this.root, { recursive: true });
    const temporary = resolve(this.root, `.preparing-${id}-${randomUUID()}`);
    mkdirSync(temporary, { recursive: true });
    try {
      const assets: AssetRecord[] = [];
      for (const [path, expectedHash] of files) {
        const input = within(sourceDir, path);
        fail(existsSync(input), "案例原始素材缺失", 409);
        const bytes = readFileSync(input),
          sha256 = digest(bytes);
        if (expectedHash)
          fail(sha256 === expectedHash, "案例素材与验收档案不一致", 409);
        const output = within(temporary, path);
        mkdirSync(dirname(output), { recursive: true });
        copyFileSync(input, output);
        assets.push({ path, sha256, bytes: bytes.length });
      }
      // Historic changes belong to the source run. The fixed finished case has no pending changes.
      delete project.lastChange;
      delete project.job;
      // GIF/cover exports are derived files that are not frozen with the case.
      delete project.exports;
      project.archives = [];
      const stored: StoredCase = {
        format: "life-sketch-showcase-v1",
        id,
        title: source.title,
        description: source.description,
        styleLabel: source.styleLabel,
        transitionLabel: source.transitionLabel,
        ...(source.storyId ? { storyId: source.storyId } : {}),
        ...(source.credit ? { credit: source.credit } : {}),
        project,
        assets,
        verified: {
          source:
            project.settings.mode === "api"
              ? "real-api-production"
              : "real-agent-production",
          width: 1080,
          height: 1440,
          fps: 30,
          audioStreams,
          fullDecode: true,
          capturedAt: new Date().toISOString(),
          sourceSnapshotHash: digest(snapshot),
        },
      };
      writeFileSync(
        resolve(temporary, "case.json"),
        JSON.stringify(stored, null, 2),
      );
      renameSync(temporary, finalDir);
      return stored;
    } catch (error) {
      rmSync(temporary, { recursive: true, force: true });
      throw error;
    }
  }
  get(id: string): ShowcaseCase {
    const { format, assets, ...item } = this.ensure(id);
    // Story grouping and photo credit are presentation metadata: cases frozen
    // before these fields existed take them from the source list.
    const source = this.source(id);
    const storyId = item.storyId ?? source.storyId;
    const credit = item.credit ?? source.credit;
    return {
      ...item,
      ...(storyId ? { storyId } : {}),
      ...(credit ? { credit } : {}),
      assetBase: `/showcase/${id}/`,
    };
  }
  list(): ShowcaseResponse {
    const cases: ShowcaseCase[] = [],
      unavailable: ShowcaseResponse["unavailable"] = [];
    for (const source of this.sources)
      try {
        cases.push(this.get(source.id));
      } catch (error) {
        unavailable.push({
          id: source.id,
          title: source.title,
          message:
            error instanceof StudioError
              ? error.message
              : "案例资料暂时不可读取",
        });
      }
    return { cases, boundaries: showcaseBoundaries, unavailable };
  }
  assetPath(id: string, path: string) {
    const item = this.ensure(id);
    fail(
      item.assets.some((asset) => asset.path === path),
      "案例素材不存在",
      404,
    );
    return within(this.dir(id), path);
  }
  /** "名称", then "名称 2", "名称 3", … so every copy is distinguishable. */
  private uniqueName(requested: string) {
    const base = requested.trim().slice(0, 120);
    const taken = new Set(this.store.list().map((p) => p.name));
    if (!taken.has(base)) return base;
    for (let n = 2; ; n++) {
      const suffix = ` ${n}`;
      const candidate = `${base.slice(0, 120 - suffix.length).trimEnd()}${suffix}`;
      if (!taken.has(candidate)) return candidate;
    }
  }
  clone(id: string, name?: unknown): Project {
    const item = this.ensure(id);
    fail(
      name === undefined || typeof name === "string",
      "演示副本名称必须为文字",
    );
    const created = this.store.create(
      this.uniqueName(
        typeof name === "string" && name.trim()
          ? name
          : `${item.title} · 演示副本`,
      ),
    );
    try {
      for (const asset of item.assets) {
        const source = this.assetPath(id, asset.path),
          bytes = readFileSync(source);
        fail(
          digest(bytes) === asset.sha256,
          "固定案例素材已变化，不能制作副本",
          409,
        );
        const destination = this.store.path(created.id, asset.path);
        mkdirSync(dirname(destination), { recursive: true });
        copyFileSync(source, destination);
      }
      const project = structuredClone(item.project);
      project.id = created.id;
      project.name = created.name;
      project.createdAt = created.createdAt;
      project.updatedAt = created.updatedAt;
      project.revision = 1;
      project.tasks = project.tasks.map((task) => ({
        ...task,
        projectId: created.id,
      }));
      project.archives = [];
      delete project.lastChange;
      delete project.job;
      // A demo copy never chains paid generation on its own: the person turns
      // one-click mode back on if they want it for their edits.
      if (project.settings.autopilot) project.settings.autopilot = false;
      project.logs = [
        {
          at: new Date().toISOString(),
          message: `创建自固定完整案例“${item.title}”；复用已有插画和影片，尚未发起新的生成。`,
        },
      ];
      project.demo = {
        sourceCaseId: id,
        sourceTitle: item.title,
        createdAt: created.createdAt,
      };
      return this.store.save(project);
    } catch (error) {
      this.store.delete(created.id);
      throw error;
    }
  }
}
