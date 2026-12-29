import { heroCosts, minCooldownBp } from '../../data/combatRules';
import type { DamageComponent } from '../../logic/skills';

export function echoCharges(skill: string, grade: number) {
  if (skill === '10100312' && grade >= 2) return 2;
  return heroCosts[skill]?.charges ?? 1;
}

/** 两页均按施放者面板加算。下限取 game.SKILL_MIN_CD_PER，先替换命中冷却再缩减。 */
export function echoCooldown(skill: string, grade: number, totals: Record<string, number>, duration: number) {
  const generalBp = totals['115'] ?? 0, panelBp = totals['118'] ?? 0;
  const gradeBp = skill === '11200212' && grade >= 1 ? 1600 : 0;
  const adjusted = duration * Math.max(minCooldownBp, 10000 - generalBp - panelBp - gradeBp) / 10000;
  return { generalBp, panelBp, gradeBp, adjusted };
}

export interface EchoChangeRule {
  reason: string;
  change: number | 'refresh';
  lockout?: number;
  shared?: boolean;
}

export const echoChanges = {
  shield: { reason: '卡塔露技能获盾 · 全队', change: 1, lockout: 10, shared: true },
  refresh: { reason: '末音星决（同时刷新星携）', change: 'refresh' },
  overload: { reason: '阿比二定弦超限命中', change: 3, lockout: 15, shared: true },
  fullHit: { reason: '姬瑟贝露满蓄命中', change: 3 },
  charged: { reason: '诺诺四定弦第三段蓄力', change: 1 },
  heavy: { reason: '芃芃派生重击命中（每次施放暂计一次）', change: 1 },
  spear: { reason: '夏儿四定弦重击第二型', change: 1, lockout: 10 },
} satisfies Record<string, EchoChangeRule>;

export function echoTrigger(hero: string, grade: number, d: DamageComponent, action: string,
  start: boolean, shield: boolean, paid: boolean): keyof typeof echoChanges | undefined {
  if (d.secondary) return;
  if (hero === '107003' && grade >= 2 && d.type === 'overload' && d.hits && paid) return 'overload';
  if (d.type !== 'normal') return;
  if (shield) return 'shield';
  if (start && hero === '109001' && action === '星决技') return 'refresh';
  if (start && hero === '199003' && grade >= 4 && (d.block ?? d.key) === '19900301:charge:3') return 'charged';
  if (d.block === '10100701:2' && d.nativeElementId===101007188 && d.hits) return 'heavy';
  if (start && d.block === '10900201:3' && grade >= 4) return 'spear';
  // 减秒挂在满蓄释放首击，早于怪力与付款。第三型旧合计行也保留一次。
  if (hero === '112001' && d.hits && (d.nativeElementId===112001207 || d.key==='11200101:2' || d.key==='11200101:4')) return 'fullHit';
}
