import { useState } from "react";
import type { Project, Scene } from "../studio/types";
import { mediaUrl, readFile, publicMessage } from "./api";
import { Icon, Button, Field, Empty } from "./ui";
import type { Style, Action } from "./types";
import { reveal } from "./motion";
import { InkHeading } from "./InkHeading";
import { manualRetryItems } from "./project-state";

export function ImagesStage({
  project,
  styles,
  act,
  busy,
  imageReady,
  openImage,
  onNext,
  firstReady,
}: {
  project: Project;
  styles: Style[];
  act: Action;
  busy: boolean;
  imageReady: boolean;
  openImage: (url: string, title: string) => void;
  onNext: () => void;
  firstReady: boolean;
}) {
  const scenes = project.storyboard?.scenes || [];
  const readyCount = scenes.filter(
    (scene) => scene.master && scene.status === "ready",
  ).length;
  // Only a running job draws; a stale "generating" status (an interrupted
  // job) must not hide the way to continue.
  const generating =
    project.job?.status === "running"
      ? scenes.filter(
          (scene) => scene.status === "generating" && !scene.master,
        ).length
      : 0;
  // One-click mode never re-sends a failed/uncertain image by itself.
  const manual =
    project.settings.autopilot && project.job?.status !== "running"
      ? manualRetryItems(project)
      : undefined;
  const generate = async (suffix: string) => {
    if (project.settings.mode !== "api") {
      const updated = await act("/settings", "PATCH", { mode: "api" });
      if (!updated) return;
    }
    await act(suffix);
  };
  return (
    <>
      <div className="section-heading">
        <div>
          <span className="eyebrow">BRING YOUR STORY TO LIFE</span>
          <h2>
            <InkHeading text="让故事，一页一页成形。" accent="成形" />
          </h2>
          <p>先看看第一页的笔触，满意后再继续。每一页都可以单独调整。</p>
        </div>
        <span className="count-label">
          {readyCount} / {scenes.length} 页已完成
        </span>
      </div>
      {!scenes.length ? (
        <Empty>先完成故事与分镜，就可以开始绘制了。</Empty>
      ) : (
        <>
          {!project.firstConfirmed && (
            <section className="first-proof panel">
              <div>
                <span className="eyebrow">THE FIRST PAGE</span>
                <h3>
                  {firstReady
                    ? "这是故事的第一页。"
                    : "从第一页，找到故事的模样。"}
                </h3>
                <p>
                  {styles
                    .find((style) => style.id === project.settings.style)
                    ?.name_zh.replace("（默认）", "") || "手绘故事"}
                </p>
                <blockquote>{scenes[0].text}</blockquote>
                {firstReady ? (
                  <>
                    <p className="muted">
                      看看文字、人物和笔触是否合心意。确认后，我们会继续绘制剩余页面。
                    </p>
                    <Button
                      primary
                      disabled={busy}
                      onClick={() => void act("/first/confirm")}
                    >
                      <Icon name="check" size={17} />
                      按这个画风继续
                    </Button>
                  </>
                ) : (
                  <p className="muted">
                    我们会依据你的照片和故事，绘制一张属于这段回忆的插画。
                  </p>
                )}
                <Button
                  primary={!firstReady}
                  disabled={busy || !imageReady || !project.story?.confirmed}
                  onClick={() =>
                    void generate(
                      firstReady
                        ? `/scenes/${scenes[0].id}/retry`
                        : "/first/generate",
                    )
                  }
                >
                  {firstReady ? "重新试画第一页" : "绘制第一页"}
                  <Icon name="spark" size={16} />
                </Button>
              </div>
              {firstReady ? (
                <button
                  className="proof-image ls-tape"
                  onClick={() =>
                    openImage(
                      mediaUrl(project.id, scenes[0].master!.path),
                      "第一页插画",
                    )
                  }
                >
                  <img
                    src={mediaUrl(project.id, scenes[0].master!.path)}
                    alt="第一页插画，点击放大"
                  />
                </button>
              ) : (
                <div className="proof-placeholder">
                  <Icon name="book" size={45} />
                  <span>等待故事落在纸上</span>
                </div>
              )}
            </section>
          )}
          {manual && manual.characters.length > 0 && (
            <p className="manual-retry-note" role="note">
              <strong>请手动重试</strong>
              一键成片已暂停：人物参考
              {manual.characters.map((c) => `「${c.name}」`).join("")}
              没有画好：点“绘制第一页”手动重试时，会先补画人物参考。
            </p>
          )}
          {!imageReady && readyCount < scenes.length && (
            <p className="info-note">
              插画绘制暂未开放。你可以先编辑故事与分镜，或上传自己准备好的插画。
            </p>
          )}
          {project.firstConfirmed && (
            <div className="api-actions">
              <span className="pill green">
                <Icon name="check" size={14} />
                第一页已确认
              </span>
              {generating > 1 && (
                <span className="parallel-chip" aria-live="polite">
                  <span className="parallel-dots" aria-hidden="true">
                    <i />
                    <i />
                  </span>
                  {generating} 页正在同时绘制
                </span>
              )}
              {readyCount < scenes.length && !generating && (
                <Button
                  primary
                  disabled={busy || !imageReady}
                  onClick={() => void generate("/images/generate")}
                >
                  继续绘制剩余页面
                  <Icon name="arrow" size={17} />
                </Button>
              )}
            </div>
          )}
          <div className="illustration-grid">
            {scenes.map((scene, index) => (
              <IllustrationCard
                key={scene.id}
                scene={scene}
                index={index}
                project={project}
                act={act}
                busy={busy}
                imageReady={imageReady}
                openImage={openImage}
                manualRetry={Boolean(manual?.scenes.includes(scene.id))}
              />
            ))}
          </div>
          <div className="stage-footer">
            <p>确认每一页都讲对了你的故事，再把它们连成影片。</p>
            <Button primary disabled={busy || !readyCount} onClick={onNext}>
              {readyCount < scenes.length
                ? "预览已有画面"
                : "下一步：放映与导出"}
              <Icon name="arrow" size={17} />
            </Button>
          </div>
        </>
      )}
    </>
  );
}
function IllustrationCard({
  scene,
  index,
  project,
  act,
  busy,
  imageReady,
  openImage,
  manualRetry = false,
}: {
  scene: Scene;
  index: number;
  project: Project;
  act: Action;
  busy: boolean;
  imageReady: boolean;
  openImage: (url: string, title: string) => void;
  manualRetry?: boolean;
}) {
  const [correction, setCorrection] = useState(scene.correction || "");
  const [replacementError, setReplacementError] = useState("");
  const replace = async (file?: File) => {
    if (!file) return;
    setReplacementError("");
    if (
      !window.confirm(
        `把选择的图片用作第 ${index + 1} 页插画？这一页和使用它作为参考的画面需要更新，影片也会重新制作。`,
      )
    )
      return;
    try {
      const result = await readFile(file);
      await act(`/scenes/${scene.id}/master`, "POST", {
        file: result,
        sceneId: scene.id,
        replace: true,
      });
    } catch (e) {
      setReplacementError((e as Error).message);
    }
  };
  const statuses = {
    pending: "等待插画",
    generating: "正在绘制",
    ready: "已完成",
    failed: "等待重试",
    uncertain: "结果不确定",
  };
  return (
    <article
      className={`illustration-card ${scene.status === "generating" && !scene.master ? "is-generating" : ""} ${manualRetry ? "needs-retry" : ""}`}
      {...reveal("flip", index % 3)}
    >
      <div className="illustration-top">
        <span>PAGE {String(index + 1).padStart(2, "0")}</span>
        <span
          className={`pill ${scene.master ? "green stamp" : scene.status === "failed" || scene.status === "uncertain" ? "warm" : ""}`}
        >
          {statuses[scene.status]}
        </span>
      </div>
      {scene.master ? (
        <button
          className="illustration-image"
          onClick={() =>
            openImage(
              mediaUrl(project.id, scene.master!.path),
              `第 ${index + 1} 页 · ${scene.text}`,
            )
          }
        >
          <img
            loading="lazy"
            src={mediaUrl(project.id, scene.master.path)}
            alt={`第 ${index + 1} 页插画`}
          />
          <span>放大检查 ↗</span>
        </button>
      ) : (
        <div
          className={`illustration-empty ${scene.status === "generating" ? "ls-sketching" : ""}`}
        >
          {scene.status === "generating" ? (
            <svg className="pencil-draw" viewBox="0 0 64 40" aria-hidden="true">
              <path
                d="M4 30 C 12 10, 20 34, 28 18 S 42 8, 46 24 S 56 30, 60 12"
                pathLength={1}
              />
            </svg>
          ) : (
            <Icon name="photo" size={32} />
          )}
          <span>
            {scene.status === "generating"
              ? "这一页正在慢慢成形…"
              : "等一张属于故事的插画"}
          </span>
        </div>
      )}
      <div className="illustration-description">
        <p>{scene.text}</p>
        <small>
          {scene.duration} 秒 · {scene.photoIds.length} 张内容参考
        </small>
        <span className="page-hand ls-hand" aria-hidden="true">
          第 {index + 1} 页
        </span>
        {scene.error && (
          <p className="inline-error">{publicMessage(scene.error)}</p>
        )}
        {manualRetry && (
          <p className="manual-retry-note" role="note">
            <strong>请手动重试</strong>
            一键成片在这一页暂停了：展开下方“修正或替换这一页”重新绘制。
          </p>
        )}
        <details className="correction-panel">
          <summary>修正或替换这一页</summary>
          <Field label="修正说明">
            <textarea
              rows={3}
              value={correction}
              disabled={busy}
              placeholder="例如：把第二行的“晴”字写准确；保持杯子的绿色。"
              onChange={(e) => setCorrection(e.target.value)}
            />
          </Field>
          <p className="muted">画进图片的文字将通过重新绘制或替换插画修正。</p>
          <Button
            disabled={
              busy || !imageReady || (index > 0 && !project.firstConfirmed)
            }
            onClick={async () => {
              if (
                project.settings.mode !== "api" &&
                !(await act("/settings", "PATCH", { mode: "api" }))
              )
                return;
              await act(`/scenes/${scene.id}/retry`, "POST", { correction });
            }}
          >
            {index === 0 && !project.firstConfirmed
              ? "重新试画"
              : "按说明重画此页"}
            <span>✦</span>
          </Button>
          <label className={`button ${busy ? "disabled" : ""}`}>
            <Icon name="upload" size={16} />
            上传自己的插画
            <input
              type="file"
              className="file-input-accessible"
              aria-label={`选择第 ${index + 1} 页的替代插画`}
              accept="image/png,image/jpeg,image/webp"
              disabled={busy}
              onChange={(e) => {
                void replace(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </label>
          <small>
            竖幅 2:3 插画（建议
            1024×1536），包含本页手写文字与插画。上传后校验格式、尺寸与页面。
          </small>
          {replacementError && (
            <p className="inline-error">{replacementError}</p>
          )}
        </details>
      </div>
    </article>
  );
}
