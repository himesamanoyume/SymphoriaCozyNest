import { expect, it } from 'vitest';
import { data, entries, heroes, read } from './fixtures/data';
import { corrected } from './fixtures/symphoria';
import { teamReplay } from '../../src/combat/replayTeam';
import { preparationNotes } from '../../src/combat/rules/preparation';
import { energyReport } from '../../src/combat/engine/energy';
import { collectTeamContext, planSupports, type TeamMemberState } from '../../src/logic/teamSolve';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { type SupportPlan } from '../../src/combat/optimizer/supportPlan';

const soulData = read('soulessence');
const hero = data.heroes.find(h => h.id === corrected.heroId)!;
const input = { data, hero, heroSkills: heroes, mainIndex: 0, soulData };
const main: TeamMemberState = { heroId: hero.id, pet: null, level: 100, grade: 0, equipment: [] };
const actor = { ...main, heroId: '109001', grade: 6 };
const gear = [null, ...['1370911', '1371011', '1371111', '1371211'].map(id => ({ id, level: 1, star: 0, quality: 1 }))];
const row = entries(corrected)[2];
const soul = (id: string) => ({ id, level: 100, star: 5 });

it('末音十二档：一次入场、两次星鸣各选一次追击，只有接到第五段才能供雷，未到账不可借', () => {
  for (let level = 1; level <= 12; level++) {
    const levels = Object.fromEntries(heroes['109001'].skills.map(s => [s.id, level]));
    const plans = planSupports([], 0, heroes, {}, undefined, { '109001': levels })([main, actor]);
    expect(plans).toHaveLength(201);
    expect(plans.filter(p => !p.payments.length)).toHaveLength(4 ** 3);
    expect(plans.filter(p => p.opening.雷 === 3)).toHaveLength(1);
    expect(plans.every(p => p.steps!.every(s => !s.paid.length || s.before.雷 >= s.paid[0].count))).toBe(true);
    expect(plans.every(p => p.steps!.filter(s => s.charge).length === 2)).toBe(true);
  }
});

it('末音支援：追击不重复星鸣与入场盾，风雷多击只记两次普攻，三轮共六层摧锋', () => {
  const axis = [{ ...row, consume: { 雷: 3 } }];
  const replay = teamReplay({ ...input, axis, targetFor: () => DEFAULT_TARGET, petMap: {}, battle: {} });
  const result = replay([main, { ...actor, equipment: gear, soul: soul('10216') }]);
  expect(result.coverage).toBe(1);
  expect(result.opening).toEqual({ 雷: 3 });
  expect(result.ctx.marks).toEqual({ 雷: 3 });
  expect(result.ctx.memberLayerInputs[1]).toMatchObject({ chase: 3, marksBeforeUltimate: 3,
    castsByKind: { 星鸣技: 2, 星携技: 1, 星决技: 1, 普攻: 6, 追击: 3 } });
  expect(result.ctx.preparedGear!.active.find(b => b.effect.source.id === '19998213')?.count).toBe(6);
  expect(result.shields).toHaveLength(1);
  expect(result.echo.skills).toMatchObject([{ charges: 2, casts: 2, unproven: [] }]);
  expect(result.echo.changes).toMatchObject([{ change: 'refresh', targets: [1] }]);
  const notes = preparationNotes(result.ctx.support!).join('');
  expect(notes).toContain('入场后按普攻');
  expect(notes).toContain('第2次星鸣中按攻击键');
  expect(notes).not.toContain('法兰塔');
});

it('同一装备观察到的每一组库存、最后属性和触发状态，都保留完整穷举中最先到达的实付路径', () => {
  const pets = read('pet-skills'), builds = read('pet-builds');
  const team = [main, { ...actor, pet: '500168' }];
  const all = planSupports([], 0, heroes, pets, builds)(team);
  expect(all).toHaveLength(837);
  const compact = planSupports([], 0, heroes, pets, builds, {}, {}, input);
  for (const equipment of [[], gear]) for (const id of ['10225', '10196', '10216', '10252']) {
    const members = [main, { ...team[1], equipment, soul: soul(id) }];
    const first = new Map<string, SupportPlan>();
    for (const p of all) {
      const ctx = collectTeamContext(data, members, pets, heroes, 0, builds, soulData, {}, { eventAxis: true }, {}, p);
      // 不确定项为集合：先触发灵子还是套装会改变提示先后，不改变交接时点的效果。
      const prepared = ctx.preparedGear!;
      const key = JSON.stringify([p.opening, p.lastMark, p.steps?.some(s => s.gained.雷), prepared.active, prepared.gained,
        prepared.shared, prepared.shields, [...prepared.uncertain].sort(), ctx.mods, ctx.bundles]);
      if (!first.has(key)) first.set(key, p);
    }
    const plans = compact(members);
    expect(plans, `灵子${id}，装备${equipment.length}格`).toHaveLength(first.size);
    for (const [i, plan] of [...first.values()].entries()) expect(plans[i]).toEqual(plan);
  }
}, 20000);

it('末音换位不借用后手供给，星临者复制实际最后到账；未审核的团队效果退回全展开', () => {
  const copy = { ...main, heroId: '199001' };
  const pick = planSupports([{ ...row, consume: { 雷: 5 } }], 0, heroes, {}, undefined, {}, {}, input);
  const after = pick([main, actor, copy]);
  expect(after.every(p => p.opening.雷 === 5)).toBe(true);
  expect(after[0].steps?.filter(s => s.member === 2).map(s => s.copy)).toEqual(['confirmed', 'confirmed', 'confirmed']);
  const before = pick([main, copy, actor]);
  expect(before.every(p => p.opening.雷 === 3)).toBe(true);
  expect(before.every(p => p.steps?.filter(s => s.member === 1 && s.skill !== '19900101').every(s => s.copy === 'unknown'))).toBe(true);
  const future = { ...soulData.items['10225'], skill: { id: 'future', levels: [{ description: '每次追击时全队攻击力提高8%。' }] } };
  const plans = planSupports([], 0, heroes, {}, undefined, {}, {}, { data, soulData: { ...soulData, items: { future } } });
  expect(plans([main, actor]).length).toBeLessThan(201);
  expect(plans([main, { ...actor, soul: soul('future') }])).toHaveLength(201);
});

it('末音二定弦按支付事件回能，追击、普四在前，星决按属性分别触发，不按枚数回能', () => {
  const pets = read('pet-skills'), builds = read('pet-builds');
  const team = [{ ...main, pet: '500168' }, { ...actor, pet: '500168' }, { ...main, heroId: '102001', pet: '500370' }];
  const plans = planSupports([], 0, heroes, pets, builds)(team);
  const plan = plans.find(p => p.steps?.[1].paid.length && p.steps[2].paid.length && p.steps.find(s => s.skill === '10900113')?.paid.length === 2
    && p.payments.length === 4 && p.payments[2].count === 2)!;
  expect(plan.payments.map(p => p.skill)).toEqual(['10900121', '10900101', '10900113', '10900113']);
  const report = energyReport(input, team, plan, { rows: [] });
  expect(report.supports[0]).toMatchObject({ knownRecovery: 12.3, uncovered: 94 });
  const events=report.supports[0].events;
  expect(events.filter(e=>e.reason==='二定弦按超限事件恢复').map(e=>e.amount)).toEqual([3,3,6]);
  expect(events.filter(e=>e.reason.startsWith('风共鸣')).map(e=>e.amount)).toEqual([0.3]);
  expect(report.knownRecovery).toBe(0);
  expect(report.supports[1].knownRecovery).toBe(0);
});
