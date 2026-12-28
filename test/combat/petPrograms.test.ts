import { it, expect } from 'vitest';
import { petProgram, petPrograms, type PetCastFacts } from '../../src/combat/rules/petProgram';
import { techniqueParts } from '../../src/combat/rules/petHits';
import { petTechniqueCasts, petTechniques, type PetSkillsMap } from '../../src/logic/team';
import { evaluatePetTechnique } from '../../src/logic/petOutput';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { petSkillEffects } from '../../src/logic/petEffects';
import { conditionalRecovery, petRecovery } from '../../src/combat/formulas/petRecovery';
import { read } from './fixtures/data';

const pets: PetSkillsMap = read('pet-skills'), builds = read('pet-builds');
const skill = (id: string) => petTechniques(pets[id])[0];
const run = (id: string, facts: PetCastFacts) => evaluatePetTechnique(builds, id, pets[id], undefined,
  () => DEFAULT_TARGET, { attributes: {}, allElement: 0, facts });

it('全部物种使用相同的施放记录，缺少直伤必须有独立增益、治疗或护盾，非特技不入轴', () => {
  const ids = new Set<string>();
  for (const [id, pet] of Object.entries(pets)) {
    const s = skill(id), program = petProgram(s)!;
    ids.add(s.id);
    expect(program, id).toBeDefined();
    expect(petTechniqueCasts(pet, builds.pets[id])).toMatchObject([{ times: 1, produces: program.gain ?? {} }]);
    if (!techniqueParts(s).length) expect(petSkillEffects.has(s.id) || !!petRecovery(s.id, {}, []).length || !!conditionalRecovery(s.id, {}, []).length, s.id).toBe(true);
    expect(techniqueParts({ ...s, descriptions: [Array(program.level).fill('不从展示文字推断数值')] }).map(p => [p.ratio, p.hits]))
      .toEqual(techniqueParts(s).map(p => [p.ratio, p.hits]));
  }
  expect(ids).toEqual(new Set(Object.keys(petPrograms)));
  expect(ids.size).toBe(214);
});

it('高热替换、已有缘聚、后续撞击、滚动与反击均由明确状态授权，不额外产印', () => {
  const parts = (id: string, facts: PetCastFacts) => techniqueParts(skill(id), facts);
  expect(parts('500294', { elapsed: 36.949 }).map(p => p.element)).toEqual(['水', '水']);
  expect(parts('500294', { elapsed: 36.950 }).map(p => p.element)).toEqual(['水', '火']);
  expect(techniqueParts(skill('500294'),{elapsed:45},[]).at(-1)?.element).toBe('水');
  const crossing=run('500293',{elapsed:18.6}).parts;
  expect(crossing.map(p=>p.component.hits)).toEqual([1,2]);
  expect(crossing.map(p=>p.outcomes[0].labels.includes('蓄力燃烧'))).toEqual([false,true]);
  expect(parts('500294', { elapsed: 40 }).map(p => p.element)).toEqual(['水', '火']);
  expect(parts('500610', { fateReady: true }).map(p => p.hits)).toEqual([3, 3]);
  expect(parts('500748', { followReady: true }).at(-1)?.ratio).toBe(348.9);
  expect(parts('500814', { rollingContacts: 3 }).map(p => [p.ratio, p.hits])).toEqual([[549.1, 3], ...Array(4).fill([411.8,1])]);
  expect(parts('500211', { shieldContacts: 2 }).map(p => [p.ratio, p.hits])).toEqual([[145.9, 3], [291.8, 2]]);
  expect(run('500211', { shieldContacts: 2 }).total).toBeGreaterThan(run('500211', {}).total);
});

it('两种收割额外一击都按公式50081601独立封顶，不能再次扣除镰刀倍率', () => {
  for (const [id, cap] of [['500815', 366.5], ['500816', 488.6]] as const) {
    const execute = (targetLostHp: number) => run(id, { targetLostHp }).parts.find(p => p.component.key.endsWith(':execute'));
    expect(execute(0)).toBeUndefined();
    expect(execute(100)?.outcomes[0].result.breakdown.base).toBeCloseTo(32);
    expect(execute(1e9)?.component.ratio).toBeCloseTo(cap);
  }
});
