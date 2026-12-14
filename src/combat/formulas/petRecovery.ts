import evidence from '../../data/hit-windows.json';
import { basisValue, computeHeal } from '../../logic/damage';
import type { FactorDef } from '../../logic/petBuild';
import type { DamageBasis } from '../../logic/skills';

interface Recovery {
  el: number;
  kind: string;
  basis: string;
  ratio: number;
  ticks: number;
  interval: number;
  target: string;
  formula?: number;
  frames?: number[];
}
const tracks: Readonly<Record<string, Recovery[]>> = evidence.petRecovery;
const gentle: Record<string, number> = { '532086': 1000, '532087': 1500, '532088': 2000 };
// 耐心：无名配置只核对了正文和技能等级表。一次轴首施放暂按先获得一层，再结算特技治疗。
const patient: Record<string, number> = { '532098': 260, '532099': 400, '532100': 530 };
export const recoveryBoostIds = new Set([...Object.keys(gentle), ...Object.keys(patient)]);
const permanent = (factors: readonly FactorDef[]) => factors.reduce((sum, f) => sum + (f.static ? f.attributes['23'] ?? 0 : 0), 0);

interface PassiveHeal { el: number; formula: number; ratio: number; target: string; trigger: string; row: number }
const passives: Readonly<Record<string, PassiveHeal>> = evidence.passiveRecovery;
export const passiveHealIds = new Set(Object.keys(passives));
export interface RecoveryRecipient { name: string; hp: number; partner: boolean }

/** 结算一次明确事件的理论量。受击、被击败或经过8秒不由轴首施放推出。 */
export function passiveHeal(id: string, pet: { base: Record<string, number>; total: Record<string, number> },
  factors: readonly FactorDef[], members: readonly RecoveryRecipient[]) {
  const effect = passives[id];
  if (!effect) return;
  const targets = effect.target === 'party' ? [...members] : effect.target === 'self' ? [] : members.filter(m => m.partner);
  if (effect.target === 'self' || effect.target === 'pair') targets.unshift({ name: '本奇波', hp: pet.total['5'], partner: false });
  const bonus = permanent(factors);
  const recipients = targets.flatMap(({ name, hp }) => {
    // 公式2读取施放者攻击，108读取各自生命；黄金永恒按正文基础生命，面板索引待核。
    const value = effect.formula === 2 ? pet.total['1'] : effect.formula === 104 ? pet.base['5'] : hp;
    if (!(value > 0)) return [];
    return [{ name, amount: Math.round(value * effect.ratio / 100 * (1 + bonus / 10000)) }];
  });
  const opening = effect.trigger === 'cast' || effect.trigger === 'after';
  return { ...effect, opening, recipients };
}

export function passiveHealText(result: ReturnType<typeof passiveHeal>) {
  if (!result?.recipients.length) return '';
  const when = result.opening ? '轴首一次' : result.trigger === 'interval' ? '每8秒一次，未预付跳数'
    : result.trigger === 'lowHp' ? '仅奇波低于半血时，未预付' : '仅搭档被击败时，未预付';
  const amounts = result.recipients.map(r => `${r.name} ${r.amount}`).join('、');
  return `\n${when}，理论治疗：${amounts}。未计受疗加成与溢出，不计入伤害。`;
}

/** 单个受益者的理论量，不是有效治疗或当前盾值。奇波不是携带者，不冒充角色的治疗或在场事件。 */
export function petRecovery(skill: string, panel: Readonly<Record<string, number>>, factors: readonly FactorDef[]) {
  const effects = tracks[skill] ?? [];
  const bonus = factors.reduce((sum, f) => sum + (gentle[f.id] ?? patient[f.id] ?? 0), permanent(factors));
  // 进战鲁莽仅作用于轴首防御力，不降低永久面板；常驻鲁莽已在 computePetPanel 计入。
  const totals = { ...panel, '23': bonus, '3': (panel['3'] ?? 0) - (factors.some(f => f.id === '531053') ? 45 : 0) };
  return effects.map(effect => {
    const basis = effect.basis as DamageBasis;
    const unit = effect.kind === 'shield' ? Math.round(basisValue(totals, basis) * effect.ratio / 100)
      : computeHeal({ key: `${skill}:${effect.el}`, label: '奇波治疗', sourceText: '', basis, ratio: effect.ratio }, totals);
    return { ...effect, unit, total: unit * effect.ticks };
  });
}

export function petRecoveryText(skill: string, panel: Readonly<Record<string, number>>, factors: readonly FactorDef[]) {
  const rows = petRecovery(skill, panel, factors);
  if (!rows.length) return '';
  const parts = rows.map(row => {
    const target = row.target === '范围' ? '范围内每人' : '每人';
    if (row.kind === 'shield') return `${target}护盾 ${row.unit}`;
    const source = row.kind === 'estimate' ? '（按正文估算）' : '';
    const ticks = row.ticks > 1 ? ` × ${row.ticks} 次` : '';
    return `${target}治疗 ${row.unit}${ticks}${source}`;
  });
  const assumption = factors.some(f => patient[f.id]) ? '，耐心按施放时先叠1层' : '';
  return `\n按本奇波常驻面板估算${assumption}：${parts.join('；')}。未计受疗方加成与溢出，不计入输出伤害。`;
}
