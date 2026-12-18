import { expect, it } from 'vitest';
import { axisWeights, contactTransfers, factorVariants, learnedVariants, supportSets } from '../../src/combat/optimizer/gearSearch';
import { defaultPetBuild, mutableFactors, selectedFactors, type PetBuildData } from '../../src/logic/petBuild';
import { recommendPetBuild } from '../../src/logic/petRecommend';
import { petTeamBuffs } from '../../src/logic/team';
import { petOutputPanel } from '../../src/logic/petOutput';
import { validPetBuild } from '../../src/combat/optimizer/candidates';
import { petGoalFromBuild } from '../../src/notebook';
import { data, entries, read } from './fixtures/data';
import { corrected } from './fixtures/symphoria';

it('森境鹿的好胜·优良与好胜·卓越可共存，两档固定攻击都进入结算和笔记', () => {
  const builds: PetBuildData = read('pet-builds'), id = '500209';
  // 按游戏因子详情的八格顺序：开心果、茁壮、认真、健壮、好胜、倔强、强势、好胜。
  const build = { ...defaultPetBuild(builds.pets[id]), innate: '532073',
    learned: ['533060', '533100', '533086', '533011', '533092', '533080', '533012'] };
  expect(validPetBuild(builds, id, build)).toBe(true);
  const panel = petOutputPanel(builds, id, build)!;
  const without = petOutputPanel(builds, id, { ...build, learned: build.learned.filter(k => !['533011', '533012'].includes(k)) })!;
  expect(panel.totals['1'] - without.totals['1']).toBeCloseTo(500);
  expect(panel.factors.map(f => f.name)).toEqual(['开心果·卓越', '茁壮·卓越', '认真·普通', '健壮·优良', '好胜·优良', '倔强·优良', '强势·优良', '好胜·卓越']);
  expect(petGoalFromBuild(build, panel.totals).factors).toEqual([build.innate, ...build.learned]);
  const duplicate = { ...build, learned: build.learned.map(k => k === '533011' ? '533012' : k) };
  expect(validPetBuild(builds, id, duplicate)).toBe(false);
  expect(petOutputPanel(builds, id, duplicate)!.totals['1'] - without.totals['1']).toBeCloseTo(300);
});

it('已占用高档时，学习槽复搜可追加下一档，自动推荐也允许不同星级', () => {
  const builds: PetBuildData = read('pet-builds'), id = '500209', profile = builds.pets[id];
  const options = (learned: string[]) => learnedVariants(builds, id, { ...defaultPetBuild(profile), learned }, learned.length)
    .map(v => v.learned[learned.length]);
  expect(options(['533012'])).toContain('533011');
  expect(options(['533012', '533011'])).toContain('533010');
  const recommended = recommendPetBuild(builds, profile, read('pet-skills')[id], entries(corrected)[0].component, { isPartner: true });
  expect(recommended.learned).toEqual(expect.arrayContaining(['533011', '533012']));
  expect(validPetBuild(builds, id, recommended)).toBe(true);
});

it('单只森彩灵蝶先保证可达的27%搭档增益，整队易伤另行复搜', () => {
  const builds: PetBuildData = read('pet-builds'), profile = builds.pets['500185'];
  const pet = read('pet-skills')['500185'];
  const opts = { isPartner: true, elements: ['风', '木'] };
  const build = recommendPetBuild(builds, profile, pet, entries(corrected)[15].component, opts);
  expect(petTeamBuffs(pet, opts, { data: builds, profile, build }).find(b => b.id === '50018502')?.attributes['1229']).toBe(2700);
});

it('好感专属与剧情固定奇波没有闪光候选，推荐关闭闪光并拒绝带闪光因子的配置', () => {
  const builds: PetBuildData = read('pet-builds'), skills = read('pet-skills');
  const special = ['500751', '500309', '500752', '500296', '500072', '500297', '500298', '500356', '500490', '500544', '500639', '500747', '500748', '500750', '500753', '500754', '500755', '500091'];
  for (const id of special) {
    expect(builds.pets[id].shiny).toEqual([]);
    const profile = builds.pets[id];
    const build = recommendPetBuild(builds, profile, skills[id], entries(corrected)[0].component, { isPartner: true });
    expect(build.shiny).toBe(false);
    expect(build.shinyFactor).toBeNull();
    expect(validPetBuild(builds, id, { ...defaultPetBuild(profile), shiny: true, shinyFactor: '533817' })).toBe(false);
    expect(selectedFactors(builds, profile, { ...defaultPetBuild(profile), shiny: true, shinyFactor: '533817', learned: ['533012'] }).map(f => f.id)).toEqual(['533012']);
  }
  // 正常捕获、孵化的物种仍有闪光候选，不受这次过滤影响。
  expect(builds.pets['500209'].shiny).toContain('533817');
  expect(builds.pets['500260'].shiny).toContain('533817');
});

it('联合交换易伤因子时排除纯辅助，同时释放主控闪光槽', () => {
  const builds: PetBuildData = read('pet-builds');
  const team = ['500209', '500751', '500260'].map((pet, i) => ({ heroId: ['107001','107002','111001'][i], pet,
    grade: 0, level: 100, equipment: [], petBuild: i === 1 ? defaultPetBuild(builds.pets[pet]) : { ...defaultPetBuild(builds.pets[pet]), shiny: true,
      shinyFactor: i === 0 ? '533817' : '533809' } }));
  const trials = contactTransfers(builds, read('pet-skills'), team);
  expect(trials.some(t => t[0].petBuild?.shinyFactor === '533825')).toBe(true);
  expect(trials.every(t => t.every(m => !m.petBuild?.shiny || builds.pets[m.pet!].shiny.includes(m.petBuild!.shinyFactor!)))).toBe(true);
  expect(trials.every(t => t[1] === team[1] && t[2].petBuild?.shinyFactor === '533817')).toBe(true);
  expect(team[0].petBuild.shinyFactor).toBe('533817');
});

it('学习槽试换不跨物种池、不占先天和闪光槽，保留其他位置与原始方案', () => {
  const builds: PetBuildData = read('pet-builds');
  const id = '500209', profile = builds.pets[id];
  const initial = recommendPetBuild(builds, profile, read('pet-skills')[id], entries(corrected)[0].component, { isPartner: true });
  const copy = structuredClone(initial);
  const choices = new Set(mutableFactors(builds, profile).map(f => f.id));
  for (let slot = 0; slot < 6; slot++) {
    const variants = learnedVariants(builds, id, initial, slot);
    expect(variants.length).toBeGreaterThan(5);
    for (const build of variants) {
      expect(build.learned.filter((_, i) => i !== slot)).toEqual(initial.learned.filter((_, i) => i !== slot));
      expect(choices.has(build.learned[slot])).toBe(true);
      const selected = selectedFactors(builds, profile, build);
      expect(new Set(selected.map(f => f.name)).size).toBe(8);
      expect(selected.every(f => !f.unresolved && f.rarity >= 3)).toBe(true);
      expect([build.innate, build.shinyFactor]).toEqual([initial.innate, initial.shinyFactor]);
    }
  }
  expect(learnedVariants(builds, id, initial, 6)).toEqual([]);
  expect(initial).toEqual(copy);
});

it('闪光切换保留第七格内容，但不能经空格或试换将隐藏因子带入面板', () => {
  const builds: PetBuildData = read('pet-builds'), profile = builds.pets['500209'];
  const build = { ...defaultPetBuild(profile), learned: ['533087', '', '', '', '', '', '533012'] };
  const shiny = { ...build, shiny: true };
  expect(selectedFactors(builds, profile, build).map(f => f.id)).toEqual(['533087', '533012']);
  expect(selectedFactors(builds, profile, shiny).map(f => f.id)).toEqual(['533087']);
  expect(learnedVariants(builds, '500209', shiny, 0).some(v => v.learned[0] === '533012')).toBe(true);
  expect(build.learned.at(-1)).toBe('533012');
});

it('初排按全轴倍率和目标人数加权，后三轮按木印记计分', () => {
  const weights = axisWeights(entries(corrected));
  expect(weights.reduce((sum, r) => sum + r.weight, 0)).toBeCloseTo(1);
  expect(weights[36].parts[0][0].element).toBe('木');
  expect(weights[12].weight / weights[0].weight).toBeCloseTo(25);
});
it('辅助套装包含治疗和超限套装，所有候选均有完整的四个部位', () => {
  const sets = supportSets(data);
  expect(sets.map(s => s[0].set!.id)).toEqual(expect.arrayContaining(['11', '12', '15']));
  for (const set of sets) {
    expect(set.map(e => e.slot)).toEqual([2, 3, 4, 5]);
    expect(new Set(set.map(e => e.set!.id)).size).toBe(1);
  }
});
it('闪光和先天因子复搜不改变已学习槽数，不引入未解析因子', () => {
  const builds: PetBuildData = read('pet-builds');
  const id = '500209', profile = builds.pets[id];
  const current = recommendPetBuild(builds, profile, read('pet-skills')[id], entries(corrected)[0].component, { isPartner: true });
  const variants = factorVariants(builds, id, current);
  expect(variants.length).toBeGreaterThan(0);
  for (const build of variants) {
    expect(build.learned).toEqual(current.learned);
    const factors = selectedFactors(builds, profile, build);
    expect(factors).toHaveLength(selectedFactors(builds, profile, current).length);
    expect(factors.some(f => f.unresolved)).toBe(false);
  }
});
