import { endsAt } from './events';
import { PROFESSION_NAMES, selectedSkillLevel } from '../../logic/loadout';
import { soulProfessionMatches } from '../../logic/soulessence';
import type { TeamMemberState, TeamSolveInput } from '../contracts';
import type { SupportPlan } from '../optimizer/supportPlan';
import { valuesFor } from '../rules/values';
import { gainEvents, windRecovery } from '../rules/marks';
import { contactRecovery, healingCast, hitRecoveryBp, pulseRecovery, supportRecovery, travelerRecovery, type RecoveryRow } from '../rules/recovery';
import { actionOf, castSequence } from './timeline';
import { periodic, pulseSchedule, supportPulses } from './clock';

export interface EnergyEntry {
  /** 0 = 队友准备，之后为原编辑轴行号，从 1 起。 */
  row: number;
  source: string;
  reason: string;
  amount: number;
}
interface ConfiguredRecovery {
  row: number;
  element: number;
  hits: number;
  role: number;
  pet: number;
  intervalMs: number;
}
export interface EnergyReport extends EnergyLedger {
  /** 原生 SP 参数独立于正文收支。没有逐击时间时仅给出两个明示口径，不推断实际触发次数。 */
  configured: { entries: ConfiguredRecovery[]; oncePerElementCast: number; perHit: number; beforeUltimate?: [number, number] };
  supports: (EnergyLedger & { member: number; heroId: string })[];
}
interface EnergyLedger {
  events: EnergyEntry[];
  casts: number;
  cost: number;
  knownRecovery: number;
  /** 仅按已知收支算出的最大前缀缺口，不代表实际开场库存或可执行性。 */
  uncovered: number;
  uncertain: string[];
}

type EnergyInput = Pick<TeamSolveInput, 'hero' | 'heroSkills' | 'skillSelections' | 'soulData' | 'mainIndex'> & Partial<Pick<TeamSolveInput, 'data'>>;

function account() {
  const events: EnergyEntry[] = [], uncertain = new Set<string>();
  let cost = 0, recovery = 0, uncovered = 0, casts = 0;
  function record(row: number, source: string, amount: number, reason: string) {
    if (!amount) return;
    events.push({ row, source, amount, reason });
    // 固定恢复可含小数（如3.2点），累计时使用百分之一点。
    const units = Math.round(amount * 100);
    if (units > 0) recovery += units;
    else cost -= units;
    uncovered = Math.max(uncovered, cost - recovery);
  }
  function ultimate(row: number, skill: string, amount?: number | null) {
    casts++;
    if (amount == null || !Number.isFinite(amount) || amount < 0) uncertain.add(`${skill} 星决开销`);
    else record(row, skill, -amount, '施放星决技');
  }
  return { record, ultimate, uncertain, report: (): EnergyLedger => ({ events, casts, cost: cost / 100, knownRecovery: recovery / 100,
    uncovered: uncovered / 100, uncertain: [...uncertain] }) };
}
type Ledger = { rows: (RecoveryRow & { snapshot?: { panel: Record<string,number> } })[] };

/** 星决蓄能与元素印记分账。没有开场蓄能、自然恢复和间隔证据时，只列已知收支，不扣伤害、不据此降名次。 */
export function energyReport(input: EnergyInput, team: TeamMemberState[], plan: SupportPlan | undefined, ledger: Ledger): EnergyReport {
  const { mainIndex, heroSkills, hero, skillSelections, soulData } = input;
  const main = team[mainIndex];
  const levels = skillSelections?.[main.heroId];
  const skills = heroSkills[main.heroId]?.skills ?? [];
  const soul = main.soul && soulData?.items[main.soul.id];
  const effect = soul && soulProfessionMatches(soul, PROFESSION_NAMES[hero.profession]) ? soul.skill?.id : undefined;
  const accounts = team.map(() => account());
  const { record, uncertain, ultimate, report } = accounts[mainIndex];
  const party = (line: number, source: string, value: number, reason: string) => {
    for (const a of accounts) a.record(line, source, value, reason);
  };
  const timed = ledger.rows[0]?.time !== undefined;
  const healingSouls = new Set<number>();
  for (const step of plan?.steps ?? []) {
    const { member, skill } = step, actor = team[member], a = accounts[member];
    const source = heroSkills[actor.heroId]?.skills.find(s => s.id === skill);
    if (source?.kind === '星决技') a.ultimate(0, skill, selectedSkillLevel(source, skillSelections?.[actor.heroId])?.energyCost);
    // 先付本次施放费用，再处理本体和可选操作。自己回能不能抵扣其他成员的星决。
    supportRecovery(actor.heroId, { step, skill, grade: actor.grade, timed, party, record: a.record, uncertain: a.uncertain });
    for(const payment of step.paid)if(payment.element==='风')a.record(0,skill,windRecovery(payment.count),'风共鸣实付回能（估算）');
    const item = actor.soul && soulData?.items[actor.soul.id];
    const carrier = input.data?.heroes.find(h => h.id === actor.heroId);
    if (actor.soul && item?.skill && carrier && soulProfessionMatches(item, PROFESSION_NAMES[carrier.profession])) {
      const id = item.skill.id;
      if (id === '1901020') for (const [el,n] of [...Object.entries(step.gained), ...Object.entries(step.later), ...Object.entries(step.derived?.gained ?? {})]) {
        for(let i=0;i<gainEvents(skill,el,n).length;i++)a.record(0, id, valuesFor(id, actor.soul.star)[0], `在场获得${el}印记`);
      }
      if (id === '1901150' && (step.extension === 'lightHeavy' || ['10700213', '10700222', '10800222', '11200212', '11200213'].includes(skill))) {
        if (healingSouls.has(member)) a.uncertain.add('嘟噜的自我修养6秒冷却');
        else a.record(0, id, valuesFor(id, actor.soul.star)[0], '含治疗技能首次施放');
        healingSouls.add(member);
      }
    }
    for (const seed of step.seeds ?? []) if (seed.energy) party(0, skill, seed.energy, `拾取${seed.picked}颗${seed.item}`);
    if (periodic[skill]?.immediate && !step.chase && !step.extension) recover(0,member,skill,periodic[skill].energy??0);
    if (!timed && (skill === '10800312' || skill === '11200213')) {
      for (const target of accounts) target.uncertain.add(skill === '11200213' ? '艾妮丝星决已计首次治疗回能，后续跳数取决于经过时间' : '队友周期恢复时点');
    }
    if (!timed && skill === '10800222' && actor.grade >= 2 && plan?.waitForHeal !== false) {
      uncertain.add('活力之灵首次治疗时点及当时主控归属，受疗主控可能恢复5点');
      if (actor.grade >= 4) a.uncertain.add('活力之灵每次治疗自身额外恢复1点，首次治疗时点未确认');
    }
  }
  const sequence = castSequence(ledger.rows.map(r => r.component));
  const entries: ConfiguredRecovery[] = [];
  const recovered = new Set<string>();
  let once = 0, every = 0, beforeUltimate: [number, number] | undefined;
  const contact = contactRecovery(main.heroId);
  const sources = timed ? supportPulses(plan) : [];
  const pulses = timed ? pulseSchedule(ledger.rows, sequence, sources) : undefined;
  function recover(line: number, member: number, skill: string, energy: number) {
    pulseRecovery(skill, team[member].grade, energy, line, party, accounts[member].record, record);
  }
  // 准备期首跳按交接时到账，不能回填到支援星决之前。
  for (const source of sources) if (source.resolved && !periodic[source.skill].immediate) recover(0, source.member, source.skill, source.energy);
  const traveler = team.findIndex((m, i) => m.heroId === '199001' && m.grade >= 2 && (i === mainIndex || plan?.steps?.some(s => s.member === i)));
  const last = new Map<string, number>();
  let travelerMs = 0;
  function ready(id: string, seconds: number, time: number | undefined, reason: string) {
    const before = last.get(id);
    if (before !== undefined && time === undefined) { uncertain.add(reason); return false; }
    if (before !== undefined && time !== undefined && time < endsAt(before,seconds)) return false;
    last.set(id, time ?? 0);
    return true;
  }
  if (traveler === mainIndex && !timed) uncertain.add('星临者每5秒恢复2点，经过秒数未知');
  for (const [index, row] of ledger.rows.entries()) {
    const d = row.component, action = actionOf(d), { start, cast, summon } = sequence[index];
    const skill = d.key.split(':')[0], line = (row.parent ?? index) + 1;
    if (traveler >= 0 && row.time !== undefined) {
      const { heroId, grade } = team[traveler];
      const gain = travelerRecovery(heroId, grade, travelerMs, row.time * 1000);
      if (gain) accounts[traveler].record(line, '199001:2', gain, '入战每5秒恢复');
      travelerMs = row.time * 1000;
    }
    for (const tick of pulses?.get(index) ?? []) recover(line, tick.member ?? mainIndex, tick.skill, tick.energy);
    for (const impact of row.impacts ?? []) if (impact.source.grade >= 1) {
      party(line, '10101412', 2, `队友${impact.source.member}木棺第${impact.round}轮冲击（${impact.time}秒）`);
    }
    if (row.skipped) {
      if (effect === '1901020' && main.soul) for (const el of Object.keys(row.resources?.gained ?? {})) {
        record(line, effect, valuesFor(effect, main.soul.star)[0], `本体获得${el}印记`);
      }
      continue;
    }
    if (row.seed?.energy) party(line, skill, row.seed.energy, `拾取${row.seed.picked}颗${row.seed.item}`);
    if (start && action === '星决技') {
      beforeUltimate ??= [once / 10000, every / 10000];
      const source = skills.find(s => s.id === skill && s.kind === '星决技');
      const amount = source && selectedSkillLevel(source, levels)?.energyCost;
      ultimate(line, skill, amount);
      if (periodic[skill]?.immediate) recover(line,mainIndex,skill,periodic[skill].energy??0);
    }
    const groups=d.finalElement ? [{...d,hits:d.hits-1},{nativeElementId:d.finalElement.id,recovery:d.finalElement.recovery,hits:1}]
      : d.hitRecovery && d.nativeHits ? Object.entries(d.hitRecovery).map(([el,recovery])=>({nativeElementId:+el,recovery,
      hits:d.nativeHits!.filter(h=>h[1]===+el).length})) : [d];
    for(const part of groups) if (!summon && part.nativeElementId && part.recovery && (part.recovery[0] || part.recovery[1])) {
      const [base, pet, intervalMs] = part.recovery;
      const role = hitRecoveryBp(base,row.snapshot?.panel);
      const key = `${cast}:${part.nativeElementId}`;
      if (!recovered.has(key)) once += role;
      recovered.add(key);
      every += role * part.hits;
      entries.push({ row: line, element: part.nativeElementId, hits: part.hits, role: role / 10000, pet: pet / 10000, intervalMs });
    }
    if (start && effect === '1901150' && main.soul && healingCast(skill, action, d)) {
      if (ready(effect, 6, row.time, '嘟噜的自我修养 6 秒冷却')) record(line, effect, valuesFor(effect, main.soul.star)[0], '施放含治疗效果的技能');
    }
    contact?.({ row, grade: main.grade, skill, line, start, cast, action, summon, timed, record, party, ready, uncertain });
    if(d.mark&&row.resources?.paid.风)record(line,skill,windRecovery(row.resources.paid.风),'风共鸣实付回能（估算）');
    if (!timed && start && !summon && d.type === 'normal' && ((skill === '10800312' && action === '星鸣技')
      || (skill === '11200213' && action === '星决技'))) uncertain.add('主控周期恢复时点');
    if (effect === '1901020' && main.soul && row.resources) {
      for (const [el,n] of Object.entries(row.resources.gained)) for(let i=0;i<gainEvents(skill,el,n).length;i++)
        record(line, effect, valuesFor(effect, main.soul.star)[0], `在场获得${el}印记`);
    }
  }
  const supports = team.flatMap(({ heroId }, member) => !heroId || member === mainIndex || !plan?.steps?.some(s => s.member === member)
    ? [] : [{ member, heroId, ...accounts[member].report() }]);
  return { ...report(), supports, configured: { entries, oncePerElementCast: once / 10000, perHit: every / 10000, beforeUltimate } };
}
