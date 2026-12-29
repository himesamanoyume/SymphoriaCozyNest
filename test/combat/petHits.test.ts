import { expect, it } from 'vitest';
import { data, heroes, read } from './fixtures/data';
import { evaluatePetTechnique, petTechniqueDamage } from '../../src/logic/petOutput';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { collectTeamContext } from '../../src/logic/teamSolve';
import { defaultPetBuild, type PetBuildData } from '../../src/logic/petBuild';
import type { PetSkillsMap } from '../../src/logic/team';

const pets: PetSkillsMap = read('pet-skills'), builds: PetBuildData = read('pet-builds');
const member = (pet: string, shinyFactor: string | null = null, innate: string | null = null) => ({ heroId: '107001', level: 100, grade: 0, equipment: [], pet,
  petBuild: { ...defaultPetBuild(builds.pets[pet]), shiny: !!shinyFactor, shinyFactor, innate } });
const ctx = (...team: ReturnType<typeof member>[]) => collectTeamContext(data, team, pets, heroes, 0, builds);
const evaluate = (id: string, factor: string | null = null) => evaluatePetTechnique(builds, id, pets[id], member(id, factor).petBuild, () => DEFAULT_TARGET);

it('范围与自身攻击力不能漏掉，逐轮冰锥与每次冲刺不重复乘合计段', () => {
  for (const [id, hits] of [['500064', [1]], ['500490', [1, 3]], ['500871', [1, 13, 1]], ['500356', [27, 1, 1]], ['500168', [3, 1, 3]], ['500081', [7]]] as const) {
    expect(petTechniqueDamage(pets[id]).map(d => d.hits), id).toEqual(hits);
  }
  const harvest = petTechniqueDamage(pets['500816']);
  expect(harvest.reduce((n,d) => n + d.hits*d.ratio,0)).toBeCloseTo(1027.5 + 2*532.5 + 614);
});
it('火环正文总额不再乘三，四次撞击取单击值；并列形态和无窗口的额外段不能入账', () => {
  for (const [id, ratio, hits] of [['500005', 407.2, 3], ['500006', 463.9, 3], ['500007', 618.5, 3],
    ['500051', 261.3, 4], ['500052', 392, 4], ['500053', 522.7, 4]] as const) {
    expect(petTechniqueDamage(pets[id])).toMatchObject([{ ratio, hits, hitEvidence: 'ratio' }]);
  }
  expect(petTechniqueDamage(pets['500360']).map(d => [d.nativeElementId, d.hits])).toEqual([[500360001, 6], [500360004, 4]]);
  expect(petTechniqueDamage(pets['500131']).map(d => [d.ratio, d.hits])).toEqual(Array(11).fill([296.1,1]));
  expect(petTechniqueDamage(pets['500751'])).toEqual([]);
});

it('多组元素分别用同级合计核对，普通放电与高压放电使用独立倍率', () => {
  for (const [id, hits] of [['500098', [3]], ['500216', [1, 6]], ['500135', [1, 3]], ['500247', [6, 1]], ['500755', [4]]] as const) {
    const counts=new Map<number,number>();
    for(const d of petTechniqueDamage(pets[id])) counts.set(d.nativeElementId!, (counts.get(d.nativeElementId!)??0)+d.hits);
    expect([...counts.values()],id).toEqual(hits);
  }
  expect(petTechniqueDamage(pets['500248']).map(d => [d.hits,d.ratio])).toEqual([[6,380.1],[1,977.3]]);
  const burns = evaluate('500216').parts.filter(p => p.component.name === '燃烧');
  expect(burns).toHaveLength(7);
  // 七击在 250 毫秒内完成，先前每份快照都可能在第一跳前被后续成功替换。
  for(const [i,b] of burns.entries()){
    expect(b.outcomes[0].probability).toBeCloseTo(.0999,10);
    expect(b.outcomes[0].expectedTicks).toBeCloseTo(16*.9001**(6-i),10);
  }
  expect(burns.reduce((s,b)=>s+b.outcomes[0].probability*b.outcomes[0].expectedTicks!,0)).toBeCloseTo(16*(1-.9001**7),10);
  const parts = evaluate('500755').parts;
  expect(parts).toHaveLength(4);
  const atk = parts.map(p => p.outcomes[0].result.breakdown.base * 100 / p.component.ratio);
  for (const [i, value] of atk.entries()) expect(value / atk[0]).toBeCloseTo(1 + 0.018 * i);
  expect(ctx(member('500755')).petBuffs[0].some(b => b.id === '50075503')).toBe(false);
});

it('夜猫鸮前两砸已经是合计，火岩反击必须由接触护盾触发，不能随砸地一起预付', () => {
  const owl = petTechniqueDamage(pets['500355']);
  expect(owl.map(d => [d.ratio,d.petStage])).toEqual([...Array(4).fill([378.8,0]),[378.8,1],...Array(3).fill([420.9,1])]);
  expect(owl.reduce((n, d) => n + d.ratio * d.hits, 0)).toBeCloseTo(1515.2 + 1641.5);
  for (const [id, ratio] of [['500211', 437.7], ['500212', 583.5]] as const) {
    expect(petTechniqueDamage(pets[id]).reduce((n,d) => n+d.ratio*d.hits,0)).toBeCloseTo(ratio);
    expect(evaluate(id, '533817').parts.every(p => !p.component.key.includes('counter'))).toBe(true);
  }
});

it('灵巧聪慧在第一击之后才给易伤，纯辅助不能触发，重复来源不叠加', () => {
  const support = member('500751', '533817'), hit = member('500209', '533817');
  expect(ctx(support).mods.resistanceReduction).toBeUndefined();
  expect(ctx(support, hit, hit).mods.resistanceReduction).toEqual(Object.fromEntries([...'无火风地木冰水雷光暗'].map(el=>[el,15])));
  const result = evaluate('500209', '533817');
  expect(result.parts).toHaveLength(2);
  const baseline = evaluate('500209').parts[0].outcomes[0].result;
  expect(result.parts[0].outcomes[0].result.expected).toBe(baseline.expected / 2);
  expect(result.parts[0].outcomes[0].result.normal).toBe(baseline.normal / 2);
  expect(result.parts[0].outcomes[0].result.critical).toBe(baseline.critical / 2);
  expect(result.parts[0].outcomes[0].result.critRate).toBe(baseline.critRate);
  expect(result.parts[1].damage).toBeGreaterThan(result.parts[0].damage);
});
it('暗焰侵蚀按两个阶段十次接触叠加，极寒王威五层封顶，神圣惩戒第十一击才吃满十层', () => {
  expect(ctx(member('500321')).mods.resistanceReduction).toEqual({ 暗: 4, 火: 4 });
  const ghost = evaluate('500321').parts;
  expect(ghost).toHaveLength(10);
  expect(ghost[0].outcomes[0].result.breakdown.other).toBe(1);
  expect(ghost[9].outcomes[0].result.breakdown.element-ghost[0].outcomes[0].result.breakdown.element).toBeCloseTo(0.036);
  expect(ctx(member('500309')).mods.resistanceReduction).toEqual({ 光: 14 });
  const rays=evaluate('500309').parts;
  expect(rays).toHaveLength(43);
  for(const i of [0,1,9,10,42])expect(rays[i].outcomes[0].result.breakdown.element-rays[0].outcomes[0].result.breakdown.element).toBeCloseTo(Math.min(10,i)*0.014);
  const ice = ctx(member('500871')).mods.resistanceReduction!.冰;
  expect(ice).toBeGreaterThan(2.5);
  expect(ice).toBeLessThanOrEqual(13.5);
  const snap = evaluate('500871');
  expect(snap.parts.reduce((n, p) => n + p.component.hits, 0)).toBe(15);
  expect(new Set(snap.parts.map(p => p.component.key)).size).toBe(snap.parts.length);
});
it('烬灭只按六枚星光弹逐击减防，末发璀璨光弹享受但不再叠层，重复来源不翻倍', () => {
  const star = member('500753');
  const result = evaluate('500753');
  expect(result.parts).toHaveLength(7);
  const defense = result.parts.map(p => p.outcomes[0].result.breakdown.defense);
  const S = 500 + 5 * star.petBuild.level;
  for (const [i, value] of defense.entries()) expect(value).toBeCloseTo(S / (S + DEFAULT_TARGET.defense * (1 - i * 0.016)), 8);
  const context = ctx(star, star);
  expect(context.mods.defenseReduction).toBe(9.6);
  expect(context.modEntries.filter(m => m.kind === 'defenseReduction')).toMatchObject([{ member: 0, sourceId: '50075301', value: 9.6 }]);
});

it('黑暗星云只有漩涡赋予一层，先前十枚飞弹不能预付，暗属性友方攻击与敌方易伤分开', () => {
  const result = evaluate('500220');
  const parts = result.parts.filter(p => !p.component.secondary);
  expect(result.parts.filter(p => p.component.secondary).map(p => [p.component.name, p.outcomes[0].probability, p.component.hits]))
    .toEqual([['中毒', 1999/40000, 30], ['裂伤', 1999/40000, 30]]);
  expect(parts.reduce((n, p) => n + p.component.hits, 0)).toBe(20);
  expect(parts.slice(0, -1).every(p => p.outcomes[0].result.breakdown.other === 1)).toBe(true);
  expect(parts.at(-1)!.outcomes[0].result.breakdown.element-parts[0].outcomes[0].result.breakdown.element).toBeCloseTo(0.016);
  const support = ctx(member('500220'));
  expect(support.mods.resistanceReduction).toEqual({ 暗: 1.6 });
  expect(support.petBuffs[0].find(b => b.id === '50022001')?.attributes).toEqual({});
  const mist = evaluate('500602').parts.filter(p => !p.component.secondary);
  expect(mist.map(p => p.component.hits)).toEqual([1, 9, 1]);
  expect(mist[0].outcomes[0].result.breakdown.other).toBe(1);
  expect(mist[1].outcomes[0].result.breakdown.element).toBeGreaterThan(mist[0].outcomes[0].result.breakdown.element);
  expect(mist[2].outcomes[0].result.breakdown.element).toBe(mist[1].outcomes[0].result.breakdown.element);
});

it('同族因子取已生效的最高档，卡片和结算指向同一来源，保留各自产印', () => {
  const low = member('500209', null, '532071'), high = member('500260', null, '532073');
  for (const team of [[low, high], [high, low]]) {
    const result = ctx(...team);
    expect(result.bundles.filter(b => b.name.includes('开心果')).map(b => b.attributes['7'])).toEqual([500]);
    expect(result.petBuffs[team.indexOf(low)].some(b => b.id === '532071')).toBe(false);
    expect(result.petBuffs[team.indexOf(high)].some(b => b.id === '532073')).toBe(true);
    expect(result.markSources.filter(s => !s.fromMainSkill).reduce((n, s) => n + (s.produces.木 ?? 0), 0)).toBe(2);
  }
});
