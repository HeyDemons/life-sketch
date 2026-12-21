/**
 * Shared motion kit for the studio (app/) and the public demo (demo/).
 * Styles live in app/theme.css.
 *
 * - initReveal(): one global IntersectionObserver + MutationObserver that marks
 *   every [data-reveal] / .ls-split / .ls-scribble element with [data-shown]
 *   the first time it enters the viewport. Call once from an entry file only
 *   (never from components) so unit tests rendering components are unaffected.
 * - SplitText, Scribble, CompareSlider, FallingLeaves, useTilt.
 */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";

const REVEAL_SELECTOR = "[data-reveal], .ls-split, .ls-scribble";

export function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

let revealStarted = false;
/** Start the global scroll-reveal system. Safe to call more than once. */
export function initReveal() {
  if (revealStarted || typeof window === "undefined") return;
  revealStarted = true;
  if (
    prefersReducedMotion() ||
    typeof IntersectionObserver === "undefined" ||
    typeof MutationObserver === "undefined"
  )
    return; // everything stays visible
  const root = document.documentElement;
  const show = (el: Element) => {
    el.setAttribute("data-shown", "");
    io.unobserve(el);
  };
  const io = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) if (entry.isIntersecting) show(entry.target);
    },
    { rootMargin: "0px 0px -6% 0px", threshold: 0.08 },
  );
  const scan = (node: ParentNode) => {
    node.querySelectorAll(REVEAL_SELECTOR).forEach((el) => {
      if (!el.hasAttribute("data-shown")) io.observe(el);
    });
  };
  root.classList.add("motion-ready");
  scan(document);
  new MutationObserver((records) => {
    for (const record of records)
      record.addedNodes.forEach((node) => {
        if (!(node instanceof Element)) return;
        if (node.matches(REVEAL_SELECTOR) && !node.hasAttribute("data-shown"))
          io.observe(node);
        scan(node);
      });
  }).observe(document.body, { childList: true, subtree: true });
  // Hidden tabs / headless full-page captures never intersect: reveal anything
  // already scrolled past so nothing remains invisible above the viewport.
  window.addEventListener(
    "scroll",
    () => {
      document
        .querySelectorAll(
          ".motion-ready [data-reveal]:not([data-shown]), .motion-ready .ls-split:not([data-shown]), .motion-ready .ls-scribble:not([data-shown])",
        )
        .forEach((el) => {
          if (el.getBoundingClientRect().bottom < 0) show(el);
        });
    },
    { passive: true },
  );
}

/** Convenience: spread onto an element to give it a reveal variant + index. */
export function reveal(
  variant:
    | "up"
    | "fade"
    | "scale"
    | "left"
    | "right"
    | "wipe"
    | "flip"
    | "tilt" = "up",
  index = 0,
  style?: CSSProperties,
) {
  return {
    "data-reveal": variant,
    style: { ...style, "--i": index } as CSSProperties,
  };
}

/**
 * Per-character ink-in heading text. Keeps the full string in one text node
 * (visually hidden) so getByText / accessible names still work.
 */
export function SplitText({
  text,
  delay = 0,
  className = "",
}: {
  text: string;
  delay?: number;
  className?: string;
}) {
  const chars = Array.from(text);
  return (
    <span
      className={`ls-split ${className}`}
      style={{ "--split-delay": `${delay}ms` } as CSSProperties}
    >
      <span className="ls-sr">{text}</span>
      <span aria-hidden="true">
        {chars.map((char, index) => (
          <span key={index} style={{ "--ci": index } as CSSProperties}>
            {char}
          </span>
        ))}
      </span>
    </span>
  );
}

/** Hand-drawn underline that draws itself when scrolled into view. */
export function Scribble({
  children,
  delay = 350,
  variant = "underline",
  className = "",
}: {
  children: ReactNode;
  delay?: number;
  variant?: "underline" | "double" | "wave";
  className?: string;
}) {
  const d =
    variant === "double"
      ? "M2 7 C 30 3, 70 3, 98 6 M8 11 C 35 8, 65 8, 94 10"
      : variant === "wave"
        ? "M2 7 C 12 2, 22 12, 32 7 S 52 2, 62 7 S 82 12, 98 6"
        : "M2 8 C 22 3, 48 4, 70 6 S 92 9, 98 4";
  return (
    <span
      className={`ls-scribble ${className}`}
      style={{ "--scribble-delay": `${delay}ms` } as CSSProperties}
    >
      {children}
      <svg viewBox="0 0 100 14" preserveAspectRatio="none" aria-hidden="true">
        <path d={d} pathLength={1} />
      </svg>
    </span>
  );
}

/** Pointer-follow 3D tilt. Returns a ref for an element with class ls-tilt. */
export function useTilt<T extends HTMLElement>(max = 6) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || prefersReducedMotion()) return;
    if (
      typeof window.matchMedia === "function" &&
      !window.matchMedia("(hover: hover) and (pointer: fine)").matches
    )
      return;
    let frame = 0;
    const move = (event: PointerEvent) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const r = el.getBoundingClientRect();
        const x = (event.clientX - r.left) / r.width;
        const y = (event.clientY - r.top) / r.height;
        el.style.setProperty("--ry", `${(x - 0.5) * max * 2}deg`);
        el.style.setProperty("--rx", `${(0.5 - y) * max * 2}deg`);
        el.style.setProperty("--mx", `${x * 100}%`);
        el.style.setProperty("--my", `${y * 100}%`);
        el.setAttribute("data-tilting", "");
      });
    };
    const leave = () => {
      cancelAnimationFrame(frame);
      el.style.setProperty("--rx", "0deg");
      el.style.setProperty("--ry", "0deg");
      el.removeAttribute("data-tilting");
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerleave", leave);
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerleave", leave);
    };
  }, [max]);
  return ref;
}

/**
 * Drag / keyboard comparison between a real photo (before) and the drawing
 * (after). On first view it sweeps from photo to drawing once.
 */
export function CompareSlider({
  before,
  after,
  beforeAlt,
  afterAlt,
  beforeLabel = "照片",
  afterLabel = "手绘",
  initial = 50,
  intro = true,
  className = "",
  style,
  beforeFit = "cover",
  afterFit = "cover",
}: {
  before: string;
  after: string;
  beforeAlt: string;
  afterAlt: string;
  beforeLabel?: string;
  afterLabel?: string;
  initial?: number;
  intro?: boolean;
  className?: string;
  style?: CSSProperties;
  beforeFit?: "cover" | "contain";
  afterFit?: "cover" | "contain";
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState(intro && !prefersReducedMotion() ? 100 : initial);
  const [animating, setAnimating] = useState(false);
  const dragging = useRef(false);
  const touched = useRef(false);

  // Intro sweep: photo first, then the drawing wipes in to `initial`.
  useEffect(() => {
    if (!intro || prefersReducedMotion()) return;
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setPos(initial);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        io.disconnect();
        timer = setTimeout(() => {
          if (touched.current) return;
          setAnimating(true);
          setPos(initial);
          timer = setTimeout(() => setAnimating(false), 1500);
        }, 450);
      },
      { threshold: 0.35 },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      if (timer) clearTimeout(timer);
    };
  }, [intro, initial]);

  const update = useCallback((clientX: number) => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const next = Math.min(100, Math.max(0, ((clientX - r.left) / r.width) * 100));
    setPos(next);
  }, []);
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    touched.current = true;
    dragging.current = true;
    setAnimating(false);
    event.currentTarget.setPointerCapture?.(event.pointerId);
    update(event.clientX);
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragging.current) update(event.clientX);
  };
  const onPointerUp = () => {
    dragging.current = false;
  };
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 10 : 4;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      touched.current = true;
      setAnimating(false);
      setPos((p) =>
        Math.min(100, Math.max(0, p + (event.key === "ArrowLeft" ? -step : step))),
      );
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      setPos(event.key === "Home" ? 0 : 100);
    }
  };
  return (
    <div
      ref={ref}
      className={`ls-compare ${className}`}
      style={{ ...style, "--pos": `${pos}%` } as CSSProperties}
      data-animating={animating ? "" : undefined}
      role="slider"
      tabIndex={0}
      aria-label={`拖动对比${beforeLabel}与${afterLabel}`}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pos)}
      aria-valuetext={`${afterLabel} ${Math.round(100 - pos)}%`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onKeyDown={onKeyDown}
    >
      <img
        src={before}
        alt={beforeAlt}
        draggable={false}
        style={{ objectFit: beforeFit }}
      />
      <img
        className="ls-compare-after"
        src={after}
        alt={afterAlt}
        draggable={false}
        style={{ objectFit: afterFit }}
      />
      <span className="ls-compare-tag before" style={{ opacity: pos < 12 ? 0 : 1 }}>
        {beforeLabel}
      </span>
      <span className="ls-compare-tag after" style={{ opacity: pos > 88 ? 0 : 1 }}>
        {afterLabel}
      </span>
      <span className="ls-compare-handle" aria-hidden="true">
        <span className="ls-compare-knob">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="m9 6-6 6 6 6M15 6l6 6-6 6" />
          </svg>
        </span>
      </span>
    </div>
  );
}

const LEAF_PATH =
  "M12 2c1 3 4 3 6 2-1 2 0 4 2 5-2 1-3 3-2 5-2-1-4 0-5 2l-1 6-1-6c-1-2-3-3-5-2 1-2 0-4-2-5 2-1 3-3 2-5 2 1 5 1 6-2Z";
/** Decorative autumn leaves drifting down (matches the sample story). */
export function FallingLeaves({ count = 9 }: { count?: number }) {
  const colors = ["#e08a2e", "#c0714f", "#d9a441", "#b8562f", "#e6a04a"];
  return (
    <div className="ls-leaves" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => {
        // deterministic pseudo-random spread
        const r = (n: number) => ((i * 9301 + n * 49297) % 233280) / 233280;
        return (
          <i
            key={i}
            style={
              {
                "--x": `${Math.round(r(1) * 100)}%`,
                "--s": `${12 + Math.round(r(2) * 14)}px`,
                "--d": `${13 + Math.round(r(3) * 12)}s`,
                "--delay": `${-Math.round(r(4) * 20)}s`,
                "--fall-x": `${Math.round((r(5) - 0.5) * 220)}px`,
                "--fall-r": `${Math.round(r(6) * 720) - 360}deg`,
                "--c": colors[i % colors.length],
              } as CSSProperties
            }
          >
            <svg viewBox="0 0 24 24" fill="currentColor">
              <path d={LEAF_PATH} />
            </svg>
          </i>
        );
      })}
    </div>
  );
}
