import { Html5Audio, Sequence, staticFile, useVideoConfig } from "remotion";
import { fadeEnvelope } from "./frame";
import type { MusicBed } from "./types";

/**
 * Music bed under the whole video. The track is repeated with explicit
 * sequences (not `loop`) so the renderer never has to probe the file's
 * duration in the browser, and the fade is computed from the absolute
 * composition frame so it lands at the true start and end of the video.
 * Remotion trims the last pass to the composition length.
 */
export const BackgroundMusic: React.FC<{ music: MusicBed }> = ({ music }) => {
  const { durationInFrames, fps } = useVideoConfig();
  const trackFrames = Math.max(1, Math.floor(music.trackFrames));
  const fadeFrames = Math.round((music.fadeSec ?? 1.5) * fps);
  const volume = Math.max(0, Math.min(1, music.volume));
  const passes = Math.ceil(durationInFrames / trackFrames);
  return (
    <>
      {Array.from({ length: passes }, (_, index) => {
        const from = index * trackFrames;
        return (
          <Sequence
            key={index}
            from={from}
            durationInFrames={Math.min(trackFrames, durationInFrames - from)}
            layout="none"
            name={`Music ${index + 1}`}
          >
            <Html5Audio
              src={staticFile(music.src)}
              volume={(frame) =>
                volume * fadeEnvelope(from + frame, durationInFrames, fadeFrames)
              }
            />
          </Sequence>
        );
      })}
    </>
  );
};
