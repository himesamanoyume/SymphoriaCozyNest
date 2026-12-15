import type { TeamMemberState, TeamContext, ModEntry } from '../../logic/teamSolve';
import type { StatBundle } from '../../logic/stats';
import { mergeTeamMods, type TeamMods } from '../../logic/damage';
import { petExtraEffects, petSkillEffects } from '../../logic/petEffects';
import { withTransfers, type ActiveBonus } from '../rules/supportGear';
import type { Bonus } from '../rules/axisEffects';

// 交接以主控入场为零点。角色按已执行的动作绑定时长，不读取整段技能说明里的第一个秒数。
const lifetimes: Record<string, number> = {
  '10100313': 15, '10700313': 20, '11100112': 15, '11200101': 12, '11200213': 15, '19900813': 10,
  'grade:101008:1': 10, 'grade:102001:2': 15, 'grade:108002:6': 6, 'grade:111001:6': 20, 'grade:199008:6': 20,
};
function lifetime(id: string, grade: number, attribute?: string, stacks?: number) {
  const definition = petSkillEffects.get(id) ?? petExtraEffects.get(id);
  if (definition) {
    const effect = definition.effects.find(e => e.target.scope !== 'self' && (attribute
      ? e.kind === 'attribute' && e.attribute === attribute : e.kind === 'vulnerability' || e.kind === 'defenseReduction'));
    return effect?.duration;
  }
  if (id === '10800513' || !/^(?:grade:1\d{5}:\d|1\d{7})$/.test(id)) return;
  if (id === '10100313' && stacks === 2) return 24;
  if (id === '10800212') return grade >= 1 ? 20 : 10;
  return lifetimes[id] ?? 24;
}

/** 计时轴才需要将有时限的交接从常驻面板移到逐击快照。
 * 主控与求解共用同一批数据；不同持续时间或施放者不能共用缓存。 */
export function timedTransfers(ctx: TeamContext, team: TeamMemberState[], reductions: ModEntry[]) {
  const active: ActiveBonus[] = [], bundles: StatBundle[] = [], modEntries: ModEntry[] = [];
  function transfer(entry: StatBundle | ModEntry, label: string, seconds: number, values: Partial<Bonus>) {
    const source = { id: entry.sourceId!, member: entry.member, label, level: 1, text: entry.detail ?? '' };
    active.push({ effect: { ...values, source, status: `transfer:${active.length}`, threshold: 1 },
      count: entry.stacks ?? 1, seconds });
  }
  for (const bundle of ctx.bundles) {
    if (!bundle.sourceId || bundle.member === undefined) { bundles.push(bundle); continue; }
    const groups = new Map<number | undefined, Record<string, number>>();
    for (const [attr, value] of Object.entries(bundle.attributes)) {
      const end = lifetime(bundle.sourceId, team[bundle.member].grade, attr, bundle.stacks);
      const group = groups.get(end) ?? {};
      group[attr] = value;
      groups.set(end, group);
    }
    for (const [end, attributes] of groups) {
      if (end) transfer(bundle, bundle.name, end, { attributes });
      else bundles.push({ ...bundle, attributes });
    }
  }
  let mods: TeamMods = {};
  const entries = [...ctx.modEntries.filter(m => m.kind !== 'defenseReduction'), ...reductions];
  for (const entry of entries) {
    const { kind, element, value, member, sourceId } = entry;
    const end = sourceId && member !== undefined && kind !== 'breakNonOverload' ? lifetime(sourceId, team[member].grade) : undefined;
    const values = kind === 'vulnerability' && element ? { vulnerabilityElement: { [element]: value } }
      : kind === 'overloadElement' && element ? { overloadElement: { [element]: value } } : { [kind]: value };
    if (end && kind !== 'overloadElement' && kind !== 'damage') transfer(entry, entry.label, end, values);
    else { mods = mergeTeamMods(mods, values); modEntries.push(entry); }
  }
  return { ...ctx, bundles, mods, modEntries, preparedGear: withTransfers(ctx.preparedGear, active) };
}
