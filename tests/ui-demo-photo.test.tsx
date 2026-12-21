import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DemoApp } from "../demo/main";

const photos = [1, 2, 3].map((index) => ({
  id: `photo-${index}`,
  original: `./assets/photo-${index}.jpg`,
  thumbnail: `./assets/photo-${index}-thumb.jpg`,
}));
const cases = ["pencil", "watercolor"].map((id) => ({
  id,
  title: id === "pencil" ? "彩铅作品" : "水彩作品",
  styleLabel: id === "pencil" ? "彩铅" : "水彩",
  transitionLabel: "翻书",
  duration: 9.3,
  video: `./assets/${id}.mp4`,
  photos,
  scenes: [
    {
      id: "scene-1",
      text: "树影落在路上。",
      image: `./assets/${id}-first.webp`,
      photoIds: ["photo-1", "photo-2"],
      from: 0,
      duration: 5,
    },
    {
      id: "scene-2",
      text: "秋叶留在伞上。",
      image: `./assets/${id}-second.webp`,
      photoIds: ["photo-3"],
      from: 4.3,
      duration: 5,
    },
  ],
}));

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url) => {
      expect(url).toBe("./data/cases.json");
      return new Response(JSON.stringify({ cases }), {
        headers: { "Content-Type": "application/json" },
      });
    }),
  );
});

it("one photo click updates the original, story and illustration before the new image finishes loading", async () => {
  const user = userEvent.setup();
  render(<DemoApp />);
  const oldArt = await screen.findByRole("img", {
    name: "照片对应的第 2 页插画",
  });
  fireEvent.load(oldArt);
  expect(oldArt.getAttribute("aria-busy")).toBe("false");

  await user.click(screen.getByRole("button", { name: "查看原照片 1" }));
  const newArt = screen.getByRole("img", {
    name: "照片对应的第 1 页插画",
  });
  expect(newArt.getAttribute("src")).toBe("./assets/pencil-first.webp");
  expect(newArt.getAttribute("loading")).toBe("eager");
  expect(newArt.getAttribute("aria-busy")).toBe("true");
  expect(oldArt.isConnected).toBe(false);
  expect(
    screen.getByRole("img", { name: "选中的原照片 1" }).getAttribute("src"),
  ).toBe("./assets/photo-1.jpg");
  const trace = document.querySelector(".trace-chain") as HTMLElement;
  expect(within(trace).getByText("树影落在路上。")).toBeTruthy();
  expect(screen.getByText("正在加载所选插画…")).toBeTruthy();

  fireEvent.load(oldArt);
  expect(newArt.getAttribute("aria-busy")).toBe("true");
  fireEvent.load(newArt);
  expect(newArt.getAttribute("aria-busy")).toBe("false");
  expect(screen.queryByText("正在加载所选插画…")).toBeNull();
});

it("shared-page photos explain why the illustration is reused, and a style switch preserves the selected photo", async () => {
  const user = userEvent.setup();
  render(<DemoApp />);
  await user.click(await screen.findByRole("button", { name: "查看原照片 1" }));
  const art = screen.getByRole("img", { name: "照片对应的第 1 页插画" });
  fireEvent.load(art);
  await user.click(screen.getByRole("button", { name: "查看原照片 2" }));
  expect(
    screen.getByRole("img", { name: "选中的原照片 2" }).getAttribute("src"),
  ).toBe("./assets/photo-2.jpg");
  expect(screen.getByRole("img", { name: "照片对应的第 1 页插画" })).toBe(art);
  expect(screen.getByText(/照片 1、2 共用第 1 页插画/)).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "水彩" }));
  expect(
    screen
      .getByRole("button", { name: "查看原照片 2" })
      .getAttribute("aria-pressed"),
  ).toBe("true");
  const watercolorArt = screen.getByRole("img", {
    name: "照片对应的第 1 页插画",
  });
  expect(watercolorArt.getAttribute("src")).toBe(
    "./assets/watercolor-first.webp",
  );
  expect(art.isConnected).toBe(false);
  expect(watercolorArt.getAttribute("aria-busy")).toBe("true");
  fireEvent.error(watercolorArt);
  expect(screen.getByText("所选插画暂时无法载入，请刷新后重试。")).toBeTruthy();
  expect(watercolorArt.getAttribute("aria-busy")).toBe("false");
});

it("a selected clip stops on its last visible frame instead of the next page's blank reveal", async () => {
  const user = userEvent.setup();
  render(<DemoApp />);
  await user.click(await screen.findByRole("button", { name: "查看原照片 1" }));
  await user.click(screen.getByRole("button", { name: "播放对应影片片段" }));
  const video = screen.getByLabelText("彩铅作品 · 静音成片") as HTMLVideoElement;
  video.currentTime = 4.5;
  fireEvent.timeUpdate(video);
  expect(video.currentTime).toBeCloseTo(4.3 - 1 / 30);
  expect(document.querySelector(".playback-time")?.textContent).toMatch(/第\s*1\s*页/);
  expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled();
});
