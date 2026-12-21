# life-sketch · 制作模块与本地接口

源码引用、内置素材和默认运行数据都相对项目根目录解析，不依赖其他工程目录。

`npm run app` 从 `studio/start.ts` 启动：读取项目根目录的 `.env`（`process.loadEnvFile`），获取数据目录进程锁，选择本机端口，构建 Vite 网页并运行 HTTP 服务。只绑定 `127.0.0.1`，不会发布到外网。公开演示站是另一套静态构建（见文末），不运行这个服务。

## 模块

| 模块 | 职责 |
| --- | --- |
| `app/` | React 照片、故事、分镜、视觉设定、插画、放映与项目列表；按任务状态智能轮询（运行中 1.8 秒，否则 15 秒或窗口重新获得焦点时） |
| `app/JobBanner.tsx` | 任务横幅：已用时间（取 `job.startedAt`）、阶段清单、重试次数徽标、流式故事预览 |
| `app/Autopilot.tsx` | 一键成片开关与暂停提示；串联逻辑在服务端 |
| `app/api.ts` | 请求封装；上传前在浏览器把照片缩到长边 2048 px（转为 JPEG 质量 0.9，带透明的 PNG 保持 PNG；已足够小或浏览器无法解码的文件以及 HEIC 原样上传），用 XHR 上报真实上传进度 |
| `app/BoardStage.tsx` / `app/ScreenStage.tsx` | 视觉分镜与输出设置（配乐试听与音量、3:4 / 9:16）；专注放映、下载 MP4、导出 GIF / 封面 |
| `app/Showcase.tsx` | 固定完整案例与“照片 → 故事句 → 插画 → 影片片段”追溯 |
| `app/drafts.ts` / `app/project-state.ts` | 浏览器本机草稿与编辑基线；当前有效影片与历史提示判定 |
| `studio/types.ts` | 制作业务记录（Project、Job、settings、exports）与 Provider 合约 |
| `studio/store.ts` | 按项目隔离的文件存储、原子项目保存、旧版本快照、启动中断恢复 |
| `studio/service.ts` | 阶段门禁、任务与阶段清单、取消、局部依赖失效、一键成片串联、并行绘制、HEIC 转换、GIF / 封面导出、导入与版本校验 |
| `studio/providers.ts` | 项目内文本视觉与生图 API 适配器：输出校验重试、流式故事、超时；错误信息不回显远端响应或密钥 |
| `studio/music.ts` | 原创配乐目录 `musicTracks` 与 `musicFile(id)`；音频文件在 `public/music/` |
| `studio/render.ts` | 从母图派生图层，转换成渲染 Storyboard，Remotion bundle 缓存，渲染与完整解码验证（含音轨检查） |
| `studio/timeline.ts` / `src/timeline.ts` | 前端预览、影片与实际片长共享的帧时间轴 |
| `studio/composition.tsx` / `src/StoryboardVideo.tsx` | 接收传入项目分镜的纯动画入口；不读取根目录活动分镜 |
| `src/frame.ts` / `src/PaperFrame.tsx` | 画幅尺寸（3:4 为 1080×1440，9:16 为 1080×1920）、竖屏纸面背景、柔和阴影与手绘边角；淡入淡出包络 |
| `src/BackgroundMusic.tsx` | 配乐：按音量混入、首尾约 1.5 秒淡入淡出、裁到片长 |
| `studio/showcase.ts` | 冻结的只读完整案例与演示副本 |
| `studio/agent-package.ts` | 携带实际参考图、相对路径与逐任务版本的便携 ZIP（维护接口） |
| `studio/image-cli.ts` | 内部回归用的生图命令行（供 `scripts/plan-video.mjs` 调用）；正式入口是工作室 |
| `scripts/prepare-photos.ts` | 原文件不变的批量 JPG 准备；macOS HEIC 转换 |
| `scripts/make-music.py` | 用 numpy 从零合成 3 首原创配乐并编码为 AAC（见下文） |
| `demo/`、`scripts/package-demo.ts`、`scripts/build-demo.ts` | 静态演示站：数据打包、构建与分享卡片 |

## 业务记录与版本

照片观察、故事版本、分镜版本、人物设定与生图任务由业务模块管理，然后转换成动画 Storyboard。每个项目的视觉版本与时间轴版本分别记录。故事、照片或观察变化使下游归档；单页内容只影响当前页及显式依赖页；时长和转场复用母图。修改配乐或画幅只让当前影片失效，不影响插画。固定人物参考避免自动串联所有前后页。

新增字段在旧项目里全部缺省，读取时按默认值处理：

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `settings.autopilot` | `false` | 一键成片 |
| `settings.aspect` | `"3:4"` | `"9:16"` 时渲染 1080×1920 |
| `settings.music` | `{track: null, volume: 0.6}` | `track` 为配乐目录中的 id |
| `job.stages` | 无 | `{key, label, status}[]`，status 为 pending / running / done / failed |
| `job.partial` | 无 | 流式故事的最近一段文字（至多 1200 字） |
| `job.attempt` | 无 | 当前模型尝试次数（1–3） |
| `exports.gif` / `exports.cover` | 无 | 路径、创建时间与来源影片 |

每次异步任务保存前检查任务 ID、项目 revision 与 AbortSignal。取消后不再发起后续调用，已发外部请求的结果可能不确定；迟到结果不能覆盖新版本。等待故事 / 首图确认与 Agent 图片由制作状态表示，不作为错误或虚假进度。

## 模型调用：校验重试与流式故事

- **校验重试**：照片观察、故事和分镜的模型输出必须通过 JSON 解析和内容校验。不合格时把原因追加到请求中（“上一次输出不符合要求：<原因>。请修正后重新输出完整 JSON。”）再试，共至多 3 次；每次尝试通过 `onAttempt` 写入 `job.attempt`。系统提示与照片前缀在各次尝试间保持一致。网络错误和取消不进入这个循环，保持原有“结果不确定 / 已取消”语义。
- **流式故事**：故事生成默认以 `stream: true`（SSE Chat Completions）请求，约每 250 毫秒通过 `onPartial` 把累计文字写入 `job.partial`；服务不支持流式、在开始输出前就失败时回退到普通请求；已经开始输出后中断则按网络错误处理，既不回退也不重试。最终结果照样经过校验。`TEXT_STREAM=0` 关闭流式。
- **生图**：带照片或角色参考时使用 multipart `/images/edits`，否则 `/images/generations`；页面尺寸 `IMAGE_SIZE`（默认 1024x1536），角色参考 `IMAGE_CHARACTER_SIZE`（默认 1024x1024）。可能已计费的超时 / 中断从不自动重试。
- 超时统一由 `PROVIDER_TIMEOUT_MS`（默认 180000 毫秒）控制。

## 任务、阶段与一键成片

每个任务都写入阶段清单并随进度更新，例如：

- 故事：读取照片观察 → 撰写故事 → 校验格式
- 分镜：规划视觉设定与分镜 → 校验分镜
- 首图：角色 <名字> 参考图 … → 第 1 页
- 其余页面：第 2 页 … 第 N 页
- 渲染：准备素材 → 合成画面 → 编码检查

**一键成片**（`settings.autopilot`）在服务端串联，每次上传照片、打开开关、确认或任务成功结束后，按项目当前状态启动下一步：还没有与当前照片观察对应的故事时，自动开始故事任务（先读取照片观察，再撰写）；用户**确认故事**后自动生成分镜和第一页；用户**确认第一页**后自动绘制其余页面并渲染。两个确认点始终由人完成。任一步失败、或出现可能已计费的不确定生图结果时，串联停下并在页面说明原因。Agent 模式在插画阶段停下，由人导出任务包。

**并行绘制**：首图确认后，其余页面以 `IMAGE_CONCURRENCY` 并发（默认 2，最大 4）。取消与“结果不确定”语义按单个任务保留；一页失败不丢弃已完成的页面。

**HEIC**：上传接受 `.heic` / `.heif`。先用 sharp 解码；不支持且在 macOS 上时，用系统 `sips -s format jpeg` 转换到临时文件；否则返回明确错误，建议先运行 `npm run photos:prepare`。

## 渲染、配乐与导出

- **Bundle 缓存**：`render.ts` 按 `src/**` 与 `studio/composition.tsx` 内容的哈希缓存 Remotion `bundle()` 结果，同一进程内复用，源码变化时重新打包。
- **9:16 竖屏**：3:4 画页按比例居中放在纸纹背景上，加柔和阴影和静态手绘边角；不重排、不遮挡原画；时间轴时长不变。
- **配乐**：设置了 `settings.music.track` 时，用 Remotion `<Audio>` 按音量混入并淡入淡出、裁到片长；`verifyVideo` 要求恰好一条 AAC 音轨。未选配乐时以 muted 渲染并要求零音轨。影片元数据记录 `audio: boolean`。
- **原创配乐**：`scripts/make-music.py` 用 numpy 加法合成和合成混响生成 3 首 60–75 秒、可循环的曲子（八音盒、毛毡钢琴、温暖琶音），用 ffmpeg loudnorm 测量响度（约 -16 LUFS，真峰值不超过 -1.5 dBTP），编码为 AAC 128 kbps 写入 `public/music/`。Vite 会把它们复制到 `dist/` 供试听。
- **导出**：从当前有效影片用 ffmpeg 生成 GIF（palettegen；10 fps、最宽 540 px，30 秒以上为 8 fps、480 px）或 PNG 封面。没有有效影片时返回 409。

## HTTP 接口

返回业务 JSON；上传使用 `{files:[{name,data}...]}`（base64，浏览器已预先缩放）。

| 接口 | 功能 |
| --- | --- |
| `GET /api/config` | 服务是否就绪：`{text:{ready}, image:{ready}}`，不含模型名称或地址 |
| `GET /api/styles`, `GET /api/music` | 画风目录；配乐目录 `{id, name, mood, duration, url}[]` |
| `GET/POST /api/projects`, `GET/PATCH/DELETE /api/projects/:id` | 项目管理 |
| `POST/PATCH .../photos`, `DELETE .../photos/:photoId` | 上传（含 HEIC）、排序、观察修正、删除 |
| `POST .../story/generate`, `PUT .../story`, `POST .../story/confirm` | 故事生成（流式）、编辑与确认 |
| `POST .../storyboard/generate`, `PUT .../storyboard`, `PUT .../visual` | 分镜、照片去向与视觉设定 |
| `PATCH .../settings` | 画风 / 时长 / 效果，以及 `autopilot`、`aspect`、`music`（校验曲目存在、音量 0–1） |
| `POST .../first/generate`, `POST .../first/confirm`, `POST .../images/generate` | 首图与后续页门禁 |
| `POST .../scenes/:sceneId/retry`, `POST .../scenes/:sceneId/master` | 单页重画与明确页面对应的替换 |
| `GET .../agent/export`, `POST .../agent/import` | 分阶段 ZIP 与部分任务图片导入（维护接口，访客页面不展示） |
| `POST .../render`, `POST .../cancel` | 正式渲染与取消 |
| `POST .../export` | `{kind: "gif" \| "cover"}`，从当前有效影片导出 |
| `GET/HEAD .../download?kind=video\|gif\|cover` | 下载当前有效影片（默认）、GIF 或封面 |
| `GET /api/showcase`, `GET /api/showcase/:id`, `POST /api/showcase/:id/clone` | 只读完整案例与创建演示副本 |
| `GET/HEAD /media/:id/:relativePath`, `/showcase/:id/:path` | 项目内素材和视频（支持 Range）；案例素材 |

静态文件中，带内容哈希的 `/assets/*` 返回 `Cache-Control: public, max-age=31536000, immutable`；`index.html` 与 API 为 `no-store`。

## 完整案例与编辑状态

`studio/showcase.ts` 将真实完成版冻结到独立的 `.life-sketch/showcase`；`GET /api/showcase` 与 `/showcase/:id/:path` 提供只读展示，`POST /api/showcase/:id/clone` 才创建独立可编辑项目，副本名称自动编号（“… · 演示副本 2”“3”…）。案例资料不依赖当前工作项目的有效性，影片与母图在冻结时校验 SHA-256；副本使用独立文件和项目 ID。

`app/drafts.ts` 管理浏览器本机草稿、基线版本、写入快照归属与刷新后的工作区恢复；服务端故事保存 / 确认、分镜与视觉设定保存使用编辑基线版本拒绝过期提交。动画帧计算继续使用同一共享时间轴。

## 静态演示站

`demo/` 是独立的 React 静态页（`vite.demo.config.ts`），不接模型、不能上传。`scripts/package-demo.ts` 只从 `.life-sketch/showcase/` 中登记的固定案例读取素材，生成带内容哈希的 WebP / MP4 与 `data/cases.json`（schema `life-sketch-static-demo-v2`：`stories` 加 `cases`，同一故事的不同画风共用一个 story）。`scripts/build-demo.ts` 构建 `dist-demo/`，把数据内嵌进 HTML，生成 1200×630 分享卡片与 `robots.txt`，并附上许可文件。页面包括照片 / 插画对照、成片、照片追溯、“动手试试”（`demo/playground.tsx`）与“生成过程回放”（`demo/replay.tsx`）。

保留的画风 / 素材兼容脚本仅用于维护和回归。Remotion 组件测试入口读取 `tests/fixtures/renderer-storyboard.json` 中明确标记的固定素材。正式工作室所有任务均使用各自的项目目录。
