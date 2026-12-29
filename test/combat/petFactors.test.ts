import { expect, it } from 'vitest';
import { techniqueFactor } from '../../src/combat/rules/petFactors';
import { defaultPetBuild, factorIndex, type PetBuildData } from '../../src/logic/petBuild';
import { evaluatePetTechnique, petOutputPanel } from '../../src/logic/petOutput';
import { petTeamBuffs, type PetSkillsMap } from '../../src/logic/team';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { teamReplay } from '../../src/combat/replayTeam';
import { data, heroes, read, entries } from './fixtures/data';
import { corrected } from './fixtures/symphoria';

const builds: PetBuildData = read('pet-builds'), pets: PetSkillsMap = read('pet-skills');
const build = (id: string, innate: string | null) => ({ ...defaultPetBuild(builds.pets[id]), innate });
const run = (id: string, innate: string | null) => evaluatePetTechnique(builds, id, pets[id], build(id, innate), () => DEFAULT_TARGET);
const first = (id: string, innate: string | null) => run(id, innate).parts[0].outcomes[0].result;
const partner = (id: string, innate: string, other: string | null, broken = false) => {
  const hero = data.heroes.find(h => h.id === '107001')!;
  return teamReplay({ data, hero, heroSkills: heroes, mainIndex: 0, petMap: pets, petBuildData: builds,
    battle: { broken }, targetFor: () => ({ ...DEFAULT_TARGET, broken }), axis: entries(corrected).slice(0, 1) })([
    { heroId: hero.id, grade: 0, level: 100, equipment: [], pet: id, petBuild: build(id, innate) },
    { heroId: '107003', grade: 0, level: 100, equipment: [], pet: other },
  ]).technique.parts;
};

it('负面因子按常驻、进战与命中后分别结算，心理阴影从第二击开始且燃烧不再叠层', () => {
  const pet = '500216';
  const fight = (learned: string[]) => evaluatePetTechnique(builds, pet, pets[pet], { ...build(pet, null), learned }, () => DEFAULT_TARGET);
  const base = fight([]).parts[0].outcomes[0].result;
  const result = fight(['531019', '531123', '531124']);
  let contacts = 0, burns=0;
  for (const part of result.parts) {
    const hit = part.outcomes[0].result;
    // 第 i 击的燃烧快照已吃到这一次心理阴影，但不能借用第 i+1 击的层数。
    const layers=part.component.secondary?++burns:contacts;
    expect(hit.breakdown.element).toBeCloseTo(base.breakdown.element - 0.025 - 0.005 * Math.min(5, layers),8);
    if (!contacts) expect(hit.breakdown.base / base.breakdown.base).toBeCloseTo(0.985);
    if (!part.component.secondary) contacts += part.component.hits;
  }
  expect(contacts).toBe(7);
  expect(burns).toBe(7);
  expect(result.parts.at(-1)!.component.name).toBe('燃烧');
  const first=fight(['531067','531068','531069']).parts[0].outcomes[0].result;
  expect(first.breakdown.base/base.breakdown.base).toBeCloseTo(.985);
  expect(first.breakdown.element-base.breakdown.element).toBeCloseTo(-.025);
  expect(first.breakdown.generic).toBe(base.breakdown.generic);
  expect(first.critRate-base.critRate).toBeCloseTo(-.017);
  const panel = (learned: string[]) => petOutputPanel(builds, pet, { ...build(pet, null), learned })!;
  expect(panel(['531159']).totals['3']).toBe(panel([]).totals['3'] - 45);
  expect(panel(['531053']).totals['3']).toBe(panel([]).totals['3']);
  expect(panel(['531123']).base).toEqual(panel([]).base);
});

it('先天勇敢、胆识与凌厉只作用于本物种的特技，不能借用别的先天因子或放大六维', () => {
  const plain = first('500321', null);
  expect(plain.critRate).toBeCloseTo(0.942);
  expect(first('500321', '532040').critRate).toBe(1);
  const brave = first('500321', '532049');
  expect(brave.critRate).toBe(1);
  const low = (innate: string | null) => evaluatePetTechnique(builds, '500321', pets['500321'],
    { ...build('500321', innate), potentials: { 7: 1 } }, () => DEFAULT_TARGET).parts[0].outcomes[0].result.critRate;
  expect(low('532040') - low(null)).toBeCloseTo(0.2);
  expect(low('532049') - low(null)).toBeCloseTo(0.1);
  expect(brave.critMultiplier - plain.critMultiplier).toBeCloseTo(0.227);
  expect(first('500321', '532052')).toEqual(plain);
  expect(first('500001', '532052').breakdown.base / first('500001', null).breakdown.base).toBeCloseTo(1.2);
  expect(first('500216','532052')).toEqual(first('500216',null));
  expect(petOutputPanel(builds, '500001', build('500001', '532052'))!.totals).toEqual(petOutputPanel(builds, '500001')!.totals);
});

it('奋发从第二击起逐击增益，行动派第十击结算后才生效，不能叠第二层', () => {
  const parts = run('500118', '532043').parts;
  expect(parts).toHaveLength(7);
  for (const [i, p] of parts.entries()) {
    const attack = p.outcomes[0].result.breakdown.base * 100 / p.component.ratio;
    expect(attack).toBeCloseTo(petOutputPanel(builds, '500118')!.base['1'] * (1 + i * 0.008));
  }
  const rule = techniqueFactor([factorIndex(builds).get('532061')!])!;
  expect([0, 9, 10, 20].map(rule.attack)).toEqual([0, 0, 1750, 1750]);
});

it('专注读取前置印记，电锯螳首击前已自产雷，愉快只加破架势后的超限段', () => {
  const focus = (pet: string | null) => partner('500120', '532055', pet)[0].outcomes[0].result;
  expect(focus('500313').breakdown.strength).toBeGreaterThan(focus(null).breakdown.strength);
  const thunder = (pet: string | null) => partner('500070', '536016', pet)[0].outcomes[0].result;
  const plain = thunder(null), charged = thunder('500168');
  expect(plain.breakdown.base).toBe(thunder('500313').breakdown.base);
  // 13.5% 只乘奇波自身攻击；满牵绊的固定攻击在乘算后加入，不能随雷印记放大。
  const hero = data.heroes.find(h => h.id === '107001')!;
  const inherited = Math.floor((hero.base[99]['1'] + hero.favorability[0].attributes['2001']) * 18 / 100);
  const own = petOutputPanel(builds, '500070')!.base['1'];
  const attack = (hit: typeof plain) => hit.breakdown.base * 100 / hit.component.ratio;
  expect(attack(plain)).toBeCloseTo(own * 1.135 + inherited, 6);
  expect(attack(charged)).toBeCloseTo(own * 1.135 + inherited, 6);
  expect(charged.critRate-plain.critRate).toBeCloseTo(0.024);
  const base=petOutputPanel(builds,'500070')!.totals[7];
  expect(plain.critRate).toBe(Math.ceil(Math.fround(base+240))/10000);
  const uncharged=(other:string|null)=>partner('500069','536016',other)[0].outcomes[0].result.breakdown.base;
  expect(uncharged('500168')).toBeGreaterThan(uncharged(null));
  const normal = partner('500120', '532046', '500065'), broken = partner('500120', '532046', '500065', true);
  expect(normal[0].damage).toBe(broken[0].damage);
  expect(broken.at(-1)!.component.type).toBe('overload');
  expect(broken.at(-1)!.outcomes[0].result.breakdown.generic - normal.at(-1)!.outcomes[0].result.breakdown.generic).toBeCloseTo(1);
});

it('开朗和炽阳交接给角色，啦啦队的两个目标均为施放者本人', () => {
  const buff = (id: string, innate: string) => petTeamBuffs(pets[id], {}, { data: builds, profile: builds.pets[id], build: build(id, innate) }).find(b => b.id === innate);
  expect(buff('500260', '532082')?.attributes).toEqual({ 1001: 200, 7: 200, 8: 300 });
  expect(buff('500751', '532084')).toBeUndefined();
  for(const id of ['532083','532084','532085'])expect(buff('500085',id)).toBeUndefined();
  expect(buff('500611', '536020')?.attributes).toEqual({ 52: 500, 7: 500, 1001: 500 });
});

it('先手暴伤只交给雷属性奇波；相同来源刷新，未到期前不叠两份',()=>{
  const hits=(ally:string|null)=>partner('500820','532081',ally).flatMap(p=>Array(p.component.hits).fill(p.outcomes[0].result.critMultiplier));
  const base=hits(null),charged=hits('500819');
  expect(base).toHaveLength(5);
  for(const [i,value] of charged.entries())expect(value-base[i]).toBeCloseTo(i?0:.22,6);
  const plain=(ally:string|null)=>partner('500001','532038',ally)[0].outcomes[0].result.critMultiplier;
  expect(plain('500819')).toBe(plain(null));
  expect(plain('500751')-plain(null)).toBeCloseTo(.065,6);
});
