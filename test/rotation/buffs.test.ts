import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { computeStats } from '../../src/logic/stats';
import { scaleSupport } from '../../src/combat/rules/support';
import type { HeroSkillsMap, LoadoutData } from '../../src/logic/loadout';
import type { PetBuildData } from '../../src/logic/petBuild';
import type { PetSkillsMap } from '../../src/logic/team';
import type { SoulessenceData } from '../../src/logic/soulessence';
import type { TeamMemberState, HeroSkillSelections } from '../../src/combat/contracts';
import { heroDamageElements } from '../../src/logic/team';
import {
  buildRotationActorBuffs, rotationBondBundle, rotationTeamBonds,
} from '../../src/rotation/buffs';

const read = <T,>(name: string): T => JSON.parse(readFileSync(`public/data/${name}.json`, 'utf8'));
const data = read<LoadoutData>('loadout');
const heroSkills = read<HeroSkillsMap>('hero-skills');
const petMap = read<PetSkillsMap>('pet-skills');
const petBuildData = read<PetBuildData>('pet-builds');
const soulData = read<SoulessenceData>('soulessence');

const equipment = (slot: number, id: string) => ({ id, level: 15, star: 6, quality: 5, slot });

const team: TeamMemberState[] = [
  {
    heroId: '107001', level: 100, grade: 6, pet: '500209',
    equipment: [equipment(1, '1010211'), equipment(2, '1370111'), equipment(3, '1370211'), equipment(4, '1370311'), equipment(5, '1370411')],
  },
  { heroId: '107002', level: 100, grade: 6, pet: '500024', equipment: [equipment(1, '1010211'), null, null, null, null] },
  { heroId: '102001', level: 100, grade: 6, pet: '500007', equipment: [equipment(1, '1010211'), null, null, null, null] },
];

const levels: HeroSkillSelections = {};

function actorBuffs(index: number, members: TeamMemberState[] = team) {
  const member = members[index];
  const hero = data.heroes.find(item => item.id === member.heroId)!;
  const bonds = rotationTeamBonds({ data, heroSkills, petMap, petBuildData: petBuildData, soulData }, members);
  const bond = bonds[index];
  const stats = computeStats(data, hero, { ...member, favorability: 1 }, bond ? [rotationBondBundle(bond)] : [],
    soulData, heroDamageElements(heroSkills[member.heroId]), { eventAxis: true });
  const buffs = buildRotationActorBuffs({
    owner: index, hero, member, heroSkills, levels: levels[member.heroId], grade: member.grade, stats, team: members,
    data, petMap, petBuildData, soulData, favorability: undefined, bonds, petInherited: bond?.pet,
  });
  return { stats, buffs };
}

describe('排轴增益编译', () => {
  it('灵子回能按实际职业和星档编译，职业不符仍计基础属性', () => {
    const withSoul = (heroId: string, id: string, star = 5) => actorBuffs(0, [
      { heroId, level: 100, grade: 0, equipment: [], pet: null, soul: { id, level: 100, star } },
    ]);
    expect(withSoul('101014', '10253').buffs.energySoul).toEqual({ id: '1901020', amount: 3.2 });
    const wrong = withSoul('107001', '10253');
    expect(wrong.buffs.energySoul).toBeUndefined();
    expect(wrong.stats.bundles.find(b => b.name.includes('星之意志'))?.attributes).toMatchObject({ 1: 475, 3: 100, 5: 2412, 1001: 1680 });
    expect(withSoul('107001', '10223', 1).buffs.energySoul).toEqual({ id: '1901150', amount: 1.6 });
  });

  it('装备数值、四件套事件程序、奇波牵绊与特技增益都进入排轴配置', () => {
    const naked: TeamMemberState[] = [{ ...team[0], equipment: [null, null, null, null, null], pet: null }];
    const plain = actorBuffs(0, naked).stats;
    const { stats, buffs } = actorBuffs(0);
    expect(stats.totals['1']).toBeGreaterThan(plain.totals['1']);
    expect(stats.totals['5']).toBeGreaterThan(plain.totals['5']);
    expect(buffs?.program?.bonuses.some(bonus => bonus.source.id === '19998201' && bonus.overloadDamage === 8)).toBe(true);
    expect(buffs?.program?.bonuses.some(bonus => bonus.source.id === '10700161')).toBe(true);
    expect(buffs?.static?.some(def => def.name.includes('森林祝福'))).toBe(false);
    expect(buffs?.triggers?.some(({ trigger, buff }) => trigger.on === 'gain' && trigger.element === '木'
      && buff.recipient === 0 && buff.name.includes('森境鹿') && buff.attributes?.['231'] === 700)).toBe(true);
    expect(buffs?.triggers?.some(item => item.trigger.on === 'hit' && item.trigger.skillId === '50020901'
      && Object.keys(item.buff.attributes ?? {}).length > 0)).toBe(true);
  });

  it('队友技能增益按施放/命中/消耗事件挂载，且元素易伤不会被重复记为全易伤', () => {
    const misha = actorBuffs(1).buffs;
    const ult = misha.program?.bonuses.find(item => item.source.id === '10700213');
    const hero = data.heroes.find(h => h.id === '107002')!;
    expect(ult?.attributes).toEqual(scaleSupport('10700213', hero, 100, 6));
    expect(ult?.recipient).toBe('party');
    expect(misha.program?.triggers.filter(t => t.on.kind === 'spend' && t.on.skill === '10700213').map(t => t.on.element)).toEqual(['风', '木']);
    expect(misha.triggers?.some(t => t.buff.name.includes('森之祈愿'))).toBe(false);
    const grade = misha.program?.bonuses.filter(item => item.vulnerabilityElement) ?? [];
    expect(grade.length).toBeGreaterThan(0);
    for (const item of grade) {
      expect(item.vulnerability).toBeUndefined();
      expect(item.vulnerabilityElement).toMatchObject({ 木: 15, 风: 15 });
    }

    const lily = actorBuffs(2).buffs;
    const unyielding = lily.program?.triggers.filter(item => item.on.skill === '10200112') ?? [];
    expect(unyielding.length).toBe(1);
    expect(unyielding[0].on.kind).toBe('hit');
    expect(lily.program?.bonuses.find(b => b.source.id === '10200112')).toMatchObject({ attributes: { '53': 2000 }, recipient: 'party' });
  });
});
