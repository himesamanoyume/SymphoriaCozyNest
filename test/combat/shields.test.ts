import { expect, it } from 'vitest';
import { compileSkills } from '../../src/combat/axisCompiler';
import { actionOf } from '../../src/combat/engine/casts';
import { teamReplay } from '../../src/combat/replayTeam';
import { inheritedShield, shieldAmount } from '../../src/combat/rules/katalu';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import type { TeamMemberState } from '../../src/logic/teamSolve';
import { data, heroes, bundle, read, entries } from './fixtures/data';
import { corrected } from './fixtures/symphoria';

const hero = data.heroes.find(h => h.id === '108005')!;
const skills = compileSkills(hero.id, heroes[hero.id], {}, bundle, 0);
const body = (id: string) => ({ component: skills.flatMap(s => s.damage).find(d => d.nativeElementId === Number(id))!, hits: 5, consume: {}, produce: {} });
const actor = (heroId: string, grade: number, soul?: string): TeamMemberState => ({ heroId, grade, level: 100, equipment: [], pet: null,
  soul: soul ? { id: soul, level: 100, star: 5 } : null });
const base = { data, hero, heroSkills: heroes, mainIndex: 0, petMap: {}, soulData: read('soulessence'), battle: {}, targetFor: () => DEFAULT_TARGET };
const run = (grade: number, ids: string[], soul?: string) => teamReplay({ ...base, axis: ids.map(body) })([actor(hero.id, grade, soul)]);

it('反击盾末组之后才生效，精准防御读基础防御，重击读常驻防御；两类反击刷新，星决共存不翻倍', () => {
  const result = run(4, ['108005102', '108005104', '108005156', '108005157', '108005152', '108005154', '108005158'], '10170');
  const { stats, axisResult: { rows } } = result;
  expect(rows.map(r => r.shield)).toEqual([undefined, 'heavy', undefined, 'guard', 'ultimate', undefined, undefined]);
  expect(rows.map(r => r.snapshot!.panel['21'])).toEqual([0, 0, 1000, 1000, 1000, 1000, 1000]);
  expect(rows[1].note).toContain(`理论盾量 ${Math.round(stats.totals['3'] * 2)}`);
  expect(rows[3].note).toContain(`理论盾量 ${Math.round(stats.whiteTotals['3'] * 2)}`);
  expect(rows[4].note).toContain(`理论盾量 ${Math.round(stats.totals['3'] * 4)}`);
  expect(rows[4].note).toContain('永久');
  expect(shieldAmount('guard', stats)).toBeLessThan(shieldAmount('heavy', stats));
  expect(rows[2].snapshot!.panel).toMatchObject({ 222: 1000, 22: 2000 });
  expect(rows[2].snapshot!.bonuses.find(b => b.sourceId === '1900740')?.attributes['1001']).toBe(2000);
  expect(run(0, ['108005152']).axisResult.rows[0].note).toContain('24秒');
});

it('三类技能盾逐档复核，精准防御的基础防御不与重击混用', () => {
  const skills = heroes[hero.id].skills;
  for (const [skill, text] of [['10800501', '防御力200%'], ['10800522', '基础防御力200%'], ['10800513', '防御力400%']]) {
    const levels = skills.find(s => s.id === skill)!.levels;
    expect(levels).toHaveLength(12);
    for (const level of levels) expect(level.description).toContain(`获得自身${text}的护盾，持续24秒`);
  }
});

it('星携触发的灵子全队盾不能替代卡塔露技能盾，也不能解锁星鸣末击付款', () => {
  const components = skills.flatMap(s => s.damage);
  const leave = components.find(d => d.key.startsWith('10800522:') && actionOf(d) === '星携技' && !d.reference && !d.inactiveVariant)!;
  const mark = components.find(d => d.key === '10800512:mark:地')!;
  const r = teamReplay({ ...base, axis: [{ ...body('108005086'), component: leave, produce: { 地: 1 } },
    body('108005129'), { ...body('108005129'), component: mark }] })([actor(hero.id, 6, '10216')]);
  expect(r.axisResult.rows.at(-1)?.blocked).toContain('需要卡塔露技能护盾');
  expect(r.axisResult.paid).toEqual({});
  expect(r.axisResult.rows.every(x => !x.shield)).toBe(true);
  expect(r.axisResult.final!.panel).toMatchObject({ 21: 0, 22: 0, 222: 0 });
});

it('队友星决先于离场才继承，持盾增益按定弦生效，不触发接手者的在场获盾灵子', () => {
  const main = data.heroes.find(h => h.id === '107002')!;
  const axis = [{ ...entries(corrected)[0], component: compileSkills(main.id, heroes[main.id], {}, bundle, 0)[0].damage.find(d => !d.reference)! }];
  for (const grade of [0, 1, 2, 4, 6]) {
    const result = teamReplay({ ...base, hero: main, axis })([actor(main.id, 0, '10170'), actor(hero.id, grade)]);
    const plan = result.ctx.support!;
    expect(inheritedShield(plan, 1)).toBe(true);
    expect(inheritedShield({ ...plan, steps: [...plan.steps!].reverse() }, 1)).toBe(false);
    const benefits = result.ctx.bundles.find(b => b.sourceId === '10800513')?.attributes;
    expect(benefits?.['222'] ?? 0).toBe(grade >= 1 ? 1000 : 0);
    expect(benefits?.['21'] ?? 0).toBe(grade >= 2 ? 1000 : 0);
    expect(benefits?.['22'] ?? 0).toBe(grade >= 4 ? 2000 : 0);
    expect(result.axisResult.final!.bonuses.some(b => b.sourceId === '1900740')).toBe(false);
  }
});
