import { expect, it } from 'vitest';
import { compileSkills, suggestedProduction } from '../../src/combat/axisCompiler';
import { mainLedger } from '../../src/combat/engine/axisFacts';
import { referenceGap } from '../../src/combat/engine/actionEvidence';
import { teamReplay } from '../../src/combat/replayTeam';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { planSupports } from '../../src/logic/teamSolve';
import { bundle, data, heroes, read } from './fixtures/data';

const id = '104001', hero = data.heroes.find(h => h.id === id)!;
const member = { heroId: id, level: 100, grade: 0, pet: null, equipment: [] };
function setup(grade: number, level = 12) {
  const skills = compileSkills(id, heroes[id], Object.fromEntries(heroes[id].skills.map(s => [s.id, level])), bundle, grade);
  const all = skills.flatMap(s => s.damage);
  const row = (key: string, delayMs = 0) => ({ component: all.find(d => d.key === id + key)!, consume: {}, produce: {}, delayMs });
  const run = (axis: ReturnType<typeof row>[], soul?: string) => teamReplay({ data, hero, heroSkills: heroes, petMap: {}, mainIndex: 0,
    soulData: read('soulessence'), battle: {}, targetFor: () => DEFAULT_TARGET, axis })([{ ...member, grade, soul: soul ? { id: soul, level: 100, star: 5 } : null }]);
  return { all, row, run, skills };
}

it('源千代十二级：五段普攻、蓄力分档、鬼手强化和星决倍率互不重复', () => {
  for (let level = 1; level <= 12; level++) for (const grade of [0, 2, 6]) {
    const { all, skills } = setup(grade, level);
    const sum = (k: string) => all.filter(d => d.block === id + k).reduce((n,d) => n + d.ratio * d.hits, 0);
    const scale = (9 + level) / 10;
    // 前两段 20 + 15 + 15 + 20；六定弦只翻倍其余 521%。
    expect(sum('01:0')).toBeCloseTo((591 + (grade === 6 ? 521 : 0)) * scale);
    expect(sum('01:2')).toBeCloseTo(90 * scale * (grade >= 2 ? 2 : 1));
    expect(sum('01:3')).toBeCloseTo(265 * scale * (grade >= 2 ? 2 : 1));
    expect(sum('12:0')).toBeCloseTo(370 * scale);
    expect(sum('13:0')).toBeCloseTo(1200 * scale);
    expect(all.filter(d => d.ghostHand)).toHaveLength(4);
    for (const d of all.filter(d => d.ghostHand)) {
      expect(d.ratio * d.hits).toBeCloseTo((d.ghostHand === 'jump' ? 120 : 90) * scale);
      expect(d.chargedVariant!.ratio).toBeCloseTo(d.ratio * 1.5);
    }
    const echo = skills.find(s => s.id === '10400112')!;
    expect(echo.damage.map((d, i) => suggestedProduction(echo, d, echo.damage.slice(0, i)))).toEqual([{}, { 暗: 1 }, {}, {}]);
  }
});

it('正文只核对本分支，鬼手按键之间独立，星携不会把派生跃击当成额外攻击', () => {
  const { skills, all } = setup(6);
  const refs=all.filter(d=>d.reference);
  expect(refs).toHaveLength(11);
  expect(refs.filter(d=>d.key.includes(':hand:')).map(d=>d.ratio)).toEqual([189,189,252]);
  expect(all.filter(d=>d.block==='10400101:0').reduce((n,d)=>n+d.hits,0)).toBe(31);
  expect(all.filter(d=>d.block==='10400121:0').map(d=>d.hits)).toEqual([1,8]);
  expect(skills.find(s=>s.id==='10400121')!.damage.filter(d=>!d.reference)).toHaveLength(4);
  expect(all.filter(d=>d.block==='10400101:2').map(d=>[d.key,d.nativeElementId,d.hits])).toEqual([['10400101:2:hit:115',104001116,3]]);
  expect(all.filter(d=>d.block==='10400101:3').flatMap(d=>d.hitFrames!)).toEqual([120,126,132,180,187,194,201,208,215]);
  for(const ref of refs) expect(referenceGap(ref,all)).toBeUndefined();
  const basic=refs.find(d=>d.key==='10400101:0')!;
  expect(referenceGap({...basic,ratio:1243},all)).toBeCloseTo(1241.1);
});

it('鬼手按实际业火和行前暗印结算，三段限四次，满蓄只发一次定弦奖励', () => {
  const { row, run } = setup(4);
  const hand = row('01:hand:third'), basic = row('01:0:hit:106');
  const heavy = [row('01:3:hit:115'), row('01:3:hit:317')];
  const axis = [...heavy, basic, ...Array(5).fill(hand)];
  const ordinary = mainLedger(axis, {}, id, 4), strong = mainLedger(axis, { 暗: 1 }, id, 4);
  expect(ordinary.gained).toEqual({ 暗: 1 });
  expect(ordinary.rows[3].component.ratio).toBe(189);
  expect(strong.rows[3].component.ratio).toBe(283.5);
  expect(ordinary.rows.slice(3,7).flatMap(r=>r.component.nativeHits)).toEqual([
    [35,104001608,189],[36,104001587,189],[25,104001588,189],[37,104001611,63],[40,104001590,63],[43,104001590,63]]);
  expect(strong.rows.slice(3,7).flatMap(r=>r.component.nativeHits)).toEqual([
    [35,104001586,283.5],[36,104001609,283.5],[25,104001610,283.5],[37,104001589,94.5],[40,104001622,94.5],[43,104001622,94.5]]);
  expect(strong.rows.at(-1)?.after).toEqual({ 暗: 2 });
  expect(strong.blockedRows.map(x => x.line)).toEqual([8]);
  expect(mainLedger([basic, hand], {}, id, 4).blockedRows).toHaveLength(1);
  const actual = run([...heavy, basic, hand, hand, row('01:4:hit:174', 15000)]).axisResult;
  expect(actual.rows[2].snapshot!.bonuses.find(b => b.sourceId === 'grade:104001:1')?.stacks).toBe(4);
  expect(actual.rows[4].snapshot!.bonuses.find(b => b.sourceId === 'grade:104001:4')?.stacks).toBe(2);
  expect(actual.rows[5].snapshot!.bonuses.some(b => b.sourceId?.startsWith('grade:104001'))).toBe(false);
});

it('星决首击后加四层，六弦在耗尽时一次回满，鬼手支出先于本次协同伤害',()=>{
  for(const grade of [4,6]){
    const {row,run}=setup(grade);
    const hand=row('01:hand:third'),basic=row('01:0:hit:106');
    const axis=[row('13:0:hit:95'),basic,...Array(4).fill(hand),basic,...Array(4).fill(hand),basic,hand];
    const r=run(axis).axisResult.rows;
    expect(r[0].parts?.map(p=>[p.result.component.hits,p.snapshot.panel[7]])).toEqual([[1,500],[3,2500]]);
    // 三定弦常驻 800，四定弦从第一次消费起另加 800。
    expect(r.slice(2,6).map(t=>t.snapshot?.panel[60])).toEqual([1600,2400,3200,4000]);
    expect(r[5].snapshot?.panel[7]).toBe(grade===6?3500:2500);
    expect(r.filter(t=>t.component.ghostHand&&!t.skipped)).toHaveLength(grade===6?9:4);
    const prior=run([row('12:0:hit:168'),row('13:0:hit:95'),basic]).axisResult.rows;
    expect(prior[2].snapshot?.panel[60]).toBe(800);
    expect(prior[2].snapshot?.panel[7]).toBe(3500);
  }
});

it('同一段普攻按实际支出帧增伤，本体和鬼手分回原行，手填等待不提前',()=>{
  const {all,row,run}=setup(6);
  const body=(n:number)=>all.filter(d=>d.basicStage===n).map(d=>row(d.key.slice(6)));
  const ult=row('13:0:hit:95'),third=row('01:hand:third');
  const rows=run([ult,...body(3),...Array(4).fill(third),...body(4),row('01:hand:fourth'),...body(5),row('01:hand:fifth')]).axisResult.rows;
  const panel=(id:number,k=60)=>rows.find(r=>r.component.nativeElementId===104001000+id)!.snapshot!.panel[k];
  expect([106,584,585,98,308,105,319,325,111,290,374].map(el=>panel(el))).toEqual([800,1600,1600,1600,1600,2400,2400,3200,3200,4000,4000]);
  expect([608,587,588,611].map(el=>panel(el))).toEqual([1600,2400,3200,4000]);
  expect([111,290].map(el=>panel(el,7))).toEqual([2500,3500]);
  expect([71,470,123,3].map(el=>panel(el))).toEqual([4800,4800,4800,5600]);
  const delayed=run([ult,...body(4),{...row('01:hand:fourth'),delayMs:1}]).axisResult.rows;
  expect(delayed.slice(1).map(r=>r.snapshot!.panel[60])).toEqual([800,1600]);
});

it('支援提供三暗；斩尽妖影逐类冷却、上限与过期，庭有时雨和不思议集市按施放而非击数叠层', () => {
  const { run, row } = setup(0);
  const echo = row('12:0:hit:168'), basic = row('01:0:hit:101');
  expect(planSupports([], 0, heroes, {})([{ ...member, heroId: '107001' }, member])[0].opening.暗).toBe(3);
  const stacks = (soul: string, axis: ReturnType<typeof row>[]) => run(axis, soul).axisResult.rows.map(r => r.snapshot!.bonuses.find(b => b.sourceId?.startsWith('1900'))?.stacks ?? 0);
  expect(stacks('10086', [echo, basic, row('01:0:hit:101', 12000)])).toEqual([1, 1, 0]);
  expect(stacks('10148', Array(6).fill(basic))).toEqual([1, 2, 3, 4, 5, 5]);
  expect(stacks('10164', [{ ...basic, produce: { 暗: 2 } }, echo, echo, row('01:2:hit:115'), basic, row('12:0:hit:168', 3000), basic, row('01:0:hit:101', 12000)]))
    .toEqual([0, 0, 2, 2, 3, 3, 4, 0]);
});
