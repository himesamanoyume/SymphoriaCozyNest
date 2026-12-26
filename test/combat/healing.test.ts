import { expect, it } from 'vitest';
import { compileSkills } from '../../src/combat/axisCompiler';
import { resolveHeroFormula } from '../../src/combat/formulas/hero';
import { computeHeal } from '../../src/logic/damage';
import { parseSkill } from '../../src/logic/skills';
import { bundle, heroes } from './fixtures/data';

function heals(id: string, level = 12) {
  const owner = id.slice(0, 6);
  return compileSkills(owner, heroes[owner], { [id]: level }, bundle, 0).find(s => s.id === id)!.heal;
}

it('忒拉拉每击恢复 2% 攻击力，后面的 756% 是伤害而不是第二条治疗', () => {
  const heal = heals('10800101');
  expect(heal).toHaveLength(1);
  expect(heal[0]).toMatchObject({ trigger: '每次命中', basis: 'ATK', ratio: 2 });
  expect(computeHeal(heal[0], { 1: 1500, 23: 1000 })).toBe(33);
  const text = parseSkill({ id: 'test', title: '测试', kind: '星鸣技' }, '治疗自身50%攻击力，并造成200%攻击力的火属性伤害。', 1);
  expect(text.heal.map(h => h.ratio)).toEqual([50]);
});

it('米砂治疗逐级关联客户端原始行，星决五窗与离场四窗独立，拾取不预付', () => {
  for (let level = 1; level <= 12; level++) {
    const [ult] = heals('10700213', level), [carry] = heals('10700222', level);
    expect(ult).toMatchObject({ ticks: 5, maximum: true, evidence: { formula: 104, elementId: 107002022, rows: [8388 + level] } });
    expect(carry).toMatchObject({ ticks: 4, maximum: false, evidence: { formula: 104, elementId: 107002240, rows: [8472 + level] } });
    expect(ult.evidence).not.toHaveProperty('frames');
    expect(computeHeal(ult, { 5: 10000 })).toBe(600 + (level - 1) * 60);
  }
  expect(heals('10700201')[0]).toMatchObject({ trigger: '每次拾取', ticks: 1 });
});

it('周期治疗保留完整跳数，2053 只解析来源语义，不混用星鸣和星携等级', () => {
  expect(heals('11200213')[0]).toMatchObject({ ticks: 10, interval: 2 });
  expect(heals('10800222')[0]).toMatchObject({ ticks: 6, interval: 2, ratio: 3 });
  for(let level=1;level<=12;level++) expect(heals('10800222',level)[0].evidence).toMatchObject({formula:2053,elementId:108002071,rows:[7548+level]});
  const ref = { skillId: '48006601', level: 12, elementId: 108002071 };
  expect(resolveHeroFormula(bundle.formulas!, ref, 0)).toMatchObject({ kind: 'heal', owner: 'source', statIndex: 4, ratio: 3, flat: 0 });
  expect(resolveHeroFormula(bundle.formulas!, { ...ref, skillId: '10800222' }, 0)).toBeNull();
});
