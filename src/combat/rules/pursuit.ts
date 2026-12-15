import type { ModEntry, TeamHeroSkills, TeamMemberState } from '../contracts';
import type { SupportPayment } from '../optimizer/supportPlan';

/** 趁胜追击只接受这四组动作的实际支付；破架势只影响伤害读取，不改变层数。 */
const actions: Record<string, string> = {
  '10700301': '派生重击', '11100101': '追击', '11200101': '派生重击', '19900301': '蓄力重击',
};
export function pursuitActions(hero: string) {
  const basic = `${hero}01`;
  if (actions[basic]) return [basic, `${hero}13`];
}

export function pursuitCredits(payments: readonly SupportPayment[], team: TeamMemberState[], main: number, skills: TeamHeroSkills) {
  const credited = new Map<string, ModEntry>();
  let remaining = 6;
  for (const { member, skill, count } of payments) {
    if (!remaining) break;
    if (member === main || count <= 0) continue;
    const id = team[member]?.heroId;
    if (!pursuitActions(id)?.includes(skill)) continue;
    const source = skills[id]?.skills.find(s => s.id === skill);
    if (!source) continue;
    const key = `${member}:${skill}`;
    const stacks = (credited.get(key)?.stacks ?? 0) + Math.min(count, remaining);
    credited.set(key, { member, sourceId: skill, label: `队友${member} · ${skills[id].name} · ${actions[skill] ?? source.title}`,
      kind: 'breakNonOverload', stacks, value: 10 * stacks, detail: '每实付一枚印记叠一层趁胜追击，全队共用六层上限。' });
    remaining -= Math.min(count, remaining);
  }
  return credited.values();
}
