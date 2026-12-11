import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Combobox from './Combobox';
import Term from './Term';
import { MARK_ICON } from '../logic/icons';
import { parseMarks } from '../logic/team';
import type { ParsedSkill } from '../logic/skills';
import type { HeroSkillsMap } from '../logic/loadout';
import { AXIS_GROUP_COLORS, MARK_ELEMENTS, type AxisGroup, type AxisSegmentState } from '../logic/axis';

const newId = () => `axis-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
const typeName = (type: string) => type === 'overload' ? '超限' : type === 'true' ? '真伤' : '常规';
const defaultColor = (index: number) => AXIS_GROUP_COLORS[index % AXIS_GROUP_COLORS.length];

interface Props {
  segments: AxisSegmentState[];
  groups: AxisGroup[];
  parsed: ParsedSkill[];
  heroSkills?: HeroSkillsMap[string];
  onChange: (segments: AxisSegmentState[]) => void;
  onGroups: (groups: AxisGroup[]) => void;
  onExport?: () => void;
  onImport?: () => void;
}

function MarkEditor({ label, value, onChange }: { label: string; value: Record<string, number>; onChange: (next: Record<string, number>) => void }) {
  const entries = Object.entries(value).filter(([, n]) => n > 0);
  const add = (element: string) => {
    if (!element) return;
    onChange({ ...value, [element]: Math.min(5, (value[element] ?? 0) + 1) });
  };
  return <div className="axis-marks">
    <span className="axis-marks-label">{label}</span>
    {entries.map(([el, count]) => <span className="axis-mark" key={el}>
      {MARK_ICON[el] && <img src={MARK_ICON[el]} alt="" loading="lazy" />}
      {el}
      <input aria-label={`${label}${el}印记数量`} type="number" min={1} max={5} value={count}
        onChange={e => onChange({ ...value, [el]: Math.max(1, Math.min(5, Number(e.target.value) || 1)) })} />
      <button type="button" aria-label={`移除${label}${el}印记`} onClick={() => { const next = { ...value }; delete next[el]; onChange(next); }}>×</button>
    </span>)}
    <Combobox ariaLabel={`${label}添加印记`} value="" className="axis-mark-combo" placeholder="＋"
      options={MARK_ELEMENTS.map(el => ({ value: el, label: `${el}印记`, icon: MARK_ICON[el] ?? null }))} onChange={add} />
  </div>;
}

interface Pending {
  sourceIds: string[];
  targetId: string;
  before: boolean;
  groupId: string;
  x: number;
  y: number;
}

interface TabMenu {
  ids: string[];
  x: number;
  y: number;
}

export default function AxisPanel({ segments, groups, parsed, heroSkills, onChange, onGroups, onExport, onImport }: Props) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [dragIds, setDragIds] = useState<string[]>([]);
  const dragIdsRef = useRef<string[]>([]);
  useEffect(() => { dragIdsRef.current = dragIds; }, [dragIds]);
  const [overTarget, setOverTarget] = useState<{ id: string; before: boolean } | null>(null);
  const [mergePair, setMergePair] = useState<{ sourceId: string; targetId: string } | null>(null);
  const [overGroup, setOverGroup] = useState<string | null>(null);
  const [overZone, setOverZone] = useState<'top' | 'end' | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [tabMenu, setTabMenu] = useState<TabMenu | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const tabMenuRef = useRef<HTMLDivElement>(null);
  const longPress = useRef<number | null>(null);
  const suppressClick = useRef(false);
  const lastSwap = useRef({ x: 0, y: 0, at: 0 });
  const rectsRef = useRef<Map<string, DOMRect>>(new Map());
  const flipTimer = useRef<number | null>(null);

  useEffect(() => {
    if (!pending) return;
    const close = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setPending(null);
    };
    const esc = (event: KeyboardEvent) => { if (event.key === 'Escape') setPending(null); };
    document.addEventListener('mousedown', close, true);
    window.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close, true);
      window.removeEventListener('keydown', esc);
    };
  }, [pending]);

  // 拖放被重排/重渲染打断时，浏览器有时不发 dragend；统一兜底清理拖动与提示。
  useEffect(() => {
    const cleanup = () => {
      setDragIds([]);
      setOverTarget(null);
      setMergePair(null);
      setOverGroup(null);
      setOverZone(null);
      setSelected(new Set());
    };
    const afterDrop = () => window.setTimeout(cleanup, 0);
    const afterMouseUp = () => {
      if (dragIdsRef.current.length) window.setTimeout(cleanup, 180);
    };
    window.addEventListener('dragend', cleanup);
    window.addEventListener('drop', afterDrop);
    window.addEventListener('mouseup', afterMouseUp);
    return () => {
      window.removeEventListener('dragend', cleanup);
      window.removeEventListener('drop', afterDrop);
      window.removeEventListener('mouseup', afterMouseUp);
    };
  }, []);

  // 点击输出轴以外的页面区域，取消多选。
  useEffect(() => {
    if (!selected.size) return;
    const onDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target?.closest('.axis-panel')) setSelected(new Set());
    };
    document.addEventListener('mousedown', onDown, true);
    return () => document.removeEventListener('mousedown', onDown, true);
  }, [selected.size]);

  useEffect(() => {
    if (!tabMenu) return;
    const close = (event: MouseEvent) => {
      if (!tabMenuRef.current?.contains(event.target as Node)) setTabMenu(null);
    };
    const esc = (event: KeyboardEvent) => { if (event.key === 'Escape') setTabMenu(null); };
    document.addEventListener('mousedown', close, true);
    window.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close, true);
      window.removeEventListener('keydown', esc);
    };
  }, [tabMenu]);

  useEffect(() => () => {
    if (longPress.current !== null) window.clearTimeout(longPress.current);
    if (flipTimer.current !== null) window.clearTimeout(flipTimer.current);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if ((event.key === 'Delete' || event.key === 'Backspace') && selected.size) {
        event.preventDefault();
        onChange(segments.filter(s => !selected.has(s.id)));
        setSelected(new Set());
      } else if (event.key === 'Escape') {
        setSelected(new Set());
        setPending(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected, segments, onChange]);

  // FLIP：拖动导致行换位时，让被挤开的行从旧位置滑到新位置。
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const next = new Map<string, DOMRect>();
    let moved = false;
    list.querySelectorAll<HTMLElement>('[data-seg-id]').forEach(el => {
      const id = el.dataset.segId;
      if (!id) return;
      const rect = el.getBoundingClientRect();
      next.set(id, rect);
      const before = rectsRef.current.get(id);
      if (!before) return;
      const dy = before.top - rect.top;
      if (Math.abs(dy) < 1) return;
      moved = true;
      el.style.transition = 'none';
      el.style.transform = `translateY(${dy}px)`;
      requestAnimationFrame(() => {
        el.style.transition = 'transform .18s ease';
        el.style.transform = '';
      });
      el.addEventListener('transitionend', () => { el.style.transition = ''; el.style.transform = ''; }, { once: true });
    });
    if (moved) {
      // 收缩/展开动画的瞬间会临时撑出列表高度，先隐藏滚动条，动画完再恢复。
      list.classList.add('is-animating');
      if (flipTimer.current !== null) window.clearTimeout(flipTimer.current);
      flipTimer.current = window.setTimeout(() => {
        list.classList.remove('is-animating');
        flipTimer.current = null;
      }, 260);
    }
    rectsRef.current = next;
  }, [segments]);

  const componentOf = (key: string) => {
    for (const skill of parsed) {
      const component = skill.damage.find(d => d.key === key);
      if (component) return { skill, component };
    }
    return null;
  };
  const options = useMemo(() => parsed.flatMap(skill => skill.damage.map(component => ({
    value: component.key,
    label: `${skill.title} · ${component.name} ${component.ratio}%`,
    icon: heroSkills?.skills.find(s => s.id === skill.id)?.icon ?? null,
    hint: `${typeName(component.type)} · ${component.element}`,
    keywords: `${skill.title} ${component.name} ${component.category} ${component.element}`,
  }))), [parsed, heroSkills]);

  const makeSegment = (key: string, groupId: string | null): AxisSegmentState | null => {
    const found = componentOf(key);
    if (!found) return null;
    const sameSkill = segments.some(s => s.componentKey.startsWith(`${found.skill.id}:`));
    return {
      id: newId(), componentKey: key,
      consume: { ...(found.component.requiredMarks ?? {}) },
      produce: sameSkill ? {} : parseMarks(found.skill.description).produces,
      groupId,
    };
  };
  const add = (key: string, groupId: string | null = null) => {
    const segment = makeSegment(key, groupId);
    if (!segment) return;
    if (!groupId) { onChange([...segments, segment]); return; }
    const last = segments.map((s, i) => s.groupId === groupId ? i : -1).filter(i => i >= 0).pop();
    const next = [...segments];
    next.splice(last === undefined ? next.length : last + 1, 0, segment);
    onChange(next);
  };
  const update = (id: string, patch: Partial<AxisSegmentState>) => onChange(segments.map(s => s.id === id ? { ...s, ...patch } : s));
  const remove = (id: string) => onChange(segments.filter(s => s.id !== id));
  const duplicateMany = (ids: string[]) => {
    const set = new Set(ids);
    const last = segments.map((s, i) => set.has(s.id) ? i : -1).filter(i => i >= 0).pop();
    if (last === undefined) return;
    const copies = segments.filter(s => set.has(s.id)).map(s => ({ ...s, id: newId() }));
    const next = [...segments];
    next.splice(last + 1, 0, ...copies);
    onChange(next);
    setSelected(new Set());
  };
  const closeMany = (ids: string[]) => {
    const set = new Set(ids);
    const next = segments.filter(s => !set.has(s.id));
    onChange(next);
    onGroups(groups.filter(g => next.some(s => s.groupId === g.id)));
    setSelected(new Set());
  };
  const ungroupMany = (ids: string[]) => {
    const set = new Set(ids);
    const next = segments.map(s => set.has(s.id) ? { ...s, groupId: null } : s);
    onChange(next);
    onGroups(groups.filter(g => next.some(s => s.groupId === g.id)));
  };

  const moveBlock = (ids: string[], targetId: string, before: boolean, groupId: string | null) => {
    const set = new Set(ids);
    if (set.has(targetId)) return;
    const block = segments.filter(s => set.has(s.id)).map(s => ({ ...s, groupId }));
    if (!block.length) return;
    const rest = segments.filter(s => !set.has(s.id));
    const target = rest.findIndex(s => s.id === targetId);
    if (target < 0) return;
    const next = [...rest];
    next.splice(before ? target : target + 1, 0, ...block);
    onChange(next);
    onGroups(groups.filter(g => next.some(s => s.groupId === g.id)));
  };
  const moveToEdge = (where: 'top' | 'end', ids = dragIds) => {
    const set = new Set(ids);
    const block = segments.filter(s => set.has(s.id)).map(s => ({ ...s, groupId: null }));
    if (!block.length) return;
    const rest = segments.filter(s => !set.has(s.id));
    const next = where === 'top' ? [...block, ...rest] : [...rest, ...block];
    onChange(next);
    onGroups(groups.filter(g => next.some(s => s.groupId === g.id)));
  };
  const joinGroup = (ids: string[], groupId: string) => {
    const set = new Set(ids);
    const block = segments.filter(s => set.has(s.id)).map(s => ({ ...s, groupId }));
    if (!block.length) return;
    const rest = segments.filter(s => !set.has(s.id));
    const indices = rest.map((s, i) => s.groupId === groupId ? i : -1).filter(i => i >= 0);
    const insert = indices.length ? indices[indices.length - 1] + 1 : rest.length;
    const next = [...rest];
    next.splice(insert, 0, ...block);
    onChange(next);
  };
  const mergeIntoNewGroup = (ids: string[], targetId: string, before: boolean, groupId: string) => {
    const set = new Set(ids);
    const block = segments.filter(s => set.has(s.id)).map(s => ({ ...s, groupId }));
    const rest = segments.filter(s => !set.has(s.id)).map(s => s.id === targetId ? { ...s, groupId } : s);
    const target = rest.findIndex(s => s.id === targetId);
    if (target < 0) return;
    rest.splice(before ? target : target + 1, 0, ...block);
    onChange(rest);
  };
  const openPending = (target: AxisSegmentState, before: boolean, x: number, y: number) => {
    if (!dragIds.length) return;
    setPending({ sourceIds: dragIds, targetId: target.id, before, groupId: target.groupId ?? '', x, y });
  };
  const dropOnSegment = (target: AxisSegmentState, before: boolean, x: number, y: number, middle: boolean) => {
    if (!dragIds.length) return;
    const source = segments.find(s => s.id === dragIds[0]);
    if (!source) return;
    setMergePair(null);
    if (dragIds.includes(target.id)) {
      setDragIds([]); setSelected(new Set()); setOverTarget(null); setMergePair(null); setOverZone(null);
      return;
    }
    // 目标已经在组里：直接移入该组对应位置，不再弹方案。
    if (target.groupId) {
      moveBlock(dragIds, target.id, before, target.groupId);
      setDragIds([]); setSelected(new Set()); setOverTarget(null);
      return;
    }
    // 两边都不在组里：落在标签中部才询问是否新建组；边缘直接换位。
    if (middle && !source.groupId) {
      openPending(target, before, x, y);
      return;
    }
    // 从组里拖到未分组标签上会顺带移出组。
    moveBlock(dragIds, target.id, before, null);
    setDragIds([]); setSelected(new Set()); setOverTarget(null);
  };
  const liveSwap = (target: AxisSegmentState, before: boolean, x: number, y: number) => {
    if (dragIds.length !== 1) return;
    const source = segments.find(s => s.id === dragIds[0]);
    if (!source || source.id === target.id || source.groupId !== target.groupId) return;
    const si = segments.findIndex(s => s.id === source.id);
    const ti = segments.findIndex(s => s.id === target.id);
    if (si < 0 || ti < 0) return;
    if (before && segments[ti - 1]?.id === source.id) return;
    if (!before && segments[ti + 1]?.id === source.id) return;
    // 换位后光标常落在被换走的行上，短时间内的连续 dragover 会让标签来回弹跳。
    const now = performance.now();
    // 200ms 内不再次换位：换位动画期间光标命中的目标会变化，连续换位会造成来回弹跳。
    if (now - lastSwap.current.at < 200) return;
    lastSwap.current = { x, y, at: now };
    moveBlock([source.id], target.id, before, source.groupId);
  };

  const setGroupColor = (id: string, color: string) => onGroups(groups.map(g => g.id === id ? { ...g, color } : g));
  const setGroupName = (id: string, name: string) => onGroups(groups.map(g => g.id === id ? { ...g, name: name || '伤害组' } : g));
  const setGroupDescription = (id: string, description: string) => onGroups(groups.map(g => g.id === id ? { ...g, description } : g));
  const ungroup = (id: string) => {
    onChange(segments.map(s => s.groupId === id ? { ...s, groupId: null } : s));
    onGroups(groups.filter(g => g.id !== id));
    setEditing(null);
  };

  const rows = segments.map((segment, index) => ({ segment, index }));
  const runs: { groupId: string | null; items: typeof rows }[] = [];
  for (const row of rows) {
    const last = runs[runs.length - 1];
    if (last && last.groupId === row.segment.groupId) last.items.push(row);
    else runs.push({ groupId: row.segment.groupId, items: [row] });
  }
  const groupById = (id: string) => groups.find(g => g.id === id);
  const colorOf = (group: AxisGroup) => group.color || defaultColor(groups.indexOf(group));
  const pendingSource = pending?.sourceIds.map(id => segments.find(s => s.id === id)).filter(Boolean) as AxisSegmentState[] | undefined;
  const pendingTarget = pending ? segments.find(s => s.id === pending.targetId) : undefined;

  const segmentRow = ({ segment, index }: (typeof rows)[number]) => {
    const found = componentOf(segment.componentKey);
    if (!found) return null;
    const dropping = overTarget?.id === segment.id;
    return <div key={segment.id}
      data-seg-id={segment.id}
      className={`axis-seg ${selected.has(segment.id) ? 'is-selected' : ''} ${dragIds.includes(segment.id) ? 'is-dragging' : ''} ${mergePair?.sourceId === segment.id || mergePair?.targetId === segment.id ? 'is-merge' : ''} ${dropping ? overTarget.before ? 'drop-before' : 'drop-after' : ''}`}
      draggable
      onClick={e => {
        if (suppressClick.current) { suppressClick.current = false; return; }
        if ((e.target as HTMLElement).closest('button,input,select,.cbx')) return;
        if (e.ctrlKey || e.metaKey) {
          setSelected(prev => {
            const next = new Set(prev);
            if (next.has(segment.id)) next.delete(segment.id); else next.add(segment.id);
            return next;
          });
        } else {
          setSelected(new Set());
        }
      }}
      onDragStart={e => {
        const ids = selected.has(segment.id) && selected.size > 1 ? [...selected] : [segment.id];
        setDragIds(ids);
        if (!selected.has(segment.id)) setSelected(new Set([segment.id]));
        lastSwap.current = { x: e.clientX, y: e.clientY, at: 0 };
        // 清掉上一次动画残留，避免首次拖动把旧位移当成新换位。
        listRef.current?.querySelectorAll<HTMLElement>('[data-seg-id]').forEach(el => {
          el.style.transition = '';
          el.style.transform = '';
        });
        if (listRef.current) {
          rectsRef.current = new Map(Array.from(listRef.current.querySelectorAll<HTMLElement>('[data-seg-id]')).flatMap(el => {
            const id = el.dataset.segId;
            return id ? [[id, el.getBoundingClientRect()] as [string, DOMRect]] : [];
          }));
        }
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', ids.join(','));
      }}
      onDragEnd={() => { setDragIds([]); setSelected(new Set()); setOverTarget(null); setMergePair(null); setOverGroup(null); setOverZone(null); }}
      onContextMenu={e => {
        if ((e.target as HTMLElement).closest('button,input,select,.cbx')) return;
        e.preventDefault();
        const ids = selected.has(segment.id) ? [...selected] : [segment.id];
        if (!selected.has(segment.id)) setSelected(new Set([segment.id]));
        setTabMenu({ ids, x: e.clientX, y: e.clientY });
      }}
      onPointerDown={e => {
        if (e.pointerType !== 'touch' || (e.target as HTMLElement).closest('button,input,select,.cbx')) return;
        const ids = selected.has(segment.id) ? [...selected] : [segment.id];
        if (longPress.current !== null) window.clearTimeout(longPress.current);
        longPress.current = window.setTimeout(() => {
          suppressClick.current = true;
          if (!selected.has(segment.id)) setSelected(new Set([segment.id]));
          setTabMenu({ ids, x: e.clientX, y: e.clientY });
        }, 500);
      }}
      onPointerUp={() => { if (longPress.current !== null) { window.clearTimeout(longPress.current); longPress.current = null; } }}
      onPointerMove={() => { if (longPress.current !== null) { window.clearTimeout(longPress.current); longPress.current = null; } }}
      onPointerCancel={() => { if (longPress.current !== null) { window.clearTimeout(longPress.current); longPress.current = null; } }}
      onDragOver={e => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        const rect = e.currentTarget.getBoundingClientRect();
        const ratio = (e.clientY - rect.top) / Math.max(1, rect.height);
        const before = e.clientY < rect.top + rect.height / 2;
        setOverTarget({ id: segment.id, before });
        const source = segments.find(s => s.id === dragIds[0]);
        const mergeable = dragIds.length > 0 && segment.id !== dragIds[0] && ratio > 0.25 && ratio < 0.75 &&
          !!source && (segment.groupId !== source.groupId || (!segment.groupId && !source.groupId));
        setMergePair(mergeable ? { sourceId: dragIds[0], targetId: segment.id } : null);
        liveSwap(segment, before, e.clientX, e.clientY);
      }}
      onDragLeave={() => {
        setOverTarget(t => t?.id === segment.id ? null : t);
        setMergePair(p => p?.targetId === segment.id ? null : p);
      }}
      onDrop={e => {
        e.preventDefault(); e.stopPropagation();
        const rect = e.currentTarget.getBoundingClientRect();
        const ratio = (e.clientY - rect.top) / Math.max(1, rect.height);
        dropOnSegment(segment, e.clientY < rect.top + rect.height / 2, e.clientX, e.clientY, ratio > 0.25 && ratio < 0.75);
      }}
    >
      <div className="axis-seg-main">
        <span className="axis-order">{index + 1}</span>
        <b>{found.skill.title} · {found.component.name}</b>
        <span className="muted">{found.component.ratio}% · {typeName(found.component.type)} · {found.component.element}</span>
      </div>
      <button type="button" className="axis-tab-close" aria-label="关闭" onClick={() => { remove(segment.id); setSelected(prev => { const next = new Set(prev); next.delete(segment.id); return next; }); }}>×</button>
      <div className="axis-seg-marks">
        <MarkEditor label="消耗" value={segment.consume} onChange={consume => update(segment.id, { consume })} />
        <MarkEditor label="产出" value={segment.produce} onChange={produce => update(segment.id, { produce })} />
      </div>
    </div>;
  };

  return <div className="axis-panel">
    <div className="axis-tools">
      <button type="button" className="axis-mini axis-group-selected" disabled={!selected.size}
        title="先 Ctrl/⌘ 点击选择伤害段，再把所选编成一组"
        onClick={() => {
          const group = { id: newId(), name: '伤害组', description: '', color: defaultColor(groups.length) };
          onGroups([...groups, group]);
          joinGroup([...selected], group.id);
          setSelected(new Set());
          setEditing(group.id);
        }}>编组所选</button>
      <button type="button" className="axis-mini axis-clear" disabled={!segments.length}
        onClick={() => {
          if (segments.length && confirm('清空整个输出轴？段和组的设置都会移除。')) {
            onChange([]); onGroups([]); setSelected(new Set()); setEditing(null); setPending(null);
          }
        }}>清空轴</button>
      {onExport && <button type="button" className="axis-mini" disabled={!segments.length} onClick={onExport}>导出输出轴</button>}
      {onImport && <button type="button" className="axis-mini" onClick={onImport}>导入输出轴</button>}
    </div>
    {!segments.length && <p className="muted axis-empty">从下面的「添加伤害段」里选一段加入输出轴。拖动排序；拖到组标题上加入组；Ctrl/⌘ 点击可多选。</p>}
    <div className={`axis-dropzone ${dragIds.length ? 'is-active' : ''} ${overZone === 'top' ? 'is-over' : ''}`}
      onDragOver={e => { e.preventDefault(); setOverZone('top'); setMergePair(null); setOverTarget(null); }}
      onDragLeave={() => setOverZone(z => z === 'top' ? null : z)}
      onDrop={e => { e.preventDefault(); moveToEdge('top'); setDragIds([]); setSelected(new Set()); setOverZone(null); }}>拖到最顶端</div>
    <div className={`axis-list ${dragIds.length ? 'is-dragging' : ''}`} ref={listRef}>
      {runs.map((run, runIndex) => {
        if (!run.groupId) return <div key={run.items[0].segment.id}>{run.items.map(segmentRow)}</div>;
        const group = groupById(run.groupId);
        if (!group) return <div key={`orphan-${runIndex}`}>{run.items.map(segmentRow)}</div>;
        const isCollapsed = collapsed.has(group.id);
        return <div key={`${group.id}-${runIndex}`} className="axis-group-block" style={{ ['--axis-group-color' as string]: colorOf(group) }}>
          <div className={`axis-group-head ${overGroup === group.id ? 'is-over' : ''}`}
            onDragOver={e => { e.preventDefault(); setOverGroup(group.id); setMergePair(null); setOverTarget(null); e.dataTransfer.dropEffect = 'move'; }}
            onDragLeave={() => setOverGroup(g => g === group.id ? null : g)}
            onDrop={e => {
              e.preventDefault(); e.stopPropagation();
              if (dragIds.length) { joinGroup(dragIds, group.id); setDragIds([]); setSelected(new Set()); setOverGroup(null); }
            }}
          >
            <button type="button" className="axis-collapse" aria-label={isCollapsed ? '展开组' : '折叠组'} onClick={() => setCollapsed(prev => { const next = new Set(prev); if (next.has(group.id)) next.delete(group.id); else next.add(group.id); return next; })}>{isCollapsed ? '▶' : '▼'}</button>
            <button type="button" className="axis-group-pill" onClick={() => setCollapsed(prev => { const next = new Set(prev); if (next.has(group.id)) next.delete(group.id); else next.add(group.id); return next; })}>
              <i style={{ background: colorOf(group) }} />
              <span>{group.name}</span>
              <small>{run.items.length}</small>
            </button>
            <Term tip={group.description || '暂无说明'}><span className="axis-help" aria-label="伤害组说明">?</span></Term>
            <span className="axis-group-actions">
              <button type="button" className="axis-mini" aria-label="编辑伤害组" onClick={() => setEditing(editing === group.id ? null : group.id)}><span className="axis-edit-icon">✎</span></button>
            </span>
          </div>
          {editing === group.id && <div className="axis-group-edit">
            <input className="axis-group-name" aria-label="伤害组名称" value={group.name} onChange={e => setGroupName(group.id, e.target.value)} />
            <div className="axis-colors" role="group" aria-label="伤害组颜色">
              {AXIS_GROUP_COLORS.map(color => <button key={color} type="button" className={colorOf(group) === color ? 'on' : ''} style={{ background: color }} aria-label={`颜色 ${color}`} onClick={() => setGroupColor(group.id, color)} />)}
            </div>
            <input className="axis-group-desc" aria-label="伤害组详细说明" placeholder="写这一段动作的说明" value={group.description} onChange={e => setGroupDescription(group.id, e.target.value)} />
            <div className="axis-group-edit-actions">
              <button type="button" className="axis-mini" onClick={() => ungroup(group.id)}>取消组合</button>
            </div>
          </div>}
          {!isCollapsed && <div className="axis-group-body">
            {run.items.map(segmentRow)}
            <div className="axis-add-tab is-group">
              <Combobox ariaLabel="在组中添加伤害段" value="" options={options} onChange={key => add(key, group.id)} placeholder="＋ 添加伤害段" className="axis-add-combo" />
            </div>
          </div>}
        </div>;
      })}
    </div>
    <div className={`axis-dropzone ${dragIds.length ? 'is-active' : ''} ${overZone === 'end' ? 'is-over' : ''}`}
      onDragOver={e => { e.preventDefault(); setOverZone('end'); setMergePair(null); setOverTarget(null); }}
      onDragLeave={() => setOverZone(z => z === 'end' ? null : z)}
      onDrop={e => { e.preventDefault(); moveToEdge('end'); setDragIds([]); setSelected(new Set()); setOverZone(null); }}>拖到这里移出组 / 放到末尾</div>
    <div className="axis-add-tab">
      <Combobox ariaLabel="添加伤害段" value="" options={options} onChange={key => add(key)} placeholder="＋ 添加伤害段" className="axis-add-combo" />
    </div>
    {segments.length > 0 && <p className="muted axis-empty">共 {segments.length} 段；拖动排序，拖到组标题上加入组；Ctrl/⌘ 点击多选，选中后可一起拖动或按 Delete 删除。</p>}
    {tabMenu && createPortal(
      <div ref={tabMenuRef} className="axis-context-menu" role="menu" style={{ left: Math.max(8, Math.min(tabMenu.x, window.innerWidth - 220)), top: Math.max(8, Math.min(tabMenu.y, window.innerHeight - 230)) }}>
        <div className="axis-context-title">已选 {tabMenu.ids.length} 个伤害段</div>
        <button type="button" role="menuitem" onClick={() => { duplicateMany(tabMenu.ids); setTabMenu(null); }}>复制</button>
        <button type="button" role="menuitem" onClick={() => { closeMany(tabMenu.ids); setTabMenu(null); }}>关闭</button>
        <button type="button" role="menuitem" onClick={() => {
          const group = { id: newId(), name: '伤害组', description: '', color: defaultColor(groups.length) };
          onGroups([...groups, group]);
          joinGroup(tabMenu.ids, group.id);
          setTabMenu(null); setSelected(new Set()); setEditing(group.id);
        }}>新建组</button>
        {tabMenu.ids.some(id => segments.find(s => s.id === id)?.groupId) && <button type="button" role="menuitem" onClick={() => { ungroupMany(tabMenu.ids); setTabMenu(null); }}>移出组</button>}
        <button type="button" role="menuitem" onClick={() => setTabMenu(null)}>取消</button>
      </div>,
      document.body
    )}
    {pending && pendingSource?.length && pendingTarget && createPortal(
      <div ref={menuRef} className="axis-context-menu" role="menu" style={{ left: Math.max(8, Math.min(pending.x, window.innerWidth - 210)), top: Math.max(8, Math.min(pending.y, window.innerHeight - 190)) }}>
        <div className="axis-context-title">把 {pendingSource.length > 1 ? `${pendingSource.length} 个伤害段` : `「${componentOf(pendingSource[0].componentKey)?.component.name}」`} 放到「{componentOf(pendingTarget.componentKey)?.component.name}」旁</div>
        {pending.groupId && <button type="button" role="menuitem" onClick={() => { joinGroup(pending.sourceIds, pending.groupId); setPending(null); setDragIds([]); setSelected(new Set()); }}>加入「{groupById(pending.groupId)?.name}」</button>}
        <button type="button" role="menuitem" onClick={() => {
          const group = { id: newId(), name: '伤害组', description: '', color: defaultColor(groups.length) };
          onGroups([...groups, group]);
          mergeIntoNewGroup(pending.sourceIds, pending.targetId, pending.before, group.id);
          setPending(null); setDragIds([]); setSelected(new Set());
        }}>新建组</button>
        {!pending.groupId && <button type="button" role="menuitem" onClick={() => { moveBlock(pending.sourceIds, pending.targetId, pending.before, null); setPending(null); setDragIds([]); setSelected(new Set()); }}>仅移动</button>}
        <button type="button" role="menuitem" onClick={() => setPending(null)}>取消</button>
      </div>,
      document.body
    )}
  </div>;
}
