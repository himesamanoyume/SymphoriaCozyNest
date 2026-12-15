import evidence from '../../data/hit-windows.json';
import { basisValue, computeHeal } from '../../logic/damage';
import type { FactorDef } from '../../logic/petBuild';
import type { DamageBasis } from '../../logic/skills';
import { petCondition } from '../rules/petConditions';
import type { PetCastFacts } from '../rules/petProgram';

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
  energyPercent?: number;
}
const tracks: Readonly<Record<string, Recovery[]>> = evidence.petRecovery;
interface Conditional { trigger: string; ticks: number; ratio: number; el?: number; estimate?: boolean; energyPercent?: number }
const conditional: Readonly<Record<string, Conditional[]>> = evidence.conditionalRecovery;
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
  factors: readonly FactorDef[], members: readonly RecoveryRecipient[], facts?: PetCastFacts, elapsed = 0) {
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
  const once = effect.trigger === 'defeated' || effect.trigger === 'lowHp';
  const before = facts?.elapsed ?? 0;
  const count = opening ? 1 : effect.trigger === 'interval' ? Math.floor((before + elapsed) / 8) - Math.floor(before / 8)
    : effect.trigger === 'lowHp' ? Number((facts?.hpPercent ?? 100) < 50) : Number(!!facts?.partnerDefeated);
  return { ...effect, opening, once, count, recipients };
}

export function passiveHealText(result: ReturnType<typeof passiveHeal>) {
  if (!result?.recipients.length) return '';
  const when = result.opening ? '轴首一次' : result.count ? `按已知条件触发 ${result.count} 次` : result.trigger === 'interval' ? '每8秒一次，未预付跳数'
    : result.trigger === 'lowHp' ? '仅奇波低于半血时，未预付' : '仅搭档被击败时，未预付';
  const amounts = result.recipients.map(r => `${r.name} ${r.amount}`).join('、');
  return `\n${when}${result.once ? '，每场至多一次' : ''}，理论治疗：${amounts}。未计受疗加成与溢出，不计入伤害。`;
}

const patience = (facts?: PetCastFacts) => Math.min(5, 1 + (facts?.normalCasts ?? 0) + (facts?.priorTechniques ?? 0));
const techniqueBonus = (factors: readonly FactorDef[], facts?: PetCastFacts) => factors.reduce((sum, f) =>
  sum + (patient[f.id] ? patient[f.id] * patience(facts) : gentle[f.id] ?? petCondition(f.id, facts)?.attributes?.['23'] ?? 0), permanent(factors));

/** 不推测拾取者、受击次数与接触时点。成熟前后是同一粒麦种的两种结果，不能合计。 */
export function conditionalRecovery(skill: string, panel: Readonly<Record<string, number>>, factors: readonly FactorDef[], facts?: PetCastFacts) {
  const effects = conditional[skill] ?? [];
  const totals = { ...panel, '23': techniqueBonus(factors, facts) };
  return effects.map(effect => {
    const unit = computeHeal({ key: `${skill}:${effect.el ?? 'text'}`, label: effect.trigger, sourceText: '', basis: 'MAXHP', ratio: effect.ratio }, totals);
    return { ...effect, unit, total: unit * effect.ticks };
  });
}

/** 单个受益者的理论量，不是有效治疗或当前盾值。奇波不是携带者，不冒充角色的治疗或在场事件。 */
export function petRecovery(skill: string, panel: Readonly<Record<string, number>>, factors: readonly FactorDef[], facts?: PetCastFacts) {
  const effects = tracks[skill] ?? [];
  const bonus = techniqueBonus(factors, facts);
  // 进战鲁莽仅作用于轴首防御力，不降低永久面板；常驻鲁莽已在 computePetPanel 计入。
  const totals = { ...panel, '23': bonus, '3': (panel['3'] ?? 0) - ((facts?.elapsed ?? 0) < 15 && factors.some(f => f.id === '531053') ? 45 : 0) };
  return effects.map(effect => {
    const basis = effect.basis as DamageBasis;
    const unit = effect.kind === 'shield' ? Math.round(basisValue(totals, basis) * effect.ratio / 100)
      : computeHeal({ key: `${skill}:${effect.el}`, label: '奇波治疗', sourceText: '', basis, ratio: effect.ratio }, totals);
    return { ...effect, unit, total: unit * effect.ticks };
  });
}

interface SelfHeal { el: number; basis: string; formula: number; ratio: number; frames: number[]; ticks: number; interval: number; row: number }
const selfTracks: Readonly<Record<string, SelfHeal>> = evidence.selfRecovery;

/** 只估算奇波本人的理论回复。自疗帧不代表额外攻击，也不触发角色施放治疗的装备。 */
export function selfRecovery(skill: string, panel: Readonly<Record<string, number>>, factors: readonly FactorDef[], facts?: PetCastFacts) {
  const effect = selfTracks[skill];
  if (!effect) return;
  const unit = computeHeal({ key: `${skill}:${effect.el}`, label: '奇波自疗', sourceText: '',
    basis: effect.basis as DamageBasis, ratio: effect.ratio }, { ...panel, 23: techniqueBonus(factors, facts) });
  return { ...effect, unit, total: unit * effect.ticks };
}

export function petRecoveryText(skill: string, panel: Readonly<Record<string, number>>, factors: readonly FactorDef[], facts?: PetCastFacts) {
  const rows = petRecovery(skill, panel, factors, facts);
  const self = selfRecovery(skill, panel, factors, facts);
  if (!rows.length && !self) {
    const options = conditionalRecovery(skill, panel, factors, facts);
    if (!options.length) return '';
    const choices = options.map(r => {
      const times = r.ticks > 1 ? ` × ${r.estimate ? '至多' : ''}${r.ticks}次` : '';
      const energy = r.energyPercent ? `，每粒恢复${r.energyPercent}%能量` : '';
      return `${r.trigger}：${r.unit}${times}${energy}`;
    });
    const note = options.length > 1 ? '每粒二选一' : options[0].estimate ? '按正文上限' : '仅在触发时';
    return `\n理论治疗（${note}）：${choices.join('；')}。不预付治疗或星决蓄能。`;
  }
  const parts = rows.map(row => {
    const target = row.target === '范围' ? '范围内每人' : '每人';
    if (row.kind === 'shield') return `${target}护盾 ${row.unit}`;
    const source = row.kind === 'estimate' ? '（按正文估算）' : '';
    const ticks = row.ticks > 1 ? ` × ${row.ticks} 次` : '';
    const energy = row.energyPercent ? `，风属性友方每次恢复${row.energyPercent}%能量（不折算为星决蓄能）` : '';
    return `${target}治疗 ${row.unit}${ticks}${source}${energy}`;
  });
  if (self) {
    const ticks = self.interval ? `，每${self.interval}秒一次，共${self.ticks}次，合计 ${self.total}` : '';
    const uncertain = self.frames.length > 1 ? '（两处治疗窗，暂按正文一次）' : '';
    parts.push(`奇波自疗 ${self.unit}${ticks}${uncertain}`);
  }
  const assumption = factors.some(f => patient[f.id]) ? `，耐心按施放时先叠${patience(facts)}层` : '';
  return `\n按本奇波常驻面板估算${assumption}：${parts.join('；')}。未计受疗方加成与溢出，不计入输出伤害。`;
}
