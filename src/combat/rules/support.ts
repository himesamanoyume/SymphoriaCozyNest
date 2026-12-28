import type { HeroData } from '../../logic/loadout';
import type { PlannedCast } from '../../logic/team';
import type { SupportPayment } from '../optimizer/supportPlan';
import type { TeamMods } from '../../logic/damage';
import type { EffectAmount } from '../../logic/effects';
import { resolveAmount } from '../../logic/effects';
import { supportHealCount } from '../formulas/healing';
import { echoCharges } from './echo';
import { propertyProfiles } from '../../data/combatRules';

// 199001217 / 199001267 的嵌套属性数组逐项修改61至70，含无属性。
export function travelerResistance(grade:number):TeamMods {
  return {resistanceReduction:Object.fromEntries([...'无火风地木冰水雷光暗'].map(el=>[el,grade>=4?20:10]))};
}

/** 两种动作同用普攻等级；负数参数 107002294/297 是减防的旁证，不能当作攻击。 */
export function thornReduction(text: string) {
  const value = Number(/「荆棘」效果，使敌方防御力降低([\d.]+)%/.exec(text)?.[1]);
  if (!Number.isFinite(value) || value <= 0 || value > 100) throw Error('米砂荆棘倍率缺失或超出范围');
  return value;
}

/** 支援提供的固定加成是否读取来源装备。选装、复搜和上下文缓存都要使用同一条件。 */
export function sharesPanel(id: string, grade: number) {
  return usesFormulaBase(id) || (id === '108005' && grade < 6) || (id === '199008' && grade >= 2);
}
export function usesFormulaBase(id:string) {return id==='108002'||id==='107002'||id==='101014';}

interface SupportScale {
  attributes: readonly string[];
  amount: EffectAmount;
  upgrade?: { grade: number; amount: EffectAmount };
}

// 第四槽按来源常驻面板估算；没有配装输入时退回等级与定弦。育树之风仅有正文，保留原口径。
// 2063：min(B, source.MAXHP[4] × A / 10000 + H)。十二档缩放参数相同。
function healthScale(element:number):EffectAmount {
  const [gain,cap,base]=propertyProfiles[element].levels[1];
  return {base,cap,scale:{attribute:'5',basis:'sourceBase',per:10000,gain}};
}
const scales: Record<string, SupportScale> = {
  '10700213': { attributes: ['53', '55'], amount: healthScale(107002266), upgrade: { grade: 4, amount: healthScale(107002284) } },
  '10700261': { attributes: ['53', '55'], amount: {base:400,cap:800,scale:{attribute:'5',basis:'sourceBase',per:4000,gain:100}} },
  '10800212': { attributes: ['7'], amount: healthScale(108002158) },
  '10800261': { attributes: ['8'], amount: healthScale(108002118), upgrade: { grade: 6, amount: healthScale(480066002) } },
};

export function scaleSupport(skillId: string, hero: HeroData, level: number, grade: number, stacks = 1, panel?:Record<string,number>): Record<string, number> {
  const rule = scales[skillId];
  const base = hero.base[Math.min(hero.base.length, Math.max(1, level)) - 1]?.['5'];
  if (!rule || base == null) throw Error(`支援技能缺少成长参数 ${skillId} Lv${level}`);
  const hp = hero.grades.reduce((n, g) => n + (g.grade <= grade ? g.attributes['5'] ?? 0 : 0), base);
  const scaled=rule.upgrade && grade>=rule.upgrade.grade ? rule.upgrade.amount : rule.amount;
  const amount = resolveAmount(scaled, { sourceBase: { '5': skillId==='10700261'?hp:panel?.[5]??hp }, sourceTotal: {} });
  if (amount === null) throw Error(`支援技能来源数值无效 ${skillId} Lv${level}`);
  // 育树之风先对每层的来源缩放封顶，再乘已拾取层数。
  return Object.fromEntries(rule.attributes.map(id => [id, amount * stacks]));
}

// 101014153/154 的 A=4167、B=1000/2000、H=500/1500 与正文的 1%/240 和六定弦吻合。
export function coffinBonus(hero: HeroData, level: number, grade: number,panel?:Record<string,number>) {
  const base = hero.base[Math.min(hero.base.length, Math.max(1, level)) - 1]?.['229'] ?? 0;
  const strength = hero.grades.reduce((n, g) => n + (g.grade <= grade ? g.attributes['229'] ?? 0 : 0), base);
  const [a,b,h]=propertyProfiles[grade>=6?101014154:101014153].levels[1];
  return Math.min(b,(panel?.[229]??strength)*a/10000+h)/100;
}

// 定弦额外产出必须同时进入准备账本和来源说明。只处理默认动作里确实存在的触发。
const extraMarks: Record<string, [number, string, number]> = {
  '10100713': [6, '地', 1], '10101021': [2, '风', 1], '10101013': [4, '光', 1],
  '10101412': [4, '冰', 1], '10700112': [1, '风', 1], '10800112': [2, '风', 1], '19900321': [2, '地', 2],
};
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
    if (cast.times !== 2 || echoCharges(cast.id ?? '', grade) !== 2) return [cast];
    const produces = Object.fromEntries(Object.entries(cast.produces).map(([el, total]) => [el, total / cast.times]));
    return [1, 2].map(charge => ({ ...cast, title: `${cast.title} · 第${charge}次`, charge, times: 1, produces }));
  });
}

interface SupportBonus {
  skill: string;
  grade: number;
  alternate?: readonly string[];
  attributes?: Record<string, number>;
  mods?: TeamMods;
  needs?: 'heal' | 'payment';
}

// 只列额外提供的全队或目标效果。改写既有技能的「提高至」不能作为加算项再次加入。
// 璐璐卡以星鸣召唤智慧之灵、星决勇气之灵降临全中估算，不能由其他召唤或入场替代。
export const supportGradeRules: readonly SupportBonus[] = [
  { skill: '10100313', grade: 6, attributes: { '52': 1600 } },
  { skill: '10100812', grade: 1, mods: { defenseReduction: 20 } },
  { skill: '10800213', grade: 6, mods: { defenseReduction: 20 } },
  { skill: '10101412', grade: 2, attributes: { '231': 1500 } },
  { skill: '10101422', grade: 6, mods: { defenseReduction: 4 } },
  { skill: '10200122', grade: 2, attributes: { '53': 1500 } },
  { skill: '10700213', alternate: ['10700222'], grade: 6, needs: 'heal', attributes: { '53': 400, '55': 400 } },
  { skill: '11100113', alternate: ['11100101'], grade: 6, needs: 'payment' },
  { skill: '11200113', grade: 6, needs: 'payment', attributes: { '7': 800, '8': 1600 } },
  { skill: '19900313', alternate: ['19900301'], grade: 6, needs: 'payment', attributes: { '1001': 500 } },
  { skill: '19900822', grade: 4, mods: { resistanceReduction: { 光: 8 } } },
  { skill: '10800322', grade: 2, mods: { resistanceReduction: { 雷: 15 } } },
  { skill: '10700313', alternate: ['10700301'], grade: 6, attributes: { '127': 1800 } },
  { skill: '10800212', grade: 1, attributes: { '8': 2000 } },
  { skill: '11100113', grade: 4, mods: { mitigationReduction: 15 } },
  { skill: '11200201', grade: 2, mods: { resistanceReduction: { 光: 8 } } },
  { skill: '11200212', alternate: ['11200201', '11200213'], grade: 4, needs: 'heal', attributes: { '127': 1000 } },
  { skill: '19900113', grade: 6, mods: { allElement: 15 } },
  { skill: '19900812', grade: 6, attributes: { '1229': 600 } },
];

export function supportGrades(hero: HeroData, grade: number, casts: readonly PlannedCast[],
  skillHeals?: Record<string, number>, payments: readonly SupportPayment[] = []) {
  const out: (SupportBonus & { source: HeroData['grades'][number]; stacks: number })[] = [];
  for (const rule of supportGradeRules) {
    if (rule.grade > grade || !rule.skill.startsWith(hero.id)) continue;
    const source = hero.grades.find(g => g.grade === rule.grade);
    if (!source) continue;
    const matches = (skill: string) => skill === rule.skill || !!rule.alternate?.includes(skill);
    let stacks = 1, mods = rule.mods;
    if (rule.needs === 'payment') {
      // 追击单列，不在 casts 中。只认本人的实付，每次超限按一击而不是付款枚数计。
      const paid = payments.filter(p => p.count > 0 && matches(p.skill));
      if (!paid.length) continue;
      if (rule.skill === '19900313') stacks = Math.min(3, paid.length);
      if (rule.skill === '11100113') {
        const resistanceReduction: Record<string, number> = {};
        for (const { element } of paid) resistanceReduction[element] = Math.min(20, (resistanceReduction[element] ?? 0) + 4);
        mods = { resistanceReduction };
        stacks = Math.max(...Object.values(resistanceReduction)) / 4;
      }
    } else {
      const selected = casts.filter(c => c.id && matches(c.id));
      if (!selected.length) continue;
      if (rule.needs === 'heal') {
        // 旧预览没有步骤；实轴空表不能再从说明文字补治疗，也不计入其他技能和装备。
        const heals = skillHeals ? Object.entries(skillHeals).reduce((n, [skill, count]) => n + (matches(skill) ? count : 0), 0)
          : selected.reduce((n, c) => n + supportHealCount(c.id!), 0);
        if (!heals) continue;
        if (rule.skill === '10700213') stacks = Math.min(6, heals);
      }
      if (rule.skill === '10100313' && !casts.some((c, i) => c.id === rule.skill && casts.slice(0, i).some(c => c.id === '10100312'))) continue;
      if (rule.skill === '11200201' && !casts.some((c, i) => c.id === rule.skill && c.kind === '重击' && casts[i - 1]?.id === '11200212')) continue;
      if (rule.skill === '19900812') stacks = Math.min(2, selected.length);
    }
    const attributes = rule.attributes && stacks > 1
      ? Object.fromEntries(Object.entries(rule.attributes).map(([id, bp]) => [id, bp * stacks])) : rule.attributes;
    out.push({ ...rule, source, stacks, attributes, mods });
  }
  return out;
}
