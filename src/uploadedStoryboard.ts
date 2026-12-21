import rawUploadedStoryboard from "../tests/fixtures/renderer-storyboard.json";
import { totalFramesFor } from "./storyboard";
import type { Storyboard } from "./types";

export const uploadedStoryboard = rawUploadedStoryboard as Storyboard;
export const uploadedTotalFrames = totalFramesFor(uploadedStoryboard);
