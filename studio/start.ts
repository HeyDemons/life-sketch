import {
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
  closeSync,
} from "node:fs";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { createStudioServer } from "./server";

const repo = fileURLToPath(new URL("../", import.meta.url));
if (existsSync(resolve(repo, ".env")))
  process.loadEnvFile(resolve(repo, ".env"));
const dataRoot = resolve(
  process.env.LIFE_SKETCH_DATA_DIR ||
    process.env.LIFE_SKETCH_DATA ||
    ".life-sketch",
);
mkdirSync(dataRoot, { recursive: true });
const lockPath = resolve(dataRoot, "studio.lock");
if (existsSync(lockPath)) {
  const pid = Number(readFileSync(lockPath, "utf8"));
  let running = false;
  if (Number.isInteger(pid) && pid > 0)
    try {
      process.kill(pid, 0);
      running = true;
    } catch {}
  if (running)
    throw new Error(
      "这个数据目录的工作室已经运行。请使用已有窗口，或配置其他 LIFE_SKETCH_DATA_DIR。",
    );
  unlinkSync(lockPath);
}
const lock = openSync(lockPath, "wx");
writeFileSync(lock, String(process.pid));
closeSync(lock);
process.once("exit", () => {
  try {
    if (readFileSync(lockPath, "utf8") === String(process.pid))
      unlinkSync(lockPath);
  } catch {}
});
const available = (port: number) =>
  new Promise<boolean>((done) => {
    const probe = createServer();
    probe.once("error", () => done(false));
    probe.listen(port, "127.0.0.1", () => probe.close(() => done(true)));
  });
let port = Number(process.env.PORT || 4310);
if (!Number.isInteger(port) || port < 1024 || port > 65525)
  throw new Error("PORT 必须是 1024–65525 之间的整数");
while (!(await available(port))) {
  if (process.env.PORT)
    throw new Error(`端口 ${port} 已被占用，请配置其他 PORT。`);
  port++;
  if (port > 4320) throw new Error("工作室端口已被占用，请设置 PORT 后重试。");
}
console.log("正在准备生活手绘工作室…");
await build({
  root: repo,
  configFile: resolve(repo, "vite.config.ts"),
  logLevel: "warn",
});
const { server, studio } = createStudioServer();
server.once("error", (error) => {
  console.error(`工作室启动失败：${error.message}`);
  process.exit(1);
});
server.listen(port, "127.0.0.1", () =>
  console.log(`生活手绘工作室 http://127.0.0.1:${port}`),
);
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, () => {
    for (const id of studio.active.keys()) studio.cancel(id);
    server.close(() => process.exit(0));
  });
