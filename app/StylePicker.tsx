import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { Project } from "../studio/types";
import type { Action, Style } from "./types";
import { reveal } from "./motion";
import { Button, Icon } from "./ui";

const categoryLabels: Record<string, string> = {
  diary: "日记与生活",
  line: "线描与讲解",
  crayon: "蜡笔与彩铅",
  ink: "水墨与国风",
  watercolor: "水彩与淡彩",
  gouache: "水粉与绘本",
  print: "版画与印刷",
  collage: "拼贴与纸艺",
  graphic: "几何与平面",
  comic: "漫画与幽默",
  animation: "动画与材质",
};

export function StylePicker({
  project,
  styles,
  featured,
  busy,
  act,
}: {
  project: Project;
  styles: Style[];
  featured: string[];
  busy: boolean;
  act: Action;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [candidateId, setCandidateId] = useState(project.settings.style);
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const current = styles.find((s) => s.id === project.settings.style);
  const candidate = styles.find((s) => s.id === candidateId) || current;
  const featuredStyles = [
    ...new Set([
      "colored-pencil-diary",
      "emotional-watercolor-sketch",
      "ink-wash",
      "minimal-line-explainer",
      ...featured,
    ]),
  ]
    .filter((id) => id !== project.settings.style && featured.includes(id))
    .map((id) => styles.find((s) => s.id === id))
    .filter((s): s is Style => Boolean(s))
    .slice(0, 4);
  const categories = [...new Set(styles.map((s) => s.category))];
  const filtered = styles.filter(
    (s) =>
      (!category || s.category === category) &&
      (!search ||
        `${s.name_zh} ${s.name_en || ""} ${s.summary || s.description || ""} ${s.category} ${s.id}`
          .toLowerCase()
          .includes(search.toLowerCase())),
  );
  useEffect(() => {
    if (open) dialog.current?.showModal();
    else dialog.current?.close();
  }, [open]);
  useEffect(() => {
    if (!open) setCandidateId(project.settings.style);
  }, [project.settings.style, open]);
  const showLibrary = (id = project.settings.style) => {
    setCandidateId(id);
    setConfirming(false);
    setOpen(true);
  };
  const apply = async () => {
    if (!candidate || candidate.id === project.settings.style) {
      setOpen(false);
      return;
    }
    setSaving(true);
    try {
      const result = await act("/settings", "PATCH", { style: candidate.id });
      if (result) {
        setConfirming(false);
        setOpen(false);
      }
    } finally {
      setSaving(false);
    }
  };
  return (
    <section
      className="board-style-picker panel"
      aria-label="画风选择"
      {...reveal("up", 0)}
    >
      <span className="board-style-tape" aria-hidden="true" />
      <button
        className="board-selected-style"
        disabled={busy}
        onClick={() => showLibrary()}
        aria-label={`查看当前画风：${current?.name_zh || project.settings.style}`}
      >
        {current?.example_image ? (
          <img
            src={`/${current.example_image}`}
            alt={`${current.name_zh}画风参考`}
          />
        ) : (
          <span className="board-style-empty">
            <Icon name="photo" size={28} />
          </span>
        )}
        <span>
          <span className="board-style-label">当前画风</span>
          <strong>{current?.name_zh || project.settings.style}</strong>
          <span>
            {current?.summary ||
              current?.description ||
              "照片内容重新绘制，保留生活本来的细节。"}
          </span>
          <span className="board-style-link">查看大图与说明 ↗</span>
        </span>
      </button>
      <div className="board-style-featured">
        <span className="board-style-label">精选笔触</span>
        <div>
          {featuredStyles.map((style, index) => (
            <button
              key={style.id}
              style={{ "--i": index } as CSSProperties}
              className={style.id === project.settings.style ? "selected" : ""}
              disabled={busy}
              aria-label={`预览画风：${style.name_zh}`}
              onClick={() => showLibrary(style.id)}
            >
              {style.example_image ? (
                <img src={`/${style.example_image}`} alt="" loading="lazy" />
              ) : (
                <Icon name="photo" />
              )}
              <span>{style.name_zh.replace(/（默认）/, "")}</span>
            </button>
          ))}
        </div>
        <Button
          quiet
          className="board-style-browse"
          disabled={busy}
          onClick={() => showLibrary()}
        >
          浏览完整画风图库 <Icon name="arrow" size={16} />
        </Button>
      </div>
      <dialog
        ref={dialog}
        className="style-library-dialog"
        onClose={() => {
          setOpen(false);
          setConfirming(false);
        }}
        onCancel={(e) => {
          if (saving) e.preventDefault();
        }}
        aria-labelledby="style-library-heading"
      >
        <header>
          <div>
            <span className="board-style-label">选择适合这段生活的表达</span>
            <h2 id="style-library-heading">画风图库</h2>
          </div>
          <button
            className="icon-button"
            aria-label="关闭画风图库"
            disabled={saving}
            onClick={() => setOpen(false)}
          >
            <Icon name="close" />
          </button>
        </header>
        {confirming ? (
          <section
            className="style-change-confirm"
            role="alertdialog"
            aria-labelledby="style-change-heading"
          >
            {candidate?.example_image && (
              <img
                className="style-change-preview"
                src={`/${candidate.example_image}`}
                alt=""
                aria-hidden="true"
              />
            )}
            <h3 id="style-change-heading">
              确认切换为「{candidate?.name_zh}」？
            </h3>
            <p>
              画风会影响全片。当前 {project.storyboard?.scenes.length || 0}{" "}
              页插画和影片会归档为历史版本，需要重新制作必要的角色参考、试画并确认首图。
            </p>
            <p>故事、照片和分镜正文会保留。你可以先取消，继续查看其他画风。</p>
            <div>
              <Button disabled={saving} onClick={() => setConfirming(false)}>
                返回比较
              </Button>
              <Button
                primary
                className="ls-shine"
                disabled={busy || saving}
                onClick={() => void apply()}
              >
                {saving ? "正在切换…" : "确认切换画风"}
              </Button>
            </div>
          </section>
        ) : (
          <>
            <div className="style-library-layout">
              <aside className="style-candidate">
                {candidate?.example_image && (
                  <div className="style-candidate-print">
                    <img
                      key={candidate.id}
                      src={`/${candidate.example_image}`}
                      alt={`${candidate.name_zh}大图预览`}
                    />
                  </div>
                )}
                <h3 key={candidate?.id}>{candidate?.name_zh || "选择一种画风"}</h3>
                <p>
                  {candidate?.summary ||
                    candidate?.description ||
                    "画风参考仅用于线条、配色与画材，不会把示例中的人物或情节带入你的故事。"}
                </p>
                {candidate?.best_for?.length ? (
                  <p>适合：{candidate.best_for.join("、")}</p>
                ) : null}
                <p className="muted">
                  示例用于比较画材与笔触。你的插画会依据自己的照片与分镜重新绘制。
                </p>
                <Button
                  primary
                  className="ls-shine"
                  disabled={
                    busy ||
                    saving ||
                    !candidate ||
                    candidate.id === project.settings.style
                  }
                  onClick={() => setConfirming(true)}
                >
                  {candidate?.id === project.settings.style
                    ? "当前使用的画风"
                    : "使用这款画风"}
                </Button>
              </aside>
              <div className="style-library-browser">
                <div className="style-library-controls">
                  <input
                    type="search"
                    aria-label="搜索完整画风图库"
                    placeholder="搜索水彩、彩铅或画风名称"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                  <select
                    aria-label="筛选画风分类"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                  >
                    <option value="">全部分类</option>
                    {categories.map((value) => (
                      <option value={value} key={value}>
                        {categoryLabels[value] || value}
                      </option>
                    ))}
                  </select>
                </div>
                <p className="muted">
                  {filtered.length} 种画风 · 点击图片比较，确认后才会应用
                </p>
                <div className="style-library-grid">
                  {filtered.map((style, index) => (
                    <button
                      key={style.id}
                      aria-pressed={candidate?.id === style.id}
                      className={candidate?.id === style.id ? "selected" : ""}
                      style={{ "--i": Math.min(index, 14) } as CSSProperties}
                      onClick={() => setCandidateId(style.id)}
                    >
                      {style.example_image ? (
                        <span className="style-swatch-art">
                          <img
                            src={`/${style.example_image}`}
                            alt=""
                            loading="lazy"
                          />
                        </span>
                      ) : (
                        <span className="style-swatch-art">
                          <Icon name="photo" />
                        </span>
                      )}
                      <strong>{style.name_zh}</strong>
                      {style.id === project.settings.style && (
                        <span className="style-current-label">正在使用</span>
                      )}
                      {candidate?.id === style.id && (
                        <span className="style-selected-stamp" aria-hidden="true">
                          <Icon name="check" size={18} />
                        </span>
                      )}
                    </button>
                  ))}
                </div>
                {!filtered.length && (
                  <p className="info-note">
                    没有找到匹配的画风，试试其他关键词或分类。
                  </p>
                )}
              </div>
            </div>
          </>
        )}
      </dialog>
    </section>
  );
}
