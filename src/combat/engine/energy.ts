import { PROFESSION_NAMES, selectedSkillLevel } from '../../logic/loadout';
import { soulProfessionMatches } from '../../logic/soulessence';
import type { TeamMemberState, TeamSolveInput } from '../../logic/teamSolve';
import type { AxisResult } from '../../logic/axis';
import type { SupportPlan } from '../optimizer/supportPlan';
import { valuesFor } from '../rules/values';
import { actionOf, castSequence } from './timeline';

export interface EnergyEntry {
  /** 0 = 队友准备，之后为原编辑轴行号，从 1 起。 */
  row: number;
  source: string;
  reason: string;
  amount: number;
}
export interface EnergyReport {
  events: EnergyEntry[];
  casts: number;
  cost: number;
  knownRecovery: number;
  /** 仅按已知收支算出的最大前缀缺口，不代表实际开场库存或可执行性。 */
  uncovered: number;
  uncertain: string[];
}

type EnergyInput = Pick<TeamSolveInput, 'hero' | 'heroSkills' | 'skillSelections' | 'soulData' | 'mainIndex'>;
type Ledger = { rows: Pick<AxisResult['rows'][number], 'component' | 'parent' | 'skipped' | 'before' | 'resources' | 'signal'>[] };

/** 星决蓄能与元素印记分账。没有开场蓄能、自然恢复和间隔证据时，只列已知收支，不扣伤害、不据此降名次。 */
export function energyReport(input: EnergyInput, team: TeamMemberState[], plan: SupportPlan | undefined, ledger: Ledger): EnergyReport {
  const { mainIndex, heroSkills, hero, skillSelections, soulData } = input;
  const main = team[mainIndex];
  const levels = skillSelections?.[main.heroId];
  const skills = heroSkills[main.heroId]?.skills ?? [];
  const soul = main.soul && soulData?.items[main.soul.id];
  const effect = soul && soulProfessionMatches(soul, PROFESSION_NAMES[hero.profession]) ? soul.skill?.id : undefined;
  const events: EnergyEntry[] = [];
  const uncertain = new Set<string>();
  let casts = 0, cost = 0, recovery = 0, uncovered = 0;
  // 数据中的固定恢复可含小数（如 3.2 点），累计时使用整数百分之一点。
  function record(row: number, source: string, amount: number, reason: string) {
    if (!amount) return;
    events.push({ row, source, amount, reason });
    const units = Math.round(amount * 100);
    if (units > 0) recovery += units;
    else cost -= units;
    uncovered = Math.max(uncovered, cost - recovery);
  }
  for (const step of plan?.steps ?? []) {
    for (const seed of step.seeds ?? []) if (seed.energy) record(0, step.skill, seed.energy, `拾取${seed.picked}颗${seed.item}`);
    if (step.skill === '10800312' || step.skill === '11200213') uncertain.add('队友周期恢复时点');
  }
  const sequence = castSequence(ledger.rows.map(r => r.component));
  const completed = new Set<number>();
  const echoParts = new Map<number, Set<number>>();
  let healSoulUsed = false, glow = false;
  for (const [index, row] of ledger.rows.entries()) {
    const d = row.component, action = actionOf(d), { start, cast, summon } = sequence[index];
    const skill = d.key.split(':')[0], line = (row.parent ?? index) + 1;
    if (row.skipped) {
      if (effect === '1901020' && main.soul) for (const el of Object.keys(row.resources?.gained ?? {})) {
        record(line, effect, valuesFor(effect, main.soul.star)[0], `本体获得${el}印记`);
      }
      continue;
    }
    if (start && action === '星决技') {
      const source = skills.find(s => s.id === skill && s.kind === '星决技');
      const amount = source && selectedSkillLevel(source, levels)?.energyCost;
      casts++;
      if (amount == null || !Number.isFinite(amount) || amount < 0) uncertain.add(`${skill} 星决开销`);
      else record(line, skill, -amount, '施放星决技');
    }
    if (start && effect === '1901150' && main.soul && (
      (action === '星决技' && (skill === '10700213' || skill === '11200213')) || (action === '星鸣技' && skill === '11200212'))) {
      if (healSoulUsed) uncertain.add('嘟噜的自我修养 6 秒冷却');
      else record(line, effect, valuesFor(effect, main.soul.star)[0], '施放含治疗效果的技能');
      healSoulUsed = true;
    }
    if (main.heroId === '109001' && main.grade >= 2 && d.type === 'overload' && !summon) {
      record(line, '10900161', 3 * d.hits, '二定弦超限伤害命中');
    }
    if (row.signal?.kind === 'ignite') record(line, '10800161', 3, '获得炽腾');
    if (row.signal?.kind === 'bond' && main.grade >= 4) uncertain.add('与君结缘每秒恢复3点，持续时点未知');
    if (!summon && d.type === 'normal') {
      const id = d.nativeElementId;
      if (main.grade >= 4 && (id === 108001185 || id === 108001187)) record(line, skill, d.hits, '派生重击连续戳刺');
      if (main.grade >= 4 && start && d.block === '10900201:3') {
        if (events.some(e => e.source === '10900201')) uncertain.add('夏儿重击第二型 10 秒冷却');
        else record(line, skill, 3, '重击第二型');
      }
      if (main.heroId === '101003' && main.grade >= 4) {
        if (glow && (d.nativeSkillId === '48006001' || action === '精准防御')) record(line, skill, 5 * d.hits, '灼灼期间普攻第五段或精准防御命中');
        if (action === '星鸣技' || action === '星决技' || action === '精准防御' || id === 101003110 || id === 101003111) glow = true;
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
      if (start && d.block === '10100701:2') record(line, skill, 2, '派生重击');
      if (skill === '10900101' && action === '重击' && row.before['雷'] > 0) record(line, skill, d.hits, '持有雷印记时重击命中');
      if (main.grade >= 1 && skill === '19900112' && action === '星鸣技') record(line, skill, d.hits, '一定弦星鸣命中');
      if (start && ((skill === '10800312' && action === '星鸣技') || (skill === '11200213' && action === '星决技'))) uncertain.add('主控周期恢复时点');
    }
    if (effect === '1901020' && main.soul && row.resources) {
      // 与时间线的 gain 一致：同次同元素实际到账为一次，不按目标或产出枚数放大。
      for (const el of Object.keys(row.resources.gained)) record(line, effect, valuesFor(effect, main.soul.star)[0], `在场获得${el}印记`);
    }
  }
  return { events, casts, cost: cost / 100, knownRecovery: recovery / 100, uncovered: uncovered / 100, uncertain: [...uncertain] };
}
