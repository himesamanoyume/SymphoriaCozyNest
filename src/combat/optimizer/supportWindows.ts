import { TEAM_SCOPE } from '../../logic/team';
import { soulProfessionMatches, soulSkillText, type SoulessenceData } from '../../logic/soulessence';
import type { TeamMemberState } from '../contracts';
import { PROFESSION_NAMES, type EquipSet } from '../../logic/loadout';
import { supportGearIds } from '../rules/supportGear';
import { gradedSpecialHeavy, paymentClauses } from '../rules/marks';
import { supportChoice } from '../rules/paymentWindow';
import { extendSupport, type SupportAction, type SupportPlan } from './supportPlan';

/** 涂山小玉只排一轮普通五段。普五和星鸣各可接一次特殊重击，合计至多80缘结值；
 * 不靠重复长按刷满100点。星决直接进入结缘，不额外产风，之后只接强化特殊重击。 */
export function bondWindows(base: SupportAction[], basic: string, grade: number): SupportAction[][][] {
  const clauses = paymentClauses('10101001', basic);
  if (!basic.includes('普攻第五段命中敌方时，获得1枚风印记') || !basic.includes('在普攻最后一段、星鸣技后长按攻击键')
    || !basic.includes('在普攻最后一段、星鸣技、星决技后') || clauses.length !== 1 || clauses[0].mark.options.风 !== 1) {
    throw Error('涂山小玉支援派生前置或费用变化');
  }
  const mark = gradedSpecialHeavy(clauses[0].mark, grade);
  return base.map(action => {
    const origin = action.cast;
    if (!origin) return [[action]];
    const { member, skill } = origin;
    const heavy: SupportAction = { cast: { member, skill: '10101001', extension: skill === '10101013' ? 'bondedHeavy' : 'specialHeavy' },
      gains: {}, choice: supportChoice(member, mark) };
    if (skill === '10101021') {
      const chain: SupportAction = { cast: { member, skill: '10101001', extension: 'bondBasics' }, gains: { 风: 1 } };
      return [[action], [action, chain], [action, chain, heavy]];
    }
    return skill === '10101012' || skill === '10101013' ? [[action], [action, heavy]] : [[action]];
  });
}

/** 入场、星鸣和星决各获得一次炽腾；只在星鸣后安排一轮五段普攻。
 * 第五段付款只刷新已有许可，不叠第二次。前一次派生若已用掉，则不再倒借普五的付款。 */
export function igniteWindows(base: SupportAction[], basic: string): SupportAction[][][] {
  const clauses = paymentClauses('10800101', basic);
  if (clauses.length !== 1 || clauses[0].mark.options.火 !== 1 || basic.split('消耗1枚火印记，造成1次超限伤害').length !== 3
    || !basic.includes('第五段攻击命中敌方时，可消耗1枚火印记')
    || !basic.includes('可触发1次派生重击') || !basic.includes('派生重击过程中每击均会治疗自身')) throw Error('忒拉拉派生或费用变化');
  return base.map(action => {
    const origin = action.cast;
    if (!origin || !['10800121', '10800112', '10800113'].includes(origin.skill)) return [[action]];
    const { member, skill } = origin;
    const choice = supportChoice(member, clauses[0].mark);
    const heavy: SupportAction = { cast: { member, skill: '10800101', extension: 'igniteHeavy' }, gains: {}, choice };
    if (skill !== '10800112') return [[action], [action, heavy]];
    const chain: SupportAction = { cast: { member, skill: '10800101', extension: 'tigerBasics' }, gains: {}, choice };
    return [[action], [action, heavy], [action, chain], [action, chain, heavy]];
  });
}

/** 星决后只开一轮强化普攻。先核本人实付与补弹，再按摧锋上限安排最少施放；
 * 不等待下一次产火，不按无限弹药持续秒数推算额外攻击。未分配到弹药的分支保留原动作。 */
export function rubyFollow(plans: SupportPlan[], member: number, grade: number) {
  const expanded = [...plans];
  for (const plan of plans) {
    const steps = plan.steps;
    if (!steps?.length) continue;
    const last = steps[steps.length - 1];
    if (last.member !== member || last.skill !== '10300213') continue;
    const paid = plan.payments.some(p => p.member === member && p.count > 0);
    const reload = Number(steps.some(s => s.member === member && s.extension === 'reload'));
    const entered = steps.some(s => s.member === member && s.skill === '10300221');
    const first = (paid || entered) && grade >= 1 ? 7 : 1;
    const times = Math.min(6 - reload, paid ? 12 : reload, 13 - first);
    if (!times) continue;
    const burst = { first, last: first + times - 1 };
    expanded.push(...extendSupport([plan], [{ cast: { member, skill: '10300201', extension: 'rubyBurst', burst }, gains: {} }]));
  }
  return expanded;
}

interface WindowEffects { basic: boolean; spend: boolean }

// 这些支援连段的个人状态不交接，当前合法团队装备只观察摧锋次数、是否实付和印记种类。
// 未经审核的新团队效果走完整展开，避免静默套用旧等价类。
const independent = new Set(['19998209', '19998211', '19998221', '19998225',
  '1900930', '1900790', '1900770', '1900760', '1900780', '1901280']);
export function windowEffects(member: TeamMemberState, sets: Iterable<{ set: EquipSet; count: number }>, profession: string, souls?: SoulessenceData | null) {
  let basic = false, spend = false;
  for (const { set, count } of sets) for (const effect of set.effects) {
    if (effect.pieces > count || independent.has(effect.id)) continue;
    if (effect.id === '19998213') basic = true;
    else if (supportGearIds.has(effect.id) || TEAM_SCOPE.test(effect.description) || effect.description.includes('受治疗角色')) return;
  }
  if (member.soul) {
    const item = souls?.items[member.soul.id];
    if (!item) return;
    if (item.skill && soulProfessionMatches(item, PROFESSION_NAMES[profession])) {
      const id = item.skill.id;
      if (id === '1901160') spend = true;
      else if (!independent.has(id) && (supportGearIds.has(id) || TEAM_SCOPE.test(soulSkillText(item, member.soul.star)))) return;
    }
  }
  return { basic, spend };
}

/** 每个前缀独立比较，不能合并另一成员的付款、奇波或继承。每个窗口边界后，下一步不再读取
 * 上个窗口的形态。保留首条完整账本而不是拼接不同路线的收益；个人蓄能不授权额外施放。 */
export function windowPlans(prefix: SupportPlan, windows: SupportAction[][][], effects?: WindowEffects) {
  let plans = [prefix];
  const start = prefix.steps?.length ?? 0;
  for (const options of windows) {
    const expanded = plans.flatMap(plan => options.flatMap(actions => extendSupport([plan], actions)));
    if (!effects) { plans = expanded; continue; }
    const seen = new Set<string>();
    plans = expanded.filter(p => {
      let basics = 0;
      const gained = new Set<string>(), steps = p.steps!;
      for (let i = start; i < steps.length; i++) {
        const step = steps[i];
        if (step.extension) basics += step.extension === 'bondBasics' || step.extension === 'tigerBasics' ? 5 : 1;
        for (const el of Object.keys(step.gained)) gained.add(el);
        for (const el of Object.keys(step.later)) gained.add(el);
      }
      const paid = effects.spend && p.payments.length > prefix.payments.length;
      const key = JSON.stringify([p.opening, p.lastMark, [...gained], effects.basic ? Math.min(6, basics) : 0, paid]);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
  return plans;
}
