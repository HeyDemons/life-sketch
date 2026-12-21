import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  rmSync,
  mkdirSync,
  writeFileSync,
  existsSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { Store } from "../studio/store";
import { Studio } from "../studio/service";
import { createStudioServer } from "../studio/server";
import type { Providers } from "../studio/types";

test("HTTP API serves local app, keeps projects separate, rejects invalid project/path/uploads and foreign origins", async (t) => {
  const dir = mkdtempSync(resolve(tmpdir(), "life-sketch-http-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const provider: Providers = {
    config: () => ({ text: { ready: false }, image: { ready: false } }),
    observe: async () => {
      throw Error("not configured");
    },
    story: async () => {
      throw Error("not configured");
    },
    storyboard: async () => {
      throw Error("not configured");
    },
    image: async () => {
      throw Error("not configured");
    },
  };
  const studio = new Studio(
    new Store(resolve(dir, "projects")),
    provider,
    async () => ({ path: "none.mp4", duration: 0 }),
  );
  const { server } = createStudioServer(studio);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => new Promise<void>((r) => server.close(() => r())));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}`;
  const create = () =>
    fetch(`${base}/api/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "本机故事" }),
    }).then((r) => r.json());
  const a = await create(),
    b = await create();
  assert.notEqual(a.id, b.id);
  assert.deepEqual(
    (await (await fetch(`${base}/api/projects`)).json())
      .map((p: any) => p.id)
      .sort(),
    [a.id, b.id].sort(),
  );
  assert.equal((await fetch(`${base}/api/projects/not-a-project`)).status, 404);
  assert.equal(
    (
      await fetch(`${base}/api/config`, {
        headers: { origin: "https://outside.example" },
      })
    ).status,
    403,
  );
  const invalid = await fetch(`${base}/api/projects/${a.id}/photos`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      files: [
        {
          name: "fake.png",
          data: Buffer.from("invalid content").toString("base64"),
        },
      ],
    }),
  });
  assert.equal(invalid.status, 400);
  assert.deepEqual(
    (await (await fetch(`${base}/api/projects/${a.id}`)).json()).photos,
    [],
  );
  assert.equal(
    (
      await fetch(`${base}/api/projects/${a.id}/first/generate`, {
        method: "POST",
      })
    ).status,
    409,
  );
  const home = await fetch(`${base}/`);
  assert.ok(
    [200, 503].includes(home.status),
    `root must serve build or explicit build guidance, got ${home.status}`,
  );
  const wrong = await fetch(`${base}/api/projects/${a.id}/download`);
  assert.equal(wrong.status, 409);
});

test("media byte ranges support video seeking and suffix requests without escaping a project", async (t) => {
  const dir = mkdtempSync(resolve(tmpdir(), "life-sketch-ranges-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const providers: Providers = {
    config: () => ({}),
    observe: async () => [],
    story: async () => ({ title: "", summary: "", body: "" }),
    storyboard: async () => ({ scenes: [] }),
    image: async () => Buffer.alloc(0),
  };
  const studio = new Studio(
    new Store(resolve(dir, "projects")),
    providers,
    async () => ({ path: "none.mp4", duration: 0 }),
  );
  const p = studio.store.create();
  const media = "videos/range-fixture.mp4";
  mkdirSync(resolve(studio.store.dir(p.id), "videos"), { recursive: true });
  writeFileSync(studio.store.path(p.id, media), "0123456789");
  const { server } = createStudioServer(studio);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => new Promise<void>((r) => server.close(() => r())));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}/media/${p.id}/${media}`;
  for (const [range, expected] of [
    ["bytes=3-5", "345"],
    ["bytes=7-", "789"],
    ["bytes=-4", "6789"],
    ["bytes=7-99", "789"],
  ]) {
    const response = await fetch(base, { headers: { range } });
    assert.equal(response.status, 206);
    assert.equal(await response.text(), expected);
    assert.equal(
      Number(response.headers.get("content-length")),
      expected.length,
    );
  }
  for (const range of [
    "bytes=99-",
    "bytes=-0",
    "bytes=9-2",
    "bytes=0-1,3-4",
    "bytes=99999999999999999-",
  ])
    assert.equal((await fetch(base, { headers: { range } })).status, 416);
  const head = await fetch(base, { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("content-length"), "10");
  assert.equal(await head.text(), "");
  assert.throws(
    () => studio.store.path(p.id, "../../outside.txt"),
    /无效素材路径/,
  );
});
