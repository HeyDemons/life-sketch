import { Composition, registerRoot } from "remotion";
import { StoryboardVideo } from "../src/StoryboardVideo";
import { totalFramesFor } from "../src/timeline";
import type { Storyboard } from "../src/types";

const fallback = {
  project: { width: 1080, height: 1440, fps: 30, transition: "cut" },
  scenes: [],
} as unknown as Storyboard;

const Root = () => (
  <Composition
    id="LifeSketch"
    component={StoryboardVideo}
    durationInFrames={1}
    fps={30}
    width={1080}
    height={1440}
    defaultProps={{ value: fallback }}
    calculateMetadata={({ props }) => ({
      durationInFrames: totalFramesFor(props.value),
      fps: props.value.project.fps,
      width: props.value.project.width,
      height: props.value.project.height,
    })}
  />
);
registerRoot(Root);
