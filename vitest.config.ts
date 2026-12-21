import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    environment: "jsdom",
    environmentOptions: {
      jsdom: { url: "http://localhost:4310", pretendToBeVisual: true },
    },
    include: ["tests/ui*.test.tsx"],
    setupFiles: ["./tests/ui.setup.ts"],
    restoreMocks: true,
  },
});
