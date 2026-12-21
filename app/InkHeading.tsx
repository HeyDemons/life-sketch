import type { CSSProperties } from "react";

/** Section heading that inks in per character, with one hand-underlined word. */
export function InkHeading({ text, accent }: { text: string; accent?: string }) {
  const at = accent ? text.indexOf(accent) : -1;
  const head = Array.from(at >= 0 ? text.slice(0, at) : text);
  const tail = at >= 0 ? Array.from(text.slice(at + accent!.length)) : [];
  const char = (c: string, i: number) => (
    <span key={i} style={{ "--ci": i } as CSSProperties}>
      {c}
    </span>
  );
  return (
    <span className="ls-split ink-heading">
      <span className="ls-sr">{text}</span>
      <span aria-hidden="true">
        {head.map((c, i) => char(c, i))}
        {at >= 0 && (
          <span
            className="ls-scribble"
            style={
              {
                "--ci": head.length,
                "--scribble-delay": `${450 + head.length * 38}ms`,
              } as CSSProperties
            }
          >
            {accent}
            <svg viewBox="0 0 100 14" preserveAspectRatio="none">
              <path d="M2 8 C 22 3, 48 4, 70 6 S 92 9, 98 4" pathLength={1} />
            </svg>
          </span>
        )}
        {tail.map((c, i) => char(c, head.length + 1 + i))}
      </span>
    </span>
  );
}
