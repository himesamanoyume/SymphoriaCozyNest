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
  const partial = run([mark('10700113:0'), mark('10700113:mark:风', { 风: 2 })], { 风: 1 });
  expect(partial.coverage).toBe(0.5);
  expect(partial.rows[1].damage).toBe(400);
  expect(partial.rows[1].component).toMatchObject({ ratio: 40, hits: 1 });
  const separate = run([mark('10101013:0'), mark('10101013:mark:光')], { 光: 2 });
  expect(separate.rows[1].component).toMatchObject({ ratio: 40, hits: 2 });
});

it('单属性全付不能手填少付，逐枚可选与全付保持独立', () => {
  for (const key of ['10700113:mark:风', '10800113:mark:风', '10900113:mark:风']) {
    const full = mark(key, { 风: 1 });
    const body = mark(`${key.split(':')[0]}:0`);
    expect(run([body, full], { 风: 5 }).paid).toEqual({ 风: 2 });
    expect(run([body, full], { 风: 1 }).paid).toEqual({ 风: 1 });
    expect(full.consume).toEqual({ 风: 1 });
  }
  expect(run([mark('10101013:0'), mark('10101013:mark:光', { 光: 1 })], { 光: 3 }).paid).toEqual({ 光: 1 });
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
  const axis = entries(corrected);
  const result = run([...axis.slice(0, 12), ...axis.slice(17, 21), row], { 木: 1 });
  expect(result.rows.at(-1)?.component.element).toBe('木');
  expect(row.component.key).toBe('10700101:mark:风');
});

it('灼烧、真伤只能使用一次已支付的前置事件', () => {
  const fire = mark('10300212:mark:火'), burn = mark('10300212:mark:火:burn');
  expect(run([fire, burn], {}).total).toBe(0);
  const forged = run([fire, burn].map(row => ({ ...row, produce: { 火: 1 } })), {});
  expect(forged.production).toEqual({});
  expect(forged.gained).toEqual({});
  expect(run([mark('10300212:0'), fire, burn, burn], { 火: 1 }).rows.slice(1).map(r => r.damage)).toEqual([400, 600, 0]);
  expect(run([mark('10101012:mark:光:true')], { 光: 1 }).total).toBe(0);
});

it('火光附伤跟随实付和目标数自动派生，手填行不重复、不借前次付款、不额外产印', () => {
  const body = mark('10300212:0'), fire = { ...mark('10300212:mark:火'), hits: 3 };
  const burn = { ...mark('10300212:mark:火:burn'), hits: 5, produce: { 火: 2 } };
  const automatic = run([body, fire], { 火: 1 });
  expect(automatic.rows.at(-1)).toMatchObject({ derived: '火印记灼烧', parent: 1, targets: 3, damage: 1800, component: { hits: 6 } });
  const manual = run([body, fire, burn], { 火: 1 });
  expect(manual.total).toBe(automatic.total);
  expect(manual.rows).toHaveLength(3);
  expect(manual.gained).toEqual({});
  const twice = run([body, fire, body, fire, burn], { 火: 1 });
  expect(twice.rows.filter(r => r.component.markParent).map(r => r.damage)).toEqual([1800, 0]);
  const light = mark('10101013:mark:光');
  const paid = run([mark('10101013:0'), light], { 光: 2 });
  expect(paid.rows.at(-1)).toMatchObject({ derived: '光印记真伤', damage: 600, component: { type: 'true', ratio: 60 } });
  expect(run([mark('10101013:0'), light], {}).rows).toHaveLength(2);
});

it('星决本体不能被孤立印记行或其他技能替代，与型各付一次，或型只实付一次', () => {
  for (const id of ['10101013', '10300213', '10700113', '10700213', '10700313', '10800113', '10800213', '10900113', '11100113', '11200113', '11200213', '19900313']) {
    const body = mark(`${id}:0`), skill = heroes[id.slice(0, 6)].skills.find(s => s.id === id)!;
    const marks = parseSkill(skill, skill.levels.at(-1)!.description, 12).damage.filter(d => d.mark).map(d => mark(d.key));
    const opening = Object.fromEntries(marks.map(e => [e.component.element, 5]));
    const forged = run(marks.map(r => ({ ...r, produce: { 暗: 1 } })), opening);
    expect(forged.blockedRows, id).toHaveLength(marks.length);
    expect(forged.gained).toEqual({});
    expect(forged.total).toBe(0);
    const legal = run([body, ...marks, ...marks], opening);
    const expected = marks[0].component.mark!.choice ? 1 : marks.length;
    expect(Object.keys(legal.paid), id).toHaveLength(expected);
    expect(legal.blockedRows, id).toHaveLength(marks.length * 2 - expected);
  }
  const base = mark('10300212:0'), fire = mark('10300212:mark:火');
  expect(run([base, fire, base, fire], { 火: 3 }).paid).toEqual({ 火: 2 });
  expect(run([base, mark('10300213:0'), fire], { 火: 3 }).paid).toEqual({});
  expect(run([{ ...base, consume: { 火: 1 } }, fire], { 火: 3 }).paid).toEqual({ 火: 1 });
});

it('拒绝不可记账的分享值和重复行号', () => {
  const first = corrected.segments[0];
  for (const consume of [{ 风: 0.5 }, { 木: 6 }, { 未知: 1 }]) {
    expect(parseAxisShare({ ...corrected, segments: [{ ...first, consume }] })).toBeNull();
  }
  expect(parseAxisShare({ ...corrected, segments: [first, first] })).toBeNull();
});
