// 灵子（Soul Essence）：角色携带的第三类装备。
// 正式客户端 soulessence 系列表提供等级属性、职业及星档，skillEntry 提供各星档的技能说明。
import { filterTriggerableText, parseBuffText, parseSelfBuffText } from "./team";
import { estimateLayers, type LayerInput, type LayerResult } from "./layers";
import type { TeamMods } from "./damage";

import { registerGlossary } from "../glossary";
import { dataUrl, fetchJSON } from "../data/client";

export interface SoulSubstat {
  id: string;
  name: string;
  ratio: boolean;
  values: number[];
}

export interface SoulSkill {
  id: string;
  title: string;
  levels: { level: number; description: string }[];
}

export interface SoulItem {
  name: string;
  rarity: number;
  profession: string | null;
  icon: string | null;
  maxLevel: number;
  base: Record<string, number[]>;
  substat: SoulSubstat | null;
  skill: SoulSkill | null;
}

export interface SoulessenceData {
  version: string;
  maxStar: number;
  items: Record<string, SoulItem>;
}

export interface SoulChoice {
  id: string;
  level: number;
  star: number;
}

let request: Promise<SoulessenceData> | undefined;

export function loadSoulessence(): Promise<SoulessenceData> {
  return (request ??= fetchJSON<SoulessenceData>(dataUrl("soulessence")).then(data => {
    const items = Object.values(data.items).map((item) => {
      const last = item.skill?.levels[item.skill.levels.length - 1];
      const skill = last?.description ? `\n${last.description}` : "";
      return [item.name, {
        title: `灵子 · ${item.name}`,
        body: `${item.rarity}星 · ${item.profession ?? "通用"}${skill}`,
      }] as const;
    });
    registerGlossary(items);
    return data;
  }).catch(error => {
    request = undefined;
    throw error;
  }));
}

export const SOUL_MAX_STAR = 5;

/**
 * 灵子的特殊效果（技能）只对**同职业**角色生效；「全职业通用」例外。
 * 职业不符时仍可携带，但只有基础属性与副属性这些纯数值加成。
 */
export function soulProfessionMatches(item: SoulItem, heroProfession?: string | null): boolean {
  if (!item.profession || item.profession === "全职业通用") return true;
  return !!heroProfession && item.profession === heroProfession;
}

const clampLevel = (item: SoulItem, level: number) =>
  Math.floor(Math.min(item.maxLevel || 100, Math.max(1, Number(level) || 1)));
const clampStar = (star: number) => Math.floor(Math.min(SOUL_MAX_STAR, Math.max(1, Number(star) || 1)));

/** 第 N 星对应的技能文本（满星 = 5） */
export function soulSkillText(item: SoulItem | undefined, star: number): string {
  if (!item?.skill) return "";
  const levels = item.skill.levels;
  return levels[clampStar(star) - 1]?.description ?? levels[levels.length - 1]?.description ?? "";
}

/** 灵子自带的副属性名称与当前数值（用于界面展示） */
export function soulSubstatValue(item: SoulItem, level: number): { name: string; text: string } | null {
  const sub = item.substat;
  if (!sub) return null;
  const value = sub.values[clampLevel(item, level) - 1] ?? 0;
  if (sub.ratio) return { name: sub.name, text: `${(value / 100).toFixed(2)}%` };
  return { name: sub.name, text: `${Math.round(value).toLocaleString("zh-CN")}` };
}

function add(map: Record<string, number>, id: string, value: number) {
  map[id] = (map[id] || 0) + value;
}

function attackBp(text: string) {
  return Math.round(Number(/攻击力提高([\d.]+)%/.exec(text)?.[1] ?? 0) * 100);
}

/** 需要队里有对应印记才成立的团队增益：条件不满足就不计入。 */
const TEAM_MARK_GATES: Record<string, { any?: string[]; atLeast?: { element: string; count: number }[] }> = {
  碧空之下: { any: ["风"] },
  充能时间: { any: ["水", "木"] },
  "彻底清理！": { any: ["雷", "暗"] },
  甜点时光: { any: ["风"] },
  新生: { any: ["木", "风"] },
  失控飞行: { any: ["火"] },
  "功夫是这样的！": { atLeast: [{ element: "地", count: 2 }] },
  飞行试验: { atLeast: [{ element: "雷", count: 2 }] },
};

function gateOpen(title: string, marks: Record<string, number>): boolean {
  const gate = TEAM_MARK_GATES[title];
  if (!gate) return true;
  if (gate.any && !gate.any.some((el) => (marks[el] || 0) > 0)) return false;
  if (gate.atLeast && !gate.atLeast.every((g) => (marks[g.element] || 0) >= g.count)) return false;
  return true;
}

/** 携带者自己的面板加成：基础 + 副属性 + 自身技能（职业不符 / 触发不了时只有前两项）。 */
export function soulSelfAttributes(
  item: SoulItem,
  choice: SoulChoice,
  professionMatched = true,
  carrierElements?: Iterable<string>,
  layers: LayerInput = {},
): Record<string, number> {
  const out: Record<string, number> = {};
  const level = clampLevel(item, choice.level);
  for (const [id, values] of Object.entries(item.base)) {
    const value = values[level - 1];
    if (value) add(out, id, value);
  }
  const sub = item.substat;
  if (sub) {
    const value = sub.values[level - 1];
    if (value) add(out, sub.id, value);
  }
  if (professionMatched && item.skill) {
    const text = filterTriggerableText(soulSkillText(item, choice.star), carrierElements);
    const { attributes } = parseSelfBuffText(text, layers);
    // 仅转换技能句中的增伤，保留基础和副属性中的真实类别字段。
    for (const [id, value] of Object.entries(attributes)) {
      if(id==='127'&&['1900280','1900650','1900660','1900670','1901010'].includes(item.skill.id))add(out,'21:301',value);
      else if(id==='125'&&item.skill.id==='1900900')add(out,'21:300',value);
      else if(id==='133'&&item.skill.id==='1900460'){add(out,'21:302',value);add(out,'21:303',value);}
      else add(out,id,value);
    }
    if (item.skill.id === '1900580') {
      const kinds = ['普攻', '重击', '星鸣技', '星决技'].filter(kind => (layers.castsByKind?.[kind] ?? 0) > 0);
      const value = Math.round(Number(/风属性伤害提高([\d.]+)%/.exec(text)?.[1] ?? 0) * 100);
      // 该效果的四个种类独立，不能再叠加文本解析时的一份。
      add(out, '53', kinds.length * value - (attributes['53'] ?? 0));
    }
  }
  return out;
}

/** 直觉必须先获得，再由星决技消耗；星决技自己的产出不能倒算进去。 */
export function owlLayers(text: string, input: LayerInput): LayerResult {
  const count = input.marksBeforeUltimate ?? 0;
  const canSpend = (input.castsByKind?.['星决技'] ?? 0) > 0;
  const result = estimateLayers(text, { marksGained: canSpend ? count : 0 });
  return { ...result, reason: canSpend
    ? `星鸣技先获得 ${count} 枚印记，施放星决技消耗 ${result.layers} 层直觉（上限 ${result.max}）`
    : '没有可确认的星决技施放，未计入直觉增益' };
}

/** 灵子技能能给队伍的部分（含印记门槛、独立乘区）；职业不符或触发不了时整段不生效。 */
export function soulTeamContribution(
  item: SoulItem,
  choice: SoulChoice,
  marks: Record<string, number> = {},
  professionMatched = true,
  carrierElements?: Iterable<string>,
  layers: LayerInput = {},
): { attributes: Record<string, number>; mods: TeamMods } {
  if (!professionMatched) return { attributes: {}, mods: {} };
  const text = filterTriggerableText(soulSkillText(item, choice.star), carrierElements);
  if (!text) return { attributes: {}, mods: {} };
  const spent = layers.spentElements;
  if (spent && item.skill?.id === '1900340' && layers.carryPhase !== 'leave') return { attributes: {}, mods: {} };
  const consumptionGate = /消耗[^。；\n]{0,12}印记/.test(text);
  if (!gateOpen(item.skill?.title ?? '', consumptionGate && spent ? spent : marks)) return { attributes: {}, mods: {} };
  if (spent && consumptionGate && !layers.marksSpent) return { attributes: {}, mods: {} };
  if (spent && /施放重击|每次重击命中/.test(text) && !layers.castsByKind?.['重击'] && !consumptionGate) return { attributes: {}, mods: {} };
  if (spent && /格挡成功/.test(text) && !layers.dodge) return { attributes: {}, mods: {} };
  if (spent && /消耗2层「威势」/.test(text) && (layers.castsByKind?.['普攻'] ?? 0) < 2) return { attributes: {}, mods: {} };
  if (item.skill?.title === '夜栖鸮语') {
    const { layers: count } = owlLayers(text, layers);
    const rate = Number(/每层使全队超限会心率提高([\d.]+)%/.exec(text)?.[1] ?? 0);
    return { attributes: count && rate ? { '231': Math.round(count * rate * 100) } : {}, mods: {} };
  }
  // 「奇波搭档」类效果只作用于携带者的奇波，不能当作主控增伤。
  const teamText = text.split(/[。；\n]/).filter((s) => !/奇波搭档|奇波造成/.test(s)).join("。");
  const attributes = { ...parseBuffText(teamText, undefined, layers).attributes };
  const id = item.skill?.id;
  if(id==='1900110'&&attributes[127]){attributes['21:301']=attributes[127];delete attributes[127];}
  if (id === '1900790') {
    if (Object.values(marks).some(count => count > 0)) attributes['1001'] = attackBp(text);
    else delete attributes['1001'];
  }
  if (id === '1900430' || id === '1900140') {
    const healed = id === '1900140' ? layers.ultimateHeal : layers.kit?.heal;
    if (healed) attributes['1001'] = attackBp(text);
  }
  if (id === '1900350' && (layers.castsByKind?.['星鸣技'] ?? 0) > 0) {
    attributes['8'] = Math.round(Number(/暴击伤害提高([\d.]+)%/.exec(text)?.[1] ?? 0) * 100);
  }
  return { attributes, mods: parseSelfMods(teamText, layers) };
}

/** 与 teamSolve 的独立乘区口径一致；这里单独实现避免循环依赖。 */
function parseSelfMods(text: string, layers?: LayerInput): TeamMods {
  const mods: TeamMods = {};
  for (const raw of text.split(/[。；\n]/)) {
    const s = raw.trim();
    if (!s || !/友方|队伍|全队|全体|搭档|主控|出击角色/.test(s)) continue;
    const cap = /上限(?:不超过|为)\s*([\d.]+)\s*%/.exec(s);
    const stack = /(?:至多)?可?叠加\s*(\d+)\s*层/.exec(s);
    const n = layers ? estimateLayers(s, layers).layers : stack ? Number(stack[1]) : 1;
    if (!n) continue;
    const scaled = (x: number) => (cap ? Number(cap[1]) : x) * n;
    const elementOver = /([火风地木冰水雷光暗])超限伤害提高\s*([\d.]+)\s*%/.exec(s);
    if (elementOver) {
      const map = mods.overloadElement ?? {};
      map[elementOver[1]] = (map[elementOver[1]] || 0) + Number(elementOver[2]);
      mods.overloadElement = map;
      continue;
    }
    if (/超限伤害提高/.test(s)) {
      mods.overloadDamage = (mods.overloadDamage || 0) + scaled(Number(/超限伤害提高\s*([\d.]+)\s*%/.exec(s)?.[1] ?? 0));
      continue;
    }
    if (/全属性伤害提高/.test(s)) {
      mods.allElement = (mods.allElement || 0) + scaled(Number(/全属性伤害提高\s*([\d.]+)\s*%/.exec(s)?.[1] ?? 0));
    }
  }
  return mods;
}

/** 热火朝天按「获得的印记种类」生效，需要队伍印记汇总后才知道层数。 */
export function soulDynamicTeam(
  item: SoulItem,
  marks: Record<string, number>,
  professionMatched = true,
  star = SOUL_MAX_STAR,
): Record<string, number> {
  if (!professionMatched || item.skill?.id !== '1900790') return {};
  const kinds = Object.values(marks).filter(n => n > 0).length;
  return kinds > 1 ? { '1001': attackBp(soulSkillText(item, star)) * (kinds - 1) } : {};
}
