import { it, expect } from 'vitest';
import { collectTeamContext, planSupports, type TeamMemberState } from '../../src/logic/teamSolve';
import { supportCasts } from '../../src/logic/team';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { teamReplay } from '../../src/combat/replayTeam';
import { heavyRoutes, isDerivedHeavy } from '../../src/combat/rules/derivedHeavy';
import { targetStagger } from '../../src/combat/engine/targetStagger';
import { supportPlans, type SupportAction, type SupportPlan } from '../../src/combat/optimizer/supportPlan';
import { directSupportChoice } from '../../src/combat/rules/paymentWindow';
import { preparationNotes } from '../../src/combat/rules/preparation';
import { data, entries, heroes, read } from './fixtures/data';
import { corrected } from './fixtures/symphoria';

const souls = read('soulessence');
const member = (heroId: string, grade = 0, soul?: string): TeamMemberState => ({ heroId, grade, level: 100, pet: null,
  equipment: [], soul: soul ? { id: soul, level: 100, star: 5 } : null });
const main = member('107001'), axis = [entries(corrected)[2]];
const replay = teamReplay({ data, hero: data.heroes.find(h => h.id === main.heroId)!, heroSkills: heroes, petMap: {},
  soulData: souls, axis, mainIndex: 0, targetFor: () => ({ ...DEFAULT_TARGET, broken: true }), battle: { broken: true } });
function routes(hero: string, grade: number, level = 12) {
  const skills = heroes[hero].skills;
  const base: SupportAction[] = supportCasts(skills).map(c => ({ cast: { member: 1, skill: c.id! }, gains: c.produces,
    choice: directSupportChoice(1, c.id!, c.kind, c.text) }));
  return heavyRoutes(base, hero, grade, skills[0].levels[level - 1].description);
}
const context = (actor: TeamMemberState, plan: SupportPlan) => collectTeamContext(data, [main, actor], {}, heroes, 0,
  undefined, souls, {}, { eventAxis: true }, { broken: true }, plan);
const all = (id: string, grade: number, opening = {}) => routes(id, grade).flatMap(r => supportPlans(opening, r));

it('所有等级：阿比入场第三型/星鸣第二型；姬瑟贝露入场第二型/星决第三型，星鸣二选一且每个窗口最多一次', () => {
  for (let level = 1; level <= 12; level++) for (const [id, grade, count] of [['107003', 0, 4], ['112001', 0, 8], ['112001', 1, 12]] as const) {
    const paths = routes(id, grade, level);
    expect(paths).toHaveLength(count);
    expect(paths[0].map(a => a.cast!.skill)).toEqual(['21', '12', '13'].map(k => id + k));
    for (const route of paths) for (const [i, step] of route.entries()) {
      if (!step.cast?.extension) continue;
      const parent = route[i - 1].cast!.skill.slice(-2);
      const second = step.cast.extension === 'heavyII';
      if (id === '107003') {
        expect(parent).toBe(second ? '12' : '21');
        expect(step.choice?.options).toEqual(second ? undefined : { 水: 2, 木: 2 });
        if (!second) expect(step.choice?.partial).toBe(false);
      } else {
        expect(second ? ['21', '12'] : grade ? ['12', '13'] : ['13']).toContain(parent);
        expect(step.choice).toMatchObject({ options: second ? { 雷: 1, 暗: 1 } : { 雷: 2, 暗: 2 }, variable: !second, independent: false });
      }
    }
  }
});

it('入场不能预支自己的星鸣；阿比入场用2水、星鸣后再付2水，易伤和六定弦不按消费次数放大', () => {
  for (const amount of [0, 1]) expect(all('107003', 6, { 水: amount }).every(p => p.payments.every(x => x.skill !== '10700301'))).toBe(true);
  const paid = all('107003', 6, { 水: 2 }).find(p => p.payments.length === 2)!;
  expect(paid.payments.map(p => [p.skill, p.count])).toEqual([['10700301', 2], ['10700313', 2]]);
  expect(paid.opening.水).toBe(0);
  const ctx = context(member('107003', 6, '10147'), paid);
  expect(ctx.mods).toMatchObject({ mitigationReduction: 31.5, breakNonOverload: 40 });
  expect(ctx.bundles.filter(b => b.attributes['21:301'] === 1800)).toHaveLength(1);
  expect(ctx.preparedGear!.active.map(b => b.effect.attributes)).toEqual([{ '21:301': 2800 }]);
  expect(preparationNotes(paid).join('')).toContain('阿比入场后长按派生重击第三型');
});

it('姬瑟贝露不付星决就没有六定弦和彻底清理，怪力只取一次；趁胜追击每枚一层，最多六层', () => {
  const actor = member('112001', 6, '10255');
  const plans = all('112001', 6, { 雷: 5, 暗: 5 });
  const heavyOnly = plans.find(p => p.payments.length === 3 && p.payments.every(x => x.skill === '11200101'))!;
  const ctx = context(actor, heavyOnly);
  expect(ctx.bundles.filter(b => b.attributes['222'] === 3000)).toHaveLength(1);
  expect(ctx.bundles.some(b => b.attributes['7'] === 800)).toBe(false);
  expect(ctx.preparedGear!.active).toHaveLength(0);
  const full = plans.find(p => p.payments.reduce((n, x) => n + x.count, 0) === 7)!;
  expect(full.steps!.filter(isDerivedHeavy).map(s => s.extension)).toEqual(['heavyII', 'heavyIII', 'heavyIII']);
  const paid = context(actor, full);
  expect(paid.mods.breakNonOverload).toBe(60);
  expect(paid.modEntries.filter(x => x.kind === 'breakNonOverload').map(x => [x.sourceId, x.stacks, x.value]))
    .toEqual([['11200101', 4, 40], ['11200113', 2, 20]]);
  expect(paid.bundles.filter(b => b.attributes['7'] === 800)).toHaveLength(1);
  expect(paid.preparedGear!.active.map(b => b.effect.attributes)).toEqual([{ 7: 2400 }]);
});

it('阿比先花四枚，姬瑟贝露星决占最后两层，星决后的重击仍付款但不抢走来源', () => {
  const team = [member('107003'), main, member('112001', 6)];
  const route = [...routes('107003', 0)[1].map(a => ({ ...a, cast: { ...a.cast!, member: 0 },
    choice: a.choice && { ...a.choice, member: 0 } })), ...routes('112001', 6).find(r => r.length === 4 && r.at(-1)?.cast?.extension === 'heavyIII')!
    .map(a => ({ ...a, cast: { ...a.cast!, member: 2 }, choice: a.choice && { ...a.choice, member: 2 } }))];
  const plan = supportPlans({ 水: 2, 雷: 4 }, route).find(p => p.payments.length === 4 && p.payments.every(x => x.count === 2))!;
  expect(plan.payments.map(p => p.skill)).toEqual(['10700301', '10700313', '11200113', '11200101']);
  const ctx = collectTeamContext(data, team, {}, heroes, 1, undefined, souls, {}, { eventAxis: true }, { broken: true }, plan);
  expect(ctx.modEntries.filter(x => x.kind === 'breakNonOverload').map(x => [x.member, x.sourceId, x.stacks, x.value]))
    .toEqual([[0, '10700301', 2, 20], [0, '10700313', 2, 20], [2, '11200113', 2, 20]]);
  expect(ctx.mods).toMatchObject({ breakNonOverload: 60, mitigationReduction: 31.5 });
  const input = { mainIndex: 1, petMap: read('pet-skills') };
  const members = team.map((m, i) => ({ ...m, pet: ['500319', '500321', '500814'][i] }));
  const ledger = { rows: axis };
  expect(targetStagger(input, members, plan, ledger, false)).toEqual([]);
  expect(targetStagger(input, members, plan, ledger, true)).toMatchObject([
    { source: '50032101', element: '暗', percent: 25, member: 1 },
    { source: '50081401', percent: 25, member: 2 },
    { source: '10700361', percent: 30, rows: [0], member: 0 },
    { source: '112001:4', percent: 6, rows: [0, 0, 0], member: 2 },
  ]);
});

it('主控需要雷暗时支援主动留印，满蓄仍可触发摧锋；阿比先回能再星决且不把自身回能交给主控', () => {
  const actor = member('112001', 6);
  const keep = planSupports([{ ...axis[0], consume: { 雷: 1, 暗: 1 } }], 0, heroes, {})([main, actor]);
  expect(keep.every(p => !p.payments.length)).toBe(true);
  const abby = member('107003', 4);
  const gear = ['1463311', '1463411', '1463511', '1463811'].map(id => ({ id, level: 1, quality: 1, star: 0 }));
  const result = replay([main, { ...abby, equipment: [null, ...gear] }]);
  expect(result.ctx.support!.steps!.filter(isDerivedHeavy)).toHaveLength(2);
  expect(result.ctx.preparedGear!.active.find(b => b.effect.source.id === '19998213')?.count).toBe(2);
  expect(result.energy.supports[0]).toMatchObject({ cost: 100, knownRecovery: 23, uncovered: 77 });
  expect(result.energy.knownRecovery).toBe(0);
  expect(result.echo.changes).toMatchObject([{ change: 3, targets: [1] }]);
});
