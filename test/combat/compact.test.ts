import { expect, it } from 'vitest';
import { timelineCache } from '../../src/combat/engine/timeline';
import { prepareAxis } from '../../src/logic/axis';
import { applyBonuses, computeStats, scoringPanels } from '../../src/logic/stats';
import { computeDamage, DEFAULT_TARGET } from '../../src/logic/damage';
import { packPanel,packRequestsInto } from '../../src/logic/damageBatch';
import { data, entries, read } from './fixtures/data';
import { corrected } from './fixtures/symphoria';

it('精简求解快照与完整面板的逐击概率、CPU 取整及 GPU 打包输入完全相同', () => {
  const hero = data.heroes.find(h => h.id === corrected.heroId)!;
  const stats = computeStats(data, hero, { level: 100, equipment: [], favorability: 1, grade: 6 }, [
    { name: '对拍', attributes: { 1001: 1200, 1003: 1300, 2001: 321, 2003: 456, 1005: 2000, 2005: 41, 7: 3500,
      221: 900, 234: 1000, 107: 60, 29: 1000, 125: 100, 127: 700, 231: 1200, 2229: 140, 1229: 600 }, white: false },
  ], null, [], { eventAxis: true });
  const scoring = computeStats(data, hero, { level: 100, equipment: [], favorability: 1, grade: 6 },
    stats.bundles.filter(b => b.name === '对拍'), null, [], { eventAxis: true }, undefined, true);
  for (const base of [stats, scoring]) for (const [id, level] of [['1001', 10], ['1025', 1], ['1901050', 5], ['19998205', 4]] as const) {
    base.axisSources.push({ id, level, label: id, text: '' });
  }
  const axis = entries(corrected).slice(0, 19);
  const plan = prepareAxis(axis, { 木: 4, 风: 4 }, stats);
  const target = { ...DEFAULT_TARGET, broken: true };
  function replay(compact: boolean) {
    const timeline = timelineCache({}, compact)(plan, compact ? scoring : stats, { vulnerability: 12.5, breakDamage: 10 });
    return timeline.rows.flat().map(({ component, probability, snapshot: { panel, mods } }, index) => {
      const d = { ...component, basis: (['ATK', 'MAXHP', 'DEF'] as const)[index % 3] };
      return [probability, computeDamage(d, panel, 100, target, mods).expected, packPanel({ component: d, panel, target, mods, heroLevel: 100 })];
    });
  }
  expect(replay(true)).toEqual(replay(false));
});

it('编译属性序列保留浮点累加顺序，跨配装不共用基础值或临时面板', () => {
  const apply = scoringPanels();
  const hero = data.heroes.find(h => h.id === corrected.heroId)!;
  const bonuses = [0.1, 0.2, 1500, -20].map(value => ({ name: '多来源', white: false,
    attributes: { 1001: value, 1003: value, 2005: value, 1229: value, 2229: value, 21: value, 53: value, 231: value } }));
  for (const level of [1, 100, 40, 100]) {
    const base = computeStats(data, hero, { level, equipment: [], favorability: 1, grade: 6 });
    const expected = applyBonuses(base, bonuses, true);
    expect(apply(base, bonuses)).toEqual(expected);
    expect(apply(base, [])).toBe(base.totals);
  }
});

it('两件长空协奏、苍鹰图腾和牵绊先合成养成面板，再加战斗百分比和固定值',()=>{
  const hero=data.heroes.find(h=>h.id==='109002')!;
  const equipment=[null,null,null,...['1370311','1370411'].map(id=>({id,level:0,quality:1,star:0}))];
  const selection={equipment,grade:0,level:100,favorability:0,soul:{id:'10068',level:1,star:1}};
  const bond={name:'固定牵绊',permanentBond:true,white:false,attributes:{2001:100,2003:20,2005:400,2229:50}};
  const bonus={name:'临时',white:false,attributes:{1001:3000,2001:75,1003:2000,2003:80,1005:1500,2005:50,1229:1000,2229:100,'1229:38':2200}};
  const souls=read('soulessence');
  for(const compact of [false,true]){
    const make=(items:typeof bond[]|[typeof bond,typeof bonus])=>computeStats(data,hero,selection,items,souls,[],{eventAxis:true},undefined,compact);
    const base=make([bond]),full=make([bond,bonus]);
    const atk=(862.7784+45)*1.04+33*1.6*2+100;
    expect(base.formulaBase![1]).toBeCloseTo(atk,3);
    // 190 + 戒指40 + 两件套120 + 灵子副属性24 + 牵绊50。技能3%在战斗层。
    expect(base.formulaBase![229]).toBe(424);
    expect(base.totals[229]).toBeCloseTo(424*1.03,3);
    expect(full.formulaBase).toEqual(base.formulaBase);
    for(const panel of [full.totals,applyBonuses(base,[bonus],compact),scoringPanels()(base,[bonus])]){
      expect(panel[1]).toBeCloseTo(atk*1.3+75,3);
      expect(panel[3]).toBeCloseTo((172.656+11+20)*1.2+80,3);
      expect(panel[5]).toBeCloseTo((3821.76+258+400)*1.15+50,3);
      expect(panel[229]).toBeCloseTo(424*1.13+100,3);
      expect(panel['229:38']).toBeCloseTo(424*1.35+100,3);
    }
  }
});

it('折光表皮按光标签加常驻强度的22%，不放大战斗固定强度；光属性显示不能替代标签',()=>{
  const hero=data.heroes.find(h=>h.id==='109002')!;
  const bonus=[{name:'折光表皮',white:false,attributes:{'1229:38':2200,'21:301':600}}];
  const extra=[{name:'基础',white:false,attributes:{1229:1000,2229:100}}];
  const selection={level:100,equipment:[],favorability:0,grade:0};
  const base=computeStats(data,hero,selection,extra);
  expect(base.raw[229]).toBe(190);
  const full=computeStats(data,hero,selection,[...extra,...bonus]);
  const apply=scoringPanels();
  for(const panel of [full.totals,apply(base,bonus),applyBonuses(base,bonus),applyBonuses(base,bonus,true),apply(full,extra),applyBonuses(full,extra,true)]){
    const twice=panel[229]>400;
    const plain=twice?428:309,light=twice?469.8:350.8;
    const cases=[[109002040,'normal',light],[112002022,'normal',plain],[112002053,'normal',plain],[199008412,'true',light],[undefined,'overload',light],[undefined,'true',plain]] as const;
    const requests=cases.map(([nativeElementId,type,value])=>{
      const component={...entries(corrected)[2].component,type,nativeElementId,element:'光',nativeAction:undefined};
      const req={component,panel,heroLevel:100,mods:{},target:DEFAULT_TARGET};
      expect(packPanel(req).overload).toBeCloseTo(value,3);
      expect(computeDamage(component,panel,100).breakdown.strength).toBeCloseTo(1+value/(type==='overload'?100:4000),4);
      return req;
    });
    const out=new Float32Array(16*requests.length);
    packRequestsInto(requests,out);
    cases.forEach(([, ,value],i)=>expect(out[i*16+6]).toBeCloseTo(value,3));
  }
});

it('跨库存轮换时间线后重新命中原账本，不复用其他队伍的跳过行、面板或易伤', () => {
  const hero = data.heroes.find(h => h.id === corrected.heroId)!;
  const stats = computeStats(data, hero, { level: 100, equipment: [], favorability: 1, grade: 0 }, [], null, [], { eventAxis: true });
  const axis = entries(corrected);
  const full = prepareAxis(axis, { 木: 4, 风: 4 }, stats);
  const cached = timelineCache({}, true);
  const before = cached(full, stats, {});
  for (let i = 0; i < 100; i++) {
    const plan = prepareAxis(axis, { 木: i % 4, 风: 0 }, stats);
    const rows = cached(plan, stats, { vulnerability: 25 }).rows;
    expect(rows.filter(r => !r.length).length).toBeGreaterThan(0);
  }
  const changed = { ...stats, totals: { ...stats.totals, '1': 1234 } };
  const after = cached(full, changed, { vulnerability: 15 });
  expect(after.rows.map(r => r.length)).toEqual(before.rows.map(r => r.length));
  expect(after.rows[0][0].snapshot.panel['1']).toBe(1234);
  expect(after.rows[0][0].snapshot.mods.vulnerability).toBe(15);
  expect(cached(full, stats, {})).toEqual(before);
});
