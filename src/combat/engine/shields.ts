import type { AxisResult } from '../../logic/axis';
import type { TeamMemberState, TeamSolveInput } from '../../logic/teamSolve';
import { computeStats, type StatsResult } from '../../logic/stats';
import { heroDamageElements } from '../../logic/team';
import type { SupportPlan } from '../optimizer/supportPlan';
import { inheritedShield, shieldAmount, type ShieldKind } from '../rules/katalu';
import { valuesFor } from '../rules/values';

interface ShieldReceipt {
  /** 0 为准备或轴首，其余为原始编辑轴行号。 */
  row: number;
  source: number;
  active: number;
  targets: number[];
  kind: ShieldKind | '1900780' | '1005';
  amount: number;
  detail: string;
}

/** 仅在选出准备分支后读取实际触发记录。理论盾量不进伤害面板，不能跨来源相加成剩余护盾。 */
export function shieldReport(input: Pick<TeamSolveInput, 'mainIndex' | 'data' | 'heroSkills' | 'soulData'>,
  team: TeamMemberState[], plan: SupportPlan | undefined, axis: AxisResult, stats: StatsResult) {
  const receipts: ShieldReceipt[] = [];
  const main = input.mainIndex;
  if (!axis.rows.length || (!axis.gearShields?.length && !stats.preparedGear?.shields?.length
    && !team.some(m => m.heroId === '108005'))) return receipts;
  const panels = new Map([[main, stats]]);
  function panel(member: number) {
    const known = panels.get(member);
    if (known) return known;
    const carrier = team[member], hero = input.data.heroes.find(h => h.id === carrier.heroId)!;
    const result = computeStats(input.data, hero, { ...carrier, favorability: 1 }, [], input.soulData,
      heroDamageElements(input.heroSkills[carrier.heroId]), { eventAxis: true });
    panels.set(member, result);
    return result;
  }
  const party = team.flatMap((m, i) => m.heroId ? [i] : []);
  function fromHealth(source: number, active: number, row: number, kind: '1900780' | '1005', level: number, detail: string) {
    const ratio = valuesFor(kind, level)[kind === '1005' ? 2 : 0];
    const hp = panel(source).totals['5'];
    receipts.push({ row, source, active, kind, targets: kind === '1005' ? [source] : party,
      amount: Math.round(hp * ratio / 10000), detail: `${detail}，按来源生命上限 ${hp.toFixed(2)} × ${ratio / 100}%` });
  }
  function skill(source: number, row: number, kind: ShieldKind, inherited: boolean) {
    const label = kind === 'ultimate' ? '星决独立盾' : kind === 'guard' ? '精准防御（与重击互刷）' : '重击（与精准防御互刷）';
    const duration = team[source].grade >= 1 ? '永久' : '24秒';
    receipts.push({ row, source, active: source, targets: [source], kind, amount: shieldAmount(kind, panel(source)),
      detail: `${label}，持续${duration}${inherited ? '，离场后交给主控，不算新获得' : ''}` });
  }
  if (plan) for (const [index, { member, skill: id }] of (plan.steps ?? []).entries()) {
    if (id === '10800513') skill(member, 0, 'ultimate', inheritedShield(plan, member));
    for (const shield of stats.preparedGear?.shields ?? []) {
      if (shield.step !== index) continue;
      const active = shield.active === 'main' ? main : shield.active;
      const phase = shield.phase === 'enter' ? '入场' : active === member ? '离场交接前' : '离场交接后';
      fromHealth(member, active, 0, '1900780', shield.level, `耕种之时，按${phase}到账`);
    }
  }
  for (const { row, skill: id } of axis.gearShields ?? []) {
    const source = stats.axisSources.find(s => s.id === id)!;
    if (id === '1005') fromHealth(main, main, row, id, source.level, '生息，按低于20%生命首次触发');
    if (id === '1900780') fromHealth(main, main, row, id, source.level, '耕种之时，按主控星携施放后到账');
  }
  for (const [i, row] of axis.rows.entries()) {
    if (!row.skipped && row.shield) skill(main, (row.parent ?? i) + 1, row.shield, false);
  }
  return receipts.sort((a, b) => a.row - b.row);
}
