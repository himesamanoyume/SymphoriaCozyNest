import { expect, it } from 'vitest';
import { timelineCache } from '../../src/combat/engine/timeline';
import { prepareAxis } from '../../src/logic/axis';
import { applyBonuses, computeStats, scoringPanels } from '../../src/logic/stats';
import { computeDamage, DEFAULT_TARGET } from '../../src/logic/damage';
import { packPanel } from '../../src/logic/damageBatch';
import { data, entries } from './fixtures/data';
import { corrected } from './fixtures/symphoria';

it('精简求解快照与完整面板的逐击概率、CPU 取整及 GPU 打包输入完全相同', () => {
  const hero = data.heroes.find(h => h.id === corrected.heroId)!;
  const stats = computeStats(data, hero, { level: 100, equipment: [], favorability: 1, grade: 6 }, [
    { name: '对拍', attributes: { 1001: 1200, 1003: 1300, 2001: 321, 2003: 456, 1005: 2000, 2005: 41, 7: 3500,
      221: 900, 234: 1000, 107: 60, 29: 1000, 125: 100, 127: 700, 231: 1200, 2229: 140, 1229: 600 }, white: false },
  ], null, [], { eventAxis: true });
  const scoring = computeStats(data, hero, { level: 100, equipment: [], favorability: 1, grade: 6 },
    stats.bundles.filter(b => b.name === '对拍'), null, [], { eventAxis: true }, undefined, true);
  for (const base of [stats, scoring]) for (const [id, level] of [['1001', 10], ['1025', 1], ['1901050', 5], ['19998205', 4]] as const) {
    base.axisSources.push({ id, level, label: id, text: '' });
  }
  const axis = entries(corrected).slice(0, 19);
  const plan = prepareAxis(axis, { 木: 4, 风: 4 }, stats);
  const target = { ...DEFAULT_TARGET, broken: true };
  function replay(compact: boolean) {
    const timeline = timelineCache({}, compact)(plan, compact ? scoring : stats, { vulnerability: 12.5, breakDamage: 10 });
    return timeline.rows.flat().map(({ component, probability, snapshot: { panel, mods } }, index) => {
      const d = { ...component, basis: (['ATK', 'MAXHP', 'DEF'] as const)[index % 3] };
      return [probability, computeDamage(d, panel, 100, target, mods).expected, packPanel({ component: d, panel, target, mods, heroLevel: 100 })];
    });
  }
  expect(replay(true)).toEqual(replay(false));
});

it('编译属性序列保留浮点累加顺序，跨配装不共用基础值或临时面板', () => {
  const apply = scoringPanels();
  const hero = data.heroes.find(h => h.id === corrected.heroId)!;
  const bonuses = [0.1, 0.2, 1500, -20].map(value => ({ name: '多来源', white: false,
    attributes: { 1001: value, 1003: value, 2005: value, 1229: value, 2229: value, 21: value, 53: value, 231: value } }));
  for (const level of [1, 100, 40, 100]) {
    const base = computeStats(data, hero, { level, equipment: [], favorability: 1, grade: 6 });
    const expected = applyBonuses(base, bonuses, true);
    expect(apply(base, bonuses)).toEqual(expected);
    expect(apply(base, [])).toBe(base.totals);
  }
});

it('跨库存轮换时间线后重新命中原账本，不复用其他队伍的跳过行、面板或易伤', () => {
  const hero = data.heroes.find(h => h.id === corrected.heroId)!;
  const stats = computeStats(data, hero, { level: 100, equipment: [], favorability: 1, grade: 0 }, [], null, [], { eventAxis: true });
  const axis = entries(corrected);
  const full = prepareAxis(axis, { 木: 4, 风: 4 }, stats);
  const cached = timelineCache({}, true);
  const before = cached(full, stats, {});
  for (let i = 0; i < 100; i++) {
    const plan = prepareAxis(axis, { 木: i % 4, 风: 0 }, stats);
    const rows = cached(plan, stats, { vulnerability: 25 }).rows;
    expect(rows.filter(r => !r.length).length).toBeGreaterThan(0);
  }
  const changed = { ...stats, totals: { ...stats.totals, '1': 1234 } };
  const after = cached(full, changed, { vulnerability: 15 });
  expect(after.rows.map(r => r.length)).toEqual(before.rows.map(r => r.length));
  expect(after.rows[0][0].snapshot.panel['1']).toBe(1234);
  expect(after.rows[0][0].snapshot.mods.vulnerability).toBe(15);
  expect(cached(full, stats, {})).toEqual(before);
});
