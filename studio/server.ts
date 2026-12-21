import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { createReadStream, existsSync, statSync } from "node:fs";
import { resolve, extname, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { Store, StudioError, fail } from "./store";
import { Studio } from "./service";
import { createProviders } from "./providers";
import { createAgentPackage } from "./agent-package";
import { renderProject } from "./render";
import { loadStyleLibrary } from "../scripts/handdrawn-style-library.mjs";
import { Showcase } from "./showcase";
import { musicDir } from "./music";

const repo = resolve(fileURLToPath(new URL("..", import.meta.url)));
const mime: Record<string, string> = {
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
  ".gif": "image/gif",
  ".m4a": "audio/mp4",
  ".mp3": "audio/mpeg",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ico": "image/x-icon",
};
/** Vite emits content-hashed names like `index-Ch3dRvfJ.js` under /assets. */
export const isHashedAsset = (path: string) =>
  /^\/assets\/(?:[^/]+\/)*[^/]+-[A-Za-z0-9_-]{8,}\.(?:js|mjs|css|woff2?|ttf|png|jpe?g|webp|gif|svg|m4a|mp3)$/.test(
    path,
  );
export const cacheControl = (path: string) =>
  isHashedAsset(path) ? "public, max-age=31536000, immutable" : "no-store";
/** Only readiness is public; model names and endpoints stay on the server. */
export const redactConfig = (config: unknown) => {
  const c = (config || {}) as {
    text?: { ready?: unknown };
    image?: { ready?: unknown };
  };
  return {
    text: { ready: c.text?.ready === true },
    image: { ready: c.image?.ready === true },
  };
};
const json = (res: ServerResponse, value: unknown, status = 200) => {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(value));
};
const body = async (req: IncomingMessage) => {
  let bytes = 0;
  const parts = [];
  for await (const part of req) {
    bytes += part.length;
    if (bytes > 175 * 1024 * 1024) throw new StudioError(413, "上传请求过大");
    parts.push(part);
  }
  if (!parts.length) return {};
  try {
    return JSON.parse(Buffer.concat(parts).toString());
  } catch {
    throw new StudioError(400, "请求必须为JSON");
  }
};
const sendFile = (
  req: IncomingMessage,
  res: ServerResponse,
  path: string,
  download?: string,
  cache = "no-store",
) => {
  if (!existsSync(path) || !statSync(path).isFile())
    throw new StudioError(404, "文件不存在");
  const stat = statSync(path);
  const headers: Record<string, string | number> = {
    "Content-Type": mime[extname(path)] || "application/octet-stream",
    "Accept-Ranges": "bytes",
    "Cache-Control": cache,
  };
  if (download)
    headers["Content-Disposition"] = `attachment; filename="${download}"`;
  if (req.headers.range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    if (!match || (!match[1] && !match[2]))
      throw new StudioError(416, "无效范围");
    let start: number, end: number;
    if (!match[1]) {
      const suffix = Number(match[2]);
      if (!Number.isSafeInteger(suffix) || suffix <= 0)
        throw new StudioError(416, "无效范围");
      start = Math.max(0, stat.size - suffix);
      end = stat.size - 1;
    } else {
      start = Number(match[1]);
      end = match[2] ? Number(match[2]) : stat.size - 1;
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end))
        throw new StudioError(416, "无效范围");
      end = Math.min(end, stat.size - 1);
    }
    if (start > end || start >= stat.size)
      throw new StudioError(416, "无效范围");
    res.writeHead(206, {
      ...headers,
      "Content-Range": `bytes ${start}-${end}/${stat.size}`,
      "Content-Length": end - start + 1,
    });
    if (req.method === "HEAD") return res.end();
    createReadStream(path, { start, end })
      .on("error", () => res.destroy())
      .pipe(res);
  } else {
    res.writeHead(200, { ...headers, "Content-Length": stat.size });
    if (req.method === "HEAD") return res.end();
    createReadStream(path)
      .on("error", () => res.destroy())
      .pipe(res);
  }
};
export function createStudioServer(
  studio = new Studio(new Store(), createProviders(), renderProject, repo),
) {
  const showcase = new Showcase(studio.store);
  // Freeze available completed samples before editable source projects can change.
  showcase.list();
  const server = createServer(async (req, res) => {
    try {
      // Local-only server: reject browser requests from a different site.
      const host = req.headers.host || "";
      if (req.headers.origin) {
        const origin = new URL(req.headers.origin);
        if (!["127.0.0.1", "localhost", "[::1]"].includes(origin.hostname))
          throw new StudioError(403, "只接受本机网页请求");
      }
      if (!/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(host))
        throw new StudioError(403, "只接受本机访问");
      const url = new URL(req.url || "/", "http://localhost");
      const path = decodeURIComponent(url.pathname);
      const method = req.method || "GET";
      if (path === "/api/showcase") {
        if (method === "GET") return json(res, showcase.list());
        throw new StudioError(405, "完整案例只读；请创建演示副本后修改");
      }
      const caseRoute =
        /^\/api\/showcase\/([a-z0-9-]+)(?:\/(clone|download))?$/.exec(path);
      if (caseRoute) {
        const [, id, action] = caseRoute;
        if (method === "POST" && action === "clone")
          return json(res, showcase.clone(id, (await body(req)).name), 201);
        if (method === "GET" && !action) return json(res, showcase.get(id));
        if (["GET", "HEAD"].includes(method) && action === "download") {
          const item = showcase.get(id);
          return sendFile(
            req,
            res,
            showcase.assetPath(id, item.project.video!.path),
            `life-sketch-${id}.mp4`,
          );
        }
        throw new StudioError(405, "完整案例只读；请创建演示副本后修改");
      }
      const caseMedia = /^\/showcase\/([a-z0-9-]+)\/(.+)$/.exec(path);
      if (caseMedia) {
        if (!["GET", "HEAD"].includes(method))
          throw new StudioError(405, "完整案例素材只读");
        return sendFile(
          req,
          res,
          showcase.assetPath(caseMedia[1], caseMedia[2]),
        );
      }
      if (path.startsWith("/api/showcase/") || path.startsWith("/showcase/"))
        throw new StudioError(404, "案例接口不存在");
      if (path === "/api/config" && method === "GET")
        return json(res, redactConfig(studio.providers.config()));
      if (path === "/api/music" && method === "GET")
        return json(
          res,
          studio.music.tracks.map(({ id, name, mood, duration, file }) => ({
            id,
            name,
            mood,
            duration,
            url: `/music/${encodeURIComponent(file)}`,
          })),
        );
      if (path === "/api/styles" && method === "GET") {
        const { catalog } = loadStyleLibrary(repo);
        return json(res, {
          styles: catalog.styles,
          featured: catalog.featured_styles,
        });
      }
      if (path === "/api/projects") {
        if (method === "GET") return json(res, studio.store.list());
        if (method === "POST") {
          const b = await body(req);
          fail(
            b && (b.name === undefined || typeof b.name === "string"),
            "项目名称必须为文字",
          );
          return json(res, studio.store.create(b.name), 201);
        }
      }
      const media = /^\/media\/([^/]+)\/(.+)$/.exec(path);
      if (media && ["GET", "HEAD"].includes(method)) {
        studio.get(media[1]);
        return sendFile(req, res, studio.store.path(media[1], media[2]));
      }
      if (path.startsWith("/references/") && ["GET", "HEAD"].includes(method)) {
        const target = resolve(repo, "." + path);
        if (
          !target.startsWith(resolve(repo, "references") + sep) ||
          ![".png", ".jpg", ".jpeg", ".webp"].includes(extname(target))
        )
          throw new StudioError(404, "参考图不存在");
        return sendFile(req, res, target);
      }
      const route = /^\/api\/projects\/([^/]+)(?:\/(.*))?$/.exec(path);
      if (route) {
        const id = route[1],
          action = route[2] || "";
        studio.get(id);
        if (!action) {
          if (method === "GET") return json(res, studio.get(id));
          if (method === "PATCH")
            return json(res, studio.updateProject(id, await body(req)));
          if (method === "DELETE") {
            studio.cancel(id);
            studio.store.delete(id);
            return json(res, { deleted: true });
          }
        }
        if (action === "photos") {
          if (method === "POST")
            return json(
              res,
              await studio.addPhotos(id, (await body(req)).files),
            );
          if (method === "PATCH")
            return json(res, studio.updatePhotos(id, await body(req)));
        }
        if (action.startsWith("photos/") && method === "DELETE")
          return json(res, studio.removePhoto(id, action.slice(7)));
        if (action === "story/generate" && method === "POST")
          return json(res, studio.generateStory(id), 202);
        if (action === "story" && method === "PUT")
          return json(res, studio.saveStory(id, await body(req)));
        if (action === "story/confirm" && method === "POST")
          return json(res, studio.confirmStory(id, await body(req)));
        if (action === "storyboard/generate" && method === "POST")
          return json(res, studio.generateBoard(id), 202);
        if (action === "storyboard" && method === "PUT")
          return json(res, studio.saveBoard(id, await body(req)));
        if (action === "settings" && method === "PATCH")
          return json(res, studio.settings(id, await body(req)));
        if (action === "visual" && method === "PUT")
          return json(res, studio.visual(id, await body(req)));
        if (action === "first/generate" && method === "POST")
          return json(res, studio.generateFirst(id), 202);
        if (action === "first/confirm" && method === "POST")
          return json(res, studio.confirmFirst(id));
        if (action === "images/generate" && method === "POST")
          return json(res, studio.generateImages(id), 202);
        const scene = /^scenes\/([^/]+)\/(retry|master)$/.exec(action);
        if (scene && method === "POST") {
          const b = await body(req);
          if (scene[2] === "retry")
            return json(res, studio.retry(id, scene[1], b.correction), 202);
          return json(res, await studio.replaceMaster(id, scene[1], b));
        }
        if (action === "agent/export" && method === "GET") {
          const { project, tasks } = studio.agentTasks(id);
          const archive = await createAgentPackage({
            project,
            projectDir: studio.store.dir(id),
            tasks,
          });
          res.writeHead(200, {
            "Content-Type": "application/zip",
            "Content-Disposition": `attachment; filename="life-sketch-${id}.zip"`,
            "Content-Length": archive.length,
          });
          return res.end(archive);
        }
        if (action === "agent/import" && method === "POST")
          return json(res, await studio.importAgent(id, await body(req)));
        if (action === "render" && method === "POST")
          return json(res, studio.renderVideo(id), 202);
        if (action === "cancel" && method === "POST")
          return json(res, studio.cancel(id));
        if (action === "export" && method === "POST")
          return json(
            res,
            await studio.exportMedia(id, (await body(req)).kind),
          );
        if (action === "download" && ["GET", "HEAD"].includes(method)) {
          const kind = url.searchParams.get("kind") || "video";
          fail(
            ["video", "gif", "cover"].includes(kind),
            "下载类型只能为 video、gif 或 cover",
          );
          if (kind === "gif" || kind === "cover")
            return sendFile(
              req,
              res,
              studio.exportFile(id, kind),
              kind === "gif" ? "life-sketch.gif" : "life-sketch-cover.png",
            );
          const p = studio.get(id);
          fail(
            p.video &&
              p.video.visualVersion === p.visualVersion &&
              p.video.timelineVersion === p.timelineVersion,
            "当前版本没有可下载影片",
            409,
          );
          return sendFile(
            req,
            res,
            studio.store.path(id, p.video.path),
            "life-sketch.mp4",
          );
        }
      }
      if (path.startsWith("/api/") || path.startsWith("/media/"))
        throw new StudioError(404, "接口不存在");
      const dist = resolve(repo, "dist");
      const target = resolve(dist, "." + path);
      if (target !== dist && !target.startsWith(dist + sep))
        throw new StudioError(404, "文件不存在");
      if (existsSync(target) && statSync(target).isFile())
        return sendFile(
          req,
          res,
          target,
          undefined,
          // Files copied verbatim from public/ are not content-hashed.
          existsSync(resolve(repo, "public", "." + path))
            ? "no-store"
            : cacheControl(path),
        );
      // Music previews also work before the first vite build copies public/.
      if (path.startsWith("/music/") && ["GET", "HEAD"].includes(method)) {
        const track = resolve(musicDir, "." + path.slice("/music".length));
        if (
          !track.startsWith(musicDir + sep) ||
          ![".m4a", ".mp3"].includes(extname(track))
        )
          throw new StudioError(404, "音乐文件不存在");
        return sendFile(req, res, track);
      }
      if (existsSync(resolve(dist, "index.html")))
        return sendFile(req, res, resolve(dist, "index.html"));
      throw new StudioError(
        503,
        "请先运行 npm run build:app 或使用 npm run app 启动。",
      );
    } catch (error) {
      if (!res.headersSent)
        json(
          res,
          {
            error:
              error instanceof StudioError
                ? error.message
                : "请求失败，请检查输入与本机配置。",
          },
          error instanceof StudioError ? error.status : 500,
        );
      else res.end();
    }
  });
  return { server, studio };
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  if (existsSync(resolve(repo, ".env")))
    process.loadEnvFile?.(resolve(repo, ".env"));
  const { server } = createStudioServer();
  const port = Number(process.env.PORT || 4310);
  server.listen(port, "127.0.0.1", () =>
    console.log(`生活手绘工作室 http://127.0.0.1:${port}`),
  );
}
