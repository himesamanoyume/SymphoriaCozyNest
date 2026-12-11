import { useEffect, useRef } from "react";

type Target = HTMLElement | null | undefined;

/**
 * 统一的浮层关闭逻辑：点击外部或按 Esc 关闭。
 *
 * `targets` / `onDismiss` 每次渲染都可以传新的闭包；内部用 ref 保存，
 * 因此只有 open 或事件类型变化时才重新绑定监听。
 */
export function useDismiss(
  open: boolean,
  targets: () => Target[],
  onDismiss: () => void,
  options: { event?: "pointerdown" | "mousedown"; escape?: boolean } = {},
) {
  const { event = "pointerdown", escape = true } = options;
  const targetsRef = useRef(targets);
  const dismissRef = useRef(onDismiss);
  targetsRef.current = targets;
  dismissRef.current = onDismiss;

  useEffect(() => {
    if (!open) return;
    const onDown = (domEvent: Event) => {
      const target = domEvent.target as Node | null;
      const inside = targetsRef.current().some((element) => element?.contains(target));
      if (!inside) dismissRef.current();
    };
    const onKey = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key === "Escape") dismissRef.current();
    };
    document.addEventListener(event, onDown, true);
    if (escape) window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener(event, onDown, true);
      if (escape) window.removeEventListener("keydown", onKey);
    };
  }, [open, event, escape]);
}
