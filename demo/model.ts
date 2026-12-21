export const HERO_PHOTO_SIZES =
  "(max-width: 600px) 44vw, (max-width: 850px) 38vw, 300px";
export const HERO_ART_SIZES =
  "(max-width: 600px) 54vw, (max-width: 850px) 48vw, 390px";

export type DemoPhoto = {
  id: string;
  name?: string;
  thumbnail: string;
  preview?: string;
  original: string;
  srcSet?: string;
  imageWidth?: number;
  imageHeight?: number;
};
export type DemoScene = {
  id: string;
  text: string;
  image: string;
  thumbnail?: string;
  preview?: string;
  imageSrcSet?: string;
  imageWidth?: number;
  imageHeight?: number;
  photoIds: string[];
  from: number;
  duration: number;
  /** Text/art split of the page (fractions of its height), as the film derives its plates. */
  layout?: PageLayout;
};
export type PageLayout = {
  captionTop: number;
  captionBottom: number;
  split: number;
};
export type DemoTransition = "cut" | "page-flip";
export type DemoCase = {
  id: string;
  title: string;
  styleLabel: string;
  transitionLabel: string;
  duration: number;
  video: string;
  photos: DemoPhoto[];
  scenes: DemoScene[];
  /** Cases rendered from the same story (same photos, different styles) share one id. */
  storyId?: string;
  transition?: DemoTransition;
  /** True when the film carries background music; absent/false means silent. */
  audio?: boolean;
};
export type DemoStory = {
  id: string;
  title: string;
  summary: string;
  body: string;
  caseIds: string[];
  /** Attribution for the story's photos (e.g. a stock-photo licence). */
  credit?: string;
  photos: { id: string; visible: string; uncertain: string }[];
  scenes: { id: string; text: string; visual: string; photoIds: string[] }[];
};
export type StoryGroup = {
  /** "" groups legacy cases that carry no story id. */
  id: string;
  title: string;
  story?: DemoStory;
  cases: DemoCase[];
};

const object = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === "object" && !Array.isArray(value));
const text = (value: unknown): value is string =>
  typeof value === "string" && Boolean(value.trim());
const asset = (value: unknown): value is string =>
  text(value) &&
  /^(\.\/)?assets\//.test(value) &&
  !value.split("/").includes("..") &&
  !value.includes("\\");
const number = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
const dimension = (value: unknown) =>
  value === undefined ||
  (number(value) && Number.isInteger(value) && value > 0);
const preview = (value: unknown): value is string | undefined =>
  value === undefined ||
  (typeof value === "string" &&
    value.length <= 8192 &&
    /^data:image\/webp;base64,UklGR[A-Za-z0-9+/]*={0,2}$/.test(value) &&
    value.slice("data:image/webp;base64,".length).length % 4 === 0);
const fraction = (value: unknown): value is number =>
  number(value) && value >= 0 && value <= 1;
const layout = (value: unknown): value is PageLayout | undefined =>
  value === undefined ||
  (object(value) &&
    fraction(value.captionTop) &&
    fraction(value.captionBottom) &&
    fraction(value.split) &&
    value.captionTop < value.captionBottom &&
    value.captionBottom <= value.split &&
    value.split < 1);
const sourceSet = (value: unknown): value is string | undefined => {
  if (value === undefined) return true;
  if (typeof value !== "string" || !value.trim()) return false;
  const widths = new Set<number>();
  return value.split(",").every((candidate) => {
    const match = /^(\S+)\s+(\d+)w$/.exec(candidate.trim());
    if (!match || !asset(match[1])) return false;
    const width = Number(match[2]);
    if (!Number.isSafeInteger(width) || width <= 0 || widths.has(width))
      return false;
    widths.add(width);
    return true;
  });
};

/** Only display complete, internally traceable static work; never synthesize results. */
export function readCases(value: unknown): DemoCase[] {
  const records = Array.isArray(value)
    ? value
    : object(value)
      ? value.cases
      : undefined;
  if (!Array.isArray(records) || !records.length)
    throw new Error("作品资料尚未准备好。");
  return records.map((record) => {
    if (
      !object(record) ||
      !["id", "title", "styleLabel", "transitionLabel"].every((key) =>
        text(record[key]),
      ) ||
      !number(record.duration) ||
      record.duration <= 0 ||
      !asset(record.video) ||
      !Array.isArray(record.photos) ||
      !record.photos.length ||
      !Array.isArray(record.scenes) ||
      !record.scenes.length
    )
      throw new Error("作品资料不完整。");
    const photos: DemoPhoto[] = record.photos.map((photo) => {
      if (
        !object(photo) ||
        !text(photo.id) ||
        !asset(photo.original) ||
        !asset(photo.thumbnail) ||
        !preview(photo.preview) ||
        !sourceSet(photo.srcSet) ||
        !dimension(photo.imageWidth) ||
        !dimension(photo.imageHeight)
      )
        throw new Error("照片资料不完整。");
      return {
        id: photo.id,
        name: typeof photo.name === "string" ? photo.name : undefined,
        original: photo.original,
        thumbnail: photo.thumbnail,
        preview: photo.preview as string | undefined,
        srcSet: photo.srcSet as string | undefined,
        imageWidth: photo.imageWidth as number | undefined,
        imageHeight: photo.imageHeight as number | undefined,
      };
    });
    const photoIds = new Set(photos.map((photo) => photo.id));
    if (photoIds.size !== photos.length) throw new Error("照片编号重复。");
    const scenes: DemoScene[] = record.scenes.map((scene) => {
      if (
        !object(scene) ||
        !text(scene.id) ||
        !text(scene.text) ||
        !asset(scene.image) ||
        (scene.thumbnail !== undefined && !asset(scene.thumbnail)) ||
        !preview(scene.preview) ||
        !sourceSet(scene.imageSrcSet) ||
        !dimension(scene.imageWidth) ||
        !dimension(scene.imageHeight) ||
        !Array.isArray(scene.photoIds) ||
        !scene.photoIds.every(
          (id) => typeof id === "string" && photoIds.has(id),
        ) ||
        !number(scene.from) ||
        scene.from < 0 ||
        !number(scene.duration) ||
        scene.duration <= 0 ||
        scene.from >= Number(record.duration) ||
        !layout(scene.layout)
      )
        throw new Error("页面与照片的对应关系不完整。");
      return {
        id: scene.id,
        text: scene.text,
        image: scene.image,
        thumbnail: scene.thumbnail as string | undefined,
        preview: scene.preview as string | undefined,
        imageSrcSet: scene.imageSrcSet as string | undefined,
        imageWidth: scene.imageWidth as number | undefined,
        imageHeight: scene.imageHeight as number | undefined,
        photoIds: scene.photoIds as string[],
        from: scene.from,
        duration: scene.duration,
        ...(scene.layout
          ? {
              layout: {
                captionTop: (scene.layout as PageLayout).captionTop,
                captionBottom: (scene.layout as PageLayout).captionBottom,
                split: (scene.layout as PageLayout).split,
              },
            }
          : {}),
      };
    });
    if (
      new Set(scenes.map((scene) => scene.id)).size !== scenes.length ||
      photos.some(
        (photo) => !scenes.some((scene) => scene.photoIds.includes(photo.id)),
      )
    )
      throw new Error("照片与页面的对应关系不完整。");
    if (
      (record.storyId !== undefined && !text(record.storyId)) ||
      (record.transition !== undefined &&
        record.transition !== "cut" &&
        record.transition !== "page-flip") ||
      (record.audio !== undefined && typeof record.audio !== "boolean")
    )
      throw new Error("作品资料不完整。");
    return {
      id: String(record.id),
      title: String(record.title),
      styleLabel: String(record.styleLabel),
      transitionLabel: String(record.transitionLabel),
      duration: record.duration,
      video: record.video,
      photos,
      scenes,
      ...(record.storyId ? { storyId: record.storyId as string } : {}),
      ...(record.transition
        ? { transition: record.transition as DemoTransition }
        : {}),
      ...(record.audio === true ? { audio: true } : {}),
    };
  });
}

const plain = (value: unknown): value is string => typeof value === "string";
/**
 * Story-level process data (observations, story text, storyboard) is optional:
 * an older payload simply has none, and a record that does not match its
 * published cases is dropped rather than shown out of context.
 */
export function readStories(value: unknown, cases: DemoCase[]): DemoStory[] {
  const records = object(value) ? value.stories : undefined;
  if (!Array.isArray(records)) return [];
  const seen = new Set<string>();
  const stories: DemoStory[] = [];
  for (const record of records) {
    if (
      !object(record) ||
      !text(record.id) ||
      seen.has(record.id) ||
      !text(record.title) ||
      !plain(record.summary) ||
      !text(record.body) ||
      !Array.isArray(record.caseIds) ||
      !Array.isArray(record.photos) ||
      !Array.isArray(record.scenes) ||
      !record.scenes.length ||
      (record.credit !== undefined &&
        (!text(record.credit) || record.credit.length > 120))
    )
      continue;
    const id = record.id;
    const caseIds = record.caseIds as unknown[];
    const linked = cases.filter((item) => item.storyId === id);
    if (
      !linked.length ||
      caseIds.length !== linked.length ||
      !linked.every((item) => caseIds.includes(item.id))
    )
      continue;
    const photos = record.photos.filter(
      (photo): photo is DemoStory["photos"][number] =>
        object(photo) &&
        text(photo.id) &&
        text(photo.visible) &&
        plain(photo.uncertain),
    );
    const photoIds = new Set(photos.map((photo) => photo.id));
    const scenes = record.scenes.filter(
      (scene): scene is DemoStory["scenes"][number] =>
        object(scene) &&
        text(scene.id) &&
        text(scene.text) &&
        plain(scene.visual) &&
        Array.isArray(scene.photoIds) &&
        scene.photoIds.every(
          (photoId) => typeof photoId === "string" && photoIds.has(photoId),
        ),
    );
    if (
      photos.length !== record.photos.length ||
      photoIds.size !== photos.length ||
      scenes.length !== record.scenes.length ||
      !linked.every((item) =>
        photos.every((photo) =>
          item.photos.some((candidate) => candidate.id === photo.id),
        ),
      )
    )
      continue;
    seen.add(id);
    stories.push({
      id,
      title: record.title,
      summary: record.summary,
      body: record.body,
      caseIds: linked.map((item) => item.id),
      ...(typeof record.credit === "string"
        ? { credit: record.credit.trim() }
        : {}),
      photos: photos.map(({ id, visible, uncertain }) => ({
        id,
        visible,
        uncertain,
      })),
      scenes: scenes.map(({ id, text, visual, photoIds }) => ({
        id,
        text,
        visual,
        photoIds: [...photoIds],
      })),
    });
  }
  return stories;
}

export function readDemo(value: unknown) {
  const cases = readCases(value);
  return { cases, stories: readStories(value, cases) };
}

/** One group per story, in publication order; each group lists its styles. */
export function groupCasesByStory(
  cases: DemoCase[],
  stories: DemoStory[],
): StoryGroup[] {
  const groups: StoryGroup[] = [];
  for (const item of cases) {
    const id = item.storyId || "";
    let group = groups.find((candidate) => candidate.id === id);
    if (!group) {
      const story = id
        ? stories.find((candidate) => candidate.id === id)
        : undefined;
      group = { id, title: story?.title || item.title, story, cases: [] };
      groups.push(group);
    }
    group.cases.push(item);
  }
  return groups;
}

export const scenesForPhoto = (item: DemoCase, photoId: string) =>
  item.scenes.filter((scene) => scene.photoIds.includes(photoId));
export function sceneSegment(item: DemoCase, scene: DemoScene) {
  const start = Math.min(
    Math.max(scene.from, 0),
    Math.max(0, item.duration - 0.05),
  );
  const nextStart = Math.min(
    ...item.scenes
      .filter((other) => other.from > scene.from)
      .map((other) => other.from),
    item.duration,
  );
  return {
    start,
    end: Math.min(
      item.duration,
      nextStart,
      Math.max(start, scene.from + scene.duration),
    ),
  };
}
// Both published films use 30 fps. Stop before the next page's reveal begins.
export function sceneLastFrame(item: DemoCase, scene: DemoScene) {
  const segment = sceneSegment(item, scene);
  return Math.max(segment.start, segment.end - 1 / 30);
}
export const sceneAtTime = (item: DemoCase, time: number) =>
  [...item.scenes]
    .sort((a, b) => a.from - b.from)
    .filter((scene) => scene.from <= Math.max(0, time))
    .at(-1) || item.scenes[0];

/* ------------------------------------------------------------------------ *
 * Generation replay: typing + phase timing (pure, so it can be tested).
 * ------------------------------------------------------------------------ */

/** The part of `text` typed after `elapsed` seconds at `cps` characters/second. */
export function typed(text: string, elapsed: number, cps: number) {
  const chars = Array.from(text);
  if (!(elapsed > 0) || !(cps > 0)) return "";
  return chars.slice(0, Math.min(chars.length, Math.floor(elapsed * cps))).join("");
}
const length = (value: string) => Array.from(value).length;

export type ReplayPhaseKey = "observe" | "story" | "board" | "pages";
export type ReplayPlan = {
  total: number;
  phases: { key: ReplayPhaseKey; start: number; end: number }[];
  photos: { id: string; start: number; end: number; cps: number }[];
  story: {
    title: number;
    summary: number;
    body: number;
    titleCps: number;
    summaryCps: number;
    bodyCps: number;
  };
  board: { start: number; gap: number };
  pages: { start: number; gap: number; draw: number };
};
// Each photo gets long enough to type its notes and then leave them on the
// page for a moment to be read before the next photo takes over.
const PHOTO_SLOT = 2.4;
const PHOTO_TYPE = 1.5;
/**
 * Photos are read one after another, then the story is written, the
 * storyboard cards are dealt and finally every page draws itself in.
 */
export function replayPlan(story: DemoStory, pageCount: number): ReplayPlan {
  let at = 0;
  const phases: ReplayPlan["phases"] = [];
  const phase = (key: ReplayPhaseKey, duration: number) => {
    phases.push({ key, start: at, end: at + duration });
    at += duration;
    return phases.at(-1)!.start;
  };
  const observeStart = phase(
    "observe",
    Math.max(1, story.photos.length) * PHOTO_SLOT + 0.7,
  );
  const photos = story.photos.map((photo, index) => ({
    id: photo.id,
    start: observeStart + index * PHOTO_SLOT,
    end: observeStart + (index + 1) * PHOTO_SLOT,
    cps: Math.max(40, (length(photo.visible) + length(photo.uncertain)) / PHOTO_TYPE),
  }));
  const titleCps = 14,
    summaryCps = 26,
    bodyCps = 34;
  const titleTime = length(story.title) / titleCps;
  const summaryTime = length(story.summary) / summaryCps;
  const bodyTime = length(story.body) / bodyCps;
  const storyStart = phase(
    "story",
    0.3 + titleTime + 0.2 + summaryTime + 0.25 + bodyTime + 1.1,
  );
  const title = storyStart + 0.3;
  const summary = title + titleTime + 0.2;
  const body = summary + summaryTime + 0.25;
  const cards = Math.max(1, story.scenes.length);
  const boardGap = 0.5;
  const boardStart = phase("board", 0.35 + cards * boardGap + 2);
  const pages = Math.max(1, pageCount);
  const pageGap = 0.55,
    draw = 2.6;
  const pagesStart = phase("pages", 0.3 + (pages - 1) * pageGap + draw + 0.9);
  return {
    total: at,
    phases,
    photos,
    story: { title, summary, body, titleCps, summaryCps, bodyCps },
    board: { start: boardStart + 0.35, gap: boardGap },
    pages: { start: pagesStart + 0.3, gap: pageGap, draw },
  };
}
export const replayPhaseAt = (plan: ReplayPlan, time: number) =>
  plan.phases.find((phase) => time < phase.end)?.key ||
  plan.phases.at(-1)!.key;

/* ------------------------------------------------------------------------ *
 * "动手试试" playground: the film's two effects, recreated for the browser.
 * Mirrors src/Scene.tsx, src/LayerWipe.tsx, src/TextWipe.tsx,
 * src/StoryboardVideo.tsx and src/timeline.ts (1080×1440 @ 30 fps).
 * ------------------------------------------------------------------------ */

export const FILM_WIDTH = 1080;
export const FILM_HEIGHT = 1440;
const FPS = 30;
/** Same strings as treatmentFilter in src/LayerWipe.tsx. */
export const TREATMENT_FILTER = {
  bw: "grayscale(1) contrast(1.72) brightness(1.12)",
  detail: "grayscale(1) contrast(1.28) brightness(1.055)",
  color: "brightness(1.035) contrast(1.04)",
} as const;
/**
 * Plate timing as ratios of the page duration (src/Scene.tsx with a detail
 * plate): text first, then bw → detail → colour, all wiping left → right.
 */
export const LAYER_SCHEDULE = [
  { plate: "text", start: 0, duration: 0.16 },
  { plate: "bw", start: 0.16, duration: 0.32 },
  { plate: "detail", start: 0.48, duration: 0.17 },
  { plate: "color", start: 0.65, duration: 0.23 },
] as const;
export type PlateName = (typeof LAYER_SCHEDULE)[number]["plate"];

export const smoothstep = (value: number) => value * value * (3 - 2 * value);
/** src/easing.ts revealProgress, in seconds instead of frames. */
export function revealProgress(time: number, start: number, duration: number) {
  const linear = Math.min(
    1,
    Math.max(0, (time - start) / Math.max(1 / FPS, duration)),
  );
  return smoothstep(linear);
}

export type PlaygroundMode = "layers" | "flip";
export type PlaygroundTimeline = {
  mode: PlaygroundMode;
  pageSeconds: number;
  transition: number;
  total: number;
  pages: { from: number; duration: number }[];
};
/** src/timeline.ts: page-flip overlaps pages by min(0.7 s, 45 % of a page). */
export function playgroundTimeline(
  count: number,
  pageSeconds: number,
  mode: PlaygroundMode,
): PlaygroundTimeline {
  const frames = Math.round(pageSeconds * FPS);
  const transitionFrames =
    mode === "flip" && count > 1
      ? Math.min(Math.round(0.7 * FPS), Math.max(1, Math.floor(frames * 0.45)))
      : 0;
  const pages = Array.from({ length: Math.max(0, count) }, (_, index) => ({
    from: (index * (frames - transitionFrames)) / FPS,
    duration: frames / FPS,
  }));
  return {
    mode,
    pageSeconds: frames / FPS,
    transition: transitionFrames / FPS,
    total: count
      ? (count * frames - (count - 1) * transitionFrames) / FPS
      : 0,
    pages,
  };
}
/** Which page is on top at `time`, its local time and its flip progress. */
export function playgroundFrame(timeline: PlaygroundTimeline, time: number) {
  const last = timeline.pages.length - 1;
  const t = Math.min(Math.max(0, time), timeline.total);
  let index = timeline.pages.findIndex((page) => t < page.from + page.duration);
  if (index < 0) index = Math.max(0, last);
  const page = timeline.pages[index] || { from: 0, duration: 0 };
  const local = t - page.from;
  const flip =
    timeline.mode === "flip" && index < last
      ? revealProgress(
          local,
          page.duration - timeline.transition,
          timeline.transition,
        )
      : 0;
  return { index, local, flip };
}
/** Clip progress (0..1) of every diary plate at `local` seconds into a page. */
export function plateProgress(local: number, pageSeconds: number) {
  return Object.fromEntries(
    LAYER_SCHEDULE.map((item) => [
      item.plate,
      revealProgress(
        local,
        item.start * pageSeconds,
        item.duration * pageSeconds,
      ),
    ]),
  ) as Record<PlateName, number>;
}

type Rect = { left: number; top: number; width: number; height: number };
export type Plate = {
  /** Wipe box, % of the 1080×1440 frame (the film's plate box). */
  box: Rect;
  /** Visible part of the page, % of the box. */
  window: Rect;
  /** The whole page image, % of the window. */
  image: Rect;
};
const pct = (value: number, of: number) => Number(((value / of) * 100).toFixed(4));
function plate(
  box: { x: number; y: number; w: number; h: number },
  inner: { w: number; h: number; align: "left-top" | "center" },
  page: { w: number; h: number },
  band: { top: number; bottom: number },
): Plate {
  // The film first fits the cut-out band into an intermediate plate image
  // (sharp `contain`, centred) and then fits that plate into its box.
  const bandHeight = (band.bottom - band.top) * page.h;
  const s1 = Math.min(inner.w / page.w, inner.h / bandHeight);
  const bandW = page.w * s1,
    bandH = bandHeight * s1;
  const s0 = Math.min(box.w / inner.w, box.h / inner.h);
  const innerX = inner.align === "center" ? (box.w - inner.w * s0) / 2 : 0;
  const innerY = inner.align === "center" ? (box.h - inner.h * s0) / 2 : 0;
  const win = {
    x: innerX + ((inner.w - bandW) / 2) * s0,
    y: innerY + ((inner.h - bandH) / 2) * s0,
    w: bandW * s0,
    h: bandH * s0,
  };
  return {
    box: {
      left: pct(box.x, FILM_WIDTH),
      top: pct(box.y, FILM_HEIGHT),
      width: pct(box.w, FILM_WIDTH),
      height: pct(box.h, FILM_HEIGHT),
    },
    window: {
      left: pct(win.x, box.w),
      top: pct(win.y, box.h),
      width: pct(win.w, box.w),
      height: pct(win.h, box.h),
    },
    image: {
      left: 0,
      top: pct(-band.top * page.h, bandHeight),
      width: 100,
      height: pct(page.h, bandHeight),
    },
  };
}
/**
 * Where the text plate (TextWipe) and the drawing plates (LayerWipe) sit in
 * the 1080×1440 frame, cut from one page image by its published layout.
 * Without a layout the whole page is one drawing plate.
 */
export function diaryPlates(
  layout: PageLayout | undefined,
  pageWidth = 960,
  pageHeight = 1280,
): { text?: Plate; art: Plate } {
  const page = { w: pageWidth, h: pageHeight };
  if (!layout)
    return {
      art: plate(
        { x: 0, y: 0, w: FILM_WIDTH, h: FILM_HEIGHT },
        { w: FILM_WIDTH, h: FILM_HEIGHT, align: "center" },
        page,
        { top: 0, bottom: 1 },
      ),
    };
  return {
    text: plate(
      { x: 96, y: 86, w: 888, h: 288 },
      { w: 1536, h: 512, align: "left-top" },
      page,
      { top: layout.captionTop, bottom: layout.captionBottom },
    ),
    art: plate(
      { x: 74, y: 382, w: FILM_WIDTH - 148, h: FILM_HEIGHT - 382 - 42 },
      { w: 1024, h: 1024, align: "center" },
      page,
      { top: layout.split, bottom: 1 },
    ),
  };
}

/** Port of PageFlipScene's curl geometry (src/StoryboardVideo.tsx). */
export function pageFlipGeometry(
  progress: number,
  width = FILM_WIDTH,
  height = FILM_HEIGHT,
) {
  const flipProgress = Math.min(1, Math.max(0, progress));
  const bottomProgress = Math.min(1, flipProgress / 0.78);
  const topProgress = Math.max(0, (flipProgress - 0.28) / 0.72);
  const xTop = width * (1 - topProgress);
  const xBottom = width * (1 - bottomProgress);
  const curl = Math.sin(flipProgress * Math.PI);
  const bow = width * 0.19 * curl;
  const controlTopX = Math.min(width, xTop + bow);
  const controlBottomX = Math.min(width, xBottom + bow * 0.78);
  const foldWidth = 24 + width * 0.2 * curl;
  const outerTop = Math.min(width, xTop + foldWidth);
  const outerBottom = Math.min(width, xBottom + foldWidth * 0.72);
  const outerControlTop = Math.min(width, controlTopX + foldWidth * 0.78);
  const outerControlBottom = Math.min(width, controlBottomX + foldWidth * 0.58);
  const edge = `C ${controlTopX} ${height * 0.31} ${controlBottomX} ${height * 0.7} ${xBottom} ${height}`;
  return {
    curl,
    foldWidth,
    xTop,
    xBottom,
    frontPath: `M 0 0 H ${xTop} ${edge} H 0 Z`,
    foldPath: `M ${xTop} 0 ${edge} L ${outerBottom} ${height} C ${outerControlBottom} ${height * 0.7} ${outerControlTop} ${height * 0.31} ${outerTop} 0 Z`,
    foldLine: `M ${xTop} 0 ${edge}`,
  };
}
