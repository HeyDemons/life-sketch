import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
  existsSync,
  readdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, resolve } from "node:path";
import sharp from "sharp";
import { Store } from "../studio/store";
import { Studio } from "../studio/service";
import { Showcase } from "../studio/showcase";
import {
  createStudioServer,
  cacheControl,
  isHashedAsset,
  redactConfig,
} from "../studio/server";
import type { Providers, Project, MusicCatalog } from "../studio/types";

const hasFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0;
const hash = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const photo = await sharp({
  create: { width: 600, height: 800, channels: 3, background: "#60a8c0" },
})
  .jpeg()
  .toBuffer();
const music: MusicCatalog = {
  tracks: [
    {
      id: "calm",
      name: "安静",
      mood: "轻柔",
      file: "calm.m4a",
      duration: 60,
    },
  ],
  file: () => undefined,
};
const providers = (config: () => unknown = () => ({})): Providers => ({
  config: config as Providers["config"],
  observe: async (p) =>
    p.photos.map((ph) => ({ photoId: ph.id, visible: "湖", uncertain: "" })),
  story: async () => ({
    title: "湖边",
    summary: "看风景。",
    body: "走到湖边。",
  }),
  storyboard: async (p) => ({
    scenes: ["走到湖边。", "看见树影。"].map((text) => ({
      text,
      visual: "湖水",
      photoIds: p.photos.map((ph) => ph.id),
      duration: 3,
    })),
    unusedPhotos: [],
  }),
  image: async (task) =>
    sharp({
      create: {
        width: 768,
        height: 1024,
        channels: 3,
        background: task.sceneId!.length % 2 ? "#ffeedd" : "#ddeeff",
      },
    })
      .composite([
        {
          input: Buffer.from(
            `<svg width="768" height="1024"><text x="20" y="60">${task.sceneId!.replace(/[^a-zA-Z0-9-]/g, "")}</text></svg>`,
          ),
        },
      ])
      .png()
      .toBuffer(),
});
async function idle(app: Studio, id: string) {
  for (let i = 0; i < 3000; i++) {
    const p = app.get(id);
    if (p.job?.status !== "running" && !app.active.has(id)) return p;
    await new Promise((r) => setTimeout(r, 2));
  }
  throw Error("任务未结束");
}
/** A project with a real (tiny) rendered video made by ffmpeg. */
async function rendered(t: test.TestContext) {
  const root = mkdtempSync(resolve(tmpdir(), "life-sketch-output-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new Store(resolve(root, "projects"));
  const app = new Studio(
    store,
    providers(),
    async ({ projectDir, project }) => {
      const path = `videos/v${project.visualVersion}-t${project.timelineVersion}.mp4`;
      mkdirSync(resolve(projectDir, "videos"), { recursive: true });
      execFileSync("ffmpeg", [
        "-v",
        "error",
        "-y",
        "-f",
        "lavfi",
        "-i",
        "color=c=0xf4ead8:s=1080x1440:d=6:r=10",
        "-pix_fmt",
        "yuv420p",
        resolve(projectDir, path),
      ]);
      return { path, duration: 6 };
    },
    process.cwd(),
    { music },
  );
  let p = store.create("导出测试");
  await app.addPhotos(p.id, [
    { name: "a.jpg", data: photo.toString("base64") },
  ]);
  app.generateStory(p.id);
  await idle(app, p.id);
  app.confirmStory(p.id);
  app.generateBoard(p.id);
  await idle(app, p.id);
  app.generateFirst(p.id);
  await idle(app, p.id);
  app.confirmFirst(p.id);
  app.generateImages(p.id);
  await idle(app, p.id);
  app.renderVideo(p.id);
  p = await idle(app, p.id);
  assert.ok(p.video, p.job?.message);
  return { app, store, id: p.id, root };
}
async function serve(t: test.TestContext, studio: Studio) {
  const { server } = createStudioServer(studio);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => new Promise<void>((r) => server.close(() => r())));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  return `http://127.0.0.1:${address.port}`;
}

test(
  "GIF and cover export from the current video, cached per video and refused when stale",
  { skip: !hasFfmpeg && "ffmpeg missing" },
  async (t) => {
    const { app, id } = await rendered(t);
    await assert.rejects(() => app.exportMedia(id, "mp3"), /gif 或 cover/);
    let p = await app.exportMedia(id, "gif");
    const gif = p.exports!.gif!;
    assert.equal(gif.videoPath, p.video!.path);
    const gifMeta = await sharp(app.store.path(id, gif.path), {
      animated: true,
    }).metadata();
    assert.equal(gifMeta.format, "gif");
    assert.equal(gifMeta.width, 540);
    assert.equal(gifMeta.pageHeight ?? gifMeta.height, 720);
    assert.ok((gifMeta.pages ?? 1) >= 50, `about 10 fps, got ${gifMeta.pages}`);
    p = await app.exportMedia(id, "cover");
    const coverMeta = await sharp(
      app.store.path(id, p.exports!.cover!.path),
    ).metadata();
    assert.equal(coverMeta.format, "png");
    assert.deepEqual([coverMeta.width, coverMeta.height], [1080, 1440]);
    // Same video → cached record.
    const again = await app.exportMedia(id, "gif");
    assert.equal(again.exports!.gif!.createdAt, gif.createdAt);
    assert.equal(app.exportFile(id, "gif"), app.store.path(id, gif.path));

    // Music change invalidates video and its exports, never images.
    const masters = p.storyboard!.scenes.map((s) => s.master!.hash);
    p = app.settings(id, { music: { track: "calm", volume: 0.5 } });
    assert.equal(p.video, undefined);
    assert.equal(p.exports, undefined);
    assert.deepEqual(
      p.storyboard!.scenes.map((s) => s.master!.hash),
      masters,
    );
    assert.throws(() => app.exportFile(id, "gif"), /请先导出/);
    await assert.rejects(() => app.exportMedia(id, "gif"), /没有可导出的影片/);

    // A new render prunes the stale GIF/cover files from exports/.
    const staleGif = app.store.path(id, gif.path);
    assert.ok(existsSync(staleGif));
    app.renderVideo(id);
    p = await idle(app, id);
    assert.ok(p.video);
    assert.equal(existsSync(staleGif), false, "stale GIF removed on re-render");
    p = await app.exportMedia(id, "cover");
    assert.deepEqual(
      readdirSync(app.store.path(id, "exports")),
      [basename(p.exports!.cover!.path)],
    );
  },
);

test(
  "HTTP export + download?kind, config redaction, music catalog and immutable hashed assets",
  { skip: !hasFfmpeg && "ffmpeg missing" },
  async (t) => {
    const { app, id } = await rendered(t);
    app.providers.config = (() => ({
      text: { ready: true, model: "secret-text-model", baseUrl: "http://x" },
      image: { ready: "yes", model: "secret-image-model" },
    })) as unknown as Providers["config"];
    const base = await serve(t, app);
    const config = await (await fetch(`${base}/api/config`)).json();
    assert.deepEqual(config, {
      text: { ready: true },
      image: { ready: false },
    });

    const tracks = await (await fetch(`${base}/api/music`)).json();
    assert.deepEqual(tracks, [
      {
        id: "calm",
        name: "安静",
        mood: "轻柔",
        duration: 60,
        url: "/music/calm.m4a",
      },
    ]);

    const before = await fetch(`${base}/api/projects/${id}/download?kind=gif`);
    assert.equal(before.status, 409);
    const bad = await fetch(`${base}/api/projects/${id}/export`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "webm" }),
    });
    assert.equal(bad.status, 400);
    for (const kind of ["gif", "cover"]) {
      const response = await fetch(`${base}/api/projects/${id}/export`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind }),
      });
      assert.equal(response.status, 200);
      const project = (await response.json()) as Project;
      assert.ok(project.exports?.[kind as "gif" | "cover"]);
    }
    const gif = await fetch(`${base}/api/projects/${id}/download?kind=gif`);
    assert.equal(gif.status, 200);
    assert.equal(gif.headers.get("content-type"), "image/gif");
    assert.match(gif.headers.get("content-disposition")!, /life-sketch\.gif/);
    assert.equal(
      Buffer.from(await gif.arrayBuffer())
        .subarray(0, 3)
        .toString(),
      "GIF",
    );
    const cover = await fetch(`${base}/api/projects/${id}/download?kind=cover`);
    assert.equal(cover.status, 200);
    assert.equal(cover.headers.get("content-type"), "image/png");
    await cover.arrayBuffer();
    const video = await fetch(`${base}/api/projects/${id}/download`);
    assert.equal(video.status, 200);
    assert.equal(video.headers.get("content-type"), "video/mp4");
    await video.arrayBuffer();
    assert.equal(
      (await fetch(`${base}/api/projects/${id}/download?kind=zip`)).status,
      400,
    );

    const music = await fetch(`${base}/api/projects/${id}/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ music: { track: "calm", volume: 0.3 } }),
    });
    assert.equal(music.status, 200);
    assert.equal((await music.json()).video, undefined);
    assert.equal(
      (await fetch(`${base}/api/projects/${id}/download?kind=gif`)).status,
      409,
    );
    const noVideo = await fetch(`${base}/api/projects/${id}/export`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "gif" }),
    });
    assert.equal(noVideo.status, 409);
    const invalid = await fetch(`${base}/api/projects/${id}/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ music: { track: "missing" } }),
    });
    assert.equal(invalid.status, 400);
  },
);

test("cache headers: hashed /assets are immutable, everything else no-store", () => {
  assert.equal(isHashedAsset("/assets/index-Ch3dRvfJ.js"), true);
  assert.equal(isHashedAsset("/assets/index-fO6fiT8Y.css"), true);
  assert.equal(isHashedAsset("/assets/font-AbCd_1-2.woff2"), true);
  assert.equal(isHashedAsset("/assets/02_bw.svg"), false);
  assert.equal(isHashedAsset("/assets/03_color.svg"), false);
  assert.equal(isHashedAsset("/index.html"), false);
  assert.equal(isHashedAsset("/other/index-Ch3dRvfJ.js"), false);
  assert.equal(
    cacheControl("/assets/index-Ch3dRvfJ.js"),
    "public, max-age=31536000, immutable",
  );
  assert.equal(cacheControl("/"), "no-store");
  assert.deepEqual(redactConfig(undefined), {
    text: { ready: false },
    image: { ready: false },
  });
});

test("real music catalog is served with preview URLs", async (t) => {
  const root = mkdtempSync(resolve(tmpdir(), "life-sketch-music-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const studio = new Studio(
    new Store(resolve(root, "projects")),
    providers(),
    async () => ({ path: "none.mp4", duration: 0 }),
  );
  const base = await serve(t, studio);
  const tracks = await (await fetch(`${base}/api/music`)).json();
  assert.ok(Array.isArray(tracks));
  for (const track of tracks) {
    assert.deepEqual(Object.keys(track).sort(), [
      "duration",
      "id",
      "mood",
      "name",
      "url",
    ]);
    assert.match(track.url, /^\/music\/.+\.m4a$/);
    const audio = await fetch(base + track.url, { method: "HEAD" });
    assert.equal(audio.status, 200, track.url);
    assert.equal(audio.headers.get("content-type"), "audio/mp4");
  }
  assert.equal((await fetch(`${base}/music/notes.txt`)).status, 404);
  // The default catalog validates real track ids.
  const p = studio.store.create();
  if (tracks.length)
    assert.equal(
      studio.settings(p.id, { music: { track: tracks[0].id } }).settings.music!
        .track,
      tracks[0].id,
    );
  assert.throws(
    () => studio.settings(p.id, { music: { track: "../x" } }),
    /不存在/,
  );
});

test(
  "HEIC/HEIF uploads are converted to JPEG originals",
  { skip: process.platform !== "darwin" && "needs macOS sips" },
  async (t) => {
    const root = mkdtempSync(resolve(tmpdir(), "life-sketch-heic-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    writeFileSync(resolve(root, "in.jpg"), photo);
    execFileSync(
      "/usr/bin/sips",
      [
        "-s",
        "format",
        "heic",
        resolve(root, "in.jpg"),
        "--out",
        resolve(root, "in.heic"),
      ],
      { stdio: "ignore" },
    );
    const heic = readFileSync(resolve(root, "in.heic"));
    const app = new Studio(
      new Store(resolve(root, "projects")),
      providers(),
      async () => ({ path: "none.mp4", duration: 0 }),
    );
    const p = app.store.create();
    const saved = await app.addPhotos(p.id, [
      {
        name: "IMG_0001.HEIC",
        data: `data:image/heic;base64,${heic.toString("base64")}`,
      },
      {
        name: "IMG_0002.heif",
        data: `data:;base64,${heic.toString("base64")}`,
      },
    ]);
    assert.equal(saved.photos.length, 2);
    for (const ph of saved.photos) {
      assert.match(ph.original, /\.jpg$/);
      assert.match(ph.name, /\.(HEIC|heif)$/);
      const meta = await sharp(app.store.path(p.id, ph.original)).metadata();
      assert.equal(meta.format, "jpeg");
      assert.deepEqual([ph.width, ph.height], [600, 800]);
      assert.ok(existsSync(app.store.path(p.id, ph.thumbnail)));
    }
    const renamed = await app.addPhotos(p.id, [
      { name: "really-a-jpeg.heic", data: photo.toString("base64") },
    ]);
    assert.match(renamed.photos.at(-1)!.original, /\.jpg$/);
    await assert.rejects(
      () =>
        app.addPhotos(p.id, [
          {
            name: "bad.heic",
            data: Buffer.from("not heic").toString("base64"),
          },
        ]),
      /HEIC/,
    );
    await assert.rejects(
      () =>
        app.addPhotos(p.id, [
          { name: "clip.gif", data: photo.toString("base64") },
        ]),
      /只支持/,
    );
  },
);

test("showcase copies get unique names: … · 演示副本, 2, 3", (t) => {
  const root = mkdtempSync(resolve(tmpdir(), "life-sketch-clone-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new Store(resolve(root, "projects"));
  const image = Buffer.from("img"),
    video = Buffer.from("vid");
  const p = store.create("来源");
  p.photos = [
    {
      id: "photo-a",
      name: "a.jpg",
      order: 0,
      original: "photos/a.jpg",
      thumbnail: "photos/a.jpg",
      bytes: 3,
      width: 768,
      height: 1024,
      visible: "",
      uncertain: "",
      supplement: "",
    },
  ];
  p.story = {
    version: 1,
    observationVersion: 1,
    title: "t",
    summary: "",
    body: "b",
    confirmed: true,
  };
  p.storyboard = {
    version: 1,
    storyVersion: 1,
    unusedPhotos: [],
    scenes: [
      {
        id: "scene-a",
        text: "字",
        visual: "画",
        photoIds: ["photo-a"],
        characterIds: [],
        duration: 5,
        dependsOn: [],
        contentVersion: 1,
        correction: "",
        status: "ready",
        master: {
          path: "illustrations/m.png",
          hash: hash(image),
          version: 1,
          createdAt: "",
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
    path: "videos/v.mp4",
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
  for (const [path, bytes] of [
    ["photos/a.jpg", image],
    ["illustrations/m.png", image],
    ["videos/v.mp4", video],
  ] as const) {
    mkdirSync(dirname(store.path(p.id, path)), { recursive: true });
    writeFileSync(store.path(p.id, path), bytes);
  }
  store.save(p);
  mkdirSync(resolve(root, "acceptance"), { recursive: true });
  writeFileSync(resolve(root, "acceptance/project.json"), JSON.stringify(p));
  writeFileSync(
    resolve(root, "acceptance/verification.json"),
    JSON.stringify({ videoSha256: hash(video) }),
  );
  const showcase = new Showcase(store, [
    {
      id: "case",
      title: "固定案例",
      description: "",
      styleLabel: "",
      transitionLabel: "",
      snapshot: "acceptance/project.json",
      verification: "acceptance/verification.json",
    },
  ]);
  assert.equal(showcase.clone("case").name, "固定案例 · 演示副本");
  assert.equal(showcase.clone("case").name, "固定案例 · 演示副本 2");
  assert.equal(showcase.clone("case").name, "固定案例 · 演示副本 3");
  assert.equal(showcase.clone("case", "现场").name, "现场");
  assert.equal(showcase.clone("case", "现场").name, "现场 2");
  const long = "长".repeat(130);
  assert.equal(showcase.clone("case", long).name, "长".repeat(120));
  const second = showcase.clone("case", long).name;
  assert.equal(second.length, 120);
  assert.ok(second.endsWith(" 2"));
});
