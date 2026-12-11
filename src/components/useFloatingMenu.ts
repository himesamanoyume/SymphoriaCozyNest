import { useLayoutEffect, type RefObject } from "react";

/** 按候选内容撑宽，最大不超过视口；定位变化不参与卡片布局。 */
export function useFloatingMenu(open: boolean, anchorRef: RefObject<HTMLElement>, panelRef: RefObject<HTMLElement>, minWidth = 136) {
  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    const panel = panelRef.current;
    if (!open || !anchor || !panel) return;
    const place = () => {
      const rect = anchor.getBoundingClientRect();
      const { clientWidth, clientHeight } = document.documentElement;
      const edge = 8, gap = 3;
      const topbar = document.querySelector(".topbar");
      const upperEdge = topbar && !topbar.contains(anchor)
        ? Math.max(topbar.getBoundingClientRect().bottom, edge)
        : edge;
      const below = clientHeight - edge - rect.bottom - gap;
      const above = rect.top - gap - upperEdge;
      const flip = below < 160 && above > below;
      const maxWidth = clientWidth - edge * 2;
      panel.style.minWidth = `${Math.min(Math.max(rect.width, minWidth), maxWidth)}px`;
      panel.style.maxWidth = `${maxWidth}px`;
      panel.style.maxHeight = `${Math.max(0, Math.min(clientHeight / 2, flip ? above : below))}px`;
      const width = panel.getBoundingClientRect().width;
      panel.style.left = `${Math.max(edge, Math.min(rect.left, clientWidth - width - edge))}px`;
      panel.style.top = flip ? "auto" : `${rect.bottom + gap}px`;
      panel.style.bottom = flip ? `${clientHeight - rect.top + gap}px` : "auto";
      panel.style.visibility = rect.bottom <= upperEdge || rect.top >= clientHeight ? "hidden" : "";
    };
    place();
    const resize = new ResizeObserver(place);
    resize.observe(anchor);
    resize.observe(panel);
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      resize.disconnect();
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open, anchorRef, panelRef, minWidth]);
}
