import { expect, it } from 'vitest';
import { teamReplay } from '../../src/combat/replayTeam';
import { resourceReport, preparationText, receiptText } from '../../src/combat/engine/resourceReport';
import { supportPlans } from '../../src/combat/optimizer/supportPlan';
import { compileSkills } from '../../src/combat/axisCompiler';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { bundle, data, heroes, read, entries } from './fixtures/data';
import { corrected } from './fixtures/symphoria';

const member = (heroId: string, pet: string | null = null, grade = 0) => ({ heroId, pet, grade, level: 100, equipment: [] });
const main = member(corrected.heroId), hero = data.heroes.find(h => h.id === main.heroId)!;
const base = { data, hero, heroSkills: heroes, mainIndex: 0, axis: entries(corrected), battle: {}, targetFor: () => DEFAULT_TARGET,
  petMap: read('pet-skills'), petBuildData: read('pet-builds') };

it('实际支援动作的产出、实付和溢出逐步守恒，奇波在角色之前，辅助不够的费用不能倒借', () => {
  const replay = teamReplay({ ...base, preparation: { petFacts: { '500148': { spendMarks: true }, '500149': { spendMarks: true } } } });
  const result = replay([member(main.heroId, '500149'), member('102001', '500209'), member('111001', '500148')]);
  const r = result.resources;
  expect(r.preparation.slice(0, 3).map(e => e.member)).toEqual([1, 2, 0]);
  expect(r.preparation[1].paid).toEqual({ 木: 1 });
  expect(r.preparation[2].reason).toContain('不足');
  expect(r.overflow.风).toBeGreaterThan(0);
  expect(r.imbalance).toEqual([]);
  for (const [i, event] of r.preparation.entries()) expect(event.before).toEqual(i ? r.preparation[i - 1].after : {});
  expect(r.preparation.at(-1)?.after).toEqual(result.opening);
  expect(preparationText(r)).toContain('溢出');
});

it('保印和库存不足分列；派生先到账再付，返还发生在实付之后', () => {
  const team = [main, member('101010', null, 6)];
  const empty = teamReplay({ ...base, axis: [] })([main]).axisResult;
  const skill = '10101001';
  const plans = supportPlans({}, [{ cast: { member: 1, skill }, gains: { 风: 2 },
    choice: { member: 1, skill, options: { 风: 2 }, refund: { element: '风', threshold: 2, count: 1 } },
    onSpend: { element: '风', skill: '10700104', gain: '木', spend: '木' } }]);
  const r = plans.map(plan => resourceReport(base, team, plan, empty));
  expect(r[0].preparation[0].reason).toContain('保留');
  expect(r[1].preparation[0]).toMatchObject({ gained: { 风: 2 }, paid: { 风: 2 }, later: { 风: 1 }, after: { 风: 1 } });
  expect(r[1].preparation[1]).toMatchObject({ phase: 'derived', paid: { 木: 1 }, gained: { 木: 1 }, after: { 风: 1, 木: 0 } });
});

it('手填和自动附伤都能回溯到唯一实付行，净变化为零仍显示收支', () => {
  const hero = data.heroes.find(h => h.id === '103002')!;
  const all = compileSkills(hero.id, heroes[hero.id], {}, bundle, 0).flatMap(s => s.damage);
  const row = (key: string) => ({ component: all.find(d => d.key === `${hero.id}${key}`)!, consume: {}, produce: {} });
  const axis = [row('01:reload'), row('12:seg:0'), { ...row('12:mark:火'), produce: { 火: 1 } }, row('01:seg:2'),
    row('12:mark:火:burn'), row('12:seg:0'), row('12:mark:火')];
  const r = teamReplay({ ...base, hero, axis })([member(hero.id)]);
  const rows = r.axisResult.rows;
  expect(rows[2].after).toEqual(rows[2].before);
  expect(receiptText(rows[2]).join('')).toContain('实付1枚；到账 火×1');
  expect(rows.filter(x => x.component.markParent).map(x => x.paymentRow)).toEqual([3, 7]);
  expect(receiptText(rows[4])[0]).toContain('第 3 行');
  expect(r.resources.imbalance).toEqual([]);
  const inherited = teamReplay({ ...base, hero, axis })([member(hero.id), member('199008', null, 1)]).axisResult.rows;
  expect(inherited.some(row => row.derived === '继承连击')).toBe(true);
  for (const extra of inherited.filter(row => row.component.markParent)) {
    expect(inherited[extra.paymentRow! - 1].resources?.paid).toEqual({ 火: 1 });
  }
});

it('同产一风按18秒与24秒分列，星决和星携不按冷却外推；账面供给不替代实际缺口', () => {
  const run = teamReplay(base);
  const result = run([main, member('102001'), member('107002')]);
  const wind = result.supply.find(s => s.element === '风')!;
  const rates = wind.sources.filter(s => s.perMinute);
  expect(rates.map(s => [s.skill, s.produced, s.seconds, s.perMinute])).toEqual([
    ['10200112', 1, 18, 60 / 18], ['10700212', 1, 24, 2.5],
  ]);
  expect(wind.sources.find(s => s.skill === '10200113')?.condition).toContain('蓄能');
  expect(wind.opening + wind.received - wind.paid).toBe(wind.closing);
  const bare = run([main]);
  expect(bare.supply.find(s => s.element === '风')).toMatchObject({ missing: bare.axisResult.missing.风, firstMissing: 16 });
  expect(run([main, member('101003', null, 2)]).supply.find(s => s.element === '火')!.sources
    .filter(s => s.skill === '10100312').map(s => s.perMinute)).toEqual([2.5, 2.5]);
});
