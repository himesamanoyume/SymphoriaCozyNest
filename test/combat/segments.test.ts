import { expect, it } from 'vitest';
import { parseSkill } from '../../src/logic/skills';
import { buildSegments, mergeSegments } from '../../src/logic/heroSegments';
import { parseMarks } from '../../src/logic/team';
import { bundle, heroes } from './fixtures/data';

function compile(id: string, level = 12, grade = 0) {
  const heroId = id.slice(0, 6);
  const hero = heroes[heroId];
  const skill = hero.skills.find(s => s.id === id)!;
  const text = parseSkill(skill, skill.levels.find(l => l.level === level)!.description, level);
  const native = buildSegments(heroId, id, level, text, bundle, hero.name, grade);
  return { text, rows: mergeSegments(text, native, bundle.attrs) };
}

it('米砂的治疗不参与伤害匹配，星决技按五次攻击结算并应用一定弦', () => {
  const { text, rows } = compile('10700213');
  expect(text.heal).toContainEqual(expect.objectContaining({ ratio: 12.6, basis: 'MAXHP' }));
  const attacks = rows.filter(d => !d.reference && d.type === 'normal');
  expect(attacks).toHaveLength(1);
  expect(attacks[0]).toMatchObject({ ratio: 262.5, hits: 5, nativeElementId: 107002290 });
  const revised = compile('10700213', 12, 1).rows.find(d => d.key === attacks[0].key);
  expect(revised).toMatchObject({ ratio: 294, hits: 5, formula: { gradeBonusBp: 1200 } });
});

it('或至多保留两种候选；获得两种印记不产生消费', () => {
  expect(parseMarks('获得1枚木印记与1枚风印记').consumes).toEqual({});
  expect(compile('10700313').rows.filter(d => d.type === 'overload').map(d => d.element)).toEqual(['水', '木']);
});

it('全部技能等级：机制段不被原生攻击覆盖，负值、未知配置和治疗不参与攻击', () => {
  const issues: string[] = [];
  for (const hero of Object.values(heroes)) for (const skill of hero.skills) for (const rec of skill.levels) {
    const { text, rows } = compile(skill.id, rec.level);
    for (const d of text.damage.filter(d => d.key.includes(':mark:'))) {
      if (rows.find(row => row.key === d.key) !== d) issues.push(`${d.key}@${rec.level}`);
    }
    for (const row of rows.filter(d => d.native)) {
      const config = bundle.formulas!.elements[row.nativeElementId!];
      if (!config || config.unresolved || config.type === 5 || row.ratio <= 0) issues.push(`${row.key}@${rec.level}`);
    }
  }
  expect(issues).toEqual([]);
});
