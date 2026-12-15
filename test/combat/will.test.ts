import { expect, it } from 'vitest';
import { compileSkills, suggestedProduction } from '../../src/combat/axisCompiler';
import { actionOf } from '../../src/combat/engine/casts';
import { preparationNotes } from '../../src/combat/rules/preparation';
import { teamReplay } from '../../src/combat/replayTeam';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { planSupports, solveTeam } from '../../src/logic/teamSolve';
import type { AxisEntry } from '../../src/logic/axis';
import { bundle, data, heroes } from './fixtures/data';

const member = (heroId: string, grade = 0) => ({ heroId, grade, level: 100, equipment: [], pet: null });
function setup(id: string, grade = 0) {
  const hero = data.heroes.find(h => h.id === id)!;
  const skills = compileSkills(id, heroes[id], {}, bundle, grade);
  const group = (action: string): AxisEntry[] => skills.flatMap(s => s.damage)
    .filter(d => !d.reference && actionOf(d) === action && d.type === 'normal')
    .map(component => ({ component, hits: 5, produce: {}, consume: {} }));
  const input = { data, hero, heroSkills: heroes, mainIndex: 0, petMap: {}, battle: { dodge: true, hurt: true }, targetFor: () => DEFAULT_TARGET };
  const replay = (axis: AxisEntry[], supports: ReturnType<typeof member>[] = []) => teamReplay({ ...input, axis })([member(id, grade), ...supports]);
  return { skills, group, input, replay };
}

it('莉莉和寒悠悠完整星决按上限建议一次，截断不预支，支援按真实库存和溢出记账', () => {
  for (const [id, el, opening] of [['101003', '火', 5], ['102001', '风', 4]] as const) {
    const { skills, group } = setup(id);
    const ult = skills.find(s => s.kind === '星决技')!;
    const body = group('星决技').map(r => r.component);
    expect(body.map((d, i) => suggestedProduction(ult, d, body.slice(0, i))))
      .toEqual([...body.slice(1).map(() => ({})), { [el]: 3 }]);
    expect(suggestedProduction(ult, body.at(-1)!, [])).toEqual({});
    const [plan] = planSupports([], 0, heroes, {})([member('107001'), member(id)]);
    expect(plan.opening).toEqual({ [el]: opening });
    expect(preparationNotes(plan).join('')).toContain(`上限3枚${el}`);
  }
});

it('星决产印对照只影响支援，0至3枚分别进入实际库存、供给明细与主控预选', () => {
  const { input, group } = setup('111001');
  const axis = [{ ...group('普攻')[0], consume: { 风: 4 } }];
  const team = [member('111001'), member('102001')];
  for (const ultimateMarks of [0, 1, 2, 3, 10]) {
    const result = teamReplay({ ...input, axis, preparation: { ultimateMarks } })(team);
    const expected = 1 + Math.min(3, ultimateMarks);
    expect(result.ctx.marks).toEqual({ 风: expected });
    expect(result.opening).toEqual({ 风: expected });
    expect(result.coverage).toBe(expected / 4);
    expect(preparationNotes(result.ctx.support!).join('')).toContain(`入账${expected - 1}枚`);
  }
});

it('意志由星鸣或星决刷新，合击和极限反击不触发，定弦只在反击时给一份增益', () => {
  for (const grade of [0, 1, 2, 4, 6]) {
    const { group, replay } = setup('102001', grade);
    const defense = group('精准防御'), echo = group('星鸣技');
    const before = [...group('星结合击'), ...defense, ...echo, ...group('星决技'), ...group('极限反击')];
    const r = replay([...before, ...defense, ...defense, ...echo, ...defense, ...group('星携技')]).axisResult;
    expect(r.gained).toEqual({ 风: 4 });
    expect(r.rows[before.length - 1].snapshot!.mods.vulnerabilityElement).toBeUndefined();
    const first = r.rows[before.length].snapshot!;
    expect(first.mods.vulnerabilityElement?.风 ?? 0).toBe(grade >= 1 ? 15 : 0);
    expect(first.panel['1001'] ?? 0).toBe(grade >= 6 ? 1500 : grade >= 4 ? 1000 : 0);
    expect(first.panel['53']).toBe(2000);
    expect(r.final!.panel['53']).toBe(grade >= 2 ? 3500 : 2000);
    expect(r.rows.at(-1)?.damage).toBe(0);
    expect(echo[0].component.ratio).toBe(grade >= 6 ? 73.5 : grade >= 4 ? 63 : 52.5);
    const manual = replay([...echo, defense[0], { ...defense[1], produce: { 风: 1 } }]);
    expect(manual.axisResult.gained).toEqual({ 风: 1 });
  }
});

it('意志从莉莉继承到主控完美招架，不预支给先前消费，双榜与独立回放一致', async () => {
  const { group, replay, input } = setup('111001');
  const parry = group('完美招架');
  const first = { ...group('普攻')[0], consume: { 风: 4 } };
  const axis = [first, ...parry, ...parry, { ...first, consume: { 风: 2 } }];
  const lily = member('102001', 6);
  const r = replay(axis, [lily]);
  expect(r.opening).toEqual({ 风: 4 });
  expect(r.axisResult.gained).toEqual({ 风: 2 });
  expect(r.coverage).toBe(1);
  expect(r.axisResult.rows[0].snapshot!.mods.vulnerabilityElement).toBeUndefined();
  expect(r.utility.filter(e => e.source === '10200161')).toMatchObject([{ member: 1, line: 2, target: '主控', seconds: 7 }]);
  expect(r.axisResult.rows[1].snapshot!.bonuses.find(b => b.sourceId === '10200161')).toMatchObject({ member: 1, attributes: { 1001: 1500 } });
  expect(replay([first, first], [lily]).axisResult.gained).toEqual({});
  const roster = data.heroes.filter(h => ['111001', '102001', '101003', '107002'].includes(h.id));
  const args = { ...input, axis, data: { ...data, heroes: roster, equipment: [] }, heroGrades: { '102001': 6 }, level: 100, grade: 0,
    target: DEFAULT_TARGET, component: first.component, onlyMatched: false, battleStates: input.battle };
  const out = await solveTeam({ ...args, backend: 'cpu', passes: 1 });
  const check = teamReplay(args);
  expect(out.utility).toEqual(check(out.team).utility);
  expect(out.coverage).toBe(1);
  for (const record of [...out.solutions, ...out.search.lineups]) {
    const result = check(record.team);
    expect([record.score, record.coverage]).toEqual([result.score, result.coverage]);
  }
});
