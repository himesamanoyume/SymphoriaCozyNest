import { expect, it } from 'vitest';
import { parseAxisShare, type AxisShare } from '../../src/logic/axis';
import { teamReplay } from '../../src/combat/replayTeam';
import { solveTeam } from '../../src/logic/teamSolve';
import { DEFAULT_TARGET, reducedDefense } from '../../src/logic/damage';
import { defaultPetBuild, type PetBuildData } from '../../src/logic/petBuild';
import { petTeamBuffs } from '../../src/logic/team';
import { passiveHeal } from '../../src/combat/formulas/petRecovery';
import { packPanel } from '../../src/logic/damageBatch';
import { data, entries, heroes, read } from './fixtures/data';
import { corrected } from './fixtures/symphoria';

const builds: PetBuildData = read('pet-builds'), pets = read('pet-skills');
const axis = [0, 9999, 1, 6000, 14000].map(delayMs => ({ ...entries(corrected)[2], delayMs }));
const base = { data, hero: data.heroes.find(h => h.id === corrected.heroId)!, heroSkills: heroes, mainIndex: 0,
  petMap: pets, petBuildData: builds, axis, battle: {}, targetFor: () => DEFAULT_TARGET };
function member(heroId: string, pet: string, shinyFactor: string | null = null) {
  return { heroId, grade: 0, level: 100, equipment: [], pet,
    petBuild: { ...defaultPetBuild(builds.pets[pet]), shiny: !!shinyFactor, shinyFactor } };
}
const run = (petFacts: AxisShare['petFacts']) => teamReplay({ ...base, preparation: { petFacts } });
// 两种历史因子不在当前来源池；单独构造允许它们的目录，避免把规则测试当成正式推荐资格。
function simulatedFactor(id: string) {
  const petBuildData = { ...builds, pets: Object.fromEntries(Object.entries(builds.pets).map(([pet, p]) => [pet, { ...p, shiny: [id] }])) };
  return (petFacts: AxisShare['petFacts']) => teamReplay({ ...base, petBuildData, preparation: { petFacts } });
}

it('输出轴条件按奇波物种保留，不接收跨界、隐式转换、无效分支和原型字段', () => {
  const share = (petFacts: unknown) => parseAxisShare({ ...corrected, petFacts });
  const state = { '500753': { elapsed: 20, hpPercent: 49.9, tookDot: true, normalCasts: 0, randomDebuff: 'attack' } };
  expect(share(state)?.petFacts).toEqual(state);
  for (const entry of [null, { hpPercent: 101 }, { rollingContacts: -1 }, { elapsed: '40' }, { normalCasts: 1.5 },
    { tookDot: 1 }, { randomDebuff: '伤害' }, { constructor: true }, { targetLostHp: Infinity }]) expect(share({ '500753': entry })).toBeNull();
  expect(share({ x: {} })).toBeNull();
  expect(share(undefined)?.petFacts).toBeUndefined();
});

it('无拘无束在首次三秒检查后移交风伤，同组每次续期不重复加成',()=>{
  const m=member(corrected.heroId,'500054');
  const equipped={...m,petBuild:{...m.petBuild,innate:'536017'}};
  const times=[0,3000,1,3000,200];
  const play=teamReplay({...base,axis:times.map(delayMs=>({...axis[0],delayMs}))});
  const plain=play([m]).axisResult.rows;
  expect(play([equipped]).axisResult.rows.map((r,i)=>(r.snapshot!.panel[53]??0)-(plain[i].snapshot!.panel[53]??0))).toEqual([0,0,2000,2000,2000]);
});

it('星光命中与捣蛋鬼在主控特技、队友减益和行时钟使用同一前置，选中因子才生效', () => {
  const run = simulatedFactor('533802');
  const team = [member(corrected.heroId, '500209'), member('102001', '500753', '533802')];
  const first = run({ '500753': { elapsed: 20, randomDebuff: 'defense' } })(team);
  expect(first.petReports[1]?.hits).toBe(13);
  expect(first.ctx.priorDebuffs?.find(b => b.id === '50075301')?.defenseReduction).toBe(16);
  const hit = first.axisResult.rows[0].snapshot!;
  expect(hit.mods).toMatchObject({ flatDefenseReduction: 480, defenseReduction: 16 });
  expect(reducedDefense(DEFAULT_TARGET, hit.mods)).toBe(21);
  expect(packPanel({ component: axis[0].component, heroLevel: 100, target: DEFAULT_TARGET, panel: hit.panel, mods: hit.mods }).targetDefense).toBe(21);
  const plain = run(undefined)(team);
  expect(first.technique.total).toBeGreaterThan(plain.technique.total);
  expect(plain.ctx.priorDebuffs?.find(b => b.id === '50075301')?.defenseReduction).toBe(9.6);
  const later = run({ '500753': { randomDebuff: 'defense' } })(team);
  expect(later.axisResult.rows.map(r => r.snapshot!.mods.flatDefenseReduction ?? 0)).toEqual([0, 0, 480, 480, 480]);
  expect(later.technique.total).toBe(plain.technique.total);
  const both = team.map(m => member(m.heroId, m.pet, '533802'));
  const same = run(Object.fromEntries(both.map(m => [m.pet, { randomDebuff: 'vulnerability', elapsed: 10 }])))(both);
  expect(same.technique.parts[0].outcomes[0].result.breakdown.other).toBeCloseTo(1.1);
  expect(same.axisResult.rows[0].snapshot?.mods.vulnerability).toBe(10);
});

it('星光由特性授权，层浪只认近期直接命中；辅助奇波自身攻防不冒充输出', () => {
  const id = '500753', team = [member(corrected.heroId, id)];
  const reduced = { ...builds, pets: { ...builds.pets, [id]: { ...builds.pets[id], traits: [] } } };
  const result = teamReplay({ ...base, petBuildData: reduced, preparation: { petFacts: { [id]: { elapsed: 40 } } } })(team);
  expect(result.petReports[0]?.hits).toBe(7);
  expect(result.axisResult.rows[0].snapshot!.mods.defenseReduction).toBe(9.6);
  const buffs = (normalHits?: number) => petTeamBuffs(pets['500364'], { elements: ['光'] },
    { data: builds, profile: builds.pets['500364'], facts: { normalHits, normalCasts: 20 } });
  expect(buffs().some(b => b.id === '5101607')).toBe(false);
  expect(buffs(12).find(b => b.id === '5101607')?.attributes).toEqual({ 21: 700 });
  const growth = run(undefined)([member(corrected.heroId, '500046'), member('102001', '500097')]);
  expect(growth.petReports[0]?.growth.attack).toBeGreaterThan(0);
  expect(growth.petReports[1]?.growth.defense).toBeGreaterThan(0);
  expect(growth.technique.total).toBe(0);
});

it('轴首普技、缘聚和被动恢复各自限层；空条件不会沿用之前的结果', () => {
  const buffs = (id: string, normalCasts: number) => petTeamBuffs(pets[id], {}, { data: builds, profile: builds.pets[id], facts: { normalCasts } });
  expect(buffs('500140', 20).find(b => b.id === '5101304')?.attributes['1229']).toBe(1300);
  expect(buffs('500140', 0).find(b=>b.id==='5101304')?.attributes['1229']).toBe(130);
  expect(buffs('500140', 2).find(b=>b.id==='5101304')?.attributes['1229']).toBe(390);
  const fire = (n: number) => buffs('500610', n).find(b => b.id === '520189')!.attributes['52'];
  expect(fire(5)).toBeCloseTo(fire(0) / 3 * 8);
  expect(fire(6)).toBeCloseTo(fire(0) / 3 * 9 + 500);
  expect(fire(100)).toBe(fire(6));
  const pair = { base: { 5: 100 }, total: { 5: 110 } };
  expect([0,.001,8,8.001,16,16.001].map(s=>passiveHeal('533803',pair,[],[],{},s)?.count)).toEqual([0,1,1,2,2,3]);
  expect(passiveHeal('533803', pair, [], [], { elapsed: 7 }, 9)?.count).toBe(1);
  expect(passiveHeal('520184', pair, [], [], { partnerDefeated: true })?.count).toBe(1);
  expect(passiveHeal('532091', pair, [], [], { hpPercent: 50 })?.count).toBe(0);
});

it('同名猪突猛进与缘聚取当前最高档，交换奇波顺序不叠加；星光仅增本人的弹数', () => {
  for (const [a, b, attr] of [['500057', '500091', '58'], ['500610', '500611', '52']]) {
    const test = (first: string, second?: string) => {
      const team = [member(corrected.heroId, first), ...(second ? [member('102001', second)] : [])];
      const result = run(undefined)(team);
      return result.axisResult.rows[0].snapshot!.bonuses.filter(row => row.name.includes('奇波') && row.attributes[attr]).map(row => row.attributes[attr]);
    };
    const expected = Math.max(test(a)[0], test(b)[0]);
    expect(test(a, b)).toEqual([expected]);
    expect(test(b, a)).toEqual([expected]);
  }
  const team = [member(corrected.heroId, '500117'), member('102001', '500118'), member('107002', '500753')];
  const counts = (facts?: AxisShare['petFacts']) => run(facts)(team).petReports.map(r => r!.hits);
  const original = counts();
  expect(counts({ '500117': { elapsed: 20 }, '500753': { elapsed: 20 } })).toEqual([original[0] + 3, original[1], original[2] + 6]);
});

it('飞绒风场只在交接后按周期叠层，不能把历史特技提前计为三层，同源不翻倍', () => {
  const axis = [0, 1999, 1, 2000, 2000, 2000, 3999, 1].map(delayMs => ({ ...base.axis[0], delayMs }));
  for (const id of ['500124', '500125']) {
    const team = [member(corrected.heroId, id), member('111001', id)];
    const input = { ...base, axis, preparation: { petFacts: { [id]: { priorTechniques: 3 } } } };
    const snapshots = teamReplay(input)(team).axisResult.rows.map(row => row.snapshot!.bonuses.filter(b => b.sourceId === id + '02'));
    const unit = snapshots[2][0].attributes['53'];
    expect(snapshots.map(s => s.reduce((sum, b) => sum + b.attributes['53'], 0))).toEqual([0, 0, unit, 2 * unit, 3 * unit, 3 * unit, 3 * unit, 0]);
    const old = teamReplay({ ...input, axis: entries(corrected).slice(0, 1) })(team);
    expect(old.ctx.bundles.find(b => b.sourceId === id + '02')?.attributes['53']).toBe(unit);
  }
});

it('彩虹之雨到期后涟漪接替受疗，后台水属性角色也按治疗时刻失效', () => {
  const hero = data.heroes.find(h => h.id === '107003')!;
  const result = teamReplay({ ...base, hero, axis: [0, 10000, 5999, 1, 4000].map(delayMs => ({ ...axis[0], delayMs })) })([
    member(hero.id, '500752'), member('108002', '500002'), member('112002', '500209')]);
  expect(result.axisResult.rows.map(r => r.snapshot!.panel['24'] ?? 0)).toEqual([400, 400, 400, 0, 0]);
  const light = result.healing.filter(h => h.skill === '11200213');
  expect(light.find(h => h.time === 10)?.recipients.map(r => r.receivedBp ?? 0)).toEqual([400, 400, 0]);
  expect(light.find(h => h.time === 16)?.recipients.map(r => r.receivedBp ?? 0)).toEqual([0, 0, 0]);
});

it('受击反应按同一次奇波受击独立抽样，满层冰冻、全队免疫与第六感各自结算', () => {
  const run = simulatedFactor('533807');
  const team = [member(corrected.heroId, '500083'), member('102001', '500871', '533807'), member('111001', '500364', '533807')];
  const before = run(undefined)(team), after = run({ '500083': { incomingHits: 2 } })(team);
  const burn = after.technique.parts.find(p => p.component.name === '燃火外壳 · 燃烧')!;
  expect(burn.component.hits).toBe(16);
  expect(burn.outcomes[0].probability).toBeCloseTo(1-0.9001**2,10);
  expect(after.technique.total - before.technique.total).toBe(burn.damage);
  expect(after.petReports[1]?.control).toMatchObject({ name: '寒冰威压 · 冰冻', applied: true, seconds: 2 });
  for (const r of after.petReports) {
    expect(r?.resource.effects.filter(x => x.id === '533807')).toHaveLength(1);
    expect(r?.resource.effects.filter(x => x.id === '5101602')).toHaveLength(1);
  }
});

it('特技历史只影响已授权的层数，入战加成按战斗时刻而非特技时刻到期', () => {
  const dragon = (priorTechniques: number) => run({ '500764': { priorTechniques } })([member(corrected.heroId, '500764')]).technique.parts[0].outcomes[0].result.breakdown.generic;
  expect(dragon(0) - dragon(1)).toBeCloseTo(0.18);
  expect(dragon(0) - dragon(5)).toBeCloseTo(0.54);
  const team = [member(corrected.heroId, '500093')];
  team[0].petBuild.innate = '532073';
  const result = teamReplay({ ...base, preparation: { petFacts: { '500093': { elapsed: 9 } } },
    axis: [0, 999, 1].map(delayMs => ({ ...axis[0], delayMs })) })(team);
  expect(result.axisResult.rows.map(r => r.snapshot!.bonuses.some(b => b.sourceId === '532073'))).toEqual([true, true, false]);
  const ally = member('102001', '500083');
  ally.petBuild.innate = '532076';
  const stacked = run({ '500083': { priorTechniques: 8 } })([member(corrected.heroId, '500209'), ally]);
  expect(stacked.axisResult.rows[0].snapshot!.bonuses.find(b => b.sourceId === '532076')?.attributes['1229']).toBe(1200);
});

it('指定条件参与培养与两榜回放，不能沿用无条件命中缓存', async () => {
  const input = { ...base, data: { ...data, equipment: [], heroes: data.heroes.filter(h => ['107001', '108002', '102001'].includes(h.id)) },
    petMap: { '500753': pets['500753'], '500211': pets['500211'] }, level: 100, grade: 0, target: DEFAULT_TARGET, onlyMatched: false,
    component: axis[0].component, preparation: { petFacts: { '500753': { elapsed: 40 }, '500211': { shieldContacts: 3, randomDebuff: 'defense' as const } } } };
  const out = await solveTeam({ ...input, passes: 1, backend: 'cpu' });
  const replay = teamReplay(input), page = teamReplay(input, 'page');
  for (const item of [...out.solutions, ...out.search.lineups]) expect(replay(item.team).score).toBe(item.score);
  expect(page(out.team).score).toBe(out.score);
  expect(out.petReports).toEqual(replay(out.team).petReports);
}, 20000);
