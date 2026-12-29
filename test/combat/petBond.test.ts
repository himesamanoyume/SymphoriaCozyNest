import { expect, it } from 'vitest';
import { bondFromRaw } from '../../src/combat/engine/petBond';
import { petRecovery } from '../../src/combat/formulas/petRecovery';
import { teamReplay } from '../../src/combat/replayTeam';
import { parseAxisShare } from '../../src/logic/axis';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { computePetPanel, defaultPetBuild, type PetBuildData } from '../../src/logic/petBuild';
import { computeStats } from '../../src/logic/stats';
import { collectTeamContext, solveTeam, type TeamMemberState } from '../../src/logic/teamSolve';
import { data, entries, heroes, read } from './fixtures/data';
import { corrected } from './fixtures/symphoria';

const builds: PetBuildData = read('pet-builds'), pets = read('pet-skills'), souls = read('soulessence');
const hero = data.heroes.find(h => h.id === corrected.heroId)!;
const axis = entries(corrected).slice(0, 3);
const input = { data, hero, heroSkills: heroes, petMap: pets, petBuildData: builds, soulData: souls, mainIndex: 0,
  axis, targetFor: () => DEFAULT_TARGET, battle: {} };
const actor = (heroId: string, pet: string | null): TeamMemberState => ({ heroId, pet, grade: 0, level: 100, equipment: [] });

it('牵绊各档只取本档，合并基础与固定附加再逐维向下取整，不继承百分比和超限强度', () => {
  const raw = { 1: 99, 2001: 1, 3: 13, 2003: 41, 5: 4003, 2005: 25, 1001: 5000, 229: 100 };
  for (let level = 1; level <= 10; level++) {
    const bp = 800 + level * 100;
    const bond = bondFromRaw(raw, level);
    expect(bond.hero).toEqual({ 2001: level * 10, 2003: level * 2, 2005: level * 40, 2229: level * 5 });
    expect(bond.pet).toEqual({ 1: bp / 100, 3: Math.floor(54 * bp / 10000), 5: Math.floor(4028 * bp / 10000) });
    const petFacts = { '500209': { bondLevel: level } };
    expect(parseAxisShare({ ...corrected, petFacts })?.petFacts).toEqual(petFacts);
  }
  for (const bondLevel of [-1, 0, 1.1, 11, '5', null]) expect(parseAxisShare({ ...corrected, petFacts: { '500209': { bondLevel } } })).toBeNull();
});

it('带宠、撤宠和换人分别重算，牵绊不吃自身返还、队友交接或培养倍率', () => {
  const id = '500209', main = actor(hero.id, id), ally = actor('107002', id);
  main.soul = { id: '10122', level: 100, star: 5 };
  const play = teamReplay({ ...input, favorability: { [hero.id]: 10 }, preparation: { petFacts: { [id]: { bondLevel: 5 } } } });
  const plain = play([actor(hero.id, null)]), one = play([main]), pair = play([main, ally]);
  const raw = computeStats(data, hero, { ...main, favorability: 10 }, [], souls, [], { eventAxis: true }).raw;
  expect(one.bonds[0]?.pet[1]).toBe(Math.floor((raw[1] + raw[2001]) * 1300 / 10000));
  expect(pair.bonds[0]).toEqual(one.bonds[0]);
  expect(pair.bonds[1]?.pet).not.toEqual(pair.bonds[0]?.pet);
  expect(pair.stats.bundles.filter(b => b.name.startsWith('奇波牵绊'))).toHaveLength(1);
  expect(one.stats.raw[2001]).toBe(raw[2001] + 50);
  expect(one.stats.raw[2229]).toBe((raw[2229] ?? 0) + 25);
  expect(plain.bonds[0]).toBeUndefined();
  const ctx = collectTeamContext(data, [main], pets, heroes, 0, builds, souls);
  expect(ctx.bundles.find(b => b.name.includes('牵绊'))?.attributes).toEqual({ 2001: 100, 2003: 20, 2005: 400, 2229: 50 });
  const profile = builds.pets[id], build = { ...defaultPetBuild(profile), learned: ['533003'] };
  const naked = computePetPanel(builds, profile, build);
  const fixed = computePetPanel(builds, profile, build, undefined, one.bonds[0]!.pet);
  expect(fixed.base).toEqual(naked.base);
  expect(fixed.total[1]).toBe(naked.total[1] + one.bonds[0]!.pet[1]);
  const weaker = play([{ ...main, level: 1 }]);
  expect(weaker.technique.total).toBeLessThan(one.technique.total);
  const attack = (r: typeof one) => r.ctx.bundles.find(b => b.sourceId === '50020901')!.attributes[1001];
  expect(attack(weaker)).toBeLessThan(attack(one));
  expect(play([main]).score).toBe(one.score);
});

it('继承生命同时提高奇波护盾及治疗，不给同队未携带的角色发放返还', () => {
  const id = '500367', m = actor('107002', id), pet = builds.pets[id], build = defaultPetBuild(pet);
  const out = teamReplay(input)([actor(hero.id, null), m]);
  const bond = out.petReports[1]!.bond!;
  expect(bond.level).toBe(10);
  expect(out.stats.bundles.some(b => b.name.startsWith('奇波牵绊'))).toBe(false);
  const base = computePetPanel(builds, pet, build), adjusted = computePetPanel(builds, pet, build, undefined, bond.pet);
  expect(out.petReports[1]!.hp).toBe(adjusted.total[5]);
  const [shield, heal] = petRecovery('50036703', adjusted.total, []);
  expect(shield.unit).toBe(Math.round((base.total[5] + bond.pet[5]) * 0.05));
  expect(heal.unit).toBe(Math.round((base.total[5] + bond.pet[5]) * 0.006));
});

it('两只同名奇波按各自培养面板读取生命，坚韧同组择强，丰穗仁心独立加算',()=>{
  const equip=(heroId:string,id:string,innate:string,level:number)=>({...actor(heroId,id),petBuild:{...defaultPetBuild(builds.pets[id]),level,innate}});
  const team=[equip(hero.id,'500002','532092',1),equip('107002','500002','532094',100),equip('102001','500537','536012',100)];
  const reports=teamReplay(input)(team).petReports;
  expect(reports.map(r=>r?.receivedBp)).toEqual([2320,2320,2320]);
  expect(reports[0]!.hp).toBeLessThan(reports[1]!.hp);
  expect(teamReplay(input)(team.slice(0,1)).petReports[0]?.receivedBp).toBe(160);
});

it('携带者换装改变继承与特技，混合档位小池的配装榜和队伍榜逐条对拍', async () => {
  const args = { ...input, level: 100, grade: 0, onlyMatched: false, target: DEFAULT_TARGET, component: axis[0].component,
    data: { ...data, equipment: data.equipment.filter(e => e.slot === 1).slice(0, 2),
      heroes: data.heroes.filter(h => [hero.id, '107002', '102001'].includes(h.id)) },
    petMap: { '500209': pets['500209'] }, soulData: { ...souls, items: { '10122': souls.items['10122'] } },
    preparation: { petFacts: { '500209': { bondLevel: 3 } } }, favorability: { '107001': 9 } };
  const out = await solveTeam({ ...args, passes: 1, beamWidth: 1, backend: 'cpu' });
  const replay = teamReplay(args), page = teamReplay(args, 'page');
  expect(out.search.jointTrials).toBeGreaterThan(0);
  expect(out.bonds).toEqual(replay(out.team).bonds);
  expect(out.bonds?.[0]?.level).toBe(3);
  for (const row of [...out.solutions, ...out.search.lineups]) {
    expect(replay(row.team).score).toBe(row.score);
    expect(page(row.team).score).toBe(row.score);
  }
  const low = replay([actor(hero.id, '500209')]);
  const high = replay([{ ...actor(hero.id, '500209'), soul: { id: '10122', level: 100, star: 5 } }]);
  expect(high.technique.total).toBeGreaterThan(low.technique.total);
}, 20000);
