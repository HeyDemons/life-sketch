# 本地照片准备

工作室网页现在直接接受 JPG、PNG、WebP 和 HEIC / HEIF：HEIC 先用 sharp 解码，macOS 上不支持时改用系统 `sips` 转换；其他系统缺少 HEIF 解码器时会提示使用下面的脚本。需要批量转换、或想在上传前去掉元数据时，可先在本机转换，原图不会被覆盖：

```sh
npm run photos:prepare -- <照片目录> .life-sketch/prepared-photos
```

输出目录必须为空；脚本按文件名排序，接受 1–20 张照片，原始文件与转换结果都限制每张 12 MB、整组 120 MB。图片按实际内容解码，输出为方向已规范化的 JPG，默认移除 EXIF 等元数据。随后将输出目录中的 JPG 上传到工作室。

macOS 上的 HEIC 使用系统 `sips` 解码；其他系统需要支持 HEIF 的 libvips，或先用照片应用导出 JPG。转换失败会明确报错，不修改原图。`manifest.json` 记录原文件名、原图与输出的 SHA-256、尺寸、格式和转换情况。真实照片与转换记录请保存在被 Git 忽略的 `.life-sketch/` 目录。
