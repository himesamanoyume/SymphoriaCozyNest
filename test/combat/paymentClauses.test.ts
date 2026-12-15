import { expect, it } from 'vitest';
import { paymentClauses } from '../../src/combat/rules/marks';
import { directSupportChoice } from '../../src/combat/rules/paymentWindow';
import { supportPlans } from '../../src/combat/optimizer/supportPlan';
import { parseSkill } from '../../src/logic/skills';
import { supportCasts } from '../../src/logic/team';
import { compileSkills } from '../../src/combat/axisCompiler';
import { mainLedger } from '../../src/combat/engine/axisFacts';
import { bundle, heroes } from './fixtures/data';

it('全部主动直付在十二级正文中与编辑器同一条款，充能派生和反击不进入常规费用', () => {
  const paid = new Map<string, number>();
  for (const hero of Object.values(heroes)) for (let level = 1; level <= 12; level++) {
    const levels = Object.fromEntries(hero.skills.map(s => [s.id, level]));
    for (const cast of supportCasts(hero.skills, levels)) {
      const id = cast.id!, source = hero.skills.find(s => s.id === id)!;
      const rule = directSupportChoice(2, id, cast.kind, cast.text);
      if (!rule) continue;
      paid.set(id, (paid.get(id) ?? 0) + 1);
      const marks = parseSkill(source, source.levels[level - 1].description, level).damage.filter(d => d.mark);
      expect(marks.length).toBe(Object.keys(rule.options).length);
      for (const { mark } of marks) {
        expect(mark!.options).toEqual(rule.options);
        expect(rule.partial).toBe(mark!.partial);
        expect(!!rule.perMark).toBe(mark!.perMark);
        expect(rule.variable).toBe(mark!.partial && !mark!.allOfElement);
        expect(rule.independent).toBe(!mark!.choice && marks.length > 1);
      }
    }
  }
  expect([...paid.values()]).toEqual(Array(17).fill(12));
  expect([...paid.keys()].sort()).toEqual(['10101012', '10101013', '10101021', '10300212', '10300213', '10300221',
    '10700112', '10700113', '10700213', '10700313', '10800113', '10800213', '10900113', '11100113', '11200113', '11200213', '19900313']);
});

it('本体手填费用遵守二选一、固定整付、单属性全付和自选档位，不影响正常攻击', () => {
  const run = (id: string, consume: Record<string, number>, opening: Record<string, number>) => {
    const skill = compileSkills(id, heroes[id], {}, bundle, 0).find(s => s.id === `${id}13`)!;
    const component = skill.damage.find(d => d.directCost)!;
    const result = mainLedger([{ component, consume, produce: {} }], opening, id, 0);
    expect(result.rows[0].skipped).toBeUndefined();
    return result;
  };
  const both = { 风: 3, 雷: 3 };
  expect(run('111001', both, both).rows[0].note).toContain('只能选择一种');
  expect(run('111001', both, both).paid).toEqual({});
  const short = run('111001', { 风: 1 }, { 风: 1 });
  expect(short.paid).toEqual({});
  expect(short.missing).toEqual({ 风: 1 });
  expect(run('111001', { 风: 1 }, both).paid).toEqual({ 风: 2 });
  expect(run('109001', { 风: 1, 雷: 1 }, both).paid).toEqual({ 风: 2, 雷: 2 });
  expect(run('112001', { 雷: 1 }, both).paid).toEqual({ 雷: 1 });
});

it('分句内识别至多、二选一及双属性，后续无关费用不干扰，多个动作不能叠成一次', () => {
  const skill = '10101013';
  const run = (text: string) => directSupportChoice(1, skill, '星决技', text);
  const single = '可消耗 至多 2 枚 风印记 或 至多 2 枚 木印记，造成超限伤害。';
  const rule = run(single + '施放其他技能消耗1枚光印记。获得1枚火印记与1枚风印记。');
  expect(rule).toMatchObject({ options: { 风: 2, 木: 2 }, variable: true, independent: false });
  expect(supportPlans({ 风: 2, 木: 2 }, [{ gains: {}, choice: rule }])).toHaveLength(5);
  expect(supportPlans({ 风: 2, 木: 2 }, [{ gains: {}, choice: run(single.replace('或', '与')) }])).toHaveLength(9);
  expect(paymentClauses(skill, single + single)).toHaveLength(1);
  expect(run(single + '可消耗1枚光印记，造成超限伤害。')).toBeUndefined();
  expect(run('可消耗1枚火印记使敌方受到束缚。')).toBeUndefined();
});
