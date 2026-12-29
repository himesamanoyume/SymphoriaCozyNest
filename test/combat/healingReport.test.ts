import { expect, it } from 'vitest';
import { compileSkills } from '../../src/combat/axisCompiler';
import { teamReplay } from '../../src/combat/replayTeam';
import { preparationNotes } from '../../src/combat/rules/preparation';
import { computeHeal, DEFAULT_TARGET } from '../../src/logic/damage';
import { defaultPetBuild, type PetBuildData } from '../../src/logic/petBuild';
import { computeStats } from '../../src/logic/stats';
import type { TeamMemberState } from '../../src/logic/teamSolve';
import { data, bundle, heroes, entries, read } from './fixtures/data';
import { corrected } from './fixtures/symphoria';

const actor = (heroId: string, grade = 0, soul?: string): TeamMemberState => ({ heroId, grade, level: 100, pet: null,
  equipment: [], soul: soul ? { id: soul, star: 5, level: 100 } : null });
const main = actor(corrected.heroId);
const hero = (id: string) => data.heroes.find(h => h.id === id)!;
const base = { data, hero: hero(main.heroId), heroSkills: heroes, mainIndex: 0, axis: [entries(corrected)[2]], petMap: {},
  soulData: read('soulessence'), battle: {}, targetFor: () => DEFAULT_TARGET };
const panel = (m: TeamMemberState) => computeStats(data, hero(m.heroId), { ...m, favorability: 1 }, [], base.soulData, [], { eventAxis: true }).totals;
function rows(m: TeamMemberState, keys: string[]) {
  const components = compileSkills(m.heroId, heroes[m.heroId], {}, bundle, m.grade).flatMap(s => s.damage.filter(d => !d.reference));
  return keys.flatMap(key => components.filter(d => (d.block ?? d.key) === m.heroId + key).map(component => ({ component, hits: 5, produce: {}, consume: {} })));
}

const builds: PetBuildData = read('pet-builds');
const withPets = { ...base, petBuildData: builds, petMap: read('pet-skills') };
const paired = (m: TeamMemberState, pet: string, innate: string | null = null) => ({ ...m, pet,
  petBuild: { ...defaultPetBuild(builds.pets[pet]), innate } });

it('普通治疗先加算两个来源，再按单精度结果取偶，零面板不产生治疗',()=>{
  const heal={key:'heal',label:'',sourceText:'',basis:'MAXHP' as const,ratio:100};
  expect(computeHeal(heal,{5:1000,23:2400,24:9000},{5:1000},400)).toBe(1280);
  expect(computeHeal(heal,{5:10,23:2500})).toBe(12);
  expect(computeHeal(heal,{5:10},undefined,3500)).toBe(14);
  expect(computeHeal({...heal,ratio:1},{5:10})).toBe(1);
  expect(computeHeal(heal,{})).toBe(0);
  expect(computeHeal(heal,{5:100,23:-10000},undefined,-10000)).toBe(0);
});

it('受疗与来源治疗加算；药草读取各自生命，不能让水属性治疗者给全队复制涟漪', () => {
  const heal = { key: 'heal', label: '', sourceText: '', basis: 'MAXHP' as const, ratio: 12 };
  expect(computeHeal(heal, { 5: 900, 23: 2400, 24: 5000 }, { 5: 100, 23: 9999 }, 400)).toBe(15);
  const water = paired(actor('108002', 5, '10107'), '500002');
  const team = [main, water, paired(actor('107003'), '500003')];
  const result = teamReplay(withPets)(team);
  expect(result.stats.totals['24']).toBe(0);
  const herbs = result.healing.filter(h => h.skill === '1900350');
  expect(herbs).toHaveLength(2);
  for (const h of herbs) {
    expect(h.recipients.map(r => r.receivedBp ?? 0)).toEqual([0, 400, 400]);
    expect(h.recipients.map(r => r.unit)).toEqual(team.map((m, i) => Math.round((panel(m)['5'] + (m.pet ? 400 : 0)) * 0.12 * (i ? 1.28 : 1.24))));
  }
  const tick = result.healing.find(h => h.skill === '10800222')!;
  expect(tick.recipients.map(r => r.unit)).toEqual(team.map((_, i) => Math.round((panel(water)['5'] + 400) * 0.03 * (i ? 1.28 : 1.24))));
});

it('彩虹之雨和涟漪同名只取一次，领域防御不丢；坚韧取最高档，暖绒绒和丰穗仁心按来源去重', () => {
  const abby = actor('107003'), water = actor('108002'), misa = actor('107002');
  const replay = teamReplay({ ...withPets, hero: hero(abby.heroId), axis: rows(abby, ['12:0']) });
  for (const [a, b] of [['500002', '500752'], ['500752', '500002']]) {
    const result = replay([paired(abby, a), paired(water, b), misa]);
    expect(result.stats.totals['24']).toBe(400);
    expect(result.ctx.bundles.some(b => b.attributes['1003'] > 0)).toBe(true);
    for (const h of result.healing) expect(h.recipients.map(r => r.receivedBp)).toEqual([400, 400, 400]);
  }
  const party = [paired(abby, '500605', '532092'), paired(water, '500606', '532094'), paired(misa, '500537', '536012')];
  const full = replay(party);
  expect(full.stats.totals['24']).toBe(3720);
  expect(full.healing.length).toBeGreaterThan(0);
  for (const h of full.healing) expect(h.recipients.map(r => r.receivedBp)).toEqual([3720, 3720, 3720]);
  const invalid = replay([paired(abby, '500605', '536012'), water, misa]);
  expect(invalid.healing[0].recipients.map(r => r.receivedBp)).toEqual([1400, 1400, 1400]);
});

it('主控受击触发的编织温暖只增幅其后本人受疗，不倒灌支援；低血开关不预付艾妮丝全队增疗', () => {
  const light = actor('112002', 0, '10217'), team = [actor('107002'), light];
  const run = (hurt: boolean, lowHp: boolean) => teamReplay({ ...base, hero: hero(light.heroId), mainIndex: 1,
    axis: rows(light, ['12:0']), battle: { hurt, lowHp } })(team);
  const on = run(true, false), off = run(false, false);
  expect(on.healing.filter(h => h.source === 0)).toEqual(off.healing.filter(h => h.source === 0));
  const event = on.healing.find(h => h.skill === '11200212')!;
  expect(event.recipients.map(r => r.receivedBp ?? 0)).toEqual([0, 1000]);
  expect(event.recipients.map(r => r.unit)).toEqual([1, 1.1].map(rate => Math.round(panel(light)['5'] * 0.06 * rate)));
  expect(run(true, true).healing).toEqual(on.healing);
  expect(on.score).toBe(off.score);
});

it('米砂星决与星携各读所选档，蝶生之种只按额外实际拾取数，目标人数不乘治疗或六定弦层数', () => {
  const misa = actor('107002', 6);
  const run = (pickups: number) => teamReplay({ ...base, preparation: { pickups },
    skillSelections: { '107002': { '10700213': 1, '10700222': 12 } } })([main, misa]);
  const standard = run(4), extra = run(10);
  expect(standard.healing.map(h => [h.skill, h.level, h.ratio, h.count])).toEqual([['10700213', 1, 6, 5], ['10700222', 12, 4.2, 4]]);
  expect(extra.healing.map(h => [h.skill, h.count])).toEqual([['10700213', 5], ['10700201', 3], ['10700222', 4]]);
  const expected = Math.round(panel(misa)['5'] * 0.06 * 1.24);
  expect(standard.healing[0].recipients.map(r => r.unit)).toEqual([expected, expected]);
  const axis = rows(misa, ['13:0', '22:cast']);
  const result = teamReplay({ ...base, hero: hero(misa.heroId), axis })([misa]);
  expect(result.healing.map(h => [h.skill, h.count])).toEqual([['10700213', 5], ['10700222', 4]]);
  expect(result.axisResult.final!.bonuses.find(b => b.attributes['53'] === 2400)?.stacks).toBe(6);
});

it('药草按受益者各自生命和施放者治疗加成，唤灵只按来源生命，两次星鸣独立记录', () => {
  const source = actor('108002', 5, '10107');
  const each = teamReplay(base)([main, source]);
  const heals = each.healing.filter(h => h.skill === '1900350');
  expect(heals).toHaveLength(2);
  for (const h of heals) expect(h.recipients.map(r => r.unit)).toEqual([main, source].map(m => Math.round(panel(m)['5'] * 0.12 * 1.24)));
  const other = actor('108002', 5, '10032');
  const shared = teamReplay(base)([main, other]).healing.filter(h => h.skill === '1900340');
  expect(shared).toHaveLength(1);
  expect(shared[0].recipients.map(r => r.unit)).toEqual(Array(2).fill(Math.round(panel(other)['5'] * 0.26 * 1.24)));
  expect(teamReplay(base)([main, actor('102001', 0, '10107')]).healing).toHaveLength(0);
});

it('不等首跳时活力之灵尚未治疗，艾妮丝星决的即时治疗和灵子正常生效', () => {
  const run = (id: string, waitForHeal: boolean) => teamReplay({ ...base, preparation: { waitForHeal } })([main, actor(id, 4, id === '108002' ? '10132' : '10175')]);
  const water = run('108002', true), off = run('108002', false);
  expect(water.healing).toMatchObject([{ skill: '10800222', ticks: 6, count: 1 }]);
  expect(off.healing).toEqual([]);
  expect(water.ctx.bundles.some(b => b.sourceId === '10800261')).toBe(true);
  expect(off.ctx.bundles.some(b => b.sourceId === '10800261')).toBe(false);
  expect(preparationNotes(off.ctx.support!).join('')).toContain('不等待');
  const light = run('112002', true), noTick = run('112002', false);
  expect(light.healing.filter(h => h.skill === '11200213')).toMatchObject([{ count: 1, ticks: 10 }]);
  expect(noTick.healing).toEqual(light.healing);
  expect(noTick.axisResult.final!.bonuses.some(x=>x.sourceId==='1900140')).toBe(true);
  expect(noTick.score).toBe(light.score);
  expect(water.axisResult.final!.bonuses.some(x=>x.sourceId==='1900430')).toBe(true);
  expect(off.axisResult.final!.bonuses.some(x=>x.sourceId==='1900430')).toBe(false);
  expect(water.score).toBeGreaterThan(off.score);
});

it('米砂离场的灵子治疗不冒充星携，拾取不叠六定弦，主控印记增疗只作用于后续窗口', () => {
  const misa = actor('107002', 6, '10032');
  const axis = rows(misa, ['22:cast']);
  const result = teamReplay({ ...base, hero: hero(misa.heroId), axis })([misa]);
  expect(result.healing.map(h => [h.skill, h.count])).toEqual([['1900340', 1], ['10700222', 4]]);
  expect(result.axisResult.final!.bonuses.find(b => b.sourceId === '10700213')?.stacks).toBe(4);
  const gain = { ...rows(misa, ['12:0'])[0], produce: { 风: 1 } };
  const tracked = teamReplay({ ...base, hero: hero(misa.heroId), axis: [...axis, gain, ...axis] })([actor('107002', 0, '10052')]);
  const hp = tracked.stats.totals['5'];
  expect(tracked.healing.map(h => h.recipients[0].unit)).toEqual([Math.round(hp * 0.042), Math.round(hp * 0.042 * 1.108)]);
});

it('艾妮丝普攻第三段与合法派生末组各治疗一次，14击、5人和非法重复均不放大', () => {
  const light = actor('112002', 4);
  const basic = rows(light, ['01:0']).find(r => r.component.nativeElementId === 112002008)!;
  const axis = [basic, ...rows(light, ['01:2', '01:2', '13:0'])];
  const result = teamReplay({ ...base, hero: hero(light.heroId), axis })([light]);
  expect(result.healing.map(h => [h.row, h.label, h.count])).toEqual([[1, '普攻第三段', 1], [2, '派生重击第二型', 1],[4,'治疗时间到',1]]);
  expect(result.axisResult.blockedRows[0].line).toBe(3);
});

it('主控离场周期不预付、击杀只自疗，忒拉拉逐击只治疗自身且不重复结算被拦截动作', () => {
  const water = actor('108002', 4, '10063');
  const axis = rows(water, ['22:cast']);
  expect(teamReplay({ ...base, hero: hero(water.heroId), axis })([water]).healing).toEqual([]);
  const kill = teamReplay({ ...base, hero: hero(water.heroId), axis, battle: { kill: true } })([water, main]);
  expect(kill.healing).toMatchObject([{ skill: '1900880', ratio: 16, recipients: [{ member: 0 }] }]);
  const tiger = actor('108001', 2), attacks = rows(tiger, ['12:0', '01:2', '01:2']);
  const r = teamReplay({ ...base, hero: hero(tiger.heroId), axis: attacks })([tiger, main]);
  expect(r.healing.map(h => h.count)).toEqual([6, 6, 3, 1]);
  const strikes=r.axisResult.heals!.flatMap(h=>Array(h.count).fill(h.element));
  expect(strikes.map(el=>el-108001000)).toEqual([185,185,187,185,187,185,187,185,187,185,187,187,186,206,206,206]);
  for (const h of r.healing) expect(h.recipients).toEqual([{ member: 0, unit: Math.round(r.axisResult.rows[h.row - 1].snapshot!.panel['1'] * 0.02) }]);
});
