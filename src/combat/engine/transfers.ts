import type { TeamMemberState, TeamContext, ModEntry } from '../contracts';
import type { StatBundle } from '../../logic/stats';
import { mergeTeamMods, type TeamMods } from '../../logic/damage';
import { isWindField, windFieldWindows, petExtraEffects, petSkillEffects, petDuration } from '../../logic/petEffects';
import { durationOf, withTransfers, type ActiveBonus } from '../rules/supportGear';
import { compileAxisEffects, type AxisSource, type Bonus } from '../rules/axisEffects';
import { createBattle } from './events';
import { supportPulses } from './clock';
import { scaleSupport } from '../rules/support';
import type { LoadoutData } from '../../logic/loadout';
import type { TeamBuff } from '../../logic/team';
import type { PetFacts } from '../rules/petFacts';
import { transferWindow } from '../rules/transferWindows';
import { windFreedomMs } from '../rules/petConditions';

function lifetime(id: string, grade: number, attribute?: string, stacks?: number) {
  if (petSkillEffects.has(id) || petExtraEffects.has(id)) return petDuration(id, attribute);
  const window = transferWindow(id, grade, stacks);
  if (window === undefined && /^(?:grade:1\d{5}:\d|1\d{7})$/.test(id)) throw Error(`角色交接缺少时限规则 ${id}`);
  return window === 'shield' ? undefined : window;
}

/** 计时轴才需要将有时限的交接从常驻面板移到逐击快照。
 * 主控与求解共用同一批数据；不同持续时间或施放者不能共用缓存。 */
export function timedTransfers(ctx: TeamContext, team: TeamMemberState[], reductions: ModEntry[], data: LoadoutData, gear: AxisSource[][],
  petWindows: { member: number; buff: TeamBuff }[], facts?: PetFacts,formulaBases:Record<number,Record<string,number>>={}) {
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
    // 交接的一层与木棺后续魂影共用来源，首次周期全中时直接刷新到三层，不叠两份减防。
    if (sourceId === 'grade:101014:6' && ctx.support?.coffin?.stage === 3 && kind === 'defenseReduction') continue;
    const values = kind === 'vulnerability' && element ? { vulnerabilityElement: { [element]: value } }
      : kind==='resistanceReduction' && element ? {resistanceReduction:{[element]:value}}
      : kind === 'overloadElement' && element ? { overloadElement: { [element]: value } } : { [kind]: value };
    if (end && kind !== 'overloadElement' && kind !== 'damage') transfer(entry, entry.label, end, values);
    else { mods = mergeTeamMods(mods, values); modEntries.push(entry); }
  }
  // 同组领域先按属性去重，时间推进时允许长效低档接替，不能在交接时永久丢弃。
  const permanent = new Map<string, StatBundle>();
  const pending = new Map<string, ActiveBonus>();
  for (const { member, buff } of petWindows) {
    const source = { id: buff.id, member, level: 1, label: `奇波 ${buff.source} · ${buff.title}`, text: buff.text };
    if (buff.id === '533802') {
      // 指定随机结果按每轮相同分支估算；间隔10秒短于16秒持续时间，触发后连续有效。
      const prior = facts?.[team[member].pet!];
      const defense = prior?.randomDebuff === 'defense';
      if (defense ? mods.flatDefenseReduction : modEntries.some(e => e.sourceId === buff.id && e.kind === 'vulnerability')) continue;
      const begins = 10 - (prior?.elapsed ?? 0);
      if ((pending.get(buff.group)?.begins ?? Infinity) > begins) pending.set(buff.group, { begins, count: 1,
        effect: { status: buff.group, source, ...(defense ? { flatDefenseReduction: 480 } : { vulnerability: 10 }) } });
      continue;
    }
    for (const [attr, amount] of Object.entries(buff.attributes)) {
      const status = `pet:${buff.group}:${attr}`, attributes = { [attr]: amount };
      if(buff.id==='536017') {
        // 3秒检查、3.2秒持续，按持续在队估算，首次成功之后连续覆盖。
        const begins=(windFreedomMs-Math.round((facts?.[team[member].pet!]?.elapsed??0)*1000))/1000;
        if(begins>0){active.push({effect:{status,source,attributes},count:1,begins});continue;}
      }
      // 飞绒风场持续 8 秒，每 2 秒发放一层并刷新 4 秒。计时轴以交接为零点，
      // 不由 priorTechniques 预付层数。重叠区间共用状态键，多只同组只取最高档。
      if (isWindField(buff.id) && attr === '53') {
        for (const {begins, seconds, count} of windFieldWindows) {
          active.push({ effect: { status, source, attributes }, count, begins, seconds });
        }
        continue;
      }
      const duration = petDuration(buff.id, attr);
      const seconds = buff.group === '532071' && duration ? duration - (facts?.[team[member].pet!]?.elapsed ?? 0) : duration;
      if (seconds) active.push({ effect: { status, source, attributes }, count: 1, seconds });
      else if (!permanent.has(status) || permanent.get(status)!.attributes[attr] < amount) {
        permanent.set(status, { name: source.label, member, sourceId: buff.id, detail: buff.text, attributes, white: false });
      }
    }
  }
  bundles.push(...permanent.values());
  active.push(...pending.values());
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
      const attributes = water ? scaleSupport(id, hero, actor.level, actor.grade,1,formulaBases[member]) : { '21:301': 1000 };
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
