// 正式表提供属性范围、成长、克制、压制和强度常量；乘区组合仍为估算。

import type { DamageBasis, DamageComponent, HealComponent } from "./skills";
import { boundedAttribute, damageTags, defenseReference, overloadCritical, restraint, levelPressure, mastery } from '../data/combatRules';

// 1.0.0.30 原生常规和真实伤害读取 0x174，超限读取 0x170 并保底 1；数值来自国服 game。
export const strengthEstimate = mastery;
// 双端387个可用敌人模板均为5000基点，机制审计逐项核对。自定义无模板目标不预置。
export const enemyBreakBonus = 50;

/** 元素 → 对应「属性伤害增幅」属性 id */
export const ELEMENT_ATTR: Record<string, string> = {
  无: "51",
  火: "52",
  风: "53",
  地: "54",
  木: "55",
  冰: "56",
  水: "57",
  雷: "58",
  光: "59",
  暗: "60",
};

/** 技能类别 → 对应增伤属性 id。1.0.0.30 的 SkillDmgUp 会读取这五对属性，但两个伤害出口都丢弃返回值，属性仅保留在面板中，不进入生命伤害乘区。 */
export const CATEGORY_ATTR: Record<string, string> = {
  普攻: "125",
  重击: "127",
  星鸣技: "129",
  跃击: "131",
  星决技: "133",
};

// 21 的非零字典键与 125～134 分开保管。到具体命中才读取，同一面板可以服务不同动作和附伤。
export const taggedDamageNames:Readonly<Record<string,string>>={
  '21:300':'普攻增伤','21:301':'重击增伤','21:302':'星鸣技增伤','21:303':'星决技增伤','21:310':'奇波特技增伤',
  '1229:38':'光标签强度',
};
const emptyTags:readonly number[]=[];
const fallbackTags:Readonly<Record<string,readonly number[]>>={普攻:[300],重击:[301],星鸣技:[302],星决技:[303],奇波特技:[310]};
export function hitTags(d:DamageComponent):readonly number[]{
  if(d.type!=='normal'||d.castOnly||d.mark||d.markParent)return emptyTags;
  const tags=d.nativeElementId&&damageTags[d.nativeElementId];
  if(tags)return tags; // 包括确实无动作标签的伤害；召唤物和附伤须有自己的标签。
  if(d.secondary||d.summon)return emptyTags;
  return fallbackTags[d.nativeAction??'']??fallbackTags[d.category]??emptyTags;
}
export function damageAmplification(d:DamageComponent,panel:Record<string,number>){
  let value=panel[21]||0;
  for(const tag of hitTags(d))if(tag!==38)value+=panel[`21:${tag}`]||0;
  return boundedAttribute('21',value);
}

export function lightTagged(d:DamageComponent){
  if(d.mark||d.markParent)return d.type==='overload'&&primaryElement(d.element)==='光';
  if(d.nativeElementId&&damageTags[d.nativeElementId])return damageTags[d.nativeElementId].includes(38);
  return primaryElement(d.element)==='光'&&d.type!=='true';
}
export function hitMastery(d:DamageComponent,panel:Record<string,number>){
  return panel['229:38']!==undefined&&lightTagged(d)?panel['229:38']:boundedAttribute('229',panel[229]||0);
}

/** 当前限定暴击、削韧和防护的条款只分普攻和重击。多标签按命中键判定。 */
export function hitScope(d:DamageComponent,action:string){
  if(d.type!=='normal'||d.mark||d.markParent||d.castOnly)return '';
  const tags=hitTags(d);
  if(tags.includes(300))return '普攻';
  if(tags.includes(301))return '重击';
  return action==='重击'||action==='普攻'||d.summon||d.secondary?'':action;
}

export const ATTR_IDS = {
  atk: "1",
  def: "3",
  hp: "5",
  critRate: "7",
  critDmg: "8",
  damageBonus: "21",
  penPct: "29",
  penFlat: "107",
  overload: "229",
  overloadPct: "1229",
  overloadFlat: "2229",
  overloadCritRate: "231",
  healBonus: "23",
  shield: "111",
} as const;

/** 普通战斗使用 elementType.restraint；直接读取攻方行，光暗双向均为正。 */
export const ELEMENT_COUNTERS = Object.fromEntries(Object.entries(restraint).map(([name, row]) =>
  [name, Object.keys(row).filter(target => row[target] > 0)]));

/**
 * 计算攻击方对目标属性组合的克制层数：
 * +1 表示克制一层、-1 表示被克制一层，双属性可叠加。
 */
export function elementAdvantage(attacker: string, targetElements: string[]): number {
  const row = restraint[attacker];
  let adv = 0;
  for (const el of new Set(targetElements)) adv += (row?.[el] ?? 0) / 2500;
  return adv;
}

export interface TargetProfile {
  level: number;
  defense: number;
  elementResistance: number;
  resistance: number;
  /** true 时启用等级压制 0.96^Δ */
  suppression: boolean;
  /** -1 被克制 / 0 无 / +1 克制 */
  advantage: number;
  /** 深渊晦风只替换正克制加成，不改变被克制的减伤。 */
  advantageBonus?: number;
  /** 目标属性 233，万分比；只在净克制为正时加入一次。 */
  receivedRestraintBp?: number;
  /** 架势已被破坏（Break）：吃 Break 增伤 */
  broken?: boolean;
  canBreak?: boolean;
  /** 目标模板属性221，单位为百分点。 */
  baseBreakDamage?: number;
  /** 目标本身的类别和属性；不能由本次攻击的克制层数反推。 */
  enemyCategory?: string;
  enemyElements?: readonly string[];
}

export const DEFAULT_TARGET: TargetProfile = {
  level: 1,
  defense: defenseReference(1),
  elementResistance: 0,
  resistance: 0,
  suppression: true,
  advantage: 0,
  // 默认不按破架势算；需要看「全程破架势」的上限时，在敌人栏打开那个开关。
  // （客户端只给了架势条长度、没有每段削韧值，中间状态没法算。）
  broken: false,
};

/** 元素克制层数 → 乘区（1 + 0.25 × 层数） */
export function advantageMultiplier(adv: number, bonus = 0.25, sourceBp=0, targetBp=0): number {
  const f=Math.fround;
  const base=f((adv > 0 ? bonus : 0.25) * adv);
  const extra=base>0 ? f(f(sourceBp/10000)+f(targetBp/10000)) : 0;
  return Math.max(0,f(f(1+base)+extra));
}

export interface DamageBreakdown {
  base: number;
  defense: number;
  element: number;
  generic: number;
  strength: number;
  crit: number;
  levelSuppression: number;
  advantage: number;
  other: number;
}

/** 计算过程的一步：标签 + 代入数字的算式 + 结果。 */
export interface DamageStep {
  label: string;
  expr: string;
  value: number;
}

export interface TeamMods {
  /** 目标防御降低，百分数；与己方百分比穿透、固定穿透分开。 */
  defenseReduction?: number;
  /** 在百分比减防和穿透之前扣除的目标固定减防，单位为点。 */
  flatDefenseReduction?: number;
  /** 全队造成的伤害提高 % */
  damage?: number;
  /** 全队超限伤害提高 % */
  overloadDamage?: number;
  /** 全队全属性伤害提高 % */
  allElement?: number;
  /** 目标易伤：敌方受到的伤害提高 %（独立乘区，只有非真实伤害吃） */
  vulnerability?: number;
  /** 目标易伤（按元素）：敌方「受到的火属性伤害提高 %」，与 vulnerability 相加 */
  vulnerabilityElement?: Record<string, number>;
  /** 目标对应属性的伤害减免降低，百分数；先扣再套用属性上下限。 */
  resistanceReduction?: Record<string, number>;
  /** 目标通用伤害减免（属性22）下降，单位为百分点。 */
  mitigationReduction?: number;
  /** Break：架势被破坏期间受到的伤害提高 %（所有伤害类型） */
  breakDamage?: number;
  /** Break：架势被破坏期间受到的非超限伤害提高 %（超限段不吃） */
  breakNonOverload?: number;
  /** 只作用于某一元素超限伤害的增伤 % */
  overloadElement?: Record<string, number>;
}

export const EMPTY_MODS: TeamMods = {};

/** 合并「队伍增益」与「携带者自身」的独立乘区。 */
export function mergeTeamMods(team?: TeamMods, self?: TeamMods): TeamMods {
  if (!self) return team ?? {};
  if (!team) return self;
  const out: TeamMods = { ...team };
  if (self.flatDefenseReduction) out.flatDefenseReduction = Math.max(out.flatDefenseReduction ?? 0, self.flatDefenseReduction);
  if (self.defenseReduction) out.defenseReduction = Math.max(out.defenseReduction ?? 0, self.defenseReduction);
  for (const kind of ["damage", "overloadDamage", "allElement", "vulnerability", "mitigationReduction", "breakDamage", "breakNonOverload"] as const) {
    const value = self[kind];
    if (value) out[kind] = (out[kind] || 0) + value;
  }
  if (self.overloadElement) {
    out.overloadElement = { ...(team.overloadElement ?? {}) };
    for (const [element, value] of Object.entries(self.overloadElement)) {
      out.overloadElement[element] = (out.overloadElement[element] || 0) + value;
    }
  }
  for (const kind of ['vulnerabilityElement','resistanceReduction'] as const) {
    if (!self[kind]) continue;
    const map = out[kind] = { ...team[kind] };
    for (const [element, value] of Object.entries(self[kind])) {
      map[element] = (map[element] || 0) + value;
    }
  }
  return out;
}

export function effectiveMitigation(target:TargetProfile,mods:TeamMods) {
  return boundedAttribute('22',target.resistance-(mods.mitigationReduction??0)*100);
}

export function effectiveResistance(target:TargetProfile, mods:TeamMods, element:string) {
  const reduction=mods.resistanceReduction?.[element]??0;
  return boundedAttribute(reduction ? String(10+Number(ELEMENT_ATTR[element]??51)) : '61',target.elementResistance-reduction*100);
}

export interface DamageResult {
  component: DamageComponent;
  normal: number;
  critical: number;
  expected: number;
  critRate: number;
  critMultiplier: number;
  breakdown: DamageBreakdown;
  /** 代入数字的计算过程，用于「查看计算过程」。 */
  steps: DamageStep[];
  strengthMode: "normal" | "overload" | "true";
}

/**
 * 伤害公式的标量结果（不含 breakdown / steps 这类展示对象）。
 * 批量路径（CPU 批量与 GPU 着色器）必须与这里逐项一致：
 * 着色器只算 `dmg`（取整前的单段伤害），取整、暴击与期望仍在 JS 侧按同一顺序完成。
 */
export interface DamageScalars {
  base: number;
  hits: number;
  ratio: number;
  /** 单段基础伤害（乘倍率、未除段数） */
  perHitBase: number;
  /** 取整前的单段伤害 */
  dmg: number;
  critChance: number;
  critMultiplier: number;
  normal: number;
  critical: number;
  /** 取整前的期望 */
  expected: number;
  /** 排轴以单击整数扣血，展示与求解同样逐击取整。 */
  settled: number;
  strengthMode: "normal" | "overload" | "true";
  /** 以下为公式中间量，用于渲染计算过程与打包 GPU 参数。 */
  S: number;
  effectiveDef: number;
  defenseMul: number;
  elemAttr: number;
  elementMul: number;
  genericAttr: number;
  genericMul: number;
  overloadValue: number;
  normalStrength: number;
  overloadStrength: number;
  /** 目标易伤乘区（1 + 易伤/100） */
  vulnerabilityMul: number;
  /** Break 乘区（架势未破坏时为 1） */
  breakMul: number;
  levelSuppression: number;
  advantageMul: number;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** 抽样取 [0,10000) 的整数，必须严格小于单精度阈值。面板本身仍保留小数。 */
export function criticalChance(bp:number) {
  return Math.min(10000,Math.max(0,Math.ceil(Math.fround(bp))))/10000;
}

/** 先恢复整数命中数，避免 950 × 7% 的半点因二进制尾差丢失。 */
export function hitExpectation(normal:number,critical:number,chance:number) {
  return normal+(critical-normal)*Math.round(chance*10000)/10000;
}

/** 状态概率相乘再相加时，恰好半点可能差几个浮点尾位。只修正半点附近的舍入误差。 */
export function roundExpectation(value:number) {
  const half=Math.floor(value)+0.5;
  return Math.round(Math.abs(value-half)<=Math.min(1e-7,4*Number.EPSILON*half)?half:value);
}

export function primaryElement(element: string) {
  if (element.length === 1) return element;
  const split = element.indexOf('/');
  return split < 0 ? element : element.slice(0, split);
}

/** 暂按目标先减防，再结算攻击方固定和百分比穿透。GPU 打包使用同一入口。 */
export function reducedDefense(target: TargetProfile, mods: TeamMods) {
  return Math.max(0, target.defense - (mods.flatDefenseReduction ?? 0)) * (1 - clamp01((mods.defenseReduction ?? 0) / 100));
}

/** 普通与超限各自读取判定阈值，超限不读取普通暴伤。 */
export function critInfo(component: DamageComponent, panel: Record<string, number>) {
  if (component.type === 'true' || !component.canCrit) return { chance: 0, mul: 1 };
  if (component.type === 'overload') return { chance: criticalChance(panel[ATTR_IDS.overloadCritRate] || 0), mul: overloadCritical };
  return { chance: criticalChance(panel[ATTR_IDS.critRate] || 0), mul: Math.max(1, (panel[ATTR_IDS.critDmg] || 0) / 1e4) };
}
/** 单段取整：四舍六入五取偶（与 GPU 的 roundEven 对齐） */
export const roundHalfUp = (v: number) => {
  const f = Math.floor(v);
  return v - f > 0.5 || (v - f === 0.5 && f % 2 !== 0) ? f + 1 : f;
};

/** 基础值：攻击 / 防御 / 生命上限（totals 已含固定值与百分比换算） */
export function basisValue(totals: Record<string, number>, basis: DamageBasis): number {
  const id = basis === "DEF" ? ATTR_IDS.def : basis === "MAXHP" ? ATTR_IDS.hp : ATTR_IDS.atk;
  return Math.max(0, totals[id] || 0);
}

/**
 * 伤害公式的标量核心。computeDamage、CPU 批量与 GPU 批量都以它为准；
 * 取整顺序（先按单段取整再乘段数）不能改动，否则会与既有结果产生偏差。
 */
export function damageScalars(
  component: DamageComponent,
  totals: Record<string, number>,
  heroLevel: number,
  target: TargetProfile = DEFAULT_TARGET,
  mods: TeamMods = EMPTY_MODS
): DamageScalars {
  const base = basisValue(totals, component.basis);
  const hits = component.castOnly ? 0 : Math.max(1, component.hits);
  // 单段基础伤害（先乘倍率，不除段数）
  const rawBase = (base * component.ratio) / 100;
  const perHitBase = rawBase > 0 ? Math.max(1,rawBase) : 0;

  const { chance: critChance, mul: critMul } = critInfo(component, totals);

  // 穿透与防御
  const penPct = clamp01((component.penetrationBp ?? totals[ATTR_IDS.penPct] ?? 0) / 1e4);
  const targetDef = reducedDefense(target,mods);
  const effectiveDef = Math.max(0,targetDef - (totals[ATTR_IDS.penFlat] || 0)) * (1 - penPct);
  const S = defenseReference(heroLevel);
  const defenseMul = S / (S + effectiveDef);

  // 属性增伤
  const element = primaryElement(component.element);
  const elemAttrId = ELEMENT_ATTR[element] || ELEMENT_ATTR["无"];
  const elemAttr = boundedAttribute(elemAttrId,totals[elemAttrId] || 0);
  const resistance = effectiveResistance(target,mods,element);
  const elementMul = Math.max(
    0,
    1 +
      elemAttr / 1e4 +
      (mods.allElement || 0) / 100 -
      resistance / 1e4
  );

  // 通用增伤。SkillDmgUp 的类别倍率返回在常规与真实伤害出口均未读取，不能并入通用乘区。
  const genericAttr =
    damageAmplification(component,totals) +
    (mods.damage || 0) * 100 +
    (component.type === "overload" ? (mods.overloadDamage || 0) * 100 : 0) +
    (component.type === "overload" ? (mods.overloadElement?.[element] || 0) * 100 : 0);
  const mitigation = effectiveMitigation(target,mods);
  const genericMul = Math.max(0, 1 + genericAttr / 1e4 - mitigation / 1e4);

  // 超限强度
  // computeStats 已把百分比与固定点数折算进总超限强度。
  const overloadValue = hitMastery(component,totals);
  const normalStrength = 1 + overloadValue / strengthEstimate.normal;
  const overloadStrength = Math.max(1, 1 + overloadValue / strengthEstimate.overload);
  // 目标易伤：敌方「受到的伤害提高 X%」，独立乘区（真实伤害不吃，与批量/着色器一致）。
  // 分元素的易伤（「受到的暗属性伤害提高」）只对该元素的段生效，与全属性易伤相加。
  const vulnerabilityBase = (mods.vulnerability || 0) + (mods.vulnerabilityElement?.[element] || 0);
  const vulnerabilityMul = Math.max(0, 1 + vulnerabilityBase / 100);
  // Break：架势被破坏期间。221（全伤害）来自面板与队伍，234（非超限）另有队伍来源。
  const broken = target.broken === true && target.canBreak !== false;
  const panelBreak = (totals["221"] || 0) / 100;
  const panelBreakNonOverload = (totals["234"] || 0) / 100;
  const breakAll = broken ? Math.max(0, 1 + ((target.baseBreakDamage ?? 0) + panelBreak + (mods.breakDamage || 0)) / 100) : 1;
  const breakDirect = broken && component.type !== 'overload' ? Math.max(0, 1 + (panelBreakNonOverload + (mods.breakNonOverload || 0)) / 100) : 1;
  const breakMul = breakAll * breakDirect;

  // 等级压制：目标等级高于你时才有惩罚（0.96^Δ）
  const levelSuppression = target.suppression ? levelPressure(target.level - heroLevel) : 1;
  const advantageMul = advantageMultiplier(target.advantage, target.advantageBonus, totals['232'],target.receivedRestraintBp);

  // 客户端逐条单精度运算，到整数取偶前才扩成双精度。展示的比例仍用原始十进制值。
  const f = Math.fround;
  let dmg = f(perHitBase), critDmg: number;
  let strengthMode: "normal" | "overload" | "true" = "normal";

  if (component.type === "true") {
    // 真实伤害：不吃防御/属性/通用增伤，但吃常规强度
    strengthMode = "true";
    dmg = f(dmg * f(1 + f(overloadValue / strengthEstimate.normal)));
    dmg = Math.max(0, f(f(dmg * f(breakAll)) * f(breakDirect)));
    critDmg = dmg;
  } else {
    const def = f(f(f(targetDef) - f(totals[ATTR_IDS.penFlat] || 0)) * f(1-f(penPct)));
    dmg = f(dmg * f(S / f(S + Math.max(0,def))));
    const elementFactor = Math.max(0,f(f(1 + f((elemAttr + (mods.allElement || 0)*100)/1e4)) - f(resistance/1e4)));
    const genericFactor = Math.max(0,f(f(1 + f(genericAttr/1e4)) - f(mitigation/1e4)));
    const overload = component.type==='overload';
    if (overload) strengthMode='overload';
    const strength = f(1 + f(overloadValue / strengthEstimate[strengthMode]));
    dmg = f(f(dmg * elementFactor) * genericFactor);
    dmg = f(dmg * (overload ? Math.max(1,strength) : strength));
    dmg = f(dmg * f(vulnerabilityMul));
    // 68ca94b / 68caa66：暴击先于等级压制和克制。超限为精确的二倍。
    critDmg = f(f(f(dmg * f(critMul)) * f(levelSuppression)) * f(advantageMul));
    dmg = f(f(dmg * f(levelSuppression)) * f(advantageMul));
  }

  // 暴击先于克制后的最低伤害，破架势在保底之后。不能从已保底的普通伤害反推暴击。
  const normal = roundHalfUp(component.type==='true'?dmg:f(f(Math.max(1,dmg)*f(breakAll))*f(breakDirect)));
  const critical = roundHalfUp(component.type==='true'?critDmg:f(f(Math.max(1,critDmg)*f(breakAll))*f(breakDirect)));
  const expected = hitExpectation(normal,critical,critChance);

  return {
    base,
    hits,
    ratio: component.ratio,
    perHitBase,
    dmg,
    critChance,
    critMultiplier: critMul,
    normal:normal*hits,
    critical:critical*hits,
    expected:expected*hits,
    settled:Math.round(expected)*hits,
    strengthMode,
    S,
    effectiveDef,
    defenseMul,
    elemAttr,
    elementMul,
    genericAttr,
    genericMul,
    overloadValue,
    normalStrength,
    overloadStrength,
    vulnerabilityMul,
    breakMul,
    levelSuppression,
    advantageMul,
  };
}

export function computeDamage(
  component: DamageComponent,
  totals: Record<string, number>,
  heroLevel: number,
  target: TargetProfile = DEFAULT_TARGET,
  mods: TeamMods = EMPTY_MODS
): DamageResult {
  const sc = damageScalars(component, totals, heroLevel, target, mods);
  const {
    base, perHitBase, normal, critical, critMultiplier, critChance,
    strengthMode, S, effectiveDef, defenseMul, elemAttr, elementMul,
    genericMul, overloadValue, normalStrength, overloadStrength,
    vulnerabilityMul, breakMul, levelSuppression, advantageMul,
  } = sc;

  const breakdown: DamageBreakdown = {
    base: perHitBase,
    defense: strengthMode==='true' ? 1 : defenseMul,
    element: strengthMode==='true' ? 1 : elementMul,
    generic: strengthMode==='true' ? 1 : genericMul,
    strength: strengthMode === "overload" ? overloadStrength : normalStrength,
    crit: critMultiplier,
    levelSuppression: strengthMode==='true' ? 1 : levelSuppression,
    advantage: strengthMode==='true' ? 1 : advantageMul,
    other: strengthMode==='true' ? 1 : vulnerabilityMul,
  };

  // 计算过程：把每一步代入的数字写出来，前端直接按算式展示。
  const pct = (value: number) => `${Math.round(value * 10000) / 100}%`;
  const basisLabel = component.basis === "DEF" ? "防御" : component.basis === "MAXHP" ? "生命上限" : "攻击";
  const elementName = primaryElement(component.element);
  const steps: DamageStep[] = [
    {
      label: "基础值",
      expr: component.formula?.gradeBonusBp
        ? `${basisLabel} ${Math.round(base)} × ${component.formula.baseRatio}% × (1 + 定弦 ${component.formula.gradeBonusBp / 100}%)`
        : `${basisLabel} ${Math.round(base)} × ${component.ratio}%${base*component.ratio>0&&base*component.ratio<100?'（基础值最低 1）':''}`,
      value: perHitBase,
    },
  ];
  if (component.type !== "true") {
    steps.push({
      label: "防御",
      expr: (component.penetrationBp!==undefined?`本击百分比穿透固定为 ${component.penetrationBp/100}%；`:'')
        + (mods.flatDefenseReduction ? `目标固定减防 ${mods.flatDefenseReduction} 点；` : '')
        + (mods.defenseReduction ? `敌方防御 ${Math.max(0, target.defense - (mods.flatDefenseReduction ?? 0))} 先降低 ${mods.defenseReduction}%（同类取最高）再计算穿透；` : '')
        + `按攻击方 ${heroLevel} 级的防御基准 ${S} 估算；有效防御 ${Math.round(effectiveDef)} → ${S} / (${S} + ${Math.round(effectiveDef)})`,
      value: defenseMul,
    });
    steps.push({
      label: "属性增伤",
      expr: (mods.resistanceReduction?.[elementName] ? `敌方${elementName}属性抗性降低 ${mods.resistanceReduction[elementName]}%；` : '')
        + `1 + ${elementName}属性增幅 ${pct(elemAttr / 1e4)} + 全属性伤害 ${pct((mods.allElement || 0) / 100)} − 元素抗性 ${pct(effectiveResistance(target,mods,elementName) / 1e4)}`,
      value: elementMul,
    });
    steps.push({
      label: "通用增伤",
      expr: (mods.mitigationReduction ? `敌方通用伤害减免降低 ${mods.mitigationReduction}%；` : '')
        + `1 + 伤害增幅 ${pct(damageAmplification(component,totals) / 1e4)} + 全队增伤 ${pct((mods.damage || 0) / 100)}${component.type === "overload" ? ` + 全队超限 ${pct((mods.overloadDamage || 0) / 100)} + ${elementName}超限 ${pct((mods.overloadElement?.[elementName] || 0) / 100)}` : ""} − 通用减免 ${pct(effectiveMitigation(target,mods) / 1e4)}`,
      value: genericMul,
    });
  }
  steps.push({
    label: "强度",
    expr: `1 + 超限强度 ${Math.round(overloadValue)} / ${strengthEstimate[strengthMode==='overload'?'overload':'normal']}${strengthMode==='overload'?'（最低 1 倍）':''}`,
    value: strengthMode === "overload" ? overloadStrength : normalStrength,
  });
  if (component.type !== "true" && vulnerabilityMul !== 1) {
    steps.push({
      label: "目标易伤",
      expr: `敌方受到的伤害 +${Math.round((vulnerabilityMul - 1) * 10000) / 100}%（按独立倍率估计）`,
      value: vulnerabilityMul,
    });
  }
  if (component.type !== "true" && levelSuppression !== 1) {
    steps.push({ label: "等级压制", expr: `0.96 ^ (${target.level} − ${heroLevel})`, value: levelSuppression });
  }
  if (component.type !== "true" && target.advantage !== 0) {
    const source=totals['232']??0, received=target.receivedRestraintBp??0;
    const extra=target.advantage>0 && (source||received) ? ` +（来源 ${source/100}% + 目标 ${received/100}%）` : '';
    steps.push({
      label: "属性克制",
      expr: `${target.advantage > 0 ? "克制" : "被克制"} ${Math.abs(target.advantage)} 层 → 1 + ${target.advantage > 0 ? target.advantageBonus ?? 0.25 : 0.25} × ${target.advantage}${extra}`,
      value: advantageMul,
    });
  }

  if (component.type!=='true' && sc.dmg<1 && !component.castOnly) {
    steps.push({label:'最低伤害',expr:'普通与暴击分别计算，低于 1 按 1 计，再应用破架势增幅',value:1});
  }
  if (breakMul !== 1) {
    steps.push({label:'架势破坏',expr:`敌方架势已破坏${target.baseBreakDamage?`，目标基础增幅 ${target.baseBreakDamage}%`:''} → ×${Math.round(breakMul * 10000) / 10000}${component.type === 'overload' ? '（仅计全伤害增幅）' : ''}`,value:breakMul});
  }
  return {
    component,
    normal,
    critical,
    expected: sc.settled,
    critRate: critChance,
    critMultiplier,
    breakdown,
    steps,
    strengthMode,
  };
}

/** 新建普通数值盾：目标强效和受盾增幅相加，再乘施盾增幅。已授予的盾移交时不重算。 */
export function computeShield(raw:number, source:Readonly<Record<string,number>>, target:Readonly<Record<string,number>>={}) {
  const f=Math.fround;
  const received=f(f(1+f((target[124]??0)/10000))+f((target[123]??0)/10000));
  const outgoing=f(1+f((source[122]??0)/10000));
  return Math.max(1,Math.floor(f(f(f(raw)*received)*outgoing)));
}

/** 普通治疗：基础值至少为一，来源23与受益者24相加。特殊天赋仍按额外倍率估算。 */
export function computeHeal(
  component: HealComponent,
  totals: Record<string, number>,
  /** 药草大丰收按每人的生命上限，治疗加成仍归施放者。 */
  basisPanel = totals,
  receivedBp = 0,
  extraHealingBp = 0,
): number {
  const base = basisValue(basisPanel, component.basis);
  if (!base || component.ratio <= 0) return 0;
  const raw = Math.max(1, Math.fround(base * component.ratio / 100));
  const outgoing = Math.fround(boundedAttribute('23',totals[ATTR_IDS.healBonus] || 0) / 1e4);
  const incoming = Math.fround(boundedAttribute('24',receivedBp) / 1e4);
  const scaled = Math.fround(raw * Math.fround(Math.fround(1 + outgoing) + incoming));
  return Math.max(0, roundHalfUp(Math.fround(scaled * Math.fround(1 + extraHealingBp / 1e4))));
}
