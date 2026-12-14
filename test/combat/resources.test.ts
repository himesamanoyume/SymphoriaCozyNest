import { expect, it } from 'vitest';
import { transact } from '../../src/combat/engine/resources';
import { evaluateAxis, parseAxisShare, type AxisEntry } from '../../src/logic/axis';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { parseSkill } from '../../src/logic/skills';
import { corrected } from './fixtures/symphoria';
import { entries, heroes } from './fixtures/data';

function mark(key: string, consume: Record<string, number> = {}): AxisEntry {
  const id = key.split(':')[0];
  const skill = heroes[id.slice(0, 6)].skills.find(s => s.id === id)!;
  const component = parseSkill(skill, skill.levels.at(-1)!.description, 12).damage.find(d => d.key === key)!;
  return { component, hits: 1, consume, produce: {} };
}
const run = (axis: AxisEntry[], opening: Record<string, number>) => evaluateAxis(axis, { 1: 1000 }, 100,
  () => ({ ...DEFAULT_TARGET, defense: 0 }), {}, opening);

it('记录实际支付、到账与溢出，同一行不得先借用后续产出', () => {
  const result = transact({ 风: 1, 木: 5 }, { 风: 2 }, { 风: 2, 木: 1 }, 5, true);
  expect(result).toMatchObject({ paid: {}, missing: { 风: 1 }, gained: { 风: 2 }, overflow: { 木: 1 }, after: { 风: 3, 木: 5 } });
  const full = run(entries(corrected), { 风: 5, 木: 5 });
  expect(full.paid).toEqual({ 风: 5, 木: 5 });
  expect(full.overflow).toEqual({ 风: 1, 木: 1 });
  expect(full.gained).toEqual({});
});

it('固定费用不足不能扣半份或产生伤害；至多消费按实付枚数计算', () => {
  const fixed = run([mark('11100113:0'), mark('11100113:mark:风')], { 风: 1 });
  expect(fixed.rows[1].damage).toBe(0);
  expect(fixed.rows[1].after).toEqual({ 风: 1 });
  expect(fixed.missing).toEqual({ 风: 1 });
  const partial = run([mark('10700113:mark:风', { 风: 2 })], { 风: 1 });
  expect(partial.coverage).toBe(0.5);
  expect(partial.total).toBe(400);
  expect(partial.rows[0].component).toMatchObject({ ratio: 40, hits: 1 });
  const separate = run([mark('10101013:mark:光')], { 光: 2 });
  expect(separate.rows[0].component).toMatchObject({ ratio: 40, hits: 2 });
});

it('单属性全付不能手填少付，逐枚可选与全付保持独立', () => {
  for (const key of ['10700113:mark:风', '10800113:mark:风', '10900113:mark:风']) {
    const full = mark(key, { 风: 1 });
    expect(run([full], { 风: 5 }).paid).toEqual({ 风: 2 });
    expect(run([full], { 风: 1 }).paid).toEqual({ 风: 1 });
    expect(full.consume).toEqual({ 风: 1 });
  }
  expect(run([mark('10101013:mark:光', { 光: 1 })], { 光: 3 }).paid).toEqual({ 光: 1 });
});

it('缺印记不再得到完整伤害，独立普通攻击不随之消失', () => {
  const axis = entries(corrected);
  const poor = run(axis, {});
  const full = run(axis, { 风: 4, 木: 4 });
  expect(poor.total).toBeLessThan(full.total);
  expect(poor.paid).toEqual({ 风: 1, 木: 1 });
  expect(poor.rows[17].damage).toBe(full.rows[17].damage);
  const round = poor.rows.find(r => r.parent === 21 && !r.derived)!;
  expect(round.component.mark?.skillId).toBe('10700101');
  expect(round.damage).toBe(0);
  expect(poor.rows.filter(r => r.derived === '绽放' && r.damage > 0)).toHaveLength(6);
});

it('手填二选一消费按实付元素结算，不修改输入键', () => {
  const row = mark('10700101:mark:风', { 木: 1 });
  const result = run([row], { 木: 1 });
  expect(result.rows[0].component.element).toBe('木');
  expect(row.component.key).toBe('10700101:mark:风');
});

it('灼烧、真伤只能使用一次已支付的前置事件', () => {
  const fire = mark('10300212:mark:火'), burn = mark('10300212:mark:火:burn');
  expect(run([fire, burn], {}).total).toBe(0);
  const forged = run([fire, burn].map(row => ({ ...row, produce: { 火: 1 } })), {});
  expect(forged.production).toEqual({});
  expect(forged.gained).toEqual({});
  expect(run([fire, burn, burn], { 火: 1 }).rows.map(r => r.damage)).toEqual([400, 600, 0]);
  expect(run([mark('10101012:mark:光:true')], { 光: 1 }).total).toBe(0);
});

it('拒绝不可记账的分享值和重复行号', () => {
  const first = corrected.segments[0];
  for (const consume of [{ 风: 0.5 }, { 木: 6 }, { 未知: 1 }]) {
    expect(parseAxisShare({ ...corrected, segments: [{ ...first, consume }] })).toBeNull();
  }
  expect(parseAxisShare({ ...corrected, segments: [first, first] })).toBeNull();
});
