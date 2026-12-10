import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';

const json = (name) => JSON.parse(readFileSync(new URL(`../public/data/${name}.json`, import.meta.url), 'utf8'));
const rawData = json('loadout');
const rawHeroSkills = json('hero-skills');
const petMap = json('pet-skills');
const vite = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false } });
try {
  const { normalizeHeroRoster, normalizeHeroSkills } = await vite.ssrLoadModule('/src/logic/loadout.ts');
  const data = normalizeHeroRoster(rawData);
  const heroSkills = normalizeHeroSkills(rawHeroSkills);
  assert.deepEqual(data.heroes.filter((h) => h.name.startsWith('星临者')).map((h) => [h.id, h.name]), [['199001', '星临者']]);
  assert.equal(heroSkills['199002'], undefined);
  assert.equal(heroSkills['199001'].avatar, '/heroes/star-traveler.webp');
  assert.deepEqual(heroSkills['199001'].skills, rawHeroSkills['199001'].skills);
  const { collectTeamContext, solveTeam } = await vite.ssrLoadModule('/src/logic/teamSolve.ts');
  const { computeDamage, DEFAULT_TARGET } = await vite.ssrLoadModule('/src/logic/damage.ts');
  const { parseSkill } = await vite.ssrLoadModule('/src/logic/skills.ts');
  const { parseBuffText, parseMarks, petTeamBuffs } = await vite.ssrLoadModule('/src/logic/team.ts');
  const { computeStats } = await vite.ssrLoadModule('/src/logic/stats.ts');
  const member = (heroId, pet = null) => ({ heroId, pet, level: 100, grade: 0, equipment: Array(5).fill(null) });
  const hero = data.heroes.find((h) => h.id === '107001');
  const skill = heroSkills[hero.id].skills.find((s) => s.id === '10700101');
  const level = skill.levels.at(-1);
  const { damage } = parseSkill(skill, level.description, level.level);
  const heavy = damage.find((d) => d.category === '重击' && d.element === '风' && d.type === 'normal');
  assert.ok(heavy);
  assert.equal(heavy.requiredMarks, undefined);
  assert.deepEqual(damage.filter((d) => d.type === 'overload').map((d) => d.requiredMarks), [{ 风: 1 }, { 木: 1 }]);

  const dragon = '500766';
  const fire = '103002';
  const firePartner = collectTeamContext(data, [member(fire, dragon)], petMap, heroSkills, 0);
  assert.equal(firePartner.bundles[0]?.attributes['7'], 1600);
  assert.equal(firePartner.bundles[0]?.attributes['8'], 3000);
  assert.equal(collectTeamContext(data, [member(fire), member('101003', dragon)], petMap, heroSkills, 0).bundles.some((b) => b.name.includes('龙炎降世')), false);

  const target = { ...DEFAULT_TARGET, level: 60, defense: 720 };
  const resultFor = (pet) => {
    const team = [member(hero.id, pet)];
    const ctx = collectTeamContext(data, team, petMap, heroSkills, 0);
    const stats = computeStats(data, hero, { ...team[0], favorability: 1 }, ctx.bundles);
    return { ctx, damage: computeDamage(heavy, stats.totals, 100, target, ctx.mods).expected };
  };
  const baseline = resultFor(null);
  assert.equal(resultFor(dragon).damage, baseline.damage);
  assert.deepEqual(resultFor(dragon).ctx.marks, baseline.ctx.marks);
  const windField = resultFor('500123');
  assert.ok(windField.damage > baseline.damage);
  assert.ok(windField.ctx.bundles.some((b) => b.attributes['53'] === 1500));
  const pureMark = resultFor('500126');
  assert.equal(pureMark.damage, baseline.damage);
  assert.equal(pureMark.ctx.marks.风, baseline.ctx.marks.风 + 1);
  assert.equal(parseBuffText('全队造成的伤害提高2.5%，可叠加6层。').attributes['21'], 1500);
  assert.deepEqual(parseMarks('获得1枚木印记与1枚风印记。').produces, { 木: 1, 风: 1 });
  const misa = collectTeamContext(data, [member(hero.id), member('107002')], petMap, heroSkills, 0);
  assert.ok(!misa.bundles.some((b) => b.name.endsWith('被动技能2')));
  assert.ok(misa.bundles.some((b) => b.name.endsWith('育树之风') && b.attributes['53'] === 3200 && b.attributes['55'] === 3200));

  const solve = (pets, component = heavy) => solveTeam({
    data, petMap: pets, heroSkills, hero, mainIndex: 0, target,
    component, requiredMarks: component.requiredMarks, onlyMatched: false, level: 100, grade: 0, beamWidth: 8,
  });
  const out = solve(petMap);
  assert.equal(new Set(out.team.map((m) => m.heroId)).size, 3);
  assert.ok(out.team.every((m) => m.pet !== dragon));
  const onlyDragon = solve({ [dragon]: petMap[dragon] });
  assert.ok(onlyDragon.team.every((m) => m.pet === null));
  const sameBuff = collectTeamContext(data, [member(hero.id, '500123'), member('108002', '500123')], petMap, heroSkills, 0);
  assert.equal(sameBuff.bundles.filter((b) => b.name.includes('飞绒风苞')).length, 1);
  const sameMark = collectTeamContext(data, [member(hero.id, '500126'), member('108002', '500126')], petMap, heroSkills, 0);
  assert.equal(sameMark.marks.风, baseline.ctx.marks.风 + 2);
  // 单独约束三名角色，防止另一个有更多产印记技能的队友替代测试中的奇波。
  const limitedData = { ...data, heroes: data.heroes.filter((h) => ['107001', '108002', '111001'].includes(h.id)) };
  const requiredMarks = { 风: 4 }; // 西芙莉雅 1 + 法兰塔 2；还差 1 枚。
  const markNeed = solveTeam({
    data: limitedData, petMap: { '500126': petMap['500126'] }, heroSkills, hero, mainIndex: 0, target,
    component: { ...heavy, requiredMarks }, requiredMarks, onlyMatched: false, level: 100, grade: 0, beamWidth: 4,
  });
  assert.equal(markNeed.coverage, 1);
  assert.ok(markNeed.team.some((m) => m.pet === '500126'));

  /* 奇波培养：基础与盖因子分开、上限按源脉后的基础计算、因子建议可复核 */
  const buildData = json('pet-builds');
  const pb = await vite.ssrLoadModule('/src/logic/petBuild.ts');
  const rec = await vite.ssrLoadModule('/src/logic/petRecommend.ts');
  const petBuffs = (id, el, build) => petTeamBuffs(petMap[id], { elements: [el], isPartner: true }, { data: buildData, profile: buildData.pets[id], build });
  const t_petTeamBuffs = petBuffs;
  const profile = buildData.pets['500123'];
  const empty = pb.defaultPetBuild(profile);
  const emptyPanel = pb.computePetPanel(buildData, profile, empty, []);
  assert.equal(emptyPanel.total['229'], emptyPanel.base['229']);
  const wind = t_petTeamBuffs('500123', '风');
  const windSkill = wind.find((b) => b.title === '飞绒风苞');
  assert.ok(windSkill?.structured);
  assert.ok(Math.abs(windSkill.attributes['53'] - (150 + emptyPanel.base['229'] / 100 * 90)) < 1e-6);
  assert.ok(windSkill.attributes['53'] < 1500, '应按实际基础而不是直接套上限');
  const windBuild = { ...empty, potentials: { ...empty.potentials, '229': 9 } };
  assert.ok(t_petTeamBuffs('500123', '风', windBuild).find((b) => b.title === '飞绒风苞').attributes['53'] > windSkill.attributes['53']);

  const flower = buildData.pets['500258'];
  const flowerCrit = t_petTeamBuffs('500258', '木').find((b) => b.title === '芽之息');
  assert.ok(flowerCrit?.structured);
  const flowerBase = pb.computePetPanel(buildData, flower, pb.defaultPetBuild(flower), []).base['7'];
  assert.ok(Math.abs(flowerCrit.attributes['7'] - (90 + flowerBase / 1000 * 120)) < 1e-6);

  const dragonAlt = t_petTeamBuffs('500766', '风');
  assert.equal(dragonAlt.length, 0);
  const dragonFire = t_petTeamBuffs('500766', '火');
  assert.deepEqual({ ...dragonFire.find((b) => b.title === '龙炎降世').attributes }, { '7': 1600, '8': 3000 });

  const suggestion = rec.recommendPetBuild(buildData, profile, petMap['500123'], heavy, { elements: ['风'], isPartner: true }, empty);
  const picked = pb.selectedFactors(buildData, profile, suggestion);
  assert.ok(picked.length <= 8);
  assert.equal(new Set(picked.map((f) => f.name.split('·')[0])).size, picked.length, '同家族不能出现两次');
  assert.ok(picked.every((f) => f.rarity >= 3), '不应推荐负面因子');
  assert.ok(picked.some((f) => /风|超限|攻击|暴击/.test(f.description)), suggestion);
  console.log(`组队回归通过 · 风重击期望 ${out.score} · 奇波建议 ${picked.map((f) => f.name).join('、')}`);
} finally {
  await vite.close();
}
