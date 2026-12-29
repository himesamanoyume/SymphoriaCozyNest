import { describe, expect, it } from 'vitest';
import { createRotationRunner, simulateRotation } from '../../src/rotation/engine';
import { solveRotation } from '../../src/rotation/solve';
import { triggerActions, triggerFields } from '../../src/rotation/customEffects';
import { compileAxisEffects } from '../../src/combat/rules/axisEffects';
import type { RotationActorBuild, RotationBuffSetup, RotationData, RotationSegment, RotationWave } from '../../src/rotation/types';
import type { DamageComponent } from '../../src/logic/skills';
import type { StatsResult } from '../../src/logic/stats';
import type { LoadoutData } from '../../src/logic/loadout';

const component = (key: string, ratio = 100, hits = 1, extra: Partial<DamageComponent> = {}): DamageComponent => ({
  key, name: key, label: key, basis: 'ATK', ratio, hits, element: '风', type: 'normal', category: '普攻',
  canCrit: false, sourceText: '', ...extra,
});

const data: RotationData = {
  schema: 1, source: { exportVersion: '4.1.1', sha256: 'test', timingRows: 1 },
  skills: {}, weakBreak: { 99: 5000 }, abyssBuffs: [], buffGroups: [],
  recovery: { 99: [1000000, 100000, 9999] },
  petEnergy: { petSkill: { max: 10, initial: 0, cost: 5 } },
  enemyPhases: {
    triple: {
      hpBars: [3, 3, 4],
      rageStages: [
        { id: 'bar-1', name: '狂暴 · 第 2 阶段', description: '攻击提高', trigger: 'bar', barIndex: 1, thresholdRatio: 0.7 },
        { id: 'bar-2', name: '狂暴 · 第 3 阶段', description: '攻击提高', trigger: 'bar', barIndex: 2, thresholdRatio: 0.4 },
      ],
    },
    fixed: {
      hpBars: [1],
      rageStages: [
        { id: 'start', name: '狂暴（固定特性）', description: '攻击提高', trigger: 'start' },
      ],
    },
  },
};

const actors: RotationActorBuild[] = [{
  index: 0, name: '主控', level: 100,
  panel: { '1': 1000, '7': 0, '8': 10000, '21': 0, '29': 0, '107': 0, '222': 0, '229': 0, '230': 375 },
  selfMods: {},
  energyMax: 100, energyInitial: 0,
  petEnergyMax: 10, petEnergyInitial: 0,
}];

const enemy = (id: string, hp: number, extra: Partial<RotationWave['enemies'][number]> = {}) => ({
  id, enemyId: id, name: id, category: '普通', elements: ['无'], level: 60, hp, maxHp: hp, defense: 0,
  elementResistance: 0, resistance: 0, toughness: 0, toughnessMax: 0, canBreak: false, broken: false,
  brokenUntil: 0, enraged: false, ...extra,
});

const segment = (id: string, overrides: Partial<RotationSegment> = {}): RotationSegment => ({
  id, actor: 0, componentKey: id, component: component(id), skillTitle: '测试', panel: actors[0].panel,
  heroLevel: 100, consume: {}, produce: {}, delayMs: 0, targets: 1, durationMs: 1000,
  cooldownMs: 0, skillId: 'test', source: 'hero', ...overrides,
});

const statsOf = (panel: Record<string, number>): StatsResult => ({
  raw: { ...panel }, bundles: [], totals: { ...panel }, whiteTotals: { ...panel }, effects: [], equipment: [],
  sets: [], affixLevels: {}, selfMods: {}, axisSources: [], axisActor: { heroId: 'test', grade: 0 },
});

const buffSetup = (panel: Record<string, number>, overrides: Partial<RotationBuffSetup> = {}): RotationBuffSetup => ({
  stats: statsOf(panel), static: [], triggers: [], ...overrides,
});

describe('排轴模拟', () => {
  describe('自定义事件',()=>{
    const base={id:'custom',name:'试验',kind:'damage' as const,scope:'team' as const,value:10,stacks:3,durationMs:0};
    const target=enemy('a',1e7,{toughness:100,toughnessMax:100,breakDurationMs:1500});
    const input={actors,data,waves:[{id:'w',name:'一',gapMs:0,enemies:[target,target]}],segments:[]};
    const hit=segment('hit');
    it('普通命中与暴击均按实际受击实例独立冷却，保留旧版共享选项和分叉',()=>{
      const crit={...hit,panel:{1:1000,7:10000,8:10000},component:component('c',100,1,{canCrit:true})};
      const both={...crit,targets:2};
      for(const event of ['hit','critical'] as const)for(const cooldownPerEnemy of [false,true]) {
        const effects=[{...base,scope:'target' as const,trigger:{event,cooldownMs:2000,cooldownPerEnemy}}];
        const runner=createRotationRunner({...input,effects});
        runner.step(crit);
        const fork=runner.clone();
        runner.step(both);
        expect(runner.effectBoundaries().sort()).toEqual(cooldownPerEnemy?[3000,4000]:[3000]);
        runner.step(both);runner.step(both);
        const result=runner.finish();
        expect(result.rows.map(r=>r.calculations!.map(c=>c.actual))).toEqual([[1000],[1100,1000],[1100,cooldownPerEnemy?1100:1000],[1200,1100]]);
        fork.step({...both,delayMs:1000});fork.step(both);
        expect(fork.finish().rows.at(-1)?.damage).toBe(2300);
        expect(simulateRotation({...input,effects,segments:[crit,both,both,both],collectRows:false}).totalDamage).toBe(result.totalDamage);
      }
    });
    it('独立冷却跨波重置，共享冷却不因换波消失；获印按原目标授予',()=>{
      const waves=[{...input.waves[0],enemies:[enemy('同名',1)]},{...input.waves[0],id:'next'}];
      for(const cooldownPerEnemy of [true,false]) {
        const effects=[{...base,scope:'target' as const,trigger:{event:'hit' as const,cooldownMs:5000,cooldownPerEnemy}}];
        const result=simulateRotation({...input,waves,effects,segments:[hit,hit,hit]});
        expect(result.rows.map(r=>r.damage)).toEqual([1,1000,cooldownPerEnemy?1100:1000]);
      }
      const effects=[{...base,scope:'target' as const,trigger:{event:'gain' as const,action:'奇波特技',perMark:true}}];
      const result=simulateRotation({...input,effects,segments:[{...hit,kind:'特技',source:'pet',produce:{风:2}},{...hit,targets:2}]});
      expect(result.rows[1].calculations?.map(c=>c.actual)).toEqual([1200,1000]);
    });
    it('最后一击只触发一次，召唤与附加伤害不顶替本体，触发筛选与事件匹配',()=>{
      const main={...hit,component:component('body',100,2)};
      const summons={...hit,component:component('随从',100,1,{summon:true})};
      const extra={...hit,component:component('附加',100,1,{secondary:true})};
      const effects=[{...base,trigger:{event:'lastHit' as const}}];
      const r=simulateRotation({...input,effects,segments:[{...main,parts:[main,summons,extra]},hit]});
      expect(r.rows.map(t=>t.damage)).toEqual([1000,1000,1100,1100,1100]);
      expect(triggerFields('heavyContact')).toMatchObject({summon:false,pet:false});
      expect(triggerFields('soulShadow').main).toBe(false);
      expect(triggerActions({event:'finishHit'})).toContain('强化普攻');
      expect(triggerActions({event:'cast',source:'pet'})).toEqual(['奇波特技']);
      expect(triggerActions({event:'hit',source:'summon'})).toContain('召唤物');
      expect(triggerActions({event:'lastHit'})).not.toContain('印记');
    });
    it('九次相隔一秒的独立暴击产生512条历史，压缩后各层概率仍符合二项分布',()=>{
      const crit={...hit,panel:{1:1000,7:5000,8:10000},component:component('c',100,1,{canCrit:true})};
      const effects=[{...base,durationMs:15000,stacks:10,trigger:{event:'critical' as const,independent:true}}];
      const args={...input,effects,segments:[...Array(9).fill(crit),hit]};
      const r=simulateRotation(args);
      expect(r.criticalApproximations).toBe(1);
      const last=r.rows.at(-1)!;
      expect(last.damage).toBe(1450);
      expect(last.buffs[0].stacks).toBeCloseTo(4.5,10);
      const probabilities=last.calculations![0].outcomes!.sort((a,b)=>a.result.expected-b.result.expected).map(t=>t.probability*512);
      [1,9,36,84,126,126,84,36,9,1].forEach((n,i)=>expect(probabilities[i]).toBeCloseTo(n,8));
      expect(simulateRotation({...args,collectRows:false}).totalDamage).toBe(r.totalDamage);
      expect(simulateRotation({...args,segments:Array(8).fill(crit)}).criticalApproximations).toBeUndefined();
    });
    it('暴击负面状态和冷却按分支向求解器提供等待时点，目标用自己的到期时间',()=>{
      const crit={...hit,panel:{1:1000,7:5000,8:10000},component:component('c',100,1,{canCrit:true})};
      const effects=[{...base,value:-10,durationMs:2600,scope:'target' as const,trigger:{event:'critical' as const,cooldownMs:2100,cooldownPerEnemy:true}}];
      const runner=createRotationRunner({...input,effects});
      runner.step(crit);runner.step({...crit,targets:2});
      expect(runner.effectBoundaries().sort()).toEqual([3100,3600,4100,4600]);
      runner.step({...hit,targets:2,durationMs:1600});
      expect(runner.finish().rows.at(-1)?.calculations?.map(c=>c.actual)).toEqual([975,950]);
    });
    it('求解主动等待整秒、触发冷却和负面状态到期，回填仍为同一时点',async()=>{
      const quick={...hit,durationMs:600,cooldownMs:5000};
      for(const e of [{...base,trigger:{event:'second' as const},value:100,stacks:1},
        {...base,kind:'attack' as const,value:-90,stacks:1,durationMs:1000}]) {
        const args={...input,waves:[{...input.waves[0],enemies:[enemy('e',e.value<0?900:1900)]}],maxMs:2000,effects:[e]};
        const result=await solveRotation({...args,actions:[quick],auto:true});
        const best=result.solutions[0];
        expect(best).toMatchObject({killed:true,killTimeMs:1000,order:['wait:400:hit']});
        expect(simulateRotation({...args,segments:best.segments}).killTimeMs).toBe(1000);
      }
      const args={...input,waves:[{...input.waves[0],enemies:[enemy('e',4800)]}],maxMs:1650,
        effects:[{...base,trigger:{event:'cast' as const,cooldownMs:1000},value:100}]};
      const best=(await solveRotation({...args,actions:[{...quick,cooldownMs:0}],auto:true})).solutions[0];
      expect(best).toMatchObject({killed:true,killTimeMs:1600,order:['hit','wait:400:hit']});
      expect(simulateRotation({...args,segments:best.segments}).rows.map(r=>r.damage)).toEqual([2000,2800]);
    });
    it('只有一次出手机会时，按点滴积累实际层数反算起手，与逐毫秒枚举一致',async()=>{
      const program=compileAxisEffects([{id:'1901100',level:5,label:'点滴积累',text:''}]);
      const actor={...actors[0],buffs:buffSetup(actors[0].panel,{program})};
      const quick={...hit,durationMs:603,cooldownMs:15000};
      const args={...input,actors:[actor],effects:[],waves:[{...input.waves[0],enemies:[enemy('e',1150)]}],maxMs:3200};
      const best=(await solveRotation({...args,actions:[quick],auto:true})).solutions[0];
      // 五级每秒6.4%，两层1128不足，三层1192可击杀。
      const first=Array.from({length:2600},(_,ms)=>ms).find(delayMs=>1000+64*Math.floor((delayMs+603)/1000)>=1150)!;
      expect(best).toMatchObject({order:[`wait:${first}:hit`],killed:true,killTimeMs:3000});
      expect(simulateRotation({...args,segments:[{...quick,delayMs:first-1}]}).totalDamage).toBe(1128);
      expect(simulateRotation({...args,segments:best.segments}).killTimeMs).toBe(3000);
    });
    it('整秒触发考虑多轮叠层、每次授予量与冷却，手填等待是最短等待',async()=>{
      const quick={...hit,delayMs:150,durationMs:600,cooldownMs:12000};
      const args={...input,waves:[{...input.waves[0],enemies:[enemy('e',1490)]}],maxMs:5100,
        effects:[{...base,stacks:5,trigger:{event:'second' as const,cooldownMs:1500,perEvent:2}}]};
      expect(createRotationRunner(args).effectBoundaries()).toEqual([1000,3000,5000]);
      const best=(await solveRotation({...args,auto:true,actions:[quick]})).solutions[0];
      expect(best).toMatchObject({order:['wait:4400:hit'],killTimeMs:5000,killed:true});
      expect(simulateRotation({...args,segments:best.segments}).rows[0].calculations![0].expected).toBe(1500);
    });
    it('独立计时的负面层数逐批过期，预览与克隆不改变原时钟',()=>{
      const effects=[{...base,value:-20,durationMs:3500,trigger:{event:'hit' as const,independent:true}}];
      const runner=createRotationRunner({...input,effects});
      runner.step(hit);runner.step(hit);runner.step(hit);
      expect(runner.effectBoundaries()).toEqual([4500,5500,6500]);
      const branch=runner.clone();branch.step({...hit,durationMs:2500});
      expect(branch.effectBoundaries()).toEqual([6500,9000]);
      expect(runner.effectBoundaries(5500)).toEqual([4500,5500]);
    });
    it('入场星携只触发一次，当前主控与固定位置分开，目标标记不转移到下一波',()=>{
      const carry={...hit,actor:1,kind:'星携技',skillId:'carry',cooldownMs:24000,component:component('carry',100,1,{category:'星携技'})};
      const ally={...actors[0],index:1,carries:[{phase:'enter' as const,segment:carry}]};
      const effects=[{...base,scope:'leader' as const,trigger:{event:'cast' as const,phase:'enter' as const,action:'星携技',source:'leader' as const}},
        {...base,id:'点名',kind:'vulnerability' as const,scope:'target' as const,trigger:{event:'hit' as const,source:1}}];
      const next={...hit,actor:1};
      const result=simulateRotation({...input,actors:[...actors,ally],effects,segments:[next,hit,next],
        waves:[{...input.waves[0],enemies:[enemy('重复',2000)]},{...input.waves[0],id:'b',enemies:[enemy('重复',1e7)]}]});
      expect(result.rows.map(r=>r.damage)).toEqual([1100,900,1100,1100]);
      expect(result.rows[1].calculations![0].expected).toBe(1210);
      expect(result.rows[2].buffs.map(b=>b.id)).toEqual(['custom']);
    });
    it('暴击共用一次抽样，装备与自定义增益同支，影响后续暴击率并可传给队友和奇波',()=>{
      const panel={1:1000,7:5000,8:20000};
      const stats={...statsOf(panel),axisSources:[{id:'1901050',level:5,label:'暴击增伤',text:''}]};
      const trigger={event:'critical' as const,source:'leader' as const,element:'风'};
      const effects=[{...base,stacks:1,trigger,value:100},{...base,id:'暴击',kind:'criticalRate' as const,trigger,stacks:1,value:50}];
      const crit={...hit,panel,targets:2,component:component('crit',100,1,{canCrit:true})};
      const args={...input,effects,actors:[{...actors[0],panel,buffs:{stats}},{...actors[0],index:1}],segments:[crit,crit,{...hit,actor:1},{...hit,source:'pet' as const,actor:1}]};
      const r=simulateRotation(args);
      // 第二击每目标 (1500 + 4200)/2；两击后一击都没暴击的概率 1/4。
      expect(r.rows.map(row=>row.damage)).toEqual([3000,5700,1750,1750]);
      expect(r.rows[1].calculations?.[0].outcomes?.map(o=>o.probability)).toEqual([.5,.5]);
      expect(r.rows[1].buffs[0]).toMatchObject({expectedStacks:true,stacks:.5});
      expect(simulateRotation({...args,collectRows:false}).totalDamage).toBe(12200);
    });
    it('暴击独立到期与触发冷却按毫秒计算，分叉等待不改原历史',()=>{
      const crit={...hit,panel:{1:1000,7:10000,8:10000},component:component('c',100,1,{canCrit:true})};
      const effects=[{...base,durationMs:3000,trigger:{event:'critical' as const,cooldownMs:2000,independent:true}}];
      const runner=createRotationRunner({...input,effects});
      runner.step(crit);
      const fork=runner.clone();
      fork.step({...crit,delayMs:2000});
      expect(fork.finish().rows.map(row=>row.damage)).toEqual([1000,1000]);
      runner.step(crit);runner.step(crit);runner.step({...crit,durationMs:500});runner.step({...crit,durationMs:500});
      expect(runner.finish().rows.map(row=>row.damage)).toEqual([1000,1100,1100,1200,1100]);
    });
    it('最早到期、整组刷新、满层替换和冷却等号分别计时，分叉不串层',()=>{
      for(const independent of [true,false]) {
        const effects=[{...base,stacks:2,trigger:{event:'hit' as const,cooldownMs:1100,independent},durationMs:2400}];
        const runner=createRotationRunner({...input,effects});
        const strike={...hit,durationMs:1100};
        runner.step(strike);
        const fork=runner.clone();
        runner.step(strike);
        runner.step(strike);
        runner.step({...hit,durationMs:1400});
        expect(runner.finish().rows.map(r=>r.damage)).toEqual([1000,1100,1200,independent?1100:1200]);
        fork.step(hit);
        fork.step(hit);
        expect(fork.finish().rows.map(r=>r.damage)).toEqual([1000,1100,1100]);
      }
    });
    it('破坏期间逐目标生效，恢复事件从实际到期时刻起算，无架势目标不借用',()=>{
      const effects=[{...base,condition:'broken' as const,stacks:1},
        {...base,id:'恢复',scope:'target' as const,trigger:{event:'restored' as const},durationMs:1500,value:25}];
      const both={...hit,targets:2};
      const args={...input,effects,segments:[segment('break',{component:component('break',100,1,{nativeElementId:99})}),both,both,both]};
      const r=simulateRotation(args);
      expect(r.rows.map(row=>row.calculations?.map(c=>c.actual))).toEqual([[1000],[1100,1000],[1250,1000],[1000,1000]]);
      expect(r.rows[1].buffs[0].remainingMs).toBe(500);
      expect(r.rows[2].buffs[0].remainingMs).toBe(1000);
      expect(simulateRotation({...args,collectRows:false}).totalDamage).toBe(7350);
    });
    it('获印按实收枚数，满库存和旁元素不触发；每次施放只算一次',()=>{
      const gain={...hit,produce:{风:3,火:1}};
      const effects=[{...base,stacks:10,trigger:{event:'gain' as const,element:'风',perMark:true}}];
      const r=simulateRotation({...input,effects,segments:[gain,gain,gain,hit]});
      expect(r.rows.map(row=>row.damage)).toEqual([1000,1300,1500,1500]);
      const casts=simulateRotation({...input,effects:[{...base,trigger:{event:'cast',source:'leader',action:'星携技'}}],
        segments:[hit,{...hit,kind:'星携技',component:component('c',100,2)},hit]});
      expect(casts.rows.map(r=>r.damage)).toEqual([1000,1100,1100,1100]);
    });
    it('特技给全队加攻击，命中只标记实际目标；切换主控后只给在场角色加元素伤害',()=>{
      const r=simulateRotation({...input,actors:[...actors,{...actors[0],index:1}],effects:[
        {...base,kind:'attack',trigger:{event:'petCast'}},
        {...base,id:'点名',kind:'vulnerability',scope:'target',trigger:{event:'hit',source:'pet'}},
        {...base,id:'主控',kind:'elementDamage',scope:'leader',element:'风',stacks:1}],
        segments:[{...hit,source:'pet'}, {...hit,actor:1,targets:2}]});
      expect(r.rows.map(row=>row.calculations?.map(c=>c.actual))).toEqual([[1100],[1331,1210]]);
    });
    it('每秒在空闲期间继续触发，行前事件叠层不乘队员人数，时限不含终点',()=>{
      const r=simulateRotation({...input,actors:[...actors,{...actors[0],index:1}],effects:[
        {...base,trigger:{event:'second'},durationMs:1000},
        {...base,id:'闪避',trigger:{event:'dodge'},durationMs:2000}],segments:[{...hit,source:'idle',delayMs:6000,beforeAction:{dodge:true}},hit,hit]});
      expect(r.rows.map(row=>row.damage)).toEqual([0,1200,1100]);
    });
  });
  it('自定义减防与常驻来源分类型择强，强项过期后弱项接替，逐击说明只归因实际生效值',()=>{
    const actor={...actors[0],selfMods:{defenseReduction:8,flatDefenseReduction:60},buffs:buffSetup(actors[0].panel,{
      static:[{id:'pet',owner:0,name:'奇波减防',scope:'enemy',mods:{defenseReduction:12,flatDefenseReduction:80},durationMs:4000}],
    })};
    const effect=(name:string,kind:'defenseReduction'|'flatDefenseReduction'|'vulnerability',value:number,stacks:number,durationMs:number)=>
      ({id:name,name,scope:'enemy' as const,kind,value,stacks,durationMs});
    const effects=[effect('低档','defenseReduction',15,1,3000),effect('多层','defenseReduction',10,2,2000),
      effect('固定一','flatDefenseReduction',100,1,2000),effect('固定二','flatDefenseReduction',90,1,3000),
      effect('易伤一','vulnerability',3,2,0),effect('易伤二','vulnerability',4,1,0)];
    const play=(list:typeof effects)=>simulateRotation({actors:[actor],segments:Array(4).fill(segment('strike')),effects:list,data,attributes:[],
      waves:[{id:'w',name:'目标',gapMs:0,enemies:[enemy('e',1e7,{level:100,defense:1000})]}]});
    const result=play(effects);
    expect(result.totalDamage).toBe(play([...effects].reverse()).totalDamage);
    for (const [i,[pct,flat]] of [[20,100],[15,90],[12,80],[8,60]].entries()) {
      const calc=result.rows[i].calculations![0];
      expect(calc.result.breakdown.defense).toBeCloseTo(1000/(1000+(1000-flat)*(1-pct/100)),10);
      expect(calc.explanation?.defense.map(x=>[x.unit,x.value])).toEqual([['flat',flat],['pct',pct]]);
      expect(calc.explanation?.vulnerability.map(x=>x.value)).toEqual([6,4]);
    }
  });
  it('暴击后装备共用一次抽样：多目标不重复叠层，跨动作和分支独立续期',()=>{
    const panel={1:1000,7:5000,8:20000};
    const stats={...statsOf(panel),axisSources:[{id:'1901050',level:5,label:'暴击增伤',text:''}]};
    const hit=segment('crit',{panel,targets:2,component:component('crit',100,1,{canCrit:true})});
    const runner=createRotationRunner({actors:[{...actors[0],panel,buffs:{stats}}],data,effects:[],segments:[],
      waves:[{id:'w',name:'同波',gapMs:0,enemies:[enemy('a',1e7),enemy('b',1e7)]}]});
    runner.step(hit);
    const fork=runner.clone();
    runner.step(hit);
    fork.step({...hit,delayMs:14000});
    expect(runner.finish().rows.map(r=>r.damage)).toEqual([3000,3150]);
    expect(fork.finish().rows.map(r=>r.damage)).toEqual([3000,3000]);
    expect(runner.finish().rows[1].calculations?.map(c=>c.outcomes?.map(o=>o.probability))).toEqual([[0.5,0.5],[0.5,0.5]]);
  });
  it('趁胜追击按实付枚数叠加，破架势前保留，恢复时清零，其他目标不继承',()=>{
    const target=enemy('e',1e7,{toughness:100,toughnessMax:100,breakDurationMs:3000});
    const breaker=segment('break',{component:component('break',100,1,{nativeElementId:99})});
    const paid=segment('pay',{skillId:'10700313',consume:{火:4,水:3},component:component('pay',40,1,{type:'overload'})});
    const hit=segment('hit',{targets:2});
    const result=simulateRotation({actors:[{...actors[0],heroId:'107003'}],data,effects:[],waves:[{id:'w',name:'一',gapMs:0,enemies:[target,target]}],
      segments:[segment('gain',{produce:{火:4,水:3}}),paid,breaker,hit,{...hit,delayMs:1000}]});
    expect(result.rows[2].damage).toBe(1000);
    expect(result.rows[3].calculations?.map(c=>c.actual)).toEqual([1600,1000]);
    expect(result.rows[4].buffs.some(b=>b.id==='pursuit')).toBe(false);
  });
  it('璐璐卡星决费不能挪用随后降临给的冰印记',()=>{
    const mark={skillId:'10800213',options:{冰:1,水:1},choice:true,partial:false,perMark:false};
    const part=(id:string,extra:Partial<DamageComponent>)=>segment(id,{skillId:mark.skillId,component:component(id,100,1,extra)});
    const ult=segment('ult',{skillId:mark.skillId,kind:'星决技',parts:[part('body',{directCost:mark}),{...part('arrival',{summon:true}),produce:{冰:1}},
      {...part('ice',{mark,type:'overload',element:'冰'}),consume:{冰:1}}]});
    const result=simulateRotation({actors:[{...actors[0],heroId:'108002'}],data,effects:[],waves:[{id:'w',name:'一',gapMs:0,enemies:[enemy('e',1e7)]}],segments:[ult,ult]});
    expect(result.rows.filter(r=>r.skipped)).toHaveLength(1);
    expect(result.rows.filter(r=>r.type==='overload' && r.damage)).toHaveLength(1);
    expect(result.rows.at(-1)?.marks.冰).toBe(1);
  });
  const jointData: RotationData = {
    ...data, weakBreak: { 99: 10000, 107001148: 4166, 500001017: 1000 },
    oneBreak: [107001148, 500001017], recovery: {},
    joint: { timerMs: 10000, pets: {}, skills: {} },
    dynamicToughness:{multiplayer:[2],growthBp:Array.from({length:10},(_,i)=>(i+1)*6000)},
    enemyPhases: { boss: { hpBars: [1], rageStages: [], preBreakBp:2500,dynamicPacks:[11],joint: { points: [7000], toughnessRate: 8000 } } },
  };
  const jointActor: RotationActorBuild = { ...actors[0], skills: { starSkillId: 'star' }, jointPet: {
    percent: 4000, part: segment('pet', { skillId: '50000112', source: 'pet', panel: { '1': 200, '230': 160 },
      component: component('迅狼咬', 100, 1, { category: '星结合击', nativeElementId: 500001017 }), cooldownMs: 5000 }),
  } };
  const open = segment('star', { skillId: 'star', cooldownMs: 18000, component: component('star', 100, 1, { nativeElementId: 99 }) });
  const joint = segment('joint', { skillId: '10700126', kind: '星结合击',
    component: component('joint', 84, 1, { category: '星结合击', nativeElementId: 107001148 }) });
  const jointInput = { actors: [jointActor], effects: [], data: jointData,
    waves: [{ id: 'w', name: '首领', gapMs: 0, enemies: [enemy('boss', 100000, { toughnessMax: 2750, toughness: 2300, canBreak: true })] }] };

  it('合击节点只开放一次，双方按各自面板扣减，星鸣冷却独立', () => {
    const result = simulateRotation({ ...jointInput, segments: [joint, open, joint, joint] });
    expect(result.rows.map(r => r.damage)).toEqual([0, 1000, 840, 200, 0]);
    expect(result.rows[0].skipped).toContain('没有星结合击机会');
    expect(result.rows[1].enemies[0].jointRemainingMs).toBe(10000);
    expect(result.rows[2].enemies[0]).toMatchObject({broken:false,toughness:1769});
    expect(result.rows[2].calculations?.[0].jointBreak).toBe(156);
    expect(result.rows[3].enemies[0]).toMatchObject({broken:false,toughness:1753});
    expect(result.rows[3].calculations?.[0].jointBreak).toBe(16);
    expect(result.rows[3].skillStates?.[0].starRemainingMs).toBe(16000);
    expect(result.rows[3].energy[0].pet).toBe(0);
    expect(result.rows[4].skipped).toContain('没有星结合击机会');
    expect(result.killTimeMs).toBe(2000);
  });

  it('动态架势与强制击破相互独立，锁定普通削韧不改变已受损架势', () => {
    const dynamic = [{ ...jointInput.waves[0], enemies: [{ ...jointInput.waves[0].enemies[0], dynamicToughnessEnabled: true }] }];
    const result = simulateRotation({ ...jointInput, waves: dynamic, segments: [open, joint] });
    expect(result.rows[1].enemies[0]).toMatchObject({ broken: false, toughness: 1925 - 156 });
    expect(result.rows[1].calculations?.[0].jointBreak).toBe(156);
    expect(result.rows[2].enemies[0]).toMatchObject({ broken: false, toughness: 1753 });
    expect(result.rows[2].calculations?.[0].jointBreak).toBe(16);
    const locked = [{ ...jointInput.waves[0], enemies: [{ ...jointInput.waves[0].enemies[0], lockBreakWeakPoint: true }] }];
    const lockedResult = simulateRotation({ ...jointInput, waves: locked, segments: [open] });
    expect(lockedResult.rows[0].enemies[0]).toMatchObject({ broken: false, toughness: 2300 });
    expect(lockedResult.rows[0].enemies[0].jointRemainingMs).toBeUndefined();
  });

  it('强制标志与单次击破必须同时存在，受限时严格低于预破值才强设，恢复清除标志',()=>{
    const hit={...joint,kind:'普攻',skillId:'test'};
    for(const [forceBreak,breakBlocked,toughness,expected] of [
      [false,false,249,93],[true,true,250,94],[true,true,249,0],[true,false,300,0],
    ] as const){
      const target=enemy('boss',1e6,{toughness,toughnessMax:1000,canBreak:true,breakBlocked,forceBreak,breakDurationMs:900});
      const r=simulateRotation({...jointInput,waves:[{...jointInput.waves[0],enemies:[target]}],segments:[hit,hit]});
      expect(r.rows[0].enemies[0].toughness).toBe(expected);
      if(!expected) {
        expect(r.rows[0].calculations![0].forcedBreak).toBe(true);
        expect(r.rows[1].enemies[0].toughness).toBe(844);
      }
    }
  });

  it('逐目标按多人场景和敌人包选择动态曲线，十次封顶，复原按新上限',()=>{
    const variants=[{sceneModeId:2,enemyPackId:11},{sceneModeId:1,enemyPackId:11},{sceneModeId:2,enemyPackId:12},{sceneModeId:2},{}];
    const enemies=variants.map((v,i)=>enemy('boss',1e6,{...v,id:String(i),toughness:100,toughnessMax:100,canBreak:true,breakDurationMs:900}));
    const smash={...open,cooldownMs:0,targets:5,panel:{...open.panel,'230':1000}};
    const r=simulateRotation({...jointInput,waves:[{...jointInput.waves[0],enemies}],segments:[...Array(11).fill(smash),segment('after',{targets:5})]});
    expect(r.rows.map(row=>row.enemies[0].toughnessMax)).toEqual([160,220,280,340,400,460,520,580,640,700,700,700]);
    expect(r.rows.at(-1)!.enemies.map(e=>e.toughness)).toEqual([700,100,100,100,100]);
  });

  it('预破包含等号，可替代过期的普通合击；越过两条线只保留预破，未自动获得强制击破',()=>{
    for(const [toughness,available] of [[625,true],[626,false],[780,true]] as const) {
      const waves=[{...jointInput.waves[0],enemies:[enemy('boss',1e6,{toughness,toughnessMax:1000})]}];
      const hits=toughness===780?[open,{...open,cooldownMs:0,skillId:'again',panel:{...open.panel,230:155}}]:[open];
      const result=simulateRotation({...jointInput,waves,segments:[...hits,{...joint,delayMs:10001}]});
      const before=result.rows[hits.length-1].enemies[0];
      expect(!!before.preBreak).toBe(available);
      expect(before.jointRemainingMs).toBeUndefined();
      expect(result.rows.at(-1)!.damage>0).toBe(available);
      if(available)expect(result.rows.at(-1)!.enemies[0].toughness).toBe(250-156-16);
    }
  });

  it('回填按动态新上限线性增长，结束阶段仍受增伤且不能削韧，精确到期恢复',()=>{
    const recovery={delayMs:60000,rateBp:1000,endMs:3100};
    const profile={...jointData.enemyPhases!.boss,breakDurationMs:11000,recovery};
    const waves=[{...jointInput.waves[0],enemies:[enemy('boss',1e6,{toughness:100,toughnessMax:1000,dynamicToughnessEnabled:true})]}];
    const hit=(durationMs:number)=>({...open,skillId:'test',cooldownMs:0,durationMs});
    const result=simulateRotation({...jointInput,waves,data:{...jointData,enemyPhases:{boss:profile}},segments:[100,5500,5500,3099,1,1000,1000].map(hit)});
    const states=result.rows.map(r=>r.enemies[0]);
    expect(states.map(e=>e.toughness)).toEqual([0,800,1600,1600,1225,850,475]);
    expect(states.map(e=>e.brokenRemainingMs)).toEqual([14100,8600,3100,1,0,0,0]);
    expect(states.map(e=>!!e.breakEnding)).toEqual([false,false,true,true,false,false,false]);
    expect(result.rows.map(r=>r.damage)).toEqual([1000,1500,1500,1500,1000,1000,1000]);
    expect(states.map(e=>e.jointRemainingMs??0)).toEqual([0,0,0,0,0,0,10000]);
  });

  it('自然回复延迟从实际削韧重算，按目标区分零速率；额外采样不改变积分',()=>{
    const profile=(rateBp:number)=>({...jointData.enemyPhases!.boss,recovery:{delayMs:60000,rateBp,endMs:1000}});
    const waves=[{...jointInput.waves[0],enemies:['a','b'].map(id=>enemy(id,1e6,{toughness:600,toughnessMax:1000}))}];
    const wait=(durationMs:number)=>segment('wait',{durationMs,source:'idle',delayMs:durationMs});
    const runner=createRotationRunner({...jointInput,waves,segments:[],data:{...jointData,enemyPhases:{a:profile(1000),b:profile(0)}}});
    runner.step({...open,targets:2});
    const fork=runner.clone();
    runner.step(wait(60000));runner.step(wait(250));runner.step(wait(750));fork.step(wait(61000));
    expect(runner.finish().rows.map(r=>r.enemies.map(e=>e.toughness))).toEqual([[225,225],[225,225],[250,225],[325,225]]);
    expect(fork.finish().finalEnemies.map(e=>e.toughness)).toEqual([325,225]);
  });

  it('无普通节点的被动按入场第 2 帧估算，自动合击能等待且不会覆盖手填残余值',async()=>{
    const profile={hpBars:[1],rageStages:[],preBreakBp:2500,recovery:{delayMs:60000,rateBp:0,endMs:1000}};
    const d={...jointData,skills:{40001100:{fps:60,frames:6,seconds:0.1}},enemyPhases:{400068:profile}};
    const setup=(toughness:number)=>({...jointInput,data:d,waves:[{...jointInput.waves[0],enemies:[enemy('400068',1e6,{toughness,toughnessMax:1000})]}]});
    const args=setup(1000);
    expect(simulateRotation({...args,segments:[{...joint,delayMs:32}]}).rows[0].skipped).toBeTruthy();
    const r=simulateRotation({...args,segments:[{...joint,delayMs:33}]});
    expect(r.rows[0].calculations![0]).toMatchObject({jointBreak:249,forcedBreak:true});
    expect(simulateRotation({...setup(700),segments:[{...joint,delayMs:33}]}).rows[0].skipped).toBeTruthy();
    expect((await solveRotation({...args,segments:[],auto:true,actions:[joint],maxMs:1100})).solutions[0].order).toEqual(['wait:33:joint']);
  });

  it('合击机会到期、无奇波、没有节点或已击破时不能施放；克隆独立消费', () => {
    const runner = createRotationRunner({ ...jointInput, segments: [] });
    runner.step(open);
    const fork = runner.clone();
    expect(fork.step(joint).ok).toBe(true);
    expect(runner.canJointStrike(0)).toBe(true);
    expect(runner.step({ ...joint, delayMs: 10000 }).ok).toBe(false);
    for (const input of [{ ...jointInput, actors }, { ...jointInput, data },
      { ...jointInput, data: { ...jointData, weakBreak: { 99: 100000 } } }]) {
      const result = simulateRotation({ ...input, segments: [open, joint], strict: true });
      expect(result.valid).toBe(false);
      expect(result.rows).toHaveLength(1);
    }
  });

  it('搜索在合击机会内可选用合击，候选重放不重复追加奇波段', async () => {
    const input = { ...jointInput, waves: [{ ...jointInput.waves[0], enemies: [{ ...jointInput.waves[0].enemies[0], hp: 2000, maxHp: 2000 }] }] };
    const output = await solveRotation({ ...input, auto: true, segments: [], actions: [open, joint], maxMs: 5000 });
    const best = output.solutions[0];
    expect(best.order).toEqual(['star', 'joint']);
    const replay = simulateRotation({ ...input, segments: best.segments });
    expect(replay.rows.map(row => row.skillId)).toEqual(['star', '10700126', '50000112']);
    expect(replay.killTimeMs).toBe(best.killTimeMs);
    expect(replay.totalDamage).toBe(2000);
  });

  it('合击尚未开放时也组合预破与增益等待，按双方末击反算起手',async()=>{
    const target=enemy('400068',1200,{toughnessMax:1000,toughness:1000});
    const args={...jointInput,segments:[],waves:[{...jointInput.waves[0],enemies:[target]}],maxMs:2100,
      data:{...jointData,skills:{40001100:{fps:60,frames:6,seconds:0.1}},enemyPhases:{400068:{...jointData.enemyPhases!.boss,joint:undefined}}},
      effects:[{id:'damage',name:'整秒',kind:'damage' as const,scope:'team' as const,stacks:2,value:10,durationMs:0,trigger:{event:'second' as const}}]};
    const best=(await solveRotation({...args,actions:[joint],auto:true})).solutions[0];
    expect(best).toMatchObject({order:['wait:1000:joint'],killed:true,killTimeMs:2000});
    expect(simulateRotation({...args,segments:best.segments}).rows.map(r=>r.damage)).toEqual([1008,192]);
  });

  it('同键不同面板和时长保留不同排列；三个动作与独立枚举的六种顺序一致',async()=>{
    const segments=[segment('same'),segment('same',{id:'b',durationMs:200}),segment('same',{id:'c',panel:{...actors[0].panel,1:2000}})];
    const input={actors,data,segments,effects:[],waves:[{id:'w',name:'一',gapMs:0,enemies:[enemy('e',1800)]}]};
    const result=await solveRotation(input);
    expect(result.solutions.map(s=>s.order.join('/')+':'+s.killTimeMs).sort()).toEqual([
      'b/c/same:1200','b/same/c:1200','c/b/same:1000','c/same/b:1000','same/b/c:1200','same/c/b:2000']);
  });

  it('同一施放的同类段各自取面板与个人增幅，精简、详细和分叉顺序无关',()=>{
    const base=segment('base'),strong=segment('strong',{panel:{...actors[0].panel,1:2000}});
    const bonus=segment('bonus',{selfMods:{damage:30}});
    for(const parts of [[base,strong,bonus],[bonus,strong,base]])for(const collectRows of [true,false]){
      const cast=segment('combo',{parts});
      const input={actors,data,effects:[],waves:[{id:'w',name:'一',gapMs:0,enemies:[enemy('e',1e6)]}],segments:[cast],collectRows};
      const runner=createRotationRunner(input),fork=runner.clone();
      for(const branch of [runner,fork]){
        branch.step(cast);
        const r=branch.finish();
        expect(r.totalDamage).toBe(4300);
        if(collectRows)expect(r.rows.map(t=>t.damage)).toEqual(parts.map(p=>p===base?1000:p===strong?2000:1300));
      }
    }
  });

  it('开场延迟生效与满层奖励遵守同一窗口，重复模拟不改写来源属性',()=>{
    const attrs={21:1000};
    const actor={...actors[0],buffs:buffSetup(actors[0].panel,{static:[{id:'full',owner:0,name:'测试',scope:'self',
      attributes:attrs,fullAttributes:{21:500},maxStacks:1,beginsMs:2000,durationMs:4000}]})};
    const input={actors:[actor],data,effects:[],waves:[{id:'w',name:'一',gapMs:0,enemies:[enemy('e',1e6)]}],segments:Array(4).fill(segment('hit'))};
    for(let i=0;i<2;i++){
      expect(simulateRotation(input).rows.map(t=>t.damage)).toEqual([1000,1150,1150,1000]);
      expect(simulateRotation({...input,collectRows:false}).totalDamage).toBe(4300);
      expect(attrs).toEqual({21:1000});
    }
  });

  it('按动作时长从 t=0 连续执行到击杀，并记录逐段快照', () => {
    const result = simulateRotation({
      segments: [segment('a'), segment('a'), segment('a')], actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 2500)] }],
    });
    expect(result.killed).toBe(true);
    expect(result.killTimeMs).toBe(3000);
    expect(result.totalDamage).toBe(2500);
    expect(result.rows).toHaveLength(3);
    expect(result.rows.map(row => row.index)).toEqual([0, 1, 2]);
    expect(result.rows[2].enemies[0].hp).toBe(0);
    expect('cycles' in result).toBe(false);
  });

  it('仅施放类奇波特技只产印，不吃最低伤害，不触发命中回能', () => {
    const result = simulateRotation({ actors, effects: [], data,
      segments: [segment('heal', { source: 'pet', produce: { 水: 1 }, component: component('heal', 0, 0, { castOnly: true, nativeElementId: 99 }) })],
      waves: [{ id: 'w', name: '第一波', gapMs: 0, enemies: [enemy('e', 5000)] }] });
    expect(result.rows[0]).toMatchObject({ damage: 0, marks: { 水: 1 }, energy: { 0: { hero: 0, pet: 0 } } });
    expect(result.totalDamage).toBe(0);
  });

  it('同组增益分别计时，强项到期后弱项恢复，角色专属效果不传给奇波', () => {
    const base = { scope: 'party' as const, owner: 0, group: 'same', stackMode: 'strongest' as const };
    const weak = { ...base, id: 'weak', name: '弱', attributes: { 21: 1000 } };
    const strong = { ...base, id: 'strong', name: '强', attributes: { 21: 3000 }, durationMs: 2000 };
    const input = { actors: [{ ...actors[0], buffs: buffSetup(actors[0].panel, { static: [weak], triggers: [
      { trigger: { on: 'cast' as const, skillId: 'grant' }, buff: strong },
    ] }) }], data, waves: [{ id: 'w', name: '目标', gapMs: 0, enemies: [enemy('e', 100000)] }] };
    const rows = simulateRotation({ ...input, effects: [], segments: [segment('a', { skillId: 'grant' }), segment('b'), segment('c')] }).rows;
    expect(rows.map(row => row.damage)).toEqual([1300, 1300, 1100]);
    expect(rows.map(row => row.buffs.map(b => b.name))).toEqual([['强'], ['强'], ['弱']]);
    const pet = simulateRotation({ ...input, actors, effects: [{ id: 'personal', name: '单角色', kind: 'damage', scope: 'actor', actor: 0,
      value: 50, stacks: 1, durationMs: 0 }], segments: [segment('hero'), segment('pet', { source: 'pet' })] });
    expect(pet.rows.map(row => row.damage)).toEqual([1500, 1000]);
    expect(pet.rows[1].buffs).toHaveLength(0);
  });

  it('回能间隔在同一施放内按元素生效，后续等待会推进时钟，下一次施放独立', () => {
    const hit = segment('a', { component: component('a', 10, 2, { nativeElementId: 88, recovery: [10000, 10000, 100] }) });
    const cast = segment('cast', { parts: [hit, { ...hit, delayMs: 99 }, { ...hit, delayMs: 1 }] });
    const input = { actors, data, effects: [], segments: [cast, hit], waves: [{ id: 'w', name: '目标', gapMs: 0, enemies: [enemy('e', 100000)] }] };
    const rows = simulateRotation(input).rows;
    expect(rows.map(r => r.endMs)).toEqual([1000,1000,1099,1099,1100,1100,2100,2100]);
    expect(rows.map(r => r.energy[0].hero)).toEqual([1,1,1,1,2,2,3,3]);
    expect(simulateRotation({ ...input, maxMs: 1099 })).toMatchObject({ totalDamage: 400, completed: false, killTimeMs: 1099 });
  });

  it('提前清波不预发风印记，风息第十击产印后下一击即享受增益', () => {
    const arrow = segment('arrow', { component: component('arrow', 100, 11, { nativeElementId: 107001001 }) });
    const input = { data, actors: [{ ...actors[0], heroId: '107001', buffs: buffSetup(actors[0].panel) }],
      effects: [{ id: 'gain', name: '同调', scope: 'team' as const, kind: 'abyss' as const, presetId: '1010006', value: 0, durationMs: 0, stacks: 1 }],
      waves: [{ id: 'w', name: '目标', gapMs: 0, enemies: [enemy('e', 100000)] }] };
    const rows = simulateRotation({ ...input, segments: [arrow] }).rows;
    expect(rows.slice(9).map(r => r.damage)).toEqual([1000, 1080]);
    const next = simulateRotation({ ...input, segments: [arrow, segment('hit')], waves: [{ ...input.waves[0], enemies: [enemy('first', 1)] }, ...input.waves] });
    expect(next.rows[1]).toMatchObject({ damage: 1000, marks: {} });
  });

  it('露米响应只跟随本体一次，四定弦星决实付风后先加木再扣木', () => {
    const response = component('lumi', 10, 1, { nativeSkillId: '48005602' });
    const owner = segment('heavy', { component: component('heavy', 100, 1, { lumiResponse: response }) });
    const linked = segment('lumi', { component: response });
    const ult = segment('ult', { skillId: '10700113', kind: '星决技', consume: { 风: 1 } });
    const input = { actors: [{ ...actors[0], heroId: '107001', grade: 4 }], data, effects: [],
      waves: [{ id: 'w', name: '目标', gapMs: 0, enemies: [enemy('e', 100000)] }] };
    for (const parts of [[owner], [owner, linked]]) {
      const rows = simulateRotation({ ...input, segments: [{ ...owner, parts }, segment('produce', { produce: { 风: 1, 木: 5 } }), ult] }).rows;
      expect(rows.filter(r => r.derived === '露米响应')).toHaveLength(1);
      expect(rows.at(-1)).toMatchObject({ derived: '光隙透影', marks: { 木: 4, 风: 0 } });
    }
    expect(simulateRotation({ ...input, segments: [linked] }).rows[0].skipped).toContain('需先命中');
  });

  it('晦风只替换正克制，风暗易伤独立生效，双属性按净层数计算', () => {
    for (const id of ['1101001', '1101101']) {
      const calc = (elements: string[]) => simulateRotation({ actors, data, segments: [segment('wind')],
        effects: [{ id, kind: 'abyss', presetId: id, scope: 'team', name: '晦风', value: 0, stacks: 1, durationMs: 0 }],
        waves: [{ id: 'w', name: '测试', gapMs: 0, enemies: [enemy('e', 100000, { elements })] }],
      });
      expect(calc(['冰']).totalDamage).toBe(1380);
      expect(calc(['冰', '地']).totalDamage).toBe(1560);
      expect(calc(['木']).totalDamage).toBe(900);
      expect(calc(['木', '冰']).totalDamage).toBe(1200);
    }
  });

  it('深渊增益按元素、暴击、破架势、实际得印和施放事件分别生效', () => {
    const run = (ids: string[], segments: RotationSegment[], broken = false) => simulateRotation({
      actors: [{ ...actors[0], buffs: buffSetup(actors[0].panel) }], data, segments,
      effects: ids.map(id => ({ id, name: id, kind: 'abyss' as const, scope: 'team' as const, value: 0, durationMs: 0, stacks: 1, presetId: id })),
      waves: [{ id: 'w', name: '测试', gapMs: 0, enemies: [enemy('e', 100000, { toughnessMax: 100, toughness: broken ? 0 : 100, canBreak: true })] }],
    }).rows;
    const wind = segment('wind');
    const fire = segment('fire', { component: component('fire', 100, 1, { element: '火' }) });
    expect(run(['1010001'], [wind, fire]).map(r => r.damage)).toEqual([1200, 1000]);
    expect(run(['1020001'], [wind, fire]).map(r => r.damage)).toEqual([1250, 1250]);
    expect(run(['1010004'], [wind])[0].calculations?.[0].panel).toMatchObject({ 7: 1500, 8: 13000 });
    expect(run(['1020002'], [wind])[0].damage).toBe(1000);
    expect(run(['1020002'], [wind], true)[0].damage).toBe(2200);
    const gain = segment('gain', { produce: { 风: 1 } });
    expect(run(['1010006'], [gain, gain, gain, gain, wind, { ...wind, durationMs: 24000 }]).map(r => r.damage))
      .toEqual([1000, 1080, 1160, 1240, 1240, 1000]);
    const pet = segment('pet', { source: 'pet', component: component('pet', 0, 0, { castOnly: true }) });
    const rows = run(['1010007', '2101003'], [wind, pet, wind]);
    expect(rows.map(r => r.damage)).toEqual([1000, 0, 1120]);
    expect(rows.map(r => r.energy[0].hero)).toEqual([0, 5, 5]);
    expect(run(['1020003'], [wind])[0].calculations?.[0].panel['229']).toBe(200);
  });

  it('援护限增幅和赋予星鸣，二十秒内共享减伤；奇波命中不替角色触发蓄势和超谐',()=>{
    const echo=segment('echo',{kind:'星鸣技'}),hit=segment('hit',{actor:1});
    const pet=segment('pet',{source:'pet',component:component('pet',40,1,{type:'overload',element:'光'})});
    for(const profession of ['1','2','3','4','5']) {
      const rows=simulateRotation({actors:[0,1].map(index=>({...actors[0],index,profession,buffs:buffSetup(actors[0].panel)})),data,
        effects:['1020007','2030002','2030001'].map(id=>({id,name:id,kind:'abyss' as const,scope:'team' as const,value:0,durationMs:0,stacks:1,presetId:id})),
        waves:[{id:'w',name:'测试',gapMs:0,enemies:[enemy('e',1e7)]}],segments:[pet,echo,hit,{...hit,delayMs:17750}]}).rows;
      expect(rows[1].calculations![0].panel).toMatchObject({8:10000,229:0});
      expect(rows.map(r=>r.calculations![0].panel['22']??0)).toEqual(['4','5'].includes(profession)?[0,5000,5000,0]:[0,0,0,0]);
      expect(rows.slice(1).map(r=>r.damage)).toEqual([1000,1000,1000]);
    }
  });

  it('深渊锐进与装备共用一次暴击，跨动作独立到期，不借用队友和奇波暴击',()=>{
    const run=(crit:number,gear:boolean,segments:RotationSegment[])=>{
      const panel={1:1000,7:crit,8:20000};
      const stats={...statsOf(panel),axisSources:gear?[{id:'1901050',level:5,label:'暴击增伤',text:''}]:[]};
      return simulateRotation({actors:[0,1].map(index=>({...actors[0],index,panel,buffs:{stats}})),data,segments,
        effects:[{id:'a',name:'锐进',kind:'abyss',scope:'team',value:0,durationMs:0,stacks:1,presetId:'1010005'}],
        waves:[{id:'w',name:'测试',gapMs:0,enemies:[enemy('e',1e7),enemy('e',1e7)]}]}).rows;
    };
    const hit=segment('basic',{component:component('basic',100,1,{canCrit:true})});
    const heavy={...hit,kind:'重击',component:{...hit.component,category:'重击'}};
    const echo={...hit,kind:'星鸣技',component:{...hit.component,category:'星鸣技'}};
    const rows=run(5000,true,[{...echo,targets:2},hit]);
    expect(rows.map(r=>r.damage)).toEqual([3000,1575]);
    expect(rows[1].calculations![0].outcomes?.map(x=>[x.probability,x.labels.length])).toEqual([[0.5,0],[0.5,2]]);
    const pet={...hit,source:'pet' as const,panel:{1:1000,7:10000,8:20000}};
    const stacked=run(10000,false,[pet,hit,heavy,{...hit,actor:1},echo,hit,hit,hit,hit,{...hit,delayMs:14000}]);
    expect(stacked.map(r=>r.damage)).toEqual([2000,2000,2000,2000,2000,2000,2000,2000,2000,2000]);
    expect(stacked.map(r=>r.calculations?.[0]?.panel['125']??0)).toEqual([0,0,500,0,1000,1500,2000,2500,2500,0]);
  });

  it('谐动按每击前持有的同属性印记增幅风火普攻，耗尽、跨属性和其他技能不生效',()=>{
    const wind=segment('wind'), fire=segment('fire',{component:component('fire',100,1,{element:'火'})});
    const echo={...wind,kind:'星鸣技',component:{...wind.component,category:'星鸣技'}};
    const result=simulateRotation({actors:[{...actors[0],buffs:buffSetup(actors[0].panel)}],data,
      effects:[{id:'a',name:'谐动',kind:'abyss',scope:'team',value:0,durationMs:0,stacks:1,presetId:'2030003'}],
      waves:[{id:'w',name:'测试',gapMs:0,enemies:[enemy('e',1e7)]}],segments:[
        {...wind,produce:{风:1},component:component('wind',100,2)},fire,echo,{...wind,consume:{风:1},produce:{火:1}},wind,fire,
      ]});
    expect(result.rows.map(r=>r.damage)).toEqual([1000,1000,1000,1000,1000,1000,1000]);
    expect(result.rows.map(r=>r.calculations?.[0]?.panel['125']??0)).toEqual([0,3000,0,0,3000,0,3000]);
  });

  it('实付一枚火印记只触发一次超限和六跳灼烧，缺印保留本体，附伤不能独立施放', () => {
    const rule = { skillId: 'test', options: { 火: 2 }, choice: false, partial: true, perMark: false };
    const body = segment('base', { component: component('base', 100, 1, { directCost: rule }) });
    const extra = segment('pay', { consume: { 火: 2 }, component: component('test:mark:火', 80, 1, { type: 'overload', mark: rule, element: '火' }) });
    const cast = segment('cast', { parts: [body, extra] });
    const result = simulateRotation({ actors, effects: [], data, segments: [cast, segment('supply', { produce: { 火: 1 } }), cast, extra],
      waves: [{ id: 'w', name: '第一波', gapMs: 0, enemies: [enemy('e', 50000)] }] });
    expect(result.rows.map(row => row.damage)).toEqual([1000, 0, 1000, 1000, 400, 0, ...Array(6).fill(100)]);
    expect(result.rows[5].skipped).toContain('本体');
    expect(result.rows.slice(6).map(r=>r.timeMs)).toEqual([4000,5000,6000,7000,8000,9000]);
    expect(result.rows[4].marks.火).toBe(0);
  });

  it('火印灼烧按目标隔离，等待期间完成击杀，分叉和候选复算不重复计时',async()=>{
    const rule={skillId:'test',options:{火:1},choice:true,partial:false,perMark:false};
    const body=segment('body',{produce:{火:1},component:component('body',100,1,{directCost:rule})});
    const pay=segment('pay',{consume:{火:1},component:component('test:mark:火',40,1,{type:'overload',element:'火',mark:rule})});
    const cast=segment('cast',{parts:[body,pay],cooldownMs:20000});
    const target=enemy('e',1650);
    const input={actors,effects:[],data,segments:[cast],waves:[{id:'w',name:'一',gapMs:0,enemies:[target]}]};
    const runner=createRotationRunner(input);
    runner.step(cast);
    expect(runner.totalDamage).toBe(1400);
    expect(runner.canFinishWithPendingAttacks()).toBe(true);
    const fork=runner.clone();
    fork.step(segment('fast',{durationMs:500,skillId:'other'}));
    expect(fork.finish().killTimeMs).toBe(1500);
    const done=runner.finish();
    expect(done).toMatchObject({totalDamage:1650,actions:1,killTimeMs:4000,killed:true});
    expect(done.rows.slice(2).map(r=>[r.timeMs,r.damage])).toEqual([[2000,100],[3000,100],[4000,50]]);
    expect(done.rows.at(-1)!.calculations![0]).toMatchObject({expected:100,actual:50});
    const auto=await solveRotation({...input,auto:true,actions:[cast]});
    expect(auto.solutions[0]).toMatchObject({order:['cast'],killTimeMs:4000,totalDamage:1650});
    const next={...input.waves[0],enemies:[enemy('e',5000)]};
    for (const waves of [[...input.waves,next],[{...next,enemies:[target,...next.enemies]}]]) {
      const result=simulateRotation({...input,waves});
      expect(result.totalDamage).toBe(1650);
      expect(result.finalEnemies[1].hp).toBe(5000);
      expect(result.rows.at(-1)?.timeMs).toBe(4000);
    }
    const limited=simulateRotation({...input,maxMs:3000});
    expect(limited.totalDamage).toBe(1600);
    expect(limited.killed).toBe(false);
    const nearLimit=createRotationRunner({...input,maxMs:3000});
    nearLimit.step(cast);
    expect(nearLimit.canFinishWithPendingAttacks()).toBe(false);
    const unfinished=await solveRotation({...input,maxMs:3000,auto:true,actions:[cast]});
    expect(unfinished.solutions[0]).toMatchObject({order:['cast'],killed:false,totalDamage:1600,killTimeMs:3000});
  });

  it('火印在动作起手后清波时，没有逐击时钟的旧轴也不把未命中的本体或尾行移至下一波',()=>{
    const rule={skillId:'test',options:{火:1},choice:true,partial:false,perMark:false};
    const body=segment('body',{produce:{火:1},component:component('body',100,1,{directCost:rule})});
    const pay=segment('pay',{consume:{火:1},component:component('test:mark:火',40,1,{type:'overload',element:'火',mark:rule})});
    const cast=segment('cast',{parts:[body,pay]});
    for(const gapMs of [0,200,3000])for(const tail of [false,true]){
      const waves=[{id:'one',name:'一',gapMs,enemies:[enemy('e',1500)]},{id:'two',name:'二',gapMs:0,enemies:[enemy('e',5000)]}];
      const next=tail?segment('two',{durationMs:300,parts:[segment('prep',{component:component('prep',0,0,{castOnly:true})}),segment('tail',{delayMs:900})]}):segment('long',{durationMs:1200});
      const input={actors,data,effects:[],waves,strict:true};
      const r=simulateRotation({...input,segments:[cast,next]});
      expect(r.totalDamage,`${gapMs}/${tail}`).toBe(1500);
      expect(r.killTimeMs).toBe(Math.max(2200,2000+gapMs));
      expect(r.finalEnemies[1].hp).toBe(5000);
      const wait=simulateRotation({...input,segments:[cast,{...segment('wait'),delayMs:1100}]});
      expect(wait.totalDamage).toBe(2500);
      expect(wait.killTimeMs).toBe(Math.max(2100,2000+gapMs)+1000);
    }
  });

  it('后台灼烧清波后再起手，保留唯一一次施放和下一波新开的合击',async()=>{
    const rule={skillId:'burn',options:{火:1},choice:true,partial:false,perMark:false};
    const body=segment('body',{skillId:'burn',produce:{火:1},component:component('body',100,1,{directCost:rule})});
    const pay=segment('pay',{skillId:'burn',consume:{火:1},component:component('burn:mark:火',40,1,{type:'overload',element:'火',mark:rule})});
    const cast=segment('cast',{skillId:'burn',parts:[body,pay],cooldownMs:30000});
    for(const gapMs of [0,250,2000])for(const useJoint of [false,true]){
      const waves=[{id:'one',name:'一',gapMs,enemies:[enemy('e',1500)]},
        {id:'two',name:'二',gapMs:0,enemies:[enemy('boss',1000,{toughnessMax:1000,toughness:200})]}];
      const next=useJoint?joint:segment('long',{skillId:'long',durationMs:1200,energyCost:1});
      const maxMs=2000+gapMs+next.durationMs;
      const input={...jointInput,actors:[{...jointActor,energyInitial:1}],waves,segments:[],maxMs,strict:true};
      const exact=simulateRotation({...input,segments:[cast,{...next,delayMs:1000}]});
      expect(exact).toMatchObject({killed:true,killTimeMs:maxMs,actions:2});
      expect(simulateRotation({...input,segments:[cast,{...next,delayMs:999}]}).killed).toBe(false);
      const best=(await solveRotation({...input,auto:true,actions:[cast,next]})).solutions[0];
      expect(best,`${gapMs}/${next.id}`).toMatchObject({killed:true,killTimeMs:maxMs});
      expect(simulateRotation({...input,segments:best.segments}).rows.at(-1)?.startMs).toBe(2000+gapMs);
    }
  });

  it('火印跨角色保留施加者和当时的增伤，当前状态不显示过期增益，末跳可正好在时限击杀',()=>{
    const rule={skillId:'test',options:{火:1},choice:true,partial:false,perMark:false};
    const body=segment('body',{produce:{火:1},component:component('body',100,1,{directCost:rule})});
    const pay=segment('pay',{consume:{火:1},component:component('test:mark:火',40,1,{type:'overload',element:'火',mark:rule})});
    const cast=segment('cast',{parts:[body,pay],delayMs:593000});
    const change=segment('change',{actor:1,durationMs:500,component:component('change',0,1,{castOnly:true})});
    const result=simulateRotation({actors:[...actors,{...actors[0],index:1,name:'队友'}],data,segments:[cast,change],
      effects:[{id:'amp',name:'短时增伤',scope:'team',kind:'damage',value:100,durationMs:594500,stacks:1}],
      waves:[{id:'w',name:'一',gapMs:0,enemies:[enemy('e',4000)]}]});
    expect(result).toMatchObject({killed:true,killTimeMs:600000,actions:2,totalDamage:4000});
    const dots=result.rows.filter(row=>row.derived==='火印记灼烧');
    expect(dots).toHaveLength(6);
    for (const row of dots) {
      expect(row).toMatchObject({actor:0,damage:200,buffs:[],marks:row.marksBefore});
      expect(row.calculations![0]).toMatchObject({snapshotMs:594000,buffs:[{id:'amp'}]});
    }
  });

  it('火光印记超限击杀后不把附伤转移到同名敌人',()=>{
    for (const element of ['火','光']) {
      const cost={[element]:1};
      const rule={skillId:'test',options:cost,choice:true,partial:false,perMark:false};
      const body=segment('body',{produce:cost,component:component('body',100,1,{directCost:rule})});
      const pay=segment('pay',{consume:cost,component:component(`test:mark:${element}`,40,1,{type:'overload',element,mark:rule})});
      const result=simulateRotation({actors,data,effects:[],segments:[segment('cast',{parts:[body,pay]})],
        waves:[{id:'w',name:'一',gapMs:0,enemies:[enemy('e',1350),enemy('e',5000)]}]});
      expect(result.rows.map(row=>row.damage)).toEqual([1000,350]);
      expect(result.finalEnemies[1].hp).toBe(5000);
    }
  });

  it('同一击按来源与目标等级差分别查伤害和破韧压制，先压制再按偶数取整', () => {
    const run = (level: number) => simulateRotation({ actors, data, effects: [],
      segments: [segment('a',{component:component('a',100,1,{nativeElementId:99})})],
      waves:[{id:'w',name:'测试',gapMs:0,enemies:[enemy('e',100000,{level,toughnessMax:1000,toughness:1000,canBreak:true})]}],
    }).rows[0];
    expect(run(100).enemies[0].toughness).toBe(812);
    expect(run(101).enemies[0].toughness).toBe(820);
    expect(run(102).enemies[0].toughness).toBe(827);
    expect(run(101).damage).toBe(960);
  });

  it('普通技能按来源破韧值×技能破韧倍率逐击扣少量架势，不按目标上限百分比', () => {
    const result = simulateRotation({
      segments: [segment('a', {
        component: component('a', 100, 2, { nativeElementId: 99 }),
        durationMs: 1000,
      })],
      actors, effects: [], data: { ...data, weakBreak: { 99: 1666 } },
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [
        enemy('e', 100000, { toughnessMax: 2750, toughness: 2750, canBreak: true }),
      ] }],
    });
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0].hit).toBe(1);
    expect(result.rows[0].hitTotal).toBe(2);
    // 375 × 16.66% = 62.475，取偶五成双为 62；10 下也打不空 2750 的首领架势条。
    expect(result.rows[0].enemies[0].toughness).toBe(2750 - 62);
    expect(result.rows[1].enemies[0].toughness).toBe(2750 - 62 * 2);
    expect(result.rows[1].enemies[0].broken).toBe(false);

    const normalHits = simulateRotation({
      segments: [segment('a', {
        component: component('a', 100, 10, { nativeElementId: 99 }),
        durationMs: 1000,
      })],
      actors, effects: [], data: { ...data, weakBreak: { 99: 1666 } },
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [
        enemy('e', 100000, { toughnessMax: 2750, toughness: 2750, canBreak: true }),
      ] }],
    });
    expect(normalHits.rows[9].enemies[0].toughness).toBe(2750 - 62 * 10);
    expect(normalHits.rows[9].enemies[0].broken).toBe(false);
  });

  it('破坏职业、奇波与星结合击用各自破韧值和倍率，效率 222 在基础 1 倍上乘算', () => {
    const tryHit = (actor: RotationActorBuild, weak: number) => simulateRotation({
      segments: [segment('a', {
        panel: actor.panel,
        component: component('a', 100, 1, { nativeElementId: 99 }),
      })],
      actors: [actor], effects: [], data: { ...data, weakBreak: { 99: weak } },
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [
        enemy('e', 100000, { toughnessMax: 2750, toughness: 2750, canBreak: true }),
      ] }],
    }).rows[0].enemies[0].toughness;
    const normalActor: RotationActorBuild = {
      ...actors[0], panel: { ...actors[0].panel, '230': 375, '222': 0 },
    };
    const breakerActor: RotationActorBuild = {
      ...actors[0], panel: { ...actors[0].panel, '230': 770, '222': 0 },
    };
    const efficientActor: RotationActorBuild = {
      ...actors[0], panel: { ...actors[0].panel, '230': 375, '222': 2000 },
    };
    expect(tryHit(normalActor, 1666)).toBe(2750 - 62);
    expect(tryHit(breakerActor, 1666)).toBe(2750 - 128);
    expect(tryHit(normalActor, 4166)).toBe(2750 - 156);
    expect(tryHit(efficientActor, 1666)).toBe(2750 - 75);
    // 单精度恰好落在偶数半点上侧和奇数半点下侧。
    expect(tryHit({...normalActor,panel:{...normalActor.panel,230:750}},1500)).toBe(2750-113);
    expect(tryHit({...normalActor,panel:{...normalActor.panel,230:500,222:2500}},888)).toBe(2750-55);
  });

  it('一次施放按第一击→后续派生顺序结算，冷却与能量只扣一次', () => {
    const actorWithEnergy: RotationActorBuild[] = [{ ...actors[0], energyInitial: 100 }];
    const parts = [
      segment('p0', { component: component('p0', 100, 1), produce: { 风: 1 } }),
      segment('p1', { component: component('p1', 200, 3, { nativeElementId: 88 }), consume: { 风: 1 } }),
    ];
    const cast: RotationSegment = segment('cast', {
      parts, componentKey: 'p0', consume: {}, produce: {}, durationMs: 4000, chainMs: 2000,
      cooldownMs: 5000, energyCost: 100, skillId: 'castSkill', component: component('p0', 100, 1),
    });
    const result = simulateRotation({
      segments: [cast], actors: actorWithEnergy, effects: [],
      data: { ...data, weakBreak: { 88: 10000 }, recovery: {} },
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [
        enemy('e', 100000, { toughnessMax: 2750, toughness: 2750, canBreak: true }),
      ] }],
    });
    expect(result.rows.map(row => row.segmentId)).toEqual(['p0', 'p1', 'p1', 'p1']);
    expect(result.rows.map(row => row.index)).toEqual([0, 1, 2, 3]);
    expect(result.rows.map(row => row.hitTotal)).toEqual([undefined, 3, 3, 3]);
    expect(result.rows.slice(1).map(row => row.hit)).toEqual([1, 2, 3]);
    expect(result.rows[0].damage).toBe(1000);
    expect(result.rows.slice(1).map(row => row.damage)).toEqual([2000, 2000, 2000]);
    expect(result.totalDamage).toBe(7000);
    expect(result.rows[0].enemies[0].toughness).toBe(2750);
    expect(result.rows[3].enemies[0].toughness).toBe(2750 - 375 * 3);
    expect(result.rows[3].energy[0].hero).toBe(0);
    expect(result.rows[0].marks).toEqual({ 风: 1 });
    expect(result.rows[3].marks).toEqual({ 风: 0 });
    expect(result.actions).toBe(1);
    expect(result.killTimeMs).toBe(2000);
    expect(result.rows[0].endMs).toBe(2000);
  });

  it('缺少前置段的派生施放会被拒绝或跳过', () => {
    const orphan = segment('orphan', {
      prerequisiteMissing: '星鸣技 第一击', skillTitle: '穿流之舞',
    });
    const strict = simulateRotation({
      segments: [orphan], actors, effects: [], data, strict: true,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 1000)] }],
    });
    expect(strict.valid).toBe(false);
    expect(strict.invalidReason).toContain('前置段');
    const manual = simulateRotation({
      segments: [orphan], actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 1000)] }],
    });
    expect(manual.rows[0].skipped).toContain('前置段');
    expect(manual.totalDamage).toBe(0);
    expect(manual.killTimeMs).toBe(0);
  });

  it('动作在可衔接点立即结束并接下一段，不等完整动作时长', () => {
    const result = simulateRotation({
      segments: [
        segment('a', { durationMs: 4000, chainMs: 2000 }),
        segment('b', { durationMs: 1000, chainMs: 500 }),
      ],
      actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 100000)] }],
    });
    expect(result.rows.map(row => row.startMs)).toEqual([0, 2000]);
    expect(result.rows.map(row => row.endMs)).toEqual([2000, 2500]);
    expect(result.rows.map(row => row.chainMs)).toEqual([2000, 500]);
    expect(result.rows.map(row => row.durationMs)).toEqual([4000, 1000]);
  });

  it('角色技能冷却会延后同技能下一段，不同技能不受影响', () => {
    const result = simulateRotation({
      segments: [
        segment('a', { cooldownMs: 5000, skillId: 's1' }),
        segment('a', { cooldownMs: 5000, skillId: 's1' }),
        segment('b', { skillId: 's2', durationMs: 500 }),
      ],
      actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 100000)] }],
    });
    expect(result.rows.map(row => row.startMs)).toEqual([0, 5000, 6000]);
  });

  it('星决能量不足会跳过并记录原因；命中回能后可以施放', () => {
    const ult = segment('ult', {
      component: component('ult', 200), energyCost: 100, energyPool: 'hero', skillId: 'ult',
    });
    const skipped = simulateRotation({
      segments: [ult], actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 1000)] }],
    });
    expect(skipped.rows[0].skipped).toContain('星决能量不足');
    expect(skipped.rows[0].energy[0].hero).toBe(0);
    const strict = simulateRotation({
      segments: [ult], actors, effects: [], data, strict: true,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 1000)] }],
    });
    expect(strict.valid).toBe(false);
    expect(strict.invalidReason).toContain('星决能量不足');

    const charge = segment('charge', { component: component('charge', 10, 1, { nativeElementId: 99 }), skillId: 'charge' });
    const cast = simulateRotation({
      segments: [charge, ult], actors, effects: [], data, strict: true,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 10000)] }],
    });
    expect(cast.invalidReason ?? '').not.toContain('能量');
    expect(cast.rows).toHaveLength(2);
    expect(cast.rows[0].energy[0].hero).toBe(100);
    expect(cast.rows[1].energy[0].hero).toBe(0);
    expect(cast.rows[1].damage).toBe(2000);
  });

  it('奇波特技同时受冷却与奇波能量约束，命中后按 petRecoverSP 充能', () => {
    const pet = segment('pet', {
      source: 'pet', skillId: 'petSkill', component: component('pet', 200),
      energyCost: 5, energyPool: 'pet', cooldownMs: 18000,
    });
    const charge = segment('charge', { component: component('charge', 10, 1, { nativeElementId: 99 }), skillId: 'charge' });
    const result = simulateRotation({
      segments: [charge, pet, charge, pet], actors, effects: [], data, strict: true,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 100000)] }],
    });
    expect(result.rows.map(row => row.startMs)).toEqual([0, 1000, 2000, 19000]);
    expect(result.rows[0].energy[0].pet).toBe(10);
    expect(result.rows[1].energy[0].pet).toBe(5);
    expect(result.rows[2].energy[0].pet).toBe(10);
    expect(result.rows[3].energy[0].pet).toBe(5);
  });

  it('多波次之间加入波次间隔', () => {
    const result = simulateRotation({
      segments: [segment('a'), segment('a')], actors, effects: [], data,
      waves: [
        { id: 'w1', name: '第一波', gapMs: 500, enemies: [enemy('e1', 1000)] },
        { id: 'w2', name: '第二波', gapMs: 0, enemies: [enemy('e2', 1000)] },
      ],
    });
    expect(result.killed).toBe(true);
    expect(result.killTimeMs).toBe(2500);
    expect(result.rows[0].enemies.find(e => e.id === 'e2')?.hp).toBe(1000);
    expect(result.rows[1].enemies.find(e => e.id === 'e2')?.hp).toBe(0);
  });

  it('后续波的初始破架势从入场开始，前一波和换波等待不会提前耗尽',()=>{
    const result=simulateRotation({actors,data,effects:[],segments:[segment('a',{durationMs:16000}),segment('b'),segment('c',{durationMs:10000})],
      waves:[{id:'w1',name:'第一波',gapMs:2000,enemies:[enemy('e1',1)]},
        {id:'w2',name:'第二波',gapMs:0,enemies:[enemy('e2',10000,{toughness:0,toughnessMax:1000,canBreak:true})]}]});
    expect(result.rows.map(r=>r.enemies[1].brokenRemainingMs)).toEqual([11000,10000,0]);
    expect(result.rows[2].enemies[1].toughness).toBe(1000);
  });

  it('奇波每20秒回能只在到期后可付，空闲与施放延迟不重复计同一跳', () => {
    const actor = { ...actors[0], petResources:{ speed:0, afterCast:0, per20Seconds:8, perMark:0, cooldown:0 } };
    const pet = segment('pet',{ source:'pet',energyPool:'pet',energyCost:5,skillId:'petSkill',durationMs:500 });
    const play = (segments: RotationSegment[]) => simulateRotation({ actors:[actor], effects:[],data,segments,
      waves:[{id:'w', name:'回能', gapMs:0,enemies:[enemy('e',1e6)]}] });
    expect(play([pet]).rows[0].skipped).toContain('能量不足');
    expect(play([{...pet,delayMs:1}]).rows[0].energy[0].pet).toBe(3);
    // 20000 起手时只能用第一笔，500 毫秒动作中第二笔入账；再晚 1 毫秒则先溢出再扣费。
    expect(play([{...pet,delayMs:20000}]).rows[0].energy[0].pet).toBe(10);
    expect(play([{...pet,delayMs:20001}]).rows[0].energy[0].pet).toBe(5);
    const rows = play([segment('wait',{source:'idle',delayMs:19999}),pet,pet,pet]).rows;
    expect(rows[1].energy[0].pet).toBe(10);
    expect(rows[2].energy[0].pet).toBe(5);
    expect(rows[3].energy[0].pet).toBe(0);
  });

  it('能量回复增幅分开作用于角色和奇波，聚能花纹只按实际到账回能', () => {
    const actor = { ...actors[0], petEnergyMax:100,petResources:{ speed:8, afterCast:19, per20Seconds:0, perMark:1, cooldown:0 } };
    const strike = segment('hit',{ panel:{...actor.panel,105:1200}, component:component('hit',100,2,{nativeElementId:77,recovery:[100000,100000,9999]}),produce:{风:2} });
    const result = simulateRotation({actors:[actor], effects:[],data,segments:[strike,segment('pet',{source:'pet'}),strike,{...strike,delayMs:16000}],
      waves:[{id:'w',name:'回能',gapMs:0,enemies:[enemy('e',1e6)]}]});
    expect(result.rows[0].energy[0]).toMatchObject({hero:11.2,pet:12.8});
    const boosted=simulateRotation({actors:[actor],effects:[],data,segments:[{...strike,panel:{...strike.panel,228:3000}}],
      waves:[{id:'w',name:'回能',gapMs:0,enemies:[enemy('e',1e6)]}]});
    expect(boosted.rows[0].energy[0]).toMatchObject({hero:14.2,pet:12.8});
    expect(result.rows[1].energy[0].pet).toBe(12.8);
    expect(result.rows[3].energy[0].pet).toBe(27.5);
    expect(result.rows[5].marks.风).toBe(5);
    expect(result.rows[5].energy[0].pet).toBe(39.3);
  });

  it('逐击按破韧值×倍率消耗架势条，破韧后记录剩余时间；可自定义 buff 按时到期', () => {
    const result = simulateRotation({
      segments: [segment('a', { component: component('a', 100, 1, { nativeElementId: 99 }) }),
        segment('a', { component: component('a', 100, 1, { nativeElementId: 99 }) })],
      actors, effects: [{
        id: 'buff', name: '增伤', scope: 'team', kind: 'damage', value: 100, durationMs: 1500, stacks: 1,
      }], data: { ...data, weakBreak: { 99: 4000 } },
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [
        enemy('e', 10000, { toughnessMax: 200, toughness: 200, canBreak: true }),
      ] }],
    });
    // 第一击在 1s 结束，增伤有效；第二击在 2s 结束，增伤到期。375×40%=150 架势/击。
    expect(result.rows[0].damage).toBe(2000);
    expect(result.rows[0].buffs[0].remainingMs).toBe(500);
    expect(result.rows[1].damage).toBe(1000);
    expect(result.rows[1].buffs).toHaveLength(0);
    expect(result.rows[0].enemies[0].toughness).toBe(50);
    expect(result.rows[1].enemies[0].toughness).toBe(0);
    expect(result.rows[1].enemies[0].broken).toBe(true);
    expect(result.rows[1].enemies[0].brokenRemainingMs).toBe(11000);
  });

  it.each([['400121', 11000], ['400084', 19000]] as const)('按 %s 模板持续破架势，到期当击先恢复再削韧', (id, ms) => {
    const strike = segment('击破', { component: component('击破', 100, 1, { nativeElementId: 99 }) });
    const result = simulateRotation({
      segments: [strike, segment('窗口内', { durationMs: ms - 1 }), { ...strike, durationMs: 1 }], actors,
      effects: [{ id: 'break', name: '击破增伤', scope: 'team', kind: 'breakDamage', value: 50, durationMs: 0, stacks: 1 }],
      data: { ...data, enemyPhases: { [id]: { hpBars: [1], rageStages: [], breakDurationMs: ms } } },
      waves: [{ id: 'w', name: '首领', gapMs: 0, enemies: [enemy(id, 10000, { toughness: 1, toughnessMax: 2750, canBreak: true })] }],
    });
    expect(result.rows.map(row => row.enemies[0].brokenRemainingMs)).toEqual([ms, 1, 0]);
    // 敌人模板50%与手填50%加算；到期当击两项同时失效。
    expect(result.rows.map(row => row.damage)).toEqual([1000, 2000, 1000]);
    expect(result.rows[2].enemies[0].toughness).toBe(2750 - 188);
  });

  it('印记不足时严格搜索拒绝，手动结算记录未触发', () => {
    const manual = simulateRotation({
      segments: [segment('a', { consume: { 风: 1 } })], actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 1000)] }],
    });
    expect(manual.rows[0].skipped).toContain('缺少风印记');
    expect(manual.totalDamage).toBe(0);
    const strict = simulateRotation({
      segments: [segment('a', { consume: { 风: 1 } })], actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 1000)] }],
      strict: true,
    });
    expect(strict.valid).toBe(false);
    expect(strict.invalidReason).toContain('缺少风印记');
  });

  it('自动搜索从候选动作池连续生成最短击杀轴，无需用户先添加输出轴', async () => {
    const result = await solveRotation({
      segments: [], auto: true,
      actions: [
        segment('a', { component: component('a', 30), durationMs: 1000 }),
        segment('b', { component: component('b', 200), durationMs: 100 }),
      ],
      actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 2000)] }],
      beamWidth: 8, maxResults: 50,
    });
    expect(result.solutions.length).toBeGreaterThan(0);
    expect(result.solutions[0].order).toEqual(['b']);
    expect(result.solutions[0].killTimeMs).toBe(100);
  });

  it('窄束下保留能实际解锁后续施放的产印、回能和双资源前缀，与两步枚举一致',async()=>{
    for(const resource of ['mark','energy','both']){
      const opener=segment('grant',{skillId:'grant',durationMs:101,component:component('grant',1,1,{nativeElementId:resource==='mark'?undefined:99}),produce:resource==='energy'?{}:{火:1}});
      const finisher=segment('spend',{skillId:'spend',durationMs:100,component:component('spend',600),energyCost:resource==='mark'?0:50,consume:resource==='energy'?{}:{火:1}});
      const fillers=Array.from({length:6},(_,i)=>segment(`quick${i}`,{skillId:`quick${i}`,durationMs:100,component:component('quick',100+i)}));
      const actions=[...fillers,opener,finisher];
      const args={actors,effects:[],data,waves:[{id:'w',name:'测试',gapMs:0,enemies:[enemy('e',5000)]}],maxMs:201,strict:true};
      const brute=actions.flatMap(a=>actions.map(b=>simulateRotation({...args,segments:[a,b]}))).filter(r=>r.killed);
      expect(brute).toHaveLength(1);
      const r=await solveRotation({...args,auto:true,segments:[],actions,beamWidth:4});
      expect(r.solutions[0],resource).toMatchObject({killed:true,killTimeMs:brute[0].killTimeMs,order:['grant','spend']});
    }
  });

  it('窄束自动搜索逐步积累两份资源，和三步穷举的唯一击杀一致',async()=>{
    for(const resource of ['mark','energy','both']){
      const give=segment('give',{durationMs:50,skillId:'give',produce:resource==='energy'?{}:{冰:1},
        component:component('give',1,1,{recovery:resource==='mark'?undefined:[500000,0,0]})});
      const spend=segment('spend',{durationMs:50,skillId:'spend',consume:resource==='energy'?{}:{冰:2},energyCost:resource==='mark'?0:100,component:component('spend',500)});
      const attacks=Array.from({length:5},(_,i)=>segment(`hit${i}`,{durationMs:50,component:component(`hit${i}`,90+i)}));
      const actions=[...attacks,give,spend];
      const input={actors,data,effects:[],waves:[{id:'wave',name:'测试',gapMs:0,enemies:[enemy('e',5000)]}],maxMs:150,strict:true};
      const all=actions.flatMap(a=>actions.flatMap(b=>actions.map(c=>simulateRotation({...input,segments:[a,b,c]}))));
      expect(all.filter(r=>r.killed)).toHaveLength(1);
      const best=await solveRotation({...input,auto:true,segments:[],actions,beamWidth:4,maxResults:1});
      expect(best.solutions[0],resource).toMatchObject({order:['give','give','spend'],killed:true,killTimeMs:150});
    }
  });

  it('狂暴即使不改抗性，结束后也可解除条件减伤；求解比较到期和到期前一毫秒',async()=>{
    const profile={hpBars:[1,1],rageStages:[{id:'bar',trigger:'bar' as const,barIndex:1,name:'转场',description:'',temporaryReduction:true,
      rage:{skill:'test',durationMs:120,resistance:0,breakFloor:0,breakRate:10000}}]};
    const waves=[{id:'w',name:'测试',gapMs:0,enemies:[enemy('boss',900,{maxHp:2000})]}];
    const input={actors,data:{...data,enemyPhases:{boss:profile}},waves,maxMs:200,strict:true,
      effects:[{id:'rage',name:'狂暴期间',kind:'damage' as const,scope:'team' as const,condition:'enraged' as const,value:-60,stacks:1,durationMs:0}]};
    const a=segment('a',{durationMs:30,cooldownMs:300});
    expect([89,90].map(delayMs=>simulateRotation({...input,segments:[{...a,delayMs}]}).killed)).toEqual([false,true]);
    expect((await solveRotation({...input,actions:[a],auto:true,segments:[]})).solutions[0]).toMatchObject({killed:true,order:['wait:90:a'],killTimeMs:120});
  });

  it('搜索保留短动作填充冷却，排除零时长、前置缺失和超时动作', async () => {
    const waves = [{ id: 'w', name: '测试', gapMs: 0, enemies: [enemy('e', 3000)] }];
    const bad = segment('bad', { prerequisiteMissing: '第一击' });
    const quick = segment('quick', { skillId: 'quick', durationMs: 100, component: component('quick', 50) });
    const slow = Array.from({ length: 6 }, (_, i) => segment(`slow${i}`, { durationMs: 1500, component: component('slow', 180) }));
    const input = { actors, effects: [], waves, data, beamWidth: 4, maxMs: 2000 };
    const result = await solveRotation({ ...input, auto: true, segments: [], actions: [
      ...slow, bad, quick, segment('zero', { durationMs: 0 }), segment('burst', { skillId: 'burst', durationMs: 100, cooldownMs: 1500 }),
    ] });
    expect(result.solutions[0].killTimeMs).toBe(500);
    expect(result.solutions[0].order.filter(id => id === 'quick')).toHaveLength(4);
    expect(result.solutions.every(s => s.killed && !s.order.includes('zero'))).toBe(true);
    for (const segments of [[bad], [segment('long', { durationMs: 2001 })]]) {
      expect((await solveRotation({ ...input, segments })).solutions).toHaveLength(0);
    }
    const controller = new AbortController();
    await expect(solveRotation({ ...input, auto: true, segments: [], actions: [quick], signal: controller.signal,
      onProgress: () => controller.abort() })).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('保留较早耗尽时间的高伤候选，整次施放回放不重复扣费，跨波等待不超过时限', async () => {
    const waves = [{ id: 'w', name: '测试', gapMs: 0, enemies: [enemy('e', 9000)] }];
    const parts = [segment('one'), segment('two')];
    const combo = segment('combo', { parts, durationMs: 1000, cooldownMs: 4000 });
    const quick = segment('quick', { component: component('quick', 20), durationMs: 250, skillId: 'quick' });
    const input = { actors, effects: [], waves, data, maxMs: 1000 };
    const result = await solveRotation({ ...input, segments: [], actions: [quick, combo], auto: true });
    expect(result.solutions.map(s => s.totalDamage)).toEqual([2000, 800]);
    for (const solution of result.solutions) {
      expect(simulateRotation({ ...input, segments: solution.segments })).toMatchObject({ totalDamage: solution.totalDamage, killTimeMs: solution.killTimeMs });
    }
    const next = simulateRotation({ ...input, waves: [{ ...waves[0], gapMs: 4000, enemies: [enemy('first', 1)] }, ...waves], segments: [quick] });
    expect(next.killTimeMs).toBe(1000);
    expect(next.finalEnemies[1].hp).toBe(9000);
  });

  it('自动搜索会重复施放同一动作并生成到击杀的完整连续序列，没有循环模板', async () => {
    const result = await solveRotation({
      segments: [], auto: true,
      actions: [segment('a', { component: component('a', 10), durationMs: 1000 })],
      actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 4500)] }],
      beamWidth: 8, maxResults: 10,
    });
    expect(result.solutions).toHaveLength(1);
    expect(result.solutions[0].killed).toBe(true);
    expect(result.solutions[0].killTimeMs).toBe(45_000);
    expect(result.solutions[0].segments).toHaveLength(45);
    expect(result.solutions[0].order).toHaveLength(45);
  });

  it('自动搜索按顺序约束星决能量：先充能再施放星决', async () => {
    const result = await solveRotation({
      segments: [], auto: true,
      actions: [
        segment('charge', { component: component('charge', 10, 1, { nativeElementId: 99 }), durationMs: 100, skillId: 'charge' }),
        segment('ult', { component: component('ult', 200), durationMs: 100, skillId: 'ult', energyCost: 100 }),
      ],
      actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 2000)] }],
      beamWidth: 8, maxResults: 10,
    });
    expect(result.solutions.length).toBeGreaterThan(0);
    expect(result.solutions[0].killed).toBe(true);
    expect(result.solutions[0].killTimeMs).toBe(200);
    expect(result.solutions[0].order).toEqual(['charge', 'ult']);
  });

  it('自动等待星临者或奇波逐次回能，缺口不能在上一毫秒支付',async()=>{
    const actor={...actors[0],heroId:'199001',grade:2,petResources:{speed:0,afterCast:0,per20Seconds:4,perMark:0,cooldown:0}};
    const waves=[{id:'w',name:'测试',gapMs:0,enemies:[enemy('e',500)]}];
    for (const [source,ms] of [['hero',15000],['pet',20001]] as const) {
      const action=segment('pay',{source,energyPool:source,energyCost:5});
      const input={actors:[actor],effects:[],data,waves,strict:true};
      const result=await solveRotation({...input,segments:[],auto:true,actions:[action]});
      expect(result.solutions[0].segments[0].delayMs).toBe(ms);
      expect(result.solutions[0].killTimeMs).toBe(ms+1000);
      expect(simulateRotation({...input,segments:[{...action,delayMs:ms-1}]}).completed).toBe(false);
    }
  });

  it('狂暴结束时首击命中优于提前消耗冷却，重复动作合并后与小规模逐毫秒穷举一致',async()=>{
    const profile={hpBars:[1,1],rageStages:[{id:'bar',trigger:'bar' as const,barIndex:1,name:'转场',description:'',temporaryReduction:true,
      rage:{skill:'test',durationMs:120,resistance:8000,breakFloor:50,breakRate:2000}}]};
    const waves=[{id:'w',name:'测试',gapMs:0,enemies:[enemy('boss',1000,{maxHp:2000})]}];
    const input={actors,data:{...data,enemyPhases:{boss:profile}},effects:[],waves,maxMs:200,strict:true};
    const actions=[segment('a',{durationMs:30,cooldownMs:300}),segment('b',{durationMs:35,cooldownMs:300,component:component('b',75)})];
    const brute=actions.flatMap(a=>Array.from({length:121},(_,delayMs)=>simulateRotation({...input,segments:[{...a,delayMs}]})))
      .filter(r=>r.killed).map(r=>r.killTimeMs);
    const result=await solveRotation({...input,segments:[],auto:true,actions:[...actions,{...actions[0],id:'same'}]});
    expect(result.solutions[0].killTimeMs).toBe(Math.min(...brute));
    expect(result.solutions[0].segments[0].delayMs).toBe(90);
    expect(result.solutions.some(s=>s.order.includes('same'))).toBe(false);
  });

  it('第二个目标狂暴时，切人和星携耗时从主动等待中扣除，恰好到期也能击杀',async()=>{
    const profile={hpBars:[1,1],rageStages:[{id:'bar',trigger:'bar' as const,barIndex:1,name:'转场',description:'',temporaryReduction:true,
      rage:{skill:'test',durationMs:400,resistance:8000,breakFloor:50,breakRate:2000}}]};
    const ally={...actors[0],index:1};
    const carry=segment('leave',{kind:'星携技',skillId:'carry',durationMs:40,component:component('carry',0,0,{castOnly:true})});
    const waves=[{id:'w',name:'测试',gapMs:0,enemies:[enemy('normal',500),enemy('boss',1000,{maxHp:2000})]}];
    const input={actors:[{...actors[0],carries:[{phase:'leave' as const,segment:carry}]},ally],data:{...data,enemyPhases:{boss:profile}},effects:[],waves,maxMs:400,strict:true};
    const action=segment('all',{actor:1,targets:2,durationMs:30,cooldownMs:500});
    const brute=Array.from({length:111},(_,delayMs)=>simulateRotation({...input,segments:[{...action,delayMs}]})).filter(r=>r.killed);
    expect(brute.map(r=>r.killTimeMs)).toEqual([400]);
    const result=await solveRotation({...input,segments:[],auto:true,actions:[action]});
    expect(result.solutions[0]).toMatchObject({order:['wait:80:all'],killTimeMs:400,killed:true});
  });

  it('星鸣技条件冷却：命中时用覆盖的 18 秒，未命中时用基础 3 秒', () => {
    const hit = simulateRotation({
      segments: [
        segment('s', { cooldownMs: 3000, hitCooldownMs: 18000, durationMs: 1000, component: component('s', 10) }),
        segment('s', { cooldownMs: 3000, hitCooldownMs: 18000, durationMs: 1000, component: component('s', 10) }),
      ],
      actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 100000)] }],
    });
    expect(hit.rows[1].startMs).toBe(18000);
    expect(hit.rows[1].endMs).toBe(19000);
    // castOnly 不造成命中时仍走基础冷却 3 秒。
    const miss = simulateRotation({
      segments: [
        segment('m', {
          cooldownMs: 3000, hitCooldownMs: 18000, durationMs: 1000,
          component: component('m', 10, 1, { castOnly: true }),
        }),
        segment('m', {
          cooldownMs: 3000, hitCooldownMs: 18000, durationMs: 1000,
          component: component('m', 10, 1, { castOnly: true }),
        }),
      ],
      actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 100000)] }],
    });
    expect(miss.rows[1].startMs).toBe(3000);
  });

  it('默认开场满能量：未显式填能量时三名角色与奇波都能直接放星决与特技', () => {
    const full: RotationActorBuild = {
      ...actors[0], energyInitial: undefined, petEnergyMax: 10, petEnergyInitial: undefined,
    };
    const ult = segment('ult', {
      skillId: 'ult', energyCost: 100, energyPool: 'hero', component: component('ult', 200), durationMs: 100,
    });
    const pet = segment('pet', {
      skillId: 'petSkill', energyCost: 5, energyPool: 'pet', source: 'pet', component: component('pet', 100),
      durationMs: 100,
    });
    const result = simulateRotation({
      segments: [0, 1, 2].flatMap(actor => [{ ...ult, actor }, { ...pet, actor }]), actors: [0, 1, 2].map(index => ({ ...full, index })), effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 10000)] }],
    });
    expect(result.rows).toHaveLength(6);
    expect(result.rows.every(row => !row.skipped)).toBe(true);
    expect(result.rows[0].energy[2]).toMatchObject({ hero: 100, pet: 10 });
    expect(result.rows[5].energy[2]).toMatchObject({ hero: 0, pet: 5 });
    expect(result.rows[0].damage).toBeGreaterThan(0);
    expect(result.rows[1].damage).toBeGreaterThan(0);
    expect(result.rows[1].energy[0].hero).toBe(0);
    expect(result.rows[1].energy[0].pet).toBe(5);
  });

  it('西芙莉雅风语叠满10层进入风息，风息期间重击每击叠1层绽放，四层才触发绽放伤害', () => {
    const bloom = component('10700101:4', 168, 1, {
      name: '绽放', label: '绽放 · 168%', nativeElementId: 107001285, element: '木', category: '普攻', tag: '绽放',
    });
    const basic = segment('basic', {
      component: component('basic', 100, 10, { nativeElementId: 107001001 }), durationMs: 1000,
    });
    const heavy = segment('heavy', {
      component: component('heavy', 100, 2, { nativeElementId: 107001081, bloom }), durationMs: 1000,
    });
    const symActor: RotationActorBuild = { ...actors[0], heroId: '107001', grade: 0 };
    const beforeWind = simulateRotation({
      segments: [heavy, heavy], actors: [symActor], effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 1000000)] }],
    });
    expect(beforeWind.rows.some(row => row.derived === '绽放')).toBe(false);

    const result = simulateRotation({
      segments: [basic, heavy, heavy], actors: [symActor], effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 1000000)] }],
    });
    // 10 下普攻后第 11 行开始重击；第一次重击 2 击只有 2 层绽放，第二次重击第 2 击达到 4 层才派生绽放。
    expect(result.rows.slice(0, 10).every(row => row.componentName.includes('basic'))).toBe(true);
    expect(result.rows[8].marks.风 ?? 0).toBe(0);
    expect(result.rows[9].marks.风).toBe(1);
    expect(result.rows.filter(row => row.derived === '绽放')).toHaveLength(1);
    expect(result.rows.findIndex(row => row.derived === '绽放')).toBe(14);
    const bloomRow = result.rows.find(row => row.derived === '绽放')!;
    expect(bloomRow.componentName).toBe('绽放');
    expect(bloomRow.element).toBe('木');
    expect(bloomRow.damage).toBeGreaterThan(0);
    const caster={...symActor,buffs:buffSetup(actors[0].panel,{program:compileAxisEffects([{id:'1901060',level:5,label:'破架势加攻',text:''}])})};
    const next=segment('next');
    const broken=simulateRotation({segments:[basic,heavy,heavy,next],actors:[caster],effects:[],data:{...data,weakBreak:{107001285:1583}},
      waves:[{id:'w1',name:'第一波',gapMs:0,enemies:[enemy('e',1000000,{toughness:59,toughnessMax:59})]}]});
    expect(broken.rows[13].enemies[0].broken).toBe(false);
    expect(broken.rows[14].enemies[0].broken).toBe(true);
    expect(broken.rows[15].buffs.some(b=>b.name==='破架势加攻')).toBe(true);
  });

  it('手动把绽放段放进轴也不会绕过风息与四层条件', () => {
    const bloomComponent = component('10700101:4', 168, 1, { nativeElementId: 107001285, element: '木' });
    const result = simulateRotation({
      segments: [segment('bloom', { component: bloomComponent, durationMs: 1000 })],
      actors: [{ ...actors[0], heroId: '107001' }], effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 100000)] }],
    });
    expect(result.rows[0].damage).toBe(0);
    expect(result.rows[0].skipped).toContain('风息');
    expect(result.rows[0].skipped).toContain('绽放');
  });

  it('自动搜索不再有 120 次施放上限，会一直生成到击杀或 10 分钟时限', async () => {
    const result = await solveRotation({
      segments: [], auto: true,
      actions: [segment('a', { component: component('a', 10), durationMs: 10, chainMs: 10 })],
      actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 12500)] }],
      beamWidth: 4, maxResults: 5,
    });
    expect(result.solutions.length).toBeGreaterThan(0);
    expect(result.solutions[0].killed).toBe(true);
    expect(result.solutions[0].order).toHaveLength(125);
    expect(result.solutions[0].killTimeMs).toBe(1250);
  });

  it('自动搜索达到时限且未击杀时仍返回已生成的最长候选，而不是零结果', async () => {
    const result = await solveRotation({
      segments: [], auto: true,
      actions: [segment('a', { component: component('a', 10), durationMs: 1000 })],
      actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 100000)] }],
      beamWidth: 8, maxResults: 10, maxMs: 5000,
    });
    expect(result.solutions.length).toBeGreaterThan(0);
    expect(result.solutions[0].killed).toBe(false);
    expect(result.solutions[0].order).toHaveLength(5);
    expect(result.solutions[0].killTimeMs).toBe(5000);
    expect(result.reason).toContain('未击杀');
  });

  it('手动输出轴执行完仍未击杀时停止并提示，不再自动循环', () => {
    const result = simulateRotation({
      segments: [segment('a', { component: component('a', 10), durationMs: 1000 })],
      actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 4500)] }],
      collectRows: false,
    });
    expect(result.killed).toBe(false);
    expect(result.actions).toBe(1);
    expect(result.totalDamage).toBe(100);
    expect(result.invalidReason).toContain('输出轴已执行完');
  });

  it('空闲段逐段序号连续递增，不跳号', () => {
    const idle = segment('idle', {
      actor: -1, source: 'idle', componentKey: 'idle:segment',
      component: component('idle:segment', 0), skillTitle: '空闲', skillId: 'idle',
      durationMs: 0, delayMs: 1000,
    });
    const result = simulateRotation({
      segments: [idle, idle, idle, idle, idle], actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 1000)] }],
      maxMs: 5000, collectRows: true,
    });
    expect(result.rows).toHaveLength(5);
    expect(result.rows.map(row => row.index)).toEqual([0, 1, 2, 3, 4]);
    expect(result.rows.map(row => row.endMs)).toEqual([1000, 2000, 3000, 4000, 5000]);
    expect(result.actions).toBe(5);
  });

  it('空闲段只占用时间不造成伤害；没有狂暴配置的敌人不会自动进入狂暴', () => {
    const idle = segment('idle', {
      actor: -1, source: 'idle', componentKey: 'idle:segment',
      component: component('idle:segment', 0), skillTitle: '空闲', skillId: 'idle',
      durationMs: 0, delayMs: 1000,
    });
    const result = simulateRotation({
      segments: [idle, segment('a', { durationMs: 1000 })], actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 2000)] }],
    });
    expect(result.rows[0].actorName).toBe('空闲');
    expect(result.rows[0].damage).toBe(0);
    expect(result.rows[1].startMs).toBe(1000);
    expect(result.rows[1].damage).toBe(1000);
    expect(result.rows[1].enemies[0].enraged).toBe(false);
  });

  it('狂暴阶段按解包血条权重触发，不按固定 50% 生命值', () => {
    const result = simulateRotation({
      segments: [0, 1, 2].map(index => segment(`a${index}`, { component: component(`a${index}`, 25), durationMs: 1000 })),
      actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('triple', 1000)] }],
    });
    expect(result.rows[0].enemies[0].enraged).toBe(false);
    expect(result.rows[1].enemies[0].enraged).toBe(true);
    expect(result.rows[1].enemies[0].barIndex).toBe(1);
    expect(result.rows[1].enemies[0].barCount).toBe(3);
    expect(result.rows[1].enemies[0].enrageName).toBe('狂暴 · 第 2 阶段');
    expect(result.rows[2].enemies[0].barIndex).toBe(2);
    expect(result.rows[2].enemies[0].enrageName).toBe('狂暴 · 第 3 阶段');
  });

  it('敌人包固定狂暴特性在战斗开始时生效', () => {
    const result = simulateRotation({
      segments: [segment('a', { durationMs: 1000 })], actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('fixed', 1000)] }],
    });
    expect(result.rows[0].enemies[0].enraged).toBe(true);
    expect(result.rows[0].enemies[0].enrageName).toBe('狂暴（固定特性）');
    expect(result.finalEnemies[0].barCount).toBe(1);
  });

  it('灵蝶第二管血的自定义减伤从跨线后的下一击结算，逐目标计时且到期不重开', () => {
    const profile = { hpBars: [1, 1], rageStages: [{ id: 'bar-1', name: '狂暴', description: '', trigger: 'bar' as const, barIndex: 1, temporaryReduction: true }] };
    const input = {
      actors, data: { ...data, enemyPhases: { butterfly: profile } },
      waves: [{ id: 'w', name: '首领', gapMs: 0, enemies: [enemy('butterfly', 6000), enemy('other', 9000)] }],
      segments: [segment('a', { targets: 2, durationMs: 4000, component: component('a', 100, 4) }),
        segment('b', { targets: 2, durationMs: 1999 }), segment('c', { targets: 2, durationMs: 1 })],
    };
    const without = simulateRotation({ ...input, effects: [] });
    expect(without.rows[2].enemies[0]).toMatchObject({ rageTriggered: true, barIndex: 1 });
    expect(without.rows[4].enemies[0].enraged).toBe(false);
    expect(without.rows[3].damage).toBe(2000);
    const effects = [{ id: 'custom', name: '测试减伤', scope: 'enemy' as const, kind: 'butterflyReduction' as const, value: 75, stacks: 1, durationMs: 2000 }];
    const result = simulateRotation({ ...input, effects });
    expect(result.rows.map(row => row.damage)).toEqual([2000, 2000, 2000, 1250, 1250, 2000]);
    expect(result.rows[2].enemies[0]).toMatchObject({ enraged: true, rageRemainingMs: 2000 });
    expect(result.rows[3].calculations?.[0].rageReduction).toBe(75);
    expect(result.rows[3].calculations?.[1].rageReduction).toBeUndefined();
    expect(result.rows[4].enemies[0].rageRemainingMs).toBe(1);
    expect(result.rows[5].enemies[0].enraged).toBe(false);
    expect(result.rows[0].buffs).toHaveLength(0);
    expect(simulateRotation({ ...input, effects, collectRows: false }).totalDamage).toBe(result.totalDamage);
  });

  it('固定六段的两次低伤前置不会被高伤前缀挤掉，与全部720种顺序一致',async()=>{
    const give=segment('give',{durationMs:50,skillId:'give',produce:{冰:1},component:component('give',1)});
    const spend=segment('spend',{durationMs:50,skillId:'spend',consume:{冰:2},component:component('spend',500)});
    const attacks=Array.from({length:3},(_,i)=>segment(`hit${i}`,{durationMs:100,component:component(`hit${i}`,90+i)}));
    const segments=[...attacks,give,{...give,id:'again'},spend];
    const input={actors,data,effects:[],waves:[{id:'wave',name:'测试',gapMs:0,enemies:[enemy('e',5000)]}],strict:true};
    function orders(pool:RotationSegment[]):RotationSegment[][]{
      return pool.length?pool.flatMap((s,i)=>orders(pool.filter((_,j)=>i!==j)).map(rest=>[s,...rest])):[[]];
    }
    const all=orders(segments).map(order=>simulateRotation({...input,segments:order}));
    expect(all).toHaveLength(720);
    const best=await solveRotation({...input,segments,beamWidth:8,maxResults:1});
    expect(best.solutions[0].killTimeMs).toBe(Math.min(...all.filter(t=>t.killed).map(t=>t.killTimeMs)));
    expect(best.solutions[0].order.slice(0,2).sort()).toEqual(['again','give']);
    expect(best.solutions[0].order[2]).toBe('spend');
  });

  it('排轴搜索按最短击杀时间排序并返回不同排列', async () => {
    const result = await solveRotation({
      segments: [
        segment('a', { component: component('a', 50), durationMs: 1000 }),
        segment('b', { component: component('b', 200), durationMs: 100 }),
      ],
      actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 2000)] }],
      beamWidth: 8, maxResults: 50,
    });
    expect(result.solutions).toHaveLength(2);
    expect(result.solutions[0].order).toEqual(['b', 'a']);
    expect(result.solutions[0].killTimeMs).toBe(100);
    expect(result.solutions[1].killTimeMs).toBe(1100);
    expect(result.solutions[0].rank).toBe(1);
  });

  it('默认按 10 分钟时限结算，不在时限后继续执行', () => {
    const result = simulateRotation({
      segments: Array.from({ length: 600 }, (_, index) => segment(`a${index}`, {
        component: component(`a${index}`, 10), durationMs: 1000,
      })),
      actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 1_000_000)] }],
      collectRows: false,
    });
    expect(result.killed).toBe(false);
    expect(result.actions).toBe(600);
    expect(result.killTimeMs).toBe(600_000);
    expect(result.totalDamage).toBe(60_000);
    expect(result.invalidReason).toContain('10 分钟时限');
    expect(result.finalEnemies[0].hp).toBe(940_000);
  });

  it('时限之后才完成的动作不计入伤害', () => {
    const result = simulateRotation({
      segments: [segment('a', { component: component('a', 100), durationMs: 1000 }), segment('a', { component: component('a', 100), durationMs: 1000 })],
      actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 5000)] }],
      maxMs: 1500,
    });
    expect(result.killed).toBe(false);
    expect(result.rows).toHaveLength(1);
    expect(result.totalDamage).toBe(1000);
    expect(result.killTimeMs).toBe(1500);
    expect(result.invalidReason).toContain('时限');
  });

  it('手动排轴搜索的完整结算默认使用 10 分钟时限', async () => {
    const result = await solveRotation({
      segments: [segment('a', { component: component('a', 10), durationMs: 1000 })],
      actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 4500)] }],
    });
    expect(result.solutions).toHaveLength(1);
    expect(result.solutions[0].killed).toBe(false);
    expect(result.solutions[0].killTimeMs).toBe(1000);
    expect(result.solutions[0].totalDamage).toBe(100);
  });

  it('静态装备/牵绊面板增益计入伤害并在详情列出', () => {
    const baseActor: RotationActorBuild = { ...actors[0] };
    const buffActor: RotationActorBuild = {
      ...actors[0],
      buffs: buffSetup(actors[0].panel, {
        static: [{ id: 'gear-atk', owner: 0, name: '套装 · 攻击提高', scope: 'self', attributes: { '1001': 5000 } }],
      }),
    };
    const wave = [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 100000)] }];
    const plain = simulateRotation({ segments: [segment('a', { component: component('a', 100), durationMs: 1000 })], actors: [baseActor], effects: [], data, waves: wave });
    const buffed = simulateRotation({ segments: [segment('a', { component: component('a', 100), durationMs: 1000 })], actors: [buffActor], effects: [], data, waves: wave });
    expect(buffed.rows[0].damage).toBeGreaterThan(plain.rows[0].damage);
    expect(buffed.rows[0].damage / plain.rows[0].damage).toBeCloseTo(1.5, 2);
    expect(buffed.rows[0].buffs.map(item => item.name)).toContain('套装 · 攻击提高');
  });

  it('队友命中后触发的全队增益作用于后续命中，并按持续时间过期', () => {
    const panel = actors[0].panel;
    const caster: RotationActorBuild = {
      ...actors[0],
      buffs: buffSetup(panel, {
        triggers: [{
          trigger: { on: 'hit', action: '普攻', skillId: 's1' },
          buff: { id: 'team-atk', owner: 0, name: '队友 · 全队攻击提高', scope: 'party', attributes: { '1001': 5000 }, durationMs: 4000, maxStacks: 1, stackMode: 'refresh' },
        }],
      }),
    };
    const ally: RotationActorBuild = { ...actors[0], index: 1, name: '队友', buffs: buffSetup(panel) };
    const result = simulateRotation({
      segments: [
        segment('a', { actor: 0, skillId: 's1', kind: '普攻', component: component('a', 100), durationMs: 500 }),
        segment('b', { id: 'b', actor: 1, skillId: 's2', kind: '普攻', panel, component: component('b', 100), durationMs: 500 }),
        segment('c', { id: 'c', actor: 1, skillId: 's3', kind: '普攻', panel, component: component('c', 100), durationMs: 500, delayMs: 4000 }),
      ],
      actors: [caster, ally], effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 1_000_000)] }],
    });
    expect(result.rows).toHaveLength(3);
    expect(result.rows[0].damage).toBeGreaterThan(0);
    expect(result.rows[1].damage / result.rows[0].damage).toBeCloseTo(1.5, 2);
    expect(result.rows[1].buffs.map(item => item.name)).toContain('队友 · 全队攻击提高');
    expect(result.rows[1].buffs.find(item => item.name === '队友 · 全队攻击提高')?.remainingMs).toBe(3250);
    expect(result.rows[2].damage).toBe(result.rows[0].damage);
    expect(result.rows[2].buffs).toHaveLength(0);
  });

  it('敌方减益/易伤作用于全队后续命中，装备套装事件程序随状态生效并可克隆', () => {
    const panel = actors[0].panel;
    const squad: RotationActorBuild = {
      ...actors[0],
      buffs: buffSetup(panel, {
        program: {
          triggers: [{
            id: 'set:cast', on: { kind: 'cast', actor: 'main', action: '星鸣技' },
            actions: [{ grant: { id: 'set:status', max: 1, mode: 'refresh', seconds: 10 }, amount: 1 }],
          }],
          bonuses: [
            { source: { id: '19998299', label: '测试套装', level: 4, text: '全队攻击提高' }, status: 'set:status', attributes: { '1001': 5000 }, recipient: 'party' },
            { source: { id: '19998298', label: '测试易伤', level: 4, text: '敌方易伤' }, status: 'set:status', vulnerability: 20, recipient: 'party' },
          ],
        },
      }),
    };
    const ally: RotationActorBuild = { ...actors[0], index: 1, name: '队友', buffs: buffSetup(panel) };
    const input = {
      segments: [
        segment('a', { actor: 0, skillId: 'echo', kind: '星鸣技', component: component('a', 100), durationMs: 1000 }),
        segment('b', { id: 'b', actor: 1, skillId: 'hit', kind: '普攻', panel, component: component('b', 100), durationMs: 1000 }),
      ],
      actors: [squad, ally], effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 1_000_000)] }],
    };
    const runner = createRotationRunner(input);
    expect(runner.step(input.segments[0]).ok).toBe(true);
    const clone = runner.clone();
    expect(clone.step(input.segments[1]).ok).toBe(true);
    expect(runner.step(input.segments[1]).ok).toBe(true);
    expect(clone.totalDamage).toBe(runner.totalDamage);
    const result = simulateRotation(input);
    const plain = simulateRotation({ ...input, actors: [{ ...actors[0], index: 0 }, ally] });
    expect(result.rows[0].damage).toBeGreaterThan(plain.rows[0].damage);
    expect(result.rows[1].damage).toBe(result.rows[0].damage);
    expect(result.rows[1].buffs.some(item => item.name.includes('测试套装') && item.description?.includes('全队攻击提高'))).toBe(true);
    expect(result.rows[1].buffs.some(item => item.name.includes('测试易伤'))).toBe(true);
    expect(result.rows[1].buffs.find(item => item.name.includes('测试套装'))?.remainingMs).toBe(8750);
  });

  it('自动搜索克隆事件状态后仍保留施放触发的装备增益', async () => {
    const panel = actors[0].panel;
    const actor: RotationActorBuild = {
      ...actors[0],
      buffs: buffSetup(panel, {
        program: {
          triggers: [{ id: 't', on: { kind: 'cast', actor: 'main', action: '星鸣技' }, actions: [{ grant: { id: 's', max: 1, mode: 'refresh', seconds: 20 }, amount: 1 }] }],
          bonuses: [{ source: { id: 'test-set', label: '测试套装', level: 4, text: '' }, status: 's', attributes: { '1001': 5000 } }],
        },
      }),
    };
    const result = await solveRotation({
      segments: [], auto: true,
      actions: [
        segment('a', { skillId: 'echo', kind: '星鸣技', component: component('a', 10), durationMs: 100, cooldownMs: 5000 }),
        segment('b', { skillId: 'hit', kind: '普攻', component: component('b', 100), durationMs: 1000 }),
      ],
      actors: [actor], effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 1400)] }],
      beamWidth: 4, maxResults: 4,
    });
    const first = result.solutions[0];
    expect(first.order[0]).toBe('a');
    expect(first.killed).toBe(true);
    expect(first.totalDamage).toBe(1400);
    expect(first.killTimeMs).toBe(1100);
  });

  it('查看计算过程的归因包含生效中的增益来源，并与伤害倍率一致', () => {
    const baseActor: RotationActorBuild = { ...actors[0], buffs: buffSetup(actors[0].panel) };
    const buffActor: RotationActorBuild = {
      ...actors[0],
      buffs: buffSetup(actors[0].panel, {
        static: [
          { id: 'gear-atk', owner: 0, name: '套装 · 攻击提高', scope: 'self', attributes: { '1001': 5000 } },
          { id: 'vuln', owner: 0, name: '测试易伤', scope: 'enemy', mods: { vulnerability: 20 } },
        ],
      }),
    };
    const attributes = [
      { id: '1', name: '攻击', ratio: false, baseId: '1', groupType: 1, section: 1, order: 1 },
      { id: '1001', name: '攻击%', ratio: true, baseId: '1', groupType: 2, section: 1, order: 2 },
    ] as LoadoutData['attributes'];
    const wave = [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 100000)] }];
    const plain = simulateRotation({
      segments: [segment('a', { component: component('a', 100), durationMs: 1000 })],
      actors: [baseActor], effects: [], data, attributes, waves: wave,
    });
    const buffed = simulateRotation({
      segments: [segment('a', { component: component('a', 100), durationMs: 1000 })],
      actors: [buffActor], effects: [], data, attributes, waves: wave,
    });
    expect(buffed.rows[0].damage).toBeGreaterThan(plain.rows[0].damage);
    const calc = buffed.rows[0].calculations![0];
    expect(Object.getOwnPropertyDescriptor(calc,'explanation')?.get).toBeDefined();
    const explanation = calc.explanation;
    expect(calc.explanation).toBe(explanation);
    expect(explanation).toBeDefined();
    expect(explanation?.base.some(part => part.label.includes('套装 · 攻击提高'))).toBe(true);
    expect(explanation?.vulnerability.some(part => part.label === '测试易伤' && part.value === 20)).toBe(true);
    expect(buffed.rows[0].damage / plain.rows[0].damage).toBeCloseTo(1.5 * 1.2, 3);
    expect(plain.rows[0].calculations?.[0]?.explanation?.vulnerability).toHaveLength(0);
  });

  const timed = (heroId: string, grade = 0) => ({
    actors: [{ ...actors[0], heroId, grade, energyInitial: 100, skills: { starSkillId: `${heroId}12`, ultSkillId: `${heroId}13` } }],
    effects: [], data, waves: [{ id: 'w', name: '第一波', gapMs: 0, enemies: [enemy('e', 1_000_000)] }],
  });
  const starCast = (heroId: string, cooldownMs = 24000) => segment('star', { kind: '星鸣技', skillId: `${heroId}12`, cooldownMs });
  const idle = (delayMs: number) => segment('idle', { source: 'idle', actor: -1, delayMs });

  it('末音、璐璐卡、寒悠悠按格独立冷却，多击只用一次，空闲后回满', () => {
    for (const [id, grade, cd] of [['109001', 0, 15000], ['108002', 0, 24000], ['101003', 2, 24000]] as const) {
      const s = { ...starCast(id, cd), component: component('echo', 100, 3) };
      const { rows } = simulateRotation({ ...timed(id, grade), segments: [s, s, s, idle(cd)] });
      expect(rows.map(r => r.startMs)).toEqual([0, 0, 0, 1000, 1000, 1000, cd, cd, cd, cd + 1000]);
      expect(rows.map(r => r.skillStates![0].starCharges)).toEqual([1, 1, 1, 0, 0, 0, 1, 1, 1, 2]);
      expect(rows[5].skillStates![0].starRemainingMs).toBe(cd - 2000);
    }
    const s = starCast('101003');
    expect(simulateRotation({ ...timed('101003', 1), segments: [s, s] }).rows[1].startMs).toBe(24000);
  });

  it('艾妮丝定弦、通用与星鸣减冷却只影响本人星鸣，命中覆盖后仍保留四分之一', () => {
    const input = timed('112002', 1);
    const s = starCast('112002');
    input.actors[0].panel = { ...actors[0].panel, 115: 1000, 118: 250 };
    const pet = segment('pet', { source: 'pet', skillId: 'pet', cooldownMs: 24000 });
    expect(simulateRotation({ ...input, segments: [s, s, pet, pet] }).rows.map(r => r.startMs)).toEqual([0, 17160, 18160, 42160]);
    input.actors[0].panel['115'] = 9000;
    const conditional = { ...s, cooldownMs: 3000, hitCooldownMs: 18000 };
    expect(simulateRotation({ ...input, segments: [conditional, s] }).rows[1].startMs).toBe(4500);
  });

  it('末音星决刷新两格和星携，搜索分支互不污染，三次连放与回放计时相同', async () => {
    const input = timed('109001');
    const s = starCast('109001', 15000);
    const enter = segment('enter', { skillId: '10900121', kind: '星携技', cooldownMs: 24000 });
    const ult = segment('ult', { skillId: '10900113', kind: '星决技', energyCost: 100 });
    const runner = createRotationRunner({ ...input, segments: [] });
    for (const part of [enter, s, s]) runner.step(part);
    const fork = runner.clone();
    for (const part of [ult, s, s, enter]) fork.step(part);
    expect(fork.finish().rows[3].skillStates![0].starCharges).toBe(2);
    expect(fork.timeMs).toBe(7000);
    runner.step(s);
    expect(runner.timeMs).toBe(17000);
    runner.step(enter);
    expect(runner.timeMs).toBe(25000);
    input.waves[0].enemies = [enemy('e', 3000)];
    const { solutions } = await solveRotation({ ...input, auto: true, segments: [], actions: [s], maxMs: 16000 });
    expect(solutions[0]).toMatchObject({ killed: true, killTimeMs: 16000, order: ['star', 'star', 'star'] });
    expect(simulateRotation({ ...input, segments: solutions[0].segments }).killTimeMs).toBe(16000);
  });

  it('阿比超限只减已用充能，15秒内不重复，队友两格同减且不影响其他分支', () => {
    const input = timed('107003', 2);
    input.actors.push({ ...timed('109001').actors[0], index: 1 });
    const s = { ...starCast('109001', 15000), actor: 1 };
    const paid = segment('paid', { skillId: '10700301', consume: { 风: 1 }, component: component('hit', 40, 3, { type: 'overload' }) });
    const gain = segment('gain', { produce: { 风: 3 } });
    const runner = createRotationRunner({ ...input, segments: [] });
    for (const a of [gain, s, s]) runner.step(a);
    const fork = runner.clone();
    for (const a of [paid, paid, s, s]) fork.step(a);
    expect(fork.finish().rows.slice(-2).map(r => r.startMs)).toEqual([13250, 14250]);
    runner.step(s);
    expect(runner.finish().rows.at(-1)?.startMs).toBe(16250);
    const before = simulateRotation({ ...input, segments: [gain, paid, s, s, paid, s] });
    expect(before.rows.at(-1)?.startMs).toBe(17250);
  });

  it('星临者周期在起手前才能支付，跳过动作不预支，星决首击只恢复一次', () => {
    const input = timed('199001', 6);
    input.actors[0].energyInitial = 98;
    const ult = segment('ult', { skillId: '19900113', kind: '星决技', energyCost: 100,
      component: component('ult', 100, 2, { nativeElementId: 199001071 }) });
    const { rows } = simulateRotation({ ...input, segments: [{ ...ult, delayMs: 4999 }, { ...ult, delayMs: 5000 }, idle(4000)] });
    expect(rows[0].skipped).toContain('98/100');
    expect(rows.map(r => r.energy[0].hero)).toEqual([98, 5, 5, 7]);
    expect(rows.map(r => r.startMs)).toEqual([0, 5000, 5000, 6000]);
    const full = timed('199001', 2);
    const after = simulateRotation({ ...full, segments: [{ ...ult, delayMs: 4999 }] });
    expect(after.rows[0].energy[0].hero).toBe(2);
  });

  it('星临者逐击定弦与基础回能分开，换人、波次间隔和中途击杀均按已发生事件结算', () => {
    const input = timed('199001', 2);
    input.actors[0].energyInitial = 0;
    input.actors.push({ ...timed('107002').actors[0], index: 1, energyInitial: 0 });
    input.waves = [{ id: 'w1', name: 'w1', gapMs: 9000, enemies: [enemy('e', 3000)] }, ...input.waves];
    const s = { ...starCast('199001'), component: component('star', 100, 9,
      { nativeSkillId: '19900112', nativeElementId: 199001013, recovery: [2000, 0, 9999] }) };
    const { rows } = simulateRotation({ ...input, segments: [s, segment('other', { actor: 1 }), idle(3750)] });
    expect(rows.map(r => r.energy[0].hero)).toEqual([1.2, 2.2, 3.2, 7.2, 9.2]);
    expect(rows.every(r => r.energy[1].hero === 0)).toBe(true);
  });

  it('阿比星鸣逐击额外恢复合计5点，四定弦20秒限一次，奇波和未命中不触发', () => {
    const input = timed('107003', 4);
    input.actors[0].energyInitial = 0;
    const parts = [107003063, 107003113, 107003153].map((nativeElementId, i) => segment(`p${i}`, {
      skillId: '10700312', component: component(`p${i}`, 100, [5, 1, 3][i], { nativeElementId }) }));
    const s = { ...starCast('107003'), parts };
    const { rows } = simulateRotation({ ...input, segments: [segment('pet', { source: 'pet' }), s,
      segment('hit', { delayMs: 18999, durationMs: 1000 }), segment('hit', { durationMs: 1 })] });
    expect(rows.map(r => r.energy[0].hero)).toEqual([0,15.5,16,16.5,17,17.5,18.5,19,19.5,20,20,35]);
    input.waves[0].enemies = [enemy('e', 8000)];
    expect(simulateRotation({ ...input, segments: [s] }).rows.at(-1)?.energy[0].hero).toBe(19.5);
  });

  it('阿比四定弦按命中重开：搜索对齐第二次回能，不必再等第三次攻击',async()=>{
    const input=timed('107003',4);
    input.actors[0].energyInitial=0;
    input.waves[0].enemies=[enemy('e',9000)];
    const hit=segment('hit',{skillId:'10700301',cooldownMs:19000});
    const ult=segment('ult',{skillId:'10700313',kind:'星决技',energyCost:30,durationMs:100,component:component('ult',900)});
    const runner=createRotationRunner({...input,segments:[]});
    runner.step(hit);
    for(const delayMs of [18999,19000,19001]){
      const fork=runner.clone();
      fork.step({...hit,delayMs});
      expect(fork.step(ult).ok).toBe(delayMs>=19000);
    }
    expect(runner.timeMs).toBe(1000);
    const {solutions}=await solveRotation({...input,segments:[],auto:true,actions:[hit,ult],maxMs:21100});
    expect(solutions[0]).toMatchObject({killed:true,killTimeMs:21100,order:['hit','wait:19000:hit','ult']});
    expect(simulateRotation({...input,segments:solutions[0].segments}).rows.map(r=>r.endMs)).toEqual([1000,21000,21100]);
  });

  it('星馈从重击起手计算三十秒，仅在星携后三秒内保留等待候选',async()=>{
    const effects=[{id:'gift',name:'星馈',kind:'abyss' as const,presetId:'1020004',scope:'team' as const,value:0,stacks:1,durationMs:0}];
    const carry=segment('carry',{kind:'星携技',durationMs:200});
    const heavy=segment('heavy',{kind:'重击',skillId:'heavy',durationMs:300,cooldownMs:29000});
    const ult=segment('ult',{kind:'星决技',skillId:'ult',energyCost:20,component:component('ult',1500),durationMs:100});
    const input={actors,effects,data,waves:[{id:'w',name:'一',gapMs:0,enemies:[enemy('e',12000)]}],segments:[],maxMs:30600};
    const runner=createRotationRunner(input);
    runner.step(carry);runner.step(heavy);
    expect(runner.triggerBoundary(0,'starGift')).toBeUndefined();
    for(const delayMs of [26499,26500]){
      const fork=runner.clone();fork.step({...carry,delayMs});
      expect(fork.triggerBoundary(0,'starGift')).toBe(delayMs===26500?30200:undefined);
    }
    const best=(await solveRotation({...input,auto:true,actions:[{...carry,cooldownMs:28000},heavy,ult]})).solutions[0];
    expect(best).toMatchObject({killed:true,killTimeMs:30600,order:['carry','heavy','carry','wait:2000:heavy','ult']});
  });

  it('夏儿重击第二型回能和减秒同步限时，诺诺只在第三段蓄力减秒', () => {
    const input = timed('109002', 4);
    input.actors[0].energyInitial = 0;
    const heavy = (block: string) => segment('heavy', { kind: '重击', component: component('h', 100, 2, { block }) });
    const spear = heavy('10900201:3');
    const sixth = segment('sixth', { component: component('sixth', 100, 1, { nativeElementId: 109002326 }) });
    const { rows } = simulateRotation({ ...input, segments: [starCast('109002'), heavy('10900201:2'), spear, spear, sixth, spear, idle(6000), sixth, spear] });
    expect(rows[5].skipped).toContain('勇毅');
    expect(rows.map(r => r.energy[0].hero)).toEqual([0, 0, 0, 3, 3, 3, 3, 3, 3, 3, 3, 6, 6]);
    expect(rows.at(-1)?.skillStates![0].starRemainingMs).toBe(9000);
    const nono = simulateRotation({ ...timed('199003', 4), segments: [starCast('199003'), heavy('19900301:charge:2'), heavy('19900301:charge:3')] });
    expect(nono.rows.at(-1)?.skillStates![0].starRemainingMs).toBe(20000);
  });

  it('末音星鸣追击和星临者突刺只接一次，不重开冷却也不消耗另一格', () => {
    for (const hero of ['109001', '199001']) {
      const echo = { ...starCast(hero), component: component('echo', 100, 1, { block: `${hero}12:0` }) };
      const follow = { ...echo, kind: hero === '109001' ? '追击' : '突刺',
        component: component(`${hero}12:1`, 100, 1, hero === '109001' ? { nativeElementId: 109001302 } : {}) };
      const { rows } = simulateRotation({ ...timed(hero), segments: [follow, echo, follow, follow, echo] });
      expect(rows.map(r => !!r.skipped)).toEqual([true, false, false, true, false]);
      expect(rows[2].startMs).toBe(1000);
      expect(rows[4].startMs).toBe(hero === '109001' ? 2000 : 24000);
    }
  });

  it('枫糖在连击期间先施放星鸣第一段，第二段仅开放十秒且不再扣充能', () => {
    const first = { ...starCast('199008'), component: component('19900812:cast', 0, 0, { castOnly: true }) };
    const second = { ...first, component: component('19900812:0', 100, 1, { castGroup: '19900812:follow' }) };
    const runner = createRotationRunner({ ...timed('199008'), segments: [] });
    runner.step(segment('heavy', { kind: '重击' }));
    runner.step(first);
    const late = runner.clone();
    late.step(idle(10000));
    expect(late.step(second).ok).toBe(false);
    expect(runner.step(second).ok).toBe(true);
    expect(runner.timeMs).toBe(3000);
    expect(runner.step(second).ok).toBe(false);
    expect(runner.finish().rows.at(-1)?.skillStates![0].starRemainingMs).toBe(22000);
  });

  it('派生重击需实际前置，不能独立复读；自动求解与手动重放使用相同许可', async () => {
    const input = timed('107003');
    input.actors[0].energyInitial = 0;
    const echo = starCast('107003');
    const heavy = segment('heavy', { skillId: '10700301', kind: '重击', component: component('10700301:2', 200) });
    const rows = simulateRotation({ ...input, segments: [heavy, echo, heavy, heavy] }).rows;
    expect(rows.map(r => r.damage)).toEqual([0, 1000, 2000, 0]);
    expect(rows.at(-1)?.energy[0].hero).toBe(3);
    input.waves[0].enemies = [enemy('e', 3000)];
    const result = await solveRotation({ ...input, segments: [], actions: [heavy, echo], auto: true, maxMs: 2000 });
    expect(result.solutions[0].order).toEqual(['star', 'heavy']);
    expect(simulateRotation({ ...input, segments: result.solutions[0].segments }).killTimeMs).toBe(2000);
  });

  it('米蒂的周期按到点全队恢复，重放刷新、分支复制和施放内部延迟不重复计入', () => {
    const input = timed('108003');
    input.actors[0].energyInitial = 0;
    input.actors.push({ ...timed('107002').actors[0], index: 1, energyInitial: 0 });
    const runner = createRotationRunner({ ...input, segments: [] });
    const s = { ...starCast('108003', 0), parts: [segment('one'), segment('two', { delayMs: 3000 })] };
    runner.step(s);
    const fork = runner.clone();
    fork.step(s);
    fork.step(idle(20000));
    runner.step(idle(20000));
    expect(fork.finish().rows.map(r => r.energy[1].hero)).toEqual([0, 3, 4, 7, 14]);
    expect(runner.finish().rows.map(r => r.energy[0].hero)).toEqual([0, 3, 10]);
  });

  it('受疗套装只刷新实际接受治疗的成员，屋嘟娃娃击杀自疗不能给队友续期',()=>{
    const program=compileAxisEffects([{id:'19998221',level:4,label:'愈伤的慈悲',text:''},{id:'1900880',level:5,label:'屋嘟娃娃',text:''}]);
    const main={...actors[0],heroId:'112002',buffs:buffSetup(actors[0].panel,{program})};
    const ally={...actors[0],index:1,buffs:buffSetup(actors[0].panel)};
    const input={actors:[main,ally],data,effects:[],waves:[{id:'w',name:'一',gapMs:0,enemies:[enemy('e',1),enemy('e',1e6)]}]};
    const self=segment('kill'),allyHit=segment('ally',{actor:1});
    const own=simulateRotation({...input,segments:[self,allyHit,self]});
    expect(own.rows.map(r=>r.damage)).toEqual([1,1000,1150]);
    const party=segment('heal',{skillId:'11200212',kind:'星鸣技',component:component('heal',0,0,{castOnly:true})});
    const result=simulateRotation({...input,segments:[party,{...self,delayMs:24000},allyHit,{...allyHit,delayMs:3750},self]});
    expect(result.rows.map(r=>r.timeMs)).toEqual([1000,26000,27250,32000,33250]);
    expect(result.rows.map(r=>r.buffs.find(b=>b.name==='愈伤的慈悲')?.remainingMs)).toEqual([30000,5000,3750,undefined,22750]);
    expect(result.rows.slice(2).map(r=>r.damage)).toEqual([1150,1000,1150]);
  });

  it('奇波与召唤物不代携带者触发击杀和破架势，奇波付款也不触发角色消费灵子',()=>{
    const program=compileAxisEffects(['1901060','1900880','19998221','1901160'].map(id=>({id,level:id==='19998221'?4:5,label:id,text:''})));
    const main={...actors[0],buffs:buffSetup(actors[0].panel,{program})};
    const run=(hit:RotationSegment)=>simulateRotation({actors:[main],data,effects:[],segments:[segment('gain',{produce:{雷:1},component:component('gain',0,0,{castOnly:true})}),hit,segment('probe')],
      waves:[{id:'w',name:'第一波',gapMs:0,enemies:[enemy('e',1),enemy('b',1e6,{toughness:10,toughnessMax:10})]}]}).rows.at(-1)!;
    const hit=segment('hit',{targets:2,component:component('hit',100,1,{nativeElementId:99})});
    for(const action of [{...hit,source:'pet' as const,consume:{雷:1}},{...hit,component:{...hit.component,summon:true}}]) {
      const row=run(action);
      expect(row.enemies.map(e=>[e.alive,e.broken])).toEqual([[false,false],[true,true]]);
      expect(row.buffs).toEqual([]);
    }
    expect(run({...hit,consume:{雷:1}}).buffs.map(b=>b.name).sort()).toEqual(['1901060','1901160','19998221']);
  });

  it('耕种之时离场盾只由接手的在场携带者触发攀高，后台第三人不能抢占或续期',()=>{
    const gear=(index:number,id:string,level:number)=>({...actors[0],index,buffs:buffSetup(actors[0].panel,{
      program:compileAxisEffects([{id,level,label:`槽位${index}`,text:''}])})});
    const leave=segment('leave',{kind:'星携技',skillId:'10800222',component:component('leave',0,0,{castOnly:true})});
    const main={...gear(0,'1900780',1),carries:[{phase:'leave' as const,segment:leave}]};
    const next=segment('next',{actor:1});
    const result=simulateRotation({...timed('108002'),actors:[main,gear(1,'1900740',1),gear(2,'1900740',5)],segments:[next,segment('third',{actor:2})]});
    expect(result.rows.slice(-2).map(r=>r.buffs.map(b=>b.name))).toEqual([['槽位1'],['槽位1']]);
    expect(result.rows.slice(-2).map(r=>r.damage)).toEqual([1100,1100]);
  });

  it('同款灵子各自计时、同状态只取较强者，到期后恢复弱来源，切换顺序不改变取值',()=>{
    const member=(index:number,level:number)=>({...actors[0],index,buffs:buffSetup(actors[0].panel,{program:compileAxisEffects([
      {id:'1900960',level,label:`未来之星${level}`,text:''}])})});
    const a=starCast('108003',0),b={...a,actor:1};
    const hit=segment('hit',{actor:1});
    const input={...timed('108003'),actors:[member(0,5),member(1,1)],segments:[a,b,{...hit,delayMs:12750},{...hit,delayMs:250}]};
    const result=simulateRotation(input);
    expect(result.rows.map(r=>r.timeMs)).toEqual([1000,2250,16000,17250]);
    expect(result.rows.map(r=>r.damage)).toEqual([1108,1108,1054,1000]);
    expect(result.rows[1].buffs.filter(b=>b.name.includes('未来之星'))).toHaveLength(1);
    expect(result.rows[2].buffs[0]).toMatchObject({name:'未来之星1',remainingMs:1250});
    expect(simulateRotation({...input,actors:[member(0,1),member(1,5)]}).rows.map(r=>r.damage)).toEqual([1054,1108,1108,1000]);
  });

  it('入场装备从首次切入起算，重复切入分别遵守冷却，后台入战效果不被重开',()=>{
    const sources=['1900920','1901180','19998203','19998207','1022','1023','1901100'].map(id=>({id,level:id.startsWith('1999')?4:5,label:id,text:''}));
    const main=actors[0];
    const ally={...main,index:1,buffs:buffSetup(main.panel,{program:compileAxisEffects(sources)})};
    const next=segment('next',{actor:1,durationMs:500});
    const back=segment('back',{durationMs:500});
    const runner=createRotationRunner({...timed('108002'),actors:[main,ally],segments:[]});
    runner.step(idle(32000));
    runner.step(next);
    const fork=runner.clone();
    runner.step(back);
    runner.step(next);
    fork.step(back);
    fork.step(idle(10500));
    fork.step(next);
    const remaining=(row:ReturnType<typeof runner.finish>['rows'][number],id:string)=>row.buffs.find(b=>b.name.startsWith(id))?.remainingMs;
    const rows=runner.finish().rows;
    expect(rows[1].timeMs).toBe(32750);
    expect(sources.map(s=>remaining(rows[1],s.id))).toEqual([7500,14500,29500,29500,14500,14500,null]);
    expect(rows[1].buffs.find(b=>b.name.startsWith('1901100'))?.stacks).toBe(5);
    expect(remaining(rows[3],'1900920')).toBe(7500);
    expect(remaining(rows[3],'1901180')).toBe(13000);
    expect(remaining(fork.finish().rows.at(-1)!,'1901180')).toBe(14500);
  });

  it('动作途中穿插的持续伤害能看到起手扣费和充能占用，后续命中再覆盖基础冷却',()=>{
    const rule={skillId:'test',options:{火:1},choice:true,partial:false,perMark:false};
    const body=segment('body',{produce:{火:1},component:component('body',100,1,{directCost:rule})});
    const pay=segment('pay',{consume:{火:1},component:component('test:mark:火',40,1,{type:'overload',element:'火',mark:rule})});
    const cast=segment('cast',{parts:[body,pay]});
    const star={...starCast('107001',3000),hitCooldownMs:18000,durationMs:1500};
    const ult=segment('ult',{kind:'星决技',skillId:'10700113',energyCost:100,durationMs:1250,cooldownMs:20000});
    const {rows}=simulateRotation({...timed('107001'),segments:[cast,star,ult]});
    expect(rows.find(r=>r.timeMs===2000)?.skillStates![0].starRemainingMs).toBe(2000);
    expect(rows.find(r=>r.timeMs===2500)?.skillStates![0].starRemainingMs).toBe(16500);
    const during=rows.find(r=>r.timeMs===3000)!;
    expect(during.skillStates![0].ultRemainingMs).toBe(19500);
    expect(during.energy[0].hero).toBe(0);
    const twin=simulateRotation({...timed('101003',2),segments:[cast,{...starCast('101003',24000),durationMs:1500}]});
    expect(twin.rows.find(r=>r.timeMs===2000)?.skillStates![0].starCharges).toBe(1);
  });

  it('璐璐卡离场后在队友行前等待和等冷却期间，治疗回能可以支付队友星决',async()=>{
    const carry=segment('carry',{kind:'星携技',skillId:'10800222',cooldownMs:24000,component:component('carry',0,0,{castOnly:true})});
    const main:RotationActorBuild={...actors[0],heroId:'108002',grade:4,carries:[{phase:'leave',segment:carry}]};
    const ally={...actors[0],index:1,heroId:'107003',energyInitial:95};
    const ult=segment('ult',{actor:1,skillId:'10700313',kind:'星决技',energyCost:100,delayMs:2000});
    const input={...timed('108002'),actors:[main,ally],strict:true};
    const ready=simulateRotation({...input,segments:[ult]});
    expect(ready.completed).toBe(true);
    expect(ready.rows.map(r=>[r.timeMs,r.energy[0].hero,r.energy[1].hero])).toEqual([[1250,0,95],[4250,1,0]]);
    expect(simulateRotation({...input,segments:[{...ult,delayMs:1999}]}).completed).toBe(false);
    const solved=await solveRotation({...input,segments:[],auto:true,maxMs:4250,actions:[{...ult,delayMs:0}]});
    expect(solved.solutions[0]).toMatchObject({order:['wait:2000:ult'],killTimeMs:4250,totalDamage:ready.totalDamage});
    const echo={...starCast('107003',5000),actor:1};
    const waiting=simulateRotation({...input,actors:[main,{...ally,energyInitial:0}],segments:[echo,segment('back'),echo]});
    expect(waiting.rows.at(-1)?.energy[1].hero).toBe(10);
  });

  it('璐璐卡离场治疗给当前主控回5点，自身回1点；涂山小玉结缘只回本人', () => {
    const input = timed('108002', 4);
    input.actors[0].energyInitial = 0;
    const carry = segment('leave', { kind: '星携技', skillId: '10800222', component: component('carry', 0, 0, { castOnly: true }) });
    const ally = { ...timed('101010', 4).actors[0], index: 1 };
    const ult = segment('ult', { actor: 1, kind: '星决技', skillId: '10101013', energyCost: 100 });
    const { rows } = simulateRotation({ ...input, actors: [{ ...input.actors[0], carries: [{ phase: 'leave', segment: carry }] }, ally],
      segments: [ult, idle(999), idle(1), idle(20000)] });
    expect(rows.map(r => r.energy[0].hero)).toEqual([0, 0, 0, 1, 6]);
    expect(rows.map(r => r.energy[1].hero)).toEqual([100, 0, 0, 8, 60]);
  });

  it('末音持雷重击逐击回能，艾妮丝星决超限首次实付才给全队8点', () => {
    const input = timed('109001', 2);
    input.actors[0].energyInitial = 0;
    input.actors.push({ ...timed('112002', 6).actors[0], index: 1 });
    const heavy = segment('heavy', { skillId: '10900101', kind: '重击', component: component('h', 100, 3) });
    const mark = { skillId: '11200213', options: { 光: 1 }, choice: false, partial: false, perMark: false };
    const ult = segment('ult', { actor: 1, skillId: '11200213', kind: '星决技', energyCost: 100,
      parts: [segment('base', { actor: 1, skillId: '11200213', component: component('base', 100, 1, { directCost: mark }) }),
        segment('pay', { actor: 1, skillId: '11200213', component: component('pay', 40, 1, { element: '光', type: 'overload', mark }), consume: { 光: 1 } })] });
    const { rows } = simulateRotation({ ...input, segments: [segment('gain', { produce: { 雷: 1, 光: 1 } }), heavy,
      segment('paid', { consume: { 雷: 1 }, component: component('thunder', 40, 1, { type: 'overload', element: '雷' }) }), ult, idle(20000)] });
    expect(rows.map(r => r.energy[0].hero)).toEqual([0, 1, 2, 3, 6, 7, 15, 15, 24]);
    expect(rows.at(-1)?.energy[1].hero).toBe(18);
    const skipped = simulateRotation({ ...input, segments: [ult] });
    expect(skipped.rows.at(-1)?.energy[1].hero).toBe(1);
  });

  it('星之意志按实际到账属性触发，满印、奇波与多击不重复回能', () => {
    const buffs = buffSetup(actors[0].panel, { energySoul: { id: '1901020', amount: 3.2 } });
    const gain = segment('gain', { produce: { 火: 5 }, component: component('hit', 100, 3) });
    const { rows } = simulateRotation({ ...timed('101014'), actors: [{ ...actors[0], buffs }],
      segments: [gain, gain, segment('pet', { source: 'pet', produce: { 木: 1 } }), segment('double', { produce: { 水: 2, 风: 1 } })] });
    expect(rows.map(r => r.energy[0].hero)).toEqual([3.2, 3.2, 3.2, 3.2, 3.2, 3.2, 3.2, 9.6]);
  });

  it('嘟噜只给实际治疗动作回能，六秒边界重开，星决先付款再恢复', () => {
    const buffs = buffSetup(actors[0].panel, { energySoul: { id: '1901150', amount: 1.6 } });
    const input = timed('112002');
    const ult = segment('ult', { kind: '星决技', skillId: '11200213', energyCost: 100, heals: true });
    const basic = segment('basic', { skillId: '11200201', heals: true });
    const heal = { ...basic, component: component('heal', 100, 2, { nativeElementId: 112002008 }) };
    const { rows } = simulateRotation({ ...input, actors: [{ ...input.actors[0], buffs }],
      segments: [ult, basic, heal, idle(3000), heal] });
    expect(rows.map(r => Math.round(r.energy[0].hero*10))).toEqual([26,26,36,36,46,72,72]);
  });

  it('技能行快照记录星鸣技/星决技/奇波特技剩余冷却与当前能量', () => {
    const actor: RotationActorBuild = {
      ...actors[0],
      energyMax: 100, energyInitial: 100,
      petEnergyMax: 10, petEnergyInitial: 10,
      skills: { starSkillId: 'star', ultSkillId: 'ult', petSkillId: 'pet-skill' },
    };
    const result = simulateRotation({
      segments: [
        segment('s', {
          skillId: 'star', kind: '星鸣技', component: component('s', 100), durationMs: 1000,
          cooldownMs: 3000, hitCooldownMs: 18000,
        }),
        segment('u', {
          skillId: 'ult', kind: '星决技', component: component('u', 100), durationMs: 1000,
          cooldownMs: 0, energyCost: 100, energyPool: 'hero', delayMs: 17000,
        }),
        segment('p', {
          source: 'pet', skillId: 'pet-skill', kind: '特技', component: component('p', 100), durationMs: 1000,
          cooldownMs: 20000, energyCost: 5, energyPool: 'pet',
        }),
      ],
      actors: [actor], effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 10_000_000)] }],
    });
    expect(result.rows).toHaveLength(3);
    const starState = result.rows[0].skillStates?.[0];
    expect(starState?.starSkillId).toBe('star');
    expect(starState?.starRemainingMs).toBeCloseTo(17000, 3);
    expect(starState?.ultRemainingMs).toBe(0);
    // 第二次施放前已等待 17 秒，星鸣技冷却恰好走完。
    expect(result.rows[1].skillStates?.[0]?.starRemainingMs).toBe(0);
    expect(result.rows[1].energy[0].hero).toBe(0);
    expect(result.rows[2].skillStates?.[0]?.petSkillId).toBe('pet-skill');
    expect(result.rows[2].skillStates?.[0]?.petRemainingMs).toBeCloseTo(19000, 3);
    expect(result.rows[2].energy[0].pet).toBe(5);
  });

  it('印记行快照记录本段结算前库存与结算后变化', () => {
    const result = simulateRotation({
      segments: [
        segment('gain', { produce: { 火: 1 } }),
        segment('spend', { consume: { 火: 1 }, produce: { 风: 1 } }),
      ],
      actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 10000)] }],
    });
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0].marksBefore).toEqual({});
    expect(result.rows[0].marks).toMatchObject({ 火: 1 });
    expect(result.rows[1].marksBefore).toMatchObject({ 火: 1 });
    expect(result.rows[1].marks).toMatchObject({ 风: 1 });
    expect(result.rows[1].marks.火 ?? 0).toBe(0);
  });

  it('同页反击和格挡不占用、等待或清除星携冷却；只有星携动作产生治疗脉冲',()=>{
    const shared={skillId:'10800222',cooldownMs:24000,durationMs:250};
    const carry=segment('carry',{...shared,kind:'星携技',component:component('carry',0,0,{castOnly:true,category:'星携技'})});
    const main:RotationActorBuild={...actors[0],heroId:'108002',grade:4,carries:[{phase:'leave',segment:carry}]};
    const ally={...actors[0],index:1,name:'队友'};
    const counter=segment('counter',{...shared,kind:'极限反击'});
    const guard=segment('guard',{...shared,kind:'精准防御'});
    const next=segment('next',{actor:1,durationMs:250});
    const result=simulateRotation({actors:[main,ally],effects:[],data,segments:[counter,next,guard,next,segment('idle',{source:'idle',delayMs:1000})],
      waves:[{id:'w',name:'一',gapMs:0,enemies:[enemy('e',1e6)]}]});
    expect(result.rows.map(r=>[r.segmentId,r.timeMs])).toEqual([['counter',250],['carry',750],['next',1000],['guard',1500],['next',2000],['idle',3000]]);
    expect(result.rows.at(-1)?.energy[0].hero).toBe(1);
    expect(result.rows.at(-1)?.energy[1].hero).toBe(5);
  });

  it('切换角色按离场/入场相别自动触发星携技，并在冷却内不重复触发', () => {
    const carryOf = (actor: number, phase: 'enter' | 'leave', skillId: string, ratio: number): RotationActorBuild['carries'] => [{
      phase,
      segment: segment(skillId, {
        id: `${actor}:${skillId}:carry`, actor, skillId, kind: '星携技',
        component: component(skillId, ratio, 1, { category: '星携技' }),
        skillTitle: phase === 'leave' ? '离场星携' : '入场星携',
        durationMs: 1000, cooldownMs: 24000, hitCooldownMs: 24000,
      }),
    }];
    const main: RotationActorBuild = { ...actors[0], index: 0, name: '主控', carries: carryOf(0, 'leave', 'carry-leave', 50) };
    const ally: RotationActorBuild = {
      ...actors[0], index: 1, name: '队友', carries: carryOf(1, 'enter', 'carry-enter', 100),
    };
    const action = (id: string, actor: number) => segment(id, {
      id: `${actor}:${id}`, actor, skillId: id, component: component(id, 100), durationMs: 1000,
    });
    const result = simulateRotation({
      segments: [action('a0', 0), action('a1', 1), action('a0', 0), action('a1', 1)],
      actors: [main, ally], effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 1_000_000)] }],
    });
    expect(result.rows.map(row => `${row.skillId}@${row.startMs}-${row.endMs}`)).toEqual([
      'a0@0-1000',
      'carry-leave@1250-2250',
      'carry-enter@2250-3250',
      'a1@3250-4250',
      'a0@4500-5500',
      'a1@5750-6750',
    ]);
    expect(result.rows[1].carry).toBe('leave');
    expect(result.rows[2].carry).toBe('enter');
    expect(result.rows[1].damage).toBe(500);
    expect(result.rows[2].damage).toBe(1000);
    expect(result.totalDamage).toBe(5500);
    expect(result.rows.filter(row => row.carry).length).toBe(2);
  });

  it('自动触发的离场/入场星携把 target 传给装备事件规则，增益作用于当次与后续伤害', () => {
    const carry: RotationActorBuild['carries'] = [{
      phase: 'leave',
      segment: segment('carry-leave', {
        id: '0:carry-leave:carry', actor: 0, skillId: 'carry-leave', kind: '星携技',
        component: component('carry-leave', 50, 1, { category: '星携技' }), skillTitle: '离场星携',
        durationMs: 1000, cooldownMs: 24000, hitCooldownMs: 24000,
      }),
    }];
    const main: RotationActorBuild = {
      ...actors[0], index: 0, name: '主控', carries: carry,
      buffs: buffSetup(actors[0].panel, {
        program: {
          triggers: [{
            id: 'leave-transfer', on: { kind: 'cast', actor: 'main', action: '星携技', target: 'leave' },
            actions: [{ grant: { id: 'transfer', max: 1, mode: 'refresh', seconds: 10 }, amount: 1 }],
          }],
          bonuses: [{ source: { id: 'transfer-gear', label: '离场交接套装', level: 4, text: '' }, status: 'transfer', vulnerability: 20, recipient: 'party' }],
        },
      }),
    };
    const ally: RotationActorBuild = { ...actors[0], index: 1, name: '队友', buffs: buffSetup(actors[0].panel) };
    const result = simulateRotation({
      segments: [
        segment('a0', { actor: 0, skillId: 'a0', component: component('a0', 100), durationMs: 1000 }),
        segment('a1', { id: 'a1', actor: 1, skillId: 'a1', component: component('a1', 100), durationMs: 1000 }),
      ],
      actors: [main, ally], effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 1_000_000)] }],
    });
    expect(result.rows).toHaveLength(3);
    expect(result.rows[1].carry).toBe('leave');
    expect(result.rows[1].damage).toBeCloseTo(600, 0);
    expect(result.rows[2].damage).toBeCloseTo(1200, 0);
    expect(result.rows[2].buffs.some(item => item.name.includes('离场交接套装'))).toBe(true);
  });

  it('自动搜索通过切换角色触发星携技并计入击杀时间', async () => {
    const main: RotationActorBuild = {
      ...actors[0], index: 0, name: '主控', carries: [{
        phase: 'leave',
        segment: segment('carry-leave', {
          id: '0:carry-leave:carry', actor: 0, skillId: 'carry-leave', kind: '星携技',
          component: component('carry-leave', 200, 1, { category: '星携技' }), skillTitle: '离场星携',
          durationMs: 500, cooldownMs: 24000, hitCooldownMs: 24000,
        }),
      }],
    };
    const ally: RotationActorBuild = { ...actors[0], index: 1, name: '队友' };
    const opening = simulateRotation({ actors: [main, ally], data, effects: [],
      segments: [segment('ally', { actor: 1 })], waves: [{ id: 'w', name: '测试', gapMs: 0, enemies: [enemy('e', 5000)] }] });
    expect(opening.rows[0]).toMatchObject({ actor: 0, carry: 'leave', startMs: 250 });
    expect(opening.rows[1]).toMatchObject({ actor: 1, startMs: 750 });
    const output = await solveRotation({
      segments: [], auto: true,
      actions: [
        segment('a0', { actor: 0, skillId: 'a0', component: component('a0', 10), durationMs: 500 }),
        segment('a1', { id: 'a1', actor: 1, skillId: 'a1', component: component('a1', 10), durationMs: 500 }),
      ],
      actors: [main, ally], effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 2100)] }],
      beamWidth: 4, maxResults: 4, maxMs: 10_000,
    });
    expect(output.solutions.length).toBeGreaterThan(0);
    expect(output.solutions[0].killed).toBe(true);
    expect(output.solutions[0].killTimeMs).toBe(1250);
    expect(output.solutions[0].totalDamage).toBe(2100);
    const replay = simulateRotation({
      segments: output.solutions[0].segments, actors: [main, ally], effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 2100)] }],
    });
    expect(replay.rows.some(row => row.carry === 'leave')).toBe(true);
  });
});
