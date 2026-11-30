"use client";

import { useEffect, useRef, type RefObject } from "react";

/** Dismiss an editor without letting the same pointer click activate the page behind it. */
export function useOutsideCancel(ref: RefObject<HTMLElement | null>, enabled: boolean, onCancel: () => void) {
  const latest = useRef({ enabled, onCancel });
  latest.current = { enabled, onCancel };

  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (!latest.current.enabled || event.button !== 0 || !(event.target instanceof Element)) return;
      const element = ref.current;
      const boundary = element?.closest("[data-promotion-detail-panel]") ?? element;
      const lockedTab = event.target.closest('[role="tab"]:disabled');
      if (!boundary || (boundary.contains(event.target) && !lockedTab) || event.target.closest('[role="separator"]')) return;
      event.preventDefault(); event.stopPropagation();

      // Disabled controls still emit pointerdown. After cancellation they become
      // enabled, so consume this gesture's click even if the form has unmounted.
      const cleanup = () => {
        document.removeEventListener("click", consume, true);
        document.removeEventListener("pointerdown", cleanup, true);
        clearTimeout(timer);
      };
      const consume = (click: MouseEvent) => {
        click.preventDefault(); click.stopPropagation(); cleanup();
      };
      const timer = setTimeout(cleanup, 500);
      document.addEventListener("click", consume, { capture: true, once: true });
      document.addEventListener("pointerdown", cleanup, { capture: true, once: true });
      latest.current.onCancel();
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [ref]);
}
