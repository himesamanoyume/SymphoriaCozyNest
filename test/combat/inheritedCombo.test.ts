import { expect, it } from 'vitest';
import { teamReplay } from '../../src/combat/replayTeam';
import { inheritedCombo } from '../../src/combat/rules/maple';
import { mainLedger } from '../../src/combat/engine/axisFacts';
import { timelineCache } from '../../src/combat/engine/timeline';
import { memberEffects } from '../../src/combat/engine/memberEffects';
import { computeStats } from '../../src/logic/stats';
import { DEFAULT_TARGET, computeDamage } from '../../src/logic/damage';
import { solveTeam, type TeamMemberState } from '../../src/logic/teamSolve';
import { data, entries, heroes } from './fixtures/data';
import { corrected } from './fixtures/symphoria';

const hero = data.heroes.find(h => h.id === '107001')!, maple = data.heroes.find(h => h.id === '199008')!;
const axis = entries(corrected);
const actor = (heroId: string, grade = 0): TeamMemberState => ({ heroId, grade, level: 100, equipment: [], pet: null });
const input = { data, heroSkills: heroes, hero, mainIndex: 0, petMap: {}, axis, battle: {}, targetFor: () => DEFAULT_TARGET };
const run = (grade: number, inheritCombo = true) => teamReplay({ ...input, preparation: { inheritCombo } })([actor(hero.id), actor(maple.id, grade)]);

it('支援星决后离场才能继承，露米、印记、绽放与其他附伤不再派生真伤', () => {
  const off = run(1, false), on = run(1);
  const plan = on.ctx.support!;
  expect(run(0).ctx.support?.maple).toBeUndefined();
  expect(plan.maple).toEqual({ member: 1, grade: 1 });
  expect(memberEffects(on.ctx, [], on.axisResult, 0, false).get(1)?.has('19900801')).toBe(true);
  expect(memberEffects(off.ctx, [], off.axisResult, 0, false).get(1)?.has('19900801')).not.toBe(true);
  expect(inheritedCombo({ ...plan, steps: plan.steps!.filter(s => s.skill !== '19900813') }, [actor(hero.id), actor(maple.id, 1)])).toBeUndefined();
  expect(inheritedCombo({ ...plan, steps: [...plan.steps!].reverse() }, [actor(hero.id), actor(maple.id, 1)])).toBeUndefined();
  const rows = on.axisResult.rows.filter(r => r.derived === '继承连击');
  expect(rows.map(r => r.parent)).toEqual([0, 1, 2, 4, 6, 7, 9, 11, 12, 13, 14, 17, 19, 22, 24, 27, 29, 32, 34, 37, 39, 42, 44]);
  for (const r of rows) {
    const base = axis[r.parent!];
    expect(r.component).toMatchObject({ type: 'true', ratio: 3, hits: base.component.hits, canCrit: false });
    expect(r.targets).toBe(base.hits);
    expect(r.before).toEqual(r.after);
    expect(r.damage).toBe(computeDamage(r.component, r.snapshot!.panel, 100, DEFAULT_TARGET, r.snapshot!.mods).expected * r.targets!);
  }
  expect(on.score - off.score).toBe(rows.reduce((sum, r) => sum + r.damage, 0));
  expect(on.axisResult.paid).toEqual(off.axisResult.paid);
  expect(on.energy).toEqual(off.energy);
  expect(on.axisResult.rows.filter(r => r.derived !== '继承连击').map(r => r.damage)).toEqual(off.axisResult.rows.map(r => r.damage));
});

it('旧轴手填绽放与自动绽放一样不派生连击，缺前置的动作不产生真伤', () => {
  const basic = axis[17];
  const bloom = { ...basic, component: basic.component.bloom! };
  const automatic = [...axis.slice(0, 12), basic, basic];
  const play = (rows: typeof axis) => mainLedger(rows, {}, hero.id, 0, undefined, undefined, { member: 1, grade: 1 });
  const count = (rows: typeof axis) => play(rows).rows.filter(r => r.derived === '继承连击').length;
  expect(count(automatic)).toBe(10);
  expect(count([...automatic, bloom])).toBe(10);
  expect(count([bloom])).toBe(0);
});

it('继承真伤按父击的概率快照，不提前享受后续暴击叠层，也不再次抽取', () => {
  const row = { ...axis[2], component: { ...axis[2].component, hits: 2 } };
  const plan = mainLedger([row], {}, hero.id, 0, undefined, undefined, { member: 1, grade: 1 });
  const stats = computeStats(data, hero, { ...actor(hero.id), favorability: 1 });
  stats.totals['7'] = 5000;
  stats.axisSources.push({ id: '1025', label: '暴击叠层', level: 1, text: '' });
  const { rows } = timelineCache()(plan, stats, {});
  expect(rows[1].map(p => [p.component.hits, p.probability, p.snapshot.panel['1']])).toEqual(rows[0].map(p => [p.component.hits, p.probability, p.snapshot.panel['1']]));
  expect(rows[1].map(p => p.probability)).toEqual([1, 0.5, 0.5]);
});

it('二定弦按枫糖来源装备加攻，不把准备期爆炸再送给主控；批量与逐队回放一致', async () => {
  const limited = { ...input, axis: axis.slice(0, 2), data: { ...data, heroes: [hero, maple, data.heroes.find(h => h.id === '107002')!],
    equipment: data.equipment.filter(e => ['1469311','1469611'].includes(e.id)) } };
  const out = await solveTeam({ ...limited, level: 100, grade: 0, target: DEFAULT_TARGET, component: axis[0].component,
    heroGrades: { '199008': 2 }, onlyMatched: false, backend: 'cpu', passes: 1, beamWidth: 1 });
  const play = teamReplay(limited), values = new Set<number>();
  for (const row of out.solutions) {
    const result = play(row.team);
    const source = row.team.find(m => m.heroId === maple.id)!;
    const stats = computeStats(data, maple, { ...source, favorability: 1 }, [], null, [], { eventAxis: true });
    const bonus = result.ctx.bundles.find(b => b.sourceId === '19900801')!;
    expect(bonus.attributes['2001']).toBeCloseTo(stats.totals['1'] * 0.08);
    values.add(bonus.attributes['2001']);
    expect(result.axisResult.rows.some(r => r.derived === '连击爆炸')).toBe(false);
    expect(result.score).toBe(row.score);
  }
  expect(values.size).toBeGreaterThan(1);
  expect(run(2, false).ctx.bundles.some(b => b.sourceId === '19900801')).toBe(false);
});
