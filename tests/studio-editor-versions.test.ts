import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { Store, StudioError } from "../studio/store";
import { Studio } from "../studio/service";
import type { Providers } from "../studio/types";

test("stale story, observation, storyboard and visual editors cannot overwrite newer project versions", (t) => {
  const root = mkdtempSync(resolve(tmpdir(), "life-sketch-editor-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new Store(root);
  const provider = {} as Providers;
  const studio = new Studio(store, provider, async () => {
    throw Error("unexpected render");
  });
  const p = store.create("编辑版本检查");
  p.photos = [
    {
      id: "photo1",
      name: "fixture.jpg",
      order: 0,
      original: "photo.jpg",
      thumbnail: "thumb.jpg",
      bytes: 100,
      width: 768,
      height: 1024,
      visible: "树",
      uncertain: "",
      supplement: "",
    },
  ];
  p.story = {
    version: 3,
    observationVersion: 1,
    title: "树影",
    summary: "片刻",
    body: "树影落在路上。",
    confirmed: true,
  };
  p.storyboard = {
    version: 4,
    storyVersion: 3,
    unusedPhotos: [],
    scenes: [
      {
        id: "page1",
        text: "树影落在路上。",
        visual: "树和路",
        photoIds: ["photo1"],
        characterIds: [],
        duration: 7.5,
        dependsOn: [],
        contentVersion: 1,
        correction: "",
        status: "pending",
      },
    ],
  };
  store.save(p);
  const before = store.get(p.id);
  const stale = (fn: () => unknown) => {
    assert.throws(
      fn,
      (error: unknown) =>
        error instanceof StudioError &&
        error.status === 409 &&
        /草稿已保留/.test(error.message),
    );
    assert.deepEqual(store.get(p.id), before);
  };
  stale(() =>
    studio.saveStory(p.id, {
      title: "旧标题",
      summary: "",
      body: "旧草稿",
      expectedStoryVersion: 2,
    }),
  );
  stale(() =>
    studio.saveStory(p.id, {
      title: "旧观察草稿",
      summary: "",
      body: "旧草稿",
      expectedStoryVersion: 3,
      expectedObservationVersion: 0,
    }),
  );
  stale(() =>
    studio.confirmStory(p.id, {
      expectedStoryVersion: 2,
      expectedObservationVersion: 1,
    }),
  );
  stale(() =>
    studio.saveBoard(p.id, {
      scenes: p.storyboard!.scenes,
      unusedPhotos: [],
      expectedStoryVersion: 3,
      expectedBoardVersion: 3,
    }),
  );
  stale(() =>
    studio.visual(p.id, {
      ...p.visual,
      notes: "旧设定",
      expectedVisualVersion: 0,
    }),
  );
  const saved = studio.saveBoard(p.id, {
    scenes: p.storyboard.scenes.map((s) => ({ ...s, duration: 8 })),
    unusedPhotos: [],
    expectedStoryVersion: 3,
    expectedBoardVersion: 4,
  });
  assert.equal(saved.storyboard?.scenes[0].duration, 8);
  assert.equal(saved.storyboard?.version, 5);
});
