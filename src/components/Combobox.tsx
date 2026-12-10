import { useEffect, useMemo, useRef, useState } from "react";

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
}: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const selected = options.find((o) => o.value === value) ?? null;

  const list = useMemo(() => {
    const q = normalize(query);
    const base = q
      ? options.filter((o) => normalize(o.label + (o.hint ?? "") + (o.keywords ?? "")).includes(q))
      : options;
    return emptyLabel ? [{ value: "", label: emptyLabel, icon: null, hint: "" }, ...base] : base;
  }, [options, query, emptyLabel]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
        setQuery("");
      }
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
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
      panelRef.current?.querySelector<HTMLElement>(".is-selected")?.scrollIntoView({ block: "nearest" });
    });
    // list 故意不放进依赖：输入搜索时不应再次跳到旧选项。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, value]);

  const openList = () => {
    if (disabled) return;
    setOpen(true);
    setQuery("");
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  const commit = (v: string) => {
    onChange(v);
    setOpen(false);
    setQuery("");
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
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

  return (
    <div className={`cbx ${className ?? ""} ${disabled ? "is-disabled" : ""}`} ref={wrapRef}>
      {open ? (
        <input
          ref={inputRef}
          className="cbx-input"
          value={query}
          placeholder={selected?.label ?? placeholder}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
        />
      ) : (
        <button
          type="button"
          className="cbx-display"
          onClick={openList}
          onKeyDown={onKeyDown}
          disabled={disabled}
          title={selected?.label ?? placeholder}
        >
          {selected?.icon ? (
            <img className="cbx-icon" src={selected.icon} alt="" loading="lazy" />
          ) : (
            <span className="cbx-letter">{(selected?.label ?? "?").slice(0, 1)}</span>
          )}
          <span className="cbx-label">{selected?.label ?? placeholder}</span>
          {selected?.hint && <span className="cbx-hint">{selected.hint}</span>}
          <span className="cbx-caret">▾</span>
        </button>
      )}

      {open && (
        <div className="cbx-panel" role="listbox" ref={panelRef}>
          {list.length === 0 && <div className="cbx-empty">没有匹配项</div>}
          {list.map((o, i) => (
            <button
              type="button"
              key={o.value || "__empty"}
              className={`cbx-option ${i === activeIndex ? "is-active" : ""} ${o.value === value ? "is-selected" : ""}`}
              onMouseEnter={() => setActiveIndex(i)}
              onClick={() => commit(o.value)}
              role="option"
              aria-selected={o.value === value}
            >
              {o.icon ? (
                <img className="cbx-icon" src={o.icon} alt="" loading="lazy" />
              ) : (
                <span className="cbx-letter">{o.label.slice(0, 1)}</span>
              )}
              <span className="cbx-label">{o.label}</span>
              {o.hint && <span className="cbx-hint">{o.hint}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
