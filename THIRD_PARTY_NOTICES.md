# 第三方许可与素材说明

本项目复用了以下代码与素材，所需版权与许可集中保留于此。依赖包自己的许可证保留原样。用户上传照片与本地生成作品不属于发行素材，也不会随仓库发布。

## 动画、素材处理与画风基础

动画组件、素材处理工具与画风基础包含按以下 MIT 许可复用的部分。此处保留必要的版权与许可全文。

```text
MIT License

Copyright (c) 2026 gnipbao

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## 早期手绘配方

```text
The style entries marked "repo-adapted" in handdrawn-style-library.json are
adapted from:

  hand-drawn-styles
  https://github.com/threerocks/hand-drawn-styles

MIT License

Copyright (c) 2026 liulei

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## 画风与配色文本资料

来源：https://github.com/yang0/handraw-style ，来源版本与文件校验值见 references/vendor/yang0-handraw-style/source.json。仅引入文本元数据；标准预览图来自本项目基础库的生成记录，未引入该来源的样例图片。

```text
MIT License

Copyright (c) 2026 yang0

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## 马善政字体

public/fonts/MaShanZheng-Regular.ttf 及工作室网页自托管的 public/fonts/MaShanZheng-Regular.woff2（同一字体的格式转换）按 SIL Open Font License 1.1 使用，完整许可见 public/fonts/OFL-MaShanZheng.txt。公开展示站使用其字符子集 demo/fonts/MaShanZheng-demo.woff2（同一许可，构建时随附 OFL-MaShanZheng.txt）。正式工作室影片保留母图中的手写文字，不以字体覆盖错误中文。

## 人物样例照片

人物样例（“周末一起包饺子”，9 张）均为摄影师 **Gustavo Fring** 在 Pexels 上发布的同一组拍摄：https://www.pexels.com/@gustavo-fring/

- 许可：Pexels License，https://www.pexels.com/license/ 。可免费使用和修改，不要求署名；此处仍按惯例署名“Photos: Gustavo Fring / Pexels”。
- 使用限制（摘自许可页）：不得以负面或冒犯的方式呈现可识别的人物；不得出售未经修改的副本；不得暗示照片中的人物为产品背书；不得将照片再发布到其他图库或壁纸平台；不得用作商标的一部分。
- 各照片页面于 2026-11-21 核对，均标为 Free 并链接到 Pexels License：

1. https://www.pexels.com/photo/a-couple-holding-fruits-7488988/
2. https://www.pexels.com/photo/a-couple-preparing-food-7488992/
3. https://www.pexels.com/photo/couple-having-fun-while-preparing-food-together-7488997/
4. https://www.pexels.com/photo/a-man-cooking-in-the-kitchen-7489015/
5. https://www.pexels.com/photo/people-putting-a-flour-on-the-table-7489005/
6. https://www.pexels.com/photo/a-couple-preparing-food-7489002/
7. https://www.pexels.com/photo/a-man-holding-a-tray-of-raw-dim-sum-7489004/
8. https://www.pexels.com/photo/a-woman-smiling-while-holding-a-wooden-chopping-board-with-dumplings-7489016/
9. https://www.pexels.com/photo/a-man-and-woman-doing-high-five-while-looking-at-each-other-7489012/

用这些照片制作的插画与影片属于本项目的演示用衍生作品。“秋意留在透明伞上”样例使用的是真实生活照片，已获照片当事人授权在公开展示站中展示，不属于上述 Pexels 素材。

## 背景音乐

public/music/ 中的 3 首背景音乐（纸灯笼、秋日散步、晨光）为本项目原创，由 scripts/make-music.py 用 numpy 以加法合成与合成混响从零生成，再用 ffmpeg 编码为 AAC。没有使用任何下载的音乐、采样或录音。

## 软件依赖

Node、React、Vite、TypeScript、Remotion、sharp、fflate 等遵循各自随包提供的许可；Remotion 的使用另遵循其发布许可条件。未修改依赖许可。
