import { expect, it } from 'vitest';
import { compileSkills } from '../../src/combat/axisCompiler';
import { axisFacts, mainLedger } from '../../src/combat/engine/axisFacts';
import { energyReport } from '../../src/combat/engine/energy';
import { supportSets } from '../../src/combat/optimizer/gearSearch';
import { preparationNotes } from '../../src/combat/rules/preparation';
import { teamReplay } from '../../src/combat/replayTeam';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { collectTeamContext, planSupports, type TeamMemberState } from '../../src/logic/teamSolve';
import { bundle, data, entries, heroes, read } from './fixtures/data';
import { corrected } from './fixtures/symphoria';

const id = '108001', hero = data.heroes.find(h => h.id === corrected.heroId)!;
const main: TeamMemberState = { heroId: hero.id, grade: 0, level: 100, equipment: [], pet: null };
const actor = { ...main, heroId: id, grade: 4 };
const input = { data, hero, mainIndex: 0, heroSkills: heroes, petMap: {}, soulData: read('soulessence'), battle: {}, targetFor: () => DEFAULT_TARGET };
const base = entries(corrected)[2];
const gear = (effect: string) => [null, ...supportSets(data).find(set => set[0].set!.effects.some(e => e.id === effect))!
  .map(e => ({ id: e.id, star: 0, level: 1, quality: 1 }))];

it('忒拉拉五段25击，四段只取形态0，消耗包两路末组相同；旧键仍在原子动作，普五两组只能付款一次', () => {
  for (let level = 1; level <= 12; level++) {
    const skill = compileSkills(id, heroes[id], { '10800101': level }, bundle, 0)[0];
    const chain = skill.damage.filter(d => d.block === '10800101:0').map(component => ({ component, consume: {}, produce: {} }));
    expect(chain.map(r => r.component.key.slice(-1))).toEqual(['1', '0', '6', '2', '3', '4', '7', '5', '8']);
    expect(chain.map(r => r.component.hits)).toEqual([2, 2, 2, 4, 3, 4, 4, 3, 1]);
    expect(chain.at(-1)!.component).toMatchObject({ nativeElementId: 108001120, hitEvidence: 'windows',hitFrames:[56] });
    expect(axisFacts(chain)).toMatchObject({ hits: 25, casts: 5 });
    const pay = { component: skill.damage.find(d => d.mark)!, consume: {}, produce: {} };
    const result = mainLedger([...chain.slice(0, 8), pay, chain[8], pay], { 火: 2 }, id, 0);
    expect(result.paid).toEqual({ 火: 1 });
    expect(result.blockedRows.map(r => r.line)).toEqual([11]);
  }
});

it('三个炽腾窗口和普五各自实付，整组对拍主控库存、自疗及四定弦戳刺回能，派生不套娃', () => {
  const team = [main, actor];
  const plans = planSupports([], 0, heroes, {})(team);
  const components = compileSkills(id, heroes[id], {}, bundle, actor.grade).flatMap(s => s.damage);
  expect(plans.some(p => p.steps!.filter(s => s.extension === 'igniteHeavy').length === 3)).toBe(true);
  expect(plans.some(p => p.steps!.some(s => s.extension === 'tigerBasics' && s.paid.length))).toBe(true);
  for (const plan of plans) {
    const steps = plan.steps!, heavy = steps.filter(s => s.extension === 'igniteHeavy');
    expect(heavy.length).toBeLessThanOrEqual(3);
    const axis = steps.flatMap(step => {
      const key = `${step.skill}:${step.extension === 'igniteHeavy' ? 2 : 0}`;
      const rows = components.filter(d => !d.reference && (d.block ?? d.key) === key);
      if (step.skill === '10800113') rows.push(...components.filter(d => d.block === '10800113:1'));
      for (const pay of step.paid) rows.push(components.find(d => d.key === `${pay.skill}:mark:${pay.element}`)!);
      return rows.map((component, i) => ({ component, consume: {}, produce: !i && ['10800121', '10800112'].includes(step.skill) ? { 火: 1 } : {} }));
    });
    const ledger = mainLedger(axis, {}, id, actor.grade);
    expect(ledger.blockedRows).toEqual([]);
    expect(ledger.rows.at(-1)!.after).toEqual(plan.opening);
    const support = energyReport(input, team, plan, { rows: [] }).supports[0];
    const personal = energyReport({ ...input, hero: data.heroes.find(h => h.id === id)! }, [actor], undefined, ledger);
    expect(support.knownRecovery).toBe(personal.knownRecovery);
    expect(support.uncovered).toBe(personal.uncovered);
    const wind=plan.payments.reduce((sum,p)=>sum+(p.element==='风'?p.count:0),0);
    expect(support.knownRecovery).toBeCloseTo(9 + 12 * heavy.length + (steps.some(s => s.extension === 'tigerBasics' && s.paid.length) ? 3 : 0)+0.3*wind);
  }
});

it('忒拉拉的付款、摧锋与实际到账种类按同一条完整路径保留，不拼接不同路线', () => {
  const all = planSupports([], 0, heroes, {})([main, actor]);
  const compact = planSupports([], 0, heroes, {}, undefined, {}, {}, input);
  for (const equipment of [[], gear('19998213'), gear('19998221')]) for (const id of ['10225', '10196']) {
    const team = [main, { ...actor, equipment, soul: { id, star: 5, level: 100 } }];
    const first = new Map<string, typeof all[number]>();
    for (const plan of all) {
      const ctx = collectTeamContext(data, team, {}, heroes, 0, undefined, input.soulData, {}, { eventAxis: true }, {}, plan);
      const state = ctx.preparedGear!;
      const key = JSON.stringify([plan.opening, plan.lastMark, state.active, state.gained, [...state.uncertain].sort(), ctx.bundles, ctx.mods]);
      if (!first.has(key)) first.set(key, plan);
    }
    expect(compact(team)).toEqual([...first.values()]);
  }
});

it('主控保留两火一风时仍可用普五和派生叠满摧锋，自疗不为主控触发愈伤的慈悲', () => {
  const axis = [{ ...base, consume: { 火: 2, 风: 1 } }];
  const team = [main, { ...actor, equipment: gear('19998213'), soul: { id: '10225', star: 5, level: 100 } }];
  const result = teamReplay({ ...input, axis }, 'page')(team);
  expect(result.coverage).toBe(1);
  const plan = result.ctx.support!;
  expect(plan.payments).toEqual([]);
  expect(preparationNotes(plan).join('')).toContain('普攻至第五段');
  expect(result.ctx.preparedGear!.active.map(b => [b.effect.source.id, b.count])).toEqual([['19998213', 6]]);
  expect(result.ctx.memberLayerInputs[1].castsByKind).toMatchObject({ 普攻: 5, 重击: 1 });
  expect(result.healing).toMatchObject([{ source: 1, count: 16, recipients: [{ member: 1 }] }]);
  expect(result.energy.knownRecovery).toBe(0);
  const healers = [main, { ...actor, equipment: gear('19998221') }];
  const ctx = collectTeamContext(data, healers, {}, heroes, 0, undefined, input.soulData, {}, { eventAxis: true }, {}, plan);
  expect(ctx.preparedGear!.active).toEqual([]);
});
