import { expect, it } from 'vitest';
import { compileSkills, resolveAxis, suggestedProduction } from '../../src/combat/axisCompiler';
import { axisFacts } from '../../src/combat/engine/axisFacts';
import { compileTimeline } from '../../src/combat/engine/timeline';
import { mainSkillProgram } from '../../src/combat/rules/mainSkills';
import { compileAxisEffects } from '../../src/combat/rules/axisEffects';
import { prepareAxis } from '../../src/logic/axis';
import type { DamageComponent } from '../../src/logic/skills';
import { bundle, data, heroes } from './fixtures/data';

const entry = (component: DamageComponent) => ({ component, consume: {}, produce: {} });
const get = (id: string, level = 12, grade = 0) => compileSkills(id.slice(0, 6), heroes[id.slice(0, 6)], { [id]: level }, bundle, grade).find(s => s.id === id)!;

it('智慧之灵保留星鸣旧键，正文仅核前40击，延长分支不重复施放或触发角色命中',()=>{
  for(const grade of [0,1,6]) for(let level=1;level<=12;level++) {
    const skill=get('10800212',level,grade);
    const d=skill.damage.find(d=>d.key==='10800212:0')!;
    expect(d).toMatchObject({hits:grade?80:40,summon:true,summonCast:true,nativeSkillId:grade?'48006101':'48006801'});
    expect(d.baseTotal).toBeCloseTo(160+16*(level-1));
    expect(d.nativeHits!.at(-1)?.[0]).toBe(grade?1169:569);
    expect(axisFacts([entry(d),entry(d)])).toMatchObject({castsByKind:{星鸣技:2},hits:0});
    const timeline=compileTimeline(prepareAxis([entry(d)],{}),compileAxisEffects([]));
    expect(timeline.rows[0]).toHaveLength(d.hits);
  }
});

it('勇气之灵四招逐级绑定公式，只有降临建议产冰，不能充当星决施放或角色命中', () => {
  for (let level = 1; level <= 12; level++) {
    const skill = get('10800213', level);
    const spirit = skill.damage.filter(d => d.summon && !d.reference);
    expect(skill.damage.filter(d => d.summon && d.reference).map(d => d.key)).toEqual(['10800213:2:total', '10800213:4:total']);
    expect(spirit.map(d => d.nativeSkillId)).toEqual(['31096304', '31096301', '31096302', '31096303']);
    expect(spirit.map(d => d.hits)).toEqual([1, 4, 1, 5]);
    expect(spirit.map(d => suggestedProduction(skill, d, []))).toEqual([{ 冰: 1 }, {}, {}, {}]);
    const main = skill.damage[0];
    expect(suggestedProduction(skill, main, [])).toEqual({});
    expect(axisFacts([main, ...spirit].map(entry))).toMatchObject({ castsByKind: { 星决技: 1 }, hits: 1 });
    const program = compileAxisEffects([{ id: '1001', label: '累势', text: '', level: 10 }]);
    expect(compileTimeline(prepareAxis(spirit.map(entry), {}), program).final.bonuses).toEqual([]);
  }
});
it('兰香子只施放一次星鸣；木棺攻击不重复施放，星决子段按星决等级读取', () => {
  const hero = data.heroes.find(h => h.id === '101014')!;
  const skills = compileSkills(hero.id, heroes[hero.id], { '10101413': 1, '10101412': 12 }, bundle, 1);
  const echo = skills.find(s => s.id === '10101412')!;
  const rows = echo.damage.filter(d => d.summon && !d.reference);
  expect(rows.map(d => d.hits)).toEqual([1, 3, 3, 6, 3, 9, 2]);
  expect(rows[0].ratio).toBeCloseTo(138.6);
  expect(axisFacts(rows.map(entry))).toMatchObject({ castsByKind: { 星鸣技: 1 }, hits: 0 });
  expect(rows.map((d, i) => suggestedProduction(echo, d, rows.slice(0, i)))).toEqual([{ 冰: 1 }, {}, {}, {}, {}, {}, {}]);
  const old = resolveAxis([{ id: 'old', componentKey: '10101412:seg:2', groupId: null, hits: 1, produce: {}, consume: {} }], skills);
  expect(old.axisEntries[0].component).toMatchObject({ nativeElementId: 480141018, ratio: 75, category: '星决技' });
  const program = mainSkillProgram(hero, 100, 1, heroes[hero.id].skills);
  const summon = compileTimeline(prepareAxis(rows.map(entry), {}), program);
  expect(summon.final.allElement).toBeCloseTo(5 + 288.4 / 240);
});
it('兰香子四段普攻与七击重击分组不改旧键，二定弦冲击按召唤来源逐级读取', () => {
  for (let level = 1; level <= 12; level++) {
    const basic = get('10101401', level).damage.filter(d => !d.reference);
    const chain = basic.filter(d => d.category === '普攻');
    expect(chain.map(d => d.key.slice(-1))).toEqual(['0', '3', '4', '1', '2', '5']);
    expect(axisFacts(chain.map(entry))).toMatchObject({ casts: 4, hits: 17 });
    const heavy = basic.filter(d => d.category === '重击');
    expect(axisFacts(heavy.map(entry))).toMatchObject({ casts: 1, hits: 7 });
    expect(heavy.reduce((n, d) => n + d.ratio * d.hits, 0)).toBeCloseTo(60 + (level - 1) * 6);
    for (const [id, owner] of [['10101412', '48014107'], ['10101413', '48014108']]) {
      const parts = get(id, level, 2).damage.filter(d => !d.reference && d.coffinWave);
      expect(parts).toHaveLength(id === '10101412' ? 2 : 3);
      expect(parts[0].coffinWave).toMatchObject({ nativeSkillId: owner, nativeElementId: id === '10101412' ? 480141031 : 480141037, hits: 2, ratio: 75 + (level - 1) * 7.5 });
    }
  }
});

it('法阵完整十跳不重复星决施放，重复的本体施放可以再次产印记', () => {
  const skill = get('19900813');
  const [a, b, field] = skill.damage.filter(d => !d.reference);
  expect(field).toMatchObject({ secondary: true, hits: 10, ratio: 20 });
  expect(axisFacts([a, b, field, a].map(entry)).castsByKind).toEqual({ 星决技: 2 });
  expect(suggestedProduction(skill, field, [])).toEqual({});
  expect(suggestedProduction(skill, b, [a])).toEqual({});
  expect(suggestedProduction(skill, a, [a, b, field])).toEqual({ 光: 2, 木: 1 });
});
it('同页反击与合击不继承主技能印记，普攻不能代替重击获印', () => {
  for (const id of ['10700121', '11200212', '10800301', '10100712']) {
    const skill = get(id);
    const row = skill.damage.find(d => d.nativeAction === (id === '10700121' ? '极限反击' : id === '10800301' ? '普攻' : '星结合击'))!;
    expect(suggestedProduction(skill, row, [])).toEqual({});
  }
});
