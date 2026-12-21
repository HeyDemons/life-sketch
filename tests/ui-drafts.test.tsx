import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  confirmDraftNavigation,
  draftKey,
  readDraft,
  usePersistentDraft,
} from "../app/drafts";

const projectId = "independent-draft-case";
const key = draftKey(projectId, "story");
const makeDraft = (body: string, writeId = "other-window") => ({
  format: 1,
  projectId,
  stage: "story",
  baseVersion: "1",
  baseValue: { body: "原正文" },
  value: { body },
  savedAt: "2026-11-08T12:00:01Z",
  writeId,
});
const story = (version = 1, body = "原正文") => ({
  projectId,
  stage: "story",
  version,
  initial: { body },
});

describe("independent draft ownership and recovery", () => {
  it("an async save cannot erase a newer draft written by another tab", () => {
    const mounted = renderHook(() => usePersistentDraft(story()));
    act(() => mounted.result.current.setValue({ body: "窗口甲提交的正文" }));
    const newer = JSON.stringify(makeDraft("窗口乙还在编辑的正文"));
    localStorage.setItem(key, newer);
    act(() => mounted.result.current.commit({ body: "窗口甲提交的正文" }, 2));
    expect(localStorage.getItem(key)).toBe(newer);
    mounted.unmount();
    const restored = renderHook(() =>
      usePersistentDraft(story(2, "窗口甲提交的正文")),
    );
    expect(restored.result.current.value.body).toBe("窗口乙还在编辑的正文");
    expect(restored.result.current.restored).toBe(true);
    expect(restored.result.current.conflict).toBe(true);
  });

  it("reverting a field to the server value leaves another tab draft intact", () => {
    const mounted = renderHook(() => usePersistentDraft(story()));
    act(() => mounted.result.current.setValue({ body: "甲的临时修改" }));
    const newer = JSON.stringify(makeDraft("乙的临时修改"));
    localStorage.setItem(key, newer);
    act(() => mounted.result.current.setValue({ body: "原正文" }));
    expect(mounted.result.current.dirty).toBe(false);
    expect(localStorage.getItem(key)).toBe(newer);
  });

  it("an external server save retires only its matching local snapshot", () => {
    const mounted = renderHook(
      ({ version, body }) => usePersistentDraft(story(version, body)),
      { initialProps: { version: 1, body: "原正文" } },
    );
    act(() => mounted.result.current.setValue({ body: "甲已保存的正文" }));
    const newer = JSON.stringify(makeDraft("乙未提交的正文"));
    localStorage.setItem(key, newer);
    mounted.rerender({ version: 2, body: "甲已保存的正文" });
    expect(mounted.result.current.dirty).toBe(false);
    expect(mounted.result.current.restored).toBe(false);
    expect(localStorage.getItem(key)).toBe(newer);
  });

  it("successful submission clears its own snapshot so refresh never revives it", () => {
    const mounted = renderHook(() => usePersistentDraft(story()));
    act(() => mounted.result.current.setValue({ body: "已提交正文" }));
    expect(localStorage.getItem(key)).not.toBeNull();
    act(() => mounted.result.current.commit({ body: "已提交正文" }, 2));
    expect(localStorage.getItem(key)).toBeNull();
    mounted.unmount();
    const restored = renderHook(() =>
      usePersistentDraft(story(2, "已提交正文")),
    );
    expect(restored.result.current.value.body).toBe("已提交正文");
    expect(restored.result.current.dirty).toBe(false);
    expect(restored.result.current.restored).toBe(false);
  });

  it("quota failures protect immediate navigation and unload, then recover when storage becomes writable", () => {
    const mounted = renderHook(() => usePersistentDraft(story()));
    const fail = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new DOMException("quota", "QuotaExceededError");
      });
    vi.mocked(window.confirm).mockReturnValue(false);
    act(() => {
      mounted.result.current.setValue({ body: "不可丢失的编辑" });
      expect(confirmDraftNavigation()).toBe(false);
    });
    expect(mounted.result.current.value.body).toBe("不可丢失的编辑");
    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
    fail.mockRestore();
    act(() => mounted.result.current.setValue({ body: "不可丢失的编辑" }));
    expect(mounted.result.current.storageError).toBeUndefined();
    expect(JSON.parse(localStorage.getItem(key)!).value.body).toBe(
      "不可丢失的编辑",
    );
    expect(confirmDraftNavigation()).toBe(true);
  });
});

it("empty arrays cannot conceal corrupt scene or character rows", () => {
  const initial = {
    version: 1,
    characters: [],
    locations: [],
    objects: [],
    notes: "",
  };
  const value = {
    ...initial,
    characters: [
      {
        id: "person-1",
        name: "人物",
        photoIds: [],
        appearance: 123,
        clothing: "",
        uncertain: "",
      },
    ],
  };
  const visualKey = draftKey("typed-rows", "visual");
  localStorage.setItem(
    visualKey,
    JSON.stringify({
      format: 1,
      projectId: "typed-rows",
      stage: "visual",
      baseVersion: "1",
      baseValue: initial,
      value,
      savedAt: "2026-11-08T12:00:00Z",
    }),
  );
  expect(() =>
    readDraft(localStorage, "typed-rows", "visual", initial),
  ).toThrow("草稿格式无法读取");
  const board = { scenes: [], unusedPhotos: [] };
  const boardKey = draftKey("typed-rows", "board");
  localStorage.setItem(
    boardKey,
    JSON.stringify({
      format: 1,
      projectId: "typed-rows",
      stage: "board",
      baseVersion: "1",
      baseValue: board,
      value: { scenes: [{ text: 123 }], unusedPhotos: [] },
      savedAt: "2026-11-08T12:00:00Z",
    }),
  );
  expect(() => readDraft(localStorage, "typed-rows", "board", board)).toThrow(
    "草稿格式无法读取",
  );
});

it("corrupt saved data shows a recoverable error and explicit discard removes only that invalid snapshot", () => {
  localStorage.setItem(key, "{invalid");
  const mounted = renderHook(() => usePersistentDraft(story()));
  expect(mounted.result.current.value.body).toBe("原正文");
  expect(mounted.result.current.storageError).toMatch(/无法读取/);
  act(() => mounted.result.current.clear());
  expect(localStorage.getItem(key)).toBeNull();
  expect(mounted.result.current.storageError).toBeUndefined();
});
