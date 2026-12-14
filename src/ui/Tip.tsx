import { useEffect, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import RichText from "../components/RichText";

/**
 * 可固定的说明吐司（和专有名词同一个样式）：点/轻触出现，点别处或再点一次关掉。
 * 不用浏览器原生 title，也不占用右下角的操作提示（feedback toast）。
 */
interface TipState {
  text: string;
  anchor: HTMLElement | null;
  rect: { left: number; top: number; bottom: number; width: number } | null;
}

let state: TipState | null = null;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const getSnapshot = () => state;
const emit = () => listeners.forEach((listener) => listener());

const rectOf = (anchor: HTMLElement | null) => {
  if (!anchor) return null;
  const rect = anchor.getBoundingClientRect();
  return { left: rect.left, top: rect.top, bottom: rect.bottom, width: rect.width };
};

/** 在 anchor 旁边弹出说明；同一个 anchor 再点一次就是关闭。 */
export function showTip(anchor: HTMLElement | null, text: string) {
  if (!text.trim()) return;
  if (state && state.anchor === anchor) {
    hideTip();
    return;
  }
  state = { text, anchor, rect: rectOf(anchor) };
  emit();
}

export function hideTip() {
  if (!state) return;
  state = null;
  emit();
}

let listening = false;
function listen() {
  if (listening || typeof window === "undefined") return;
  listening = true;
  window.addEventListener("pointerdown", (event) => {
    if (!state) return;
    const target = event.target as Element | null;
    if (target?.closest(".hint-tip")) return;
    if (state.anchor && target && (state.anchor === target || state.anchor.contains(target))) return;
    hideTip();
  }, true);
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape") hideTip();
  });
  // 页面滚动/缩放时锚点会跑：重新定位，锚点离开视口就收起。
  window.addEventListener("scroll", () => {
    if (!state?.anchor) return;
    const rect = rectOf(state.anchor);
    if (!rect) return hideTip();
    const offscreen = rect.bottom < 0 || rect.top > window.innerHeight;
    if (offscreen) return hideTip();
    state = { ...state, rect };
    emit();
  }, true);
  window.addEventListener("resize", () => {
    if (!state?.anchor) return;
    state = { ...state, rect: rectOf(state.anchor) };
    emit();
  });
}

export function TipHost() {
  const tip = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  useEffect(listen, []);
  if (!tip || !tip.rect) return null;
  const width = Math.min(320, window.innerWidth - 16);
  const below = window.innerHeight - tip.rect.bottom - 12;
  const above = tip.rect.top - 12;
  const aboveSide = below < 160 && above > below;
  const maxHeight = Math.max(80, Math.min(280, aboveSide ? above : below));
  const left = Math.max(8, Math.min(tip.rect.left, window.innerWidth - width - 8));
  const top = aboveSide ? Math.max(8, tip.rect.top - 6) : Math.min(window.innerHeight - 8, tip.rect.bottom + 6);
  return createPortal(
    <span
      className={`term-tip term-tip-fixed hint-tip is-pinned${aboveSide ? " is-above" : ""}`}
      role="tooltip"
      style={{ left, top, width, maxHeight }}
    >
      <RichText text={tip.text} />
    </span>,
    document.body,
  );
}
