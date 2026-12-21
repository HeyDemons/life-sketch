import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act as flush,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useState } from "react";
import type { Project } from "../studio/types";
import { BoardStage } from "../app/BoardStage";
import { ScreenStage } from "../app/ScreenStage";
import type { Action } from "../app/types";

const ID = "22222222-2222-4222-8222-222222222222";
const tracks = [
  {
    id: "paper-lantern",
    name: "纸灯笼",
    mood: "八音盒 · 轻柔安静",
    duration: 68.57,
    url: "/music/paper-lantern.m4a",
  },
  {
    id: "autumn-walk",
    name: "秋日散步",
    mood: "毛毡钢琴 · 温暖怀旧",
    duration: 66.67,
    url: "/music/autumn-walk.m4a",
  },
];

const fixture = (patch: Partial<Project> = {}): Project => ({
  id: ID,
  name: "测试故事册",
  createdAt: "2026-11-08T00:00:00Z",
  updatedAt: "2026-11-08T00:00:00Z",
  revision: 1,
  observationVersion: 1,
  visualVersion: 1,
  timelineVersion: 1,
  theme: "",
  background: "",
  settings: {
    mode: "agent",
    style: "colored-pencil-diary",
    targetDuration: 30,
    transition: "cut",
  },
  photos: [],
  story: {
    version: 1,
    observationVersion: 1,
    title: "散步",
    summary: "树影间的片刻",
    body: "沿着树影，记住散步的片刻。",
    confirmed: true,
  },
  visual: { version: 1, characters: [], locations: [], objects: [], notes: "" },
  storyboard: {
    version: 1,
    storyVersion: 1,
    unusedPhotos: [],
    scenes: [
      {
        id: "scene-1",
        text: "树影落在路上。",
        visual: "树冠和小路",
        photoIds: [],
        characterIds: [],
        duration: 7.5,
        dependsOn: [],
        contentVersion: 1,
        correction: "",
        status: "ready",
        master: {
          path: "art/page.png",
          hash: "hash1",
          version: 1,
          createdAt: "2026-11-08T00:00:00Z",
        },
      },
    ],
  },
  firstConfirmed: { sceneId: "scene-1", hash: "hash1", visualVersion: 1 },
  video: {
    path: "videos/movie.mp4",
    visualVersion: 1,
    timelineVersion: 1,
    duration: 7.5,
  },
  tasks: [],
  archives: [],
  logs: [],
  ...patch,
});

let fetchCalls: string[];
let musicFails: boolean;
beforeEach(() => {
  fetchCalls = [];
  musicFails = false;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      fetchCalls.push(path);
      if (path === "/api/music" && !musicFails)
        return new Response(JSON.stringify(tracks), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      throw new Error("Unexpected request: " + path);
    }),
  );
});

/** Minimal HTMLAudioElement stand-in: records every preview player. */
class FakeAudio {
  static instances: FakeAudio[] = [];
  src: string;
  volume = 1;
  paused = true;
  onended: (() => void) | null = null;
  constructor(src: string) {
    this.src = src;
    FakeAudio.instances.push(this);
  }
  play() {
    this.paused = false;
    return Promise.resolve();
  }
  pause() {
    this.paused = true;
  }
  removeAttribute(name: string) {
    if (name === "src") this.src = "";
  }
}
afterEach(() => {
  FakeAudio.instances = [];
  vi.useRealTimers();
});

type Deferred = {
  args: Parameters<Action>;
  resolve: (value: Project | undefined) => void;
};
/** App-like host: `act` flips `busy` while the request is in flight and
 * stores the returned project before resolving, exactly like App does. */
function Host({
  initial,
  calls,
  stage,
}: {
  initial: Project;
  calls: Deferred[];
  stage: "board" | "screen";
}) {
  const [project, setProject] = useState(initial);
  const [pending, setPending] = useState(false);
  const act: Action = async (...args) => {
    setPending(true);
    try {
      const result = await new Promise<Project | undefined>((resolve) =>
        calls.push({ args, resolve }),
      );
      if (result) setProject(result);
      return result;
    } finally {
      setPending(false);
    }
  };
  const busy = pending || project.job?.status === "running";
  return stage === "board" ? (
    <BoardStage
      project={project}
      styles={[]}
      featured={[]}
      act={act}
      busy={busy}
      textReady
      onNext={() => {}}
    />
  ) : (
    <ScreenStage project={project} act={act} busy={busy} onBack={() => {}} />
  );
}
const withMusic = (track: string | null, volume: number, patch = {}) =>
  fixture({
    settings: { ...fixture().settings, music: { track, volume } },
    ...patch,
  });

function renderBoard(project: Project, busy = false) {
  const act = vi.fn<Action>(async () => project);
  const view = render(
    <BoardStage
      project={project}
      styles={[]}
      featured={[]}
      act={act}
      busy={busy}
      textReady
      onNext={() => {}}
    />,
  );
  return { act, ...view };
}

describe("board · music and aspect", () => {
  it("lists 无配乐 plus catalog tracks and patches the chosen track", async () => {
    const { act } = renderBoard(fixture());
    const group = screen.getByRole("group", { name: "背景配乐" });
    expect(within(group).getByRole("radio", { name: /无配乐/ })).toHaveProperty(
      "checked",
      true,
    );
    const lantern = await within(group).findByRole("radio", { name: /纸灯笼/ });
    expect(screen.getByText(/八音盒 · 轻柔安静 · 1:09/)).toBeTruthy();
    fireEvent.click(lantern);
    expect(act).toHaveBeenCalledWith("/settings", "PATCH", {
      music: { track: "paper-lantern", volume: 0.6 },
    });
    // the copy says only the video is affected
    expect(screen.getByText("只影响影片")).toBeTruthy();
    expect(
      screen.getByText("修改后当前影片需要重新渲染；已完成的插画全部保留。"),
    ).toBeTruthy();
  });

  it("previews one track at a time and stops on unmount", async () => {
    vi.stubGlobal("Audio", FakeAudio);
    const { unmount } = renderBoard(fixture());
    fireEvent.click(await screen.findByRole("button", { name: "试听 纸灯笼" }));
    expect(FakeAudio.instances).toHaveLength(1);
    expect(FakeAudio.instances[0].src).toBe("/music/paper-lantern.m4a");
    expect(FakeAudio.instances[0].paused).toBe(false);
    expect(
      screen.getByRole("button", { name: "暂停试听 纸灯笼" }),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "试听 秋日散步" }));
    expect(FakeAudio.instances).toHaveLength(2);
    expect(FakeAudio.instances[0].paused).toBe(true);
    expect(FakeAudio.instances[1].paused).toBe(false);
    expect(screen.getByRole("button", { name: "试听 纸灯笼" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "暂停试听 秋日散步" }),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "暂停试听 秋日散步" }));
    expect(FakeAudio.instances[1].paused).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "试听 纸灯笼" }));
    const last = FakeAudio.instances[2];
    expect(last.paused).toBe(false);
    unmount();
    expect(last.paused).toBe(true);
    expect(last.src).toBe("");
  });

  it("commits the volume once on release, not on every step", async () => {
    const project = fixture({
      settings: {
        ...fixture().settings,
        music: { track: "autumn-walk", volume: 0.6 },
      },
    });
    const { act } = renderBoard(project);
    const slider = screen.getByRole("slider", { name: "配乐音量" });
    fireEvent.change(slider, { target: { value: "0.4" } });
    fireEvent.change(slider, { target: { value: "0.3" } });
    expect(act).not.toHaveBeenCalled();
    expect(screen.getByText("30%")).toBeTruthy();
    fireEvent.pointerUp(slider);
    expect(act).toHaveBeenCalledTimes(1);
    expect(act).toHaveBeenCalledWith("/settings", "PATCH", {
      music: { track: "autumn-walk", volume: 0.3 },
    });
    fireEvent.blur(slider);
    expect(act).toHaveBeenCalledTimes(1);
  });

  it("disables the volume without a track and patches the aspect", () => {
    const { act } = renderBoard(fixture({ video: undefined }));
    expect(
      (screen.getByRole("slider", { name: "配乐音量" }) as HTMLInputElement)
        .disabled,
    ).toBe(true);
    expect(
      screen.getByText("这些选择只在渲染影片时使用，不会重画任何插画。"),
    ).toBeTruthy();
    const group = screen.getByRole("group", { name: "影片画幅" });
    expect(
      (within(group).getByRole("radio", { name: /3:4/ }) as HTMLInputElement)
        .checked,
    ).toBe(true);
    fireEvent.click(within(group).getByRole("radio", { name: /9:16/ }));
    expect(act).toHaveBeenCalledWith("/settings", "PATCH", { aspect: "9:16" });
  });

  it("locks output settings during a render but keeps previews", async () => {
    vi.stubGlobal("Audio", FakeAudio);
    renderBoard(
      fixture({
        job: {
          id: "job",
          kind: "render",
          status: "running",
          progress: 0.2,
          message: "渲染中",
          startedAt: "2026-11-08T00:00:00Z",
        },
      }),
      true,
    );
    const lantern = (await screen.findByRole("radio", {
      name: /纸灯笼/,
    })) as HTMLInputElement;
    expect(lantern.disabled).toBe(true);
    expect(
      (screen.getByRole("radio", { name: /9:16/ }) as HTMLInputElement)
        .disabled,
    ).toBe(true);
    const preview = screen.getByRole("button", { name: "试听 纸灯笼" });
    expect((preview as HTMLButtonElement).disabled).toBe(false);
  });

  it("stays usable during story work and when the catalog is unavailable", async () => {
    musicFails = true;
    renderBoard(
      fixture({
        job: {
          id: "job",
          kind: "story",
          status: "running",
          progress: 0.2,
          message: "撰写故事",
          startedAt: "2026-11-08T00:00:00Z",
        },
      }),
      true,
    );
    expect(
      await screen.findByText("暂时无法读取配乐目录，仍可选择无配乐。"),
    ).toBeTruthy();
    expect(
      (screen.getByRole("radio", { name: /9:16/ }) as HTMLInputElement)
        .disabled,
    ).toBe(false);
    expect(screen.queryByRole("radio", { name: /纸灯笼/ })).toBeNull();
  });

  it("keeps keyboard focus on the slider while its save is in flight", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const calls: Deferred[] = [];
    const project = withMusic("autumn-walk", 0.6);
    render(<Host initial={project} calls={calls} stage="board" />);
    const slider = screen.getByRole("slider", {
      name: "配乐音量",
    }) as HTMLInputElement;
    slider.focus();
    // two keyboard steps in a row: nothing is saved until the user pauses
    fireEvent.change(slider, { target: { value: "0.55" } });
    fireEvent.change(slider, { target: { value: "0.5" } });
    expect(calls).toHaveLength(0);
    await flush(async () => {
      vi.advanceTimersByTime(500);
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].args).toEqual([
      "/settings",
      "PATCH",
      { music: { track: "autumn-walk", volume: 0.5 } },
    ]);
    // App is now pending: the slider must stay enabled and focused
    expect(slider.disabled).toBe(false);
    expect(document.activeElement).toBe(slider);
    // a further step during the save is kept and sent right after
    fireEvent.change(slider, { target: { value: "0.45" } });
    await flush(async () => {
      vi.advanceTimersByTime(500);
    });
    expect(calls).toHaveLength(1);
    await flush(async () => calls[0].resolve(withMusic("autumn-walk", 0.5)));
    expect(calls).toHaveLength(2);
    expect(calls[1].args[2]).toEqual({
      music: { track: "autumn-walk", volume: 0.45 },
    });
    await flush(async () => calls[1].resolve(withMusic("autumn-walk", 0.45)));
    expect(document.activeElement).toBe(slider);
    expect(slider.value).toBe("0.45");
  });

  it("keeps focus on the radios and sends the last choice made during a save", async () => {
    const calls: Deferred[] = [];
    render(<Host initial={fixture()} calls={calls} stage="board" />);
    const group = screen.getByRole("group", { name: "背景配乐" });
    const lantern = (await within(group).findByRole("radio", {
      name: /纸灯笼/,
    })) as HTMLInputElement;
    const autumn = within(group).getByRole("radio", {
      name: /秋日散步/,
    }) as HTMLInputElement;
    lantern.focus();
    fireEvent.click(lantern);
    expect(calls).toHaveLength(1);
    expect(lantern.disabled).toBe(false);
    expect(lantern.checked).toBe(true);
    autumn.focus();
    fireEvent.click(autumn);
    expect(calls).toHaveLength(1);
    expect(autumn.checked).toBe(true);
    await flush(async () => calls[0].resolve(withMusic("paper-lantern", 0.6)));
    expect(calls).toHaveLength(2);
    expect(calls[1].args[2]).toEqual({
      music: { track: "autumn-walk", volume: 0.6 },
    });
    expect(document.activeElement).toBe(autumn);
    await flush(async () => calls[1].resolve(withMusic("autumn-walk", 0.6)));
    expect(autumn.checked).toBe(true);
  });

  it("drops queued changes when the user switches to another project", async () => {
    const calls: Deferred[] = [];
    const act = vi.fn<Action>(
      (...args) =>
        new Promise<Project | undefined>((resolve) =>
          calls.push({ args, resolve }),
        ),
    );
    const board = (project: Project) => (
      <BoardStage
        project={project}
        styles={[]}
        featured={[]}
        act={act}
        busy={false}
        textReady
        onNext={() => {}}
      />
    );
    const view = render(board(fixture()));
    fireEvent.click(await screen.findByRole("radio", { name: /纸灯笼/ }));
    fireEvent.click(screen.getByRole("radio", { name: /秋日散步/ }));
    expect(act).toHaveBeenCalledTimes(1);
    const other = { ...fixture(), id: "33333333-3333-4333-8333-333333333333" };
    view.rerender(board(other));
    await flush(async () => calls[0].resolve(withMusic("paper-lantern", 0.6)));
    expect(act).toHaveBeenCalledTimes(1);
    expect(
      (screen.getByRole("radio", { name: /无配乐/ }) as HTMLInputElement)
        .checked,
    ).toBe(true);
  });

  it("puts the slider back to the saved volume when the save fails", async () => {
    const calls: Deferred[] = [];
    render(
      <Host
        initial={withMusic("autumn-walk", 0.55)}
        calls={calls}
        stage="board"
      />,
    );
    const slider = screen.getByRole("slider", {
      name: "配乐音量",
    }) as HTMLInputElement;
    fireEvent.pointerDown(slider);
    fireEvent.change(slider, { target: { value: "1" } });
    fireEvent.pointerUp(slider);
    expect(calls).toHaveLength(1);
    expect(screen.getByText("100%")).toBeTruthy();
    await flush(async () => calls[0].resolve(undefined));
    expect(slider.value).toBe("0.55");
    expect(screen.getByText("55%")).toBeTruthy();
  });

  it("does not call a selected track missing when the catalog is unreadable", async () => {
    musicFails = true;
    renderBoard(withMusic("autumn-walk", 0.6));
    expect(
      await screen.findByText("暂时无法读取配乐目录，仍可选择无配乐。"),
    ).toBeTruthy();
    expect(
      screen.queryByText("已选配乐不在当前目录中，请重新选择。"),
    ).toBeNull();
  });
});

function renderScreen(project: Project, act?: Action, busy = false) {
  const action = act ?? vi.fn<Action>(async () => project);
  const view = render(
    <ScreenStage
      project={project}
      act={action}
      busy={busy}
      onBack={() => {}}
    />,
  );
  return { act: action, ...view };
}

describe("screen · sound, frame and exports", () => {
  it("shows 静音 only for a silent video and never asks for the catalog", () => {
    renderScreen(fixture());
    const metrics = document.querySelector(".cinema-metrics")!;
    expect(metrics.textContent).toContain("静音");
    expect(screen.getByLabelText("散步 · 静音影片")).toBeTruthy();
    expect(screen.getByText("1080 × 1440 · 3:4")).toBeTruthy();
    expect(fetchCalls).not.toContain("/api/music");
  });

  it("names the track for a video with audio and sizes the player for 9:16", async () => {
    const project = fixture({
      settings: {
        ...fixture().settings,
        aspect: "9:16",
        music: { track: "autumn-walk", volume: 0.5 },
      },
      video: {
        ...fixture().video!,
        audio: true,
        aspect: "9:16",
      },
    });
    renderScreen(project);
    const metrics = document.querySelector(".cinema-metrics")!;
    await waitFor(() => expect(metrics.textContent).toContain("秋日散步"));
    expect(metrics.textContent).not.toContain("静音");
    expect(metrics.textContent).toContain("9:16");
    expect(screen.getByLabelText("散步 · 配乐影片")).toBeTruthy();
    expect(
      document.querySelector(".cinema-screen")!.getAttribute("data-aspect"),
    ).toBe("9:16");
    expect(
      document.querySelector(".cinema-theatre")!.getAttribute("data-aspect"),
    ).toBe("9:16");
    expect(screen.getByText("1080 × 1920 · 9:16")).toBeTruthy();
    expect(screen.getByText("配乐 · 秋日散步 · 音量 50%")).toBeTruthy();
  });

  it("falls back to a generic label when the catalog cannot be read", async () => {
    musicFails = true;
    renderScreen(
      fixture({
        settings: {
          ...fixture().settings,
          music: { track: "autumn-walk", volume: 0.6 },
        },
        video: { ...fixture().video!, audio: true },
      }),
    );
    const metrics = document.querySelector(".cinema-metrics")!;
    await waitFor(() => expect(fetchCalls).toContain("/api/music"));
    expect(metrics.textContent).toContain("背景配乐");
    expect(metrics.textContent).not.toContain("静音");
  });

  it("exports a GIF with a pending state", async () => {
    let finish!: (value: Project) => void;
    const act = vi.fn<Action>(
      () => new Promise<Project | undefined>((resolve) => (finish = resolve)),
    );
    const project = fixture();
    const view = renderScreen(project, act);
    fireEvent.click(screen.getByRole("button", { name: "导出 GIF" }));
    expect(act).toHaveBeenCalledWith("/export", "POST", { kind: "gif" });
    expect(screen.getByRole("button", { name: "正在导出 GIF…" })).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "导出封面" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    const exported = fixture({
      exports: {
        gif: {
          path: "exports/movie.gif",
          createdAt: "2026-11-08T01:00:00Z",
          videoPath: "videos/movie.mp4",
        },
      },
    });
    await flush(async () => finish(exported));
    view.rerender(
      <ScreenStage
        project={exported}
        act={act}
        busy={false}
        onBack={() => {}}
      />,
    );
    const link = screen.getByRole("link", { name: "下载 GIF" });
    expect(link.getAttribute("href")).toBe(
      `/api/projects/${ID}/download?kind=gif`,
    );
    expect(link.hasAttribute("download")).toBe(true);
    expect(
      (screen.getByRole("button", { name: "导出封面" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
  });

  it("offers cover download only for the current video", () => {
    renderScreen(
      fixture({
        exports: {
          cover: {
            path: "exports/movie-cover.png",
            createdAt: "2026-11-08T01:00:00Z",
            videoPath: "videos/movie.mp4",
          },
          gif: {
            path: "exports/old.gif",
            createdAt: "2026-11-07T01:00:00Z",
            videoPath: "videos/old.mp4",
          },
        },
      }),
    );
    expect(
      screen.getByRole("link", { name: "下载封面" }).getAttribute("href"),
    ).toBe(`/api/projects/${ID}/download?kind=cover`);
    expect(screen.queryByRole("link", { name: "下载 GIF" })).toBeNull();
    expect(screen.getByRole("button", { name: "导出 GIF" })).toBeTruthy();
  });

  it("disables exports with a reason when there is no valid video", () => {
    const { act } = renderScreen(fixture({ timelineVersion: 2 }));
    const gif = screen.getByRole("button", {
      name: "导出 GIF",
    }) as HTMLButtonElement;
    expect(gif.disabled).toBe(true);
    expect(
      (screen.getByRole("button", { name: "导出封面" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    const reason = screen.getByText(
      "生成当前版本的影片后，才能导出 GIF 和封面。",
    );
    expect(gif.getAttribute("aria-describedby")).toBe(reason.id);
    fireEvent.click(gif);
    expect(act).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("link", { name: /下载 GIF|下载封面/ }),
    ).toBeNull();
  });

  it("disables exports while a job is running", () => {
    renderScreen(
      fixture({
        job: {
          id: "job",
          kind: "images",
          status: "running",
          progress: 0.5,
          message: "绘制中",
          startedAt: "2026-11-08T00:00:00Z",
        },
      }),
      undefined,
      true,
    );
    expect(screen.getByText("制作进行中，完成后再导出。")).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "导出 GIF" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });
  it("says 静音 before any video even when a track is planned", async () => {
    renderScreen(withMusic("autumn-walk", 0.6, { video: undefined }));
    const metrics = document.querySelector(".cinema-metrics")!;
    expect(metrics.textContent).toContain("静音");
    expect(
      await screen.findByText("下次渲染：配乐 · 秋日散步 · 音量 60%"),
    ).toBeTruthy();
  });

  it("shows an export failure in the card and lets the user retry", async () => {
    const calls: Deferred[] = [];
    render(<Host initial={fixture()} calls={calls} stage="screen" />);
    const gif = screen.getByRole("button", {
      name: "导出 GIF",
    }) as HTMLButtonElement;
    gif.focus();
    fireEvent.click(gif);
    const pending = screen.getByRole("button", { name: "正在导出 GIF…" });
    // still focusable while running: focus is not dropped to <body>
    expect((pending as HTMLButtonElement).disabled).toBe(false);
    expect(pending.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(pending);
    fireEvent.click(pending);
    expect(calls).toHaveLength(1);
    await flush(async () => calls[0].resolve(undefined));
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("导出没有完成，请重试。");
    expect(alert.closest(".cinema-export-gif")).toBeTruthy();
    const retry = screen.getByRole("button", {
      name: "导出 GIF",
    }) as HTMLButtonElement;
    expect(retry.disabled).toBe(false);
    expect(retry.getAttribute("aria-describedby")).toContain(alert.id);
    fireEvent.click(retry);
    expect(calls).toHaveLength(2);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("moves focus to the download link once the export is ready", async () => {
    const calls: Deferred[] = [];
    render(<Host initial={fixture()} calls={calls} stage="screen" />);
    const cover = screen.getByRole("button", { name: "导出封面" });
    cover.focus();
    fireEvent.click(cover);
    await flush(async () =>
      calls[0].resolve(
        fixture({
          exports: {
            cover: {
              path: "exports/movie-cover.png",
              createdAt: "2026-11-08T01:00:00Z",
              videoPath: "videos/movie.mp4",
            },
          },
        }),
      ),
    );
    expect(document.activeElement).toBe(
      screen.getByRole("link", { name: "下载封面" }),
    );
  });

  it("shows a still for the GIF card instead of loading the whole GIF", () => {
    renderScreen(
      fixture({
        exports: {
          gif: {
            path: "exports/movie.gif",
            createdAt: "2026-11-08T01:00:00Z",
            videoPath: "videos/movie.mp4",
          },
        },
      }),
    );
    const img = document.querySelector(
      ".cinema-export-gif .cinema-export-print img",
    )!;
    expect(img.getAttribute("src")).not.toContain("kind=gif");
    expect(img.getAttribute("src")).toContain("art/page.png");
  });
});
