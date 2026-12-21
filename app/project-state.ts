import type { Project } from "../studio/types";

export const currentVideo = (project: Project): boolean =>
  Boolean(
    project.video?.path &&
    project.video.visualVersion === project.visualVersion &&
    project.video.timelineVersion === project.timelineVersion,
  );

export function projectStatus(project: Project): string {
  if (project.job?.status === "running") return project.job.message || "制作中";
  if (currentVideo(project)) return "影片已就绪";
  if (
    project.firstConfirmed &&
    project.storyboard?.scenes.every((s) => s.master && s.status === "ready")
  )
    return "插画已完成 · 等待渲染";
  if (project.firstConfirmed) return "等待完成插画";
  if (project.storyboard?.scenes[0]?.master) return "等待首图确认";
  if (project.storyboard) return "等待绘制插画";
  if (project.story?.confirmed) return "等待安排分镜";
  if (project.story) return "等待故事确认";
  return "从生活照片开始";
}

export function changeNotice(project: Project) {
  if (!project.lastChange) return undefined;
  const ready = currentVideo(project);
  const affected = project.lastChange.affected.map((id) => {
    const index =
      project.storyboard?.scenes.findIndex((scene) => scene.id === id) ?? -1;
    return index >= 0 ? `第 ${index + 1} 页` : "已归档页面";
  });
  return {
    resolved: ready,
    title: ready ? "历史变更已处理 · 当前影片可播放" : "查看最近变更记录",
    current: ready
      ? "当前影片与故事、画风和时间轴版本一致，可直接播放或下载。"
      : `当前状态：${projectStatus(project)}。`,
    history: project.lastChange.reason,
    affected: [...new Set(affected)].join("、"),
  };
}

const stuck = (status?: string) => status === "failed" || status === "uncertain";

/**
 * Images the one-click chain will not re-send on its own (a failed or
 * billing-uncertain call is always a manual decision): unfinished pages and
 * character references whose latest attempt failed or is uncertain.
 */
export function manualRetryItems(project: Project) {
  const scenes = (project.storyboard?.scenes || [])
    .filter((s) => !s.master && stuck(s.status))
    .map((s) => s.id);
  const latest = new Map<string, Project["tasks"][number]>();
  for (const task of project.tasks || [])
    if (task.kind === "character" && task.characterId) {
      const seen = latest.get(task.characterId);
      if (!seen || seen.createdAt <= task.createdAt)
        latest.set(task.characterId, task);
    }
  const characters = (project.visual?.characters || []).filter(
    (c) => !c.reference && stuck(latest.get(c.id)?.status),
  );
  return { scenes, characters };
}

/** One-click mode is on but waits for the user to retry an image by hand. */
export function autopilotPaused(project: Project): boolean {
  if (!project.settings.autopilot || project.job?.status === "running")
    return false;
  const items = manualRetryItems(project);
  return items.scenes.length > 0 || items.characters.length > 0;
}

/**
 * What tells a project apart from others with the same story title
 * (demo copies keep the case's title): the project name minus that title,
 * e.g. "彩铅 · 演示副本 2". Empty when the title is unique.
 */
export function projectVariant(project: Project, projects: Project[]): string {
  const title = project.story?.title?.trim();
  if (
    !title ||
    !projects.some((o) => o.id !== project.id && o.story?.title?.trim() === title)
  )
    return "";
  const name = project.name.trim();
  if (name === title) return "";
  return name.startsWith(title)
    ? name.slice(title.length).replace(/^[\s·:：\-—|]+/, "").trim()
    : name;
}
