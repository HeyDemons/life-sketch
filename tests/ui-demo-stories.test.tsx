import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DemoApp } from "../demo/main";

const CREDIT = "照片：Gustavo Fring / Pexels（Pexels License）";
const makeCase = (
  id: string,
  storyId: string,
  title: string,
  styleLabel: string,
  photoPrefix: string,
  extra: Record<string, unknown> = {},
) => ({
  id,
  storyId,
  title,
  styleLabel,
  transitionLabel: "翻书",
  transition: "page-flip",
  duration: 9.3,
  video: `./assets/${id}.mp4`,
  photos: [1, 2].map((index) => ({
    id: `${photoPrefix}-${index}`,
    original: `./assets/${photoPrefix}-${index}.jpg`,
    thumbnail: `./assets/${photoPrefix}-${index}-thumb.jpg`,
  })),
  scenes: [1, 2].map((index) => ({
    id: `${id}-scene-${index}`,
    text: `${title}第${index}页。`,
    image: `./assets/${id}-${index}.webp`,
    photoIds: [`${photoPrefix}-${index}`],
    from: (index - 1) * 4.3,
    duration: 5,
  })),
  ...extra,
});
const story = (
  id: string,
  title: string,
  photoPrefix: string,
  caseIds: string[],
  scenes: { id: string; text: string; photoIds: string[] }[],
  extra: Record<string, unknown> = {},
) => ({
  id,
  title,
  summary: `${title}的摘要`,
  body: `${title}的正文`,
  caseIds,
  photos: [1, 2].map((index) => ({
    id: `${photoPrefix}-${index}`,
    visible: `照片${index}里看得见的内容`,
    uncertain: "",
  })),
  scenes: scenes.map((scene) => ({ ...scene, visual: "画面" })),
  ...extra,
});
const autumn = [
  makeCase("pencil", "story-autumn", "彩铅作品", "彩铅", "autumn"),
  makeCase("watercolor", "story-autumn", "水彩作品", "水彩", "autumn"),
];
const dumplings = makeCase(
  "sunlit",
  "story-dumplings",
  "饺子作品",
  "暖光童画绘本",
  "kitchen",
  { audio: true },
);
const payload = {
  schema: "life-sketch-static-demo-v2",
  cases: [...autumn, dumplings],
  stories: [
    story("story-autumn", "秋意", "autumn", ["pencil", "watercolor"], autumn[0].scenes),
    story("story-dumplings", "一起包出来的饺子", "kitchen", ["sunlit"], dumplings.scenes, {
      credit: CREDIT,
    }),
  ],
};

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      new Response(JSON.stringify(payload), {
        headers: { "Content-Type": "application/json" },
      }),
    ),
  );
});

it("a second story switches the film, says it has music and credits its photos; the first story stays silent and uncredited", async () => {
  const user = userEvent.setup();
  render(<DemoApp />);
  const chooser = await screen.findByRole("group", { name: "选择故事" });
  expect(screen.getByLabelText("彩铅作品 · 静音成片")).toBeTruthy();
  expect(document.querySelector(".photo-credit")).toBeNull();
  expect(screen.getByText("同一份回忆，两种笔触")).toBeTruthy();

  await user.click(within(chooser).getByRole("button", { name: "一起包出来的饺子" }));
  const video = screen.getByLabelText("饺子作品 · 配乐成片") as HTMLVideoElement;
  expect(video.getAttribute("src")).toBe("./assets/sunlit.mp4");
  expect(document.querySelector(".playback-time")?.textContent).toContain("配乐");
  expect(document.querySelector(".hero-facts")?.textContent).toContain("配乐短片");
  // One style only: no "two brushes" claim, just this story's brush.
  expect(screen.queryByText(/同一份回忆/)).toBeNull();
  expect(screen.getByText("这份回忆的笔触 · 翻书")).toBeTruthy();
  const credits = [...document.querySelectorAll(".photo-credit")];
  expect(credits.length).toBeGreaterThanOrEqual(2);
  expect(credits.every((item) => item.textContent === CREDIT)).toBe(true);
  expect(document.querySelector(".trace-credit")?.textContent).toBe(CREDIT);
  expect(document.querySelector(".rp-credit")?.textContent).toBe(CREDIT);
});
