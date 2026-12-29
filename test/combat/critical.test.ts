import { expect, it } from 'vitest';
import { evaluateAxis } from '../../src/logic/axis';
import { DEFAULT_TARGET, roundExpectation } from '../../src/logic/damage';
import { computeStats } from '../../src/logic/stats';
import { data, entries } from './fixtures/data';
import { corrected } from './fixtures/symphoria';

const hero = data.heroes[0];
const base = computeStats(data, hero, { level: 100, grade: 0, favorability: 1, equipment: [] });
const source = (id: string, level: number) => ({ id, level, label: id, text: '' });
const basic = entries(corrected)[2];
it('同击整数按三七概率手算，半点附近的真实差额不被抹平',()=>{
  for(const [a,b] of [[3482,4217],[1766,2121],[1716,2041]]){
    const exact=Math.floor((a*7+b*3+5)/10);
    for(const chance of [0.3,1-0.7])expect(roundExpectation((1-chance)*a+chance*b)).toBe(exact);
    expect(roundExpectation(exact-0.5000001)).toBe(exact-1);
  }
});
function run(crit: number, hits: number, sources = [source('1901050', 5)]) {
  const stats = { ...base, axisSources: sources, totals: { 1: 1000, 7: crit, 8: 20000 }, raw: { 1: 1000 }, formulaBase:{1:1000} };
  return evaluateAxis([{ ...basic, component: { ...basic.component, ratio: 100, hits } }], stats.totals, 100,
    () => ({ ...DEFAULT_TARGET, defense: 0 }), {}, {}, undefined, { stats });
}

it('暴击后叠层不提前生效，0%、50%、100% 与手算一致', () => {
  expect(run(0, 2).total).toBe(2000);
  expect(run(10000, 2).total).toBe(4200);
  expect(run(5000, 2).total).toBe(1500 + (1500 + 1650) / 2);
  expect(run(10000, 5).total).toBe(2000 + 2200 + 2400 + 2600 + 2600);
});
it('第274毫秒暴击获得的增伤在第15274毫秒到期，临界命中不借用旧层数',()=>{
  const stats={...base,axisSources:[source('1901050',5)],totals:{1:1000,7:10000,8:20000},raw:{1:1000},formulaBase:{1:1000}};
  const single={...basic,component:{...basic.component,ratio:100,hits:1}};
  for(const delayMs of [14999,15000,15001]){
    const r=evaluateAxis([{...single,delayMs:274},{...single,delayMs}],stats.totals,100,()=>({...DEFAULT_TARGET,defense:0}),{},{},undefined,{stats});
    expect(r.total).toBe(delayMs<15000?4200:4000);
  }
});
it('带小数的暴击率用同一整数抽样概率推进下一击的装备层数',()=>{
  const parts=run(2500.25,2).rows[0].parts!;
  expect(parts.map(p=>p.probability)).toEqual([1,1-2501/10000,2501/10000]);
});

it('末击触发的确定暴击增益进入末态，不改变末击本身', () => {
  const result = run(10000, 1);
  expect(result.rows[0].snapshot!.panel['21'] ?? 0).toBe(0);
  expect(result.final!.panel['21']).toBe(1000);
  expect(run(0, 1).final!.panel['21'] ?? 0).toBe(0);
});
it('三击暴击叠层：同击状态先加权，不把两击的余数合并进位',()=>{
  const stats={...base,axisSources:[source('1901050',5)],totals:{1:908,7:5000,8:20000},raw:{1:908},formulaBase:{1:908}};
  const single={...basic,component:{...basic.component,ratio:100,hits:1}};
  const play=(rows:typeof single[])=>evaluateAxis(rows,stats.totals,100,()=>({...DEFAULT_TARGET,defense:0}),{},{},undefined,{stats});
  // 零、一、二层分别为1362、1499、1635。第二击1:1，第三击1:2:1。
  expect(play([single,single,single]).rows.map(r=>r.damage)).toEqual([1362,1431,1499]);
  expect(play([{...single,component:{...single.component,hits:3}}]).total).toBe(4292);
});
it('同一普攻暴击同时触发词条和套装，不产生互斥的半套增益', () => {
  const result = run(5000, 2, [source('19998205', 4), source('1025', 1)]);
  const states = result.rows[0].parts!.map(p => [p.probability, p.snapshot.panel['1'], p.snapshot.panel['8']]);
  expect(states).toEqual([[1, 1000, 20000], [0.5, 1000, 20000], [0.5, 1010, 20500]]);
});
