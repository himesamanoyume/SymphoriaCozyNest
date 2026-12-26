import {expect,it} from 'vitest';
import {bundle,data as loadout,heroes,read} from '../combat/fixtures/data';
import {assembleTeam,targetWave,type Catalog} from '../../scripts/client/rotation-execution';
import {defaultPetBuild} from '../../src/logic/petBuild';
import {simulateRotation} from '../../src/rotation/engine';
import type {RotationSegment} from '../../src/rotation/types';
import {solutionToAxis} from '../../src/rotation/replay';

const catalog:Catalog={loadout,heroes,bundle,data:read('rotation'),pets:read('pet-skills'),builds:read('pet-builds'),souls:read('soulessence')};
function example(id:string,soul?:string,shiny?:string,innate?:string) {
  const owner={heroId:'107001',level:100,grade:0,pet:id,equipment:[],soul:soul?{id:soul,level:1,star:1}:null,
    petBuild:{...defaultPetBuild(catalog.builds.pets[id]),innate:innate??null,shiny:!!shiny,shinyFactor:shiny??null}};
  const {actions,actors,replay}=assembleTeam(catalog,[owner,{heroId:'108002',level:100,grade:0,pet:null,equipment:[]}]);
  const get=(kind:string,actor=0)=>actions.find(a=>a.actor===actor&&a.kind===kind&&!a.requirePayment)!;
  const open=get('星鸣技'),joint=get('星结合击'),pet=get('特技'),basic=get('普攻'),swap=get('普攻',1);
  const run=(segments:RotationSegment[])=>simulateRotation({actors,segments,waves:targetWave(),data:catalog.data,effects:[],strict:true});
  const strike=(...segments:RotationSegment[])=>run(segments).rows.find(r=>r.derived==='奇波合击')!.calculations![0];
  return {actors,open,joint,pet,basic,swap,run,strike,replay,base:actors[0].jointPet!.part.panel};
}

it('合击按搭档灵子与龙族血脉计算，龙炎只加特技，燎焰仅在特技后生效',()=>{
  const {open,joint,pet,strike,base,actors,run}=example('500766','10197');
  const before=strike(open,joint),after=strike(pet,open,joint);
  expect(before.panel[1]).toBeCloseTo(base[1]+actors[0].petCombat!.base[1]*0.047);
  expect(before.panel[21]).toBe(1400);
  expect(before.panel[7]).toBe(base[7]);
  expect(after.panel[7]).toBe(base[7]+1600);
  expect(after.panel[8]).toBe(base[8]+3000);
  expect(after.panel[21]).toBe(1400);
  // 让特技结算后尚余节点上方一点，避免等待时合击机会先过期。
  const waves=targetWave();
  const afterPet=run([pet]).finalEnemies[0].toughness;
  waves[0].enemies[0].toughness+=waves[0].enemies[0].toughness-afterPet;
  const expired=simulateRotation({actors,waves,segments:[pet,{...open,delayMs:16000},joint],effects:[],data:catalog.data});
  expect(expired.rows.find(r=>r.derived==='奇波合击')?.calculations?.[0].panel[7]).toBe(base[7]);
});

it('米砂有种子与无种子时，拾取详情均绑定原编辑行',()=>{
  const {actions,actors,replay}=assembleTeam(catalog,[{heroId:'107002',level:100,grade:0,pet:null,equipment:[]}]);
  const ult=actions.find(a=>a.kind==='星决技'&&!a.requirePayment)!;
  for(const pickup of actions.filter(a=>a.component.pickup)) {
    for(const ordered of [[pickup],[ult,pickup]]) {
      const segments=replay(ordered);
      const result=simulateRotation({actors,segments,waves:targetWave(),data:catalog.data,effects:[]});
      expect(result.rows.at(-1)!.segmentId).toBe(segments.at(-1)!.parts![0].id);
      expect(!!result.rows.at(-1)!.skipped).toBe(ordered.length===1);
    }
  }
});

it('星之种由星鸣或特技激活，八秒到期；合击不启动特技或刷新其冷却',()=>{
  const {open,joint,pet,basic,strike,run}=example('500764','10198');
  const duration=Math.max(joint.durationMs,catalog.data.skills['50076404'].seconds*1000);
  expect(strike(basic,joint).panel[52]??0).toBe(0);
  expect(strike(open,{...joint,delayMs:7999-duration}).panel[52]).toBe(700);
  expect(strike(open,{...joint,delayMs:8000-duration}).panel[52]??0).toBe(0);
  expect(strike(pet,joint).panel[52]).toBe(700);
  expect(run([open,joint]).rows.at(-1)?.skillStates?.[0].petRemainingMs).toBe(0);
});

it('光合叶片按本次在场秒数累积，切回时清空；机灵可爱重新入场生效',()=>{
  const {basic,swap,joint,strike,base,actors}=example('500046');
  const ten=strike({...basic,delayMs:40000},joint);
  expect(ten.panel[1]).toBeCloseTo(base[1]+actors[0].petCombat!.base[1]*0.24);
  const back=strike({...swap,delayMs:40000},joint);
  expect(back.panel[1]).toBeLessThan(ten.panel[1]);
  const other=example('500079');
  expect(other.strike({...other.basic,delayMs:17000},other.joint).panel[222]??0).toBe(0);
  expect(other.strike({...other.swap,delayMs:17000},other.joint).panel[222]).toBe(1400);
});

it('概率因子在十秒内延续到合击和周期命中，不复用聪慧眼神的特技专属分支',()=>{
  const {open,joint,pet,strike,run}=example('500932',undefined,'533824');
  expect(strike(open,joint).outcomes).toBeUndefined();
  expect(run([pet]).rows[0].calculations![0].outcomes).toHaveLength(4);
  const branches=strike(pet,joint).outcomes!;
  expect(branches).toHaveLength(2);
  expect(branches[1].probability).toBeCloseTo(0.3);
  const seeds=example('500819',undefined,'533824');
  const ticks=seeds.run([seeds.pet]).rows.filter(r=>r.derived==='奇波周期');
  expect(ticks.map(r=>r.calculations![0].outcomes?.length??1)).toEqual([2,1,1,1]);
});

it('候选重复施放时每次生成独立行号，分享后整段回放和简算一致',()=>{
  const {run,open,basic,replay,pet}=example('500001',undefined,undefined,'532052');
  const segments=[pet,basic,basic,open,open];
  const rows=solutionToAxis({segments},'repeat');
  expect(new Set(rows.map(r=>r.id)).size).toBe(rows.length);
  const first=run(segments),second=run(replay(segments));
  expect(first.completed).toBe(true);
  expect(first.rows.filter(r=>r.derived==='奇波周期')).toHaveLength(18);
  expect(second.rows.map(r=>[r.timeMs,r.damage,r.energy,r.marks,r.skillStates])).toEqual(first.rows.map(r=>[r.timeMs,r.damage,r.energy,r.marks,r.skillStates]));
});
