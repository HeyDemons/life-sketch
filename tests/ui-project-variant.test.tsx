import { describe, expect, it } from "vitest";
import { projectVariant } from "../app/project-state";
import type { Project } from "../studio/types";

const make = (id: string, name: string, title?: string) =>
  ({ id, name, story: title ? { title } : undefined }) as unknown as Project;

describe("projectVariant", () => {
  const list = [
    make("a", "秋意留在透明伞上 · 彩铅 · 演示副本", "秋意留在透明伞上"),
    make("b", "秋意留在透明伞上 · 彩铅 · 演示副本 2", "秋意留在透明伞上"),
    make("c", "水彩验收", "秋意留在透明伞上"),
    make("d", "周末一起包饺子", "一起包出来的饺子"),
    make("e", "草稿"),
  ];

  it("names what differs when several projects share a story title", () => {
    expect(projectVariant(list[0], list)).toBe("彩铅 · 演示副本");
    expect(projectVariant(list[1], list)).toBe("彩铅 · 演示副本 2");
    expect(projectVariant(list[2], list)).toBe("水彩验收");
  });

  it("stays empty for unique titles and projects without a story", () => {
    expect(projectVariant(list[3], list)).toBe("");
    expect(projectVariant(list[4], list)).toBe("");
  });
});
