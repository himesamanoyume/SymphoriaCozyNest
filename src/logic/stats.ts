// 属性引擎：装备/词条/套装 → 最终面板
import { boundedAttribute } from '../data/combatRules';

import type {
  AffixEntry,
  Equipment,
  EquipSet,
  HeroData,
  LoadoutData,
  SetEffect,
} from "./loadout";
import type { SoulessenceData, SoulChoice } from "./soulessence";
import { soulProfessionMatches, soulSelfAttributes } from "./soulessence";
import { PROFESSION_NAMES } from "./loadout";
import { parseSelfBuffText } from "./team";
import { filterTriggerableText } from "./team";
import { ATTR_IDS, CATEGORY_ATTR, ELEMENT_ATTR, taggedDamageNames, type TeamMods } from "./damage";
import type { LayerInput } from "./layers";
import { AXIS_AFFIXES, AXIS_SETS, AXIS_SOULS, type AxisSource } from '../combat/rules/axisEffects';
import { valuesFor } from '../combat/rules/values';
import { staticSouls, criticalRules } from '../combat/rules/gear';
import { equippedItem } from '../combat/rules/equipment';
import type { PreparedGear } from '../combat/rules/supportGear';

export interface EquipChoice {
  id: string;
  level: number;
  star: number;
  quality: number;
}

export interface BuildSelection {
  level: number;
  favorability: number;
  grade: number;
  equipment: (EquipChoice | null)[];
  /** 灵子：一件，等级 1–100，技能星级 1–5 */
  soul?: SoulChoice | null;
}

export interface EffectOrigin {
  sourceId?: string;
  member?: number;
  stacks?: number;
}
export interface StatBundle extends EffectOrigin {
  permanentBond?: boolean;
  name: string;
  attributes: Record<string, number>;
  white: boolean;
  /** 原始描述（用于界面说明这条增益从哪来） */
  detail?: string;
}

export interface ActiveEffect {
  name: string;
  description: string;
  attributes: Record<string, number>;
  source: string;
  combinedLevel?: number;
  active: boolean;
}

export interface MainStatValue {
  id: string;
  name: string;
  battleInfo: string;
  ratio: boolean;
  base: number;
  qualityValue: number;
  matchBonus: number;
  total: number;
  matched: boolean;
}

export interface EquipResult {
  id: string;
  name: string;
  slot: number;
  image: string | null;
  main: MainStatValue[];
  star: number;
  quality: number;
  level: number;
  set: string | null;
}

export interface SetResult {
  id: string;
  name: string;
  count: number;
  effects: (SetEffect & { active: boolean })[];
}

export interface StatsResult {
  /** 第四槽估算：自身养成与固定牵绊，排除队友和临时状态。 */
  formulaBase?: Record<string,number>;
  axisActor?: { heroId: string; grade: number };
  axisSources: AxisSource[];
  preparedGear?: PreparedGear;
  raw: Record<string, number>;
  bundles: StatBundle[];
  totals: Record<string, number>;
  whiteTotals: Record<string, number>;
  effects: ActiveEffect[];
  equipment: EquipResult[];
  sets: SetResult[];
  affixLevels: Record<string, number>;
  /** 只作用于携带者自己的独立乘区（如套装 4 件的「自身超限伤害提高」）。 */
  selfMods: TeamMods;
}

const clamp = (v: number, min: number, max: number) =>
  Math.min(max, Math.max(min, Number(v) || min));

/** 词条按 id 建索引，避免在循环里反复过滤 654 条 */
const entryIndexCache = new WeakMap<LoadoutData, Map<string, AffixEntry[]>>();
function entryIndex(data: LoadoutData): Map<string, AffixEntry[]> {
  let idx = entryIndexCache.get(data);
  if (!idx) {
    idx = new Map();
    for (const e of data.entries) {
      const list = idx.get(e.id);
      if (list) list.push(e);
      else idx.set(e.id, [e]);
    }
    for (const list of idx.values()) list.sort((a, b) => a.level - b.level);
    entryIndexCache.set(data, idx);
  }
  return idx;
}

const addInto = (target: Record<string, number>, src?: Record<string, number>) => {
  if (!src) return;
  for (const k in src) if (Object.prototype.hasOwnProperty.call(src, k)) target[k] = (target[k] || 0) + Number(src[k] || 0);
};

/** 单件装备主属性：基础值(按强化等级) × 品阶倍率 [+ 职业匹配加成] */
export function computeMainStats(
  equip: Equipment,
  choice: EquipChoice,
  heroProfession: string
): MainStatValue[] {
  const level = clamp(choice.level, 0, equip.maxLevel);
  const quality =
    equip.quality.find((q) => q.grade === choice.quality) || equip.quality[0];
  const matched = !!equip.professionMatch && equip.professionMatch.id === heroProfession;

  return equip.main.map((m) => {
    let base = 0;
    for (const lv of m.levels) if (lv.level <= level) base = lv.value;
    const qualityValue = base * (quality?.multiplier ?? 1);
    const matchBonus = matched ? qualityValue * (equip.professionMatch!.bonus ?? 0) : 0;
    return {
      id: m.battleInfo,
      name: m.name,
      battleInfo: m.battleInfo,
      ratio: m.ratio,
      base,
      qualityValue,
      matchBonus,
      total: qualityValue + matchBonus,
      matched,
    };
  });
}

/** 把原始累加值解析成最终属性（区分固定值 / 百分比 / 固定附加）
 *  百分比/固定附加的兄弟 id 预先建表，避免在 193 个属性 × 上千次评估里反复 filter。 */
type SiblingEntry = { pct?: string; fixed?: string };
const siblingCache = new WeakMap<LoadoutData["attributes"], Map<string, SiblingEntry>>();

function siblingMap(allAttrs: LoadoutData["attributes"]): Map<string, SiblingEntry> {
  let map = siblingCache.get(allAttrs);
  if (!map) {
    map = new Map();
    for (const a of allAttrs) {
      if (!a.baseId) continue;
      const cur = map.get(a.baseId) || {};
      if (a.groupType === 2) cur.pct ??= a.id;
      else if (a.groupType === 3) cur.fixed ??= a.id;
      map.set(a.baseId, cur);
    }
    siblingCache.set(allAttrs, map);
  }
  return map;
}

function scaledAttribute(base: number, pct: number, fixed: number) {
  return Math.fround(Math.fround(base * Math.fround(1 + pct / 1e4)) + fixed);
}

// 折光表皮加到百分比项，不能放大固定强度。按命中选择本值，常驻面板保持原值。
function lightMastery(panel:Record<string,number>,raw:Record<string,number>,pct=panel[1229]??0,fixed=panel[2229]??0){
  if(panel['1229:38'])panel['229:38']=boundedAttribute('229',scaledAttribute(raw[229]??0,pct+panel['1229:38'],fixed));
}

function resolveAttr(
  raw: Record<string, number>,
  attr: { id: string; groupType: number; baseId: string | null },
  siblings: Map<string, SiblingEntry>
): number {
  if (attr.groupType === 1) {
    const sib = siblings.get(attr.id);
    const base = raw[attr.id] || 0;
    const pctVal = sib?.pct ? raw[sib.pct] || 0 : 0;
    const fixedVal = sib?.fixed ? raw[sib.fixed] || 0 : 0;
    return scaledAttribute(base, pctVal, fixedVal);
  }
  return raw[attr.id] || 0;
}

export function computeStats(
  data: LoadoutData,
  hero: HeroData,
  sel: BuildSelection,
  extra: StatBundle[] = [],
  soulData?: SoulessenceData | null,
  /** 角色自己能打出的伤害元素；传入后「携带者造成X属性伤害后」这类条件会按它过滤。 */
  carrierElements?: Iterable<string>,
  /** 战斗状态与轮转事实：灵子自身技能里的条件增益也按它判。 */
  layers: LayerInput = {},
  preparedGear?: PreparedGear,
  /** 仅供输出轴批量评分。胜出后用同一分支再构建完整展示面板。 */
  damageOnly = false,
): StatsResult {
  const level = Math.floor(clamp(sel.level, 1, hero.base.length || 100));
  const bundles: StatBundle[] = [];
  const effects: ActiveEffect[] = [];
  const axisSources: AxisSource[] = [];
  if (layers.eventAxis && hero.id === '107001') {
    axisSources.push({ id: '10700161', label: '交给露米吧', level: sel.grade, text: '风语叠满10层获得风息，超限伤害提高18%，持续15秒。' });
  }
  const equipResults: EquipResult[] = [];
  const affixLevels: Record<string, number> = {};
  const setCounts = new Map<string, { set: EquipSet; count: number }>();
  const selfMods: TeamMods = {};

  const pushBundle = (name: string, attributes: Record<string, number>, white: boolean) => {
    if (Object.values(attributes || {}).some((v) => v !== 0)) {
      bundles.push({ name, attributes, white });
    }
  };

  // 1. 角色等级基础属性
  pushBundle("角色等级", hero.base[level - 1] || {}, true);

  // 2. 好感度
  const fav: Record<string, number> = {};
  for (const f of hero.favorability) if (f.level <= sel.favorability) addInto(fav, f.attributes);
  pushBundle("好感度", fav, true);

  // 3. 定弦（星赐）：结构化属性之外，只有文字（生命值门槛、施放某技能后…）的条目
  //    按当前战斗状态解析，条件不成立就不计入。
  for (const g of hero.grades) {
    if (g.grade > sel.grade) continue;
    pushBundle(`定弦 ${g.grade} · ${g.name}`, g.attributes, true);
    // 逐事件结算不猜测定弦正文。生命门槛由已有战斗开关明确指定，按整轴成立，不并入基础攻击。
    const highHealth = layers.eventAxis && !layers.healthEvents && hero.id === '108001' && g.grade === 1 && layers.highHp;
    const fromText: { attributes: Record<string, number>; mods: TeamMods } = layers.eventAxis || Object.keys(g.attributes ?? {}).length || !g.description
      ? { attributes: highHealth ? { 1001: 1200 } : {}, mods: {} }
      : parseSelfBuffText(g.description, layers);
    if (Object.keys(fromText.attributes).length) {
      pushBundle(`定弦 ${g.grade} · ${g.name} · ${highHealth ? '生命值不低于80%' : '文字'}`, fromText.attributes, false);
    }
    for (const [kind, value] of Object.entries(fromText.mods) as [keyof TeamMods, number][]) {
      if (kind === "overloadElement" || kind === "vulnerabilityElement" || kind==='resistanceReduction' || !value) continue;
      selfMods[kind] = (selfMods[kind] || 0) + value;
    }
    effects.push({
      name: g.name,
      description: g.description,
      attributes: { ...g.attributes, ...fromText.attributes },
      source: `定弦 ${g.grade}`,
      active: true,
    });
  }

  // 4. 五件装备
  for (let i = 0; i < 5; i++) {
    const choice = sel.equipment?.[i];
    if (!choice?.id) continue;
    const equip = equippedItem(data, choice.id, i + 1);
    if (!equip) continue;

    const star = clamp(choice.star, 0, equip.maxStar);
    const mains = computeMainStats(equip, choice, hero.profession);

    const mainAttrs: Record<string, number> = {};
    for (const m of mains) mainAttrs[m.id] = (mainAttrs[m.id] || 0) + m.total;
    pushBundle(`装备 · ${equip.name}`, mainAttrs, false);

    equipResults.push({
      id: equip.id,
      name: equip.name,
      slot: equip.slot,
      image: equip.image,
      main: mains,
      star,
      quality: choice.quality,
      level: clamp(choice.level, 0, equip.maxLevel),
      set: equip.set?.name ?? null,
    });

    // 词条：只取星级已解锁的，同一词条 id 取最高等级
    const idx = entryIndex(data);
    const perEquip = new Map<string, AffixEntry>();
    for (const ref of equip.entries) {
      if (ref.star > star) continue;
      const list = idx.get(ref.id);
      const entry = list?.find((e) => e.level === ref.level);
      if (entry && entry.level > (perEquip.get(ref.id)?.level ?? 0)) perEquip.set(ref.id, entry);
    }
    for (const entry of perEquip.values()) {
      affixLevels[entry.id] = (affixLevels[entry.id] || 0) + entry.level;
    }

    if (equip.set) {
      const cur = setCounts.get(equip.set.id);
      if (cur) cur.count += 1;
      else setCounts.set(equip.set.id, { set: equip.set, count: 1 });
    }
  }

  // 5. 灵子（基础 + 副属性 + 自身技能；技能只对同职业生效，「携带者造成X属性伤害后」还要求角色真能触发）
  const soul = sel.soul && soulData ? soulData.items[sel.soul.id] : undefined;
  if (soul && sel.soul) {
    const matched = soulProfessionMatches(soul, PROFESSION_NAMES[hero.profession]);
    const skillText = soul.skill?.levels[Math.max(0, Math.min(4, sel.soul.star - 1))]?.description ?? "";
    const triggerText = filterTriggerableText(skillText, carrierElements);
    const triggerable = !carrierElements || triggerText.trim().length > 0;
    const staticAttr = matched && soul.skill ? staticSouls[soul.skill.id] : undefined;
    const dynamic = layers.eventAxis && matched && soul.skill && (AXIS_SOULS.has(soul.skill.id) || criticalRules[soul.skill.id]);
    if (dynamic && soul.skill) axisSources.push({ id: soul.skill.id, label: `灵子 · ${soul.name}`, level: sel.soul.star, text: skillText });
    // 正式回放只走静态表、事件、奇波或资源账本，不从说明文字猜个人效果。
    const attrs = soulSelfAttributes(soul, sel.soul, matched && !layers.eventAxis && !staticAttr, carrierElements, layers);
    if (staticAttr && soul.skill) attrs[staticAttr] = (attrs[staticAttr] ?? 0) + valuesFor(soul.skill.id, sel.soul.star)[0];
    pushBundle(`灵子 · ${soul.name}`, attrs, false);
    const note = matched
      ? triggerable ? "" : "\n无法触发：角色打不出技能要求的属性伤害，特殊效果不生效，只计入基础与副属性。"
      : `\n职业不符（${soul.profession}）：特殊效果不生效，只计入基础与副属性。`;
    effects.push({
      name: soul.name,
      description: `${skillText}${note}`,
      attributes: attrs,
      source: `灵子 · ${sel.soul.star} 星${matched ? (triggerable ? "" : " · 无法触发") : " · 职业不符"}`,
      active: matched && triggerable,
    });
  }

  // 6. 词条等级累加 → 查表
  const affixIdx = entryIndex(data);
  for (const [id, totalLevel] of Object.entries(affixLevels)) {
    const list = affixIdx.get(id);
    if (!list?.length) continue;
    let picked = list[0];
    for (const e of list) if (e.level <= totalLevel) picked = e;
    effects.push({
      name: picked.name,
      description: picked.description,
      attributes: picked.attributes,
      source: "装备词条",
      combinedLevel: totalLevel,
      active: true,
    });
    const label = `装备词条 · ${picked.name}`;
    pushBundle(label, picked.attributes, false);
    if (picked.id === '1014' || picked.id === '1015') {
      const [bp] = valuesFor(id, picked.level);
      pushBundle(label, picked.id === '1014' ? { '21:300': bp, '21:301': bp } : { '21:302': bp, '21:303': bp }, false);
    }
    if (layers.eventAxis && picked.conditional && (AXIS_AFFIXES.has(id) || criticalRules[id])) {
      axisSources.push({ id, level: picked.level, text: picked.description, label });
    }
  }

  // 6. 套装
  const sets: SetResult[] = [];
  for (const { set, count } of setCounts.values()) {
    const s: EquipSet = set;
    const withActive = s.effects.map((e) => ({ ...e, active: count >= e.pieces }));
    sets.push({ id: s.id, name: s.name, count, effects: withActive });
    for (const e of withActive) {
      if (!e.active) continue;
      effects.push({
        name: e.name,
        description: e.description,
        attributes: e.attributes,
        source: `套装 · ${s.name} ${e.pieces}件`,
        active: true,
      });
      // 正式面板直接合入静态数值；四件动态效果单独登记，未注册的文字不能预付。
      if (layers.eventAxis) {
        if (AXIS_SETS.has(e.id) || criticalRules[e.id]) {
          axisSources.push({ id: e.id, label: `套装 · ${s.name} ${e.pieces}件`, level: e.pieces, text: e.description });
        }
        pushBundle(`套装 · ${s.name} ${e.pieces}件`, e.attributes, false);
        continue;
      }
      const self = parseSelfBuffText(e.description, layers);
      const attributes = { ...self.attributes, ...e.attributes };
      for (const [kind, value] of Object.entries(self.mods) as [keyof TeamMods, number][]) {
        if (kind === "overloadElement" || kind === "vulnerabilityElement" || kind==='resistanceReduction' || !value) continue;
        selfMods[kind] = (selfMods[kind] || 0) + value;
      }
      for (const [element, value] of Object.entries(self.mods.overloadElement ?? {})) {
        selfMods.overloadElement ??= {};
        selfMods.overloadElement[element] = (selfMods.overloadElement[element] || 0) + value;
      }
      for (const [element, value] of Object.entries(self.mods.vulnerabilityElement ?? {})) {
        selfMods.vulnerabilityElement ??= {};
        selfMods.vulnerabilityElement[element] = (selfMods.vulnerabilityElement[element] || 0) + value;
      }
      pushBundle(`套装 · ${s.name} ${e.pieces}件`, attributes, false);
    }
  }

  const ownCount=bundles.length;
  // 7. 外部增益（奇波 / 队友 / 临时效果）
  for (const e of extra) {
    if (e.attributes && Object.values(e.attributes).some((v) => v !== 0)) {
      bundles.push({ ...e, white: false });
    }
  }

  // 8. 汇总与解析
  const raw: Record<string, number> = {};
  const whiteRaw: Record<string, number> = {};
  for (const b of bundles) {
    addInto(raw, b.attributes);
    if (!damageOnly && b.white) addInto(whiteRaw, b.attributes);
  }

  const totals: Record<string, number> = {};
  const whiteTotals: Record<string, number> = {};
  const sib = siblingMap(data.attributes);
  for (const a of damageOnly ? scoringAttributes(data.attributes) : data.attributes) {
    totals[a.id] = boundedAttribute(a.id,resolveAttr(raw, a, sib));
    if (!damageOnly) whiteTotals[a.id] = boundedAttribute(a.id,resolveAttr(whiteRaw, a, sib));
  }

  for(const key of tagFields)if(raw[key])totals[key]=raw[key];
  lightMastery(totals,raw);
  if (preparedGear?.shared) {
    const own = axisSources.findIndex(s => s.id === preparedGear.shared!.id);
    if (own < 0) axisSources.push(preparedGear.shared);
    else if (axisSources[own].level < preparedGear.shared.level) axisSources[own] = preparedGear.shared;
  }
  let formulaBase:Record<string,number>|undefined;
  if(hero.id==='108002'||hero.id==='107002'||hero.id==='101014'||hero.id==='199008'||hero.id==='108005') {
    const own:Record<string,number>={};
    for(const [i,b] of bundles.entries())if(i<ownCount||b.permanentBond)addInto(own,b.attributes);
    formulaBase={};
    for(const id of [1,3,5,229])formulaBase[id]=scaledAttribute(own[id]??0,own[1000+id]??0,own[2000+id]??0);
  }
  return { bundles, totals, raw, formulaBase, axisSources, axisActor: { heroId: hero.id, grade: sel.grade },
    preparedGear, whiteTotals, effects, equipment: equipResults, sets, affixLevels, selfMods };
}

// 满面板 193 个属性。批量快照只复制伤害输入，不向每个分支写入 1001~2229 的稀疏索引。
// 百分比/固定值用单独的局部累加器，完整面板和展示仍用原始属性键。
const tagFields=Object.keys(taggedDamageNames);
const damageFields = [...new Set([...Object.values(ATTR_IDS), ...Object.values(ELEMENT_ATTR), ...Object.values(CATEGORY_ATTR),
  '221', '234'])].filter(id => Number(id) < 1000);

// 动态增益可能重算攻击、防御、生命、超限强度，必须同时保留百分比和固定值。
const scoringCache = new WeakMap<LoadoutData['attributes'], LoadoutData['attributes']>();
function scoringAttributes(attributes: LoadoutData['attributes']) {
  let fields = scoringCache.get(attributes);
  if (!fields) {
    fields = attributes.filter(a => damageFields.includes(a.id) || (a.baseId && damageFields.includes(a.baseId)));
    scoringCache.set(attributes, fields);
  }
  return fields;
}

/** 求解用的时间线已冻结，预编译属性索引以免每次试穿都为同一批增益创建 entries、Map 和 Set。
 * 只缓存操作序列，不缓存具体面板；同一属性仍按原顺序逐项相加，不能先求和改变取整。 */
export function scoringPanels() {
  const compiled = new WeakMap<readonly StatBundle[], { fields: number[]; amounts: number[]; scaled: number[]; tagged:[string,number][] }>();
  return (base: StatsResult, bonuses: readonly StatBundle[]) => {
    if (!bonuses.length) return base.totals;
    let program = compiled.get(bonuses);
    if (!program) {
      const fields: number[] = [], amounts: number[] = [], scaled: number[] = [];
      const tagged:[string,number][]=[];
      for (const bonus of bonuses) for (const [key, value] of Object.entries(bonus.attributes)) {
        if(taggedDamageNames[key]){tagged.push([key,value]);continue;}
        const field = Number(key);
        if (field >= 1000) {
          const id = field % 1000;
          if (![1, 3, 5, 229].includes(id) || field >= 3000) continue;
          if (!scaled.includes(id)) scaled.push(id);
        }
        fields.push(field);
        amounts.push(value);
      }
      program = { fields, amounts, scaled, tagged };
      compiled.set(bonuses, program);
    }
    const panel: Record<string, number> = {};
    for (const id of damageFields) panel[id] = base.totals[id] ?? 0;
    const { fields, amounts, scaled } = program;
    for(const key of tagFields)if(base.totals[key])panel[key]=base.totals[key];
    for(const [key,value] of program.tagged)panel[key]=(panel[key]??0)+value;
    // 1001/2001 等高位属性不直接写入每个面板，避免稀疏数组膨胀。
    for (let i = 0; i < fields.length; i++) {
      const field = fields[i];
      if (field < 1000) panel[field] = (panel[field] ?? 0) + amounts[i];
    }
    for (const id of scaled) {
      let pct = base.totals[1000 + id] ?? 0, fixed = base.totals[2000 + id] ?? 0;
      for (let i = 0; i < fields.length; i++) {
        if (fields[i] === 1000 + id) pct += amounts[i];
        if (fields[i] === 2000 + id) fixed += amounts[i];
      }
      panel[id] = scaledAttribute(base.raw[id] ?? 0, pct, fixed);
      if(id===229)lightMastery(panel,base.raw,pct,fixed);
    }
    if(panel['1229:38']&&panel['229:38']===undefined)lightMastery(panel,base.raw,base.totals[1229],base.totals[2229]);
    for (const field of fields) if (field<1000) panel[field]=boundedAttribute(String(field),panel[field]);
    for (const id of scaled) panel[id]=boundedAttribute(String(id),panel[id]);
    return panel;
  };
}

/** 动态增益与常驻属性共用同一公式，只重算被修改的属性和对应的基础值。 */
export function applyBonuses(base: StatsResult, bonuses: readonly StatBundle[], damageOnly = false): Record<string, number> {
  if (!bonuses.length) return base.totals;
  const panel: Record<string, number> = damageOnly ? {} : { ...base.totals };
  if (damageOnly) for (const id of damageFields) panel[id] = base.totals[id] ?? 0;
  if (damageOnly) for(const key of tagFields)if(base.totals[key])panel[key]=base.totals[key];
  const affected = new Set<string>();
  const adjustments = damageOnly ? new Map<string, number>() : undefined;
  for (const bonus of bonuses) {
    for (const [id, value] of Object.entries(bonus.attributes)) {
      if (adjustments && Number(id) >= 1000) adjustments.set(id, (adjustments.get(id) ?? base.totals[id] ?? 0) + value);
      else panel[id] = (panel[id] ?? 0) + value;
      if (id === '1001' || id === '2001') affected.add('1');
      if (id === '1003' || id === '2003') affected.add('3');
      if (id === '1005' || id === '2005') affected.add('5');
      if (id === '1229' || id === '2229') affected.add('229');
    }
  }
  if(panel['1229:38'])lightMastery(panel,base.raw,adjustments?.get('1229')??panel[1229]??base.totals[1229],
    adjustments?.get('2229')??panel[2229]??base.totals[2229]);
  for (const id of affected) {
    const pctId = String(1000 + Number(id)), fixedId = String(2000 + Number(id));
    const pct = adjustments?.get(pctId) ?? panel[pctId] ?? base.totals[pctId] ?? 0;
    const fixed = adjustments?.get(fixedId) ?? panel[fixedId] ?? base.totals[fixedId] ?? 0;
    panel[id] = boundedAttribute(id,scaledAttribute(base.raw[id] ?? 0, pct, fixed));
  }
  for (const bundle of bonuses) for (const id of Object.keys(bundle.attributes)) if (Number(id)<1000) panel[id]=boundedAttribute(id,panel[id]);
  return panel;
}

/** 生成一套「空配装」 */
export function emptyBuild(): BuildSelection {
  return {
    level: 100,
    favorability: 1,
    grade: 0,
    equipment: [null, null, null, null, null],
  };
}
