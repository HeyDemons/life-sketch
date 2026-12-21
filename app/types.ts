import type { Project } from "../studio/types";
export type Style = {
  id: string;
  name_zh: string;
  category: string;
  example_image?: string;
  description?: string;
  summary?: string;
  name_en?: string;
  best_for?: string[];
};
/** GET /api/config — readiness only; model names are never exposed. */
export type Configuration = {
  text?: { ready?: boolean; configured?: boolean };
  image?: { ready?: boolean; configured?: boolean };
  [key: string]: unknown;
};
export type Phase = "photos" | "story" | "board" | "images" | "screen";
/** Upload progress hooks for a request that carries files. */
export type ActOptions = {
  onProgress?: (fraction: number) => void;
  onUploaded?: () => void;
  /** The project the files were picked for; the request is dropped if the
   * user has since opened another one (photos are shrunk before sending). */
  projectId?: string;
};
export type Action = (
  suffix: string,
  method?: string,
  data?: unknown,
  options?: ActOptions,
) => Promise<Project | undefined>;
