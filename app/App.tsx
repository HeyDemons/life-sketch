import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import type { Project } from "../studio/types";
import { mediaUrl, request, requestWithProgress } from "./api";
import { Icon, Button, Field, Dialog } from "./ui";
import type { Style, Configuration, Phase, Action } from "./types";
import { currentVideo, projectStatus, projectVariant } from "./project-state";
import {
  confirmDraftNavigation,
  readWorkspaceSession,
  saveWorkspaceSession,
} from "./drafts";
import { BoardStage } from "./BoardStage";
import { ScreenStage } from "./ScreenStage";
import { HomeShowcase, ShowcaseBrowser } from "./Showcase";
import { SplitText, prefersReducedMotion } from "./motion";
import { JobBanner, ChangeNotice } from "./JobBanner";
import { PhotoStage } from "./PhotoStage";
import { StoryStage } from "./StoryStage";
import { ImagesStage } from "./ImagesStage";
import { AutopilotToggle } from "./Autopilot";

/** Hand-drawn wavy path behind the stepper (viewBox 0 0 1000 24). */
const STEP_PATH =
  "M0 12 C 60 6, 130 18, 250 12 S 420 5, 500 12 S 660 19, 750 12 S 930 6, 1000 12";

const phaseLabels: { id: Phase; name: string; detail: string }[] = [
  { id: "photos", name: "生活照片", detail: "收集故事的起点" },
  { id: "story", name: "写下故事", detail: "编辑并确认正文" },
  { id: "board", name: "安排分镜", detail: "每一页画什么" },
  { id: "images", name: "手绘成册", detail: "试画、确认与修正" },
  { id: "screen", name: "放映与导出", detail: "留住这一段生活" },
];

const timestamp = (value: string) =>
  new Date(value).toLocaleDateString("zh-CN", {
    month: "long",
    day: "numeric",
  });
export function App() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [project, setProject] = useState<Project>();
  const [styles, setStyles] = useState<Style[]>([]);
  const [featured, setFeatured] = useState<string[]>([]);
  const [config, setConfig] = useState<Configuration>({});
  const [initialSession] = useState(() => {
    try {
      return readWorkspaceSession(window.localStorage);
    } catch {
      return undefined;
    }
  });
  const [phase, setPhaseState] = useState<Phase>(
    initialSession?.phase || "photos",
  );
  const [homeView, setHomeView] = useState<"home" | "showcase">(
    initialSession?.view || "home",
  );
  const [loaded, setLoaded] = useState(false);
  const [sessionReady, setSessionReady] = useState(false);
  const [focused, setFocused] = useState(false);
  const setPhase = useCallback((next: Phase) => {
    if (confirmDraftNavigation()) {
      setFocused(false);
      setPhaseState(next);
    }
  }, []);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [connection, setConnection] = useState(true);
  const [zoom, setZoom] = useState<{ url: string; title: string }>();
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [newName, setNewName] = useState("");
  const selected = useRef<string | undefined>(undefined);
  const zoomFrom = useRef<DOMRect | null>(null);
  // Last pointer-pressed trigger, so the zoom can grow from the clicked card
  // even where clicking a button does not focus it (Safari / macOS).
  const pointerSource = useRef<{ rect: DOMRect; at: number } | null>(null);
  useEffect(() => {
    const remember = (event: PointerEvent) => {
      const target = event.target as Element | null;
      const trigger = target?.closest?.("button, a, [role='button']");
      if (!trigger) return;
      const source = trigger.querySelector("img") || trigger;
      pointerSource.current = {
        rect: source.getBoundingClientRect(),
        at: Date.now(),
      };
    };
    document.addEventListener("pointerdown", remember, true);
    return () => document.removeEventListener("pointerdown", remember, true);
  }, []);
  const refreshList = useCallback(
    async () => setProjects(await request<Project[]>("/projects")),
    [],
  );
  // Bumped whenever a mutation starts or settles: a poll GET that began
  // before it may carry the pre-mutation project and must not overwrite it.
  const mutations = useRef(0);
  // The upload in flight, cancelled when the user leaves its project (a step
  // switch inside the project lets it finish).
  const upload = useRef<AbortController | undefined>(undefined);
  const cancelUpload = () => {
    upload.current?.abort();
    upload.current = undefined;
  };
  const refresh = useCallback(async () => {
    if (!selected.current) return;
    const id = selected.current;
    const seen = mutations.current;
    const latest = await request<Project>(`/projects/${id}`);
    if (selected.current === id && mutations.current === seen)
      setProject(latest);
  }, []);
  useEffect(() => {
    Promise.all([
      request<Project[]>("/projects"),
      request<Configuration>("/config"),
      request<{ styles: Style[]; featured: string[] }>("/styles"),
    ])
      .then(([items, configuration, catalog]) => {
        setProjects(items);
        setConfig(configuration);
        setStyles(catalog.styles);
        setFeatured(catalog.featured);
        if (initialSession?.projectId) {
          const restored = items.find((p) => p.id === initialSession.projectId);
          if (restored) {
            selected.current = restored.id;
            setProject(restored);
          } else setNotice("上次打开的项目已不存在，已返回作品库。");
        }
        setSessionReady(true);
      })
      .catch((e) => {
        setError(e.message);
        setConnection(false);
      })
      .finally(() => setLoaded(true));
  }, []);
  useEffect(() => {
    if (!sessionReady) return;
    try {
      saveWorkspaceSession(window.localStorage, {
        projectId: project?.id,
        phase,
        view: homeView,
      });
    } catch {
      setNotice("无法记录当前步骤；请保持窗口打开，编辑草稿将单独尝试保存。");
    }
  }, [sessionReady, project?.id, phase, homeView]);
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" });
  }, [project?.id, phase, homeView]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 5000);
    return () => clearTimeout(timer);
  }, [notice]);
  // Poll quickly only while a job runs (or the connection is being retried);
  // otherwise check every 15s and right away when the window comes back.
  const pollFast = project?.job?.status === "running" || !connection;
  useEffect(() => {
    if (!project?.id) return;
    let last = 0;
    const poll = () => {
      last = Date.now();
      refresh()
        .then(() => setConnection(true))
        .catch(() => setConnection(false));
    };
    const timer = setInterval(poll, pollFast ? 1800 : 15000);
    const wake = () => {
      if (document.visibilityState === "hidden") return;
      // focus and visibilitychange usually fire together: refresh once.
      if (Date.now() - last > 1000) poll();
    };
    window.addEventListener("focus", wake);
    document.addEventListener("visibilitychange", wake);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", wake);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [project?.id, pollFast, refresh]);
  useEffect(() => {
    if (!zoom) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") setZoom(undefined);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [zoom]);
  const goHome = (view: "home" | "showcase" = "home") => {
    if (!confirmDraftNavigation()) return;
    cancelUpload();
    selected.current = undefined;
    setProject(undefined);
    setHomeView(view);
    setFocused(false);
  };
  const pick = async (p: Project, preferredPhase?: Phase) => {
    if (!confirmDraftNavigation()) return;
    if (p.id !== selected.current) cancelUpload();
    setFocused(false);
    selected.current = p.id;
    setProject(p);
    setError("");
    setNotice("");
    setPhaseState(
      preferredPhase ||
        (currentVideo(p)
          ? "screen"
          : p.storyboard
            ? "images"
            : p.story
              ? "story"
              : "photos"),
    );
    await refresh().catch((e) => setError(e.message));
  };
  const act: Action = async (suffix, method = "POST", data, options) => {
    if (!selected.current) return;
    if (options?.projectId && options.projectId !== selected.current) return;
    const id = selected.current;
    mutations.current++;
    setPending(true);
    setError("");
    setNotice("");
    try {
      const p = options
        ? await requestWithProgress<Project>(
            `/projects/${id}${suffix}`,
            method,
            data,
            options.onProgress,
            options.onUploaded,
            (upload.current = new AbortController()).signal,
          )
        : await request<Project>(`/projects/${id}${suffix}`, method, data);
      mutations.current++;
      if (selected.current === id) setProject(p);
      await refreshList();
      if (method === "PUT" || method === "PATCH")
        setNotice("修改已保存到项目。");
      return p;
    } catch (e) {
      mutations.current++;
      // A request for a project the user already left (e.g. an aborted
      // upload) should not raise an error on the page they are on now.
      if (selected.current === id) setError((e as Error).message);
      void refresh().catch(() => {});
      return undefined;
    } finally {
      setPending(false);
    }
  };
  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    if (renaming) {
      const saved = await act("", "PATCH", { name: newName.trim() });
      if (saved) {
        setRenaming(false);
        setNewName("");
      }
      return;
    }
    setPending(true);
    setError("");
    try {
      const p = await request<Project>("/projects", "POST", {
        name: newName.trim() || "我的生活手记",
      });
      await refreshList();
      await pick(p);
      setCreating(false);
      setNewName("");
      setPhase("photos");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  };
  const busy = pending || project?.job?.status === "running";
  const textReady = Boolean(config.text?.ready ?? config.text?.configured);
  const imageReady = Boolean(config.image?.ready ?? config.image?.configured);
  const firstReady = Boolean(project?.storyboard?.scenes[0]?.master);

  const openImage = (url: string, title: string) => {
    // Remember where the image came from so the lightbox can grow out of it:
    // a fresh pointer press first, the focused element as keyboard fallback.
    const pressed = pointerSource.current;
    pointerSource.current = null;
    if (pressed && Date.now() - pressed.at < 1000) {
      zoomFrom.current = pressed.rect;
    } else {
      const from = document.activeElement as HTMLElement | null;
      const source =
        from && from !== document.body
          ? from.querySelector?.("img") || from
          : null;
      zoomFrom.current = source?.getBoundingClientRect?.() || null;
    }
    setZoom({ url, title });
  };
  useEffect(() => {
    if (!zoom || prefersReducedMotion()) return;
    const dialog = document.querySelector<HTMLElement>(".image-backdrop");
    const from = zoomFrom.current;
    if (!dialog || typeof dialog.animate !== "function") return;
    const to = dialog.getBoundingClientRect();
    if (!from || !from.width || !to.width) {
      dialog.animate(
        [
          { opacity: 0, transform: "scale(.92)" },
          { opacity: 1, transform: "none" },
        ],
        { duration: 380, easing: "cubic-bezier(.16,1,.3,1)" },
      );
      return;
    }
    const dx = from.left + from.width / 2 - (to.left + to.width / 2);
    const dy = from.top + from.height / 2 - (to.top + to.height / 2);
    const scale = Math.max(0.12, Math.min(1, from.width / to.width));
    dialog.animate(
      [
        {
          opacity: 0.35,
          transform: `translate(${dx}px, ${dy}px) scale(${scale})`,
          borderRadius: "6px",
        },
        { opacity: 1, transform: "none" },
      ],
      { duration: 560, easing: "cubic-bezier(.16,1,.3,1)" },
    );
  }, [zoom]);
  const phaseIndex = Math.max(
    0,
    phaseLabels.findIndex((item) => item.id === phase),
  );
  const navIndex = project ? -1 : homeView === "home" ? 0 : 1;
  const crumb = project
    ? phaseLabels.find((item) => item.id === phase)?.name
    : homeView === "showcase"
      ? "灵感放映室"
      : "我的生活手绘";
  return (
    <div
      className={`studio-shell ${!project ? "home-shell" : "project-shell"} ${focused ? "focus-mode" : ""}`}
    >
      <aside className="sidebar">
        <a
          className="brand"
          href="#"
          onClick={(e) => {
            e.preventDefault();
            goHome();
          }}
        >
          <span className="brand-mark">
            <Icon name="book" size={25} />
            <span className="brand-page" aria-hidden="true" />
          </span>
          <span>
            <strong>生活手绘</strong>
            <small>LIFE SKETCH STUDIO</small>
          </span>
        </a>
        <nav
          className="workspace-nav"
          aria-label="工作室导航"
          data-active={navIndex >= 0 ? "" : undefined}
          style={{ "--nav-index": Math.max(navIndex, 0) } as CSSProperties}
        >
          <span className="nav-indicator" aria-hidden="true" />
          <button
            className={!project && homeView === "home" ? "active" : ""}
            aria-current={!project && homeView === "home" ? "page" : undefined}
            onClick={() => goHome()}
          >
            <Icon name="grid" size={19} />
            作品库<span className="nav-count">{projects.length}</span>
          </button>
          <button
            className={!project && homeView === "showcase" ? "active" : ""}
            aria-current={
              !project && homeView === "showcase" ? "page" : undefined
            }
            onClick={() => goHome("showcase")}
          >
            <Icon name="play" size={19} />
            灵感放映室
          </button>
        </nav>
        <div className="side-heading">
          <span>最近的故事</span>
          <button
            className="icon-button"
            aria-label="新建故事册"
            onClick={() => setCreating(true)}
          >
            <Icon name="plus" size={18} />
          </button>
        </div>
        <div className="project-list">
          {projects.map((p, index) => (
            <button
              key={p.id}
              style={{ "--i": Math.min(index, 8) } as CSSProperties}
              className={`project-link ${p.id === project?.id ? "selected" : ""}`}
              onClick={() => void pick(p)}
            >
              <span className="project-book">
                {p.storyboard?.scenes.find((s) => s.master)?.master ? (
                  <img
                    src={mediaUrl(
                      p.id,
                      p.storyboard.scenes.find((s) => s.master)!.master!.path,
                    )}
                    alt=""
                  />
                ) : p.photos[0] ? (
                  <img src={mediaUrl(p.id, p.photos[0].thumbnail)} alt="" />
                ) : (
                  <Icon name="book" size={18} />
                )}
              </span>
              <span>
                <strong title={p.name}>{p.story?.title || p.name}</strong>
                <small>
                  {projectVariant(p, projects) ||
                    styles
                      .find((style) => style.id === p.settings.style)
                      ?.name_zh.replace("（默认）", "") ||
                    "生活手记"}{" "}
                  · {currentVideo(p) ? "已成片" : "创作中"}
                </small>
              </span>
              {currentVideo(p) && <span className="tiny-dot" />}
            </button>
          ))}
          {!projects.length && (
            <p className="side-empty">
              还没有故事。
              <br />
              从一组生活照片开始。
            </p>
          )}
        </div>
        <Button className="new-project ls-shine" onClick={() => setCreating(true)}>
          <Icon name="plus" size={17} />
          新建故事册
        </Button>
        <div className="sidebar-bottom">
          Life, illustrated.<small>让回忆，以新的方式留下来。</small>
        </div>
      </aside>
      <main className="main">
        <header className="topbar">
          <div className="topbar-location">
            <span className="topbar-label">工作室</span>
            <Icon name="chevron" size={13} />
            <span className="topbar-current" key={crumb}>
              {crumb}
            </span>
          </div>
          {!connection && (
            <span className="connection offline">
              <i />
              连接暂时中断，正在重试
            </span>
          )}
        </header>
        {error && (
          <div className="banner error" role="alert">
            <span>{error}</span>
            <button
              className="icon-button"
              aria-label="关闭错误"
              onClick={() => setError("")}
            >
              <Icon name="close" size={16} />
            </button>
          </div>
        )}
        {notice && (
          <div className="banner success" role="status">
            {notice}
          </div>
        )}
        {!loaded ? (
          <div className="workspace-loading" role="status">
            <h2>正在打开你的故事…</h2>
            <div className="loading-skeleton ls-sketching" />
            <div className="loading-skeleton ls-sketching" />
          </div>
        ) : !project ? (
          homeView === "showcase" ? (
            <ShowcaseBrowser
              onBack={() => goHome()}
              onClone={(p) => {
                void refreshList();
                void pick(p, "story");
              }}
            />
          ) : (
            <HomeShowcase
              projects={projects}
              styles={styles}
              onCreate={() => setCreating(true)}
              onPick={(p) => void pick(p)}
              onDemoClone={(p) => {
                void refreshList();
                void pick(p, "story");
              }}
            />
          )
        ) : (
          <>
            <section className="project-heading">
              <div>
                <span className="eyebrow">YOUR STORY, IN THE MAKING</span>
                <h1 key={project.id}>
                  <SplitText
                    text={
                      project.demo
                        ? project.story?.title || project.name
                        : project.name
                    }
                  />
                </h1>
                <p>
                  <span className="status-dot" />
                  {projectStatus(project)}
                  <span className="meta-separator">/</span>
                  {project.photos.length} 张照片
                  <span className="meta-separator">/</span>
                  {project.storyboard?.scenes.length || 0} 页手绘故事
                </p>
              </div>
              <AutopilotToggle
                project={project}
                act={act}
                pending={pending}
                imageReady={imageReady}
              />
              <details className="project-options">
                <summary aria-label="故事册管理">···</summary>
                <Button
                  quiet
                  onClick={() => {
                    setNewName(project.name);
                    setRenaming(true);
                  }}
                >
                  重命名
                </Button>
                <Button
                  quiet
                  className="danger-text"
                  disabled={busy}
                  onClick={async () => {
                    if (
                      !window.confirm(
                        "删除这个故事册及其作品？此操作无法撤回。",
                      )
                    )
                      return;
                    const id = project.id;
                    try {
                      await request(`/projects/${id}`, "DELETE");
                      selected.current = undefined;
                      setProject(undefined);
                      setFocused(false);
                      await refreshList();
                    } catch (e) {
                      setError((e as Error).message);
                    }
                  }}
                >
                  删除故事册
                </Button>
              </details>
            </section>
            <nav className="steps" aria-label="制作步骤">
              <svg
                className="steps-path"
                viewBox="0 0 1000 24"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <path className="steps-path-base" d={STEP_PATH} />
                <path
                  className="steps-path-fill"
                  d={STEP_PATH}
                  pathLength={1}
                  style={{ strokeDashoffset: 1 - phaseIndex / 4 }}
                />
              </svg>
              {phaseLabels.map((item, i) => {
                const done = [
                  project.photos.length > 0,
                  project.story?.confirmed,
                  Boolean(project.storyboard),
                  Boolean(
                    project.firstConfirmed &&
                    project.storyboard?.scenes.every((s) => s.master),
                  ),
                  currentVideo(project),
                ][i];
                return (
                  <button
                    key={item.id}
                    className={`step ${phase === item.id ? "active" : ""} ${done ? "done" : ""}`}
                    aria-current={phase === item.id ? "step" : undefined}
                    style={{ "--i": i } as CSSProperties}
                    onClick={() => setPhase(item.id)}
                  >
                    <span className="step-number">
                      {done ? (
                        <svg
                          className="step-check"
                          viewBox="0 0 24 24"
                          aria-hidden="true"
                        >
                          <path d="M5 12.5 9.6 17 19 6.5" pathLength={1} />
                        </svg>
                      ) : (
                        `0${i + 1}`
                      )}
                    </span>
                    <span className="step-text">
                      <strong>{item.name}</strong>
                      <small>{item.detail}</small>
                    </span>
                  </button>
                );
              })}
            </nav>
            {project.job &&
              (project.job.status !== "completed" ||
                (project.job.kind === "render" && currentVideo(project))) && (
                <JobBanner project={project} act={act} />
              )}
            {project.lastChange && <ChangeNotice project={project} />}
            <div className="workspace-content phase-enter" key={phase}>
              {phase === "photos" && (
                <PhotoStage
                  key={project.id}
                  project={project}
                  act={act}
                  busy={busy}
                  openImage={openImage}
                  onNext={() => setPhase("story")}
                />
              )}
              {phase === "story" && (
                <StoryStage
                  key={project.id}
                  project={project}
                  act={act}
                  busy={busy}
                  textReady={textReady}
                  onNext={() => setPhase("board")}
                />
              )}
              {phase === "board" && (
                <BoardStage
                  key={project.id}
                  project={project}
                  styles={styles}
                  featured={featured}
                  act={act}
                  busy={busy}
                  textReady={textReady}
                  onNext={() => setPhase("images")}
                />
              )}
              {phase === "images" && (
                <ImagesStage
                  key={project.id}
                  project={project}
                  styles={styles}
                  act={act}
                  busy={busy}
                  imageReady={imageReady}
                  openImage={openImage}
                  onNext={() => setPhase("screen")}
                  firstReady={firstReady}
                />
              )}
              {phase === "screen" && (
                <ScreenStage
                  key={project.id}
                  project={project}
                  act={act}
                  busy={busy}
                  openImage={openImage}
                  onFocusChange={setFocused}
                  onBack={() => setPhase("images")}
                />
              )}
            </div>
          </>
        )}
        <footer className="footer">
          <span>
            LIFE SKETCH <i>—</i> 生活值得被画下来。
          </span>
          <span>MADE FROM YOUR EVERYDAY.</span>
        </footer>
      </main>
      {(creating || renaming) && (
        <Dialog
          className="new-story-dialog"
          labelledBy="new-project-title"
          onClose={() => {
            if (!pending) {
              setCreating(false);
              setRenaming(false);
              setNewName("");
            }
          }}
        >
          <section className="modal small">
            <button
              className="modal-close icon-button"
              aria-label="关闭"
              onClick={() => {
                setCreating(false);
                setRenaming(false);
                setNewName("");
              }}
            >
              <Icon name="close" />
            </button>
            <div className="new-story-symbol">
              <Icon name="book" size={34} />
            </div>
            <span className="eyebrow">A NEW CHAPTER</span>
            <h2 id="new-project-title">
              {renaming ? "给故事换个名字" : "给这段生活起个名字"}
            </h2>
            <p className="muted">
              可以是一次散步、一顿晚餐，或一些舍不得忘记的日常。
            </p>
            <form onSubmit={create}>
              <Field label="故事册名称">
                <input
                  autoFocus
                  data-initial-focus
                  maxLength={80}
                  placeholder="例如：山里的那个周末"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                />
              </Field>
              <Button
                primary
                type="submit"
                disabled={pending || (renaming && !newName.trim())}
              >
                {renaming ? "保存名称" : "创建故事册"}
                <Icon name="arrow" size={17} />
              </Button>
            </form>
          </section>
        </Dialog>
      )}
      {zoom && (
        <Dialog
          className="image-backdrop"
          label={zoom.title}
          onClose={() => setZoom(undefined)}
        >
          <button
            className="zoom-close button"
            onClick={() => setZoom(undefined)}
          >
            <Icon name="close" />
            关闭
          </button>
          <figure onClick={(e) => e.stopPropagation()}>
            <img src={zoom.url} alt={zoom.title} />
            <figcaption>{zoom.title}</figcaption>
          </figure>
        </Dialog>
      )}
    </div>
  );
}
