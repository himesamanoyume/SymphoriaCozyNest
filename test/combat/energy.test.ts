import { expect, it } from 'vitest';
import { compileSkills } from '../../src/combat/axisCompiler';
import { energyReport } from '../../src/combat/engine/energy';
import { mainLedger } from '../../src/combat/engine/axisFacts';
import { bundle, data, entries, heroes, read } from './fixtures/data';
import { corrected } from './fixtures/symphoria';
import type { AxisEntry } from '../../src/logic/axis';

const soulData = read('soulessence');
function setup(id: string, soulId?: string, grade = 0) {
  const hero = data.heroes.find(h => h.id === id)!;
  const skills = compileSkills(id, heroes[id], {}, bundle, grade);
  const main = { heroId: id, grade, level: 100, equipment: [], pet: null, soul: soulId ? { id: soulId, star: 5, level: 100 } : null };
  const rows = (suffix: string) => skills.find(s => s.id === id + suffix)!.damage.filter(d => !d.reference && d.type === 'normal')
    .map(component => ({ component, hits: 5, produce: {}, consume: {} }));
  const run = (axis: AxisEntry[], opening = {}) => energyReport({ hero, heroSkills: heroes, mainIndex: 0, soulData }, [main], undefined,
    mainLedger(axis, opening, id, grade));
  return { rows, run };
}

it('星决按完整施放扣一次，露米、附加印记和四定弦派生不多扣', () => {
  const { run } = setup('107001', undefined, 4);
  const axis = entries(corrected, 4);
  const paid=run(axis,{风:4,木:4});
  expect(paid).toMatchObject({ cost: 100, casts: 1,knownRecovery:1.5 });
  expect(paid.events.filter(e=>e.amount<0)).toMatchObject([{ row: 13, amount: -100 }]);
  expect(run([...axis, ...axis])).toMatchObject({ cost: 200, casts: 2 });
  expect(run(axis.slice(15, 17))).toMatchObject({ cost: 0, casts: 0 });
});

it('原生角色与奇波SP分列，按两种触发假设展示，不冒充已到账或倒灌首次星决', () => {
  const { run } = setup('107001');
  const axis = entries(corrected);
  const { configured, knownRecovery, uncovered } = run(axis, { 风: 4, 木: 4 });
  expect(configured.entries[0]).toMatchObject({ row: 1, element: 107001209, role: 0.3499, pet: 1.3799, intervalMs: 9999 });
  expect(configured.beforeUltimate).toEqual([3.9594, 7.0388]);
  expect(configured.oncePerElementCast).toBeCloseTo(3.9594 + 18 * 0.6299);
  expect(configured.perHit).toBeCloseTo(7.0388 + 30 * 0.6299);
  expect(run(axis.map(r => ({ ...r, hits: 1 }))).configured).toEqual(configured);
  expect(knownRecovery).toBe(1.5); // 五枚风印记，均在星决扣费后。
  expect(uncovered).toBe(100);
  const blocked = setup('108001');
  expect(blocked.run(blocked.rows('01').filter(r => r.component.block === '10800101:2')).configured.entries).toEqual([]);
});

it('阿比星鸣逐组回能，合击不能补齐星鸣，星决之后的回能不倒贴此前的开销', () => {
  const { rows, run } = setup('107003');
  const echo = rows('12'), ult = rows('13');
  expect(run([echo[0], echo[1], echo.at(-1)!]).knownRecovery).toBe(3.5);
  expect(run([...echo, ...ult])).toMatchObject({ cost: 100, knownRecovery: 5, uncovered: 95 });
  expect(run([...ult, ...echo])).toMatchObject({ cost: 100, knownRecovery: 5, uncovered: 100 });
  const second = rows('01').filter(r => r.component.block === '10700301:2');
  expect(run(second).knownRecovery).toBe(0);
  expect(run([echo[0], ...second, ...second]).knownRecovery).toBe(5.5);
});

it('实际到账才触发星之意志，职业不符或溢出都不恢复；嘟噜不预支未知冷却', () => {
  const matched = setup('101014', '10253');
  const row = { ...matched.rows('01')[0], produce: { 风: 2 } };
  expect(matched.run([row]).knownRecovery).toBe(3.2);
  expect(matched.run([row], { 风: 5 }).knownRecovery).toBe(0);
  const mismatch=setup('107001', '10253').run(entries(corrected));
  expect(mismatch.knownRecovery).toBe(0.3);
  expect(mismatch.events.every(e=>e.source!=='1901020')).toBe(true);
  const healer = setup('112002', '10223');
  const report = healer.run([...healer.rows('12'), ...healer.rows('13')]);
  expect(report).toMatchObject({ casts: 1, cost: 100, knownRecovery: 4.2, uncovered: 96.8 });
  expect(report.uncertain).toContain('嘟噜的自我修养 6 秒冷却');
});

it('嘟噜从非整秒开始计时，六秒整可再次恢复，提前一毫秒仍在冷却',()=>{
  const {rows,run}=setup('112002','10223');
  const first=rows('12')[0];
  for(const delayMs of [5999,6000,6001]){
    const r=run([{...first,delayMs:2008},{...first,delayMs}]);
    expect(r.knownRecovery).toBe(delayMs<6000?3.2:6.4);
  }
});

it('嘟噜只看实际带治疗的动作，不借离场反击、普通重击或无效派生回能', () => {
  for (const id of ['107002', '108002']) {
    const { rows, run } = setup(id, '10223');
    const carry = rows('22');
    expect(run(carry.slice(1)).knownRecovery).toBe(0);
    expect(run(carry).knownRecovery).toBe(3.2);
  }
  const { rows, run } = setup('112002', '10223');
  const basic = rows('01'), heavy = basic.find(r => r.component.nativeElementId === 112002116)!;
  expect(run([basic[0], basic[3], heavy]).knownRecovery).toBe(0);
  expect(run([basic[2], heavy]).knownRecovery).toBe(3.2);
  expect(run([rows('22').at(-1)!, heavy]).knownRecovery).toBe(3.2);
});

it('阿比完美招架只恢复一次，四定弦首触发不预支未知冷却；木棺冲击两击只回一次能量', () => {
  const abby = setup('107003', undefined, 4);
  const parry = abby.rows('21').filter(r => r.component.tag === '完美招架');
  expect(abby.run([...parry, ...parry])).toMatchObject({ knownRecovery: 21, uncertain: ['阿比四定弦20秒冷却'] });
  const coffin = setup('101014', undefined, 1);
  const wave = coffin.rows('12').filter(r => r.component.nativeElementId === 480141014);
  expect(coffin.run(wave).knownRecovery).toBe(0);
  expect(coffin.run([...coffin.rows('13'), ...wave]).knownRecovery).toBe(0);
  expect(coffin.run([coffin.rows('12')[0], ...coffin.rows('13'), ...wave]).knownRecovery).toBe(2);
});

it('星临者星鸣和派生重击各九击，普通重击与突刺不混入，六定弦首击恢复在付款后', () => {
  const hero = setup('199001', undefined, 6);
  expect(hero.run(hero.rows('12')).knownRecovery).toBe(9);
  const basic = hero.rows('01');
  const heavy = basic.filter(r => r.component.block === '19900101:2');
  expect(hero.run(heavy).knownRecovery).toBe(0);
  const fifth = basic.filter(r => r.component.nativeSkillId === '19900105');
  expect(hero.run([...fifth, ...heavy, ...basic.filter(r => r.component.key === '19900101:3')]).knownRecovery).toBe(9);
  expect(hero.run(hero.rows('13'))).toMatchObject({ knownRecovery: 5, cost: 100, uncovered: 100 });
  expect(hero.run(hero.rows('13').slice(1)).knownRecovery).toBe(0);
});

it('末音重击逐击检查行前库存，不按五个目标或未来印记放大', () => {
  const { rows, run } = setup('109001');
  const heavy = rows('01').filter(r => r.component.category === '重击');
  expect(run(heavy).knownRecovery).toBe(0);
  expect(run(heavy, { 雷: 1 }).knownRecovery).toBe(3);
  expect(run([{ ...heavy[0], produce: { 雷: 1 } }, ...heavy.slice(1)]).knownRecovery).toBe(2);
});
