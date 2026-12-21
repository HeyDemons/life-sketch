import type { Project } from "./types";

export type ShowcaseCase = {
  id: string;
  title: string;
  description: string;
  styleLabel: string;
  transitionLabel: string;
  /** Cases rendered from the same photos and story share one id. */
  storyId?: string;
  /** Photo attribution (e.g. a stock-photo licence), shown with the case. */
  credit?: string;
  project: Project;
  assetBase: string;
  verified: {
    source: "real-agent-production" | "real-api-production";
    width: number;
    height: number;
    fps: number;
    /** 0 for a silent film, 1 when background music is mixed in. */
    audioStreams: 0 | 1;
    fullDecode: boolean;
    capturedAt: string;
    sourceSnapshotHash: string;
  };
};
export type ShowcaseResponse = {
  cases: ShowcaseCase[];
  boundaries: string[];
  unavailable: { id: string; title: string; message: string }[];
};
