import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useDismiss } from '../hooks/useDismiss';
import Combobox from './Combobox';
import Term from './Term';
import AxisSegmentRow from './AxisSegmentRow';
import AxisToolbar from './AxisToolbar';
import { AxisGroupMenu, AxisPendingMenu, AxisTabMenu } from './AxisMenus';
import { confirmAction } from '../ui/feedback';
import { parseMarks } from '../logic/team';
import type { ParsedSkill } from '../logic/skills';
import type { HeroSkillsMap } from '../logic/loadout';
import {
  AXIS_GROUP_COLORS,
  duplicateGroupRun,
  groupSegmentsAtEarliest,
  joinSegmentsToGroup,
  mergeSegmentsIntoNewGroup,
  moveGroupRun,
  moveGroupRunToEdge,
  moveSegments,
  moveSegmentsToEdge,
  type AxisGroup,
  type AxisSegmentState,
} from '../logic/axis';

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
  const [groupMenu, setGroupMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [dragIds, setDragIds] = useState<string[]>([]);
  const dragIdsRef = useRef<string[]>([]);
  useEffect(() => { dragIdsRef.current = dragIds; }, [dragIds]);
  const [dragGroupId, setDragGroupId] = useState<string | null>(null);
  const [overTarget, setOverTarget] = useState<{ id: string; before: boolean } | null>(null);
  const [mergePair, setMergePair] = useState<{ sourceId: string; targetId: string } | null>(null);
  const [overGroup, setOverGroup] = useState<string | null>(null);
  const [overGroupPos, setOverGroupPos] = useState<{ id: string; before: boolean } | null>(null);
  const [overZone, setOverZone] = useState<'top' | 'end' | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [tabMenu, setTabMenu] = useState<TabMenu | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const tabMenuRef = useRef<HTMLDivElement>(null);
  const groupMenuRef = useRef<HTMLDivElement>(null);
  const longPress = useRef<number | null>(null);
  const groupLongPress = useRef<number | null>(null);
  const suppressClick = useRef(false);
  const lastSwap = useRef({ x: 0, y: 0, at: 0 });
  const rectsRef = useRef<Map<string, DOMRect>>(new Map());
  const idsRef = useRef<string[]>([]);
  const flipTimer = useRef<number | null>(null);

  const captureRects = useCallback(() => {
    const list = listRef.current;
    if (!list) return;
    rectsRef.current = new Map(Array.from(list.querySelectorAll<HTMLElement>('[data-seg-id]')).flatMap(el => {
      const id = el.dataset.segId;
      return id ? [[id, el.getBoundingClientRect()] as [string, DOMRect]] : [];
    }));
  }, []);

  // 页面滚动、列表滚动、布局变化和任何一次按下都刷新旧位置，
  // 避免首次操作时拿刷新前的坐标做 FLIP，把段整体推到视野外。
  useEffect(() => {
    document.addEventListener('pointerdown', captureRects, true);
    window.addEventListener('scroll', captureRects, true);
    window.addEventListener('resize', captureRects);
    const list = listRef.current;
    const observer = list ? new ResizeObserver(captureRects) : null;
    if (list) observer?.observe(list);
    return () => {
      document.removeEventListener('pointerdown', captureRects, true);
      window.removeEventListener('scroll', captureRects, true);
      window.removeEventListener('resize', captureRects);
      observer?.disconnect();
    };
  }, [captureRects]);

  useDismiss(!!pending, () => [menuRef.current], () => setPending(null), { event: 'mousedown' });

  // 拖放被重排/重渲染打断时，浏览器有时不发 dragend；统一兜底清理拖动与提示。
  useEffect(() => {
    const cleanup = () => {
      setDragIds([]);
      setDragGroupId(null);
      setOverTarget(null);
      setMergePair(null);
      setOverGroup(null);
      setOverGroupPos(null);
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
  useDismiss(
    selected.size > 0,
    () => [document.querySelector<HTMLElement>('.axis-panel')],
    () => setSelected(new Set()),
    { event: 'mousedown' },
  );

  useDismiss(!!tabMenu, () => [tabMenuRef.current], () => setTabMenu(null), { event: 'mousedown' });

  useDismiss(!!groupMenu, () => [groupMenuRef.current], () => setGroupMenu(null), { event: 'mousedown' });

  // 编辑时可以暂时清空组名；菜单关闭后仍为空才恢复默认名。
  useEffect(() => {
    if (groupMenu) return;
    if (!groups.some(g => !g.name.trim())) return;
    onGroups(groups.map(g => g.name.trim() ? g : { ...g, name: '伤害组' }));
  }, [groupMenu, groups, onGroups]);

  useEffect(() => () => {
    if (longPress.current !== null) window.clearTimeout(longPress.current);
    if (groupLongPress.current !== null) window.clearTimeout(groupLongPress.current);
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
    const ids: string[] = [];
    list.querySelectorAll<HTMLElement>('[data-seg-id]').forEach(el => {
      const id = el.dataset.segId;
      if (!id) return;
      ids.push(id);
      next.set(id, el.getBoundingClientRect());
    });

    const previous = idsRef.current;
    idsRef.current = ids;
    // 新增/删除/导入会改变段集合，此时没有可比的旧位置，不播放 FLIP；
    // 否则刷新后第一次操作会拿过期坐标把整列推到视野外再滑回来。
    const sameSet = ids.length === previous.length && ids.every(id => previous.includes(id));
    if (!sameSet) {
      rectsRef.current = next;
      return;
    }

    let moved = false;
    next.forEach((rect, id) => {
      const el = list.querySelector<HTMLElement>(`[data-seg-id="${CSS.escape(id)}"]`);
      if (!el) return;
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
    const next = moveSegments(segments, ids, targetId, before, groupId);
    if (!next) return;
    onChange(next);
    onGroups(groups.filter(g => next.some(s => s.groupId === g.id)));
  };
  const moveToEdge = (where: 'top' | 'end', ids = dragIds) => {
    const next = moveSegmentsToEdge(segments, ids, where, null);
    if (!next) return;
    onChange(next);
    onGroups(groups.filter(g => next.some(s => s.groupId === g.id)));
  };
  const joinGroup = (ids: string[], groupId: string) => {
    const next = joinSegmentsToGroup(segments, ids, groupId);
    if (next) onChange(next);
  };
  const createGroup = (ids: string[]): AxisGroup | null => {
    const group: AxisGroup = { id: newId(), name: '伤害组', description: '', color: defaultColor(groups.length) };
    const next = groupSegmentsAtEarliest(segments, ids, group.id);
    if (!next) return null;
    onChange(next);
    onGroups([...groups, group].filter(g => next.some(s => s.groupId === g.id)));
    return group;
  };

  const moveGroupTo = (groupId: string, targetGroupId: string | null, targetSegmentId: string | null, before: boolean) => {
    const next = moveGroupRun(segments, groupId, targetGroupId, targetSegmentId, before);
    if (next) onChange(next);
  };
  const moveGroupEdge = (where: 'top' | 'end') => {
    if (!dragGroupId) return;
    const next = moveGroupRunToEdge(segments, dragGroupId, where);
    if (next) onChange(next);
  };
  const clearDragState = () => {
    setDragIds([]); setDragGroupId(null); setSelected(new Set());
    setOverTarget(null); setMergePair(null); setOverGroup(null); setOverGroupPos(null); setOverZone(null);
  };

  const mergeIntoNewGroup = (ids: string[], targetId: string, before: boolean, groupId: string) => {
    const next = mergeSegmentsIntoNewGroup(segments, ids, targetId, before, groupId);
    if (next) onChange(next);
  };
  const openPending = (target: AxisSegmentState, before: boolean, x: number, y: number) => {
    if (!dragIds.length) return;
    setPending({ sourceIds: dragIds, targetId: target.id, before, groupId: target.groupId ?? '', x, y });
  };
  const dropOnSegment = (target: AxisSegmentState, before: boolean, x: number, y: number, middle: boolean) => {
    if (dragGroupId || !dragIds.length) return;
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
    if (dragGroupId || dragIds.length !== 1) return;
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
  const setGroupName = (id: string, name: string) => onGroups(groups.map(g => g.id === id ? { ...g, name } : g));
  const setGroupDescription = (id: string, description: string) => onGroups(groups.map(g => g.id === id ? { ...g, description } : g));
  const ungroup = (id: string) => {
    onChange(segments.map(s => s.groupId === id ? { ...s, groupId: null } : s));
    onGroups(groups.filter(g => g.id !== id));
  };

  const rows = segments.map((segment, index) => ({ segment, index }));
  const runs: { groupId: string | null; items: typeof rows }[] = [];
  for (const row of rows) {
    const last = runs[runs.length - 1];
    if (last && last.groupId === row.segment.groupId) last.items.push(row);
    else runs.push({ groupId: row.segment.groupId, items: [row] });
  }
  const groupById = (id: string) => groups.find(g => g.id === id);
  const duplicateGroup = (id: string) => {
    const group = groupById(id);
    if (!group) return;
    const copyId = newId();
    const result = duplicateGroupRun(segments, id, copyId, newId);
    if (!result) return;
    onChange(result.segments);
    onGroups([...groups, { ...group, id: copyId }]);
    setSelected(new Set());
  };
  const deleteGroup = (id: string) => {
    const group = groupById(id);
    if (!group) return;
    const ids = new Set(segments.filter(s => s.groupId === id).map(s => s.id));
    void confirmAction({
      title: `删除伤害组「${group.name}」？`,
      message: `组内 ${ids.size} 个伤害段会一起删除。`,
      confirmLabel: '删除',
      danger: true,
    }).then(ok => {
      if (!ok) return;
      onChange(segments.filter(s => !ids.has(s.id)));
      onGroups(groups.filter(g => g.id !== id));
      setSelected(new Set());
    });
  };
  const colorOf = (group: AxisGroup) => group.color || defaultColor(groups.indexOf(group));
  const pendingSource = pending?.sourceIds.map(id => segments.find(s => s.id === id)).filter(Boolean) as AxisSegmentState[] | undefined;
  const pendingTarget = pending ? segments.find(s => s.id === pending.targetId) : undefined;

  const segmentRow = ({ segment, index }: (typeof rows)[number]) => {
    const found = componentOf(segment.componentKey);
    if (!found) return null;
    const dropping = overTarget?.id === segment.id;
    return (
      <AxisSegmentRow
        key={segment.id}
        segment={segment}
        index={index}
        found={found}
        typeLabel={typeName(found.component.type)}
        selected={selected.has(segment.id)}
        dragging={dragIds.includes(segment.id)}
        merge={mergePair?.sourceId === segment.id || mergePair?.targetId === segment.id}
        drop={dropping && overTarget ? (overTarget.before ? 'before' : 'after') : null}
        handlers={{
          onClick: e => {
            if (suppressClick.current) { suppressClick.current = false; return; }
            if ((e.target as HTMLElement).closest('button,input,select,.cbx')) return;
            if (e.ctrlKey || e.metaKey) {
              setSelected(prev => {
                const next = new Set(prev);
                if (next.has(segment.id)) next.delete(segment.id); else next.add(segment.id);
                return next;
              });
            } else {
              setSelected(new Set([segment.id]));
            }
          },
          onDragStart: e => {
            const ids = selected.has(segment.id) && selected.size > 1 ? [...selected] : [segment.id];
            setDragGroupId(null);
            setDragIds(ids);
            if (!selected.has(segment.id)) setSelected(new Set([segment.id]));
            lastSwap.current = { x: e.clientX, y: e.clientY, at: 0 };
            listRef.current?.querySelectorAll<HTMLElement>('[data-seg-id]').forEach(el => {
              el.style.transition = '';
              el.style.transform = '';
            });
            captureRects();
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', ids.join(','));
          },
          onDragEnd: () => clearDragState(),
          onContextMenu: e => {
            if ((e.target as HTMLElement).closest('button,input,select,.cbx')) return;
            e.preventDefault();
            const ids = selected.has(segment.id) ? [...selected] : [segment.id];
            if (!selected.has(segment.id)) setSelected(new Set([segment.id]));
            setTabMenu({ ids, x: e.clientX, y: e.clientY });
          },
          onPointerDown: e => {
            if (e.pointerType !== 'touch' || (e.target as HTMLElement).closest('button,input,select,.cbx')) return;
            const ids = selected.has(segment.id) ? [...selected] : [segment.id];
            if (longPress.current !== null) window.clearTimeout(longPress.current);
            longPress.current = window.setTimeout(() => {
              suppressClick.current = true;
              if (!selected.has(segment.id)) setSelected(new Set([segment.id]));
              setTabMenu({ ids, x: e.clientX, y: e.clientY });
            }, 500);
          },
          onPointerUp: () => { if (longPress.current !== null) { window.clearTimeout(longPress.current); longPress.current = null; } },
          onPointerMove: () => { if (longPress.current !== null) { window.clearTimeout(longPress.current); longPress.current = null; } },
          onPointerCancel: () => { if (longPress.current !== null) { window.clearTimeout(longPress.current); longPress.current = null; } },
          onDragOver: e => {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = (e.clientY - rect.top) / Math.max(1, rect.height);
            const before = e.clientY < rect.top + rect.height / 2;
            if (dragGroupId) {
              setMergePair(null);
              if (segment.groupId) {
                if (segment.groupId !== dragGroupId) {
                  setOverGroup(segment.groupId);
                  setOverGroupPos({ id: segment.groupId, before });
                }
                setOverTarget(null);
              } else {
                setOverGroup(null); setOverGroupPos(null);
                setOverTarget({ id: segment.id, before });
              }
              return;
            }
            setOverTarget({ id: segment.id, before });
            const source = segments.find(s => s.id === dragIds[0]);
            const mergeable = dragIds.length > 0 && segment.id !== dragIds[0] && ratio > 0.25 && ratio < 0.75 &&
              !!source && (segment.groupId !== source.groupId || (!segment.groupId && !source.groupId));
            setMergePair(mergeable ? { sourceId: dragIds[0], targetId: segment.id } : null);
            liveSwap(segment, before, e.clientX, e.clientY);
          },
          onDragLeave: () => {
            setOverTarget(t => t?.id === segment.id ? null : t);
            setMergePair(p => p?.targetId === segment.id ? null : p);
          },
          onDrop: e => {
            e.preventDefault(); e.stopPropagation();
            const rect = e.currentTarget.getBoundingClientRect();
            const before = e.clientY < rect.top + rect.height / 2;
            if (dragGroupId) {
              if (segment.groupId) {
                if (segment.groupId !== dragGroupId) moveGroupTo(dragGroupId, segment.groupId, null, before);
              } else {
                moveGroupTo(dragGroupId, null, segment.id, before);
              }
              clearDragState();
              return;
            }
            const ratio = (e.clientY - rect.top) / Math.max(1, rect.height);
            dropOnSegment(segment, before, e.clientX, e.clientY, ratio > 0.25 && ratio < 0.75);
          },
          onClose: () => {
            remove(segment.id);
            setSelected(prev => { const next = new Set(prev); next.delete(segment.id); return next; });
          },
          onConsume: consume => update(segment.id, { consume }),
          onProduce: produce => update(segment.id, { produce }),
        }}
      />
    );
  };

  return <div className="axis-panel">
    <AxisToolbar
      selectedCount={selected.size}
      segmentCount={segments.length}
      onGroupSelected={() => {
        if (!createGroup([...selected])) return;
        setSelected(new Set());
      }}
      onClear={() => {
        if (!segments.length) return;
        void confirmAction({
          title: '清空整个输出轴？',
          message: '段和组的设置都会移除。',
          confirmLabel: '清空',
          danger: true,
        }).then((ok) => {
          if (!ok) return;
          onChange([]);
          onGroups([]);
          setSelected(new Set());
          setPending(null);
          setGroupMenu(null);
        });
      }}
      onExport={onExport}
      onImport={onImport}
    />
    {!segments.length && <p className="muted axis-empty">从下面的「添加伤害段」里选一段加入输出轴。拖动排序；拖到组标题上加入组；Ctrl/⌘ 点击可多选。</p>}
    <div className={`axis-dropzone ${dragIds.length ? 'is-active' : ''} ${overZone === 'top' ? 'is-over' : ''}`}
      onDragOver={e => { e.preventDefault(); setOverZone('top'); setMergePair(null); setOverTarget(null); }}
      onDragLeave={() => setOverZone(z => z === 'top' ? null : z)}
      onDrop={e => { e.preventDefault(); if (dragGroupId) moveGroupEdge('top'); else moveToEdge('top'); clearDragState(); }}>拖到最顶端</div>
    <div className={`axis-list ${dragIds.length ? 'is-dragging' : ''}`} ref={listRef}>
      {runs.map((run, runIndex) => {
        if (!run.groupId) return <div key={run.items[0].segment.id}>{run.items.map(segmentRow)}</div>;
        const group = groupById(run.groupId);
        if (!group) return <div key={`orphan-${runIndex}`}>{run.items.map(segmentRow)}</div>;
        const isCollapsed = collapsed.has(group.id);
        return <div key={`${group.id}-${runIndex}`}
          className={`axis-group-block ${dragGroupId === group.id ? 'is-dragging' : ''} ${overGroupPos?.id === group.id ? (overGroupPos.before ? 'is-drop-before' : 'is-drop-after') : ''}`}
          style={{ ['--axis-group-color' as string]: colorOf(group) }}
          onDragLeave={e => {
            if (e.currentTarget.contains(e.relatedTarget as Node)) return;
            setOverGroup(g => g === group.id ? null : g);
            setOverGroupPos(p => p?.id === group.id ? null : p);
          }}
        >
          <div className={`axis-group-head ${overGroup === group.id && !overGroupPos ? 'is-over' : ''}`}
            draggable
            title="右键编辑组；拖动整组调整顺序"
            onContextMenu={e => {
              e.preventDefault();
              e.stopPropagation();
              setGroupMenu({ id: group.id, x: e.clientX, y: e.clientY });
            }}
            onPointerDown={e => {
              if (e.pointerType !== 'touch') return;
              if ((e.target as HTMLElement).closest('.axis-help')) return;
              if (groupLongPress.current !== null) window.clearTimeout(groupLongPress.current);
              groupLongPress.current = window.setTimeout(() => {
                setGroupMenu({ id: group.id, x: e.clientX, y: e.clientY });
              }, 500);
            }}
            onPointerUp={() => { if (groupLongPress.current !== null) { window.clearTimeout(groupLongPress.current); groupLongPress.current = null; } }}
            onPointerMove={() => { if (groupLongPress.current !== null) { window.clearTimeout(groupLongPress.current); groupLongPress.current = null; } }}
            onPointerCancel={() => { if (groupLongPress.current !== null) { window.clearTimeout(groupLongPress.current); groupLongPress.current = null; } }}
            onDragStart={e => {
              if ((e.target as HTMLElement).closest('.axis-group-actions, .axis-help, input, select, .cbx, a')) {
                e.preventDefault();
                return;
              }
              const ids = segments.filter(s => s.groupId === group.id).map(s => s.id);
              setDragGroupId(group.id);
              setDragIds(ids);
              setSelected(new Set());
              setOverTarget(null); setMergePair(null); setOverGroup(null); setOverGroupPos(null); setOverZone(null);
              e.dataTransfer.effectAllowed = 'move';
              e.dataTransfer.setData('text/plain', `group:${group.id}`);
            }}
            onDragEnd={() => clearDragState()}
            onDragOver={e => {
              if (dragGroupId === group.id) return;
              if (!dragGroupId && !dragIds.length) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              if (dragGroupId) {
                const rect = e.currentTarget.getBoundingClientRect();
                const before = e.clientY < rect.top + rect.height / 2;
                setOverGroup(group.id);
                setOverGroupPos({ id: group.id, before });
                setOverTarget(null); setMergePair(null);
              } else {
                setOverGroup(group.id); setMergePair(null); setOverTarget(null);
              }
            }}
            onDragLeave={e => {
              if (e.currentTarget.contains(e.relatedTarget as Node)) return;
              setOverGroup(g => g === group.id ? null : g);
            }}
            onDrop={e => {
              e.preventDefault(); e.stopPropagation();
              if (dragGroupId) {
                if (dragGroupId !== group.id) {
                  const rect = e.currentTarget.getBoundingClientRect();
                  moveGroupTo(dragGroupId, group.id, null, e.clientY < rect.top + rect.height / 2);
                }
                clearDragState();
                return;
              }
              if (dragIds.length) { joinGroup(dragIds, group.id); setDragIds([]); setSelected(new Set()); setOverGroup(null); }
            }}
          >
            <button type="button" className="axis-group-pill" title="点击折叠或展开；按住拖动可整组换位"
              aria-expanded={!isCollapsed}
              onClick={() => setCollapsed(prev => { const next = new Set(prev); if (next.has(group.id)) next.delete(group.id); else next.add(group.id); return next; })}>
              <span className="axis-group-caret" aria-hidden="true">{isCollapsed ? '▶' : '▼'}</span>
              <span>{group.name}</span>
              <small>{run.items.length}</small>
            </button>
            <Term tip={group.description || '暂无说明'}><span className="axis-help" aria-label="伤害组说明">?</span></Term>
            <span className="axis-group-actions">
              <button type="button" className="axis-mini" aria-label="编辑伤害组"
                onClick={e => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  setGroupMenu({ id: group.id, x: Math.max(8, rect.right - 210), y: rect.bottom + 4 });
                }}><span className="axis-edit-icon">✎</span></button>
            </span>
          </div>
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
      onDrop={e => { e.preventDefault(); if (dragGroupId) moveGroupEdge('end'); else moveToEdge('end'); clearDragState(); }}>拖到这里移出组 / 放到末尾</div>
    <div className="axis-add-tab">
      <Combobox ariaLabel="添加伤害段" value="" options={options} onChange={key => add(key)} placeholder="＋ 添加伤害段" className="axis-add-combo" />
    </div>
    {segments.length > 0 && <p className="muted axis-empty">共 {segments.length} 段；拖动排序，拖到组标题上加入组，拖动组标题可整组换位，右键组标题可改名称、颜色、说明，也可以复制、删除或取消组；Ctrl/⌘ 点击多选，选中后可一起拖动或按 Delete 删除。</p>}
    {tabMenu && (
      <AxisTabMenu
        menu={tabMenu}
        menuRef={tabMenuRef}
        canUngroup={tabMenu.ids.some(id => segments.find(s => s.id === id)?.groupId)}
        onDuplicate={() => { duplicateMany(tabMenu.ids); setTabMenu(null); }}
        onCloseMany={() => { closeMany(tabMenu.ids); setTabMenu(null); }}
        onCreateGroup={() => { createGroup(tabMenu.ids); setTabMenu(null); setSelected(new Set()); }}
        onUngroupMany={() => { ungroupMany(tabMenu.ids); setTabMenu(null); }}
        onCancel={() => setTabMenu(null)}
      />
    )}
    {groupMenu && (() => {
      const group = groupById(groupMenu.id);
      if (!group) return null;
      return (
        <AxisGroupMenu
          menu={groupMenu}
          menuRef={groupMenuRef}
          group={group}
          color={colorOf(group)}
          onName={(name) => setGroupName(group.id, name)}
          onColor={(color) => setGroupColor(group.id, color)}
          onDescription={(description) => setGroupDescription(group.id, description)}
          onDuplicate={() => { duplicateGroup(group.id); setGroupMenu(null); }}
          onDelete={() => { setGroupMenu(null); deleteGroup(group.id); }}
          onUngroup={() => { ungroup(group.id); setGroupMenu(null); }}
          onCancel={() => setGroupMenu(null)}
        />
      );
    })()}
    {pending && pendingSource?.length && pendingTarget && (
      <AxisPendingMenu
        menu={pending}
        menuRef={menuRef}
        title={`把 ${pendingSource.length > 1 ? `${pendingSource.length} 个伤害段` : `「${componentOf(pendingSource[0].componentKey)?.component.name}」`} 放到「${componentOf(pendingTarget.componentKey)?.component.name}」旁`}
        groupName={pending.groupId ? groupById(pending.groupId)?.name : undefined}
        canMoveOnly={!pending.groupId}
        onJoin={() => { joinGroup(pending.sourceIds, pending.groupId); setPending(null); setDragIds([]); setSelected(new Set()); }}
        onCreateGroup={() => {
          const group = { id: newId(), name: '伤害组', description: '', color: defaultColor(groups.length) };
          onGroups([...groups, group]);
          mergeIntoNewGroup(pending.sourceIds, pending.targetId, pending.before, group.id);
          setPending(null); setDragIds([]); setSelected(new Set());
        }}
        onMoveOnly={() => { moveBlock(pending.sourceIds, pending.targetId, pending.before, null); setPending(null); setDragIds([]); setSelected(new Set()); }}
        onCancel={() => setPending(null)}
      />
    )}
  </div>;
}
