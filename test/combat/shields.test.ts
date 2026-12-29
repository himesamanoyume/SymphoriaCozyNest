import { expect, it } from 'vitest';
import { compileSkills } from '../../src/combat/axisCompiler';
import { actionOf } from '../../src/combat/engine/casts';
import { teamReplay } from '../../src/combat/replayTeam';
import { inheritedShield, shieldAmount } from '../../src/combat/rules/katalu';
import { computeShield, DEFAULT_TARGET } from '../../src/logic/damage';
import { computeStats } from '../../src/logic/stats';
import { timelineCache } from '../../src/combat/engine/timeline';
import { mainLedger } from '../../src/combat/engine/axisFacts';
import { solveTeam, type TeamMemberState } from '../../src/logic/teamSolve';
import { data, heroes, bundle, read, entries } from './fixtures/data';
import { corrected } from './fixtures/symphoria';

const hero = data.heroes.find(h => h.id === '108005')!;
const skills = compileSkills(hero.id, heroes[hero.id], {}, bundle, 0);
const body = (id: string) => ({ component: skills.flatMap(s => s.damage).find(d => d.nativeElementId === Number(id))!, hits: 5, consume: {}, produce: {} });
const actor = (heroId: string, grade: number, soul?: string): TeamMemberState => ({ heroId, grade, level: 100, equipment: [], pet: null,
  soul: soul ? { id: soul, level: 100, star: 5 } : null });
const base = { data, hero, heroSkills: heroes, mainIndex: 0, petMap: {}, soulData: read('soulessence'), battle: {}, targetFor: () => DEFAULT_TARGET };
const run = (grade: number, ids: string[], soul?: string) => teamReplay({ ...base, axis: ids.map(body) })([actor(hero.id, grade, soul)]);

it('创建数值盾按受盾与强效相加再乘施盾，先向下取整、最低一点',()=>{
  expect(computeShield(100.99,{})).toBe(100);
  expect(computeShield(0.4,{})).toBe(1);
  expect(computeShield(100,{122:2000,123:9999},{122:9999,123:3000,124:1000})).toBe(168);
  expect(computeShield(100,{122:2000})).toBe(120);
});

it('反击起手授盾，精准防御和重击共用来源常驻防御；两类反击刷新，星决共存不翻倍', () => {
  const result = run(4, ['108005102', '108005104', '108005156', '108005157', '108005152', '108005154', '108005158'], '10170');
  const { stats, axisResult: { rows } } = result;
  expect(rows.map(r => r.shield)).toEqual(['heavy', undefined, 'guard', undefined, 'ultimate', undefined, undefined]);
  expect(rows.map(r => r.snapshot!.panel['21'])).toEqual(Array(7).fill(1000));
  expect(rows[0].note).toContain(`理论盾量 ${Math.floor(stats.totals['3'] * 2)}`);
  expect(rows[2].note).toContain(`理论盾量 ${Math.floor(stats.totals['3'] * 2)}`);
  expect(rows[4].note).toContain(`理论盾量 ${Math.floor(stats.totals['3'] * 4)}`);
  expect(rows[4].note).toContain('永久');
  expect(stats.whiteTotals[3]).toBeLessThan(stats.totals[3]);
  expect(shieldAmount('guard', stats)).toBe(shieldAmount('heavy', stats));
  expect(shieldAmount('guard',{...stats,totals:{...stats.totals,3:99999}})).toBe(shieldAmount('heavy',stats));
  expect(rows[2].snapshot!.panel).toMatchObject({ 222: 1000, 22: 2000 });
  expect(rows[2].snapshot!.bonuses.find(b => b.sourceId === '1900740')?.attributes['1001']).toBe(2000);
  expect(run(0, ['108005152']).axisResult.rows[0].note).toContain('24秒');
});

it('法兰塔二定弦盾只给追击者，入场与连按共享首次，失败的追击、星鸣和完美招架不代触发', () => {
  const wing = data.heroes.find(h => h.id === '111001')!;
  const options = compileSkills(wing.id, heroes[wing.id], {}, bundle, 2).flatMap(s => s.damage);
  const part = (key: string) => ({ component: options.find(d => d.key === wing.id + key)!, consume: {}, produce: {}, hits: 5 });
  const chase = options.filter(d => d.block === '11100101:chase:1').map(d => part(d.key.slice(6)));
  const enter = part('21:seg:0');
  const show = teamReplay({ ...base, hero: wing, axis: [...chase, enter, ...chase, enter] });
  const result = show([actor(wing.id, 2)]);
  expect(result.shields).toMatchObject([{ kind: '11100132', row: chase.length + 1, targets: [0], amount: Math.floor(result.stats.totals['5'] / 10) }]);
  expect(show([actor(wing.id, 1)]).shields).toEqual([]);
  const counter = options.filter(d => actionOf(d) === '完美招架' && !d.reference).map(d => part(d.key.slice(6)));
  expect(counter.length).toBeGreaterThan(0);
  expect(teamReplay({ ...base, hero: wing, axis: counter })([actor(wing.id, 2)]).shields).toEqual([]);
  const support = teamReplay({ ...base, axis: [body('108005152')] })([actor(hero.id, 0), actor(wing.id, 2)]);
  expect(support.shields).toMatchObject([{ source: 1, active: 1, targets: [1], row: 0, kind: '11100132' }, { source: 0, kind: 'ultimate' }]);
});

it('三类技能盾逐档保留原始描述的措辞差异', () => {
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
  expect(r.shields).toMatchObject([{ row: 1, kind: '1900780', targets: [0], amount: Math.floor(r.stats.totals['5'] * 0.13) }]);
  expect(r.axisResult.rows.at(-1)?.blocked).toContain('需要卡塔露技能护盾');
  expect(r.axisResult.paid).toEqual({});
  expect(r.axisResult.rows.every(x => !x.shield)).toBe(true);
  expect(r.axisResult.final!.panel).toMatchObject({ 21: 0, 22: 0, 222: 0 });
});

const cub = (result: ReturnType<ReturnType<typeof teamReplay>>) => result.axisResult.final!.bonuses.filter(b => b.sourceId === '1900740');
const leave = actor('102001', 0, '10216'), enter = actor('111001', 0, '10216');
const carrier = actor('107002', 0, '10170');
const basic = body('108005086');

it('奇波授盾只触发当时搭档的获盾灵子，交接后20秒到期，不替代卡塔露盾',()=>{
  const petMap=read('pet-skills'),petBuildData=read('pet-builds');
  const main=actor(hero.id,0,'10170');
  const axis=[0,19999,1].map(delayMs=>({...basic,delayMs}));
  const replay=teamReplay({...base,petMap,petBuildData,axis});
  for(const pet of ['500365','500366','500367','500754','500048','500537']){
    const r=replay([{...main,pet}]);
    expect(r.axisResult.rows.map(t=>t.snapshot!.bonuses.some(b=>b.sourceId==='1900740')),pet).toEqual([pet!=='500537',pet!=='500537',false]);
    expect(r.axisResult.rows.every(t=>!t.shield)).toBe(true);
  }
  const team=teamReplay({...base,petMap,petBuildData,axis:[basic]});
  expect(cub(team([main,{...actor('107002',0),pet:'500365'}]))).toHaveLength(0);
  expect(cub(team([actor(hero.id,0),{...carrier,pet:'500365'}]))).toMatchObject([{member:1,attributes:{1001:2000}}]);
});

it('耕种之时按来源生命逐星授予；离场交接先后改变攀高的幼崽，不能复用同库存时间线', () => {
  const main = actor(hero.id, 0, '10170');
  const axis = [basic, body('108005000')], ledger = mainLedger(axis, {}, main.heroId, 0), cache = timelineCache();
  expect(axis.map(r => r.component.basis)).toEqual(['DEF', 'ATK']);
  for (const [i, ratio] of [650, 810, 980, 1140, 1300].entries()) {
    const source = { ...leave, soul: { ...leave.soul!, star: i + 1 } };
    const hp = computeStats(data, data.heroes.find(h => h.id === source.heroId)!, { ...source, favorability: 1 }, [], base.soulData).totals['5'];
    const replay = (leaveShield: 'before' | 'after') => teamReplay({ ...base, axis, mainIndex: 1, preparation: { leaveShield } })([source, main]);
    const before = replay('before'), after = replay('after');
    expect(before.shields).toMatchObject([{ row: 0, kind: '1900780', source: 0, active: 0, targets: [0, 1], amount: Math.floor(hp * ratio / 10000) }]);
    expect(after.shields[0]).toMatchObject({ source: 0, active: 1, amount: before.shields[0].amount });
    expect(cub(before)).toHaveLength(0);
    expect(cub(after)).toMatchObject([{ attributes: { 1001: 2000 } }]);
    expect(after.axisResult.rows[0].damage).toBe(before.axisResult.rows[0].damage);
    expect(after.axisResult.rows[1].damage).toBeGreaterThan(before.axisResult.rows[1].damage);
    expect([before, after, before].map(r => cache(ledger, r.stats, {}).final.bonuses.some(b => b.sourceId === '1900740'))).toEqual([false, true, false]);
  }
});

it('全队盾只触发当时在场的合职业携带者，先后站位不可互借，入场星携不交给下一位', () => {
  const replay = teamReplay({ ...base, axis: [basic] });
  const main = actor(hero.id, 0);
  const first = replay([main, leave, carrier]);
  expect(first.shields).toMatchObject([{ source: 1, active: 2, targets: [0, 1, 2] }]);
  expect(cub(first)).toMatchObject([{ member: 2, attributes: { 1001: 2000 } }]);
  expect(cub(replay([main, carrier, leave]))).toHaveLength(0);
  expect(cub(replay([main, enter, carrier]))).toHaveLength(0);
  expect(cub(replay([main, leave, actor('111001', 0, '10170')]))).toHaveLength(0);
  expect(cub(replay([actor(hero.id, 0, '10170'), leave, actor('107002', 0)]))).toHaveLength(0);
  expect(cub(replay([actor(hero.id, 0, '10170'), enter]))).toHaveLength(0);
});

it('莉莉先离场把盾交给米砂，反向站位不能借用；批量搜索两种顺序均与完整回放一致', async () => {
  const main = data.heroes.find(h => h.id === '107001')!;
  const axis = [entries(corrected)[2]];
  const input = { ...base, hero: main, axis, mainIndex: 1, data: { ...data, equipment: [],
    heroes: data.heroes.filter(h => [main.id, leave.heroId, carrier.heroId].includes(h.id)) },
    soulData: { ...base.soulData, items: { 10170: base.soulData.items['10170'], 10216: base.soulData.items['10216'] } } };
  const result = await solveTeam({ ...input, level: 100, grade: 0, component: axis[0].component, onlyMatched: false,
    target: DEFAULT_TARGET, backend: 'cpu', passes: 1, beamWidth: 1 });
  const replay = teamReplay(input);
  expect(result.search.jointTrials).toBe(54);
  expect(result.search.lineups).toHaveLength(2);
  expect(result.team.map(m => m.heroId)).toEqual([leave.heroId, main.id, carrier.heroId]);
  expect(cub(replay(result.team))).toMatchObject([{ member: 2, attributes: { 1001: 2000 } }]);
  for (const r of result.solutions) expect(replay(r.team).score).toBe(r.score);
});

it('生息低生命首次获盾才触发灵子，遇到星决刷新不重复加攻，未达词条门槛不产生盾', () => {
  const main = actor(hero.id, 2, '10170');
  const equip = (id: string) => ({ id, star: 6, level: 1, quality: 1 });
  main.equipment = [null, null, null, equip('1466911'), equip('1467711')];
  const replay = (lowHp: boolean) => teamReplay({ ...base, battle: { lowHp }, axis: [basic, body('108005152')] })([main]);
  const r = replay(true);
  expect(r.shields).toMatchObject([{ kind: '1005', amount: Math.floor(r.stats.totals['5'] * 0.1) }, { kind: 'ultimate' }]);
  expect(r.axisResult.rows[0].snapshot!.panel['21']).toBe(0);
  expect(cub(r)).toMatchObject([{ stacks: 1, attributes: { 1001: 2000 } }]);
  expect(replay(false).shields.map(s => s.kind)).toEqual(['ultimate']);
  main.equipment[3] = null;
  expect(replay(true).shields.map(s => s.kind)).toEqual(['ultimate']);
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
