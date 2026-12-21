import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Project } from "../studio/types";
import { App } from "../app/App";
import {
  usePersistentDraft,
  draftKey,
  readDraft,
  readWorkspaceSession,
} from "../app/drafts";
import {
  currentVideo,
  changeNotice,
  projectStatus,
} from "../app/project-state";

const fixture = (): Project => ({
  id: "11111111-1111-4111-8111-111111111111",
  name: "演示工作副本",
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
    locations: ["林荫道"],
    objects: ["树"],
    notes: "",
  },
  storyboard: {
    version: 1,
    storyVersion: 1,
    unusedPhotos: [],
    scenes: [
      {
        id: "scene-1",
        text: "树影落在路上。",
        visual: "树冠和小路",
        photoIds: ["photo-1"],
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
  lastChange: {
    reason: "动画效果已修改，插画复用，视频待重新渲染",
    affected: ["scene-1"],
  },
});
let project: Project;
let calls: { path: string; method: string; body?: any }[];
beforeEach(() => {
  project = fixture();
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input),
        method = init?.method || "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ path, method, body });
      let data: unknown;
      if (path === "/api/projects") data = [project];
      else if (path === "/api/config")
        data = { text: { ready: true }, image: { ready: false } };
      else if (path === "/api/styles")
        data = {
          styles: [
            {
              id: "colored-pencil-diary",
              name_zh: "彩铅日记",
              category: "pencil",
            },
          ],
          featured: ["colored-pencil-diary"],
        };
      else if (path === "/api/showcase")
        data = {
          cases: [],
          boundaries: ["真实 API 生图尚未验证"],
          unavailable: [],
        };
      else if (path === `/api/projects/${project.id}`) data = project;
      else if (
        path === `/api/projects/${project.id}/story` &&
        method === "PUT"
      ) {
        project = {
          ...project,
          story: { ...project.story!, ...body, version: 2, confirmed: false },
        };
        data = project;
      } else throw Error("Unexpected request: " + path);
      return new Response(JSON.stringify(data), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }),
  );
});
function session(phase: "story" | "board" | "screen") {
  localStorage.setItem(
    "life-sketch:workspace:v1",
    JSON.stringify({ projectId: project.id, phase, view: "home" }),
  );
}

it("current video resolves the historical rerender instruction without hiding genuine stale versions", async () => {
  expect(currentVideo(project)).toBe(true);
  expect(projectStatus(project)).toBe("影片已就绪");
  expect(changeNotice(project)?.resolved).toBe(true);
  session("screen");
  render(<App />);
  await screen.findByRole("button", { name: "播放影片" });
  expect(screen.getAllByText("影片已就绪").length).toBeGreaterThan(0);
  expect(screen.queryByText(/视频待重新渲染/)).toBeNull();
  const details = screen.getByText(/影片设置/).closest("details");
  expect(details?.open).toBe(false);
  const stale = { ...project, timelineVersion: 2 };
  expect(currentVideo(stale)).toBe(false);
  expect(projectStatus(stale)).not.toBe("影片已就绪");
});

it("story typing survives step unmount and a full app remount, restoring the active project and step", async () => {
  session("story");
  const user = userEvent.setup();
  let mounted = render(<App />);
  const body = await screen.findByRole("textbox", { name: "故事正文" });
  await user.clear(body);
  await user.type(body, "这是还没提交的新故事。");
  expect(
    JSON.parse(localStorage.getItem(draftKey(project.id, "story"))!).value.body,
  ).toBe("这是还没提交的新故事。");
  await user.click(screen.getByRole("button", { name: /^安排分镜/ }));
  await screen.findByRole("button", { name: /编辑第 1 页/ });
  await user.click(screen.getByRole("button", { name: /^写下故事/ }));
  expect(
    (
      (await screen.findByRole("textbox", {
        name: "故事正文",
      })) as HTMLTextAreaElement
    ).value,
  ).toBe("这是还没提交的新故事。");
  mounted.unmount();
  mounted = render(<App />);
  expect(
    (
      (await screen.findByRole("textbox", {
        name: "故事正文",
      })) as HTMLTextAreaElement
    ).value,
  ).toBe("这是还没提交的新故事。");
  expect(readWorkspaceSession(localStorage)?.phase).toBe("story");
  expect(calls.filter((c) => c.method !== "GET")).toHaveLength(0);
});

it("visual storyboard edits survive closing the panel, changing steps and refreshing", async () => {
  session("board");
  const user = userEvent.setup();
  let mounted = render(<App />);
  await user.click(await screen.findByRole("button", { name: /编辑第 1 页/ }));
  const input = await screen.findByRole("textbox", { name: /本页故事句/ });
  await user.clear(input);
  await user.type(input, "秋叶轻轻落下。");
  await user.click(screen.getByRole("button", { name: "完成本页编辑" }));
  await user.click(screen.getByRole("button", { name: /^写下故事/ }));
  await user.click(screen.getByRole("button", { name: /^安排分镜/ }));
  await user.click(await screen.findByRole("button", { name: /编辑第 1 页/ }));
  expect(
    (screen.getByRole("textbox", { name: /本页故事句/ }) as HTMLTextAreaElement)
      .value,
  ).toBe("秋叶轻轻落下。");
  mounted.unmount();
  mounted = render(<App />);
  await user.click(await screen.findByRole("button", { name: /编辑第 1 页/ }));
  expect(
    (screen.getByRole("textbox", { name: /本页故事句/ }) as HTMLTextAreaElement)
      .value,
  ).toBe("秋叶轻轻落下。");
});

it("saving a restored story sends the editing version and clears only the successfully submitted draft", async () => {
  session("story");
  const user = userEvent.setup();
  render(<App />);
  const title = await screen.findByRole("textbox", { name: "标题" });
  await user.clear(title);
  await user.type(title, "新的标题");
  await user.click(screen.getByRole("button", { name: "保存到项目" }));
  await waitFor(() =>
    expect(localStorage.getItem(draftKey(project.id, "story"))).toBeNull(),
  );
  const save = calls.find((c) => c.method === "PUT");
  expect(save?.body.expectedStoryVersion).toBe(1);
  expect(save?.body.expectedObservationVersion).toBe(1);
});

function DraftHarness({
  version = 1,
  initial = "原正文",
}: {
  version?: number;
  initial?: string;
}) {
  const draft = usePersistentDraft({
    projectId: "draft-case",
    stage: "story",
    version,
    initial: { body: initial },
  });
  return (
    <>
      <input
        aria-label="测试正文"
        value={draft.value.body}
        onChange={(e) => draft.setValue({ body: e.target.value })}
      />
      <span>{draft.conflict ? "版本冲突" : "版本一致"}</span>
      <span>{draft.storageError}</span>
      <button onClick={draft.clear}>恢复项目版本</button>
    </>
  );
}
it("an external version change preserves local edits and marks conflict instead of resetting the form", () => {
  const mounted = render(<DraftHarness />);
  fireEvent.change(screen.getByLabelText("测试正文"), {
    target: { value: "本机未提交内容" },
  });
  mounted.rerender(<DraftHarness version={2} initial="另一窗口的新正文" />);
  expect((screen.getByLabelText("测试正文") as HTMLInputElement).value).toBe(
    "本机未提交内容",
  );
  expect(screen.getByText("版本冲突")).toBeTruthy();
  fireEvent.click(screen.getByText("恢复项目版本"));
  expect((screen.getByLabelText("测试正文") as HTMLInputElement).value).toBe(
    "另一窗口的新正文",
  );
  expect(localStorage.getItem(draftKey("draft-case", "story"))).toBeNull();
});
it("storage quota failures require a browser leave warning and keep the in-memory edit", () => {
  render(<DraftHarness />);
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("full", "QuotaExceededError");
  });
  fireEvent.change(screen.getByLabelText("测试正文"), {
    target: { value: "重要编辑" },
  });
  expect((screen.getByLabelText("测试正文") as HTMLInputElement).value).toBe(
    "重要编辑",
  );
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
});
it("a draft already reflected in the project is retired, and corrupt saved rows are rejected safely", () => {
  const mounted = render(<DraftHarness />);
  fireEvent.change(screen.getByLabelText("测试正文"), {
    target: { value: "已在另一处保存" },
  });
  mounted.rerender(<DraftHarness version={2} initial="已在另一处保存" />);
  expect(localStorage.getItem(draftKey("draft-case", "story"))).toBeNull();
  localStorage.setItem(
    draftKey("rows", "board"),
    JSON.stringify({
      format: 1,
      projectId: "rows",
      stage: "board",
      baseVersion: "1",
      savedAt: "now",
      value: { scenes: [{ text: 123 }] },
      baseValue: { scenes: [{ text: "a" }] },
    }),
  );
  expect(() =>
    readDraft(localStorage, "rows", "board", { scenes: [{ text: "a" }] }),
  ).toThrow();
});

it("visitor illustration retry enables automatic drawing without exposing internal tooling", async () => {
  const baseFetch = globalThis.fetch;
  const writes: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path === "/api/config")
        return new Response(
          JSON.stringify({
            text: { ready: true, model: "private-text-model" },
            image: { ready: true, model: "private-image-model" },
          }),
        );
      if (
        path === `/api/projects/${project.id}/settings` &&
        init?.method === "PATCH"
      ) {
        writes.push("drawing-mode");
        project = {
          ...project,
          settings: { ...project.settings, mode: "api" },
        };
        return new Response(JSON.stringify(project));
      }
      if (path === `/api/projects/${project.id}/scenes/scene-1/retry`) {
        writes.push("retry");
        expect(project.settings.mode).toBe("api");
        return new Response(JSON.stringify(project));
      }
      return baseFetch(input, init);
    }),
  );
  localStorage.setItem(
    "life-sketch:workspace:v1",
    JSON.stringify({ projectId: project.id, phase: "images", view: "home" }),
  );
  const user = userEvent.setup();
  render(<App />);
  await user.click(await screen.findByText("修正或替换这一页"));
  expect(
    screen.queryByText(
      /API 自动生成|Agent 任务包|环境变量|服务配置|private-text-model|private-image-model/,
    ),
  ).toBeNull();
  await user.click(screen.getByRole("button", { name: /按说明重画此页/ }));
  await waitFor(() => expect(writes).toEqual(["drawing-mode", "retry"]));
});
