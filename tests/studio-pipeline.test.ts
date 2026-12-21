import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import sharp from "sharp";
import { Store } from "../studio/store";
import { Studio, type StudioOptions } from "../studio/service";
import type {
  Providers,
  ImageTask,
  Job,
  Project,
  MusicCatalog,
} from "../studio/types";

const photo = await sharp({
  create: { width: 600, height: 800, channels: 3, background: "#60a8c0" },
})
  .jpeg()
  .toBuffer();
const master = await sharp({
  create: { width: 768, height: 1024, channels: 3, background: "#fff7e9" },
})
  .png()
  .toBuffer();
const pageFor = (id: string) =>
  sharp(master)
    .composite([
      {
        input: Buffer.from(
          `<svg width="768" height="1024"><text x="25" y="80" font-size="15">${id.replace(/[^a-zA-Z0-9_-]/g, "")}</text></svg>`,
        ),
      },
    ])
    .png()
    .toBuffer();
const file = () => ({ name: "photo.jpg", data: photo.toString("base64") });
const music: MusicCatalog = {
  tracks: [
    { id: "calm", name: "安静", mood: "轻柔", file: "calm.m4a", duration: 60 },
    { id: "warm", name: "温暖", mood: "怀旧", file: "warm.m4a", duration: 60 },
  ],
  file: () => undefined,
};
const texts = [
  "走到湖边。",
  "看见树影。",
  "风吹过来。",
  "坐一会儿。",
  "带着宁静离开。",
];
const providerError = (message: string, uncertain = false) =>
  Object.assign(new Error(message), { name: "ProviderError", uncertain });

type Options = {
  pages?: number;
  image?: (task: ImageTask, signal: AbortSignal) => Promise<Buffer>;
  story?: Providers["story"];
  studio?: StudioOptions;
  render?: ConstructorParameters<typeof Studio>[2];
  skipToBoard?: boolean;
  people?: boolean;
};
async function make(t: test.TestContext, options: Options = {}) {
  const root = mkdtempSync(resolve(tmpdir(), "life-sketch-pipeline-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const pages = options.pages ?? 3;
  const providers: Providers = {
    config: () => ({ text: { ready: true }, image: { ready: true } }),
    observe: async (p) =>
      p.photos.map((ph) => ({
        photoId: ph.id,
        visible: "树和湖水",
        uncertain: "",
      })),
    story:
      options.story ??
      (async () => ({
        title: "湖边",
        summary: "看风景。",
        body: "走到湖边。",
      })),
    storyboard: async (p) => ({
      scenes: texts.slice(0, pages).map((text) => ({
        text,
        visual: "湖水与树影",
        photoIds: p.photos.map((ph) => ph.id),
        characterIds: options.people ? ["person-1"] : [],
        duration: 5,
      })),
      unusedPhotos: [],
      visual: {
        characters: options.people
          ? [
              {
                id: "person-1",
                name: "照片人物",
                photoIds: p.photos.map((ph) => ph.id),
                appearance: "短发",
                clothing: "蓝衣",
                uncertain: "",
              },
            ]
          : [],
        locations: [],
        objects: [],
      },
    }),
    image: async (task, _dir, signal) =>
      options.image ? options.image(task, signal) : pageFor(task.sceneId!),
  };
  const store = new Store(resolve(root, "projects"));
  const app = new Studio(
    store,
    providers,
    options.render ?? (async () => ({ path: "videos/fake.mp4", duration: 15 })),
    process.cwd(),
    { music, ...options.studio },
  );
  let p = store.create("流程测试");
  if (options.skipToBoard !== false) {
    p = await app.addPhotos(p.id, [file()]);
    app.generateStory(p.id);
    await idle(app, p.id);
    app.confirmStory(p.id);
    app.generateBoard(p.id);
    await idle(app, p.id);
  }
  return { app, store, id: p.id };
}
async function idle(app: Studio, id: string) {
  for (let i = 0; i < 3000; i++) {
    const p = app.get(id);
    if (p.job?.status !== "running" && !app.active.has(id)) return p;
    await new Promise((r) => setTimeout(r, 2));
  }
  throw Error("任务未结束");
}
async function until(
  app: Studio,
  id: string,
  done: (p: Project) => boolean,
  label: string,
) {
  for (let i = 0; i < 3000; i++) {
    const p = app.get(id);
    if (done(p)) return p;
    await new Promise((r) => setTimeout(r, 2));
  }
  throw Error(`等待超时：${label}`);
}
async function firstConfirmed(app: Studio, id: string) {
  app.generateFirst(id);
  await idle(app, id);
  app.confirmFirst(id);
}

test("story job exposes stage checklist, streamed partial (last 1200 chars) and attempts", async (t) => {
  let during: Job | undefined;
  let appRef: Studio, idRef: string;
  const { app, id } = await make(t, {
    skipToBoard: false,
    story: async (_p, _signal, hooks) => {
      hooks?.onAttempt?.(1);
      hooks?.onPartial?.("湖".repeat(1500) + "结尾");
      hooks?.onAttempt?.(2, "JSON 无法解析");
      during = structuredClone(appRef.get(idRef).job);
      // Hooks must never break the provider even after the job ends.
      return { title: "湖边", summary: "看风景。", body: "走到湖边。" };
    },
  });
  appRef = app;
  idRef = id;
  await app.addPhotos(id, [file()]);
  const started = app.generateStory(id);
  assert.deepEqual(
    started.job!.stages!.map((s) => [s.label, s.status]),
    [
      ["读取照片观察", "pending"],
      ["撰写故事", "pending"],
      ["校验格式", "pending"],
    ],
  );
  const p = await idle(app, id);
  assert.ok(during);
  assert.deepEqual(
    during.stages!.map((s) => s.status),
    ["done", "running", "pending"],
  );
  assert.equal(during.attempt, 2);
  assert.match(during.message, /第 2\/3 次尝试/);
  // A retry attempt clears the stale preview of the rejected output.
  assert.equal(during.partial, undefined);
  assert.equal(p.job!.status, "completed");
  assert.deepEqual(
    p.job!.stages!.map((s) => s.status),
    ["done", "done", "done"],
  );
});

test("streamed partial keeps only the last 1200 characters", async (t) => {
  let during: Job | undefined;
  let appRef: Studio, idRef: string;
  const { app, id } = await make(t, {
    skipToBoard: false,
    story: async (_p, _signal, hooks) => {
      hooks?.onAttempt?.(1);
      hooks?.onPartial?.("湖".repeat(1500) + "结尾");
      during = structuredClone(appRef.get(idRef).job);
      return { title: "湖边", summary: "看风景。", body: "走到湖边。" };
    },
  });
  appRef = app;
  idRef = id;
  await app.addPhotos(id, [file()]);
  app.generateStory(id);
  await idle(app, id);
  assert.equal(during!.partial!.length, 1200);
  assert.ok(during!.partial!.endsWith("结尾"));
  assert.equal(during!.attempt, 1);
});

test("failed jobs mark the running stage failed; storyboard and render have stages", async (t) => {
  const seen: Project["settings"][] = [];
  const { app, id } = await make(t, {
    render: async ({ project, onProgress }) => {
      seen.push(structuredClone(project.settings));
      onProgress(0.5);
      onProgress(0.97);
      return {
        path: "videos/fake.mp4",
        duration: 15,
        audio: true,
        aspect: "9:16",
      };
    },
  });
  let p = app.get(id);
  assert.equal(p.job!.kind, "storyboard");
  assert.deepEqual(
    p.job!.stages!.map((s) => [s.label, s.status]),
    [
      ["规划视觉设定与分镜", "done"],
      ["校验分镜", "done"],
    ],
  );
  await firstConfirmed(app, id);
  app.generateImages(id);
  await idle(app, id);
  app.settings(id, { aspect: "9:16", music: { track: "calm", volume: 0.4 } });
  const started = app.renderVideo(id);
  assert.deepEqual(
    started.job!.stages!.map((s) => s.label),
    ["准备素材", "合成画面", "编码检查"],
  );
  p = await idle(app, id);
  assert.equal(p.job!.status, "completed");
  assert.deepEqual(seen[0].music, { track: "calm", volume: 0.4 });
  assert.equal(seen[0].aspect, "9:16");
  assert.equal(p.video!.audio, true);
  assert.equal(p.video!.aspect, "9:16");
  assert.deepEqual(
    p.job!.stages!.map((s) => s.status),
    ["done", "done", "done"],
  );

  // An invalid board fails in the validation stage.
  const bad = await make(t, { pages: 1 });
  bad.app.providers.storyboard = async () => ({ scenes: [] });
  bad.app.generateBoard(bad.id);
  const failed = await idle(bad.app, bad.id);
  assert.equal(failed.job!.status, "failed");
  assert.deepEqual(
    failed.job!.stages!.map((s) => s.status),
    ["done", "failed"],
  );
});

test("remaining pages run in parallel up to the concurrency limit, in storyboard order", async (t) => {
  for (const [limit, expected] of [
    [undefined, 2],
    [3, 3],
    [9, 4],
  ] as const) {
    let active = 0,
      peak = 0;
    const order: string[] = [];
    const { app, id } = await make(t, {
      pages: 5,
      studio: { imageConcurrency: limit },
      image: async (task) => {
        order.push(task.sceneId!);
        active++;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 25));
        active--;
        return pageFor(task.sceneId!);
      },
    });
    await firstConfirmed(app, id);
    order.length = 0;
    peak = 0;
    const started = app.generateImages(id);
    assert.equal(started.job!.stages!.length, 4);
    assert.deepEqual(
      started.job!.stages!.map((s) => s.label),
      ["第 2 页", "第 3 页", "第 4 页", "第 5 页"],
    );
    const p = await idle(app, id);
    assert.equal(p.job!.status, "completed", p.job!.message);
    assert.equal(peak, Math.min(expected, 4), `limit ${limit}`);
    const scenes = p.storyboard!.scenes;
    assert.deepEqual(
      order,
      scenes.slice(1).map((s) => s.id),
    );
    for (const s of scenes) {
      assert.equal(s.status, "ready");
      const task = p.tasks.find(
        (t) => t.sceneId === s.id && t.status === "ready",
      );
      assert.ok(
        task && s.master!.hash === task.hash,
        "master kept on its own page",
      );
    }
    assert.ok(p.job!.stages!.every((s) => s.status === "done"));
    assert.equal(new Set(scenes.map((s) => s.master!.hash)).size, 5);
  }
});

test("IMAGE_CONCURRENCY env is read at call time and clamped", async (t) => {
  const previous = process.env.IMAGE_CONCURRENCY;
  t.after(() => {
    if (previous === undefined) delete process.env.IMAGE_CONCURRENCY;
    else process.env.IMAGE_CONCURRENCY = previous;
  });
  let active = 0,
    peak = 0;
  const { app, id } = await make(t, {
    pages: 5,
    image: async (task) => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 20));
      active--;
      return pageFor(task.sceneId!);
    },
  });
  await firstConfirmed(app, id);
  process.env.IMAGE_CONCURRENCY = "1";
  peak = 0;
  app.generateImages(id);
  await idle(app, id);
  assert.equal(peak, 1);
});

test("explicit page dependencies wait for their reference page even in parallel", async (t) => {
  const starts: string[] = [];
  const finishes: string[] = [];
  const { app, id } = await make(t, {
    pages: 4,
    studio: { imageConcurrency: 4 },
    image: async (task) => {
      starts.push(task.sceneId!);
      await new Promise((r) => setTimeout(r, 15));
      finishes.push(task.sceneId!);
      return pageFor(task.sceneId!);
    },
  });
  let p = app.get(id);
  const [a, b, c, d] = p.storyboard!.scenes;
  c.dependsOn = [b.id];
  app.saveBoard(id, { scenes: p.storyboard!.scenes, unusedPhotos: [] });
  await firstConfirmed(app, id);
  starts.length = 0;
  finishes.length = 0;
  app.generateImages(id);
  p = await idle(app, id);
  assert.equal(p.job!.status, "completed");
  assert.deepEqual(starts.slice(0, 2), [b.id, d.id]);
  assert.ok(finishes.indexOf(b.id) < starts.indexOf(c.id));
  const cTask = p.tasks.find(
    (t) => t.sceneId === c.id && t.status === "ready",
  )!;
  assert.ok(
    cTask.references.some((r) => r.purpose === "page" && r.id === b.id),
  );
  assert.ok(a.id);
});

test("a parallel failure lets the sibling page finish, starts nothing new and leaves nothing running", async (t) => {
  let failId = "";
  const { app, id } = await make(t, {
    pages: 5,
    studio: { imageConcurrency: 2 },
    image: async (task) => {
      if (task.sceneId === failId) {
        await new Promise((r) => setTimeout(r, 5));
        throw providerError("内容审核未通过");
      }
      await new Promise((r) => setTimeout(r, 30));
      return pageFor(task.sceneId!);
    },
  });
  await firstConfirmed(app, id);
  failId = app.get(id).storyboard!.scenes[1].id;
  app.generateImages(id);
  const p = await idle(app, id);
  const [, second, third, fourth, fifth] = p.storyboard!.scenes;
  assert.equal(p.job!.status, "failed");
  assert.match(p.job!.message, /内容审核未通过/);
  assert.equal(second.status, "failed");
  assert.equal(
    third.status,
    "ready",
    "in-flight sibling keeps its paid result",
  );
  assert.equal(fourth.status, "pending");
  assert.equal(fifth.status, "pending");
  assert.ok(!p.tasks.some((t) => t.status === "running"));
  assert.ok(!p.job!.stages!.some((s) => s.status === "running"));
  assert.equal(
    p.job!.stages!.find((s) => s.key === second.id)!.status,
    "failed",
  );
});

test("cancelling parallel pages marks every in-flight task uncertain and discards late results", async (t) => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let entered = 0,
    hold = false;
  const { app, id } = await make(t, {
    pages: 4,
    studio: { imageConcurrency: 2 },
    image: async (task) => {
      if (hold) {
        entered++;
        await gate;
      }
      return pageFor(task.sceneId!);
    },
  });
  await firstConfirmed(app, id);
  hold = true;
  app.generateImages(id);
  await until(app, id, () => entered === 2, "two pages in flight");
  app.cancel(id);
  release();
  await new Promise((r) => setTimeout(r, 40));
  const p = app.get(id);
  assert.equal(p.job!.status, "cancelled");
  const scenes = p.storyboard!.scenes;
  assert.equal(scenes[1].status, "uncertain");
  assert.equal(scenes[2].status, "uncertain");
  assert.equal(scenes[1].master, undefined);
  assert.equal(scenes[2].master, undefined);
  assert.equal(scenes[3].status, "pending");
  assert.equal(p.tasks.filter((t) => t.status === "uncertain").length, 2);
  assert.ok(!p.job!.stages!.some((s) => s.status === "running"));
  await assert.doesNotReject(
    (app as unknown as { queue: Promise<unknown> }).queue,
  );
});

test("settings PATCH validates autopilot/aspect/music; music and aspect invalidate only the video", async (t) => {
  const { app, id } = await make(t);
  await firstConfirmed(app, id);
  app.generateImages(id);
  await idle(app, id);
  app.renderVideo(id);
  let p = await idle(app, id);
  assert.ok(p.video);
  const masters = p.storyboard!.scenes.map((s) => s.master!.hash);
  const { visualVersion, timelineVersion, firstConfirmed: confirmed } = p;

  assert.throws(() => app.settings(id, { autopilot: "yes" }), /一键模式/);
  assert.throws(() => app.settings(id, { aspect: "16:9" }), /画幅/);
  assert.throws(
    () => app.settings(id, { music: { track: "nope" } }),
    /背景音乐不存在/,
  );
  assert.throws(() => app.settings(id, { music: { volume: 1.5 } }), /音量/);
  assert.throws(() => app.settings(id, { music: { volume: "loud" } }), /音量/);
  assert.throws(() => app.settings(id, { music: "calm" }), /背景音乐设置/);
  assert.ok(app.get(id).video, "invalid input changes nothing");

  // Defaults and no-op values keep the video.
  p = app.settings(id, { aspect: "3:4", autopilot: false });
  p = app.settings(id, { music: { track: null, volume: 0.2 } });
  assert.ok(p.video, "volume without a track does not change the video");
  assert.deepEqual(p.settings.music, { track: null, volume: 0.2 });
  assert.equal(p.timelineVersion, timelineVersion);

  p = app.settings(id, { music: { track: "calm" } });
  assert.deepEqual(p.settings.music, { track: "calm", volume: 0.2 });
  assert.equal(p.video, undefined);
  assert.equal(p.timelineVersion, timelineVersion + 1);
  assert.equal(p.visualVersion, visualVersion);
  assert.deepEqual(p.firstConfirmed, confirmed);
  assert.deepEqual(
    p.storyboard!.scenes.map((s) => s.master!.hash),
    masters,
  );
  assert.ok(p.storyboard!.scenes.every((s) => s.status === "ready"));
  assert.match(p.lastChange!.reason, /背景音乐/);

  app.renderVideo(id);
  p = await idle(app, id);
  assert.ok(p.video);
  p = app.settings(id, { music: { volume: 0.9 } });
  assert.equal(p.video, undefined, "volume change with a track re-renders");
  app.renderVideo(id);
  await idle(app, id);
  p = app.settings(id, { aspect: "9:16" });
  assert.equal(p.settings.aspect, "9:16");
  assert.equal(p.video, undefined);
  assert.deepEqual(
    p.storyboard!.scenes.map((s) => s.master!.hash),
    masters,
  );
  p = app.settings(id, { autopilot: true });
  assert.equal(p.settings.autopilot, true);
});

test("output-only settings do not cancel running image work", async (t) => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let entered = false;
  const { app, id } = await make(t, {
    image: async (task) => {
      entered = true;
      await gate;
      return pageFor(task.sceneId!);
    },
  });
  app.generateFirst(id);
  await until(app, id, () => entered, "first page in flight");
  const p = app.settings(id, {
    music: { track: "warm", volume: 0.5 },
    aspect: "9:16",
  });
  assert.equal(p.job!.status, "running");
  release();
  const done = await idle(app, id);
  assert.equal(done.job!.status, "completed");
  assert.ok(done.storyboard!.scenes[0].master);
  assert.deepEqual(done.settings.music, { track: "warm", volume: 0.5 });
  assert.equal(done.settings.aspect, "9:16");
});

test("autopilot chains automatic steps and stops at both confirmation points", async (t) => {
  const { app, id } = await make(t, { skipToBoard: false, pages: 3 });
  let p = app.settings(id, { autopilot: true });
  assert.equal(p.job, undefined, "nothing to do without photos");
  p = await app.addPhotos(id, [file()]);
  assert.equal(p.job?.kind, "story");
  assert.equal(p.job?.status, "running");
  p = await idle(app, id);
  assert.equal(p.job!.kind, "story");
  assert.equal(p.story!.confirmed, false, "story confirmation stays manual");
  assert.equal(p.storyboard, undefined);

  p = app.confirmStory(id);
  assert.equal(p.job?.kind, "storyboard");
  p = await until(
    app,
    id,
    (q) => q.job?.kind === "first" && q.job.status !== "running",
    "first page",
  );
  assert.equal(p.job!.status, "completed");
  assert.ok(p.storyboard!.scenes[0].master);
  assert.equal(
    p.firstConfirmed,
    undefined,
    "first-page confirmation stays manual",
  );
  assert.ok(p.storyboard!.scenes.slice(1).every((s) => !s.master));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(app.get(id).job!.kind, "first");

  p = app.confirmFirst(id);
  assert.equal(p.job?.kind, "images");
  p = await until(app, id, (q) => !!q.video, "video");
  assert.equal(p.job!.kind, "render");
  assert.ok(p.storyboard!.scenes.every((s) => s.status === "ready"));
  await new Promise((r) => setTimeout(r, 20));
  p = app.get(id);
  assert.equal(p.job!.kind, "render", "chain ends once the video is current");
  assert.equal(p.job!.status, "completed");
});

test("autopilot stops the chain on failure with a clear message", async (t) => {
  const { app, id } = await make(t, {
    image: async () => {
      throw providerError("图片服务额度不足");
    },
  });
  app.settings(id, { autopilot: true });
  // Enabling autopilot on a planned board starts the first page right away.
  const p = await until(
    app,
    id,
    (q) => q.job?.kind === "first" && q.job.status !== "running",
    "first page failure",
  );
  assert.equal(p.job!.status, "failed");
  assert.match(p.job!.message, /图片服务额度不足/);
  assert.match(p.job!.message, /一键模式已暂停/);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(app.get(id).job!.status, "failed", "no automatic retry loop");
});

test("autopilot stays off by default and agent mode stops before images", async (t) => {
  const { app, id } = await make(t);
  let p = app.get(id);
  assert.equal(p.settings.autopilot, undefined);
  assert.equal(p.job!.kind, "storyboard", "no automatic first page by default");
  app.settings(id, { mode: "agent" });
  p = app.settings(id, { autopilot: true });
  assert.notEqual(p.job?.status, "running");
  assert.equal(app.active.has(id), false);
});

test("autopilot never re-sends a failed or billing-uncertain image call", async (t) => {
  const calls: Record<string, number> = {};
  let failId = "",
    uncertainId = "",
    broken = true;
  const { app, id } = await make(t, {
    pages: 3,
    studio: { imageConcurrency: 2 },
    image: async (task) => {
      calls[task.sceneId!] = (calls[task.sceneId!] || 0) + 1;
      if (broken && task.sceneId === failId) throw providerError("审核未通过");
      if (broken && task.sceneId === uncertainId)
        throw providerError("请求超时", true);
      return pageFor(task.sceneId!);
    },
  });
  await firstConfirmed(app, id);
  const scenes = app.get(id).storyboard!.scenes;
  failId = scenes[1].id;
  uncertainId = scenes[2].id;
  let p = app.settings(id, { autopilot: true });
  assert.equal(p.job?.kind, "images");
  p = await idle(app, id);
  assert.equal(p.job!.status, "failed");
  assert.deepEqual(
    p.storyboard!.scenes.map((s) => s.status),
    ["ready", "failed", "uncertain"],
  );
  assert.equal(calls[uncertainId], 1);

  // Re-enabling autopilot does not resend anything.
  app.settings(id, { autopilot: false });
  p = app.settings(id, { autopilot: true });
  assert.notEqual(p.job?.status, "running");
  assert.equal(app.active.has(id), false);

  // A manual retry of the failed page completes but must not chain into an
  // automatic images job that would re-send the uncertain page.
  broken = false;
  app.retry(id, failId);
  p = await idle(app, id);
  await new Promise((r) => setTimeout(r, 30));
  p = await idle(app, id);
  assert.equal(p.job!.kind, "retry");
  assert.equal(p.job!.status, "completed");
  assert.equal(calls[uncertainId], 1, "uncertain page sent only once");
  assert.equal(calls[failId], 2);
  assert.equal(p.storyboard!.scenes[2].status, "uncertain");
  assert.equal(p.video, undefined);

  // Once the user retries the uncertain page too, autopilot renders.
  app.retry(id, uncertainId);
  p = await until(app, id, (q) => !!q.video, "render after manual retries");
  assert.equal(p.job!.kind, "render");
  assert.equal(calls[uncertainId], 2);
});

test("an output-only settings change that drops the video bumps revision when idle", async (t) => {
  const { app, id } = await make(t);
  const before = app.get(id);
  let p = app.settings(id, { autopilot: false });
  assert.equal(p.revision, before.revision, "autopilot toggle stays revision-free");
  p = app.settings(id, { aspect: "9:16" });
  assert.equal(p.timelineVersion, before.timelineVersion + 1);
  assert.equal(p.revision, before.revision + 1);
  p = app.settings(id, { aspect: "9:16" });
  assert.equal(p.revision, before.revision + 1, "unchanged value is a no-op");
});

test("autopilot never re-sends an uncertain character-reference call", async (t) => {
  let references = 0,
    pages = 0;
  const { app, id } = await make(t, {
    people: true,
    image: async (task) => {
      if (task.kind === "character") {
        references++;
        throw providerError("请求超时", true);
      }
      pages++;
      return pageFor(task.sceneId!);
    },
  });
  let p = app.settings(id, { autopilot: true });
  assert.equal(p.job?.kind, "first");
  p = await idle(app, id);
  assert.equal(p.job!.status, "failed");
  assert.equal(references, 1);
  assert.ok(p.tasks.some((t) => t.kind === "character" && t.status === "uncertain"));
  app.settings(id, { autopilot: false });
  p = app.settings(id, { autopilot: true });
  assert.notEqual(p.job?.status, "running");
  await new Promise((r) => setTimeout(r, 30));
  p = await idle(app, id);
  assert.equal(p.job!.kind, "first", "no new automatic first-page job");
  assert.equal(references, 1, "uncertain reference sent only once");
  assert.equal(pages, 0);
});
