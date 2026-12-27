import {expect,it} from 'vitest';
import {extensionReview,verifyRoster,verifyExportRows,identicalIds} from '../../scripts/client/roster.mjs';
import {mechanismLock} from '../../scripts/client/mechanism-lock.mjs';
import {buildEquipment} from '../../scripts/client/build-equipment.mjs';
import {buildSoulessence} from '../../scripts/client/build-soulessence.mjs';
import {bindDirectPrograms,compilePetPrograms,directPetGroups} from '../../scripts/client/pet-programs.mjs';
import {simpleCastBonus} from '../../src/combat/rules/mainSkills';
import {directGroup} from '../../src/combat/formulas/hits';
import {compileSkills} from '../../src/combat/axisCompiler';
import {teamReplay} from '../../src/combat/replayTeam';
import {DEFAULT_TARGET} from '../../src/logic/damage';
import {contactFrames} from '../../src/data/combatRules';
import {petPrograms} from '../../src/combat/rules/petProgram';
import {simulateRotation} from '../../src/rotation/engine';
import {assembleTeam,targetWave,type Catalog} from '../../scripts/client/rotation-execution';
import {bundle,data,heroes,read} from './fixtures/data';
import {verifyScaleRows} from '../../scripts/client/pet-scales.mjs';

function sample() {
  const hero='198765',system=['01','12','13','21','61','62'].map(s=>hero+s);
  const slots='3#19876512|4#19876513|203#19876521|207#19876525|208#19876526|209#19876527';
  const heroes=[{get_id:hero,get_skillSystem:`[${system.join('|')}]`,get_skillList:`{${slots.replaceAll('#','=').replaceAll('|',',')}}`}];
  const pets=['598765','598766'].map(get_id=>({get_id,technique:'59876501',joint:'59876504'}));
  const grades=Array.from({length:7},(_,i)=>({get_id:String(i+1),get_heroId:hero,get_grade:String(i),get_text:'定弦',get_title:'新角色',get_mainAttr:'[]',get_mainSkill:`[${hero}0${i}]`}));
  const tables:Record<string,unknown>={hero:{rows:[{isUsable:1,id:+hero,skillSystem:system.join('|'),skillList:slots}]},
    hero_grade:{texts:{'zh-CN':{t:'定弦',n:'新角色'}},rows:grades.map((_,i)=>({id:i+1,heroId:+hero,grade:i,mainAttr:'',mainSkill:`${hero}0${i}`,title:'n',text:'t'}))},
    pet:{rows:pets.map(p=>({isBattle:true,iconographyshow:1,id:+p.get_id,signatureSkillList:'1#59876501#1',breakSkillList:'601#59876504'}))}};
  const levels=[...system,'59876501','59876504'].flatMap((id,i)=>Array.from({length:i<4?12:i<6?1:5},(_,j)=>[`${id}_${j+1}`,id,id,String(j+1)]));
  const upgrades=pets.flatMap(p=>[2,3,4,5].map(n=>({get_petId:p.get_id,get_skillLevel:String(n),get_petLevel:String(1+(n-1)*20)})));
  return {heroes,pets,grades,levels,upgrades,baseOnly:[],cn:{table:(k:string)=>tables[k]}};
}
it('未知编号和共用技能按双方名册关联，单侧缺行、等量重号与错挂均拒收',()=>{
  const {unlocks,techniques,heroSkills}=verifyRoster(sample());
  expect([...techniques]).toEqual(['59876501']);
  expect(heroSkills.size).toBe(6);
  expect(unlocks.get('598766')).toEqual([1,21,41,61,81]);
  for(const corrupt of [s=>s.pets.pop(),s=>s.heroes.push(s.heroes[0]),s=>s.levels.pop(),s=>s.levels[1]=s.levels[0],
    s=>s.grades[2].get_text='错挂',s=>s.grades[5].get_grade='6',s=>s.pets[0].joint='59876604',s=>s.upgrades.splice(2,1),
    s=>s.upgrades[3].get_petLevel='41',s=>s.heroes[0].get_skillList=s.heroes[0].get_skillList.replace('3=19876512','3=19876513')
  ] as ((s:ReturnType<typeof sample>)=>unknown)[]) {
    const s=sample();corrupt(s);expect(()=>verifyRoster(s)).toThrow();
  }
});
it('导出行数、行键、等量替换和目录差异按各自来源判定',()=>{
  const summary='TABLE accessory COMPLETE expected=2 seen=2 written=2 pages=1 errors=0';
  const rows=[['11','get_id=11'],['12','get_id=12']];
  verifyExportRows('accessory',summary,rows);
  for(const bad of [rows.slice(1),[rows[0],rows[0]],[rows[0],['12','get_id=11']]])expect(()=>verifyExportRows('accessory',summary,bad)).toThrow();
  expect(()=>identicalIds('敌人',['1','2'],['1','3'])).toThrow();
  const base={'hero-skills':{},'pet-skills':{},enemies:[{id:'9'},{id:'2',hp:10}],rotation:{abyssBuffs:[{id:'1',text:'旧'}]}};
  const next={...base,enemies:[{id:'2',hp:50},{id:'3'}],rotation:{abyssBuffs:[{id:'1',text:'新'}]},soulessence:{items:{99001:{}}}};
  const result=extensionReview(base,next,[{key:'entry:799:1',kind:'新增'}]);
  expect(result.catalogs).toEqual({enemies:{added:['3'],removed:['9'],changed:['2']},abyss:{added:[],removed:[],changed:['1']},souls:{added:['99001'],removed:[],changed:[]}});
  expect(result.review[0].reasons[0]).toContain('灵子');
});

it('正文不变的跨播放器、消费、触发、弹道和共享资源漂移定位到前后持有者，行号漂移不误报',()=>{
  const base={'hero-skills':{198765:{skills:[{id:'19876501'}]}},'pet-skills':{598765:{skills:[{id:'59876501'}]},598766:{skills:[{id:'59876501'}]}},
    'hero-skill-tree':{skills:{48099901:['子动作','19876501',0]}},rotation:{weakBreak:{999:200},petEnergy:{59876501:{max:50}}}};
  const row=(id:string,type:string,value:string,source='skill')=>['object',source,id,'player[1].track[2]','OK',type,'row:123',value];
  const rows=[row('48099901','ConfigTTriggerElementParams','get_triggerFrequency=2;get_pointerOffset=50'),
    row('48099901','ConfigTConsumePackElementParams','get_consume=false'),row('48099901','ConfigSummonBehaviorData','get_summonLifeTime=9000'),
    row('59876501','ConfigBulletBornConfig','get_bulletId=120'),row('120','ConfigBullet','get_repeatTime=300','bullet')];
  const lock=(r:string[][])=>mechanismLock(r,new Set(['48099901','59876501'])).entries;
  const old=lock(rows);
  const updated=structuredClone(rows);
  updated[0][6]='row:246';updated[0][7]=updated[0][7].replace('50','99');
  expect(lock(updated)).toEqual(old);
  updated[0][3]='player[0].track[2]';updated[1][7]='get_consume=true';updated[2][7]='get_summonLifeTime=8000';updated[4][7]='get_repeatTime=400';
  const next=structuredClone(base);next.rotation.weakBreak[999]=300;next.rotation.petEnergy[59876501].max=100;
  const result=extensionReview(base,next,[],old,lock(updated));
  expect(result.review).toEqual([]);
  expect(result.catalogs).toMatchObject({weakBreak:{changed:['999']},petEnergy:{changed:['59876501']}});
  expect(result.mechanisms).toContainEqual({id:'48099901',kind:'变化',fields:expect.arrayContaining(['消费分支','触发器','召唤']),before:['198765'],after:['198765']});
  expect(result.mechanisms).toContainEqual({id:'59876501',kind:'变化',fields:['弹道'],before:['598765','598766'],after:['598765','598766']});
  expect(extensionReview(base,next,[],old,{}).mechanisms.every(m=>m.kind==='移除')).toBe(true);
  expect(extensionReview(base,next,[],{},old).mechanisms.every(m=>m.kind==='新增')).toBe(true);
});

it('新装备和灵子沿用等级结构，等量错挂、成长跳档、未识别词条和孤立星级拒收',()=>{
  const entry={get_skillName:'测试',get_skillParam:'[0.1]',get_skillDesc:'攻击力提高{0}',get_mainAttr:'[]'};
  const sample={battleInfo:[{get_attrVal:'1',get_name:'攻'},{get_attrVal:'7',get_name:'暴击率'}],
    skillEntry:[{...entry,get_skillEntryId:'801',get_skillType:'1',get_skillLv:'1',get_skillId:'0'},
      ...Array.from({length:5},(_,i)=>({...entry,get_skillEntryId:'9901',get_skillType:'2',get_skillLv:String(i+1),get_skillId:'9901'}))],
    soulessence:[{get_id:'99001',get_validProfession:'1',get_attribute:'33',get_rarity:'3'}],
    'soulessence-value':Array.from({length:100},(_,i)=>({get_id:`33${String(i+1).padStart(3,'0')}`,get_baseAttribute:'1#10|3#1|5#100|7#2'})),
    soulessenceRank:[{get_relatedId:'99001',get_rank:'1',get_rankLevelLimit:'100'}],
    soulessenceGrade:Array.from({length:5},(_,i)=>({get_soulessenceId:'99001',get_grade:String(i),get_skillId:'9901',get_skillLv:String(i+1)})),
    accessory:[{get_id:'98001',get_setId:'1',get_type:'2',get_position:'0',get_rarity:'3',get_mainAttr:'5',get_elementAttr:'0',get_subAttr:'4'}],
    accessorySet:[{get_id:'1',get_skill:'pair'}],skillsubAttrup:[{get_id:'91',get_attributeList:'1#10'}],
    accessoryQuality:[{get_id:'1',get_name:'优',get_value:'50'}],accessoryUpgrade:[{get_rarity:'3',get_grade:'1'}],
    'accessory-entry':[{get_groupId:'4',get_star:'1',get_skillId:'801',get_skillLv:'1'}],
    'accessory-level':['1','0'].map(get_level=>({get_level,get_accessoryId:'98001',get_rarity:'3',get_slot:'2'})),
    accessoryMain:['0','1'].map(get_level=>({get_level,get_groupId:'5',get_mainAttrId:'1',get_battleInfo:'[1]',get_value:'10'}))};
  const build=(s:typeof sample)=>{
    const table=(key:keyof typeof sample)=>s[key];
    return [buildSoulessence(table,'test').catalog.items,buildEquipment(table,(t:string)=>t==='pair'?{2:91,4:92}:{}).items];
  };
  const [souls,gear]=build(sample);
  expect(Object.keys(souls)).toEqual(['99001']);expect(Object.keys(gear)).toEqual(['98001']);
  for(const corrupt of [s=>s.soulessenceGrade[1].get_soulessenceId='2',s=>s.skillEntry[3].get_skillType='3',
    s=>s['accessory-level'][1].get_level='1',s=>s.accessoryMain[0].get_level='2',s=>s.soulessenceRank[0].get_rank='2',
    s=>s.skillEntry.push({...s.skillEntry[1],get_skillEntryId:'45'}),s=>s['accessory-entry'][0].get_skillId='809'] as ((s:typeof sample)=>unknown)[]){
    const s=structuredClone(sample);corrupt(s);expect(()=>build(s)).toThrow();
  }
});

it('同一缩放正文可绑定多个属性，跨档换绑、歧义或缺句不能靠数量通过',()=>{
  const a={per:1000,gain:0.3,base:1,cap:5},b={...a,base:2,cap:10};
  const programs=Array.from({length:5},()=>({scales:[a,b]}));
  const first={element:1,levels:Array(5).fill([300,500,100])},second={element:2,levels:Array(5).fill([300,1000,200])};
  expect(()=>verifyScaleRows('new',programs,{3:second,1:first,5:{...first,element:3}})).not.toThrow();
  expect(()=>verifyScaleRows('new',programs,{1:first})).toThrow();
  expect(()=>verifyScaleRows('new',[{scales:[a,a]}],{1:{...first,levels:first.levels.slice(0,1)}})).toThrow();
  programs[2].scales.reverse();
  expect(()=>verifyScaleRows('new',programs,{1:first,3:second})).toThrow();
});

it('新角色与新奇波不用专属分支，直接框同倍率分组、施放增益和实际回放均可用',()=>{
  const id='198765',skill=id+'12',pet='598765',technique=pet+'01';
  const hero={...data.heroes.find(h=>h.id==='102001')!,name:'试验员',id,grades:[]};
  const levels=Array.from({length:12},(_,i)=>({level:i+1,cooldownSeconds:2,energyCost:0,
    description:`【星鸣技】造成${(20+i)*3}%攻击力的风属性伤害。施放星鸣技后，自身暴击率提高10%，持续3秒。`}));
  const profile={...heroes['102001'],name:hero.name,skills:[{id:skill,kind:'星鸣技',title:'试验风场',body:levels[0].description,levels}]};
  const source=structuredClone(bundle),formula=source.formulas!,els=[198765001,198765002];
  source.tree.skills[skill]=['试验风场','0',1];
  source.local.skills[skill]={};
  for(const [i,el] of els.entries()) {
    formula.elements[el]={...formula.elements[102001043],params:Array(26).fill(0)};
    source.names.elements[el]=[`小技能 第${i+1}组`,'直接伤害'];source.attrs.elements[el]=[2,1,'星鸣技'];
    for(const {level} of levels) {
      (source.local.skills[skill][level]??=[]).push([el,19+level]);
      formula.overrides[`${skill}:${level}:${el}`]={rows:[100000+level*2+i],duration:0,params:{1:(19+level)*100}};
    }
  }
  const contacts={ [els[0]]:{player:0,frames:[6,12]},[els[1]]:{player:0,frames:[24]} };
  const petData=read('pet-skills'),builds=read('pet-builds'),rotation=read('rotation');
  const petSkill={...petData['500573'].skills[0],id:technique,descriptions:[[1,2,3,4,5].map(i=>`造成3次${i*10}%攻击力的暗属性伤害。`)]};
  const nextPet={...petData['500573'],skills:[petSkill,petData['500573'].skills.at(-1)]};
  builds.pets[pet]={...builds.pets['500573'],traits:[],marks:[]};
  const programs=compilePetPrograms({[pet]:nextPet},builds,undefined) as typeof petPrograms;
  const ids=[598765001,598765002],ratios=[10,20,30,40,50];
  const rows=ids.map(el=>({el,ratios,element:'暗',direct:true}));
  const frames=[[6,ids[0]],[12,ids[1]],[18,ids[1]]];
  const tracks={[ids[0]]:{player:0,frames:[6]},[ids[1]]:{player:0,frames:[12,18]}};
  const hits=directPetGroups(programs[technique],frames,rows,tracks)!;
  expect(hits[4][0]).toEqual([[6,598765001,50],[12,598765002,50],[18,598765002,50]]);
  expect(directPetGroups(programs[technique],frames,[rows[0],{...rows[1],direct:false}],tracks)).toBeUndefined();
  expect(directPetGroups(programs[technique],frames,rows,{...tracks,[ids[1]]:{...tracks[ids[1]],player:1}})).toBeUndefined();
  expect(directPetGroups(programs[technique],frames,[rows[0],{...rows[1],ratios:[10,20,31,40,50]}],tracks)).toBeUndefined();
  const bind=(mixed:Set<string>)=>bindDirectPrograms(programs,{[technique]:frames},new Map([[technique,rows]]),{[technique]:tracks},mixed);
  bind(new Set([technique]));
  expect(programs[technique][0].parts[0].nativeHits).toBeUndefined();
  bind(new Set());
  expect(programs[technique].map(p=>p.parts[0].nativeHits)).toEqual(hits.map((p:number[][][])=>p[0]));
  rotation.joint.pets[pet]={...rotation.joint.pets['500573'],techniqueId:technique};
  rotation.petTechniques[technique]=programs[technique];
  rotation.petEnergy[technique]={max:10,initial:10,cost:10,cooldownMs:5000};
  rotation.skills[technique]=rotation.skills[skill]={frames:60,fps:60,seconds:1};
  const catalog:Catalog={heroes:{[id]:profile},loadout:{...data,heroes:[hero]},pets:{[pet]:nextPet},builds,bundle:source,data:rotation,souls:read('soulessence')};
  expect(contactFrames[skill]).toBeUndefined();expect(petPrograms[technique]).toBeUndefined();
  // 模拟新批次装载，只在本用例注入两张共用数据表，结束后恢复。
  const registry=contactFrames as Record<string,typeof contacts>;
  registry[skill]=contacts;petPrograms[technique]=programs[technique];
  try {
    const member={heroId:id,level:100,grade:0,pet,equipment:[]};
    for(const {level} of levels) {
      const selected={[skill]:level};
      const compiled=compileSkills(id,profile,selected,source,0)[0].damage.filter(d=>!d.reference);
      expect(compiled.map(d=>[d.nativeElementId,d.hits,d.ratio])).toEqual([[els[0],2,19+level],[els[1],1,19+level]]);
      expect(directGroup({...compiled[0],hits:1,ratio:(19+level)*3},compiled,[0,1],{[skill]:{...contacts,[els[1]]:{player:1,frames:[24]}}})).toBeUndefined();
      const result=teamReplay({data:catalog.loadout,hero,heroSkills:catalog.heroes,mainIndex:0,petMap:catalog.pets,petBuildData:builds,
        skillSelections:{[id]:selected},axis:compiled.map(component=>({component,consume:{},produce:{}})),battle:{},targetFor:()=>DEFAULT_TARGET})([member]);
      expect(result.axisResult.total).toBeGreaterThan(0);
      expect(result.axisResult.rows[0].snapshot!.bonuses.find(b=>b.sourceId===skill)?.attributes).toEqual({7:1000});
      expect(result.technique.parts.map(p=>p.component.nativeElementId)).toEqual([ids[0],ids[1],ids[1]]);
      const team=assembleTeam(catalog,[member],{[id]:selected});
      const segments=team.replay([skill,technique].map(key=>team.actions.find(a=>a.skillId===key)!));
      const run=simulateRotation({actors:team.actors,data:rotation,segments,waves:targetWave(),effects:[],strict:true});
      expect(run.completed).toBe(true);
      expect(run.rows.map(r=>r.timeMs-r.startMs)).toEqual([100,200,400,100,200,300]);
      expect(run.rows.map(r=>r.calculations![0].result.component.ratio)).toEqual([19+level,19+level,19+level,50,50,50]);
      expect(run.rows[0].buffs.some(b=>b.name.includes('试验风场'))).toBe(true);
    }
  } finally {delete registry[skill];delete petPrograms[technique];}
});

it('未知前提不按无条件施放发放，新物种共用特技仍有逐档审阅记录',()=>{
  expect(simpleCastBonus('施放星鸣技后，全队防御力提高12.5%，持续8秒')).toMatchObject({party:true,attributes:{1003:1250}});
  expect(simpleCastBonus('仅持有两枚暗印记时，施放星鸣技后，全队防御力提高12.5%，持续8秒')).toBeUndefined();
  const before={'hero-skills':{},'pet-skills':{'500573':{skills:[{id:'50057301'}]}}};
  const next={'hero-skills':{198765:{skills:[{id:'19876512'}]}},'pet-skills':{...before['pet-skills'],598765:{skills:[{id:'50057301'}]}},
    shared:{petTechniques:{50057301:[{parts:[]}]},precision:{contacts:{}}}};
  const r=extensionReview(before,next,[{key:'pet:50057301:1',kind:'变化'},{key:'skill:19876512:1',kind:'新增'}]);
  expect(r.heroes).toEqual(['198765']);expect(r.pets).toEqual(['598765']);
  expect(r.review[0].owners).toEqual(['500573','598765']);expect(r.review[0].reasons[0]).toContain('未识别');
});
