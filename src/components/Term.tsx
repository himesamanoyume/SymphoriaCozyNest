import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** 专有名词：悬停或点击在视口内弹出说明，不进入表格/滚动容器的布局。 */
export default function Term({ children, tip }: { children: ReactNode; tip: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number; above: boolean } | null>(null);
  if (!tip.trim()) return <>{children}</>;

  const place = () => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const width = Math.min(320, window.innerWidth - 16);
    const above = rect.bottom + 220 > window.innerHeight;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    const top = above ? Math.max(8, rect.top - 6) : rect.bottom + 6;
    setPos({ left, top, above });
    setOpen(true);
  };

  // 页面滚动/缩放时关闭，避免提示悬空。
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  return (
    <>
      <span
        ref={ref}
        className={`term ${open ? "is-open" : ""}`}
        tabIndex={0}
        role="button"
        onMouseEnter={place}
        onMouseLeave={() => setOpen(false)}
        onFocus={place}
        onBlur={() => setOpen(false)}
        onClick={(e) => {
          e.preventDefault();
          if (open) setOpen(false);
          else place();
        }}
      >
        {children}
      </span>
      {open && pos && createPortal(
        <span
          className={`term-tip term-tip-fixed ${pos.above ? "is-above" : ""}`}
          role="tooltip"
          style={{ left: pos.left, top: pos.top, width: Math.min(320, window.innerWidth - 16) }}
        >
          {tip}
        </span>,
        document.body
      )}
    </>
  );
}
