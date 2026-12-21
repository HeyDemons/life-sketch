/** Translate operational details into useful visitor-facing feedback. */
export function publicMessage(value: unknown): string {
  const message =
    typeof value === "string" ? value : "暂时无法完成操作，请稍后重试。";
  if (/取消/.test(message) && /远端|计费/.test(message))
    return "绘制已停止，已完成的画面会保留。";
  if (
    /API|Agent|KEY|\.env|凭据|密钥|配置|HTTP|JSON|模型返回|服务地址/i.test(
      message,
    )
  )
    return "暂时无法完成生成，已有内容已保留。请稍后重试。";
  if (/ENOENT|EACCES|stack|\/Users\/|\/home\/|node_modules/i.test(message))
    return "暂时无法读取制作素材，请稍后重试。";
  if (/版本已更新|本机草稿/.test(message))
    return "这份故事已有新的修改。你的草稿仍然保留，请核对最新内容后再保存。";
  return message;
}

export async function request<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method,
    headers:
      body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(
      publicMessage(
        data.error || data.message || "暂时无法完成操作，请稍后重试。",
      ),
    );
  }
  if (response.status === 204) return undefined as T;
  return response.json();
}

export const readFile = (file: File): Promise<{ name: string; data: string }> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      resolve({ name: file.name, data: String(reader.result).split(",")[1] });
    reader.onerror = () => reject(new Error(`无法读取 ${file.name}`));
    reader.readAsDataURL(file);
  });

export function mediaUrl(projectId: string, path?: string | null): string {
  if (!path) return "";
  return `/media/${encodeURIComponent(projectId)}/${path.split("/").map(encodeURIComponent).join("/")}`;
}

/**
 * Same JSON request as `request`, sent with XMLHttpRequest so the caller can
 * follow real upload progress (0..1). `onUploaded` fires once every byte has
 * left the browser and the server is still processing.
 */
export function requestWithProgress<T>(
  path: string,
  method: string,
  body: unknown,
  onProgress?: (fraction: number) => void,
  onUploaded?: () => void,
  signal?: AbortSignal,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) return reject(new Error("上传已取消。"));
    const xhr = new XMLHttpRequest();
    signal?.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.open(method, `/api${path}`);
    xhr.setRequestHeader("Content-Type", "application/json");
    let uploaded = false;
    const finishUpload = () => {
      if (uploaded) return;
      uploaded = true;
      onProgress?.(1);
      onUploaded?.();
    };
    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable || !event.total) return;
      const fraction = Math.max(0, Math.min(1, event.loaded / event.total));
      onProgress?.(fraction);
      if (fraction >= 1) finishUpload();
    };
    xhr.upload.onload = finishUpload;
    xhr.onerror = () =>
      reject(new Error("网络连接中断，照片没有上传成功，请重试。"));
    xhr.onabort = () => reject(new Error("上传已取消。"));
    xhr.onload = () => {
      let data: any = {};
      try {
        data = xhr.responseText ? JSON.parse(xhr.responseText) : undefined;
      } catch {
        data = {};
      }
      if (xhr.status < 200 || xhr.status >= 300)
        return reject(
          new Error(
            publicMessage(
              data?.error || data?.message || "暂时无法完成操作，请稍后重试。",
            ),
          ),
        );
      resolve((xhr.status === 204 ? undefined : data) as T);
    };
    xhr.send(JSON.stringify(body));
  });
}

/** Long-edge cap for photos before upload (the server never needs more). */
export const UPLOAD_EDGE = 2048;

type Canvas2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

function makeCanvas(width: number, height: number) {
  if (typeof OffscreenCanvas !== "undefined") {
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d") as Canvas2D | null;
    return {
      context,
      toBlob: (type: string, quality?: number) =>
        canvas.convertToBlob({ type, quality }),
    };
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return {
    context: canvas.getContext("2d") as Canvas2D | null,
    toBlob: (type: string, quality?: number) =>
      new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(
          (blob) => (blob ? resolve(blob) : reject(new Error("encode"))),
          type,
          quality,
        ),
      ),
  };
}

function anyTransparent(context: Canvas2D, width: number, height: number) {
  const { data } = context.getImageData(0, 0, width, height);
  for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return true;
  return false;
}

const renamed = (name: string, extension: string) =>
  `${name.replace(/\.[^./\\]+$/, "") || "photo"}${extension}`;

/**
 * Shrink a photo in the browser to at most UPLOAD_EDGE on its long edge.
 * JPEG/WebP (and PNG without transparency) become JPEG quality .9; a PNG
 * with alpha stays PNG. HEIC/HEIF, files already within the edge and files
 * the browser cannot decode are returned untouched. Never upscales. EXIF orientation is baked into the pixels.
 */
export async function downscaleImage(
  file: File,
  edge = UPLOAD_EDGE,
): Promise<File> {
  if (/\.(heic|heif)$/i.test(file.name) || /heic|heif/i.test(file.type))
    return file;
  if (typeof createImageBitmap !== "function") return file;
  let bitmap: ImageBitmap | undefined;
  try {
    bitmap = await createImageBitmap(file, {
      imageOrientation: "from-image",
    } as ImageBitmapOptions);
    const long = Math.max(bitmap.width, bitmap.height);
    if (!long || long <= edge) return file;
    const scale = edge / long;
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const { context, toBlob } = makeCanvas(width, height);
    if (!context) return file;
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, width, height);
    const png =
      /png$/i.test(file.type) || (!file.type && /\.png$/i.test(file.name));
    const keepPng =
      (png || /webp$/i.test(file.type) || /\.webp$/i.test(file.name)) &&
      anyTransparent(context, width, height);
    const type = keepPng ? "image/png" : "image/jpeg";
    const blob = await toBlob(type, keepPng ? undefined : 0.9);
    if (!blob || !blob.size) return file;
    return new File([blob], renamed(file.name, keepPng ? ".png" : ".jpg"), {
      type,
      lastModified: file.lastModified,
    });
  } catch {
    return file;
  } finally {
    bitmap?.close?.();
  }
}

/** mm:ss (or h:mm:ss) for an elapsed duration in milliseconds. */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}
