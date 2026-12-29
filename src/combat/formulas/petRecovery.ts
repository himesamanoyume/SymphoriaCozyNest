import rules from '../../data/combat-rules.json';
import { basisValue, computeHeal, computeShield } from '../../logic/damage';
import type { FactorDef } from '../../logic/petBuild';
import type { DamageBasis } from '../../logic/skills';
import { openingDefensePenalty, petCondition, triggerCount } from '../rules/petConditions';
import { petShieldFrames } from '../rules/petTiming';
import type { PetCastFacts } from '../rules/petProgram';

interface Recovery {
  kind: string;
  basis: string;
  ratio: number;
  ticks: number;
  interval: number;
  target: string;
  energyPercent?: number;
}
interface Conditional { trigger: string; ticks: number; ratio: number; estimate?: boolean; energyPercent?: number }
interface SelfHeal { basis: string; ratio: number; ticks: number; interval: number }
const programs: Readonly<Record<string, { level: number; recovery?: Recovery[]; conditional?: Conditional[]; self?: SelfHeal }[]>> = rules.petTechniques;
const gentle: Record<string, number> = { '532086': 1000, '532087': 1500, '532088': 2000 };
// 耐心仅在标签 13 的普通技能结束时叠层，特技标签 14 不计。
const patient: Record<string, number> = { '532098': 260, '532099': 400, '532100': 530 };
export const recoveryBoostIds = new Set([...Object.keys(gentle), ...Object.keys(patient)]);
const permanent = (factors: readonly FactorDef[]) => factors.reduce((sum, f) => sum + (f.static ? f.attributes['23'] ?? 0 : 0), 0);

interface PassiveHeal { basis: string; ratio: number; target: string; trigger: string }
const passives: Readonly<Record<string, PassiveHeal>> = rules.passiveRecovery;
export const passiveHealIds = new Set(Object.keys(passives));
export interface RecoveryRecipient { name: string; hp: number; partner: boolean; self?:boolean; receivedBp?:number }

/** 结算一次明确事件的理论量。受击、被击败或经过8秒不由轴首施放推出。 */
export function passiveHeal(id: string, pet: { base: Record<string, number>; total: Record<string, number> },
  factors: readonly FactorDef[], members: readonly RecoveryRecipient[], facts?: PetCastFacts, elapsed = 0) {
  const effect = passives[id];
  if (!effect) return;
  const targets = effect.target === 'party' ? [...members] : effect.target === 'self' ? [] : members.filter(m => m.partner);
  const opening = effect.trigger === 'cast' || effect.trigger === 'after';
  if (effect.target === 'self' || effect.target === 'pair') targets.unshift(members.find(m=>m.self)??{ name: '本奇波', hp: pet.total['5'], partner: false });
  // 温柔在特技起手授予无标签限制的治疗属性，持续16秒；本批六项停止回复均在该窗口内。
  const source={23:opening?techniqueBonus(factors,facts):permanent(factors)};
  const component={key:id,label:'奇波被动治疗',sourceText:'',basis:(effect.basis==='ATK'?'ATK':'MAXHP') as DamageBasis,ratio:effect.ratio};
  const recipients = targets.flatMap(({ name, hp,receivedBp }) => {
    const basis=effect.basis==='ATK'?pet.total:effect.basis==='baseHP'?pet.base:{5:hp};
    if (!(basisValue(basis,component.basis)>0)) return [];
    return [{ name, amount:computeHeal(component,source,basis,receivedBp) }];
  });
  const once = effect.trigger === 'defeated' || effect.trigger === 'lowHp';
  const before = facts?.elapsed ?? 0;
  const count = opening ? 1 : effect.trigger === 'interval' ? triggerCount(Math.round((before+elapsed)*1000),8000)-triggerCount(Math.round(before*1000),8000)
    : effect.trigger === 'lowHp' ? Number((facts?.hpPercent ?? 100) < 50) : Number(!!facts?.partnerDefeated);
  return { ...effect, opening, once, count, recipients };
}

export function passiveHealText(result: ReturnType<typeof passiveHeal>) {
  if (!result?.recipients.length) return '';
  const when = result.opening ? '轴首特技结束一次' : result.count ? `按已知条件触发 ${result.count} 次` : result.trigger === 'interval' ? '首次更新及之后每8秒检查，未预付跳数'
    : result.trigger === 'lowHp' ? '仅奇波低于半血时，未预付' : '仅搭档被击败时，未预付';
  const amounts = result.recipients.map(r => `${r.name} ${r.amount}`).join('、');
  return `\n${when}${result.once ? '，每场至多一次' : ''}，每次理论治疗：${amounts}。按队伍常驻受疗估算，未计限时受疗和溢出，不计入伤害。`;
}

const patience = (facts?: PetCastFacts) => Math.min(5, facts?.normalCasts ?? 0);
const techniqueBonus = (factors: readonly FactorDef[], facts?: PetCastFacts) => factors.reduce((sum, f) =>
  sum + (patient[f.id] ? patient[f.id] * patience(facts) : gentle[f.id] ?? petCondition(f.id, facts)?.attributes?.['23'] ?? 0), permanent(factors));

/** 不推测拾取者、受击次数与接触时点。成熟前后是同一粒麦种的两种结果，不能合计。 */
export function conditionalRecovery(skill: string, panel: Readonly<Record<string, number>>, factors: readonly FactorDef[], facts?: PetCastFacts, level = 5) {
  const effects = programs[skill]?.[level - 1]?.conditional ?? [];
  const totals = { ...panel, '23': techniqueBonus(factors, facts) };
  return effects.map(effect => {
    const unit = computeHeal({ key: `${skill}:${effect.trigger}`, label: effect.trigger, sourceText: '', basis: 'MAXHP', ratio: effect.ratio }, totals);
    return { ...effect, unit, total: unit * effect.ticks };
  });
}

/** 单个受益者的理论量，不是有效治疗或当前盾值。奇波不是携带者，不冒充角色的治疗或在场事件。 */
export function petRecovery(skill: string, panel: Readonly<Record<string, number>>, factors: readonly FactorDef[], facts?: PetCastFacts, level = 5) {
  const effects = programs[skill]?.[level - 1]?.recovery ?? [];
  const bonus = techniqueBonus(factors, facts);
  // 唯一按防御力结算的盾在第20帧注入，进战鲁莽在该时点仍有效才减防。
  const shieldAt=Math.round((facts?.elapsed??0)*1000)+Math.round((petShieldFrames[skill]??0)*1000/60);
  const totals = { ...panel, '23': bonus, '3': (panel['3'] ?? 0) - (openingDefensePenalty(shieldAt) && factors.some(f => f.id === '531053') ? 45 : 0) };
  return effects.map((effect, index) => {
    const basis = effect.basis as DamageBasis;
    const unit = effect.kind === 'shield' ? computeShield(basisValue(totals, basis) * effect.ratio / 100,totals)
      : computeHeal({ key: `${skill}:${index}`, label: '奇波治疗', sourceText: '', basis, ratio: effect.ratio }, totals);
    return { ...effect, unit, total: unit * effect.ticks };
  });
}

/** 只估算奇波本人的理论回复，不触发角色施放治疗的装备。 */
export function selfRecovery(skill: string, panel: Readonly<Record<string, number>>, factors: readonly FactorDef[], facts?: PetCastFacts, level = 5) {
  const effect = programs[skill]?.[level - 1]?.self;
  if (!effect) return;
  const unit = computeHeal({ key: `${skill}:self`, label: '奇波自疗', sourceText: '',
    basis: effect.basis as DamageBasis, ratio: effect.ratio }, { ...panel, 23: techniqueBonus(factors, facts) });
  return { ...effect, unit, total: unit * effect.ticks };
}

export function petRecoveryText(skill: string, panel: Readonly<Record<string, number>>, factors: readonly FactorDef[], facts?: PetCastFacts, level = 5) {
  const rows = petRecovery(skill, panel, factors, facts, level);
  const self = selfRecovery(skill, panel, factors, facts, level);
  if (!rows.length && !self) {
    const options = conditionalRecovery(skill, panel, factors, facts, level);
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
    const ticks = row.ticks > 1 ? ` × ${row.ticks} 次${skill==='50053701'?'（按生成时首检、持续留在领域内估算）':''}` : '';
    const energy = row.energyPercent ? `，风属性友方每次恢复${row.energyPercent}%能量（风属性角色与奇波各按自身上限估算，毕业搭配只列理论量）` : '';
    return `${target}治疗 ${row.unit}${ticks}${energy}`;
  });
  if (self) {
    const ticks = self.interval ? `，每${self.interval}秒一次，共${self.ticks}次，合计 ${self.total}` : '';
    parts.push(`奇波自疗 ${self.unit}${ticks}`);
  }
  const assumption = factors.some(f => patient[f.id]) ? `，耐心按此前普通技能结束且仍有效的${patience(facts)}层估算` : '';
  return `\n按本奇波常驻面板估算${assumption}：${parts.join('；')}。未计受益者的受疗、受盾加成与溢出，不计入输出伤害。`;
}
