import type { TeamMemberState, TeamContext, ModEntry } from '../contracts';
import type { StatBundle } from '../../logic/stats';
import { mergeTeamMods, type TeamMods } from '../../logic/damage';
import { petExtraEffects, petSkillEffects } from '../../logic/petEffects';
import { durationOf, withTransfers, type ActiveBonus } from '../rules/supportGear';
import { compileAxisEffects, type AxisSource, type Bonus } from '../rules/axisEffects';
import { createBattle } from './events';
import { supportPulses } from './clock';
import { scaleSupport } from '../rules/support';
import type { LoadoutData } from '../../logic/loadout';

// 交接以主控入场为零点。角色按已执行的动作绑定时长，不读取整段技能说明里的第一个秒数。
const lifetimes: Record<string, number> = {
  '10100313': 15, '10200122': 6, '10700313': 20, '11100112': 15, '11200101': 12, '19900813': 10,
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
export function timedTransfers(ctx: TeamContext, team: TeamMemberState[], reductions: ModEntry[], data: LoadoutData, gear: AxisSource[][]) {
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
  const prepared = withTransfers(ctx.preparedGear, active);
  const pulses = supportPulses(ctx.support);
  if (!prepared || !pulses.length) return { ...ctx, bundles, mods, modEntries, preparedGear: prepared };
  const effects = [...prepared.active];
  for (const { member, skill, action } of pulses) {
    if (skill !== '10800222' && skill !== '11200213') continue;
    // 不等待首跳时也要保留可触发条款，但不能在第一次治疗前加面板。
    function refresh(candidate: ActiveBonus) {
      const { source, status } = candidate.effect;
      const i = effects.findIndex(b => b.effect.source.member === member && b.effect.source.id === source.id
        && (b.effect.status === status || status.startsWith('healer:')));
      if (i < 0) effects.push({ ...candidate, pending: true, refreshOnHeal: skill });
      else effects[i] = { ...effects[i], refreshOnHeal: skill };
    }
    const actor = team[member], hero = data.heroes.find(h => h.id === actor.heroId);
    if (!hero) continue;
    const water = skill === '10800222';
    if (water || actor.grade >= 4) {
      const id = water ? '10800261' : 'grade:112002:4';
      const label = `队友${member} · ${hero.name} · ${water ? '萨满的祈愿' : '四定弦'}`;
      const source = { member, id, level: 1, label, text: '治疗时触发，后续治疗刷新24秒。' };
      const attributes = water ? scaleSupport(id, hero, actor.level, actor.grade) : { 127: 1000 };
      refresh({ effect: { source, status: `healer:${id}`, attributes }, count: 1, seconds: 24 });
    }
    // 在来源视角试发一次周期治疗，仅提取该动作有权刷新的受疗状态，不执行其他角色的装备。
    const program = compileAxisEffects(gear[member]);
    const probe = createBattle(program.triggers);
    probe.dispatch({ kind: 'heal', actor: 'main', target: 'main', action, skill });
    for (const effect of program.bonuses) {
      const count = probe.stacks(effect.status);
      if (count && effect.recipient === 'healed') refresh({ effect, count, seconds: durationOf(program, effect.status) });
    }
  }
  const key = JSON.stringify([prepared.key, pulses, effects.filter(e => e.pending)]);
  return { ...ctx, bundles, mods, modEntries, preparedGear: { ...prepared, active: effects, key, pulses } };
}
