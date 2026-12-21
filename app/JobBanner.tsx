import { useEffect, useRef, useState } from "react";
import type { Job, JobStage, Project } from "../studio/types";
import { formatElapsed, publicMessage } from "./api";
import { Button } from "./ui";
import type { Action } from "./types";
import { changeNotice } from "./project-state";
import { prefersReducedMotion } from "./motion";

export function ChangeNotice({ project }: { project: Project }) {
  const info = changeNotice(project);
  if (!info || info.resolved) return null;
  return (
    <div className="change-notice">
      <p>
        故事有了新的修改。
        {info.affected
          ? `${info.affected}需要更新。`
          : "请继续完成画面与影片。"}
      </p>
    </div>
  );
}

/** Typical waiting time per job kind, shown next to the live timer. */
export const etaHints: Record<Job["kind"], string> = {
  story: "约 1–2 分钟",
  storyboard: "约 1 分钟",
  first: "约 1–3 分钟",
  images: "每页约 30 秒，多页同时绘制",
  retry: "约 30 秒",
  render: "约 1–2 分钟",
  import: "约 1 分钟",
};

const stageNames: Record<JobStage["status"], string> = {
  pending: "等待中",
  running: "进行中",
  done: "已完成",
  failed: "未完成",
};

/** Live mm:ss since the job started; frozen at endedAt once it stops. */
function Elapsed({ job }: { job: Job }) {
  const running = job.status === "running";
  const started = Date.parse(job.startedAt);
  const ended = job.endedAt ? Date.parse(job.endedAt) : NaN;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running, job.id]);
  if (!Number.isFinite(started)) return null;
  const until = running ? now : Number.isFinite(ended) ? ended : now;
  return (
    <span className="job-elapsed" role="timer">
      <span className="ls-sr">已用时 </span>
      <time dateTime={`PT${Math.max(0, Math.floor((until - started) / 1000))}S`}>
        {formatElapsed(until - started)}
      </time>
    </span>
  );
}

function StageMark({ status }: { status: JobStage["status"] }) {
  return (
    <svg className="stage-mark" viewBox="0 0 24 24" aria-hidden="true">
      <circle className="stage-ring" cx="12" cy="12" r="9" />
      {status === "done" && (
        <path className="stage-check" d="M7 12.6 10.6 16 17.4 8" pathLength={1} />
      )}
      {status === "failed" && (
        <path className="stage-cross" d="M8.5 8.5 15.5 15.5M15.5 8.5 8.5 15.5" pathLength={1} />
      )}
      {status === "running" && <circle className="stage-dot" cx="12" cy="12" r="3.4" />}
    </svg>
  );
}

function StageList({ job }: { job: Job }) {
  const stages = job.stages || [];
  if (!stages.length) return null;
  const running = job.status === "running";
  return (
    <ol className="job-stages" aria-label="制作阶段">
      {stages.map((stage) => {
        // A stopped job never pulses: its last running stage just rests.
        const status =
          !running && stage.status === "running" ? "pending" : stage.status;
        return (
          <li key={stage.key} className={`job-stage is-${status}`}>
            <StageMark status={status} />
            <span>{stage.label}</span>
            <span className="ls-sr">：{stageNames[status]}</span>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * Streamed story draft. The server sends a sliding window of the latest
 * text (≤ 1200 chars), so the card always shows the newest window — replaced,
 * never appended — and types in only the characters that are new.
 */
export function StoryPreview({ text }: { text: string }) {
  const previous = useRef("");
  const step = useRef(1);
  // Start hidden so the first paint never flashes the full text.
  const [hidden, setHidden] = useState(() =>
    prefersReducedMotion() ? 0 : Math.min(text.length, 160),
  );
  const [target, setTarget] = useState(text);
  useEffect(() => {
    const before = previous.current;
    previous.current = text;
    setTarget(text);
    if (!text || prefersReducedMotion()) return setHidden(0);
    let added: number;
    if (!before) added = Math.min(text.length, 160);
    else if (text.startsWith(before)) added = text.length - before.length;
    else {
      // The window slid: anchor on the tail of the previous text.
      added = Math.min(text.length, 160);
      for (const size of [40, 16, 6]) {
        const tail = before.slice(-size);
        const at = tail.length === size ? text.lastIndexOf(tail) : -1;
        if (at >= 0) {
          added = text.length - (at + tail.length);
          break;
        }
      }
    }
    added = Math.max(0, added);
    // Type the new characters in over ~1.4s (about one polling interval).
    step.current = Math.max(1, Math.ceil(added / 36));
    setHidden(added);
  }, [text]);
  const typing = hidden > 0;
  useEffect(() => {
    if (!typing) return;
    const timer = setInterval(
      () => setHidden((h) => Math.max(0, h - step.current)),
      40,
    );
    return () => clearInterval(timer);
  }, [typing]);
  const shown = target.slice(0, target.length - hidden);
  return (
    <figure className="story-stream" aria-hidden="true">
      <figcaption className="ls-hand">正在落笔的草稿…</figcaption>
      <div className="story-stream-paper">
        <p>
          {shown}
          <span className="story-caret" />
        </p>
      </div>
    </figure>
  );
}

export function JobBanner({ project, act }: { project: Project; act: Action }) {
  const job = project.job!;
  const [stopping, setStopping] = useState(false);
  const running = job.status === "running";
  const progress = Math.round(Math.max(0, Math.min(1, job.progress)) * 100);
  const statusNames = {
    running: "制作进行中",
    completed: "步骤已完成",
    failed: "本次任务未完成",
    cancelled: "任务已取消",
    interrupted: "任务已中断，可从已有作品继续",
  };
  const detailed = job.status !== "completed";
  const attempt = running && (job.attempt || 1) > 1 ? job.attempt! : 0;
  const partial =
    running && job.kind === "story" && job.partial?.trim() ? job.partial : "";
  return (
    <section
      className={`job-banner ${job.status} ${detailed && job.stages?.length ? "has-stages" : ""}`}
    >
      <div className={`job-row ${running ? "" : "is-stopped"}`}>
        <div className="job-copy" aria-live="polite">
          <span className={running ? "spinner" : "job-symbol"}>
            {!running && (job.status === "completed" ? "✓" : "·")}
          </span>
          <div>
            <strong>{statusNames[job.status]}</strong>
            <span>{publicMessage(job.message)}</span>
          </div>
        </div>
        {running ? (
          <>
            <div
              className="progress-track"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progress}
            >
              <span style={{ width: `${progress}%` }} />
            </div>
            <span className="progress-value">{progress}%</span>
            <Button
              quiet
              disabled={stopping}
              onClick={async () => {
                setStopping(true);
                try {
                  await act("/cancel");
                } finally {
                  setStopping(false);
                }
              }}
            >
              停止任务
            </Button>
          </>
        ) : (
          job.status !== "completed" && (
            <small>已完成的画面已经保留，可继续完成剩余步骤。</small>
          )
        )}
      </div>
      {detailed && (
        <div className="job-meta">
          <Elapsed job={job} />
          {running && etaHints[job.kind] && (
            <span className="job-eta">通常{etaHints[job.kind]}</span>
          )}
          {attempt > 0 && (
            <span className="job-attempt" role="status">
              第 {attempt} 次尝试 · 模型输出不合格，已自动修正重试
            </span>
          )}
        </div>
      )}
      {detailed && <StageList job={job} />}
      {partial && <StoryPreview text={partial} />}
    </section>
  );
}
