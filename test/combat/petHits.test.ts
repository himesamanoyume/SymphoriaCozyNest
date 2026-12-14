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
  for (const [id, hits] of [['500064', [1]], ['500490', [1]], ['500871', [1, 13, 1]], ['500356', [27, 1, 1]], ['500168', [3, 1]], ['500081', [7]], ['500816', [1, 2, 1]]] as const) {
    expect(petTechniqueDamage(pets[id]).map(d => d.hits), id).toEqual(hits);
  }
});
it('灵巧聪慧在第一击之后才给易伤，纯辅助不能触发，重复来源不叠加', () => {
  const support = member('500751', '533817'), hit = member('500209', '533817');
  expect(ctx(support).mods.vulnerability).toBeUndefined();
  expect(ctx(support, hit, hit).mods.vulnerability).toBe(15);
  const result = evaluate('500209', '533817');
  expect(result.parts).toHaveLength(2);
  const baseline = evaluate('500209').parts[0].outcomes[0].result;
  // 期望值在每个状态组末取整，不能把已取整的两击期望直接除二。
  expect(result.parts[0].outcomes[0].result.normal).toBe(baseline.normal / 2);
  expect(result.parts[0].outcomes[0].result.critical).toBe(baseline.critical / 2);
  expect(result.parts[0].outcomes[0].result.critRate).toBe(baseline.critRate);
  expect(result.parts[1].damage).toBeGreaterThan(result.parts[0].damage);
});
it('暗焰侵蚀按两次直接伤害叠加，极寒王威五层封顶，光束不凭空给十层', () => {
  expect(ctx(member('500321')).mods.vulnerabilityElement).toEqual({ 暗: 0.8, 火: 0.8 });
  expect(ctx(member('500309')).mods.vulnerabilityElement).toEqual({ 光: 1.4 });
  const ice = ctx(member('500871')).mods.vulnerabilityElement!.冰;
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
  const parts = evaluate('500220').parts;
  expect(parts.reduce((n, p) => n + p.component.hits, 0)).toBe(12);
  expect(parts.slice(0, -1).every(p => p.outcomes[0].result.breakdown.other === 1)).toBe(true);
  expect(parts.at(-1)!.outcomes[0].result.breakdown.other).toBeCloseTo(1.016);
  const support = ctx(member('500220'));
  expect(support.mods.vulnerabilityElement).toEqual({ 暗: 1.6 });
  expect(support.petBuffs[0].find(b => b.id === '50022001')?.attributes).toEqual({});
  const mist = evaluate('500602').parts.filter(p => !p.component.secondary);
  expect(mist.map(p => p.component.hits)).toEqual([1, 9, 1]);
  expect(mist[0].outcomes[0].result.breakdown.other).toBe(1);
  expect(mist[1].outcomes[0].result.breakdown.other).toBeGreaterThan(1);
  expect(mist[2].outcomes[0].result.breakdown.other).toBe(mist[1].outcomes[0].result.breakdown.other);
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
