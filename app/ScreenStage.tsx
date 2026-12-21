import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { ExportKind, Project } from "../studio/types";
import { projectTimeline } from "../studio/timeline";
import { mediaUrl, request } from "./api";
import { FallingLeaves, SplitText } from "./motion";
import { currentVideo } from "./project-state";
import type { Action } from "./types";
import { Button, Empty, Icon } from "./ui";
import "./screen.css";

export type ScreenStageProps = {
  project: Project;
  act: Action;
  busy: boolean;
  onBack: () => void;
  openImage?: (url: string, title: string) => void;
  onFocusChange?: (focused: boolean) => void;
};

const seconds = (value: number) => `${value.toFixed(1)} 秒`;

/** One entry of GET /api/music (original tracks, see studio/music.ts). */
export type MusicItem = {
  id: string;
  name: string;
  mood: string;
  duration: number;
  url: string;
};
const isMusicItem = (value: unknown): value is MusicItem =>
  Boolean(
    value &&
    typeof value === "object" &&
    typeof (value as MusicItem).id === "string" &&
    typeof (value as MusicItem).name === "string" &&
    typeof (value as MusicItem).url === "string",
  );

/** Background-music catalog. Fails soft: an unavailable catalog only means no
 * tracks to offer (never an error banner); fetched once per mount. */
export function useMusicCatalog(enabled = true) {
  const [state, setState] = useState<{
    tracks: MusicItem[];
    status: "idle" | "loading" | "ready" | "error";
  }>({ tracks: [], status: enabled ? "loading" : "idle" });
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    setState((old) =>
      old.status === "ready" ? old : { ...old, status: "loading" },
    );
    request<unknown>("/music")
      .then((list) => {
        if (live)
          setState({
            tracks: Array.isArray(list) ? list.filter(isMusicItem) : [],
            status: "ready",
          });
      })
      .catch(() => {
        if (live) setState({ tracks: [], status: "error" });
      });
    return () => {
      live = false;
    };
  }, [enabled]);
  return state;
}

function reducedMotion() {
  return (
    typeof window !== "undefined" &&
    Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)
  );
}

const EXPORTS: {
  kind: ExportKind;
  title: string;
  note: string;
  action: string;
  pending: string;
  download: string;
}[] = [
  {
    kind: "gif",
    title: "GIF 动图",
    note: "循环播放的小动图，适合发进聊天或相册。",
    action: "导出 GIF",
    pending: "正在导出 GIF…",
    download: "下载 GIF",
  },
  {
    kind: "cover",
    title: "封面图",
    note: "第一页完整画面的 PNG，适合作为封面或分享图。",
    action: "导出封面",
    pending: "正在导出封面…",
    download: "下载封面",
  },
];

/** The MP4 and the partial illustration preview use the same frame timeline. */
export function ScreenStage({
  project,
  act,
  busy,
  onBack,
  openImage,
  onFocusChange,
}: ScreenStageProps) {
  const scenes = project.storyboard?.scenes || [];
  const readyScenes = scenes.filter(
    (scene) => scene.master && scene.status === "ready",
  );
  const complete =
    scenes.length > 0 &&
    readyScenes.length === scenes.length &&
    Boolean(project.firstConfirmed);
  const timeline = projectTimeline(project);
  const hasVideo = currentVideo(project);
  const video = hasVideo ? project.video : undefined;
  // Missing fields are defaults: old videos are 3:4 and silent.
  const aspect = video
    ? (video.aspect ?? "3:4")
    : (project.settings.aspect ?? "3:4");
  const vertical = Boolean(video) && aspect === "9:16";
  const trackId = project.settings.music?.track ?? null;
  const volume = project.settings.music?.volume ?? 0.6;
  // The film's sound comes from the video itself: 静音 unless it carries
  // audio. Before any video exists, only the settings row describes what
  // the next render will use.
  const withMusic = Boolean(video?.audio);
  const planned = !video && Boolean(trackId);
  const catalog = useMusicCatalog((withMusic || planned) && Boolean(trackId));
  const trackName = catalog.tracks.find((track) => track.id === trackId)?.name;
  const soundShort = withMusic ? trackName || "背景配乐" : "静音";
  const trackLabel = trackName ? `配乐 · ${trackName}` : "背景配乐";
  const soundLong = withMusic
    ? `${trackLabel} · 音量 ${Math.round(volume * 100)}%`
    : planned
      ? `下次渲染：${trackLabel} · 音量 ${Math.round(volume * 100)}%`
      : "静音";
  const [exporting, setExporting] = useState<ExportKind | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    // StrictMode mounts twice: re-arm on every mount.
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const jobRunning = project.job?.status === "running";
  const exportBlocked = !hasVideo
    ? complete
      ? "生成当前版本的影片后，才能导出 GIF 和封面。"
      : "插画全部完成并生成影片后，才能导出 GIF 和封面。"
    : jobRunning
      ? "制作进行中，完成后再导出。"
      : "";
  const exportReady = (kind: ExportKind) => {
    const item = project.exports?.[kind];
    return video && item && item.videoPath === video.path ? item : undefined;
  };
  const [exportErrors, setExportErrors] = useState<
    Partial<Record<ExportKind, boolean>>
  >({});
  const exportLinks = useRef<Partial<Record<ExportKind, HTMLAnchorElement>>>(
    {},
  );
  const focusAfterExport = useRef<ExportKind | null>(null);
  const [animateGif, setAnimateGif] = useState(false);
  const videoPath = video?.path;
  const projectId = useRef(project.id);
  projectId.current = project.id;
  useEffect(() => setExportErrors({}), [videoPath, project.id]);
  const runExport = async (kind: ExportKind) => {
    if (exporting) return;
    setExporting(kind);
    setExportErrors((current) => ({ ...current, [kind]: false }));
    const owner = projectId.current;
    let result: Project | undefined;
    try {
      result = await act("/export", "POST", { kind });
    } finally {
      if (mounted.current) {
        // the user may have switched projects meanwhile: say nothing then
        if (projectId.current === owner) {
          if (result) focusAfterExport.current = kind;
          else setExportErrors((current) => ({ ...current, [kind]: true }));
        }
        setExporting(null);
      }
    }
  };
  useEffect(() => {
    // The run button is replaced by the download link: carry keyboard focus
    // over instead of dropping it to <body>.
    const kind = focusAfterExport.current;
    if (!kind || exporting) return;
    focusAfterExport.current = null;
    const link = exportLinks.current[kind];
    const active = document.activeElement;
    if (link && (!active || active === document.body)) link.focus();
  });
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [focused, setFocused] = useState(false);
  const [feedback, setFeedback] = useState("");
  const videoRef = useRef<HTMLVideoElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const pendingSeek = useRef<number | undefined>(undefined);
  const pagesRef = useRef<HTMLDivElement>(null);
  const shownDuration = hasVideo ? project.video!.duration : timeline.duration;
  const currentIndex = Math.max(
    0,
    timeline.scenes.reduce(
      (last, scene, index) => (scene.from <= frame ? index : last),
      -1,
    ),
  );
  const selectedScene = scenes[currentIndex];
  const lastFrame = Math.max(1, timeline.frames - 1);
  const progress = Math.min(1, Math.max(0, frame / lastFrame));
  const segments = timeline.scenes.map((scene, index) => {
    const end = timeline.scenes[index + 1]?.from ?? timeline.frames;
    const span = Math.max(1, end - scene.from);
    return {
      id: scene.id,
      grow: span,
      fill: Math.min(1, Math.max(0, (frame - scene.from) / span)),
    };
  });

  // Keep the active film frame in view on narrow screens (strip scroll only,
  // never the page).
  useEffect(() => {
    const scroller = pagesRef.current;
    const active = scroller?.querySelectorAll("button")[currentIndex];
    if (!scroller || !active || typeof scroller.scrollTo !== "function") return;
    const box = scroller.getBoundingClientRect();
    const item = active.getBoundingClientRect();
    if (item.left < box.left || item.right > box.right)
      scroller.scrollTo({
        left:
          scroller.scrollLeft +
          item.left -
          box.left -
          (box.width - item.width) / 2,
        behavior: "smooth",
      });
  }, [currentIndex]);

  useEffect(() => {
    onFocusChange?.(focused);
  }, [focused, onFocusChange]);
  useEffect(
    () => () => {
      onFocusChange?.(false);
    },
    [onFocusChange],
  );
  useEffect(() => {
    if (!focused) return;
    const scroll = requestAnimationFrame(() => {
      stageRef.current
        ?.closest(".cinema-stage")
        ?.scrollIntoView({ block: "start", behavior: "instant" });
    });
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setFocused(false);
    };
    window.addEventListener("keydown", escape);
    return () => {
      cancelAnimationFrame(scroll);
      window.removeEventListener("keydown", escape);
    };
  }, [focused]);
  useEffect(() => {
    setPlaying(false);
    setFrame(0);
    setFeedback("");
    pendingSeek.current = undefined;
  }, [project.id, project.video?.path, project.timelineVersion]);
  useEffect(() => {
    if (hasVideo || !playing || !timeline.frames) return;
    const start = performance.now();
    const startFrame = frame >= timeline.frames - 1 ? 0 : frame;
    let handle = 0;
    const tick = (now: number) => {
      const next = Math.min(
        timeline.frames - 1,
        startFrame + Math.floor(((now - start) * timeline.fps) / 1000),
      );
      setFrame(next);
      if (next >= timeline.frames - 1) setPlaying(false);
      else handle = requestAnimationFrame(tick);
    };
    handle = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(handle);
  }, [playing, hasVideo, timeline.frames, timeline.fps]);

  const togglePlayback = async () => {
    setFeedback("");
    if (!hasVideo) {
      setPlaying((value) => !value);
      return;
    }
    const video = videoRef.current;
    if (!video) return;
    if (!video.paused) {
      video.pause();
      return;
    }
    try {
      if (video.ended) video.currentTime = 0;
      await video.play();
    } catch {
      setFeedback(
        "浏览器未能开始播放，请点击画面中的播放按钮，或下载影片查看。",
      );
    }
  };
  const fullScreen = async () => {
    setFeedback("");
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (stageRef.current?.requestFullscreen)
        await stageRef.current.requestFullscreen();
      else {
        const nativeVideo = videoRef.current as
          | (HTMLVideoElement & { webkitEnterFullscreen?: () => void })
          | null;
        if (hasVideo && nativeVideo?.webkitEnterFullscreen)
          nativeVideo.webkitEnterFullscreen();
        else
          setFeedback("当前浏览器不支持页面全屏，请使用播放器的原生全屏按钮。");
      }
    } catch {
      setFeedback(
        "全屏未能打开。可以使用“专注放映”扩大画面，或使用播放器的原生全屏按钮。",
      );
    }
  };
  const seek = (next: number) => {
    const safeFrame = Math.max(
      0,
      Math.min(next, Math.max(0, timeline.frames - 1)),
    );
    setFrame(safeFrame);
    if (hasVideo && videoRef.current) {
      const time = safeFrame / timeline.fps;
      if (videoRef.current.readyState >= 1) videoRef.current.currentTime = time;
      else pendingSeek.current = time;
    } else setPlaying(false);
  };

  return (
    <section
      className={`cinema-stage ${focused ? "is-focused" : ""}`}
      aria-label="影片放映"
    >
      <span className="cinema-dim" aria-hidden="true" />
      <div
        className="cinema-theatre"
        data-playing={playing ? "" : undefined}
        data-video={hasVideo ? "" : undefined}
        data-aspect={vertical ? "9:16" : undefined}
      >
        <span className="cinema-bulbs" aria-hidden="true" />
        <span className="cinema-beam" aria-hidden="true" />
        <FallingLeaves count={10} />
        <div className="cinema-heading">
          <div>
            <span className={`cinema-status ${hasVideo ? "ready" : ""}`}>
              <i />
              {hasVideo ? "影片已就绪" : "整页插画预览"}
            </span>
            <h2>
              <SplitText text={project.story?.title || project.name} />
            </h2>
            <p>
              {hasVideo
                ? "播放这一段，属于你的生活。"
                : "先查看已完成的页面，全部插画就绪后再渲染正式动画。"}
            </p>
          </div>
          <Button
            quiet
            className="cinema-focus-toggle"
            onClick={() => setFocused((value) => !value)}
            aria-pressed={focused}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              {focused ? (
                <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />
              ) : (
                <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
              )}
            </svg>
            {focused ? "退出专注放映 · Esc" : "专注放映"}
          </Button>
        </div>

        <div
          className="cinema-screen-wrap"
          data-note={
            scenes.length
              ? `${playing ? "放映中 · " : ""}第 ${currentIndex + 1} / ${scenes.length} 页`
              : undefined
          }
        >
          <div className="cinema-ambient" aria-hidden="true">
            {scenes.map((scene, index) =>
              scene.master ? (
                <img
                  key={scene.id}
                  src={mediaUrl(project.id, scene.master.path)}
                  alt=""
                  className={index === currentIndex ? "is-active" : undefined}
                />
              ) : null,
            )}
          </div>
          <i className="cinema-corner tl" aria-hidden="true" />
          <i className="cinema-corner tr" aria-hidden="true" />
          <i className="cinema-corner bl" aria-hidden="true" />
          <i className="cinema-corner br" aria-hidden="true" />
          <div
            ref={stageRef}
            className="cinema-screen"
            tabIndex={-1}
            data-aspect={vertical ? "9:16" : undefined}
          >
            {hasVideo ? (
              <video
                key={project.video!.path}
                ref={videoRef}
                controls
                playsInline
                preload="metadata"
                src={mediaUrl(project.id, project.video!.path)}
                poster={
                  scenes[0]?.master
                    ? mediaUrl(project.id, scenes[0].master.path)
                    : undefined
                }
                aria-label={`${project.story?.title || project.name} · ${video?.audio ? "配乐影片" : "静音影片"}`}
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                onEnded={() => setPlaying(false)}
                onTimeUpdate={(event) =>
                  setFrame(
                    Math.min(
                      Math.max(0, timeline.frames - 1),
                      Math.floor(
                        event.currentTarget.currentTime * timeline.fps,
                      ),
                    ),
                  )
                }
                onLoadedMetadata={(event) => {
                  if (pendingSeek.current !== undefined) {
                    event.currentTarget.currentTime = pendingSeek.current;
                    pendingSeek.current = undefined;
                  }
                }}
                onError={() => {
                  setPlaying(false);
                  setFeedback(
                    "当前影片无法载入。请尝试下载后查看，或在制作选项中重新生成。",
                  );
                }}
              />
            ) : scenes.length ? (
              <div className="cinema-page-preview">
                {selectedScene?.master ? (
                  <button
                    className="cinema-page-button"
                    onClick={() =>
                      openImage
                        ? openImage(
                            mediaUrl(project.id, selectedScene.master!.path),
                            selectedScene.text,
                          )
                        : setFocused(true)
                    }
                    aria-label={
                      openImage ? "放大当前页插画" : "专注查看当前页插画"
                    }
                  >
                    <img
                      src={mediaUrl(project.id, selectedScene.master.path)}
                      alt={`第 ${currentIndex + 1} 页：${selectedScene.text}`}
                    />
                  </button>
                ) : (
                  <div className="cinema-waiting">
                    <Icon name="photo" size={44} />
                    <h3>第 {currentIndex + 1} 页等待插画</h3>
                    <p>可以拖动时间轴或选择下方已有页面。</p>
                  </div>
                )}
                <span className="cinema-preview-label">
                  整页预览 · 尚非正式影片
                </span>
              </div>
            ) : (
              <Empty icon="play">
                完成分镜和第一页插画后，便可在这里预览。
              </Empty>
            )}
          </div>
        </div>
        {scenes.length > 0 && (
          <div
            className="cinema-progress"
            aria-hidden="true"
            style={{ "--progress": progress } as CSSProperties}
          >
            {segments.map((segment, index) => (
              <span
                key={segment.id}
                className={index === currentIndex ? "is-active" : undefined}
                style={
                  {
                    flexGrow: segment.grow,
                    "--fill": segment.fill,
                  } as CSSProperties
                }
              >
                <i />
              </span>
            ))}
          </div>
        )}

        <div className="cinema-playbar">
          <div className="cinema-main-actions">
            {!hasVideo && complete ? (
              <>
                <Button
                  primary
                  className="ls-shine"
                  disabled={busy}
                  onClick={() => {
                    setPlaying(false);
                    void act("/render");
                  }}
                >
                  <Icon name="play" size={20} />
                  {busy && project.job?.kind === "render"
                    ? "正在生成…"
                    : "生成影片"}
                </Button>
                <Button
                  className="ls-shine"
                  onClick={() => void togglePlayback()}
                >
                  {playing ? "暂停整页预览" : "播放整页预览"}
                </Button>
              </>
            ) : (
              <Button
                primary
                className={`ls-shine cinema-play ${playing ? "is-playing" : ""}`}
                disabled={!hasVideo && !readyScenes.length}
                onClick={() => {
                  if (hasVideo && !playing) setFocused(true);
                  void togglePlayback();
                }}
                aria-label={
                  playing
                    ? "暂停放映"
                    : hasVideo
                      ? "播放影片"
                      : "播放整页插画预览"
                }
              >
                {playing ? (
                  <span aria-hidden="true">Ⅱ</span>
                ) : (
                  <Icon name="play" size={20} />
                )}
                {playing ? "暂停" : hasVideo ? "播放影片" : "播放整页预览"}
              </Button>
            )}
            <Button
              className="ls-shine"
              disabled={!hasVideo && !readyScenes.length}
              onClick={() => void fullScreen()}
            >
              <span aria-hidden="true">⛶</span>全屏
            </Button>
            {hasVideo && (
              <a
                className="button ls-shine"
                href={`/api/projects/${project.id}/download`}
                download
              >
                <Icon name="download" size={19} />
                下载 MP4
              </a>
            )}
          </div>
          <p className="cinema-metrics">
            {seconds(shownDuration)}
            <span>·</span>
            {project.settings.transition === "page-flip" ? "翻书" : "逐层绘制"}
            {vertical && (
              <>
                <span>·</span>9:16
              </>
            )}
            <span>·</span>
            {withMusic ? (
              <em className="cinema-metrics-track">
                <i aria-hidden="true">♪</i>
                {soundShort}
              </em>
            ) : (
              "静音"
            )}
          </p>
        </div>
        {feedback && (
          <p className="cinema-feedback" role="status">
            {feedback}
          </p>
        )}
        {!hasVideo && scenes.length > 0 && (
          <div className="cinema-preview-timeline">
            <label htmlFor={`preview-timeline-${project.id}`}>
              预览进度{" "}
              <span>
                {(frame / timeline.fps).toFixed(1)} /{" "}
                {timeline.duration.toFixed(1)} 秒
              </span>
            </label>
            <input
              id={`preview-timeline-${project.id}`}
              type="range"
              min={0}
              max={Math.max(0, timeline.frames - 1)}
              value={frame}
              step={1}
              style={{ "--pct": `${progress * 100}%` } as CSSProperties}
              onChange={(event) => seek(Number(event.target.value))}
            />
            <p>
              逐层绘制与翻书动画会在影片生成后呈现。缺页可预览，不能导出正式成片。
            </p>
          </div>
        )}

        {scenes.length > 0 && (
          <div
            ref={pagesRef}
            className="cinema-pages"
            aria-label="选择页面并定位视频片段"
          >
            <div
              className="cinema-pages-track"
              style={
                {
                  "--active": currentIndex,
                  "--count": scenes.length,
                } as CSSProperties
              }
            >
              <span className="cinema-pages-indicator" aria-hidden="true" />
              {scenes.map((scene, index) => (
                <button
                  key={scene.id}
                  className={index === currentIndex ? "selected" : ""}
                  onClick={() => seek(timeline.scenes[index].from)}
                  aria-label={`定位第 ${index + 1} 页，${seconds(timeline.scenes[index].from / timeline.fps)}开始`}
                  aria-current={index === currentIndex ? "true" : undefined}
                >
                  {scene.master ? (
                    <img
                      src={mediaUrl(project.id, scene.master.path)}
                      alt={`第 ${index + 1} 页插画`}
                    />
                  ) : (
                    <span className="cinema-page-missing">
                      <Icon name="photo" size={24} />
                    </span>
                  )}
                  <span>
                    <strong>第 {index + 1} 页</strong>
                    <small>
                      {scene.master ? `${seconds(scene.duration)}` : "等待插画"}
                    </small>
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      <section
        className="cinema-exports"
        aria-labelledby={`cinema-exports-${project.id}`}
        data-blocked={exportBlocked ? "" : undefined}
      >
        <span className="cinema-exports-tape" aria-hidden="true" />
        <div className="cinema-exports-intro">
          <span className="eyebrow" aria-hidden="true">
            Take it home · 导出
          </span>
          <h3 id={`cinema-exports-${project.id}`}>带走这部影片</h3>
          <p>
            除了 MP4，还可以从当前影片导出动图和封面，方便分享到聊天与相册。
          </p>
          {exportBlocked && (
            <p
              className="cinema-exports-reason"
              id={`cinema-exports-reason-${project.id}`}
            >
              {exportBlocked}
            </p>
          )}
        </div>
        <div className="cinema-exports-items">
          {EXPORTS.map((item, index) => {
            const ready = exportReady(item.kind);
            const pending = exporting === item.kind;
            const failed = Boolean(exportErrors[item.kind]) && !ready;
            const url = `/api/projects/${project.id}/download?kind=${item.kind}`;
            const errorId = `cinema-export-error-${item.kind}-${project.id}`;
            const describedBy =
              [
                exportBlocked ? `cinema-exports-reason-${project.id}` : "",
                failed ? errorId : "",
              ]
                .filter(Boolean)
                .join(" ") || undefined;
            // The GIF card shows a still (page one) and only plays the full
            // GIF while hovered or focused, never under reduced motion.
            const gifStill =
              item.kind === "gif" && scenes[0]?.master
                ? mediaUrl(project.id, scenes[0].master.path)
                : undefined;
            const printSrc = ready
              ? item.kind === "gif" && gifStill && !animateGif
                ? gifStill
                : `${url}&v=${encodeURIComponent(ready.createdAt)}`
              : undefined;
            const hoverGif =
              item.kind === "gif" && ready
                ? {
                    onPointerEnter: () => setAnimateGif(!reducedMotion()),
                    onPointerLeave: () => setAnimateGif(false),
                    onFocus: () => setAnimateGif(!reducedMotion()),
                    onBlur: () => setAnimateGif(false),
                  }
                : {};
            return (
              <article
                key={item.kind}
                className={`cinema-export cinema-export-${item.kind} ${pending ? "is-pending" : ""} ${ready ? "is-ready" : ""} ${failed ? "is-failed" : ""}`}
                style={{ "--i": index } as CSSProperties}
                aria-busy={pending || undefined}
                {...hoverGif}
              >
                <div className="cinema-export-print" aria-hidden="true">
                  {printSrc ? (
                    <img key={ready!.createdAt} src={printSrc} alt="" />
                  ) : (
                    <span
                      className={`cinema-export-placeholder ${pending ? "ls-sketching" : ""}`}
                    >
                      {item.kind === "gif" ? "GIF" : "PNG"}
                    </span>
                  )}
                  {ready && item.kind === "gif" && (
                    <span className="cinema-export-tag">
                      {animateGif ? "播放中" : "GIF"}
                    </span>
                  )}
                </div>
                <div className="cinema-export-body">
                  <h4>{item.title}</h4>
                  <p>{item.note}</p>
                  {ready ? (
                    <a
                      ref={(node) => {
                        if (node) exportLinks.current[item.kind] = node;
                        else delete exportLinks.current[item.kind];
                      }}
                      className="button primary ls-shine cinema-export-download"
                      href={url}
                      download
                    >
                      <Icon name="download" size={18} />
                      {item.download}
                    </a>
                  ) : (
                    <Button
                      className="ls-shine cinema-export-run"
                      // The running button stays focusable (aria-disabled)
                      // so keyboard focus survives the wait.
                      disabled={
                        Boolean(exportBlocked) ||
                        (!pending && (busy || Boolean(exporting)))
                      }
                      aria-disabled={pending || undefined}
                      aria-describedby={describedBy}
                      onClick={() => {
                        if (!pending) void runExport(item.kind);
                      }}
                    >
                      {pending ? item.pending : item.action}
                    </Button>
                  )}
                  {failed && !pending && (
                    <p
                      className="cinema-export-error"
                      id={errorId}
                      role="alert"
                    >
                      导出没有完成，请重试。原因见页面顶部的提示。
                    </p>
                  )}
                  {ready && (
                    <small className="cinema-export-stamp">
                      已导出 · 当前影片
                    </small>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <details className="cinema-production panel">
        <summary>
          影片设置
          <span>
            {hasVideo
              ? "影片已准备好"
              : `${readyScenes.length} / ${scenes.length} 页插画就绪`}
          </span>
        </summary>
        <div className="cinema-production-body">
          <div>
            <h3>
              {hasVideo
                ? "需要再调整一下？"
                : complete
                  ? "可以渲染正式影片了"
                  : "先完成插画与首图确认"}
            </h3>
            <p>
              {hasVideo
                ? "已完成的影片可以直接播放、全屏和下载。需要修正文字、画面或效果时，再返回编辑与重新生成。"
                : complete
                  ? `我们会将这些画面连成一部可以下载的${trackId ? "配乐" : "静音"}影片。`
                  : "已有页面可继续预览；所有插画完成并确认首图后，才能生成正式成片。"}
            </p>
            <div className="cinema-secondary-actions">
              <Button
                disabled={busy || !complete}
                onClick={() => {
                  setPlaying(false);
                  videoRef.current?.pause();
                  void act("/render");
                }}
              >
                {busy && project.job?.kind === "render"
                  ? "正在生成…"
                  : hasVideo
                    ? "重新生成影片"
                    : "生成影片"}
              </Button>
              <Button quiet onClick={onBack}>
                返回插画修正 →
              </Button>
            </div>
          </div>
          <dl>
            <div>
              <dt>输出画面</dt>
              <dd>
                {aspect === "9:16" ? "1080 × 1920 · 9:16" : "1080 × 1440 · 3:4"}
              </dd>
            </div>
            <div>
              <dt>文件格式</dt>
              <dd>MP4</dd>
            </div>
            <div>
              <dt>实际时长</dt>
              <dd>{seconds(shownDuration)}</dd>
            </div>
            <div>
              <dt>声音</dt>
              <dd>{soundLong}</dd>
            </div>
            <div>
              <dt>插画进度</dt>
              <dd>
                {readyScenes.length} / {scenes.length} 页
              </dd>
            </div>
          </dl>
        </div>
      </details>
    </section>
  );
}
