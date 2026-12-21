import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  replayPhaseAt,
  replayPlan,
  revealProgress,
  typed,
  TREATMENT_FILTER,
  type DemoCase,
  type DemoStory,
  type ReplayPhaseKey,
} from "./model";
import { prefersReducedMotion, reveal, SplitText, Scribble } from "../app/motion";

const STEPS: { key: ReplayPhaseKey; label: string; hint: string }[] = [
  { key: "observe", label: "看懂照片", hint: "逐张记下看见的和不确定的" },
  { key: "story", label: "写下故事", hint: "只用照片里有的内容" },
  { key: "board", label: "安排分镜", hint: "每页一句话、一幅画面" },
  { key: "pages", label: "逐页绘制", hint: "从左到右，一层层画出来" },
];
const PAGE_SIZES = "(max-width: 640px) 44vw, (max-width: 1180px) 20vw, 240px";
const chars = (value: string) => Array.from(value).length;

function Caret({ on }: { on: boolean }) {
  return on ? <i className="rp-caret" aria-hidden="true" /> : null;
}

/**
 * "生成过程回放": replays the real, frozen process data of a story — photo
 * observations typing in, the story writing itself, storyboard cards being
 * dealt and finally the pages drawing in. Text only; images are the ones
 * already published for the cases.
 */
/** One photo's notes; also used, hidden, to reserve the longest note's height. */
function NoteLines({
  visible,
  uncertain,
  hasUncertain = Boolean(uncertain),
  caretVisible = false,
  caretUncertain = false,
}: {
  visible: string;
  uncertain: string;
  hasUncertain?: boolean;
  caretVisible?: boolean;
  caretUncertain?: boolean;
}) {
  return (
    <>
      <p className="rp-note-label">看见</p>
      <p className="rp-note-text">
        {visible}
        <Caret on={caretVisible} />
      </p>
      {hasUncertain && (
        <>
          <p className="rp-note-label is-uncertain">不确定</p>
          <p className="rp-note-text is-uncertain">
            {uncertain}
            <Caret on={caretUncertain} />
          </p>
        </>
      )}
    </>
  );
}

export function ProcessReplay({ story, item }: { story: DemoStory; item: DemoCase }) {
  const section = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const plan = useMemo(() => replayPlan(story, item.scenes.length), [story, item.scenes.length]);
  const [time, setTime] = useState(plan.total);
  const [playing, setPlaying] = useState(false);
  // Without IntersectionObserver nothing autoplays, but buttons still work.
  const [inView, setInView] = useState(typeof IntersectionObserver === "undefined");
  const [near, setNear] = useState(typeof IntersectionObserver === "undefined");
  const timeRef = useRef(time);
  timeRef.current = time;
  const autoplayed = useRef(false);

  useEffect(() => {
    const element = section.current;
    const screen = stage.current;
    if (!element || !screen || typeof IntersectionObserver === "undefined") return;
    // Images start loading as soon as the section touches the viewport, but
    // playback waits until the replay stage itself is a third visible, so a
    // phone visitor does not miss the first photos above the fold line.
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.target === element && entry.isIntersecting) setNear(true);
          if (entry.target === screen) setInView(entry.isIntersecting && entry.intersectionRatio >= 0.3);
        }
      },
      { threshold: [0, 0.3] },
    );
    observer.observe(element);
    observer.observe(screen);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (
      !inView ||
      autoplayed.current ||
      prefersReducedMotion() ||
      typeof IntersectionObserver === "undefined"
    )
      return;
    autoplayed.current = true;
    setTime(0);
    setPlaying(true);
  }, [inView]);
  useEffect(() => {
    if (!playing || !inView) return;
    let frame = 0;
    let last = 0;
    let shown = 0;
    const tick = (now: number) => {
      const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
      last = now;
      if (!document.hidden) {
        const next = Math.min(plan.total, timeRef.current + dt);
        timeRef.current = next;
        if (now - shown > 32 || next >= plan.total) {
          shown = now;
          setTime(next);
        }
        if (next >= plan.total) {
          setPlaying(false);
          return;
        }
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, inView, plan.total]);

  const phaseKey = replayPhaseAt(plan, time);
  const phase = plan.phases.find((item) => item.key === phaseKey)!;
  const reduced = prefersReducedMotion();
  const jump = (key: ReplayPhaseKey) => {
    const target = plan.phases.find((item) => item.key === key)!;
    if (reduced) {
      setPlaying(false);
      setTime(target.end - 0.01);
      return;
    }
    autoplayed.current = true;
    setTime(target.start);
    setPlaying(true);
  };
  const toggle = () => {
    autoplayed.current = true;
    if (playing) setPlaying(false);
    else {
      if (time >= plan.total) setTime(0);
      setPlaying(true);
    }
  };
  const done = time >= plan.total;
  const photoById = new Map(item.photos.map((photo) => [photo.id, photo]));
  const photoNumber = new Map(story.photos.map((photo, index) => [photo.id, index + 1]));

  // ---- step panels ----
  const observe = () => {
    const slots = plan.photos;
    const currentIndex = Math.max(
      0,
      slots.findIndex((slot) => time < slot.end),
    );
    const active = slots.findIndex((slot) => time < slot.end) === -1 ? slots.length - 1 : currentIndex;
    const slot = slots[active];
    const note = story.photos[active];
    const local = time - (slot?.start ?? 0);
    const visible = note ? typed(note.visible, local, slot.cps) : "";
    const uncertainStart = note ? chars(note.visible) / slot.cps : 0;
    const uncertain = note ? typed(note.uncertain, local - uncertainStart, slot.cps) : "";
    const typingVisible = note && chars(visible) < chars(note.visible);
    const finished = slots.filter((s) => time >= s.end).length;
    return (
      <div className="rp-observe">
        <ol className="rp-contact" aria-hidden="true">
          {story.photos.map((photo, index) => {
            const source = photoById.get(photo.id);
            const state = index < active || time >= slots[index].end ? "done" : index === active ? "now" : "next";
            return (
              <li key={photo.id} data-state={state} style={{ "--i": index } as CSSProperties}>
                {source && (
                  <img src={source.thumbnail} alt="" width={240} height={320} loading="lazy" decoding="async" />
                )}
                <span>{String(index + 1).padStart(2, "0")}</span>
                {state === "done" && (
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M5 12.5 10 17 19 7" pathLength={1} />
                  </svg>
                )}
              </li>
            );
          })}
        </ol>
        {note && (
          <article className="rp-notebook" aria-hidden="true">
            <header>
              <span className="ls-hand">照片 {String(active + 1).padStart(2, "0")}</span>
              <small>
                已读 {finished} / {slots.length}
              </small>
            </header>
            <div className="rp-note-body">
              {story.photos.map((ghost) => (
                <div key={ghost.id} className="rp-note-ghost">
                  <NoteLines visible={ghost.visible} uncertain={ghost.uncertain} caretVisible caretUncertain />
                </div>
              ))}
              <div>
                <NoteLines
                  visible={visible}
                  uncertain={note.uncertain ? uncertain : ""}
                  hasUncertain={Boolean(note.uncertain)}
                  caretVisible={Boolean(typingVisible)}
                  caretUncertain={!typingVisible && chars(uncertain) < chars(note.uncertain)}
                />
              </div>
            </div>
          </article>
        )}
      </div>
    );
  };
  const storyPanel = () => {
    const s = plan.story;
    const title = typed(story.title, time - s.title, s.titleCps);
    const summary = typed(story.summary, time - s.summary, s.summaryCps);
    const body = typed(story.body, time - s.body, s.bodyCps);
    const at = time < s.summary ? "title" : time < s.body ? "summary" : "body";
    return (
      <article className="rp-story" aria-hidden="true">
        <span className="rp-story-tag ls-hand">故事草稿</span>
        <h3>
          {title}
          <Caret on={at === "title"} />
        </h3>
        {story.summary && (
          <p className="rp-summary ls-hand">
            {summary}
            <Caret on={at === "summary"} />
          </p>
        )}
        <p className="rp-body">
          {body}
          <Caret on={at === "body" && chars(body) < chars(story.body)} />
        </p>
      </article>
    );
  };
  const board = () => (
    <ol className="rp-board" aria-hidden="true">
      {story.scenes.map((scene, index) => {
        const dealt = time >= plan.board.start + index * plan.board.gap;
        return (
          <li
            key={scene.id}
            data-dealt={dealt ? "" : undefined}
            style={{ "--i": index, "--r": `${[-2.4, 1.6, -1.2, 2.2, -1.8, 1.1][index % 6]}deg` } as CSSProperties}
          >
            <span className="rp-card-page">第 {index + 1} 页</span>
            <p className="rp-card-text ls-hand">{scene.text}</p>
            {scene.visual && <p className="rp-card-visual">{scene.visual}</p>}
            <span className="rp-card-photos">
              {scene.photoIds.map((id) => {
                const source = photoById.get(id);
                return source ? (
                  <span key={id}>
                    <img src={source.thumbnail} alt="" width={240} height={320} loading="lazy" decoding="async" />
                    <small>{String(photoNumber.get(id) || 0).padStart(2, "0")}</small>
                  </span>
                ) : null;
              })}
            </span>
          </li>
        );
      })}
    </ol>
  );
  const pages = () => (
    <ol className="rp-pages" aria-hidden="true">
      {item.scenes.map((scene, index) => {
        const start = plan.pages.start + index * plan.pages.gap;
        const draw = plan.pages.draw;
        const bw = revealProgress(time, start, draw * 0.55);
        const color = revealProgress(time, start + draw * 0.42, draw * 0.58);
        const image = (filter: string, progress: number, key: string) => (
          <img
            key={key}
            src={near ? scene.image : scene.preview || scene.thumbnail}
            srcSet={near ? scene.imageSrcSet : undefined}
            sizes={near && scene.imageSrcSet ? PAGE_SIZES : undefined}
            alt=""
            width={scene.imageWidth || 960}
            height={scene.imageHeight || 1280}
            decoding="async"
            style={{ filter, clipPath: `inset(0 ${(100 - progress * 100).toFixed(2)}% 0 0)` }}
          />
        );
        return (
          <li key={scene.id} style={{ "--i": index } as CSSProperties} data-done={color >= 1 ? "" : undefined}>
            <span className="rp-page-paper">
              {image(TREATMENT_FILTER.bw, bw, "bw")}
              {image(TREATMENT_FILTER.color, color, "color")}
              <i className="rp-pencil" style={{ left: `${(color > 0 ? color : bw) * 100}%`, opacity: bw > 0 && color < 1 ? 1 : 0 }} />
            </span>
            <small>第 {index + 1} 页</small>
          </li>
        );
      })}
    </ol>
  );

  const panel =
    phaseKey === "observe" ? observe() : phaseKey === "story" ? storyPanel() : phaseKey === "board" ? board() : pages();

  return (
    <section ref={section} id="process" className="process-section" aria-labelledby="process-title">
      <div className="section-heading">
        <div>
          <span className="section-label" {...reveal("up", 0)}>
            生成过程回放
          </span>
          <h2 id="process-title">
            <SplitText text={`从 ${story.photos.length} 张照片，`} />
            <br />
            <span>
              到{" "}
              <Scribble variant="underline" delay={500}>
                {`${item.scenes.length} 页`}
              </Scribble>
              手绘。
            </span>
          </h2>
          <p {...reveal("up", 3)}>
            这是这本画册当时真实留下的过程记录：照片观察、故事、分镜，按顺序重新播放一遍。
          </p>
          {story.credit && <p className="photo-credit rp-credit">{story.credit}</p>}
        </div>
      </div>
      <div className="rp-shell" {...reveal("up", 2)}>
        <div className="rp-steps" role="group" aria-label="选择回放步骤">
          {STEPS.map((step, index) => {
            const range = plan.phases.find((item) => item.key === step.key)!;
            const fill = Math.min(1, Math.max(0, (time - range.start) / (range.end - range.start)));
            return (
              <button
                key={step.key}
                aria-pressed={phaseKey === step.key}
                onClick={() => jump(step.key)}
                style={{ "--fill": fill } as CSSProperties}
              >
                <em>{String(index + 1).padStart(2, "0")}</em>
                <span>
                  <strong>{step.label}</strong>
                  <small>{step.hint}</small>
                </span>
              </button>
            );
          })}
        </div>
        <div ref={stage} className="rp-stage" data-phase={phaseKey}>
          <div className="rp-panel" key={phaseKey}>
            {panel}
          </div>
          <div className="rp-bar">
            <button className="button primary ls-shine" onClick={toggle}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                {playing ? <path d="M8 5v14M16 5v14" /> : done ? <path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4h4" /> : <path d="m9 5 11 7-11 7Z" />}
              </svg>
              {playing ? "暂停回放" : done ? "再看一遍" : "继续回放"}
            </button>
            <span className="rp-time" aria-hidden="true">
              <i style={{ transform: `scaleX(${plan.total ? time / plan.total : 1})` }} />
            </span>
            <span className="rp-phase-note ls-hand" aria-hidden="true">
              {STEPS.find((step) => step.key === phase.key)?.hint}
            </span>
          </div>
        </div>
      </div>
      <div className="ls-sr">
        <h3>照片观察</h3>
        <ol>
          {story.photos.map((photo, index) => (
            <li key={photo.id}>
              照片 {index + 1}：看见：{photo.visible}
              {photo.uncertain ? ` 不确定：${photo.uncertain}` : ""}
            </li>
          ))}
        </ol>
        <h3>故事：{story.title}</h3>
        {story.summary && <p>{story.summary}</p>}
        <p>{story.body}</p>
        <h3>分镜</h3>
        <ol>
          {story.scenes.map((scene, index) => (
            <li key={scene.id}>
              第 {index + 1} 页：{scene.text.replace(/\n/g, "")}。画面：{scene.visual}
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
