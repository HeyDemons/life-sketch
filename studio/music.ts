import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Original tracks synthesized by scripts/make-music.py (numpy, no samples).
// Files live in public/music/ so vite copies them into dist for previews.
// `duration` is the measured length of the encoded .m4a in seconds.
export type MusicTrack = {
  id: string;
  name: string;
  mood: string;
  file: string;
  duration: number;
};

const root = fileURLToPath(new URL("../", import.meta.url));
export const musicDir = resolve(root, "public", "music");

export const musicTracks: MusicTrack[] = [
  {
    id: "paper-lantern",
    name: "纸灯笼",
    mood: "八音盒 · 轻柔安静",
    file: "paper-lantern.m4a",
    duration: 68.57,
  },
  {
    id: "autumn-walk",
    name: "秋日散步",
    mood: "毛毡钢琴 · 温暖怀旧",
    file: "autumn-walk.m4a",
    duration: 66.67,
  },
  {
    id: "morning-light",
    name: "晨光",
    mood: "温暖琶音 · 明亮轻快",
    file: "morning-light.m4a",
    duration: 70,
  },
];

export const musicTrack = (id: string | null | undefined) =>
  id ? musicTracks.find((track) => track.id === id) : undefined;

/** Absolute path of a catalog track's audio file, or undefined for unknown ids. */
export function musicFile(id: string | null | undefined): string | undefined {
  const track = musicTrack(id);
  if (!track) return undefined;
  const path = resolve(musicDir, track.file);
  return existsSync(path) ? path : undefined;
}
