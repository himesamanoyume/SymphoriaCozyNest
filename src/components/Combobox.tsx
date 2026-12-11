import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useFloatingMenu } from "./useFloatingMenu";

export interface ComboOption {
  value: string;
  label: string;
  /** 图标地址；没有时用首字生成字母块 */
  icon?: string | null;
  /** 右侧灰色说明，如稀有度、职业 */
  hint?: string;
  /** 搜索用的额外关键词 */
  keywords?: string;
}

interface Props {
  value: string;
  options: ComboOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  emptyLabel?: string;
  disabled?: boolean;
  className?: string;
  ariaLabel?: string;
  /** 简短的纯文本选项不需要搜索框和占位图标。 */
  compact?: boolean;
}

function normalize(s: string) {
  return s.toLowerCase().replace(/\s+/g, "");
}

export default function Combobox({
  value,
  options,
  onChange,
  placeholder = "请选择",
  emptyLabel,
  disabled,
  className,
  ariaLabel,
  compact = false,
}: Props) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  useFloatingMenu(open, wrapRef, panelRef, compact ? 0 : undefined);

  const selected = options.find((o) => o.value === value)
    ?? (emptyLabel && value === "" ? { value: "", label: emptyLabel, icon: null, hint: "" } : null);

  const list = useMemo(() => {
    const q = normalize(query);
    const base = q
      ? options.filter((o) => normalize(o.label + (o.hint ?? "") + (o.keywords ?? "")).includes(q))
      : options;
    return !q && emptyLabel ? [{ value: "", label: emptyLabel, icon: null, hint: "" }, ...base] : base;
  }, [options, query, emptyLabel]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!wrapRef.current?.contains(target) && !panelRef.current?.contains(target)) {
        setOpen(false);
        setQuery("");
      }
    };
    document.addEventListener("pointerdown", onDoc);
    return () => document.removeEventListener("pointerdown", onDoc);
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, open]);

  // 打开时直接定位到当前选项，省得用户再次翻找。
  useEffect(() => {
    if (!open) return;
    const index = list.findIndex((o) => o.value === value);
    if (index >= 0) setActiveIndex(index);
    requestAnimationFrame(() => {
      const panel = panelRef.current;
      const option = panel?.querySelector<HTMLElement>(".is-selected");
      if (!panel || !option) return;
      // 只滚菜单。scrollIntoView 也可能滚动页面，把卡片顶到固定顶栏下。
      const view = panel.getBoundingClientRect();
      const row = option.getBoundingClientRect();
      if (row.top < view.top) panel.scrollTop += row.top - view.top;
      else if (row.bottom > view.bottom) panel.scrollTop += row.bottom - view.bottom;
    });
    // list 故意不放进依赖：输入搜索时不应再次跳到旧选项。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, value]);

  const openList = () => {
    if (disabled) return;
    setOpen(true);
    setQuery("");
    if (compact) buttonRef.current?.focus({ preventScroll: true });
    else requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
  };

  const commit = (v: string) => {
    onChange(v);
    setOpen(false);
    setQuery("");
    if (compact) buttonRef.current?.focus({ preventScroll: true });
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (compact && (e.key === "Tab" || e.key === "Escape")) {
      if (open && e.key === "Escape") e.preventDefault();
      setOpen(false);
      return;
    }
    if (compact && !open && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      openList();
      return;
    }
    if (compact && open && e.key === " ") {
      e.preventDefault();
      if (list[activeIndex]) commit(list[activeIndex].value);
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open) openList();
      else setActiveIndex((i) => Math.min(list.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (open && list[activeIndex]) commit(list[activeIndex].value);
    } else if (e.key === "Escape") {
      setOpen(false);
      setQuery("");
    }
  };

  const renderPanel = () => (
    <div className={`cbx-panel floating-menu${compact ? " cbx-panel-compact" : ""}`} role="listbox" id={listId} aria-label={ariaLabel} ref={panelRef}>
      {list.length === 0 && <div className="cbx-empty">没有匹配项</div>}
      {list.map((o, i) => (
        <button
          type="button"
          key={o.value || "__empty"}
          id={`${listId}-${i}`}
          tabIndex={compact ? -1 : undefined}
          onMouseDown={compact ? (event) => event.preventDefault() : undefined}
          className={`cbx-option ${i === activeIndex ? "is-active" : ""} ${o.value === value ? "is-selected" : ""}`}
          onMouseEnter={() => setActiveIndex(i)}
          onClick={() => commit(o.value)}
          role="option"
          aria-selected={o.value === value}
        >
          {o.icon ? (
            <img className="cbx-icon" src={o.icon} alt="" loading="lazy" />
          ) : (
            !compact && <span className="cbx-letter">{o.label.slice(0, 1)}</span>
          )}
          <span className="cbx-label">{o.label}</span>
          {o.hint && <span className="cbx-hint">{o.hint}</span>}
        </button>
      ))}
    </div>
  );

  return (
    <div className={`cbx ${className ?? ""} ${disabled ? "is-disabled" : ""}`} ref={wrapRef}>
      {open && !compact ? (
        <input
          ref={inputRef}
          className="cbx-input"
          aria-label={ariaLabel}
          value={query}
          placeholder={selected?.label ?? placeholder}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
        />
      ) : (
        <button
          type="button"
          className="cbx-display"
          ref={buttonRef}
          onClick={() => (open ? setOpen(false) : openList())}
          onKeyDown={onKeyDown}
          disabled={disabled}
          aria-label={ariaLabel ? `${ariaLabel}：${selected?.label ?? placeholder}` : undefined}
          title={selected?.label ?? placeholder}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
        >
          {compact ? null : selected?.icon ? (
            <img className="cbx-icon" src={selected.icon} alt="" loading="lazy" />
          ) : value === "" && selected ? (
            <span className="cbx-letter is-none">—</span>
          ) : (
            <span className="cbx-letter">{(selected?.label ?? "?").slice(0, 1)}</span>
          )}
          <span className="cbx-label">{selected?.label ?? placeholder}</span>
          {selected?.hint && <span className="cbx-hint">{selected.hint}</span>}
          <span className="cbx-caret">▾</span>
        </button>
      )}

      {open && createPortal(renderPanel(), document.body)}
    </div>
  );
}
