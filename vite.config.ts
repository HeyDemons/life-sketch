import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const apiPort = process.env.PORT || env.PORT || "4310";
  const apiTarget = `http://127.0.0.1:${apiPort}`;
  return {
    server: {
      host: "127.0.0.1",
      port: 5173,
      proxy: {
        "/api": apiTarget,
        "/media": apiTarget,
        "/references": apiTarget,
        "/showcase": apiTarget,
      },
    },
    build: { outDir: "dist", emptyOutDir: true },
  };
});
