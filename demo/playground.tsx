import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  diaryPlates,
  pageFlipGeometry,
  plateProgress,
  playgroundFrame,
  playgroundTimeline,
  TREATMENT_FILTER,
  FILM_WIDTH,
  FILM_HEIGHT,
  LAYER_SCHEDULE,
  type DemoCase,
  type DemoScene,
  type Plate,
  type PlateName,
  type PlaygroundMode,
} from "./model";
import { prefersReducedMotion, reveal, SplitText, Scribble } from "../app/motion";

const STAGE_SIZES = "(max-width: 520px) calc(100vw - 72px), (max-width: 960px) 62vw, 520px";
const HOLD_AT_END = 1.6;
const PLATE_LABEL: Record<PlateName, string> = {
  text: "手写文字",
  bw: "黑白线稿",
  detail: "细节层次",
  color: "上色",
};

const rect = (value: { left: number; top: number; width: number; height: number }) =>
  ({
    left: `${value.left}%`,
    top: `${value.top}%`,
    width: `${value.width}%`,
    height: `${value.height}%`,
  }) satisfies CSSProperties;

/** Observe once whether an element is near (lazy load) and whether it is in view (play). */
function useSectionView(ref: React.RefObject<HTMLElement | null>) {
  const [near, setNear] = useState(false);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (typeof IntersectionObserver === "undefined") {
      // No observer: load and allow manual play, but never autoplay.
      setNear(true);
      setInView(true);
      return;
    }
    const nearObserver = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setNear(true);
          nearObserver.disconnect();
        }
      },
      { rootMargin: "700px 0px" },
    );
    const viewObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries)
          if (entry.target === element) setInView(entry.isIntersecting);
      },
      { threshold: 0.3 },
    );
    nearObserver.observe(element);
    viewObserver.observe(element);
    return () => {
      nearObserver.disconnect();
      viewObserver.disconnect();
    };
  }, [ref]);
  return { near, inView };
}

function PlateImage({
  scene,
  load,
  plate,
  filter,
  onReady,
  onFail,
}: {
  scene: DemoScene;
  load: boolean;
  plate: Plate;
  filter?: string;
  onReady?: () => void;
  onFail?: () => void;
}) {
  return (
    <div className="pg-window" style={rect(plate.window)}>
      <img
        src={load ? scene.image : scene.preview || undefined}
        srcSet={load ? scene.imageSrcSet : undefined}
        sizes={load && scene.imageSrcSet ? STAGE_SIZES : undefined}
        alt=""
        aria-hidden="true"
        draggable={false}
        decoding="async"
        width={scene.imageWidth || 960}
        height={scene.imageHeight || 1280}
        style={{ ...rect(plate.image), filter }}
        onLoad={onReady}
        onError={onFail}
      />
    </div>
  );
}

/**
 * "动手试试": replays the film's two page effects in the browser from the
 * published page images — 逐层绘制 (text, then bw → detail → colour plates
 * wiping left → right) and 翻书 (the curled page turn of PageFlipScene).
 */
export function Playground({ item }: { item: DemoCase }) {
  const section = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const { near, inView } = useSectionView(section);
  const defaultMode: PlaygroundMode = item.transition === "page-flip" ? "flip" : "layers";
  const [mode, setMode] = useState<PlaygroundMode>(defaultMode);
  const [seconds, setSeconds] = useState(6);
  const [playing, setPlaying] = useState(false);
  const [index, setIndex] = useState(0);
  const [loaded, setLoaded] = useState<Set<string>>(() => new Set());
  const [failed, setFailed] = useState<Set<string>>(() => new Set());
  const reduced = useRef(false);
  // Until the first play the stage shows finished pages, like a poster.
  const started = useRef(false);
  const time = useRef(0);
  const indexRef = useRef(0);
  const autoplayed = useRef(false);
  const ids = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const frontId = `pg-front-${ids}`;
  const foldId = `pg-fold-${ids}`;
  const gradientId = `pg-gradient-${ids}`;
  const shadowId = `pg-shadow-${ids}`;
  const scenes = item.scenes;
  const timeline = useMemo(
    () => playgroundTimeline(scenes.length, seconds, mode),
    [scenes.length, seconds, mode],
  );
  const plates = useMemo(
    () => scenes.map((scene) => diaryPlates(scene.layout, scene.imageWidth, scene.imageHeight)),
    [scenes],
  );

  // A different style starts over with its own effect.
  const firstItem = useRef(item.id);
  useEffect(() => {
    if (firstItem.current === item.id) return;
    firstItem.current = item.id;
    time.current = 0;
    setMode(defaultMode);
    setIndex(0);
    indexRef.current = 0;
  }, [item.id]);

  const paint = useCallback(
    (t: number) => {
      const root = stage.current;
      if (!root) return;
      const motion = !reduced.current && started.current;
      const frame = playgroundFrame(timeline, t);
      const shown = frame.index;
      const flip = motion ? frame.flip : 0;
      const local = motion ? frame.local : timeline.pageSeconds;
      if (shown !== indexRef.current) {
        indexRef.current = shown;
        setIndex(shown);
      }
      const pages = root.querySelectorAll<HTMLElement>(".pg-page");
      pages.forEach((page, p) => {
        const visible = p === shown || (mode === "flip" && p === shown + 1);
        page.style.visibility = visible ? "visible" : "hidden";
        const front = page.querySelector<HTMLElement>(".pg-front");
        const fold = page.querySelector<HTMLElement>(".pg-fold");
        if (mode === "layers") {
          if (front) front.style.clipPath = "none";
          const progress = p === shown ? plateProgress(local, timeline.pageSeconds) : undefined;
          page.querySelectorAll<HTMLElement>("[data-plate]").forEach((element) => {
            const value = progress ? progress[element.dataset.plate as PlateName] : 0;
            element.style.clipPath = `inset(0 ${(100 - value * 100).toFixed(3)}% 0 0)`;
          });
          return;
        }
        const flipping = p === shown && flip > 0;
        if (front) front.style.clipPath = flipping ? `url(#${frontId})` : "none";
        if (fold) fold.style.display = flipping ? "block" : "none";
      });
      // Legend + progress (visual only).
      const progress = mode === "layers" ? plateProgress(local, timeline.pageSeconds) : undefined;
      // The legend sits beside the sheet on the desk, not inside the stage.
      root
        .closest(".pg-desk")
        ?.querySelectorAll<HTMLElement>(".pg-legend [data-step]")
        .forEach((chip) => {
          const key = chip.dataset.step as PlateName | "page" | "turn";
          const value =
            key === "page"
              ? 1
              : key === "turn"
                ? flip
                : progress
                  ? progress[key]
                  : 0;
          chip.style.setProperty("--fill", value.toFixed(3));
          chip.toggleAttribute("data-on", value > 0 && value < 1);
          chip.toggleAttribute("data-done", value >= 1);
        });
      root.style.setProperty(
        "--pg-t",
        String(timeline.total ? Math.min(1, t / timeline.total) : 0),
      );
      const overlay = root.querySelector<SVGSVGElement>(".pg-curl");
      if (!overlay) return;
      if (mode !== "flip" || flip <= 0) {
        overlay.style.display = "none";
        return;
      }
      const g = pageFlipGeometry(flip);
      overlay.style.display = "block";
      root.querySelector(`#${frontId} path`)?.setAttribute("d", g.frontPath);
      root.querySelector(`#${foldId} path`)?.setAttribute("d", g.foldPath);
      const curl = g.curl;
      const shadow = root.querySelector(`#${shadowId} feDropShadow`);
      shadow?.setAttribute("dx", String(12 + curl * 20));
      shadow?.setAttribute("stdDeviation", String(10 + curl * 15));
      shadow?.setAttribute("flood-opacity", String(0.2 + curl * 0.18));
      const set = (key: string, attrs: Record<string, string | number>) => {
        const element = overlay.querySelector(`[data-k="${key}"]`);
        if (element) for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, String(value));
      };
      set("shade", { d: g.foldLine, "stroke-width": 18 + curl * 34, opacity: 0.04 + curl * 0.08 });
      set("fold", { d: g.foldPath, opacity: 0.3 + curl * 0.32 });
      set("edge", { d: g.foldLine, "stroke-width": 2 + curl * 2.5, opacity: 0.55 + curl * 0.28 });
      set("shine", {
        d: g.foldLine,
        "stroke-width": 1.2 + curl * 1.4,
        transform: `translate(${Math.max(1, g.foldWidth * 0.1)} 0)`,
      });
      const fold = root.querySelectorAll<HTMLElement>(".pg-page")[shown]?.querySelector<HTMLElement>(".pg-fold");
      if (fold) {
        fold.style.clipPath = `url(#${foldId})`;
        fold.style.transformOrigin = `${(((g.xTop + g.xBottom) / 2 / FILM_WIDTH) * 100).toFixed(2)}% 50%`;
        fold.style.transform = `translateX(${((g.foldWidth * 0.12) / FILM_WIDTH) * 100}%) scaleX(${1 - curl * 0.04})`;
        fold.style.filter = `brightness(${1.07 + curl * 0.08}) saturate(${0.62 - curl * 0.12})`;
        fold.style.opacity = String(0.3 + curl * 0.32);
      }
    },
    [timeline, mode, frontId, foldId, shadowId],
  );

  // Repaint whenever the structure changes (mode, duration, style, loading).
  useLayoutEffect(() => {
    reduced.current = prefersReducedMotion();
    paint(time.current);
  }, [paint, item.id, loaded]);

  const pageReady = (p: number) => loaded.has(scenes[p]?.image);
  const play = () => {
    started.current = true;
    setPlaying(true);
  };
  const running = playing && inView && near;
  useEffect(() => {
    if (!running) return;
    let frame = 0;
    let last = 0;
    const tick = (now: number) => {
      const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
      last = now;
      if (!document.hidden) {
        const current = playgroundFrame(timeline, time.current);
        const waiting =
          !pageReady(current.index) ||
          (mode === "flip" && current.index + 1 < scenes.length && !pageReady(current.index + 1));
        // Never draw an image that has not arrived: hold the clock instead.
        if (!waiting) time.current += dt;
        if (time.current > timeline.total + HOLD_AT_END) time.current = 0;
        paint(Math.min(time.current, timeline.total));
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [running, paint, timeline, loaded]);

  // Autoplay once when first seen (never with reduced motion or without IO).
  useEffect(() => {
    if (
      !inView ||
      autoplayed.current ||
      prefersReducedMotion() ||
      typeof IntersectionObserver === "undefined"
    )
      return;
    autoplayed.current = true;
    if (!started.current) time.current = 0;
    play();
  }, [inView]);

  const jump = (target: number, nextTimeline = timeline) => {
    const index = Math.min(target, nextTimeline.pages.length - 1);
    const page = nextTimeline.pages[index];
    // A flipped page is on top only once the previous one has turned away.
    time.current = page ? page.from + (index > 0 ? nextTimeline.transition : 0) : 0;
    indexRef.current = -1;
  };
  const chooseMode = (next: PlaygroundMode) => {
    if (next === mode) return;
    jump(indexRef.current < 0 ? 0 : indexRef.current, playgroundTimeline(scenes.length, seconds, next));
    setMode(next);
    play();
  };
  const chooseSeconds = (value: number) => {
    jump(Math.max(0, indexRef.current), playgroundTimeline(scenes.length, value, mode));
    setSeconds(value);
  };
  const goTo = (target: number) => {
    jump(target);
    play();
    paint(time.current);
  };
  // A page that fails to load is still "settled" so the clock never stalls on
  // it; the stage says so instead of waiting forever.
  const markLoaded = (src: string, failure = false) => {
    if (failure) setFailed((current) => (current.has(src) ? current : new Set(current).add(src)));
    setLoaded((current) => (current.has(src) ? current : new Set(current).add(src)));
  };

  const current = scenes[index] || scenes[0];
  const legend =
    mode === "layers"
      ? LAYER_SCHEDULE.map((step) => ({ key: step.plate, label: PLATE_LABEL[step.plate] }))
      : [
          { key: "page", label: "整页画面" },
          { key: "turn", label: "翻到下一页" },
        ];

  return (
    <section
      ref={section}
      id="playground"
      className="playground-section"
      aria-labelledby="playground-title"
    >
      <div className="pg-layout">
        <div className="pg-copy">
          <span className="section-label" {...reveal("up", 0)}>
            动手试试
          </span>
          <h2 id="playground-title">
            <SplitText text="按下播放，" />
            <br />
            <span className="pg-title-accent">
              看它
              <Scribble variant="wave" delay={600}>
                一笔笔
              </Scribble>
              画出来。
            </span>
          </h2>
          <p {...reveal("up", 3)}>
            这里用影片同样的规则，在浏览器里重放{item.styleLabel}的 {scenes.length} 页手绘：
            逐层绘制先写下文字，再从左到右铺开黑白线稿、细节和颜色；翻书则让整页像纸一样卷起翻过。
          </p>
          <div className="pg-controls" {...reveal("up", 5)}>
            <div className="pg-field">
              <span className="pg-field-label" id={`${ids}-mode`}>
                动画效果
              </span>
              <div
                className="pg-segment"
                role="group"
                aria-labelledby={`${ids}-mode`}
                style={{ "--active": mode === "layers" ? 0 : 1 } as CSSProperties}
              >
                <button aria-pressed={mode === "layers"} onClick={() => chooseMode("layers")}>
                  逐层绘制
                </button>
                <button aria-pressed={mode === "flip"} onClick={() => chooseMode("flip")}>
                  翻书
                </button>
              </div>
            </div>
            <label className="pg-field pg-range">
              <span className="pg-field-label">
                每页时长<output>{seconds.toFixed(1).replace(/\.0$/, "")} 秒</output>
              </span>
              <input
                type="range"
                min={3}
                max={8}
                step={0.5}
                value={seconds}
                aria-label="每页时长（秒）"
                style={{ "--fill": `${((seconds - 3) / 5) * 100}%` } as CSSProperties}
                onChange={(event) => chooseSeconds(Number(event.currentTarget.value))}
              />
              <span className="pg-range-scale" aria-hidden="true">
                <span>3 秒</span>
                <span>8 秒</span>
              </span>
            </label>
            <div className="pg-actions">
              <button
                className="button primary ls-shine"
                onClick={() => (playing ? setPlaying(false) : play())}
                aria-label={playing ? "暂停手绘动画" : "播放手绘动画"}
              >
                {playing ? (
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
                    <path d="M8 5v14M16 5v14" />
                  </svg>
                ) : (
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true">
                    <path d="m9 5 11 7-11 7Z" />
                  </svg>
                )}
                {playing ? "暂停" : "播放"}
              </button>
              <button className="button secondary" onClick={() => goTo(0)}>
                从第 1 页重来
              </button>
            </div>
          </div>
        </div>
        <div className="pg-desk" {...reveal("scale", 2)}>
          <span className="pg-note ls-hand" aria-hidden="true">
            {mode === "layers" ? "先写字，再一层层画" : "像真的纸一样翻页"}
          </span>
          <div className="pg-sheet ls-tape">
            <div
              ref={stage}
              className="pg-stage"
              data-mode={mode}
              data-ready={pageReady(index) ? "" : undefined}
              role="img"
              aria-label={`${item.styleLabel}第 ${index + 1} 页 · ${mode === "layers" ? "逐层绘制" : "翻书"}演示：${current?.text.replace(/\n/g, "") || ""}`}
            >
              <svg width="0" height="0" className="pg-defs" aria-hidden="true">
                <defs>
                  <clipPath id={frontId} clipPathUnits="objectBoundingBox">
                    <path transform={`scale(${1 / FILM_WIDTH} ${1 / FILM_HEIGHT})`} d="M0 0Z" />
                  </clipPath>
                  <clipPath id={foldId} clipPathUnits="objectBoundingBox">
                    <path transform={`scale(${1 / FILM_WIDTH} ${1 / FILM_HEIGHT})`} d="M0 0Z" />
                  </clipPath>
                </defs>
              </svg>
              {scenes.map((scene, p) => {
                const load = near;
                const ready = load ? () => markLoaded(scene.image) : undefined;
                const fail = load ? () => markLoaded(scene.image, true) : undefined;
                return (
                  <div
                    key={`${item.id}:${scene.id}`}
                    className="pg-page"
                    data-failed={failed.has(scene.image) ? "" : undefined}
                    style={{ zIndex: scenes.length - p, visibility: p === 0 ? "visible" : "hidden" }}
                  >
                    <div className="pg-front">
                      {mode === "layers" ? (
                        <>
                          {plates[p].text && (
                            <div className="pg-plate" data-plate="text" style={rect(plates[p].text!.box)}>
                              <PlateImage scene={scene} load={load} plate={plates[p].text!} filter="brightness(1.025) contrast(1.035)" onReady={ready} onFail={fail} />
                            </div>
                          )}
                          {(["bw", "detail", "color"] as const).map((name) => (
                            <div key={name} className="pg-plate" data-plate={name} style={rect(plates[p].art.box)}>
                              <PlateImage scene={scene} load={load} plate={plates[p].art} filter={TREATMENT_FILTER[name]} onReady={ready} onFail={fail} />
                            </div>
                          ))}
                        </>
                      ) : (
                        <img
                          className="pg-full"
                          src={load ? scene.image : scene.preview || undefined}
                          srcSet={load ? scene.imageSrcSet : undefined}
                          sizes={load && scene.imageSrcSet ? STAGE_SIZES : undefined}
                          alt=""
                          aria-hidden="true"
                          draggable={false}
                          decoding="async"
                          width={scene.imageWidth || 960}
                          height={scene.imageHeight || 1280}
                          onLoad={ready}
                          onError={fail}
                        />
                      )}
                    </div>
                    {mode === "flip" && (
                      <div className="pg-fold" style={{ display: "none" }}>
                        <img
                          className="pg-full"
                          src={load ? scene.image : scene.preview || undefined}
                          srcSet={load ? scene.imageSrcSet : undefined}
                          sizes={load && scene.imageSrcSet ? STAGE_SIZES : undefined}
                          alt=""
                          aria-hidden="true"
                          draggable={false}
                          decoding="async"
                          width={scene.imageWidth || 960}
                          height={scene.imageHeight || 1280}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
              <svg
                className="pg-curl"
                viewBox={`0 0 ${FILM_WIDTH} ${FILM_HEIGHT}`}
                preserveAspectRatio="none"
                aria-hidden="true"
                style={{ display: "none" }}
              >
                <defs>
                  <linearGradient id={gradientId} x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor="#d5cfc4" stopOpacity="0.94" />
                    <stop offset="28%" stopColor="#f3efe7" stopOpacity="0.98" />
                    <stop offset="62%" stopColor="#fffef9" stopOpacity="1" />
                    <stop offset="100%" stopColor="#d8d0c3" stopOpacity="0.88" />
                  </linearGradient>
                  <filter id={shadowId} x="-40%" y="-10%" width="180%" height="120%">
                    <feDropShadow dx="12" dy="3" stdDeviation="10" floodColor="#302b25" floodOpacity="0.2" />
                  </filter>
                </defs>
                <path data-k="shade" fill="none" stroke="#302b25" filter={`url(#${shadowId})`} />
                <path data-k="fold" fill={`url(#${gradientId})`} filter={`url(#${shadowId})`} />
                <path data-k="edge" fill="none" stroke="#b7ada0" />
                <path data-k="shine" fill="none" stroke="#ffffff" opacity="0.7" />
              </svg>
              {failed.has(current?.image) && (
                <span className="pg-failed" role="status">
                  这一页的图片暂时没能加载，演示会接着播放下一页。
                </span>
              )}
              {!pageReady(index) && (
                <span className="pg-loading ls-sketching" aria-hidden="true">
                  <span className="ls-hand">{near ? "正在铺开画纸…" : "画纸稍后展开"}</span>
                </span>
              )}
              <span className="pg-progress" aria-hidden="true" />
            </div>
          </div>
          <div className="pg-legend" aria-hidden="true">
            {legend.map((step, i) => (
              <span key={step.key} data-step={step.key}>
                <i>{String(i + 1).padStart(2, "0")}</i>
                {step.label}
              </span>
            ))}
          </div>
          <div className="pg-dots" role="group" aria-label="选择演示页面">
            {scenes.map((scene, p) => (
              <button
                key={scene.id}
                aria-label={`跳到第 ${p + 1} 页`}
                aria-current={p === index ? "true" : undefined}
                onClick={() => goTo(p)}
              >
                <span>{p + 1}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
