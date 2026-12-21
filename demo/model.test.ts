import test from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { pageLayout, renderOgImage } from "../scripts/package-demo";
import {
  readCases,
  readDemo,
  readStories,
  groupCasesByStory,
  scenesForPhoto,
  sceneSegment,
  sceneAtTime,
  sceneLastFrame,
  typed,
  replayPlan,
  replayPhaseAt,
  playgroundTimeline,
  playgroundFrame,
  plateProgress,
  diaryPlates,
  pageFlipGeometry,
  revealProgress,
  TREATMENT_FILTER,
} from "../demo/model";

const sample = () => ({
  cases: [
    {
      id: "sample",
      title: "生活片刻",
      styleLabel: "彩铅",
      transitionLabel: "翻书",
      duration: 9.3,
      video: "./assets/sample.mp4",
      photos: [
        {
          id: "one",
          original: "./assets/one.jpg",
          thumbnail: "./assets/one-thumb.jpg",
        },
        {
          id: "two",
          original: "./assets/two.jpg",
          thumbnail: "./assets/two-thumb.jpg",
        },
      ],
      scenes: [
        {
          id: "first",
          text: "树影落在路上。",
          image: "./assets/first.webp",
          photoIds: ["one"],
          from: 0,
          duration: 5,
        },
        {
          id: "second",
          text: "秋叶留在伞上。",
          image: "./assets/second.webp",
          photoIds: ["two"],
          from: 4.3,
          duration: 5,
        },
      ],
    },
  ],
});

test("static photo tracing uses the matching real scene and the overlapping video timeline", () => {
  const [item] = readCases(sample());
  assert.deepEqual(
    scenesForPhoto(item, "two").map((s) => s.id),
    ["second"],
  );
  assert.deepEqual(sceneSegment(item, item.scenes[1]), {
    start: 4.3,
    end: 9.3,
  });
  assert.equal(sceneAtTime(item, 4.29).id, "first");
  assert.equal(sceneAtTime(item, 4.3).id, "second");
  assert.equal(sceneAtTime(item, -10).id, "first");
  assert.equal(sceneSegment(item, item.scenes[0]).end, 4.3);
  assert.equal(sceneAtTime(item, sceneLastFrame(item, item.scenes[0])).id, "first");
  assert.equal(sceneAtTime(item, sceneLastFrame(item, item.scenes[1])).id, "second");
});
test("static data rejects missing photo destinations and non-site media references", () => {
  const incomplete = sample();
  incomplete.cases[0].scenes[1].photoIds = ["one"];
  assert.throws(() => readCases(incomplete), /对应关系/);
  const outside = sample();
  outside.cases[0].video = "https://outside.invalid/movie.mp4";
  assert.throws(() => readCases(outside), /不完整/);
  const traversal = sample();
  traversal.cases[0].photos[0].original = "./assets/../private.jpg";
  assert.throws(() => readCases(traversal), /不完整/);
  assert.throws(() => readCases({ cases: [] }), /尚未准备/);
});

test("embedded previews accept bounded WebP data and reject executable or external content", () => {
  const preview = "data:image/webp;base64,UklGRi4AAABXRUJQVlA4ICIAAABwAQCdASoCAAIAAUAmJYwCdAFAAAD++6erXFzZETKKJ+AA";
  const withPreview = sample();
  Object.assign(withPreview.cases[0].photos[0], { preview });
  Object.assign(withPreview.cases[0].scenes[0], { preview });
  const [item] = readCases(withPreview);
  assert.equal(item.photos[0].preview, preview);
  assert.equal(item.scenes[0].preview, preview);
  for (const invalid of [
    "https://outside.invalid/photo.webp",
    "data:image/svg+xml,<svg onload=alert(1)></svg>",
    "data:image/webp;base64,UklGR!",
    "data:image/webp;base64,UklGR" + "A".repeat(8192),
  ]) {
    const data = sample();
    Object.assign(data.cases[0].photos[0], { preview: invalid });
    assert.throws(() => readCases(data), /不完整/);
  }
});

const story = () => ({
  id: "story-a",
  title: "秋意",
  summary: "伞上的落叶",
  body: "树影落在路上。\n秋叶留在伞上。",
  caseIds: ["sample"],
  photos: [
    { id: "one", visible: "林荫路。", uncertain: "" },
    { id: "two", visible: "透明伞与落叶。", uncertain: "地点不确定。" },
  ],
  scenes: [
    { id: "first", text: "树影落在路上。", visual: "林荫路", photoIds: ["one"] },
    { id: "second", text: "秋叶留在伞上。", visual: "伞", photoIds: ["two"] },
  ],
});
const withStory = () => {
  const data = sample() as ReturnType<typeof sample> & { stories?: unknown[] };
  Object.assign(data.cases[0], {
    storyId: "story-a",
    transition: "page-flip",
  });
  Object.assign(data.cases[0].scenes[0], {
    layout: { captionTop: 0.05, captionBottom: 0.22, split: 0.3 },
  });
  data.stories = [story()];
  return data;
};

test("story process data is read once per story and old payloads stay valid", () => {
  const legacy = readDemo(sample());
  assert.deepEqual(legacy.stories, []);
  assert.equal(legacy.cases[0].storyId, undefined);

  const { cases, stories } = readDemo(withStory());
  assert.equal(cases[0].storyId, "story-a");
  assert.equal(cases[0].transition, "page-flip");
  assert.deepEqual(cases[0].scenes[0].layout, {
    captionTop: 0.05,
    captionBottom: 0.22,
    split: 0.3,
  });
  assert.equal(stories.length, 1);
  assert.equal(stories[0].photos[1].uncertain, "地点不确定。");
  assert.deepEqual(stories[0].caseIds, ["sample"]);
});

test("stories that do not match their published cases are dropped, never guessed", () => {
  const mismatched = [
    (s: ReturnType<typeof story>) => (s.caseIds = ["other"]),
    (s: ReturnType<typeof story>) => (s.photos[0].id = "unknown"),
    (s: ReturnType<typeof story>) => (s.scenes[0].photoIds = ["missing"]),
    (s: ReturnType<typeof story>) => ((s as { body: string }).body = " "),
    (s: ReturnType<typeof story>) =>
      ((s.photos[0] as { visible: unknown }).visible = 3),
  ];
  for (const change of mismatched) {
    const data = withStory();
    change(data.stories![0] as ReturnType<typeof story>);
    assert.deepEqual(readDemo(data).stories, [], String(change));
  }
  const cases = readCases(withStory());
  assert.deepEqual(readStories({ stories: "nope" }, cases), []);
  const duplicate = withStory();
  duplicate.stories!.push(story());
  assert.equal(readDemo(duplicate).stories.length, 1);
});

test("music flag and photo credit are optional, validated and never invented", () => {
  const silent = readDemo(withStory());
  assert.equal(silent.cases[0].audio, undefined);
  assert.equal(silent.stories[0].credit, undefined);

  const data = withStory();
  Object.assign(data.cases[0], { audio: true });
  Object.assign(data.stories![0] as object, {
    credit: " 照片：Gustavo Fring / Pexels（Pexels License） ",
  });
  const read = readDemo(data);
  assert.equal(read.cases[0].audio, true);
  assert.equal(
    read.stories[0].credit,
    "照片：Gustavo Fring / Pexels（Pexels License）",
  );

  const off = withStory();
  Object.assign(off.cases[0], { audio: false });
  assert.equal(readCases(off)[0].audio, undefined);
  const wrongAudio = withStory();
  Object.assign(wrongAudio.cases[0], { audio: "yes" });
  assert.throws(() => readCases(wrongAudio), /不完整/);
  for (const credit of [" ", 7, "x".repeat(121)]) {
    const bad = withStory();
    Object.assign(bad.stories![0] as object, { credit });
    assert.deepEqual(readDemo(bad).stories, [], String(credit));
  }
});

test("case validation rejects broken page layouts and unknown transitions", () => {
  const layout = withStory();
  Object.assign(layout.cases[0].scenes[0], {
    layout: { captionTop: 0.3, captionBottom: 0.2, split: 0.4 },
  });
  assert.throws(() => readCases(layout), /对应关系/);
  const transition = withStory();
  Object.assign(transition.cases[0], { transition: "spin" });
  assert.throws(() => readCases(transition), /不完整/);
});

test("cases group by story, legacy cases share one group, groups keep publication order", () => {
  const data = withStory();
  const base = data.cases[0];
  const second = { ...base, id: "sample-watercolor", styleLabel: "水彩" };
  const other = { ...base, id: "people", title: "人物故事", storyId: "story-b" };
  const { cases, stories } = readDemo({
    stories: [{ ...story(), caseIds: ["sample", "sample-watercolor"] }],
    cases: [base, other, second],
  });
  const groups = groupCasesByStory(cases, stories);
  assert.deepEqual(
    groups.map((group) => [group.id, group.title, group.cases.map((c) => c.id)]),
    [
      ["story-a", "秋意", ["sample", "sample-watercolor"]],
      ["story-b", "人物故事", ["people"]],
    ],
  );
  assert.equal(groups[0].story?.id, "story-a");
  assert.equal(groups[1].story, undefined);

  const legacy = readCases({
    cases: [sample().cases[0], { ...sample().cases[0], id: "two", title: "另一种" }],
  });
  const [only] = groupCasesByStory(legacy, []);
  assert.equal(groupCasesByStory(legacy, []).length, 1);
  assert.deepEqual(only.cases.map((c) => c.id), ["sample", "two"]);
});

test("typing advances by characters (not UTF-16 units) and is clamped", () => {
  assert.equal(typed("秋叶🍂伞", 0, 10), "");
  assert.equal(typed("秋叶🍂伞", -1, 10), "");
  assert.equal(typed("秋叶🍂伞", 0.3, 10), "秋叶🍂");
  assert.equal(typed("秋叶🍂伞", 99, 10), "秋叶🍂伞");
  assert.equal(typed("abc", 1, 0), "");
});

test("replay plan runs observe → story → board → pages without gaps", () => {
  const plan = replayPlan(readDemo(withStory()).stories[0], 2);
  assert.deepEqual(
    plan.phases.map((phase) => phase.key),
    ["observe", "story", "board", "pages"],
  );
  for (let i = 1; i < plan.phases.length; i++)
    assert.equal(plan.phases[i].start, plan.phases[i - 1].end);
  assert.equal(plan.total, plan.phases.at(-1)!.end);
  // every photo note is fully typed inside its own slot
  for (const [index, slot] of plan.photos.entries()) {
    const note = story().photos[index];
    const text = note.visible + note.uncertain;
    assert.equal(typed(text, slot.end - slot.start, slot.cps), text);
    assert.ok(slot.end <= plan.phases[0].end);
  }
  // the story body has finished typing before the board phase begins
  assert.equal(
    typed(story().body, plan.phases[1].end - plan.story.body, plan.story.bodyCps),
    story().body,
  );
  assert.ok(plan.pages.start + plan.pages.gap + plan.pages.draw <= plan.total);
  assert.equal(replayPhaseAt(plan, 0), "observe");
  assert.equal(replayPhaseAt(plan, plan.phases[2].start), "board");
  assert.equal(replayPhaseAt(plan, plan.total + 5), "pages");
});

test("playground timeline matches the film: cut pages back to back, flips overlap by 0.7 s", () => {
  const cut = playgroundTimeline(4, 7.5, "layers");
  assert.equal(cut.transition, 0);
  assert.equal(cut.total, 30);
  assert.deepEqual(cut.pages.map((page) => page.from), [0, 7.5, 15, 22.5]);
  const flip = playgroundTimeline(4, 7.5, "flip");
  assert.equal(flip.transition, 0.7);
  assert.ok(Math.abs(flip.total - (30 - 3 * 0.7)) < 1e-9);
  // short pages cap the turn at 45 % of a page (src/timeline.ts)
  assert.equal(playgroundTimeline(2, 1, "flip").transition, 13 / 30);
  assert.equal(playgroundTimeline(1, 6, "flip").transition, 0);

  assert.deepEqual(playgroundFrame(cut, 7.4).index, 0);
  assert.deepEqual(playgroundFrame(cut, 7.5).index, 1);
  assert.equal(playgroundFrame(cut, 99).index, 3);
  const turning = playgroundFrame(flip, 7.5 - 0.35);
  assert.equal(turning.index, 0);
  assert.ok(Math.abs(turning.flip - 0.5) < 1e-9);
  assert.equal(playgroundFrame(flip, 7.5 - 0.71).flip, 0);
  assert.equal(playgroundFrame(flip, 7.5).index, 1);
  assert.equal(playgroundFrame(flip, flip.total).flip, 0, "the last page never turns");
});

test("diary plates follow Scene.tsx timing and LayerWipe filters", () => {
  assert.equal(TREATMENT_FILTER.bw, "grayscale(1) contrast(1.72) brightness(1.12)");
  const start = plateProgress(0, 10);
  assert.deepEqual(start, { text: 0, bw: 0, detail: 0, color: 0 });
  const mid = plateProgress(1.6, 10);
  assert.equal(mid.text, 1);
  assert.equal(mid.bw, 0);
  assert.equal(plateProgress(1.6 + 1.6, 10).bw, 0.5);
  assert.equal(plateProgress(4, 10).bw, 0.84375);
  const end = plateProgress(8.8, 10);
  assert.deepEqual(end, { text: 1, bw: 1, detail: 1, color: 1 });
  assert.equal(revealProgress(0.5, 0, 1), 0.5);
  assert.equal(revealProgress(0.25, 0, 1), 0.15625);
});

test("diary plates cut text and drawing bands into the film's plate boxes", () => {
  const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 0.01, `${a} ≈ ${b}`);
  const { text, art } = diaryPlates(
    { captionTop: 0.05, captionBottom: 0.25, split: 0.3 },
    960,
    1280,
  );
  assert.ok(text);
  // TextWipe box: left 96, top 86, 888 × 288 of 1080 × 1440
  close(text.box.left, (96 / 1080) * 100);
  close(text.box.top, (86 / 1440) * 100);
  close(text.box.width, (888 / 1080) * 100);
  // the band (960 × 256) fills the 1536 × 512 plate width, then the plate's
  // left/top 864 × 288 inside the box
  close(text.window.left, 0);
  close(text.window.width, (864 / 888) * 100);
  close(text.window.top, (((512 - 256 * 1.6) / 2) * 0.5625 / 288) * 100);
  close(text.image.top, -25);
  close(text.image.height, 500);
  // LayerWipe box: 74/382 inset, art band 960 × 896 contained in 1024² → 932²
  close(art.box.left, (74 / 1080) * 100);
  close(art.box.top, (382 / 1440) * 100);
  close(art.box.height, (1016 / 1440) * 100);
  const scale = 932 / 1024;
  close(art.window.width, 100);
  close(art.window.top, ((42 + ((1024 - (896 * 1024) / 960) / 2) * scale) / 1016) * 100);
  close(art.image.top, (-0.3 / 0.7) * 100);
  // no layout → the whole page is one plate filling the frame
  const whole = diaryPlates(undefined, 960, 1280);
  assert.equal(whole.text, undefined);
  assert.deepEqual(whole.art.box, { left: 0, top: 0, width: 100, height: 100 });
  assert.deepEqual(whole.art.image, { left: 0, top: 0, width: 100, height: 100 });
});

test("page curl geometry is the PageFlipScene path", () => {
  const rest = pageFlipGeometry(0);
  assert.equal(rest.curl, 0);
  assert.match(rest.frontPath, /^M 0 0 H 1080 C 1080 446\.4 1080 100(8|7\.9+) 1080 1440 H 0 Z$/);
  const half = pageFlipGeometry(0.5);
  assert.equal(half.curl, 1);
  assert.equal(half.foldWidth, 24 + 1080 * 0.2);
  assert.ok(half.xBottom < half.xTop, "the bottom corner leads the turn");
  const done = pageFlipGeometry(1);
  assert.equal(done.xTop, 0);
  assert.equal(done.xBottom, 0);
  assert.equal(pageFlipGeometry(2).xTop, 0);
});

// ---- package-side data functions (scripts/package-demo.ts) ----

const syntheticPage = (blocks: { top: number; height: number; left?: number; width?: number }[]) =>
  sharp({ create: { width: 600, height: 800, channels: 3, background: "#ffffff" } })
    .composite(
      blocks.map((block) => ({
        input: {
          create: {
            width: block.width ?? 600,
            height: block.height,
            channels: 3 as const,
            background: "#333333",
          },
        },
        left: block.left ?? 0,
        top: block.top,
      })),
    )
    .png()
    .toBuffer();

test("pageLayout finds the caption band and the white gap above the drawing", async () => {
  // caption text 60–140px (half width), white gap, drawing from 340px down
  const layout = await pageLayout(
    await syntheticPage([
      { top: 60, height: 80, left: 150, width: 300 },
      { top: 340, height: 440 },
    ]),
  );
  assert.ok(layout, "a page with a clear gap gets a split");
  assert.ok(Math.abs(layout.captionTop - 0.0625) <= 0.01, `captionTop ${layout.captionTop}`);
  assert.ok(Math.abs(layout.captionBottom - 0.19) <= 0.01, `captionBottom ${layout.captionBottom}`);
  // split sits in the middle of the searched part of the gap, above the drawing
  assert.ok(layout.captionBottom <= layout.split && layout.split < 340 / 800, `split ${layout.split}`);
  assert.ok(Math.abs(layout.split - 0.311) <= 0.01, `split ${layout.split}`);
});

test("pageLayout gives up (whole-page plate) when there is no clear gap", async () => {
  assert.equal(await pageLayout(await syntheticPage([{ top: 0, height: 800 }])), undefined);
  // drawing only, no caption above it
  assert.equal(await pageLayout(await syntheticPage([{ top: 340, height: 440 }])), undefined);
});

test("renderOgImage builds a 1200×630 JPEG share card", async () => {
  const photo = await sharp({ create: { width: 300, height: 400, channels: 3, background: "#7a9a6b" } })
    .jpeg()
    .toBuffer();
  const art = await syntheticPage([{ top: 60, height: 80 }, { top: 340, height: 440 }]);
  const card = await renderOgImage(photo, art);
  const meta = await sharp(card).metadata();
  assert.equal(meta.format, "jpeg");
  assert.equal(meta.width, 1200);
  assert.equal(meta.height, 630);
  assert.ok(card.length < 300_000, `share card stays small (${card.length} bytes)`);
});
