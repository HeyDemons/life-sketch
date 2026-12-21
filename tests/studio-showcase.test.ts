import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  existsSync,
} from "node:fs";
import { resolve, dirname } from "node:path";
import { tmpdir } from "node:os";
import { Store } from "../studio/store";
import { Showcase, type ShowcaseSource } from "../studio/showcase";
import { Studio } from "../studio/service";
import { createStudioServer } from "../studio/server";
import type { Providers } from "../studio/types";

const hash = (b: Buffer) => createHash("sha256").update(b).digest("hex");
function setup(t: { after: (fn: () => void) => void }) {
  const root = mkdtempSync(resolve(tmpdir(), "life-sketch-showcase-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new Store(resolve(root, "projects"));
  const p = store.create("真实制作档案固定测试资料");
  const image = Buffer.from("controlled-image-bytes"),
    video = Buffer.from("controlled-video-bytes");
  p.photos = [
    {
      id: "photo-a",
      name: "source.jpg",
      order: 0,
      original: "photos/original.jpg",
      thumbnail: "photos/thumb.jpg",
      bytes: image.length,
      width: 768,
      height: 1024,
      visible: "可控照片",
      uncertain: "",
      supplement: "",
    },
  ];
  p.story = {
    version: 1,
    observationVersion: 1,
    title: "测试故事",
    summary: "测试",
    body: "测试故事",
    confirmed: true,
  };
  p.storyboard = {
    version: 1,
    storyVersion: 1,
    unusedPhotos: [],
    scenes: [
      {
        id: "scene-a",
        text: "页面文字",
        visual: "页面画面",
        photoIds: ["photo-a"],
        characterIds: [],
        duration: 5,
        dependsOn: [],
        contentVersion: 1,
        correction: "",
        status: "ready",
        master: {
          path: "illustrations/master.png",
          hash: hash(image),
          version: 1,
          createdAt: new Date().toISOString(),
        },
      },
    ],
  };
  p.firstConfirmed = {
    sceneId: "scene-a",
    hash: hash(image),
    visualVersion: 1,
  };
  p.video = {
    path: "videos/movie.mp4",
    visualVersion: 1,
    timelineVersion: 1,
    duration: 5,
    verification: {
      fullDecode: true,
      width: 1080,
      height: 1440,
      fps: 30,
      audioStreams: 0,
    },
  };
  p.lastChange = { reason: "过去发生的变更", affected: ["scene-a"] };
  for (const [path, bytes] of [
    ["photos/original.jpg", image],
    ["photos/thumb.jpg", image],
    ["illustrations/master.png", image],
    ["videos/movie.mp4", video],
  ] as const) {
    const target = store.path(p.id, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes);
  }
  store.save(p);
  const saved = resolve(root, "acceptance/project.json");
  mkdirSync(dirname(saved), { recursive: true });
  writeFileSync(saved, JSON.stringify(p));
  writeFileSync(
    resolve(root, "acceptance/verification.json"),
    JSON.stringify({ videoSha256: hash(video) }),
  );
  const source: ShowcaseSource = {
    id: "fixed-case",
    title: "完整固定案例",
    description: "可控归档",
    styleLabel: "彩铅",
    transitionLabel: "逐层绘制",
    snapshot: "acceptance/project.json",
    verification: "acceptance/verification.json",
  };
  return {
    root,
    store,
    p,
    source,
    showcase: new Showcase(store, [source]),
    image,
    video,
  };
}
test("fixed showcase freezes the completed archive and demo edits cannot change its images or video", (t) => {
  const { root, store, p, showcase, image, video } = setup(t);
  const item = showcase.get("fixed-case");
  assert.equal(item.project.video?.duration, 5);
  assert.equal(item.project.lastChange, undefined);
  const originalCase = readFileSync(
    resolve(root, "showcase/fixed-case/case.json"),
  );
  // The live project may lose its finished version; the dedicated completed case remains valid.
  const source = store.get(p.id);
  delete source.video;
  delete source.storyboard!.scenes[0].master;
  store.save(source);
  assert.deepEqual(
    readFileSync(showcase.assetPath("fixed-case", "videos/movie.mp4")),
    video,
  );
  const clone = showcase.clone("fixed-case");
  assert.notEqual(clone.id, p.id);
  assert.equal(clone.demo?.sourceCaseId, "fixed-case");
  assert.equal(clone.video?.duration, 5);
  writeFileSync(
    store.path(clone.id, "illustrations/master.png"),
    "changed clone",
  );
  assert.deepEqual(
    readFileSync(showcase.assetPath("fixed-case", "illustrations/master.png")),
    image,
  );
  assert.deepEqual(
    readFileSync(resolve(root, "showcase/fixed-case/case.json")),
    originalCase,
  );
  assert.throws(() =>
    showcase.assetPath("fixed-case", "../projects/other/project.json"),
  );
  assert.throws(() => showcase.assetPath("fixed-case", "case.json"));
  assert.throws(() => showcase.get("unknown"));
  // Once frozen, the original mutable project is not needed to view the fixed case.
  store.delete(p.id);
  assert.equal(showcase.list().cases.length, 1);
});
test("showcase rejects mismatched mother or video hashes and never labels an incomplete project complete", (t) => {
  const { store, p, source, showcase } = setup(t);
  writeFileSync(store.path(p.id, "videos/movie.mp4"), "wrong video");
  assert.equal(showcase.list().cases.length, 0);
  assert.match(showcase.list().unavailable[0].message, /不一致/);
  assert.equal(existsSync(resolve(showcase.root, source.id)), false);
});
test("HTTP fixed cases refuse mutations while clone receives editable independent project records", async (t) => {
  const { store, p } = setup(t);
  // HTTP uses built-in source IDs. Materialise the fixture as a pinned built-in source.
  const dataRoot = resolve(store.root, "..");
  mkdirSync(resolve(dataRoot, "acceptance/colored-pencil-final"), {
    recursive: true,
  });
  writeFileSync(
    resolve(dataRoot, "acceptance/colored-pencil-final/project.json"),
    JSON.stringify(p),
  );
  writeFileSync(
    resolve(dataRoot, "acceptance/colored-pencil-final/verification.json"),
    JSON.stringify({
      videoSha256: hash(readFileSync(store.path(p.id, p.video!.path))),
    }),
  );
  const providers: Providers = {
    config: () => ({}),
    observe: async () => [],
    story: async () => ({ title: "", summary: "", body: "" }),
    storyboard: async () => ({ scenes: [] }),
    image: async () => Buffer.alloc(0),
  };
  const { server } = createStudioServer(
    new Studio(store, providers, async () => ({ path: "unused", duration: 0 })),
  );
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}`;
  const cases = await (await fetch(base + "/api/showcase")).json();
  assert.equal(cases.cases.length, 1);
  assert.equal(
    (
      await fetch(base + "/api/showcase/colored-pencil", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: '{"name":"overwrite"}',
      })
    ).status,
    405,
  );
  assert.equal(
    (
      await fetch(base + "/showcase/colored-pencil/videos/movie.mp4", {
        method: "DELETE",
      })
    ).status,
    405,
  );
  assert.equal(
    (await fetch(base + "/showcase/colored-pencil/case.json")).status,
    404,
  );
  const range = await fetch(
    base + "/showcase/colored-pencil/videos/movie.mp4",
    { headers: { Range: "bytes=0-3" } },
  );
  assert.equal(range.status, 206);
  assert.equal((await range.arrayBuffer()).byteLength, 4);
  const response = await fetch(base + "/api/showcase/colored-pencil/clone", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: '{"name":"现场演示副本"}',
  });
  assert.equal(response.status, 201);
  const copy = await response.json();
  assert.notEqual(copy.id, p.id);
  assert.equal(copy.name, "现场演示副本");
  assert.equal(copy.demo.sourceCaseId, "colored-pencil");
  assert.equal(
    (
      await fetch(base + `/api/projects/${copy.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: '{"name":"已修改的副本"}',
      })
    ).status,
    200,
  );
  assert.equal(
    (await (await fetch(base + "/api/showcase/colored-pencil")).json()).title,
    "秋意留在透明伞上 · 彩铅",
  );
});
test("a finished film with background music freezes with one verified audio stream, its story group and photo credit", (t) => {
  const { root, store, p, source } = setup(t);
  const project = store.get(p.id);
  project.settings.music = { track: "morning-light", volume: 0.5 };
  project.video = {
    ...project.video!,
    audio: true,
    verification: {
      ...(project.video!.verification as Record<string, unknown>),
      audioStreams: 1,
      audioCodec: "aac",
    },
  };
  project.exports = {
    gif: {
      path: "exports/movie.gif",
      createdAt: new Date().toISOString(),
      videoPath: "videos/movie.mp4",
    },
  };
  writeFileSync(resolve(root, "acceptance/project.json"), JSON.stringify(project));
  const credit = "照片：Gustavo Fring / Pexels（Pexels License）";
  const showcase = new Showcase(store, [
    { ...source, storyId: "weekend", credit },
  ]);
  const item = showcase.get("fixed-case");
  assert.equal(item.verified.audioStreams, 1);
  assert.equal(item.storyId, "weekend");
  assert.equal(item.credit, credit);
  // Derived exports are not frozen, so the fixed case never points at them.
  assert.equal(item.project.exports, undefined);
  const stored = JSON.parse(
    readFileSync(resolve(root, "showcase/fixed-case/case.json"), "utf8"),
  );
  assert.equal(stored.credit, credit);
  assert.equal(stored.verified.audioStreams, 1);
});
test("a demo copy of an autopilot case starts with one-click mode off and no job", (t) => {
  const { root, store, p, source } = setup(t);
  const project = store.get(p.id);
  project.settings.autopilot = true;
  writeFileSync(resolve(root, "acceptance/project.json"), JSON.stringify(project));
  const showcase = new Showcase(store, [source]);
  assert.equal(showcase.get("fixed-case").project.settings.autopilot, true);
  const copy = showcase.clone("fixed-case");
  assert.equal(copy.settings.autopilot, false);
  assert.equal(copy.job, undefined);
  assert.equal(showcase.get("fixed-case").project.settings.autopilot, true);
});
test("music claims must match the verified audio stream count", (t) => {
  const { root, store, p, source } = setup(t);
  const project = store.get(p.id);
  project.settings.music = { track: "morning-light", volume: 0.5 };
  project.video = { ...project.video!, audio: true }; // verification still says 0 streams
  writeFileSync(resolve(root, "acceptance/project.json"), JSON.stringify(project));
  const showcase = new Showcase(store, [source]);
  assert.equal(showcase.list().cases.length, 0);
  assert.match(showcase.list().unavailable[0].message, /影片验证/);
  // A silent film whose record shows an audio stream is rejected as well.
  project.video = {
    ...project.video!,
    audio: false,
    verification: {
      ...(project.video!.verification as Record<string, unknown>),
      audioStreams: 1,
    },
  };
  writeFileSync(resolve(root, "acceptance/project.json"), JSON.stringify(project));
  assert.equal(new Showcase(store, [source]).list().cases.length, 0);
});
test("cases frozen before story groups existed take storyId and credit from the source list", (t) => {
  const { store, source } = setup(t);
  new Showcase(store, [source]).get("fixed-case");
  const item = new Showcase(store, [
    { ...source, storyId: "later", credit: "照片：示例" },
  ]).get("fixed-case");
  assert.equal(item.storyId, "later");
  assert.equal(item.credit, "照片：示例");
});
