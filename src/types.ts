export type LayerId = 'text' | 'bw_full' | 'detail' | 'color';

export type SceneData = {
  id: string;
  duration_sec: number;
  text: string;
  narration?: string;
  visual: string;
  shot: string;
  layers: LayerId[];
  color_hint: string | null;
  detail_hint: string | null;
  caption_box?: {
    top: number;
    height: number;
  } | null;
  assets: {
    text_image?: string | null;
    bw: string | null;
    detail: string | null;
    color: string | null;
  };
};

export type FrameAspect = '3:4' | '9:16';

/** Background bed mixed under the video (studio renders only). */
export type MusicBed = {
  /** File name inside the render's public dir. */
  src: string;
  /** 0..1 */
  volume: number;
  /** Length of one pass of the track, in frames; the bed repeats seamlessly. */
  trackFrames: number;
  /** Fade in/out length in seconds (default 1.5). */
  fadeSec?: number;
};

export type Storyboard = {
  project: {
    title: string;
    mode?: 'speed' | 'quality';
    images_per_scene?: number;
    derive_bw?: 'local' | 'ai';
    enable_detail?: boolean;
    gen_size?: number;
    export_size?: [number, number];
    ratio: '3:4';
    /** Output frame. '9:16' centres the 3:4 page on a paper background. */
    aspect?: FrameAspect;
    width: number;
    height: number;
    fps: number;
    transition?: 'cut' | 'page-flip';
    transition_sec?: number;
    text_mode?: 'image2' | 'font';
    palette_id?: string | null;
    style_lock: string;
    character_lock: string;
    audio: {
      voiceover: 'post';
      bgm: 'optional_bed_only';
      bgm_follows_text: false;
    };
    music?: MusicBed | null;
    /** Paper texture (public file) behind the page in the '9:16' frame. */
    paper_texture?: string | null;
  };
  scenes: SceneData[];
};
