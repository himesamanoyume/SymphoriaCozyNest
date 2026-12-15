import { PROFESSION_NAMES, selectedSkillLevel } from '../../logic/loadout';
import { soulProfessionMatches } from '../../logic/soulessence';
import type { TeamMemberState, TeamSolveInput } from '../contracts';
import type { AxisResult } from '../../logic/axis';
import type { SupportPlan } from '../optimizer/supportPlan';
import { valuesFor } from '../rules/values';
import { supportHeavyHits } from '../rules/preparation';
import { igniteThrusts } from '../formulas/healing';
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
type Ledger = { rows: Pick<AxisResult['rows'][number], 'component' | 'parent' | 'skipped' | 'before' | 'resources' | 'signal' | 'time' | 'seed' | 'impacts'>[] };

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
    if (skill === '10101412' && actor.grade >= 2) party(0, skill, 2, '召唤木棺触发二定弦冲击');
    if (step.extension === 'enhanceEcho') party(0, skill, 2, '芃芃派生重击');
    if (step.extension === 'summerSpear' && actor.grade >= 4) a.record(0, skill, 3, '重击第二型');
    if (step.extension === 'electricCharge' && actor.grade >= 1) a.record(0, skill, 6, '蓄电满蓄力三箭全中估算');
    if (skill === '10700312') a.record(0, skill, 5, '星鸣全中估算');
    if (skill === '10700301' && step.extension === 'heavyII') a.record(0, skill, 3, '星鸣后派生重击第二型');
    if (skill === '10700321' && actor.grade >= 4) {
      a.record(0, '10700361', 15, '四定弦入场攻击首次命中');
      a.uncertain.add('阿比四定弦20秒冷却');
    }
    if (['10800121', '10800112', '10800113'].includes(skill) || (step.extension === 'tigerBasics' && step.paid.length)) {
      a.record(0, skill, 3, '获得炽腾');
    }
    if (step.extension === 'igniteHeavy' && actor.grade >= 4) a.record(0, skill, igniteThrusts, '派生重击连续戳刺全中估算');
    if (!timed && skill === '10101013' && actor.grade >= 4) a.uncertain.add('与君结缘每秒恢复3点，持续时点未知');
    if (skill === '19900112' && actor.grade >= 1) a.record(0, skill, 9, '星鸣九击全中估算');
    if (step.extension === 'travelerHeavy' && actor.grade >= 1) a.record(0, skill, supportHeavyHits.travelerHeavy.hits[0], '派生重击九击全中估算');
    if (!timed && skill === '19900112' && actor.grade >= 2) a.uncertain.add('星临者每5秒恢复2点，经过秒数未知');
    if (skill === '19900113' && actor.grade >= 6) a.record(0, skill, 5, '星决首击命中');
    if (actor.heroId === '109001' && actor.grade >= 2 && (skill === '10900113' || step.chase || step.extension === 'radiantFourth')) {
      a.record(0, skill, 3 * step.paid.length, '二定弦按超限事件恢复');
    }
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
    if (skill === '11200213' && actor.grade >= 6 && step.paid.length) party(0, skill, 8, '艾妮丝六定弦星决超限');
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
  const completed = new Set<number>();
  const echoParts = new Map<number, Set<number>>();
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
  let travelerTicks = 0, glowUntil = -1;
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
    if (main.heroId === '109001' && main.grade >= 2 && d.type === 'overload' && !summon) {
      record(line, '10900161', 3 * d.hits, '二定弦超限伤害命中');
    }
    if (d.mark?.skillId === '11200213' && main.grade >= 6 && d.type === 'overload') party(line, skill, 8, '六定弦星决超限后全队恢复');
    if (main.grade >= 1 && (d.nativeElementId === 480141014 || d.nativeElementId === 480141031)) party(line, skill, 2, '木棺施放冲击');
    if (row.signal?.kind === 'ignite') record(line, '10800161', 3, '获得炽腾');
    if (row.signal?.kind === 'chargedArrow' && main.grade >= 1) record(line, '10800301', 6, '蓄电满蓄力三箭全中估算');
    if (!timed && row.signal?.kind === 'bond' && main.grade >= 4) uncertain.add('与君结缘每秒恢复3点，持续时点未知');
    if (!summon && d.type === 'normal') {
      const id = d.nativeElementId;
      if (main.grade >= 4 && (id === 108001185 || id === 108001187)) record(line, skill, d.hits, '派生重击连续戳刺');
      if (main.grade >= 4 && start && d.block === '10900201:3') {
        if (ready('summer', 10, row.time, '夏儿重击第二型 10 秒冷却')) record(line, skill, 3, '重击第二型');
      }
      if (main.heroId === '101003' && main.grade >= 4) {
        const now = row.time ?? 0;
        if (glowUntil > now && (d.nativeSkillId === '48006001' || action === '精准防御')) record(line, skill, 5 * d.hits, '灼灼期间普攻第五段或精准防御命中');
        if ((start && (action === '星鸣技' || action === '星决技' || action === '精准防御')) || id === 101003110 || id === 101003111) glowUntil = now + 24;
      }
      if (skill === '10700312' && action === '星鸣技' && id) {
        const seen = echoParts.get(cast) ?? new Set<number>();
        echoParts.set(cast, seen);
        if ((id === 107003063 && d.hits === 5) || (id === 107003113 && d.hits === 1) || (id === 107003153 && d.hits === 3)) seen.add(id);
        if (seen.size === 3 && !completed.has(cast)) {
          completed.add(cast);
          record(line, skill, 5, '星鸣本体全部命中');
        }
      }
      if (start && d.block === '10700301:2') record(line, skill, 3, '重击第二型');
      if (start && d.block === '10100701:2') party(line, skill, 2, '派生重击');
      if (skill === '10900101' && action === '重击' && row.before['雷'] > 0) record(line, skill, d.hits, '持有雷印记时重击命中');
      if (main.grade >= 1 && d.nativeSkillId === '19900112' && action === '星鸣技') record(line, skill, d.hits, '一定弦星鸣命中');
      if (main.grade >= 1 && d.block === '19900101:2') record(line, skill, d.hits, '一定弦派生重击命中');
      if (main.grade >= 6 && id === 199001071) record(line, skill, 5, '六定弦星决首击命中');
      if (skill === '10700321' && start && action === '完美招架') record(line, skill, 3, '完美招架反击');
      if (main.heroId === '107003' && main.grade >= 4 && action !== '星结合击' && !d.secondary) {
        if (ready('abby', 20, row.time, '阿比四定弦20秒冷却')) record(line, '10700361', 15, timed ? '四定弦冷却后首次命中' : '四定弦首次攻击命中');
      }
      if (!timed && start && ((skill === '10800312' && action === '星鸣技') || (skill === '11200213' && action === '星决技'))) uncertain.add('主控周期恢复时点');
    }
    if (effect === '1901020' && main.soul && row.resources) {
      // 与时间线的 gain 一致：同次同元素实际到账为一次，不按目标或产出枚数放大。
      for (const el of Object.keys(row.resources.gained)) record(line, effect, valuesFor(effect, main.soul.star)[0], `在场获得${el}印记`);
    }
  }
  const supports = team.flatMap(({ heroId }, member) => !heroId || member === mainIndex || !plan?.steps?.some(s => s.member === member)
    ? [] : [{ member, heroId, ...accounts[member].report() }]);
  return { ...report(), supports, configured: { entries, oncePerElementCast: once / 10000, perHit: every / 10000, beforeUltimate } };
}
