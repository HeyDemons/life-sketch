import { useLayoutEffect, useRef } from "react";

/** Animate a real grid reorder without changing its layout or photo identities. */
export function usePhotoMotion(ids: string[]) {
  const grid = useRef<HTMLDivElement>(null);
  const previous = useRef(new Map<string, DOMRect>());
  const active = useRef(new Map<string, Animation>());
  const latestIds = useRef(ids);
  latestIds.current = ids;
  const order = ids.join("|");
  const hasPhotos = ids.length > 0;

  useLayoutEffect(() => {
    const element = grid.current;
    if (!element) return;
    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    for (const animation of active.current.values()) animation.cancel();
    active.current.clear();
    const next = new Map<string, DOMRect>();
    [...element.children].forEach((child, index) => {
      if (!(child instanceof HTMLElement)) return;
      const id = latestIds.current[index];
      if (!id) return;
      const bounds = child.getBoundingClientRect();
      next.set(id, bounds);
      if (reduced || typeof child.animate !== "function") return;
      const before = previous.current.get(id);
      if (before) {
        const x = before.left - bounds.left,
          y = before.top - bounds.top;
        if (Math.abs(x) < 1 && Math.abs(y) < 1) return;
        active.current.set(
          id,
          child.animate(
            [
              { transform: `translate(${x}px, ${y}px)` },
              { transform: "translate(0, 0)" },
            ],
            { duration: 240, easing: "cubic-bezier(.2,.7,.2,1)" },
          ),
        );
      } else if (previous.current.size) {
        active.current.set(
          id,
          child.animate([{ opacity: 0 }, { opacity: 1 }], {
            duration: 180,
            easing: "ease-out",
          }),
        );
      }
    });
    previous.current = next;
  }, [order]);

  useLayoutEffect(() => {
    const element = grid.current;
    if (!element) return;
    const snapshot = () => {
      for (const animation of active.current.values()) animation.cancel();
      active.current.clear();
      previous.current = new Map(
        [...element.children].flatMap((child, index) => {
          const id = latestIds.current[index];
          return child instanceof HTMLElement && id
            ? [[id, child.getBoundingClientRect()] as const]
            : [];
        }),
      );
    };
    // Snapshot before an actual move button action, including keyboard actions.
    // This also refreshes geometry after expanding a photo's observation editor.
    element.addEventListener("pointerdown", snapshot, true);
    element.addEventListener("keydown", snapshot, true);
    window.addEventListener("resize", snapshot);
    return () => {
      element.removeEventListener("pointerdown", snapshot, true);
      element.removeEventListener("keydown", snapshot, true);
      window.removeEventListener("resize", snapshot);
      for (const animation of active.current.values()) animation.cancel();
      active.current.clear();
    };
  }, [hasPhotos]);
  return grid;
}
