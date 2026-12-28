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
  expect(out.healing).toEqual(best.healing);
  expect(out.shields).toEqual(best.shields);
});

it('同一支援分支换灵子时按职业重放：事件、常驻团队条款与卡塔露来源面板不串用', async () => {
  const axis = entries(corrected).slice(0, 1);
  const roster = data.heroes.filter(h => ['107001', '108005', '101003'].includes(h.id));
  const hero = roster.find(h => h.id === corrected.heroId)!;
  const souls = read('soulessence');
  const items = Object.fromEntries(['10196', '10200', '10252', '10253'].map(id => [id, souls.items[id]]));
  items.extra = { ...items['10253'], skill: { id: 'future', title: '待迁移', levels: Array.from({ length: 5 }, (_, i) =>
    ({ level: i + 1, description: '全队攻击力提高18%。' })) } };
  const input = { data: { ...data, heroes: roster, equipment: [] }, hero, mainIndex: 1, heroSkills: heroes, petMap: {},
    axis, level: 100, grade: 0, heroGrades: { '101003': 2 }, component: axis[0].component, target: DEFAULT_TARGET,
    onlyMatched: false, targetFor: () => DEFAULT_TARGET, battle: { broken: false }, soulData: { ...souls, items } };
  const out = await solveTeam({ ...input, backend: 'cpu', passes: 1 });
  const replay = teamReplay(input);
  const observed = new Set<string>();
  for (const row of [...out.solutions, ...out.search.lineups]) {
    const actor = row.team.find(m => m.heroId === '101003')!;
    const actual = replay(row.team);
    expect(row.score).toBe(actual.score);
    if (actor.soul) observed.add(actor.soul.id);
    if (actor.soul?.id === '10200') expect(actual.ctx.preparedGear?.active.find(b => b.effect.source.id === '1900960')?.count).toBe(2);
    if (actor.soul?.id === 'extra') expect(actual.ctx.bundles.some(b => b.attributes['1001'] === 1800)).toBe(true);
  }
  expect([...observed]).toEqual(expect.arrayContaining(['10200', 'extra']));
  expect(out.stats.preparedGear).toEqual(replay(out.team).stats.preparedGear);
});

it.each([0, 6])('大分支队伍逐一与不共享上下文的完整回放对拍，双榜、同分首条和冷却账一致（定弦 %i）', async grade => {
  const axis = entries(corrected).slice(0, 1);
  const roster = data.heroes.filter(h => ['107001', '107003', '112001', '111001'].includes(h.id));
  const hero = roster.find(h => h.id === corrected.heroId)!;
  const target = { ...DEFAULT_TARGET, broken: true };
  const input = { data: { ...data, heroes: roster, equipment: [] }, hero, mainIndex: 1, heroSkills: heroes, petMap: {},
    axis, level: 100, grade: 0, heroGrades: { '107003': grade, '112001': grade, '111001': grade }, component: axis[0].component,
    target, onlyMatched: false, targetFor: () => target, battle: { broken: true } };
  const out = await solveTeam({ ...input, backend: 'cpu', passes: 1 });
  const replay = teamReplay(input);
  expect(out.search.orderedTeams).toBe(6);
  expect(out.solutions).toHaveLength(6);
  expect(out.search.lineups.map(r => r.team)).toEqual(out.solutions.map(r => r.team));
  for (const [i, row] of out.solutions.entries()) {
    const actual = replay(row.team);
    expect(row.score).toBe(actual.score);
    expect(out.search.lineups[i].score).toBe(actual.score);
    expect(row.missingMarks).toEqual(actual.axisResult.missing);
    if (i === 0) {
      expect(out.energy).toEqual(actual.energy);
      expect(out.echo).toEqual(actual.echo);
      expect(out.stagger).toEqual(actual.stagger);
      expect(out.mods).toEqual(actual.teamMods);
      expect(out.stats.totals).toEqual(actual.stats.totals);
    }
  }
}, 30000);

it('页面逐分支去重仍保留参考回放的首个动作、装备来源、奇波实付、蓄能与冷却账', () => {
  const axis = entries(corrected).slice(0, 3);
  const input = { data, hero: data.heroes.find(h => h.id === corrected.heroId)!, heroSkills: heroes, mainIndex: 1,
    petMap: read('pet-skills'), petBuildData: read('pet-builds'), soulData: read('soulessence'), axis,
    targetFor: () => ({ ...DEFAULT_TARGET, broken: true }), battle: { broken: true } };
  const reference = teamReplay(input), page = teamReplay(input, 'page');
  for (const [a, b] of [['109001', '107003'], ['112001', '109001'], ['102001', '199008'], ['108005', '107002']]) {
    const team = [a, '107001', b].map((heroId, i) => ({ heroId, grade: 6, level: 100, equipment: [],
      pet: ['500140', '500039', null][i], soul: { id: ['10225', '10122', '10196'][i], level: 100, star: 5 } }));
    expect(page(team)).toEqual(reference(team));
  }
}, 20000);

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
  expect(out.echo).toEqual(first.echo);
  expect(first.echo.skills.map(s => s.member)).toEqual([1, 2]);
  expect(out.energy).toEqual(first.energy);
  expect(first.energy).toMatchObject({ casts: 1, cost: 100, knownRecovery: 5.5, uncovered: 96 });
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
