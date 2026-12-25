import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useFloatingMenu } from './useFloatingMenu';
import { useDismiss } from '../hooks/useDismiss';
import type { FactorDef } from '../logic/petBuild';

const stars = (rarity: number) => Math.max(1, Math.min(4, rarity - 2));
export const factorRarity = (rarity: number) =>
  ({ 1: '负面', 2: '负面', 3: '普通', 4: '优良', 5: '卓越', 6: '闪光' } as Record<number, string>)[rarity] ?? '未知';

/** 四角星：用固定尺寸的 SVG，避免 ✦ 字形在不同字体下把 20px 图标撑破。 */
const STAR_PATH = "M5 0C5.55 3.2 6.8 4.45 10 5C6.8 5.55 5.55 6.8 5 10C4.45 6.8 3.2 5.55 0 5C3.2 4.45 4.45 3.2 5 0Z";
const starSize = (count: number) => (count >= 4 ? 4.5 : count === 3 ? 5 : count === 2 ? 5.5 : 6);

/** 因子图标：按品质给星数，普通 1★ … 卓越 3★，闪光另色。 */
export function FactorIcon({ factor }: { factor: FactorDef | null }) {
  if (!factor) return <span className="fx-icon is-empty">?</span>;
  const count = stars(factor.rarity);
  const size = starSize(count);
  return (
    <span className={`fx-icon r${factor.rarity}`} aria-label={factorRarity(factor.rarity)}>
      <span className="fx-stars" aria-hidden>
        {Array.from({ length: count }, (_, i) => (
          <svg key={i} viewBox="0 0 10 10" width={size} height={size}>
            <path d={STAR_PATH} fill="currentColor" />
          </svg>
        ))}
      </span>
    </span>
  );
}

export interface DetailSelectOption {
  value: string;
  name: string;
  description: string;
  /** 额外参与搜索的文字，例如触发条件、别名。 */
  keywords?: string;
  icon?: ReactNode;
  /** 不可选的候选项仍会保留已选值，但不出现在搜索列表里。 */
  selectable?: boolean;
}

interface DetailSelectProps {
  value: string;
  options: DetailSelectOption[];
  onChange: (value: string) => void;
  placeholder: string;
  title?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  emptyIcon?: ReactNode;
  clearOption?: { label: string; hint: string; icon?: ReactNode } | null;
}

/** 可搜索的详情选择器：复用因子选择器的弹出面板与样式，候选项直接展示完整说明。 */
export function DetailSelect({
  value, options, onChange, placeholder, title, searchPlaceholder = '搜索名称或说明',
  emptyText = '没有可选项', emptyIcon, clearOption = { label: '未选择', hint: '清空当前选择' },
}: DetailSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  useFloatingMenu(open, ref, panelRef);
  const selected = options.find((option) => option.value === value) ?? null;

  useDismiss(
    open,
    () => [ref.current, panelRef.current],
    () => {
      setOpen(false);
      setQuery('');
    },
    { event: 'mousedown' },
  );

  useEffect(() => {
    if (!open) return;
    requestAnimationFrame(() => {
      searchRef.current?.focus({ preventScroll: true });
      const list = listRef.current;
      const row = list?.querySelector<HTMLElement>(".is-selected");
      if (list && row) list.scrollTop += row.getBoundingClientRect().top - list.getBoundingClientRect().top;
    });
  }, [open]);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return options
      .filter((option) => option.selectable !== false || option.value === value)
      .filter((option) => !q
        || option.name.toLowerCase().includes(q)
        || option.description.toLowerCase().includes(q)
        || (option.keywords ?? '').toLowerCase().includes(q));
  }, [options, query, value]);

  return (
    <div className="fx-select" ref={ref}>
      <button type="button" className={`fx-tile ${open ? "is-open" : ""}`}
        onClick={() => { setOpen((v) => !v); setQuery(''); }} aria-label={title ?? placeholder}>
        {selected?.icon ?? emptyIcon ?? <span className="fx-icon is-empty">?</span>}
        <span className="fx-name">{selected?.name ?? placeholder}</span>
        <span className="fx-caret">▾</span>
      </button>
      {open && createPortal(
        <div className="fx-pop floating-menu" ref={panelRef} role="dialog" aria-label={title ?? placeholder}>
          <input className="fx-search" ref={searchRef} value={query} onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }} placeholder={searchPlaceholder} />
          <div className="fx-options" ref={listRef}>
            {clearOption && (
              <button type="button" className="fx-option is-clear" onClick={() => { onChange(""); setOpen(false); setQuery(''); }}>
                {clearOption.icon ?? <span className="fx-icon is-empty">—</span>}
                <span className="fx-option-text"><b>{clearOption.label}</b><small>{clearOption.hint}</small></span>
              </button>
            )}
            {list.length === 0 && <p className="muted">{emptyText}</p>}
            {list.map((option) => (
              <button
                key={option.value}
                type="button"
                className={`fx-option ${option.value === value ? "is-selected" : ""}`}
                disabled={option.selectable === false}
                onClick={() => { onChange(option.value); setOpen(false); setQuery(''); }}
              >
                {option.icon ?? <span className="fx-icon is-empty">?</span>}
                <span className="fx-option-text">
                  <b>{option.name}</b>
                  <small>{option.description}</small>
                </span>
              </button>
            ))}
          </div>
        </div>, document.body
      )}
    </div>
  );
}

interface Props {
  value: string;
  factors: FactorDef[];
  onChange: (id: string) => void;
  placeholder: string;
  /** 排除其他槽位已用的同名同品质因子。 */
  canSelect: (factor: FactorDef) => boolean;
  title?: string;
}

/** 8 个因子槽共用的选择器：点击展开候选，候选直接带完整效果说明。 */
export default function FactorSelect({ value, factors, onChange, placeholder, canSelect, title }: Props) {
  const options = useMemo<DetailSelectOption[]>(() => factors
    .slice()
    .sort((a, b) => b.rarity - a.rarity || a.name.localeCompare(b.name, 'zh-CN'))
    .map((factor) => ({
      value: factor.id,
      name: factor.name,
      description: factor.description,
      icon: <FactorIcon factor={factor} />,
      selectable: canSelect(factor),
    })), [factors, canSelect]);

  return <DetailSelect
    value={value}
    options={options}
    onChange={onChange}
    placeholder={placeholder}
    title={title ?? "选择因子"}
    searchPlaceholder="搜索因子名称或效果"
    emptyText="没有可选因子"
    emptyIcon={<FactorIcon factor={null} />}
    clearOption={{ label: "未选择", hint: "清空这一个因子槽", icon: <span className="fx-icon is-empty">—</span> }}
  />;
}
