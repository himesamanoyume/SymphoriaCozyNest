import { expect, it } from 'vitest';
import { compileSkills, resolveAxis } from '../../src/combat/axisCompiler';
import { axisFacts, mainLedger } from '../../src/combat/engine/axisFacts';
import { timelineCache } from '../../src/combat/engine/timeline';
import { computeStats } from '../../src/logic/stats';
import { bundle, data, heroes } from './fixtures/data';

it('用本地普攻第五段交错判定验证暴击叠层，连击复用父击，反序或手填产印不跨行', () => {
  const hero = data.heroes.find(h => h.id === '102001')!;
  const axis = compileSkills(hero.id, heroes[hero.id], {}, bundle, 0).flatMap(s => s.damage)
    .filter(d => d.nativeSkillId === '10200105' ).map(component => ({ component, consume: {}, produce: {} }));
  expect(axis.map(row=>row.component.hitFrames)).toEqual([[20,28,32,36],[24]]);
  const stats = computeStats(data, hero, { level: 100, grade: 0, favorability: 1, equipment: [] });
  stats.totals['7'] = 10000;
  stats.axisSources.push({ id: '1901050', label: '暴击叠层', level: 5, text: '' });
  const run = timelineCache();
  const plan = mainLedger(axis, {}, hero.id, 0, undefined, undefined, { member: 1, grade: 1 });
  const result = run(plan, stats, {});
  const levels = result.rows.map(group => group.flatMap(p => Array(p.component.hits).fill(p.snapshot.bonuses.find(b => b.sourceId === '1901050')?.stacks ?? 0)));
  expect(levels).toEqual([[0, 2, 3, 3], [0, 2, 3, 3], [1], [1]]);
  expect(run(plan, stats, {}).rows).toEqual(result.rows);
  for (const rows of [[...axis].reverse(), [axis[0]], [{ ...axis[0], produce: { 风: 1 } }, axis[1]]]) {
    expect(run(mainLedger(rows, {}, hero.id, 0), stats, {}).interleaved).toBeUndefined();
  }
  expect(axis.map(e => e.component.hits)).toEqual([4, 1]);
});

it('同级倍率分组保留旧键、原始自定义顺序和单次施放，仅逐击匹配才使用帧窗', () => {
  for (const [id, part, order] of [
    ['10100821', 1, [[2, 101008160, 1], [3, 101008163, 2]]],
    ['10700321', 1, [[2, 107003200, 3], [3, 107003259, 1]]],
    ['10800112', 0, [[1, 108001062, 4], [0, 108001026, 1], [2, 108001178, 4]]],
    ['11200121', 2, [[6, 112001234, 4], [7, 112001236, 1], [9, 112001237, 1], [8, 112001239, 2]]],
  ] as const) for (let level = 1; level <= 12; level++) {
    const hero = id.slice(0, 6);
    const skills = compileSkills(hero, heroes[hero], { [id]: level }, bundle, 0);
    const damage = skills.find(s => s.id === id)!.damage, block = `${id}:${part}`;
    const rows = damage.filter(d => d.block === block);
    expect(rows.map(d => [Number(d.key.split(':').at(-1)), d.nativeElementId, d.hits])).toEqual(order);
    if (id==='10800112') expect(rows.map(d=>d.hitFrames)).toEqual([[19,23,27,31],[52],[57,62,67,72]]);
    expect(rows.every(d => d.hitFrames ? d.hitEvidence==='windows' && d.hitFrames.length===d.hits : d.hitEvidence==='ratio')).toBe(true);
    expect(axisFacts(rows.map(component => ({ component }))).casts).toBe(1);
    expect(Math.abs(rows.reduce((v, r) => v + r.ratio * r.hits, 0) - damage.find(d => d.key === block)!.ratio)).toBeLessThanOrEqual(0.501);
    const legacy = [...order].sort(([a], [b]) => a - b);
    const old = legacy.map(([i]) => ({ id: String(i), componentKey: `${id}:seg:${i}`, groupId: null, hits: 1, produce: {}, consume: {} }));
    const { axisEntries, unresolvedAxis } = resolveAxis(old, skills);
    expect(unresolvedAxis).toEqual([]);
    expect(axisEntries.map(e => e.component.nativeElementId)).toEqual(legacy.map(([, el]) => el));
  }
});
