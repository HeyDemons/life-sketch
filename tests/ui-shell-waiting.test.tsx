import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Job, Project } from "../studio/types";
import { App } from "../app/App";
import { JobBanner, StoryPreview } from "../app/JobBanner";
import { autopilotPaused, manualRetryItems } from "../app/project-state";
import { formatElapsed } from "../app/api";

const master = (n: number) => ({
  path: `art/page-${n}.png`,
  hash: `hash${n}`,
  version: 1,
  createdAt: "2026-11-08T00:00:00Z",
});
const scene = (n: number, extra: Partial<Project["storyboard"] & object> = {}) => ({
  id: `scene-${n}`,
  text: `第${n}页的句子。`,
  visual: "树和路",
  photoIds: ["photo-1"],
  characterIds: [],
  duration: 7.5,
  dependsOn: [],
  contentVersion: 1,
  correction: "",
  status: "ready" as const,
  master: master(n),
  ...extra,
});
const fixture = (): Project => ({
  id: "22222222-2222-4222-8222-222222222222",
  name: "等待体验",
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
  photos: [
    {
      id: "photo-1",
      name: "photo.jpg",
      order: 0,
      original: "photos/original.jpg",
      thumbnail: "photos/thumb.jpg",
      bytes: 100,
      width: 768,
      height: 1024,
      visible: "树和路",
      uncertain: "",
      supplement: "",
    },
  ],
  story: {
    version: 1,
    observationVersion: 1,
    title: "散步",
    summary: "树影间的片刻",
    body: "沿着树影，记住散步的片刻。",
    confirmed: true,
  },
  visual: {
    version: 1,
    characters: [],
    locations: [],
    objects: [],
    notes: "",
  },
  storyboard: {
    version: 1,
    storyVersion: 1,
    unusedPhotos: [],
    scenes: [scene(1), scene(2), scene(3), scene(4)],
  },
  firstConfirmed: { sceneId: "scene-1", hash: "hash1", visualVersion: 1 },
  tasks: [],
  archives: [],
  logs: [],
});
const job = (extra: Partial<Job> = {}): Job => ({
  id: "job-1",
  kind: "story",
  status: "running",
  progress: 0.4,
  message: "正在撰写故事",
  startedAt: new Date(Date.now() - 65_000).toISOString(),
  ...extra,
});

describe("job banner waiting experience", () => {
  afterEach(() => vi.useRealTimers());

  it("formats elapsed time as mm:ss", () => {
    expect(formatElapsed(0)).toBe("00:00");
    expect(formatElapsed(65_400)).toBe("01:05");
    expect(formatElapsed(3_725_000)).toBe("1:02:05");
  });

  it("ticks a live timer locally, shows stages, the attempt badge and a typical wait", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-21T10:00:00Z"));
    const project = {
      ...fixture(),
      job: job({
        startedAt: "2026-11-21T09:58:55Z",
        attempt: 2,
        stages: [
          { key: "observe", label: "读取照片观察", status: "done" },
          { key: "write", label: "撰写故事", status: "running" },
          { key: "check", label: "校验格式", status: "pending" },
        ],
      }),
    };
    render(<JobBanner project={project} act={async () => undefined} />);
    expect(screen.getByRole("timer").textContent).toContain("01:05");
    act(() => vi.advanceTimersByTime(2000));
    expect(screen.getByRole("timer").textContent).toContain("01:07");
    expect(
      screen.getByText("第 2 次尝试 · 模型输出不合格，已自动修正重试"),
    ).toBeTruthy();
    expect(screen.getByText(/约 1–2 分钟/)).toBeTruthy();
    const stages = within(screen.getByRole("list", { name: "制作阶段" }))
      .getAllByRole("listitem")
      .map((item) => [item.className, item.textContent]);
    expect(stages).toEqual([
      ["job-stage is-done", "读取照片观察：已完成"],
      ["job-stage is-running", "撰写故事：进行中"],
      ["job-stage is-pending", "校验格式：等待中"],
    ]);
    expect(screen.getByRole("button", { name: "停止任务" })).toBeTruthy();
  });

  it("freezes the timer at endedAt for a stopped job and never pulses its stages", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-21T10:00:00Z"));
    const project = {
      ...fixture(),
      job: job({
        kind: "images",
        status: "failed",
        message: "有页面绘制失败",
        startedAt: "2026-11-21T09:50:00Z",
        endedAt: "2026-11-21T09:52:30Z",
        attempt: 3,
        stages: [
          { key: "scene-1", label: "第 1 页", status: "done" },
          { key: "scene-2", label: "第 2 页", status: "running" },
          { key: "scene-3", label: "第 3 页", status: "failed" },
        ],
      }),
    };
    render(<JobBanner project={project} act={async () => undefined} />);
    expect(screen.getByRole("timer").textContent).toContain("02:30");
    act(() => vi.advanceTimersByTime(5000));
    expect(screen.getByRole("timer").textContent).toContain("02:30");
    expect(document.querySelector(".is-running")).toBeNull();
    expect(document.querySelector(".is-failed")?.textContent).toContain(
      "第 3 页",
    );
    expect(screen.queryByText(/次尝试/)).toBeNull();
    expect(screen.queryByText(/通常/)).toBeNull();
  });

  it("two pages running in parallel are both marked as running", () => {
    const project = {
      ...fixture(),
      job: job({
        kind: "images",
        stages: [
          { key: "scene-1", label: "第 1 页", status: "done" },
          { key: "scene-2", label: "第 2 页", status: "running" },
          { key: "scene-3", label: "第 3 页", status: "running" },
          { key: "scene-4", label: "第 4 页", status: "pending" },
        ],
      }),
    };
    render(<JobBanner project={project} act={async () => undefined} />);
    expect(document.querySelectorAll(".job-stage.is-running")).toHaveLength(2);
  });

  it("streams the story draft: replaces the window, types only new text and keeps the newest lines", () => {
    vi.useFakeTimers();
    const project = {
      ...fixture(),
      job: job({ partial: "秋意留在透明伞上\n\n一把透明的伞" }),
    };
    const mounted = render(
      <JobBanner project={project} act={async () => undefined} />,
    );
    act(() => vi.advanceTimersByTime(3000));
    const paper = () => document.querySelector(".story-stream p")!.textContent;
    expect(paper()).toBe("秋意留在透明伞上\n\n一把透明的伞");
    // A sliding window: the head is dropped, new text arrives at the tail.
    mounted.rerender(
      <JobBanner
        project={{
          ...project,
          job: job({ partial: "一把透明的伞，接住了整条街的秋天。" }),
        }}
        act={async () => undefined}
      />,
    );
    expect(paper()!.length).toBeLessThan(
      "一把透明的伞，接住了整条街的秋天。".length,
    );
    expect(paper()!.startsWith("一把透明的伞")).toBe(true);
    act(() => vi.advanceTimersByTime(3000));
    expect(paper()).toBe("一把透明的伞，接住了整条街的秋天。");
    // A retry clears the partial: the preview disappears.
    mounted.rerender(
      <JobBanner
        project={{ ...project, job: job({ attempt: 2 }) }}
        act={async () => undefined}
      />,
    );
    expect(document.querySelector(".story-stream")).toBeNull();
  });

  it("only story jobs show the streamed preview", () => {
    render(
      <JobBanner
        project={{ ...fixture(), job: job({ kind: "storyboard", partial: "x" }) }}
        act={async () => undefined}
      />,
    );
    expect(document.querySelector(".story-stream")).toBeNull();
  });

  it("the preview card is decorative for assistive tech (no per-keystroke announcements)", () => {
    render(<StoryPreview text="片段" />);
    expect(
      document.querySelector(".story-stream")?.getAttribute("aria-hidden"),
    ).toBe("true");
  });
});

describe("manual retry detection", () => {
  it("finds failed/uncertain unfinished pages and character references", () => {
    const p = fixture();
    p.settings.autopilot = true;
    p.storyboard!.scenes[2] = scene(3, { status: "failed", master: undefined } as any);
    p.storyboard!.scenes[3] = scene(4, { status: "uncertain", master: undefined } as any);
    p.visual.characters = [
      { id: "c1", name: "小雨", photoIds: [], appearance: "", clothing: "", uncertain: "" },
      { id: "c2", name: "阿树", photoIds: [], appearance: "", clothing: "", uncertain: "" },
    ];
    const task = (characterId: string, status: any, createdAt: string) => ({
      id: `${characterId}-${createdAt}`,
      projectId: p.id,
      characterId,
      kind: "character" as const,
      inputVersion: "v",
      prompt: "",
      references: [],
      output: "",
      status,
      createdAt,
    });
    p.tasks = [
      task("c1", "failed", "2026-11-08T00:00:00Z"),
      task("c2", "failed", "2026-11-08T00:00:00Z"),
      task("c2", "ready", "2026-11-08T00:01:00Z"),
    ];
    const items = manualRetryItems(p);
    expect(items.scenes).toEqual(["scene-3", "scene-4"]);
    expect(items.characters.map((c) => c.name)).toEqual(["小雨"]);
    expect(autopilotPaused(p)).toBe(true);
    expect(autopilotPaused({ ...p, job: job() })).toBe(false);
    expect(
      autopilotPaused({ ...p, settings: { ...p.settings, autopilot: false } }),
    ).toBe(false);
  });
});

// ---------------- App-level: polling cadence + autopilot ----------------
let project: Project;
let calls: { path: string; method: string; body?: any }[];
let configuration: unknown;
beforeEach(() => {
  project = fixture();
  calls = [];
  configuration = { text: { ready: true }, image: { ready: true } };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input),
        method = init?.method || "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ path, method, body });
      let data: unknown;
      if (path === "/api/projects") data = [project];
      else if (path === "/api/config") data = configuration;
      else if (path === "/api/styles")
        data = {
          styles: [
            { id: "colored-pencil-diary", name_zh: "彩铅日记", category: "pencil" },
          ],
          featured: [],
        };
      else if (path === "/api/showcase")
        data = { cases: [], boundaries: [], unavailable: [] };
      else if (path === "/api/music") data = [];
      else if (path === `/api/projects/${project.id}`) data = project;
      else if (
        path === `/api/projects/${project.id}/settings` &&
        method === "PATCH"
      ) {
        project = { ...project, settings: { ...project.settings, ...body } };
        data = project;
      } else throw Error("Unexpected request: " + path);
      return new Response(JSON.stringify(data), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }),
  );
});
const open = (phase = "images") =>
  localStorage.setItem(
    "life-sketch:workspace:v1",
    JSON.stringify({ projectId: project.id, phase, view: "home" }),
  );
const projectGets = () =>
  calls.filter((c) => c.path === `/api/projects/${project.id}` && c.method === "GET")
    .length;

describe("project polling", () => {
  afterEach(() => vi.useRealTimers());

  it("polls every 15s when idle, at once on focus/visibility, and every 1.8s while a job runs", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    open("story");
    render(<App />);
    await screen.findByRole("textbox", { name: "故事正文" });
    const settled = projectGets();
    act(() => vi.advanceTimersByTime(1800 * 3));
    expect(projectGets()).toBe(settled);
    act(() => vi.advanceTimersByTime(15000 - 1800 * 3));
    await waitFor(() => expect(projectGets()).toBe(settled + 1));

    // Returning to the window refreshes right away (once for focus+visibility).
    await new Promise((r) => setTimeout(r, 1050));
    act(() => {
      window.dispatchEvent(new Event("focus"));
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await waitFor(() => expect(projectGets()).toBe(settled + 2));

    // A running job switches to the fast cadence.
    project = { ...project, job: job() };
    await new Promise((r) => setTimeout(r, 1050));
    act(() => window.dispatchEvent(new Event("focus")));
    await screen.findByText("制作进行中");
    const running = projectGets();
    act(() => vi.advanceTimersByTime(1800));
    await waitFor(() => expect(projectGets()).toBe(running + 1));
    act(() => vi.advanceTimersByTime(1800));
    await waitFor(() => expect(projectGets()).toBe(running + 2));
  });

  it("marks the connection offline when a poll fails and recovers on the next one", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    open("story");
    render(<App />);
    await screen.findByRole("textbox", { name: "故事正文" });
    const base = globalThis.fetch;
    let fail = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (fail && String(input) === `/api/projects/${project.id}`)
          throw new TypeError("offline");
        return base(input, init);
      }),
    );
    act(() => vi.advanceTimersByTime(15000));
    await screen.findByText("连接暂时中断，正在重试");
    fail = false;
    // Offline retries use the fast cadence.
    act(() => vi.advanceTimersByTime(1800));
    await waitFor(() =>
      expect(screen.queryByText("连接暂时中断，正在重试")).toBeNull(),
    );
  });
});

describe("one-click film (autopilot)", () => {
  it("toggles settings.autopilot (and the drawing mode) and explains confirmations stay manual", async () => {
    open("story");
    const user = userEvent.setup();
    render(<App />);
    const toggle = await screen.findByRole("switch", { name: /一键成片/ });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(screen.getByText(/确认故事和第一页仍需手动/)).toBeTruthy();
    await user.click(toggle);
    await waitFor(() =>
      expect(
        calls.find((c) => c.method === "PATCH" && c.path.endsWith("/settings"))
          ?.body,
      ).toEqual({ autopilot: true, mode: "api" }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("switch", { name: /一键成片/ }).getAttribute("aria-checked"),
      ).toBe("true"),
    );
    expect(screen.getByText(/确认故事和第一页仍由你来决定/)).toBeTruthy();
    await user.click(screen.getByRole("switch", { name: /一键成片/ }));
    await waitFor(() =>
      expect(
        calls.filter((c) => c.method === "PATCH").map((c) => c.body),
      ).toContainEqual({ autopilot: false }),
    );
  });

  it("stays usable while a job runs so the chain can be stopped, and never switches mode then", async () => {
    project = {
      ...project,
      settings: { ...project.settings, autopilot: false },
      job: job(),
    };
    open("story");
    const user = userEvent.setup();
    render(<App />);
    const toggle = await screen.findByRole("switch", { name: /一键成片/ });
    expect((toggle as HTMLButtonElement).disabled).toBe(false);
    await user.click(toggle);
    await waitFor(() =>
      expect(
        calls.find((c) => c.method === "PATCH")?.body,
      ).toEqual({ autopilot: true }),
    );
  });

  it("keeps keyboard focus on the switch while saving and refuses a second press until the save lands", async () => {
    let release!: () => void;
    let patches = 0;
    const base = globalThis.fetch;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (init?.method === "PATCH" && ++patches === 1)
          await new Promise<void>((r) => (release = r));
        return base(input, init);
      }),
    );
    open("story");
    const user = userEvent.setup();
    render(<App />);
    const toggle = await screen.findByRole("switch", { name: /一键成片/ });
    toggle.focus();
    await user.keyboard(" ");
    await waitFor(() => expect(toggle.getAttribute("aria-disabled")).toBe("true"));
    // No native `disabled`: that would drop focus to <body> mid-request.
    expect(toggle.hasAttribute("disabled")).toBe(false);
    expect(document.activeElement).toBe(toggle);
    await user.keyboard(" ");
    expect(patches).toBe(1);
    await act(async () => release());
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"));
    expect(toggle.hasAttribute("aria-disabled")).toBe(false);
    expect(document.activeElement).toBe(toggle);
    await user.keyboard(" ");
    await waitFor(() =>
      expect(calls.filter((c) => c.method === "PATCH").map((c) => c.body)).toEqual([
        { autopilot: true, mode: "api" },
        { autopilot: false },
      ]),
    );
  });

  it("says the chain stops after the storyboard when it cannot draw automatically", async () => {
    configuration = { text: { ready: true }, image: { ready: false } };
    project.settings = { ...project.settings, mode: "agent", autopilot: true };
    open("story");
    render(<App />);
    const toggle = await screen.findByRole("switch", { name: /一键成片/ });
    expect(toggle.textContent).toContain("已开启 · 分镜后需手动绘制");
    expect(screen.getByText(/分镜完成后请手动绘制/)).toBeTruthy();
  });

  it("ignores a poll that started before a change and answered after it", async () => {
    open("story");
    const user = userEvent.setup();
    render(<App />);
    const toggle = await screen.findByRole("switch", { name: /一键成片/ });
    // Hold the next project GET (the focus refresh) until after the PATCH.
    const stale = structuredClone(project);
    let answer!: () => void;
    const base = globalThis.fetch;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input) === `/api/projects/${project.id}` && (init?.method || "GET") === "GET") {
          await new Promise<void>((r) => (answer = r));
          return new Response(JSON.stringify(stale), { status: 200 });
        }
        return base(input, init);
      }),
    );
    await new Promise((r) => setTimeout(r, 1050));
    act(() => window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(answer).toBeTypeOf("function"));
    await user.click(toggle);
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"));
    await act(async () => answer());
    await new Promise((r) => setTimeout(r, 30));
    expect(toggle.getAttribute("aria-checked")).toBe("true");
  });

  it("shows '请手动重试' next to a failed page when the chain paused there", async () => {
    project.settings = { ...project.settings, mode: "api", autopilot: true };
    project.storyboard!.scenes[2] = scene(3, {
      status: "failed",
      master: undefined,
      error: "这一页没有画好。",
    } as any);
    open("images");
    render(<App />);
    expect(
      (await screen.findAllByText("请手动重试")).length,
    ).toBeGreaterThan(0);
    const card = document.querySelector(".illustration-card.needs-retry");
    expect(card?.textContent).toContain("PAGE 03");
    expect(screen.getByRole("switch", { name: /一键成片/ }).textContent).toContain(
      "已暂停",
    );
  });

  it("highlights two pages drawing at the same time", async () => {
    project.settings = { ...project.settings, mode: "api" };
    project.storyboard!.scenes[2] = scene(3, { status: "generating", master: undefined } as any);
    project.storyboard!.scenes[3] = scene(4, { status: "generating", master: undefined } as any);
    project.job = job({ kind: "images" });
    open("images");
    render(<App />);
    expect(await screen.findByText("2 页正在同时绘制")).toBeTruthy();
    expect(document.querySelectorAll(".illustration-card.is-generating")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: /继续绘制剩余页面/ })).toBeNull();
  });

  it("a stale generating status without a running job keeps the continue button", async () => {
    project.settings = { ...project.settings, mode: "api" };
    project.storyboard!.scenes[2] = scene(3, { status: "generating", master: undefined } as any);
    project.job = job({ kind: "images", status: "interrupted" });
    open("images");
    render(<App />);
    expect(
      await screen.findByRole("button", { name: /继续绘制剩余页面/ }),
    ).toBeTruthy();
    expect(screen.queryByText(/页正在同时绘制/)).toBeNull();
  });

  it("never reads model names from /api/config", async () => {
    configuration = {
      text: { ready: true, model: "private-text-model" },
      image: { ready: true, model: "private-image-model" },
    };
    open("images");
    render(<App />);
    await screen.findByText(/页已完成/);
    expect(document.body.textContent).not.toMatch(/private-(text|image)-model/);
  });
});
