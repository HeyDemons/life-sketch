import rawStoryboard from "../tests/fixtures/renderer-storyboard.json";
import type { Storyboard } from "./types";

export const storyboard = rawStoryboard as Storyboard;

import { totalFramesFor } from "./timeline";
export { transitionFramesFor, totalFramesFor } from "./timeline";

export const totalFrames = totalFramesFor(storyboard);
