import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { summerWindows } from '../../scripts/client/summer-windows.mjs';
import { compileSkills, resolveAxis } from '../../src/combat/axisCompiler';
import { axisFacts, mainLedger } from '../../src/combat/engine/axisFacts';
import { teamReplay } from '../../src/combat/replayTeam';
import { preparationNotes } from '../../src/combat/rules/preparation';
import { planSupports, type TeamMemberState } from '../../src/logic/teamSolve';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { bundle, data, entries, heroes } from './fixtures/data';
import { corrected } from './fixtures/symphoria';

const id = '109002';
function summer(level = 12, grade = 0) {
  const skills = compileSkills(id, heroes[id], { '10900201': level }, bundle, grade);
  const rows = skills.flatMap(s => s.damage.filter(d => !d.reference).map(component => ({ component, hits: 5, consume: {}, produce: {} })));
  const group = (key: string) => rows.filter(r => r.component.block === id + key);
  const basic = group('01:0');
  return { skills, basic, group, spear: group('01:3'), tail: basic.filter(r => r.component.basicStage! >= 5),
    run: (axis: typeof rows, opening = {}) => mainLedger(axis, opening, id, grade) };
}

it('流水贯石十二级按六次施放、23次接触估算；形态2和两条无窗引爆不混入，旧键保留且标记未触发', () => {
  for (let level = 1; level <= 12; level++) {
    const { skills, basic, run } = summer(level);
    expect(axisFacts(basic)).toMatchObject({ casts: 6, hits: 23 });
    expect(basic.map(r => r.component.basicStage)).toEqual([1, 1, 2, 2, 3, 3, 3, 4, 4, 5, 5, 6, 6, 6]);
    expect(basic.map(r => r.component.key.slice(13))).toEqual(['3', '2', '6', '7', '4', '5', '13', '8', '9', '10', '11', '12', '14', '15']);
    expect(basic.reduce((sum, { component: d }) => sum + d.hits * d.ratio, 0)).toBeCloseTo(441 * (level + 9) / 10);
    expect(run(basic).blockedRows).toEqual([]);
    expect(run(basic).gained).toEqual({ 水: 1 });
    const old = [0, 1].map(n => ({ id: String(n), componentKey: `10900201:seg:${n}`, hits: 1, groupId: null, consume: {}, produce: { 水: 1 } }));
    const { axisEntries, unresolvedAxis } = resolveAxis(old, skills);
    expect(unresolvedAxis).toEqual([]);
    expect(axisEntries.map(e => e.component.nativeElementId)).toEqual([109002349, 109002351]);
    expect(run(axisEntries).blockedRows).toHaveLength(2);
    expect(run(axisEntries).gained).toEqual({});
  }
});

it('普六勇毅持印触发普通强化，技能窗口中持印触发高档强化，不能预付水', () => {
  const { run, basic, group, tail, spear } = summer(12, 2);
  const enter = group('21:0'), echo = group('12:0');
  expect(run(tail).blockedRows).toHaveLength(tail.length);
  expect(run([...group('21:1'), ...tail, ...spear]).gained).toEqual({});
  expect(run([...echo, spear[0], ...tail]).gained).toEqual({});
  const normal = run([...enter, ...tail, ...spear], { 水: 1 });
  expect(normal.rows.filter(r => r.signal?.kind === 'courage')).toHaveLength(1);
  expect(normal.rows.some(r => r.component.nativeElementId === 109002439)).toBe(false);
  expect(normal.rows.some(r => r.component.nativeElementId === 109002394)).toBe(true);
  expect(run([...enter, ...tail, ...spear]).rows.some(r => r.component.nativeElementId === 109002377)).toBe(true);
  expect(normal.rows.at(-1)?.after).toEqual({ 水: 2 });
  const full = run([...echo, ...spear, ...tail, ...spear, ...spear], { 光: 2 });
  expect(full.rows.filter(r => r.component.nativeElementId === 109002439)).toHaveLength(2);
  expect(full.blockedRows).toHaveLength(spear.length);
  expect(full.gained).toEqual({ 水: 1 });
  expect(full.paid).toEqual({});
  expect(run(basic, { 水: 5 }).overflow).toEqual({ 水: 1 });
  const manual = [...basic.slice(0, -1), { ...basic.at(-1)!, produce: { 水: 1 } }];
  const result = run(manual);
  expect(result.rows.at(-2)!.after).toEqual({});
  expect(result.gained).toEqual({ 水: 1 });
});

it('夏儿支援入场接一轮普五普六，四定弦投枪星决后才回能减秒，摧锋只计三次施放', () => {
  const hero = data.heroes.find(h => h.id === corrected.heroId)!;
  const main: TeamMemberState = { heroId: hero.id, level: 100, grade: 0, pet: null, equipment: [] };
  const equipment = [null, ...['1370911', '1371011', '1371111', '1371211'].map(id => ({ id, level: 1, star: 0, quality: 1 }))];
  const team = [main, { ...main, heroId: id, grade: 4, equipment }];
  const axis = [{ ...entries(corrected)[2], consume: { 水: 1, 光: 1 } }];
  const input = { data, hero, mainIndex: 0, heroSkills: heroes, petMap: {}, axis, battle: {}, targetFor: () => DEFAULT_TARGET };
  const result = teamReplay(input, 'page')(team);
  expect(result.opening).toEqual({ 水: 1, 光: 1 });
  expect(result.ctx.memberLayerInputs[1].castsByKind).toMatchObject({ 普攻: 2, 重击: 1 });
  expect(result.ctx.preparedGear!.active.map(b => b.count)).toEqual([3]);
  expect(result.energy.supports[0]).toMatchObject({ knownRecovery: 3, uncovered: 100 });
  expect(result.echo.changes).toMatchObject([{ source: 1, change: 1, lockout: 10, targets: [1] }]);
  expect(preparationNotes(result.ctx.support!).join('')).toContain('段序待实测');
  expect(planSupports(axis, 0, heroes, {}, undefined, {}, { alternate: false })(team)[0].opening).toEqual({ 光: 1 });
});

it('普攻2.5的实际播放器、关联水元素和命中帧必须独立核对，不能只凭总倍率通过', () => {
  const groups = JSON.parse(readFileSync('data-wiki/hero-damage.json', 'utf8')).heroes[id].skills['10900201'].levels[1].groups;
  const tracks = JSON.parse(readFileSync('data-wiki/form-tracks.json', 'utf8')).tracks;
  const text = heroes[id].skills[0].levels[0].description;
  const run = () => summerWindows(groups, 1, bundle.formulas, (g: { s: string; el: number }) => tracks[`10900201:${g.s}:${g.el}`].frames, text);
  expect(run()).toHaveLength(14);
  const end = tracks['10900201:10900202:109002099'].frames[0];
  end[2] = '66';
  expect(run).toThrow(/接触窗/);
  end[2] = '3';
  groups.find((g: { el: number }) => g.el === 852).s = '10900204';
  expect(run).toThrow(/水属性归属/);
});
