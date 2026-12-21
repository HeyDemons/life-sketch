import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  readdirSync,
  rmSync,
  realpathSync,
} from "node:fs";
import { resolve, sep, dirname } from "node:path";
import { randomUUID } from "node:crypto";
import type { Project } from "./types";

export class StudioError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export function fail(
  condition: unknown,
  message: string,
  status = 400,
): asserts condition {
  if (!condition) throw new StudioError(status, message);
}
export class Store {
  constructor(
    public root = resolve(
      process.env.LIFE_SKETCH_DATA_DIR ||
        process.env.LIFE_SKETCH_DATA ||
        ".life-sketch",
      "projects",
    ),
  ) {
    mkdirSync(root, { recursive: true });
  }
  dir(id: string) {
    if (!/^[a-f0-9-]{36}$/.test(id)) throw new StudioError(404, "项目不存在");
    return resolve(this.root, id);
  }
  path(id: string, relative: string) {
    const base = this.dir(id);
    const target = resolve(base, relative);
    if (!target.startsWith(base + sep))
      throw new StudioError(400, "无效素材路径");
    if (
      existsSync(target) &&
      !realpathSync(target).startsWith(realpathSync(base) + sep)
    )
      throw new StudioError(400, "无效素材路径");
    return target;
  }
  get(id: string): Project {
    const path = resolve(this.dir(id), "project.json");
    if (!existsSync(path)) throw new StudioError(404, "项目不存在");
    return JSON.parse(readFileSync(path, "utf8"));
  }
  save(project: Project) {
    const dir = this.dir(project.id);
    mkdirSync(dir, { recursive: true });
    project.updatedAt = new Date().toISOString();
    const tmp = resolve(dir, `project-${randomUUID()}.tmp`);
    writeFileSync(tmp, JSON.stringify(project, null, 2));
    renameSync(tmp, resolve(dir, "project.json"));
    return project;
  }
  list() {
    return readdirSync(this.root)
      .filter((id) => /^[a-f0-9-]{36}$/.test(id))
      .flatMap((id) => {
        try {
          return [this.get(id)];
        } catch {
          return [];
        }
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
  create(name = "我的生活手绘") {
    const now = new Date().toISOString();
    return this.save({
      id: randomUUID(),
      name: name.trim().slice(0, 120) || "我的生活手绘",
      createdAt: now,
      updatedAt: now,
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
      visual: {
        version: 1,
        characters: [],
        locations: [],
        objects: [],
        notes: "",
      },
      tasks: [],
      archives: [],
      logs: [],
    } satisfies Project);
  }
  archive(p: Project, reason: string, affected: string[]) {
    const at = new Date().toISOString();
    const snapshot = `archive/${Date.now()}-${randomUUID()}.json`;
    const path = this.path(p.id, snapshot);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(p, null, 2));
    p.archives.push({ at, reason, affected, snapshot });
    p.lastChange = { reason, affected };
  }
  log(p: Project, message: string) {
    p.logs.push({ at: new Date().toISOString(), message });
    p.logs = p.logs.slice(-200);
  }
  recover() {
    for (const p of this.list())
      if (p.job?.status === "running") {
        p.job.status = "interrupted";
        p.job.endedAt = new Date().toISOString();
        p.job.message = "上次制作被中断；已完成素材已保留，请手动继续。";
        for (const t of p.tasks)
          if (t.status === "running") {
            t.status = "uncertain";
            t.error = "请求结果不确定；请查看服务记录后手动重试。";
          }
        for (const s of p.storyboard?.scenes || [])
          if (s.status === "generating") s.status = "uncertain";
        for (const stage of p.job.stages || [])
          if (stage.status === "running") stage.status = "failed";
        this.log(p, p.job.message);
        this.save(p);
      }
  }
  delete(id: string) {
    this.get(id);
    rmSync(this.dir(id), { recursive: true });
  }
}
