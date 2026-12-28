import type { AxisResult } from '../../logic/axis';
import type { PartyPanels } from './partyPanels';
import type { SupportPlan } from '../optimizer/supportPlan';
import { inheritedShield, shieldAmount, supportShield, type ShieldKind } from '../rules/katalu';
import { valuesFor } from '../rules/values';
import { computeShield } from '../../logic/damage';

interface ShieldReceipt {
  /** 0 为准备或轴首，其余为原始编辑轴行号。 */
  row: number;
  source: number;
  active: number;
  targets: number[];
  kind: ShieldKind | '1900780' | '1005' | '11100132';
  amount: number;
  detail: string;
}

/** 仅在选出准备分支后读取实际触发记录。理论盾量不进伤害面板，不能跨来源相加成剩余护盾。 */
export function shieldReport({ panel, party, team, main, stats }: PartyPanels, plan: SupportPlan | undefined, axis: AxisResult) {
  const receipts: ShieldReceipt[] = [];
  if (!axis.rows.length || (!axis.gearShields?.length && !stats.preparedGear?.shields?.length
    && !team.some(m => m.heroId === '108005' || (m.heroId === '111001' && m.grade >= 2)))) return receipts;
  function chaseShield(source: number, row: number) {
    const hp = panel(source).totals['5'];
    const stats=panel(source).totals;
    receipts.push({ source, row, active: source, targets: [source], kind: '11100132', amount: computeShield(hp * 0.1,stats,stats),
      detail: `二定弦追击命中，按常驻生命上限 ${hp.toFixed(2)} × 10% 估算，当前生命未知。10秒内至多一次，无时间戳只计首次，不移交` });
  }
  function fromHealth(source: number, active: number, row: number, kind: '1900780' | '1005', level: number, detail: string) {
    const ratio = valuesFor(kind, level)[kind === '1005' ? 2 : 0];
    const hp = panel(source).totals['5'];
    const groups=new Map<number,number[]>();
    for(const target of kind==='1005'?[source]:party) {
      const amount=computeShield(hp*ratio/10000,panel(source).totals,panel(target).totals);
      const targets=groups.get(amount)??[];
      targets.push(target);
      groups.set(amount,targets);
    }
    for(const [amount,targets] of groups)receipts.push({ row, source, active, kind, targets,
      amount, detail: `${detail}，按来源生命上限 ${hp.toFixed(2)} × ${ratio / 100}%` });
  }
  function skill(source: number, row: number, kind: ShieldKind, inherited: boolean) {
    const label = kind === 'ultimate' ? '星决独立盾' : kind === 'guard' ? '精准防御（与重击互刷）' : '重击（与精准防御互刷）';
    const duration = team[source].grade >= 1 ? '永久' : '24秒';
    receipts.push({ row, source, active: source, targets: [source], kind, amount: shieldAmount(kind, panel(source)),
      detail: `${label}，持续${duration}${inherited ? '，离场后交给主控，不算新获得' : ''}` });
  }
  const firstChase = plan?.steps?.find(s => s.skill === '11100121' || (s.skill === '11100101' && s.chase));
  if (firstChase && team[firstChase.member].grade >= 2) chaseShield(firstChase.member, 0);
  for (const row of axis.chaseShieldRows ?? (axis.chaseShieldRow ? [axis.chaseShieldRow] : [])) chaseShield(main, row);
  if (plan) for (const [index, step] of (plan.steps ?? []).entries()) {
    const { member } = step, kind = supportShield(step);
    if (kind) skill(member, 0, kind, inheritedShield(plan, member, kind));
    for (const shield of stats.preparedGear?.shields ?? []) {
      if (shield.step !== index) continue;
      const active = shield.active === 'main' ? main : shield.active;
      const phase = shield.phase === 'enter' ? '入场' : active === member ? '离场交接前' : '离场交接后';
      fromHealth(member, active, 0, '1900780', shield.level, `耕种之时，按${phase}到账`);
    }
  }
  for (const { row, skill: id } of axis.gearShields ?? []) {
    const source = stats.axisSources.find(s => s.id === id)!;
    if (id === '1005') fromHealth(main, main, row, id, source.level, '生息，按生命降至20%以下且冷却就绪触发');
    if (id === '1900780') fromHealth(main, main, row, id, source.level, '耕种之时，按主控星携施放后到账');
  }
  for (const [i, row] of axis.rows.entries()) {
    if (!row.skipped && row.shield) skill(main, (row.parent ?? i) + 1, row.shield, false);
  }
  return receipts.sort((a, b) => a.row - b.row);
}
