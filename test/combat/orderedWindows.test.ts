import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { orderedWindows } from '../../scripts/client/ordered-windows.mjs';
import { compileSkills, resolveAxis } from '../../src/combat/axisCompiler';
import { axisFacts } from '../../src/combat/engine/axisFacts';
import { bundle, heroes } from './fixtures/data';

it('按同一动作的连续命中帧给组编号，旧键、原始自定义顺序和单次施放保持不变', () => {
  for (const [id, part, order] of [
    ['10100821', 1, [[3, 101008163, 2], [2, 101008160, 1]]],
    ['10700321', 1, [[3, 107003259, 1], [2, 107003200, 3]]],
    ['10800112', 0, [[1, 108001062, 4], [0, 108001026, 1], [2, 108001178, 4]]],
    ['11200121', 2, [[6, 112001234, 4], [7, 112001236, 1], [9, 112001237, 1], [8, 112001239, 2]]],
  ] as const) for (let level = 1; level <= 12; level++) {
    const hero = id.slice(0, 6);
    const skills = compileSkills(hero, heroes[hero], { [id]: level }, bundle, 0);
    const damage = skills.find(s => s.id === id)!.damage, block = `${id}:${part}`;
    const rows = damage.filter(d => d.block === block);
    expect(rows.map(d => [Number(d.key.split(':').at(-1)), d.nativeElementId, d.hits])).toEqual(order);
    expect(rows.every(d => d.hitEvidence === 'windows')).toBe(true);
    expect(axisFacts(rows.map(component => ({ component }))).casts).toBe(1);
    expect(Math.abs(rows.reduce((v, r) => v + r.ratio * r.hits, 0) - damage.find(d => d.key === block)!.ratio)).toBeLessThanOrEqual(0.501);
    const legacy = [...order].sort(([a], [b]) => a - b);
    const old = legacy.map(([i]) => ({ id: String(i), componentKey: `${id}:seg:${i}`, groupId: null, hits: 1, produce: {}, consume: {} }));
    const { axisEntries, unresolvedAxis } = resolveAxis(old, skills);
    expect(unresolvedAxis).toEqual([]);
    expect(axisEntries.map(e => e.component.nativeElementId)).toEqual(legacy.map(([, el]) => el));
  }
});

it('同级轨道错位、同帧冲突、穿插及额外形态均不得按整组重排', () => {
  const wiki = JSON.parse(readFileSync('data-wiki/hero-damage.json', 'utf8'));
  const forms = JSON.parse(readFileSync('data-wiki/form-tracks.json', 'utf8'));
  const run = () => orderedWindows(wiki, forms, bundle.formulas, heroes);
  const track = forms.tracks['10100821:10100825:101008160'].frames[0];
  const groups = wiki.heroes['101008'].skills['10100821'].levels[1].groups;
  const frame = groups.find((g: { el: number }) => g.el === 101008160).w[0];
  groups.reverse();
  expect(run()['10100821:1'].sequence).toEqual([[101008163, 10, 13], [101008160, 16]]);
  track[1] = 1;
  expect(run).toThrow(/轨道变化/);
  track[1] = 0;
  track[0] = 17;
  expect(run).toThrow(/轨道变化/);
  for (const value of [10, 11]) {
    track[0] = frame[0] = frame[2] = value;
    expect(run).toThrow(/重复或交错/);
  }
});
