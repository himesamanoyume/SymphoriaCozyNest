import { TEAM_SCOPE, type PlannedCast } from '../../logic/team';
import type { SoulessenceData } from '../../logic/soulessence';
import { soulProfessionMatches, soulSkillText } from '../../logic/soulessence';
import type { TeamMemberState } from '../../logic/teamSolve';
import type { EquipSet } from '../../logic/loadout';
import { supportGearIds } from '../rules/supportGear';
import { paymentClauses } from '../rules/marks';
import { supportChoice } from '../rules/paymentWindow';
import { extendSupport, type SupportAction, type SupportPlan } from './supportPlan';

// 入场和两次充能各开一个独立窗口。只读本体的追击条款，不引用完美招架或借用另一追击的原生倍率。
export function radianceWindows(base: SupportAction[], casts: PlannedCast[], basic: string) {
  function cost(member: number, skill: string, text: string) {
    const clauses = paymentClauses(skill, text);
    const mark = clauses[0]?.mark;
    if (clauses.length !== 1 || mark.partial || mark.options.雷 !== 1 || Object.keys(mark.options).length !== 1) {
      throw Error(`末音派生费用变化 ${skill}`);
    }
    return supportChoice(member, mark);
  }
  return base.map((action, i): SupportAction[][] => {
    const origin = action.cast;
    if (!origin || !['10900121', '10900112'].includes(origin.skill)) return [[action]];
    const { member, skill } = origin, text = casts[i]?.text ?? '';
    if (casts[i]?.id !== skill || !text.includes('可派生追击') || !text.includes('获得「璀璨」效果')
      || !text.includes('追击后可派生普攻第四段') || !basic.includes('第四段攻击命中后，可消耗1枚雷印记')
      || !basic.includes('第五段攻击命中后，获得1枚雷印记')) throw Error(`末音追击窗口变化 ${skill}`);
    const chase: SupportAction = { cast: { member, skill, chase: 1 }, gains: {}, choice: cost(member, skill, text) };
    const fourth: SupportAction = { cast: { member, skill: '10900101', extension: 'radiantFourth' }, gains: {},
      choice: cost(member, '10900101', basic) };
    const fifth: SupportAction = { cast: { member, skill: '10900101', extension: 'radiantFifth' }, gains: { 雷: 1 } };
    return [[action], [action, chase], [action, chase, fourth], [action, chase, fourth, fifth]];
  });
}

export interface RadianceEffects { basic: boolean; spend: boolean }

// 按实际穿戴决定哪些事实能影响评分。未经审核的团队条款走全展开，不允许新装备静默套用旧等价类。
const independent = new Set(['19998209', '19998211', '19998221', '19998225',
  '1900930', '1900790', '1900770', '1900760', '1900780', '1901280']);
export function radianceEffects(member: TeamMemberState, sets: Iterable<{ set: EquipSet; count: number }>, souls?: SoulessenceData | null) {
  let basic = false, spend = false;
  for (const { set, count } of sets) for (const effect of set.effects) {
    if (effect.pieces > count || independent.has(effect.id)) continue;
    if (effect.id === '19998213') basic = true;
    else if (supportGearIds.has(effect.id) || TEAM_SCOPE.test(effect.description) || effect.description.includes('受治疗角色')) return;
  }
  if (member.soul) {
    const item = souls?.items[member.soul.id];
    if (!item) return;
    if (item.skill && soulProfessionMatches(item, '猛攻')) {
      const id = item.skill.id;
      if (id === '1901160') spend = true;
      else if (!independent.has(id) && (supportGearIds.has(id) || TEAM_SCOPE.test(soulSkillText(item, member.soul.star)))) return;
    }
  }
  return { basic, spend };
}

/** 对同一前缀逐窗展开。末音的定弦与璀璨只影响自己，未计分的个人回能也不授权新施放。
 * 已核对的全队效果只观察普攻次数、是否付款和雷是否到账。保留等价类首条完整动作及实付账，
 * 不拼接不同路线的收益。未核对的装备不传 effects，执行全部分支。 */
export function radiancePlans(prefix: SupportPlan, windows: SupportAction[][][], effects?: RadianceEffects) {
  let plans = [prefix];
  const start = prefix.steps?.length ?? 0;
  for (const options of windows) {
    const expanded = plans.flatMap(plan => options.flatMap(actions => extendSupport([plan], actions)));
    if (!effects) { plans = expanded; continue; }
    const seen = new Set<string>();
    plans = expanded.filter(p => {
      let basics = 0, gained = false;
      const steps = p.steps!;
      for (let i = start; i < steps.length; i++) {
        if (steps[i].skill === '10900101') basics++;
        if (steps[i].gained.雷) gained = true;
      }
      const paid = effects.spend && p.payments.length > prefix.payments.length;
      const key = `${JSON.stringify(p.opening)}:${p.lastMark ?? ''}:${gained}:${effects.basic ? basics : 0}:${paid}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
  return plans;
}
