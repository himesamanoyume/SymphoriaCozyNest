import { expect, it } from 'vitest';
import { preparedSkills, preparedSkillIds } from '../../src/combat/rules/preparedSkills';
import { checkPreparedSkills } from '../../scripts/client/prepared-evidence';
import { collectTeamContext, planSupports, searchContextCache } from '../../src/logic/teamSolve';
import { supportCasts } from '../../src/logic/team';
import { data, heroes } from './fixtures/data';

const member = (heroId: string, grade = 0) => ({ heroId, grade, level: 100, pet: null, equipment: [] });
const main = member('107001');
const hero = (id: string) => data.heroes.find(h => h.id === id)!;

it('逐一核对25个支援来源的234档正文；继承条件丢失、同句重复与数值漂移定位到实际档位', () => {
  expect(checkPreparedSkills(heroes)).toEqual({ rows: 234, problems: [] });
  const changed = structuredClone(heroes);
  const electric = changed['108003'].skills.find(s => s.id === '10800313')!.levels;
  electric[1].description = electric[1].description.replace('可继承', '不可移交');
  electric[5].description += electric[5].description;
  const wind = changed['102001'].skills.find(s => s.id === '10200112')!.levels[9];
  wind.description = wind.description.replace('20%', '21%');
  expect(checkPreparedSkills(changed).problems.sort()).toEqual([
    '支援交接条款变化 10200112@10：匹配 0 句', '支援交接条款变化 10800313@2：匹配 0 句', '支援交接条款变化 10800313@6：匹配 2 句',
  ]);
});

it('米蒂星鸣与星决都获得蓄电，不应吞掉可继承的雷伤；切换主控只交接两种属性，不多算自身六定弦', () => {
  for (let level = 1; level <= 12; level++) for (const grade of [0, 6]) {
    const id = '108003', skills = heroes[id].skills;
    const levels = Object.fromEntries(skills.map(s => [s.id, level]));
    const casts = supportCasts(skills, levels);
    const get = (ids: string[]) => preparedSkills(hero(id), skills, levels, 100, grade,
      casts.filter(c => ids.includes(c.id!)), {}, []).map(e => [e.sourceId, e.attributes]);
    expect(get([])).toEqual([]);
    expect(get(['10800312'])).toEqual([['10800361', { 1001: 1000 }]]);
    expect(get(['10800313'])).toEqual([['10800313', { 58: 2000 }]]);
    expect(get(['10800312', '10800313'])).toEqual([['10800313', { 58: 2000 }], ['10800361', { 1001: 1000 }]]);
    const team = [main, member(id, grade)];
    for (const plan of planSupports([], 0, heroes, {}, undefined, { [id]: levels })(team)) {
      const ctx = collectTeamContext(data, team, {}, heroes, 0, undefined, null, { [id]: levels }, { eventAxis: true }, {}, plan);
      expect(ctx.bundles.filter(b => b.attributes['58']).map(b => b.attributes['58'])).toEqual([2000]);
    }
  }
});

it('可交接条款逐档复核星决易伤、增伤、实付暴击率及离场攻击力；没有施放不因同名文字预付', () => {
  const seen = new Set<string>();
  for (const member of data.heroes) for (let level = 1; level <= 12; level++) {
    const skills = heroes[member.id].skills;
    const levels = Object.fromEntries(skills.map(s => [s.id, level]));
    const casts = supportCasts(skills, levels);
    const fake = { ...skills[0], id: '99999912', title: '未审核', levels: [{ level: 1, description: '全队攻击力提高999%。' }] };
    const costs: Record<string, string> = { '10700213': '风', '10800213': '水', '10800512': '地', '11200213': '光' };
    const paid = casts.filter(c => costs[c.id!]).map(c => ({ skill: c.id!, member: 1, element: costs[c.id!], count: 1 }));
    const effects = preparedSkills(member, [...skills, fake], levels, 100, 0, [...casts,
      { id: fake.id, kind: '星鸣技', title: fake.title, times: 1, text: fake.levels[0].description, produces: {} }],
      { pickups: { 灵木之种: 2 }, chase: 4 }, paid);
    for (const e of effects) {
      seen.add(e.sourceId);
      expect(e.title).not.toBe('未审核');
      const value = Number(/提高([\d.]+)%/.exec(e.detail)?.[1]);
      if (e.sourceId === '10101413') expect(e.attributes?.['21']).toBe(value * 100);
      if (e.sourceId === '10700313') expect(e.mods?.vulnerability).toBe(value);
      if (e.sourceId === '10800213') expect(e.attributes?.['7']).toBe(value * 100);
      if (e.sourceId === '19900122') expect(e.attributes?.['1001']).toBe(value * 100);
    }
    expect(preparedSkills(member, skills, levels, 100, 6, [], {}, paid)).toEqual([]);
  }
  expect(seen).toEqual(preparedSkillIds);
});

it('同一缓存对照是否等待活力之灵，未等到首跳不得继承上一条路线暴伤', () => {
  const team = [main, member('108002')];
  const [plan] = planSupports([], 0, heroes, {})(team);
  const cache = searchContextCache();
  for (const waitForHeal of [true, false, true]) {
    const ctx = collectTeamContext(data, team, {}, heroes, 0, undefined, null, {}, { eventAxis: true }, {},
      { ...plan, waitForHeal }, new Map(), cache);
    expect(ctx.bundles.some(b => b.sourceId === '10800261')).toBe(waitForHeal);
  }
});
