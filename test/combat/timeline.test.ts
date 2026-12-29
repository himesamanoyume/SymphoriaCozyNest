import { expect, it } from 'vitest';
import { castSequence } from '../../src/combat/engine/timeline';
import { axisFacts } from '../../src/combat/engine/axisFacts';
import { evaluateAxis } from '../../src/logic/axis';
import { computeStats } from '../../src/logic/stats';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { heroes, data, entries, read } from './fixtures/data';
import { corrected } from './fixtures/symphoria';

const axis = entries(corrected);
const hero = data.heroes.find(h => h.id === corrected.heroId)!;
const equipment = ['1468911','1460111','1460211','1460411','1460811'].map(id => {
  const e = data.equipment.find(x => x.id === id)!;
  return { id, level: e.maxLevel, star: e.maxStar, quality: e.quality.at(-1)!.grade };
});
const stats = computeStats(data, hero, {
  equipment, grade: 0, favorability: 1, level: 100, soul: { id: '10122', star: 5, level: 100 },
}, [], read('soulessence'), heroes[hero.id].tags, { eventAxis: true });
const run = (opening: Record<string, number>) => evaluateAxis(axis, stats.totals, 100, () => DEFAULT_TARGET, {}, opening, undefined, { stats });

it('47行轴中星决施放一次、重击12次；露米独立且印记不是施放', () => {
  expect(axisFacts(axis).castsByKind).toMatchObject({ 重击: 12, 星决技: 1, 普攻: 4, 闪击: 2 });
  const casts = castSequence(axis.map(e => e.component));
  const count = (name: string) => casts.filter((cast, i) => cast.start && axis[i].component.category === name).length;
  expect(count('重击')).toBe(12);
  expect(count('星决技')).toBe(1);
  expect(count('普攻')).toBe(4);
  expect(casts.filter(c => c.summon)).toHaveLength(16);
});

it('长空协奏不预支印记消费，花舞可从普攻和星决获得，超限后才有强度', () => {
  const result = run({ 风: 4, 木: 4 });
  const at = (n: number) => result.rows.filter(r => !r.derived)[n - 1].snapshot!;
  expect(stats.totals).toMatchObject({'133':0,'21:302':1300,'21:303':1300});
  expect(at(1).panel['231']).toBe(stats.totals['231']);
  expect(at(3).panel['231']).toBe(stats.totals['231'] + 1300);
  expect(at(13).panel['231']).toBe(stats.totals['231'] + 3900);
  expect(at(16).panel['1229']).toBe(stats.totals['1229']);
  expect(at(17).panel['1229']).toBe(stats.totals['1229'] + 4000);
  expect(at(12).overloadDamage).toBe(0);
  expect([16,17,22,27].map(n => at(n).overloadDamage)).toEqual([18,26,34,42]);
  expect(run({}).final!.overloadDamage).toBe(34);
});

it('超限·重锋按施放重击叠加，不因露米、目标人数或两次命中重复获得', () => {
  const result = run({ 风: 4, 木: 4 });
  const at = (n: number) => result.rows.filter(r => !r.derived)[n - 1].snapshot!.panel;
  expect([17,18,19,20,23,25,47].map(n => at(n)['2229'] - stats.totals['2229'])).toEqual([0,36,36,72,108,144,144]);
  expect(at(25)['231'] - at(23)['231']).toBe(600);
  expect(result.uncertain).toContain('1024');
});
