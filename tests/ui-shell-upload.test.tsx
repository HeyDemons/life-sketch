import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Project } from "../studio/types";
import { App } from "../app/App";
import { downscaleImage, requestWithProgress, UPLOAD_EDGE } from "../app/api";

// ---------- fake browser image pipeline ----------
type Drawn = { width: number; height: number; type?: string; quality?: number };
let drawn: Drawn[];
let bitmaps: Record<string, { width: number; height: number }>;
let transparent: boolean;
let closed: number;
function stubImagePipeline() {
  drawn = [];
  closed = 0;
  transparent = false;
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn(async (file: File) => {
      const size = bitmaps[file.name];
      if (!size) throw new DOMException("cannot decode", "InvalidStateError");
      return { ...size, close: () => closed++ };
    }),
  );
  class FakeOffscreenCanvas {
    constructor(
      public width: number,
      public height: number,
    ) {}
    getContext() {
      const { width, height } = this;
      return {
        imageSmoothingEnabled: false,
        imageSmoothingQuality: "low",
        drawImage: () => {},
        getImageData: () => {
          const data = new Uint8ClampedArray(width * height * 4).fill(255);
          if (transparent) data[3 + 4 * 7] = 0;
          return { data };
        },
      };
    }
    async convertToBlob(options: { type: string; quality?: number }) {
      drawn.push({ width: this.width, height: this.height, ...options });
      return new Blob([new Uint8Array(1000)], { type: options.type });
    }
  }
  vi.stubGlobal("OffscreenCanvas", FakeOffscreenCanvas);
}
const file = (name: string, bytes = 5_000_000, type = "image/jpeg") =>
  new File([new Uint8Array(bytes)], name, { type });

describe("in-browser downscale before upload", () => {
  beforeEach(() => {
    bitmaps = {};
    stubImagePipeline();
  });

  it("shrinks a large JPEG to the 2048px long edge as JPEG quality .9", async () => {
    bitmaps["big.jpeg"] = { width: 4032, height: 3024 };
    const out = await downscaleImage(file("big.jpeg"));
    expect(drawn).toEqual([
      { width: UPLOAD_EDGE, height: 1536, type: "image/jpeg", quality: 0.9 },
    ]);
    expect(out.name).toBe("big.jpg");
    expect(out.type).toBe("image/jpeg");
    expect(out.size).toBeLessThan(5_000_000);
    expect(closed).toBe(1);
  });

  it("keeps a PNG with transparency as PNG and flattens an opaque PNG to JPEG", async () => {
    bitmaps["alpha.png"] = { width: 1000, height: 3000 };
    transparent = true;
    const kept = await downscaleImage(file("alpha.png", 5_000_000, "image/png"));
    expect(kept.name).toBe("alpha.png");
    expect(kept.type).toBe("image/png");
    expect(drawn[0]).toMatchObject({ width: 683, height: 2048, type: "image/png" });
    transparent = false;
    bitmaps["opaque.png"] = { width: 3000, height: 3000 };
    const flat = await downscaleImage(file("opaque.png", 5_000_000, "image/png"));
    expect(flat.name).toBe("opaque.jpg");
    expect(flat.type).toBe("image/jpeg");
  });

  it("never upscales, and passes small, undecodable and HEIC files through untouched", async () => {
    bitmaps["small.jpg"] = { width: 2048, height: 1000 };
    const small = file("small.jpg");
    expect(await downscaleImage(small)).toBe(small);
    const broken = file("broken.webp", 100, "image/webp");
    expect(await downscaleImage(broken)).toBe(broken);
    const heic = file("IMG_0001.HEIC", 3_000_000, "");
    expect(await downscaleImage(heic)).toBe(heic);
    expect(
      vi.mocked(createImageBitmap).mock.calls.some(([f]) => f === heic),
    ).toBe(false);
    expect(drawn).toEqual([]);
  });

  it("always enforces the long-edge cap, even when the source file is tiny", async () => {
    bitmaps["tiny-but-wide.jpg"] = { width: 5000, height: 100 };
    const out = await downscaleImage(file("tiny-but-wide.jpg", 500));
    expect(out.name).toBe("tiny-but-wide.jpg");
    expect(drawn[0]).toMatchObject({ width: 2048, height: 41 });
  });
});

// ---------- fake XMLHttpRequest ----------
type Sent = { method: string; url: string; body: any; headers: Record<string, string> };
let xhrs: FakeXHR[];
class FakeXHR {
  sent?: Sent;
  method = "";
  url = "";
  headers: Record<string, string> = {};
  status = 0;
  responseText = "";
  upload: {
    onprogress: ((e: ProgressEvent) => void) | null;
    onload: (() => void) | null;
  } = { onprogress: null, onload: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  constructor() {
    xhrs.push(this);
  }
  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }
  setRequestHeader(key: string, value: string) {
    this.headers[key] = value;
  }
  send(body: string) {
    this.sent = {
      method: this.method,
      url: this.url,
      body: JSON.parse(body),
      headers: this.headers,
    };
  }
  progress(loaded: number, total: number) {
    this.upload.onprogress?.({
      lengthComputable: true,
      loaded,
      total,
    } as ProgressEvent);
  }
  aborted = false;
  abort() {
    this.aborted = true;
    this.onabort?.();
  }
  respond(status: number, data: unknown) {
    this.status = status;
    this.responseText = JSON.stringify(data);
    this.onload?.();
  }
}

describe("upload with real progress", () => {
  beforeEach(() => {
    xhrs = [];
    vi.stubGlobal("XMLHttpRequest", FakeXHR);
  });

  it("reports upload progress, the server-processing moment, and resolves JSON", async () => {
    const seen: number[] = [];
    let uploaded = 0;
    const done = requestWithProgress<{ ok: boolean }>(
      "/projects/p/photos",
      "POST",
      { files: [] },
      (f) => seen.push(f),
      () => uploaded++,
    );
    const xhr = xhrs[0];
    expect(xhr.sent).toMatchObject({
      method: "POST",
      url: "/api/projects/p/photos",
      body: { files: [] },
      headers: { "Content-Type": "application/json" },
    });
    xhr.progress(25, 100);
    xhr.progress(100, 100);
    xhr.upload.onload?.();
    expect(seen).toEqual([0.25, 1, 1]);
    expect(uploaded).toBe(1);
    xhr.respond(200, { ok: true });
    await expect(done).resolves.toEqual({ ok: true });
  });

  it("maps server errors to visitor-facing messages and network failures to a retry hint", async () => {
    const failed = requestWithProgress("/x", "POST", {});
    xhrs[0].respond(400, { error: "HTTP 500 from IMAGE_API_KEY" });
    await expect(failed).rejects.toThrow(/重试/);
    const offline = requestWithProgress("/x", "POST", {});
    xhrs[1].onerror?.();
    await expect(offline).rejects.toThrow("网络连接中断，照片没有上传成功，请重试。");
  });
});

// ---------- photo stage end to end (mocked) ----------
const fixture = (): Project => ({
  id: "33333333-3333-4333-8333-333333333333",
  name: "上传测试",
  createdAt: "2026-11-08T00:00:00Z",
  updatedAt: "2026-11-08T00:00:00Z",
  revision: 1,
  observationVersion: 1,
  visualVersion: 1,
  timelineVersion: 1,
  theme: "",
  background: "",
  settings: {
    mode: "api",
    style: "colored-pencil-diary",
    targetDuration: 30,
    transition: "cut",
  },
  photos: [],
  visual: { version: 1, characters: [], locations: [], objects: [], notes: "" },
  tasks: [],
  archives: [],
  logs: [],
});

describe("photo stage upload", () => {
  let project: Project;
  beforeEach(() => {
    project = fixture();
    xhrs = [];
    bitmaps = {};
    stubImagePipeline();
    vi.stubGlobal("XMLHttpRequest", FakeXHR);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const path = String(input);
        let data: unknown;
        if (path === "/api/projects") data = [project];
        else if (path === "/api/config")
          data = { text: { ready: true }, image: { ready: true } };
        else if (path === "/api/styles") data = { styles: [], featured: [] };
        else if (path === "/api/showcase")
          data = { cases: [], boundaries: [], unavailable: [] };
        else if (path === `/api/projects/${project.id}`) data = project;
        else throw Error("Unexpected request: " + path);
        return new Response(JSON.stringify(data), { status: 200 });
      }),
    );
    localStorage.setItem(
      "life-sketch:workspace:v1",
      JSON.stringify({ projectId: project.id, phase: "photos", view: "home" }),
    );
  });

  it("accepts HEIC, downsizes, shows a paper progress bar and sends the shrunken photo", async () => {
    render(<App />);
    const input = (await screen.findByLabelText(
      "选择生活照片",
    )) as HTMLInputElement;
    expect(input.accept).toMatch(/\.heic/);
    expect(input.accept).toMatch(/\.heif/);
    bitmaps["camera.jpg"] = { width: 4000, height: 3000 };
    fireEvent.change(input, {
      target: { files: [file("camera.jpg"), file("IMG_7.heic", 2000, "")] },
    });
    await waitFor(() => expect(xhrs).toHaveLength(1));
    const xhr = xhrs[0];
    const files = xhr.sent!.body.files as { name: string; data: string }[];
    expect(files.map((f) => f.name)).toEqual(["camera.jpg", "IMG_7.heic"]);
    expect(atob(files[0].data).length).toBe(1000); // re-encoded, not the 5 MB original
    expect(atob(files[1].data).length).toBe(2000); // HEIC passes through
    expect(drawn[0]).toMatchObject({ width: 2048, height: 1536 });

    act(() => xhr.progress(50, 100));
    const bar = screen.getByRole("progressbar", { name: "照片上传进度" });
    expect(bar.getAttribute("aria-valuenow")).toBe("50");
    expect(screen.getByText("正在上传 50%")).toBeTruthy();
    act(() => xhr.progress(100, 100));
    expect(screen.getByText("上传完成，正在生成缩略图…")).toBeTruthy();
    expect((input as HTMLInputElement).disabled).toBe(true);

    project = {
      ...project,
      photos: [
        {
          id: "p1",
          name: "camera.jpg",
          order: 0,
          original: "photos/p1.jpg",
          thumbnail: "photos/p1-thumb.jpg",
          bytes: 1000,
          width: 2048,
          height: 1536,
          visible: "",
          uncertain: "",
          supplement: "",
        },
      ],
    };
    act(() => xhr.respond(200, project));
    await screen.findByRole("img", { name: "camera.jpg" });
    expect(screen.queryByRole("progressbar", { name: "照片上传进度" })).toBeNull();
  });

  it("rejects unsupported files before any upload", async () => {
    render(<App />);
    const input = await screen.findByLabelText("选择生活照片");
    fireEvent.change(input, { target: { files: [file("notes.gif", 10, "image/gif")] } });
    expect((await screen.findByRole("alert")).textContent).toContain("HEIC");
    expect(xhrs).toHaveLength(0);
  });

  it("names the size limit when a photo is still over 12 MB after shrinking", async () => {
    render(<App />);
    const input = await screen.findByLabelText("选择生活照片");
    // HEIC passes through untouched, so a 13 MB one stays 13 MB.
    fireEvent.change(input, {
      target: { files: [file("big.heic", 13 * 1024 * 1024, "")] },
    });
    expect((await screen.findByRole("alert")).textContent).toContain(
      "单张照片不能超过 12 MB",
    );
    expect(xhrs).toHaveLength(0);
  });

  it("never sends photos to another story opened while they were still being shrunk", async () => {
    const other = { ...fixture(), id: "44444444-4444-4444-8444-444444444444", name: "另一本" };
    const base = globalThis.fetch;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = String(input);
        if (path === "/api/projects")
          return new Response(JSON.stringify([project, other]), { status: 200 });
        if (path === `/api/projects/${other.id}`)
          return new Response(JSON.stringify(other), { status: 200 });
        return base(input, init);
      }),
    );
    let decode!: () => void;
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(
        () =>
          new Promise((resolve) => {
            decode = () => resolve({ width: 4000, height: 3000, close() {} });
          }),
      ),
    );
    render(<App />);
    const input = await screen.findByLabelText("选择生活照片");
    fireEvent.change(input, { target: { files: [file("camera.jpg")] } });
    await waitFor(() => expect(decode).toBeTypeOf("function"));
    fireEvent.click(screen.getByRole("button", { name: /另一本/ }));
    await act(async () => decode());
    await new Promise((r) => setTimeout(r, 30));
    expect(xhrs).toHaveLength(0);
  });

  it("cancels an upload in flight when the user leaves the project, without an error", async () => {
    render(<App />);
    const input = await screen.findByLabelText("选择生活照片");
    fireEvent.change(input, {
      target: { files: [file("IMG_7.heic", 2000, "")] },
    });
    await waitFor(() => expect(xhrs).toHaveLength(1));
    act(() => xhrs[0].progress(30, 100));
    fireEvent.click(screen.getByRole("button", { name: /作品库/ }));
    expect(xhrs[0].aborted).toBe(true);
    await waitFor(() =>
      expect(screen.queryByRole("progressbar", { name: "照片上传进度" })).toBeNull(),
    );
    expect(screen.queryByText("上传已取消。")).toBeNull();
  });
});
