import type { DamageComponent } from '../../logic/skills';
import type { StatsResult } from '../../logic/stats';
import type { SupportPlan } from '../optimizer/supportPlan';
import { actionOf } from '../engine/casts';

/** 重击与精准防御只在反击末组命中后获得，星决在施放时获得。其他护盾不能授权星鸣。 */
export function skillShield(d: DamageComponent, start: boolean) {
  if (d.type !== 'normal' || d.secondary || d.castOnly || !d.hits) return;
  if (start && d.key.startsWith('10800513:') && actionOf(d) === '星决技') return 'ultimate';
  if (d.nativeElementId === 108005104) return 'heavy';
  if (d.nativeElementId === 108005157) return 'guard';
}
export type ShieldKind = NonNullable<ReturnType<typeof skillShield>>;

/** 暂按护盾未破裂、持续时间未到期。只有星决后离场的准备路线允许把持盾效果交给主控。 */
export function inheritedShield(plan: SupportPlan, member: number) {
  const steps = plan.steps ?? [];
  const at = steps.findIndex(s => s.member === member && s.skill === '10800513');
  return at >= 0 && steps.slice(at + 1).some(s => s.member === member && s.skill === '10800522');
}

/** 持盾效果共用一次，两个可共存的护盾也不重复授予。 */
export function shieldBenefits(grade: number) {
  const attrs: Record<string, number> = {};
  if (grade >= 1) attrs['222'] = 1000;
  if (grade >= 2) attrs['21'] = 1000;
  if (grade >= 4) attrs['22'] = 2000;
  return attrs;
}

/** 按技能正文计算单次理论盾量。与实际吸收量、盾破时点、独立乘区无关。 */
export function shieldAmount(kind: ShieldKind, stats: Pick<StatsResult, 'totals' | 'whiteTotals'>) {
  const defense = (kind === 'guard' ? stats.whiteTotals : stats.totals)['3'];
  return Math.round(defense * (kind === 'ultimate' ? 4 : 2));
}
