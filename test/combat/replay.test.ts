import { expect, it } from 'vitest';
import { teamReplay } from '../../src/combat/replayTeam';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { solveTeam } from '../../src/logic/teamSolve';
import { data, entries, heroes, read } from './fixtures/data';
import { corrected } from './fixtures/symphoria';

it('相同常驻属性下仍须重放不同的支援套装、付款、库存及敌方减防', async () => {
  const roster = data.heroes.filter(h => ['107001', '107003', '108002'].includes(h.id));
  const hero = roster.find(h => h.id === '107001')!;
  const axis = entries(corrected).slice(0, 1);
  const equipment = data.equipment.filter(e => e.set?.effects.some(effect => ['19998209', '19998213'].includes(effect.id)));
  const input = { data: { ...data, heroes: roster, equipment }, hero, mainIndex: 0, heroSkills: heroes, petMap: {},
    axis, level: 100, grade: 0, component: axis[0].component, target: DEFAULT_TARGET, onlyMatched: false,
    targetFor: () => DEFAULT_TARGET, battle: { broken: false } };
  const out = await solveTeam({ ...input, backend: 'cpu', passes: 1, beamWidth: 2 });
  const replay = teamReplay(input);
  const scores = new Set<number>();
  for (const record of [...out.solutions, ...out.search.lineups]) {
    const actual = replay(record.team);
    expect(record.score).toBe(actual.score);
    scores.add(actual.score);
  }
  expect(scores.size).toBeGreaterThan(1);
  const best = replay(out.team);
  expect(best.ctx.mods.defenseReduction).toBe(21);
  expect(best.ctx.support?.payments.some(p => p.skill === '10800213')).toBe(true);
  expect(out.stats.preparedGear).toEqual(best.stats.preparedGear);
  expect(out.stats.totals).toEqual(best.stats.totals);
});

it('同一套配装按准备策略复算，CPU 逐段、奇波、批量求解与候选库存一致', async () => {
  const axis = entries(corrected);
  const roster = data.heroes.filter(h => ['107001', '107002', '111001'].includes(h.id));
  const hero = roster.find(h => h.id === corrected.heroId)!;
  const pets = read('pet-skills');
  const input = { data: { ...data, heroes: roster, equipment: [] }, heroSkills: heroes, hero, mainIndex: 0,
    petMap: Object.fromEntries(['500209', '500751', '500260'].map(id => [id, pets[id]])), petBuildData: read('pet-builds'),
    axis, level: 100, grade: 0, component: axis[0].component, target: DEFAULT_TARGET, onlyMatched: false,
    targetFor: () => DEFAULT_TARGET, battle: { broken: false } };
  const out = await solveTeam({ ...input, passes: 1, backend: 'cpu' });
  const replay = teamReplay(input);
  for (const solution of out.solutions) {
    const actual = replay(solution.team);
    expect(actual.score).toBe(solution.score);
    expect(actual.axisResult.total).toBe(solution.heroScore);
    expect(actual.technique.total).toBe(solution.petScore);
    expect(actual.axisResult.missing).toEqual(solution.missingMarks);
    expect(actual.coverage).toBe(solution.coverage);
  }
  const first = replay(out.team);
  expect(out.stats.totals).toEqual(first.stats.totals);
  expect(out.stats.whiteTotals).toEqual(first.stats.whiteTotals);
  expect(out.stats.effects).toEqual(first.stats.effects);
  const noHeavy = teamReplay({ ...input, preparation: { alternate: false } })(out.team);
  expect(noHeavy.ctx.mods.defenseReduction).toBeUndefined();
  expect(first.ctx.mods.defenseReduction).toBe(21);
  expect(first.score).toBeGreaterThan(noHeavy.score);
  expect(first.technique.total).toBe(noHeavy.technique.total);
  expect(first.opening).toEqual(noHeavy.opening);
  expect(first.axisResult.rows).toHaveLength(53);
  expect(out.energy).toEqual(first.energy);
  expect(first.energy).toMatchObject({ casts: 1, cost: 100, knownRecovery: 4, uncovered: 96 });
  expect(first.energy.supports).toHaveLength(2);
  for (const ledger of first.energy.supports) {
    expect(ledger).toMatchObject({ casts: 1, cost: 100, knownRecovery: 4 });
    // 若法兰塔先于米砂入场，后续拾取不能解释已发生的支出。
    expect(ledger.uncovered).toBe(ledger.member === 1 && ledger.heroId === '111001' ? 100 : 96);
  }
  expect(first.technique.total).toBeGreaterThan(0);
  for (const preparation of [{ pickups: 0 }, { chases: 0 }, { pickups: 0, chases: 0 }]) {
    const reduced = teamReplay({ ...input, preparation })(out.team);
    expect(reduced.opening).toEqual(first.opening);
    expect(reduced.ctx.support?.payments).toEqual([]);
    expect(reduced.score).toBeLessThan(first.score);
    expect(reduced.technique.total).toBe(first.technique.total);
  }
  expect(replay(out.team).score).toBe(out.score);
});
