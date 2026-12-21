import {
  StrictMode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { createRoot } from "react-dom/client";
import {
  readDemo,
  groupCasesByStory,
  HERO_PHOTO_SIZES,
  HERO_ART_SIZES,
  scenesForPhoto,
  sceneSegment,
  sceneLastFrame,
  sceneAtTime,
  type DemoCase,
  type DemoScene,
  type DemoStory,
} from "./model";
import { Playground } from "./playground";
import { ProcessReplay } from "./replay";
import {
  initReveal,
  reveal,
  SplitText,
  Scribble,
  FallingLeaves,
  useTilt,
  prefersReducedMotion,
} from "../app/motion";
import "../app/theme.css";
import "./style.css";

function Icon({
  name,
  size = 20,
}: {
  name: "play" | "pause" | "arrow" | "full" | "download" | "book";
  size?: number;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {name === "play" ? (
        <path d="m9 5 11 7-11 7Z" />
      ) : name === "pause" ? (
        <path d="M8 5v14M16 5v14" />
      ) : name === "arrow" ? (
        <path d="M4 12h16m-6-6 6 6-6 6" />
      ) : name === "full" ? (
        <path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5" />
      ) : name === "download" ? (
        <path d="M12 3v13m-5-5 5 5 5-5M4 17v4h16v-4" />
      ) : (
        <>
          <path d="M12 6c-3-2-6-2-10-1v15c4-1 7-1 10 1 3-2 6-2 10-1V5c-4-1-7-1-10 1Z" />
          <path d="M12 6v15" />
        </>
      )}
    </svg>
  );
}
const seconds = (value: number) => `${Number(value.toFixed(1))} 秒`;

const TRACE_PHOTO_SIZES = "(max-width: 1180px) 30vw, 440px";
const TRACE_ART_SIZES =
  "(max-width: 520px) calc(100vw - 84px), (max-width: 850px) 44vw, (max-width: 1180px) 27vw, 420px";

/** Observe the actual media box, so offscreen previews do not compete with the hero. */
function useNearViewport<T extends Element>(
  ref: RefObject<T | null>,
  enabled: boolean,
  identity?: string,
) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (
      !enabled ||
      visible ||
      typeof IntersectionObserver === "undefined" ||
      !ref.current
    )
      return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "120px 0px" },
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [enabled, visible, identity, ref]);
  return visible;
}

/** Keep tracking the hero after it scrolls away, so hidden images stay quiet. */
function useViewportVisibility<T extends Element>(
  ref: RefObject<T | null>,
  enabled: boolean,
) {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    if (!enabled || typeof IntersectionObserver === "undefined" || !ref.current)
      return;
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries)
        if (entry.target === ref.current) setVisible(entry.isIntersecting);
    });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [enabled, ref]);
  return visible;
}

function ProgressiveThumbnail({
  src,
  preview,
  alt,
}: {
  src: string;
  preview?: string;
  alt: string;
}) {
  const image = useRef<HTMLImageElement>(null);
  const [readySource, setReadySource] = useState("");
  const ready = readySource === src;
  const finish = (current: HTMLImageElement) => {
    const show = () => {
      if (current === image.current) setReadySource(src);
    };
    if (typeof current.decode === "function")
      void current.decode().then(show).catch(() => {
        if (current.naturalWidth > 0) show();
      });
    else show();
  };
  useEffect(() => {
    const current = image.current;
    if (current?.complete && current.naturalWidth > 0) finish(current);
  }, [src]);
  return (
    <span className="progressive-thumbnail" data-ready={ready || !preview}>
      {preview && !ready && (
        <img
          key={preview}
          className="progressive-thumbnail-preview"
          src={preview}
          width={240}
          height={320}
          alt=""
          aria-hidden="true"
        />
      )}
      <img
        key={src}
        ref={image}
        className="progressive-thumbnail-full"
        src={src}
        width={240}
        height={320}
        alt={alt}
        loading="lazy"
        decoding="async"
        onLoad={(event) => finish(event.currentTarget)}
      />
    </span>
  );
}

function SelectedImage({
  src,
  preview,
  alt,
  label,
  srcSet,
  sizes,
  width = 1080,
  height = 1440,
  eager = false,
  natural = false,
}: {
  src: string;
  preview?: string;
  alt: string;
  label: string;
  srcSet?: string;
  sizes?: string;
  width?: number;
  height?: number;
  eager?: boolean;
  /** Frame the image at its own aspect ratio (landscape photos stay whole). */
  natural?: boolean;
}) {
  const image = useRef<HTMLImageElement>(null);
  const previewImage = useRef<HTMLImageElement>(null);
  const visible = useNearViewport(image, true, src);
  const requestSource =
    eager || visible || typeof IntersectionObserver === "undefined";
  const [result, setResult] = useState<{
    src: string;
    state: "ready" | "error";
  }>();
  const [previewResult, setPreviewResult] = useState<{
    src: string;
    ready: boolean;
  }>();
  const state = requestSource
    ? result?.src === src
      ? result.state
      : "loading"
    : "deferred";
  const ready = (current: HTMLImageElement) => {
    const finish = () => {
      if (current === image.current) setResult({ src, state: "ready" });
    };
    if (typeof current.decode === "function")
      void current
        .decode()
        .then(finish)
        .catch(() => {
          if (current === image.current)
            setResult({
              src,
              state: current.naturalWidth > 0 ? "ready" : "error",
            });
        });
    else finish();
  };
  useEffect(() => {
    const current = image.current;
    if (current?.complete && current.naturalWidth > 0) ready(current);
  }, [src, requestSource]);
  return (
    <div
      className="selected-image"
      data-state={state}
      style={
        natural && width > 0 && height > 0
          ? { aspectRatio: `${width} / ${height}` }
          : undefined
      }
    >
      {requestSource && preview && state !== "ready" && (
        <img
          key={preview}
          ref={previewImage}
          className="selected-image-preview"
          src={preview}
          alt=""
          aria-hidden="true"
          width={width}
          height={height}
          decoding="async"
          onLoad={(event) => {
            if (event.currentTarget === previewImage.current)
              setPreviewResult({ src: preview, ready: true });
          }}
          onError={(event) => {
            if (event.currentTarget === previewImage.current)
              setPreviewResult({ src: preview, ready: false });
          }}
        />
      )}
      <img
        key={requestSource ? src : `deferred:${src}`}
        ref={image}
        className="selected-image-full"
        src={requestSource ? src : undefined}
        srcSet={requestSource ? srcSet : undefined}
        sizes={requestSource && srcSet ? sizes : undefined}
        alt={alt}
        width={width}
        height={height}
        loading={eager || visible ? "eager" : "lazy"}
        decoding="async"
        fetchPriority={eager ? "high" : "auto"}
        aria-busy={state === "loading"}
        onLoad={(event) => {
          if (event.currentTarget === image.current) ready(event.currentTarget);
        }}
        onError={(event) => {
          if (event.currentTarget === image.current)
            setResult({ src, state: "error" });
        }}
      />
      {(state === "loading" || state === "error") && (
        <span
          className="selected-image-status"
          data-state={state}
          role="status"
        >
          {state === "loading"
            ? `正在加载所选${label}…`
            : previewResult?.ready && previewResult.src === preview
              ? `清晰${label}暂时无法载入，当前显示预览。请刷新后重试。`
              : `所选${label}暂时无法载入，请刷新后重试。`}
        </span>
      )}
    </div>
  );
}

const canAnimate = (element: Element | null | undefined): element is Element =>
  Boolean(element) &&
  typeof (element as Element).animate === "function" &&
  !prefersReducedMotion();
const HERO_SPLIT = 56;
const EASE_DRAW = "cubic-bezier(0.65, 0, 0.35, 1)";

/**
 * Photo → drawing wipe built around the two existing hero images, so the
 * responsive LCP images (srcset / sizes / fetchPriority) are reused instead of
 * downloading a second, slider-only copy. The drawing is "drawn" from left to
 * right, like the film's layer wipe. A tap on the drawing still plays the film.
 */
function HeroCompare({
  artKey,
  children,
}: {
  artKey: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState(HERO_SPLIT);
  const [touched, setTouched] = useState(false);
  const posRef = useRef(pos);
  posRef.current = pos;
  const drag = useRef<{ x: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const sweep = useRef<Animation | undefined>(undefined);
  const firstArt = useRef(artKey);

  const run = (from: number, to: number, duration: number, delay = 0) => {
    const element = ref.current;
    if (!canAnimate(element)) return;
    sweep.current?.cancel();
    sweep.current = element.animate(
      [{ "--pos": `${from}%` }, { "--pos": `${to}%` }] as Keyframe[],
      { duration, delay, easing: EASE_DRAW, fill: "backwards" },
    );
  };
  // Intro: the photo first, then the drawing wipes in from the left.
  useLayoutEffect(() => {
    run(0, HERO_SPLIT, 1700, 650);
    return () => sweep.current?.cancel();
  }, []);
  // A new style / page redraws itself the same way.
  useEffect(() => {
    if (firstArt.current === artKey) return;
    firstArt.current = "";
    run(0, posRef.current, 1250);
  }, [artKey]);

  const at = (clientX: number) => {
    const box = ref.current?.getBoundingClientRect();
    if (!box || !box.width) return posRef.current;
    return Math.min(100, Math.max(0, ((clientX - box.left) / box.width) * 100));
  };
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    drag.current = { x: event.clientX, moved: false };
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current) return;
    if (!current.moved) {
      if (Math.abs(event.clientX - current.x) < 6) return;
      current.moved = true;
      sweep.current?.cancel();
      setTouched(true);
      event.currentTarget.setPointerCapture?.(event.pointerId);
    }
    setPos(at(event.clientX));
  };
  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    drag.current = null;
    if (!current) return;
    if (current.moved) {
      suppressClick.current = true;
      setTimeout(() => (suppressClick.current = false), 0);
      return;
    }
    // A tap on the photo side moves the pencil there.
    if ((event.target as Element).closest?.(".hero-illustration")) return;
    const next = at(event.clientX);
    setTouched(true);
    run(posRef.current, next, 650);
    setPos(next);
  };
  const onKeyDown = (event: ReactKeyboardEvent<HTMLSpanElement>) => {
    const step = event.shiftKey ? 10 : 4;
    let next: number | undefined;
    if (event.key === "ArrowLeft") next = posRef.current - step;
    else if (event.key === "ArrowRight") next = posRef.current + step;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = 100;
    if (next === undefined) return;
    event.preventDefault();
    sweep.current?.cancel();
    setTouched(true);
    setPos(Math.min(100, Math.max(0, next)));
  };
  return (
    <div
      ref={ref}
      className="hero-compare"
      style={{ "--pos": `${pos}%` } as CSSProperties}
      data-touched={touched ? "" : undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => (drag.current = null)}
      onClickCapture={(event) => {
        if (!suppressClick.current) return;
        suppressClick.current = false;
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      {children}
      <span
        className="hero-tag is-art"
        aria-hidden="true"
        style={{ opacity: pos < 18 ? 0 : 1 }}
      >
        手绘
      </span>
      <span
        className="hero-tag is-photo"
        aria-hidden="true"
        style={{ opacity: pos > 82 ? 0 : 1 }}
      >
        照片
      </span>
      <span className="hero-handle">
        <span
          className="hero-knob"
          role="slider"
          tabIndex={0}
          aria-label="拖动对比照片与手绘"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(pos)}
          aria-valuetext={`手绘 ${Math.round(pos)}%`}
          onKeyDown={onKeyDown}
        >
          <svg
            width="22"
            height="22"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="m9 6-6 6 6 6M15 6l6 6-6 6" />
          </svg>
        </span>
        <span className="hero-hint ls-hand" aria-hidden="true">
          拖动看看
          <svg viewBox="0 0 60 30" aria-hidden="true">
            <path d="M58 6 C 40 2, 18 6, 6 22 M6 22 l 2 -9 M6 22 l 9 -3" />
          </svg>
        </span>
      </span>
    </div>
  );
}

/** Hand-drawn connector arrow; remount (key) it to redraw. */
function DrawnArrow({ className = "" }: { className?: string }) {
  return (
    <svg
      className={`drawn-arrow ${className}`}
      viewBox="0 0 120 40"
      fill="none"
      aria-hidden="true"
    >
      <path
        className="drawn-arrow-line"
        d="M4 24 C 30 6, 70 4, 108 20"
        pathLength={1}
      />
      <path
        className="drawn-arrow-head"
        d="M95 9 L 110 21 L 93 28"
        pathLength={1}
      />
    </svg>
  );
}

function initialCases() {
  const embedded = document.getElementById("demo-data");
  if (!embedded)
    return {
      embedded: false,
      cases: [] as DemoCase[],
      stories: [] as DemoStory[],
      error: "",
    };
  try {
    return {
      embedded: true,
      ...readDemo(JSON.parse(embedded.textContent || "")),
      error: "",
    };
  } catch {
    return {
      embedded: true,
      cases: [] as DemoCase[],
      stories: [] as DemoStory[],
      error: "作品资料暂时无法读取，请刷新后重试。",
    };
  }
}

/** "两种 / 三种 …" — small counts read as words, larger ones as digits. */
function countLabel(count: number) {
  const words = ["一", "两", "三", "四", "五", "六", "七", "八", "九", "十"];
  return words[Math.max(1, count) - 1] ?? String(count);
}

export function DemoApp() {
  const [initial] = useState(initialCases);
  const [cases, setCases] = useState<DemoCase[]>(initial.cases);
  const [stories, setStories] = useState<DemoStory[]>(initial.stories);
  const [error, setError] = useState(initial.error);
  const [caseId, setCaseId] = useState("");
  const [photoId, setPhotoId] = useState("");
  const [heroPhotoId, setHeroPhotoId] = useState("");
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [feedback, setFeedback] = useState("");
  const [fullscreen, setFullscreen] = useState(false);
  const [playbackRequested, setPlaybackRequested] = useState(false);
  const warmedImages = useRef(new Map<string, HTMLImageElement>());
  const video = useRef<HTMLVideoElement>(null);
  const player = useRef<HTMLDivElement>(null);
  const watch = useRef<HTMLElement>(null);
  const trace = useRef<HTMLElement>(null);
  const hero = useRef<HTMLElement>(null);
  const pendingSeek = useRef<number | undefined>(undefined);
  const clipEnd = useRef<number | undefined>(undefined);
  const header = useRef<HTMLElement>(null);
  const chain = useRef<HTMLDivElement>(null);
  const lastTrace = useRef<{ photo?: string; scenes?: string }>({});
  const heroTilt = useTilt<HTMLDivElement>(4);
  const active = cases.find((item) => item.id === caseId) || cases[0];
  const groups = groupCasesByStory(cases, stories);
  const activeGroup =
    groups.find((group) => active && group.cases.includes(active)) ||
    groups[0];
  const styles = activeGroup?.cases || [];
  const photo =
    active?.photos.find((item) => item.id === photoId) || active?.photos.at(-1);
  const linkedScenes = active && photo ? scenesForPhoto(active, photo.id) : [];
  const heroVisible = useViewportVisibility(hero, Boolean(active));
  const heroPhoto = heroVisible
    ? photo
    : active?.photos.find((item) => item.id === heroPhotoId) ||
      active?.photos.at(-1);
  const heroIllustration =
    active && heroPhoto ? scenesForPhoto(active, heroPhoto.id)[0] : undefined;
  const nowScene = active ? sceneAtTime(active, time) : undefined;
  const playerVisible = useNearViewport(player, Boolean(active));
  const videoRequested = playerVisible || playbackRequested;
  const photoSelected = photoId !== "";
  const prefetchImage = (
    src: string,
    srcSet: string | undefined,
    sizes: string,
  ) => {
    const connection = (
      navigator as Navigator & {
        connection?: { saveData?: boolean; effectiveType?: string };
      }
    ).connection;
    if (
      connection?.saveData ||
      /(^|-)2g$/.test(connection?.effectiveType || "") ||
      navigator.onLine === false
    )
      return;
    const key = `${src}|${srcSet || ""}|${sizes}`;
    if (warmedImages.current.has(key)) return;
    const image = new Image();
    image.decoding = "async";
    image.fetchPriority = "low";
    if (srcSet) {
      image.srcset = srcSet;
      image.sizes = sizes;
    }
    warmedImages.current.set(key, image);
    if (warmedImages.current.size > 4)
      warmedImages.current.delete(warmedImages.current.keys().next().value!);
    image.src = src;
  };
  const prefetchSelection = (
    item: DemoCase,
    selectedId?: string,
    context: "hero" | "trace" = "trace",
  ) => {
    const nextPhoto =
      item.photos.find((photo) => photo.id === selectedId) ||
      item.photos.at(-1);
    if (!nextPhoto) return;
    prefetchImage(
      nextPhoto.original,
      nextPhoto.srcSet,
      context === "hero" ? HERO_PHOTO_SIZES : TRACE_PHOTO_SIZES,
    );
    const nextScene = scenesForPhoto(item, nextPhoto.id)[0];
    if (nextScene)
      prefetchImage(
        nextScene.image,
        nextScene.imageSrcSet,
        context === "hero" ? HERO_ART_SIZES : TRACE_ART_SIZES,
      );
  };

  useEffect(() => {
    if (heroVisible && photo) setHeroPhotoId(photo.id);
  }, [heroVisible, photo?.id]);

  // Visual only: condense the glass header and draw the reading progress.
  useEffect(() => {
    const element = header.current;
    if (!element) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const y = window.scrollY || 0;
      const max = document.documentElement.scrollHeight - window.innerHeight;
      element.toggleAttribute("data-condensed", y > 24);
      element.style.setProperty(
        "--progress",
        String(max > 0 ? Math.min(1, Math.max(0, y / max)) : 0),
      );
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      cancelAnimationFrame(frame);
    };
  }, []);

  // Visual only: on first load, scroll the contact sheet to the selected print.
  const stripCentered = useRef(false);
  useEffect(() => {
    if (stripCentered.current || !active) return;
    const strip = trace.current?.querySelector<HTMLElement>(".photo-strip");
    const pressed = strip?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!strip || !pressed || strip.scrollWidth <= strip.clientWidth) return;
    stripCentered.current = true;
    const offset =
      pressed.getBoundingClientRect().left -
      strip.getBoundingClientRect().left +
      strip.scrollLeft;
    strip.scrollLeft = Math.max(
      0,
      offset - (strip.clientWidth - pressed.offsetWidth) / 2,
    );
  }, [active?.id]);

  // Visual only: where the contact sheet scrolls sideways (below the desktop
  // layout), let a vertical mouse wheel move it while it still can scroll.
  useEffect(() => {
    const strip = trace.current?.querySelector<HTMLElement>(".photo-strip");
    if (!strip) return;
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || Math.abs(event.deltaY) <= Math.abs(event.deltaX))
        return;
      const max = strip.scrollWidth - strip.clientWidth;
      if (max <= 1) return;
      const delta = event.deltaMode === 1 ? event.deltaY * 32 : event.deltaY;
      if (
        (delta < 0 && strip.scrollLeft <= 0) ||
        (delta > 0 && strip.scrollLeft >= max - 1)
      )
        return;
      const before = strip.scrollLeft;
      strip.scrollLeft += delta;
      // Only claim the wheel when the strip really moved (scroll-snap can
      // swallow tiny trackpad steps), so the page never feels stuck.
      if (strip.scrollLeft !== before) event.preventDefault();
    };
    strip.addEventListener("wheel", onWheel, { passive: false });
    return () => strip.removeEventListener("wheel", onWheel);
  }, [Boolean(active)]);

  // Visual only: replay photo → sentence → drawing when the selection changes.
  const traceScenes = `${active?.id}:${linkedScenes.map((scene) => scene.id).join(",")}`;
  useEffect(() => {
    const element = chain.current;
    const previous = lastTrace.current;
    lastTrace.current = { photo: photo?.id, scenes: traceScenes };
    if (!element || previous.photo === undefined) return;
    const photoChanged = previous.photo !== photo?.id;
    const scenesChanged = previous.scenes !== traceScenes;
    if (!photoChanged && !scenesChanged) return;
    const wipe = [
      { clipPath: "inset(0 100% 0 0)" },
      { clipPath: "inset(0 0% 0 0)" },
    ];
    const timing = (delay: number, duration = 950): KeyframeAnimationOptions => ({
      duration,
      delay,
      easing: EASE_DRAW,
      fill: "backwards",
    });
    if (photoChanged)
      element
        .querySelectorAll(".trace-photo .selected-image img")
        .forEach((image) => {
          if (canAnimate(image)) image.animate(wipe, timing(0));
        });
    element.querySelectorAll(".trace-story").forEach((story) => {
      if (canAnimate(story))
        story.animate(
          [
            { opacity: 0, transform: "translate3d(0, 18px, 0)" },
            { opacity: 1, transform: "none" },
          ],
          timing(280, 700),
        );
    });
    if (scenesChanged)
      element.querySelectorAll(".trace-art .selected-image img").forEach((art) => {
        if (canAnimate(art)) art.animate(wipe, timing(560, 1100));
      });
  }, [photo?.id, traceScenes]);

  useEffect(() => {
    if (initial.embedded) return;
    const controller = new AbortController();
    fetch("./data/cases.json", { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("作品资料暂时无法读取。");
        return response.json();
      })
      .then((value) => {
        const data = readDemo(value);
        setStories(data.stories);
        setCases(data.cases);
      })
      .catch((reason) => {
        if (!controller.signal.aborted)
          setError(
            reason instanceof Error ? reason.message : "作品资料暂时无法读取。",
          );
      });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    setPlaying(false);
    setPlaybackRequested(false);
    setTime(0);
    setFeedback("");
    pendingSeek.current = undefined;
    clipEnd.current = undefined;
  }, [active?.id]);
  useEffect(() => {
    const update = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);
  // Visual only: on the desktop layout, bring the photo → story chain into
  // view so its redraw is seen (on phones the chain is taller than the screen,
  // so the page stays on the contact sheet).
  const revealChain = () => {
    if (!window.matchMedia?.("(min-width: 851px)").matches) return;
    requestAnimationFrame(() =>
      chain.current?.scrollIntoView?.({
        block: "nearest",
        behavior: prefersReducedMotion() ? "auto" : "smooth",
      }),
    );
  };
  const scrollTo = (target: HTMLElement | null) =>
    target?.scrollIntoView({
      block: "start",
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "auto"
        : "smooth",
    });
  const play = async (from?: number, end?: number) => {
    const element = video.current;
    if (!element) return;
    setFeedback("");
    setPlaybackRequested(true);
    clipEnd.current = end;
    if (from !== undefined) {
      pendingSeek.current = from;
      if (element.readyState >= 1) {
        element.currentTime = from;
        pendingSeek.current = undefined;
      }
      setTime(from);
    }
    try {
      await element.play();
    } catch {
      setFeedback("点击播放器中的播放按钮即可观看。");
    }
  };
  const playWhole = () => {
    scrollTo(watch.current);
    void play(0);
  };
  const playScene = (scene: DemoScene) => {
    if (!active) return;
    const segment = sceneSegment(active, scene);
    scrollTo(watch.current);
    void play(segment.start, sceneLastFrame(active, scene));
  };
  const fullScreen = async () => {
    setFeedback("");
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (player.current?.requestFullscreen)
        await player.current.requestFullscreen();
      else {
        const native = video.current as HTMLVideoElement & {
          webkitEnterFullscreen?: () => void;
        };
        if (native?.webkitEnterFullscreen) native.webkitEnterFullscreen();
        else setFeedback("请使用播放器右下角的全屏按钮。");
      }
    } catch {
      setFeedback("请使用播放器右下角的全屏按钮。");
    }
  };

  const activeIndex = active
    ? Math.max(
        0,
        styles.findIndex((item) => item.id === active.id),
      )
    : 0;
  const nowIndex = active
    ? Math.max(
        0,
        active.scenes.findIndex((scene) => scene.id === nowScene?.id),
      )
    : 0;
  const ambient = (nowScene || active?.scenes[0])?.preview;
  const howPhoto = active?.photos.at(-1);
  const howScene =
    active && howPhoto ? scenesForPhoto(active, howPhoto.id)[0] : undefined;

  return (
    <div className="demo-shell">
      <header ref={header} className="site-header">
        <a className="brand" href="#top">
          <span className="brand-symbol">
            <Icon name="book" size={22} />
          </span>
          <span>
            生活手绘工作室<small>life-sketch</small>
          </span>
        </a>
        <nav aria-label="作品导航">
          <a href="#watch">观看成片</a>
          <a className="nav-extra" href="#playground">
            动手试试
          </a>
          {activeGroup?.story && (
            <a className="nav-extra" href="#process">
              生成过程
            </a>
          )}
          <a href="#photos">照片与故事</a>
        </nav>
        <span className="header-note ls-hand">生活片刻，手绘珍藏</span>
        <span className="header-progress" aria-hidden="true" />
      </header>
      {!active ? (
        <main className="loading-state" role={error ? "alert" : "status"}>
          <span className="loading-sketch ls-sketching" aria-hidden="true" />
          <h1>{error ? "作品暂时无法打开" : "正在打开生活的画册…"}</h1>
          <p>{error || "照片、插画和影片即将呈现。"}</p>
          {error && (
            <button
              className="button primary ls-shine"
              onClick={() => window.location.reload()}
            >
              刷新页面
            </button>
          )}
        </main>
      ) : (
        <main id="top">
          <section ref={hero} className="hero" aria-labelledby="hero-title">
            <FallingLeaves count={12} />
            <svg
              className="hero-doodle"
              viewBox="0 0 600 600"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M300 42 C 470 40, 560 160, 552 306 C 544 452, 430 560, 286 556 C 140 552, 46 446, 50 300 C 54 150, 170 58, 318 60 C 440 64, 520 130, 540 210"
                pathLength={1}
              />
            </svg>
            <div className="hero-copy">
              <span className="eyebrow" {...reveal("up", 0)}>
                A LITTLE LIFE, A LITTLE ART
              </span>
              <h1 id="hero-title">
                <SplitText text="把生活的片刻，" delay={120} />
                <br />
                <SplitText text="画成会动的" delay={420} />
                <span className="hero-accent">
                  <Scribble variant="double" delay={1250}>
                    <SplitText text="故事" delay={640} />
                  </Scribble>
                  <SplitText text="。" delay={720} />
                </span>
              </h1>
              <p className="hero-description" {...reveal("up", 6)}>
                一场散步，一把雨伞，一些舍不得忘记的日常。
                <br className="desktop-break" />
                从生活照片出发，让回忆在纸上慢慢展开。
              </p>
              <div className="hero-actions" {...reveal("up", 8)}>
                <button className="button primary ls-shine" onClick={playWhole}>
                  <Icon name="play" />
                  播放成片
                </button>
                <button
                  className="button secondary"
                  onClick={() => scrollTo(trace.current)}
                >
                  看照片与插画
                  <Icon name="arrow" size={18} />
                </button>
              </div>
              <div className="hero-facts" {...reveal("up", 10)}>
                <span>
                  <b>{active.photos.length}</b> 张生活照片
                </span>
                <span>
                  <b>{active.scenes.length}</b> 页手绘故事
                </span>
                <span>
                  <b>{Number(active.duration.toFixed(1))}</b> 秒 ·{" "}
                  {active.audio ? "配乐短片" : "静音短片"}
                </span>
              </div>
            </div>
            <div className="comparison diary-proof">
              <div className="proof-edition">
                <span>THE EVERYDAY COLLECTION</span>
                <span>生活手绘收藏</span>
              </div>
              {heroPhoto && heroIllustration && (
                <>
                  <div className="hero-book-spread">
                    <div ref={heroTilt} className="hero-tilt ls-tilt">
                      <div className="hero-frame ls-tape">
                        <HeroCompare artKey={heroIllustration.image}>
                          <figure className="hero-original">
                            <img
                              key={heroPhoto.original}
                              src={heroPhoto.original}
                              srcSet={heroPhoto.srcSet}
                              sizes={
                                heroPhoto.srcSet ? HERO_PHOTO_SIZES : undefined
                              }
                              width={heroPhoto.imageWidth || 1080}
                              height={heroPhoto.imageHeight || 1440}
                              alt="生活原照片"
                              loading="eager"
                              fetchPriority="high"
                              draggable={false}
                            />
                            <figcaption>
                              <span>01</span>故事开始的地方
                              <Icon name="book" size={14} />
                            </figcaption>
                          </figure>
                          <button
                            className="hero-illustration"
                            onClick={playWhole}
                            aria-label={`观看${active.styleLabel}完整影片`}
                          >
                            <img
                              key={heroIllustration.image}
                              src={heroIllustration.image}
                              srcSet={heroIllustration.imageSrcSet}
                              sizes={
                                heroIllustration.imageSrcSet
                                  ? HERO_ART_SIZES
                                  : undefined
                              }
                              width={heroIllustration.imageWidth || 1080}
                              height={heroIllustration.imageHeight || 1440}
                              alt={`${active.styleLabel}手绘故事页`}
                              loading="eager"
                              fetchPriority="high"
                              draggable={false}
                            />
                            <span className="hero-film-label">
                              <Icon name="play" size={15} />
                              {seconds(active.duration)} · {active.transitionLabel}
                            </span>
                          </button>
                        </HeroCompare>
                        <span className="hero-handnote ls-hand">
                          从这一刻，到这一页。
                        </span>
                        <span className="ls-sheen" />
                      </div>
                    </div>
                  </div>
                  <div className="proof-footer">
                    <div>
                      {groups.length > 1 && (
                        <div
                          className="story-switch"
                          role="group"
                          aria-label="选择故事"
                        >
                          {groups.map((group) => (
                            <button
                              key={group.id || "default"}
                              aria-pressed={group === activeGroup}
                              onClick={() => {
                                if (group === activeGroup) return;
                                setPhotoId("");
                                setHeroPhotoId("");
                                setCaseId(group.cases[0].id);
                              }}
                            >
                              {group.title}
                            </button>
                          ))}
                        </div>
                      )}
                      <small>
                        {styles.length > 1
                          ? `同一份回忆，${countLabel(styles.length)}种笔触`
                          : `这份回忆的笔触 · ${active.transitionLabel}`}
                      </small>
                      <div
                        className="style-switch"
                        role="group"
                        aria-label="选择作品画风"
                        style={
                          {
                            "--active": activeIndex,
                            "--count": Math.max(1, styles.length),
                          } as CSSProperties
                        }
                      >
                        {styles.map((item) => (
                          <button
                            key={item.id}
                            aria-pressed={active.id === item.id}
                            onPointerEnter={() =>
                              prefetchSelection(item, photo?.id, "hero")
                            }
                            onFocus={() =>
                              prefetchSelection(item, photo?.id, "hero")
                            }
                            onClick={() => {
                              setHeroPhotoId(photo?.id || "");
                              setCaseId(item.id);
                            }}
                          >
                            <strong>{item.styleLabel}</strong>
                          </button>
                        ))}
                      </div>
                      {activeGroup?.story?.credit && (
                        <p className="photo-credit hero-credit">
                          {activeGroup.story.credit}
                        </p>
                      )}
                    </div>
                    <span className="proof-current">
                      {active.scenes.length} 页手绘
                      <br />
                      {seconds(active.duration)}成片
                    </span>
                  </div>
                </>
              )}
            </div>
            <div className="scroll-cue" aria-hidden="true">
              <span>SCROLL</span>
              <i />
            </div>
          </section>

          <div className="how-band" aria-hidden="true">
            <div className="how-ribbon">
              <div className="how-track">
                {[0, 1].map((copy) => (
                  <span key={copy}>
                    {active.scenes.map((scene) => (
                      <span key={scene.id}>
                        {scene.text.replace(/\n/g, "")}
                        <i>✦</i>
                      </span>
                    ))}
                  </span>
                ))}
              </div>
            </div>
            {howPhoto && howScene && (
              <ol className="how-steps">
                <li {...reveal("tilt", 0)}>
                  <span className="how-object how-photo ls-tape">
                    <img
                      src={howPhoto.thumbnail}
                      alt=""
                      width={240}
                      height={320}
                      loading="lazy"
                      decoding="async"
                    />
                  </span>
                  <span className="how-label">
                    <em>01</em>照片
                  </span>
                </li>
                <li className="how-arrow" {...reveal("wipe", 2)}>
                  <DrawnArrow />
                </li>
                <li {...reveal("tilt", 3)}>
                  <span className="how-object how-note ls-hand ls-tape">
                    {howScene.text}
                  </span>
                  <span className="how-label">
                    <em>02</em>故事
                  </span>
                </li>
                <li className="how-arrow" {...reveal("wipe", 5)}>
                  <DrawnArrow />
                </li>
                <li {...reveal("tilt", 6)}>
                  <span className="how-object how-art ls-tape">
                    <img
                      src={howScene.thumbnail || howScene.image}
                      alt=""
                      width={240}
                      height={320}
                      loading="lazy"
                      decoding="async"
                    />
                    <span className="how-play">
                      <Icon name="play" size={16} />
                    </span>
                  </span>
                  <span className="how-label">
                    <em>03</em>手绘成片
                  </span>
                </li>
              </ol>
            )}
          </div>

          <section
            id="watch"
            ref={watch}
            className="watch-section"
            aria-labelledby="watch-title"
          >
            <div className="section-heading">
              <div>
                <span className="section-label" {...reveal("up", 0)}>
                  手绘成片
                </span>
                <h2 id="watch-title">
                  <SplitText text={active.title} />
                </h2>
              </div>
              <div className="work-meta" {...reveal("up", 3)}>
                <span>{active.styleLabel}</span>
                <span>{active.transitionLabel}</span>
                <span>{seconds(active.duration)}</span>
              </div>
            </div>
            <div className="cinema-stage" {...reveal("scale", 1)}>
              <div
                className="cinema-glow"
                aria-hidden="true"
                style={
                  ambient ? { backgroundImage: `url("${ambient}")` } : undefined
                }
              />
              <div ref={player} className="cinema">
                <video
                  ref={video}
                  key={active.id}
                  controls
                  playsInline
                  preload={videoRequested ? "metadata" : "none"}
                  src={active.video}
                  poster={videoRequested ? active.scenes[0].image : undefined}
                  aria-label={`${active.title} · ${active.audio ? "配乐成片" : "静音成片"}`}
                  onPlay={() => {
                    setPlaying(true);
                    setPlaybackRequested(true);
                  }}
                  onPause={() => setPlaying(false)}
                  onEnded={() => setPlaying(false)}
                  onLoadedMetadata={() => {
                    if (video.current && pendingSeek.current !== undefined) {
                      video.current.currentTime = pendingSeek.current;
                      pendingSeek.current = undefined;
                    }
                  }}
                  onTimeUpdate={(event) => {
                    const element = event.currentTarget;
                    if (
                      clipEnd.current !== undefined &&
                      element.currentTime >= clipEnd.current
                    ) {
                      const lastFrame = clipEnd.current;
                      clipEnd.current = undefined;
                      element.pause();
                      element.currentTime = lastFrame;
                      setTime(lastFrame);
                    } else setTime(element.currentTime);
                  }}
                  onError={() =>
                    setFeedback("影片暂时无法播放，可以尝试下载后查看。")
                  }
                />
              </div>
              <div
                className="cinema-progress"
                aria-hidden="true"
                style={
                  {
                    "--t": active.duration
                      ? Math.min(1, Math.max(0, time / active.duration))
                      : 0,
                  } as CSSProperties
                }
              >
                {active.scenes.map((scene, index) => {
                  const segment = sceneSegment(active, scene);
                  return (
                    <i
                      key={scene.id}
                      data-on={index === nowIndex ? "" : undefined}
                      style={{ flexGrow: Math.max(0.1, segment.end - segment.start) }}
                    />
                  );
                })}
              </div>
            </div>
            <div className="playbar">
              <div className="player-actions">
                <button
                  className="button primary ls-shine"
                  onClick={() =>
                    playing ? video.current?.pause() : playWhole()
                  }
                >
                  <Icon name={playing ? "pause" : "play"} />
                  {playing ? "暂停" : "播放成片"}
                </button>
                <button
                  className="button secondary"
                  onClick={() => void fullScreen()}
                >
                  <Icon name="full" />
                  {fullscreen ? "退出全屏" : "全屏放映"}
                </button>
                <a
                  className="button secondary"
                  href={active.video}
                  download={`life-sketch-${active.id}.mp4`}
                >
                  <Icon name="download" />
                  下载 MP4
                </a>
              </div>
              <p className="playback-time">
                第{" "}
                {Math.max(
                  1,
                  active.scenes.findIndex(
                    (scene) => scene.id === nowScene?.id,
                  ) + 1,
                )}{" "}
                页<span>·</span>
                {time.toFixed(1)} / {active.duration.toFixed(1)} 秒
                <span>·</span>
                {active.audio ? "配乐" : "静音"}
              </p>
            </div>
            {feedback && (
              <p className="player-feedback" role="status">
                {feedback}
              </p>
            )}
            <div
              className="scene-strip"
              aria-label="选择影片页面"
              {...reveal("up", 4)}
            >
              {active.scenes.map((scene, index) => (
                <button
                  key={scene.id}
                  aria-pressed={nowScene?.id === scene.id}
                  onClick={() => playScene(scene)}
                >
                  <ProgressiveThumbnail
                    src={scene.thumbnail || scene.image}
                    preview={scene.preview}
                    alt={`第 ${index + 1} 页插画`}
                  />
                  <span>
                    <strong>第 {index + 1} 页</strong>
                    <small>{scene.text.replace(/\n/g, "")}</small>
                  </span>
                  <Icon name="play" size={16} />
                </button>
              ))}
            </div>
          </section>

          <Playground item={active} />

          {activeGroup?.story && (
            <ProcessReplay
              key={activeGroup.story.id}
              story={activeGroup.story}
              item={active}
            />
          )}

          <section
            id="photos"
            ref={trace}
            className="trace-section"
            aria-labelledby="trace-title"
          >
            <div className="section-heading">
              <div>
                <span className="section-label" {...reveal("up", 0)}>
                  从照片到故事
                </span>
                <h2 id="trace-title">
                  <SplitText text="每一张照片，都有它的位置。" />
                </h2>
                <p {...reveal("up", 4)}>
                  点选照片，看看它成为了哪一句故事、哪一页插画。
                </p>
              </div>
              <span className="trace-count" {...reveal("up", 5)}>
                {active.photos.length} 张照片 · {active.scenes.length} 页故事
              </span>
            </div>
            <div className="contact-sheet" {...reveal("up", 2)}>
              <div className="photo-strip" aria-label="选择要查看的生活照片">
                {active.photos.map((item, index) => (
                  <button
                    key={item.id}
                    aria-label={`查看原照片 ${index + 1}`}
                    aria-pressed={photo?.id === item.id}
                    onPointerEnter={() => prefetchSelection(active, item.id)}
                    onPointerDown={() => prefetchSelection(active, item.id)}
                    onFocus={() => prefetchSelection(active, item.id)}
                    onClick={() => {
                      setPhotoId(item.id);
                      revealChain();
                    }}
                    style={
                      {
                        "--r": `${[-2.2, 1.6, -0.8, 2.4, -1.8, 0.9, -2.6, 1.4, -1.1][index % 9]}deg`,
                      } as CSSProperties
                    }
                  >
                    <ProgressiveThumbnail
                      src={item.thumbnail}
                      preview={item.preview}
                      alt={`原照片 ${index + 1}`}
                    />
                    <span>照片 {String(index + 1).padStart(2, "0")}</span>
                  </button>
                ))}
              </div>
            </div>
            {photo && (
              <div ref={chain} className="trace-chain" {...reveal("up", 1)}>
                <figure className="trace-photo">
                  <span className="trace-step">
                    原照片 {active.photos.indexOf(photo) + 1}
                  </span>
                  <SelectedImage
                    src={photo.original}
                    preview={photo.preview || photo.thumbnail}
                    alt={`选中的原照片 ${active.photos.indexOf(photo) + 1}`}
                    label="原照片"
                    srcSet={photo.srcSet}
                    sizes={TRACE_PHOTO_SIZES}
                    width={photo.imageWidth}
                    height={photo.imageHeight}
                    eager={photoSelected}
                    natural
                  />
                  <DrawnArrow key={`a:${photo.id}`} className="trace-arrow" />
                </figure>
                <div className="trace-results">
                  {linkedScenes.map((scene) => (
                    <article className="trace-result" key={scene.id}>
                      <div className="trace-story">
                        <span className="trace-step">
                          故事句 · 第 {active.scenes.indexOf(scene) + 1} 页
                        </span>
                        <blockquote>{scene.text}</blockquote>
                        {scene.photoIds.length > 1 && (
                          <p className="trace-association-note">
                            照片{" "}
                            {active.photos
                              .map((item, index) =>
                                scene.photoIds.includes(item.id)
                                  ? index + 1
                                  : undefined,
                              )
                              .filter((index) => index !== undefined)
                              .join("、")}{" "}
                            共用第 {active.scenes.indexOf(scene) + 1} 页插画。
                          </p>
                        )}
                        <button
                          className="button text-button"
                          onClick={() => playScene(scene)}
                        >
                          播放对应影片片段
                          <Icon name="arrow" size={18} />
                        </button>
                        <DrawnArrow
                          key={`b:${photo.id}:${active.id}`}
                          className="trace-arrow is-second"
                        />
                      </div>
                      <figure className="trace-art">
                        <span className="trace-step">
                          {active.styleLabel}插画
                        </span>
                        <SelectedImage
                          src={scene.image}
                          preview={scene.preview || scene.thumbnail}
                          alt={`照片对应的第 ${active.scenes.indexOf(scene) + 1} 页插画`}
                          label="插画"
                          srcSet={scene.imageSrcSet}
                          sizes={TRACE_ART_SIZES}
                          width={scene.imageWidth}
                          height={scene.imageHeight}
                          eager={photoSelected}
                        />
                      </figure>
                    </article>
                  ))}
                  {!linkedScenes.length && <p>这张照片没有对应的影片页面。</p>}
                </div>
              </div>
            )}
            {activeGroup?.story?.credit && (
              <p className="photo-credit trace-credit">
                {activeGroup.story.credit}
              </p>
            )}
          </section>
        </main>
      )}
      <footer>
        <span>生活手绘工作室 · life-sketch</span>
        <p>把平凡的日常，留成值得回看的故事。</p>
      </footer>
    </div>
  );
}

const root = document.getElementById("root");
if (root) {
  document.body.classList.add("ls-grain");
  initReveal();
}
if (root)
  createRoot(root).render(
    <StrictMode>
      <DemoApp />
    </StrictMode>,
  );
