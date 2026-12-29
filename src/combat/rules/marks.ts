import type { DamageComponent } from '../../logic/skills';
import type { Quantities } from '../engine/resources';
import { markEffects } from '../../data/combatRules';

export function markRatio(element:string) {
  return element==='火' ? markEffects[196].ratio : element==='光' ? markEffects[997].ratio : 40;
}

export const MARK_CAP = 5;
/** 两次独立注入分别判定到账，容量只剩一格时不会产生第二次回能。 */
export function gainEvents(skill:string,element:string,count:number){
  return skill==='19900321'&&element==='地'&&count===2?[1,1]:[count];
}
export const windRecovery=(count:number)=>count*3000/10000;
export const earthResonance={name:'地共鸣',percent:0.2,seconds:15,max:5};
export const freezeDurationMs=(skill:string|undefined,count:number)=>skill==='10800213'?500*count:0;
/** 499 的第二组注入依次为 498、421～430。107207 读取来源本次的实付数。 */
export const darkResidue = {
  name:'暗属性残响', seconds:15, max:5,
  detail:'按实付暗印记估算，每枚使目标全属性伤害减免降低 0.4 个百分点，最多 5 层，刷新后持续 15 秒。',
  reduction:Object.fromEntries([...'无火风地木冰水雷光暗'].map(element=>[element,0.4])),
};
export function residuePayment(skill:string|undefined,element:string,count:number) {
  return element==='暗' && (skill==='11200101'||skill==='11200113'||skill==='50081501'||skill==='50081601') ? count : 0;
}
export const waterResonance = {
  name:'水共鸣', seconds:15, max:5, reduction:0.5,
  detail:'按实付水印记估算，每枚降低目标 0.5% 防御，最多 5 层，刷新后持续 15 秒。同类减防取最高。',
};
export function waterPayment(skill:string|undefined,element:string,count:number) {
  return element==='水' && (skill==='10700301'||skill==='10700313'||skill==='10800213'||skill==='50006701'||skill==='50006801') ? count : 0;
}
/** 294/594 的零时子效果指向攻击者。最终属性包只保留一份，按本次消费包刷新。 */
export function personalResonance(element:string,count:number) {
  if(count<=0)return;
  if(element==='雷')return {name:'雷共鸣',kind:'penetration' as const,attr:'29',bp:30*count,detail:'按本次实付每枚提高自身防御穿透 0.3 个百分点估算，持续 15 秒。'};
  if(element==='木')return {name:'木共鸣',kind:'mastery' as const,attr:'1229',bp:60*count,detail:'按本次实付每枚提高自身超限强度 0.6% 估算，持续 15 秒。'};
}
export const MARK_ELEMENTS = ['火', '风', '地', '木', '冰', '水', '雷', '光', '暗'] as const;

/** 同一步获得多种印记时，正文列举顺序不一定是到账顺序，不能凭对象键顺序选择。 */
export function lastReceipt(previous: string | undefined, gained: Quantities) {
  const types = Object.keys(gained).filter(el => gained[el] > 0);
  return types.length === 0 ? previous : types.length === 1 ? types[0] : undefined;
}

/** 达上限时改为随机其他属性。概率未知时不替玩家选最有利的印记。 */
export function copiedMark(last: string | undefined, inventory: Quantities) {
  return last && (inventory[last] ?? 0) < MARK_CAP ? last : undefined;
}

export interface MarkRule {
  skillId: string;
  options: Quantities;
  choice: boolean;
  partial: boolean;
  /** 单属性全付：可选择不触发，但不能在库存充足时手填少付。 */
  allOfElement?: boolean;
  perMark: boolean;
  /** 仅在该属性实付达到指定枚数后返还，不能用返还凑齐本次费用。 */
  refund?: { element: string; threshold: number; count: number };
}

export function gradedSpecialHeavy(mark: MarkRule, grade: number): MarkRule {
  if (mark.skillId !== '10101001' || grade < 6) return mark;
  return { ...mark, options: { 风: 2 }, partial: true, refund: { element: '风', threshold: 2, count: 1 } };
}

/** 单句索引只提取数量。是否可花、如何花以及有几个动作窗口由调用方分别判断。 */
const markCache = new Map<string, { produces: Quantities; consumes: Quantities }>();
export function parseMarks(text: string) {
  const cached = markCache.get(text);
  if (cached) return cached;
  const produces: Quantities = {}, consumes: Quantities = {};
  const grant = /(?:添加|获得)\s*\d+\s*枚\s*[火风地木冰水雷光暗]\s*印记(?:\s*(?:与|和|、)\s*\d+\s*枚\s*[火风地木冰水雷光暗]\s*印记)*/g;
  const spend = /消耗\s*(?:至多)?\s*\d+\s*枚\s*[火风地木冰水雷光暗]\s*印记(?:\s*(?:或|与|和|、)\s*(?:至多)?\s*\d+\s*枚\s*[火风地木冰水雷光暗]\s*印记)*/g;
  for (const [pattern, amounts] of [[grant, produces], [spend, consumes]] as const) {
    for (const [clause] of text.matchAll(pattern)) {
      for (const [, count, element] of clause.matchAll(/(\d+)\s*枚\s*([火风地木冰水雷光暗])\s*印记/g)) {
        amounts[element] = (amounts[element] ?? 0) + Number(count);
      }
    }
  }
  const result = { produces, consumes };
  markCache.set(text, result);
  return result;
}

/** 主控编辑器与支援计划共用。一次只读同一条超限语句，不能把另一动作的费用或返还拼进来。 */
export function paymentClauses(skillId: string, description: string) {
  // 艾妮丝正文只写支付，动作数据 697/997/996 和六定弦说明共同确认超限与光真伤。
  const triggers = skillId === '11200213' ? description.matchAll(/消耗1枚光印记或1枚地印记/g)
    : description.matchAll(/消耗[^。；\n]*印记[^。；\n]*超限伤害/g);
  const clauses: { mark: MarkRule; index: number; text: string }[] = [];
  const seen = new Set<string>();
  for (const trigger of triggers) {
    const text = trigger[0], options = parseMarks(text).consumes;
    if (!Object.keys(options).length) continue;
    const mark: MarkRule = { skillId, options, choice: /印记\s*或/.test(text), partial: /消耗\s*至多/.test(text),
      ...(text.includes('单属性的全部印记') ? { allOfElement: true } : {}), perMark: /每消耗\s*1\s*枚印记/.test(text) };
    const key = JSON.stringify(mark);
    if (seen.has(key)) continue;
    seen.add(key);
    clauses.push({ mark, index: trigger.index, text });
  }
  return clauses;
}

/** TDElementFormulaTable 107205：只按本次真正支付的对应元素枚数计倍率。 */
export function markAttack(base: DamageComponent, element: string, count: number): DamageComponent {
  const rule = base.mark!;
  const ratio = markRatio(element) * (rule.perMark ? 1 : count);
  const hits = rule.perMark ? count : 1;
  if (base.element === element && base.ratio === ratio && base.hits === hits) return base;
  return {
    ...base, key: base.key.replace(/:mark:[火风地木冰水雷光暗]$/, `:mark:${element}`),
    name: base.name.replace(`${base.element}印记超限`, `${element}印记超限`),
    label: `${element}印记超限（${count}枚）`, ratio, hits, element, requiredMarks: { [element]: count },
  };
}

/** 手填费用只能在允许的元素中选择；未填费用不能让印记段免费生效。 */
export function markCost(component: DamageComponent, input: Quantities): Quantities {
  const rule = component.mark;
  if (!rule) return input;
  const keys = Object.keys(input).filter(k => input[k] > 0);
  const element = keys.length === 1 && rule.choice && rule.options[keys[0]] ? keys[0] : component.element;
  const maximum = rule.options[element];
  const count = rule.partial && !rule.allOfElement && input[element] > 0 ? Math.min(maximum, input[element]) : maximum;
  return { [element]: count };
}
