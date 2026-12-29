import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { computeStats } from '../../src/logic/stats';
import type { HeroSkillsMap, LoadoutData } from '../../src/logic/loadout';
import type { PetBuildData } from '../../src/logic/petBuild';
import type { PetSkillsMap } from '../../src/logic/team';
import type { SoulessenceData } from '../../src/logic/soulessence';
import type { TeamMemberState, HeroSkillSelections } from '../../src/combat/contracts';
import { heroDamageElements } from '../../src/logic/team';
import { defaultPetBuild } from '../../src/logic/petBuild';
import { createRotationRunner, simulateRotation } from '../../src/rotation/engine';
import { compileSkills } from '../../src/combat/axisCompiler';
import { buildCastPlans, paymentVariants } from '../../src/rotation/casts';
import { bundle } from '../combat/fixtures/data';
import type { RotationSegment } from '../../src/rotation/types';
import {
  buildRotationActorBuffs, rotationBondBundle, rotationTeamBonds,
} from '../../src/rotation/buffs';

const read = <T,>(name: string): T => JSON.parse(readFileSync(`public/data/${name}.json`, 'utf8'));
const data = read<LoadoutData>('loadout');
const heroSkills = read<HeroSkillsMap>('hero-skills');
const petMap = read<PetSkillsMap>('pet-skills');
const petBuildData = read<PetBuildData>('pet-builds');
const soulData = read<SoulessenceData>('soulessence');

const equipment = (slot: number, id: string) => ({ id, level: 15, star: 6, quality: 5, slot });

const team: TeamMemberState[] = [
  {
    heroId: '107001', level: 100, grade: 6, pet: '500209',
    equipment: [equipment(1, '1010211'), equipment(2, '1370111'), equipment(3, '1370211'), equipment(4, '1370311'), equipment(5, '1370411')],
  },
  { heroId: '107002', level: 100, grade: 6, pet: '500024', equipment: [equipment(1, '1010211'), null, null, null, null] },
  { heroId: '102001', level: 100, grade: 6, pet: '500007', equipment: [equipment(1, '1010211'), null, null, null, null] },
];

const levels: HeroSkillSelections = {};

function actorBuffs(index: number, members: TeamMemberState[] = team) {
  const member = members[index];
  const hero = data.heroes.find(item => item.id === member.heroId)!;
  const bonds = rotationTeamBonds({ data, heroSkills, petMap, petBuildData: petBuildData, soulData }, members);
  const bond = bonds[index];
  const stats = computeStats(data, hero, { ...member, favorability: 1 }, bond ? [rotationBondBundle(bond)] : [],
    soulData, heroDamageElements(heroSkills[member.heroId]), { eventAxis: true });
  const buffs = buildRotationActorBuffs({
    owner: index, hero, member, heroSkills, levels: levels[member.heroId], grade: member.grade, stats, team: members,
    data, petMap, petBuildData, soulData, favorability: undefined, bonds, petInherited: bond?.pet,
  });
  return { stats, buffs };
}

describe('排轴增益编译', () => {
  it('佩佩和璐璐卡同队减防只计20%，同一目标到期交接，旁目标和第三人不继承个人效果',()=>{
    const members=['107001','101008','108002'].map((heroId,i)=>({heroId,level:100,grade:[0,1,6][i],pet:null,equipment:[]}));
    const actors=members.map((m,index)=>{const {stats,buffs}=actorBuffs(index,members);return {...m,index,name:m.heroId,panel:stats.totals,buffs,selfMods:{}};});
    function action(index:number,kind:string) {
      const {heroId,grade,panel}=actors[index];
      const parsed=compileSkills(heroId,heroSkills[heroId],{},bundle,grade);
      const plans=buildCastPlans(index,parsed,key=>({actor:index,ownerName:heroId,source:'hero',skillId:key.split(':')[0],skillTitle:kind,panel,heroLevel:100,
        selfMods:{},durationMs:200,chainMs:200,energyCost:0,energyPool:'hero',cooldownMs:0}),()=>({}));
      return paymentVariants(plans.find(p=>p.kind===kind)!)[0];
    }
    const petal=action(1,'星鸣技'),spirit=action(2,'星决技'),strike={...action(0,'普攻').parts![0],targets:2,durationMs:200,chainMs:200};
    const foe={id:'e',name:'同名',category:'普通',elements:['无'],level:100,defense:1000,hp:1e8,maxHp:1e8,toughness:0,toughnessMax:0,canBreak:false,
      broken:false,brokenUntil:0,enraged:false,resistance:0,elementResistance:0};
    const input={actors,data:read<import('../../src/rotation/types').RotationData>('rotation'),attributes:data.attributes,effects:[],
      waves:[{id:'w',name:'首波',gapMs:0,enemies:[foe,foe]}],segments:[petal,spirit,{...strike,delayMs:4000},{...strike,delayMs:6000},{...strike,delayMs:40000}]};
    const result=simulateRotation(input);
    const probes=result.rows.filter(r=>r.actor===0);
    expect(probes).toHaveLength(3);
    for (const [i,row] of probes.entries()) {
      const [first,other]=row.calculations!;
      expect(first.panel['1']).toBe(actors[0].panel['1']);
      expect(first.result.breakdown.defense).toBeCloseTo(i===2?0.5:1/1.8,9);
      expect(other.result.breakdown.defense).toBe(0.5);
      expect(first.explanation?.defense.filter(x=>x.label.includes('敌方防御降低')).map(x=>x.value)).toEqual(i===2?[]:[20]);
      expect(other.explanation?.defense.filter(x=>x.label.includes('敌方防御降低'))).toEqual([]);
    }
    expect(probes[1].calculations![0].explanation?.defense.some(x=>x.label.includes('万灵的誓约'))).toBe(true);
    expect(simulateRotation({...input,collectRows:false}).totalDamage).toBe(result.totalDamage);
  });
  it('姬瑟贝露星决后十二秒内队友可破架势，全队从下一击起受益；换波和同名旁目标不能借用',()=>{
    const members=['112001','107003'].map(heroId=>({heroId,level:100,grade:0,pet:null,equipment:[]}));
    const actors=members.map((m,index)=>{const {stats,buffs}=actorBuffs(index,members);return {...m,index,name:m.heroId,panel:stats.totals,buffs,selfMods:{}};});
    const ult:RotationSegment={id:'ult',actor:0,source:'hero',skillTitle:'女仆的逐客令',skillId:'11200113',kind:'星决技',componentKey:'ult',
      component:{key:'ult',name:'星决',label:'星决',category:'星决技',type:'normal',element:'雷',basis:'ATK',ratio:100,hits:1,canCrit:false,sourceText:''},
      consume:{},produce:{},panel:actors[0].panel,heroLevel:100,targets:1,delayMs:0,durationMs:1000,cooldownMs:0};
    const breaker={...ult,actor:1,id:'hit',panel:actors[1].panel,kind:'普攻',skillId:'10700301',targets:2,delayMs:10750,
      component:{...ult.component,category:'普攻',nativeElementId:99,hits:2}};
    const foe={id:'e',name:'同名',category:'普通',elements:['无'],level:100,defense:1000,hp:1e7,maxHp:1e7,toughness:1,toughnessMax:1,canBreak:true,
      broken:false,brokenUntil:0,enraged:false,resistance:0,elementResistance:0};
    const wave={id:'w',name:'一',gapMs:0,enemies:[foe]};
    const input={actors,data:{...read<import('../../src/rotation/types').RotationData>('rotation'),weakBreak:{99:10000}},effects:[],waves:[wave],segments:[ult,breaker]};
    const active=(result:ReturnType<typeof simulateRotation>)=>result.rows.map(row=>row.buffs.find(b=>b.id.endsWith('11200113:break'))?.remainingMs);
    const next={...ult,skillId:'11200101',kind:'普攻',delayMs:13749};
    const result=simulateRotation({...input,segments:[ult,breaker,next,{...next,durationMs:1,delayMs:0}]});
    expect(active(result)).toEqual([undefined,undefined,15000,1,undefined]);
    expect(result.rows[2].calculations![0].panel['1']).toBeGreaterThan(result.rows[1].calculations![0].panel['1']);
    expect(simulateRotation({...input,collectRows:false}).totalDamage).toBe(simulateRotation(input).totalDamage);
    expect(active(simulateRotation({...input,segments:[ult,{...breaker,delayMs:10751}]})).some(Boolean)).toBe(false);
    const other={...wave,enemies:[{...foe,toughness:1e6,toughnessMax:1e6},foe]};
    expect(active(simulateRotation({...input,waves:[other],segments:[ult,{...breaker,actor:0,delayMs:0}]})).some(Boolean)).toBe(false);
    const first={...wave,enemies:[{...foe,hp:1,maxHp:1}]};
    expect(active(simulateRotation({...input,waves:[first,wave],segments:[ult,{...breaker,actor:0,delayMs:0}]})).some(Boolean)).toBe(false);
  });
  it('夏儿六定弦按受击实例检查架势，队友破坏、同次后续命中和恢复都立即生效',()=>{
    const heroId='109002',grade=6;
    const {buffs,stats}=actorBuffs(0,[{heroId,level:100,grade,pet:null,equipment:[]}]);
    const base=stats.totals['21']??0;
    stats.axisSources.push({id:'1901050',level:5,label:'暴击增伤',text:''});
    const hit:RotationSegment={id:'hit',actor:0,source:'hero',skillTitle:'普攻',skillId:'10900201',kind:'普攻',componentKey:'hit',
      component:{key:'hit',name:'普攻',label:'普攻',category:'普攻',type:'normal',element:'水',basis:'ATK',ratio:100,hits:1,canCrit:true,sourceText:''},
      consume:{},produce:{},panel:stats.totals,heroLevel:100,targets:2,delayMs:0,durationMs:1000,cooldownMs:0};
    const foe={id:'e',name:'目标',category:'普通',elements:['无'],level:100,defense:1000,hp:1e7,maxHp:1e7,toughness:1,toughnessMax:1,canBreak:true,
      broken:false,brokenUntil:0,breakDurationMs:3000,enraged:false,resistance:0,elementResistance:0};
    const data=read<import('../../src/rotation/types').RotationData>('rotation');
    const breaker={...hit,targets:1,component:{...hit.component,nativeElementId:99,hits:2}};
    const input={actors:[{index:0,heroId,grade,name:'夏儿',level:100,panel:stats.totals,selfMods:{},buffs},
      {index:1,heroId:'111001',grade:0,name:'队友',level:100,panel:{1:100,230:10},selfMods:{}}],
      data:{...data,weakBreak:{99:10000}},effects:[],waves:[{id:'w',name:'一',gapMs:0,enemies:[foe,foe]}]};
    for(const actor of [0,1]) {
      const rows=simulateRotation({...input,segments:[{...breaker,actor,panel:input.actors[actor].panel},hit,{...hit,delayMs:1000}]}).rows;
      const values=rows.map(r=>r.calculations!.map(c=>c.panel['21']-base));
      if (!actor) expect(values.slice(0,2)).toEqual([[2000],[4000]]);
      expect(values.slice(2)).toEqual([[4000,2000],[2000,2000]]);
    }
  });
  it('星临时刻的星鸣个人窗口与星决全队窗口分别到期',()=>{
    const members=['199001','107002'].map(heroId=>({heroId,level:100,grade:6,pet:null,equipment:[]}));
    const actors=members.map((m,index)=>{const {stats,buffs}=actorBuffs(index,members);return {...m,index,name:m.heroId,panel:stats.totals,buffs,selfMods:{}};});
    const cast=(actor:number,kind:string,skillId:string,delayMs=0):RotationSegment=>({id:skillId,actor,source:'hero',skillTitle:kind,skillId,kind,componentKey:skillId,
      component:{key:skillId,name:kind,label:kind,category:kind,type:'normal',element:'木',basis:'ATK',ratio:100,hits:1,canCrit:false,sourceText:''},
      consume:{},produce:{},panel:actors[actor].panel,heroLevel:100,targets:1,delayMs,durationMs:1000,cooldownMs:0});
    const foe={id:'e',name:'目标',category:'普通',elements:['无'],level:100,defense:1000,hp:1e7,maxHp:1e7,toughness:0,toughnessMax:0,canBreak:false,
      broken:false,brokenUntil:0,enraged:false,resistance:0,elementResistance:0};
    const echo=cast(0,'星鸣技','19900112'),ally=cast(1,'普攻','10700201');
    const rows=simulateRotation({actors,waves:[{id:'w',name:'一',gapMs:0,enemies:[foe]}],data:read<import('../../src/rotation/types').RotationData>('rotation'),effects:[],
      segments:[echo,ally,cast(0,'星决技','19900113'),ally,{...echo,delayMs:20250},ally]}).rows;
    expect(rows[5].timeMs-rows[2].timeMs).toBe(24000);
    expect(rows.map(r=>r.buffs.filter(b=>b.kind==='allElement'&&b.value===15).length)).toEqual([1,0,1,1,1,0]);
    const expiry=simulateRotation({actors,waves:[{id:'w',name:'一',gapMs:0,enemies:[foe]}],data:read<import('../../src/rotation/types').RotationData>('rotation'),effects:[],
      segments:[echo,{...ally,delayMs:21750},ally]}).rows; // 切人另占250毫秒
    expect(expiry[2].timeMs-expiry[0].timeMs).toBe(24000);
    expect(expiry.map(r=>r.buffs.some(b=>b.kind==='resistanceReduction'))).toEqual([false,true,false]);
  });
  it('璐璐卡离场后每两秒才触发治疗，最后一跳刷新二十四秒；米砂一次离场有四次治疗',()=>{
    const simulate=(heroId:string,grade:number)=>{
      const {buffs,stats}=actorBuffs(0,[{heroId,level:100,grade,pet:null,equipment:[]}]);
      const carry:RotationSegment={id:'cast',actor:0,source:'hero',skillTitle:'离场',skillId:`${heroId}22`,kind:'星携技',componentKey:'cast',
        component:{key:'cast',name:'离场',label:'离场',category:'星携技',type:'normal',element:'无',basis:'ATK',ratio:0,hits:0,castOnly:true,canCrit:false,sourceText:''},
        consume:{},produce:{},panel:stats.totals,heroLevel:100,targets:1,delayMs:0,durationMs:1000,cooldownMs:0,heals:true};
      const idle=(delayMs:number):RotationSegment=>({...carry,source:'idle',actor:-1,delayMs});
      const foe = {id:'e',name:'目标',category:'普通',elements:['无'],level:100,defense:1000,hp:1e6,maxHp:1e6,toughness:0,toughnessMax:0,canBreak:false,
        broken:false,brokenUntil:0,enraged:false,resistance:0,elementResistance:0};
      return simulateRotation({actors:[{index:0,heroId,grade,name:'主控',level:100,panel:stats.totals,selfMods:{},buffs}],waves:[{id:'w',name:'一',gapMs:0,enemies:[foe]}],
        data:read<import('../../src/rotation/types').RotationData>('rotation'),effects:[],segments:[carry,idle(1999),idle(1),idle(10000),idle(23999),idle(1)]}).rows;
    };
    const rows=simulate('108002',0);
    expect(rows.map(r=>r.buffs.find(b=>b.id.includes('10800261'))?.remainingMs)).toEqual([undefined,undefined,24000,24000,1,undefined]);
    expect(simulate('107002',6)[0].buffs.find(b=>b.id.includes('10700213'))?.stacks).toBe(4);
  });
  it('兰香子仅由召唤和升级叠加天赋，二定弦暴击与六定弦减防分开处理', () => {
    const { buffs } = actorBuffs(0,[{heroId:'101014',grade:6,level:100,pet:null,equipment:[]}]);
    const rules = buffs.program!.triggers.map(t => t.on.kind);
    expect(rules.filter(k => k === 'coffinSummon')).toHaveLength(2);
    expect(rules).toContain('coffinUpgrade');
    expect(rules).toContain('soulShadow');
    expect(buffs.program!.bonuses.find(b => b.allElement)?.recipient).toBe('party');
    expect(buffs.triggers?.some(t => t.buff.id.startsWith('skill:10101461:'))).toBe(false);
    const panel = {1:1000,8:10000};
    const shadow: RotationSegment = {id:'s',actor:0,skillId:'10101412',componentKey:'s',skillTitle:'木棺',
      source:'hero',panel,heroLevel:100,consume:{},produce:{},delayMs:0,targets:1,durationMs:1000,cooldownMs:0,
      component:{key:'s',block:'10101412:3',name:'魂影',label:'魂影',basis:'ATK',type:'normal',category:'召唤物',canCrit:false,sourceText:'',element:'冰',ratio:100,hits:4}};
    const foe = {id:'e',name:'目标',category:'普通',elements:['无'],level:100,defense:1000,hp:1e6,maxHp:1e6,toughness:0,toughnessMax:0,canBreak:false,
      broken:false,brokenUntil:0,enraged:false,resistance:0,elementResistance:0};
    const runner = createRotationRunner({actors:[{index:0,heroId:'101014',grade:6,level:100,name:'兰香子',panel,selfMods:{},buffs}],
      effects:[],segments:[],data:read<import('../../src/rotation/types').RotationData>('rotation'),waves:[{id:'w',name:'同波',gapMs:0,enemies:[foe,foe]}]});
    runner.step(shadow);
    const branch = runner.clone();
    const follow = {...shadow,targets:2,component:{...shadow.component,block:undefined,hits:1}};
    branch.step(follow);
    runner.step({...follow,delayMs:24000});
    const rows = branch.finish().rows;
    expect(rows).toHaveLength(5);
    for (const [i,row] of rows.entries()) expect(row.calculations![0].result.breakdown.defense).toBeCloseTo(1/(2-Math.min(i,3)*0.04),9);
    expect(rows.at(-1)!.calculations![1].result.breakdown.defense).toBe(0.5);
    expect(runner.finish().rows.at(-1)!.calculations![0].result.breakdown.defense).toBe(0.5);
  });

  it('协调要在特技施放后叠层，星光弹逐击叠减防、末发只受益，换波后不保留敌方状态', () => {
    const member = {...team[0],equipment:[],pet:'500083',petBuild:{...defaultPetBuild(petBuildData.pets['500083']),innate:'532076'}};
    const setup = actorBuffs(0,[member]).buffs;
    expect(setup.static?.some(d => d.id.includes('532076'))).toBe(false);
    const coordination=setup.triggers!.filter(t => t.buff.id.includes('532076'));
    expect(coordination.map(t=>t.buff.scope).sort()).toEqual(['party','pet']);
    for(const t of coordination)expect(t).toMatchObject({trigger:{on:'petEnd'},buff:{maxStacks:3,attributes:{1229:400}}});
    const {buffs} = actorBuffs(0,[{...team[0],equipment:[],pet:'500753'}]);
    const panel = {1:1000,8:10000};
    const part = (stage:number,hits:number):RotationSegment => ({id:`p${stage}`,actor:0,skillId:'50075301',componentKey:`p${stage}`,skillTitle:'流光烬灭',
      source:'pet',panel,heroLevel:100,consume:{},produce:{},delayMs:0,targets:1,durationMs:1000,cooldownMs:0,
      component:{key:`p${stage}`,name:'命中',label:'命中',basis:'ATK',type:'normal',category:'奇波特技',canCrit:false,sourceText:'',element:'暗',ratio:100,hits,petStage:stage}});
    const foe = {id:'e',name:'敌人',category:'普通',elements:['无'],level:100,defense:1000,hp:1e6,maxHp:1e6,toughness:0,toughnessMax:0,canBreak:false,
      broken:false,brokenUntil:0,enraged:false,resistance:0,elementResistance:0};
    const input = {actors:[{index:0,level:100,name:'主控',panel,selfMods:{},buffs}],effects:[],data:read<import('../../src/rotation/types').RotationData>('rotation'),
      waves:[{id:'w',name:'首波',gapMs:0,enemies:[foe]}],segments:[{...part(0,6),parts:[part(0,6),part(1,1)]},part(1,1)]};
    const rows = simulateRotation(input).rows;
    expect(rows).toHaveLength(8);
    for (const [i,row] of rows.entries()) expect(row.calculations![0].result.breakdown.defense).toBeCloseTo(1/(2-Math.min(i,6)*0.016),9);
    const second = simulateRotation({...input,waves:[{...input.waves[0],enemies:[{...foe,hp:1,maxHp:1,name:'首波'}]},{...input.waves[0],id:'next'}]});
    expect(second.rows.map(r=>r.calculations?.map(c=>[c.wave,c.enemyName]))).toEqual([[[0,'首波']],[[1,'敌人']]]);
    expect(second.rows.at(-1)?.calculations?.[0].result.breakdown.defense).toBeCloseTo(0.5,9);
    const pair = simulateRotation({...input,waves:[{...input.waves[0],enemies:[foe,{...foe,name:'另一只'}]}],
      segments:[part(0,1),{...part(0,1),targets:2},{...part(1,1),targets:2}]});
    for (const [i,row] of pair.rows.slice(1).entries()) {
      expect(row.calculations?.map(c=>c.enemyName)).toEqual(['敌人','另一只']);
      for (const [j,c] of row.calculations!.entries()) expect(c.result.breakdown.defense).toBeCloseTo(1/(2-(1+i-j)*0.016),9);
    }
  });
  it('灵子回能按实际职业和星档编译，职业不符仍计基础属性', () => {
    const withSoul = (heroId: string, id: string, star = 5) => actorBuffs(0, [
      { heroId, level: 100, grade: 0, equipment: [], pet: null, soul: { id, level: 100, star } },
    ]);
    expect(withSoul('101014', '10253').buffs.energySoul).toEqual({ id: '1901020', amount: 3.2 });
    const wrong = withSoul('107001', '10253');
    expect(wrong.buffs.energySoul).toBeUndefined();
    expect(wrong.stats.bundles.find(b => b.name.includes('星之意志'))?.attributes).toMatchObject({ 1: 475, 3: 100, 5: 2412, 1001: 1680 });
    expect(withSoul('107001', '10223', 1).buffs.energySoul).toEqual({ id: '1901150', amount: 1.6 });
  });

  it('装备数值、四件套事件程序、奇波牵绊与特技增益都进入排轴配置', () => {
    const naked: TeamMemberState[] = [{ ...team[0], equipment: [null, null, null, null, null], pet: null }];
    const plain = actorBuffs(0, naked).stats;
    const { stats, buffs } = actorBuffs(0);
    expect(stats.totals['1']).toBeGreaterThan(plain.totals['1']);
    expect(stats.totals['5']).toBeGreaterThan(plain.totals['5']);
    expect(buffs?.program?.bonuses.some(bonus => bonus.source.id === '19998201' && bonus.overloadDamage === 8)).toBe(true);
    expect(buffs?.program?.bonuses.some(bonus => bonus.source.id === '10700161')).toBe(true);
    expect(buffs?.static?.some(def => def.name.includes('森林祝福'))).toBe(false);
    expect(buffs?.triggers?.some(({ trigger, buff }) => trigger.on === 'gain' && trigger.element === '木'
      && buff.recipient === 0 && buff.name.includes('森境鹿') && buff.attributes?.['231'] === 700)).toBe(true);
    expect(buffs?.triggers?.some(item => item.trigger.on === 'hit' && item.trigger.skillId === '50020901'
      && Object.keys(item.buff.attributes ?? {}).length > 0)).toBe(true);
  });

  it('队友技能增益按施放/命中/消耗事件挂载，且元素易伤不会被重复记为全易伤', () => {
    const misha = actorBuffs(1).buffs;
    const ult = misha.program?.bonuses.find(item => item.source.id === '10700213');
    expect(ult?.attributes?.[53]).toBeCloseTo(3200+(3975.48+1600+400)/10,3);
    const equipped=actorBuffs(1,[team[0],{...team[1],equipment:[null,{id:'1020111',level:5,star:0,quality:5}]}]);
    expect(equipped.buffs.program?.bonuses.find(item=>item.source.id==='10700213')?.attributes?.[55])
      .toBeCloseTo(3200+(3975.48+1600+400+235*2)/10,3);
    expect(ult?.recipient).toBe('party');
    expect(misha.program?.triggers.filter(t => t.on.kind === 'spend' && t.on.skill === '10700213').map(t => t.on.element)).toEqual(['风', '木']);
    expect(misha.triggers?.some(t => t.buff.name.includes('森之祈愿'))).toBe(false);
    const grade = misha.program?.bonuses.filter(item => item.resistanceReduction) ?? [];
    expect(grade.length).toBeGreaterThan(0);
    for (const item of grade) {
      expect(item.vulnerability).toBeUndefined();
      expect(item.vulnerabilityElement).toBeUndefined();
      expect(item.resistanceReduction).toMatchObject({ 木: 15, 风: 15 });
    }

    const lily = actorBuffs(2).buffs;
    const unyielding = lily.program?.triggers.filter(item => item.on.skill === '10200112') ?? [];
    expect(unyielding.length).toBe(1);
    expect(unyielding[0].on.kind).toBe('hit');
    expect(lily.program?.bonuses.find(b => b.source.id === '10200112')).toMatchObject({ attributes: { '53': 2000 }, recipient: 'party' });
  });
});
