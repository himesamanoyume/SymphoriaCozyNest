import { expect, it } from 'vitest';
import { orderedPairs, reverseSupports, compareObjective } from '../../src/combat/optimizer/pairs';
import type { SupportStep } from '../../src/combat/optimizer/supportPlan';
import { solveTeam, collectTeamContext } from '../../src/logic/teamSolve';
import { evaluateAxis, openingMarks } from '../../src/logic/axis';
import { DEFAULT_TARGET, mergeTeamMods } from '../../src/logic/damage';
import { computeStats } from '../../src/logic/stats';
import { bundle, data, entries, heroes, read } from './fixtures/data';
import { compileSkills } from '../../src/combat/axisCompiler';
import { corrected } from './fixtures/symphoria';

it('印记满足率不冒充动作可执行，双榜保留原始失败行及原因', async () => {
  const roster = data.heroes.filter(h => ['199008', '107002', '111001'].includes(h.id));
  const hero = roster.find(h => h.id === '199008')!;
  const options = compileSkills(hero.id, heroes[hero.id], {}, bundle, 0).flatMap(s => s.damage);
  const axis = ['01:seg:7', '12:seg:0'].map(key => ({ component: options.find(d => d.key === hero.id + key)!, produce: {}, consume: {} }));
  const out = await solveTeam({ data: { ...data, heroes: roster, equipment: [] }, hero, heroSkills: heroes, mainIndex: 0,
    level: 100, grade: 0, target: DEFAULT_TARGET, petMap: {}, onlyMatched: false, backend: 'cpu', passes: 1, axis, component: axis[0].component });
  expect(out.coverage).toBe(1);
  expect(out.blockedRows).toEqual([{ line: 2, key: '19900812:seg:0', reason: expect.stringContaining('先施放星鸣第一段') }]);
  for (const row of [...out.solutions, ...out.search.lineups]) expect(row.blockedRows).toEqual(out.blockedRows);
  expect(compareObjective({ ...out, blockedRows: [], score: 1 }, out)).toBeGreaterThan(0);
});

it('排除主控与重复角色，含源千代覆盖 231 对、462 种排列', () => {
  const pairs = orderedPairs(data.heroes, corrected.heroId);
  expect(pairs).toHaveLength(462);
  expect(new Set(pairs.map(([a,b]) => [a.id,b.id].sort().join()))).toHaveLength(231);
  expect(pairs.every(([a,b]) => a.id !== b.id && a.id !== corrected.heroId && b.id !== corrected.heroId)).toBe(true);
});

it('主控在中间时两侧整套换位，米砂和法兰塔同条件重新评分', async () => {
  const roster = data.heroes.filter(h => ['107001', '107002', '111001'].includes(h.id));
  const hero = roster.find(h => h.id === corrected.heroId)!;
  const axis = entries(corrected);
  const pets = read('pet-skills'), souls = read('soulessence');
  const out = await solveTeam({ data: { ...data, equipment: [], heroes: roster }, hero, heroSkills: heroes,
    mainIndex: 1, level: 100, grade: 0, target: DEFAULT_TARGET, component: axis[0].component, axis,
    petMap: Object.fromEntries(['500209', '500751', '500260'].map(id => [id, pets[id]])), petBuildData: read('pet-builds'),
    soulData: { ...souls, items: Object.fromEntries(['10122', '10240', '10252'].map(id => [id, souls.items[id]])) },
    onlyMatched: false, backend: 'cpu', passes: 1 });
  const reversed = reverseSupports(out.team, 1);
  expect(reversed).toEqual([out.team[2], out.team[1], out.team[0]]);
  expect(reversed[1].heroId).toBe(hero.id);
  expect(out.search.refinedTeams).toBe(2);
  expect(out.search.lineups.map(p => [p.coverage, p.score])).toEqual([[1, out.score], [1, out.score]]);
  expect(out.team.filter(m => m.petBuild?.shinyFactor === '533817')).toHaveLength(1);
  expect(out.solutions[0].team).toEqual(out.team);
});

it.each([false, true])('小规模无配装问题与独立枚举一致，第一名即实际应用方案（额外行动 %s）', async alternate => {
  const roster = data.heroes.filter(h => ['107001', '107002', '111001', '101014', '108002'].includes(h.id));
  const hero = roster.find(h => h.id === corrected.heroId)!;
  const limited = { ...data, equipment: [], heroes: roster };
  const axis = entries(corrected);
  const out = await solveTeam({ data: limited, hero, heroSkills: heroes, mainIndex: 0, level: 100, grade: 0, preparation: { alternate },
    target: DEFAULT_TARGET, component: axis[0].component, axis, petMap: {}, onlyMatched: false, backend: 'cpu', passes: 1 });
  const expected = [];
  for (const a of roster) for (const b of roster) {
    if (a === b || a === hero || b === hero) continue;
    const team = [hero, a, b].map(h => ({ heroId: h.id, equipment: [], level: 100, grade: 0, pet: null }));
    // 风木全部留给主控。兰香子在璐璐卡之前时，璐璐卡还能用兰香子的冰印记换全队暴击率；
    // 反过来则不能借用自己星决之后召唤物才发放的冰印记。
    const water = team.findIndex(m => m.heroId === '108002');
    const payments = alternate && water > 0 ? [{ member: water, skill: '10800213', element: '水', count: 1 }]
      : a.id === '101014' && b.id === '108002' ? [{ member: 2, skill: '10800213', element: '冰', count: 1 }] : [];
    // 参照队伍显式列出星鸣后的操作，独立于求解器的派生和分支剪枝。
    const steps = team.flatMap<SupportStep>(({ heroId }, member) => {
      const step = { member, before: {}, gained: {}, paid: [], later: {} };
      if (heroId === '107002') return [
        { ...step, skill: '10700212', gained: { 风: 1 }, seeds: [{ item: '灵木之种', generated: 4, picked: 4, energy: 4, heals: 0 }] },
        { ...step, skill: '10700213', gained: { 风: 1, 木: 1 } },
        ...(alternate ? [{ ...step, skill: '10700201', extension: 'thorns' as const }] : []), { ...step, skill: '10700222' },
      ];
      if (heroId === '111001') return [
        { ...step, skill: '11100121' }, { ...step, skill: '11100112', gained: { 风: 2 } },
        ...[1, 2, 3].map(chase => ({ ...step, skill: '11100101', chase })), { ...step, skill: '11100113' },
      ];
      // 两次星鸣、星决和离场是常规施放，关闭额外行动只去掉蓄力重击。
      if (heroId === '108002') return [
        { ...step, skill: '10800212', charge: 1 }, { ...step, skill: '10800212', charge: 2 },
        ...(alternate ? [{ ...step, skill: '10800201', extension: 'waterCharge' as const, gained: { 水: 1 } }] : []),
        { ...step, skill: '10800213', paid: payments, later: { 冰: 1 } }, { ...step, skill: '10800222' },
      ];
      if (heroId === '101014') return [
        { ...step, skill: '10101412', gained: { 冰: 1 } }, { ...step, skill: '10101413', gained: { 暗: 2 } },
        { ...step, skill: '10101422', gained: { 冰: 1 } },
      ];
      return [];
    });
    const ctx = collectTeamContext(limited, team, {}, heroes, 0, undefined, null, {}, {}, {}, { opening: {}, payments, steps });
    if (water > 0) {
      expect(ctx.memberLayerInputs[water].castsByKind).toEqual({ 星鸣技: 2, 星决技: 1, 星携技: 1, ...(alternate ? { 重击: 1 } : {}) });
      expect(ctx.bundles.some(b => b.sourceId === '10800213')).toBe(payments.length > 0);
      expect(ctx.bundles.filter(b => b.sourceId === '10800261')).toHaveLength(1);
    }
    const stats = computeStats(limited, hero, { ...team[0], favorability: 1 }, ctx.bundles, null, [], { eventAxis: true });
    const r = evaluateAxis(axis, stats.totals, 100, () => DEFAULT_TARGET, mergeTeamMods(ctx.mods, stats.selfMods), openingMarks(ctx.markSources, hero.name), undefined, { stats });
    expected.push([r.coverage, r.total]);
  }
  expected.sort(([a, x], [b, y]) => b - a || y - x);
  expect(out.solutions.map(s => [s.coverage, s.score])).toEqual(expected);
  expect(out.solutions[0].team).toEqual(out.team);
  expect(out.solutions[0].score).toBe(out.score);
  expect(out.search.orderedTeams).toBe(12);
  expect(out.search.lineups.map(p => [p.coverage, p.score])).toEqual(expected);
  expect(out.search.lineups[0].team).toEqual(out.team);
});
