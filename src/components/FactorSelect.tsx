import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useFloatingMenu } from './useFloatingMenu';
import { useDismiss } from '../hooks/useDismiss';
import { factorFamily, type FactorDef } from '../logic/petBuild';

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
    <span className={`fx-icon r${factor.rarity}`} title={factorRarity(factor.rarity)}>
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

interface Props {
  value: string;
  factors: FactorDef[];
  onChange: (id: string) => void;
  placeholder: string;
  /** 同一家族只允许一档：返回该因子是否可选 */
  canSelect: (factor: FactorDef) => boolean;
  title?: string;
}

/** 8 个因子槽共用的选择器：点击展开候选，候选直接带完整效果说明。 */
export default function FactorSelect({ value, factors, onChange, placeholder, canSelect, title }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  useFloatingMenu(open, ref, panelRef);
  const selected = factors.find((f) => f.id === value) ?? null;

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
    return factors
      .filter((f) => canSelect(f) || f.id === value)
      .filter((f) => !q || f.name.toLowerCase().includes(q) || f.description.toLowerCase().includes(q))
      .sort((a, b) => b.rarity - a.rarity || a.name.localeCompare(b.name, 'zh-CN'));
  }, [factors, query, canSelect, value]);

  return (
    <div className="fx-select" ref={ref}>
      <button type="button" className={`fx-tile ${open ? "is-open" : ""}`} onClick={() => { setOpen((v) => !v); setQuery(''); }} title={title ?? selected?.description}>
        <FactorIcon factor={selected} />
        <span className="fx-name">{selected?.name ?? placeholder}</span>
        <span className="fx-caret">▾</span>
      </button>
      {open && createPortal(
        <div className="fx-pop floating-menu" ref={panelRef} role="dialog" aria-label={title ?? "选择因子"}>
          <input className="fx-search" ref={searchRef} value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }} placeholder="搜索因子名称或效果" />
          <div className="fx-options" ref={listRef}>
            <button type="button" className="fx-option is-clear" onClick={() => { onChange(""); setOpen(false); }}>
              <span className="fx-icon is-empty">—</span>
              <span className="fx-option-text"><b>未选择</b><small>清空这一个因子槽</small></span>
            </button>
            {list.length === 0 && <p className="muted">没有可选因子</p>}
            {list.map((f) => (
              <button
                key={f.id}
                type="button"
                className={`fx-option ${f.id === value ? "is-selected" : ""}`}
                onClick={() => { onChange(f.id); setOpen(false); }}
                title={factorFamily(f)}
              >
                <FactorIcon factor={f} />
                <span className="fx-option-text">
                  <b>{f.name}</b>
                  <small>{f.description}</small>
                </span>
              </button>
            ))}
          </div>
        </div>, document.body
      )}
    </div>
  );
}
