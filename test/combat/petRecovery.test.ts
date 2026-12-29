import { expect, it } from 'vitest';
import { restoration } from '../../scripts/client/pet-restoration.mjs';
import { conditionalRecovery, passiveHeal, passiveHealText, petRecovery, petRecoveryText, selfRecovery } from '../../src/combat/formulas/petRecovery';
import { computePetPanel, defaultPetBuild, selectedFactors, type PetBuildData } from '../../src/logic/petBuild';
import { petTechniqueDamage } from '../../src/logic/petOutput';
import { collectTeamContext } from '../../src/logic/teamSolve';
import { data, heroes, read } from './fixtures/data';

const pets = read('pet-skills');
const builds: PetBuildData = read('pet-builds');
const panel = { 1: 2000, 3: 400, 5: 10000 };

it('期间治疗和结束额外治疗分别结算，不借护盾的持续时间', () => {
  expect(() => restoration('使友方全体恢复本奇波生命值上限未知的生命值。')).toThrow(/回复条款/);
  expect(petRecovery('50036703', panel, []).map(r => [r.kind,r.ticks])).toEqual([['shield',1],['estimate',4],['estimate',1]]);
  const frog = petRecovery('50037001', panel, []);
  expect(frog.map(r => [r.ticks, r.total, r.interval])).toEqual([[5, 250, 1], [1, 100, 0]]);
  expect(petRecovery('50036901', panel, [])[0].ticks).toBe(7);
  expect(petRecovery('50009305', panel, [])[0]).toMatchObject({ basis: 'ATK', unit: 652, ticks: 5 });
  expect(petRecovery('50053701', panel, [])[0]).toMatchObject({ kind: 'estimate', unit: 110, ticks: 16, total:1760 });
  expect(petRecoveryText('50053701',panel,[])).toContain('生成时首检');
});

it('温柔和治疗加成只作用于治疗，不提高护盾，静态面板只读且不计入特技输出', () => {
  const pet = builds.pets['500367'];
  const build = { ...defaultPetBuild(pet), innate: '532088', learned: ['533075'] };
  const factors = selectedFactors(builds, pet, build);
  const totals = computePetPanel(builds, pet, build).total;
  const copy = structuredClone(totals);
  const [shield, healing, last] = petRecovery('50036703', totals, factors);
  expect(shield.unit).toBe(Math.floor(totals['5'] * 0.05));
  expect(healing.unit).toBe(Math.round(totals['5'] * 0.006 * 1.4));
  expect(last.unit).toBe(Math.round(totals['5'] * 0.01 * 1.4));
  expect(totals).toEqual(copy);
  expect(petRecoveryText('50036703', totals, factors)).toContain('× 4 次');
  expect(petTechniqueDamage(pets['500367'])).toEqual([]);
  expect(petRecovery('50075401', panel, [])[0]).toMatchObject({ kind: 'shield', basis: 'DEF', unit: 1954 });
  expect(petRecovery('50075401', panel, [factor('531053')])[0].unit).toBe(Math.floor(355 * 4.886));
  const reduced=Math.floor(355*4.886);
  expect([14.667,14.668,59.667,59.668].map(elapsed=>petRecovery('50075401',panel,[factor('531053')],{elapsed})[0].unit)).toEqual([reduced,1954,1954,reduced]);
});

const pet = { base: { ...panel, 5: 8000 }, total: panel };
const members = [{ name: '甲', hp: 5000, partner: false }, { name: '乙', hp: 12000, partner: true }];
const factor = (id: string) => builds.factors.find(f => f.id === id)!;

it('治愈微光取奇波攻击，博爱按各自生命，振奋谷粒只给自身与搭档，大叶植物只自疗', () => {
  const heal = (id: string) => passiveHeal(id, pet, [], members)!.recipients;
  expect(heal('5101403')).toEqual([{ name: '甲', amount: 540 }, { name: '乙', amount: 540 }]);
  expect(heal('5101405')).toEqual([{ name: '本奇波', amount: 1500 }, { name: '乙', amount: 1800 }]);
  expect(heal('5101219')).toEqual([{ name: '本奇波', amount: 1400 }]);
  for (const [i, id] of ['532101', '532102', '532103'].entries()) {
    expect(heal(id).map(r => r.amount)).toEqual([50 + i * 25, 120 + i * 60]);
  }
  expect(passiveHeal('5101403', pet, [factor('532088'), factor('533075')], members)?.recipients[0].amount).toBe(756);
  expect(passiveHealText(passiveHeal('5101405', pet, [], members))).toContain('本奇波 1500、乙 1800');
});

it('被动治疗按队伍槽位逐人取偶、最少一点，施治与受疗加算，配对只取本奇波和自身搭档',()=>{
  const group=[{name:'同名',hp:250,partner:true},{name:'同名',hp:350,partner:false,self:true},
    {name:'队友',hp:1,partner:false},{name:'奇波',hp:10000,partner:false,receivedBp:3000}];
  expect(passiveHeal('532101',pet,[],group)?.recipients.map(r=>r.amount)).toEqual([2,4,1,130]);
  expect(passiveHeal('532101',pet,[factor('533075')],group)?.recipients.at(-1)?.amount).toBe(150);
  expect(passiveHeal('5101403',pet,[factor('533075')],group)?.recipients.map(r=>r.amount)).toEqual([648,648,648,810]);
  expect(passiveHeal('5101405',pet,[],group)?.recipients.map(r=>r.amount)).toEqual([52,38]);
  expect(passiveHeal('5101219',pet,[],group)?.recipients).toEqual([{name:'同名',amount:49}]);
  expect(passiveHeal('520184',pet,[],group)?.recipients).toEqual([{name:'同名',amount:2400}]);
  expect(passiveHeal('532103',pet,[],[{name:'无面板',hp:0,partner:true}])?.recipients).toEqual([]);
});

it('耐心只认已完成的普通技能，不计特技和治疗次数；低血、被击败与周期未到不预付', () => {
  const factors = [factor('532100')];
  expect(petRecovery('50039901', panel, factors,{priorTechniques:3})[0]).toMatchObject({ unit: 90, ticks: 5, total: 450 });
  expect(petRecovery('50039901', panel, factors,{normalCasts:1})[0]).toMatchObject({ unit: 95, ticks: 5, total: 475 });
  expect(petRecoveryText('50037101', panel, factors,{normalCasts:7})).toContain('仍有效的5层');
  for (const id of ['532089', '532090', '532091', '520184', '533803']) {
    const result = passiveHeal(id, pet, [], members)!;
    expect(result.opening).toBe(false);
    expect(passiveHealText(result)).toContain('未预付');
    expect(result.once).toBe(id !== '533803');
    expect(passiveHealText(result).includes('每场至多一次')).toBe(result.once);
  }
  expect(passiveHeal('520184', pet, [], members)?.recipients).toEqual([{ name: '乙', amount: 2400 }]);
  expect(passiveHeal('533803', pet, [], members)?.recipients.map(r => r.amount)).toEqual([400, 480]);
  expect(passiveHeal('532091', pet, [], members)?.recipients.map(r => r.amount)).toEqual([330, 792]);
});

it('麦种成熟前后只列单粒两种结果，医疗包五跳与条件自疗不当作直接治疗', () => {
  const seed = conditionalRecovery('50042101', panel, []);
  expect(seed.map(row => [row.trigger, row.unit, row.energyPercent])).toEqual([['拾取未成熟麦种', 140, 2], ['拾取成熟麦种', 190, 4]]);
  expect(petRecoveryText('50042101', panel, [])).toContain('二选一');
  expect(conditionalRecovery('50060602', panel, [factor('533075')])[0]).toMatchObject({ ticks: 5, unit: 348, total: 1740 });
  expect(conditionalRecovery('50003503', panel, [])[0]).toMatchObject({ unit: 650, ticks: 1, trigger: '受击自疗' });
  expect(conditionalRecovery('50060502', panel, [])[0]).toMatchObject({ estimate: true, ticks: 3, total: 1080 });
  expect(() => restoration('拾取麦种后恢复能量。')).toThrow(/回复条款/);
});

it('乐曲只给风属性友方恢复能量，结束额外治疗不多计一次能量', () => {
  for (const [skill, ticks, energy] of [['50036801', 2, 1], ['50036901', 7, 1], ['50037001', 5, 1.6]] as const) {
    const rows = petRecovery(skill, panel, []);
    expect(rows[0]).toMatchObject({ ticks, energyPercent: energy });
    expect(rows.slice(1).every(r => !r.energyPercent)).toBe(true);
    expect(petRecoveryText(skill, panel, [])).toContain(`风属性友方每次恢复${energy}%能量`);
  }
  expect(petRecovery('50009305', panel, [], undefined, 1)[0].unit).toBe(326);
  expect(petRecovery('50009305', panel, [], undefined, 6)).toEqual([]);
});

it('四种特技自疗与全队治疗分账：汐灵偶五跳，影蝠按正文一次', () => {
  expect(selfRecovery('50000404', panel, [])).toMatchObject({ basis: 'MAXHP', unit: 140, interval: 2, ticks: 5, total: 700 });
  expect(petRecoveryText('50000404', panel, [])).toContain('每人治疗 680；奇波自疗 140，每2秒一次，共5次，合计 700');
  for (const id of ['50036001', '50057401', '50057501']) {
    expect(selfRecovery(id, panel, [factor('533075')])).toMatchObject({ basis: 'ATK', unit: 2400, ticks: 1, total: 2400 });
    expect(petRecoveryText(id, panel, [])).not.toContain('每人治疗');
  }
  expect(selfRecovery('50057501', panel, [])?.ticks).toBe(1);
  expect(selfRecovery('50055701', panel, [])).toBeUndefined();
  expect(() => restoration('同时10秒内每2秒恢复自身生命上限的生命值。')).toThrow(/回复条款/);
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
