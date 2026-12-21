import { frameSize } from "../src/frame";
import { totalFramesFor, transitionFramesFor } from "../src/timeline";
import type { Storyboard } from "../src/types";
import type { Project } from "./types";

export const projectTimeline = (project: Project) => {
  const scenes = project.storyboard?.scenes ?? [];
  const board = {
    project: {
      fps: 30,
      transition: project.settings.transition,
      transition_sec: 0.7,
    },
    scenes: scenes.map((s) => ({ duration_sec: s.duration })),
  } as Storyboard;
  const transitionFrames = scenes.length ? transitionFramesFor(board) : 0;
  let from = 0;
  // Aspect only changes the output frame; page durations are identical.
  const aspect = project.settings.aspect === "9:16" ? "9:16" : "3:4";
  const { width, height } = frameSize(aspect);
  return {
    fps: 30,
    aspect,
    width,
    height,
    frames: scenes.length ? totalFramesFor(board) : 0,
    duration: scenes.length ? totalFramesFor(board) / 30 : 0,
    transitionFrames,
    scenes: scenes.map((s, index) => {
      const frames = Math.round(s.duration * 30);
      const item = { id: s.id, from, frames, duration: frames / 30 };
      from += frames - (index < scenes.length - 1 ? transitionFrames : 0);
      return item;
    }),
  };
};
