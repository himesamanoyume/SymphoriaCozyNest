import { evaluateAxis, type AxisEntry, type AxisResult } from '../../logic/axis';
import type { StatsResult } from '../../logic/stats';
import type { TeamMods, TargetProfile } from '../../logic/damage';
import type { SupportPlan } from '../optimizer/supportPlan';
import type { TeamMemberState } from '../contracts';
import type { TimelineOptions } from './timeline';
import { mainLedger } from './axisFacts';

export interface Shortfall {
  actual: number;
  funded: number;
  difference: number;
  /** 全额付款仍无法触发的动作；不把非法动作、参考行等补成可用攻击。 */
  blocked: AxisResult['blockedRows'];
  lines: { line: number; actual: number; funded: number; difference: number; supplied: Record<string, number> }[];
}

/** 只复算已选路线，不参与搜索。补给恰好覆盖付款差额，不发放获得事件，不改变奇波和队友实付。
 * 补足会改变后续形态、消耗和状态，逐行差额可以为负，不能将其声称为全局伤害上限。 */
export function shortfall(axis: AxisEntry[], main: TeamMemberState, plan: SupportPlan, stats: StatsResult, mods: TeamMods,
  targetFor: (element: string) => TargetProfile, options: TimelineOptions, actual: AxisResult, petScore: number): Shortfall | undefined {
  if (!Object.keys(actual.missing).length) return;
  const ledger = mainLedger(axis, plan.opening, main.heroId, main.grade, plan.lastMark, plan.will, plan.maple, 'funded');
  const funded = evaluateAxis(axis, stats.totals, main.level, targetFor, mods, plan.opening, undefined, { ...options, stats, ledger });
  const lines: Shortfall['lines'] = axis.map((_, i) => ({ line: i + 1, actual: 0, funded: 0, difference: 0, supplied: {} }));
  for (const row of actual.rows) lines[row.parent!].actual += row.damage;
  for (const row of funded.rows) {
    const line = lines[row.parent!];
    line.funded += row.damage;
    for (const [el, n] of Object.entries(row.supplied ?? {})) line.supplied[el] = (line.supplied[el] ?? 0) + n;
  }
  for (const line of lines) line.difference = line.funded - line.actual;
  return { actual: actual.total + petScore, funded: funded.total + petScore, difference: funded.total - actual.total,
    blocked: funded.blockedRows, lines: lines.filter(line => line.difference || Object.keys(line.supplied).length) };
}

export function shortfallText(report: Shortfall) {
  return ['固定当前配装、站位、奇波和支援操作，每次付款前只补欠缺枚数。补给本身不触发获得增益，实付会改变后续状态。',
    ...report.lines.map(line => {
      const marks = Object.entries(line.supplied).map(([el, n]) => `${el}×${n}`).join('、');
      return `编辑轴第 ${line.line} 行${marks ? ` 补${marks}` : ' 联动变化'}：${line.actual} → ${line.funded}（${line.difference >= 0 ? '+' : ''}${line.difference}），含自动派生。`;
    }),
    ...report.blocked.map(row => `第 ${row.line} 行仍未触发：${row.reason}`),
    '这是补印对照，不代表实际库存、可执行配队或最高伤害，不参与排序。'].join('\n');
}
