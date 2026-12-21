import type { ReactNode } from "react";
import { AbsoluteFill, Img, staticFile } from "remotion";
import { PAGE, frameSize, portraitPageBox } from "./frame";

const GRAPHITE = "#5c5347";

// Small pencil marks drawn with deliberately uneven curves so the margin feels
// hand-made. Everything is static (no per-frame randomness) and sits outside
// the page, so the artwork itself is never re-laid out or covered.
const MarginMarks: React.FC<{ width: number; height: number }> = ({
  width,
  height,
}) => {
  const box = portraitPageBox();
  const right = box.left + box.width;
  const bottom = box.top + box.height;
  const pencil = {
    fill: "none",
    stroke: GRAPHITE,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
  };
  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      style={{ position: "absolute", inset: 0 }}
      aria-hidden="true"
    >
      {/* top margin: a little sun and a loose dashed line */}
      <g opacity={0.42} {...pencil} strokeWidth={3}>
        <path d="M 520 196 q 6 -14 21 -13 q 16 2 17 18 q 0 17 -18 18 q -18 0 -20 -15 q -1 -5 1 -8" />
        <path d="M 539 160 l 1 -14 M 539 238 l -1 13 M 500 200 l -14 1 M 580 199 l 14 -1 M 512 172 l -9 -9 M 566 172 l 9 -10 M 512 227 l -9 9 M 567 226 l 9 9" />
        <path
          d="M 300 290 q 40 -6 80 -1 M 410 287 q 36 -5 72 0 M 598 288 q 38 -4 76 0 M 704 290 q 38 -6 76 -2"
          strokeWidth={2.4}
        />
      </g>
      {/* corner registration ticks, like a sketchbook crop */}
      <g opacity={0.3} {...pencil} strokeWidth={2.2}>
        <path
          d={`M ${box.left - 34} ${bottom + 6} q 14 1 24 -1 M ${box.left - 8} ${bottom + 30} q -1 -12 1 -22`}
        />
        <path
          d={`M ${right + 10} ${bottom + 5} q 12 -1 24 1 M ${right + 8} ${bottom + 30} q 1 -12 -1 -22`}
        />
      </g>
      {/* bottom margin: wavy underline, three dots and a small leaf */}
      <g opacity={0.4} {...pencil} strokeWidth={3}>
        <path d="M 386 1668 c 30 -14 52 12 84 0 s 54 -12 84 1 s 56 12 86 -2 s 46 -8 56 0" />
        <path d="M 486 1712 l 1 1 M 540 1714 l 1 0 M 594 1711 l 0 1" strokeWidth={6} />
        <path d="M 876 1700 q 30 -40 70 -36 q -6 40 -70 36 z M 878 1699 q 30 -14 58 -30" strokeWidth={2.6} />
      </g>
      {/* a tiny star in the lower left margin */}
      <g opacity={0.35} {...pencil} strokeWidth={2.6}>
        <path d="M 150 1700 l 8 22 l 22 2 l -18 13 l 7 22 l -19 -13 l -19 12 l 7 -21 l -17 -14 l 22 -1 z" />
      </g>
    </svg>
  );
};

const Tape: React.FC<{
  x: number;
  y: number;
  rotate: number;
  color: string;
}> = ({ x, y, rotate, color }) => (
  <svg
    width={180}
    height={60}
    viewBox="0 0 180 60"
    style={{
      position: "absolute",
      left: x - 90,
      top: y - 30,
      transform: `rotate(${rotate}deg)`,
      filter: "drop-shadow(0 2px 2px rgba(70, 55, 35, 0.12))",
    }}
    aria-hidden="true"
  >
    <path
      d="M 6 8 L 14 4 L 10 13 L 16 20 L 9 28 L 15 36 L 8 44 L 14 52 L 6 56 L 174 56 L 168 50 L 175 42 L 168 34 L 174 26 L 167 18 L 173 10 L 166 4 Z"
      fill={color}
      opacity={0.72}
    />
  </svg>
);

/**
 * Portrait (9:16) frame: the 3:4 page is rendered at its authored size and
 * scaled into the centre of a paper sheet with a soft shadow. Children see a
 * PAGE-sized coordinate system, so the page timeline is unchanged.
 */
export const PaperFrame: React.FC<{
  children: ReactNode;
  texture?: string | null;
}> = ({ children, texture }) => {
  const frame = frameSize("9:16");
  const box = portraitPageBox();
  return (
    <AbsoluteFill style={{ backgroundColor: "#f3ede1", overflow: "hidden" }}>
      {texture ? (
        <Img
          src={staticFile(texture)}
          style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }}
        />
      ) : null}
      <AbsoluteFill
        style={{
          background:
            "radial-gradient(ellipse at 50% 45%, rgba(255,252,244,0.55) 0%, rgba(255,252,244,0) 60%), radial-gradient(ellipse at 50% 50%, rgba(0,0,0,0) 62%, rgba(92,72,46,0.10) 100%)",
        }}
      />
      {/* a second sheet peeking out underneath */}
      <div
        style={{
          position: "absolute",
          left: box.left,
          top: box.top,
          width: box.width,
          height: box.height,
          backgroundColor: "#fbf8f1",
          transform: "rotate(-1.4deg) translate(-6px, 8px)",
          boxShadow: "0 10px 26px rgba(70, 55, 35, 0.12)",
        }}
      />
      <div
        style={{
          position: "absolute",
          left: box.left,
          top: box.top,
          width: box.width,
          height: box.height,
          backgroundColor: "#fff",
          boxShadow:
            "0 22px 48px rgba(70, 55, 35, 0.20), 0 4px 10px rgba(70, 55, 35, 0.12)",
        }}
      />
      <div
        style={{
          position: "absolute",
          left: box.left,
          top: box.top,
          width: PAGE.width,
          height: PAGE.height,
          transform: `scale(${box.scale})`,
          transformOrigin: "0 0",
          overflow: "hidden",
          backgroundColor: "#fff",
        }}
      >
        {children}
      </div>
      <MarginMarks width={frame.width} height={frame.height} />
      <Tape x={box.left + 22} y={box.top + 8} rotate={-34} color="#e7c39c" />
      <Tape
        x={box.left + box.width - 22}
        y={box.top + 8}
        rotate={32}
        color="#b8cfc5"
      />
    </AbsoluteFill>
  );
};
