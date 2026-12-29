import { expect, it } from 'vitest';
import { procDistribution, secondaryParts } from '../../src/combat/rules/petSecondary';
import { evaluatePetTechnique, petOutputPanel } from '../../src/logic/petOutput';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import type { PetBuildData } from '../../src/logic/petBuild';
import type { PetSkillsMap } from '../../src/logic/team';
import { collectTeamContext } from '../../src/logic/teamSolve';
import { data, heroes, read } from './fixtures/data';

const pets: PetSkillsMap = read('pet-skills'), builds: PetBuildData = read('pet-builds');
const run = (id: string, defense = 500) => evaluatePetTechnique(builds, id, pets[id], undefined, () => ({ ...DEFAULT_TARGET, defense }));

it('九号伤害读取普通暴击，钢尾先乘目标层数再取偶，撕裂显式零穿透',()=>{
  const hit=run('500129').parts[0];
  const direct=[{...hit,component:{...hit.component,hits:3},outcomes:[{...hit.outcomes[0],result:{...hit.outcomes[0].result,critRate:1}}]}];
  const test=(trait:string,attack:number,crit:number,defense=0)=>secondaryParts('test',[{id:trait}],direct,
    [{probability:1,panel:{1:attack,7:crit,8:20000,29:10000,231:10000}}],100,()=>({...DEFAULT_TARGET,level:100,defense,advantage:0}),{},1);
  // 125×6%=7.5，普通取偶为8，暴击15，绝不能按三次2.5分别取偶得到6。
  expect(test('5101206',125,0)[0].damage).toBe(240);
  expect(test('5101206',125,10000)[0].damage).toBe(450);
  expect(test('5101206',125,5000)[0].damage).toBe(360);
  expect(test('5101204',1000,10000,1000)[0].outcomes[0].result).toMatchObject({normal:230,critical:460,critRate:1});
  for(const trait of ['5101226','5101319','5101604'])for(const p of test(trait,1000,10000)){
    expect(p.outcomes[0].result.critRate).toBe(1);
    expect(p.outcomes[0].result.critical).toBe(p.outcomes[0].result.normal*2);
  }
});

it('每击概率按有限层数合并，和独立枚举结果一致，0次也保留概率质量', () => {
  const chances = [0.1, 0.3, 0.8, 0.2];
  const expected = [0, 0, 0];
  for (let n = 0; n < 16; n++) {
    let p = 1, hits = 0;
    chances.forEach((chance, i) => { const success = !!(n & (1 << i)); p *= success ? chance : 1 - chance; hits += Number(success); });
    expected[Math.min(hits, 2)] += p;
  }
  procDistribution(chances, 2).forEach((p, i) => expect(p).toBeCloseTo(expected[i], 12));
});

it('撕裂之爪只抽三击，特技另行赋予的裂伤完整30跳不产生新的抽取', () => {
  const claws = run('500354').parts.filter(p => p.component.name === '撕裂之爪');
  expect(claws.map(p=>p.outcomes[0].result.component.hits)).toEqual([1,1,1]);
  expect(claws.map(p=>p.outcomes[0].probability)).toEqual(Array(3).fill(1999/10000));
  const wolf = run('500600').parts.filter(p => p.component.secondary);
  expect(wolf.map(p => p.component.name)).toEqual(['裂伤', ...Array(12).fill('撕裂之爪')]);
  expect(wolf[0].component.hits).toBe(30);
  expect(wolf.slice(1).reduce((miss,p)=>miss*(1-p.outcomes[0].probability),1)).toBeCloseTo(0.8001 ** 12,10);
});

it('钢尾按特技实际暴击率取至多三层，燃烧按重复刷新估算，诅咒有完整周期及结束段', () => {
  const monkey = run('500129').parts, crit = monkey[0].outcomes[0].result.critRate;
  expect(monkey.slice(0,3).map(p=>p.component.hits)).toEqual([1,1,1]);
  expect(monkey[3].outcomes.map(o => [o.layers,o.result.component.ratio,o.result.component.hits])).toEqual([[1,2,1],[2,4,1],[3,6,1]]);
  const triple=monkey[3].outcomes[2];
  expect(triple.probability*triple.expectedTicks!).toBeCloseTo(30*crit**3,10);
  for(const [id,name,hits,ticks,miss] of [['500611','燃烧',9,16,0.9001],['500095','诅咒',4,5,0.7001],['500095','诅咒 · 结束',4,1,0.7001]] as const){
    const rows=run(id).parts.filter(p=>p.component.name===name);
    expect(rows).toHaveLength(hits);
    expect(rows.every(p=>p.component.hits===ticks)).toBe(true);
    expect(rows.flatMap(p=>p.outcomes).reduce((n,o)=>n+o.probability*o.expectedTicks!,0)).toBeCloseTo(ticks*(1-miss**hits),10);
  }
});

it('中毒按100%穿透，不当作真实伤害；先前命中叠风舞只影响后续段', () => {
  const a = run('500602', 0), b = run('500602', 9999);
  expect(a.parts[0].damage).toBeGreaterThan(b.parts[0].damage);
  expect(a.parts.at(-1)?.damage).toBe(b.parts.at(-1)?.damage);
  expect(b.parts.at(-1)?.component).toMatchObject({ type: 'normal', element: '无', hits: 30, ratio: 0.4 });
  const poison = run('500897').parts.filter(p=>p.component.name==='中毒');
  expect(poison.map(p=>p.outcomes.length)).toEqual([3,2,1]);
  const triple=poison[0].outcomes[2];
  // 第一跳仅有两次机会；三次都成功时末次续期让 31 秒仍有一跳。
  expect(triple.probability*triple.expectedTicks!).toBeCloseTo(30*0.1499**3,10);
  for(const [id,cap,hits] of [['500305',10,20],['500306',15,28]] as const) {
    const storm=run(id).parts.filter(p=>!p.component.secondary),panel=petOutputPanel(builds,id)!;
    const atk=storm.flatMap(p=>Array<number>(p.component.hits).fill(p.outcomes[0].result.breakdown.base*100/p.component.ratio));
    expect(atk).toHaveLength(hits+4);
    for(const [i,n] of atk.entries()) expect(n-atk[0]).toBeCloseTo(panel.base[1]*0.012*Math.min(i,cap));
  }
});

it('折光表皮只提供一份带光标签的强度比例，不重复叠加正文增伤', () => {
  const team = ['107001', '107002'].map(heroId => ({ heroId, grade: 0, level: 100, equipment: [], pet: '500206' }));
  const ctx = collectTeamContext(data, team, pets, heroes, 0, builds);
  expect(ctx.mods.overloadElement).toBeUndefined();
  expect(ctx.bundles.filter(b=>b.attributes['1229:38']).map(b=>b.attributes['1229:38'])).toEqual([2200]);
  expect(ctx.mods.overloadDamage).toBeUndefined();
  expect(ctx.petBuffs.flat().filter(b => b.id === '5101311')).toHaveLength(1);
});
