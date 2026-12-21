import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { test } from "node:test";
import sharp from "sharp";
import {
  bundleStats,
  deriveLayers,
  hashSources,
  prepareStoryboard,
  renderProject,
  runProcess,
  verifyVideo,
} from "../studio/render";
import { musicFile, musicTracks } from "../studio/music";
import { projectTimeline } from "../studio/timeline";
import { Store } from "../studio/store";

async function fixtureProject(dir: string) {
  const store = new Store(resolve(dir, "projects"));
  const project = store.create("TEST FIXTURES · NOT REAL ILLUSTRATIONS");
  const projectDir = store.dir(project.id);
  project.story = {
    version: 1,
    observationVersion: 1,
    confirmed: true,
    title: "Controlled render fixture",
    summary: "Mechanical verification only",
    body: "Test fixture one. Test fixture two.",
  };
  project.storyboard = {
    version: 1,
    storyVersion: 1,
    unusedPhotos: [],
    scenes: [],
  };
  await mkdir(resolve(projectDir, "illustrations"), { recursive: true });
  for (let index = 0; index < 2; index++) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="768" height="1024"><rect width="768" height="1024" fill="white"/><text x="70" y="100" font-size="38" fill="black">TEST FIXTURE ${index + 1}</text><text x="70" y="160" font-size="25" fill="black">Not a real generated illustration</text><rect x="120" y="450" width="500" height="430" rx="40" fill="${index ? "#E6A45C" : "#80A7B4"}"/><circle cx="400" cy="600" r="80" fill="#ffffff"/></svg>`;
    const bytes = await sharp(Buffer.from(svg)).png().toBuffer();
    const path = `illustrations/fixture-${index}.png`;
    await writeFile(resolve(projectDir, path), bytes);
    const digest = createHash("sha256").update(bytes).digest("hex");
    project.storyboard.scenes.push({
      id: `fixture-${index}`,
      text: `测试素材 ${index + 1}`,
      visual: "Synthetic colored shape",
      photoIds: [],
      characterIds: [],
      duration: 2,
      dependsOn: [],
      contentVersion: 1,
      correction: "",
      status: "ready",
      master: {
        path,
        hash: digest,
        version: 1,
        createdAt: new Date().toISOString(),
      },
    });
  }
  return { store, project, projectDir };
}

test(
  "project-isolated rendering preserves masters and shares the exact silent timeline for both effects",
  { timeout: 180000 },
  async () => {
    const dir = await mkdtemp(resolve(tmpdir(), "life-sketch-render-"));
    const controller = new AbortController();
    const report: unknown[] = [];
    try {
      const { store, project, projectDir } = await fixtureProject(dir);
      for (const transition of ["cut", "page-flip"] as const) {
        project.settings.transition = transition;
        project.timelineVersion++;
        const timeline = projectTimeline(project);
        assert.equal(timeline.frames, transition === "cut" ? 120 : 99);
        const result = await renderProject({
          project,
          projectDir,
          signal: controller.signal,
        });
        assert.equal(result.frames, timeline.frames);
        assert.equal(result.duration, timeline.duration);
        assert.equal(result.audioStreams, 0);
        assert.equal(result.audio, false);
        assert.equal(result.aspect, "3:4");
        assert.equal(result.width, 1080);
        assert.equal(result.height, 1440);
        assert.equal(result.fullDecode, true);
        report.push({
          transition,
          ...result,
          path: "(temporary test output removed)",
          fixture: true,
        });
        for (const scene of project.storyboard.scenes) {
          assert.equal(
            createHash("sha256")
              .update(await readFile(resolve(projectDir, scene.master!.path)))
              .digest("hex"),
            scene.master!.hash,
          );
        }
      }
      const other = store.create("Other project");
      other.story = project.story;
      other.storyboard = project.storyboard;
      await assert.rejects(
        () =>
          prepareStoryboard(
            other,
            store.dir(other.id),
            resolve(dir, "other-public"),
            controller.signal,
          ),
        /ENOENT/,
      );
      const blank = await sharp({
        create: { width: 768, height: 1024, channels: 3, background: "white" },
      })
        .png()
        .toBuffer();
      await assert.rejects(
        () => deriveLayers(blank, resolve(dir, "blank"), controller.signal),
        /留白/,
      );
      const cancelled = new AbortController();
      cancelled.abort();
      await assert.rejects(() =>
        renderProject({ project, projectDir, signal: cancelled.signal }),
      );
      const evidence = resolve(".life-sketch", "verification");
      await mkdir(evidence, { recursive: true });
      await writeFile(
        resolve(evidence, "render-fixtures.json"),
        JSON.stringify(
          {
            at: new Date().toISOString(),
            note: "Controlled fixtures validate renderer mechanics only. Real photos, model calls, Chinese lettering and aesthetics require separate acceptance.",
            report,
          },
          null,
          2,
        ),
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
);

const meanVolume = async (path: string, from: number, length: number) => {
  const output = await new Promise<string>((done, fail) => {
    import("node:child_process").then(({ execFile }) =>
      execFile(
        "ffmpeg",
        [
          "-hide_banner",
          "-nostats",
          "-ss",
          String(from),
          "-t",
          String(length),
          "-i",
          path,
          "-vn",
          "-af",
          "volumedetect",
          "-f",
          "null",
          "-",
        ],
        (error, _stdout, stderr) => (error ? fail(error) : done(stderr)),
      ),
    );
  });
  const match = /mean_volume:\s*(-?[\d.]+|-inf) dB/.exec(output);
  assert.ok(match, "volumedetect produced no measurement");
  return match[1] === "-inf" ? -Infinity : Number(match[1]);
};

const probe = async (path: string) =>
  JSON.parse(
    await runProcess(
      "ffprobe",
      ["-v", "error", "-show_streams", "-show_format", "-of", "json", path],
      new AbortController().signal,
    ),
  ) as {
    streams: {
      codec_type: string;
      codec_name: string;
      width?: number;
      height?: number;
    }[];
  };

test("music catalog points at original synthesized tracks", async () => {
  assert.ok(musicTracks.length >= 2 && musicTracks.length <= 3);
  for (const track of musicTracks) {
    const file = musicFile(track.id);
    assert.ok(file, `${track.id} file exists`);
    assert.ok(track.duration >= 60 && track.duration <= 75);
    const info = await probe(file);
    const audio = info.streams.filter((s) => s.codec_type === "audio");
    assert.equal(audio.length, 1);
    assert.equal(audio[0].codec_name, "aac");
  }
  assert.equal(musicFile("no-such-track"), undefined);
  assert.equal(musicFile(null), undefined);
});

test("bundle cache key follows source contents", async () => {
  const dir = await mkdtemp(resolve(tmpdir(), "life-sketch-hash-"));
  try {
    await mkdir(resolve(dir, "nested"), { recursive: true });
    await writeFile(resolve(dir, "a.ts"), "export const a = 1;");
    await writeFile(resolve(dir, "nested", "b.tsx"), "export const b = 2;");
    const first = await hashSources([dir]);
    assert.equal(await hashSources([dir]), first);
    await writeFile(resolve(dir, "nested", "b.tsx"), "export const b = 3;");
    assert.notEqual(await hashSources([dir]), first);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test(
  "music bed adds exactly one faded AAC stream and 9:16 frames the same timeline",
  { timeout: 240000 },
  async () => {
    const dir = await mkdtemp(resolve(tmpdir(), "life-sketch-render-av-"));
    const controller = new AbortController();
    try {
      const { project, projectDir } = await fixtureProject(dir);
      project.settings.transition = "cut";
      // 3:4 with music
      project.settings.music = { track: musicTracks[0].id, volume: 0.8 };
      project.timelineVersion++;
      const silentFrames = projectTimeline({
        ...project,
        settings: { ...project.settings, aspect: "9:16" },
      }).frames;
      const timeline = projectTimeline(project);
      assert.equal(timeline.frames, silentFrames, "aspect keeps durations");
      const withMusic = await renderProject({
        project,
        projectDir,
        signal: controller.signal,
      });
      assert.equal(withMusic.audio, true);
      assert.equal(withMusic.audioStreams, 1);
      assert.equal(withMusic.audioCodec, "aac");
      assert.equal(withMusic.aspect, "3:4");
      assert.equal(withMusic.frames, timeline.frames);
      const musicPath = resolve(projectDir, withMusic.path);
      const info = await probe(musicPath);
      assert.equal(
        info.streams.filter((s) => s.codec_type === "audio").length,
        1,
      );
      const video = info.streams.find((s) => s.codec_type === "video")!;
      assert.equal(`${video.width}x${video.height}`, "1080x1440");
      // Not a silent stream: the middle is audible, the edges fade.
      const head = await meanVolume(musicPath, 0, 0.25);
      const middle = await meanVolume(musicPath, 1.8, 0.4);
      const tail = await meanVolume(musicPath, 3.75, 0.25);
      assert.ok(middle > -40, `middle audible (${middle} dB)`);
      assert.ok(head < middle - 6, `fade in (${head} vs ${middle} dB)`);
      assert.ok(tail < middle - 6, `fade out (${tail} vs ${middle} dB)`);
      // The silent verifier must reject a video that carries audio.
      await assert.rejects(
        () => verifyVideo(musicPath, timeline.frames, controller.signal),
        /静音/,
      );
      const sidecar = JSON.parse(
        await readFile(musicPath.replace(/\.mp4$/, ".json"), "utf8"),
      );
      assert.equal(sidecar.audio, true);
      assert.equal(sidecar.music.track, musicTracks[0].id);

      // 9:16, silent, page-flip: same page timeline inside a paper frame.
      project.settings.music = { track: null, volume: 0.6 };
      project.settings.aspect = "9:16";
      project.settings.transition = "page-flip";
      project.timelineVersion++;
      const portraitTimeline = projectTimeline(project);
      assert.equal(portraitTimeline.frames, 99);
      assert.equal(portraitTimeline.width, 1080);
      assert.equal(portraitTimeline.height, 1920);
      const portrait = await renderProject({
        project,
        projectDir,
        signal: controller.signal,
      });
      assert.equal(portrait.aspect, "9:16");
      assert.equal(portrait.audio, false);
      assert.equal(portrait.audioStreams, 0);
      assert.equal(portrait.frames, 99);
      const portraitPath = resolve(projectDir, portrait.path);
      const portraitInfo = await probe(portraitPath);
      const portraitVideo = portraitInfo.streams.find(
        (s) => s.codec_type === "video",
      )!;
      assert.equal(
        `${portraitVideo.width}x${portraitVideo.height}`,
        "1080x1920",
      );
      assert.equal(
        portraitInfo.streams.filter((s) => s.codec_type === "audio").length,
        0,
      );
      // Paper margin around a white page.
      const still = resolve(dir, "portrait.png");
      await runProcess(
        "ffmpeg",
        ["-v", "error", "-ss", "1", "-i", portraitPath, "-frames:v", "1", still],
        controller.signal,
      );
      if (process.env.RENDER_STILL_OUT)
        await writeFile(process.env.RENDER_STILL_OUT, await readFile(still));
      const { data, info: raw } = await sharp(still)
        .raw()
        .toBuffer({ resolveWithObject: true });
      const pixel = (x: number, y: number) => {
        const i = (y * raw.width + x) * raw.channels;
        return [data[i], data[i + 1], data[i + 2]];
      };
      const [pr, pg, pb] = pixel(30, 960);
      assert.ok(pr > 200 && pb < pr - 8, `paper tone at margin (${pr},${pg},${pb})`);
      const [wr, wg, wb] = pixel(540, 560);
      assert.ok(wr > 240 && wg > 240 && wb > 240, "page stays white");

      // All renders in this process reuse one bundle.
      assert.equal(bundleStats.builds, 1);
      assert.ok(bundleStats.hits >= 1);

      // Unknown tracks fail clearly instead of rendering silently.
      project.settings.music = { track: "no-such-track", volume: 0.5 };
      await assert.rejects(
        () =>
          renderProject({ project, projectDir, signal: controller.signal }),
        /背景音乐/,
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
);
