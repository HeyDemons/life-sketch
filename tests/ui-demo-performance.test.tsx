import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DemoApp } from "../demo/main";
import { HERO_ART_SIZES, HERO_PHOTO_SIZES } from "../demo/model";

const previews = [
  "data:image/webp;base64,UklGRigAAABXRUJQVlA4IBwAAABwAQCdASoDAAQABUB8JYwCdAFAAAD8xW8c+UAA",
  "data:image/webp;base64,UklGRi4AAABXRUJQVlA4ICIAAABwAQCdASoDAAQABUB8JZACdAIHgAD+zoKMJpLbLZaI2AAA",
  "data:image/webp;base64,UklGRigAAABXRUJQVlA4IBwAAAAwAQCdASoDAAQABUB8JQAAbgAA/m6/uT8KgAAA",
];
const photos = [1, 2, 3].map((index) => ({
  id: `photo-${index}`,
  original: `./assets/photo-${index}-768.webp`,
  thumbnail: `./assets/photo-${index}-thumb.webp`,
  preview: previews[index - 1],
  srcSet: `./assets/photo-${index}-480.webp 480w, ./assets/photo-${index}-768.webp 768w`,
  imageWidth: 768,
  imageHeight: 1024,
}));
const sample = {
  cases: [
    {
      id: "pencil",
      title: "彩铅作品",
      styleLabel: "彩铅",
      transitionLabel: "逐层绘制",
      duration: 9.3,
      video: "./assets/movie-hash.mp4",
      photos,
      scenes: [
        {
          id: "first",
          text: "树影落在路上。",
          image: "./assets/art-first-960.webp",
          thumbnail: "./assets/art-first-thumb.webp",
          preview: previews[0],
          imageSrcSet:
            "./assets/art-first-480.webp 480w, ./assets/art-first-960.webp 960w",
          imageWidth: 960,
          imageHeight: 1280,
          photoIds: ["photo-1", "photo-2"],
          from: 0,
          duration: 5,
        },
        {
          id: "second",
          text: "秋叶留在伞上。",
          image: "./assets/art-second-960.webp",
          thumbnail: "./assets/art-second-thumb.webp",
          preview: previews[2],
          imageSrcSet:
            "./assets/art-second-480.webp 480w, ./assets/art-second-960.webp 960w",
          imageWidth: 960,
          imageHeight: 1280,
          photoIds: ["photo-3"],
          from: 4.3,
          duration: 5,
        },
      ],
    },
  ],
};
const observers: TestObserver[] = [];
class TestObserver {
  targets = new Set<Element>();
  constructor(public callback: IntersectionObserverCallback) {
    observers.push(this);
  }
  observe = (target: Element) => this.targets.add(target);
  disconnect = () => this.targets.clear();
  unobserve = (target: Element) => this.targets.delete(target);
}
function setVisibility(target: Element, isIntersecting: boolean) {
  act(() => {
    for (const observer of [...observers])
      if (observer.targets.has(target))
        observer.callback(
          [{ target, isIntersecting } as IntersectionObserverEntry],
          observer as unknown as IntersectionObserver,
        );
  });
}
const reveal = (target: Element) => setVisibility(target, true);
beforeEach(() => {
  observers.length = 0;
  vi.stubGlobal("IntersectionObserver", TestObserver);
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(JSON.stringify(sample), {
          headers: { "Content-Type": "application/json" },
        }),
    ),
  );
});
afterEach(() => {
  document.getElementById("demo-data")?.remove();
  Reflect.deleteProperty(navigator, "connection");
});

it("uses responsive hero images and tiny strip assets while offscreen media stays deferred", async () => {
  render(<DemoApp />);
  const hero = await screen.findByRole("img", { name: "彩铅手绘故事页" });
  expect(hero.getAttribute("srcset")).toBe(
    sample.cases[0].scenes[1].imageSrcSet,
  );
  expect(hero.getAttribute("sizes")).toBe(HERO_ART_SIZES);
  expect(
    screen.getByRole("img", { name: "生活原照片" }).getAttribute("sizes"),
  ).toBe(HERO_PHOTO_SIZES);
  expect(
    screen.getByRole("img", { name: "第 1 页插画" }).getAttribute("src"),
  ).toBe("./assets/art-first-thumb.webp");
  const trace = screen.getByRole("img", { name: "照片对应的第 2 页插画" });
  expect(trace.getAttribute("src")).toBeNull();
  expect(trace.getAttribute("srcset")).toBeNull();
  const video = screen.getByLabelText(
    "彩铅作品 · 静音成片",
  ) as HTMLVideoElement;
  expect(video.getAttribute("preload")).toBe("none");
  expect(video.getAttribute("poster")).toBeNull();
  expect(video.getAttribute("src")).toBe("./assets/movie-hash.mp4");
  reveal(video.closest(".cinema")!);
  expect(video.getAttribute("preload")).toBe("metadata");
  expect(video.getAttribute("poster")).toBe("./assets/art-first-960.webp");
  expect(trace.getAttribute("src")).toBeNull();
  reveal(trace);
  const visible = screen.getByRole("img", { name: "照片对应的第 2 页插画" });
  expect(visible.getAttribute("src")).toBe("./assets/art-second-960.webp");
  expect(visible.getAttribute("loading")).toBe("eager");
});

it("an explicit photo selection immediately requests only its matching responsive image", async () => {
  render(<DemoApp />);
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "查看原照片 1" }));
  const image = screen.getByRole("img", { name: "照片对应的第 1 页插画" });
  expect(image.getAttribute("src")).toBe("./assets/art-first-960.webp");
  expect(image.getAttribute("srcset")).toBe(
    sample.cases[0].scenes[0].imageSrcSet,
  );
  expect(image.getAttribute("sizes")).toContain("420px");
  expect(image.getAttribute("loading")).toBe("eager");
  expect(image.getAttribute("aria-busy")).toBe("true");
  expect(
    image.parentElement!.querySelector(".selected-image-preview")?.getAttribute("src"),
  ).toBe(previews[0]);
  expect(
    within(document.querySelector(".trace-chain")!).getByText("树影落在路上。"),
  ).toBeTruthy();
});

it("prepares only the pointed-to photo/page, deduplicating intent events and respecting data saver", async () => {
  const warmed: { src?: string; srcset?: string; fetchPriority?: string }[] =
    [];
  vi.stubGlobal(
    "Image",
    class {
      src = "";
      srcset = "";
      sizes = "";
      decoding = "";
      fetchPriority = "";
      constructor() {
        warmed.push(this);
      }
    },
  );
  render(<DemoApp />);
  const first = await screen.findByRole("button", { name: "查看原照片 1" });
  expect(warmed).toHaveLength(0);
  fireEvent.pointerEnter(first);
  fireEvent.focus(first);
  fireEvent.pointerDown(first);
  expect(warmed).toHaveLength(2);
  expect(warmed.map((i) => i.src)).toEqual([
    "./assets/photo-1-768.webp",
    "./assets/art-first-960.webp",
  ]);
  expect(warmed[1].srcset).toBe(sample.cases[0].scenes[0].imageSrcSet);
  expect(warmed[1].fetchPriority).toBe("low");
  fireEvent.pointerEnter(screen.getByRole("button", { name: "查看原照片 2" }));
  expect(warmed).toHaveLength(3);
  Object.defineProperty(navigator, "connection", {
    configurable: true,
    value: { saveData: true, effectiveType: "4g" },
  });
  fireEvent.pointerEnter(screen.getByRole("button", { name: "查看原照片 3" }));
  expect(warmed).toHaveLength(3);
  Object.defineProperty(navigator, "connection", {
    configurable: true,
    value: { saveData: false, effectiveType: "2g" },
  });
  fireEvent.focus(screen.getByRole("button", { name: "查看原照片 3" }));
  expect(warmed).toHaveLength(3);
});

it("matches intended prefetch candidates to the hero or trace display sizes", async () => {
  const warmed: { src: string; sizes: string }[] = [];
  vi.stubGlobal(
    "Image",
    class {
      src = "";
      srcset = "";
      sizes = "";
      decoding = "";
      fetchPriority = "";
      constructor() {
        warmed.push(this);
      }
    },
  );
  render(<DemoApp />);
  const style = await screen.findByRole("button", { name: "彩铅" });
  fireEvent.pointerEnter(style);
  expect(warmed.map((image) => image.sizes)).toEqual([
    HERO_PHOTO_SIZES,
    HERO_ART_SIZES,
  ]);
  const third = screen.getByRole("button", { name: "查看原照片 3" });
  fireEvent.pointerEnter(third);
  expect(warmed).toHaveLength(4);
  expect(warmed[2].sizes).toContain("440px");
  expect(warmed[3].sizes).toContain("420px");
  fireEvent.focus(third);
  fireEvent.pointerDown(third);
  expect(warmed).toHaveLength(4);
});

it("shows embedded strip previews immediately and preserves them if the thumbnail fails", async () => {
  render(<DemoApp />);
  const photo = await screen.findByRole("img", { name: "原照片 1" });
  const frame = photo.parentElement!;
  expect(frame.getAttribute("data-ready")).toBe("false");
  expect(frame.querySelector(".progressive-thumbnail-preview")?.getAttribute("src"))
    .toBe(previews[0]);
  expect(within(frame).queryByRole("status")).toBeNull();
  fireEvent.load(photo);
  expect(frame.getAttribute("data-ready")).toBe("true");
  expect(frame.querySelector(".progressive-thumbnail-preview")).toBeNull();

  const scene = screen.getByRole("img", { name: "第 2 页插画" });
  fireEvent.error(scene);
  expect(scene.parentElement!.getAttribute("data-ready")).toBe("false");
  expect(scene.parentElement!.querySelector(".progressive-thumbnail-preview")?.getAttribute("src"))
    .toBe(previews[2]);
});

it("keeps only the current preview through rapid selection and waits for the current decode", async () => {
  const pending = new Map<Element, () => void>();
  Object.defineProperty(HTMLImageElement.prototype, "decode", {
    configurable: true,
    value: function (this: HTMLImageElement) {
      return new Promise<void>((resolve) => pending.set(this, resolve));
    },
  });
  try {
    render(<DemoApp />);
    await screen.findByRole("button", { name: "查看原照片 1" });
    fireEvent.click(screen.getByRole("button", { name: "查看原照片 1" }));
    const first = screen.getByRole("img", { name: "选中的原照片 1" });
    fireEvent.load(first);
    fireEvent.click(screen.getByRole("button", { name: "查看原照片 3" }));
    const third = screen.getByRole("img", { name: "选中的原照片 3" });
    fireEvent.load(third);
    expect(third.parentElement!.querySelector(".selected-image-preview")?.getAttribute("src"))
      .toBe(previews[2]);
    await act(async () => pending.get(first)!());
    expect(third.getAttribute("aria-busy")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "查看原照片 2" }));
    const second = screen.getByRole("img", { name: "选中的原照片 2" });
    const frame = second.parentElement!;
    expect(frame.querySelector(".selected-image-preview")?.getAttribute("src"))
      .toBe(previews[1]);
    await act(async () => pending.get(third)!());
    expect(frame.getAttribute("data-state")).toBe("loading");
    fireEvent.load(second);
    expect(frame.querySelector(".selected-image-preview")).not.toBeNull();
    await act(async () => pending.get(second)!());
    expect(frame.getAttribute("data-state")).toBe("ready");
    expect(frame.querySelector(".selected-image-preview")).toBeNull();
    expect(second.getAttribute("aria-busy")).toBe("false");
  } finally {
    Reflect.deleteProperty(HTMLImageElement.prototype, "decode");
  }
});

it("retains the selected preview with clear feedback if the full image fails", async () => {
  render(<DemoApp />);
  fireEvent.click(await screen.findByRole("button", { name: "查看原照片 1" }));
  const full = screen.getByRole("img", { name: "照片对应的第 1 页插画" });
  const preview = full.parentElement!.querySelector(".selected-image-preview")!;
  fireEvent.load(preview);
  fireEvent.error(full);
  expect(preview.isConnected).toBe(true);
  expect(preview.getAttribute("src")).toBe(previews[0]);
  expect(full.parentElement!.getAttribute("data-state")).toBe("error");
  expect(screen.getByText("清晰插画暂时无法载入，当前显示预览。请刷新后重试。"))
    .toBeTruthy();
});

it("keeps hidden hero sources unchanged, catches up on return and switches style in one click", async () => {
  const watercolor = {
    ...sample.cases[0],
    id: "watercolor",
    title: "水彩作品",
    styleLabel: "水彩",
    scenes: sample.cases[0].scenes.map((scene) => ({
      ...scene,
      image: scene.image.replace("art-", "watercolor-"),
      imageSrcSet: scene.imageSrcSet.replaceAll("art-", "watercolor-"),
    })),
  };
  vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({
    cases: [...sample.cases, watercolor],
  })));
  render(<DemoApp />);
  await screen.findByRole("img", { name: "彩铅手绘故事页" });
  const hero = document.querySelector(".hero")!;
  const original = () => screen.getByRole("img", { name: "生活原照片" });
  const art = () => screen.getByRole("img", { name: /手绘故事页/ });
  setVisibility(hero, false);
  fireEvent.click(screen.getByRole("button", { name: "查看原照片 1" }));
  fireEvent.click(screen.getByRole("button", { name: "查看原照片 2" }));
  expect(original().getAttribute("src")).toBe(photos[2].original);
  expect(art().getAttribute("src")).toBe(sample.cases[0].scenes[1].image);
  expect(screen.getByRole("img", { name: "选中的原照片 2" }).getAttribute("src"))
    .toBe(photos[1].original);

  reveal(hero);
  expect(original().getAttribute("src")).toBe(photos[1].original);
  expect(art().getAttribute("src")).toBe(sample.cases[0].scenes[0].image);
  setVisibility(hero, false);
  fireEvent.click(screen.getByRole("button", { name: "查看原照片 3" }));
  expect(original().getAttribute("src")).toBe(photos[1].original);
  fireEvent.click(screen.getByRole("button", { name: "水彩" }));
  expect(original().getAttribute("src")).toBe(photos[2].original);
  expect(art().getAttribute("src")).toBe(watercolor.scenes[1].image);
  expect(screen.getByRole("img", { name: "照片对应的第 2 页插画" }).getAttribute("src"))
    .toBe(watercolor.scenes[1].image);
});

it("renders validated embedded cases immediately without a serial data fetch", async () => {
  const script = document.createElement("script");
  script.id = "demo-data";
  script.type = "application/json";
  script.textContent = JSON.stringify(sample);
  document.body.append(script);
  render(<DemoApp />);
  expect(screen.getByRole("img", { name: "彩铅手绘故事页" })).toBeTruthy();
  expect(fetch).not.toHaveBeenCalled();
  expect(screen.queryByText("正在打开生活的画册…")).toBeNull();
});

it("keeps the video source available for a first click before metadata and applies the queued seek", async () => {
  render(<DemoApp />);
  const user = userEvent.setup();
  await screen.findByRole("img", { name: "彩铅手绘故事页" });
  const video = screen.getByLabelText(
    "彩铅作品 · 静音成片",
  ) as HTMLVideoElement;
  expect(video.getAttribute("preload")).toBe("none");
  await user.click(screen.getByRole("button", { name: "播放对应影片片段" }));
  expect(video.getAttribute("src")).toBe("./assets/movie-hash.mp4");
  expect(video.getAttribute("preload")).toBe("metadata");
  expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(1);
  fireEvent.loadedMetadata(video);
  expect(video.currentTime).toBe(4.3);
});
