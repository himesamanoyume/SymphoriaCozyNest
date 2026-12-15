import { expect, it } from 'vitest';
import { compileSkills } from '../../src/combat/axisCompiler';
import { actionOf } from '../../src/combat/engine/casts';
import { mainLedger } from '../../src/combat/engine/axisFacts';
import { continuations } from '../../src/combat/rules/continuations';
import { teamReplay } from '../../src/combat/replayTeam';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { bundle, data, heroes } from './fixtures/data';

function setup(id: string, grade = 0) {
  const skills = compileSkills(id, heroes[id], {}, bundle, grade);
  const parts = skills.flatMap(s => s.damage).filter(d => !d.reference && !d.mark && !d.secondary);
  const row = (key: string) => {
    const component = parts.find(d => d.key === id + key || d.block === id + key || actionOf(d) === key)!;
    expect(component, id + key).toBeDefined();
    return { component, produce: {}, consume: {} };
  };
  const run = (keys: string[]) => {
    const axis = keys.map(row);
    const ledger = mainLedger(axis, { 地: 2 }, id, grade);
    const choice = continuations(skills, ledger.rows).get(keys.length - 1);
    if (choice) {
      const full = mainLedger([...axis, ...choice.parts.map(component => ({ component, consume: {}, produce: {} }))], { 地: 2 }, id, grade);
      expect(full.blockedRows).toEqual([]);
    }
    return choice?.parts;
  };
  return { skills, run, row };
}

it('可选跳段由最后的合法动作决定，合击、失败的突刺不会给出建议，选择后才结算实际命中组', () => {
  expect(setup('101007').run(['精准防御'])?.[0].nativeSkillId).toBe('10100703');
  expect(setup('101010').run(['完美招架'])?.[0].nativeSkillId).toBe('10101003');
  expect(setup('101010').run(['星鸣技', '01:4'])?.[0].nativeSkillId).toBe('10101003');
  expect(setup('112001').run(['极限反击'])?.map(d => d.nativeElementId)).toEqual([112001005, 112001006]);
  expect(setup('109001').run(['星携技', '21:1'])?.[0].nativeSkillId).toBe('10900104');
  expect(setup('199001').run(['星鸣技', '12:1'])?.[0].nativeSkillId).toBe('19900103');
  expect(setup('199001').run(['12:1'])).toBeUndefined();
  expect(setup('199003').run(['星决技'])?.map(d => d.hits)).toEqual([1, 1, 3]);
  expect(setup('199003').run(['星结合击'])).toBeUndefined();
  expect(setup('109002').run(['星携技'])?.[0].basicStage).toBe(5);
});

it('芃芃自动第二段与手填第二段均按本体逐击继承枫糖连击，不让附伤再派生', () => {
  const id = '101007', { skills, row } = setup(id);
  const first = row('普攻');
  const second = skills[0].damage.filter(d => d.nativeSkillId === '10100702').map(component => ({ component, consume: {}, produce: {} }));
  const run = (axis: ReturnType<typeof row>[]) => teamReplay({ data, hero: data.heroes.find(h => h.id === id)!, heroSkills: heroes,
    mainIndex: 0, axis, battle: {}, targetFor: () => DEFAULT_TARGET, petMap: {} })([id, '199008'].map(heroId => ({ heroId, grade: 1, level: 100, pet: null, equipment: [] })));
  const a = run([first]), b = run([first, ...second]);
  expect(a.score).toBe(b.score);
  expect(a.axisResult.rows.filter(r => r.derived === '继承连击')).toHaveLength(3);
  expect(a.ctx.memberLayerInputs[0].casts).toBe(2);
});
