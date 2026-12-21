import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import type {
  Aspect,
  Board,
  Character,
  Project,
  Scene,
  Visual,
} from "../studio/types";
import { projectTimeline } from "../studio/timeline";
import { mediaUrl } from "./api";
import { usePersistentDraft } from "./drafts";
import { currentVideo } from "./project-state";
import { useMusicCatalog, type MusicItem } from "./ScreenStage";
import type { Action, Style } from "./types";
import { Button, Empty, Field, Icon } from "./ui";
import { StylePicker } from "./StylePicker";
import {
  Scribble,
  SplitText,
  prefersReducedMotion,
  reveal,
  useTilt,
} from "./motion";
import "./board.css";

type BoardDraft = { scenes: Scene[]; unusedPhotos: Board["unusedPhotos"] };
const textIsTooLong = (text: string) =>
  [...text.replace(/\n/g, "")].length > 39 ||
  text.split("\n").length > 3 ||
  text.split("\n").some((line) => [...line].length > 15);
/* Decorative rhythm for the storyboard wall: each pinned page rests at a
 * slightly different angle and carries a different washi tape. */
const PIN_ROTATIONS = [-1.6, 1.2, -0.6, 1.5, -1.1, 0.7];
const TAPE_COLORS = ["#f1d9a8", "#cfdcea", "#f3c9a8", "#d7e2c2", "#ecd3d0"];
type Offsets = Map<string, { x: number; y: number }>;

/** One pinned storyboard page: outer element reveals + reorders (FLIP), inner
 * sheet owns the hover tilt so the two transforms never fight. */
function PinnedScene({
  index,
  selected,
  register,
  children,
}: {
  index: number;
  selected: boolean;
  register: (el: HTMLElement | null) => void;
  children: ReactNode;
}) {
  const tilt = useTilt<HTMLDivElement>(5);
  return (
    <article
      ref={register}
      className={`visual-scene-card ${selected ? "selected" : ""}`}
      {...reveal("tilt", Math.min(index, 8), {
        "--pin-r": `${PIN_ROTATIONS[index % PIN_ROTATIONS.length]}deg`,
        "--ls-tape-color": TAPE_COLORS[index % TAPE_COLORS.length],
        "--ls-tape-rotate": `${index % 2 ? 4 : -3}deg`,
      } as CSSProperties)}
    >
      <div className="visual-scene-sheet ls-tilt ls-tape" ref={tilt}>
        <span className="ls-sheen" aria-hidden="true" />
        {children}
      </div>
    </article>
  );
}

const boardInitial = (project: Project): BoardDraft => ({
  scenes: (project.storyboard?.scenes || []).map(
    ({ master: _master, error: _error, status: _status, ...scene }) => ({
      ...scene,
      status: "pending",
    }),
  ),
  unusedPhotos: project.storyboard?.unusedPhotos || [],
});

export function BoardStage({
  project,
  styles,
  featured,
  act,
  busy,
  textReady,
  onNext,
}: {
  project: Project;
  styles: Style[];
  featured: string[];
  act: Action;
  busy: boolean;
  textReady: boolean;
  onNext: () => void;
}) {
  const initial = useMemo(
    () => boardInitial(project),
    [project.storyboard, project.id],
  );
  const draft = usePersistentDraft<BoardDraft>({
    projectId: project.id,
    stage: "board",
    version: `${project.story?.version ?? 0}:${project.storyboard?.version ?? 0}`,
    initial,
  });
  const { scenes, unusedPhotos } = draft.value;
  const [selectedId, setSelectedId] = useState<string>();
  const [savedMessage, setSavedMessage] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const cardEls = useRef(new Map<string, HTMLElement>());
  const flipFrom = useRef<Offsets | null>(null);
  const sceneOrder = scenes.map((scene) => scene.id).join("|");
  const snapshotCards = () => {
    const offsets: Offsets = new Map();
    cardEls.current.forEach((el, id) =>
      offsets.set(id, { x: el.offsetLeft, y: el.offsetTop }),
    );
    flipFrom.current = offsets;
  };
  // Reorder motion (FLIP): only after a move/remove, never on poll re-renders.
  useLayoutEffect(() => {
    const from = flipFrom.current;
    flipFrom.current = null;
    if (!from || prefersReducedMotion()) return;
    cardEls.current.forEach((el, id) => {
      const before = from.get(id);
      if (!before || typeof el.animate !== "function") return;
      const dx = before.x - el.offsetLeft;
      const dy = before.y - el.offsetTop;
      if (!dx && !dy) return;
      el.animate(
        [
          {
            transform: `translate(${dx}px, ${dy}px) scale(1.04) rotate(${dx > 0 ? -3 : 3}deg)`,
            zIndex: 5,
          },
          { transform: "translate(0, 0) scale(1) rotate(0deg)", zIndex: 5 },
        ],
        { duration: 680, easing: "cubic-bezier(0.34, 1.35, 0.64, 1)" },
      );
    });
  }, [sceneOrder]);
  useEffect(() => {
    if (draft.dirty) setSavedMessage("");
  }, [draft.dirty]);
  const selectedScene = scenes.find((scene) => scene.id === selectedId);
  const selectedIndex = scenes.findIndex((scene) => scene.id === selectedId);
  const missingPhotos = project.photos.filter(
    (photo) =>
      !scenes.some((s) => s.photoIds.includes(photo.id)) &&
      !unusedPhotos.some((p) => p.photoId === photo.id && p.reason.trim()),
  );
  const tooLong = scenes.some((s) => textIsTooLong(s.text));
  const invalidFirstDependency = Boolean(scenes[0]?.dependsOn.length);
  const incomplete = scenes.some(
    (s) =>
      !s.text.trim() ||
      !s.visual.trim() ||
      !Number.isFinite(s.duration) ||
      s.duration < 3 ||
      s.duration > 30,
  );
  const timeline = projectTimeline({
    ...project,
    storyboard: project.storyboard
      ? { ...project.storyboard, scenes }
      : undefined,
  });
  useEffect(() => {
    if (selectedScene && !dialog.current?.open) dialog.current?.showModal();
    else if (!selectedScene && dialog.current?.open) dialog.current?.close();
  }, [selectedScene?.id]);
  const updateScene = (id: string, data: Partial<Scene>) => {
    setSavedMessage("");
    draft.setValue((old) => {
      const next = old.scenes.map((s) => (s.id === id ? { ...s, ...data } : s));
      return {
        ...old,
        scenes: next,
        unusedPhotos: old.unusedPhotos.filter(
          (photo) => !next.some((s) => s.photoIds.includes(photo.photoId)),
        ),
      };
    });
  };
  const move = (index: number, delta: number) => {
    if (index + delta < 0 || index + delta >= scenes.length) return;
    snapshotCards();
    draft.setValue((old) => {
      const next = [...old.scenes];
      [next[index], next[index + delta]] = [next[index + delta], next[index]];
      return { ...old, scenes: next };
    });
  };
  const remove = (id: string) => {
    const affected = scenes.filter((s) => s.dependsOn.includes(id));
    if (
      !window.confirm(
        `删除第 ${scenes.findIndex((s) => s.id === id) + 1} 页？${affected.length ? `另有 ${affected.length} 页引用它，保存后需更新。` : ""}关联照片会保留，请重新安排去向。`,
      )
    )
      return;
    snapshotCards();
    draft.setValue((old) => ({
      ...old,
      scenes: old.scenes
        .filter((s) => s.id !== id)
        .map((s) => ({
          ...s,
          dependsOn: s.dependsOn.filter((dep) => dep !== id),
        })),
    }));
    setSelectedId(undefined);
  };
  const save = async () => {
    if (
      draft.conflict ||
      incomplete ||
      tooLong ||
      invalidFirstDependency ||
      missingPhotos.length ||
      !project.storyboard
    )
      return;
    const result = await act("/storyboard", "PUT", {
      ...draft.value,
      expectedStoryVersion: project.story?.version ?? 0,
      expectedBoardVersion: project.storyboard?.version ?? 0,
    });
    if (result?.storyboard) {
      draft.commit(
        boardInitial(result),
        `${result.story?.version ?? 0}:${result.storyboard.version}`,
      );
      setSavedMessage("分镜已保存到项目。");
    }
    return result;
  };
  const generate = async () => {
    if (
      draft.dirty &&
      !window.confirm(
        "重新规划前将保留编辑草稿供你恢复。新分镜会使用当前确认的故事；是否继续？",
      )
    )
      return;
    if (
      project.storyboard &&
      !window.confirm("重新规划会归档当前分镜与插画，继续？")
    )
      return;
    await act("/storyboard/generate");
  };
  const canSave =
    !busy &&
    draft.dirty &&
    !draft.conflict &&
    !tooLong &&
    !incomplete &&
    !invalidFirstDependency &&
    !missingPhotos.length &&
    Boolean(project.storyboard);
  return (
    <div className="visual-board-stage">
      <div className="section-heading board-hero">
        <div>
          <span className="eyebrow board-eyebrow" aria-hidden="true">
            Storyboard · 分镜墙
          </span>
          <h2>
            <span className="ls-sr">把故事，安排成看得见的页面</span>
            <span className="board-hero-title" aria-hidden="true">
              <SplitText text="把故事，安排成" />
              <Scribble variant="wave" delay={700}>
                <SplitText text="看得见的" delay={260} />
              </Scribble>
              <SplitText text="页面" delay={420} />
            </span>
          </h2>
          <p {...reveal("up", 3)}>
            先看画面与节奏，点击任意一页编辑故事句、构图与参考照片。
          </p>
        </div>
        <Button
          className="board-regenerate"
          disabled={busy || !project.story?.confirmed || !textReady}
          onClick={() => void generate()}
        >
          {project.storyboard ? "重新规划分镜" : "生成分镜"}
          <span aria-hidden="true">✦</span>
        </Button>
      </div>
      {!project.story?.confirmed && (
        <p className="info-note">请先到“写下故事”确认正文，再生成分镜。</p>
      )}
      <div className="board-design-row">
        <StylePicker
          project={project}
          styles={styles}
          featured={featured}
          busy={busy}
          act={act}
        />
        <section className="panel board-timing-settings" {...reveal("up", 1)}>
          <span className="board-timing-clip" aria-hidden="true" />
          <h3>节奏与效果</h3>
          <Field label="目标长度">
            <select
              value={project.settings.targetDuration}
              disabled={busy}
              onChange={(e) =>
                void act("/settings", "PATCH", {
                  targetDuration: Number(e.target.value),
                })
              }
            >
              <option value={30}>约 30 秒</option>
              <option value={45}>约 45 秒</option>
              <option value={60}>约 60 秒</option>
            </select>
          </Field>
          <Field label="画面效果">
            <select
              value={project.settings.transition}
              disabled={busy}
              onChange={(e) =>
                void act("/settings", "PATCH", { transition: e.target.value })
              }
            >
              <option value="cut">逐层绘制</option>
              <option value="page-flip">翻书效果</option>
            </select>
          </Field>
          {scenes.length > 0 && (
            <div className="board-timing-strip" aria-hidden="true">
              {scenes.map((scene, index) => (
                <span
                  key={scene.id}
                  style={
                    {
                      flexGrow: Number.isFinite(scene.duration)
                        ? Math.max(scene.duration, 0.5)
                        : 0.5,
                      "--i": index,
                    } as CSSProperties
                  }
                />
              ))}
            </div>
          )}
          <p>
            实际片长 <strong>{timeline.duration.toFixed(1)} 秒</strong>
            ，已扣除转场重叠。
          </p>
        </section>
      </div>
      <OutputSettings project={project} act={act} />
      <DraftNotice
        dirty={draft.dirty}
        restored={draft.restored}
        conflict={draft.conflict}
        storageError={draft.storageError}
        savedAt={draft.savedAt}
        onDiscard={() => {
          if (
            !draft.dirty ||
            window.confirm("丢弃尚未保存的分镜草稿，恢复已保存的内容？")
          )
            draft.clear();
        }}
      />
      {savedMessage && (
        <p className="board-save-success" role="status">
          <Icon name="check" size={18} />
          {savedMessage}
        </p>
      )}
      {scenes.length ? (
        <>
          <div className="board-grid-heading" {...reveal("up", 0)}>
            <div>
              <span className="board-grid-note ls-hand" aria-hidden="true">
                点开任意一页，改字、换图 ↘
              </span>
              <h3>
                分镜总览 <span>{scenes.length} 页</span>
              </h3>
              <p>故事句与画面一一对应，页面顺序就是放映顺序。</p>
            </div>
            <Button
              primary
              className="ls-shine"
              disabled={!canSave}
              onClick={() => void save()}
            >
              保存分镜修改
            </Button>
          </div>
          <p className="board-swipe-hint ls-hand" aria-hidden="true">
            ← 左右滑动翻看分镜 →
          </p>
          <div className="visual-scene-grid">
            {scenes.map((scene, index) => {
              const live = project.storyboard?.scenes.find(
                (s) => s.id === scene.id,
              );
              const contentChanged = Boolean(
                live &&
                JSON.stringify([
                  scene.text,
                  scene.visual,
                  scene.photoIds,
                  scene.characterIds,
                  scene.correction,
                  scene.dependsOn,
                ]) !==
                  JSON.stringify([
                    live.text,
                    live.visual,
                    live.photoIds,
                    live.characterIds,
                    live.correction,
                    live.dependsOn,
                  ]),
              );
              const image =
                live?.master?.path ||
                project.photos.find((p) => scene.photoIds.includes(p.id))
                  ?.thumbnail;
              return (
                <PinnedScene
                  key={scene.id}
                  index={index}
                  selected={selectedId === scene.id}
                  register={(el) => {
                    if (el) cardEls.current.set(scene.id, el);
                    else cardEls.current.delete(scene.id);
                  }}
                >
                  <button
                    className="visual-scene-open"
                    aria-label={`编辑第 ${index + 1} 页：${scene.text || "未填写故事句"}`}
                    onClick={() => setSelectedId(scene.id)}
                  >
                    <div className="visual-scene-image">
                      {image ? (
                        <img
                          src={mediaUrl(project.id, image)}
                          alt={
                            live?.master
                              ? `第 ${index + 1} 页插画`
                              : `第 ${index + 1} 页内容参考照片`
                          }
                          loading="lazy"
                        />
                      ) : (
                        <div>
                          <Icon name="photo" size={32} />
                          <span>选择本页的内容照片</span>
                        </div>
                      )}
                      <span className="visual-scene-number ls-hand">
                        第 {index + 1} 页
                      </span>
                      <span
                        className={`visual-scene-kind ${live?.master ? (contentChanged ? "changed" : "drawn") : "photo"}`}
                      >
                        {live?.master
                          ? contentChanged
                            ? "已有插画 · 内容修改待保存"
                            : "已生成插画"
                          : "参考照片"}
                      </span>
                    </div>
                    <div className="visual-scene-copy">
                      <span className="visual-scene-folio" aria-hidden="true">
                        {String(index + 1).padStart(2, "0")}
                      </span>
                      <p className={textIsTooLong(scene.text) ? "invalid" : ""}>
                        {scene.text || "点击填写本页故事句"}
                      </p>
                      <span>
                        {scene.duration} 秒 · {scene.photoIds.length} 张参考照片{" "}
                        <span aria-hidden="true">↗</span>
                      </span>
                    </div>
                  </button>
                  <div className="visual-scene-bottom">
                    <div className="visual-scene-photos">
                      {scene.photoIds.slice(0, 4).map((id) => {
                        const photo = project.photos.find((p) => p.id === id);
                        return (
                          photo && (
                            <img
                              key={id}
                              src={mediaUrl(project.id, photo.thumbnail)}
                              alt={`关联照片 ${photo.order + 1}`}
                              title={`照片 ${photo.order + 1}`}
                            />
                          )
                        );
                      })}
                      {scene.photoIds.length > 4 && (
                        <span>+{scene.photoIds.length - 4}</span>
                      )}
                    </div>
                    <div className="visual-scene-reorder">
                      <button
                        aria-label={`将第 ${index + 1} 页前移`}
                        disabled={busy || index === 0}
                        onClick={() => move(index, -1)}
                      >
                        ←
                      </button>
                      <button
                        aria-label={`将第 ${index + 1} 页后移`}
                        disabled={busy || index === scenes.length - 1}
                        onClick={() => move(index, 1)}
                      >
                        →
                      </button>
                    </div>
                  </div>
                </PinnedScene>
              );
            })}
            <button
              className="add-scene-card"
              {...reveal("tilt", Math.min(scenes.length, 8))}
              disabled={busy || scenes.length >= 40}
              onClick={() => {
                const id = `scene-${crypto.randomUUID()}`;
                draft.setValue((old) => ({
                  ...old,
                  scenes: [
                    ...old.scenes,
                    {
                      id,
                      text: "",
                      visual: "",
                      photoIds: [],
                      characterIds: [],
                      duration: 5,
                      dependsOn: [],
                      contentVersion: 1,
                      correction: "",
                      status: "pending",
                    },
                  ],
                }));
                setSelectedId(id);
              }}
            >
              <svg
                className="add-scene-outline"
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <rect x="1.5" y="1.5" width="97" height="97" rx="4" />
              </svg>
              <span className="add-scene-draw" aria-hidden="true" />
              <span className="add-scene-plus" aria-hidden="true">
                <Icon name="plus" size={32} />
                <svg
                  className="add-scene-pencil"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z" />
                  <path d="m14.5 5.5 3 3" />
                </svg>
              </span>
              <strong>增加一页</strong>
              <span>按故事需要拆页，最多 40 页</span>
            </button>
          </div>
          {invalidFirstDependency && (
            <p className="inline-error">
              调整顺序后，当前第一页仍引用了后续页面。请打开第一页，取消这些依赖，再保存。
            </p>
          )}
          {(tooLong || incomplete) && (
            <p className="inline-error">
              请补齐每页故事句、画面描述和 3–30 秒的播放时长；文字最多 3
              行、每行 15 字、总计 39 字，过长请精简或拆页。
            </p>
          )}
          <details className="panel board-photo-routing">
            <summary>
              每张照片去了哪一页？
              <span>
                {project.photos.length - missingPhotos.length} /{" "}
                {project.photos.length} 张已安排
              </span>
            </summary>
            <p>照片可以关联多页；未采用的照片需要说明原因。</p>
            <div>
              {project.photos.map((photo, photoIndex) => {
                const associated = scenes.filter((s) =>
                  s.photoIds.includes(photo.id),
                );
                return (
                  <div
                    className={`board-photo-route ${associated.length ? "linked" : "unused"}`}
                    key={photo.id}
                    style={{ "--i": Math.min(photoIndex, 12) } as CSSProperties}
                  >
                    <img
                      src={mediaUrl(project.id, photo.thumbnail)}
                      alt={`照片 ${photo.order + 1}`}
                    />
                    <strong>照片 {photo.order + 1}</strong>
                    {associated.length > 0 && (
                      <span className="board-route-thread" aria-hidden="true">
                        <svg viewBox="0 0 100 20" preserveAspectRatio="none">
                          <path d="M1 10 C 18 2, 30 18, 50 10 S 80 3, 99 10" />
                        </svg>
                      </span>
                    )}
                    {associated.length ? (
                      <div className="board-route-links">
                        {associated.map((scene) => (
                          <button
                            key={scene.id}
                            onClick={() => setSelectedId(scene.id)}
                          >
                            第 {scenes.indexOf(scene) + 1} 页 ↗
                          </button>
                        ))}
                      </div>
                    ) : (
                      <input
                        aria-label={`照片 ${photo.order + 1} 未采用原因`}
                        placeholder="说明未采用原因，或在分镜中选择这张照片"
                        disabled={busy}
                        value={
                          unusedPhotos.find((p) => p.photoId === photo.id)
                            ?.reason || ""
                        }
                        onChange={(e) => {
                          const reason = e.target.value;
                          draft.setValue((old) => ({
                            ...old,
                            unusedPhotos: [
                              ...old.unusedPhotos.filter(
                                (p) => p.photoId !== photo.id,
                              ),
                              { photoId: photo.id, reason },
                            ],
                          }));
                        }}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </details>
          {missingPhotos.length > 0 && (
            <p className="inline-error">
              还有 {missingPhotos.length}{" "}
              张照片没有去向，请关联分镜或填写未采用原因。
            </p>
          )}
          <VisualEditor project={project} busy={busy} act={act} />
        </>
      ) : (
        <Empty>
          故事确认后，生成第一份视觉分镜草稿。每页会保存故事句、视觉描述和照片引用。
        </Empty>
      )}
      <div className="stage-footer">
        <p>
          编辑草稿可跨步骤与刷新恢复；保存到项目后，内容变化涉及的插画才会待更新。
        </p>
        <Button
          primary
          className="ls-shine"
          disabled={
            busy ||
            !scenes.length ||
            incomplete ||
            tooLong ||
            invalidFirstDependency ||
            Boolean(missingPhotos.length) ||
            Boolean(draft.conflict)
          }
          onClick={async () => {
            if (!draft.dirty || (await save())) onNext();
          }}
        >
          下一步：试画第一页
          <Icon name="arrow" size={17} />
        </Button>
      </div>
      <dialog
        ref={dialog}
        className="board-scene-dialog"
        aria-labelledby="scene-editor-title"
        onClose={() => setSelectedId(undefined)}
      >
        <header>
          <div>
            <span>分镜编辑</span>
            <h2 id="scene-editor-title" className="ls-hand">
              第 {selectedIndex + 1} 页
            </h2>
          </div>
          <button
            className="icon-button"
            aria-label="关闭分镜编辑"
            onClick={() => setSelectedId(undefined)}
          >
            <Icon name="close" />
          </button>
        </header>
        {selectedScene && (
          <SceneEditor
            scene={selectedScene}
            index={selectedIndex}
            scenes={scenes}
            project={project}
            busy={busy}
            update={updateScene}
            remove={() => remove(selectedScene.id)}
          />
        )}
        <footer>
          <p>修改自动保存在编辑草稿中，关闭后可继续编辑。</p>
          <Button onClick={() => setSelectedId(undefined)}>完成本页编辑</Button>
        </footer>
      </dialog>
    </div>
  );
}

const minutes = (value: number) => {
  const total = Math.max(0, Math.round(value));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
};
const ASPECTS: { value: Aspect; title: string; note: string }[] = [
  { value: "3:4", title: "3:4 画页", note: "1080 × 1440 · 与插画同比例" },
  { value: "9:16", title: "9:16 手机竖屏", note: "1080 × 1920 · 画页居中留白" },
];

/** Mini frame drawings for the aspect choice (decorative). */
function AspectFrame({ value }: { value: Aspect }) {
  const page = (x: number, y: number, w: number, h: number) => (
    <g className="board-aspect-page">
      <rect x={x} y={y} width={w} height={h} rx="1.5" />
      <circle cx={x + w * 0.74} cy={y + h * 0.22} r={w * 0.09} />
      <path
        d={`M${x + 2} ${y + h * 0.72} q${w * 0.22} ${-h * 0.2} ${w * 0.45} ${-h * 0.04} t${w * 0.5} ${-h * 0.06}`}
      />
      <path
        className="board-aspect-lines"
        d={`M${x + w * 0.16} ${y + h * 0.84} h${w * 0.6} M${x + w * 0.16} ${y + h * 0.91} h${w * 0.4}`}
      />
    </g>
  );
  return value === "9:16" ? (
    <svg viewBox="0 0 54 96" aria-hidden="true" className="board-aspect-svg">
      <rect
        className="board-aspect-sheet"
        x="1"
        y="1"
        width="52"
        height="94"
        rx="5"
      />
      {page(7, 27, 40, 53.3)}
      <path className="board-aspect-doodle" d="M9 13 q4 -4 8 0 t8 0" />
      <path className="board-aspect-doodle" d="M38 88 l3 -3 l3 3" />
    </svg>
  ) : (
    <svg viewBox="0 0 72 96" aria-hidden="true" className="board-aspect-svg">
      {page(1, 1, 70, 94)}
    </svg>
  );
}

/** Output-only settings: background music + frame. Changing them only asks
 * for a new render — illustrations are always reused. */
type OutputWant = { track?: string | null; volume?: number; aspect?: Aspect };
const VOLUME_IDLE_MS = 450;
const roundVolume = (value: number) => Math.round(value * 100) / 100;

function OutputSettings({ project, act }: { project: Project; act: Action }) {
  const music = {
    track: project.settings.music?.track ?? null,
    volume: project.settings.music?.volume ?? 0.6,
  };
  const aspect = project.settings.aspect ?? "3:4";
  const running =
    project.job?.status === "running" ? project.job.kind : undefined;
  // Story/image work keeps running on the server while output settings
  // change; a render (or import) would be cancelled, so lock only then.
  // Our own in-flight save never disables the controls: that would drop
  // keyboard focus to <body> after every step.
  const locked = running === "render" || running === "import";
  const hasVideo = currentVideo(project);
  const catalog = useMusicCatalog();
  const [volume, setVolume] = useState(music.volume);
  const volumeRef = useRef(music.volume);
  /** Slider moved since the last commit. */
  const volumeDirty = useRef(false);
  const pointerDown = useRef(false);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const saved = useRef({ music, aspect });
  saved.current = { music, aspect };
  // `act` targets whichever project is selected when it runs: a queued
  // save must never land on a project the user switched to meanwhile.
  const projectId = useRef(project.id);
  projectId.current = project.id;
  const queue = useRef<OutputWant>({});
  const inFlight = useRef(false);
  const alive = useRef(true);
  const [want, setWant] = useState<OutputWant>({});
  const [saving, setSaving] = useState(false);
  const showVolume = (value: number) => {
    volumeRef.current = value;
    setVolume(value);
  };
  useEffect(() => {
    if (!volumeDirty.current && !inFlight.current) showVolume(music.volume);
  }, [music.volume, project.revision]);
  const [previewing, setPreviewing] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState("");
  const audio = useRef<HTMLAudioElement | null>(null);
  const release = () => {
    const current = audio.current;
    audio.current = null;
    if (current) {
      current.onended = null;
      current.pause();
      current.removeAttribute("src");
    }
  };
  const stopPreview = () => {
    release();
    setPreviewing(null);
  };
  const togglePreview = (track: MusicItem) => {
    setPreviewError("");
    if (previewing === track.id) return stopPreview();
    release();
    const player = new Audio(track.url);
    player.volume = Math.min(1, Math.max(0, volumeRef.current));
    player.onended = () => {
      if (audio.current === player) stopPreview();
    };
    audio.current = player;
    setPreviewing(track.id);
    Promise.resolve(player.play()).catch(() => {
      if (audio.current !== player) return;
      stopPreview();
      setPreviewError("浏览器未能播放试听，请稍后再试。");
    });
  };
  /** One save at a time; changes made meanwhile are merged and sent next,
   * so the last choice always wins. */
  const flush = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    const owner = projectId.current;
    let base = saved.current;
    let failed = false;
    while (Object.keys(queue.current).length) {
      const next = queue.current;
      queue.current = {};
      const body: {
        music?: { track: string | null; volume: number };
        aspect?: Aspect;
      } = {};
      if (next.track !== undefined || next.volume !== undefined) {
        const track = next.track !== undefined ? next.track : base.music.track;
        const vol = next.volume ?? roundVolume(volumeRef.current);
        if (
          track !== base.music.track ||
          (track !== null && Math.abs(vol - base.music.volume) > 0.001)
        )
          body.music = { track, volume: vol };
      }
      if (next.aspect && next.aspect !== base.aspect) body.aspect = next.aspect;
      if (!body.music && !body.aspect) continue;
      const result = await act("/settings", "PATCH", body);
      if (!alive.current || projectId.current !== owner) {
        queue.current = {};
        break;
      }
      if (!result) {
        failed = true;
        queue.current = {};
        break;
      }
      base = {
        music: {
          track: result.settings.music?.track ?? null,
          volume: result.settings.music?.volume ?? 0.6,
        },
        aspect: result.settings.aspect ?? "3:4",
      };
    }
    inFlight.current = false;
    if (!alive.current) return;
    setSaving(false);
    setWant({});
    if (projectId.current !== owner) return;
    // A failed save leaves the project unchanged, so nothing would resync
    // the slider: put it back to the saved value ourselves.
    if (failed && !pointerDown.current && !volumeDirty.current)
      showVolume(saved.current.music.volume);
  };
  const enqueue = (change: OutputWant) => {
    queue.current = { ...queue.current, ...change };
    setWant((current) => ({ ...current, ...change }));
    void flush();
  };
  const commitVolume = () => {
    clearTimeout(idleTimer.current);
    if (!volumeDirty.current) return;
    volumeDirty.current = false;
    enqueue({ volume: roundVolume(volumeRef.current) });
  };
  const commitRef = useRef(commitVolume);
  commitRef.current = commitVolume;
  useEffect(() => {
    // StrictMode mounts twice: re-arm on every mount.
    alive.current = true;
    return () => {
      alive.current = false;
      release();
      // A pending keyboard step is dropped, not sent late: by then `act`
      // may point at another project.
      clearTimeout(idleTimer.current);
    };
  }, []);
  useEffect(() => {
    // Switched to another project: forget unsent changes for the old one.
    clearTimeout(idleTimer.current);
    queue.current = {};
    volumeDirty.current = false;
    setWant({});
    showVolume(saved.current.music.volume);
  }, [project.id]);
  const changeVolume = (next: number) => {
    volumeDirty.current = true;
    showVolume(next);
    if (audio.current) audio.current.volume = next;
    clearTimeout(idleTimer.current);
    // Dragging commits on release; keyboard steps commit once idle.
    if (!pointerDown.current)
      idleTimer.current = setTimeout(() => commitRef.current(), VOLUME_IDLE_MS);
  };
  const releasePointer = () => {
    pointerDown.current = false;
    commitVolume();
  };
  const selectedTrack = want.track !== undefined ? want.track : music.track;
  const selectedAspect = want.aspect ?? aspect;
  const chooseTrack = (track: string | null) => {
    if (track === selectedTrack) return;
    enqueue({ track, volume: roundVolume(volumeRef.current) });
  };
  const chooseAspect = (value: Aspect) => {
    if (value !== selectedAspect) enqueue({ aspect: value });
  };
  const options: (MusicItem | null)[] = [null, ...catalog.tracks];
  // Only a catalog we could read can say a track has gone missing.
  const selectedMissing =
    music.track !== null &&
    catalog.status === "ready" &&
    !catalog.tracks.some((track) => track.id === music.track);
  return (
    <section
      className={`panel board-output-settings ${saving ? "is-saving" : ""}`}
      aria-busy={saving || undefined}
      aria-labelledby={`board-output-${project.id}`}
      {...reveal("up", 2)}
    >
      <span className="board-output-tape" aria-hidden="true" />
      <header className="board-output-head">
        <div>
          <span className="eyebrow" aria-hidden="true">
            Sound &amp; Frame · 影片输出
          </span>
          <h3 id={`board-output-${project.id}`}>配乐与画幅</h3>
        </div>
        <p className="board-output-note">
          <span className="board-output-badge">只影响影片</span>
          {hasVideo
            ? "修改后当前影片需要重新渲染；已完成的插画全部保留。"
            : "这些选择只在渲染影片时使用，不会重画任何插画。"}
        </p>
      </header>
      <div className="board-output-grid">
        <fieldset className="board-music" aria-disabled={locked || undefined}>
          <legend>背景配乐</legend>
          <div className="board-music-list">
            {options.map((track, index) => {
              const id = track?.id ?? null;
              const selected = selectedTrack === id;
              const playing = Boolean(track) && previewing === id;
              return (
                <div
                  key={id ?? "none"}
                  className={`board-music-option ${selected ? "is-selected" : ""} ${playing ? "is-playing" : ""}`}
                  style={{ "--i": index } as CSSProperties}
                >
                  <label>
                    <input
                      type="radio"
                      name={`music-${project.id}`}
                      checked={selected}
                      disabled={locked}
                      onChange={() => chooseTrack(id)}
                    />
                    <span className="board-music-disc" aria-hidden="true" />
                    <span className="board-music-text">
                      <strong>{track ? track.name : "无配乐"}</strong>
                      <small>
                        {track
                          ? `${track.mood}${track.duration ? ` · ${minutes(track.duration)}` : ""}`
                          : "静音影片，只有画面"}
                      </small>
                    </span>
                  </label>
                  {track && (
                    <button
                      type="button"
                      className="board-music-preview"
                      aria-label={`${playing ? "暂停试听" : "试听"} ${track.name}`}
                      onClick={() => togglePreview(track)}
                    >
                      {playing ? (
                        <span className="board-music-eq" aria-hidden="true">
                          <i />
                          <i />
                          <i />
                          <i />
                        </span>
                      ) : (
                        <Icon name="play" size={14} />
                      )}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          {catalog.status === "loading" && (
            <p className="board-music-status ls-sketching">正在读取配乐…</p>
          )}
          {catalog.status === "error" && (
            <p className="board-music-status">
              暂时无法读取配乐目录，仍可选择无配乐。
            </p>
          )}
          {selectedMissing && (
            <p className="board-music-status">
              已选配乐不在当前目录中，请重新选择。
            </p>
          )}
          {previewError && (
            <p className="board-music-status" role="status">
              {previewError}
            </p>
          )}
          <label
            className={`board-music-volume ${selectedTrack ? "" : "is-off"}`}
          >
            <span>配乐音量</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={volume}
              aria-label="配乐音量"
              aria-valuetext={`${Math.round(volume * 100)}%`}
              disabled={!selectedTrack || locked}
              style={{ "--pct": `${volume * 100}%` } as CSSProperties}
              onChange={(event) => changeVolume(Number(event.target.value))}
              onPointerDown={() => {
                pointerDown.current = true;
              }}
              onPointerUp={releasePointer}
              onPointerCancel={releasePointer}
              onBlur={() => {
                pointerDown.current = false;
                commitVolume();
              }}
            />
            <output aria-hidden="true">{Math.round(volume * 100)}%</output>
          </label>
        </fieldset>
        <fieldset className="board-aspect" aria-disabled={locked || undefined}>
          <legend>影片画幅</legend>
          <div className="board-aspect-list">
            {ASPECTS.map((item) => (
              <label
                key={item.value}
                className={`board-aspect-option ${selectedAspect === item.value ? "is-selected" : ""}`}
              >
                <input
                  type="radio"
                  name={`aspect-${project.id}`}
                  checked={selectedAspect === item.value}
                  disabled={locked}
                  onChange={() => chooseAspect(item.value)}
                />
                <span className="board-aspect-figure">
                  <AspectFrame value={item.value} />
                </span>
                <strong>{item.title}</strong>
                <small>{item.note}</small>
              </label>
            ))}
          </div>
        </fieldset>
      </div>
    </section>
  );
}

function DraftNotice({
  dirty,
  restored,
  conflict,
  storageError,
  savedAt,
  onDiscard,
}: {
  dirty: boolean;
  restored: boolean;
  conflict: boolean;
  storageError: string | null | undefined;
  savedAt: string | number | null | undefined;
  onDiscard: () => void;
}) {
  if (!dirty && !restored && !conflict && !storageError) return null;
  return (
    <div
      className={`board-draft-notice ${conflict || storageError ? "warning" : ""}`}
      role="status"
    >
      <span className="board-draft-pin" aria-hidden="true" />
      <div>
        <strong>
          {storageError
            ? "编辑草稿保存受阻"
            : conflict
              ? "项目已有更新，请先处理草稿"
              : restored
                ? "已恢复编辑草稿"
                : "编辑草稿已保存"}
        </strong>
        <p>
          {storageError ||
            (conflict
              ? "保留了你输入的内容。为避免覆盖其他版本，先查看草稿；确认放弃后可恢复已保存的内容，再重新编辑。"
              : `尚未提交到项目，切换步骤或刷新后可恢复。${savedAt ? `最近保存 ${new Date(savedAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}` : ""}`)}
        </p>
      </div>
      <Button quiet onClick={onDiscard}>
        丢弃编辑草稿
      </Button>
    </div>
  );
}

function PhotoChoices({
  project,
  selected,
  busy,
  onChange,
  label,
}: {
  project: Project;
  selected: string[];
  busy: boolean;
  onChange: (ids: string[]) => void;
  label: string;
}) {
  return (
    <div className="photo-choice-grid" role="group" aria-label={label}>
      {project.photos.map((photo) => (
        <label
          key={photo.id}
          className={selected.includes(photo.id) ? "selected" : ""}
          style={
            {
              "--r": `${[-2, 1.5, -1, 2, -1.5][photo.order % 5]}deg`,
            } as CSSProperties
          }
        >
          <input
            type="checkbox"
            disabled={busy}
            checked={selected.includes(photo.id)}
            aria-label={`关联照片 ${photo.order + 1}`}
            onChange={(e) =>
              onChange(
                e.target.checked
                  ? [...selected, photo.id]
                  : selected.filter((id) => id !== photo.id),
              )
            }
          />
          <img
            src={mediaUrl(project.id, photo.thumbnail)}
            alt=""
            loading="lazy"
          />
          <span>照片 {photo.order + 1}</span>
          <i className="photo-choice-stamp" aria-hidden="true">
            <Icon name="check" size={14} />
          </i>
        </label>
      ))}
    </div>
  );
}

function SceneEditor({
  scene,
  index,
  scenes,
  project,
  busy,
  update,
  remove,
}: {
  scene: Scene;
  index: number;
  scenes: Scene[];
  project: Project;
  busy: boolean;
  update: (id: string, data: Partial<Scene>) => void;
  remove: () => void;
}) {
  const reading = Math.max(
    3,
    Math.ceil([...scene.text.replace(/\s/g, "")].length / 5 + 1),
  );
  const live = project.storyboard?.scenes.find((s) => s.id === scene.id);
  return (
    <div className="board-scene-editor">
      {live?.master && (
        <details className="board-existing-art">
          <summary>查看已生成的这一页</summary>
          <img
            src={mediaUrl(project.id, live.master.path)}
            alt={`第 ${index + 1} 页已生成插画`}
          />
          <p>更改故事句或画面内容并保存后，需要重新制作受影响插画。</p>
        </details>
      )}
      <Field
        label="本页故事句"
        hint={
          textIsTooLong(scene.text)
            ? "文字过长，请精简或拆页。最多 3 行、每行 15 字、总计 39 字。"
            : `${[...scene.text.replace(/\n/g, "")].length} 字 · 建议每行约 13 字`
        }
      >
        <textarea
          rows={3}
          value={scene.text}
          disabled={busy}
          className={textIsTooLong(scene.text) ? "invalid" : ""}
          onChange={(e) => update(scene.id, { text: e.target.value })}
        />
      </Field>
      <Field label="画面与动作">
        <textarea
          rows={4}
          value={scene.visual}
          disabled={busy}
          placeholder="依据本页照片，说明要画什么、人物或物件在做什么。"
          onChange={(e) => update(scene.id, { visual: e.target.value })}
        />
      </Field>
      <Field
        label="播放时长（秒）"
        hint={
          scene.duration < reading
            ? `阅读时间可能偏短，建议至少约 ${reading} 秒，也可以精简文字或拆页。`
            : "仅改播放时长会复用插画，重新渲染时间轴。"
        }
      >
        <input
          type="number"
          min={3}
          max={30}
          step={0.1}
          value={scene.duration}
          disabled={busy}
          onChange={(e) =>
            update(scene.id, { duration: Number(e.target.value) })
          }
        />
      </Field>
      <fieldset className="board-fieldset">
        <legend>本页内容照片</legend>
        <p>选择与故事句和画面有关的真实照片。</p>
        <PhotoChoices
          project={project}
          selected={scene.photoIds}
          busy={busy}
          label={`第 ${index + 1} 页内容照片`}
          onChange={(photoIds) => update(scene.id, { photoIds })}
        />
      </fieldset>
      <fieldset className="board-fieldset">
        <legend>本页出现的人物</legend>
        {project.visual.characters.length ? (
          <div className="board-checkbox-list">
            {project.visual.characters.map((person) => (
              <label key={person.id}>
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={scene.characterIds.includes(person.id)}
                  onChange={(e) =>
                    update(scene.id, {
                      characterIds: e.target.checked
                        ? [...scene.characterIds, person.id]
                        : scene.characterIds.filter((id) => id !== person.id),
                    })
                  }
                />
                {person.name}
              </label>
            ))}
          </div>
        ) : (
          <p>没有需要固定身份的人物；匿名路人不会自动合并为主角。</p>
        )}
      </fieldset>
      <Field label="单页修正说明">
        <textarea
          rows={2}
          value={scene.correction}
          disabled={busy}
          placeholder="需要重画时，具体指出文字、物件或构图哪里需要调整。"
          onChange={(e) => update(scene.id, { correction: e.target.value })}
        />
      </Field>
      <details className="board-dependencies">
        <summary>复用其他页作为参考</summary>
        <p>选择想参考的其他插画。参考页重新绘制后，本页也需要更新。</p>
        <div className="board-checkbox-list">
          {scenes
            .filter((s) => s.id !== scene.id)
            .map((other) => (
              <label key={other.id}>
                <input
                  type="checkbox"
                  disabled={
                    busy || (index === 0 && !scene.dependsOn.includes(other.id))
                  }
                  checked={scene.dependsOn.includes(other.id)}
                  onChange={(e) =>
                    update(scene.id, {
                      dependsOn: e.target.checked
                        ? [...scene.dependsOn, other.id]
                        : scene.dependsOn.filter((id) => id !== other.id),
                    })
                  }
                />
                <span>
                  第 {scenes.indexOf(other) + 1} 页：{other.text.slice(0, 18)}
                </span>
              </label>
            ))}
        </div>
      </details>
      <Button
        quiet
        className="danger-text"
        disabled={busy || scenes.length <= 1}
        onClick={remove}
      >
        删除这一页
      </Button>
    </div>
  );
}

function VisualEditor({
  project,
  busy,
  act,
}: {
  project: Project;
  busy: boolean;
  act: Action;
}) {
  const draft = usePersistentDraft<Visual>({
    projectId: project.id,
    stage: "visual",
    version: project.visual.version,
    initial: project.visual,
  });
  const visual = draft.value;
  const [saved, setSaved] = useState(false);
  const update = (data: Partial<Visual>) => {
    setSaved(false);
    draft.setValue((old) => ({ ...old, ...data }));
  };
  const updateCharacter = (id: string, data: Partial<Character>) =>
    update({
      characters: visual.characters.map((c) =>
        c.id === id ? { ...c, ...data } : c,
      ),
    });
  const save = async () => {
    if (
      draft.conflict ||
      !window.confirm(
        "修改共用视觉设定会使全部插画和影片待更新，并要求重新确认首图。是否保存？",
      )
    )
      return;
    const result = await act("/visual", "PUT", {
      ...visual,
      expectedVisualVersion: project.visual.version,
    });
    if (result) {
      draft.commit(result.visual, result.visual.version);
      setSaved(true);
    }
  };
  return (
    <details className="panel board-visual-settings">
      <summary>
        共用视觉设定
        <span>
          {visual.characters.length
            ? `${visual.characters.length} 位固定人物`
            : "无人故事 · 无固定主角"}
        </span>
      </summary>
      <p>
        记录人物、地点与关键物件的外观。只在确定同一人物跨页出现时建立固定人物，身份不确定时请先补充。
      </p>
      <DraftNotice
        dirty={draft.dirty}
        restored={draft.restored}
        conflict={draft.conflict}
        storageError={draft.storageError}
        savedAt={draft.savedAt}
        onDiscard={() => {
          if (
            !draft.dirty ||
            window.confirm("丢弃视觉设定草稿，恢复已保存的内容？")
          )
            draft.clear();
        }}
      />
      {visual.characters.map((character) => (
        <section className="board-character-editor" key={character.id}>
          <div className="board-character-heading">
            <h4>{character.name || "新增人物"}</h4>
            <Button
              quiet
              disabled={busy}
              onClick={() =>
                update({
                  characters: visual.characters.filter(
                    (c) => c.id !== character.id,
                  ),
                })
              }
            >
              移除人物
            </Button>
          </div>
          <p>移除前，请先从分镜的“本页出现的人物”中取消关联。</p>
          <Field label="人物称呼">
            <input
              value={character.name}
              disabled={busy}
              onChange={(e) =>
                updateCharacter(character.id, { name: e.target.value })
              }
            />
          </Field>
          <div className="board-two-fields">
            <Field label="外观与发型">
              <textarea
                rows={2}
                value={character.appearance}
                disabled={busy}
                onChange={(e) =>
                  updateCharacter(character.id, { appearance: e.target.value })
                }
              />
            </Field>
            <Field label="服饰特征">
              <textarea
                rows={2}
                value={character.clothing}
                disabled={busy}
                onChange={(e) =>
                  updateCharacter(character.id, { clothing: e.target.value })
                }
              />
            </Field>
          </div>
          <fieldset className="board-fieldset">
            <legend>对应照片</legend>
            <PhotoChoices
              project={project}
              selected={character.photoIds}
              busy={busy}
              label={`${character.name || "新增人物"}的照片`}
              onChange={(photoIds) =>
                updateCharacter(character.id, { photoIds })
              }
            />
          </fieldset>
          <Field label="身份歧义与补充">
            <input
              value={character.uncertain}
              disabled={busy}
              placeholder="不确定是否为同一个人时，请在这里说明。"
              onChange={(e) =>
                updateCharacter(character.id, { uncertain: e.target.value })
              }
            />
          </Field>
          {character.uncertain && (
            <p className="inline-error">
              身份仍有不确定信息：{character.uncertain}
            </p>
          )}
          {character.reference && (
            <a
              href={mediaUrl(project.id, character.reference.path)}
              target="_blank"
              rel="noreferrer"
            >
              查看固定角色参考 ↗
            </a>
          )}
        </section>
      ))}
      <Button
        disabled={busy}
        onClick={() =>
          update({
            characters: [
              ...visual.characters,
              {
                id: `character-${crypto.randomUUID()}`,
                name: "",
                appearance: "",
                clothing: "",
                uncertain: "",
                photoIds: [],
              },
            ],
          })
        }
      >
        <Icon name="plus" size={16} />
        补充重复出现的人物
      </Button>
      <div className="board-two-fields">
        <Field label="关键地点（每行一项）">
          <textarea
            rows={3}
            value={visual.locations.join("\n")}
            disabled={busy}
            onChange={(e) => update({ locations: e.target.value.split("\n") })}
          />
        </Field>
        <Field label="关键物件（每行一项）">
          <textarea
            rows={3}
            value={visual.objects.join("\n")}
            disabled={busy}
            onChange={(e) => update({ objects: e.target.value.split("\n") })}
          />
        </Field>
      </div>
      <Field label="其他一致性说明">
        <textarea
          rows={3}
          value={visual.notes}
          disabled={busy}
          onChange={(e) => update({ notes: e.target.value })}
        />
      </Field>
      <div className="board-visual-save">
        {saved && <span role="status">视觉设定已保存到项目。</span>}
        <Button
          primary
          className="ls-shine"
          disabled={busy || !draft.dirty || Boolean(draft.conflict)}
          onClick={() => void save()}
        >
          保存视觉设定
        </Button>
      </div>
    </details>
  );
}
