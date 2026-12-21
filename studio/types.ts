export type Mode = "api" | "agent";
export type Transition = "cut" | "page-flip";
export type Asset = {
  path: string;
  hash: string;
  version: number;
  createdAt: string;
  layers?: { text?: string; color?: string; bw?: string };
  layout?: Record<string, unknown>;
};
export type Photo = {
  id: string;
  name: string;
  order: number;
  original: string;
  thumbnail: string;
  bytes: number;
  width: number;
  height: number;
  visible: string;
  uncertain: string;
  supplement: string;
  observationEdits?: { visible?: boolean; uncertain?: boolean };
};
export type Story = {
  version: number;
  observationVersion: number;
  title: string;
  summary: string;
  body: string;
  confirmed: boolean;
};
export type Character = {
  id: string;
  name: string;
  photoIds: string[];
  appearance: string;
  clothing: string;
  uncertain: string;
  reference?: Asset;
};
export type Visual = {
  version: number;
  characters: Character[];
  locations: string[];
  objects: string[];
  notes: string;
};
export type Scene = {
  id: string;
  text: string;
  visual: string;
  photoIds: string[];
  characterIds: string[];
  duration: number;
  dependsOn: string[];
  contentVersion: number;
  correction: string;
  master?: Asset;
  status: "pending" | "generating" | "ready" | "failed" | "uncertain";
  error?: string;
};
export type Board = {
  version: number;
  storyVersion: number;
  scenes: Scene[];
  unusedPhotos: { photoId: string; reason: string }[];
};
export type TaskReference = {
  path: string;
  purpose: "content" | "style" | "character" | "page";
  id?: string;
};
export type ImageTask = {
  id: string;
  projectId: string;
  sceneId?: string;
  characterId?: string;
  kind: "character" | "page";
  inputVersion: string;
  prompt: string;
  references: TaskReference[];
  output: string;
  status:
    | "pending"
    | "running"
    | "ready"
    | "failed"
    | "uncertain"
    | "cancelled";
  error?: string;
  hash?: string;
  createdAt: string;
};
export type Job = {
  id: string;
  kind:
    | "story"
    | "storyboard"
    | "first"
    | "images"
    | "retry"
    | "render"
    | "import";
  status: "running" | "completed" | "failed" | "cancelled" | "interrupted";
  progress: number;
  message: string;
  startedAt: string;
  endedAt?: string;
  /** Visible stage checklist for the waiting experience. */
  stages?: JobStage[];
  /** Streamed text preview (story generation), last ≤ 1200 chars. */
  partial?: string;
  /** Current model attempt (1..3) while retrying invalid output. */
  attempt?: number;
};
export type JobStage = {
  key: string;
  label: string;
  status: "pending" | "running" | "done" | "failed";
};
export type Aspect = "3:4" | "9:16";
export type MusicSetting = { track: string | null; volume: number };
/** Entry of the original background-music catalog (studio/music.ts). */
export type MusicTrack = {
  id: string;
  name: string;
  mood: string;
  file: string;
  duration: number;
};
export type MusicCatalog = {
  tracks: MusicTrack[];
  file(id: string): string | undefined;
};
export type ExportKind = "gif" | "cover";
export type Project = {
  demo?: { sourceCaseId: string; sourceTitle: string; createdAt: string };
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  revision: number;
  observationVersion: number;
  visualVersion: number;
  timelineVersion: number;
  theme: string;
  background: string;
  settings: {
    mode: Mode;
    style: string;
    targetDuration: 30 | 45 | 60;
    transition: Transition;
    /** One-click mode: chain steps automatically, confirmations stay manual. */
    autopilot?: boolean;
    /** Output frame; default "3:4". */
    aspect?: Aspect;
    /** Background music; default { track: null, volume: 0.6 }. */
    music?: MusicSetting;
  };
  photos: Photo[];
  story?: Story;
  storyboard?: Board;
  visual: Visual;
  firstConfirmed?: { sceneId: string; hash: string; visualVersion: number };
  tasks: ImageTask[];
  job?: Job;
  video?: {
    path: string;
    visualVersion: number;
    timelineVersion: number;
    duration: number;
    verification?: unknown;
    audio?: boolean;
    aspect?: Aspect;
  };
  exports?: {
    gif?: { path: string; createdAt: string; videoPath: string };
    cover?: { path: string; createdAt: string; videoPath: string };
  };
  archives: {
    at: string;
    reason: string;
    affected: string[];
    snapshot: string;
  }[];
  lastChange?: { reason: string; affected: string[] };
  logs: { at: string; message: string }[];
};
export type Observation = {
  photoId: string;
  visible: string;
  uncertain: string;
};
export type StoryResult = { title: string; summary: string; body: string };
export type BoardResult = {
  scenes: {
    text: string;
    visual: string;
    photoIds: string[];
    characterIds?: string[];
    duration?: number;
  }[];
  unusedPhotos?: { photoId: string; reason: string }[];
  visual?: {
    characters: Omit<Character, "reference">[];
    locations: string[];
    objects: string[];
    notes?: string;
  };
};
export type ProviderHooks = {
  /** Accumulated streamed text (story generation). */
  onPartial?(text: string): void;
  /** Called when attempt n (1-based) starts; reason = previous validation error. */
  onAttempt?(n: number, reason?: string): void;
};
export type Providers = {
  config(): { text: { ready: boolean }; image: { ready: boolean } };
  observe(
    project: Project,
    projectDir: string,
    signal: AbortSignal,
    hooks?: ProviderHooks,
  ): Promise<Observation[]>;
  story(
    project: Project,
    signal: AbortSignal,
    hooks?: ProviderHooks,
  ): Promise<StoryResult>;
  storyboard(
    project: Project,
    signal: AbortSignal,
    hooks?: ProviderHooks,
  ): Promise<BoardResult>;
  image(
    task: ImageTask,
    projectDir: string,
    signal: AbortSignal,
  ): Promise<Buffer>;
};
export type UploadedFile = { name: string; data: string; taskId?: string };
