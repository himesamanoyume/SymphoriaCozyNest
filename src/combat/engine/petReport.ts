import { traitPanel, addPetAttributes } from '../rules/petOpening';
import { computePetPanel, defaultPetBuild, selectedFactors } from '../../logic/petBuild';
import type { TeamMemberState, TeamSolveInput } from '../contracts';
import type { AxisLedgerRow } from '../../logic/axis';
import type { TargetProfile } from '../../logic/damage';
import type { SupportPlan } from '../optimizer/supportPlan';
import { petTechniques } from '../../logic/team';
import { petResources } from '../rules/petConditions';
import { petProgram } from '../rules/petProgram';
import { petStates, staggerStacks } from '../rules/petStates';
import { techniqueHits } from '../rules/petHits';
import { windRecovery } from '../rules/marks';
import { petEffectGroup, petExtraEffects } from '../../logic/petEffects';

interface Control { name: string; seconds?: number; cost?: string; interval?: number; amount?: number }
const controls: Record<string, Control> = {
  '50003503': { name: '嘲讽', seconds: 10 }, '50005302': { name: '嘲讽', seconds: 8 },
  '50009701': { name: '嘲讽', seconds: 10 }, '50009801': { name: '嘲讽', seconds: 10 },
  '50007201': { name: '冰冻', seconds: 8 }, '50035601': { name: '冰冻', seconds: 5 },
  '50020801': { name: '束缚', seconds: 5 }, '50020901': { name: '束缚', seconds: 5 }, '50063901': { name: '束缚', seconds: 5 },
  '50021301': { name: '敌方减速', seconds: 5, amount: 10 }, '50075101': { name: '全队清除持续伤害' },
  '50014701': { name: '束缚', seconds: 1, cost: '木' }, '50014801': { name: '束缚', seconds: 1.5, cost: '木' },
  '50014901': { name: '束缚', seconds: 3, cost: '木' },
};
// 正文的第 9 秒为最后一次打断；状态和目标标签按配置保留至 9.5 秒。
for (const id of ['50017302', '50017402', '50017502']) controls[id] = { name: '麻痹', cost: '雷', seconds: 9.5, interval: 3 };
for (const id of ['50012602', '50012702', '50012802', '50030401', '50030501', '50030601']) controls[id] = { name: '牵引' };

export type PetReport = NonNullable<ReturnType<typeof petReports>[number]>;
type Input = Pick<TeamSolveInput, 'petMap' | 'petBuildData' | 'preparation' | 'mainIndex'>;
/** 只在选定方案上生成资源和非计分事件。按全队共享的实际到账计数，溢出和消费不回能。 */
export function petReports(input: Input, team: TeamMemberState[], plan: SupportPlan | undefined,
  rows: readonly Pick<AxisLedgerRow, 'resources' | 'time' | 'impacts'>[], target: TargetProfile, preparationGains?: Record<string, number>,
  bonds: import('./petBond').TeamBonds = []) {
  const data = input.petBuildData;
  const builds = team.map(m => {
    const profile = m.heroId && m.pet && data?.pets[m.pet];
    if (!data || !profile || !m.pet) return;
    const pet = input.petMap[m.pet], skill = petTechniques(pet, m.petBuild?.level)[0];
    if (!pet || !skill) return;
    const build = m.petBuild ?? defaultPetBuild(profile);
    return { id: m.pet, pet, skill, profile, build, factors: selectedFactors(data, profile, build) };
  });
  const cooldown = builds.some(b => b?.factors.some(f => f.id === '533805'));
  // 只交接已装备的常驻受疗。涟漪、彩虹之雨等限时效果不能提前给队伍其他奇波。
  const reception=new Map<string,number>();
  for(const b of builds)for(const {id} of b?.factors??[]) {
    for(const effect of petExtraEffects.get(id)?.effects??[])if(effect.kind==='attribute'&&effect.attribute==='24'&&
      effect.target.scope==='party'&&!effect.duration&&typeof effect.amount==='number'){
      const key=petEffectGroup(id);
      reception.set(key,Math.max(reception.get(key)??0,effect.amount));
    }
  }
  const receivedBp=[...reception.values()].reduce((sum,bp)=>sum+bp,0);
  const sixthSense = builds.some(b => b?.factors.some(f => f.id === '533807'));
  const immunity = builds.some(b => b?.profile.traits.some(t => t.id === '5101602'));
  const sum = (a?: Record<string, number>) => Object.values(a ?? {}).reduce((n, v) => n + v, 0);
  const allySpend = plan?.petRequests?.reduce((n, r) => n + (!r.main && r.payment ? r.count : 0), 0) ?? 0;
  const openingGains = preparationGains ? sum(preparationGains)
    : allySpend + sum(plan?.opening) + (plan?.petPaid?.count ?? 0) + (plan?.payments.reduce((n, p) => n + p.count, 0) ?? 0);
  const marksGained = openingGains + rows.reduce((n, r) => n + sum(r.resources?.gained) + (r.impacts?.reduce((s, i) => s + sum(i.receipt?.gained), 0) ?? 0), 0);
  const elapsed = rows[rows.length - 1]?.time ?? 0;
  return builds.map((b, member) => {
    if (!b) return;
    const { id, pet, skill, profile, factors } = b;
    const prior = input.preparation?.petFacts?.[id];
    const facts = { ...prior, marksGained: (prior?.marksGained ?? 0) + marksGained, elapsed: (prior?.elapsed ?? 0) + elapsed };
    const resource = petResources(pet, profile.traits, factors, facts, cooldown, target);
    if (sixthSense && !factors.some(f => f.id === '533807')) resource.effects.push({ id: '533807', effect: { reduceTaken: { 全属性: 5.5 } } });
    if (immunity && !profile.traits.some(t => t.id === '5101602')) resource.effects.push({ id: '5101602', effect: { immune: ['裂伤', '中毒'] } });
    const program = petProgram(skill), state = petStates[skill.id];
    const hits = techniqueHits(skill, undefined, prior, profile.traits);
    const panel = computePetPanel(data!, profile, b.build, factors, bonds[member]?.pet);
    const personal = { ...panel.total };
    for (const trait of profile.traits) {
      const values = traitPanel(trait.id, facts.elapsed, (prior?.priorTechniques ?? 0) + 1);
      if (values) addPetAttributes(personal, panel.base, values);
    }
    for (const { effect } of resource.effects) if (effect.attributes) addPetAttributes(personal, panel.base, effect.attributes);
    const growth = { attack: personal['1'] - panel.total['1'], defense: personal['3'] - panel.total['3'], hp: personal['5'] - panel.total['5'] };
    const freeze = hits >= 5 && profile.traits.some(t => t.id === '5101643');
    const control: Control | undefined = freeze ? { name: '寒冰威压 · 冰冻', seconds: 2 } : controls[skill.id];
    const payment = member === input.mainIndex ? plan?.petPaid : plan?.petRequests?.find(r => r.member === member)?.payment;
    if(payment?.element==='风' && hits)resource.energy+=windRecovery(payment.count);
    const applied = control && (!control.cost || (payment?.skill === skill.id && payment.element === control.cost));
    const stagger = target.canBreak === false ? 0 : (state?.target === 'self' && state.attribute === 'efficiency'
      && (state.trigger !== 'highHp' || (facts.hpPercent ?? 0) > 80) ? state.percent : 0)
      + (personal['222'] ?? 0) / 100
      + (factors.some(f => f.id === '536027') ? staggerStacks(hits).layers * 3 : 0);
    return { member, skill: skill.id, hp:personal[5],receivedBp, bond: bonds[member], payment, growth, facts: prior, elapsed, resource, stagger, hits, control: control && { ...control, applied: !!applied },
      conditional: !!program?.execute || !!program?.rolling || !!program?.counter };
  });
}

export function petReportText(report?: PetReport) {
  if (!report) return '';
  const { control, resource, stagger } = report;
  const notes: string[] = [];
  if(report.payment?.element==='风'&&report.hits)notes.push('风共鸣按实付每枚恢复奇波自身 0.3 点能量估算。');
  if (report.skill === '50012402' || report.skill === '50012502') {
    notes.push('按始终处于风场估算。计时轴从交接后第2秒起每2秒叠一层，至多3层，第8秒刷新至第12秒。无时刻只计一次有效脉冲。');
  }
  const { attack, defense, hp } = report.growth;
  const changes = [attack && `攻击力 ${Number(attack.toFixed(2))}`, defense && `防御力 ${Number(defense.toFixed(2))}`, hp && `生命上限 ${Number(hp.toFixed(2))}`].filter(Boolean);
  if (changes.length) notes.push(`本奇波自身特性与条件属性变化：${changes.join('、')}，不修改培养六维。`);
  if (control) notes.push(`${control.name}${control.amount ? `${control.amount}%` : ''}${control.seconds ? ` ${control.seconds}秒` : ''}`
    + (control.interval ? `，每${control.interval}秒打断一次` : '') + (control.applied ? '，按命中估算。' : `，未支付${control.cost}印记。`));
  if (resource.efficiency) notes.push(`普通技能冷却效率 +${Number(resource.efficiency.toFixed(2))}%：${resource.skills.map(s => `${s.title} ${s.seconds}秒`).join('、')}，不增加特技次数。`);
  if (resource.refresh) notes.push('本次特技后刷新普通技能冷却，不重置特技。');
  if (resource.speed) notes.push(`奇波回能速度 +${Number(resource.speed.toFixed(2))}%。`);
  if (resource.afterCast) notes.push(`施放特技后 16 秒内，奇波自身回能速度额外提高 ${resource.afterCast}%。固定回能不受影响。`);
  if (resource.energy || resource.energyPercent) notes.push(`奇波回能 ${resource.energy} 点${resource.energyPercent ? `，另恢复上限的${resource.energyPercent}%` : ''}，不计为角色星决蓄能。`);
  if (resource.healthCost) notes.push(`消耗本奇波当前生命的 ${resource.healthCost}%。`);
  if (resource.movement) notes.push(`本奇波移动速度 ${resource.movement}%。`);
  const reductions = Object.entries(resource.defense);
  if (reductions.length) notes.push(`常驻受伤减免：${reductions.map(([el, amount]) => `${el} ${amount}%`).join('、')}。`);
  const names: Record<string, string> = { 7: '暴击率', 21: '伤害', 29:'防御穿透',53:'风属性伤害',60:'暗属性伤害',1001: '攻击力', 1229: '超限强度' };
  const post = Object.entries(resource.post);
  if (post.length) notes.push(`施放后状态：${post.map(([attr, bp]) => `${names[attr] ?? attr} ${bp / 100}%`).join('、')}，不回填本次直伤。`);
  for (const { id, effect } of resource.effects) {
    if (effect.immune) notes.push(`${id === '5101602' ? '全队' : '本奇波'}免疫${effect.immune.join('、')}。`);
    if (effect.cleanse) notes.push(`本奇波及搭档各触发 ${effect.cleanse} 次持续伤害清除。`);
    if (effect.skillDamage) notes.push(`普通技能伤害 +${effect.skillDamage}%，不作用于特技。`);
    if (effect.reduceTaken) notes.push(`本奇波受伤修正：${Object.entries(effect.reduceTaken).map(([el, n]) => `${el}${n > 0 ? '降低' : '提高'}${Math.abs(n)}%`).join('、')}。`);
    if (effect.debuff) notes.push(`捣蛋鬼按指定结果每10秒刷新：${effect.debuff === 'attack' ? '目标攻击力降低260点，不折算输出' : effect.debuff === 'defense' ? '目标防御力降低480点' : '全属性易伤10%'}。`);
  }
  if (stagger) notes.push(`本奇波额外架势效率 ${stagger}%，不视为目标已破。`);
  return notes.length ? `\n${notes.join('')}` : '';
}
