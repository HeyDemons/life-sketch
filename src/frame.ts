import type { FrameAspect } from "./types";

/** The illustrated page is always authored at 3:4. */
export const PAGE = { width: 1080, height: 1440 } as const;

export const frameSize = (aspect: FrameAspect | undefined) =>
  aspect === "9:16"
    ? { width: 1080, height: 1920 }
    : { width: PAGE.width, height: PAGE.height };

/** Where the 3:4 page sits inside the 9:16 frame (px, before scaling). */
export const PORTRAIT_PAGE_SCALE = 0.85;
export const portraitPageBox = () => {
  const frame = frameSize("9:16");
  const width = Math.round(PAGE.width * PORTRAIT_PAGE_SCALE);
  const height = Math.round(PAGE.height * PORTRAIT_PAGE_SCALE);
  return {
    left: Math.round((frame.width - width) / 2),
    top: Math.round((frame.height - height) / 2),
    width,
    height,
    scale: PORTRAIT_PAGE_SCALE,
  };
};

/** Fade envelope (0..1) for an absolute composition frame. */
export const fadeEnvelope = (
  frame: number,
  totalFrames: number,
  fadeFrames: number,
) => {
  const fade = Math.min(fadeFrames, Math.floor(totalFrames / 2));
  if (fade < 1) return 1;
  if (frame < fade) return Math.max(0, frame / fade);
  if (frame > totalFrames - fade)
    return Math.max(0, (totalFrames - frame) / fade);
  return 1;
};
