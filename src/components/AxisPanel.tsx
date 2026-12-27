import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { DragEvent as ReactDragEvent, ReactNode } from 'react';
import { useDismiss } from '../hooks/useDismiss';
import Combobox from './Combobox';
import Term from './Term';
import AxisSegmentRow from './AxisSegmentRow';
import AxisToolbar from './AxisToolbar';
import { deleteAxisPreset, findAxisPreset, saveAxisPreset, useAxisPresets, type AxisPresetScope } from '../stores/axisPresets';
import { AxisGroupMenu, AxisPendingMenu, AxisTabMenu } from './AxisMenus';
import { confirmAction } from '../ui/feedback';
import { pinLevelKeys, suggestedProduction } from '../combat/axisCompiler';
import { continuations, longPresses } from '../combat/rules/continuations';
import { IDLE_COMPONENT, IDLE_COMPONENT_KEY, IDLE_SKILL } from '../rotation/idle';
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

export function AxisIoPanel({ text, hint, onText, onCopy, onImport, onClose }: {
  text: string; hint: string; onText: (text: string) => void; onCopy: () => void; onImport: () => void; onClose: () => void;
}) {
  return <div className="io-panel axis-io">
    <div className="io-head">
      <span>输出轴数据（JSON）</span>
      <span className="io-actions">
        <button type="button" onClick={onCopy}>复制</button>
        <button type="button" className="primary" onClick={onImport}>确认导入</button>
        <button type="button" onClick={onClose}>关闭</button>
      </span>
    </div>
    <textarea value={text} onChange={event => onText(event.target.value)} spellCheck={false} placeholder="在这里粘贴导出的输出轴 JSON" />
    <div className="io-foot"><span>{hint}</span></div>
  </div>;
}

interface Props {
  segments: AxisSegmentState[];
  groups: AxisGroup[];
  parsed: ParsedSkill[];
  ledger?: import('../logic/axis').AxisLedgerRow[];
  heroSkills?: HeroSkillsMap[string];
  /** 当前主控角色：预设按角色存，换角色时只列本角色的。 */
  heroId?: string;
  /** 输出轴预设有独立存储；排轴模拟不读取毕业搭配预设。 */
  presetScope?: AxisPresetScope;
  /** 排轴模拟含三名角色与奇波：按技能编号解析全队图标，避免只看主控。 */
  iconOf?: (skillId: string) => string | null | undefined;
  petFacts?: import('../combat/rules/petFacts').PetFacts;
  onPetFacts?: (facts: Props['petFacts']) => void;
  supportFacts?: import('../combat/rules/supportFacts').SupportFacts;
  onSupportFacts?: (facts: Props['supportFacts']) => void;
  favorability?: import('../combat/rules/favorability').Favorability;
  onFavorability?: (levels: Props['favorability']) => void;
  onChange: (segments: AxisSegmentState[]) => void;
  onGroups: (groups: AxisGroup[]) => void;
  onExport?: () => void;
  onImport?: () => void;
  /** 紧贴工具栏下方：导入/导出 JSON 的文本框，避免按钮在上面、结果在最下面。 */
  ioPanel?: ReactNode;
  /** 浮动底栏里跟「添加伤害段」并排的操作，例如搜索最优解。 */
  actions?: ReactNode;
  /** 排轴模拟：显示行前间隔输入与角色归属。 */
  timed?: boolean;
  /** 排轴模拟：允许添加倍率 0 的空闲段来调整输出轴时间占用。 */
  allowIdle?: boolean;
  ownerOf?: (componentKey: string) => string | undefined;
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
  /** 触屏长按打开的菜单；一旦这次拖动真的换了顺序就收起来。 */
  touch?: boolean;
}

interface GroupMenuState {
  id: string;
  x: number;
  y: number;
  touch?: boolean;
}

export default function AxisPanel({ segments, groups, parsed, ledger, heroSkills, heroId, presetScope = 'builds', iconOf, petFacts, onPetFacts, supportFacts, onSupportFacts, favorability, onFavorability, onChange, onGroups, onExport, onImport, ioPanel, actions, timed = false, allowIdle = false, ownerOf }: Props) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [groupMenu, setGroupMenu] = useState<GroupMenuState | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [dragIds, setDragIds] = useState<string[]>([]);
  const dragIdsRef = useRef<string[]>([]);
  useEffect(() => { dragIdsRef.current = dragIds; }, [dragIds]);
  const [dragGroupId, setDragGroupId] = useState<string | null>(null);
  const [overTarget, setOverTarget] = useState<{ id: string; before: boolean } | null>(null);
  const [mergePair, setMergePair] = useState<{ sourceId: string; targetId: string } | null>(null);
  const [overGroup, setOverGroup] = useState<string | null>(null);
  const [overGroupPos, setOverGroupPos] = useState<{ id: string; before: boolean } | null>(null);
  /** 悬停在组的"组上/组下"落点：格式 `${groupId}:top|bottom`，用来把段落到组外。 */
  const [overGroupSlot, setOverGroupSlot] = useState<string | null>(null);
  const [overZone, setOverZone] = useState<'top' | 'end' | null>(null);
  /** 拖动时贴住视口顶/底部的滚动带：位置取自轴列表，顶部从落点条下面开始，底部止于浮动底栏上方。 */
  const [zoneRect, setZoneRect] = useState<{ left: number; width: number; top: number; bottom: number } | null>(null);
  /** 列表还能不能往某一边滚：已经到头的那一侧不显示滚动带，别挡住落点。 */
  const [canScroll, setCanScroll] = useState<{ up: boolean; down: boolean }>({ up: false, down: false });
  const [activeZone, setActiveZone] = useState<'up' | 'down' | null>(null);
  const scrollRaf = useRef<number | null>(null);
  const scrollSpeed = useRef(8);
  const scrollDirection = useRef<1 | -1>(1);
  const [pending, setPending] = useState<Pending | null>(null);
  const [tabMenu, setTabMenu] = useState<TabMenu | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const tabMenuRef = useRef<HTMLDivElement>(null);
  const groupMenuRef = useRef<HTMLDivElement>(null);
  const longPress = useRef<number | null>(null);
  const groupLongPress = useRef<number | null>(null);
  /** 触屏长按菜单弹出的位置：拖动一旦离开这里就说明用户是在拖，不是在点菜单。 */
  const touchMenuAt = useRef<{ x: number; y: number } | null>(null);
  /** 最近一次按下的指针类型：安卓长按是浏览器发 contextmenu，只能靠这个区分鼠标右键。 */
  const lastPointerType = useRef<string>("");
  /** 拖动开始时的顺序快照：拖动结束后顺序变了，就说明这次手势是排序而不是开菜单。 */
  const orderAtDragStart = useRef("");
  const wasDragging = useRef(false);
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
    const rememberPointer = (event: PointerEvent) => { lastPointerType.current = event.pointerType; };
    const captureIfMoved = (event: Event) => {
      // 旁边的结算列表滚动和选中不会移动编辑行，避免每一帧都测量全轴。
      if (event.target instanceof Element && event.target.closest('.build-settlement')) return;
      captureRects();
    };
    document.addEventListener('pointerdown', rememberPointer, true);
    document.addEventListener('pointerdown', captureIfMoved, true);
    window.addEventListener('scroll', captureIfMoved, true);
    window.addEventListener('resize', captureRects);
    const list = listRef.current;
    const observer = list ? new ResizeObserver(captureRects) : null;
    if (list) observer?.observe(list);
    return () => {
      document.removeEventListener('pointerdown', rememberPointer, true);
      document.removeEventListener('pointerdown', captureIfMoved, true);
      window.removeEventListener('scroll', captureIfMoved, true);
      window.removeEventListener('resize', captureRects);
      observer?.disconnect();
    };
  }, [captureRects]);

  // 触屏长按开出来的菜单会盖住拖动经过的行：拖动一离开长按点就收起来，
  // 这样「长按后立刻松开」才是菜单，长按后拖动就是纯拖动。
  useEffect(() => {
    const fromTouch = () => lastPointerType.current === 'touch';
    const onDragOver = (event: DragEvent) => {
      const origin = touchMenuAt.current;
      if (!origin) return;
      if (Math.hypot(event.clientX - origin.x, event.clientY - origin.y) < 12) return;
      touchMenuAt.current = null;
      if (!fromTouch()) return;
      setTabMenu(null);
      setGroupMenu(null);
    };
    window.addEventListener('dragover', onDragOver, true);
    return () => window.removeEventListener('dragover', onDragOver, true);
  }, []);

  // 兜底：拖动手势结束后顺序真的变了，就把这次手势期间弹出的菜单收掉。
  // 不依赖具体走了哪条换位分支（直接换位、落点菜单、整组移动都算）。
  useEffect(() => {
    const dragging = dragIds.length > 0 || !!dragGroupId;
    if (dragging) {
      wasDragging.current = true;
      return;
    }
    if (!wasDragging.current) return;
    wasDragging.current = false;
    if (lastPointerType.current !== 'touch') return;
    if (segments.map(s => s.id).join('|') === orderAtDragStart.current) return;
    closeLongPressMenus();
  }, [dragIds, dragGroupId, segments]);

  useDismiss(!!pending, () => [menuRef.current], () => setPending(null), { event: 'mousedown' });

  /* ---------- 拖动时贴住视口顶/底部的滚动带 ---------- */
  const stopAxisScroll = () => {
    if (scrollRaf.current !== null) cancelAnimationFrame(scrollRaf.current);
    scrollRaf.current = null;
  };

  /** 悬停时滚动的是输出轴自己的列表，不是整页。 */
  const startAxisScroll = (direction: 1 | -1) => {
    scrollDirection.current = direction;
    if (scrollRaf.current !== null) return;
    const step = () => {
      const list = listRef.current;
      if (!list) { scrollRaf.current = null; return; }
      const max = list.scrollHeight - list.clientHeight;
      const next = Math.max(0, Math.min(max, list.scrollTop + scrollDirection.current * scrollSpeed.current));
      if (Math.abs(next - list.scrollTop) < 1) {
        scrollRaf.current = null;
        // 已经滚到头，滚动带会隐藏；顺手清掉高亮。
        setActiveZone(null);
        return;
      }
      list.scrollTop = next;
      scrollRaf.current = requestAnimationFrame(step);
    };
    scrollRaf.current = requestAnimationFrame(step);
  };

  /** 列表滚到顶/底时对应的滚动带不再有用，直接藏起来给落点腾位置。 */
  const updateScrollEdges = () => {
    const list = listRef.current;
    if (!list) {
      setCanScroll({ up: false, down: false });
      return;
    }
    setCanScroll({
      up: list.scrollTop > 1,
      down: list.scrollTop + list.clientHeight < list.scrollHeight - 1,
    });
  };

  /** 顶部从落点条下面开始（不挡「拖到最顶端」），底部止于浮动底栏上方。 */
  const measureScrollZones = () => {
    const rect = listRef.current?.getBoundingClientRect();
    const dock = document.querySelector<HTMLElement>('.axis-dock')?.getBoundingClientRect();
    const bottom = dock && dock.top < window.innerHeight
      ? Math.max(8, Math.round(window.innerHeight - dock.top) + 4)
      : 8;
    setZoneRect(rect ? { left: rect.left, width: rect.width, top: Math.max(0, rect.top), bottom } : null);
  };

  const scrollFromZone = (zone: 'up' | 'down') => (event: ReactDragEvent<HTMLDivElement>) => {
    event.preventDefault();
    const rect = event.currentTarget.getBoundingClientRect();
    const depth = zone === 'up'
      ? (rect.bottom - event.clientY) / Math.max(1, rect.height)
      : (event.clientY - rect.top) / Math.max(1, rect.height);
    scrollSpeed.current = 4 + Math.min(1, Math.max(0, depth)) * 22;
    setActiveZone(zone);
    setOverTarget(null);
    setMergePair(null);
    setOverGroup(null);
    setOverGroupPos(null);
    startAxisScroll(zone === 'up' ? -1 : 1);
  };

  const leaveScrollZone = (event: ReactDragEvent<HTMLDivElement>) => {
    if (event.currentTarget.contains(event.relatedTarget as Node)) return;
    stopAxisScroll();
    setActiveZone(null);
  };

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
      setActiveZone(null);
      setZoneRect(null);
      setCanScroll({ up: false, down: false });
      setOverGroupSlot(null);
      stopAxisScroll();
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

  useEffect(() => () => stopAxisScroll(), []);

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
    if (key === IDLE_COMPONENT_KEY) return { skill: IDLE_SKILL, component: IDLE_COMPONENT };
    for (const skill of parsed) {
      const component = skill.damage.find(d => d.key === key || d.legacyKey === key)
        ?? skill.legacyDamage?.find(d => d.key === key || d.legacyKey === key);
      if (component) return { skill, component };
    }
    return null;
  };
  const options = useMemo(() => {
    const list = parsed.flatMap(skill => skill.damage
      .filter(component => !component.reference && !(allowIdle && component.key === IDLE_COMPONENT_KEY))
      .map(component => ({
        value: component.key,
        label: component.castOnly ? `${skill.title} · ${component.name}` : `${skill.title} · ${component.name} ${component.ratio}%${component.hits > 1 ? ` ×${component.hits}` : ""}`,
        icon: iconOf ? iconOf(skill.id) : heroSkills?.skills.find(s => s.id === skill.id)?.icon ?? null,
        hint: `${typeName(component.type)} · ${component.element}`,
        keywords: `${skill.title} ${component.name} ${component.category} ${component.element}`,
      })));
    if (!allowIdle) return list;
    return [{
      value: IDLE_COMPONENT_KEY,
      label: "空闲 · 调整时间占用（倍率 0）",
      icon: null,
      hint: "倍率 0 · 仅占用时间",
      keywords: "空闲 等待 时间 倍率 0",
    }, ...list];
  }, [parsed, heroSkills, iconOf, allowIdle]);

  const follows = useMemo(() => continuations(parsed, ledger ?? []), [parsed, ledger]);
  const holds = useMemo(() => longPresses(parsed, ledger ?? []), [parsed, ledger]);
  const groupEnds = useMemo(() => {
    const ends = new Map<string, number>();
    segments.forEach((s, i) => { if (s.groupId) ends.set(s.groupId, i); });
    return ends;
  }, [segments]);
  const endOf = (id: string | null) => id ? groupEnds.get(id) ?? segments.length - 1 : segments.length - 1;
  const choices = (groupId: string | null) => {
    const at = endOf(groupId), extra = [];
    for (const [value, choice] of [['@continue', follows.get(at)], ['@hold', holds.get(at)]] as const) {
      if (choice) extra.push({ value, label: choice.label, keywords: '连段 派生 续接 长按',
        icon: options.find(o => o.value === choice.parts[0].key)?.icon, hint: `添加${choice.parts.length}组` });
    }
    return extra.length ? [...extra, ...options] : options;
  };
  const add = (key: string, groupId: string | null = null) => {
    const at = endOf(groupId);
    const shortcut = key === '@continue' ? follows : key === '@hold' ? holds : undefined;
    const keys = shortcut ? shortcut.get(at)?.parts.map(d => d.key) : [key];
    if (!keys?.length) return;
    const previous = segments.slice(0, at + 1).flatMap(s => componentOf(s.componentKey)?.component ?? []);
    const added: AxisSegmentState[] = [];
    for (const componentKey of keys) {
      const found = componentOf(componentKey);
      if (!found) return;
      added.push({
        id: newId(), componentKey, hits: 1, consume: { ...found.component.requiredMarks },
        produce: componentKey === IDLE_COMPONENT_KEY ? {} : suggestedProduction(found.skill, found.component, previous),
        ...(componentKey === IDLE_COMPONENT_KEY ? { delayMs: 1000 } : {}),
        groupId,
      });
      previous.push(found.component);
    }
    const next = [...segments];
    next.splice(at + 1, 0, ...added);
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

  /** 触屏长按会同时开菜单和开始拖动。只要这次拖动真的改了顺序，用户要的就是排序，
   * 长按弹出的菜单要跟着收起；长按后没移动（立刻松开）才算想要菜单。
   * 鼠标右键开的菜单不走这里，保持原样。
   */
  const closeLongPressMenus = () => {
    touchMenuAt.current = null;
    if (lastPointerType.current !== 'touch') {
      setTabMenu(menu => (menu?.touch ? null : menu));
      setGroupMenu(menu => (menu?.touch ? null : menu));
      return;
    }
    setTabMenu(null);
    setGroupMenu(null);
  };

  const moveBlock = (ids: string[], targetId: string, before: boolean, groupId: string | null) => {
    const next = moveSegments(segments, ids, targetId, before, groupId);
    if (!next) return;
    onChange(next);
    onGroups(groups.filter(g => next.some(s => s.groupId === g.id)));
    closeLongPressMenus();
  };
  const moveToEdge = (where: 'top' | 'end', ids = dragIds) => {
    const next = moveSegmentsToEdge(segments, ids, where, null);
    if (!next) return;
    onChange(next);
    onGroups(groups.filter(g => next.some(s => s.groupId === g.id)));
    closeLongPressMenus();
  };
  const joinGroup = (ids: string[], groupId: string) => {
    const next = joinSegmentsToGroup(segments, ids, groupId);
    if (next) {
      onChange(next);
      closeLongPressMenus();
    }
  };
  // 输出轴预设：按角色存，保存后出现在工具栏的下拉里。
  const presets = useAxisPresets(heroId, presetScope);

  const savePreset = (name: string) => {
    if (!heroId) return;
    saveAxisPreset({ name, heroId, segments: pinLevelKeys(segments, parsed), groups, petFacts, supportFacts, favorability }, presetScope);
  };

  const deletePreset = async (id: string) => {
    const preset = presets.find(p => p.id === id);
    if (!preset || !await confirmAction({
      title: '删除轴预设？',
      message: `将删除预设「${preset.name}」，当前编辑的输出轴不会改变。`,
      confirmLabel: '删除',
      danger: true,
    })) return;
    deleteAxisPreset(preset.heroId, id, presetScope);
  };

  const loadPreset = async (id: string) => {
    const preset = findAxisPreset(id, presetScope);
    if (!preset || preset.heroId !== heroId) return;
    const carry = parsed.find(s => s.id === '10101422');
    if (carry && preset.segments.some(s => /^10101422:seg:[123]$/.test(s.componentKey)) && !await confirmAction({
      title: '旧预设的反击段需要核对等级',
      message: `此预设未保存兰香子的星携等级。Lv2–5 与其他等级的反击序号不同，直接读取可能把极限反击换成精准防御。当前为 Lv${carry.level}，若不一致，请取消并先切换到保存时的等级。`,
      confirmLabel: '按当前等级读取',
    })) return;
    onPetFacts?.(preset.petFacts);
    onSupportFacts?.(preset.supportFacts);
    onFavorability?.(preset.favorability);
    onChange(preset.segments.map((segment) => ({ ...segment })));
    onGroups(preset.groups.map((group) => ({ ...group })));
    setSelected(new Set());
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
    if (next) {
      onChange(next);
      closeLongPressMenus();
    }
  };
  const moveGroupEdge = (where: 'top' | 'end') => {
    if (!dragGroupId) return;
    const next = moveGroupRunToEdge(segments, dragGroupId, where);
    if (next) {
      onChange(next);
      closeLongPressMenus();
    }
  };
  const clearDragState = () => {
    setDragIds([]); setDragGroupId(null); setSelected(new Set());
    setOverTarget(null); setMergePair(null); setOverGroup(null); setOverGroupPos(null); setOverZone(null);
    setOverGroupSlot(null);
    stopAxisScroll(); setActiveZone(null); setZoneRect(null); setCanScroll({ up: false, down: false });
  };

  /**
   * 两个伤害组挨着时，组的上下边界原本没有任何可落点，段只能先塞进组再移出组。
   * 这两个窄条把「放到这个组之前 / 之后（且不入组）」变成可以拖上去的位置。
   */
  const dropGroupSlot = (group: AxisGroup, where: 'top' | 'bottom') => (event: ReactDragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const own = segments.filter(s => s.groupId === group.id);
    if (!own.length) return;
    const anchor = where === 'top' ? own[0].id : own[own.length - 1].id;
    const before = where === 'top';
    if (dragGroupId) {
      if (dragGroupId !== group.id) moveGroupTo(dragGroupId, null, anchor, before);
    } else if (dragIds.length) {
      moveBlock(dragIds, anchor, before, null);
    }
    clearDragState();
  };

  const mergeIntoNewGroup = (ids: string[], targetId: string, before: boolean, groupId: string) => {
    const next = mergeSegmentsIntoNewGroup(segments, ids, targetId, before, groupId);
    if (next) {
      onChange(next);
      closeLongPressMenus();
    }
  };
  const openPending = (target: AxisSegmentState, before: boolean, x: number, y: number) => {
    if (!dragIds.length) return;
    // 拖出来的落点菜单会取代长按菜单，别让两个菜单叠在一起。
    closeLongPressMenus();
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
  // 拖动从哪儿开始的：从输入框里起拖（框选数字）不该拖动整段。
  const downTarget = useRef<EventTarget | null>(null);
  const pendingSource = pending?.sourceIds.map(id => segments.find(s => s.id === id)).filter(Boolean) as AxisSegmentState[] | undefined;
  const pendingTarget = pending ? segments.find(s => s.id === pending.targetId) : undefined;

  const segmentRow = ({ segment, index }: (typeof rows)[number]) => {
    const found = componentOf(segment.componentKey);
    if (!found) return (
      <div key={segment.id} className="axis-seg">
        <span className="t-gap">{index + 1}. 未匹配到伤害段，请检查技能等级或重新添加</span>
        <span className="axis-seg-actions">
          <button type="button" aria-label={`移除未匹配的第${index + 1}段`} onClick={() => remove(segment.id)}>×</button>
        </span>
      </div>
    );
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
        timed={timed}
        ownerLabel={ownerOf?.(segment.componentKey)}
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
            // 从输入框里起拖（框选数字）不该拖动整段：dragstart 的 target 是整行，
            // 所以看按下时的真实目标，另外兜一层「当前焦点在输入框里」。
            const start = downTarget.current as HTMLElement | null;
            const active = document.activeElement as HTMLElement | null;
            if (start?.closest?.("input,textarea,select")
              || (active && active.closest("input,textarea,select") && e.currentTarget.contains(active))) {
              e.preventDefault();
              return;
            }
            const ids = selected.has(segment.id) && selected.size > 1 ? [...selected] : [segment.id];
            // 进入了拖动，就不该再按“长按”补开菜单（安卓会在长按时同时发 contextmenu 和 dragstart）。
            if (longPress.current !== null) { window.clearTimeout(longPress.current); longPress.current = null; }
            measureScrollZones();
            updateScrollEdges();
            orderAtDragStart.current = segments.map(s => s.id).join('|');
            if (lastPointerType.current === 'touch' && !touchMenuAt.current) {
              touchMenuAt.current = { x: e.clientX, y: e.clientY };
            }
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
            // 安卓的长按会由浏览器补发 contextmenu：算作触屏菜单，拖动真的换了顺序时会一起收起。
            const touch = lastPointerType.current === 'touch';
            const ids = selected.has(segment.id) ? [...selected] : [segment.id];
            if (!selected.has(segment.id)) setSelected(new Set([segment.id]));
            if (touch) touchMenuAt.current = { x: e.clientX, y: e.clientY };
            setTabMenu({ ids, x: e.clientX, y: e.clientY, touch });
          },
          onPointerDown: e => {
            downTarget.current = e.target;
            if (e.pointerType !== 'touch' || (e.target as HTMLElement).closest('button,input,select,.cbx')) return;
            const ids = selected.has(segment.id) ? [...selected] : [segment.id];
            if (longPress.current !== null) window.clearTimeout(longPress.current);
            longPress.current = window.setTimeout(() => {
              // 已经开拖（安卓长按会直接开始拖动）就不再补开菜单。
              if (dragIdsRef.current.length) return;
              suppressClick.current = true;
              if (!selected.has(segment.id)) setSelected(new Set([segment.id]));
              touchMenuAt.current = { x: e.clientX, y: e.clientY };
              setTabMenu({ ids, x: e.clientX, y: e.clientY, touch: true });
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
          onHits: hits => update(segment.id, { hits: Math.min(20, Math.max(1, Math.round(hits))) }),
          onConsume: consume => {
            const cost = found.component.petSpend;
            if (!cost) return update(segment.id, { consume });
            const pay = !!consume[cost.element];
            if(cost.kind==='bind'||cost.kind==='shock')return update(segment.id,{consume,keepPetMarks:!pay});
            update(segment.id, { consume: pay ? { [cost.element]: cost.count } : {}, keepPetMarks: !pay });
          },
          onProduce: produce => update(segment.id, { produce }),
          onDelayMs: delayMs => update(segment.id, { delayMs }),
        }}
      />
    );
  };

  return <div className="axis-panel">
    <AxisToolbar
      segmentCount={segments.length}
      presets={presets}
      onSavePreset={savePreset}
      onLoadPreset={loadPreset}
      onDeletePreset={deletePreset}
      onClear={() => {
        if (!segments.length) return;
        void confirmAction({
          title: '清空整个输出轴？',
          message: supportFacts || petFacts || favorability ? '段、组和随轴导入的角色及奇波条件都会移除。' : '段和组的设置都会移除。',
          confirmLabel: '清空',
          danger: true,
        }).then((ok) => {
          if (!ok) return;
          onChange([]);
          onGroups([]);
          onPetFacts?.(undefined);
          onSupportFacts?.(undefined);
          onFavorability?.(undefined);
          setSelected(new Set());
          setPending(null);
          setGroupMenu(null);
        });
      }}
      onExport={onExport}
      onImport={onImport}
    />
    {ioPanel}
    {!segments.length && <p className="muted axis-empty">从下面的「添加伤害段」里选一段加入输出轴。拖动排序；拖到组标题上加入组；Ctrl / ⌘ 点击可多选。</p>}
    <div className={`axis-dropzone ${dragIds.length ? 'is-active' : ''} ${overZone === 'top' ? 'is-over' : ''}`}
      onDragOver={e => { e.preventDefault(); setOverZone('top'); setMergePair(null); setOverTarget(null); }}
      onDragLeave={() => setOverZone(z => z === 'top' ? null : z)}
      onDrop={e => { e.preventDefault(); if (dragGroupId) moveGroupEdge('top'); else moveToEdge('top'); clearDragState(); }}>拖到最顶端</div>
    {(dragIds.length > 0 || dragGroupId) && zoneRect && (
      <>
        {canScroll.up && (
          <div
            className={`drag-scroll-zone up ${activeZone === 'up' ? 'is-active' : ''}`}
            style={{ left: zoneRect.left, width: zoneRect.width, top: zoneRect.top }}
            onDragEnter={scrollFromZone('up')}
            onDragOver={scrollFromZone('up')}
            onDragLeave={leaveScrollZone}
            onDrop={e => { e.preventDefault(); stopAxisScroll(); setActiveZone(null); setZoneRect(null); }}
          >
            <span>↑ 悬停向上滚动</span>
          </div>
        )}
        {canScroll.down && (
          <div
            className={`drag-scroll-zone down ${activeZone === 'down' ? 'is-active' : ''}`}
            style={{ left: zoneRect.left, width: zoneRect.width, bottom: zoneRect.bottom }}
            onDragEnter={scrollFromZone('down')}
            onDragOver={scrollFromZone('down')}
            onDragLeave={leaveScrollZone}
            onDrop={e => { e.preventDefault(); stopAxisScroll(); setActiveZone(null); setZoneRect(null); }}
          >
            <span>↓ 悬停向下滚动</span>
          </div>
        )}
      </>
    )}
    <div className={`axis-list ${dragIds.length ? 'is-dragging' : ''}`} ref={listRef} onScroll={updateScrollEdges}>
      {runs.map((run, runIndex) => {
        if (!run.groupId) return <div key={run.items[0].segment.id}>{run.items.map(segmentRow)}</div>;
        const group = groupById(run.groupId);
        if (!group) return <div key={`orphan-${runIndex}`}>{run.items.map(segmentRow)}</div>;
        const isCollapsed = collapsed.has(group.id);
        // 只有紧挨着的另一边也是组时，这条边界才是"组间"（显示「放到组间」）；否则只留细线。
        const betweenTop = !!runs[runIndex - 1]?.groupId;
        const betweenBottom = !!runs[runIndex + 1]?.groupId;
        return <div key={`${group.id}-${runIndex}`}
          className={`axis-group-block ${dragGroupId === group.id ? 'is-dragging' : ''} ${overGroupPos?.id === group.id ? (overGroupPos.before ? 'is-drop-before' : 'is-drop-after') : ''}`}
          style={{ ['--axis-group-color' as string]: colorOf(group) }}
          onDragLeave={e => {
            if (e.currentTarget.contains(e.relatedTarget as Node)) return;
            setOverGroup(g => g === group.id ? null : g);
            setOverGroupPos(p => p?.id === group.id ? null : p);
            setOverGroupSlot(s => (s?.startsWith(`${group.id}:`) ? null : s));
          }}
          onDragOver={e => {
            if (!dragIds.length && !dragGroupId) return;
            // 组上/组下的落点由指针位置判定，不用 dragenter/leave 存状态，避免在边界上反复闪烁。
            const rect = e.currentTarget.getBoundingClientRect();
            const band = 8;
            const where = e.clientY <= rect.top + band ? 'top' : e.clientY >= rect.bottom - band ? 'bottom' : null;
            setOverGroupSlot(where ? `${group.id}:${where}` : null);
            if (where) {
              setOverGroup(null);
              setOverGroupPos(null);
              setOverTarget(null);
              setMergePair(null);
            }
          }}
        >
          {(dragIds.length > 0 || dragGroupId) && (
            <div
              className={`axis-group-gap top ${overGroupSlot === `${group.id}:top` ? (betweenTop ? 'is-over' : 'is-hover') : ''}`}
              role="presentation"
              onDragOver={e => e.preventDefault()}
              onDrop={dropGroupSlot(group, 'top')}
            >
              {betweenTop && <span>放到组间</span>}
            </div>
          )}
          <div className={`axis-group-head ${overGroup === group.id && !overGroupPos ? 'is-over' : ''}`}
            draggable
            onContextMenu={e => {
              e.preventDefault();
              e.stopPropagation();
              // 安卓长按同样会补发 contextmenu：算作触屏菜单。
              const touch = lastPointerType.current === 'touch';
              if (touch) touchMenuAt.current = { x: e.clientX, y: e.clientY };
              setGroupMenu({ id: group.id, x: e.clientX, y: e.clientY, touch });
            }}
            onPointerDown={e => {
              if (e.pointerType !== 'touch') return;
              if ((e.target as HTMLElement).closest('.axis-help')) return;
              if (groupLongPress.current !== null) window.clearTimeout(groupLongPress.current);
              groupLongPress.current = window.setTimeout(() => {
                if (dragIdsRef.current.length) return;
                touchMenuAt.current = { x: e.clientX, y: e.clientY };
                setGroupMenu({ id: group.id, x: e.clientX, y: e.clientY, touch: true });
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
              // 整组已经开拖，长按定时器不该再补开菜单。
              if (groupLongPress.current !== null) { window.clearTimeout(groupLongPress.current); groupLongPress.current = null; }
              measureScrollZones();
              updateScrollEdges();
              orderAtDragStart.current = segments.map(s => s.id).join('|');
              if (lastPointerType.current === 'touch' && !touchMenuAt.current) {
                touchMenuAt.current = { x: e.clientX, y: e.clientY };
              }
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
            <button type="button" className="axis-group-pill"
              aria-label="点击折叠或展开；按住拖动可整组换位"
              aria-expanded={!isCollapsed}
              onClick={() => setCollapsed(prev => { const next = new Set(prev); if (next.has(group.id)) next.delete(group.id); else next.add(group.id); return next; })}>
              <span className="axis-group-caret" aria-hidden="true">{isCollapsed ? '▶' : '▼'}</span>
              <span>{group.name}</span>
              <small>{run.items.length}</small>
            </button>
            <Term tip={`${group.description || '暂无说明'}；右键编辑组、拖动整组调整顺序`}><span className="axis-help" aria-label="伤害组说明">?</span></Term>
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
              <Combobox ariaLabel="在组中添加伤害段" value="" options={choices(group.id)} onChange={key => add(key, group.id)} placeholder="＋ 添加伤害段" className="axis-add-combo" />
            </div>
          </div>}
          {(dragIds.length > 0 || dragGroupId) && (
            <div
              className={`axis-group-gap bottom ${overGroupSlot === `${group.id}:bottom` ? (betweenBottom ? 'is-over' : 'is-hover') : ''}`}
              role="presentation"
              onDragOver={e => e.preventDefault()}
              onDrop={dropGroupSlot(group, 'bottom')}
            >
              {betweenBottom && <span>放到组间</span>}
            </div>
          )}
        </div>;
      })}
    </div>
    <div className={`axis-dropzone ${dragIds.length ? 'is-active' : ''} ${overZone === 'end' ? 'is-over' : ''}`}
      onDragOver={e => { e.preventDefault(); setOverZone('end'); setMergePair(null); setOverTarget(null); }}
      onDragLeave={() => setOverZone(z => z === 'end' ? null : z)}
      onDrop={e => { e.preventDefault(); if (dragGroupId) moveGroupEdge('end'); else moveToEdge('end'); clearDragState(); }}>拖到这里移出组 / 放到末尾</div>
    {segments.length > 0 && <p className="muted axis-empty">共 {segments.length} 段；拖动排序，拖到组标题上加入组、拖到组的上下边缘放到组外（两个组挨着时就是中间），拖动组标题可整组换位，右键组标题可改名称、颜色、说明，也可以复制、删除或取消组；Ctrl / ⌘ 点击多选，选中后可一起拖动或按 Delete 删除。</p>}
    {/* 添加伤害段与搜索最优解一起贴在视口底部：轴再长也不用滚到最下面才点得到。 */}
    <div className="axis-dock">
      <div className="axis-add-tab">
        <Combobox ariaLabel="添加伤害段" value="" options={choices(null)} onChange={key => add(key)} placeholder="＋ 添加伤害段" className="axis-add-combo" />
      </div>
      {actions}
    </div>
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
