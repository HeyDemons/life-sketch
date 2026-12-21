import { describe, it, expect } from "vitest";
import { publicMessage } from "../app/api";
describe("visitor-facing operational messages", () => {
  it("does not expose infrastructure configuration or filesystem paths", () => {
    for (const detail of [
      "请设置 IMAGE_API_KEY=test-only",
      "HTTP 503: 请检查本机配置",
      "ENOENT /Users/private/project/source.json",
    ]) {
      const shown = publicMessage(detail);
      expect(shown).not.toMatch(/API|KEY|HTTP|配置|ENOENT|\/Users|test-only/);
      expect(shown).toMatch(/重试/);
    }
  });
  it("preserves actionable content feedback", () => {
    expect(publicMessage("请先确认故事，再开始绘制。")).toBe(
      "请先确认故事，再开始绘制。",
    );
    expect(publicMessage("任务已取消。")).toBe("任务已取消。");
  });
});
