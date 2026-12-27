import { it, expect } from 'vitest';
import { parseAxisShare } from '../../src/logic/axis';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { teamReplay } from '../../src/combat/replayTeam';
import { solveTeam } from '../../src/logic/teamSolve';
import { preparationNotes } from '../../src/combat/rules/preparation';
import type { SupportTiming } from '../../src/combat/rules/supportFacts';
import { data, entries, heroes, read } from './fixtures/data';
import { corrected } from './fixtures/symphoria';

const member = (heroId: string, id?: string) => ({ heroId, equipment: [], level: 100, grade: 0, pet: null,
  soul: id ? { id, star: 5, level: 100 } : undefined });
const hero = data.heroes.find(h => h.id === corrected.heroId)!;
const axis = entries(corrected).slice(0, 1), soulData = read('soulessence');
const base = { data, hero, heroSkills: heroes, axis, petMap: {}, mainIndex: 0, battle: {}, targetFor: () => DEFAULT_TARGET, soulData };
const play = (id: string, soul: string, timing?: SupportTiming) => teamReplay({ ...base,
  preparation: { supportFacts: timing && { [id]: timing } } })([member(hero.id), member(id, soul)]);
const effect = (r: ReturnType<typeof play>, id: string) => r.axisResult.final?.bonuses.find(b => b.sourceId === id);

it('新生和甜点时光只认已记录的前序与局部间隔，不能由主控时间或队友库存预付', () => {
  for (const gap of [undefined, 0, 5000, 5001, 6000, 6001]) {
    const misa = play('107002', '10146', gap === undefined ? undefined : { ultimateToHeavyMs: gap });
    expect(!!effect(misa, '1900420')).toBe(gap !== undefined && gap <= 6000);
    const lily = play('102001', '10095', gap === undefined ? undefined : { guardToEchoMs: gap });
    expect(!!effect(lily, '1900320')).toBe(gap !== undefined && gap <= 5000);
    expect(lily.utility.filter(u => u.effect.includes('格挡'))).toHaveLength(Number(gap !== undefined));
    expect(lily.echo.carries[0].rows).toEqual([0]);
    expect(lily.ctx.memberLayerInputs[1].castsByKind?.精准防御 ?? 0).toBe(Number(gap !== undefined));
    expect(lily.ctx.memberLayerInputs[1].kit?.summon).toBe(false);
    expect(lily.opening.风).toBe(4);
  }
  expect(effect(play('199001', '10095', { guardToEchoMs: 0 }), '1900320')).toBeUndefined();
});

it('碧空之下仅对实际先打两段普攻再实付风的支援路线生效，保印优先且试换灵子不串用缓存', () => {
  const replay = teamReplay(base, 'page');
  const team = [member(hero.id), member('111001', '10076')];
  const plain = [team[0], member('111001')];
  for (const t of [plain, team, plain, team]) {
    const r = replay(t);
    expect(!!effect(r, '1900190')).toBe(t === team);
    expect(preparationNotes(r.ctx.support!).join('').includes('威势')).toBe(t === team);
    if (t === team) expect(r.ctx.support?.payments.some(p => p.element === '风')).toBe(true);
  }
  const reserve = teamReplay({ ...base, axis: [{ ...axis[0], consume: { 风: 2 } }] })(team);
  expect(reserve.coverage).toBe(1);
  expect(effect(reserve, '1900190')).toBeUndefined();
  expect(reserve.ctx.support?.payments).toEqual([]);
});

it('卡塔露指定反击盾授权星鸣，不能提前花星鸣和星决的地，反击不重复算离场', () => {
  const main = member(hero.id);
  for (const shieldBeforeEcho of ['guard', 'heavy'] as const) {
    const preparation = { supportFacts: { '108005': { shieldBeforeEcho } } };
    const run = teamReplay({ ...base, preparation, petMap: read('pet-skills'), petBuildData: read('pet-builds') });
    const bare = run([main, member('108005')]);
    expect(bare.opening).toEqual({ 地: 2 });
    expect(bare.ctx.support?.payments).toEqual([]);
    expect(bare.shields.map(r => r.kind)).toEqual([shieldBeforeEcho, 'ultimate']);
    expect(bare.shields.every(r => r.detail.includes('交给主控'))).toBe(true);
    expect(bare.echo.carries.map(r => [r.member, r.rows])).toEqual([[1, [0]], [0, [1]]]);
    expect(bare.echo.changes.map(c => c.uncertain)).toEqual([false, true]);
    const paid = run([main, { ...member('108005'), pet: '500140' }]);
    expect(paid.ctx.support?.payments).toMatchObject([{ skill: '10800512', element: '火', count: 1 }]);
    expect(paid.ctx.mods.mitigationReduction).toBe(10);
    expect(paid.resources.imbalance).toEqual([]);
    expect(paid.ctx.bundles.filter(b => b.sourceId === '10800522')).toHaveLength(1);
  }
});

it('星决末击破坏只归实际支援者，已破或不可破没有奖励，恢复不撤销已授予的限时攻击', () => {
  const preparation = { supportFacts: { '107003': { ultimateBreak: true as const } } };
  expect(parseAxisShare({ ...corrected, ...preparation })?.supportFacts).toEqual(preparation.supportFacts);
  for (const supportFacts of [{ '107002': { ultimateBreak: true } }, { '107003': { ultimateBreak: 1 } },
    { ...preparation.supportFacts, '111001': { ultimateBreak: true } }]) expect(parseAxisShare({ ...corrected, supportFacts })).toBeNull();
  const sequence = [{ ...axis[0], delayMs: 0 }, { ...axis[0], restoreBefore: true, delayMs: 1000 }, { ...axis[0], delayMs: 23000 }];
  const run = (broken = false, canBreak = true) => teamReplay({ ...base, axis: sequence, preparation,
    targetFor: () => ({ ...DEFAULT_TARGET, broken, canBreak }) }, 'page');
  const team = [member(hero.id), member('107003', '10238'), member('111001', '10238')];
  const replay = run();
  const source = (r: ReturnType<typeof replay>) => r.axisResult.rows.map(row => row.snapshot?.bonuses.find(b => b.sourceId === '1901060')?.member);
  expect(source(replay(team))).toEqual([1, 1, undefined]);
  const reverse = replay([team[0], team[2], team[1]]);
  expect(source(reverse)).toEqual([2, 2, undefined]);
  expect(reverse.axisResult.rows.map(r => r.snapshot?.broken)).toEqual([true, false, false]);
  expect(reverse.axisResult.rows[0].note).toContain('队友2星决');
  expect(source(run(true)(team))).toEqual([undefined, undefined, undefined]);
  expect(source(run(false, false)(team))).toEqual([undefined, undefined, undefined]);
  expect(source(replay([team[0], team[2]]))).toEqual([undefined, undefined, undefined]);
  expect(replay([team[0], member('107003')]).axisResult.rows[0].snapshot?.broken).toBe(true);
  const jessie = [team[0], member('112001', '10238'), team[1]];
  const attack = (r: ReturnType<typeof replay>) => r.axisResult.rows.map(row => row.snapshot?.bonuses.find(b => b.sourceId === '11200113')?.attributes['1001']);
  expect(attack(replay(jessie))).toEqual([undefined, undefined, undefined]);
  const self = teamReplay({ ...base, axis: sequence, preparation: { supportFacts: { '112001': { ultimateBreak: true } } } })(jessie);
  expect(attack(self)).toEqual([3150, 3150, undefined]);
  expect(source(self)).toEqual([1, 1, undefined]);
});

it('支援条件随分享轴往返，拒绝非法成员、间隔和字段；同一输入求解、页面与参考回放一致', async () => {
  const supportFacts = { '107002': { ultimateToHeavyMs: 2500 }, '102001': { guardToEchoMs: 1000 }, '111001': { ultimateBreak: true as const } };
  expect(parseAxisShare({ ...corrected, supportFacts })?.supportFacts).toEqual(supportFacts);
  for (const invalid of [null, [], { bad: {} }, { '107002': { fake: 1 } }, ...[-1, 1.5, Infinity, '3'].map(guardToEchoMs => ({ '102001': { guardToEchoMs } }))]) {
    expect(parseAxisShare({ ...corrected, supportFacts: invalid })).toBeNull();
  }
  const input = { ...base, preparation: { supportFacts }, component: axis[0].component, target: DEFAULT_TARGET, onlyMatched: false,
    level: 100, grade: 0, data: { ...data, equipment: [], heroes: data.heroes.filter(h => [hero.id, '111001', '107002', '102001'].includes(h.id)) },
    soulData: { ...soulData, items: Object.fromEntries(['10076', '10146', '10095', '10238'].map(id => [id, soulData.items[id]])) } };
  const out = await solveTeam({ ...input, passes: 1, backend: 'cpu' });
  const check = teamReplay(input), page = teamReplay(input, 'page');
  expect(out.resources).toEqual(page(out.team).resources);
  expect(out.resources?.imbalance).toEqual([]);
  for (const solution of out.search.lineups) {
    expect(check(solution.team).score).toBe(solution.score);
    expect(page(solution.team).score).toBe(solution.score);
  }
});
