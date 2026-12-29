import { expect, it } from 'vitest';
import { compileSkills } from '../../src/combat/axisCompiler';
import { mainLedger } from '../../src/combat/engine/axisFacts';
import { teamReplay } from '../../src/combat/replayTeam';
import { preparationNotes } from '../../src/combat/rules/preparation';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { planSupports, type TeamMemberState } from '../../src/logic/teamSolve';
import { data, entries, heroes, bundle, read } from './fixtures/data';
import { corrected } from './fixtures/symphoria';

const hero = data.heroes.find(h => h.id === corrected.heroId)!;
const gear = [null, ...['1370911', '1371011', '1371111', '1371211'].map(id => ({ id, level: 1, star: 0, quality: 1 }))];
const main: TeamMemberState = { heroId: hero.id, grade: 0, level: 100, pet: null, equipment: [] };
const actor = { ...main, heroId: '103002', equipment: gear, grade: 1 };
const input = { data, hero, heroSkills: heroes, mainIndex: 0, petMap: read('pet-skills'), petBuildData: read('pet-builds'),
  soulData: read('soulessence'), battle: {}, targetFor: () => DEFAULT_TARGET };
const base = entries(corrected)[2];

it('红宝石摧锋只认实际施放；主控保火时一重一普，付款时重击加五段，个人红温不移交', () => {
  for (const keep of [true, false]) {
    const axis = [{ ...base, consume: { 火: Number(keep) } }];
    const page = teamReplay({ ...input, axis }, 'page');
    const result = page([main, actor]);
    expect(result).toEqual(teamReplay({ ...input, axis })([main, actor]));
    expect(result.coverage).toBe(1);
    expect(result.opening.火).toBe(Number(keep));
    expect(result.ctx.support!.payments).toHaveLength(keep ? 0 : 1);
    expect(result.ctx.preparedGear!.active.map(b => [b.effect.source.id, b.count])).toEqual([['19998213', keep ? 2 : 6]]);
    expect(result.ctx.memberLayerInputs[1].castsByKind).toEqual({ 星携技: 1, 星鸣技: 1, 星决技: 1, 重击: 1, 普攻: keep ? 1 : 5 });
    expect(result.axisResult.rows[0].snapshot!.panel['21:300'] ?? 0).toBe(0);
    expect(preparationNotes(result.ctx.support!).join('')).toContain(keep ? '强化普攻第7段' : '强化普攻第7至11段');
    expect(result.energy.supports[0].casts).toBe(1);
    expect(page([main, { ...actor, equipment: [] }]).ctx.support!.steps!.some(s => s.burst)).toBe(false);
    expect(page([main, actor])).toEqual(result);
  }
});

it('星决后至多一轮，零初始弹药、实付和定弦逐条与主控回放对照，队友付款不能供弹', () => {
  for (const grade of [0, 1, 6]) {
    const all = planSupports([], 0, heroes, input.petMap, input.petBuildData)([main, { ...actor, grade, pet: '500168' }]);
    const components = compileSkills('103002', heroes['103002'], {}, bundle, grade).flatMap(s => s.damage);
    const bursts = all.filter(p => p.steps!.at(-1)?.burst);
    expect(bursts.some(p => p.steps!.at(-1)?.burst?.last === 12)).toBe(grade >= 1);
    for (const p of bursts) {
      const steps = p.steps!;
      const axis = steps.flatMap(step => {
        const range = step.burst;
        const body = range ? components.filter(d => d.rubyStage && d.rubyStage >= range.first && d.rubyStage <= range.last)
          : components.filter(d => step.extension === 'reload' ? d.key === '10300201:reload' : d.block === `${step.skill}:0`);
        for (const pay of step.paid) body.push(components.find(d => d.key === `${step.skill}:mark:${pay.element}`)!);
        return body.map(component => ({ component, consume: {}, produce: {} }));
      });
      const ledger = mainLedger(axis, steps[0].before, actor.heroId, grade);
      expect(ledger.blockedRows).toEqual([]);
      expect(ledger.rows.at(-1)?.after).toEqual(p.opening);
      expect(steps.filter(s => s.burst)).toHaveLength(1);
    }
  }
  const team = [main, { ...main, heroId: '107002', pet: '500370' }, actor];
  const plans = planSupports([], 0, heroes, input.petMap, input.petBuildData)(team).filter(p => p.payments.length && p.payments.every(x => x.member === 1));
  expect(plans.length).toBeGreaterThan(0);
  for (const p of plans) {
    const burst = p.steps!.at(-1)?.burst;
    if (burst) expect(burst).toEqual({ first: 7, last: 7 });
  }
});
