import type { SupportAction } from '../optimizer/supportPlan';
import { heavyRoutes } from './derivedHeavy';
import { shieldRoute } from './katalu';
import type { PreparationPolicy } from './preparation';

type Route = SupportAction[];
interface Window {
  member: number;
  grade: number;
  basic: string;
  policy: PreparationPolicy;
  base: Route;
  prefix: Route;
  echo: SupportAction;
  echoes: Route;
  ult: SupportAction;
  tail: Route;
}
type Extension = NonNullable<NonNullable<SupportAction['cast']>['extension']>;
type Branches = (window: Window) => Route[];
const extra = (member: number, skill: string, extension: Extension, gains: SupportAction['gains'] = {}): SupportAction =>
  ({ cast: { member, skill, extension }, gains });

export const budget = (value: number | undefined, max: number) => value === undefined ? max
  : Number.isFinite(value) ? Math.min(max, Math.max(0, Math.floor(value))) : 0;

/** 按原顺序比较从最后一次充能开始、每次紧接一轮的路线，不跨充能囤积许可。 */
function followEchoes({ echoes, prefix, ult, tail }: Window, follow: SupportAction) {
  return echoes.map((_, index) => {
    const actions = echoes.flatMap((a, i) => i < echoes.length - index - 1 ? [a] : [a, follow]);
    return [...prefix, ...actions, ult, ...tail];
  });
}
const wing: Branches = ({ base, grade, policy, echoes, prefix, ult, tail }) => {
  const count = budget(policy.chases, 6) - 3;
  if (grade < 1 || count <= 0 || echoes.length !== 4 || !echoes.slice(1).every((a, i) => a.cast?.chase === i + 1)) return [base];
  return [base, [...prefix, ...echoes, ...echoes.slice(1, count + 1), ult, ...tail]];
};
const charged: Record<string, Branches> = {
  '10800212': window => {
    const { member, base, grade, basic, ult, tail } = window;
    const routes = [base, ...followEchoes(window, extra(member, '10800201', 'waterCharge', { 水: 1 }))];
    if (grade < 4 || !basic.includes('第五段命中敌方时，自身获得1枚水印记')) return routes;
    // 星决后满蓄的产水不能倒借给星决，也不能再算二段的产水。
    const final = extra(member, '10800201', 'waterFinal', { 水: 1 });
    return [...routes, ...routes.map(route => [...route.slice(0, route.indexOf(ult) + 1), final, ...tail])];
  },
  '10100312': window => window.basic.includes('在星鸣技施放后首次施放，可获得1枚火印记')
    ? [window.base, ...followEchoes(window, extra(window.member, '10100301', 'fireworkChain', { 火: 1 }))] : [window.base],
};

/** 单个星鸣窗口。默认路线先入列；分支顺序也是评分相同情况下的稳定选择顺序。 */
const single: Record<string, Branches> = {
  '10700312': ({ base, grade, basic }) => heavyRoutes(base, '107003', grade, basic),
  '11200112': ({ base, grade, basic }) => heavyRoutes(base, '112001', grade, basic),
  '10900212': ({ base, basic, member, prefix, echo, ult, tail }) => {
    if (prefix[0]?.cast?.skill !== '10900221' || !basic.includes('普攻第六段使自身获得「勇毅」效果') || !basic.includes('命中敌方后，可获得1枚水印记')) return [base];
    const finish = extra(member, '10900201', 'summerFinish', { 水: 1 });
    const spear = extra(member, '10900201', 'summerSpear');
    return [base, [...prefix, finish, echo, ult, ...tail], [...prefix, echo, ult, spear, ...tail], [...prefix, finish, echo, ult, spear, ...tail]];
  },
  '10100812': ({ base, basic, member, prefix, echo, ult, tail }) => basic.includes('至多四段的强化重击')
    ? [base, [...prefix, echo, ult, extra(member, '10100801', 'balanceChain'), ...tail]] : [base],
  '10300212': ({ base, basic, member, prefix, echo, ult, tail }) => basic.includes('施放重击后，获得1枚火印记')
    ? [base, [...prefix, extra(member, '10300201', 'reload', { 火: 1 }), echo, ult, ...tail]] : [base],
  '10800512': ({ base, policy, prefix, echo, ult, tail }) => {
    const specified = policy.supportFacts?.['108005']?.shieldBeforeEcho;
    const withShield = [...prefix, ...shieldRoute(echo, specified ?? 'ultimate', ult), ...tail];
    return specified ? [withShield] : [base, withShield];
  },
  '19900812': ({ base, member, prefix, echo, ult, tail }) => [base, [...prefix, ult, echo, ...tail],
    [...prefix, ult, echo, extra(member, '19900812', 'mapleFollow', { 光: 1 }), ...tail]],
  '10700212': ({ base, member, grade, prefix, echo, ult, tail }) => {
    const heavy = extra(member, '10700201', 'thorns');
    const routes = [base, [...prefix, echo, ult, heavy, ...tail]];
    if (grade >= 1) routes.push([...prefix, echo, heavy, ult, heavy, ...tail]);
    return routes;
  },
  '11200212': ({ base, member, grade, prefix, echo, ult, tail }) => grade >= 2
    ? [base, [...prefix, echo, extra(member, '11200201', 'lightHeavy'), ult, ...tail]] : [base],
  '10800312': ({ base, member, prefix, echo, ult, tail }) => {
    const shot = extra(member, '10800301', 'electricCharge', { 雷: 1 });
    return [base, [...prefix, echo, ult, shot, ...tail], [...prefix, echo, shot, ult, ...tail], [...prefix, echo, shot, ult, shot, ...tail]];
  },
  '10100712': ({ base, member, prefix, echo, ult, tail }) => [base, [...prefix, extra(member, '10100701', 'basicChain'),
    extra(member, '10100701', 'enhanceEcho'), { ...echo, gains: { 地: 2 } }, ult, ...tail]],
  '19900112': ({ base, member, prefix, echo, basic, ult, tail }) => {
    if (!basic.includes('第四/五段普攻后长按攻击键，可派生重击')) return [base];
    return [base, ...(['travelerFourth', 'travelerFifth'] as const).map(stage => [...prefix, echo,
      extra(member, '19900101', stage), extra(member, '19900101', 'travelerHeavy'), ult, ...tail])];
  },
  '19900312': ({ base, member, prefix, echo, ult, tail }) => {
    const hit = extra(member, '19900301', 'charged');
    hit.choice = { member, skill: '19900301', required: true, options: { 地: 1 } };
    return [base, [...prefix, echo, hit, ult, ...tail], [...prefix, echo, ult, hit, ...tail], [...prefix, echo, hit, ult, hit, ...tail]];
  },
};

/** 只在同一成员的一次入场内展开；显式反击盾是输入事实而非可省略的优化分支。 */
export function actionRoutes(base: Route, policy: PreparationPolicy, grade = 0, basic = ''): Route[] {
  const start = base.findIndex(a => a.cast?.skill.endsWith('12'));
  const end = base.findIndex(a => a.cast?.skill.endsWith('13'));
  if (start < 0 || end <= start) return [base];
  const echo = base[start], ult = base[end], { member, skill } = echo.cast!;
  if (policy.alternate === false && !(skill === '10800512' && policy.supportFacts?.['108005']?.shieldBeforeEcho)) return [base];
  if (ult.cast?.skill !== skill.slice(0, 6) + '13' || base.some(a => a.cast && a.cast.member !== member)) return [base];
  const echoes = base.slice(start, end);
  const rule = skill === '11100112' ? wing : charged[skill] ?? (echoes.length === 1 ? single[skill] : undefined);
  if (!rule || (rule !== wing && echoes.some(a => a.cast?.skill !== skill))) return [base];
  return rule({ base, member, grade, basic, policy, echo, echoes, ult, prefix: base.slice(0, start), tail: base.slice(end + 1) });
}
