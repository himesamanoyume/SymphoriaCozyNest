import {expect,it} from 'vitest';
import {bundle,data as loadout,heroes,read} from '../combat/fixtures/data';
import {assembleTeam,targetWave,type Catalog} from '../../scripts/client/rotation-execution';
import {defaultPetBuild} from '../../src/logic/petBuild';
import {createRotationRunner,simulateRotation} from '../../src/rotation/engine';
import type {RotationSegment} from '../../src/rotation/types';
import {delayedCast,solutionToAxis} from '../../src/rotation/replay';
import {maxChoice} from '../../src/combat/optimizer/candidates';
import {solveRotation} from '../../src/rotation/solve';
import {restoreRotationSolutions} from '../../src/stores/solveResults';

const catalog:Catalog={loadout,heroes,bundle,data:read('rotation'),pets:read('pet-skills'),builds:read('pet-builds'),souls:read('soulessence')};

it('忒拉拉星鸣第54帧获得炽腾与三点能量，前五击不吃增攻，超时不预发',()=>{
  const {actors,actions,replay}=assembleTeam(catalog,[{heroId:'108001',level:100,grade:2,pet:null,equipment:[]}]);
  const input={actors:[{...actors[0],energyInitial:0}],data:catalog.data,waves:targetWave(),effects:[],strict:true};
  const echo=actions.find(a=>a.kind==='星鸣技')!,heavy=actions.find(a=>a.component.block==='10800101:2'&&!a.requirePayment)!;
  for(const segments of [[echo],replay([echo])]){
    const r=simulateRotation({...input,segments});
    expect(r.rows.map(t=>t.timeMs)).toEqual([317,383,450,517,867,950,1033,1117,1200]);
    expect(r.rows.map(t=>t.calculations![0].panel[1001])).toEqual([0,0,0,0,0,800,800,800,800]);
    expect(r.rows.map(t=>+t.energy[0].hero.toFixed(2))).toEqual([.31,.31,.31,.31,.62,3.93,3.93,3.93,3.93]);
    expect(simulateRotation({...input,segments,collectRows:false}).totalDamage).toBe(r.totalDamage);
    expect(simulateRotation({...input,segments,maxMs:899}).rows.at(-1)?.energy[0].hero).toBeCloseTo(.62);
  }
  for(const at of [15899,15900])expect(simulateRotation({...input,segments:[echo,{...heavy,delayMs:at-echo.durationMs}]}).completed).toBe(at===15899);
  const carry=actors[0].carries![0].segment;
  const entry=simulateRotation({...input,segments:[carry]}).rows;
  expect(entry.map(t=>t.calculations![0].panel[1001])).toEqual([0,0,0,0,800,800,800,800,800]);
  expect(entry.map(t=>t.marks.火??0)).toEqual([0,0,0,0,0,0,0,0,1]);
  expect(entry.at(-1)?.marksBefore?.火??0).toBe(0);
  expect(simulateRotation({...input,segments:[carry],maxMs:1482}).rows.at(-1)?.marks.火??0).toBe(0);
  const edited={...carry,parts:carry.parts!.map((p,i)=>i?p:{...p,produce:{火:2}})};
  expect(simulateRotation({...input,segments:[edited]}).rows[0].marks.火).toBe(2);
});

it('忒拉拉炽腾有效时普通重击走提前松手，保留长按许可，长按第153帧后才获得穿透',()=>{
  const {actors,actions,replay}=assembleTeam(catalog,[{heroId:'108001',level:100,grade:4,pet:null,equipment:[]}]);
  const echo=actions.find(a=>a.kind==='星鸣技')!,light=actions.find(a=>a.component.nativeElementId===108001020)!;
  const heavy=actions.find(a=>a.component.nativeElementId===108001185&&!a.requirePayment)!;
  const input={actors,data:catalog.data,waves:targetWave(),effects:[],strict:true};
  for(const segments of [[light,echo,light,heavy,light],replay([light,echo,light,heavy,light])]){
    const result=simulateRotation({...input,segments});
    expect(result.completed).toBe(true);
    const rows=result.rows.filter(t=>t.category==='重击');
    expect(rows.map(t=>t.calculations![0].result.component.hitPlayer)).toEqual([...Array(5).fill(0),...Array(5).fill(3),...Array(16).fill(1),...Array(5).fill(0)]);
    expect(rows[10].startMs-rows[5].startMs).toBe(1083);
    expect(rows.slice(22,26).map(t=>t.calculations![0].panel[29]??0)).toEqual([0,2000,2000,2000]);
    expect(simulateRotation({...input,segments,collectRows:false}).totalDamage).toBe(result.totalDamage);
  }
  for(const at of [15899,15900]){
    const r=simulateRotation({...input,segments:[echo,delayedCast(light,at-echo.durationMs)]});
    expect(r.rows.at(-1)?.calculations![0].result.component.hitPlayer).toBe(at===15899?3:0);
  }
});

it('忒拉拉中途松手仅四击，首击按实付触发，未授予炽腾或重复释放均拒绝',()=>{
  const {actors,actions,replay}=assembleTeam(catalog,[{heroId:'108001',level:100,grade:4,pet:null,equipment:[]}]);
  const input={actors,data:catalog.data,waves:targetWave(),effects:[],strict:true};
  const echo=actions.find(a=>a.kind==='星鸣技')!,releases=actions.filter(a=>a.id.endsWith(':release'));
  expect(releases).toHaveLength(2);
  const give={...echo,parts:echo.parts!.map((p,i)=>i?p:{...p,produce:{火:1}})};
  for(const release of releases){
    expect(simulateRotation({...input,segments:[release]}).completed).toBe(false);
    for(const segments of [[give,release],replay([give,release])]){
      expect(segments).toHaveLength(2);
      const r=simulateRotation({...input,segments});
      expect(r.completed,r.invalidReason).toBe(true);
      const body=r.rows.filter(t=>t.category==='重击'&&t.type==='normal');
      expect(body.map(t=>t.timeMs-t.startMs)).toEqual([833,933,1000,1067]);
      expect(body.map(t=>t.calculations![0].result.component.hitPlayer)).toEqual([2,2,2,2]);
      expect(body.map(t=>t.calculations![0].panel[29]??0)).toEqual([0,2000,2000,2000]);
      expect(body.every(t=>t.chainMs===3567)).toBe(true);
      // 实付火印会追加六秒灼烧，停手结算不能截在动作末尾。
      expect(r.killTimeMs-body[0].startMs).toBe(release.requirePayment?6833:3567);
      expect(r.rows.filter(t=>t.type==='overload'&&!t.derived).map(t=>t.timeMs-t.startMs)).toEqual(release.requirePayment?[833]:[]);
      expect(r.rows.filter(t=>t.derived==='火印记灼烧').map(t=>t.timeMs-body[0].timeMs)).toEqual(release.requirePayment?[1000,2000,3000,4000,5000,6000]:[]);
      expect(simulateRotation({...input,segments:[...segments,releases[0]]}).completed).toBe(false);
    }
  }
});

it('姬瑟贝露星鸣第67帧可接对应蓄力；两套释放的减秒、怪力及印记逐击分开',()=>{
  for(const grade of [0,1]){
    const {actors,actions,replay}=assembleTeam(catalog,[{heroId:'112001',level:100,grade,pet:null,equipment:[]}]);
    const input={actors,data:catalog.data,waves:targetWave(),effects:[],strict:true};
    const echo=actions.find(a=>a.kind==='星鸣技')!;
    for(const stage of [2,3,4,5]){
      const heavy=actions.find(a=>a.id===`0:11200101:${stage}`)!;
      for(const segments of [[echo,heavy],replay([echo,heavy])]){
        const r=simulateRotation({...input,segments});
        if(!grade&&stage>=4){expect(r.completed).toBe(false);continue;}
        expect(r.completed).toBe(true);
        const hits=r.rows.filter(t=>t.category==='重击');
        expect(hits.map(t=>t.timeMs+t.skillStates![0].starRemainingMs)).toEqual(hits.map((_,i)=>stage===2||stage===4&&i>=9?13000:16000));
        expect(hits.map(t=>t.calculations![0].panel[222])).toEqual(hits.map((_,i)=>stage===2&&i>=3||stage===4&&i>=11?3000:0));
        expect(hits[0].startMs).toBe(1117);
        if(stage===2)expect(hits.map(t=>t.timeMs-t.startMs)).toEqual([1333,1417,1733,1833,1933]);
        expect(simulateRotation({...input,segments,collectRows:false}).totalDamage).toBe(r.totalDamage);
      }
    }
    const third=actions.find(a=>a.id==='0:11200101:4:paid:雷1')!;
    if(grade){
      const rows=simulateRotation({...input,segments:[echo,third]}).rows.filter(t=>t.category==='重击'&&t.type==='normal');
      expect(rows.slice(-2).map(t=>t.calculations![0].result.component.nativeElementId)).toEqual([112001270,112001196]);
      expect(rows.slice(-2).map(t=>t.calculations![0].panel[222])).toEqual([3000,3000]);
    }
  }
});

it('诺诺普通蓄力计前段，星鸣星决直放跳过前段；第二击授攻击，付款和第五击刷新各一次',()=>{
  const {actors,actions,replay}=assembleTeam(catalog,[{heroId:'199003',level:100,grade:6,pet:null,equipment:[]}]);
  const input={actors,data:catalog.data,waves:targetWave(),effects:[],strict:true};
  const [one,two,full]=[1,2,3].map(n=>actions.find(a=>a.component.block===`19900301:charge:${n}`)!);
  expect([one,two,full].map(a=>a.durationMs)).toEqual([3600,3333,5100]);
  expect(simulateRotation({...input,segments:[two]}).rows.map(r=>r.timeMs)).toEqual([58,96,101,106,111].map(f=>Math.round(f*1000/60)));
  for(const before of [undefined,'星鸣技','星决技']){
    const lead=actions.find(a=>a.kind===before&&!a.requirePayment);
    const order=before?[lead!,full]:[full];
    for(const segments of [order,replay(order)]){
      const r=simulateRotation({...input,segments});
      const hits=r.rows.filter(t=>t.category==='重击'&&t.type==='normal'&&!t.skipped);
      expect(hits.map(t=>t.timeMs-t.startMs)).toEqual([28,78,85,90,95].map(f=>Math.round(((before?0:75)+f)*1000/60)));
      expect(hits[0].startMs).toBe(before==='星鸣技'?2083:before?3433:0);
      expect(hits[0].durationMs).toBe(before?3850:5100);
      const paid=r.rows.filter(t=>t.type==='overload'&&!t.skipped);
      expect(paid).toHaveLength(before==='星鸣技'?1:0);
      if(paid.length)expect(paid[0].timeMs).toBe(hits[1].timeMs);
      const increase=hits.map(t=>t.calculations![0].panel[1001]-actors[0].panel[1001]);
      expect(increase.slice(0,2)).toEqual([0,0]);
      expect(increase.slice(2)).toEqual(Array(3).fill(paid.length?2000:1500));
      expect(simulateRotation({...input,segments,collectRows:false}).totalDamage).toBe(r.totalDamage);
    }
  }
});

it('源千代按命中和指定窗口直达普三，保留手选鬼手和旧轴，过窗或缺定弦不能派生',()=>{
  for(const grade of [0,1,2,5,6]){
    const {actors,actions,plans,replay}=assembleTeam(catalog,['104001','102001'].map(heroId=>({heroId,level:100,grade,pet:null,equipment:[]})));
    const input={actors,data:catalog.data,waves:targetWave(),effects:[],strict:true};
    const own=actions.filter(a=>!a.actor),basic=own.find(a=>a.kind==='普攻')!,echo=own.find(a=>a.kind==='星鸣技')!;
    const full=own.find(a=>a.component.block==='10400101:3')!,ult=own.find(a=>a.kind==='星决技')!;
    const guard=plans.find(p=>!p.actor&&p.kind==='完美招架')!.segment;
    const tail=basic.parts!.slice(4).filter(p=>!p.component.ghostHand);
    const third=replay([{...basic,parts:tail}]);
    expect(third).toHaveLength(1);
    expect(third[0].durationMs).toBe(8267);
    expect(third[0].prerequisiteMissing).toBeUndefined();
    expect(simulateRotation({...input,segments:third}).completed).toBe(false);
    const auto=own.find(a=>a.component.nativeElementId===104001106);
    expect(!!auto).toBe(grade>0);
    for(const [prefix,min,at] of [[[guard],0,867],[[echo],1,1417],[[full],2,3583],[[echo,full],2,3967],[[ult],6,4900]] as const){
      for(const segments of [replay([...prefix,...third]),...(auto?[[...prefix,auto]]:[])]){
        const r=simulateRotation({...input,segments});
        expect(r.completed,`${grade}/${at} ${r.invalidReason}`).toBe(grade>=min);
        if(grade<min)continue;
        const rows=r.rows.filter(t=>t.category==='普攻');
        expect(rows).toHaveLength(27);
        expect(rows[0].startMs).toBe(at);
        expect(rows[0].timeMs-at).toBe(117);
        expect(rows.at(-1)!.timeMs-at).toBe(4000);
        expect(r.rows.some(t=>t.componentName.includes('鬼手'))).toBe(false);
        expect(simulateRotation({...input,segments,collectRows:false}).totalDamage).toBe(r.totalDamage);
      }
    }
    if(auto){
      for(const segments of [[echo,delayedCast(auto,1000)],[echo,actions.find(a=>a.actor===1&&a.kind==='普攻')!,auto],[echo,auto,auto]])
        expect(simulateRotation({...input,segments}).completed).toBe(false);
      const chosen=replay([echo,{...basic,parts:basic.parts!.slice(4)}]);
      expect(simulateRotation({...input,segments:chosen}).rows.filter(r=>r.componentName.includes('鬼手')&&!r.skipped)).toHaveLength(7);
    }
  }
});

it('源千代首击得层，按各次鬼手的扣层帧更新本体，耗尽时才触发六弦且不预支普五返还',()=>{
  for(const grade of [4,6]){
    const {actors,actions,replay}=assembleTeam(catalog,[{heroId:'104001',level:100,grade,pet:null,equipment:[]}]);
    const input={actors,data:catalog.data,waves:targetWave(),effects:[],strict:true};
    const ult=actions.find(a=>a.kind==='星决技')!,basic=actions.find(a=>a.kind==='普攻')!,echo=actions.find(a=>a.kind==='星鸣技')!;
    const i=basic.parts!.findIndex(p=>p.component.ghostHand==='third');
    const all={...basic,parts:[...basic.parts!.slice(0,i),...Array(4).fill(basic.parts![i]),...basic.parts!.slice(i+1)]};
    const handsAction=actions.find(a=>a.id.endsWith(':hands'))!,tail=actions.find(a=>a.id.endsWith(':hands:third'))!;
    expect(handsAction.parts!.map(t=>t.componentKey)).toEqual(all.parts.map(t=>t.componentKey));
    const prefix=grade===6?ult:actions.find(a=>a.component.block==='10400101:3')!;
    for(const segments of [[prefix,tail],replay([prefix,tail])]){
      const r=simulateRotation({...input,segments});
      expect(r.completed,r.invalidReason).toBe(true);
      expect(r.rows.filter(t=>t.componentName.includes('鬼手')&&!t.skipped)).toHaveLength(grade===6?12:6);
    }
    const cast=simulateRotation({...input,segments:[ult]});
    expect(cast.rows.map(t=>t.calculations![0].panel[7])).toEqual([500,...Array(6).fill(2500)]);
    expect(simulateRotation({...input,segments:[echo]}).rows[0].marks.暗).toBe(1);
    for(const segments of [[ult,all],replay([ult,all])]){
      const r=simulateRotation({...input,segments});
      const rows=r.rows.filter(t=>t.skillId===basic.skillId&&!t.skipped);
      for(const t of rows){
        const frame=Math.round((t.timeMs-t.startMs)*.06);
        const count=[73,100,126,148,...grade===6?[180,246]:[]].filter(f=>f<=frame).length;
        expect(t.calculations![0].panel[60],`第${frame}帧`).toBe(800+count*800);
        expect(t.calculations![0].panel[7],`第${frame}帧`).toBe(grade===6&&frame>=148?3500:2500);
      }
      expect(rows.filter(t=>t.componentName.includes('鬼手'))).toHaveLength(grade===6?12:6);
      expect(simulateRotation({...input,segments,collectRows:false}).totalDamage).toBe(r.totalDamage);
    }
    const fifth={...basic,parts:basic.parts!.filter(p=>!p.component.ghostHand||p.component.ghostHand==='fifth')};
    const hands=simulateRotation({...input,segments:[echo,fifth]}).rows.filter(t=>t.componentName.includes('鬼手'));
    expect(hands.map(t=>t.calculations![0].panel[7])).toEqual([2000,3000,3000]);
  }
});

it('源千代首击换波不获得105帧的六弦监听，也不提前扣除还没到达的鬼手费用',()=>{
  const {actors,actions,replay}=assembleTeam(catalog,[{heroId:'104001',level:100,grade:6,pet:null,equipment:[]}]);
  const ult=actions.find(a=>a.kind==='星决技')!,basic=actions.find(a=>a.kind==='普攻')!;
  const i=basic.parts!.findIndex(p=>p.component.ghostHand==='third');
  const all={...basic,parts:[...basic.parts!.slice(0,i),...Array(4).fill(basic.parts![i]),...basic.parts!.slice(i+1)]};
  const input={actors,data:catalog.data,waves:targetWave(),effects:[],strict:true};
  const base=simulateRotation({...input,segments:[ult,all]});
  for(const [hp,expected] of [[1,6],[base.totalDamage-base.rows.slice(7).reduce((n,t)=>n+t.damage,0)+1,12]]){
    const waves=[...targetWave(hp),...targetWave()];
    const runner=createRotationRunner({...input,waves,segments:[]});
    runner.step(ult);
    if(hp>1)runner.step(all);
    for(const fork of [runner.clone(),runner]){
      fork.step(replay([all])[0]);
      const rows=fork.finish().rows.filter(r=>r.calculations?.[0].wave===1);
      expect(rows[0].calculations![0].panel[60]).toBe(800);
      expect(rows.filter(r=>r.componentName.includes('鬼手'))).toHaveLength(expected);
    }
  }
});

it('源千代普通跃击不带鬼手，极限反击第40帧接跃击后第7帧支出，完美招架先得层再反击',()=>{
  const {actors,actions,plans,replay}=assembleTeam(catalog,[{heroId:'104001',level:100,grade:4,pet:null,equipment:[]}]);
  const input={actors,data:catalog.data,waves:targetWave(),effects:[],strict:true};
  const guard=plans.find(p=>p.kind==='完美招架')!.segment,counter=plans.find(p=>p.kind==='极限反击')!.segment;
  const jump=actions.find(a=>a.kind==='跃击')!;
  for(const segments of [[guard,counter,jump],replay([guard,counter,jump])]){
    const r=simulateRotation({...input,segments});
    expect(r.rows.slice(0,3).map(t=>[t.timeMs,t.calculations![0].panel[7]])).toEqual([[650,1500],[733,1500],[833,1500]]);
    const c=r.rows.find(t=>t.category==='极限反击')!,tail=r.rows.slice(-7);
    expect(tail[0].startMs-c.startMs).toBe(667);
    expect(tail.map(t=>t.timeMs-t.startMs)).toEqual([550,600,1017,1100,1183,1267,1367]);
    expect(tail.map(t=>t.calculations![0].panel[60])).toEqual(Array(7).fill(1600));
  }
  for(const segments of [[guard,jump],[guard,counter,delayedCast(jump,2000)]]){
    const rows=simulateRotation({...input,segments}).rows;
    expect(rows.filter(r=>r.componentName.includes('鬼手')&&!r.skipped)).toHaveLength(0);
  }
});

it('源千代普五、星鸣或星决授予一次加速满蓄，独立分支和回放不串许可',()=>{
  const {actors,actions,replay}=assembleTeam(catalog,[{heroId:'104001',level:100,grade:2,pet:null,equipment:[]}]);
  const input={actors,data:catalog.data,waves:targetWave(),effects:[],strict:true};
  const full=actions.find(a=>a.component.block==='10400101:3')!;
  for(const [kind,start] of [['普攻',5117],['星鸣技',1417],['星决技',4933]] as const){
    const lead=actions.find(a=>a.kind===kind&&!a.requirePayment)!;
    const order=[lead,full,full];
    for(const segments of [order,replay(order)]){
      const r=simulateRotation({...input,segments});
      const hits=r.rows.filter(t=>t.category==='重击');
      expect(hits.map(t=>t.timeMs-t.startMs)).toEqual([58,64,70,118,125,132,139,146,153,120,126,132,180,187,194,201,208,215].map(f=>Math.round(f*1000/60)));
      expect(hits[0].startMs).toBe(start);
      expect(hits[9].startMs).toBe(start+2833);
      expect(simulateRotation({...input,segments,collectRows:false}).totalDamage).toBe(r.totalDamage);
    }
  }
});

it('涂山小玉连按交替左右滑，风弹先到，第十三击后才结缘和产风，十秒按实际阈值计',()=>{
  const {actors,actions,replay}=assembleTeam(catalog,[{heroId:'101010',level:100,grade:4,pet:null,equipment:[]}]);
  const heavy=actions.find(a=>a.component.block==='10101001:2')!,enhanced=actions.find(a=>a.component.block==='10101001:3')!;
  const input={actors:actors.map(a=>({...a,energyInitial:0})),data:catalog.data,waves:targetWave(),effects:[],strict:true};
  for(const segments of [[heavy,heavy],replay([heavy,heavy])]){
    const result=simulateRotation({...input,segments}),hits=result.rows;
    expect(hits.map(r=>r.timeMs)).toEqual([10,21,43,48,53,58,63,87,94,118,123,128,133,138].map(f=>Math.round(f*1000/60)));
    expect(hits.map(r=>r.calculations![0].result.component.nativeElementId)).toEqual([108,108,4,4,4,4,4,108,108,4,4,4,4,4].map(n=>101010000+n));
    expect(hits[7].durationMs).toBe(3833);
    expect(hits.map(r=>r.marks.风??0)).toEqual([...Array(12).fill(0),2,2]);
    expect(hits.map(r=>r.calculations![0].panel[1229]-actors[0].panel[1229])).toEqual([...Array(13).fill(0),2500]);
    expect(simulateRotation({...input,segments,maxMs:2216}).rows.at(-1)?.marks.风??0).toBe(0);
    expect(simulateRotation({...input,segments,collectRows:false}).totalDamage).toBe(result.totalDamage);
    for(const diff of [-1,0]){
      const tail=delayedCast(enhanced,2217+10000-1250-3833+diff);
      const r=simulateRotation({...input,segments:[...segments,tail]});
      expect(r.rows.filter(row=>!row.skipped).length).toBe(diff<0?19:14);
      expect(r.rows[14].skipped??'').toBe(diff<0?'':'未获得与君结缘');
    }
  }
  const r=simulateRotation({...input,segments:[heavy,heavy,enhanced]});
  expect(r.rows.slice(14).map(t=>t.timeMs-t.startMs)).toEqual([333,517,600,683,767]);
  const control=simulateRotation({...input,actors:input.actors.map(a=>({...a,grade:3})),segments:[heavy,heavy,enhanced]});
  expect(r.rows[14].energy[0].hero-control.rows[14].energy[0].hero).toBeCloseTo(3);
  for(const diff of [-1,0]){
    const wait={...heavy,actor:-1,source:'idle' as const,delayMs:2217+3000-1250-3833+diff};
    const rows=simulateRotation({...input,segments:[heavy,heavy,wait]}).rows;
    expect(rows.at(-1)!.energy[0].hero-rows[13].energy[0].hero).toBeCloseTo(diff<0?6:9);
  }
  const base=simulateRotation({...input,segments:[heavy]}).rows;
  const waves=targetWave(base[0].damage);
  const swapped=simulateRotation({...input,waves:[...waves,...targetWave()],segments:[heavy,heavy,enhanced]});
  expect(swapped.rows.filter(row=>row.category==='重击'&&!row.skipped)).toHaveLength(8);
  expect(swapped.rows.at(-1)?.skipped).toBe('未获得与君结缘');
});

it('奇波特技与合击削韧保留开场特性，暴击分支不替换结算面板',()=>{
  for(const [pet,bonus] of [['500064',13],['500080',14]] as const) {
    const {actors,actions}=assembleTeam(catalog,[{heroId:'107001',level:100,grade:0,pet,equipment:[]}]);
    const open=actions.find(a=>a.kind==='星鸣技'&&!a.requirePayment)!,joint=actions.find(a=>a.kind==='星结合击')!;
    const technique=actions.find(a=>a.source==='pet'&&!a.requirePayment)!;
    for(const segments of [[open,joint],[technique]])for(const critical of [true,false]) {
      const effects=critical?[{id:'crit',name:'暴击',value:10,kind:'damage' as const,stacks:1,durationMs:0,scope:'team' as const,trigger:{event:'critical' as const}}]:[];
      const waves=targetWave();
      const result=simulateRotation({actors,data:catalog.data,segments,effects,waves});
      const row=result.rows.find(r=>r.derived==='奇波合击'||r.skillId===technique.skillId&&r.calculations?.length)!;
      const calc=row.calculations![0];
      const base=segments.length===1?technique.panel:actors[0].jointPet!.part.panel;
      const rate=catalog.data.weakBreak[calc.result.component.nativeElementId!]??0;
      // 鹰眼持有者蓄势待发额外给自身 12.5%；雪咒只给冰属性角色。
      const efficiency=bonus+(segments.length===1&&pet==='500064'?12.5:0);
      expect(calc.panel['222'],`${pet} ${segments.length}`).toBe((base['222']??0)+efficiency*100);
      const before=result.rows[row.index-1]?.enemies[0].toughness??waves[0].enemies[0].toughness;
      const expected=Math.round(base['230']*rate/10000*(1+(base['222']??0)/10000+efficiency/100));
      expect(before-row.enemies[0].toughness).toBe(expected);
      if(segments.length===2){
        const hero=result.rows.find(r=>r.skillId===joint.skillId)!;
        expect(hero.enemies[0].broken).toBe(false);
        expect(row.enemies[0].broken).toBe(false);
        expect(calc.jointBreak).toBe(expected);
        expect(calc.forcedBreak).toBeUndefined();
      }
    }
  }
});

it('旧轴同键连按不拆成新施放，第四次鬼手分三击且第五次拒绝',()=>{
  const team=assembleTeam(catalog,[{heroId:'104001',level:100,grade:0,pet:null,equipment:[]}]);
  const ult=team.actions.find(a=>a.kind==='星决技')!,basic=team.actions.find(a=>a.kind==='普攻')!;
  const index=basic.parts!.findIndex(p=>p.component.ghostHand==='third');
  const parts=[...basic.parts!.slice(0,index),...Array(5).fill(basic.parts![index])];
  const restored=team.replay([ult,{...basic,parts}]);
  expect(restored).toHaveLength(2);
  const result=simulateRotation({actors:team.actors,data:catalog.data,segments:restored,effects:[],waves:targetWave()});
  const hands=result.rows.filter(r=>r.componentName.includes('鬼手'));
  expect(hands.filter(r=>!r.skipped).map(r=>r.calculations![0].result.component.nativeElementId)).toEqual([104001586,104001609,104001610,104001589,104001622,104001622]);
  expect(hands.at(-1)?.skipped).toContain('连按');
  const full=team.replay([ult,{...basic,parts:[...parts,...basic.parts!.slice(index+1)]}]);
  const run=simulateRotation({actors:team.actors,data:catalog.data,segments:full,effects:[],waves:targetWave()});
  const follow=run.rows.filter(r=>r.componentName.includes('鬼手')&&!r.skipped);
  expect(follow.map(r=>r.timeMs-r.startMs)).toEqual([91,124,141,173,176,179].map(f=>Math.round(f*1000/60)));
  expect(run.rows.filter(r=>r.componentName.includes('鬼手')&&r.skipped)).toHaveLength(3);
  expect(run.rows.every((r,i)=>!i||r.timeMs>=run.rows[i-1].timeMs)).toBe(true);
});

it('智慧之灵两次充能独立攻击，换人和勇气之灵不覆盖，限时与致死精确截止',()=>{
  for(const grade of [0,1]) {
    const {actors,actions,replay}=assembleTeam(catalog,['108002','101007'].map(heroId=>({heroId,level:100,grade,pet:null,equipment:[]})));
    const echo=actions.find(a=>a.skillId==='10800212' && a.kind==='星鸣技')!;
    expect(echo.durationMs).toBe(3867);
    const other=actions.find(a=>a.actor===1&&a.kind==='普攻')!;
    const ult=actions.find(a=>a.skillId==='10800213'&&!a.requirePayment)!;
    const input={actors,data:catalog.data,effects:[],waves:targetWave(),strict:true,segments:[echo]};
    const one=simulateRotation(input);
    expect(one.actions).toBe(1);
    expect(one.rows[0]).toMatchObject({timeMs:500,damage:0});
    expect(one.rows[0].buffs.filter(b=>b.name.includes('洑流之源')).map(b=>b.remainingMs)).toEqual(Array(grade+1).fill(23500));
    const idle=(delayMs:number):RotationSegment=>({...echo,actor:-1,source:'idle',delayMs});
    const last=simulateRotation({...input,segments:[echo,idle(23999-echo.durationMs),idle(1)]}).rows.slice(-2);
    expect(last.map(r=>r.buffs.find(b=>b.name.includes('洑流之源'))?.remainingMs)).toEqual([1,undefined]);
    expect(one.rows.slice(1,5).map(r=>r.timeMs)).toEqual([1200,1233,1267,1300]);
    expect(one.rows.at(-1)?.timeMs).toBe(grade?19983:9983);
    expect(simulateRotation({...input,maxMs:1199}).totalDamage).toBe(0);
    expect(simulateRotation({...input,maxMs:1200}).totalDamage).toBe(one.rows[1].damage);
    expect(simulateRotation({...input,waves:targetWave(1)})).toMatchObject({killed:true,killTimeMs:1200,actions:1});
    for(const sequence of [[echo,echo,other],[echo,ult]]) for(const segments of [sequence,replay(sequence)]) {
      const result=simulateRotation({...input,segments});
      expect(result.completed,result.invalidReason).toBe(true);
      const hits=result.rows.filter(r=>r.derived==='智慧之灵');
      expect(hits).toHaveLength((grade?80:40)*(sequence.length===3?2:1));
      expect(hits.every((r,i)=>!i||r.timeMs>=hits[i-1].timeMs)).toBe(true);
      if(sequence.length===2)expect(result.rows.some(r=>r.derived==='勇气之灵')).toBe(true);
      expect(simulateRotation({...input,segments,collectRows:false}).totalDamage).toBe(result.totalDamage);
    }
  }
});

it('寒悠悠两次踢球与地爆分开回能，焰火引爆有独立时刻，手填间隔保留完整后摇',()=>{
  const team=assembleTeam(catalog,[{heroId:'101003',level:100,grade:0,pet:null,equipment:[]}]);
  const [a,b]=[1,2].map(n=>team.actions.find(a=>a.component.key===`10100301:heavy:${n}`)!);
  const echo=team.actions.find(a=>a.kind==='星鸣技')!;
  const input={actors:team.actors.map(a=>({...a,energyInitial:0})),data:catalog.data,effects:[],waves:targetWave(),strict:true};
  for(const segments of [[a,b],team.replay([a,b])]) {
    const {rows}=simulateRotation({...input,segments});
    expect(rows.map(r=>r.timeMs-r.startMs)).toEqual([28,30,40,51,24,27,35,43,53,66].map(f=>Math.round(f*1000/60)));
    expect(rows.map(r=>r.calculations![0].result.component.nativeElementId)).toEqual([101003066,...Array(3).fill(101003104),101003017,...Array(5).fill(101003105)]);
    expect(rows[4].startMs).toBe(1067);
    expect(rows[1].energy[0].hero).toBeGreaterThan(rows[0].energy[0].hero);
    expect(rows[3].energy[0].hero).toBe(rows[1].energy[0].hero);
  }
  const full=simulateRotation({...input,segments:[echo,a,b]});
  expect(full.rows.filter(r=>r.derived==='焰火引爆').map(r=>r.timeMs-r.startMs)).toEqual([30,54,57,61,64,28,52,55,59,62].map(f=>Math.round(f*1000/60)));
  expect(simulateRotation({...input,segments:[a,{...b,delayMs:1}]}).rows[4].startMs).toBe(4134);
});

it('芃芃第四段三组五击按衔接逐轮推进，收尾才转派生重击',()=>{
  const team=assembleTeam(catalog,[{heroId:'101007',level:100,grade:4,pet:null,equipment:[]}]);
  const basic=team.actions.find(a=>a.kind==='普攻')!,heavy=team.actions.find(a=>a.component.block==='10100701:2')!;
  for(const segments of [[basic,heavy],team.replay([basic,heavy])]) {
    const result=simulateRotation({actors:team.actors,data:catalog.data,segments,effects:[],waves:targetWave(),strict:true});
    expect(result.completed,result.invalidReason).toBe(true);
    const rows=result.rows.filter(r=>r.category==='普攻');
    expect(rows).toHaveLength(35);
    expect(rows.slice(7,22).map(r=>r.timeMs)).toEqual([89,95,101,107,113,120,124,129,135,141,145,151,157,163,169].map(f=>Math.round(f*1000/60)));
    expect(rows.at(-1)?.timeMs).toBe(4333);
    expect(result.rows[35].startMs).toBe(4333);
    expect(result.rows.slice(35).map(r=>r.timeMs-r.startMs)).toEqual([367,683,750,817,883]);
  }
});

it('直接注入与命中分开：艾妮丝首帧治疗产光，莉莉先产风后命中，星临者穿透不等复制',()=>{
  for(const [heroId,mark,at] of [['112002','光',4900],['102001','风',533],['199001','',267]] as const){
    const {actors,actions,replay}=assembleTeam(catalog,[{heroId,level:100,grade:2,pet:null,equipment:[]}]);
    const echo=actions.find(a=>a.kind==='星鸣技'&&!a.requirePayment)!;
    const effects=(heroId==='112002'?['cast','gain','heal'] as const:mark?['cast','gain'] as const:['cast'] as const).map(event=>({
      id:event,name:event,kind:'damage' as const,scope:'team' as const,value:1,stacks:2,durationMs:5000,trigger:{event}}));
    for(const segments of [[echo],replay([echo])]){
      const input={actors,data:catalog.data,waves:targetWave(),effects,segments,strict:true};
      const r=simulateRotation(input),first=r.rows[0];
      expect(first.timeMs).toBe(at);
      if(mark)expect(first.marksBefore?.[mark]).toBe(1);
      for(const {id} of effects)expect(first.buffs.find(b=>b.name.endsWith(id)),id).toMatchObject({remainingMs:5000-at,stacks:1});
      if(heroId==='102001')expect(r.rows.slice(0,2).map(t=>t.calculations![0].panel[53]-(actors[0].panel[53]??0))).toEqual([0,2000]);
      if(heroId==='199001')expect(first.buffs.find(b=>b.name.includes('明耀之光'))?.remainingMs).toBe(23733);
      expect(simulateRotation({...input,collectRows:false}).totalDamage).toBe(r.totalDamage);
    }
  }
});

it('艾妮丝普三衔接第二型，星鸣走独立减抗入口；两轮各七发，旧轴无额外治疗',()=>{
  const {actors,actions,replay}=assembleTeam(catalog,[{heroId:'112002',level:100,grade:2,pet:null,equipment:[]}]);
  const basic=actions.find(a=>a.kind==='普攻')!,echo=actions.find(a=>a.kind==='星鸣技')!;
  const heavy=actions.find(a=>a.component.nativeElementId===112002116)!;
  const regular=actions.find(a=>a.component.nativeElementId===112002078)!;
  const effects=[{id:'heal',name:'治疗计数',kind:'damage' as const,scope:'team' as const,value:1,stacks:20,durationMs:0,trigger:{event:'heal' as const}}];
  const input={actors,data:catalog.data,waves:targetWave(),effects,strict:true};
  expect(regular.durationMs).toBe(4833);
  expect(heavy.durationMs).toBe(4033);
  const expected=[35,98].flatMap(frame=>Array.from({length:7},(_,i)=>Math.round(frame*1000/60)+75*i));
  for(const first of [basic,echo])for(const segments of [[first,heavy,regular],replay([first,heavy,regular])]){
    const r=simulateRotation({...input,segments});
    expect(r.completed).toBe(true);
    const hits=r.rows.filter(row=>row.calculations?.[0].result.component.nativeElementId===112002116);
    const start=first===basic?2083:4900;
    expect(hits.map(row=>row.timeMs)).toEqual(expected.map(t=>start+t));
    expect(hits.map(row=>row.buffs.find(b=>b.name.includes('治疗计数'))?.stacks)).toEqual(Array(14).fill(1));
    expect(r.rows.at(-1)?.buffs.find(b=>b.name.includes('治疗计数'))?.stacks).toBe(2);
    expect(hits[0].chainMs).toBe(2633);
    expect(hits[1].calculations![0].result.breakdown.element-hits[0].calculations![0].result.breakdown.element).toBeCloseTo(first===echo?.08:0);
    expect(simulateRotation({...input,segments,collectRows:false}).totalDamage).toBe(r.totalDamage);
    expect(simulateRotation({...input,segments,maxMs:start+1632}).rows.filter(t=>t.category==='重击')).toHaveLength(7);
  }
  expect(simulateRotation({...input,segments:[basic,delayedCast(heavy,1)]}).rows.at(-1)?.startMs).toBe(4834);
});

it('诺诺两次独立到账，首击没有削韧加成，姬瑟贝露从入场起计时；手填一枚不补第二枚',()=>{
  for(const heroId of ['199003','112001']){
    const {actors}=assembleTeam(catalog,[{heroId,level:100,grade:2,pet:null,equipment:[]}]);
    const carry=actors[0].carries![0].segment;
    const effects=[{id:'earth',name:'地印记录',kind:'damage' as const,value:1,scope:'team' as const,stacks:2,durationMs:1500,trigger:{event:'gain' as const,element:'地',cooldownMs:500}}];
    const run=(action:RotationSegment)=>simulateRotation({actors,data:catalog.data,waves:targetWave(),effects,segments:[action],strict:true}).rows;
    const hits=run(carry);
    if(heroId==='199003'){
      expect(hits[0].marksBefore?.地).toBe(2);
      expect(hits[0].buffs.find(b=>b.name.includes('地印记录'))).toMatchObject({stacks:2,remainingMs:1450});
      expect(hits.slice(0,2).map(r=>r.calculations![0].panel[222]-actors[0].panel[222])).toEqual([0,2000]);
      expect(hits[1].buffs.find(b=>b.name.includes('嘭咚锤'))?.remainingMs).toBe(14983);
      const edited={...carry,parts:carry.parts!.map((p,i)=>i?p:{...p,produce:{地:1}})};
      expect(run(edited).at(-1)!.marks.地).toBe(1);
    }else expect(hits[0].buffs.find(b=>b.name.includes('女仆的心得'))?.remainingMs).toBe(14883);
  }
});

it('折光表皮跨角色给光标签增加强度，重复携带不叠，普通增伤乘区不变',()=>{
  for(const copies of [0,1,2]){
    const {actors,actions,replay}=assembleTeam(catalog,['109002','107001'].map((heroId,i)=>({heroId,level:100,grade:0,pet:i>=2-copies?'500206':null,equipment:[]})));
    const heavy=actions.find(a=>a.component.nativeElementId===109002040)!;
    for(const segments of [[heavy],replay([heavy])]){
      const calc=simulateRotation({actors,data:catalog.data,waves:targetWave(),segments,effects:[],strict:true}).rows[0].calculations![0];
      expect(calc.result.breakdown.strength).toBeCloseTo(1+(calc.panel[229]+(copies?(190+(copies===2?50:0))*0.22:0))/4000,6);
      expect(calc.result.breakdown.generic).toBe(1);
    }
  }
});

it('米蒂按松手窗口起点接释放动作，普射与小蓄不消耗满蓄许可，蓄电在释放帧检查',()=>{
  const {actors,actions,replay}=assembleTeam(catalog,[{heroId:'108003',level:100,grade:6,pet:null,equipment:[]}]);
  const [low,weak,full]=[124,125,126].map(el=>actions.find(a=>a.component.nativeElementId===108003000+el)!);
  const ult=actions.find(a=>a.kind==='星决技')!,echo=actions.find(a=>a.kind==='星鸣技')!;
  const input={actors,data:catalog.data,waves:targetWave(),effects:[],strict:true};
  expect([low,weak,full].map(a=>a.durationMs)).toEqual([1433,2083,2750]);
  expect(simulateRotation({...input,segments:[ult,weak]}).invalidReason).toContain('不能接小蓄');
  const order=[ult,low,full,weak,full];
  for(const segments of [order,replay(order)]){
    const result=simulateRotation({...input,segments});
    const hits=result.rows.filter(r=>r.category==='重击');
    expect(hits.map(h=>h.timeMs-h.startMs)).toEqual([17,283,433,917]);
    expect(hits.map(h=>h.durationMs)).toEqual([1433,2117,2083,2750]);
    expect(hits.map(h=>h.chainMs)).toEqual([417,650,833,2750]);
    expect(hits.map(h=>h.calculations![0].panel[1229]-actors[0].panel[1229])).toEqual([0,1500,1500,1500]);
    expect(result.rows.filter(r=>r.category==='闪电球')).toHaveLength(54);
    expect(simulateRotation({...input,segments,collectRows:false}).totalDamage).toBe(result.totalDamage);
  }
  for(const diff of [-1,0]){
    const segments=[echo,delayedCast(full,1333+24000-echo.durationMs-867+diff)];
    const rows=simulateRotation({...input,segments}).rows;
    expect(rows.filter(r=>r.category==='闪电球')).toHaveLength(diff<0?36:12);
  }
  for(const maxMs of [916,917])expect(simulateRotation({...input,segments:[full],maxMs}).rows).toHaveLength(maxMs===917?1:0);
});

it('米蒂满蓄先产雷与授强度，第4帧清蓄电；命中才有追猎，闪电球不继承重击增伤',()=>{
  const {actors,actions,replay}=assembleTeam(catalog,[{heroId:'108003',level:100,grade:6,pet:null,equipment:[]}]);
  const ult=actions.find(a=>a.kind==='星决技')!,full=actions.find(a=>a.component.nativeElementId===108003126)!;
  const effects=[{id:'release',name:'释放记录',kind:'damage' as const,scope:'team' as const,value:1,stacks:2,durationMs:5000,trigger:{event:'chargeRelease' as const}}];
  for(const segments of [[ult,full],replay([ult,full])]){
    const input={actors,data:catalog.data,waves:targetWave(),segments,effects,strict:true};
    const r=simulateRotation(input),shot=r.rows.find(t=>t.category==='重击')!,ball=r.rows.find(t=>t.category==='闪电球')!;
    expect(shot.timeMs-shot.startMs).toBe(283);
    expect(shot.marksBefore?.雷).toBe(4);
    expect(shot.calculations![0].panel[58]-actors[0].panel[58]).toBe(4000);
    expect(shot.calculations![0].panel[1229]-actors[0].panel[1229]).toBe(1500);
    expect(shot.buffs.find(b=>b.name.includes('释放记录'))).toMatchObject({remainingMs:4950,stacks:1});
    expect(shot.calculations![0].result.breakdown.element).toBeCloseTo(1.4);
    expect(ball.calculations![0].result.breakdown.element).toBeCloseTo(1.38);
    expect(r.rows.filter(t=>t.category==='闪电球')).toHaveLength(36);
    expect(simulateRotation({...input,collectRows:false}).totalDamage).toBe(r.totalDamage);
  }
});

it('阿比入场零帧减伤，第75帧刷新；星决最后一击才开启重击增伤，截断不预付',()=>{
  const {actors,actions,replay}=assembleTeam(catalog,[{heroId:'107003',level:100,grade:6,pet:null,equipment:[]}]);
  const ult=actions.find(a=>a.kind==='星决技'&&!a.requirePayment)!,carry=actors[0].carries![0].segment;
  const input={actors,data:catalog.data,waves:targetWave(),effects:[],strict:true};
  const rows=simulateRotation({...input,segments:[carry,ult]}).rows;
  expect(rows[0].buffs.some(b=>b.remainingMs===7033)).toBe(true);
  const first=rows.find(r=>r.skillId===ult.skillId)!;
  expect(first.timeMs).toBe(1450+2517);
  expect(first.buffs.some(b=>b.remainingMs===8000+1250-first.timeMs)).toBe(true);
  for(const segments of [[ult],replay([ult])]){
    const result=simulateRotation({...input,segments});
    expect(result.rows.map(t=>t.calculations![0].panel['21:301']??0)).toEqual([...Array(11).fill(0),1800]);
    expect(result.rows.at(-1)!.timeMs).toBe(3783);
    expect(simulateRotation({...input,segments,maxMs:3782}).rows).toHaveLength(11);
  }
});

it('星鸣冷却结束后再等一百毫秒，零帧施放正好叠层；首击才到期的候选少一层',async()=>{
  const {actors,actions,replay}=assembleTeam(catalog,[{heroId:'108003',level:100,grade:6,pet:null,equipment:[]}]);
  const echo=actions.find(a=>a.kind==='星鸣技'&&!a.requirePayment)!;
  const effects=[{id:'cast',name:'施放记录',kind:'damage' as const,scope:'team' as const,value:100,stacks:2,durationMs:30000,trigger:{event:'cast' as const,cooldownMs:24100}}];
  const input={actors,data:catalog.data,waves:targetWave(),effects,strict:true,maxMs:26550,segments:[]};
  const delay=24100-2450;
  const run=(ms:number)=>simulateRotation({...input,segments:[echo,delayedCast(echo,ms)]});
  const exact=run(delay);
  expect(run(delay-1).totalDamage).toBeLessThan(exact.totalDamage);
  const best=(await solveRotation({...input,auto:true,actions:[echo]})).solutions[0];
  expect(best.segments.map(a=>a.delayMs)).toEqual([0,delay]);
  for(const segments of [best.segments,replay(best.segments)]){
    const r=simulateRotation({...input,segments});
    expect(r.rows[11].startMs).toBe(24100);
    expect(r.totalDamage).toBe(exact.totalDamage);
    expect(simulateRotation({...input,segments,collectRows:false}).totalDamage).toBe(best.totalDamage);
  }
});

it('米蒂星鸣第80帧、星决第114帧生效，蓄电与主控雷伤分列',()=>{
  const {actors,actions,replay}=assembleTeam(catalog,[{heroId:'108003',level:100,grade:6,pet:null,equipment:[]}]);
  for(const a of actions.filter(a=>!a.requirePayment&&['星鸣技','星决技'].includes(a.kind!)))for(const segments of [[a],replay([a])]){
    const input={actors,data:catalog.data,waves:targetWave(),effects:[],segments,strict:true};
    const r=simulateRotation(input),hits=r.rows;
    if(a.kind==='星鸣技'){
      expect(hits.slice(0,5).map(h=>h.timeMs)).toEqual([133,350,583,1267,1350]);
      expect(hits[0].marksBefore?.雷).toBe(1);
      expect(hits[0].buffs.find(b=>b.name.includes('破穹之翼'))?.remainingMs).toBe(23867);
    }
    for(const row of hits)expect(row.calculations![0].panel[58]-actors[0].panel[58]).toBe(a.kind==='星决技'?4000:row.timeMs<1333?0:2000);
    if(a.kind==='星决技')expect(hits[0].buffs.filter(b=>b.remainingMs===21317)).toHaveLength(2);
    expect(simulateRotation({...input,collectRows:false}).totalDamage).toBe(r.totalDamage);
  }
});

it('离场免疫只排除施放者，换入者沿用实际授予时刻；莉莉的风伤与守护独立计时',()=>{
  for(const [heroId,at,name] of [['112002',917,'后勤保障'],['199001',733,'星辉之环'],['102001',850,'骑士加护']] as const){
    const {actors,actions}=assembleTeam(catalog,[heroId,'101007'].map(id=>({heroId:id,level:100,grade:2,pet:null,equipment:[]})));
    const segments=[0,1].map(actor=>actions.find(a=>a.actor===actor&&a.kind==='普攻')!);
    const {rows}=simulateRotation({actors,data:catalog.data,waves:targetWave(),segments,effects:[],strict:true});
    const row=rows.find(r=>r.actor===0&&r.carry==='leave')!,incoming=rows.find(r=>r.actor===1)!;
    expect(row.timeMs-row.startMs).toBe(at);
    if(heroId==='102001')expect(row.buffs.filter(b=>b.name.includes(name)).map(b=>b.remainingMs).sort()).toEqual([14150,6000]);
    else {
      expect(row.buffs.some(b=>b.name.includes(name))).toBe(false);
      expect(incoming.buffs.find(b=>b.name.includes(name))?.remainingMs).toBe(24000+row.timeMs-incoming.timeMs);
    }
  }
});

it('卡塔露首击已持盾，星决第230帧产地；交接后破盾保留独立的离场加攻',()=>{
  const {actors,actions,replay}=assembleTeam(catalog,['108005','101007'].map(heroId=>({heroId,level:100,grade:6,pet:null,equipment:[]})));
  const echo=actions.find(a=>a.actor===0&&a.kind==='星鸣技'&&!a.requirePayment)!;
  const ult=actions.find(a=>a.actor===0&&a.kind==='星决技')!,heavy=actions.find(a=>a.actor===0&&a.kind==='重击')!;
  const basic=actions.find(a=>a.actor===1&&a.kind==='普攻')!;
  for(const attack of [ult,heavy])for(const segments of [[echo,attack],replay([echo,attack])]){
    const result=simulateRotation({actors,data:catalog.data,segments,effects:[],waves:targetWave(),strict:true});
    const hits=result.rows.filter(r=>r.skillId===attack.skillId);
    expect(hits[0].buffs.some(b=>b.id.includes('108005:protected'))).toBe(true);
    const prior=result.rows[hits[0].index-1];
    expect(hits[0].skillStates![0].starRemainingMs).toBeCloseTo(prior.skillStates![0].starRemainingMs-(hits[0].timeMs-prior.timeMs)-1000,2);
    if(attack===ult)expect(hits.map(r=>r.marks.地)).toEqual([1,1,1,2,2,2,2]);
  }
  const segments=replay([heavy,{...basic,parts:basic.parts!.map((p,i)=>i?p:{...p,beforeAction:{shieldLost:true}})}]);
  const result=simulateRotation({actors,data:catalog.data,segments,effects:[],waves:targetWave(),strict:true});
  const first=result.rows.find(r=>r.actor===1&&r.category==='普攻')!;
  expect(first.buffs.some(b=>b.id.includes('108005:protected'))).toBe(false);
  expect(first.buffs.some(b=>b.name.includes('护盾交接'))).toBe(true);
});

it('卡塔露三段普通攻击逐击分属火九击和地四击，末组有完整后摇',()=>{
  const team=assembleTeam(catalog,[{heroId:'108005',level:100,grade:0,pet:null,equipment:[]}]);
  const basic=team.actions.find(a=>a.kind==='普攻')!;
  const result=simulateRotation({actors:team.actors,data:catalog.data,segments:team.replay([basic]),effects:[],waves:targetWave(),strict:true});
  expect(result.rows.map(r=>r.timeMs)).toEqual([15,21,39,44,49,69,75,102,122,129,134,139,144].map(f=>Math.round(f*1000/60)));
  expect(result.rows.map(r=>r.element).join('')).toBe('火'.repeat(9)+'地'.repeat(4));
  expect(result.killTimeMs).toBe(4483);
});

it('芃芃派生重击切入第二套九击，分时产地；法兰塔的烙印和风印使用普通星鸣轨道',()=>{
  for(const heroId of ['101007','111001']) {
    const {actors,actions,replay}=assembleTeam(catalog,[{heroId,level:100,grade:0,pet:null,equipment:[]}]);
    const basic=actions.find(a=>a.kind==='普攻')!,echo=actions.find(a=>a.kind==='星鸣技')!;
    const boxing=heroId==='101007';
    const segments=boxing?[basic,actions.find(a=>a.component.block==='10100701:2')!,echo,basic]:[echo,actions.find(a=>a.component.block==='11100101:chase:1')!];
    for(const axis of [segments,replay(segments)]) {
      const result=simulateRotation({actors,segments:axis,data:catalog.data,waves:targetWave(),effects:[],strict:true});
      expect(result.completed,result.invalidReason).toBe(true);
      const rows=result.rows.filter(r=>r.skillId===echo.skillId);
      expect(rows.map(r=>r.timeMs-r.startMs)).toEqual((boxing?[7,10,14,18,22,27,31,38,58]:[11,29,38,46,69,73]).map(f=>Math.round(f*1000/60)));
      expect(rows.map(r=>r.marks[boxing?'地':'风'])).toEqual(boxing?[1,1,1,1,1,1,2,2,2]:[1,1,1,1,1,2]);
      expect(rows[0].chainMs).toBe(boxing?2433:1667);
    }
  }
});

it('枫糖法阵每半秒只给当时主控续期，切人不转送旧层，后台保留各自的最后一次',()=>{
  const {actors,actions}=assembleTeam(catalog,['199008','108001'].map(heroId=>({heroId,level:100,grade:0,pet:null,equipment:[]})));
  const ult=actions.find(a=>!a.actor&&a.kind==='星决技')!;
  const idle=(delayMs:number):RotationSegment=>({...ult,actor:-1,source:'idle',delayMs});
  const effects=[{id:'count',name:'生成计数',kind:'damage' as const,scope:'team' as const,value:1,stacks:30,durationMs:0,trigger:{event:'mapleField' as const}}];
  const input={actors:actors.map(a=>({...a,carries:[]})),data:catalog.data,waves:targetWave(),strict:true,effects};
  const remaining=(row:ReturnType<typeof simulateRotation>['rows'][number])=>row.buffs.find(b=>b.id.includes('19900813'))?.remainingMs;
  const solo=simulateRotation({...input,segments:[ult,idle(21682-ult.durationMs),idle(1)]});
  expect(solo.rows.filter(r=>!r.derived&&r.actor===0).map(remaining)).toEqual([undefined,undefined,undefined,undefined,9983,9933,9883]);
  expect(solo.rows.slice(-2).map(remaining)).toEqual([1,undefined]);
  expect(solo.rows.at(-1)!.buffs.find(b=>b.name.includes('生成计数'))?.stacks).toBe(1);
  const next=actions.find(a=>a.actor===1&&a.kind==='普攻')!;
  const probe={...next,parts:undefined,durationMs:1,chainMs:1};
  const segments=[ult,idle(5350-ult.durationMs),probe,idle(81),idle(1),idle(9999),idle(6000)];
  const r=simulateRotation({...input,segments});
  expect(r.completed).toBe(true);
  expect(r.rows.filter(t=>t.timeMs>=5601&&t.timeMs<=5683).map(t=>[t.timeMs,remaining(t)])).toEqual([[5601,undefined],[5601,undefined],[5682,undefined],[5683,10000]]);
  expect(r.rows.filter(t=>t.derived==='法阵周期'&&t.timeMs===6183).map(remaining)).toEqual([9000]);
  expect(r.rows.slice(-2).map(remaining)).toEqual([6001,1]);
  expect(simulateRotation({...input,segments,collectRows:false}).totalDamage).toBe(r.totalDamage);
});

it('枫糖首次星决先七击，再获得连击和天赋；法阵与二定弦子动作分时，截止和换波不补发',()=>{
  const {actors,actions,replay}=assembleTeam(catalog,[{heroId:'199008',level:100,grade:2,pet:null,equipment:[]}]);
  const ult=actions.find(a=>a.kind==='星决技')!;
  const input={actors,data:catalog.data,waves:targetWave(),effects:[],strict:true,segments:replay([ult])};
  const r=simulateRotation(input);
  expect(r.completed).toBe(true);
  const body=r.rows.filter(t=>!t.derived);
  expect(body.map(t=>t.timeMs)).toEqual([2000,2050,2100,2150,2200,2250,2300]);
  expect(body.map(t=>t.marks)).toEqual([...Array(6).fill({木:1}),{木:1,光:2}]);
  expect(r.rows.filter(t=>t.derived==='喵喵连击').map(t=>t.timeMs)).toEqual(Array.from({length:10},(_,i)=>3183+1000*i));
  expect(r.rows.filter(t=>t.derived==='连击爆炸').map(t=>t.timeMs)).toEqual([4100,4150,4200,4250]);
  expect(r.rows.find(t=>t.derived==='法阵周期')!.buffs.some(b=>b.name.includes('喵呜斗志'))).toBe(true);
  expect(simulateRotation({...input,collectRows:false}).totalDamage).toBe(r.totalDamage);
  expect(simulateRotation({...input,maxMs:4099}).rows.some(t=>t.derived==='连击爆炸')).toBe(false);
  const hp=r.rows.filter(t=>t.timeMs<4100).reduce((n,t)=>n+t.damage,0)+1;
  const waves=[...targetWave(hp),{...targetWave()[0],id:'next'}];
  expect(simulateRotation({...input,waves}).rows.filter(t=>t.derived==='连击爆炸').map(t=>t.timeMs)).toEqual([4100]);
});

it('法阵在本体清波后的后摇仍逐秒选敌，原目标连击爆炸不转移，空档只跳过实际错过的检查',()=>{
  const {actors,actions,replay}=assembleTeam(catalog,[{heroId:'199008',level:100,grade:2,pet:null,equipment:[]}]);
  const ult=actions.find(a=>a.kind==='星决技')!;
  const input={actors,data:catalog.data,waves:targetWave(),effects:[],strict:true,segments:replay([ult])};
  const hp=simulateRotation(input).rows.filter(t=>!t.derived&&t.timeMs<=2200).reduce((sum,t)=>sum+t.damage,0)+1;
  for(const gapMs of [0,933,934,1933,1934])for(const maxMs of [3183,4183,6000]){
    const args={...input,waves:[{...targetWave(hp)[0],gapMs},{...targetWave()[0],id:'next'}],maxMs};
    const r=simulateRotation(args);
    expect(r.rows.filter(t=>!t.derived).at(-1)?.timeMs).toBe(2250);
    const expected=[3183,4183,5183].filter(at=>at>=2250+gapMs&&at<=maxMs);
    expect(r.rows.filter(t=>t.derived==='法阵周期').map(t=>t.timeMs),`${gapMs}/${maxMs}`).toEqual(expected);
    expect(r.rows.filter(t=>t.timeMs>2250).every(t=>t.calculations?.[0].wave===1)).toBe(true);
    expect(simulateRotation({...args,collectRows:false}).totalDamage).toBe(r.totalDamage);
  }
});

it('枫糖星鸣首段起手后一帧检查连击，第二段末击产光，增伤不得回溯七击',()=>{
  const {actors,actions,replay}=assembleTeam(catalog,[{heroId:'199008',level:100,grade:0,pet:null,equipment:[]}]);
  const find=(key:string)=>actions.find(a=>a.id===`0:199008${key}`)!;
  const ult=find('13:0'),first=find('12:0'),second=find('12:1');
  const run=(...segments:RotationSegment[])=>simulateRotation({actors,data:catalog.data,waves:targetWave(),effects:[],strict:true,segments:replay(segments)});
  const r=run(ult,first,second,find('01:0'));
  const echo=r.rows.filter(t=>t.skillId==='19900812');
  expect(echo.map(t=>t.timeMs-t.startMs)).toEqual([867,300,383,467,550,633,717,883]);
  expect(echo.map(t=>t.marks.光)).toEqual([3,3,3,3,3,3,3,4]);
  expect(echo[1].startMs-echo[0].startMs).toBe(1000);
  expect(echo.slice(1).every(t=>t.buffs.filter(b=>b.name.includes('闪亮旋风')).length===1)).toBe(true);
  expect(r.rows.find(t=>t.category==='普攻')!.buffs.filter(b=>b.name.includes('闪亮旋风'))).toHaveLength(2);
  for(const wait of [5933,5934])expect(run(ult,first,delayedCast(second,wait)).completed).toBe(wait===5933);
  // 重击第41帧获得连击，五次实际接触仍保留动作末；第一段第1帧读取连击。
  const heavy=find('01:1');
  for(const wait of [6798,6799])expect(run(heavy,delayedCast(first,wait),second).completed).toBe(wait===6798);
});

it('璐璐卡普三和星鸣可接速蓄，普通二段不自动产水或减防，三档按两轮发射结算',()=>{
  const {actors,actions,replay}=assembleTeam(catalog,[{heroId:'108002',level:100,grade:0,pet:null,equipment:[]}]);
  const [first,second,third]=[1,2,3].map(n=>actions.find(a=>a.component.block===`10800201:${n}`)!);
  const basic=actions.find(a=>a.kind==='普攻')!,echo=actions.find(a=>a.kind==='星鸣技')!;
  const input={actors,data:catalog.data,waves:targetWave(),effects:[],strict:true};
  for(const prev of [undefined,basic,echo])for(const action of [first,second,third]){
    const order=prev?[prev,action]:[action];
    for(const segments of [order,replay(order)]){
      const result=simulateRotation({...input,segments});
      const hits=result.rows.filter(r=>r.category==='重击');
      const f=action===first?10:action===second?(prev?71:117):prev?116:184;
      const at=Math.round(f*1000/60),secondAt=at+(action===third?500:110);
      const count=action===first?3:action===second?4:9;
      expect(hits.map(r=>r.timeMs-r.startMs)).toEqual(Array.from({length:count},(_,i)=>i<(count===9?4:1)?at:secondAt));
      expect(hits[0].durationMs).toBe(action===first?2517:action===second?(prev?3500:4267):prev?4517:5667);
      expect(hits[0].startMs).toBe(prev===basic?2283:prev===echo?867:0);
      const trigger=action===third?4:prev&&action===second?0:Infinity;
      expect(hits.map(r=>r.marks.水??0)).toEqual(hits.map((_,i)=>Number(i>=trigger)));
      const defense=hits.map(r=>r.calculations![0].result.breakdown.defense);
      expect(defense.at(-1)!>defense[0]).toBe(Number.isFinite(trigger));
      expect(simulateRotation({...input,segments,collectRows:false}).totalDamage).toBe(result.totalDamage);
    }
  }
  const delayed=simulateRotation({...input,segments:[echo,delayedCast(second,1)]}).rows.filter(r=>r.category==='重击');
  expect(delayed[0]).toMatchObject({startMs:3868,durationMs:4267});
  expect(delayed[0].marks.水??0).toBe(0);
});

it('璐璐卡四定弦在第221帧起四秒内可直接施放第三段，等待走完整后摇，授权只用一次',()=>{
  for(const grade of [3,4]) {
    const {actors,actions,replay}=assembleTeam(catalog,[{heroId:'108002',level:100,grade,pet:null,equipment:[]}]);
    const ult=actions.find(a=>a.kind==='星决技'&&!a.requirePayment)!,heavy=actions.find(a=>a.component.block==='10800201:3')!;
    for(const delayMs of [0,1182,1183]) {
      const order=[ult,{...heavy,delayMs,parts:heavy.parts!.map((p,i)=>i?p:{...p,delayMs})},heavy];
      for(const segments of [order,replay(order)]) {
        const result=simulateRotation({actors,segments,data:catalog.data,waves:targetWave(),effects:[],strict:true});
        const hits=result.rows.filter(r=>r.skillId==='10800201');
        expect(hits).toHaveLength(18);
        const instant=grade===4&&delayMs<1183;
        expect(hits[0].timeMs-hits[0].startMs).toBe(instant?167:3067);
        expect(hits[4].timeMs-hits[0].timeMs).toBe(500);
        expect(hits[0].durationMs).toBe(instant?2517:5667);
        expect(hits[9].timeMs-hits[9].startMs).toBe(3067);
        expect(hits[4].marks.水).toBe(1);
      }
    }
  }
});

it('保留原奇波行键，逐框还原同倍率、交错和同帧攻击，收尾不漏削韧',()=>{
  for(const [id,frames,els] of [
    ['500026',[56,78,81,84,87,90,130,135,141,148,153,158],[43,42,42,42,42,42,43,43,43,43,43,43]],
    ['500181',[22,34,46,58,70,82,94,121,132,135,138],[1,5,1,5,1,5,1,6,2,2,2]],
    ['500255',[31,34,92,95,98,149,154,159,164,169],[0,0,2,2,2,4,4,4,4,4]],
    ['500639',[24,29,34,105,126,172,183,186,189],[2,2,2,3,3,7,8,8,8]],
    ['500262',[24,49,61,112,144,149,154],[2,2,11,10,4,4,4]],
    ['500067',[20,20,34,34,48,48,77],[2,2,2,2,2,2,1]],
    ['500601',[14,19,28,93,117,122,125,128,198,205,212,220,227],[0,0,5,1,2,3,3,3,6,6,6,6,6]],
  ] as const) {
    const {pet,run,replay}=example(id);
    for(const axis of [[pet],replay([pet])]) {
      const rows=run(axis).rows.filter(r=>!r.derived);
      expect(rows.map(r=>r.timeMs),id).toEqual(frames.map(f=>Math.round(f*1000/60)));
      expect(rows.map(r=>r.calculations![0].result.component.nativeElementId),id).toEqual(els.map(n=>+id*1000+n));
      expect(rows.at(-1)!.enemies[0].toughness,id).toBeLessThan(rows[0].enemies[0].toughness);
      if(id==='500255') expect(rows.map(r=>r.calculations![0].result.component.ratio)).toEqual([...Array(5).fill(204),...Array(5).fill(136)]);
      if(id==='500601')expect(rows.slice(0,2).map(r=>r.marks.地??0)).toEqual([0,1]);
    }
  }
});

it('布鲁达第13帧获得架势效率，六击冲锋三击收尾，旧合计行与新轴均只施放一次',()=>{
  const {pet,run,replay}=example('500186');
  const r=run([pet]);
  expect(r.rows.map(x=>x.timeMs)).toEqual([417,450,500,533,567,600,817,883,950]);
  expect(r.rows.map(x=>x.calculations![0].result.component.nativeElementId)).toEqual([...Array(6).fill(500186001),...Array(3).fill(500186002)]);
  expect(r.rows[0].buffs.find(b=>b.id==='petCast:0:50018602:222')?.remainingMs).toBe(15800);
  expect(r.rows[8].enemies[0].toughness).toBeLessThan(r.rows[5].enemies[0].toughness);
  for (const parts of [pet.parts!,pet.parts!.slice(0,1)]) {
    const restored=run(replay([{...pet,parts}]));
    expect(restored).toMatchObject({completed:true,actions:1,totalDamage:r.totalDamage,killTimeMs:2300});
    expect(restored.rows.map(x=>x.timeMs)).toEqual(r.rows.map(x=>x.timeMs));
  }
});

it('幻惑之风第68帧给搭档增益和风印，双股按重复碰撞间隔各结算四次',()=>{
  const {pet,actors,run,replay}=example('500185');
  const r=run([pet]);
  expect(r.rows.map(x=>x.timeMs)).toEqual([1300,1300,1800,1800,2300,2300,2800,2800]);
  expect(r.rows.map(x=>x.marks.风)).toEqual(Array(8).fill(1));
  const partial=simulateRotation({actors,segments:[pet],waves:targetWave(),data:catalog.data,effects:[],maxMs:2299});
  expect(partial.rows).toHaveLength(4);
  expect(run(replay([pet])).totalDamage).toBe(r.totalDamage);
  const idle=(delayMs:number):RotationSegment=>({...pet,source:'idle',actor:-1,delayMs});
  const last=run([pet,idle(17132-2800),idle(1)]).rows.slice(-2);
  expect(last.map(x=>x.buffs.find(b=>b.id.includes(':50018502:'))?.remainingMs)).toEqual([1,undefined]);
});

it('四种单组奇波按发射时差结算，首发与回填一致，火系队友增益在独立时刻生效',()=>{
  for (const [id,times,buffAt] of [['500138',[1600,1700,1750],750],['500139',[1250,1350,1450,1550,1650,1750],983],
    ['500516',[1567,1567,1667,1667,1767,1767,1867,1867],0],['500748',[3150,3200,3900,3983,4033],0]] as const) {
    const team=assembleTeam(catalog,[{heroId:'101003',level:100,grade:0,pet:id,equipment:[]}]);
    const pet=team.actions.find(a=>a.kind==='特技'&&!a.requirePayment)!;
    const run=(segments:RotationSegment[])=>simulateRotation({actors:team.actors,segments,waves:targetWave(),data:catalog.data,effects:[],strict:true});
    const result=run([pet]);
    expect(result.rows.filter(r=>!r.derived).map(r=>r.timeMs),id).toEqual(times);
    expect(run(team.replay([pet])).totalDamage).toBe(result.totalDamage);
    if (id==='500139') expect(result.rows.map(r=>r.marks.火)).toEqual(Array(6).fill(1));
    if (!buffAt) continue;
    const idle=(delayMs:number):RotationSegment=>({...pet,source:'idle',actor:-1,delayMs});
    const rows=run([pet,idle(buffAt+15999-pet.durationMs),idle(1)]).rows;
    expect(rows.slice(-2).map(row=>row.buffs.find(b=>b.id.includes(`:${pet.skillId}:`))?.remainingMs),id).toEqual([1,undefined]);
  }
});

it.each(['500207','500208','500209'])('鹿类特技 %s 直接攻击后才生成区域，第二击产木，33帧起八秒攻击增益',id=>{
  const team=assembleTeam(catalog,[{heroId:'107002',level:100,grade:0,pet:id,equipment:[]}]);
  const pet=team.actions.find(a=>a.kind==='特技')!;
  const run=(segments:RotationSegment[],maxMs=600000)=>simulateRotation({actors:team.actors,segments,waves:targetWave(),data:catalog.data,effects:[],strict:true,maxMs});
  const result=run([pet]);
  expect(result.rows.map(r=>[r.timeMs,r.marks.木??0])).toEqual([[467,0],[500,1]]);
  expect(result.killTimeMs).toBe(1583);
  expect(run([pet],499).rows).toHaveLength(1);
  expect(run(team.replay([pet])).totalDamage).toBe(result.totalDamage);
  const idle=(delayMs:number):RotationSegment=>({...pet,source:'idle',actor:-1,delayMs});
  const rows=run([pet,idle(8549-1583),idle(1)]).rows;
  const remaining=rows.map(r=>r.buffs.find(b=>b.id.includes(`:${id}01:`))?.remainingMs);
  expect(remaining).toEqual([undefined,undefined,1,undefined]);
});

it('散射逐枚、双注入与持续接触分别计时，合击、分享轴和时限内的简算保留相同前缀',()=>{
  for(const [id,times] of [
    ['500180',[333,483,633,783,933,1083,1417]],['500575',[767,827,887,947,1007,1067,1127,1187,1247,1950]],
    ['500714',[550,750,950,1267,3567]],['500715',[533,733,933,1133,1483,5217]],
    ['500747',[700,750,800,850,900,1750,1750]],['500082',[750,900,950,1833]],['500260',[750,1250,1750]],
    ['500220',[833,867,883,917,950,1033,1067,1083,1117,1150,...Array(10).fill(3783)]],
    ['500313',[400,466,650,700,867,933,1083,1083,1217,1250,1283,1367,1400,1417,1517,1517,1667,1700,1717,1767,1817,1833,1967,2017,2017,4017,4017,4017,4017]],
  ] as const) {
    const {actors,pet,run,replay}=example(id);
    const direct=run([pet]).rows.filter(r=>!r.derived&&r.type==='normal');
    expect(direct.map(r=>r.timeMs),id).toEqual(times);
    const input={actors,data:catalog.data,effects:[],segments:replay([pet]),waves:targetWave(),strict:true};
    expect(simulateRotation(input).totalDamage,id).toBe(run([pet]).totalDamage);
    expect(simulateRotation({...input,waves:targetWave(1)}).killTimeMs,id).toBe(times[0]);
    for(const maxMs of [times[0]-1,times[0],times[1]-1,times[1]]) {
      const result=simulateRotation({...input,maxMs});
      expect(result.rows.map(r=>r.timeMs),id).toEqual(times.filter(t=>t<=maxMs));
      expect(simulateRotation({...input,maxMs,collectRows:false}).totalDamage,id).toBe(result.totalDamage);
    }
    if(id==='500313') {
      expect(direct[0].marks.光).toBe(2);
      const attack=direct.map(r=>r.calculations![0].panel[1]);
      expect(attack[20]).toBeGreaterThan(attack[19]);
      expect(attack.slice(20)).toEqual(Array(9).fill(attack[20]));
    }
    if(id==='500220')expect(direct[9].enemies[0].toughness).toBeLessThan(direct[0].enemies[0].toughness);
  }
});

it('自身攻击、搭档暴击和区域燃烧按独立注入帧生效，风舞在消散前封顶',()=>{
  for(const [id,frame,amount] of [['500157',36,0.025],['500158',25,0.05]] as const) {
    const {pet,run,actors}=example(id);
    const row=run([pet]).rows[0];
    expect(row.marks.火).toBe(1);
    expect(row.buffs.find(b=>b.id===`petCast:0:${pet.skillId}:1001`)?.remainingMs).toBe(16000+Math.round(frame*1000/60)-row.timeMs);
    expect(row.calculations![0].panel[1]).toBeCloseTo(pet.panel[1]+amount*actors[0].petCombat!.base[1]);
  }
  const wings=example('500056'),hits=wings.run([wings.pet]).rows;
  expect(hits.map(r=>r.timeMs)).toEqual([567,567,617,617,617,667,667,667,667,...Array(27).fill(2333)]);
  expect(hits[9].calculations![0].panel[7]-hits[8].calculations![0].panel[7]).toBe(500);
  const fire=example('500085'),rows=fire.run([fire.pet,fire.basic]).rows;
  expect(rows.filter(r=>r.derived==='奇波周期').map(r=>r.timeMs)).toEqual(Array.from({length:10},(_,k)=>1917+k*1000));
  const hero=rows.find(r=>r.skillId===fire.basic.skillId)!;
  expect(hero.buffs.find(b=>b.id.includes(':50008503:'))?.remainingMs).toBe(17500-hero.timeMs);
  for(const [id,cap,end] of [['500305',10,[4217,4300,4383,4467]],['500306',15,[6333,6450,6533,6617]]] as const) {
    const storm=example(id),rows=storm.run([storm.pet]).rows.filter(r=>!r.derived&&r.type==='normal');
    expect(rows.slice(-4).map(r=>r.timeMs)).toEqual(end);
    expect(rows.slice(-4).map(r=>r.buffs.find(b=>b.id===`petSelf:0:${storm.pet.skillId}`)?.stacks)).toEqual(Array(4).fill(cap));
  }
});

it('四招先攻击后获得的搭档增益仅作用于后续合击，五秒雾气与十秒减抗、三十秒中毒分开',()=>{
  for (const id of ['500055','500244','500245','500246']) {
    const {run,pet,joint,base}=example(id);
    const rows=run([pet,joint]).rows;
    const attr=id==='500055'?7:id.startsWith('5002')?1:8;
    expect(rows[0].calculations![0].panel[attr]??0,id).toBe(base[attr]??0);
    const hit=rows.find(r=>r.derived==='奇波合击')!;
    expect(hit.calculations![0].panel[attr],id).toBeGreaterThan(base[attr]??0);
    // 暴风翎羽第172帧注入，动作298帧，后摇已占用2100毫秒。
    expect(hit.buffs.find(b=>b.id.startsWith(`petCast:0:${pet.skillId}:`))?.remainingMs,id).toBe(16000-667-(id==='500055'?2100:0));
  }
  const mist=example('500602');
  const rows=mist.run([mist.pet]).rows;
  const debuff=(r:typeof rows[number])=>r.buffs.find(b=>b.id.includes(':50060201:'));
  const ticks=rows.filter(r=>r.derived==='奇波周期');
  expect(debuff(ticks[0])).toBeUndefined();
  expect(debuff(ticks.at(-1)!)?.remainingMs).toBe(5500);
  expect(debuff(rows.at(-1)!)).toBeUndefined();
  expect(rows.filter(r=>r.componentName==='中毒')).toHaveLength(30);
});

it('迅狼逐发保留六轮的发射时差，第二枚跨节点时允许合击，击杀与时限精确到单枚',async()=>{
  const {actors,pet,joint,run,replay}=example('500001');
  const r=run([pet]);
  const [cast,...hits]=r.rows;
  expect([r.actions,cast.timeMs,cast.damage]).toEqual([1,1417,0]);
  expect(hits.map(h=>h.timeMs)).toEqual(Array.from({length:18},(_,i)=>1917+Math.floor(i/3)*500+i%3*30));
  expect(hits.every((h,i)=>h.hit===i+1 && h.hitTotal===18 && h.energy[0].pet===0 && h.skillStates![0].petRemainingMs===18000-h.timeMs)).toBe(true);
  const input={actors,segments:[pet],waves:targetWave(hits[0].damage+1),data:catalog.data,effects:[],strict:true};
  expect(simulateRotation({...input,maxMs:1946})).toMatchObject({killed:false,totalDamage:hits[0].damage});
  expect(simulateRotation({...input,maxMs:1947})).toMatchObject({killed:true,killTimeMs:1947});
  const waves=targetWave();
  waves[0].enemies[0].toughness+=cast.enemies[0].toughness-hits[0].enemies[0].toughness;
  const result=await solveRotation({...input,waves,auto:true,actions:[pet,joint],segments:[],maxMs:9000});
  expect(result.solutions[0].segments[1].delayMs).toBe(530);
  const restored=simulateRotation({...input,waves,segments:replay(result.solutions[0].segments)});
  expect(restored.rows.find(row=>row.derived==='奇波合击')?.startMs).toBe(1947);
  expect(restored.totalDamage).toBe(result.solutions[0].totalDamage);
});

it('等待期间的风刃可开启合击，求解与详细回放按同一时刻判定',async()=>{
  const {actors,pet,joint}=example('500001');
  const delayed={...joint,delayMs:501};
  const input={actors,segments:[pet,delayed],waves:targetWave(),data:catalog.data,effects:[],maxMs:9000};
  const replay=simulateRotation(input);
  expect(replay.rows.some(r=>r.derived==='奇波合击')).toBe(true);
  const solved=await solveRotation({...input,auto:true,actions:input.segments});
  expect(solved.solutions[0].order).toEqual([pet.id,joint.id]);
  expect(solved.solutions[0].totalDamage).toBe(replay.totalDamage);
});

it('木棺在星鸣后摇内开放合击，自动搜索在后摇末直接起手且无需额外等待',async()=>{
  const {actions,actors,replay}=assembleTeam(catalog,[{heroId:'101014',level:100,grade:0,pet:'500001',equipment:[]}]);
  const open=actions.find(a=>a.kind==='星鸣技'&&!a.requirePayment)!;
  const joint=actions.find(a=>a.kind==='星结合击')!;
  const waves=targetWave(2300);
  waves[0].enemies[0].toughness=700200;
  const input={actors,waves,data:catalog.data,effects:[],strict:true,maxMs:5750};
  const r=simulateRotation({...input,segments:[open,joint]});
  expect(r.rows.find(row=>row.enemies[0].jointRemainingMs)?.timeMs).toBe(3933);
  expect(r.rows.at(-1)).toMatchObject({startMs:5083,timeMs:5750});
  const best=(await solveRotation({...input,segments:[],auto:true,actions:[open,joint]})).solutions[0];
  expect(best).toMatchObject({order:[open.id,joint.id],killTimeMs:5750,killed:true});
  expect(simulateRotation({...input,segments:replay(best.segments)}).totalDamage).toBe(2300);
});

it('窄束保留迅狼后续分支，首轮风刃接合击比原地等待更快，未击杀时可继续切人',async()=>{
  const team=assembleTeam(catalog,[['107001','500001'],['108002','500602'],['101014','500249']].map(([heroId,pet])=>({heroId,level:100,grade:6,pet,equipment:[]})));
  const wolf=team.actions.find(a=>a.actor===0 && a.source==='pet')!;
  const other=team.actions.find(a=>a.actor===2 && a.source==='pet'&&!a.requirePayment)!;
  for(const [hp,maxMs] of [[25000,30000],[1e9,9000]]) {
    const config={actors:team.actors,waves:targetWave(hp),data:catalog.data,effects:[],strict:true,maxMs};
    const result=await solveRotation({...config,segments:[],actions:team.actions,auto:true,beamWidth:4});
    const best=result.solutions[0];
    const replay=simulateRotation({...config,segments:team.replay(best.segments)});
    expect(replay).toMatchObject({completed:true,killed:best.killed,killTimeMs:best.killTimeMs,totalDamage:best.totalDamage});
    if(hp===25000) {
      const solo=simulateRotation({...config,segments:[wolf]});
      expect(solo.rows.at(-1)).toMatchObject({hit:14,timeMs:3947});
      // 6 发风刃后两段合击都未击破；余 3347，下一轮第二发击杀。
      expect(best).toMatchObject({killed:true,killTimeMs:2947});
      expect(replay.rows.slice(-4).map(r=>[r.timeMs,r.damage,r.enemies[0].hp,r.enemies[0].broken])).toEqual([
        [2584,516,13564,false],[2584,10217,3347,false],[2917,1820,1527,false],[2947,1527,0,false],
      ]);
      expect(replay.rows.slice(-4,-2).map(r=>r.calculations![0].jointBreak)).toEqual([156,29]);
      expect(best.order[0]).toBe(wolf.id);
      expect(replay.rows.some(row=>row.derived==='奇波合击')).toBe(true);
    } else {
      const witness=simulateRotation({...config,segments:[wolf,other]});
      const ticks=witness.rows.filter(r=>r.derived==='奇波周期' && r.skillId===other.skillId);
      expect(ticks.map(r=>r.timeMs)).toEqual([5834,7084,8334].flatMap(ms=>Array(5).fill(ms)));
      expect(witness.totalDamage).toBe(18*1820+7*1584+1649+4398+10*1649+5*3298);
      expect(best.totalDamage).toBeGreaterThanOrEqual(witness.totalDamage);
    }
  }
});

it('乐曲分别筛选风角色与风奇波，逐次恢复各自上限，额外治疗不回能且时限后不补发',()=>{
  for(const [pet,frames,rate] of [['500368',[37,153],1],['500369',[34,94,154,214,274,334,426],1],['500370',[14,74,134,194,254],1.6]] as const){
    const team=assembleTeam(catalog,[{heroId:'101003',pet,grade:0,level:100,equipment:[]},{heroId:'107001',pet:'500002',grade:0,level:100,equipment:[]}]);
    const actors=team.actors.map(a=>({...a,energyInitial:0,petEnergyInitial:a.index?0:100,energyMax:80}));
    const segments=team.replay([team.actions.find(a=>!a.actor&&a.source==='pet')!]);
    const run=(maxMs=60000)=>simulateRotation({actors,data:catalog.data,waves:targetWave(),segments,effects:[],strict:true,maxMs});
    const rows=run().rows;
    expect(rows.map(r=>r.timeMs)).toEqual(frames.map(f=>Math.round(f*1000/60)));
    for(const [i,r] of rows.entries()){
      expect(r.energy[0].hero).toBe(0);expect(r.energy[0].pet).toBeCloseTo(rate*(i+1));
      expect(r.energy[1].hero).toBeCloseTo(.8*rate*(i+1));expect(r.energy[1].pet).toBe(0);
      expect(r.marks.风).toBe(1);expect(r.damage).toBe(0);
    }
    expect(run(rows[1].timeMs-1).rows).toHaveLength(1);
    expect(run(rows[1].timeMs).rows).toHaveLength(2);
  }
});

it('奇波控制只在实付时生效，雷环只给首个命中目标，旧轴空收支仍保留印记',()=>{
  for(const [id,element,duration] of [['500147','木',1000],['500148','木',1500],['500149','木',3000],['500173','雷',9500],['500174','雷',9500],['500175','雷',9500]] as const){
    const team=assembleTeam(catalog,[{heroId:'107001',pet:id,level:100,grade:0,equipment:[]}]);
    const [keep,pay]=team.actions.filter(p=>p.source==='pet');
    const waves=targetWave();waves[0].enemies.push({...waves[0].enemies[0],id:'second'});
    const basic=team.actions.find(p=>p.kind==='普攻')!;
    const give={...basic,parts:basic.parts!.map((p,i)=>i?p:{...p,produce:{[element]:1}})};
    for(const action of [keep,pay,{...keep,parts:keep.parts!.map(p=>({...p,keepPetMarks:undefined}))}]){
      const segments=team.replay([give,{...action,parts:action.parts!.map(p=>({...p,targets:2}))}]);
      const result=simulateRotation({actors:team.actors,data:catalog.data,effects:[],waves,segments});
      const first=result.rows.find(r=>r.skillId===pay.skillId)!;
      expect(first.marks[element]).toBe(action===pay?0:1);
      expect(first.enemies.map(e=>e.bindRemainingMs??e.shockRemainingMs??0)).toEqual(action===pay?[duration,element==='雷'?0:duration]:[0,0]);
    }
  }
});

it('多轮光束、种子落地和窗口冲突保留时限内实际前缀',()=>{
  for(const [id,times] of [['500259',[350,517]],['500517',[...Array(8).fill(650),2333]],['500175',[850,950,1800,1900,2800,2900,4000,4000]],
    ['500766',[86,86,92,98,98,112,112,112,130,130,148,186,186,186,186,204,204,204,204,222,288,288,294,300,300].map(f=>Math.round(f*1000/60))]] as const){
    const {pet,run,replay}=example(id);
    expect(run(replay([pet])).rows.filter(r=>!r.derived).map(r=>r.timeMs),id).toEqual(times);
  }
});

it('正式目标击破当击不预付基础增幅，下一击开始享受50%，无模板目标保留手填口径',()=>{
  const {actors,pet,replay}=example('500295');
  const run=(id:string,points:number)=>{
    const waves=targetWave(1e9,id,0);
    waves[0].enemies[0].toughness=points;
    return simulateRotation({actors,data:catalog.data,segments:replay([pet]),effects:[],waves}).rows.filter(r=>!r.derived);
  };
  const normal=run('300082',1e6),broken=run('300082',1),custom=run('',1);
  expect(broken[0].damage).toBe(normal[0].damage);
  expect(broken[0].enemies[0].toughness).toBe(0);
  expect(broken[1].damage/normal[1].damage).toBeCloseTo(1.5,2);
  expect(custom[1].damage).toBe(normal[1].damage);
});

it('高热按各自跳转帧判定，跨界后水伤仍可吃到新暴击率，火伤沿用同档削韧',()=>{
  for(const [id,check,cold,hot,count] of [['500293',1333,1367,1350,3],['500294',3050,3133,3117,3],['500295',2517,2617,2600,6]] as const){
    const {pet,run,replay}=example(id);
    const cast=(delay:number)=>run(replay([delayedCast(pet,delay)])).rows.filter(r=>!r.derived);
    const before=cast(39999-check),after=cast(40000-check);
    expect(before.slice(-count).map(r=>r.element)).toEqual(Array(count).fill('水'));
    expect(after.slice(-count).map(r=>r.element)).toEqual(Array(count).fill('火'));
    expect(after.slice(0,-count).every(r=>r.element==='水')).toBe(true);
    expect(before.at(-count)!.timeMs).toBe(39999-check+cold);
    expect(after.at(-count)!.timeMs).toBe(40000-check+hot);
    expect(after.at(-1)!.enemies[0].toughness).toBe(before.at(-1)!.enemies[0].toughness);
    expect(after.at(-1)!.marks).toEqual(before.at(-1)!.marks);
    const crit=(delay:number)=>cast(delay).slice(-count).map(r=>r.calculations![0].panel[7]);
    for(const threshold of [20000,40000]){
      const rates=crit(threshold-cold-1);
      expect(rates[1]-rates[0]).toBe(500);
    }
  }
});

it('仅一次特技可用时，求解能等到第一击进入低热，分享轴重放保留临界毫秒',async()=>{
  const {pet,actors,run,replay}=example('500293');
  const one={...pet,cooldownMs:60000};
  const cold=run([one]).totalDamage;
  const warm=run([delayedCast(one,18633)]).totalDamage;
  expect(warm).toBeGreaterThan(cold);
  const input={actors,data:catalog.data,effects:[],waves:targetWave(warm),maxMs:20180};
  const best=(await solveRotation({...input,segments:[],actions:[one],auto:true})).solutions[0];
  expect(best.killTimeMs).toBe(20180);
  expect(simulateRotation({...input,segments:replay(best.segments)}).killTimeMs).toBe(20180);
});

it('稳健首帧生效，错过开场后按首击严格越过十秒反算等待，分享回放不偏移',async()=>{
  const {pet,actors,run,replay}=example('500025',undefined,undefined,'532064');
  const one=delayedCast({...pet,cooldownMs:60000},5001);
  const hp=run([pet]).totalDamage;
  expect(run([delayedCast(pet,9618)]).totalDamage).toBe(hp);
  expect(hp).toBeGreaterThan(run([delayedCast(pet,9617)]).totalDamage);
  const input={actors,data:catalog.data,effects:[],waves:targetWave(hp),maxMs:11001};
  const best=(await solveRotation({...input,segments:[],actions:[one],auto:true})).solutions[0];
  expect(best).toMatchObject({killed:true,killTimeMs:11001});
  const back=simulateRotation({...input,segments:replay(best.segments)});
  expect(back.rows[0].timeMs).toBe(10001);
  expect(back.killTimeMs).toBe(11001);
});

it('持续攻击按接触间隔和同档上限结算，水印在首次接触以后到账',()=>{
  for(const [id,times] of [['500097',[283,333,383,433]],['500120',[300,450,600,750,900,1050,1200]],
    ['500173',[433,933,1433,1933]],['500295',[1833,1893,2617,2667,2717,2767,2817,2867]]] as const) {
    const {pet,run,replay}=example(id);
    const rows=run(replay([pet])).rows.filter(r=>!r.derived);
    expect(rows.map(r=>r.timeMs)).toEqual(times);
    if(id==='500097')expect(rows.map(r=>r.marks.水??0)).toEqual([0,1,1,1]);
  }
});

it('多窗口交错时保留原施放，光耀连袭在第十一击首次享受十层神圣惩戒',()=>{
  for(const [id,times] of [['500069',[1100,1180,1433,1513,1750]],['500320',[117,900,1250,1567,2017,2150,2283,2300]],
    ['500469',[450,633,817,999,1183,1365,2300,2367]],['500470',[650,1150,1450,1650,1850,1933,3000,3350,3417,3483]],
    ['500933',[517,617,1917,2117,2283,3283,3333,3383,3433]],
    ['500309',[733,1050,...Array.from({length:40},(_,i)=>Math.round(1400+i*62.5)),4467]]] as const) {
    const {pet,run,replay}=example(id);
    const result=run(replay([pet])),rows=result.rows.filter(r=>!r.derived);
    expect(result.actions).toBe(1);
    expect(rows.map(r=>r.timeMs),id).toEqual(times);
    if(id==='500309') {
      expect(pet.parts).toHaveLength(1);
      const factor=(i:number)=>rows[i].calculations![0].result.breakdown.element;
      for(const i of [1,9,10,42])expect(factor(i)-factor(0)).toBeCloseTo(0.014*Math.min(i,10));
    }
  }
});

it('放电在冲锋之后实付，提前截止不扣印，五枚球形闪电从第175帧起算',()=>{
  for(const [id,at] of [['500248',1917],['500249',1750]] as const) {
    const t=assembleTeam(catalog,[{heroId:'107001',pet:id,level:100,grade:0,equipment:[]}]);
    const basic=t.actions.find(a=>a.kind==='普攻')!;
    const give={...basic,parts:basic.parts!.map((p,i)=>i?p:{...p,produce:{雷:1}})};
    for(const pet of t.actions.filter(a=>a.source==='pet')) {
      const input={actors:t.actors,segments:t.replay([give,pet]),data:catalog.data,waves:targetWave(),effects:[],strict:true};
      const rows=simulateRotation(input).rows.filter(r=>r.skillId===pet.skillId);
      const start=rows[0].startMs;
      expect(rows[0].marks.雷).toBe(1);
      expect(rows.filter(r=>r.type==='overload').map(r=>r.timeMs-start)).toEqual(pet.requirePayment?[at]:[]);
      expect(rows[1].marks.雷).toBe(pet.requirePayment?0:1);
      const short=simulateRotation({...input,maxMs:start+at-1});
      expect(short.rows.at(-1)?.marks.雷).toBe(1);
      expect(short.rows.filter(r=>r.skillId===pet.skillId)).toHaveLength(1);
      if(id==='500249') {
        const ticks=rows.filter(r=>r.derived==='奇波周期');
        expect(ticks.map(r=>r.timeMs-start)).toEqual(Array.from({length:8},(_,i)=>Array(5).fill(2917+(i+1)*1250)).flat());
        expect(ticks.map(r=>r.calculations![0].result.component.nativeElementId)).toEqual([...Array(10).fill(500249001),...Array(30).fill(500249002)]);
      }
    }
  }
});

it('收割独立终结框前不预付，火羊只有实付后才强化，种子在首帧付印',()=>{
  for(const [id,el,frame,normal] of [['500815','暗',184,9],['500816','暗',200,15],['500038','火',64,3],['500039','火',65,5],['500517','木',1,9],['500518','木',1,16]] as const) {
    const team=assembleTeam(catalog,[{heroId:'107001',pet:id,level:100,grade:0,equipment:[]}]);
    const basic=team.actions.find(a=>a.kind==='普攻')!;
    const give={...basic,parts:basic.parts!.map((p,i)=>i?p:{...p,produce:{[el]:1}})};
    for(const pet of team.actions.filter(a=>a.source==='pet')) {
      const input={actors:team.actors,segments:team.replay([give,pet]),data:catalog.data,waves:targetWave(),effects:[],strict:true};
      const r=simulateRotation(input),rows=r.rows.filter(row=>row.skillId===pet.skillId);
      const direct=rows.filter(row=>row.type==='normal'&&!row.derived);
      expect(direct,id).toHaveLength(normal);
      expect(simulateRotation({...input,collectRows:false}).totalDamage).toBe(r.totalDamage);
      const at=direct[0].startMs+Math.round(frame*1000/60);
      const paid=!!pet.requirePayment;
      if(el==='木') {
        const buff=direct[0].buffs.find(b=>b.id==='petCrit:0');
        expect(buff?.remainingMs).toBe(paid?16000+at-direct[0].timeMs:undefined);
        continue;
      }
      expect(rows.find(row=>row.type==='overload')?.timeMs).toBe(paid?at:undefined);
      const short=simulateRotation({...input,maxMs:at-1});
      expect(short.rows.at(-1)?.marks[el]).toBe(1);
      if(el==='暗') {
        const execute=rows.filter(row=>row.componentName.startsWith('收割'));
        expect(execute.map(row=>row.timeMs)).toEqual([at]);
        expect(execute[0].calculations![0].result.component.nativeElementId).toBe(id==='500815'?500815001:500816003);
        expect(short.rows.some(row=>row.componentName.startsWith('收割'))).toBe(false);
      } else {
        const buff=direct.at(-1)!.buffs.find(b=>b.id===`petSelf:0:${pet.skillId}`);
        expect(buff?.remainingMs).toBe(paid?16000+at-direct.at(-1)!.timeMs:undefined);
        expect(rows.filter(row=>row.type==='overload')).toHaveLength(paid?7:0);
      }
    }
  }
});

it('未手填等待时自动等到第一轮风刃，候选存档、分享回填与重新结算一致',async()=>{
  const {actors,pet,joint,replay}=example('500001');
  const input={actors,segments:[],waves:targetWave(),data:catalog.data,effects:[],maxMs:9000};
  const actions=[pet,joint];
  const {solutions}=await solveRotation({...input,auto:true,actions});
  expect(solutions[0].segments.map(a=>a.delayMs)).toEqual([0,500]);
  expect(joint.delayMs).toBe(0);
  const saved={key:'probe',appliedRank:1,skillSelections:{},effects:[],waves:input.waves,solutions:solutions.map(s=>({...s,order:s.order}))};
  const [restored]=restoreRotationSolutions(JSON.parse(JSON.stringify(saved)),actions);
  const segments=replay(restored.segments);
  expect(segments[1].delayMs).toBe(500);
  const result=simulateRotation({...input,segments});
  expect(result.rows.some(row=>row.derived==='奇波合击')).toBe(true);
  expect(result).toMatchObject({totalDamage:solutions[0].totalDamage,killTimeMs:solutions[0].killTimeMs});
  for (const id of [`wait:-1:${joint.id}`,`wait:99999999:${joint.id}`,'wait:500:不存在']) {
    expect(restoreRotationSolutions({...saved,solutions:[{...solutions[0],order:[id]}]},actions)).toEqual([]);
  }
});

it('导入行前生命、受击与闪避按本人和实际时刻触发，派生段不重复派发',()=>{
  const gear=loadout.equipment.find(e=>e.id==='1460711')!;
  const team=assembleTeam(catalog,[{heroId:'108001',level:100,grade:1,pet:null,equipment:[null,null,null,null,maxChoice(gear)],
    soul:{id:'10217',level:1,star:1}}]);
  const basic=team.actions.find(a=>a.kind==='普攻'&&!a.requirePayment)!;
  const parts=basic.parts!.map((p,i)=>({...p,beforeAction:i===0?{hp:{'108001':80},hurt:true,dodge:true}:i===1?{hp:{'108001':79}}:undefined}));
  const segments=team.replay([{...basic,parts},{...basic,parts:basic.parts!.map((p,i)=>i?p:{...p,delayMs:15000})}]);
  const result=simulateRotation({actors:team.actors,segments,data:catalog.data,waves:targetWave(),effects:[]});
  const first=result.rows[0],second=result.rows.find(r=>r.segmentId==='probe-1')!,last=result.rows.at(-1)!;
  expect(first.buffs.some(b=>b.id.includes('grade:108001:1'))).toBe(true);
  expect(second.buffs.some(b=>b.id.includes('grade:108001:1'))).toBe(false);
  expect(second.buffs.find(b=>b.id.includes(':1020:'))?.stacks).toBe(1);
  expect(second.buffs.some(b=>b.id.includes('1901140'))).toBe(true);
  expect(last.buffs.some(b=>b.id.includes('1901140')||b.id.includes(':1020:'))).toBe(false);
});

it('行前破盾撤销卡塔露星鸣付款，击杀和架势不接受手填覆盖',()=>{
  const team=assembleTeam(catalog,[{heroId:'108005',level:100,grade:1,pet:null,equipment:[]}]);
  const ult=team.actions.find(a=>a.kind==='星决技')!;
  const echo=team.actions.find(a=>a.kind==='星鸣技'&&a.id.includes('paid:地'))!;
  const segments=team.replay([ult,{...echo,parts:echo.parts!.map((p,i)=>i?p:{...p,beforeAction:{shieldLost:true,kill:true}})}]);
  const result=simulateRotation({actors:team.actors,segments,data:catalog.data,waves:targetWave(),effects:[]});
  expect(result.rows.some(r=>r.skipped?.includes('护盾'))).toBe(true);
  expect(result.rows.at(-1)!.buffs.some(b=>b.id.includes('108005:protected'))).toBe(false);
  expect(result.killed).toBe(false);
});
it('星鸣首击后才降低抗性，后八击刷新且不叠层',()=>{
  for(const grade of [3,4]) {
    const {actors,actions}=assembleTeam(catalog,[{heroId:'199001',level:100,grade,pet:null,equipment:[]}]);
    const echo=actions.find(a=>a.skillId==='19900112'&&a.kind==='星鸣技'&&!a.requirePayment)!;
    const {rows}=simulateRotation({actors,segments:[echo],waves:targetWave(),data:catalog.data,effects:[],strict:true});
    const hits=rows.filter(r=>r.calculations?.length);
    expect(hits).toHaveLength(9);
    const factors=hits.map(r=>r.calculations![0].result.breakdown.element);
    for(const factor of factors.slice(1))expect(factor-factors[0]).toBeCloseTo(grade===3?0.1:0.2);
  }
});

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

it('演奏家至多两次，换人后每次仍从各自特技停止计满24秒，第三次只淘汰最早一次',()=>{
  const {actors,pet,swap}=example('500368');
  const free={...pet,cooldownMs:0,energyCost:0,hitCooldownMs:undefined};
  const input={actors,segments:[],waves:targetWave(),data:catalog.data,effects:[],strict:true};
  const runner=createRotationRunner(input);
  runner.step(free);runner.step(free);
  expect(runner.timeMs).toBe(7800);
  const first=simulateRotation({...input,segments:[swap]}).rows[0].timeMs;
  for(const n of [2,3]){
    const base=runner.clone();
    if(n===3)base.step(free);
    const start=(n-1)*3900;
    for(const age of [23999,24000,27899,27900]){
      const copy=base.clone(),delayMs=start+age-base.timeMs-first;
      copy.step({...swap,delayMs});
      const result=copy.finish(),r=result.rows.find(t=>t.actor===1)!;
      expect(r.timeMs).toBe(start+age);
      const buff=r.buffs.find(b=>b.name.includes('演奏家'));
      expect(buff?.stacks??0).toBe(Number(age<24000)+Number(age<27900));
      if(buff)expect(buff.remainingMs).toBe((age<24000?24000:27900)-age);
      expect(simulateRotation({...input,segments:[...Array(n).fill(free),{...swap,delayMs}],collectRows:false}).totalDamage).toBe(result.totalDamage);
    }
  }
});

it('五种伤害特性只跟奇波合击本人命中，不借用角色段、特技自带裂伤或施放随机',()=>{
  for(const [id,name,p,count,interval] of [['500095','诅咒',.2999,5,2000],['500214','燃烧',.0999,16,1000],
    ['500131','裂伤',-1,30,1000],['500897','中毒',.1499,30,1000],['500601','撕裂之爪',.1999,1,0],['500490','撕裂之爪',.1999,1,0]] as const){
    const {open,joint,run,replay,actors}=example(id);
    for(const segments of [[open,joint],replay([open,joint])]){
      const result=run(segments),hit=result.rows.find(t=>t.derived==='奇波合击')!;
      const extra=result.rows.filter(t=>t.derived==='奇波附伤'),ticks=extra.filter(t=>t.componentName===name);
      expect(extra,id).toHaveLength(count+Number(name==='诅咒'));
      expect(ticks.map(t=>t.timeMs)).toEqual(Array.from({length:count},(_,i)=>hit.timeMs+(i+1)*interval));
      for(const r of extra){
        expect(r.skillId).toBe(hit.skillId);
        expect(r.calculations![0].outcomes![0].probability).toBeCloseTo(p<0?hit.calculations![0].result.critRate:p,12);
      }
      expect(simulateRotation({actors,segments,waves:targetWave(),data:catalog.data,effects:[],strict:true,collectRows:false}).totalDamage).toBe(result.totalDamage);
      if(interval)expect(simulateRotation({actors,segments,waves:targetWave(),data:catalog.data,effects:[],strict:true,maxMs:hit.timeMs+interval-1}).rows.some(t=>t.derived==='奇波附伤')).toBe(false);
    }
  }
  for(const id of ['500575','500602','500815']){
    const {open,joint,run}=example(id);
    expect(run([open,joint]).rows.some(t=>t.derived==='奇波附伤'),id).toBe(false);
  }
});

it('星云在合击自然结束或实际衔接时抽一次，保留分叉和时限，后手特技共享冷却',()=>{
  const team=assembleTeam(catalog,[{heroId:'101003',level:100,grade:0,pet:'500220',equipment:[]}]);
  const get=(kind:string)=>team.actions.find(a=>a.kind===kind&&!a.requirePayment)!;
  const basic=get('普攻'),joint=get('星结合击'),echo=get('星鸣技');
  const input={actors:team.actors,waves:targetWave(),data:catalog.data,effects:[],strict:true,segments:[basic,joint]};
  const runner=createRotationRunner(input);
  runner.step(basic);runner.step(joint);
  const fork=runner.clone();
  expect(runner.petCooldowns(0)).toEqual([]);
  expect(fork.step(echo).ok).toBe(true);
  expect(fork.petCooldowns(0)).toEqual([{due:basic.durationMs+833+5000,mass:.1999}]);
  for(const [probe,stop,suffix] of [[fork,833,[echo]],[runner,1717,[]]] as const){
    const r=probe.finish(),first=basic.durationMs+stop+1000;
    const extras=r.rows.filter(t=>t.derived==='奇波附伤');
    expect(extras).toHaveLength(60);
    for(const [i,row] of extras.entries()){
      expect(row.timeMs).toBe(first+1000*Math.floor(i/2));
      expect(row.calculations![0].outcomes![0].probability).toBeCloseTo(1999/40000,12);
    }
    const segments=team.replay([...input.segments,...suffix]);
    expect(simulateRotation({...input,segments,collectRows:false}).totalDamage).toBe(r.totalDamage);
    for(const maxMs of [first-1,first])expect(simulateRotation({...input,segments,maxMs}).rows.filter(t=>t.derived==='奇波附伤')).toHaveLength(maxMs===first?2:0);
  }
});

it('合击结束才授予幸运，既不提前影响本人合击也不触发特技专用聪慧眼神',()=>{
  const {open,joint,pet,run}=example('500932',undefined,'533824');
  const rows=run([open,joint,pet]).rows;
  expect(rows.find(t=>t.derived==='奇波合击')!.calculations![0].outcomes).toBeUndefined();
  const outcomes=rows.find(t=>t.skillId===pet.skillId)!.calculations![0].outcomes!;
  expect(outcomes).toHaveLength(4);
  expect(outcomes.filter(o=>o.labels.some(l=>l.includes('幸运'))).reduce((n,o)=>n+o.probability,0)).toBeCloseTo(.0999,12);
});

it('奇波治疗、获盾按原始事件派发，双路只计一次，施治不记给角色，旧轴不额外触发',()=>{
  const cases:Record<string,number>={500002:1,500003:1,500004:1,500046:5,500047:5,500048:5,500093:5,500357:1,500358:3,
    500364:1,500365:5,500366:5,500367:5,500368:2,500369:7,500370:6,500371:1,500399:5,500537:16,500754:0};
  const shielded=['500048','500365','500366','500367','500754'];
  const effects=([['奇波施治','heal','pet'],['角色施治','heal','main'],['在场获盾','shield','main']] as const).map(([name,event,source])=>
    ({id:name,name,kind:'damage' as const,scope:'team' as const,value:1,stacks:30,durationMs:0,trigger:{event,source}}));
  for(const [id,n] of Object.entries(cases)){
    const {pet,actors,replay}=example(id);
    const idle=(delayMs:number):RotationSegment=>({...pet,source:'idle',actor:-1,delayMs});
    for(const actions of [[{...pet,heals:true}],replay([pet])]){
      const r=simulateRotation({actors,segments:[...actions,idle(11000)],effects,waves:targetWave(),data:catalog.data,strict:true});
      expect(r.completed,id).toBe(true);
      const counts=r.rows.at(-1)!.buffs;
      expect(effects.map(e=>counts.find(b=>b.name.includes(e.name))?.stacks??0),id).toEqual([n,0,Number(shielded.includes(id))]);
      if(id==='500003')expect(r.rows[0].buffs.some(b=>b.name.includes('奇波施治'))).toBe(false);
      if(id==='500370')expect(r.rows.slice(0,-1).map(t=>t.buffs.find(b=>b.name.includes('奇波施治'))?.stacks)).toEqual([1,2,3,4,5]);
    }
  }
});

it('灵光狂闪由零时效果赋予自身和搭档，超级智慧仅作用于标签十四，重施不重复叠属性',()=>{
  for(const id of ['500932','500933']){
    const {run,pet,joint,base,basic}=example(id);
    const result=run([pet,joint,basic]);
    const first=result.rows[0],hit=result.rows.find(t=>t.derived==='奇波合击')!;
    for(const attr of [8,59]){
      expect(first.calculations![0].panel[attr]).toBe((base[attr]??0)+1500);
      expect(hit.calculations![0].panel[attr]).toBe((base[attr]??0)+1500);
    }
    expect(first.calculations![0].outcomes![1].probability).toBe(0.2001);
    expect(hit.calculations![0].outcomes).toBeUndefined();
    expect(hit.buffs.find(b=>b.id.startsWith(`petCast:0:${pet.skillId}:`))?.remainingMs).toBe(16000-hit.timeMs);
    expect(result.rows.find(t=>t.skillId===basic.skillId)!.buffs.some(b=>b.id.includes(`:${pet.skillId}:`))).toBe(true);
    const free={...pet,cooldownMs:0,energyCost:0,hitCooldownMs:undefined};
    for(const elapsed of [15999,16000]){
      const next=run([free,{...free,delayMs:elapsed-free.durationMs-(id==='500932'?Math.round(55*1000/190):517)}]).rows.find(t=>t.startMs>0)!;
      expect(next.timeMs).toBe(elapsed);
      expect(next.calculations![0].outcomes![1].probability).toBeCloseTo(elapsed===16000?0.2001:1-0.7999**2,12);
      expect(next.calculations![0].panel[8]).toBe((base[8]??0)+1500);
    }
  }
});

it('丰收领域首检立即治疗，末次距首次7.5秒；木能领域跨动作和分叉只派发已到点的治疗',()=>{
  const effects=[{id:'heal',name:'治疗计数',kind:'attack' as const,scope:'team' as const,value:1,stacks:20,durationMs:0,trigger:{event:'heal' as const}}];
  for(const [id,first] of [['500537',2033],['500046',2450]] as const){
    const {actors,pet}=example(id);
    const runner=createRotationRunner({actors,segments:[],effects,waves:targetWave(),data:catalog.data,strict:true});
    runner.step(pet);
    const probe=(at:number)=>{
      const copy=runner.clone();
      copy.step({...pet,source:'idle',actor:-1,delayMs:at-copy.timeMs});
      return copy.finish().rows.at(-1)!.buffs.find(b=>b.name.includes('治疗计数'))?.stacks??0;
    };
    if(id==='500046')expect([first-1,first,first+8000,first+1999].map(probe)).toEqual([0,1,5,1]);
    else {
      const firstRow=runner.finish().rows[0];
      expect(firstRow.timeMs).toBe(first);
      expect(firstRow.buffs.find(b=>b.name.includes('治疗计数'))?.stacks).toBe(1);
      const grants=actors[0].buffs!.triggers.filter(t=>t.buff.id.includes('50053701')&&t.buff.recipient===0);
      expect(grants.map(t=>t.buff.durationMs)).toEqual([7600,7600]);
      const timed=simulateRotation({actors,data:catalog.data,segments:[pet,{...pet,actor:-1,source:'idle',delayMs:0}],effects:effects.map(e=>({...e,durationMs:4301})),waves:targetWave()});
      expect(timed.rows.at(-1)!.buffs.find(b=>b.name.includes('治疗计数'))?.remainingMs).toBe(1);
    }
  }
});

it('自动排轴等到木能首跳，动作可以提前起手；回放、克隆与截止共用实际治疗时点',async()=>{
  const {pet,actors,basic}=example('500046');
  const quick={...basic,skillId:'quick',component:{...basic.component,hits:1,ratio:100,nativeSkillId:undefined,nativeElementId:undefined},
    parts:undefined,durationMs:500,chainMs:500,cooldownMs:15000,hitCooldownMs:undefined,energyCost:100,energyPool:'hero' as const};
  const effects=[{id:'heal',name:'治疗增伤',kind:'damage' as const,scope:'team' as const,value:200,stacks:1,durationMs:500,trigger:{event:'heal' as const,source:'pet' as const}}];
  const args={actors,data:catalog.data,segments:[],effects,maxMs:2500,waves:targetWave(),strict:true};
  const before=simulateRotation({...args,segments:[pet,delayedCast(quick,216)]});
  const after=simulateRotation({...args,segments:[pet,delayedCast(quick,217)]});
  expect(after.totalDamage).toBeGreaterThan(before.totalDamage);
  const waves=targetWave(after.totalDamage);
  const best=(await solveRotation({...args,waves,actions:[quick,pet],auto:true})).solutions[0];
  expect(best).toMatchObject({order:[pet.id,`wait:217:${quick.id}`],killed:true,killTimeMs:2450});
  expect(simulateRotation({...args,waves,segments:best.segments}).killTimeMs).toBe(2450);
});

it('奇波合击区分明确零穿透和沿用属性29，普通特技不继承合击覆盖',()=>{
  for(const [id,bp] of [['500021',0],['500066',undefined]] as const){
    const {open,joint,pet,strike,actors}=example(id);
    actors[0].jointPet!.part.panel[29]=5000;
    const result=strike(open,joint).result;
    expect(result.component.penetrationBp).toBe(bp);
    expect(pet.component.penetrationBp).toBeUndefined();
    expect(result.breakdown.defense).toBeCloseTo(1000/(1000+(bp===0?800:400)));
  }
});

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

it('米砂四段按桥接合并时钟，保留第三段全部判定和第四段交错末击；星鸣母子弹不提前产风',async()=>{
  const {actions,actors,replay}=assembleTeam(catalog,[{heroId:'107002',level:100,grade:0,pet:null,equipment:[]}]);
  const basic=actions.find(a=>a.kind==='普攻')!,echo=actions.find(a=>a.kind==='星鸣技')!;
  const input={actors,waves:targetWave(),data:catalog.data,effects:[],strict:true};
  expect([basic.durationMs,echo.durationMs]).toEqual([8050,5600]);
  const ms=(frame:number)=>Math.round(frame*1000/60);
  for (const segments of [[basic,echo,basic],replay([basic,echo,basic])]) {
    const result=simulateRotation({...input,segments});
    expect(result).toMatchObject({completed:true,actions:3});
    const rows=result.rows.slice(0,26);
    expect(rows.map(r=>r.timeMs)).toEqual([167,217,717,767,1183,1283,
      ...Array.from({length:11},(_,i)=>ms(147+6*i)),...[49,56,63,70,77,84,90,96,102].map(f=>ms(194+f))]);
    expect(rows[22].calculations![0].result.component.nativeElementId).toBe(107002242);
    const star=result.rows.slice(26,44);
    expect(star.map(r=>r.timeMs-ms(296))).toEqual([...[20,25,29,33,37,42].flatMap(f=>[ms(f),ms(f)]),...[74,82,90,99,107,114].map(ms)]);
    expect(star.map(r=>r.marks.风??0)).toEqual([...Array(12).fill(0),...Array(6).fill(1)]);
    expect(result.rows[44].startMs).toBe(ms(296)+1900);
  }
  const delayed=replay([{...echo,parts:echo.parts!.map((p,i)=>i?{...p,delayMs:250}:{...p,produce:{木:2}})}]);
  const manual=simulateRotation({...input,segments:delayed}).rows;
  expect(manual.map(r=>r.timeMs)).toEqual([...Array(12).fill(5600),...Array(6).fill(5850)]);
  expect(manual.at(-1)!.marks).toMatchObject({木:2});
  const solved=await solveRotation({...input,auto:true,actions:[basic,echo],segments:[],maxMs:167,waves:targetWave(1)});
  expect(solved.solutions[0]).toMatchObject({killed:true,killTimeMs:167,order:[basic.id]});
});

it('米砂二弦星决只加速下一次重击，第三击结算后才获得减防和风木减抗，分叉与拾取不消耗许可',()=>{
  for(const grade of [0,1,2,6]) {
    const {actors,actions,replay}=assembleTeam(catalog,[{heroId:'107002',level:100,grade,pet:null,equipment:[]}]);
    const get=(kind:string)=>actions.find(a=>a.kind===kind&&!a.requirePayment)!;
    const [heavy,ult,basic]=['重击','星决技','普攻'].map(get);
    const pick=actions.find(a=>a.component.pickup?.item==='灵木之种')!;
    const config={actors,waves:targetWave(),data:catalog.data,attributes:loadout.attributes,effects:[],strict:true};
    const run=(segments:RotationSegment[])=>simulateRotation({...config,segments});
    const plain=run([heavy]);
    expect(plain.rows.map(r=>r.timeMs)).toEqual([800,850,1050,1150,1267,1383,1500]);
    expect(plain.rows.map(r=>r.buffs.some(b=>b.kind==='defenseReduction'))).toEqual([false,false,false,true,true,true,true]);
    const after=plain.rows[3].calculations![0];
    expect(after.explanation!.element.some(c=>c.label.includes('抗性降低'))).toBe(grade>=2);
    expect(after.result.breakdown.other).toBe(1);
    const combo=run([basic]);
    expect(combo.rows.findIndex(r=>r.buffs.some(b=>b.kind==='defenseReduction'))).toBe(23);
    const runner=createRotationRunner({...config,segments:[]});
    runner.step(ult);
    const fork=runner.clone();
    runner.step(pick);
    runner.step(heavy);
    expect(runner.hasFastHeavy(0)).toBe(false);
    expect(fork.hasFastHeavy(0)).toBe(grade>=2);
    const order=[ult,pick,heavy,heavy];
    for (const result of [run(order),run(replay(order))]) {
      const rows=result.rows.filter(r=>r.category==='重击');
      expect(rows).toHaveLength(14);
      expect(rows.slice(0,7).map(r=>r.timeMs-r.startMs)).toEqual(grade>=2?[283,333,533,633,750,867,983]:plain.rows.map(r=>r.timeMs));
      expect(rows[7].startMs-rows[0].startMs).toBe(grade>=2?1083:1600);
      expect(rows[7].timeMs-rows[7].startMs).toBe(800);
      expect(rows[10].buffs.find(b=>b.kind==='defenseReduction')?.stacks).toBe(grade?2:1);
    }
  }
});

it('米砂简算复用面板时，逐击跨过增益开始、抗性到期和荆棘注入仍与回放一致',()=>{
  const {actors,actions}=assembleTeam(catalog,[{heroId:'107002',level:100,grade:2,pet:null,equipment:[]}]);
  const basic=actions.find(a=>a.kind==='普攻')!,heavy=actions.find(a=>a.kind==='重击')!;
  const setup=actors[0].buffs!;
  const triggers=[...setup.triggers??[],{trigger:{on:'cast' as const,action:'普攻'},
    buff:{id:'probe',owner:0,name:'时窗',scope:'self' as const,attributes:{1001:5000},beginsMs:500,durationMs:1000}}];
  const input={actors:[{...actors[0],buffs:{...setup,triggers}}],waves:targetWave(),data:catalog.data,effects:[],strict:true,
    segments:[heavy,{...basic,delayMs:19000}]};
  // 普攻起手在 24.5 秒，重击减抗在 25.05 秒到期；第四段的减抗重新从第六击后起算。
  const detail=simulateRotation(input),rows=detail.rows.slice(7);
  expect(rows.flatMap((r,i)=>r.buffs.some(b=>b.kind==='resistanceReduction')?[i]:[])).toEqual([0,1,23,24,25]);
  expect(rows.flatMap((r,i)=>r.buffs.some(b=>b.id==='probe')?[i]:[])).toEqual([2,3]);
  for(const maxMs of [24717,25217,25500,25683,29133,29233,33000]) {
    const full=simulateRotation({...input,maxMs});
    const fast=simulateRotation({...input,maxMs,collectRows:false});
    expect(fast).toMatchObject({totalDamage:full.totalDamage,finalEnemies:full.finalEnemies,killTimeMs:full.killTimeMs,completed:full.completed});
  }
});

it('米砂只有拾取蝶生之种才触发种子治疗，同一技能下的其他动作不能触发暗中观察',()=>{
  const {actions,actors,replay}=assembleTeam(catalog,[{heroId:'107002',level:100,grade:6,pet:null,equipment:[],soul:{id:'10132',level:100,star:5}}]);
  const effects=[{id:'heals',name:'治疗计数',kind:'damage' as const,scope:'team' as const,value:1,stacks:10,durationMs:12000,trigger:{event:'heal' as const}}];
  const actionsOfSkill=actions.filter(a=>a.skillId==='10700201'&&!a.component.pickup);
  expect(actionsOfSkill.map(a=>a.kind).sort()).toEqual(['普攻','重击','闪击','跃击'].sort());
  const pickup=actions.find(a=>a.component.pickup?.item==='蝶生之种')!;
  for(const action of actionsOfSkill){
    const order=action.kind==='普攻'?[action,pickup]:[action];
    for(const segments of [order,replay(order)]){
      const input={actors,data:catalog.data,waves:targetWave(),segments,effects,strict:true};
      const result=simulateRotation(input);
      expect(result.rows.length).toBeGreaterThan(0);
      for(const row of result.rows.filter(r=>r.category!=='拾取'))expect(row.buffs.some(b=>/治疗计数|暗中观察/.test(b.name)),action.kind).toBe(false);
      if(order.length===2){
        const last=result.rows.at(-1)!;
        expect(last.buffs.find(b=>b.name.includes('治疗计数'))?.stacks).toBe(6);
        expect(last.buffs.find(b=>b.name.includes('暗中观察'))?.remainingMs).toBe(8000);
      }
      expect(simulateRotation({...input,collectRows:false}).totalDamage).toBe(result.totalDamage);
    }
  }
});

it('米砂离场四次治疗按各自帧刷新，冷却从实际触发计，交接仍等完整动作',()=>{
  const {actors,actions}=assembleTeam(catalog,['107002','107003'].map((heroId,i)=>({heroId,level:100,grade:6,pet:null,equipment:[],
    soul:i?null:{id:'10132',level:100,star:5}})));
  const ally=actions.find(a=>a.actor===1&&a.kind==='普攻')!;
  const effects=[0,250,251,550,551,867].map(cooldownMs=>({id:`h${cooldownMs}`,name:`治疗${cooldownMs}毫秒`,kind:'damage' as const,
    scope:'team' as const,value:1,stacks:10,durationMs:5000,trigger:{event:'heal' as const,cooldownMs}}));
  const input={actors,data:catalog.data,waves:targetWave(),segments:[ally],effects,strict:true};
  const result=simulateRotation(input),first=result.rows.find(r=>r.actor===1)!;
  expect(first.startMs).toBe(2750);
  const times=[46,61,79,98].map(f=>250+Math.round(f*1000/60));
  for(const effect of effects){
    const earned:number[]=[];
    for(const time of times)if(time-(earned.at(-1)??-Infinity)>=effect.trigger.cooldownMs)earned.push(time);
    expect(first.buffs.find(b=>b.name.includes(effect.name)),effect.name).toMatchObject({stacks:earned.length,remainingMs:earned.at(-1)!+5000-first.timeMs});
  }
  expect(first.buffs.find(b=>b.name.includes('暗中观察'))?.remainingMs).toBe(times[3]+8000-first.timeMs);
  expect(simulateRotation({...input,collectRows:false}).totalDamage).toBe(result.totalDamage);
});

it('米砂多目标只生成一份，普通与额外种子按各自生成帧满十五秒逐颗失效',()=>{
  const {actions,actors,replay}=assembleTeam(catalog,[{heroId:'107002',level:100,grade:6,pet:null,equipment:[]}]);
  const waves=targetWave();
  waves[0].enemies.push({...waves[0].enemies[0],id:'b'});
  for (const [kind,item,frames] of [['普攻','蝶生之种',[147,153,159,165,171,177]],['星鸣技','灵木之种',[74,82,90,99]],
    ['星决技','蝶生之种',[135,135,135]],['星决技','灵木之种',[135,135,135]]] as const) {
    const action=actions.find(a=>a.kind===kind&&!a.requirePayment)!;
    const cast={...action,parts:action.parts!.map(p=>({...p,targets:2}))};
    const pick=actions.find(a=>a.component.pickup?.item===item)!;
    const input={actors,waves,data:catalog.data,effects:[],segments:[]};
    const runner=createRotationRunner(input);
    runner.step(cast);
    for (const frame of new Set(frames)) for(const offset of [-1,0]) {
      const at=Math.round(frame*1000/60)+15000+offset, delayMs=at-action.durationMs;
      const left=frames.filter(f=>Math.round(f*1000/60)+15000>at).length;
      const pickup={...pick,delayMs,parts:pick.parts!.map(p=>({...p,delayMs}))};
      const fork=runner.clone();
      expect(fork.canPickup(pickup)).toBe(!!left);
      expect(fork.step(pickup).ok).toBe(!!left);
      for (const result of [fork.finish(),simulateRotation({...input,segments:replay([cast,pickup])})]) {
        expect(result.rows[0].targetCount).toBe(2);
        if (left) expect(result.rows.at(-1)).toMatchObject({componentName:`拾取${left}颗${item}`,timeMs:at});
        else expect(result.rows.at(-1)?.skipped).toContain('没有可拾取');
      }
    }
  }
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

it('合击同帧先英雄，异帧按实际次序，单发弹道按近身估算；等待与完整后摇只计算一次',()=>{
  for (const [id,ms] of [['500001',667],['500066',733],['500181',750],['500002',650],['500098',667],['500072',667]] as const) {
    const {open,joint,run,replay}=example(id);
    const start=open.durationMs+100;
    const segments=[open,{...joint,delayMs:100,parts:joint.parts!.map(p=>({...p,delayMs:100}))}];
    for (const order of [segments,replay(segments)]) {
      const r=run(order);
      const expected=[[undefined,start,start+667],['奇波合击',start,start+ms]];
      const direct=r.rows.filter(x=>x.startMs===start&&x.derived!=='奇波附伤');
      expect(direct.map(x=>[x.derived,x.startMs,x.timeMs]),id).toEqual(ms<667?expected.reverse():expected);
      expect(r.rows.filter(x=>x.derived==='奇波附伤').map(x=>x.timeMs)).toEqual(id==='500181'?[2,4,6,8,10,10].map(s=>start+ms+s*1000):[]);
      expect(r.killTimeMs).toBe(start+(id==='500181'?ms+10000:4333));
      expect(r.actions).toBe(2);
    }
  }
});

it('合击衔接取双方命中、英雄全输入和奇波按键屏蔽的最晚时点，未知形态保留动作末',()=>{
  for (const [heroId,pet,ms] of [['101003','500098',833],['101003','500125',1150],['101003','500814',1167],['101003','500001',1200],
    ['102001','500098',833],['112001','500098',1033],['107002','500098',1417],['101007','500098',5767],['109002','500098',917],
    ['101003','500072',833],['101003','500002',833]] as const) {
    const team=assembleTeam(catalog,[{heroId,level:100,grade:0,pet,equipment:[]}]);
    const action=(kind:string)=>team.actions.find(a=>a.kind===kind&&!a.requirePayment)!;
    const basic=action('普攻'),joint=action('星结合击'),echo=action('星鸣技');
    const input={actors:team.actors,waves:targetWave(),data:catalog.data,effects:[],strict:true};
    const runner=createRotationRunner({...input,segments:[]});
    runner.step(basic);
    expect(runner.step(joint).ok,heroId).toBe(true);
    const end=basic.durationMs+Math.max(joint.durationMs,team.actors[0].jointPet!.part.durationMs);
    const finished=runner.clone().finish();
    expect(finished.killTimeMs).toBe(pet==='500814'?basic.durationMs+667+16000:end);
    expect(finished.rows.filter(t=>t.componentName==='燃烧')).toHaveLength(pet==='500814'?16:0);
    const waited=runner.clone();
    waited.step({...echo,delayMs:1});
    expect(waited.finish().rows.find(r=>r.skillId===echo.skillId)?.startMs).toBe(end+1);
    runner.step(echo);
    for (const r of [runner.finish(),simulateRotation({...input,segments:team.replay([basic,joint,echo])})]) {
      const hits=r.rows.filter(row=>row.skillId===joint.skillId || row.derived==='奇波合击');
      expect(hits.map(h=>h.chainMs),`${heroId}/${pet}`).toEqual([ms,ms]);
      expect(hits.find(h=>h.skillId===joint.skillId)?.timeMs).toBe(basic.durationMs+667);
      expect(r.rows.find(row=>row.skillId===echo.skillId)?.startMs).toBe(basic.durationMs+ms);
    }
  }
});

it('三种星光逐轮加发，清理节点之前到账的层数不会进入下一次，旧轴不固化播放器',async()=>{
  for(const [id,n,lengths,reset] of [['500117',3,[291,332,388],153],['500118',6,[315,370,425],139],['500753',6,[315,370,425],139]] as const) {
    const {pet,actors,run,replay}=example(id);
    for(const delay of [0,19999,20000,39999,40000]) {
      const player=Math.floor(delay/20000),duration=Math.round(lengths[player]*1000/60);
      const offsets=[700,1617,2533].slice(0,player+1);
      const expected=[...offsets.flatMap(t=>Array(n).fill(delay+duration+t-offsets[player])),delay+duration];
      const cast=delay?delayedCast(pet,delay):pet;
      for(const segments of [[cast],replay([cast])]) {
        const r=run(segments);
        expect(r.rows.map(t=>t.timeMs),id).toEqual(expected);
        expect(r.killTimeMs).toBe(delay+duration);
      }
    }
    const free={...pet,cooldownMs:0,energyCost:0,hitCooldownMs:undefined};
    for(const diff of [-1,0,1]) {
      const start=20000-Math.round(reset*1000/60)+diff;
      const r=run([delayedCast(free,start),free]);
      expect(r.rows.length,id).toBe(2*(n+1)+(diff<0?n:0));
    }
    const hp=run([pet]).totalDamage+1;
    const best=(await solveRotation({auto:true,actors,actions:[pet],segments:[],waves:targetWave(hp),data:catalog.data,effects:[],maxMs:30000})).solutions[0];
    expect(best.killed,id).toBe(true);
    expect(best.segments[0].delayMs,id).toBe(20000);
    expect(simulateRotation({actors,data:catalog.data,effects:[],segments:replay(best.segments),waves:targetWave(hp)}).killTimeMs).toBe(best.killTimeMs);
  }
});

it('灵狐在各自的注入帧叠层，起手前满层才增加火焰，第一轮普通火焰不借用后续的强化弹',()=>{
  for(const [id,frame,normal,extra,el,duration] of [
    ['500609',40,[1533],[1633,1633],500609000,4050],['500610',55,[1867,2000,2000],[2133,2133,2917],500610003,3733],
    ['500611',70,[2250,2383,2383,2517,2517,2650,2650,2783,2783],[5933,5933,5933],500611002,5933],
  ] as const) {
    const {pet,run,basic}=example(id);
    const free={...pet,cooldownMs:0,energyCost:0,hitCooldownMs:undefined};
    const all=run([free,free,free,free]);
    const rows=all.rows.filter(t=>t.skillId===pet.skillId&&t.type==='normal'&&!t.derived);
    expect(rows.map(t=>t.timeMs-t.startMs),id).toEqual([...Array(4).fill(normal).flat(),...extra]);
    expect(rows.slice(-extra.length).every(t=>t.calculations![0].result.component.nativeElementId===el&&t.durationMs===duration)).toBe(true);
    const hero=run([free,basic]).rows.find(t=>t.skillId===basic.skillId)!;
    expect(hero.buffs.find(b=>b.name.includes('缘聚'))).toMatchObject({stacks:3,remainingMs:16000+Math.round(frame*1000/60)-hero.timeMs});
    const wait=16000+Math.round(frame*1000/60)-pet.durationMs;
    for(const gap of [wait-1,wait]) {
      const r=run([free,free,free,delayedCast(free,gap)]);
      expect(r.rows.filter(t=>!t.derived&&t.type==='normal').length,id).toBe(4*normal.length+(gap<wait?extra.length:0));
    }
  }
});

it('合击只用判定所属播放器的后摇，六只多动作奇波不会被其他形态拖长',()=>{
  for (const [id,duration] of [['500064',1750],['500117',1500],['500118',1500],['500304',1583],['500360',2150],['500753',1500]] as const) {
    const {open,joint,actors,run}=example(id);
    expect(actors[0].jointPet?.part.durationMs,id).toBe(duration);
    const r=run([open,joint]);
    expect(r.rows.slice(-2).map(x=>x.timeMs),id).toEqual([5284,5284]);
    expect(r.killTimeMs,id).toBe(8950);
  }
});

it('合击首击致死不补奇波段、不转移目标；末击恰好在时限内可被搜索并回填',async()=>{
  const {actors,open,joint,run,replay}=example('500066');
  const full=run([open,joint]);
  const base=run([open]).totalDamage;
  const hero=full.rows.at(-2)!.damage;
  const input={actors,segments:[open,joint],data:catalog.data,effects:[],strict:true};
  const waves=targetWave(base+hero);
  const first=simulateRotation({...input,waves,maxMs:5284});
  expect([first.killed,first.killTimeMs,first.rows.at(-1)?.skillId]).toEqual([true,5284,'10700126']);
  for (const next of [true,false]) {
    const more=targetWave(base+hero);
    const other={...targetWave()[0].enemies[0],id:'other'};
    if (next) more.push({...more[0],id:'new',enemies:[other]});
    else more[0].enemies.push(other);
    const r=simulateRotation({...input,waves:more});
    expect(r.totalDamage).toBe(base+hero);
    expect(r.rows.at(-1)?.skillId).toBe('10700126');
    expect(r.killTimeMs).toBe(8950);
  }
  const config={...input,waves:targetWave(base+hero+1),maxMs:5350};
  const best=(await solveRotation({...config,segments:[],auto:true,actions:input.segments})).solutions[0];
  expect(best.order).toEqual([open.id,joint.id]);
  expect(best.killTimeMs).toBe(5350);
  expect(simulateRotation({...config,segments:replay(best.segments)}).killTimeMs).toBe(5350);
  expect(simulateRotation({...config,maxMs:5349}).killed).toBe(false);
});

it('星之种由星鸣或特技激活，八秒到期；合击不启动特技或刷新其冷却',()=>{
  const {open,joint,pet,basic,strike,run}=example('500764','10198');
  const duration=open.durationMs-167+667; // 星鸣第10帧开启增益，合击从完整后摇后起手，奇波第40帧命中。
  expect(strike(basic,joint).panel[52]??0).toBe(0);
  expect(strike(open,{...joint,delayMs:7999-duration}).panel[52]).toBe(700);
  expect(strike(open,{...joint,delayMs:8000-duration}).panel[52]??0).toBe(0);
  expect(strike(pet,joint).panel[52]).toBe(700);
  expect(run([open,joint]).rows.at(-1)?.skillStates?.[0].petRemainingMs).toBe(0);
});

it('西芙莉雅星鸣首击付木，露米从第53帧广播开始；星决首尾分付风木，四弦木超限独立延后',async()=>{
  const team=assembleTeam(catalog,[{heroId:'107001',level:100,grade:4,pet:null,equipment:[]}]);
  const basic=team.actions.find(a=>a.kind==='普攻')!;
  const supply={...basic,parts:basic.parts!.map((p,i)=>i?p:{...p,produce:{风:2,木:2}})};
  const echo=team.actions.find(a=>a.id.endsWith('paid:木1')&&a.kind==='星鸣技')!;
  const ult=team.actions.find(a=>a.id.endsWith('paid:风2,木2'))!;
  const input={actors:team.actors,waves:targetWave(),data:catalog.data,effects:[],strict:true};
  for(const a of [echo,ult]) for (const segments of [[supply,a],team.replay([supply,a])]) {
    const r=simulateRotation({...input,segments});
    expect(r.completed).toBe(true);
    const rows=r.rows.filter(x=>x.skillId===a.skillId);
    const times=rows.map(x=>x.timeMs-supply.durationMs);
    if (a===echo) {
      expect(times).toEqual([167,167,350,650,950,2217,2300,2383,2467,2550,...Array(5).fill(4617)]);
      expect(rows[1]).toMatchObject({type:'overload',marks:{风:3,木:1}});
      expect(rows.filter(x=>x.derived==='露米响应')).toHaveLength(5);
      const response=rows.filter(x=>x.derived==='露米响应');
      expect(response.map(r=>r.calculations![0].result.component.nativeElementId)).toEqual([107001138,...Array(4).fill(107001159)]);
      expect(response.map(r=>r.enemies[0].toughness)).toEqual(Array(5).fill(response[0].enemies[0].toughness));
      expect(response.every(r=>r.marks.风===3)).toBe(true);
      expect(rows[0].skillStates![0].starRemainingMs).toBe(17833);
    } else {
      expect(times).toEqual([2217,2217,2350,2450,2550,2650,2650,2750,2750]);
      expect(rows[1].marks).toMatchObject({风:0,木:3});
      expect(rows[6]).toMatchObject({derived:'光隙透影',marks:{风:0,木:2}});
      expect(rows[8].marks).toMatchObject({风:0,木:0});
    }
  }
  const free=team.actions.find(a=>a.kind==='星鸣技'&&!a.requirePayment)!;
  const fast=await solveRotation({...input,auto:true,actions:[free],segments:[],maxMs:167,waves:targetWave(1)});
  expect(fast.solutions[0]).toMatchObject({killed:true,killTimeMs:167});
  const flash=team.actions.find(a=>a.kind==='闪击')!;
  expect(simulateRotation({...input,segments:[flash]}).rows.map(r=>r.timeMs)).toEqual([3184,3217,3250]);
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

it('星云首击清波只中断原目标附伤，幽暗氛围和幸运按完整特技末交接',()=>{
  const {actors,pet,basic}=example('500220',undefined,'533824');
  const free={...pet,energyCost:0,cooldownMs:0,hitCooldownMs:undefined};
  for(const gapMs of [0,2950,5000]){
    const input={actors,data:catalog.data,effects:[],segments:[free,basic,free],strict:true,
      waves:[{...targetWave(1)[0],gapMs},{...targetWave()[0],id:'next'}]};
    const result=simulateRotation(input),rows=result.rows;
    expect(rows[0].timeMs).toBe(833);
    expect(rows[1].startMs).toBe(Math.max(3783,833+gapMs));
    expect(rows[1].buffs.find(b=>b.name.includes('幽暗氛围'))?.remainingMs).toBe(3783+15000-rows[1].timeMs);
    const next=rows.find(t=>t.skillId===pet.skillId&&t.startMs>0&&!t.derived)!;
    expect(next.calculations![0].outcomes?.[1].probability).toBeCloseTo(.0999,10);
    expect(rows.filter(t=>t.derived==='奇波附伤').every(t=>t.calculations![0].snapshotMs===next.startMs+3783)).toBe(true);
    expect(simulateRotation({...input,collectRows:false}).totalDamage).toBe(result.totalDamage);
  }
});

it('灵狐合击起手只得一层缘，蓄能结晶在特技结束后才交给角色',()=>{
  const fox=example('500609');
  const rows=fox.run([fox.open,fox.joint,fox.basic]).rows;
  expect(rows.at(-1)?.buffs.find(b=>b.name.includes('缘聚'))?.stacks).toBe(1);
  const crystal=example('500140');
  const after=crystal.run([crystal.pet,crystal.basic]).rows.at(-1)!;
  expect(after.buffs.find(b=>b.name.includes('蓄能结晶'))).toMatchObject({stacks:1,remainingMs:30000+crystal.pet.durationMs-after.timeMs});
});

it('概率因子在十秒内延续到合击和周期命中，不复用聪慧眼神的特技专属分支',()=>{
  const {open,joint,pet,strike,run}=example('500932',undefined,'533824');
  expect(strike(open,joint).outcomes).toBeUndefined();
  expect(run([pet]).rows[0].calculations![0].outcomes).toHaveLength(2);
  const branches=strike(pet,joint).outcomes!;
  expect(branches).toHaveLength(2);
  expect(branches[1].probability).toBeCloseTo(999/10000,10);
  const seeds=example('500819',undefined,'533824');
  const ticks=seeds.run([seeds.pet]).rows.filter(r=>r.derived==='奇波周期');
  expect(ticks.map(r=>r.calculations![0].outcomes?.length??1)).toEqual([2,2,1,1]);
});

it('雷云种子第五击减抗已到期，蓄变电芯从结束计十六秒，仍加暴伤',async()=>{
  const {actors,actions,replay}=assembleTeam(catalog,[{heroId:'107001',level:100,grade:0,pet:'500820',equipment:[]}]);
  const pet=actions.find(a=>a.source==='pet')!;
  const input={actors,data:catalog.data,effects:[],waves:targetWave(),segments:replay([pet]),strict:true};
  const ticks=simulateRotation(input).rows.filter(r=>r.derived==='奇波周期');
  expect(ticks.map(t=>t.timeMs)).toEqual([500,4500,8500,12500,16500]);
  const hits=ticks.map(t=>t.calculations![0].result);
  expect(hits[0].breakdown.element).toBe(hits[4].breakdown.element);
  expect(hits[1].breakdown.element).toBeGreaterThan(hits[4].breakdown.element);
  for(const hit of hits.slice(1))expect(hit.critMultiplier-hits[0].critMultiplier).toBeCloseTo(.22,6);
  expect(ticks[4].buffs.find(b=>b.name.includes('蓄变电芯'))?.remainingMs).toBe(1917);
  expect(ticks[1].damage).toBeGreaterThan(ticks[4].damage);
  expect(ticks[4].damage).toBeGreaterThan(ticks[0].damage);
  expect(simulateRotation({...input,maxMs:499}).totalDamage).toBe(0);
  expect(simulateRotation({...input,maxMs:500}).totalDamage).toBe(ticks[0].damage);
  const solution=(await solveRotation({...input,waves:targetWave(1),maxMs:500,auto:true,actions:[pet]})).solutions[0];
  expect(solution).toMatchObject({killTimeMs:500,killed:true});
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

it('两只水共鸣奇波按实付注入半个百分点减防，保留印记不触发',()=>{
  for(const id of ['500067','500068']){
    const team=assembleTeam(catalog,[{heroId:'107001',pet:id,level:100,grade:0,equipment:[]}]);
    const basic=team.actions.find(a=>a.kind==='普攻')!;
    const give={...basic,parts:basic.parts!.map((p,i)=>i?p:{...p,produce:{水:1}})};
    for(const pay of [false,true]){
      const pet=team.actions.find(a=>a.source==='pet'&&!!a.requirePayment===pay)!;
      const segments=team.replay([give,pet,basic]);
      const input={actors:team.actors,segments,data:catalog.data,waves:targetWave(),effects:[],strict:true};
      const result=simulateRotation(input);
      expect(result.completed,result.invalidReason).toBe(true);
      expect(result.rows.at(-1)?.buffs.find(b=>b.id==='waterResonance')?.value??0).toBe(pay?0.5:0);
      expect(simulateRotation({...input,collectRows:false}).totalDamage).toBe(result.totalDamage);
    }
  }
});

it('幽幽稻草人收割实付暗印记后先结算超限与收割，再给敌方叠暗属性残响',()=>{
  for(const id of ['500815','500816'] as const){
    const team=assembleTeam(catalog,[{heroId:'107001',pet:id,level:100,grade:0,equipment:[]}]);
    const basic=team.actions.find(a=>a.kind==='普攻')!;
    const give={...basic,parts:basic.parts!.map((p,i)=>i?p:{...p,produce:{暗:1}})};
    const pet=team.actions.find(a=>a.source==='pet'&&a.requirePayment)!;
    const segments=team.replay([give,pet,{...basic,delayMs:1000}]);
    const input={actors:team.actors,segments,data:catalog.data,waves:targetWave(),effects:[],strict:true};
    const simulation=simulateRotation(input),rows=simulation.rows.filter(row=>row.skillId===`${id}01`);
    const overload=rows.filter(row=>row.type==='overload');
    expect(overload,id).toHaveLength(1);
    expect(overload[0].calculations![0].result.breakdown.element).toBe(1);
    expect(overload[0].buffs.some(b=>b.id==='darkResidue')).toBe(false);
    expect(overload[0].timeMs).toBe(rows.filter(row=>row.derived==='奇波附伤').at(-1)!.timeMs);
    const after=simulation.rows.filter(row=>row.skillId===basic.skillId&&row.timeMs>overload[0].timeMs);
    expect(after.length).toBeGreaterThan(0);
    expect(after.every(row=>Math.abs(row.calculations![0].result.breakdown.element-1.004)<1e-8)).toBe(true);
    const buff=after[0].buffs.find(b=>b.id==='darkResidue')!;
    expect(buff.stacks).toBe(1);
    expect(buff.value).toBeCloseTo(0.4,8);
    expect(simulateRotation({...input,collectRows:false}).totalDamage).toBe(simulation.totalDamage);
    const free=team.actions.find(a=>a.source==='pet'&&!a.requirePayment)!;
    const freeRun=simulateRotation({...input,segments:team.replay([give,free,{...basic,delayMs:1000}])});
    expect(freeRun.rows.some(row=>row.skillId===`${id}01`&&row.type==='overload')).toBe(false);
    expect(freeRun.rows.every(row=>row.buffs.every(b=>b.id!=='darkResidue'))).toBe(true);
  }
});
