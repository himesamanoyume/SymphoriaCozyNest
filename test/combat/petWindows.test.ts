import { expect, it } from 'vitest';
import { compilePetPrograms } from '../../scripts/client/pet-programs.mjs';
import { petPrograms, petProgram } from '../../src/combat/rules/petProgram';
import { petTechniques, type PetSkillsMap } from '../../src/logic/team';
import { petEffectAt } from '../../src/logic/petEffects';
import { resolvedAttributes } from '../../src/logic/effects';
import { read } from './fixtures/data';

const pets: PetSkillsMap = read('pet-skills'), builds = read('pet-builds');

it('214 个特技五档与两页一致，178 个有直接伤害，91 个有印记条款', () => {
  const tiers = Object.values(petPrograms);
  expect(read('rotation').petTechniques).toEqual(petPrograms);
  expect(tiers).toHaveLength(214);
  for (const i of [0, 1, 2, 3, 4]) {
    const rows = tiers.map(t => t[i]);
    expect(rows.filter(r => r.parts.length)).toHaveLength(178);
    expect(rows.filter(r => r.gain)).toHaveLength(68);
    expect(rows.filter(r => r.spend)).toHaveLength(23);
  }
  expect(petPrograms['50018502'][0].gain).toEqual({ 风: 1 });
  expect(petPrograms['50051801'][4].spend).toMatchObject({ kind: 'critical', element: '木', criticalBonus: 900 });
  expect(petPrograms['50005801'][4].spend).toEqual({ kind: 'overload', element: '火', count: 1 });
});

it('五档星云飞弹、碎冰兔冰矛按本技能资源取削韧，绒心小弹逐枚计算且只引爆一次巨弹',()=>{
  const {weakBreak,recovery}=read('rotation');
  expect(weakBreak[500220002]).toBe(480);
  expect(recovery[500220002]).toEqual([0,0,9999]);
  expect(weakBreak[500081036]).toBe(2310);
  for(let i=0;i<5;i++) {
    expect(petPrograms[50022001][i].parts[0]).toMatchObject({nativeElementId:500220002,hits:10,ratio:[77.3,92.7,115.9,139.1,154.6][i]});
    expect(petPrograms[50008102][i].parts[0]).toMatchObject({nativeElementId:500081036,hits:7});
    expect(petPrograms[50031302][i].parts.map(p=>[p.nativeElementId,p.hits,p.ratio])).toEqual([
      [500313001,25,[33.3,40,50,60,66.7][i]],[500313002,4,[50,60,75,90,100][i]],
    ]);
  }
});

it('正文次数只乘对应组，明确合计的火环不重复；低档变动不能静默套用', () => {
  for (const [id, hits] of [['50000102',[18]], ['50008503',[3,10]], ['50009203',[6]], ['50054401',[6]], ['50000702',[3]], ['50035601',[27,1,1]], ['50081901',[4]], ['50082001',[5]]] as const) {
    for (const row of petPrograms[id]) expect(row.parts.map(p => p.hits),id).toEqual(hits);
  }
  const stale = structuredClone(pets['500001']);
  stale.skills[0].descriptions[0][1] = stale.skills[0].descriptions[0][1].replace('3枚','4枚');
  expect(() => compilePetPrograms({ '500001': stale }, builds)).toThrow(/档位错位/);
});

it('星云、双属性领域、烟雾和缘聚用原始系数，正文只显示一位小数',()=>{
  const amount=(id:string,lv:number,sourceTotal:Record<string,number>,self=false)=>resolvedAttributes(petEffectAt(id,lv)!,{
    targetKind:self?'pet':'hero',targetElements:['暗','风'],isPartner:true,isSelf:self,sourceBase:{},sourceTotal,
  });
  expect(amount('50022001',1,{1:1000})[1001]).toBeCloseTo(380.8);
  expect(amount('50018502',5,{229:1499})[1229]).toBeCloseTo(2698.38);
  expect(amount('50018502',5,{229:1501})[1229]).toBe(2700);
  expect(amount('50053701',1,{5:10000})).toMatchObject({1001:321,1003:771});
  expect(amount('50089601',1,{230:100},true)[222]).toBe(1000);
  expect(amount('50089701',5,{230:100},true)[222]).toBe(1312.5);
  expect(amount('50012402',3,{229:100000})[53]).toBe(377);
  for(const trait of ['520174','520189','520190'])expect(amount(trait,1,{229:1000})[52]).toBe(210);
});

it('等级到 21 才用二档，雪绒花保留基础档，辅助缩放和暴击按档读取', () => {
  const level = (id: string, n: number) => petProgram(petTechniques(pets[id],n)[0])!;
  expect(level('500001',20).level).toBe(1);
  expect(level('500001',21).level).toBe(2);
  expect(level('500544',100).parts[0]).toMatchObject({ ratio:407.2, hits:6 });
  expect(petEffectAt('50000602',1)?.effects[0]).toMatchObject({ amount: { base:150, cap:750, scale:{gain:40} } });
  expect(petEffectAt('50000602',5)?.effects[0]).toMatchObject({ amount: { base:150, cap:1500, scale:{gain:90} } });
  expect(petEffectAt('50076601',1)?.effects[0]).toMatchObject({ amount:800 });
  expect(petEffectAt('50022001',1)?.effects[1]).toMatchObject({ amount:0.8 });
});
