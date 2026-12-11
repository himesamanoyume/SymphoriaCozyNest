import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** 专有名词：悬停预览，点击固定；固定后可滚动、选择并复制，点其他位置或再次点击关闭。 */
export default function Term({ children, tip, content }: { children: ReactNode; tip: string; content?: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);
  const tipRef = useRef<HTMLSpanElement>(null);
  const closeTimer = useRef<number | null>(null);
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number; above: boolean; maxHeight: number } | null>(null);

  const cancelClose = () => {
    if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
    closeTimer.current = null;
  };
  const scheduleClose = () => {
    if (pinned) return;
    cancelClose();
    closeTimer.current = window.setTimeout(() => setOpen(false), 120);
  };

  const place = (pin = pinned) => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const width = Math.min(320, window.innerWidth - 16);
    const preferred = pin ? Math.min(window.innerHeight * 0.6, 360) : Math.min(240, window.innerHeight * 0.5);
    const below = window.innerHeight - rect.bottom - 12;
    const above = rect.top - 12;
    const aboveSide = below < Math.min(preferred, 180) && above > below;
    const maxHeight = Math.max(80, Math.min(preferred, aboveSide ? above : below));
    const top = aboveSide ? Math.max(8, rect.top - 6) : Math.min(window.innerHeight - 8, rect.bottom + 6);
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    setPos({ left, top, above: aboveSide, maxHeight });
    setOpen(true);
  };

  useEffect(() => () => cancelClose(), []);

  // 悬停时随页面滚动消失；固定时跟随触发文本移动，并且不因滚轮而关闭。
  useEffect(() => {
    if (!open) return;
    const onScroll = (event: Event) => {
      if (tipRef.current?.contains(event.target as Node)) return;
      if (!pinned) setOpen(false);
      else place(true);
    };
    const onResize = () => pinned ? place(true) : setOpen(false);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
    // place 只读取当前 ref 与 pinned，不放进依赖，避免每次渲染重绑监听。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, pinned]);

  // 点击其他位置关闭。点击吐司内部不算“其他位置”，否则无法选择/复制。
  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (ref.current?.contains(target) || tipRef.current?.contains(target)) return;
      cancelClose();
      setPinned(false);
      setOpen(false);
    };
    document.addEventListener("mousedown", onDown, true);
    return () => document.removeEventListener("mousedown", onDown, true);
  }, [open]);

  if (!tip.trim() && content == null) return <>{children}</>;

  return (
    <>
      <span
        ref={ref}
        className={`term ${open ? "is-open" : ""} ${pinned ? "is-pinned" : ""}`}
        tabIndex={0}
        role="button"
        aria-expanded={open}
        onMouseEnter={() => { cancelClose(); place(pinned); }}
        onMouseLeave={scheduleClose}
        onFocus={() => { cancelClose(); place(pinned); }}
        onBlur={scheduleClose}
        onKeyDown={(e) => {
          if (e.key === "Escape") { setPinned(false); setOpen(false); }
          if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (pinned) { setPinned(false); setOpen(false); } else { place(true); setPinned(true); } }
        }}
        onClick={(e) => {
          e.preventDefault();
          cancelClose();
          if (pinned) {
            setPinned(false);
            setOpen(false);
          } else {
            place(true);
            setPinned(true);
          }
        }}
      >
        {children}
      </span>
      {open && pos && createPortal(
        <span
          ref={tipRef}
          className={`term-tip term-tip-fixed ${pos.above ? "is-above" : ""} ${pinned ? "is-pinned" : ""}`}
          role="tooltip"
          onMouseEnter={cancelClose}
          onMouseLeave={scheduleClose}
          onClick={(e) => {
            e.stopPropagation();
            cancelClose();
            if (!pinned) {
              place(true);
              setPinned(true);
            }
          }}
          style={{ left: pos.left, top: pos.top, width: Math.min(320, window.innerWidth - 16), maxHeight: pos.maxHeight }}
        >
          {content ?? tip}
        </span>,
        document.body
      )}
    </>
  );
}
