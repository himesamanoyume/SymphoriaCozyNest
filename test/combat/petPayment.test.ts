import { expect, it } from 'vitest';
import { petPayment } from '../../src/combat/rules/petPayment';
import { preparationNotes } from '../../src/combat/rules/preparation';
import { teamReplay } from '../../src/combat/replayTeam';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { planSupports, solveTeam } from '../../src/logic/teamSolve';
import { data, entries, heroes, read } from './fixtures/data';
import { corrected } from './fixtures/symphoria';

const pets = read('pet-skills'), builds = read('pet-builds');
const hero = data.heroes.find(h => h.id === '107001')!;
const row = entries(corrected)[2];
const member = (heroId: string, pet: string | null) => ({ heroId, pet, grade: 0, level: 100, equipment: [] });
const input = { data, hero, heroSkills: heroes, mainIndex: 0, petMap: pets, petBuildData: builds,
  battle: {}, targetFor: () => DEFAULT_TARGET, axis: [row] };
const replay = teamReplay(input);

it('仅有主控时也交接奇波实际到账的种类，热火朝天在24秒到期',()=>{
  const soulData=read('soulessence');
  const main={...member(hero.id,'500140'),soul:{id:'10196',level:100,star:5}};
  for(const mode of ['page','reference'] as const)for(const team of [[main],[main,member('',null),member('',null)]]){
    const r=teamReplay({...input,soulData,axis:[0,23999,1].map(delayMs=>({...row,delayMs,produce:{},consume:{}}))},mode)(team);
    expect(r.resources.gained).toEqual({火:1});
    expect(r.resources.imbalance).toEqual([]);
    expect(r.axisResult.rows.map(t=>t.snapshot?.bonuses.filter(b=>b.sourceId==='1900790').map(b=>b.attributes[1001])))
      .toEqual([[640],[640],[]]);
    expect(r.axisResult.rows[0].damage).toBeGreaterThan(r.axisResult.rows[2].damage);
  }
});

it('冲撞实付风印记仅回奇波自身能量，保留和缺印均不回能',()=>{
  const team=[member(hero.id,'500120'),member('102001','500185')];
  const run=(spendMarks:boolean)=>teamReplay({...input,preparation:{petFacts:{500120:{spendMarks}}}});
  const paid=run(true)(team),free=run(false)(team),missing=run(true)(team.slice(0,1));
  expect(paid.petReports[0]?.resource.energy).toBe(0.3);
  expect(free.petReports[0]?.resource.energy).toBe(0);
  expect(missing.petReports[0]?.resource.energy).toBe(0);
  expect(paid.energy.knownRecovery).toBe(free.energy.knownRecovery);
});

it('队友奇波付款仅增益后手，水暗共鸣交接到主控后在十五秒失效',()=>{
  for(const [give,spend,el] of [['500097','500067','水'],['500179','500815','暗']] as const){
    const team=[member(hero.id,'500304'),member('102001',give),member('111001',spend)];
    const run=teamReplay({...input,targetFor:()=>({...DEFAULT_TARGET,defense:1500}),axis:[{...row,delayMs:0},{...row,delayMs:15000}],
      preparation:{petFacts:{[spend]:{spendMarks:true}}}});
    const paid=run(team),free=run([team[0],team[2],team[1]]);
    expect(paid.petReports[2]?.payment?.element).toBe(el);
    expect(paid.technique.total).toBeGreaterThan(free.technique.total);
    const reduction=paid.axisResult.rows.map(r=>el==='水'?r.snapshot?.mods.defenseReduction:r.snapshot?.mods.resistanceReduction?.无);
    expect(reduction).toEqual([el==='水'?0.5:0.4,undefined]);
  }
});

it('显式控制支出只使用先手库存，纯控制不产生超限；换位后不向后手借印记', () => {
  const team = [member(hero.id, '500149'), member('102001', '500209'), member('111001', '500148')];
  const manual = teamReplay({ ...input, preparation: { petFacts: { '500149': { spendMarks: true }, '500148': { spendMarks: true } } } });
  const a = manual(team), b = manual([team[0], team[2], team[1]]);
  expect(a.petReports[2]?.control?.applied).toBe(true);
  expect(a.petReports[0]?.control?.applied).toBe(false);
  expect(a.opening.木 ?? 0).toBe(0);
  expect(b.petReports[0]?.control?.applied).toBe(true);
  expect(b.petReports[1]?.control?.applied).toBe(false);
  expect(b.technique.total).toBe(replay(team).technique.total);
  expect(b.technique.parts.some(part => part.component.type === 'overload')).toBe(false);
  expect(preparationNotes(b.ctx.support!).join('')).toContain('触发束缚');
  expect(preparationNotes(b.ctx.support!).join('')).toContain('未触发可选效果');
  expect(replay(team).opening.木).toBe(1);
});

it('按指定特技付款影响主控库存，获得事件不因后续支出丢失，不修改默认推荐策略', () => {
  const team = [member(hero.id, '500304'), member('102001', '500140'), member('111001', '500039')];
  const manual = teamReplay({ ...input, preparation: { petFacts: { '500039': { spendMarks: true } } } })(team);
  const auto = replay(team);
  expect(manual.opening.火 ?? 0).toBe(0);
  expect(auto.opening.火).toBe(1);
  expect(manual.petReports[0]?.resource.energy).toEqual(auto.petReports[0]?.resource.energy);
  expect(manual.petReports[2]?.payment?.element).toBe('火');
  expect(manual.technique.total).toBe(auto.technique.total);
  expect(manual.stats.preparedGear?.gained).toContain('火');
  const copy = planSupports([], 0, heroes, pets, builds, {}, { petFacts: { '500039': { spendMarks: true } } })([
    member(hero.id, null), member('199001', '500140'), member('111001', '500039'),
  ]);
  expect(copy[0].steps?.[0].before.火 ?? 0).toBe(0);
  expect(copy[0].steps?.[0].gained.火).toBe(1);
  const shock = teamReplay({ ...input, preparation: { petFacts: { '500174': { spendMarks: true } } } })([member(hero.id, '500174'), member('102001', '500070')]);
  expect(shock.petReports[0]?.control).toMatchObject({ name: '麻痹', seconds: 9.5, interval: 3, applied: true });
  expect(shock.ctx.support?.petPaid?.control).toBe('shock');
});

it('主控奇波支付只用轴首伙伴的到账，不可借未来队友星鸣；主控印记满足率优先', () => {
  const team = [member('107001', '500120'), member('111001', null)];
  expect(planSupports([row], 0, heroes, pets, builds)(team).some(p => p.petPaid)).toBe(false);
  const supply = [member('107001', '500120'), member('108005', '500065')];
  const best = replay(supply);
  expect(best.ctx.support!.petPaid).toMatchObject({ element: '风', count: 1 });
  expect(best.opening['风']).toBe(0);
  expect(preparationNotes(best.ctx.support!).join('')).toContain('主控奇波消耗1枚风印记');
  const reserved = teamReplay({ ...input, axis: [{ ...row, consume: { 风: 1 } }] })(supply);
  expect(reserved.ctx.support!.petPaid).toBeUndefined();
  expect(reserved.coverage).toBe(1);
  expect(reserved.technique.total).toBeLessThan(best.technique.total);
  expect(teamReplay({ ...input, preparation: { petSpend: false } })(supply).technique.total).toBe(reserved.technique.total);
});

it('火超限附完整六跳、光超限附一次真伤；种子先消费再加暴伤，控制特技不花印记', () => {
  for (const [id, other, type, ratio, hits] of [['500039', '500140', 'overload', 10, 6], ['500118', '500206', 'true', 30, 1]] as const) {
    const result = replay([member('107001', id), member('108005', other)]);
    const paid = result.technique.parts.filter(p => p.component.secondary);
    expect(paid.map(p => [p.component.type, p.component.ratio, p.component.hits])).toEqual([['overload', 40, 1], [type, ratio, hits]]);
    expect(result.ctx.support!.petPaid?.element).toBe(id === '500039' ? '火' : '光');
    expect(result.ctx.support!.payments).toEqual([{ member: 1, skill: '10800512', element: '地', count: 1 }]);
  }
  const seed = [member('107001', '500518'), member('108005', '500209')];
  const plain = teamReplay({ ...input, preparation: { petSpend: false } })(seed);
  const enhanced = replay(seed);
  expect(enhanced.technique.parts[0].outcomes[0].result.critMultiplier - plain.technique.parts[0].outcomes[0].result.critMultiplier).toBeCloseTo(0.09);
  expect(enhanced.technique.parts.some(p => p.component.type === 'overload')).toBe(false);
  expect(petPayment(pets['500149'].skills.find(s => s.category === '特技'), builds.pets['500149'], { 木: 5 })).toBeUndefined();
});

it('先行奇波的目标减益影响首击，同组刷新只取一次；队友角色之后的减防易伤不能倒灌', () => {
  const pet = (heroId: string, id: string, shiny = false) => ({ ...member(heroId, id), petBuild: {
    level: 100, potentials: {}, innate: null, learned: [], shiny, shinyFactor: shiny ? '533817' : null,
  } });
  const head = pet('107001', '500209', true);
  const ally = pet('107003', '500260', true);
  const alone = replay([head, member('107003', null), member('107002', null)]);
  expect(alone.ctx.mods.defenseReduction).toBe(21);
  const baseline=alone.technique.parts[0].outcomes[0].result.breakdown.element;
  expect(alone.technique.parts[1].outcomes[0].result.breakdown.element-baseline).toBeCloseTo(0.15);
  const both = replay([head, ally, pet('107002', '500260', true)]);
  for(const part of both.technique.parts) expect(part.outcomes[0].result.breakdown.element-baseline).toBeCloseTo(0.15);
  expect(both.technique.parts[0].outcomes[0].result.breakdown.defense).toBe(alone.technique.parts[0].outcomes[0].result.breakdown.defense);
  expect(both.technique.parts[0].outcomes[0].labels.join('')).toContain('灵巧聪慧');
  const star = replay([head, ally, pet('107002', '500753')]);
  expect(star.technique.parts[0].outcomes[0].result.breakdown.defense).toBeGreaterThan(both.technique.parts[0].outcomes[0].result.breakdown.defense);
  expect(star.ctx.mods.defenseReduction).toBe(21);
});

it('猎手嗅觉要求目标标签，雾气中毒不满足，裂伤和实付麻痹满足', () => {
  const generic = (ally: string | null) => replay([member('107001', '500001'), member('108005', ally)]).technique.parts[0].outcomes[0].result.breakdown.generic;
  expect(generic('500131')).toBe(generic(null));
  expect(generic('500602')).toBe(generic(null));
  expect(generic('500601')-generic(null)).toBeCloseTo(0.14);
  const team=[member(hero.id,'500001'),member('102001','500070'),member('108002','500174')];
  const paid=teamReplay({...input,preparation:{petFacts:{500174:{spendMarks:true}}}})(team);
  expect(paid.technique.parts[0].outcomes[0].result.breakdown.generic-replay(team).technique.parts[0].outcomes[0].result.breakdown.generic).toBeCloseTo(0.14);
});

it('队友先手概率按逐击暴击和四选一互斥交接，目标已有裂伤时不叠两次',()=>{
  const head={...member(hero.id,'500360'),petBuild:{level:100,potentials:{},innate:'536019',shiny:false,shinyFactor:null,learned:[]}};
  const team=[head,member('107003','500220'),member('108002','500095')];
  const p=1999/40000,none=(1-3*p)*(1-2999/10000)**4;
  for(const mode of ['page','reference'] as const){
    const r=teamReplay(input,mode)(team).technique;
    const first=r.parts[0],last=r.parts.filter(x=>!x.component.secondary).at(-1)!;
    expect(first.outcomes.map(o=>o.probability)).toEqual([expect.closeTo(none,10),expect.closeTo(1-p-none,10),expect.closeTo(p,10)]);
    const base=first.outcomes[0].result.critMultiplier;
    for(const [i,o] of first.outcomes.entries()){
      expect(o.result.critMultiplier-base).toBeCloseTo(i===2?0.22:0);
      expect(o.result.breakdown.generic).toBeCloseTo(i?1.2:1);
    }
    for(const o of last.outcomes){expect(o.result.critMultiplier-base).toBeCloseTo(0.22);expect(o.result.breakdown.generic).toBeCloseTo(1.2);}
    expect(first.damage).toBe(first.component.hits*Math.round(first.outcomes.reduce((s,o,i)=>s+o.result.expected*[none,1-p-none,p][i],0)/first.component.hits));
  }
  for(const innate of [null,'532040']){
    const ally={...member('107003','500129'),petBuild:{...head.petBuild,innate}};
    const chance=replay([member(hero.id,'500129'),member('107003',null)]).technique.parts[0].outcomes[0].result.critRate+(innate?0.2:0);
    const hits=replay([head,ally]).technique.parts[0].outcomes;
    expect(hits[1].probability).toBeCloseTo(1-(1-chance)**3,10);
    expect(hits).toHaveLength(2);
  }
});

it('幽剑只读取队友奇波先产的印记，影舞不能借自身末击或队友概率裂伤', () => {
  const head = (pet: string, other: string | null, last: string | null = null) => replay([
    member('107001', pet), member('107003', other), member('108002', last),
  ]);
  const crit = (pet: string, other: string | null, last: string | null = null) => head(pet, other, last).technique.parts[0].outcomes[0].result.critMultiplier;
  expect(head('500321', null).opening['水']).toBeGreaterThan(0);
  expect(head('500321', null).ctx.support?.petPrior).toBeUndefined();
  expect(crit('500321', '500313', '500206') - crit('500321', null)).toBeCloseTo(0.066);
  expect(crit('500575', '500131')).toBe(crit('500575', null));
  expect(crit('500575', '500601') - crit('500575', null)).toBeCloseTo(0.22);
  expect(preparationNotes(head('500575', '500601').ctx.support!).join('')).toContain('先施加裂伤');
});

it('先产出的雷、水、冰分别触发快速充电、驭水天赋和狼神降临，电锯螳自己的雷独立计层', () => {
  const head = (pet: string, prior: string | null) => replay([member('107001', pet), member('108005', prior)]);
  const start = (pet: string, prior: string | null) => head(pet, prior).technique.parts[0].outcomes[0].result;
  expect(head('500070', null).ctx.support?.petPrior).toBeUndefined();
  expect(start('500070', '500168').critRate - start('500070', null).critRate).toBeCloseTo(0.024);
  for (const [pet, other] of [['500263', '500098'], ['500356', '500081']]) {
    expect(start(pet, other).breakdown.base).toBeGreaterThan(start(pet, null).breakdown.base);
    expect(start(pet, '500168').breakdown.base).toBe(start(pet, null).breakdown.base);
    expect(head(pet, other).ctx.support?.petPrior?.attributes['1001']).toBe(100);
  }
});

it('奇波付款与保留分支分别缓存，批量候选的奇波和主控贡献都能完整重放', async () => {
  const limited = { ...input, petBuildData: { ...builds, factors: [], pools: {} },
    data: { ...data, equipment: [], heroes: data.heroes.filter(h => ['107001', '108005', '111001'].includes(h.id)) },
    petMap: Object.fromEntries(['500039', '500140'].map(id => [id, pets[id]])) };
  const out = await solveTeam({ ...limited, target: DEFAULT_TARGET, component: row.component, onlyMatched: false,
    level: 100, grade: 0, passes: 1, backend: 'cpu' });
  const play = teamReplay(limited);
  for (const solution of out.solutions) {
    const actual = play(solution.team);
    expect(actual.technique.total).toBe(solution.petScore);
    expect(actual.axisResult.total).toBe(solution.heroScore);
  }
});
