import { expect, it } from 'vitest';
import { compilePetRecovery } from '../../scripts/client/pet-recovery.mjs';
import { petRecovery, petRecoveryText } from '../../src/combat/formulas/petRecovery';
import { computePetPanel, defaultPetBuild, selectedFactors, type PetBuildData } from '../../src/logic/petBuild';
import { petTechniqueDamage } from '../../src/logic/petOutput';
import { collectTeamContext } from '../../src/logic/teamSolve';
import source from '../../data-wiki/pet-tracks.json';
import compiled from '../../src/data/hit-windows.json';
import { data, heroes, read } from './fixtures/data';

const pets = read('pet-skills'), local = read('hero-damage-local').skills;
const builds: PetBuildData = read('pet-builds');
const panel = { 1: 2000, 3: 400, 5: 10000 };

it('同一播放帧的重复治疗只计一次，期间治疗和结束额外治疗分别结算', () => {
  expect(compilePetRecovery(source, pets, local)).toEqual(compiled.petRecovery);
  const stale = structuredClone(source);
  stale.skills['50037001'][2][0].frames[0][3] = 6;
  expect(() => compilePetRecovery(stale, pets, local)).toThrow(/治疗帧数不符/);
  const frog = petRecovery('50037001', panel, []);
  expect(frog.map(r => [r.ticks, r.total, r.frames?.length])).toEqual([[5, 250, 5], [1, 100, 1]]);
  expect(petRecovery('50036901', panel, [])[0].ticks).toBe(7);
  expect(petRecovery('50009305', panel, [])[0]).toMatchObject({ basis: 'ATK', unit: 652, ticks: 5 });
  expect(petRecovery('50053701', panel, [])[0]).toMatchObject({ kind: 'estimate', unit: 110, ticks: 15 });
});

it('温柔和治疗加成只作用于治疗，不提高护盾，静态面板只读且不计入特技输出', () => {
  const pet = builds.pets['500367'];
  const build = { ...defaultPetBuild(pet), innate: '532088', learned: ['533075'] };
  const factors = selectedFactors(builds, pet, build);
  const totals = computePetPanel(builds, pet, build).total;
  const copy = structuredClone(totals);
  const [shield, healing, last] = petRecovery('50036703', totals, factors);
  expect(shield.unit).toBe(Math.round(totals['5'] * 0.05));
  expect(healing.unit).toBe(Math.round(totals['5'] * 0.006 * 1.4));
  expect(last.unit).toBe(Math.round(totals['5'] * 0.01 * 1.4));
  expect(totals).toEqual(copy);
  expect(petRecoveryText('50036703', totals, factors)).toContain('× 4 次');
  expect(petTechniqueDamage(pets['500367'])).toEqual([]);
  expect(petRecovery('50075401', panel, [])[0]).toMatchObject({ kind: 'shield', basis: 'DEF', unit: 1954 });
});

it('不把奇波自疗、受击、拾取或医疗包自动记给主控；涟漪受疗增幅要求水属性且同组取一次', () => {
  for (const id of ['50003503', '50036001', '50042101', '50060602']) expect(petRecovery(id, panel, [])).toEqual([]);
  expect(petRecovery('50000404', panel, []).map(r => r.total)).toEqual([680]);
  const ctx = (main: string) => collectTeamContext(data, [main, '107002', '111001'].map((heroId, i) => ({
    heroId, level: 100, grade: 0, equipment: [], pet: ['500002', '500003', '500004'][i],
  })), pets, heroes, 0, builds);
  expect(ctx('107003').bundles.filter(b => b.attributes['24']).map(b => b.attributes['24'])).toEqual([400]);
  expect(ctx('107001').bundles.filter(b => b.attributes['24'])).toEqual([]);
});
