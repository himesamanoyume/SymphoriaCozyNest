import { expect, it } from 'vitest';
import { compileSkills, resolveAxis } from '../../src/combat/axisCompiler';
import { teamReplay } from '../../src/combat/replayTeam';
import { axisFacts } from '../../src/combat/engine/axisFacts';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { collectTeamContext, planSupports } from '../../src/logic/teamSolve';
import { bundle, heroes, data } from './fixtures/data';

const hero = data.heroes.find(h => h.id === '101003')!;
const member = { heroId: hero.id, level: 100, grade: 0, equipment: [], pet: null };
function actions(level = 12, grade = 0) {
  const skills = compileSkills(hero.id, heroes[hero.id], { '10100301': level }, bundle, grade);
  const rows = (keys: string[]) => resolveAxis(keys.map((key, i) => ({ id: String(i), componentKey: `101003${key}`,
    hits: 5, groupId: null, consume: {}, produce: {} })), skills).axisEntries;
  const replay = (keys: string[]) => teamReplay({ data, hero, heroSkills: heroes, mainIndex: 0, petMap: {}, axis: rows(keys),
    battle: {}, targetFor: () => DEFAULT_TARGET })([{ ...member, grade }]).axisResult;
  return { skills, rows, replay };
}
const echo = '12:seg:0', first = '01:heavy:1', second = '01:heavy:2';
it('各级按正文区分四击、六击和两个五击引爆，原技能的火属性物件不能当独立召唤', () => {
  for (let level = 1; level <= 12; level++) {
    const { rows, replay } = actions(level);
    expect(axisFacts(rows([first, second]))).toMatchObject({ casts: 2, hits: 10 });
    const result = replay([echo, first, second]);
    expect(result.rows.map(r => r.component.nativeElementId)).toEqual([101003033, 101003104, 101003110, 101003105, 101003111]);
    expect(result.rows.map(r => r.component.hits)).toEqual([3, 4, 5, 6, 5]);
    expect(result.rows.slice(1).map(r => r.component.ratio)).toEqual(Array(4).fill(15 + (level - 1) * 1.5));
    expect(result.production).toEqual({ 火: 1 });
  }
});
it('灼灼每次引爆只加一层，火易伤不污染其他元素，不提前吃天赋或重复算星决层数', () => {
  const { replay } = actions(12, 1);
  const result = replay([first, echo, first, second, second, '13:seg:0']);
  expect(result.production).toEqual({ 火: 1 });
  expect(result.rows[0].snapshot!.panel['52'] ?? 0).toBe(0);
  expect(result.rows[3].snapshot!.mods.vulnerabilityElement).toBeUndefined();
  expect(result.rows[4].snapshot!.mods.vulnerabilityElement).toEqual({ 火: 12 });
  expect(result.rows[4].snapshot!.panel['52']).toBe(1000);
  expect(result.rows[4].snapshot!.panel['1229']).toBe(800);
  expect(result.rows[6].snapshot!.panel['1229']).toBe(1600);
  expect(result.final!.panel['1229']).toBe(4000);
  expect(replay(['12:1', first, second]).rows).toHaveLength(3);
});
it('单目标挂焰火后，后续五人重击不能凭空引爆五个目标', () => {
  const { rows } = actions();
  const axis = rows([echo, first, second]);
  axis[0].hits = 1;
  const result = teamReplay({ data, hero, heroSkills: heroes, mainIndex: 0, petMap: {}, axis,
    battle: {}, targetFor: () => DEFAULT_TARGET })([member]).axisResult;
  expect(result.rows.map(r => r.targets)).toEqual([1, 5, 1, 5, 1]);
});
it('焰火按命中目标分别续期，六定弦星决不能借用过期焰火，十秒边界与普通引爆一致', () => {
  const { rows } = actions(12, 6);
  const run = (keys: string[], delays: number[], targets: number[]) => teamReplay({ data, hero, heroSkills: heroes, mainIndex: 0,
    petMap: {}, axis: rows(keys).map((r, i) => ({ ...r, delayMs: delays[i], hits: targets[i] })), battle: {},
    targetFor: () => DEFAULT_TARGET })([{ ...member, grade: 6 }]).axisResult;
  const mixed = run([echo, echo, first], [0, 9000, 1000], [5, 1, 5]);
  expect(mixed.rows.at(-1)).toMatchObject({ targets: 1, derived: '焰火引爆' });
  for (const ms of [9999, 10000]) {
    const result = run([echo, '13:seg:0'], [0, ms], [1, 1]);
    expect(result.final?.bonuses.some(b => b.attributes['52'] === 1600)).toBe(ms < 10000);
  }
});

it('保留旧键，手写引爆不双算，单独引爆不能借用未来焰火', () => {
  const { rows, replay } = actions();
  expect(rows(['01:1', '01:2', '01:3', '01:seg:10', '01:seg:11']).map(e => e.component.nativeElementId))
    .toEqual([101003110, 101003111, 101003104, 101003066, 101003105]);
  expect(replay([echo, first, '01:1']).rows).toHaveLength(3);
  const wrong = replay([echo, '01:1', first, '01:2', '01:1']);
  expect(wrong.rows.map(r => r.damage > 0)).toEqual([true, false, true, true, false, false]);
  expect(wrong.final!.panel['1229']).toBe(800);
  const manual = rows([echo, first, '01:1']);
  manual[1].hits = 1;
  const actual = teamReplay({ data, hero, heroSkills: heroes, mainIndex: 0, petMap: {}, axis: manual,
    battle: {}, targetFor: () => DEFAULT_TARGET })([member]).axisResult;
  expect(actual.rows.map(r => r.targets)).toEqual([5, 1, 1]);
  expect(replay(['01:1', echo]).rows[0]).toMatchObject({ damage: 0, skipped: '目标尚未被赋予焰火' });
});
it('普攻末两段按命中顺序排列，球体和炸弹各自归到同一次施放，四定弦只在灼灼期间回能', () => {
  const { skills, rows } = actions(12, 4);
  const basic = skills[0].damage.filter(d => d.block === '10100301:0');
  expect(basic.map(d => d.nativeElementId)).toEqual([101003087, 101003046, 101003037, 101003156, 101003182, 101003157, 101003179]);
  const axis = rows([echo, ...basic.map(d => d.key.slice(6))]);
  expect(axisFacts(axis).castsByKind).toMatchObject({ 普攻: 5 });
  const result = teamReplay({ data, hero, heroSkills: heroes, mainIndex: 0, petMap: {}, axis,
    battle: {}, targetFor: () => DEFAULT_TARGET })([{ ...member, grade: 4 }]);
  expect(result.energy.knownRecovery).toBe(20);
  const expired = teamReplay({ data, hero, heroSkills: heroes, mainIndex: 0, petMap: {},
    axis: axis.map((e, i) => i === 1 ? { ...e, delayMs: 24000 } : e), battle: {}, targetFor: () => DEFAULT_TARGET })([{ ...member, grade: 4 }]);
  expect(expired.energy.knownRecovery).toBe(0);
});
it('支援星决的两层灼灼与独立团队强化共存，无重击计划不预付引爆天赋', () => {
  const team = [{ ...member, heroId: '107001' }, member];
  const [plan] = planSupports([], 0, heroes, {})(team);
  const ctx = collectTeamContext(data, team, {}, heroes, 0, undefined, null, {}, { eventAxis: true }, {}, plan);
  expect(ctx.bundles.filter(b => b.member === 1 && b.sourceId === '10100313').map(b => b.attributes['1229'])).toEqual([1600, 2400]);
  expect(ctx.bundles.some(b => b.sourceId === '10100361')).toBe(false);
});
