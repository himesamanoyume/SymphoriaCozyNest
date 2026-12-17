import { expect, it } from 'vitest';
import { resolveHeroFormula, type HeroFormulas } from '../../src/combat/formulas/hero';
import { read, heroes } from './fixtures/data';

const data: HeroFormulas = read('hero-formulas');
const at = (skillId: string, elementId: number, grade: number) =>
  resolveHeroFormula(data, { skillId, level: 12, elementId }, grade);

it('按实际子技能、等级和元素读取公式，逐级覆盖优先于默认参数', () => {
  expect(at('10100312', 101003033, 1)?.ratio).toBe(31.5);
  expect(at('10100312', 101003033, 2)?.ratio).toBe(34.02);
  expect([0, 1, 6].map(g => at('19900113', 199001071, g)?.ratio)).toEqual([136.5, 150.15, 170.625]);
  expect(at('10700213', 107002022, 6)).toMatchObject({ kind: 'heal', basis: 'MAXHP', ratio: 12.6 });
  expect(at('10700213', 107002290, 1)).toMatchObject({ kind: 'damage', ratio: 294, gradeBonusBp: 1200 });
  expect(at('10700212', 107002290, 1)).toBeNull();
  expect(at('10700313', 107003263, 6)).toBeNull();
});

it('可选角色表中每个定弦倍率参数都有可追溯的公式 2 和原始行号', () => {
  let count = 0;
  for (const [key, override] of Object.entries(data.overrides)) {
    const [skillId, level, elementId] = key.split(':');
    if (!heroes[skillId.slice(0, 6)] || ![17,18,19,21].some(k => override.params[k])) continue;
    const result = resolveHeroFormula(data, { skillId, level: Number(level), elementId: Number(elementId) }, 6);
    expect(result?.evidence.formula).toBe(2);
    expect(result?.evidence.rows.length).toBeGreaterThan(0);
    count += override.rows.length;
  }
  expect(count).toBe(1260);
});
