import { expect, it } from 'vitest';
import { compileSkills } from '../../src/combat/axisCompiler';
import { teamReplay } from '../../src/combat/replayTeam';
import { preparationNotes } from '../../src/combat/rules/preparation';
import { DEFAULT_TARGET } from '../../src/logic/damage';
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

it('不等首跳时不激活活力之灵天赋、受疗灵子和周期星决灵子，其他即时治疗不变', () => {
  const run = (id: string, waitForHeal: boolean) => teamReplay({ ...base, preparation: { waitForHeal } })([main, actor(id, 4, id === '108002' ? '10132' : '10175')]);
  const water = run('108002', true), off = run('108002', false);
  expect(water.healing).toMatchObject([{ skill: '10800222', ticks: 6, count: 1 }]);
  expect(off.healing).toEqual([]);
  expect(water.ctx.bundles.some(b => b.sourceId === '10800261')).toBe(true);
  expect(off.ctx.bundles.some(b => b.sourceId === '10800261')).toBe(false);
  expect(preparationNotes(off.ctx.support!).join('')).toContain('不等待');
  const light = run('112002', true), noTick = run('112002', false);
  expect(light.healing.filter(h => h.skill === '11200213')).toMatchObject([{ count: 1, ticks: 10 }]);
  expect(noTick.healing.map(h => h.skill)).toEqual(['11200212']);
  for (const [a, b, id] of [[water, off, '1900430'], [light, noTick, '1900140']] as const) {
    expect(a.axisResult.final!.bonuses.some(x => x.sourceId === id)).toBe(true);
    expect(b.axisResult.final!.bonuses.some(x => x.sourceId === id)).toBe(false);
    expect(a.score).toBeGreaterThan(b.score);
  }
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
  expect(result.healing.map(h => [h.row, h.label, h.count])).toEqual([[1, '普攻第三段', 1], [2, '派生重击第二型', 1]]);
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
  for (const h of r.healing) expect(h.recipients).toEqual([{ member: 0, unit: Math.round(r.axisResult.rows[h.row - 1].snapshot!.panel['1'] * 0.02) }]);
});
