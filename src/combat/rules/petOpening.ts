import type { TeamMemberState } from '../contracts';
import { selectedFactors, type PetBuildData } from '../../logic/petBuild';
import type { SoulessenceData } from '../../logic/soulessence';
import { valuesFor } from './values';
import type { PetPayment } from './petPayment';
import type { TargetProfile } from '../../logic/damage';
import { inflictsBleed,randomAbove } from './petSecondary';
import type { TeamBuff } from '../../logic/team';
import { MARK_CAP } from './marks';
import type { PriorSupply } from './petFactors';
import type { PetCastFacts } from './petProgram';
import { openingDefensePenalty, petCondition, windFreedomMs } from './petConditions';

/** 只从先行动的队友奇波读取。共享印记按实际到账枚数估算；概率钢尾不能保证目标已有裂伤。 */
export interface PriorTechnique { id: string; label: string; attributes: Record<string, number> }
const priorMarks: Record<string, { element?: string; limit: number; attributes: Record<string, number> }> = {
  '5101616': { limit: 10, attributes: { 8: 220 } },
  '5101620': { element: '雷', limit: 3, attributes: { 7: 240 } },
  '5101512': { element: '水', limit: 5, attributes: { 1001: 100, 222: 300 } },
  '5101639': { element: '冰', limit: 6, attributes: { 1001: 100 } },
};
export function priorTechnique(traits: readonly { id: string; title: string }[], marks: Readonly<Record<string, number>>, skills: readonly string[]): PriorTechnique | undefined {
  for (const { id, title } of traits) {
    if (id === '5101209' && skills.some(inflictsBleed)) return { id, label: `${title}（队友奇波先施加裂伤）`, attributes: { 21: 1400 } };
    if (id === '5101615' && skills.some(inflictsBleed)) return { id, label: `${title}（队友奇波先施加裂伤）`, attributes: { 8: 2200 } };
    const rule = priorMarks[id];
    if (!rule) continue;
    const held = rule.element ? Math.min(MARK_CAP, marks[rule.element] ?? 0)
      : Object.values(marks).reduce((n, value) => n + Math.min(MARK_CAP, value), 0);
    const count = Math.min(rule.limit, held);
    if (count > 0) return { id, label: `${title}（队友奇波先提供${count}枚${rule.element ?? ''}印记）`,
      attributes: Object.fromEntries(Object.entries(rule.attributes).map(([key, value]) => [key, count * value])) };
  }
}

/** 仅轴首施放前/施放时有效的奇波效果。施放后或命中后产生的效果不得倒灌本次特技。 */
export interface PetOpening {
  inherited?: Readonly<Record<string, number>>;
  facts?: PetCastFacts;
  payment?: PetPayment;
  /** 仅用于火羊状态时点的离线对照。默认按正文顺序，直伤与印记超限后才获得。 */
  strengthTiming?: 'beforeTechnique' | 'beforePayment' | 'afterPayment';
  prior?: PriorTechnique;
  tags?: TargetTags;
  priorWindows?: readonly import('../../logic/petEffects').PetWindow[];
  supply?: PriorSupply;
  debuffs?: Pick<TeamBuff, 'group' | 'title' | 'source' | 'vulnerability' | 'defenseReduction' | 'flatDefenseReduction'>[];
  attributes: Record<string, number>;
  allElement: number;
}
/** 目标条件 3 查实际标签。100 裂伤同时带 312；雾气中毒只有 101，通用麻痹有 312。 */
export interface TargetTags { tagged:number; bleed:number }
export function combineTags(a:TargetTags,b:TargetTags):TargetTags {
  return {tagged:a.tagged+(1-a.tagged)*b.tagged,bleed:a.bleed+(1-a.bleed)*b.bleed};
}
export const readsTags=(id:string)=>id==='5101209'||id==='5101615'||id==='536019';
const partyFactors: Record<string, Record<string, number>> = {
  '533805': { '21': 2000 }, '533806': { '7': 800, '8': 2000 },
  '533807': {}, '533808': { '1001': 900, '21': 1250 },
};
const ownTraits: Record<string, Record<string, number>> = {
  '5101306': { '29': 4000 }, '5101208': { '29': 1200 }, '5101639': { '29': 500 },
  '5101316': { '8': 2200 }, '5101201': { '1001': 470, '1003': 470, '1005': 470 },
  '5101220': { '7': 550, '222': 1300 }, '5101225': { '57': 1400 },
  '5101514': { '1001': 1400, '222': 1400 }, '5101102': { '1003': 1800 }, '5101107': { '1003': 2800 },
  '5101318': { '8': -1000, '1229': 1300 }, '5101302': { '105': 1200 },
};
export function openingBonuses(team: readonly TeamMemberState[], mainIndex: number, data?: PetBuildData, souls?: SoulessenceData,
  mode: 'technique'|'rotation'|'joint' = 'technique'): PetOpening {
  const main = team[mainIndex];
  const attributes: Record<string, number> = {};
  let allElement = 0;
  const add = (record: Record<string, number>) => {
    for (const [id, value] of Object.entries(record)) attributes[id] = (attributes[id] ?? 0) + value;
  };
  const seen = new Set<string>();
  for (const member of team) {
    if (!member.heroId || !member.pet || !data?.pets[member.pet]) continue;
    const shiny = member.petBuild?.shiny && member.petBuild.shinyFactor;
    if (!shiny || !partyFactors[shiny] || seen.has(shiny)
      || !selectedFactors(data, data.pets[member.pet], member.petBuild!).some(f => f.id === shiny)) continue;
    seen.add(shiny);
    if (mode!=='joint' || shiny!=='533805') add(partyFactors[shiny]);
    if (shiny === '533807') allElement += 12;
  }
  const skill = main.soul && souls?.items[main.soul.id]?.skill;
  // 排轴的星之种按施放事件计时；毕业搭配只求本次特技，已满足施放条件。
  if (main.soul && skill && (skill.id === '1900770' || mode==='technique' && skill.id === '1900760')) {
    add({ [skill.id === '1900770' ? '21' : '52']: valuesFor(skill.id, main.soul.star)[0] });
  }
  return { attributes, allElement };
}

type Panel = Record<string, number>;
export function addPetAttributes(panel: Panel, base: Panel, attributes: Panel) {
  for (const [id, value] of Object.entries(attributes)) {
    if (['2001','2003','2005','2229'].includes(id)) {
      const axis=String(Number(id)-2000);
      panel[axis]=(panel[axis]??0)+value;
      continue;
    }
    const axis = ['1001', '1003', '1005', '1229'].includes(id) ? String(Number(id) - 1000) : id;
    panel[axis] = (panel[axis] ?? 0) + (axis === id ? value : (base[axis] ?? 0) * value / 10000);
  }
}

interface ConditionalBonus {
  when: (target: TargetProfile) => boolean;
  attributes: Panel;
}
const broken = (target: TargetProfile) => target.broken === true && target.canBreak !== false;
const boss = (target: TargetProfile) => target.enemyCategory === 'Boss';
const conditional: Record<string, ConditionalBonus> = {
  '5101305': { when: broken, attributes: { 1001: 1500 } },
  '5101211': { when: broken, attributes: { 8: 3200 } },
  '5101614': { when: boss, attributes: { 1001: 1000 } },
  '5101222': { when: t => !!t.enemyElements?.includes('暗'), attributes: { 21: 1400 } },
  '533811': { when: boss, attributes: { 21: 2500 } },
};
const elements: Record<string, number> = { '5101221': 14, '5101103': 7, '531124': -2.5 };
const ownFactors: Record<string, Panel> = {
  '531053': { 3: -45 },
  '533812': { '21:310': 3750 }, '533814': { '21:310': -750 },
  ...Object.fromEntries(['532065', '532066', '532067'].map(id => [id, { 7: -200, 231: -200 }])),
};

// 同一次施放只抽一次，不能按命中次数重复抽取。独立来源暂按独立概率组合。
export const luckyChance=randomAbove(9000);
export const luckyLabel='幸运（技能结束时抽取，简述概率30%，按触发条件估算为9.99%，增幅30%）';
export const luckyProbability=(attempts:number)=>attempts===1?luckyChance:1-(1-luckyChance)**attempts;
export const luckyAttributes={1229:3000,8:3000};
// ChangePropertyElement.BeforeExecute 仅在抽样值大于 G 时拒绝，包含 2000。
export const insightChance=2001/10000;
export const insightLabel='聪慧眼神（简述为特技增伤，按属性配置估算为20.01%概率提高20%攻击力）';
const random: Record<string, { chance: number; attributes: Panel }> = {
  '5101642': { chance: insightChance, attributes: { 1001: 2000 } },
  '533824': { chance:0, attributes:luckyAttributes },
};
export const petOpeningIds = new Set([ownTraits, ownFactors, partyFactors, elements, conditional, random, priorMarks].flatMap(table => Object.keys(table)));
petOpeningIds.add('520169');
petOpeningIds.add('5101615');
petOpeningIds.add('5101209');

/** 只读当前物种的战斗属性。纯辅助也要能报告自身攻防，不把这些增益回写到培养基础值。 */
export function traitPanel(id: string, elapsed: number, prior: number) {
  if ((id === '5101306' || id === '5101514') && elapsed >= 16) return;
  if (id === '520169') return { 21: Math.max(0, 5400 - prior * 1800) } as Panel;
  if (id === '5101601' && prior) return { 1001: Math.min(6, prior) * 170 } as Panel;
  return ownTraits[id];
}

// 这些条件随命中时刻改变；星光追加枚数、施放次数等仍在起手判定。
export const petTimedSources=new Set(['5101306','5101514','5101401','531053','532062','532063','532064','520168','536017','536028']);
export function petTimedAttributes(id:string,at:number,entered=0,hpPercent?:number){
  const elapsed=(id==='5101514'||id==='5101401'?Math.max(0,at-entered):at)/1000;
  if(id==='531053')return openingDefensePenalty(at)?ownFactors[id]:undefined;
  if(id==='536017')return at>=windFreedomMs?{53:2000}:undefined;
  return traitPanel(id,elapsed,0)??petCondition(id,{elapsed,hpPercent})?.attributes;
}

export function openingBranches(panel: Panel, base: Panel, sources: readonly { id: string }[], opening: PetOpening, target: TargetProfile,
  chances?: Readonly<Record<string,number>>,impactMs?:number) {
  const applied: string[] = [];
  let allElement = opening.allElement;
  addPetAttributes(panel, base, opening.attributes);
  const elapsed = opening.facts?.elapsed ?? 0;
  const prior = opening.facts?.priorTechniques ?? 0;
  for (const { id } of sources) {
    const rule = conditional[id];
    if (petTimedSources.has(id)) {
      const values=petTimedAttributes(id,impactMs??Math.round(elapsed*1000),0,opening.facts?.hpPercent);
      if(values){addPetAttributes(panel,base,values);applied.push(id);}
      continue;
    }
    const attrs = traitPanel(id, elapsed, prior) ?? ownFactors[id] ?? (rule?.when(target) ? rule.attributes : undefined);
    const state = opening.facts && petCondition(id, opening.facts, target);
    if (attrs) addPetAttributes(panel, base, attrs);
    if (state?.attributes) addPetAttributes(panel, base, state.attributes);
    if (elements[id]) allElement += elements[id];
    if (state?.allElement) allElement += state.allElement;
    if (attrs || elements[id] || state?.attributes || state?.allElement || state?.extraShots) applied.push(id);
  }
  let branches = [{ panel, probability: 1, applied }];
  if(opening.tags?.tagged){
    const hunter=sources.some(s=>s.id==='5101209')&&opening.prior?.id!=='5101209';
    const ambush=sources.some(s=>s.id==='536019')&&!opening.supply?.ailment;
    const shadow=sources.some(s=>s.id==='5101615')&&opening.prior?.id!=='5101615';
    // 三个状态互斥。只有一个受益条件时，合并对它等价的状态。
    const bleed=shadow?opening.tags.bleed:0,tagged=hunter||ambush?opening.tags.tagged:bleed;
    branches=[1-tagged,tagged-bleed,bleed].flatMap((probability,i)=>{
      if(probability<=0)return [];
      const copy={...panel},ids=[...applied];
      if(i&&hunter){addPetAttributes(copy,base,{21:1400});ids.push('5101209');}
      if(i&&ambush){addPetAttributes(copy,base,{21:2000});ids.push('536019');}
      if(i===2){addPetAttributes(copy,base,{8:2200});ids.push('5101615');}
      return [{panel:copy,probability,applied:ids}];
    });
  }
  for (const { id } of sources) {
    const rule = random[id];
    if (!rule) continue;
    const chance=chances?.[id]??rule.chance;
    if (!chance) continue;
    branches = branches.flatMap(b => {
      const buffed = { ...b.panel };
      addPetAttributes(buffed, base, rule.attributes);
      return [{ ...b, probability: b.probability * (1 - chance) },
        { panel: buffed, probability: b.probability * chance, applied: [...b.applied, id] }];
    });
  }
  return { allElement, branches };
}
