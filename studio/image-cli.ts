/** Internal regression CLI. The local studio is the supported production entry. */
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { createProviders, ProviderError } from "./providers";
import type { ImageTask, TaskReference } from "./types";

const repo = fileURLToPath(new URL("../", import.meta.url));
if (existsSync(resolve(repo, ".env")))
  process.loadEnvFile(resolve(repo, ".env"));
const args = process.argv.slice(2);
const inputs: { source: string; purpose: TaskReference["purpose"] }[] = [];
let promptFile = "",
  output = "",
  size = "1024x1536",
  force = false;
for (let index = 0; index < args.length; index++) {
  const flag = args[index];
  if (flag === "--force") {
    force = true;
    continue;
  }
  const value = args[++index];
  if (!value || value.startsWith("--"))
    throw new Error("内部生图命令缺少参数。");
  if (flag === "--prompt-file") promptFile = resolve(value);
  else if (flag === "--out") output = resolve(value);
  else if (flag === "--size") size = value;
  else if (flag === "--style-reference")
    inputs.push({ source: resolve(value), purpose: "style" });
  else if (flag === "--page-reference")
    inputs.push({ source: resolve(value), purpose: "page" });
  else if (flag === "--character-reference")
    inputs.push({ source: resolve(value), purpose: "character" });
  else if (flag === "--content-reference")
    inputs.push({ source: resolve(value), purpose: "content" });
  else throw new Error("内部生图命令包含未知参数。");
}
if (
  !promptFile ||
  !output ||
  !["1024x1024", "1024x1536", "1536x1024"].includes(size)
)
  throw new Error("需要提示词文件、输出位置与有效图片尺寸。");
if (existsSync(output) && !force)
  throw new Error("输出图片已存在；如需重新生成，请明确指定 --force。");
const controller = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, () => controller.abort());
let temporary = "";
let partialOutput = "";
try {
  const prompt = (await readFile(promptFile, "utf8")).trim();
  if (!prompt || prompt.length > 50000 || inputs.length > 16)
    throw new Error("提示词或参考图片数量不符合限制。");
  temporary = await mkdtemp(resolve(tmpdir(), "life-sketch-image-"));
  await mkdir(resolve(temporary, "references"));
  const references: TaskReference[] = [];
  for (let index = 0; index < inputs.length; index++) {
    const input = inputs[index];
    const info = await stat(input.source);
    if (!info.isFile() || info.size > 24 * 1024 * 1024)
      throw new Error("参考图无效或超过大小限制。");
    const extension = extname(input.source).toLowerCase();
    if (![".png", ".jpg", ".jpeg", ".webp"].includes(extension))
      throw new Error("参考图仅支持 PNG、JPG 和 WebP。");
    const path = `references/${index + 1}${extension}`;
    await copyFile(input.source, resolve(temporary, path));
    references.push({ path, purpose: input.purpose });
  }
  const task: ImageTask = {
    id: randomUUID(),
    projectId: "life-sketch-internal-cli",
    kind: "page",
    inputVersion: randomUUID(),
    prompt,
    references,
    output: "result.png",
    status: "pending",
    createdAt: new Date().toISOString(),
  };
  // This adapter uses the exact same provider and credentials as the studio.
  const providers = createProviders({
    env: { ...process.env, IMAGE_SIZE: size },
  });
  const bytes = await providers.image(task, temporary, controller.signal);
  controller.signal.throwIfAborted();
  const image = sharp(bytes, { limitInputPixels: 40_000_000 });
  const metadata = await image.metadata();
  if (
    !["png", "jpeg", "webp"].includes(metadata.format || "") ||
    !metadata.width ||
    !metadata.height
  )
    throw new ProviderError(
      "生图服务返回无效图片；远端可能已计费，请手动检查后重试。",
      true,
    );
  await mkdir(dirname(output), { recursive: true });
  partialOutput = `${output}.${randomUUID()}.tmp`;
  await writeFile(partialOutput, await image.png().toBuffer());
  controller.signal.throwIfAborted();
  await rename(partialOutput, output);
  partialOutput = "";
  console.log("life-sketch 内部 API 插画已保存。请人工核对中文字与视觉效果。");
} catch (error) {
  console.error(
    error instanceof ProviderError
      ? error.message
      : controller.signal.aborted
        ? "生图已取消；远端结果与计费状态不确定，未保存返回图片。"
        : "内部生图失败。请检查提示词、参考图、输出位置与本机 API 配置后手动重试。",
  );
  process.exitCode = controller.signal.aborted ? 130 : 1;
} finally {
  if (partialOutput) await rm(partialOutput, { force: true });
  if (temporary) await rm(temporary, { recursive: true, force: true });
}
