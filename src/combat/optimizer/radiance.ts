import type { PlannedCast } from '../../logic/team';
import { paymentClauses } from '../rules/marks';
import { supportChoice } from '../rules/paymentWindow';
import type { SupportAction } from './supportPlan';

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
    const { member, skill } = origin;
    const text = (skill === '10900121' ? casts.find(c => c.id === '10900112') : casts[i])?.text ?? '';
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
