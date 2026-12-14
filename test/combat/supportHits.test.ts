import { expect, it } from 'vitest';
import { compileSkills } from '../../src/combat/axisCompiler';
import { energyReport } from '../../src/combat/engine/energy';
import { preparationNotes, supportHeavyHits } from '../../src/combat/rules/preparation';
import { collectTeamContext, planSupports, type TeamMemberState } from '../../src/logic/teamSolve';
import { bundle, data, heroes, read } from './fixtures/data';

const pets = read('pet-skills'), builds = read('pet-builds'), souls = read('soulessence');
const hero = data.heroes.find(h => h.id === '107001')!;
const member = (heroId: string, grade = 0): TeamMemberState => ({ heroId, grade, pet: null, level: 100, equipment: [] });
const gear = [null, ...['1370911', '1371011', '1371111', '1371211'].map(id => ({ id, level: 1, star: 0, quality: 1 }))];
function options(id: string, thunder: number, grade = 0) {
  const team = [member(hero.id), member(id, grade)];
  team[1].equipment = gear;
  team[1].soul = { id: '10018', star: 5, level: 100 };
  for (let i = 0; i < thunder; i++) team[i].pet = '500168';
  return planSupports([], 0, heroes, pets, builds)(team).map(plan => {
    const ctx = collectTeamContext(data, team, pets, heroes, 0, builds, souls, {}, { eventAxis: true }, {}, plan);
    const energy = energyReport({ hero, heroSkills: heroes, data, mainIndex: 0, soulData: souls }, team, plan, { rows: [] });
    const stacks = (source: string) => ctx.preparedGear!.active.find(x => x.effect.source.id === source)?.count ?? 0;
    return { plan, ctx, energy, hits: stacks('1900400'), casts: stacks('19998213') };
  });
}

it('十二档支援命中与主控直击轨道一致，排除焰火引爆和追加的持续伤害', () => {
  for (let level = 1; level <= 12; level++) {
    for (const [id, rule] of [['101007', 'enhanceEcho'], ['199001', 'travelerHeavy'], ['101003', 'fireworkChain']] as const) {
      const skill = `${id}01`;
      const damage = compileSkills(id, heroes[id], { [skill]: level }, bundle, 0)[0].damage;
      const expected = id === '101003' ? damage.filter(d => d.key.startsWith('10100301:heavy:')).map(d => d.hits)
        : [damage.filter(d => d.block === `${skill}:2`).reduce((n, d) => n + d.hits, 0)];
      expect(supportHeavyHits[rule].hits).toEqual(expected);
    }
  }
});

it('星临者星鸣后接四或五段普攻只刷新辉映，重击九击回能；摧锋按施放、飞行试验按命中', () => {
  for (const grade of [0, 1, 4, 6]) {
    const all = options('199001', 2, grade);
    expect(all.map(x => [x.casts, x.hits])).toEqual([[0, 0], [5, 5], [6, 5]]);
    for (const [i, { plan, ctx, energy }] of all.entries()) {
      expect(plan.opening).toEqual({ 雷: 5 });
      expect(ctx.bundles.filter(b => b.attributes['29']).map(b => b.attributes['29'])).toEqual([grade >= 4 ? 1500 : 1000]);
      expect(energy.supports[0].knownRecovery).toBe((grade ? (i ? 18 : 9) : 0) + (grade === 6 ? 5 : 0));
      expect(energy.knownRecovery).toBe(0);
      if (i) expect(preparationNotes(plan).join('')).toContain(i === 1 ? '第四段' : '第五段');
    }
  }
});

it('飞行试验不能借本次重击后到账的雷，三箭全中才叠三层；寒悠悠与芃芃亦按实际直击', () => {
  for (const id of ['101003', '101007']) {
    expect(options(id, 1).map(x => x.hits)).toEqual([0, 0]);
    expect(options(id, 2).map(x => x.hits)).toEqual([0, 5]);
  }
  expect(options('108003', 0).map(x => x.hits)).toEqual([0, 3, 0, 3]);
  expect(options('108003', 1).map(x => x.hits)).toEqual([0, 3, 3, 5]);
});
