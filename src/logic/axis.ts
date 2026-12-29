import { computeDamage, type DamageResult, type TeamMods } from './damage';
import { settleHits } from '../combat/engine/critical';
import type { DamageComponent } from './skills';
import { explicitExtras, markExtras } from '../combat/rules/markExtras';
import type { TargetProfile } from './damage';
import { transact, type ResourceChange } from '../combat/engine/resources';
import { targetAtHit, timelineCache, type Snapshot, type TimelineOptions } from '../combat/engine/timeline';
import { validRowFacts, type RowFacts } from '../combat/engine/rowFacts';
import { axisClock } from '../combat/engine/clock';
import { impactText, supportImpacts, type CoffinSource, type SupportImpact } from '../combat/rules/supportCoffin';
import { validPetFacts, type PetFacts } from '../combat/rules/petFacts';
import { validSupportFacts, type SupportFacts } from '../combat/rules/supportFacts';
import { validFavorability, type Favorability } from '../combat/rules/favorability';
import type { StatsResult } from './stats';
import { extraWood } from '../combat/rules/symphoria';
import { lumiHit } from '../combat/formulas/segmentGroups';
import { shieldAmount, type ShieldKind } from '../combat/rules/katalu';
import { paymentWindow } from '../combat/rules/paymentWindow';
import { willTriggers, type WillSource } from '../combat/rules/will';
import { expandHeroActions, type ActionSignal } from '../combat/engine/heroActions';
import { MARK_CAP, MARK_ELEMENTS, markAttack, markCost } from '../combat/rules/marks';
export { MARK_CAP, MARK_ELEMENTS };

/** 单段最多按命中几名敌人算（范围伤害模拟）。 */
export const AXIS_HITS_MAX = 20;

/** 行前恢复、命中后破坏。未填写时只读目标的初始状态，不能反推是谁破坏。 */
export interface AxisEventInput {
  beforeAction?: RowFacts;
  restoreBefore?: boolean;
  breakAfterHit?: number;
}
export interface AxisSegmentState extends AxisEventInput {
  /** 旧轴未指定时，计分特技在库存足够时自动付款。 */
  keepPetMarks?: boolean;
  /** 可选行前间隔（毫秒），移动、复制时跟随原行。没有间隔字段的旧轴不猜时间。 */
  delayMs?: number;
  id: string;
  componentKey: string;
  /** 这一段同时命中几名敌人（范围伤害用），1–20，默认 1。 */
  hits: number;
  /** 每段自己的印记收支；元素 → 枚数。 */
  consume: Record<string, number>;
  produce: Record<string, number>;
  groupId: string | null;
}
export interface AxisGroup {
  id: string;
  name: string;
  description: string;
  /** 标签组颜色，取 Edge 标签组的色板。 */
  color: string;
}
export const AXIS_GROUP_COLORS = ['#d94f8a', '#c96b9f', '#a06bd9', '#7b7be0', '#4f8fd9', '#4fb8c9', '#4fc9a6', '#e0a34f', '#9a9a9a'];
export interface AxisShare {
  petFacts?: PetFacts;
  supportFacts?: SupportFacts;
  favorability?: Favorability;
  version: 1;
  heroId: string;
  heroName?: string;
  skillLevels?: Record<string, number>;
  segments: AxisSegmentState[];
  groups: AxisGroup[];
}

const isRecordOfNumbers = (value: unknown): value is Record<string, number> =>
  !!value && typeof value === 'object' && !Array.isArray(value) &&
  Object.entries(value).every(([key, n]) => key.length > 0 && Number.isFinite(n) && Number(n) >= 0);

export function parseAxisShare(value: unknown): AxisShare | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const data = value as Record<string, unknown>;
  if (data.version !== 1 || typeof data.heroId !== 'string' || !data.heroId || !Array.isArray(data.segments)) return null;
  if (data.petFacts !== undefined && !validPetFacts(data.petFacts)) return null;
  if (data.supportFacts !== undefined && !validSupportFacts(data.supportFacts)) return null;
  if (data.favorability !== undefined && !validFavorability(data.favorability)) return null;
  const segments: AxisSegmentState[] = [];
  const ids = new Set<string>();
  const validMarks = (marks: Record<string, number>) => Object.entries(marks).every(([key, n]) =>
    MARK_ELEMENTS.some(el => el === key) && Number.isInteger(n) && n <= MARK_CAP);
  for (const raw of data.segments) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const s = raw as Record<string, unknown>;
    if (typeof s.id !== 'string' || typeof s.componentKey !== 'string' || !isRecordOfNumbers(s.consume) || !isRecordOfNumbers(s.produce)) return null;
    if (!s.id || ids.has(s.id) || !validMarks(s.consume) || !validMarks(s.produce)) return null;
    if (s.delayMs !== undefined && (typeof s.delayMs !== 'number' || !Number.isSafeInteger(s.delayMs) || s.delayMs < 0 || s.delayMs > 86_400_000)) return null;
    if (s.beforeAction !== undefined && !validRowFacts(s.beforeAction)) return null;
    if (s.restoreBefore !== undefined && typeof s.restoreBefore !== 'boolean') return null;
    if (s.keepPetMarks !== undefined && typeof s.keepPetMarks !== 'boolean') return null;
    if (s.breakAfterHit !== undefined && (typeof s.breakAfterHit !== 'number' || !Number.isSafeInteger(s.breakAfterHit) || s.breakAfterHit < 1)) return null;
    ids.add(s.id);
    const hits = typeof s.hits === 'number' && Number.isFinite(s.hits)
      ? Math.min(AXIS_HITS_MAX, Math.max(1, Math.round(s.hits)))
      : 1;
    segments.push({
      id: s.id,
      componentKey: s.componentKey,
      ...(s.keepPetMarks === true ? { keepPetMarks: true } : {}),
      ...(s.beforeAction ? { beforeAction: s.beforeAction } : {}),
      ...(s.restoreBefore === true ? { restoreBefore: true } : {}),
      ...(typeof s.breakAfterHit === 'number' ? { breakAfterHit: s.breakAfterHit } : {}),
      ...(typeof s.delayMs === 'number' ? { delayMs: s.delayMs } : {}),
      hits,
      consume: s.consume,
      produce: s.produce,
      groupId: typeof s.groupId === 'string' || s.groupId === null ? s.groupId : null,
    });
  }
  const groups: AxisGroup[] = [];
  for (const raw of Array.isArray(data.groups) ? data.groups : []) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const g = raw as Record<string, unknown>;
    if (typeof g.id !== 'string' || typeof g.name !== 'string') continue;
    groups.push({
      id: g.id,
      name: g.name.trim() || '伤害组',
      description: typeof g.description === 'string' ? g.description : '',
      color: typeof g.color === 'string' && g.color ? g.color : AXIS_GROUP_COLORS[groups.length % AXIS_GROUP_COLORS.length],
    });
  }
  const skillLevels = isRecordOfNumbers(data.skillLevels)
    ? Object.fromEntries(Object.entries(data.skillLevels).map(([id, level]) => [id, Math.max(1, Math.round(level))]))
    : undefined;
  return { version: 1, heroId: data.heroId, heroName: typeof data.heroName === 'string' ? data.heroName : undefined, skillLevels, segments, groups,
    ...(data.favorability ? { favorability: data.favorability } : {}),
    ...(data.petFacts ? { petFacts: data.petFacts } : {}), ...(data.supportFacts ? { supportFacts: data.supportFacts } : {}) };
}

/** 把选中的段收进组；组落在最早被选中的那一段原来的位置。 */
export function groupSegmentsAtEarliest(
  segments: AxisSegmentState[],
  ids: Iterable<string>,
  groupId: string
): AxisSegmentState[] | null {
  const set = new Set(ids);
  const first = segments.findIndex(s => set.has(s.id));
  if (first < 0) return null;
  const before = segments.slice(0, first).filter(s => !set.has(s.id)).length;
  const block = segments.filter(s => set.has(s.id)).map(s => ({ ...s, groupId }));
  const next = segments.filter(s => !set.has(s.id));
  next.splice(before, 0, ...block);
  return next;
}

/** 整组换位；目标是另一个组或某个未分组段。目标是组内段时按整组边界落位，不劈开目标组。 */
export function moveGroupRun(
  segments: AxisSegmentState[],
  groupId: string,
  targetGroupId: string | null,
  targetSegmentId: string | null,
  before: boolean
): AxisSegmentState[] | null {
  const ids = new Set(segments.filter(s => s.groupId === groupId).map(s => s.id));
  if (!ids.size) return null;
  const block = segments.filter(s => ids.has(s.id));
  const rest = segments.filter(s => !ids.has(s.id));
  const anchor = targetGroupId
    ? new Set(segments.filter(s => s.groupId === targetGroupId).map(s => s.id))
    : new Set(targetSegmentId ? [targetSegmentId] : []);
  if (!anchor.size) return null;
  const hits = rest.map((s, i) => anchor.has(s.id) ? i : -1).filter(i => i >= 0);
  if (!hits.length) return null;
  const insert = before ? hits[0] : hits[hits.length - 1] + 1;
  const next = [...rest];
  next.splice(insert, 0, ...block);
  return next;
}

/** 把一组伤害段移动到目标段前/后，可同时指定新的组归属。 */
export function moveSegments(
  segments: AxisSegmentState[],
  ids: Iterable<string>,
  targetId: string,
  before: boolean,
  groupId: string | null
): AxisSegmentState[] | null {
  const set = new Set(ids);
  if (set.has(targetId)) return null;
  const block = segments.filter(s => set.has(s.id)).map(s => ({ ...s, groupId }));
  if (!block.length) return null;
  const rest = segments.filter(s => !set.has(s.id));
  const target = rest.findIndex(s => s.id === targetId);
  if (target < 0) return null;
  const next = [...rest];
  next.splice(before ? target : target + 1, 0, ...block);
  return next;
}

/** 把伤害段移到最上/最下；groupOf 为 null 表示顺带移出组。 */
export function moveSegmentsToEdge(
  segments: AxisSegmentState[],
  ids: Iterable<string>,
  where: 'top' | 'end',
  groupOf: string | null = null
): AxisSegmentState[] | null {
  const set = new Set(ids);
  const block = segments.filter(s => set.has(s.id)).map(s => ({ ...s, groupId: groupOf }));
  if (!block.length) return null;
  const rest = segments.filter(s => !set.has(s.id));
  return where === 'top' ? [...block, ...rest] : [...rest, ...block];
}

/** 把伤害段加入现有组，放在该组最后一段之后。 */
export function joinSegmentsToGroup(
  segments: AxisSegmentState[],
  ids: Iterable<string>,
  groupId: string
): AxisSegmentState[] | null {
  const set = new Set(ids);
  const block = segments.filter(s => set.has(s.id)).map(s => ({ ...s, groupId }));
  if (!block.length) return null;
  const rest = segments.filter(s => !set.has(s.id));
  const indices = rest.map((s, i) => s.groupId === groupId ? i : -1).filter(i => i >= 0);
  const insert = indices.length ? indices[indices.length - 1] + 1 : rest.length;
  const next = [...rest];
  next.splice(insert, 0, ...block);
  return next;
}

/** 拖到某个未分组段旁边并新建组：目标段一起收进新组。 */
export function mergeSegmentsIntoNewGroup(
  segments: AxisSegmentState[],
  ids: Iterable<string>,
  targetId: string,
  before: boolean,
  groupId: string
): AxisSegmentState[] | null {
  const set = new Set(ids);
  const block = segments.filter(s => set.has(s.id)).map(s => ({ ...s, groupId }));
  const rest = segments.filter(s => !set.has(s.id)).map(s => s.id === targetId ? { ...s, groupId } : s);
  const target = rest.findIndex(s => s.id === targetId);
  if (target < 0) return null;
  rest.splice(before ? target : target + 1, 0, ...block);
  return rest;
}

/** 复制整组：段副本紧跟原组末尾，组名、颜色、说明沿用原组。 */
export function duplicateGroupRun(
  segments: AxisSegmentState[],
  groupId: string,
  newGroupId: string,
  makeSegmentId: () => string
): { segments: AxisSegmentState[]; ids: string[] } | null {
  const source = segments.filter(s => s.groupId === groupId);
  if (!source.length) return null;
  const copies = source.map(s => ({ ...s, id: makeSegmentId(), groupId: newGroupId }));
  const last = segments.map((s, i) => s.groupId === groupId ? i : -1).filter(i => i >= 0).pop();
  if (last === undefined) return null;
  const next = [...segments];
  next.splice(last + 1, 0, ...copies);
  return { segments: next, ids: copies.map(s => s.id) };
}

export function moveGroupRunToEdge(  segments: AxisSegmentState[],
  groupId: string,
  where: 'top' | 'end'
): AxisSegmentState[] | null {
  const ids = new Set(segments.filter(s => s.groupId === groupId).map(s => s.id));
  if (!ids.size) return null;
  const block = segments.filter(s => ids.has(s.id));
  const rest = segments.filter(s => !ids.has(s.id));
  return where === 'top' ? [...block, ...rest] : [...rest, ...block];
}

export interface AxisEntry extends AxisEventInput {
  delayMs?: number;
  component: DamageComponent;
  /** 同时命中的敌人数，1–20；伤害按此倍数累加。 */
  hits?: number;
  consume: Record<string, number>;
  produce: Record<string, number>;
}
export interface AxisLedgerRow extends AxisEventInput {
  changes?: import('../combat/engine/journal').AxisChange[];
  /** 入场后的秒数；旧轴未提供时间时为空。 */
  time?: number;
  component: DamageComponent;
  damage: number;
  resources?: ResourceChange;
  paymentRow?: number;
  /** 先于本行动、已独立入账的队友周期产物。 */
  impacts?: SupportImpact[];
  /** 仅补印对照记录的外部差额，实际账本永远没有该字段。 */
  supplied?: Record<string, number>;
  skipped?: string;
  blocked?: string;
  signal?: ActionSignal;
  burst?: import('../combat/engine/heroActions').HeroAction['burst'];
  shield?: ShieldKind;
  seed?: import('../combat/rules/seeds').SeedReceipt;
  triggeredWill?: boolean;
  note?: string;
  snapshot?: Snapshot;
  parts?: { result: DamageResult; snapshot: Snapshot; probability: number }[];
  parent?: number;
  derived?: string;
  targets?: number;
  before: Record<string, number>;
  after: Record<string, number>;
  failed: string[];
  ok: boolean;
}
export interface AxisIssue { line: number; key: string; reason: string }
export interface AxisResult {
  openingChanges?: import('../combat/engine/journal').AxisChange[];
  /** 仅列非库存前置失败。line 指原始编辑行，不随派生行移动。 */
  blockedRows: AxisIssue[];
  total: number;
  final?: Snapshot;
  gearShields?: { row: number; skill: string }[];
  /** 法兰塔二定弦实际发盾的原始行，不由轴末状态反推。 */
  chaseShieldRow?: number;
  chaseShieldRows?: number[];
  heals?: { hp?: RowFacts['hp']; row: number; skill: string; count: number; member?: number; time?: number; element?: number; snapshot?: Snapshot }[];
  uncertain: string[];
  valid: boolean;
  rows: AxisLedgerRow[];
  consumption: Record<string, number>;
  production: Record<string, number>;
  paid: Record<string, number>;
  gained: Record<string, number>;
  overflow: Record<string, number>;
  failures: { component: DamageComponent; missing: string[] }[];
  /**
   * 轴内印记需求的满足比例（0–1）：按每段真正要消耗的枚数算，不看伤害。
   * 求解时它排在伤害前面——先把配队选到能供上印记，再比轴总伤。
   */
  coverage: number;
  /** 缺口：还差多少枚各元素印记。 */
  missing: Record<string, number>;
}

/** 只把队友与奇波的来源当作开场库存；主控英雄技能由输出轴自己记录产能。 */
export function openingMarks(
  sources: { label: string; produces: Record<string, number>; fromMainSkill?: boolean }[],
  mainHeroName: string,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const source of sources) {
    if (source.fromMainSkill ?? (source.label.startsWith('主控 · ') && mainHeroName && source.label.includes(` · ${mainHeroName} · `))) continue;
    for (const [element, count] of Object.entries(source.produces)) {
      out[element] = Math.min(MARK_CAP, (out[element] ?? 0) + count);
    }
  }
  return out;
}

/** 顺序记账：每段只能消耗它之前已经到账的印记。
 *  有时间线时按各击快照结算。旧版单段回调只用于没有面板上下文的调用。 */
export function evaluateAxis(
  entries: AxisEntry[],
  totals: Record<string, number>,
  level: number,
  targetFor: (element: string) => TargetProfile,
  mods: TeamMods,
  opening: Record<string, number>,
  damageOf?: (entry: AxisEntry, index: number) => number,
  options?: TimelineOptions & { stats: StatsResult; ledger?: ReturnType<typeof prepareAxis> },
): AxisResult {
  const plan = options?.ledger ?? prepareAxis(entries, opening, options?.stats);
  const timeline = options && timelineCache(options)(plan, options.stats, mods);
  let total = 0;
  const rows = plan.rows.map((row, index) => {
    const { component } = row;
    const parts = timeline?.rows[index].map(({ component: part, snapshot, probability }) => ({
      snapshot, probability, result: computeDamage(part, snapshot.panel, level, targetAtHit(targetFor(part.element), snapshot), snapshot.mods),
    }));
    const fallback=(part:DamageComponent)=>damageOf ? damageOf({ ...entries[row.parent], component:part, hits: row.targets }, index)
      : computeDamage(part, totals, level, targetFor(part.element), mods).expected;
    const later=component.heldVariant?lumiHit(component,1,row.before.风??0):component;
    const perTarget = row.skipped || component.castOnly ? 0 : parts ? settleHits(timeline!.rows[index],parts.map(part=>part.result.expected))
      : later!==component ? fallback({...component,hits:1})+fallback({...later,hits:component.hits-1}) : fallback(component);
    const damage = perTarget * row.targets;
    total += damage;
    let note = row.time === undefined ? row.note : `入场后 ${row.time} 秒。${row.note ?? ''}`;
    if(!row.skipped && later!==component)note=`${note??''}持有至少3枚风印记，露米首击 ${component.ratio}%，后四击各 ${later.ratio}%（按共享库存估算），不消耗印记。`;
    if (row.impacts) note = [...row.impacts.map(impactText), note].filter(Boolean).join('\n');
    const stagger = timeline?.staggerNotes?.get(index);
    if (stagger) note = (note ?? '') + stagger;
    if (timeline?.interleaved?.has(index)) {
      note = (note ?? '') + '两组攻击交错命中，每一击按命中时的增益计算。';
    }
    if (row.shield && !row.skipped && options) {
      const defense = '自身常驻防御力';
      const duration = (options.stats.axisActor?.grade ?? 0) >= 1 ? '永久' : '24秒';
      note = `${note ?? ''}按${defense}的${row.shield === 'ultimate' ? 400 : 200}%估算，理论盾量 ${shieldAmount(row.shield, options.stats)}，持续${duration}，仅在明确记录破盾时移除。`;
    }
    return { ...row, note, changes: timeline?.changes?.get(index), damage, snapshot: parts?.[0]?.snapshot, parts };
  });
  return { ...plan, rows, total, openingChanges: timeline?.changes?.get(-1), final: timeline?.final, uncertain: timeline?.uncertain ?? [],
    gearShields: timeline?.gearShields, chaseShieldRow: timeline?.chaseShieldRow, chaseShieldRows: timeline?.chaseShieldRows, heals: timeline?.heals };
}

/** 先验证费用，再生成伤害请求。相同轴和库存可复用计划，不共享可变的结算结果。 */
export function prepareAxis(entries: AxisEntry[], opening: Record<string, number>, stats?: Pick<StatsResult, 'axisSources' | 'axisActor'>, lastMark?: string, inherited?: WillSource, mode: 'actual' | 'funded' = 'actual', coffin?: CoffinSource) {
  const symphoria = stats?.axisSources.find(s => s.id === '10700161');
  const hero = stats?.axisActor?.heroId ?? (symphoria ? '107001' : entries[0]?.component.key.slice(0, 6) ?? '');
  const grade = stats?.axisActor?.grade ?? symphoria?.level ?? 0;
  const clock = axisClock(entries);
  const { actions, form } = expandHeroActions(entries, hero, grade, lastMark, clock);
  const payments = paymentWindow(entries);
  const will = hero === '102001' ? { grade } : inherited;
  const defenses = will && willTriggers(entries, will, clock);
  const initial = transact({}, {}, opening, MARK_CAP).after;
  let available = initial;
  const failures: AxisResult['failures'] = [];
  const consumption: Record<string, number> = {}, paid: Record<string, number> = {};
  const gained: Record<string, number> = {}, overflow: Record<string, number> = {}, missing: Record<string, number> = {};
  const add = (to: Record<string, number>, values: Record<string, number>) => {
    for (const [el, n] of Object.entries(values)) if (n > 0) to[el] = (to[el] ?? 0) + n;
  };
  let need = 0, met = 0;
  const manualExtras = explicitExtras(actions);
  const production: Record<string, number> = {};
  const rows = [];
  const incoming = clock && coffin?.stage === 3 ? supportImpacts(coffin) : undefined;
  const creditIce = () => {
    const receipt = transact(available, {}, { 冰: 1 }, MARK_CAP);
    available = receipt.after;
    add(production, { 冰: 1 });
    add(gained, receipt.gained);
    add(overflow, receipt.overflow);
    form?.partyGain?.(receipt);
    return receipt;
  };
  let elapsed = 0;
  for (let step = 0; step < actions.length; step++) {
    const action = actions[step];
    // 显式手填派生后若还需自动补同源段，时钟不能退回原本体的时刻。
    if (clock) { elapsed = Math.max(action.time ?? clock[action.parent], elapsed); action.time = elapsed; }
    const impacts = incoming?.(elapsed, creditIce);
    const follow = action.row.component.followHits;
    if (action.row.component.reference) action.blocked = '正文合计仅作参考，不参与结算，请改用对应的实际攻击段';
    else if (action.row.component.inactiveVariant) action.blocked = '旧版并列轨道不单独结算，请使用对应本体或派生动作';
    else form?.before(action, available);
    payments?.before(action);
    if (follow && !action.blocked) actions.splice(step + 1, 0, ...follow.map(component => ({
      parent: action.parent, derived: '投枪连击' as const, row: { component, hits: action.row.hits, consume: {}, produce: {} },
    })));
    const { row: entry, parent, derived, windGained, blocked } = action;
    let component = entry.component;
    const { mark, markParent } = component;
    const triggeredWill = !blocked && !derived && defenses?.has(parent);
    const cost = markParent || blocked ? {} : markCost(component, entry.consume);
    let supplied: Record<string, number> | undefined;
    if (mode === 'funded') {
      for (const [element, n] of Object.entries(cost)) {
        const delta = n - (available[element] ?? 0);
        if (delta <= 0 || n > MARK_CAP) continue;
        (supplied ??= {})[element] = delta;
        available = { ...available, [element]: n };
      }
    }
    const extra = symphoria && symphoria.level >= 4 && mark?.skillId === '10700113' && cost['风'] && available['风'] > 0;
    // 同一星决的风木费用先结清，再派生四定弦。不能因编辑顺序先风后木就让新木印记溢出。
    // v1 仅将紧邻的另一属性星决段视为同一次施放；不跨越中间动作借用库存。
    let gains = blocked ? {} : entry.produce;
    if (triggeredWill) {
      const automatic = defenses!.get(parent);
      if (automatic) gains = { ...gains, 风: 2 };
      const note = `按意志未过期、受击触发防御估算，移除意志。${automatic ? '获得2枚风印记。' : '风印记沿用本次反击手填值。'}`;
      action.note = (action.note ?? '') + note;
    }
    if (extra) {
      const next = actions[step + 1];
      const previous = rows[rows.length - 1];
      const combined = next?.row.component.key === '10700113:mark:木';
      const alreadyProduced = previous?.component.key === '10700113:mark:木' && previous.resources.gained['木'] > 0;
      if (combined) {
        // 这枚木来自上一行已成功支付的风。即使本行木费用为零实付，也不应撤销。
        next.afterCast = { 木: Math.max(1, next.row.produce['木'] ?? 0) };
        if (gains['木']) gains = { ...gains, 木: gains['木'] - 1 };
      } else if (!alreadyProduced && !gains['木']) gains = { ...gains, 木: 1 };
      actions.splice(step + (combined ? 2 : 1), 0, {
        parent, derived: '光隙透影', row: { component: extraWood(component), hits: entry.hits, consume: { 木: 1 }, produce: {} },
      });
    }
    // 印记附伤不是一次独立施放。费用未付、或前置消费未发生时，手填产出也不能入账。
    if (markParent || (mark && !Object.entries(cost).some(([el, n]) =>
      n > 0 && (available[el] ?? 0) >= (mark.partial ? 1 : n)))) gains = {};
    // 返还按本次能实付的档位。旧手填返印、补印对照和正常路线均走同一逻辑。
    if (mark?.refund && !blocked) {
      const { element, threshold, count } = mark.refund;
      gains = { ...gains };
      delete gains[element];
      if (Math.min(cost[element] ?? 0, available[element] ?? 0) >= threshold) {
        gains[element] = count;
        action.note = `六定弦：实付${threshold}枚${element}印记后返还${count}枚。`;
      }
    }
    if (action.afterCast) gains = { ...gains, ...action.afterCast };
    add(production, gains);
    const rule = mark ?? component.directCost;
    // 固定多枚必须整付；手填的独立双属性（红宝石雷火各一枚）则逐属性扣除。
    const resources = transact(available, cost, gains, MARK_CAP, !!rule && !rule.partial && Object.keys(cost).length === 1);
    available = resources.after;
    add(consumption, cost);
    add(paid, resources.paid);
    add(gained, resources.gained);
    add(overflow, resources.overflow);
    add(missing, resources.missing);
    const failed: string[] = blocked ? [blocked] : [];
    let skipped: string | undefined = blocked;
    for (const [el, count] of Object.entries(cost)) {
      if (!count) continue;
      const actual = resources.paid[el] ?? 0;
      need += count;
      met += actual;
      if (actual < count) failed.push(`${el}印记 ${resources.before[el] ?? 0}/${count}`);
      if (mark) {
        component = markAttack(component, el, actual || count);
        if (!actual) skipped = '印记不足，未触发';
        if (actual && (el === '火' || el === '光')) {
          const [extra] = markExtras(component.key.split(':mark:')[0], el, actual);
          const manual = manualExtras.get(action);
          if (manual) {
            manual.paidExtra = actual;
            manual.paymentRow = rows.length + 1;
            manual.row = { component: extra, hits: Math.min(entry.hits ?? 1, manual.row.hits ?? 1), consume: {}, produce: {} };
          } else {
            actions.splice(step + 1, 0, { parent, derived: el === '火' ? '火印记灼烧' : '光印记真伤', paidExtra: actual, paymentRow: rows.length + 1,
              row: { component: extra, hits: entry.hits, consume: {}, produce: {} } });
          }
        }
      }
    }
    if (markParent && !action.paidExtra) {
      skipped = '未发生对应印记消费';
      failed.push(skipped);
    }
    if (failed.length) failures.push({ component, missing: failed });
    const targets = Math.min(AXIS_HITS_MAX, Math.max(1, Math.round(entry.hits ?? 1)));
    if (!skipped) {
      form?.after?.(action, resources);
      if (component.mark || Object.keys(entry.consume).length) payments?.after(action, resources.paid);
    }
    // 行前事件属于原始编辑行；跟随的派生行不重复恢复或破坏。
    const stagger = !derived ? entries[parent] : undefined;
    rows.push({ component, targets, resources, supplied, impacts, paymentRow: action.paymentRow, parent, beforeAction: stagger?.beforeAction, restoreBefore: stagger?.restoreBefore, breakAfterHit: stagger?.breakAfterHit, time: action.time, derived, windGained, triggeredWill, blocked, signal: action.signal, ...(action.burst && { burst: action.burst }), shield: action.shield, seed: action.seed, note: action.note,
      before: resources.before, after: resources.after, failed, ok: !failed.length, skipped });
  }
  return {
    blockedRows: failures.length ? rows.flatMap(r => r.blocked || (r.skipped && r.component.markParent)
      ? [{ line: r.parent + 1, key: r.component.key, reason: r.skipped! }] : []) : [],
    rows, opening, initial, heroId: hero, coffin: incoming ? coffin : undefined, will: defenses?.size ? will : undefined, valid: failures.length === 0, failures, consumption, paid, gained, overflow,
    production, coverage: need ? met / need : 1, missing,
  };
}
