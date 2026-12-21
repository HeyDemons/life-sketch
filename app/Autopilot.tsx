import type { Project } from "../studio/types";
import type { Action } from "./types";
import { autopilotPaused } from "./project-state";

/**
 * 一键成片: chains story → storyboard → pages → film on the server. The two
 * confirmations (story, first page) always stay with the user. The switch
 * stays usable while a job runs so the chain can be stopped at any time.
 */
export function AutopilotToggle({
  project,
  act,
  pending,
  imageReady,
}: {
  project: Project;
  act: Action;
  pending: boolean;
  imageReady: boolean;
}) {
  const on = Boolean(project.settings.autopilot);
  const paused = autopilotPaused(project);
  const chaining = on && project.job?.status === "running";
  // The chain only draws pages in the drawing mode with a ready provider;
  // otherwise it stops after the storyboard.
  const canDraw = imageReady && project.settings.mode === "api";
  const state = !on
    ? "关闭"
    : paused
      ? "已暂停 · 请手动重试"
      : chaining
        ? "自动接力中"
        : canDraw
          ? "已开启"
          : "已开启 · 分镜后需手动绘制";
  // Automatic drawing needs the drawing mode; the chain would otherwise
  // stop after the storyboard. Only switch when nothing is running.
  const willSwitchMode =
    !on &&
    imageReady &&
    project.settings.mode !== "api" &&
    project.job?.status !== "running";
  const toggle = () => {
    // Native `disabled` would drop keyboard focus to <body> mid-request, so
    // the switch stays focusable and simply refuses while a save is pending.
    if (pending) return;
    const next: Record<string, unknown> = { autopilot: !on };
    if (willSwitchMode) next.mode = "api";
    void act("/settings", "PATCH", next);
  };
  return (
    <div
      className={`autopilot ${on ? "on" : ""} ${paused ? "paused" : ""} ${chaining ? "chaining" : ""}`}
    >
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-describedby="autopilot-note"
        className="autopilot-switch"
        aria-disabled={pending || undefined}
        onClick={toggle}
      >
        <span className="autopilot-track" aria-hidden="true">
          <span className="autopilot-knob" />
        </span>
        <span className="autopilot-label">
          <strong>一键成片</strong>
          <small>{state}</small>
        </span>
      </button>
      <p id="autopilot-note" className="autopilot-note">
        {paused
          ? "有画面没有画好，一键成片不会自动重发：请在“手绘成册”里手动重试。"
          : on
            ? canDraw
              ? "故事、分镜、插画与影片会自动接力；确认故事和第一页仍由你来决定。"
              : "故事和分镜会自动接力；当前不是自动绘制模式，分镜完成后请手动绘制。确认故事和第一页仍由你来决定。"
            : willSwitchMode
              ? "开启后会自动接力下一步，可能立刻开始，并切换为自动绘制；确认故事和第一页仍需手动。"
              : "开启后会自动接力下一步，可能立刻开始；确认故事和第一页仍需手动。"}
      </p>
    </div>
  );
}
