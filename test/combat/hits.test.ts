import { expect, it } from 'vitest';
import { computeStats } from '../../src/logic/stats';
import { evaluateAxis } from '../../src/logic/axis';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { data, entries } from './fixtures/data';
import { corrected } from './fixtures/symphoria';

const hero = data.heroes.find(h => h.id === corrected.heroId)!;
const base = computeStats(data, hero, { equipment: [], grade: 0, level: 100, favorability: 1 });
const stats = { ...base, totals: { '1': 1000 }, axisSources: [{ id: '1001', level: 10, label: '累势', text: '攻击力提高390点。携带者造成伤害时，自身造成的伤害提高1.2%，持续15秒，可叠加10层。' }] };
const entry = entries(corrected)[17];
// 只测三击本体的状态切分，不附带真实重击的露米响应。
const row = { ...entry, hits: 5, component: { ...entry.component, hits: 3, ratio: 100, lumiResponse: undefined } };
const target = () => ({ ...DEFAULT_TARGET, defense: 0 });

it('累势在第一击后才生效，同一行内逐击取快照，不能因5人重复触发施放', () => {
  const result = evaluateAxis([row], stats.totals, 100, target, {}, {}, undefined, { stats });
  expect(result.rows).toHaveLength(1);
  expect(result.rows[0].parts?.map(p => p.result.expected)).toEqual([1000, 1012, 1024]);
  expect(result.total).toBe(3036 * 5);
  expect(result.final?.panel['21']).toBe(360);
});
it('相同快照合并为一次请求，重复轴和独立施放互不污染', () => {
  const result = evaluateAxis(Array(5).fill(row), stats.totals, 100, target, {}, {}, undefined, { stats });
  expect(result.rows[4].parts?.map(p => p.result.component.hits)).toEqual([3]);
  expect(result.rows[0].snapshot?.panel['21']).toBeUndefined();
  expect(result.final?.panel['21']).toBe(1200);
});
