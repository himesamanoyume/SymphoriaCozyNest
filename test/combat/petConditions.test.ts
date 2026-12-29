import { it, expect } from 'vitest';
import { petCondition, petResourceRules, petResources } from '../../src/combat/rules/petConditions';
import { techniqueParts } from '../../src/combat/rules/petHits';
import { petReportText } from '../../src/combat/engine/petReport';
import { petRecovery } from '../../src/combat/formulas/petRecovery';
import { teamReplay } from '../../src/combat/replayTeam';
import { evaluatePetTechnique } from '../../src/logic/petOutput';
import { defaultPetBuild, factorIndex, type PetBuildData } from '../../src/logic/petBuild';
import { petTechniques, type PetSkillsMap } from '../../src/logic/team';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { data, entries, heroes, read } from './fixtures/data';
import { corrected } from './fixtures/symphoria';

const pets: PetSkillsMap = read('pet-skills'), builds: PetBuildData = read('pet-builds');
const factor = (id: string) => factorIndex(builds).get(id)!;
const pet = (id: string) => petTechniques(pets[id])[0];
// 仅用扩展目录检验当前无合法槽位的冒险家条件，不放开正式闪光池。
const simulated = { ...builds, pets: { ...builds.pets, '500040': { ...builds.pets['500040'], shiny: ['533801'] } } };
const evaluate = (hpPercent?: number) => evaluatePetTechnique(simulated, '500040', pets['500040'],
  { ...defaultPetBuild(builds.pets['500040']), innate: '536028', shiny: true, shinyFactor: '533801' },
  () => DEFAULT_TARGET, { attributes: {}, allElement: 0, facts: { hpPercent } });

it('血量条件只读奇波自身，按满血与半血边界区分伤害、治疗和未指定状态', () => {
  expect(evaluate(50).total).toBe(evaluate().total);
  expect(evaluate(49).total).toBeGreaterThan(evaluate().total);
  expect(evaluate(100).total).toBeGreaterThan(evaluate().total);
  const heal = (hpPercent: number) => petRecovery('50000202', { 5: 10000 }, [factor('532097')], { hpPercent, elapsed: 2 })[0].unit;
  expect([heal(49), heal(50)]).toEqual([952, 680]);
  expect(petCondition('531035', { hpPercent: 100 })?.attributes).toEqual({ 7: -170 });
});

it('特技前星光和周期因子按指定时刻结算，不向轴首借未来层数', () => {
  for (const [s, n] of [[0, 6], [20, 12], [40, 18], [100, 18]]) {
    expect(techniqueParts(pet('500753'), { elapsed: s }).map(d => d.hits)).toEqual([n, 1]);
  }
  expect([0,.001,5,5.001,10,10.001,15,15.001].map(elapsed=>petCondition('532062',{elapsed})?.attributes?.[1001]??0)).toEqual([0,500,500,0,0,500,500,0]);
  expect([0,.001,1,1.001,39.001,50].map(elapsed=>petCondition('5101401',{elapsed})?.attributes?.[1003]??0)).toEqual([0,60,60,120,2400,2400]);
  expect([0,.001,20,20.001].map(elapsed=>petCondition('5101404',{elapsed})?.cleanse)).toEqual([0,1,1,2]);
  const r = petResources(pets['500005'], [], [factor('532078'), factor('533809')], { elapsed: 44 }, true);
  expect(r).toMatchObject({ efficiency: 20, speed: 11, energy: 18 });
  expect(r.skills[0].seconds).toBeCloseTo(r.skills[0].base / 1.2, 2);
});

it('星光引力只在施放后限时提高回能，普通技能冷却和刷新不挪给特技',()=>{
  const traits=[{id:'5101302'}],factors=['533090','536001','533809','533810','536015','532079'].map(factor);
  const report=petResources(pets['500005'],traits,factors,{elapsed:40},true);
  expect(report).toMatchObject({speed:31,afterCast:19,efficiency:27.5,refresh:true,energy:16});
  expect(petResourceRules(traits,factors)).toMatchObject({speed:31,afterCast:19,cooldown:10,per20Seconds:8});
});

it('回放输出独立奇波资源和控制账；只统计实际到账，不预扣纯控制印记', () => {
  const team = [corrected.heroId, '107002', '111001'].map((heroId, i) => ({ heroId, pet: ['500149', '500304', '500209'][i],
    equipment: [], grade: 0, level: 100 }));
  const axis = [{ ...entries(corrected)[2], produce: { 木: 5 } }];
  const r = teamReplay({ data, hero: data.heroes.find(h => h.id === corrected.heroId)!, heroSkills: heroes, mainIndex: 0,
    axis, petMap: pets, petBuildData: builds, battle: {}, targetFor: () => DEFAULT_TARGET })(team);
  expect(r.petReports[0]?.control).toMatchObject({ cost: '木', applied: false });
  expect(r.petReports[2]?.control).toMatchObject({ name: '束缚', applied: true, seconds: 5 });
  expect(petReportText(r.petReports[0])).toContain('未支付木印记');
  expect(r.petReports[1]?.resource.energy).toBe(Object.values(r.axisResult.rows[0].after).reduce((a, b) => a + b, 0) + r.ctx.support!.payments.reduce((n, p) => n + p.count, 0));
});
