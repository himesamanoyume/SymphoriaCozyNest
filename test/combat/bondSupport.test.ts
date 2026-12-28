import { expect, it } from 'vitest';
import { compileSkills } from '../../src/combat/axisCompiler';
import { mainLedger } from '../../src/combat/engine/axisFacts';
import { energyReport } from '../../src/combat/engine/energy';
import { preparationNotes } from '../../src/combat/rules/preparation';
import { collectTeamContext, planSupports, type TeamMemberState } from '../../src/logic/teamSolve';
import { teamReplay } from '../../src/combat/replayTeam';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { bundle, data, entries, heroes, read } from './fixtures/data';
import { corrected } from './fixtures/symphoria';

const hero = data.heroes.find(h => h.id === corrected.heroId)!;
const pets = read('pet-skills'), builds = read('pet-builds'), soulData = read('soulessence');
const member = (heroId: string, grade = 0, pet: string | null = null): TeamMemberState => ({ heroId, grade, level: 100, pet, equipment: [] });
const main = member(hero.id);
const gear = [null, ...['1370911', '1371011', '1371111', '1371211'].map(id => ({ id, level: 1, star: 0, quality: 1 }))];
const input = { data, hero, heroSkills: heroes, mainIndex: 0, petMap: pets, petBuildData: builds, soulData };
const base = entries(corrected)[2];

it('涂山小玉十二档：星携不借普五，普通五段只产一风，星决结缘不另发两风', () => {
  for (let level = 1; level <= 12; level++) {
    const levels = Object.fromEntries(heroes['101010'].skills.map(s => [s.id, level]));
    const plans = planSupports([], 0, heroes, {}, undefined, { '101010': levels })([main, member('101010')]);
    expect(plans.filter(p => !p.payments.length)).toHaveLength(12);
    for (const p of plans) {
      const steps = p.steps!;
      expect(steps[0].paid).toEqual([]);
      const chain = steps.some(s => s.extension === 'bondBasics');
      expect((p.opening.风 ?? 0) + p.payments.length).toBe(Number(chain));
      for (const [i, s] of steps.entries()) {
        if (s.extension === 'specialHeavy') expect(['bondBasics', '10101012']).toContain(steps[i - 1].extension ?? steps[i - 1].skill);
        if (s.extension === 'bondedHeavy') expect(steps[i - 1].skill).toBe('10101013');
      }
    }
  }
});

it('六定弦实付两风后返一风；与主控同动作账本对照，返印可供下一窗口，不能倒借或触发异职业回能', () => {
  const actor = { ...member('101010', 6, '500370'), soul: { id: '10253', level: 100, star: 5 } };
  const team = [main, actor];
  const plans = planSupports([], 0, heroes, pets, builds)(team);
  const p = plans.find(p => p.payments.length === 2 && p.payments.every(x => x.skill === '10101001' && x.count === 2)
    && p.steps!.some(s => s.extension === 'bondedHeavy' && s.paid.length))!;
  expect(p.opening).toEqual({ 风: 1, 光: 1 });
  expect(p.steps!.filter(s => s.paid.length).map(s => [s.before.风, s.later.风])).toEqual([[3, 1], [2, 1]]);
  expect(plans.every(p => p.steps!.every(s => !s.later.风 || (s.before.风 >= 2 && s.paid[0].count === 2)))).toBe(true);
  const context = collectTeamContext(data, team, pets, heroes, 0, builds, soulData, {}, { eventAxis: true }, {}, p);
  expect(context.memberLayerInputs[1]).toMatchObject({ marksSpent: 4, marksGained: 5 });
  expect(context.marks).toEqual({ 风: 5, 光: 1 });
  expect(soulData.items['10253'].profession).toBe('增幅');
  expect(energyReport(input, team, p, { rows: [] }).supports[0]).toMatchObject({ knownRecovery: 1.2,
    uncertain: ['与君结缘每秒恢复3点，持续时点未知'] });
  expect(preparationNotes(p).filter(text => text.includes('返还1枚风'))).toHaveLength(2);
  const components = compileSkills(actor.heroId, heroes[actor.heroId], {}, bundle, 6).flatMap(s => s.damage);
  const axis = p.steps!.flatMap(step => {
    const key = step.extension === 'bondedHeavy' ? '10101001:5' : step.extension === 'specialHeavy' ? '10101001:4' : `${step.skill}:0`;
    const body = components.filter(d => !d.reference && (d.block ?? d.key) === key);
    if (step.paid.length) body.push(components.find(d => d.key === '10101001:mark:风')!);
    return body.map(component => ({ component, consume: {}, produce: {} }));
  });
  const ledger = mainLedger(axis, { 风: 1 }, actor.heroId, 6);
  expect(ledger.blockedRows).toEqual([]);
  expect(ledger.paid).toEqual({ 风: 4 });
  expect(ledger.rows.at(-1)?.after).toEqual(p.opening);
});

it('压缩前后逐项对照：光风交错、实付返还和摧锋的先到等价路径不被后手覆盖', () => {
  const team = [{ ...main, pet: '500206' }, { ...member('101010', 6, '500370'), equipment: gear,
    soul: { id: '10225', level: 100, star: 5 } }];
  const all = planSupports([], 0, heroes, pets, builds)(team);
  const compact = planSupports([], 0, heroes, pets, builds, {}, {}, input)(team);
  const first = new Map<string, typeof all[number]>();
  for (const p of all) {
    const ctx = collectTeamContext(data, team, pets, heroes, 0, builds, soulData, {}, { eventAxis: true }, {}, p);
    const gear = ctx.preparedGear!;
    const gained = new Set(p.steps!.flatMap(s => [...Object.keys(s.gained), ...Object.keys(s.later)]));
    const key = JSON.stringify([p.opening, p.lastMark, [...gained], gear.active, gear.gained, [...gear.uncertain].sort(), ctx.mods, ctx.bundles]);
    if (!first.has(key)) first.set(key, p);
  }
  expect(compact.length).toBeLessThan(all.length);
  expect(compact).toHaveLength(first.size);
  for (const [i, plan] of [...first.values()].entries()) expect(compact[i]).toEqual(plan);
});

it('一轮普通五段可为主控保风；两名窗口角色分别按自己的穿戴、实付和站位记账', () => {
  const actor = { ...member('101010'), equipment: gear };
  const other = { ...member('109001'), soul: { id: '10225', level: 100, star: 5 } };
  const axis = [{ ...base, consume: { 风: 1, 雷: 2 } }];
  const play = teamReplay({ ...input, axis, battle: {}, targetFor: () => DEFAULT_TARGET }, 'page');
  for (const team of [[main, other, actor], [main, actor, other]]) {
    const result = play(team);
    expect(result.coverage).toBe(1);
    expect(result.ctx.support?.payments.map(p => p.member)).toEqual([team.indexOf(other)]);
    expect(result.ctx.preparedGear!.active.map(b => [b.effect.source.member, b.count]).sort()).toEqual([[team.indexOf(actor), 6], [team.indexOf(other), 1]].sort());
    expect(result.ctx.support?.steps?.find(s => s.extension === 'bondBasics')?.gained).toEqual({ 风: 1 });
  }
  const regular = planSupports(axis, 0, heroes, {}, undefined, {}, { alternate: false })([main, actor, other]);
  expect(regular[0].opening).toEqual({});
});
