import {simulateRotation} from '../../src/rotation/engine';
import type {RotationData, RotationSegment} from '../../src/rotation/types';
import {targetWave} from './rotation-execution';

/** 正文对应的独立期望。固定攻击、无防御的目标把倍率直接变成可核对的伤害。 */
export function probeAbyss(data:RotationData) {
  const problems:string[]=[];
  const results=data.abyssBuffs.map(({id,name,text})=>{
    const panel:Record<string,number>={1:1000,7:0,8:10000,229:0,230:1000};
    const actors=[0,1].map(index=>({index,profession:index?'1':'4',name:'测试',level:100,energyInitial:0,panel,selfMods:{},
      buffs:{stats:{raw:panel,totals:panel,whiteTotals:panel,bundles:[],equipment:[],sets:[],affixLevels:{},effects:[],selfMods:{},axisSources:[]}}}));
    const step=(kind='普攻',element='风',extra:Partial<RotationSegment>={}):RotationSegment=>({id:kind,actor:0,skillId:kind,skillTitle:kind,kind,
      componentKey:kind,component:{key:kind,name:kind,label:kind,basis:'ATK',element,type:'normal',category:kind,ratio:100,hits:1,canCrit:false,sourceText:''},
      consume:{},produce:{},targets:1,panel,heroLevel:100,durationMs:1000,delayMs:0,cooldownMs:0,source:'hero',...extra});
    const basic=step(),fire=step('普攻','火'),other=step('普攻','水'),heavy=step('重击'),echo=step('星鸣技'),ult=step('星决技');
    const pet=step('特技','风',{source:'pet'}),gain={...basic,produce:{风:1}},ally={...basic,actor:1};
    const overload=(element:string):RotationSegment=>({...basic,component:{...basic.component,element,type:'overload'}});
    const wait=(seconds:number,a=other)=>({...a,delayMs:(seconds-1)*1000});
    function run(segments:RotationSegment[],elements:string[]=[],broken=false) {
      const waves=targetWave();
      Object.assign(waves[0].enemies[0],{elements,defense:0,broken,toughness:broken?0:1000000});
      const r=simulateRotation({actors,data,waves,segments,strict:true,effects:[{id,name,scope:'team',kind:'abyss',presetId:id,value:0,durationMs:0,stacks:1}]});
      if(!r.completed||r.rows.length!==segments.length) problems.push(`${id} 深渊动作未完整执行`);
      return r.rows;
    }
    const values=(attr:number,...steps:RotationSegment[])=>run(steps).map(r=>r.calculations![0].panel[attr]??0);
    const damage=(...steps:RotationSegment[])=>run(steps).map(r=>r.damage);
    const energy=(...steps:RotationSegment[])=>run(steps).map(r=>r.energy[1].hero);
    const checks:{condition:string;actual:number[];expected:number[]}[]=[];
    function verify(condition:string,actual:number[],expected:number[]) {
      checks.push({condition,actual,expected});
      if(JSON.stringify(actual)!==JSON.stringify(expected)) problems.push(`${name} ${id} ${condition} 实际 ${actual} 预期 ${expected}`);
    }
    switch(id) {
      case '1010001':verify('本人风、火、队友风',damage(basic,fire,ally),[1200,1000,1200]);break;
      case '1010002':verify('本人火、风、奇波火',damage(fire,basic,{...fire,source:'pet'}),[1200,1000,1200]);break;
      case '1010003':verify('全队角色和奇波效率',values(222,basic,ally,pet),[3000,3000,3000]);break;
      case '1010004':verify('暴击率与暴伤',[...values(7,basic,ally),...values(8,basic,pet)],[1500,1500,13000,13000]);break;
      case '1010005': {
        panel[7]=10000;panel[8]=20000;
        const crit={...basic,component:{...basic.component,canCrit:true}};
        const steps=[crit,heavy,crit,crit,crit,crit,crit,wait(15,basic),ally];
        verify('暴击后叠层、面板重击、上限、到期和队友',values(127,...steps),[0,500,500,1000,1500,2000,2500,0,0]);
        verify('类别面板不改变生命伤害',damage(...steps),[2000,1000,2000,2000,2000,2000,2000,1000,1000]);break;
      }
      case '1010006':verify('得印后全队共享、三层、最后一次后24秒',damage(gain,gain,gain,gain,ally,{...ally,delayMs:21750}),[1000,1080,1160,1240,1240,1000]);break;
      case '1010007':verify('只有奇波施放回全队',energy(echo,pet,basic),[0,5,5]);break;
      case '1020001':verify('全队风火、水属性对照',damage(ally,fire,other),[1250,1250,1000]);break;
      // 目标模板基础50%，溃伤额外120%，同属221。
      case '1020002':verify('未破与已破',[run([basic])[0].damage,run([basic],[],true)[0].damage],[1000,2700]);break;
      case '1020003':verify('角色、队友与奇波固定超限强度',values(229,basic,ally,pet),[200,200,200]);break;
      case '1020004': {
        const carry=step('星携技');
        verify('星携后3秒、30秒冷却',energy(heavy,carry,{...heavy,delayMs:3000},carry,heavy,{...carry,delayMs:26000},heavy),[0,0,10,10,10,10,20]);
        verify('超过3秒',energy(carry,{...heavy,delayMs:3001}),[0,0]);break;
      }
      case '1020005':verify('得印后叠层、五层、溢出不刷新',values(229,gain,gain,gain,gain,gain,gain,wait(23)),[0,50,100,150,200,250,0]);break;
      case '1020006':verify('主控限定和15秒边界',values(222,pet,basic,ally),[0,3000,0]);verify('到期',values(222,pet,wait(15)),[0,0]);break;
      case '1020007':verify('增幅星鸣给队友减伤、20秒到期',values(22,echo,ally,{...ally,delayMs:17750}),[5000,5000,0]);verify('其他职业',values(22,{...echo,actor:1}),[0]);break;
      case '1030001':panel[229]=100;verify('全队强度比例',values(229,ally,pet),[110,110]);verify('星决后重击及到期',values(127,heavy,ult,heavy,wait(14,heavy)),[0,2000,2000,0]);break;
      case '1101001':case '1101101':verify('正克制、负克制、双属性抵消与暗易伤',[
        run([basic],['冰'])[0].damage,run([basic],['木'])[0].damage,run([basic],['木','冰'])[0].damage,...damage(step('普攻','暗'),other)],[1380,900,1200,1200,1000]);break;
      case '2030001':case '2101001':case '2101101': {
        const n=id==='2030001'?50:75;
        const w=overload('风');
        verify('角色风光超限、五层与到期',values(229,basic,{...w,source:'pet'},w,overload('光'),w,w,w,w,wait(n===50?18:15)),[0,0,0,n,2*n,3*n,4*n,5*n,0]);
        verify('火超限与队友',values(229,overload('火'),basic,ally),[0,n===50?0:n,0]);break;
      }
      case '2030002':verify('光地伤后暴伤、十秒到期',values(8,other,step('普攻','光'),basic,step('普攻','地'),wait(10)),[10000,10000,15000,15000,10000]);break;
      case '2030003': {
        const steps=[gain,fire,echo,{...basic,consume:{风:1}},basic];
        verify('同属性印记与类别面板',values(125,...steps),[0,0,0,3000,0]);
        verify('类别面板不改变生命伤害',damage(...steps),[1000,1000,1000,1000,1000]);break;
      }
      case '2101002':verify('普攻重击叠六层、其他技能不刷新',values(7,echo,basic,heavy,basic,heavy,basic,heavy,basic,wait(12,echo)),[0,200,400,600,800,1000,1200,1200,0]);verify('暴伤',values(8,heavy,ally),[10400,10400]);break;
      case '2101003':case '2101102': {
        const n=id==='2101003'?1120:1300;
        verify('施放后本人24秒、队友不继承',damage(basic,pet,basic,wait(23,basic),pet,ally),[1000,1000,n,1000,1000,1000]);break;
      }
      case '2101103': {
        const steps=[echo,basic,ult,basic,heavy,echo,basic,wait(29,basic)];
        verify('星鸣星决后叠层面板、重击不叠',values(125,...steps),[2000,2000,4000,4000,4000,4000,4000,0]);
        verify('类别面板不改变生命伤害',damage(...steps),[1000,1000,1000,1000,1000,1000,1000,1000]);break;
      }
    }
    if(!checks.length) problems.push(`深渊未审 ${id}`);
    return {id,name,text,checks};
  });
  const ids=new Set(results.map(r=>r.id));
  if(!ids.size||ids.size!==results.length||!data.buffGroups.length||new Set(data.buffGroups.map(g=>g.id)).size!==data.buffGroups.length||
    data.buffGroups.some(g=>!g.buffs.length||new Set(g.buffs).size!==g.buffs.length||g.buffs.some(id=>!ids.has(id)))) problems.push('深渊名册重复、分组为空或引用缺失');
  return {results,problems};
}
