import { useEffect, useState } from "react";
import type { Photo, Project } from "../studio/types";
import { downscaleImage, mediaUrl, readFile } from "./api";
import { Icon, Button, Field } from "./ui";
import type { Action } from "./types";
import { usePhotoMotion } from "./usePhotoMotion";
import { reveal } from "./motion";
import { InkHeading } from "./InkHeading";

/** Photo file names the studio accepts (HEIC/HEIF are converted server-side). */
export const PHOTO_NAME = /\.(jpe?g|png|webp|heic|heif)$/i;
const TYPE_ERROR = "请选择 JPG、PNG、WebP 或 HEIC，每张不超过 12 MB。";

type UploadState =
  | { phase: "compress"; done: number; total: number }
  | { phase: "upload"; fraction: number }
  | { phase: "process" };

/** Paper progress strip: compressing → uploading (real bytes) → server work. */
export function UploadProgress({ state }: { state: UploadState }) {
  const value =
    state.phase === "compress"
      ? Math.round((state.done / Math.max(1, state.total)) * 100)
      : state.phase === "upload"
        ? Math.round(state.fraction * 100)
        : 100;
  const label =
    state.phase === "compress"
      ? `正在整理照片 ${state.done + 1} / ${state.total}`
      : state.phase === "upload"
        ? `正在上传 ${value}%`
        : "上传完成，正在生成缩略图…";
  return (
    <div className={`upload-progress is-${state.phase}`}>
      <div className="upload-progress-head">
        <span className="ls-hand" aria-hidden="true">
          {state.phase === "process" ? "快好了" : "稍等一下"}
        </span>
        <strong role="status">{label}</strong>
      </div>
      <div
        className="upload-progress-track"
        role="progressbar"
        aria-label="照片上传进度"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
        aria-valuetext={label}
      >
        <span style={{ width: `${value}%` }} />
      </div>
    </div>
  );
}

export function PhotoStage({
  project,
  act,
  busy,
  openImage,
  onNext,
}: {
  project: Project;
  act: Action;
  busy: boolean;
  openImage: (url: string, title: string) => void;
  onNext: () => void;
}) {
  const photoGrid = usePhotoMotion(project.photos.map((p) => p.id));
  const [theme, setTheme] = useState(project.theme);
  const [background, setBackground] = useState(project.background);
  const [dragging, setDragging] = useState(false);
  const [uploadError, setUploadError] = useState("");
  useEffect(() => {
    setTheme(project.theme);
    setBackground(project.background);
  }, [project.id, project.theme, project.background]);
  const [uploading, setUploading] = useState<UploadState>();
  const upload = async (files: File[]) => {
    setUploadError("");
    if (!files.length) return;
    if (project.photos.length + files.length > 20) {
      setUploadError("每个故事册最多 20 张照片。");
      return;
    }
    if (files.some((f) => !PHOTO_NAME.test(f.name))) {
      setUploadError(TYPE_ERROR);
      return;
    }
    try {
      // Shrink large photos in the browser first (one at a time, so a
      // camera roll never holds every decoded bitmap at once).
      const prepared: File[] = [];
      for (const [index, file] of files.entries()) {
        setUploading({ phase: "compress", done: index, total: files.length });
        prepared.push(await downscaleImage(file));
      }
      if (prepared.some((f) => f.size > 12 * 1024 * 1024)) {
        setUploadError("单张照片不能超过 12 MB，请换一张或先压缩后再上传。");
        return;
      }
      if (
        prepared.reduce(
          (n, f) => n + f.size,
          project.photos.reduce((n, f) => n + f.bytes, 0),
        ) >
        120 * 1024 * 1024
      ) {
        setUploadError("整组照片不能超过 120 MB。");
        return;
      }
      setUploading({ phase: "upload", fraction: 0 });
      await act(
        "/photos",
        "POST",
        { files: await Promise.all(prepared.map(readFile)) },
        {
          projectId: project.id,
          onProgress: (fraction) =>
            setUploading((state) =>
              state?.phase === "process"
                ? state
                : { phase: "upload", fraction },
            ),
          onUploaded: () => setUploading({ phase: "process" }),
        },
      );
    } catch (e) {
      setUploadError((e as Error).message);
    } finally {
      setUploading(undefined);
    }
  };
  const move = async (index: number, delta: number) => {
    const order = project.photos.map((p) => p.id);
    [order[index], order[index + delta]] = [order[index + delta], order[index]];
    await act("/photos", "PATCH", { order });
  };
  return (
    <>
      <div className="section-heading">
        <div>
          <span className="eyebrow">01 / COLLECT THE MOMENTS</span>
          <h2>
            <InkHeading text="每张照片，都是故事的线索。" accent="线索" />
          </h2>
          <p>按你想讲述的顺序放好照片，再补充一点只有你知道的背景。</p>
        </div>
        <span className="count-label">
          {project.photos.length.toString().padStart(2, "0")} / 20 PHOTOS
        </span>
      </div>
      <div
        className={`dropzone ${dragging ? "dragging" : ""} ${busy || uploading ? "disabled" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (!busy && !uploading)
            void upload(Array.from(e.dataTransfer.files));
        }}
      >
        <svg className="dropzone-border" aria-hidden="true">
          <rect x="1.5" y="1.5" rx="20" ry="20" pathLength={100} />
        </svg>
        <span className="upload-emblem">
          <span className="emblem-print" aria-hidden="true" />
          <span className="emblem-print" aria-hidden="true" />
          <Icon name="upload" size={26} />
        </span>
        <span className="dropzone-hint ls-hand" aria-hidden="true">
          拖进来，就开始了 ↘
        </span>
        <div>
          <strong>把生活照片放在这里</strong>
          <span>拖入照片，或点击选择文件</span>
        </div>
        <label className="button primary ls-shine">
          <Icon name="plus" size={17} />
          选择照片
          <input
            type="file"
            className="file-input-accessible"
            aria-label="选择生活照片"
            accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif"
            multiple
            disabled={busy || Boolean(uploading)}
            onChange={(e) => {
              void upload(Array.from(e.target.files || []));
              e.target.value = "";
            }}
          />
        </label>
        <small>
          1–20 张 · JPG / PNG / WebP / HEIC · 每张 ≤ 12 MB · 总计 ≤ 120 MB ·
          大图会先缩小到 2048 像素再上传
        </small>
      </div>
      {uploading && <UploadProgress state={uploading} />}
      {uploadError && (
        <p className="inline-error" role="alert">
          {uploadError}
        </p>
      )}
      {project.photos.length > 0 && (
        <div className="photo-grid" ref={photoGrid}>
          {project.photos.map((photo, index) => (
            <PhotoCard
              key={photo.id}
              photo={photo}
              project={project}
              index={index}
              busy={busy}
              act={act}
              move={move}
              openImage={openImage}
            />
          ))}
        </div>
      )}
      <section className="panel context-panel">
        <div>
          <span className="section-number">✎</span>
          <h3>给故事一点背景</h3>
          <p className="muted">
            主题和补充信息是可选的。地点、人物关系和日期由你说明，会让故事更准确。
          </p>
        </div>
        <div>
          <Field label="这段故事的主题">
            <input
              value={theme}
              maxLength={200}
              placeholder="例如：周末山间散步，慢下来的一天"
              disabled={busy}
              onChange={(e) => setTheme(e.target.value)}
            />
          </Field>
          <Field label="你想补充的背景">
            <textarea
              rows={3}
              value={background}
              maxLength={5000}
              placeholder="照片拍摄于不同日期也没关系。告诉我们已知的地点、人物和活动。"
              disabled={busy}
              onChange={(e) => setBackground(e.target.value)}
            />
          </Field>
          <Button
            disabled={
              busy ||
              (theme === project.theme && background === project.background)
            }
            onClick={() => void act("", "PATCH", { theme, background })}
          >
            保存背景
          </Button>
        </div>
      </section>
      <div className="stage-footer">
        <p>照片顺序与观察记录修改后，需要重新确认故事和规划分镜。</p>
        <Button
          primary
          disabled={busy || !project.photos.length}
          onClick={onNext}
        >
          下一步：写下故事
          <Icon name="arrow" size={17} />
        </Button>
      </div>
    </>
  );
}
function PhotoCard({
  photo,
  project,
  index,
  busy,
  act,
  move,
  openImage,
}: {
  photo: Photo;
  project: Project;
  index: number;
  busy: boolean;
  act: Action;
  move: (index: number, delta: number) => Promise<void>;
  openImage: (url: string, title: string) => void;
}) {
  const [visible, setVisible] = useState(photo.visible);
  const [uncertain, setUncertain] = useState(photo.uncertain);
  const [supplement, setSupplement] = useState(photo.supplement);
  useEffect(() => {
    setVisible(photo.visible);
    setUncertain(photo.uncertain);
    setSupplement(photo.supplement);
  }, [photo.visible, photo.uncertain, photo.supplement]);
  return (
    <article
      className="photo-card ls-tape"
      data-photo-id={photo.id}
      {...reveal("up", index % 4)}
    >
      <button
        className="photo-image"
        aria-label={`放大照片：${photo.name}`}
        onClick={() =>
          openImage(mediaUrl(project.id, photo.original), photo.name)
        }
      >
        <img src={mediaUrl(project.id, photo.thumbnail)} alt={photo.name} />
        <span className="photo-number ls-hand">
          {String(index + 1).padStart(2, "0")}
        </span>
      </button>
      <div className="photo-caption">
        <strong title={photo.name}>{photo.name}</strong>
        <div className="photo-controls">
          <button
            aria-label={`向前移动照片 ${index + 1}`}
            disabled={busy || index === 0}
            onClick={() => void move(index, -1)}
          >
            ←
          </button>
          <button
            aria-label={`向后移动照片 ${index + 1}`}
            disabled={busy || index === project.photos.length - 1}
            onClick={() => void move(index, 1)}
          >
            →
          </button>
          <button
            aria-label={`移除照片 ${index + 1}`}
            disabled={busy}
            onClick={() => {
              if (
                window.confirm("移除照片会使已有故事与下游作品待更新，继续？")
              )
                void act(`/photos/${photo.id}`, "DELETE");
            }}
          >
            ×
          </button>
        </div>
      </div>
      <details className="observation">
        <summary>
          照片观察与补充 {photo.visible && <span className="tiny-dot" />}
        </summary>

        <Field label="可见内容">
          <textarea
            rows={3}
            value={visible}
            placeholder="生成故事后会显示照片观察，也可以手动纠正。"
            disabled={busy}
            onChange={(e) => setVisible(e.target.value)}
          />
        </Field>
        <Field label="不确定的信息">
          <textarea
            rows={2}
            value={uncertain}
            placeholder="例如：人物身份或地点不确定"
            disabled={busy}
            onChange={(e) => setUncertain(e.target.value)}
          />
        </Field>
        <Field label="我的补充">
          <textarea
            rows={2}
            value={supplement}
            placeholder="纠正人物、地点或活动"
            disabled={busy}
            onChange={(e) => setSupplement(e.target.value)}
          />
        </Field>
        <Button
          disabled={
            busy ||
            (visible === photo.visible &&
              uncertain === photo.uncertain &&
              supplement === photo.supplement)
          }
          onClick={() =>
            void act("/photos", "PATCH", {
              observations: [{ id: photo.id, visible, uncertain, supplement }],
            })
          }
        >
          保存观察
        </Button>
      </details>
    </article>
  );
}
