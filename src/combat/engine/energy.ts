import { PROFESSION_NAMES, selectedSkillLevel } from '../../logic/loadout';
import { soulProfessionMatches } from '../../logic/soulessence';
import type { TeamMemberState, TeamSolveInput } from '../contracts';
import type { SupportPlan } from '../optimizer/supportPlan';
import { valuesFor } from '../rules/values';
import { contactRecovery, supportRecovery, type RecoveryRow } from '../rules/recovery';
import { actionOf, castSequence } from './timeline';
import { pulseSchedule, supportPulses } from './clock';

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
type Ledger = { rows: RecoveryRow[] };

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
    const item = actor.soul && soulData?.items[actor.soul.id];
    const carrier = input.data?.heroes.find(h => h.id === actor.heroId);
    if (actor.soul && item?.skill && carrier && soulProfessionMatches(item, PROFESSION_NAMES[carrier.profession])) {
      const id = item.skill.id;
      if (id === '1901020') for (const el of [...Object.keys(step.gained), ...Object.keys(step.later), ...Object.keys(step.derived?.gained ?? {})]) {
        a.record(0, id, valuesFor(id, actor.soul.star)[0], `在场获得${el}印记`);
      }
      if (id === '1901150' && (step.extension === 'lightHeavy' || ['10700213', '10700222', '10800222', '11200212', '11200213'].includes(skill))) {
        if (healingSouls.has(member)) a.uncertain.add('嘟噜的自我修养6秒冷却');
        else a.record(0, id, valuesFor(id, actor.soul.star)[0], '含治疗技能首次施放');
        healingSouls.add(member);
      }
    }
    for (const seed of step.seeds ?? []) if (seed.energy) party(0, skill, seed.energy, `拾取${seed.picked}颗${seed.item}`);
    if (!timed && (skill === '10800312' || (skill === '11200213' && plan?.waitForHeal !== false))) {
      for (const target of accounts) target.uncertain.add(skill === '11200213' ? '艾妮丝星决每次获治疗全队恢复1点，首次治疗时点与次数待确认' : '队友周期恢复时点');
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
    const grade = team[member].grade;
    if (skill === '11200213') party(line, skill, energy, '艾妮丝星决周期治疗');
    if (skill === '10800312') party(line, skill, energy, '米蒂星鸣周期回能');
    if (skill === '10101061' && grade >= 4) accounts[member].record(line, skill, energy, '与君结缘期间每秒恢复');
    if (skill === '10800222') {
      if (grade >= 2) record(line, skill, 5, '活力之灵治疗主控');
      if (grade >= 4) accounts[member].record(line, skill, 1, '活力之灵治疗自身额外恢复');
    }
  }
  // 准备期首跳按交接时到账，不能回填到支援星决之前。
  for (const source of sources) if (source.resolved) recover(0, source.member, source.skill, source.energy);
  const traveler = team.findIndex((m, i) => m.heroId === '199001' && m.grade >= 2 && (i === mainIndex || plan?.steps?.some(s => s.member === i)));
  const last = new Map<string, number>();
  let travelerTicks = 0;
  function ready(id: string, seconds: number, time: number | undefined, reason: string) {
    const before = last.get(id);
    if (before !== undefined && time === undefined) { uncertain.add(reason); return false; }
    if (before !== undefined && time !== undefined && time - before < seconds) return false;
    last.set(id, time ?? 0);
    return true;
  }
  if (traveler === mainIndex && !timed) uncertain.add('星临者每5秒恢复2点，经过秒数未知');
  for (const [index, row] of ledger.rows.entries()) {
    const d = row.component, action = actionOf(d), { start, cast, summon } = sequence[index];
    const skill = d.key.split(':')[0], line = (row.parent ?? index) + 1;
    if (traveler >= 0 && row.time !== undefined) {
      const ticks = Math.floor(row.time / 5);
      if (ticks > travelerTicks) accounts[traveler].record(line, '199001:2', (ticks - travelerTicks) * 2, '入战每5秒恢复');
      travelerTicks = ticks;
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
    }
    if (!summon && d.nativeElementId && d.recovery && (d.recovery[0] || d.recovery[1])) {
      const [role, pet, intervalMs] = d.recovery;
      const key = `${cast}:${d.nativeElementId}`;
      if (!recovered.has(key)) once += role;
      recovered.add(key);
      every += role * d.hits;
      entries.push({ row: line, element: d.nativeElementId, hits: d.hits, role: role / 10000, pet: pet / 10000, intervalMs });
    }
    if (start && effect === '1901150' && main.soul && (
      (action === '星决技' && (skill === '10700213' || skill === '11200213')) || (action === '星鸣技' && skill === '11200212')
      || (action === '星携技' && (skill === '10700222' || skill === '10800222'))
      || d.nativeElementId === 112002008 || d.nativeElementId === 112002116 || d.block === '10800101:2')) {
      if (ready(effect, 6, row.time, '嘟噜的自我修养 6 秒冷却')) record(line, effect, valuesFor(effect, main.soul.star)[0], '施放含治疗效果的技能');
    }
    contact?.({ row, grade: main.grade, skill, line, start, cast, action, summon, timed, record, party, ready, uncertain });
    if (!timed && start && !summon && d.type === 'normal' && ((skill === '10800312' && action === '星鸣技')
      || (skill === '11200213' && action === '星决技'))) uncertain.add('主控周期恢复时点');
    if (effect === '1901020' && main.soul && row.resources) {
      // 与时间线的 gain 一致：同次同元素实际到账为一次，不按目标或产出枚数放大。
      for (const el of Object.keys(row.resources.gained)) record(line, effect, valuesFor(effect, main.soul.star)[0], `在场获得${el}印记`);
    }
  }
  const supports = team.flatMap(({ heroId }, member) => !heroId || member === mainIndex || !plan?.steps?.some(s => s.member === member)
    ? [] : [{ member, heroId, ...accounts[member].report() }]);
  return { ...report(), supports, configured: { entries, oncePerElementCast: once / 10000, perHit: every / 10000, beforeUltimate } };
}
