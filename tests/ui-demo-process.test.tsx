import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { DemoApp } from "../demo/main";

const photos = [1, 2, 3].map((index) => ({
  id: `photo-${index}`,
  original: `./assets/photo-${index}.webp`,
  thumbnail: `./assets/photo-${index}-thumb.webp`,
}));
const scenes = (style: string) => [
  {
    id: "scene-1",
    text: "树影落在路上。",
    image: `./assets/${style}-first.webp`,
    photoIds: ["photo-1", "photo-2"],
    from: 0,
    duration: 5,
    layout: { captionTop: 0.05, captionBottom: 0.22, split: 0.3 },
  },
  {
    id: "scene-2",
    text: "秋叶留在伞上。",
    image: `./assets/${style}-second.webp`,
    photoIds: ["photo-3"],
    from: 5,
    duration: 5,
  },
];
const autumn = {
  id: "story-autumn",
  title: "秋意留在伞上",
  summary: "树影与落叶",
  body: "树影落在路上。\n秋叶留在伞上。",
  caseIds: ["pencil", "watercolor"],
  photos: [
    { id: "photo-1", visible: "林荫路与行人。", uncertain: "" },
    { id: "photo-2", visible: "高树与观光车。", uncertain: "车辆线路不确定。" },
    { id: "photo-3", visible: "透明伞上的落叶。", uncertain: "" },
  ],
  scenes: [
    { id: "scene-1", text: "树影落在路上。", visual: "林荫路两幅小画", photoIds: ["photo-1", "photo-2"] },
    { id: "scene-2", text: "秋叶留在伞上。", visual: "透明伞特写", photoIds: ["photo-3"] },
  ],
};
const cases = [
  {
    id: "pencil",
    storyId: "story-autumn",
    transition: "cut",
    title: "彩铅作品",
    styleLabel: "彩铅",
    transitionLabel: "逐层绘制",
    duration: 10,
    video: "./assets/pencil.mp4",
    photos,
    scenes: scenes("pencil"),
  },
  {
    id: "watercolor",
    storyId: "story-autumn",
    transition: "page-flip",
    title: "水彩作品",
    styleLabel: "水彩",
    transitionLabel: "翻书",
    duration: 9.3,
    video: "./assets/watercolor.mp4",
    photos,
    scenes: scenes("watercolor").map((scene, index) => ({
      ...scene,
      from: index ? 4.3 : 0,
    })),
  },
];
const people = {
  id: "people",
  storyId: "story-people",
  transition: "cut",
  title: "周末野餐 · 彩铅",
  styleLabel: "野餐彩铅",
  transitionLabel: "逐层绘制",
  duration: 5,
  video: "./assets/people.mp4",
  photos: [photos[0]],
  scenes: [{ ...scenes("people")[0], photoIds: ["photo-1"] }],
};
const peopleStory = {
  ...autumn,
  id: "story-people",
  title: "周末野餐",
  caseIds: ["people"],
  photos: [autumn.photos[0]],
  scenes: [{ ...autumn.scenes[0], photoIds: ["photo-1"] }],
};

let payload: unknown;
beforeEach(() => {
  payload = { schema: "life-sketch-static-demo-v2", stories: [autumn], cases };
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(payload))),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

it("replays the real process data with an accessible transcript and step controls", async () => {
  render(<DemoApp />);
  const section = (await screen.findByRole("heading", {
    name: /从 3 张照片/,
  })).closest("section")!;
  expect(section.id).toBe("process");
  // Full text stays available to assistive tech while the typing layer is hidden.
  expect(within(section).getByText(/照片 2：看见：高树与观光车。 不确定：车辆线路不确定。/)).toBeTruthy();
  expect(within(section).getByText("故事：秋意留在伞上")).toBeTruthy();
  expect(within(section).getByText(/第 1 页：树影落在路上。。画面：林荫路两幅小画/)).toBeTruthy();
  const steps = within(section).getByRole("group", { name: "选择回放步骤" });
  // Without an observer nothing autoplays; the finished last step is shown.
  expect(within(steps).getByRole("button", { name: /逐页绘制/ }).getAttribute("aria-pressed")).toBe("true");
  expect(section.querySelectorAll(".rp-pages li")).toHaveLength(2);
  fireEvent.click(within(steps).getByRole("button", { name: /写下故事/ }));
  expect(within(steps).getByRole("button", { name: /写下故事/ }).getAttribute("aria-pressed")).toBe("true");
  expect(section.querySelector(".rp-story")).not.toBeNull();
  expect(within(section).getByRole("button", { name: /暂停回放/ })).toBeTruthy();
  fireEvent.click(within(steps).getByRole("button", { name: /安排分镜/ }));
  expect(section.querySelectorAll(".rp-board li")).toHaveLength(2);
  expect(screen.getByRole("link", { name: "生成过程" }).getAttribute("href")).toBe("#process");
});

it("the playground follows the selected style's effect and lets visitors switch effect, duration and page", async () => {
  render(<DemoApp />);
  const section = (await screen.findByRole("heading", { name: /按下播放/ })).closest("section")!;
  await act(async () => {}); // flush the section's observer effect
  const layers = within(section).getByRole("button", { name: "逐层绘制" });
  const flip = within(section).getByRole("button", { name: "翻书" });
  expect(layers.getAttribute("aria-pressed")).toBe("true");
  // text plate first, then bw → detail → colour plates, all from one page image
  const plates = section.querySelectorAll(".pg-page")[0].querySelectorAll("[data-plate]");
  expect([...plates].map((plate) => plate.getAttribute("data-plate"))).toEqual([
    "text",
    "bw",
    "detail",
    "color",
  ]);
  expect([...plates].map((plate) => plate.querySelector("img")?.getAttribute("src"))).toEqual(
    Array(4).fill("./assets/pencil-first.webp"),
  );
  expect((plates[1].querySelector("img") as HTMLElement).style.filter).toContain("grayscale(1)");

  fireEvent.click(flip);
  expect(flip.getAttribute("aria-pressed")).toBe("true");
  expect(section.querySelector(".pg-page [data-plate]")).toBeNull();
  expect(section.querySelectorAll(".pg-fold")).toHaveLength(2);

  fireEvent.change(within(section).getByRole("slider", { name: "每页时长（秒）" }), {
    target: { value: "4.5" },
  });
  expect(within(section).getByText("4.5 秒")).toBeTruthy();

  fireEvent.click(within(section).getByRole("button", { name: "跳到第 2 页" }));
  expect(within(section).getByRole("button", { name: "跳到第 2 页" }).getAttribute("aria-current")).toBe("true");
  expect(within(section).getByRole("img", { name: /彩铅第 2 页 · 翻书演示：秋叶留在伞上。/ })).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "水彩" }));
  expect(within(section).getByRole("button", { name: "翻书" }).getAttribute("aria-pressed")).toBe("true");
  expect(section.querySelector(".pg-full")?.getAttribute("src")).toBe("./assets/watercolor-first.webp");
});

it("defers the playground's large page images until the section nears the viewport", async () => {
  const observers: { targets: Set<Element>; callback: IntersectionObserverCallback }[] = [];
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      targets = new Set<Element>();
      constructor(public callback: IntersectionObserverCallback) {
        observers.push(this);
      }
      observe = (target: Element) => this.targets.add(target);
      unobserve = (target: Element) => this.targets.delete(target);
      disconnect = () => this.targets.clear();
    },
  );
  render(<DemoApp />);
  const section = (await screen.findByRole("heading", { name: /按下播放/ })).closest("section")!;
  await act(async () => {}); // flush observer effects
  const sources = () =>
    [...section.querySelectorAll(".pg-stage img")].map((image) => image.getAttribute("src"));
  expect(sources().every((src) => src === null)).toBe(true);
  act(() => {
    for (const observer of [...observers])
      if (observer.targets.has(section))
        observer.callback(
          [{ target: section, isIntersecting: true, intersectionRatio: 1 } as unknown as IntersectionObserverEntry],
          observer as unknown as IntersectionObserver,
        );
  });
  expect(sources()).toContain("./assets/pencil-first.webp");
  expect(within(section).getByRole("button", { name: "暂停手绘动画" })).toBeTruthy();
});

it("groups cases by story so a second story appears without changing the style switch", async () => {
  payload = {
    stories: [autumn, peopleStory],
    cases: [...cases, people],
  };
  render(<DemoApp />);
  const chooser = await screen.findByRole("group", { name: "选择故事" });
  const styles = screen.getByRole("group", { name: "选择作品画风" });
  expect(within(styles).getAllByRole("button").map((button) => button.textContent)).toEqual(["彩铅", "水彩"]);
  fireEvent.click(within(chooser).getByRole("button", { name: "周末野餐" }));
  expect(within(chooser).getByRole("button", { name: "周末野餐" }).getAttribute("aria-pressed")).toBe("true");
  expect(within(styles).getAllByRole("button").map((button) => button.textContent)).toEqual(["野餐彩铅"]);
  expect(screen.getByRole("heading", { name: /从 1 张照片/ })).toBeTruthy();
});

it("old payloads without stories keep one style group and simply omit the replay", async () => {
  payload = { cases: cases.map(({ storyId: _story, transition: _transition, ...rest }) => rest) };
  render(<DemoApp />);
  await screen.findByRole("heading", { name: /按下播放/ });
  expect(screen.queryByRole("group", { name: "选择故事" })).toBeNull();
  expect(document.getElementById("process")).toBeNull();
  expect(screen.queryByRole("link", { name: "生成过程" })).toBeNull();
  expect(within(screen.getByRole("group", { name: "选择作品画风" })).getAllByRole("button")).toHaveLength(2);
});

it("with reduced motion a page dot jumps straight to that finished page", async () => {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("reduce"),
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  }));
  render(<DemoApp />);
  const section = (await screen.findByRole("heading", { name: /按下播放/ })).closest("section")!;
  await act(async () => {});
  fireEvent.click(within(section).getByRole("button", { name: "跳到第 2 页" }));
  expect(within(section).getByRole("button", { name: "跳到第 2 页" }).getAttribute("aria-current")).toBe("true");
  const page = section.querySelectorAll<HTMLElement>(".pg-page")[1];
  expect(page.style.visibility).toBe("visible");
  // reduced motion shows every plate fully drawn, no wipe
  page.querySelectorAll<HTMLElement>("[data-plate]").forEach((plate) => {
    expect(plate.style.clipPath).toBe("inset(0 0.000% 0 0)");
  });
  expect(section.querySelectorAll<HTMLElement>(".pg-page")[0].style.visibility).toBe("hidden");
});

it("the playground legend follows the plates it describes", async () => {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("reduce"),
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  }));
  render(<DemoApp />);
  const section = (await screen.findByRole("heading", { name: /按下播放/ })).closest("section")!;
  await act(async () => {});
  fireEvent.click(within(section).getByRole("button", { name: "跳到第 2 页" }));
  const chips = [...section.querySelectorAll<HTMLElement>(".pg-legend [data-step]")];
  expect(chips.map((chip) => chip.dataset.step)).toEqual(["text", "bw", "detail", "color"]);
  // reduced motion shows the finished page, so every step reads as done
  for (const chip of chips) {
    expect(chip.style.getPropertyValue("--fill")).toBe("1.000");
    expect(chip.hasAttribute("data-done")).toBe(true);
  }
  fireEvent.click(within(section).getByRole("button", { name: "翻书" }));
  const page = section.querySelector<HTMLElement>('.pg-legend [data-step="page"]')!;
  expect(page.style.getPropertyValue("--fill")).toBe("1.000");
});

it("a page image that fails to load does not leave the playground waiting forever", async () => {
  render(<DemoApp />);
  const section = (await screen.findByRole("heading", { name: /按下播放/ })).closest("section")!;
  await act(async () => {});
  const stage = section.querySelector<HTMLElement>(".pg-stage")!;
  expect(stage.querySelector(".pg-loading")).not.toBeNull();
  expect(stage.hasAttribute("data-ready")).toBe(false);
  fireEvent.error(stage.querySelector('.pg-page [data-plate="bw"] img')!);
  expect(stage.hasAttribute("data-ready")).toBe(true);
  expect(stage.querySelector(".pg-loading")).toBeNull();
  expect(stage.querySelector(".pg-failed")?.textContent).toMatch(/没能加载/);
});
