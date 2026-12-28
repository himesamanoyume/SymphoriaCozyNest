import type { LoadoutData, HeroSkillsMap } from '../../src/logic/loadout';
import { PROFESSION_NAMES } from '../../src/logic/loadout';
import { computeStats } from '../../src/logic/stats';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import type { HeroSegmentBundle } from '../../src/logic/heroSegments';
import { defaultPetBuild, mutableFactors, selectedFactors, type PetBuildData, type PetBuild } from '../../src/logic/petBuild';
import { evaluatePetTechnique, petOutputPanel } from '../../src/logic/petOutput';
import { petTeamBuffs, petTechniques, type PetSkillsMap } from '../../src/logic/team';
import { soulProfessionMatches, type SoulessenceData } from '../../src/logic/soulessence';
import { petReports } from '../../src/combat/engine/petReport';
import { openingBonuses, priorTechnique } from '../../src/combat/rules/petOpening';
import { petRecovery, passiveHeal, conditionalRecovery, selfRecovery } from '../../src/combat/formulas/petRecovery';
import { petPayment } from '../../src/combat/rules/petPayment';
import { maxChoice } from '../../src/combat/optimizer/candidates';
import { mainSkillProgram, mainSkillIds } from '../../src/combat/rules/mainSkills';
import { compileSkills, resolveAxis } from '../../src/combat/axisCompiler';
import { compileAxisEffects } from '../../src/combat/rules/axisEffects';
import { criticalRules, permanentTeamSoul, staticSouls } from '../../src/combat/rules/gear';
import { energyReport } from '../../src/combat/engine/energy';
import { mainLedger } from '../../src/combat/engine/axisFacts';
import { createBattle, type Event } from '../../src/combat/engine/events';
import { timelineCache } from '../../src/combat/engine/timeline';
import { targetStagger } from '../../src/combat/engine/targetStagger';
import { actionOf } from '../../src/combat/engine/casts';
import { planSupports } from '../../src/combat/optimizer/planSupports';
import { collectTeamContext } from '../../src/combat/engine/teamContext';
import type { DamageComponent } from '../../src/logic/skills';
import { targetSet } from '../../src/combat/rules/equipment';
import { petAttackDown } from '../../src/combat/formulas/petAttackDown';
import { petAfterHit } from '../../src/combat/formulas/petAfterHit';
import type { PetCastFacts } from '../../src/combat/rules/petProgram';
import type { TeamMemberState } from '../../src/combat/contracts';

interface Witness { source: string; owner: string; paths: string[]; scenario?: string }
const target = { ...DEFAULT_TARGET, enemyCategory: 'Boss', broken: true, enemyElements: ['暗'] };
const samples: Record<string, PetCastFacts> = {
  '进战满血': { hpPercent: 100, elapsed: 0, defeatedEnemy: true, incomingHits: 2, shieldContacts: 1, normalCasts: 3 },
  '四十秒星光': { hpPercent: 80, elapsed: 40, priorTechniques: 1, marksGained: 2 },
  '十秒低血': { hpPercent: 20, elapsed: 10, normalCasts: 3, normalHits: 3, randomDebuff: 'vulnerability', tookDot: true, partnerDefeated: true },
};
const elements = ['风', '木', '水', '火', '冰', '雷', '地', '暗', '光'];
const allMarks = Object.fromEntries(elements.map(el => [el, 5]));
const member = (heroId: string): TeamMemberState => ({ heroId, level: 100, grade: 6, equipment: [], pet: null });

/** 反事实试装：只比较数值、到账和实际事件，不能用名字、因子 ID、说明文字或“存在定义”充当效果。
 * 每项只保留一份可重放的见证。此处不判断数值是否与客户端一致。 */
export function probePets(builds: PetBuildData, pets: PetSkillsMap) {
  const results: Witness[] = [], problems: string[] = [];
  const catalog = Object.entries(builds.pets).filter(([id]) => petTechniques(pets[id]).length);
  function probe(id: string, build: PetBuild, facts: PetCastFacts, builds: PetBuildData) {
    const profile = builds.pets[id], skill = petTechniques(pets[id])[0];
    const team = [{ ...member('107001'), pet: id, petBuild: build }];
    const panel = petOutputPanel(builds, id, build)!;
    const factors = panel.factors;
    const opening = openingBonuses(team, 0, builds);
    const payment = petPayment(skill, profile, allMarks);
    const outcome = evaluatePetTechnique(builds, id, pets[id], build, () => target, { ...opening, payment, facts,
      prior: priorTechnique(profile.traits, allMarks, ['50036001']), supply: { mark: true, thunder: true, ailment: true } });
    const report = petReports({ petMap: pets, petBuildData: builds, mainIndex: 0, preparation: { petFacts: { [id]: facts } } },
      team, undefined, [{ time: 40, resources: undefined }], target)[0]!;
    const { speed, afterCast, movement, energy, energyPercent, efficiency, healthCost, refresh, defense, post } = report.resource;
    const recipients = [{ name: '搭档', hp: 10000, partner: true }];
    const buffs = petTeamBuffs(pets[id], { elements, isPartner: true }, { data: builds, profile, build, facts });
    return {
      panel: panel.totals, team: buffs.map(b => [b.attributes, b.vulnerability, b.overloadElement, b.flatDefenseReduction, b.defenseReduction]),
      opening: [opening.attributes, opening.allElement], score: outcome.total,
      recovery: [...petRecovery(skill.id, panel.totals, factors, facts), ...conditionalRecovery(skill.id, panel.totals, factors, facts),
        selfRecovery(skill.id, panel.totals, factors, facts)].filter(Boolean).map(r => r!.total),
      passive: [...factors, ...profile.traits].flatMap(f => {
        const receipt = passiveHeal(f.id, { base: panel.base, total: panel.totals }, factors, recipients, facts, 40);
        return receipt?.count ? receipt.recipients.map(r => receipt.count * r.amount) : [];
      }),
      resources: { speed, afterCast, movement, energy, energyPercent, efficiency, healthCost, refresh, defense, post },
      growth: report.growth, stagger: report.stagger, control: report.control?.applied ? report.control.name : undefined,
      protections: report.resource.effects.flatMap(({ effect }) => [effect.immune, effect.reduceTaken, effect.cleanse, effect.skillDamage].filter(Boolean)),
      afterHit: profile.traits.map(t => petAfterHit(t.id, outcome.parts)).filter(Boolean).map(r => r?.kind === 'drain' ? r.amount : r?.chance),
    };
  }
  type Sample = ReturnType<typeof probe>;
  const baselines = new Map<string, Sample>();
  function witness(source: string, id: string, sample: string, a: Sample, b: Sample) {
    const paths = (Object.keys(a) as (keyof Sample)[]).filter(k => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
    if (!paths.length) return false;
    results.push({ source, owner: id, scenario: sample, paths });
    return true;
  }
  // 优先用多击、攻防治疗和超限各有代表的物种试装；未观察到差异时继续遍历，不能只抽前几只。
  const preferred = ['500753', '500754', '500039', '500002', '500871'];
  const candidates = [...catalog].sort(([a], [b]) => {
    const rank = (id: string) => preferred.includes(id) ? preferred.indexOf(id) : preferred.length;
    return rank(a) - rank(b);
  });
  const legal = new Set(catalog.flatMap(([, p]) => mutableFactors(builds, p).map(f => f.id)));
  for (const f of builds.factors) {
    const source = `factor:${f.id}`;
    const innate = catalog.filter(([, p]) => p.innate.includes(f.id));
    const owners = innate.length ? innate : f.rarity === 6 ? candidates.filter(([, p]) => p.shiny.includes(f.id)) : legal.has(f.id) ? candidates : [];
    if (!owners.length) { results.push({ source, owner: '', paths: ['无合法槽位'] }); continue; }
    let observed = false;
    for (const [id, profile] of owners) {
      const base = defaultPetBuild(profile);
      const build = innate.length ? { ...base, innate: f.id } : f.rarity === 6 ? { ...base, shiny: true, shinyFactor: f.id } : { ...base, learned: [f.id] };
      if (selectedFactors(builds, profile, build)[0]?.id !== f.id) continue;
      for (const [scenario, facts] of Object.entries(samples)) {
        const key = `${id}:${scenario}`;
        if (!baselines.has(key)) baselines.set(key, probe(id, base, facts, builds));
        if (witness(source, id, scenario, baselines.get(key)!, probe(id, build, facts, builds))) { observed = true; break; }
      }
      if (observed) break;
    }
    if (!observed) problems.push(`${source} ${f.name} 可选但未观察到数值或事件变化`);
  }
  const traits = new Set(catalog.flatMap(([, p]) => p.traits.map(t => t.id)));
  for (const trait of traits) {
    let observed = false;
    for (const [id, profile] of catalog) {
      if (!profile.traits.some(t => t.id === trait)) continue;
      const without = { ...profile, traits: profile.traits.filter(t => t.id !== trait) };
      const stripped = { ...builds, pets: { ...builds.pets, [id]: without } };
      const build = defaultPetBuild(profile);
      for (const [scenario, facts] of Object.entries(samples)) {
        const key = `${id}:${scenario}`;
        if (!baselines.has(key)) baselines.set(key, probe(id, build, facts, builds));
        if (witness(`trait:${trait}`, id, scenario, probe(id, build, facts, stripped), baselines.get(key)!)) { observed = true; break; }
      }
      if (observed) break;
    }
    if (!observed) problems.push(`trait:${trait} 未观察到移除固有特性后的数值或事件变化`);
  }
  for (const [id, profile] of catalog) {
    const skill = petTechniques(pets[id])[0];
    const build = defaultPetBuild(profile);
    const naked = { ...profile, innate: [], traits: [] };
    const stripped = { ...builds, pets: { ...builds.pets, [id]: naked } };
    const panel = petOutputPanel(stripped, id, build)!;
    const report = petReports({ petMap: pets, petBuildData: stripped, mainIndex: 0 }, [{ ...member('107001'), pet: id }], undefined, [], target)[0]!;
    const paths: string[] = [];
    const outcome = evaluatePetTechnique(stripped, id, pets[id], build, () => target);
    if (outcome.total > 0) paths.push('直伤');
    if (!Number.isFinite(outcome.total)) problems.push(`pet:${skill.id} 特技结果无效`);
    if (petTeamBuffs(pets[id], { elements, isPartner: true }, { data: stripped, profile: naked, build }).length) paths.push('交接');
    if (petRecovery(skill.id, panel.totals, []).some(r => r.total > 0) || selfRecovery(skill.id, panel.totals, [])?.total) paths.push('恢复或护盾');
    if (conditionalRecovery(skill.id, panel.totals, []).some(r => r.total > 0)) paths.push('条件恢复');
    if (report.control?.applied || report.stagger || petAttackDown(skill, panel.totals)) paths.push('非计分');
    if (!paths.length) problems.push(`pet:${skill.id} ${id} 移除因子与固有特性后无可执行产物`);
    results.push({ source: `pet:${skill.id}`, owner: id, paths });
  }
  return { results, problems };
}

/** 触发器探针只说明对应执行器能产生非零结果，不代表特定队伍能提供前置。 */
function eventProbe(id: string, level: number) {
  const program = compileAxisEffects([{ id, level, label: id, text: '' }]);
  const battle = createBattle(program.triggers);
  const observed = new Set<string>();
  let cast = 0;
  function emit(kind: Event['kind'], extra: Partial<Event> = {}) {
    const events = battle.dispatch({ actor: 'main', kind, time: 0, inventory: allMarks, cast: ++cast, hit: cast, ...extra });
    for (const e of events.slice(1)) if (e.kind === 'shield' || e.kind === 'heal') observed.add(e.kind);
    for (const effect of program.bonuses) if (battle.stacks(effect.status) >= (effect.threshold ?? 1)
      && (effect.allElement || effect.overloadDamage || Object.values(effect.attributes ?? {}).some(n => n !== 0 && Number.isFinite(n)))) {
      observed.add(effect.status);
    }
  }
  for (const kind of ['enter', 'fieldEnter', 'second', 'inventory', 'hurt', 'dodge', 'lowHp', 'kill', 'break', 'brokenHit', 'petCast'] as const) emit(kind);
  emit('shield', { target: 'main' });
  for (const action of ['精准防御', '普攻', '普攻', '星鸣技', '星携技', '重击', '重击', '重击', '重击', '星决技']) {
    emit('cast', { action, target: 'enter' });
    if (action === '星携技') emit('cast', { action, target: 'leave' });
    emit('heal', { action, target: 'main' });
    if (action === '重击') emit('heavyContact', { action });
    for (const element of elements) {
      emit('hit', { action, element, damageType: 'normal' });
      emit('hit', { action, element, damageType: 'overload' });
      emit('gain', { action, element, count: 1 });
      emit('spend', { action, element, count: 1 });
    }
  }
  return [...observed];
}

export function probeLoadout(data: LoadoutData, skills: HeroSkillsMap, bundle: HeroSegmentBundle, souls: SoulessenceData) {
  const results: Witness[] = [], problems: string[] = [];
  const seenMain = new Set<string>();
  const roster = data.heroes;
  for (const hero of roster) {
    const id = hero.id, source = skills[id], team = [member(id), member(roster.find(h => h.id !== id)!.id)];
    const compiled = compileSkills(id, source, {}, bundle, 6);
    const actions = compiled.flatMap(s => s.damage.filter(d => !d.reference && !d.inactiveVariant));
    const segments = actions.map((d, i) => ({ id: String(i), componentKey: d.key, hits: 1, consume: {}, produce: {}, groupId: null }));
    const { axisEntries, unresolvedAxis } = resolveAxis(segments, compiled);
    if (unresolvedAxis.length || axisEntries.some((e, i) => e.component !== actions[i])) problems.push(`角色 ${id} 可选动作键冲突或无法还原`);
    const program = mainSkillProgram(hero, 100, 6, source.skills);
    createBattle(program.triggers);
    for (const skill of source.skills) {
      if (mainSkillIds.has(skill.id) && mainSkillProgram(hero, 100, 6, [skill]).triggers.length) seenMain.add(skill.id);
      if (skill.kind === '天赋技' || /^被动技能/.test(skill.title)) continue;
      const rows = axisEntries.filter(e => e.component.key.startsWith(`${skill.id}:`) && !e.component.mark && !e.component.markParent
        && !e.component.secondary && actionOf(e.component) === skill.kind);
      const ledger = mainLedger(rows, allMarks, id, 6);
      const stats = computeStats(data, hero, { ...team[0], favorability: 1 }, [], null, [], { eventAxis: true });
      const run = timelineCache({ skills: program })(ledger, stats, {});
      const paths = new Set<string>();
      for (const parts of run.rows) for (const part of parts) {
        if (part.component.hits && part.component.ratio && Number.isFinite(part.snapshot.panel['1'])) paths.add('命中');
      }
      if (rows.some(r => r.component.castOnly) && ledger.rows.some(r => !r.skipped && r.component.castOnly)) paths.add('无伤害施放');
      if (run.heals.length) paths.add('治疗');
      if (!paths.size) problems.push(`角色 ${id} 缺少可执行的${skill.kind}本体 ${skill.id}`);
      results.push({ source: `skill:${skill.id}`, owner: id, paths: [...paths] });
    }
    const [plan] = planSupports([], 1, skills, {}, undefined, {}, { alternate: false })(team);
    const ctx = collectTeamContext(data, team, {}, skills, 1, undefined, souls, {}, { eventAxis: true }, {}, plan);
    const steps = ctx.support?.steps?.filter(s => s.member === 0) ?? [];
    if (!steps.length || steps.some(step => !step.skill.startsWith(id))) problems.push(`角色 ${id} 无支援准备或来源错位`);
    results.push({ source: `support:${id}`, owner: id, paths: steps.map(step => step.skill) });
  }
  for (const id of mainSkillIds) if (!seenMain.has(id)) problems.push(`主控条款没有来源或不产生触发器 ${id}`);
  const probe: DamageComponent = { key: 'probe', name: '事件探针', label: '', category: '普攻', type: 'normal', hits: 2,
    basis: 'ATK', ratio: 100, element: '风', canCrit: true, sourceText: '' };
  function dynamic(id: string, level: number) {
    if (!criticalRules[id]) return eventProbe(id, level);
    const stats = computeStats(data, roster[0], { ...member(roster[0].id), favorability: 1 });
    stats.totals['7'] = 10000;
    stats.axisSources = [{ id, label: id, level, text: '' }];
    const plan = mainLedger([{ component: probe, consume: {}, produce: {} }], {}, roster[0].id, 0);
    const hit = timelineCache()(plan, stats, {}).rows[0];
    return hit.some(t => t.snapshot.bonuses.some(b => b.sourceId === id && Object.values(b.attributes).some(Boolean))) ? ['暴击'] : [];
  }
  for (const [key, item] of Object.entries(souls.items)) {
    if (!item.skill) continue;
    const id = item.skill.id;
    const hero = roster.find(h => (id !== '1901150' || h.id === '107002') && soulProfessionMatches(item, PROFESSION_NAMES[h.profession]));
    if (!hero) { problems.push(`灵子 ${key} 没有职业匹配的角色`); continue; }
    for (const { level } of item.skill.levels) {
      const actor = { ...member(hero.id), soul: { id: key, level: item.maxLevel, star: level } };
      const stats = computeStats(data, hero, { ...actor, favorability: 1 }, [], souls, [], { eventAxis: true });
      const paths: string[] = [];
      if (staticSouls[id]) {
        const without = computeStats(data, hero, { ...actor, favorability: 1 }, [], { ...souls, items: { [key]: { ...item, skill: null } } }, [], { eventAxis: true });
        const attr = staticSouls[id];
        if (stats.raw[attr] !== without.raw[attr]) paths.push('常驻属性');
      } else if (id === '1900770') {
        if (openingBonuses([actor], 0, undefined, souls).attributes['21']) paths.push('奇波特技');
      } else if (id === '1901150' || id === '1901020') {
        const component = compileSkills(hero.id, skills[hero.id], {}, bundle, 6).flatMap(s => s.damage)
          .find(d => !d.reference && actionOf(d) === '星决技' && !d.secondary && !d.summon)!;
        const ledger = mainLedger([{ component, consume: {}, produce: { 风: 1 } }], {}, hero.id, 6);
        const energy = energyReport({ data, hero, mainIndex: 0, heroSkills: skills, soulData: souls }, [actor], undefined, ledger);
        if (energy.events.some(e => e.source === id && e.amount > 0)) paths.push('星决蓄能');
      } else if (permanentTeamSoul(item.skill, level)) paths.push('常驻团队属性');
      else if (stats.axisSources.some(s => s.id === id && s.level === level)) paths.push(...dynamic(id, level));
      if (!paths.length) problems.push(`灵子 ${item.name} ${id}@${level} 无执行产物`);
      results.push({ source: `entry:${id}:${level}`, owner: key, paths });
    }
  }
  const sets = new Map<string, TeamMemberState>();
  const affixes = new Set<string>();
  for (const item of data.equipment) {
    const actor = member(roster[0].id);
    actor.equipment[item.slot - 1] = maxChoice(item);
    const stats = computeStats(data, roster[0], { ...actor, favorability: 1 }, [], null, [], { eventAxis: true });
    if (stats.equipment[0]?.id !== item.id || !stats.equipment[0].main.some(m => m.total > 0)) problems.push(`装备 ${item.id} 试穿或主属性失败`);
    for (const { id } of item.entries) {
      if (!stats.affixLevels[id]) problems.push(`装备 ${item.id} 词条 ${id} 未激活`);
      affixes.add(id);
    }
    if (item.set) {
      const owner = sets.get(item.set.id) ?? member(roster[0].id);
      owner.equipment[item.slot - 1] = maxChoice(item);
      sets.set(item.set.id, owner);
    }
    results.push({ source: `equipment:${item.id}`, owner: actor.heroId, paths: ['主属性', ...Object.keys(stats.affixLevels)] });
  }
  for (const entry of data.entries) if (affixes.has(entry.id) && entry.conditional && !['1014', '1015'].includes(entry.id)) {
    const paths = dynamic(entry.id, entry.level);
    if (!paths.length) problems.push(`装备词条 ${entry.id}@${entry.level} 无执行产物`);
    results.push({ source: `entry:${entry.id}:${entry.level}`, owner: '装备', paths });
  }
  for (const [set, actor] of sets) {
    const stats = computeStats(data, roster[0], { ...actor, favorability: 1 }, [], null, [], { eventAxis: true });
    for (const e of stats.sets[0].effects) {
      const paths = e.pieces === 2 ? Object.keys(e.attributes) : e.id === targetSet
        ? targetStagger({ data, mainIndex: 0, petMap: {} }, [actor], undefined, { rows: [{ component: { ...probe, category: '重击' } }] }).map(r => r.source)
        : stats.axisSources.some(s => s.id === e.id) ? dynamic(e.id, e.pieces) : [];
      if (!e.active || !paths.length) problems.push(`套装 ${set}/${e.id} 无执行产物`);
      results.push({ source: `set:${e.id}:${e.pieces}`, owner: set, paths });
    }
  }
  return { results, problems };
}
