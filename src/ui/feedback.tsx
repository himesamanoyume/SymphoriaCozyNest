import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Button } from "./Button";

/* ---------------- Toast ---------------- */

export type ToastTone = "info" | "success" | "error";

interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
}

let toasts: ToastItem[] = [];
const toastListeners = new Set<() => void>();
const toastSnapshot = () => toasts;
const subscribeToasts = (listener: () => void) => {
  toastListeners.add(listener);
  return () => toastListeners.delete(listener);
};
const emitToasts = () => toastListeners.forEach((listener) => listener());
let nextToastId = 1;

export function toast(message: string, tone: ToastTone = "success") {
  const id = nextToastId++;
  toasts = [...toasts, { id, message, tone }];
  emitToasts();
  window.setTimeout(() => dismissToast(id), 4200);
}

export function dismissToast(id: number) {
  const next = toasts.filter((item) => item.id !== id);
  if (next.length === toasts.length) return;
  toasts = next;
  emitToasts();
}

export function Toaster() {
  const items = useSyncExternalStore(subscribeToasts, toastSnapshot, toastSnapshot);
  if (!items.length) return null;
  return createPortal(
    <div className="feedback-toasts" role="status" aria-live="polite">
      {items.map((item) => (
        <Button
          key={item.id}
          variant="ghost"
          className={`feedback-toast tone-${item.tone}`}
          onClick={() => dismissToast(item.id)}
          aria-label="关闭提示"
        >
          {item.message}
        </Button>
      ))}
    </div>,
    document.body,
  );
}

/* ---------------- Confirm ---------------- */

interface ConfirmOptions {
  title: string;
  message?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

interface ConfirmRequest extends ConfirmOptions {
  resolve: (value: boolean) => void;
}

let confirmRequest: ConfirmRequest | null = null;
const confirmListeners = new Set<() => void>();
const confirmSnapshot = () => confirmRequest;
const subscribeConfirm = (listener: () => void) => {
  confirmListeners.add(listener);
  return () => confirmListeners.delete(listener);
};
const emitConfirm = () => confirmListeners.forEach((listener) => listener());

export function confirmAction(options: ConfirmOptions): Promise<boolean> {
  if (confirmRequest) confirmRequest.resolve(false);
  return new Promise((resolve) => {
    confirmRequest = { ...options, resolve };
    emitConfirm();
  });
}

function settle(value: boolean) {
  const request = confirmRequest;
  if (!request) return;
  confirmRequest = null;
  emitConfirm();
  request.resolve(value);
}

export function ConfirmHost() {
  const request = useSyncExternalStore(subscribeConfirm, confirmSnapshot, confirmSnapshot);
  useEffect(() => {
    if (!request) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") settle(false);
      if (event.key === "Enter") settle(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [request]);

  if (!request) return null;
  return createPortal(
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) settle(false);
    }}>
      <div className="modal-card" role="alertdialog" aria-modal="true" aria-label={request.title}>
        <h2>{request.title}</h2>
        {request.message && <div className="modal-message">{request.message}</div>}
        <div className="modal-actions">
          <Button className="modal-cancel" onClick={() => settle(false)}>
            {request.cancelLabel ?? "取消"}
          </Button>
          <Button
            variant={request.danger ? "danger" : "primary"}
            className={request.danger ? "modal-confirm danger" : "modal-confirm"}
            onClick={() => settle(true)}
            autoFocus
          >
            {request.confirmLabel ?? "确定"}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
