import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import sharp from "sharp";
import { Store } from "../studio/store";
import { Studio } from "../studio/service";
import { createAgentPackage } from "../studio/agent-package";
import { unzipSync, strFromU8 } from "fflate";
import type { Providers, Project, ImageTask } from "../studio/types";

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
const master2 = await sharp({
  create: { width: 768, height: 1024, channels: 3, background: "#f1f7ed" },
})
  .png()
  .toBuffer();
const roleMaster = await sharp({
  create: { width: 512, height: 512, channels: 3, background: "#fff0c9" },
})
  .png()
  .toBuffer();
const uniquePage = async (id: string) =>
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
const file = (data = photo, name = "photo.jpg") => ({
  name,
  data: data.toString("base64"),
});
async function setup(
  t: test.TestContext,
  options: {
    people?: boolean;
    image?: (task: ImageTask, signal: AbortSignal) => Promise<Buffer>;
  } = {},
) {
  const root = mkdtempSync(resolve(tmpdir(), "life-sketch-service-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  let calls = 0;
  const providers: Providers = {
    config: () => ({ text: { ready: true }, image: { ready: true } }),
    observe: async (p) =>
      p.photos.map((ph) => ({
        photoId: ph.id,
        visible: "树和湖水",
        uncertain: "地点未知",
      })),
    story: async () => ({
      title: "湖边",
      summary: "看看风景。",
      body: "走到湖边。看见树影。带着宁静离开。",
    }),
    storyboard: async (p) => ({
      scenes: [0, 1, 2].map((_, i) => ({
        text: ["走到湖边。", "看见树影。", "带着宁静离开。"][i],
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
        locations: ["湖边"],
        objects: ["树"],
        notes: "",
      },
    }),
    image: async (task, _dir, signal) => {
      calls++;
      return options.image
        ? options.image(task, signal)
        : task.kind === "character"
          ? roleMaster
          : uniquePage(task.sceneId!);
    },
  };
  const store = new Store(resolve(root, "projects"));
  const app = new Studio(store, providers, async () => ({
    path: "video/fake.mp4",
    duration: 15,
  }));
  let p = store.create("测试项目");
  p = await app.addPhotos(p.id, [file()]);
  p = app.generateStory(p.id);
  await finished(app, p.id);
  p = app.confirmStory(p.id);
  app.generateBoard(p.id);
  await finished(app, p.id);
  return { app, store, id: p.id, calls: () => calls };
}
async function finished(app: Studio, id: string) {
  for (let count = 0; count < 2000; count++) {
    const p = app.get(id);
    if (p.job?.status !== "running") return p;
    await new Promise((r) => setTimeout(r, 2));
  }
  throw Error("任务未结束");
}
const bundle = async (app: Studio, id: string) => {
  const { project, tasks } = app.agentTasks(id);
  const files = unzipSync(
    await createAgentPackage({ project, projectDir: app.store.dir(id), tasks }),
  );
  return JSON.parse(strFromU8(files["manifest.json"]));
};

test("story/first-page gates, project isolation, photo ordering and actual content validation", async (t) => {
  const { app, store, id, calls } = await setup(t);
  const p = app.get(id);
  assert.equal(p.story!.confirmed, true);
  assert.equal(p.visual.characters.length, 0);
  assert.throws(() => app.generateImages(id), /先确认当前首图/);
  assert.equal(calls(), 0);
  await assert.rejects(() =>
    app.addPhotos(id, [file(Buffer.from("not an image"), "pretend.png")]),
  );
  const second = store.create("另一个项目");
  assert.notEqual(second.id, id);
  assert.deepEqual(second.photos, []);
  app.saveStory(id, { title: "修改", summary: "简介", body: "修改过的正文。" });
  assert.throws(() => app.generateFirst(id), /先确认当前故事/);
  assert.equal(app.get(id).storyboard, undefined);
  assert.ok(app.get(id).archives.length > 0);
});

test("first-page approval precedes remaining calls; duration and transition reuse masters", async (t) => {
  const { app, id, calls } = await setup(t);
  app.generateFirst(id);
  let p = await finished(app, id);
  assert.equal(calls(), 1);
  assert.equal(p.storyboard!.scenes.filter((s) => s.master).length, 1);
  assert.throws(() => app.generateImages(id), /先确认当前首图/);
  app.confirmFirst(id);
  app.generateImages(id);
  p = await finished(app, id);
  assert.equal(calls(), 3);
  const original = p.storyboard!.scenes.map((s) => s.master!.hash);
  const visualVersion = p.visualVersion;
  const scenes = p.storyboard!.scenes.map((s, i) => ({
    ...s,
    duration: i ? s.duration : 8,
  }));
  p = app.saveBoard(id, { scenes, unusedPhotos: [] });
  assert.deepEqual(
    p.storyboard!.scenes.map((s) => s.master!.hash),
    original,
  );
  assert.equal(p.visualVersion, visualVersion);
  p = app.settings(id, { transition: "page-flip" });
  assert.deepEqual(
    p.storyboard!.scenes.map((s) => s.master!.hash),
    original,
  );
  assert.equal(calls(), 3);
  assert.ok(p.firstConfirmed);
});

test("single-page edits invalidate exactly their explicit dependants; timing after invalidation is safe", async (t) => {
  const { app, id } = await setup(t);
  let p = app.get(id);
  const [first, second, third] = p.storyboard!.scenes;
  second.dependsOn = [first.id];
  third.dependsOn = [second.id];
  app.saveBoard(id, { scenes: p.storyboard!.scenes, unusedPhotos: [] });
  app.generateFirst(id);
  await finished(app, id);
  app.confirmFirst(id);
  app.generateImages(id);
  p = await finished(app, id);
  const hash1 = p.storyboard!.scenes[0].master!.hash;
  const scenes = p.storyboard!.scenes.map((s) => ({ ...s }));
  scenes[1].text = "树影在水中。";
  p = app.saveBoard(id, { scenes, unusedPhotos: [] });
  assert.equal(p.storyboard!.scenes[0].master!.hash, hash1);
  assert.equal(p.storyboard!.scenes[1].master, undefined);
  assert.equal(p.storyboard!.scenes[2].master, undefined);
  assert.deepEqual(
    new Set(p.lastChange!.affected),
    new Set([second.id, third.id]),
  );
  p = app.saveBoard(id, {
    scenes: p.storyboard!.scenes.map((s) => ({ ...s, duration: 7 })),
    unusedPhotos: [],
  });
  assert.equal(p.storyboard!.scenes[0].master!.hash, hash1);
  assert.ok(p.firstConfirmed);
});

test("API partial failure keeps completed pages, manual retry succeeds and scene replacement retains task record", async (t) => {
  let remainingFailures = 1;
  const { app, id } = await setup(t, {
    image: async (task) => {
      if (
        task.sceneId &&
        app.get(id).storyboard!.scenes[1].id === task.sceneId &&
        remainingFailures-- > 0
      )
        throw Error("network interruption");
      return uniquePage(task.sceneId!);
    },
  });
  app.generateFirst(id);
  await finished(app, id);
  app.confirmFirst(id);
  app.generateImages(id);
  let p = await finished(app, id);
  assert.equal(p.job!.status, "failed");
  assert.equal(p.storyboard!.scenes[0].status, "ready");
  assert.equal(p.storyboard!.scenes[1].status, "uncertain");
  app.retry(id, p.storyboard!.scenes[1].id, "保留湖水");
  p = await finished(app, id);
  assert.equal(p.storyboard!.scenes[1].status, "ready");
  assert.equal(p.storyboard!.scenes[0].status, "ready");
  const sid = p.storyboard!.scenes[1].id;
  p = await app.replaceMaster(id, sid, {
    sceneId: sid,
    replace: true,
    file: file(master2, "new.png"),
  });
  assert.equal(
    p.tasks.filter((t) => t.sceneId === sid && t.status === "ready").length,
    1,
  );
  assert.ok(p.storyboard!.scenes[1].master);
  await assert.rejects(
    () =>
      app.replaceMaster(id, sid, {
        sceneId: "wrong",
        replace: true,
        file: file(master2, "new.png"),
      }),
    /明确匹配/,
  );
});

test("cancel rejects stale uncooperative provider output; restart records uncertain tasks", async (t) => {
  let release!: (value: Buffer) => void;
  let entered!: (value: void) => void;
  const started = new Promise<void>((r) => (entered = r));
  const gate = new Promise<Buffer>((r) => (release = r));
  const { app, store, id } = await setup(t, {
    image: async () => {
      entered();
      return gate;
    },
  });
  app.generateFirst(id);
  await started;
  app.cancel(id);
  release(master);
  await new Promise((r) => setTimeout(r, 30));
  let p = app.get(id);
  assert.equal(p.job!.status, "cancelled");
  assert.equal(p.storyboard!.scenes[0].master, undefined);
  p.job!.status = "running";
  p.tasks[0].status = "running";
  store.save(p);
  store.recover();
  p = app.get(id);
  assert.equal(p.job!.status, "interrupted");
  assert.equal(p.tasks[0].status, "uncertain");
});

test("Agent first package, role partial import, duplicate import, remainder, stale/wrong/missing imports", async (t) => {
  const { app, id } = await setup(t, { people: true });
  app.settings(id, { mode: "agent" });
  const first = await bundle(app, id);
  assert.equal(
    first.tasks.filter((x: any) => x.kind === "character").length,
    1,
  );
  assert.equal(first.tasks.filter((x: any) => x.kind === "page").length, 1);
  const role = first.tasks.find((x: any) => x.kind === "character"),
    page = first.tasks.find((x: any) => x.kind === "page");
  let p = await app.importAgent(id, {
    manifest: first,
    files: [{ ...file(roleMaster, `${role.id}.png`), taskId: role.id }],
  });
  assert.ok(p.visual.characters[0].reference);
  assert.equal(p.storyboard!.scenes[0].master, undefined);
  p = await app.importAgent(id, {
    manifest: first,
    files: [file(master, `${page.id}.png`)],
  });
  const masterHash = p.storyboard!.scenes[0].master!.hash;
  const count = p.tasks.length;
  p = await app.importAgent(id, {
    manifest: first,
    files: [file(master, `${page.id}.png`)],
  });
  assert.equal(p.tasks.length, count);
  assert.equal(p.storyboard!.scenes[0].master!.hash, masterHash);
  assert.throws(() => app.renderVideo(id), /先确认当前首图/);
  app.confirmFirst(id);
  const remaining = await bundle(app, id);
  assert.equal(remaining.tasks.length, 2);
  p = await app.importAgent(id, {
    manifest: remaining,
    files: [
      file(
        await uniquePage(remaining.tasks[0].sceneId),
        `${remaining.tasks[0].id}.png`,
      ),
    ],
  });
  assert.equal(p.storyboard!.scenes.filter((s) => s.master).length, 2);
  assert.throws(() => app.renderVideo(id), /仍有页面等待插画/);
  await assert.rejects(
    () =>
      app.importAgent(id, {
        manifest: { ...remaining, projectId: "wrong" },
        files: [file(master, `${remaining.tasks[1].id}.png`)],
      }),
    /另一项目/,
  );
  await assert.rejects(
    () =>
      app.importAgent(id, {
        manifest: remaining,
        files: [file(master, "wrong.png")],
      }),
    /无法匹配/,
  );
  app.settings(id, { style: "ink-wash" });
  await assert.rejects(
    () =>
      app.importAgent(id, {
        manifest: remaining,
        files: [file(master, `${remaining.tasks[1].id}.png`)],
      }),
    /版本已过期/,
  );
});

test("photo IDs survive ordering, supplements version observations and reject invalid sequence/size/count", async (t) => {
  const { app, id } = await setup(t);
  let p = await app.addPhotos(id, [file(photo, "another.jpg")]);
  const ids = p.photos.map((ph) => ph.id);
  const originalPaths = p.photos.map((ph) => ph.original);
  p = app.updatePhotos(id, {
    order: [...ids].reverse(),
    observations: [{ id: ids[0], supplement: "这是公园，不是海边。" }],
  });
  assert.deepEqual(
    p.photos.map((ph) => ph.id),
    [...ids].reverse(),
  );
  assert.deepEqual(
    p.photos.map((ph) => ph.original),
    [...originalPaths].reverse(),
  );
  assert.equal(
    p.photos.find((ph) => ph.id === ids[0])!.supplement,
    "这是公园，不是海边。",
  );
  assert.equal(p.story!.confirmed, false);
  assert.equal(p.storyboard, undefined);
  assert.throws(
    () => app.updatePhotos(id, { order: [ids[0], ids[0]] }),
    /顺序不完整/,
  );
  await assert.rejects(
    () =>
      app.addPhotos(
        id,
        Array.from({ length: 19 }, () => file()),
      ),
    /最多20张/,
  );
  await assert.rejects(
    () =>
      app.addPhotos(id, [
        file(Buffer.alloc(12 * 1024 * 1024 + 1), "large.png"),
      ]),
    /12 MB/,
  );
  p = app.removePhoto(id, ids[0]);
  assert.deepEqual(
    p.photos.map((ph) => ph.id),
    [ids[1]],
  );
});

test("cancelling an image import prevents validated image data from overwriting current project", async (t) => {
  const { app, id } = await setup(t);
  app.settings(id, { mode: "agent" });
  const manifest = await bundle(app, id);
  const importing = app.importAgent(id, {
    manifest,
    files: [file(master, `${manifest.tasks[0].id}.png`)],
  });
  app.cancel(id);
  await assert.rejects(() => importing, /取消或项目已更新/);
  const p = app.get(id);
  assert.equal(p.job!.status, "cancelled");
  assert.equal(p.storyboard!.scenes[0].master, undefined);
});

test("Agent correction invalidates page only and replacing a fixed character invalidates its pages", async (t) => {
  const { app, id } = await setup(t, { people: true });
  let p = app.get(id);
  p.storyboard!.scenes[2].characterIds = [];
  app.saveBoard(id, { scenes: p.storyboard!.scenes, unusedPhotos: [] });
  app.settings(id, { mode: "agent" });
  const first = await bundle(app, id);
  const role = first.tasks.find((t: any) => t.kind === "character"),
    page = first.tasks.find((t: any) => t.kind === "page");
  await app.importAgent(id, {
    manifest: first,
    files: [file(roleMaster, `${role.id}.png`), file(master, `${page.id}.png`)],
  });
  app.confirmFirst(id);
  const rest = await bundle(app, id);
  await app.importAgent(id, {
    manifest: rest,
    files: await Promise.all(
      rest.tasks.map(async (t: any) =>
        file(await uniquePage(t.sceneId), `${t.id}.png`),
      ),
    ),
  });
  p = app.get(id);
  const landscape = p.storyboard!.scenes[2].master!.hash;
  const differentRole = await sharp(roleMaster)
    .tint("#885533")
    .png()
    .toBuffer();
  p = await app.importAgent(id, {
    manifest: first,
    files: [file(differentRole, `${role.id}.png`)],
    replacements: true,
  });
  assert.equal(p.firstConfirmed, undefined);
  assert.equal(p.storyboard!.scenes[0].master, undefined);
  assert.equal(p.storyboard!.scenes[1].master, undefined);
  assert.equal(p.storyboard!.scenes[2].master!.hash, landscape);
  assert.ok(p.visual.characters[0].reference);
  p = app.retry(id, p.storyboard!.scenes[0].id, "请保留蓝色外衣");
  assert.equal(p.storyboard!.scenes[0].correction, "请保留蓝色外衣");
  assert.equal(p.storyboard!.scenes[0].status, "pending");
  assert.notEqual(p.job?.status, "running");
});

test("manual photo corrections survive a fresh group observation and are used to regenerate story", async (t) => {
  const { app, id } = await setup(t);
  const first = app.get(id).photos[0];
  app.updatePhotos(id, {
    observations: [
      {
        id: first.id,
        visible: "用户确认：这是街边铜像。",
        uncertain: "不是公园，也没有白鸟。",
      },
    ],
  });
  let usedCorrectedEvidence = false;
  app.providers.story = async (p) => {
    usedCorrectedEvidence =
      p.photos[0].visible === "用户确认：这是街边铜像。" &&
      p.photos[0].uncertain === "不是公园，也没有白鸟。";
    return { title: "铜像", summary: "街边片段。", body: "看见街边铜像。" };
  };
  app.generateStory(id);
  const p = await finished(app, id);
  assert.equal(p.job!.status, "completed");
  assert.equal(p.photos[0].visible, "用户确认：这是街边铜像。");
  assert.equal(p.photos[0].uncertain, "不是公园，也没有白鸟。");
  assert.equal(usedCorrectedEvidence, true);
});

test("referenced characters cannot be silently removed; style examples supply style references without global plot leakage", async (t) => {
  const { app, id } = await setup(t, { people: true });
  assert.throws(
    () => app.visual(id, { characters: [], locations: [], objects: [] }),
    /仍有页面引用人物/,
  );
  assert.equal(app.get(id).visual.characters.length, 1);
  let p = app.get(id);
  app.visual(id, {
    ...p.visual,
    objects: ["不应出现的白鸟", "透明雨伞", "雨滴"],
  });
  app.settings(id, { style: "emotional-watercolor-sketch", mode: "agent" });
  const { tasks } = app.agentTasks(id);
  const page = tasks.find((t) => t.kind === "page")!;
  assert.ok(page.references.some((r) => r.purpose === "style"));
  assert.doesNotMatch(page.prompt, /不应出现的白鸟|透明雨伞|雨滴/);
  assert.match(page.prompt, /当前页只绘制/);
  assert.ok(page.references.some((r) => r.purpose === "content"));
  assert.ok(page.references.some((r) => r.purpose === "character"));
});

test("Agent import rejects a renamed duplicate from a different page and mismatched scene metadata", async (t) => {
  const { app, id } = await setup(t);
  app.generateFirst(id);
  await finished(app, id);
  app.confirmFirst(id);
  app.settings(id, { mode: "agent" });
  const p = app.get(id),
    manifest = await bundle(app, id),
    task = manifest.tasks[0];
  const stolen = readFileSync(
    app.store.path(id, p.storyboard!.scenes[0].master!.path),
  );
  await assert.rejects(
    () =>
      app.importAgent(id, {
        manifest,
        files: [file(stolen, `${task.id}.png`)],
      }),
    /已经用于另一页/,
  );
  assert.equal(app.get(id).storyboard!.scenes[1].master, undefined);
  await assert.rejects(
    () =>
      app.importAgent(id, {
        manifest: {
          ...manifest,
          tasks: manifest.tasks.map((t: any) =>
            t.id === task.id ? { ...t, sceneId: "wrong-scene" } : t,
          ),
        },
        files: [file(master2, `${task.id}.png`)],
      }),
    /页面或角色与任务 ID 不匹配/,
  );
});

test("replacing a reference and importing its former dependants in the same batch is rejected before state changes", async (t) => {
  const { app, id } = await setup(t);
  let p = app.get(id);
  p.storyboard!.scenes[1].dependsOn = [p.storyboard!.scenes[0].id];
  app.saveBoard(id, { scenes: p.storyboard!.scenes, unusedPhotos: [] });
  app.generateFirst(id);
  await finished(app, id);
  app.confirmFirst(id);
  app.generateImages(id);
  p = await finished(app, id);
  app.settings(id, { mode: "agent" });
  p = app.get(id);
  const first = p.storyboard!.scenes[0],
    second = p.storyboard!.scenes[1];
  const tasks = p.tasks.filter((t) =>
    [first.id, second.id].includes(t.sceneId || ""),
  );
  const manifest = { projectId: id, visualVersion: p.visualVersion, tasks };
  await assert.rejects(
    () =>
      app.importAgent(id, {
        manifest,
        replacements: true,
        files: [
          {
            ...file(master2),
            taskId: tasks.find((t) => t.sceneId === first.id)!.id,
          },
          {
            ...file(readFileSync(app.store.path(id, second.master!.path))),
            taskId: tasks.find((t) => t.sceneId === second.id)!.id,
          },
        ],
      }),
    /同批次的引用页面失效/,
  );
  p = app.get(id);
  assert.equal(p.storyboard!.scenes[0].master!.hash, first.master!.hash);
  assert.equal(p.storyboard!.scenes[1].master!.hash, second.master!.hash);
  assert.ok(p.firstConfirmed);
});

test("deleting a running project safely discards a late provider response without rejecting the worker queue", async (t) => {
  let release!: (value: Buffer) => void, entered!: () => void;
  const started = new Promise<void>((r) => (entered = r)),
    gate = new Promise<Buffer>((r) => (release = r));
  const { app, store, id } = await setup(t, {
    image: async () => {
      entered();
      return gate;
    },
  });
  app.generateFirst(id);
  await started;
  app.cancel(id);
  store.delete(id);
  release(master);
  await assert.doesNotReject(
    (app as unknown as { queue: Promise<unknown> }).queue,
  );
  assert.throws(() => store.get(id), /项目不存在/);
});

test("introducing a recurring person invalidates their earlier page until a fixed character reference is made", async (t) => {
  const { app, id, calls } = await setup(t, { people: true });
  let p = app.get(id);
  p.storyboard!.scenes[1].characterIds = [];
  p.storyboard!.scenes[2].characterIds = [];
  app.saveBoard(id, { scenes: p.storyboard!.scenes, unusedPhotos: [] });
  app.generateFirst(id);
  p = await finished(app, id);
  assert.equal(calls(), 1);
  assert.equal(p.visual.characters[0].reference, undefined);
  app.confirmFirst(id);
  p = app.get(id);
  p.storyboard!.scenes[1].characterIds = ["person-1"];
  p = app.saveBoard(id, { scenes: p.storyboard!.scenes, unusedPhotos: [] });
  assert.equal(p.firstConfirmed, undefined);
  assert.equal(p.storyboard!.scenes[0].master, undefined);
  assert.ok(p.lastChange!.affected.includes(p.storyboard!.scenes[0].id));
  app.generateFirst(id);
  p = await finished(app, id);
  assert.equal(p.job!.status, "completed");
  assert.equal(calls(), 3);
  assert.ok(p.visual.characters[0].reference);
  assert.ok(
    p.tasks
      .find((t) => t.sceneId === p.storyboard!.scenes[0].id)!
      .references.some((r) => r.purpose === "character"),
  );
});

test("timing changes archive the former video while a no-change save preserves it", async (t) => {
  const { app, id } = await setup(t);
  app.generateFirst(id);
  await finished(app, id);
  app.confirmFirst(id);
  app.generateImages(id);
  await finished(app, id);
  app.renderVideo(id);
  let p = await finished(app, id);
  assert.ok(p.video);
  const oldVideo = p.video,
    version = p.timelineVersion,
    archiveCount = p.archives.length;
  p = app.saveBoard(id, { scenes: p.storyboard!.scenes, unusedPhotos: [] });
  assert.deepEqual(p.video, oldVideo);
  assert.equal(p.timelineVersion, version);
  assert.equal(p.archives.length, archiveCount);
  p = app.saveBoard(id, {
    scenes: p.storyboard!.scenes.map((s, i) => ({
      ...s,
      duration: i ? s.duration : 7,
    })),
    unusedPhotos: [],
  });
  assert.equal(p.video, undefined);
  assert.equal(p.timelineVersion, version + 1);
  assert.equal(p.archives.length, archiveCount + 1);
  const snapshot = JSON.parse(
    readFileSync(app.store.path(id, p.archives.at(-1)!.snapshot), "utf8"),
  );
  assert.deepEqual(snapshot.video, oldVideo);
});

test("final and late renderer progress callbacks cannot erase a committed video or reopen its completed job", async (t) => {
  const { app, id } = await setup(t);
  app.generateFirst(id);
  await finished(app, id);
  app.confirmFirst(id);
  app.generateImages(id);
  await finished(app, id);
  app.render = async ({ onProgress }) => {
    onProgress(0.2);
    await new Promise((r) => setTimeout(r, 2));
    onProgress(1);
    queueMicrotask(() => onProgress(0.98));
    setTimeout(() => onProgress(1), 5);
    return { path: "videos/progress-test.mp4", duration: 15, fullDecode: true };
  };
  app.renderVideo(id);
  let p = await finished(app, id);
  assert.equal(p.job!.status, "completed");
  assert.equal(p.video!.path, "videos/progress-test.mp4");
  await new Promise((r) => setTimeout(r, 15));
  p = app.get(id);
  assert.equal(p.job!.status, "completed");
  assert.equal(p.job!.progress, 1);
  assert.equal(p.video!.path, "videos/progress-test.mp4");
  assert.equal(
    (p.video!.verification as { fullDecode: boolean }).fullDecode,
    true,
  );
});

test("dense valid dependencies remain editable and cyclic dependencies are rejected", async (t) => {
  const { app, id } = await setup(t);
  const p = app.get(id),
    photoIds = p.photos.map((p) => p.id);
  const scenes = Array.from({ length: 40 }, (_, i) => ({
    id: `page-${i}`,
    text: "湖边一页。",
    visual: "树影与湖水",
    photoIds,
    characterIds: [],
    duration: 5,
    dependsOn: Array.from({ length: i }, (_, j) => `page-${j}`),
  }));
  const saved = app.saveBoard(id, { scenes, unusedPhotos: [] });
  assert.equal(saved.storyboard!.scenes.length, 40);
  scenes[1].dependsOn = ["page-2"];
  assert.throws(
    () => app.saveBoard(id, { scenes, unusedPhotos: [] }),
    /不能成环/,
  );
});

test("replacing a recurring person outside the first page requires first-page approval again while reusing its master", async (t) => {
  const { app, id } = await setup(t, { people: true });
  let p = app.get(id);
  p.storyboard!.scenes[0].characterIds = [];
  app.saveBoard(id, { scenes: p.storyboard!.scenes, unusedPhotos: [] });
  app.generateFirst(id);
  await finished(app, id);
  app.confirmFirst(id);
  app.generateImages(id);
  p = await finished(app, id);
  assert.equal(p.job!.status, "completed");
  const firstHash = p.storyboard!.scenes[0].master!.hash;
  const roleTask = p.tasks.find((task) => task.kind === "character")!;
  app.settings(id, { mode: "agent" });
  p = app.get(id);
  const replacement = await sharp(roleMaster).tint("#5d71a8").png().toBuffer();
  p = await app.importAgent(id, {
    manifest: {
      projectId: id,
      visualVersion: p.visualVersion,
      tasks: [roleTask],
    },
    files: [
      { ...file(replacement, `${roleTask.id}.png`), taskId: roleTask.id },
    ],
    replacements: true,
  });
  assert.equal(p.firstConfirmed, undefined);
  assert.equal(p.storyboard!.scenes[0].master!.hash, firstHash);
  assert.equal(p.storyboard!.scenes[0].status, "ready");
  assert.equal(p.storyboard!.scenes[1].master, undefined);
  assert.equal(p.storyboard!.scenes[2].master, undefined);
  assert.throws(() => app.generateImages(id), /先确认当前首图/);
  p = app.confirmFirst(id);
  assert.equal(p.firstConfirmed!.hash, firstHash);
});
