import {expect,it} from 'vitest';
import {verifyRoster} from '../../scripts/client/roster.mjs';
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
