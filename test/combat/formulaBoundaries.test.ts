import {expect,it} from 'vitest';
import {computeDamage,damageScalars,DEFAULT_TARGET,elementAdvantage} from '../../src/logic/damage';
import type {DamageComponent} from '../../src/logic/skills';
import {expectedDamageCpu,expectedFromDmg,packPanel,packRequestsInto} from '../../src/logic/damageBatch';

it('元素穿透为零时仍保留固定穿透，同面板批量输入不串用百分比',()=>{
  const panel={1:3000,29:5000,107:200};
  const requests=[undefined,0,10000].map(penetrationBp=>({component:{...hit,penetrationBp},panel,heroLevel:100,target:{...target,defense:1200},mods:{}}));
  expect(requests.map(r=>damageScalars(r.component,panel,100,r.target).normal)).toEqual([2000,1500,3000]);
  expect(requests.map(r=>packPanel(r).penPct)).toEqual([5000,0,10000]);
  const packed=new Float32Array(48);
  packRequestsInto(requests,packed);
  expect([packed[2],packed[18],packed[34]]).toEqual([5000,0,10000]);
});

it('暴击与普通各自保底，破架势在保底后才增幅，微小真实伤害先保底再乘强度',()=>{
  const panel={1:1,7:10000,8:20000};
  const wall={...target,defense:9000};
  expect(damageScalars(hit,panel,100,wall)).toMatchObject({normal:1,critical:1});
  expect(expectedFromDmg(hit,panel,0.1)).toBe(1);
  expect(damageScalars(hit,panel,100,{...wall,broken:true},{breakDamage:100})).toMatchObject({normal:2,critical:2});
  expect(damageScalars({...hit,type:'true',ratio:10},{1:1,229:4000},100,target).normal).toBe(2);
  expect(damageScalars({...hit,castOnly:true},panel,100,wall).expected).toBe(0);
});

// 固定当前估算的可观察结果，不能据此断言客户端采用同一公式。
const hit:DamageComponent={key:'probe',name:'算例',label:'算例',basis:'ATK',category:'普攻',element:'火',type:'normal',ratio:100,hits:1,canCrit:true,sourceText:''};
const target={...DEFAULT_TARGET,level:100,suppression:false,defense:0};

it('普通暴击与超限会心在整数随机值上作严格比较，先读单精度再数命中区间',()=>{
  for(const bp of [-1,0,.01,2500,2500.00001,2500.25,9999.5,10001]){
    const count=Array.from({length:10000},(_,i)=>i).filter(i=>i<Math.fround(bp)).length;
    for(const type of ['normal','overload'] as const){
      const panel={1:10000,7:type==='normal'?bp:0,8:20000,231:type==='overload'?bp:0};
      const component={...hit,type};
      expect(computeDamage(component,panel,100,target)).toMatchObject({critRate:count/10000,expected:10000+count});
      expect(expectedFromDmg(component,panel,10000)).toBe(10000+count);
    }
  }
});

it.each([[950,700,1,1017],[1125,5640,3,5280],[1001,2500,4,5004],[950,700,2,2034]])('攻击%d，暴击%d基点的%d击按每击整数扣血',(atk,bp,hits,total)=>{
  const component={...hit,hits},panel={1:atk,7:bp,8:20000};
  expect(damageScalars(component,panel,100,target).expected).toBe(atk*(10000+bp)*hits/10000);
  expect(computeDamage(component,panel,100,target).expected).toBe(total);
  expect(expectedDamageCpu([{component,panel,heroLevel:100,target,mods:{}}])).toEqual([total]);
  expect(expectedFromDmg(component,panel,atk)).toBe(total);
});

it('按目标属性位去重，克制抵消后仅净正值加算双方的修正各一次',()=>{
  const panel={1:1000,232:800,233:9000};
  const requests=[['木','冰','木'],['冰'],['水','木'],['地','水']].map(elements=>({
    target:{...target,advantage:elementAdvantage('火',elements),receivedRestraintBp:-300},component:hit,panel,heroLevel:100,mods:{vulnerability:20},
  }));
  const packed=new Float32Array(64);
  packRequestsInto(requests,packed);
  for(const [i,r] of requests.entries()) {
    const factor=[1.55,1.30,1,0.5][i];
    expect(packPanel(r).advMul).toBe(Math.fround(factor));
    expect(packed[i*16+12]).toBe(Math.fround(factor));
    expect(packed[i*16+15]).toBe(Math.fround(1.2));
    for(const type of ['normal','overload','true'] as const) {
      const d=computeDamage({...hit,type},panel,100,r.target,r.mods);
      expect(d.normal).toBe(type==='true'?1000:[1860,1560,1200,600][i]);
      expect(d.steps.some(s=>s.expr.includes('来源 8% + 目标 -3%'))).toBe(i<2&&type!=='true');
    }
  }
});

it('逐步单精度保留半点两侧差异，暴击必须在克制之前乘入',()=>{
  // 分别落在 105.49999237、1002.50006104；只在最后取单精度会错误地得到 106、1002。
  expect(damageScalars(hit,{1:100,21:550},100,target).normal).toBe(105);
  expect(damageScalars(hit,{1:1000,21:25},100,target).normal).toBe(1003);
  // 103.19999695 × 1.5 × 1.25 = 193.49998474，先克制则得到 193.5。
  expect(damageScalars(hit,{1:100,21:320,7:10000,8:15000},100,{...target,advantage:1}).critical).toBe(193);
  // 先乘压制会得到 11903.5，实际先暴击得到 11903.4990234375。
  expect(damageScalars(hit,{1:8010,21:320,7:10000,8:15000},99,{...target,suppression:true}).critical).toBe(11903);
});

it('普通与超限分用强度和暴击，属性231只改变超限概率，真实伤害不暴击',()=>{
  const panel={1:4000,7:2500,8:15000,229:100,231:7500};
  for(const [type,normal,critical,expected] of [['normal',4100,6150,4612.5],['overload',8000,16000,14000],['true',4100,4100,4100]] as const){
    expect(damageScalars({...hit,type},panel,100,target)).toMatchObject({normal,critical,expected});
  }
  expect(damageScalars(hit,{...panel,7:-1},100,target).expected).toBe(4100);
  expect(damageScalars({...hit,type:'overload'},{...panel,231:10001},100,target).expected).toBe(16000);
});

it('隔离攻方等级、减防、穿透和减伤的先后，防御最低归零',()=>{
  const panel={1:2000,107:200,29:5000,21:2000};
  const enemy={...target,defense:3100,resistance:1000};
  const mods={flatDefenseReduction:100,defenseReduction:20,damage:10};
  // (3100-100)×0.8=2400；(2400-200)×0.5=1100。百级基准1000，一级505。
  expect(damageScalars(hit,panel,100,enemy,mods)).toMatchObject({effectiveDef:1100,normal:1143});
  expect(damageScalars(hit,panel,1,enemy,mods)).toMatchObject({S:505,normal:755});
  expect(damageScalars(hit,{...panel,107:2500},100,enemy,mods)).toMatchObject({effectiveDef:0,normal:2400});
});

it('每一击独立取偶，暴击从未取整单击计算，最后再乘次数',()=>{
  for(const [ratio,normal,critical] of [[250,6,15],[350,12,21]]){
    expect(damageScalars({...hit,hits:3,ratio},{1:1,8:20000},100,target)).toMatchObject({normal,critical});
  }
});
