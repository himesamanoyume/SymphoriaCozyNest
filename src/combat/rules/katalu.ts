import type { DamageComponent } from '../../logic/skills';
import type { StatsResult } from '../../logic/stats';
import type { SupportAction, SupportPlan, SupportStep } from '../optimizer/supportPlan';
import { actionOf } from '../engine/casts';
import { computeShield } from '../../logic/damage';

/** 三个实际攻击播放器均在第 0 帧授盾；旧轴只录末组时仍以本次首个有效组为起点。 */
export function skillShield(d: DamageComponent, start: boolean) {
  if (!start || d.type !== 'normal' || d.secondary || d.castOnly || !d.hits) return;
  if (d.key.startsWith('10800513:') && actionOf(d) === '星决技') return 'ultimate';
  if (d.nativeElementId === 108005102 || d.nativeElementId === 108005104) return 'heavy';
  if (d.nativeElementId === 108005156 || d.nativeElementId === 108005157) return 'guard';
}
export type ShieldKind = NonNullable<ReturnType<typeof skillShield>>;

export function supportShield(step: SupportStep): ShieldKind | undefined {
  if (step.skill === '10800513') return 'ultimate';
  if (step.skill === '10800501' && step.extension === 'heavyShield') return 'heavy';
  if (step.skill === '10800522' && step.extension === 'guardShield') return 'guard';
}

/** 星鸣末击付款使用动作前的库存。防御反击与离场共用技能编号，但不是同一次星携。 */
export function shieldRoute(echo: SupportAction, kind: 'heavy' | 'guard' | 'ultimate', ultimate: SupportAction) {
  const { member, skill } = echo.cast!;
  const shield: SupportAction = kind === 'ultimate' ? ultimate : { gains: {}, cast: { member,
    skill: kind === 'guard' ? '10800522' : '10800501', extension: kind === 'guard' ? 'guardShield' : 'heavyShield' } };
  const payable: SupportAction = { ...echo, gains: {}, after: echo.gains, choice: { member, skill, options: { 火: 1, 地: 1 } } };
  return kind === 'ultimate' ? [shield, payable] : [shield, payable, ultimate];
}

/** 同种盾仅续期，星决与反击盾独立。离场只交接此前实际获得的盾。 */
export function inheritedShield(plan: SupportPlan, member: number, kind?: ShieldKind) {
  let held = false;
  for (const step of plan.steps ?? []) if (step.member === member) {
    if (step.skill === '10800522' && !step.extension) return held;
    const shield = supportShield(step);
    if (shield && (!kind || shield === kind)) held = true;
  }
  return false;
}

/** 持盾效果共用一次，两个可共存的护盾也不重复授予。 */
export function shieldBenefits(grade: number) {
  const attrs: Record<string, number> = {};
  if (grade >= 1) attrs['222'] = 1000;
  if (grade >= 2) attrs['21'] = 1000;
  if (grade >= 4) attrs['22'] = 2000;
  return attrs;
}

/** 盾量公式 24 和交接公式 2052 都读取 source.DEF[4]，交接两档 H 均为零。 */
export function defenseAmount(defense:number,bp:number) {
  return Math.fround(Math.fround(defense*bp)/10000);
}
export function shieldAmount(kind: ShieldKind, stats: Pick<StatsResult, 'totals' | 'formulaBase'>) {
  const defense = stats.formulaBase?.[3]??stats.totals[3];
  return computeShield(defenseAmount(defense,kind==='ultimate'?40000:20000),stats.totals,stats.totals);
}
