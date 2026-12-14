import type { KeyboardEvent, MouseEvent, ReactNode } from "react";
import { showTip } from "./Tip";

/**
 * 说明统一走可固定的吐司（不是浏览器原生 title，也不是右下角的操作提示）。
 * 点/轻触文字出现，再点一次或点别处收起；手机上也能看。
 */
export function showHint(text?: string | null, anchor?: HTMLElement | null) {
  if (!text || !text.trim() || !anchor) return;
  showTip(anchor, text);
}

/** 给已有 onClick 的控件用：动作照做，同时把说明弹在它旁边。 */
export function hintOnClick(text?: string | null) {
  return (event: MouseEvent<HTMLElement>) => showHint(text, event.currentTarget);
}

interface HintProps {
  text?: string | null;
  children: ReactNode;
  className?: string;
}

/** 不可点文字的说明：包一层，点它弹吐司（不抢子控件的点击）。 */
export default function Hint({ text, children, className }: HintProps) {
  if (!text || !text.trim()) return <>{children}</>;
  const toggle = (event: MouseEvent<HTMLElement>) => {
    // 子控件（输入框、按钮、链接）有自己的点击语义时不抢。
    if ((event.target as HTMLElement).closest("input, textarea, select, button, a")) return;
    event.stopPropagation();
    showHint(text, event.currentTarget);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      showHint(text, event.currentTarget);
    }
  };
  return (
    <span className={className} role="note" tabIndex={0} onClick={toggle} onKeyDown={onKeyDown}>
      {children}
    </span>
  );
}
