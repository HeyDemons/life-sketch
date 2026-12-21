import type { Project } from "../studio/types";
import { mediaUrl } from "./api";
import { Icon, Button, Field } from "./ui";
import type { Action } from "./types";
import { usePersistentDraft } from "./drafts";
import { InkHeading } from "./InkHeading";

export function StoryStage({
  project,
  act,
  busy,
  textReady,
  onNext,
}: {
  project: Project;
  act: Action;
  busy: boolean;
  textReady: boolean;
  onNext: () => void;
}) {
  const draft = usePersistentDraft({
    projectId: project.id,
    stage: "story",
    version: `${project.observationVersion}:${project.story?.version ?? 0}`,
    initial: {
      title: project.story?.title || "",
      summary: project.story?.summary || "",
      body: project.story?.body || "",
    },
  });
  const { title, summary, body } = draft.value;
  const dirty = draft.dirty;
  const update = (field: "title" | "summary" | "body", value: string) =>
    draft.setValue((previous) => ({ ...previous, [field]: value }));
  const save = async () => {
    if (draft.conflict) return;
    const p = await act("/story", "PUT", {
      title,
      summary,
      body,
      expectedStoryVersion: project.story?.version ?? 0,
      expectedObservationVersion: project.observationVersion,
    });
    if (p?.story)
      draft.commit(
        { title: p.story.title, summary: p.story.summary, body: p.story.body },
        `${p.observationVersion}:${p.story.version}`,
      );
    return p;
  };
  const confirm = async () => {
    if (draft.conflict) return;
    if (project.story?.confirmed && !dirty) {
      onNext();
      return;
    }
    const saved = dirty ? await save() : project;
    if (
      saved &&
      (await act("/story/confirm", "POST", {
        expectedStoryVersion: saved.story?.version ?? 0,
        expectedObservationVersion: saved.observationVersion,
      }))
    )
      onNext();
  };
  return (
    <>
      <div className="section-heading">
        <div>
          <span className="eyebrow">02 / WRITE YOUR STORY</span>
          <h2>
            <InkHeading text="先把故事，说成你喜欢的样子。" accent="喜欢" />
          </h2>
          <p>故事来自照片与补充信息。此时只写故事，确认后才开始安排画面。</p>
        </div>
        {project.story && (
          <span className={`pill ${project.story.confirmed ? "green" : ""}`}>
            {project.story.confirmed ? "故事已确认" : "待你确认"}
          </span>
        )}
      </div>
      {!textReady && (
        <div className="info-note">
          自动写作暂时不可用。你可以先写下自己的故事，稍后再试。
        </div>
      )}
      <div
        className={`draft-status ${draft.conflict || draft.storageError ? "attention" : ""}`}
        role="status"
      >
        {draft.storageError ||
          (draft.conflict
            ? "这份故事已有新的修改。你的草稿已保留，可以先下载草稿，再与最新内容核对。"
            : dirty
              ? `${draft.restored ? "已恢复编辑草稿。" : ""}草稿已保存在此浏览器。完成后请保存故事。`
              : "当前内容已保存到项目。")}
        {draft.savedAt && dirty && (
          <time>
            最近暂存 {new Date(draft.savedAt).toLocaleTimeString("zh-CN")}
          </time>
        )}
        {draft.conflict && (
          <>
            <Button
              quiet
              onClick={() => {
                const content = `${title}\n${summary}\n\n${body}`;
                const url = URL.createObjectURL(
                  new Blob([content], { type: "text/plain;charset=utf-8" }),
                );
                const a = document.createElement("a");
                a.href = url;
                a.download = "生活故事-编辑草稿.txt";
                a.click();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
              }}
            >
              下载编辑草稿
            </Button>
            <Button
              quiet
              onClick={() => {
                if (
                  window.confirm(
                    "恢复已保存的故事会丢弃当前草稿。请先下载需要保留的内容，继续？",
                  )
                )
                  draft.clear();
              }}
            >
              恢复已保存的故事
            </Button>
          </>
        )}
      </div>
      <div className="story-layout">
        <section className="panel story-editor">
          <span className="notebook-rings" aria-hidden="true" />
          <div className="panel-toolbar">
            <h3>我的故事</h3>
            <Button
              quiet
              disabled={busy || !project.photos.length || !textReady}
              onClick={() => {
                if (
                  !project.story ||
                  window.confirm("重新生成会归档当前故事及下游作品，继续？")
                )
                  void act("/story/generate");
              }}
            >
              {project.story ? "重新生成故事" : "从照片生成故事"}
              <span>✦</span>
            </Button>
          </div>
          <Field label="标题">
            <input
              value={title}
              placeholder="这一段生活的名字"
              maxLength={100}
              disabled={busy}
              onChange={(e) => update("title", e.target.value)}
            />
          </Field>
          <Field label="一句话简介">
            <input
              value={summary}
              placeholder="用一句话，记住这段故事"
              maxLength={300}
              disabled={busy}
              onChange={(e) => update("summary", e.target.value)}
            />
          </Field>
          <Field label="故事正文">
            <textarea
              className="story-body"
              rows={13}
              value={body}
              placeholder="从照片生成故事，或在这里写下自己的生活片段……"
              maxLength={20000}
              disabled={busy}
              onChange={(e) => update("body", e.target.value)}
            />
          </Field>
          <div className="editor-footer">
            <small>{body.length} 字</small>
            <Button
              disabled={
                busy ||
                !body.trim() ||
                !title.trim() ||
                !dirty ||
                draft.conflict
              }
              onClick={() => void save()}
            >
              保存到项目
            </Button>
          </div>
        </section>
        <aside className="story-notes ls-tape">
          <h3>故事的小约定</h3>
          <p>真实的细节，比完整的情节更动人。照片内容少，故事短一点也很好。</p>
          <ul>
            <li>不同日期的照片可以各自发生。</li>
            <li>未知地点、人物关系与未入镜者外貌，请补充后再写。</li>
            <li>可以增加心情和连接句，具体事件以照片和你的说明为依据。</li>
          </ul>
          <div className="mini-photos">
            {project.photos.slice(0, 6).map((p) => (
              <img
                key={p.id}
                src={mediaUrl(project.id, p.thumbnail)}
                alt={p.name}
              />
            ))}
          </div>
          <p className="muted">
            返回“生活照片”可展开每张照片的观察记录，修正后重新生成故事。
          </p>
          {project.story?.confirmed && (
            <p className="info-note">
              修改正文后，需要再次确认。已有分镜和插画将归档。
            </p>
          )}
        </aside>
      </div>
      <div className="stage-footer">
        <p>确认表示这份正文将作为分镜与画面的依据。</p>
        <Button
          primary
          disabled={
            busy ||
            !project.photos.length ||
            !title.trim() ||
            !body.trim() ||
            draft.conflict
          }
          onClick={() => void confirm()}
        >
          {project.story?.confirmed && !dirty
            ? "下一步：安排分镜"
            : "确认故事，安排分镜"}
          <Icon name="arrow" size={17} />
        </Button>
      </div>
    </>
  );
}
