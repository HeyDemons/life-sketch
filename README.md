<div align="center">

# Life Sketch · 生活手绘工作室

把一组普通的生活照片，变成可逐页编辑的手绘绘本与带原创配乐的手绘短片。

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.12.0-339933?logo=node.js&logoColor=white)](package.json)
[![Remotion](https://img.shields.io/badge/Remotion-4.0-0B84F3)](https://www.remotion.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)](tsconfig.json)

[English](README.en.md) · [在线演示（Live Demo）](https://life-sketch.demonsovo.me) · [架构文档](docs/ARCHITECTURE.md)

</div>

---

**Life Sketch** 是一个运行在本地电脑上的照片叙事与手绘短片制作工作室：

1. **看懂照片**：逐张记录画面中的可见人物、场景与不确定信息，故事创作严格以照片事实为依据，支持人工纠正事实，不编造未发生的情节。
2. **分步共创**：先流式生成故事并由你确认，再规划分镜、角色参考与首张样图；确认画风与手写中文后，其余页面并发绘制，每张照片都可追溯到它在影片中的对应片段。
3. **手绘成片**：基于 Remotion 合成「逐层绘制」或「整页翻书」动画，支持 3:4 与 9:16 竖屏纸纹画框、原创合成配乐，以及 MP4 / GIF / PNG 封面导出。

> **说明**：[在线演示站](https://life-sketch.demonsovo.me) 是由 `demo/` 构建的纯静态展示页（无后端模型调用、不支持上传），用于体验照片与插画对照、影片片段追溯、「动手试试」动画交互与「生成过程回放」。完整的照片上传与生成制作流程请按下方「快速开始」在本机运行。

## 目录

- [演示截图](#演示截图)
- [核心特性](#核心特性)
- [快速开始](#快速开始)
- [配置说明](#配置说明)
- [工作流程与架构](#工作流程与架构)
- [常用命令与测试](#常用命令与测试)
- [使用说明与注意事项](#使用说明与注意事项)
- [致谢与许可](#致谢与许可)

## 演示截图

<p align="center">
  <img src="docs/images/people-film.gif" width="360" alt="人物故事《一起包出来的饺子》翻书短片预览">
</p>
<p align="center"><sub>《一起包出来的饺子》：9 张生活照片 → 7 页暖光童画绘本 → 29.8 秒翻书短片（GIF 为无声预览，成片带原创配乐）</sub></p>

### 本机制作工作室

| 首页与作品对照 | 分镜、配乐与画幅设置 |
| :---: | :---: |
| <img src="docs/images/studio-home.webp" alt="工作室首页：照片与手绘插画拖动对照"> | <img src="docs/images/studio-storyboard.webp" alt="分镜设置：时长、动画效果、配乐试听与画幅切换"> |
| 拖动对比原照片与手绘插画，左侧管理作品库 | 调整目标长度、动画、配乐与 3:4 / 9:16 画幅（仅重渲染，不重画插画） |

| 手绘成册与逐页修正 | 放映室与多格式导出 |
| :---: | :---: |
| <img src="docs/images/studio-pages.webp" alt="手绘成册：首图确认后其余页面并发生成"> | <img src="docs/images/studio-screening.webp" alt="放映与导出：MP4、GIF 动图与封面导出"> |
| 首图确认后其余页面并行绘制，支持写修正说明重画或本地替换 | 预览成片并导出 MP4、GIF 动图与 PNG 封面 |

### 静态演示站（`demo/`）

| 故事与画风切换 | 照片到影片片段追溯 |
| :---: | :---: |
| <img src="docs/images/demo-hero.webp" alt="演示站首页：故事切换与照片插画对照"> | <img src="docs/images/demo-trace.webp" alt="照片到故事句、插画与影片片段追溯"> |

| 交互式「动手试试」 | 移动端适配（390 px） |
| :---: | :---: |
| <img src="docs/images/demo-playground.webp" alt="演示站动手试试：浏览器内体验翻书与逐层绘制"> | <img src="docs/images/demo-mobile.webp" width="240" alt="演示站移动端视图"> |

## 核心特性

- **忠于照片的事实约束**：先生成每张照片的可见内容与不确定项（支持人工纠正地点、人物与活动），再基于确认后的观察撰写故事，避免凭空虚构剧情或人物关系。
- **流式输出与校验重试**：支持 SSE 流式输出故事正文（不支持时自动回退）；照片观察、故事与分镜输出均经过 JSON 与业务规则校验，不合格时自动携带错误原因重试（最多 3 次）。
- **两个人工确认门禁**：确认故事后再生成分镜；先生成角色参考与第 1 页样图，人工确认画风与手写文字后再并发绘制其余页面（`IMAGE_CONCURRENCY` 可配 1–4）。
- **一键成片与阶段追踪**：开启后自动衔接下一可用步骤并在两个确认点暂停；任务横幅实时展示阶段清单、已用时间与重试状态，单页超时或中断不会丢弃已完成页面。
- **丰富画风与局部重做**：内置 297 种手绘风格与 30 种主题配色（[`references/handdrawn-style-library.json`](references/handdrawn-style-library.json)），支持自定义参考图分析；支持单页带修正说明重画或上传本地图片替换；修改时长、转场、配乐或画幅仅触发重新渲染。
- **Remotion 动画与原创配乐**：支持逐层绘制（文字 → 线稿 → 细节 → 上色）与整页翻书效果；内置 3 首基于 numpy 从零合成的原声背景音乐（[`scripts/make-music.py`](scripts/make-music.py)），渲染时自动淡入淡出并裁剪到片长。
- **9:16 竖屏与直接上传 HEIC**：支持一键切换 `1080×1920` 竖屏纸纹画框（原画不裁切）；浏览器端自动缩放 JPG/PNG/WebP（长边 2048 px）并上报真实进度，支持直接上传 HEIC/HEIF。

## 快速开始

### 环境要求

- **Node.js** `>= 22.12.0`
- **ffmpeg / ffprobe**（用于音频处理、GIF/封面导出及成片解码校验）
- **Chrome / Chromium**（Remotion 渲染使用；macOS 自动检测 Google Chrome，其他环境可通过 `CHROME_EXECUTABLE` 指定）

### 安装与启动

```sh
git clone https://github.com/HeyDemons/life-sketch.git
cd life-sketch
npm ci
cp .env.example .env
# 编辑 .env，填入你的文本/视觉模型与生图 API 配置
npm run app
```

启动后访问终端输出的地址（默认从 `http://127.0.0.1:4310` 起自动选择空闲端口，服务仅绑定 `127.0.0.1`）。

- **零配置体验界面**：不填写任何 API 密钥也可以正常启动工作室、创建项目与上传照片。
- **数据隔离存储**：项目数据默认保存在已被 `.gitignore` 忽略的 `.life-sketch/` 目录（可通过 `LIFE_SKETCH_DATA_DIR` 修改）。
- **关于示例作品**：演示所用的原始生活照片与已冻结样片不随仓库分发，克隆后的本地工作室默认为空；成品效果可访问 [在线演示站](https://life-sketch.demonsovo.me)。
- **前端热更新开发**：先运行 `npm run app` 启动后端，再在另一终端执行 `PORT=<后端端口> npx vite`。

## 配置说明

所有服务端凭据均保存在本地 [`.env`](.env.example) 中，不会暴露给前端页面（`GET /api/config` 仅返回服务是否就绪）：

- **文本与照片观察**：兼容 OpenAI Chat Completions + JSON 输出的接口（默认 DeepSeek）；照片观察需支持 `image_url` 多模态输入，可通过 `TEXT_VISION_*` 单独指定视觉模型。
- **插画绘制**：兼容 OpenAI Images API，需支持 `POST /images/generations` 与带参考图的 multipart `POST /images/edits`（返回 `b64_json`）。也支持指向本地或局域网的 OpenAI 兼容代理：

```sh
IMAGE_BASE_URL=http://127.0.0.1:8080/v1
IMAGE_MODEL=<代理提供的图像模型名>
IMAGE_API_KEY=<代理要求的密钥>
```

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `TEXT_API_KEY` / `DEEPSEEK_API_KEY` | 无 | 文本服务密钥（`TEXT_API_KEY` 优先） |
| `TEXT_BASE_URL` | `https://api.deepseek.com` | 文本服务基础地址 |
| `TEXT_MODEL` | `deepseek-flash` | 文本模型名称 |
| `TEXT_VISION_API_KEY` / `TEXT_VISION_BASE_URL` / `TEXT_VISION_MODEL` | 沿用 `TEXT_*` | 独立的照片观察视觉服务配置 |
| `TEXT_STREAM` | 开启 | 故事流式输出；设为 `0` / `false` / `off` 关闭 |
| `PROVIDER_TIMEOUT_MS` | `180000` | 单次模型请求超时（毫秒） |
| `IMAGE_API_KEY` / `OPENAI_API_KEY` | 无 | 生图服务密钥（`IMAGE_API_KEY` 优先） |
| `IMAGE_BASE_URL` | `https://api.openai.com/v1` | 生图服务基础地址 |
| `IMAGE_MODEL` | `gpt-image-2` | 生图模型名称 |
| `IMAGE_SIZE` | `1024x1536` | 页面插画输出尺寸 |
| `IMAGE_CHARACTER_SIZE` | `1024x1024` | 角色参考图尺寸 |
| `IMAGE_CONCURRENCY` | `2` | 首图确认后并发绘制页数（1–4） |
| `PORT` | 从 `4310` 起自动选择 | 固定监听端口 |
| `LIFE_SKETCH_DATA_DIR` | `.life-sketch/` | 本地项目数据根目录 |
| `CHROME_EXECUTABLE` | 自动检测 | 渲染使用的 Chrome 可执行文件路径 |
| `FFMPEG_PATH` | `ffmpeg` | GIF / 封面导出使用的 ffmpeg 路径 |
| `DEMO_SITE_URL` | `https://life-sketch.demonsovo.me` | `npm run build:demo` 生成分享卡片与 `og:url` 时使用的公开地址 |

完整配置注释见 [`.env.example`](.env.example)。

## 工作流程与架构

### 创作流程

`上传照片（1–20 张）` → `检查与纠正照片观察` → `流式生成并编辑故事` → **`确认故事`** → `规划分镜与视觉设定` → `生成角色参考与第 1 页` → **`确认第 1 页`** → `并行绘制其余页面` → `选择动画、配乐与画幅` → `渲染并导出 MP4 / GIF / 封面`

### 系统架构

```mermaid
flowchart LR
  subgraph Browser["浏览器 · app/ (React + Vite)"]
    UI["照片 / 故事 / 分镜 / 插画 / 放映"]
    Drafts["本机草稿 drafts.ts"]
  end
  subgraph Studio["本机服务 · studio/ (Node.js, 127.0.0.1)"]
    Server["server.ts<br/>HTTP API 与静态资源"]
    Service["service.ts<br/>任务队列、阶段、一键成片、导出"]
    Providers["providers.ts<br/>校验重试与流式输出"]
    Store["store.ts<br/>按项目隔离的文件存储"]
    Render["render.ts<br/>图层派生、缓存与解码验证"]
    Showcase["showcase.ts<br/>只读完整案例"]
    Music["music.ts<br/>原创配乐目录"]
  end
  subgraph Models["外部模型服务"]
    Text["Chat Completions<br/>文本与视觉"]
    Image["OpenAI 兼容 Images API<br/>generations 与 edits"]
  end
  subgraph Video["src/ (Remotion)"]
    Comp["逐层绘制与翻书合成"]
    Frame["PaperFrame 9:16 纸纹画框"]
    Audio["BackgroundMusic 淡入淡出"]
  end
  Data[(".life-sketch/projects")]
  FF["ffmpeg / ffprobe"]
  Demo["demo/ + scripts/build-demo.ts<br/>静态演示站 dist-demo/"]

  UI --> Server
  Drafts -.-> UI
  Server --> Service
  Service --> Providers
  Providers --> Text
  Providers --> Image
  Service --> Store
  Store --> Data
  Service --> Render
  Render --> Comp
  Comp --> Frame
  Comp --> Audio
  Music --> Audio
  Render --> FF
  Service --> FF
  Showcase --> Demo
```

### 目录结构

```text
life-sketch/
├── app/          # React + TypeScript 本地工作室前端
├── studio/       # Node.js 后端服务、模型适配器、项目存储与渲染编排
├── src/          # Remotion 视频合成组件与共享时间轴
├── demo/         # 独立静态演示站前端（交互体验与过程回放）
├── scripts/      # 静态站构建、照片批量准备、画风库与原创配乐合成脚本
├── references/   # 297 种手绘风格与 30 种配色库、标准参考预览图
├── public/       # 自托管字体（OFL）与原创背景音乐（AAC）
├── docs/         # 架构说明与照片准备文档
└── tests/        # 单元测试、HTTP/服务集成测试、UI 测试与渲染验证
```

更多模块与 HTTP 接口细节见 [架构文档](docs/ARCHITECTURE.md)。如需预先批量清理 EXIF 或转换大量照片，请参阅 [本地照片准备](docs/PHOTO_PREPARATION.md)。

## 常用命令与测试

```sh
npm run app          # 构建前端并启动本机工作室服务
npm run check        # 类型检查 + 前端构建 + 画风库校验 + 全部单测/UI/演示站模型测试
npm run check:full   # 包含真实 Remotion 视频渲染与 ffprobe 完整解码检查
npm run test:studio  # 工作室服务、Provider（流式/重试）与照片处理测试
npm run test:ui      # React 界面交互测试（Vitest + jsdom）
npm run test:demo    # 静态演示站数据模型测试
npm run test:render  # 真实视频渲染与解码验证
npm run build:demo   # 构建静态演示站到 dist-demo/（需本地已有 showcase 案例）
```

> 单元测试均基于临时目录与可控 Mock Provider，不会调用真实外部模型，也不会读写你的本地项目目录。

## 使用说明与注意事项

- **本地单用户运行**：服务仅监听 `127.0.0.1`，不包含多用户登录或云端存储；静态演示站仅供只读展示。
- **生图超时不自动重发**：调用生图接口若发生超时或网络中断，远端服务可能已经产生计费，系统会将该页标记为「结果不确定」并交由用户决定是否手动重画。
- **手写文字人工核对**：插画中的手写中文直接由生图模型绘制并保留在母图中，程序不会用系统字体覆盖；如出现错字，可填写修正说明重画或替换为自定义图片。
- **非 macOS 下的 HEIC**：`npm run app` 在 macOS 上支持调用系统 `sips` 解码 HEIC；其他系统取决于本机 `libvips` 是否包含 HEIF 解码器，也可先用 `npm run photos:prepare` 批量转换为 JPG。

## 致谢与许可

- 本项目源码基于 [MIT License](LICENSE) 开源。
- 部分动画组件、素材处理工具及早期手绘风格与配色元数据来源于 MIT 许可的开源项目（`gnipbao`、[threerocks/hand-drawn-styles](https://github.com/threerocks/hand-drawn-styles)、[yang0/handraw-style](https://github.com/yang0/handraw-style)）。
- 手写字体：[马善政 Ma Shan Zheng](https://fonts.google.com/specimen/Ma+Shan+Zheng)（SIL Open Font License 1.1）。
- 人物演示照片：Gustavo Fring / [Pexels](https://www.pexels.com/@gustavo-fring/)（Pexels License）。
- 背景音乐：由 [`scripts/make-music.py`](scripts/make-music.py) 使用 numpy 原创合成，不含第三方采样。
- 视频合成基于 [Remotion](https://www.remotion.dev/)，使用时请遵守其许可条款。

完整的第三方声明与许可文本见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
