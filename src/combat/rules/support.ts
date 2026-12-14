import type { HeroData } from '../../logic/loadout';
import type { PlannedCast } from '../../logic/team';
import type { SupportPayment } from '../optimizer/supportPlan';
import type { LayerInput } from '../../logic/layers';
import type { TeamMods } from '../../logic/damage';
import type { EffectAmount } from '../../logic/effects';
import { resolveAmount } from '../../logic/effects';
import { supportHealCount } from '../formulas/healing';

/** 两种动作同用普攻等级；负数参数 107002294/297 是减防的旁证，不能当作攻击。 */
export function thornReduction(text: string) {
  const value = Number(/「荆棘」效果，使敌方防御力降低([\d.]+)%/.exec(text)?.[1]);
  if (!Number.isFinite(value) || value <= 0 || value > 100) throw Error('米砂荆棘倍率缺失或超出范围');
  return value;
}

/** 支援提供的固定加成是否读取来源装备。选装、复搜和上下文缓存都要使用同一条件。 */
export function sharesPanel(id: string, grade: number) {
  return (id === '108005' && grade < 6) || (id === '199008' && grade >= 2);
}

interface SupportScale {
  attributes: readonly string[];
  amount: EffectAmount;
  upgrade?: { grade: number; extra: number };
}

// 按技能正文的「基础生命值上限」使用来源白值，不借主控面板。连续缩放仍待实测取整。
// 107002266/267 与 107002284/285 参数 B、H 分别是 3200/1600、4800/3200。
const healthScale = (base: number, per: number, cap: number): EffectAmount => ({
  base, cap, scale: { attribute: '5', basis: 'sourceBase', per, gain: 100 },
});
const scales: Record<string, SupportScale> = {
  '10700213': { attributes: ['53', '55'], amount: healthScale(1600, 1000, 3200), upgrade: { grade: 4, extra: 1600 } },
  '10700261': { attributes: ['53', '55'], amount: healthScale(400, 4000, 800) },
  '10800212': { attributes: ['7'], amount: healthScale(1000, 1600, 2000) },
  '10800261': { attributes: ['8'], amount: healthScale(1500, 1000, 3000), upgrade: { grade: 6, extra: 3000 } },
};

export function scaleSupport(skillId: string, attributes: Record<string, number>, hero: HeroData, level: number, grade: number, stacks = 1) {
  const rule = scales[skillId];
  if (!rule || !rule.attributes.some(id => attributes[id])) return;
  const base = hero.base[Math.min(hero.base.length, Math.max(1, level)) - 1]?.['5'];
  if (base == null) return;
  const hp = hero.grades.reduce((n, g) => n + (g.grade <= grade ? g.attributes['5'] ?? 0 : 0), base);
  const amount = resolveAmount(rule.amount, { sourceBase: { '5': hp }, sourceTotal: {} });
  if (amount === null) return;
  const extra = rule.upgrade && grade >= rule.upgrade.grade ? rule.upgrade.extra : 0;
  // 育树之风先对每层的来源缩放封顶，再乘已拾取层数。
  for (const id of rule.attributes) if (attributes[id]) attributes[id] = (amount + extra) * stacks;
}

// 101014153/154 的 A=4167、B=1000/2000、H=500/1500 与正文的 1%/240 和六定弦吻合。
export function coffinBonus(hero: HeroData, level: number, grade: number) {
  const base = hero.base[Math.min(hero.base.length, Math.max(1, level)) - 1]?.['229'] ?? 0;
  const strength = hero.grades.reduce((n, g) => n + (g.grade <= grade ? g.attributes['229'] ?? 0 : 0), base);
  return Math.min(10, 5 + strength / 240) + (grade >= 6 ? 10 : 0);
}

// 定弦额外产出必须同时进入准备账本和来源说明。只处理默认动作里确实存在的触发。
const extraMarks: Record<string, [number, string, number]> = {
  '10100713': [6, '地', 1], '10101021': [2, '风', 1], '10101013': [4, '光', 1],
  '10101412': [4, '冰', 1], '10700112': [1, '风', 1], '10800112': [2, '风', 1], '19900321': [2, '地', 2],
};
export function echoCharges(skill: string, grade: number, text: string) {
  if (skill === '10100312' && grade >= 2) return 2;
  return (skill === '10800212' || skill === '10900112') && text.includes('星鸣技可充能2次') ? 2 : 1;
}
export function gradedCasts(plan: PlannedCast[], grade: number): PlannedCast[] {
  const graded = !grade ? plan : plan.map(cast => {
    if (cast.id === '10100312' && grade >= 2 && cast.times === 1) {
      return { ...cast, times: 2, produces: { 火: 2 }, text: `${cast.text}\n定弦2：星鸣技可充能2次。` };
    }
    const rule = extraMarks[cast.id ?? ''];
    if (!rule || grade < rule[0]) return cast;
    const [threshold, el, count] = rule;
    return { ...cast, produces: { ...cast.produces, [el]: (cast.produces[el] ?? 0) + count },
      text: `${cast.text}\n定弦${threshold}：额外获得${count}枚${el}印记。` };
  });
  // 星鸣各充能有独立的到账、溢出和派生窗口。teammateCasts 中的产印是所有施放之和，
  // 这里只拆已核对的逐次产出，不把一次施放的多段命中或星决刷新当作额外充能。
  return graded.flatMap(cast => {
    if (cast.times !== 2 || echoCharges(cast.id ?? '', grade, cast.text) !== 2) return [cast];
    const produces = Object.fromEntries(Object.entries(cast.produces).map(([el, total]) => [el, total / cast.times]));
    return [1, 2].map(charge => ({ ...cast, title: `${cast.title} · 第${charge}次`, charge, times: 1, produces }));
  });
}

/** 额外操作的实际增益由选中路线单独结算。不能从默认技能正文预付，条件消耗仅解锁本次技能。 */
export function supportSkillText(id: string, text: string, paid: boolean, casts: readonly PlannedCast[], waitForHeal = true) {
  if (['10100361', '10100761', '19900361', '19900861', '10800522'].includes(id)) return '';
  if (id === '10800512' && !paid) return '';
  // 已破架势不等于本次星决命中后的12秒内发生了新的破坏事件。
  if (id === '11200113') text = text.split('星决技命中敌方后，如12秒内破坏敌方架势')[0];
  if (id === '10800261' && (!waitForHeal || !casts.some(c => c.id === '10800222'))) return '';
  if (id === '19900161' && !casts.some(c => c.id === '19900112')) return '';
  if (id === '10800361' && !casts.some(c => c.id === '10800312')) return '';
  if (id === '10800361' || id === '10800313') text = text.replace(/自身(?=[^。]*切换主控角色时可继承)/g, '主控角色');
  return text.split(/[。；\n]/).filter(line => !line.includes('施放派生重击后') && (paid || !/消耗[^。；\n]{0,14}印记/.test(line))).join('。');
}

interface SupportBonus {
  skill: string;
  grade: number;
  attributes?: Record<string, number>;
  mods?: TeamMods;
  needs?: 'heal' | 'summon' | 'payment';
}

// 仅处理默认支援计划实际包含的施放。改写既有技能的「提高至」不能作为加算项再次加入。
const rules: SupportBonus[] = [
  { skill: '10100313', grade: 6, attributes: { '52': 1600 } },
  { skill: '10100812', grade: 1, mods: { defenseReduction: 20 } },
  { skill: '10800213', grade: 6, needs: 'summon', mods: { defenseReduction: 20 } },
  { skill: '10101412', grade: 2, attributes: { '231': 1500 } },
  { skill: '10101422', grade: 6, mods: { defenseReduction: 4 } },
  { skill: '10200122', grade: 2, attributes: { '53': 1500 } },
  { skill: '10700213', grade: 6, needs: 'heal', attributes: { '53': 400, '55': 400 } },
  { skill: '11100113', grade: 6, needs: 'payment' },
  { skill: '11200113', grade: 6, needs: 'payment', attributes: { '7': 800, '8': 1600 } },
  { skill: '19900313', grade: 6, needs: 'payment', attributes: { '1001': 500 } },
  { skill: '19900822', grade: 4, mods: { vulnerabilityElement: { 光: 8 } } },
  { skill: '10800322', grade: 2, mods: { vulnerabilityElement: { 雷: 15 } } },
  { skill: '10700313', grade: 6, attributes: { '127': 1800 } },
  { skill: '10800212', grade: 1, needs: 'summon', attributes: { '8': 2000 } },
  { skill: '11100113', grade: 4, mods: { vulnerability: 15 } },
  { skill: '11200201', grade: 2, mods: { vulnerabilityElement: { 光: 8 } } },
  { skill: '11200212', grade: 4, needs: 'heal', attributes: { '127': 1000 } },
  { skill: '19900113', grade: 6, mods: { allElement: 15 } },
  { skill: '19900812', grade: 6, attributes: { '1229': 600 } },
];

export function supportGrades(hero: HeroData, grade: number, casts: readonly { id?: string }[], facts: LayerInput, payments: SupportPayment[] = []) {
  const out: (SupportBonus & { source: HeroData['grades'][number] })[] = [];
  for (const rule of rules) {
    if (rule.grade > grade || !casts.some(cast => cast.id === rule.skill)) continue;
    const source = hero.grades.find(g => g.grade === rule.grade);
    if (!source) continue;
    const paid = payments.filter(p => p.skill === rule.skill || (rule.skill === '11100113' && p.skill === '11100101')
      || (rule.skill === '19900313' && p.skill === '19900301'));
    if (rule.needs === 'payment' ? !paid.length : rule.needs && !facts.kit?.[rule.needs]) continue;
    if (rule.skill === '10100313' && !casts.some(c => c.id === '10100312')) continue;
    if (rule.skill === '11200201' && !casts.some((c, i) => c.id === rule.skill && casts[i - 1]?.id === '11200212')) continue;
    const bonus = { ...rule, source };
    if (rule.skill === '19900313') bonus.attributes = { 1001: Math.min(3, paid.length) * 500 };
    if (rule.skill === '19900812') bonus.attributes = { 1229: 600 * Math.min(2, casts.filter(c => c.id === rule.skill).length) };
    if (rule.skill === '11100113' && rule.grade === 6) {
      // 星决支付两枚只打一击；两次独立追击付费则各打一击，分元素计层。
      const vulnerabilityElement: Record<string, number> = {};
      for (const { element } of paid) vulnerabilityElement[element] = Math.min(20, (vulnerabilityElement[element] ?? 0) + 4);
      bonus.mods = { vulnerabilityElement };
    }
    if (rule.skill === '10700213') {
      // 全中准备假设：星决逐击配对治疗窗，离场星携四次。同一效果最多六层。
      const count = Math.min(6, casts.reduce((n, c) => n + supportHealCount(c.id ?? ''), 0));
      bonus.attributes = { '53': 400 * count, '55': 400 * count };
    }
    out.push(bonus);
  }
  return out;
}
