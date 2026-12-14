import { expect, it } from 'vitest';
import { energyReport } from '../../src/combat/engine/energy';
import { preparationNotes } from '../../src/combat/rules/preparation';
import { collectTeamContext, planSupports, type TeamMemberState } from '../../src/logic/teamSolve';
import { data, entries, heroes, read } from './fixtures/data';
import { corrected } from './fixtures/symphoria';

const soulData = read('soulessence');
const hero = data.heroes.find(h => h.id === '107001')!;
const member = (heroId: string, grade = 0): TeamMemberState => ({ heroId, grade, level: 100, pet: null, equipment: [] });
function plans(id: string, grade: number, consume = {}, alternate = true, soul = '10253') {
  const actor = member(id, grade);
  actor.soul = { id: soul, level: 100, star: 5 };
  actor.equipment = [null, ...['1370911', '1371011', '1371111', '1371211'].map(id => ({ id, level: 1, star: 0, quality: 1 }))];
  const team = [member(hero.id), actor];
  const axis = [{ ...entries(corrected)[2], consume }];
  return planSupports(axis, 0, heroes, {}, undefined, {}, { alternate })(team).map(plan => {
    const ctx = collectTeamContext(data, team, {}, heroes, 0, undefined, soulData, {}, { eventAxis: true }, {}, plan);
    const ledger = energyReport({ data, hero, heroSkills: heroes, mainIndex: 0, soulData }, team, plan, { rows: [] });
    return { plan, ctx, energy: ledger.supports[0], facts: ctx.memberLayerInputs[1], notes: preparationNotes(plan).join('') };
  });
}

it('两次星鸣分别到账和触发，寒悠悠第二段产火不挤占前一轮，不借星决溢出回能', () => {
  const [plain, single, both] = plans('101003', 2);
  expect(plain.plan.steps?.map(s => s.gained)).toEqual([{ 火: 1 }, { 火: 1 }, { 火: 3 }, {}]);
  expect(plain.energy).toMatchObject({ knownRecovery: 9.6, uncovered: 93.6 });
  expect(plain.ctx.mods.vulnerabilityElement).toBeUndefined();
  expect(single.facts.castsByKind).toMatchObject({ 星鸣技: 2, 重击: 2 });
  expect(both.plan.steps?.map(s => s.gained)).toEqual([{ 火: 1 }, { 火: 1 }, { 火: 1 }, { 火: 1 }, { 火: 1 }, {}]);
  expect(both.energy).toMatchObject({ knownRecovery: 16, uncovered: 87.2 });
  expect(both.facts).toMatchObject({ marksGained: 5, marksBeforeUltimate: 4, castsByKind: { 星鸣技: 2, 重击: 4 } });
  expect(both.ctx.mods.vulnerabilityElement).toEqual({ 火: 12 });
  expect(both.ctx.bundles.filter(b => b.sourceId === '10100361').map(b => b.attributes)).toEqual([{ 52: 1000 }]);
  expect(both.ctx.bundles.filter(b => b.sourceId === '10100313').map(b => b.attributes['1229'])).toEqual([1600, 2400]);
  expect(both.ctx.preparedGear!.active.find(b => b.effect.source.id === '19998213')?.count).toBe(4);
  expect(both.notes).toContain('第2次星鸣');
  const [off] = plans('101003', 2, {}, false, '10200');
  expect(off.ctx.preparedGear!.active.find(b => b.effect.source.id === '1900960')?.count).toBe(2);
  expect(plans('101003', 0).map(p => p.ctx.mods.vulnerabilityElement)).toEqual([undefined, undefined]);
});

it('璐璐卡每次星鸣各开一个蓄力窗口，四定弦追加第五击产水只供后续使用', () => {
  const regular = plans('108002', 3);
  expect(regular.map(r => [r.facts.castsByKind?.重击 ?? 0, r.plan.opening.水 ?? 0])).toEqual([[0, 0], [1, 1], [1, 0], [2, 2], [2, 1]]);
  const upgraded = plans('108002', 4);
  const late = upgraded.find(r => r.facts.castsByKind?.重击 === 1 && r.notes.includes('四定弦'))!;
  expect(late.plan.payments).toEqual([]);
  expect(late.plan.steps?.find(s => s.extension === 'waterFinal')?.before).toEqual({ 冰: 1 });
  const [max] = plans('108002', 4, { 水: 3 });
  expect(max.plan.opening).toEqual({ 水: 3, 冰: 1 });
  expect(max.facts.castsByKind).toMatchObject({ 星鸣技: 2, 重击: 3, 星决技: 1 });
  expect(max.ctx.mods.defenseReduction).toBe(21);
  expect(max.ctx.preparedGear!.active.find(b => b.effect.source.id === '19998213')?.count).toBe(3);
  expect(max.ctx.bundles.filter(b => b.sourceId === '10800212')).toHaveLength(1);
});

it('红宝石仅首次补弹供一火，星鸣与星决不得重复消费，主控可保留', () => {
  const all = plans('103002', 0);
  const original = all.filter(r => !r.plan.steps?.at(-1)?.burst);
  expect(original.map(r => r.plan.payments.map(p => p.skill))).toEqual([[], [], ['10300213'], ['10300212']]);
  const bursts = all.filter(r => r.plan.steps?.at(-1)?.burst);
  expect(bursts.map(r => r.facts.castsByKind?.普攻)).toEqual([1, 5, 5]);
  expect(bursts.map(r => r.ctx.preparedGear!.active.find(b => b.effect.source.id === '19998213')?.count)).toEqual([2, 6, 6]);
  const [reserved] = plans('103002', 0, { 火: 1 });
  expect(reserved.plan.opening).toEqual({ 火: 1 });
  expect(reserved.plan.payments).toEqual([]);
  expect(reserved.facts.castsByKind?.重击).toBe(1);
  expect(reserved.notes).toContain('首次产火');
  expect(plans('103002', 0, {}, false)).toHaveLength(1);
});

it('末音没有追击操作时两次充能不带付款，不推定星决刷新了多少次充能', () => {
  const [base] = plans('109001', 6, {}, false);
  expect(base.plan.steps?.map(s => s.charge)).toEqual([undefined, 1, 2, undefined]);
  expect(base.facts.castsByKind).toEqual({ 星携技: 1, 星鸣技: 2, 星决技: 1 });
  expect(base.facts.chase).toBe(0);
});
