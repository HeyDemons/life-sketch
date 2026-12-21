import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import type { Project, Photo, Scene } from "../studio/types";
import type { ShowcaseCase, ShowcaseResponse } from "../studio/showcase-types";
import { projectTimeline } from "../studio/timeline";
import { request, mediaUrl } from "./api";
import { projectVariant } from "./project-state";
import type { Style } from "./types";
import { Button, Icon } from "./ui";
import {
  CompareSlider,
  FallingLeaves,
  Scribble,
  SplitText,
  reveal,
  useTilt,
} from "./motion";
import "./showcase.css";

const caseAsset = (item: ShowcaseCase, path: string) =>
  item.assetBase + path.split("/").map(encodeURIComponent).join("/");
const currentVideo = (p: Project) =>
  p.video &&
  p.video.visualVersion === p.visualVersion &&
  p.video.timelineVersion === p.timelineVersion;
const status = (p: Project) =>
  p.job?.status === "running"
    ? "制作中"
    : currentVideo(p)
      ? "影片已就绪"
      : p.storyboard?.scenes.some((s) => s.master)
        ? "继续制作"
        : p.storyboard
          ? "等待插画"
          : p.story?.confirmed
            ? "已确认故事"
            : p.story
              ? "等待故事确认"
              : "从照片开始";
function useShowcase() {
  const [data, setData] = useState<ShowcaseResponse>();
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/showcase", { signal: controller.signal })
      .then(async (r) => {
        if (!r.ok) throw Error("完整案例暂时不可读取");
        return r.json();
      })
      .then(setData)
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, []);
  return { data, error };
}

/** Ink-in heading text with an optional hand-drawn scribble under one word. */
function InkLine({
  before,
  accent,
  after = "",
  delay = 0,
  variant = "underline",
}: {
  before: string;
  accent?: string;
  after?: string;
  delay?: number;
  variant?: "underline" | "double" | "wave";
}) {
  const step = 38,
    accentAt = delay + Array.from(before).length * step,
    afterAt = accentAt + Array.from(accent || "").length * step;
  // One clean text node for assistive tech / getByText; the inked letters
  // (split across inline-block scribbles) are presentation only.
  return (
    <>
      <span className="ls-sr">{before + (accent || "") + after}</span>
      <span aria-hidden="true">
        {before && <SplitText text={before} delay={delay} />}
        {accent && (
          <Scribble variant={variant} delay={afterAt + 260}>
            <SplitText text={accent} delay={accentAt} />
          </Scribble>
        )}
        {after && <SplitText text={after} delay={afterAt} />}
      </span>
    </>
  );
}

const heroScene = (item: ShowcaseCase) => {
  const photo = item.project.photos.at(-1);
  return (
    item.project.storyboard?.scenes.find(
      (s) => photo && s.photoIds.includes(photo.id),
    ) || item.project.storyboard?.scenes[0]
  );
};

/**
 * The hero centrepiece: a printed page where the real photo wipes into its
 * illustration. Switching the style turns the old drawing away like a page.
 */
function HeroStage({
  item,
  cases,
  photo,
  scene,
  onWatch,
  onChoose,
}: {
  item: ShowcaseCase;
  cases: ShowcaseCase[];
  photo: Photo;
  scene: Scene;
  onWatch: () => void;
  onChoose: (id: string) => void;
}) {
  const tilt = useTilt<HTMLElement>(4);
  const drawing = caseAsset(item, scene.master!.path);
  const shown = useRef({ id: item.id, src: drawing });
  const [turn, setTurn] = useState<{ src: string; n: number }>();
  // Layout effect: the old page must cover the new drawing before first paint.
  useLayoutEffect(() => {
    if (shown.current.id !== item.id)
      setTurn({ src: shown.current.src, n: Date.now() });
    shown.current = { id: item.id, src: drawing };
  }, [item.id, drawing]);
  // Warm the other drawings so a style switch never reveals a blank page.
  useEffect(() => {
    if (typeof Image === "undefined") return;
    for (const other of cases) {
      const master = heroScene(other)?.master;
      if (master) new Image().src = caseAsset(other, master.path);
    }
  }, [cases]);
  const backPhoto = item.project.photos[0];
  const activeIndex = Math.max(
    0,
    cases.findIndex((c) => c.id === item.id),
  );
  return (
    <>
      <div className="proof-edition" {...reveal("fade", 1)}>
        <span>THE EVERYDAY COLLECTION</span>
        <i className="ls-hand" aria-hidden="true">
          第 {activeIndex + 1} 册 · 第{" "}
          {(item.project.storyboard?.scenes.indexOf(scene) ?? 0) + 1} 页
        </i>
      </div>
      <div className="hero-book-spread">
        {backPhoto && backPhoto.id !== photo.id && (
          <span className="hero-back-print" aria-hidden="true">
            <img src={caseAsset(item, backPhoto.thumbnail)} alt="" />
          </span>
        )}
        <span className="hero-back-sheet" aria-hidden="true" />
        <div className="hero-frame-wrap" {...reveal("tilt", 2)}>
          <figure className="hero-original hero-frame ls-tilt" ref={tilt}>
            <span className="hero-tape ls-tape" aria-hidden="true" />
            <div className="hero-compare-box">
              <CompareSlider
                className="hero-compare"
                before={caseAsset(item, photo.original)}
                after={drawing}
                beforeAlt="生活原照片"
                afterAlt={`${item.styleLabel}手绘故事页`}
                initial={34}
              />
              {turn && (
                <span
                  className="hero-page-turn"
                  key={turn.n}
                  aria-hidden="true"
                  onAnimationEnd={(e) => {
                    if (e.target === e.currentTarget) setTurn(undefined);
                  }}
                >
                  <img src={turn.src} alt="" />
                </span>
              )}
            </div>
            <figcaption>
              <span>01</span> 故事开始的地方 <Icon name="photo" size={14} />
              <span className="hero-handnote ls-hand">从这一刻，到这一页。</span>
            </figcaption>
            <span className="ls-sheen" aria-hidden="true" />
          </figure>
          <button
            className="hero-illustration ls-shine"
            onClick={onWatch}
            aria-label={`观看${item.styleLabel}完整影片`}
          >
            <span className="hero-film-label">
              <Icon name="play" size={13} />
              {item.project.video!.duration} 秒 · {item.transitionLabel}
            </span>
          </button>
          <span className="hero-drag-note ls-hand" aria-hidden="true">
            拖动看看
            <svg viewBox="0 0 90 46" fill="none">
              <path
                d="M4 6 C 24 2, 50 6, 64 20 S 78 36, 84 40 M84 40 l -2 -12 M84 40 l -11 -3"
                pathLength={1}
              />
            </svg>
          </span>
        </div>
      </div>
      <div className="proof-footer" {...reveal("up", 4)}>
        <div>
          <small>
            {cases.length > 1
              ? `同一份回忆，${["两", "三", "四", "五"][cases.length - 2] ?? cases.length}种笔触`
              : `这份回忆的笔触 · ${item.transitionLabel}`}
          </small>
          <div
            className="showcase-style-tabs hero-style-tabs"
            aria-label="比较已完成画风"
            style={
              {
                "--tab-count": cases.length,
                "--tab-index": activeIndex,
              } as CSSProperties
            }
          >
            <span className="tabs-thumb" aria-hidden="true" />
            {cases.map((other) => (
              <button
                key={other.id}
                aria-pressed={item.id === other.id}
                onClick={() => onChoose(other.id)}
              >
                {other.styleLabel}
              </button>
            ))}
          </div>
        </div>
        <span className="proof-wipe-hint ls-hand" aria-hidden="true">
          照片 → 手绘，一页一页画出来
        </span>
      </div>
    </>
  );
}

export function HomeShowcase({
  projects,
  styles,
  onCreate,
  onPick,
  onDemoClone,
}: {
  projects: Project[];
  styles: Style[];
  onCreate: () => void;
  onPick: (p: Project) => void;
  onDemoClone: (p: Project) => void;
}) {
  const { data, error } = useShowcase();
  const [caseId, setCaseId] = useState("colored-pencil");
  const [watching, setWatching] = useState<ShowcaseCase>();
  const [cloning, setCloning] = useState(false);
  const [cloneError, setCloneError] = useState("");
  const [filter, setFilter] = useState<"all" | "draft" | "finished">("all");
  const [search, setSearch] = useState("");
  const cases = data?.cases || [];
  const active = cases.find((item) => item.id === caseId) || cases[0];
  // Style tabs compare renderings of one story; other stories stay in the grid.
  const sameStory = (item?: ShowcaseCase) =>
    cases.filter((other) => (other.storyId ?? "") === (item?.storyId ?? ""));
  const photo = active?.project.photos.at(-1);
  const scene =
    active?.project.storyboard?.scenes.find(
      (s) => photo && s.photoIds.includes(photo.id),
    ) || active?.project.storyboard?.scenes[0];
  const visible = projects.filter(
    (p) =>
      (filter === "all" ||
        (filter === "finished" ? currentVideo(p) : !currentVideo(p))) &&
      `${p.name} ${p.story?.title || ""}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  const clone = async (item: ShowcaseCase) => {
    setCloning(true);
    setCloneError("");
    try {
      const p = await request<Project>(
        `/showcase/${item.id}/clone`,
        "POST",
        {},
      );
      setWatching(undefined);
      onDemoClone(p);
    } catch (e) {
      setCloneError((e as Error).message);
    } finally {
      setCloning(false);
    }
  };
  return (
    <div className="showcase-home">
      <section className="showcase-hero" aria-labelledby="showcase-title">
        <FallingLeaves count={9} />
        <span className="hero-wash" aria-hidden="true" />
        <div className="showcase-intro">
          <span className="showcase-kicker" {...reveal("fade", 0)}>
            <i /> A LITTLE LIFE, A LITTLE ART
          </span>
          <h1 id="showcase-title">
            <span className="ls-sr">把生活的片刻，画成会动的故事。</span>
            <span aria-hidden="true">
              <SplitText text="把生活的片刻，" delay={120} />
              <br />
              <SplitText text="画成会动的" delay={420} />
              <span className="hero-accent">
                <Scribble delay={1250}>
                  <SplitText text="故事" delay={610} />
                </Scribble>
                <SplitText text="。" delay={686} />
              </span>
            </span>
          </h1>
          <p {...reveal("up", 6)}>
            一场散步，一把雨伞，一些舍不得忘记的日常。
            <br className="desktop-break" />
            从你的照片出发，让回忆在纸上慢慢展开。
          </p>
          <div className="showcase-hero-actions" {...reveal("up", 8)}>
            <Button primary className="ls-shine" onClick={onCreate}>
              <Icon name="plus" size={18} />
              开始我的故事
            </Button>
            <Button
              quiet
              onClick={() => active && setWatching(active)}
              disabled={!active}
            >
              <span className="round-play">
                <Icon name="play" size={14} />
              </span>
              观看样片
            </Button>
          </div>
          <div className="hero-process" {...reveal("up", 10)}>
            <span>
              01 <b>收集照片</b>
            </span>
            <i>→</i>
            <span>
              02 <b>写下故事</b>
            </span>
            <i>→</i>
            <span>
              03 <b>手绘成片</b>
            </span>
          </div>
          <p className="showcase-local" {...reveal("fade", 12)}>
            <Icon name="book" size={15} /> 从你的照片开始，由你决定故事的样子。
          </p>
        </div>
        <div className="showcase-proof">
          {active && photo && scene?.master ? (
            <HeroStage
              item={active}
              cases={sameStory(active)}
              photo={photo}
              scene={scene}
              onWatch={() => setWatching(active)}
              onChoose={setCaseId}
            />
          ) : !data && !error ? (
            <div className="showcase-loading ls-sketching" role="status">
              正在翻开故事…
            </div>
          ) : (
            <div className="showcase-empty">
              <Icon name="book" size={50} />
              <h2>第一本故事，等你来写。</h2>
              <p>{error || "上传几张生活照片，开启你的手绘收藏。"}</p>
              <Button onClick={onCreate}>开始创作</Button>
            </div>
          )}
        </div>
      </section>
      {!!cases.length && (
        <section className="showcase-finished" aria-labelledby="finished-title">
          <span className="screening-glow" aria-hidden="true" />
          <div className="showcase-section-heading">
            <div>
              <span className="eyebrow" {...reveal("fade", 0)}>
                THE SCREENING ROOM
              </span>
              <h2 id="finished-title">
                <InkLine
                  before="生活，已经有了"
                  accent="另一种模样"
                  after="。"
                  variant="wave"
                />
              </h2>
            </div>
            <span className="section-side-note" {...reveal("fade", 4)}>
              真实照片 · 完整成片 · 可追溯每一页
            </span>
          </div>
          <div className="showcase-case-grid">
            {cases.map((item, index) => (
              <CaseCard
                key={item.id}
                item={item}
                index={index}
                onWatch={() => setWatching(item)}
                onClone={() => void clone(item)}
                cloning={cloning}
              />
            ))}
          </div>
          {cloneError && (
            <p className="inline-error" role="alert">
              {cloneError}
            </p>
          )}
        </section>
      )}
      <section
        className="showcase-library"
        aria-labelledby="project-library-title"
      >
        <div className="showcase-section-heading">
          <div>
            <span className="eyebrow" {...reveal("fade", 0)}>
              YOUR PERSONAL COLLECTION
            </span>
            <h2 id="project-library-title">
              <InkLine before="我的生活" accent="手绘册" variant="double" />{" "}
              <span className="collection-count">{projects.length}</span>
            </h2>
            <p {...reveal("up", 3)}>写到一半的故事，也值得好好收藏。</p>
          </div>
          <Button className="library-new" onClick={onCreate}>
            <Icon name="plus" size={17} />
            新建故事册
          </Button>
        </div>
        {projects.length > 0 && (
          <div className="library-tools" {...reveal("up", 2)}>
            <div
              className="library-filters"
              role="group"
              aria-label="筛选故事册"
            >
              {(
                [
                  ["all", "全部故事"],
                  ["draft", "创作中"],
                  ["finished", "已成片"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  aria-pressed={filter === value}
                  onClick={() => setFilter(value)}
                >
                  {label}
                  <span>
                    {value === "all"
                      ? projects.length
                      : projects.filter((p) =>
                          value === "finished"
                            ? currentVideo(p)
                            : !currentVideo(p),
                        ).length}
                  </span>
                </button>
              ))}
            </div>
            <label className="library-search">
              <Icon name="search" size={18} />
              <input
                aria-label="搜索故事册"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="找一段回忆…"
              />
            </label>
          </div>
        )}
        <div className="showcase-project-grid">
          {visible.map((project, index) => {
            const first = project.storyboard?.scenes.find((s) => s.master),
              cover = first?.master?.path || project.photos[0]?.thumbnail;
            return (
              <div
                className="project-cell"
                key={project.id}
                {...reveal("up", index % 4, {
                  "--card-r": `${[-1.2, 0.9, -0.6, 1.3][index % 4]}deg`,
                } as CSSProperties)}
              >
              <button
                className="showcase-project-card"
                onClick={() => onPick(project)}
              >
                <div className="showcase-project-thumb">
                  {cover ? (
                    <img
                      src={mediaUrl(project.id, cover)}
                      alt=""
                      loading="lazy"
                    />
                  ) : (
                    <div className="blank-book">
                      <Icon name="book" size={40} />
                      <span>故事的第一页</span>
                    </div>
                  )}
                  <span
                    className={`project-stamp ls-hand ${currentVideo(project) ? "ready" : ""}`}
                  >
                    {status(project)}
                  </span>
                  <div className="project-open">
                    <Icon
                      name={currentVideo(project) ? "play" : "arrow"}
                      size={24}
                    />
                  </div>
                </div>
                <div className="project-card-copy">
                  <small>
                    {styles
                      .find((style) => style.id === project.settings.style)
                      ?.name_zh.replace("（默认）", "") || "生活手记"}
                    {project.demo && <span>示例副本</span>}
                  </small>
                  <h3>{project.story?.title || project.name}</h3>
                  {projectVariant(project, projects) && (
                    <p className="project-variant" title={project.name}>
                      {projectVariant(project, projects)}
                    </p>
                  )}
                  <div className="showcase-card-meta">
                    <span>{project.photos.length} 张照片</span>
                    <span>{project.storyboard?.scenes.length || 0} 页故事</span>
                    <time>
                      {new Date(project.updatedAt).toLocaleDateString("zh-CN", {
                        month: "2-digit",
                        day: "2-digit",
                      })}
                    </time>
                  </div>
                </div>
              </button>
              </div>
            );
          })}
          {!search && filter === "all" && (
            <div
              className="project-cell new-book-cell"
              {...reveal("up", visible.length % 4)}
            >
              <button className="new-book-card" onClick={onCreate}>
                <svg
                  className="new-book-outline"
                  aria-hidden="true"
                  preserveAspectRatio="none"
                >
                  <rect x="2" y="2" rx="16" ry="16" />
                </svg>
                <span>
                  <Icon name="plus" size={28} />
                </span>
                <h3>下一段生活</h3>
                <p>从相册里，找一个新的开始。</p>
                <span className="new-book-sketch" aria-hidden="true">
                  <svg viewBox="0 0 140 36" fill="none">
                    <path
                      d="M4 24 C 18 8, 30 32, 44 20 S 70 6, 84 20 S 112 32, 136 14"
                      pathLength={1}
                    />
                  </svg>
                  <svg className="new-book-pencil" viewBox="0 0 24 24">
                    <path d="M3 21l1.5-5.5L16 4l4 4L8.5 19.5 3 21Z" />
                    <path d="M14 6l4 4" />
                    <path d="M3 21l1.5-5.5 4 4L3 21Z" className="tip" />
                  </svg>
                </span>
              </button>
            </div>
          )}
        </div>
        {projects.length > 0 && !visible.length && (
          <div className="showcase-library-empty">
            <Icon name="search" size={28} />
            <p>这里还没有匹配的故事。</p>
            <Button
              quiet
              onClick={() => {
                setSearch("");
                setFilter("all");
              }}
            >
              查看全部故事
            </Button>
          </div>
        )}
      </section>

      {watching && (
        <CaseViewer
          item={watching}
          cases={sameStory(watching)}
          onChoose={setWatching}
          onClose={() => setWatching(undefined)}
          onClone={() => void clone(watching)}
          cloning={cloning}
          cloneError={cloneError}
        />
      )}
    </div>
  );
}

function CaseCard({
  item,
  index,
  onWatch,
  onClone,
  cloning,
}: {
  item: ShowcaseCase;
  index: number;
  onWatch: () => void;
  onClone: () => void;
  cloning: boolean;
}) {
  const tilt = useTilt<HTMLDivElement>(5);
  const scenes = item.project.storyboard!.scenes;
  return (
    <article
      className={`showcase-case-card case-tone-${index % 2}`}
      {...reveal("up", index * 2)}
    >
      <div className="case-card-body ls-tilt" ref={tilt}>
      <span className="ls-sheen" aria-hidden="true" />
      <button
        className="showcase-cover"
        onClick={onWatch}
        aria-label={`观看${item.styleLabel}完整案例`}
      >
        <span className="case-print ls-tape">
          <img
            src={caseAsset(item, scenes[0].master!.path)}
            alt={`${item.styleLabel}完成案例封面`}
          />
        </span>
        <span className="cover-play">
          <Icon name="play" size={21} />
        </span>
        <span className="case-number ls-hand" aria-hidden="true">
          No.0{index + 1}
        </span>
      </button>
      <div className="showcase-case-copy">
        <span className="eyebrow">
          STORY 0{index + 1} / {item.transitionLabel}
        </span>
        <h3>{item.project.story?.title || item.title}</h3>
        <p>{item.description}</p>
        {item.credit && <small className="showcase-credit">{item.credit}</small>}
        <div className="showcase-card-meta">
          <span>{item.styleLabel}</span>
          <span>{item.project.storyboard!.scenes.length} 页</span>
          <span>{item.project.video!.duration} 秒</span>
        </div>
        <button className="case-watch-link" onClick={onWatch}>
          翻开这段故事 <Icon name="arrow" size={17} />
        </button>
        <button
          className="case-clone-link"
          onClick={onClone}
          disabled={cloning}
        >
          {cloning ? "正在准备…" : "用这个故事试试"}
        </button>
      </div>
      <div className="case-strip" aria-hidden="true">
        {scenes.map((scene, i) =>
          scene.master ? (
            <span key={scene.id} style={{ "--f": i } as CSSProperties}>
              <img
                src={caseAsset(item, scene.master.path)}
                alt=""
                loading="lazy"
              />
            </span>
          ) : null,
        )}
      </div>
      </div>
    </article>
  );
}

export function ShowcaseBrowser({
  onClone,
  onBack,
}: {
  onClone: (p: Project) => void;
  onBack?: () => void;
}) {
  const { data, error } = useShowcase();
  const [watching, setWatching] = useState<ShowcaseCase>();
  const [cloning, setCloning] = useState(false);
  const [cloneError, setCloneError] = useState("");
  const clone = async (item: ShowcaseCase) => {
    setCloning(true);
    try {
      onClone(await request<Project>(`/showcase/${item.id}/clone`, "POST", {}));
    } catch (e) {
      setCloneError((e as Error).message);
    } finally {
      setCloning(false);
    }
  };
  return (
    <section className="showcase-standalone">
      <FallingLeaves count={6} />
      <span className="screening-glow" aria-hidden="true" />
      <div className="showcase-section-heading">
        <div>
          <span className="eyebrow" {...reveal("fade", 0)}>
            THE SCREENING ROOM
          </span>
          <h1>
            <InkLine before="翻开生活的" accent="另一面" after="。" variant="wave" />
          </h1>
          <p {...reveal("up", 4)}>
            这里的每一页，都曾真实发生。选一本故事，看看照片如何成为手绘影片。
          </p>
        </div>
        {onBack && <Button onClick={onBack}>返回作品库</Button>}
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="showcase-case-grid">
        {data?.cases.map((item, index) => (
          <CaseCard
            key={item.id}
            item={item}
            index={index}
            onWatch={() => setWatching(item)}
            onClone={() => void clone(item)}
            cloning={cloning}
          />
        ))}
      </div>
      {!data && !error && (
        <div className="showcase-loading ls-sketching" role="status">
          正在翻开故事…
        </div>
      )}

      <p className="inline-error">{cloneError}</p>
      {watching && (
        <CaseViewer
          item={watching}
          // Style tabs compare renderings of one story only.
          cases={(data?.cases || []).filter(
            (other) => (other.storyId ?? "") === (watching.storyId ?? ""),
          )}
          onChoose={setWatching}
          onClose={() => setWatching(undefined)}
          onClone={() => void clone(watching)}
          cloning={cloning}
          cloneError={cloneError}
        />
      )}
    </section>
  );
}

function CaseViewer({
  item,
  cases,
  onChoose,
  onClose,
  onClone,
  cloning,
  cloneError,
}: {
  item: ShowcaseCase;
  cases: ShowcaseCase[];
  onChoose: (item: ShowcaseCase) => void;
  onClose: () => void;
  onClone: () => void;
  cloning: boolean;
  cloneError: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    video = useRef<HTMLVideoElement>(null);
  const [photoId, setPhotoId] = useState(item.project.photos.at(-1)?.id);
  const [currentTime, setCurrentTime] = useState(0);
  const [playError, setPlayError] = useState("");
  const [playing, setPlaying] = useState(false);
  const clipEnd = useRef<number | undefined>(undefined);
  const timeline = projectTimeline(item.project);
  const scenes = item.project.storyboard!.scenes;
  useEffect(() => {
    dialog.current?.showModal();
    return () => {
      dialog.current?.close();
    };
  }, []);
  useEffect(() => {
    setCurrentTime(0);
    setPlaying(false);
    setPlayError("");
    clipEnd.current = undefined;
    video.current?.load();
  }, [item.id]);
  const seek = (scene: Scene) => {
    const time =
      (timeline.scenes.find((s) => s.id === scene.id)?.from || 0) /
      timeline.fps;
    const segment = timeline.scenes.find((s) => s.id === scene.id);
    clipEnd.current = segment
      ? (segment.from + segment.frames) / timeline.fps
      : undefined;
    if (video.current) {
      video.current.currentTime = time;
      void video.current
        .play()
        .catch(() => setPlayError("点击影片播放按钮即可继续观看。"));
    }
    setCurrentTime(time);
  };
  const activeScene = scenes.find(
    (s, index) =>
      currentTime >= timeline.scenes[index].from / timeline.fps &&
      (index === scenes.length - 1 ||
        currentTime < timeline.scenes[index + 1].from / timeline.fps),
  );
  return (
    <dialog
      ref={dialog}
      className="showcase-viewer"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      aria-labelledby="case-title"
    >
      <div className="showcase-viewer-head">
        <div>
          <span className="showcase-readonly-badge">
            <Icon name="book" size={15} /> 生活手绘 · 作品放映
          </span>
          <h2 id="case-title">{item.project.story?.title || item.title}</h2>
          <p>
            {item.styleLabel} · {item.transitionLabel} ·{" "}
            {item.project.video!.duration} 秒 ·{" "}
            {item.project.video!.audio ? "配乐短片" : "静音短片"}
          </p>
          {item.credit && <small className="showcase-credit">{item.credit}</small>}
        </div>
        <button
          className="button quiet"
          aria-label="关闭完整案例"
          onClick={onClose}
        >
          <Icon name="close" />
          关闭
        </button>
      </div>
      <div className="showcase-viewer-layout">
        <section className="showcase-cinema">
          <div className="showcase-case-player">
            <video
              ref={video}
              key={item.id}
              controls
              playsInline
              preload="metadata"
              poster={caseAsset(item, scenes[0].master!.path)}
              src={caseAsset(item, item.project.video!.path)}
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onEnded={() => setPlaying(false)}
              onError={() =>
                setPlayError("影片暂时无法载入，请重试或下载后查看。")
              }
              onTimeUpdate={(e) => {
                setCurrentTime(e.currentTarget.currentTime);
                if (
                  clipEnd.current !== undefined &&
                  e.currentTarget.currentTime >= clipEnd.current
                ) {
                  e.currentTarget.pause();
                  clipEnd.current = undefined;
                }
              }}
              aria-label={`${item.title}完整${item.project.video!.audio ? "配乐" : "静音"}影片`}
            />
          </div>
          <div className="showcase-cinema-actions">
            <Button
              primary
              onClick={() => {
                clipEnd.current = undefined;
                if (video.current && !video.current.paused) {
                  video.current.pause();
                  return;
                }
                void video.current
                  ?.play()
                  .catch(() => setPlayError("请使用影片原生播放按钮。"));
              }}
            >
              {playing ? (
                <span aria-hidden="true">Ⅱ</span>
              ) : (
                <Icon name="play" />
              )}
              {playing ? "暂停放映" : "播放成片"}
            </Button>
            <Button
              onClick={() => {
                if (video.current?.requestFullscreen)
                  void video.current
                    .requestFullscreen()
                    .catch(() => setPlayError("请使用影片右下角全屏按钮。"));
              }}
            >
              全屏放映
            </Button>
            <a
              className="button"
              href={`/api/showcase/${item.id}/download`}
              download
            >
              <Icon name="download" />
              下载 MP4
            </a>
          </div>
          {playError && <p role="status">{playError}</p>}
          <p className="showcase-now-playing">
            正在观看第{" "}
            {Math.max(
              0,
              scenes.findIndex((s) => s.id === activeScene?.id),
            ) + 1}{" "}
            页 · {currentTime.toFixed(1)} /{" "}
            {item.project.video!.duration.toFixed(1)} 秒
          </p>
          {cases.length > 1 && (
            <div className="showcase-style-tabs" aria-label="切换已完成案例画风">
              {cases.map((other) => (
                <button
                  key={other.id}
                  aria-pressed={other.id === item.id}
                  onClick={() => onChoose(other)}
                >
                  {other.styleLabel}
                  <span>{other.project.video!.duration} 秒</span>
                </button>
              ))}
            </div>
          )}
        </section>
        <section className="showcase-evidence">
          <PhotoTrace
            project={item.project}
            assetUrl={(path) => caseAsset(item, path)}
            selectedPhotoId={photoId}
            onSelectPhoto={setPhotoId}
            onSeek={seek}
          />
          <div className="showcase-copy-action">
            <p>喜欢这个故事的表达？从它开始，试着写下你的版本。</p>
            <Button disabled={cloning} onClick={onClone}>
              {cloning ? "正在准备副本…" : "用这个故事开始创作"}
              <Icon name="arrow" size={17} />
            </Button>
            {cloneError && (
              <p role="alert" className="inline-error">
                {cloneError}
              </p>
            )}
          </div>
        </section>
      </div>
    </dialog>
  );
}

/** Every photo has an explicit destination; a scene click seeks the shared video timeline. */
export function PhotoTrace({
  project,
  assetUrl,
  selectedPhotoId,
  onSelectPhoto,
  onSeek,
}: {
  project: Project;
  assetUrl: (path: string) => string;
  selectedPhotoId?: string;
  onSelectPhoto?: (id: string) => void;
  onSeek?: (scene: Scene) => void;
}) {
  const [localPhotoId, setLocalPhotoId] = useState(project.photos[0]?.id);
  const chosen = selectedPhotoId || localPhotoId;
  const photo =
    project.photos.find((p) => p.id === chosen) || project.photos[0];
  const scenes =
    project.storyboard?.scenes.filter(
      (s) => photo && s.photoIds.includes(photo.id),
    ) || [];
  const select = (p: Photo) => {
    setLocalPhotoId(p.id);
    onSelectPhoto?.(p.id);
  };
  return (
    <div className="photo-trace">
      <h3>每一页，都有来处。</h3>
      <p className="photo-trace-instruction">
        选择一张原照片，追溯它在故事里的位置。
      </p>
      <div className="photo-trace-photos" aria-label="选择要追溯的原照片">
        {project.photos.map((p, index) => (
          <button
            key={p.id}
            className={p.id === photo?.id ? "selected" : ""}
            onClick={() => select(p)}
            aria-pressed={p.id === photo?.id}
            aria-label={`追溯原照片 ${index + 1}`}
          >
            <img src={assetUrl(p.thumbnail)} alt={`原照片 ${index + 1}`} />
            <span>{index + 1}</span>
          </button>
        ))}
      </div>
      {photo && (
        <div className="photo-trace-chain">
          <figure className="photo-trace-original" key={photo.id}>
            <img
              src={assetUrl(photo.original)}
              alt={`选中的原照片：${photo.name}`}
            />
            <figcaption>原照片 {project.photos.indexOf(photo) + 1}</figcaption>
          </figure>
          <span className="photo-trace-arrow" aria-hidden="true">
            ↓
          </span>
          {scenes.map((scene) => (
            <article className="photo-trace-scene" key={scene.id}>
              <span className="photo-trace-page">
                第 {project.storyboard!.scenes.indexOf(scene) + 1} 页 ·{" "}
                {scene.duration} 秒
              </span>
              <blockquote>{scene.text}</blockquote>
              {scene.master ? (
                <img
                  src={assetUrl(scene.master.path)}
                  alt={`原照片对应的第${project.storyboard!.scenes.indexOf(scene) + 1}页插画`}
                />
              ) : (
                <p className="info-note">这页插画尚未完成。</p>
              )}
              {onSeek && scene.master && (
                <Button onClick={() => onSeek(scene)}>
                  <Icon name="play" size={17} />
                  播放对应影片片段
                </Button>
              )}
            </article>
          ))}
          {!scenes.length && (
            <p className="info-note">
              未采用：
              {project.storyboard?.unusedPhotos.find(
                (item) => item.photoId === photo.id,
              )?.reason || "尚未安排分镜"}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
