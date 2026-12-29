import { ELEMENT_ATTR, ATTR_IDS, hitTags, lightTagged, taggedDamageNames } from "./damage";
import type { DamageComponent } from "./skills";
import type { StatsResult } from "./stats";
import type { LoadoutData } from "./loadout";

/** 一条“谁提供了多少”的明细；pct 已换算成百分比数值（12.5 表示 12.5%）。 */
export interface DamageContribution {
  label: string;
  value: number;
  unit: "pct" | "flat";
}

export interface DamageExplain {
  base: DamageContribution[];
  defense: DamageContribution[];
  element: DamageContribution[];
  generic: DamageContribution[];
  strength: DamageContribution[];
  /** 目标易伤（全易伤 + 当前元素易伤） */
  vulnerability: DamageContribution[];
  /** 架势破坏乘区（221 / 234 与队伍破架势增益） */
  break: DamageContribution[];
}

type ModSource = { label: string; kind: string; element?: string; value: number };
type AttrDef = LoadoutData["attributes"][number];

const MAX_PARTS = 8;
/** 属性原始值 → 百分比数值：12000 = 120%（damage.ts 里用 /1e4 得到倍率 1.2）。 */
const percentOf = (raw: number) => raw / 100;

const siblingCache = new WeakMap<LoadoutData["attributes"], Map<string, { pct?: string; fixed?: string }>>();
/** 与 stats.ts 的 siblingMap 同口径：groupType 1 的属性 = 基础 × (1 + 百分比) + 固定。 */
function siblingsOf(attributes: LoadoutData["attributes"]) {
  let map = siblingCache.get(attributes);
  if (!map) {
    map = new Map();
    for (const attr of attributes) {
      if (!attr.baseId) continue;
      const cur = map.get(attr.baseId) ?? {};
      if (attr.groupType === 2) cur.pct ??= attr.id;
      else if (attr.groupType === 3) cur.fixed ??= attr.id;
      map.set(attr.baseId, cur);
    }
    siblingCache.set(attributes, map);
  }
  return map;
}

/**
 * 把一个属性拆成“每个来源提供了多少”。
 * groupType 0 的属性（增伤/穿透等）按来源相加正好是总值；
 * groupType 1 的属性（攻击/生命/超限强度）总值 = 基础 × (1 + 百分比) + 固定，
 * 因此分项会同时给出基础点值、百分比与固定值（标签里注明），不做求和。
 */
function contributionsOf(
  stats: StatsResult,
  attributes: LoadoutData["attributes"],
  attrId: string,
  unit: "pct" | "flat",
  suffix: string,
): DamageContribution[] {
  const attr: AttrDef | undefined = attributes.find((item) => item.id === attrId);
  const siblings = attr?.baseId ? siblingsOf(attributes).get(attr.baseId) : undefined;
  const parts: DamageContribution[] = [];
  const isBase = attr?.groupType === 1;

  for (const bundle of stats.bundles) {
    const value = bundle.attributes[attrId] || 0;
    if (value) parts.push({ label: `${bundle.name}${suffix}`, value: unit === "pct" ? percentOf(value) : value, unit });

    if (!isBase) continue;
    const pctId = siblings?.pct;
    const pct = pctId ? bundle.attributes[pctId] || 0 : 0;
    if (pct) parts.push({ label: `${bundle.name}${suffix} · 百分比`, value: percentOf(pct), unit: "pct" });
    const fixedId = siblings?.fixed;
    const fixed = fixedId ? bundle.attributes[fixedId] || 0 : 0;
    if (fixed) parts.push({ label: `${bundle.name}${suffix} · 固定值`, value: fixed, unit: "flat" });
  }
  return parts;
}

/** 队伍乘区（角色技能 / 奇波 / 套装）逐条来源。 */
function fromMods(entries: ModSource[], kind: string, element?: string): DamageContribution[] {
  return entries
    .filter((entry) => entry.kind === kind && (element === undefined || entry.element === element))
    .map((entry) => ({ label: entry.label, value: entry.value, unit: "pct" as const }));
}

function uniqueTop(parts: DamageContribution[]): DamageContribution[] {
  const merged = new Map<string, DamageContribution>();
  for (const part of parts) {
    if (!part.value) continue;
    const hit = merged.get(part.label);
    if (hit) hit.value += part.value;
    else merged.set(part.label, { ...part });
  }
  return [...merged.values()]
    .sort((a, b) => Math.abs(b.value) - Math.abs(a.value))
    .slice(0, MAX_PARTS);
}

/**
 * 「查看计算过程」里的“这个数是怎么累加的”：只做归因，不参与计算，
 * 数值仍以 damage.ts 的 steps 为准（这里是它们的分项）。
 */
export function explainDamage(
  attributes: LoadoutData["attributes"],
  stats: StatsResult,
  component: DamageComponent,
  modEntries: ModSource[] = [],
): DamageExplain {
  const basisId = component.basis === "DEF" ? ATTR_IDS.def : component.basis === "MAXHP" ? ATTR_IDS.hp : ATTR_IDS.atk;
  const element = component.element.split("/")[0];
  const elementId = ELEMENT_ATTR[element] ?? ELEMENT_ATTR["无"];

  // 套装/自身的独立乘区没有逐条来源（stats.selfMods 已是汇总值），兜底成一条。
  const selfMods = stats.selfMods ?? {};
  const selfParts: ModSource[] = [];
  if (selfMods.damage) selfParts.push({ label: "套装/自身 · 伤害提高", kind: "damage", value: selfMods.damage });
  if (selfMods.overloadDamage) selfParts.push({ label: "套装/自身 · 超限伤害提高", kind: "overloadDamage", value: selfMods.overloadDamage });
  if (selfMods.allElement) selfParts.push({ label: "套装/自身 · 全属性伤害提高", kind: "allElement", value: selfMods.allElement });
  if (selfMods.vulnerability) selfParts.push({ label: "套装/自身 · 目标易伤", kind: "vulnerability", value: selfMods.vulnerability });
  if (selfMods.vulnerabilityElement?.[element]) {
    selfParts.push({ label: `套装/自身 · ${element}属性易伤`, kind: "vulnerability", element, value: selfMods.vulnerabilityElement[element] });
  }
  if (selfMods.defenseReduction) selfParts.push({ label: "套装/自身 · 敌方防御降低", kind: "defenseReduction", value: selfMods.defenseReduction });
  if (selfMods.flatDefenseReduction) selfParts.push({ label: "套装/自身 · 固定减防", kind: "flatDefenseReduction", value: selfMods.flatDefenseReduction });
  if (selfMods.breakDamage) selfParts.push({ label: "套装/自身 · 架势破坏增伤", kind: "breakDamage", value: selfMods.breakDamage });
  if (selfMods.breakNonOverload) selfParts.push({ label: "套装/自身 · 破架势非超限增伤", kind: "breakNonOverload", value: selfMods.breakNonOverload });
  if (selfMods.overloadElement?.[element]) {
    selfParts.push({ label: `套装/自身 · ${element}超限伤害提高`, kind: "overloadElement", element, value: selfMods.overloadElement[element] });
  }
  const allEntries = [...modEntries, ...selfParts];
  const isOverload = component.type === "overload";

  return {
    base: uniqueTop(contributionsOf(stats, attributes, basisId, "flat", "")),
    defense: uniqueTop([
      ...fromMods(allEntries, 'flatDefenseReduction').map(c => ({ ...c, label: `${c.label} · 固定减防`, unit: 'flat' as const })),
      ...fromMods(allEntries, 'defenseReduction').map(c => ({ ...c, label: `${c.label} · 敌方防御降低` })),
      ...(component.penetrationBp===undefined?contributionsOf(stats, attributes, ATTR_IDS.penPct, "pct", " · 防御穿透"):[]),
      ...contributionsOf(stats, attributes, ATTR_IDS.penFlat, "flat", " · 固定穿透"),
    ]),
    element: uniqueTop([
      ...contributionsOf(stats, attributes, elementId, "pct", ` · ${element}属性增幅`),
      ...fromMods(allEntries, "allElement"),
      ...fromMods(allEntries, 'resistanceReduction',element).map(c=>({...c,label:`${c.label} · 敌方${element}属性抗性降低`})),
    ]),
    generic: uniqueTop([
      ...contributionsOf(stats, attributes, ATTR_IDS.damageBonus, "pct", " · 伤害增幅"),
      ...hitTags(component).filter(tag=>tag!==38).flatMap(tag=>contributionsOf(stats,attributes,`21:${tag}`,'pct',` · ${taggedDamageNames[`21:${tag}`]}`)),
      ...fromMods(allEntries, "damage"),
      ...fromMods(allEntries, 'mitigationReduction').map(c=>({...c,label:`${c.label} · 敌方通用伤害减免降低`})),
      ...(isOverload ? fromMods(allEntries, "overloadDamage") : []),
      ...(isOverload ? fromMods(allEntries, "overloadElement", element) : []),
    ]),
    strength: uniqueTop([...contributionsOf(stats, attributes, ATTR_IDS.overload, "flat", ""),
      ...(lightTagged(component)?contributionsOf(stats,attributes,'1229:38','pct',' · 光标签强度'):[])]),
    vulnerability: uniqueTop([
      ...allEntries
        .filter((entry) => entry.kind === "vulnerability" && (!entry.element || entry.element === element))
        .map((entry) => ({ label: entry.label, value: entry.value, unit: "pct" as const })),
    ]),
    break: uniqueTop([
      ...fromMods(allEntries, "breakDamage"),
      ...(isOverload ? [] : fromMods(allEntries, "breakNonOverload")),
      ...contributionsOf(stats, attributes, "221", "pct", " · 架势破坏增伤"),
      ...(isOverload ? [] : contributionsOf(stats, attributes, "234", "pct", " · 破架势非超限增伤")),
    ]),
  };
}
