import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { offlineVite } from './offline-vite.mjs';

const json = (name) => JSON.parse(readFileSync(new URL(`../public/data/${name}.json`, import.meta.url), 'utf8'));
const rawData = json('loadout');
const rawHeroSkills = json('hero-skills');
const petMap = json('pet-skills');
const vite = await offlineVite();
try {
  const { normalizeHeroRoster, normalizeHeroSkills } = await vite.ssrLoadModule('/src/logic/loadout.ts');
  const data = normalizeHeroRoster(rawData);
  const heroSkills = normalizeHeroSkills(rawHeroSkills);
  assert.deepEqual(data.heroes.filter((h) => h.name.startsWith('星临者')).map((h) => [h.id, h.name]), [['199001', '星临者']]);
  assert.equal(heroSkills['199002'], undefined);
  assert.equal(heroSkills['199001'].avatar, '/data/media/heroes/star-traveler.webp');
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
  const axis = await vite.ssrLoadModule('/src/logic/axis.ts');
  const axisStats = computeStats(data, hero, { ...member(hero.id), favorability: 1 }, []);
  const axisEntry = { component: heavy, consume: { 风: 1 }, produce: {} };
  const axisReverse = [axisEntry, { component: heavy, consume: {}, produce: { 风: 1 } }];
  assert.equal(axis.evaluateAxis(axisReverse, axisStats.totals, 100, () => target, {}, {}).valid, false, '前段不能使用后段才产出的印记');
  assert.equal(axis.evaluateAxis([...axisReverse].reverse(), axisStats.totals, 100, () => target, {}, {}).valid, true);
  assert.equal(axis.evaluateAxis([...axisReverse].reverse(), axisStats.totals, 100, () => target, {}, {}).total,
    2 * computeDamage(heavy, axisStats.totals, 100, target, {}).expected);
  assert.equal(resultFor(dragon).damage, baseline.damage, '火属性搭档不作用于风属性主控');
  assert.deepEqual(resultFor(dragon).ctx.marks, baseline.ctx.marks);
  const windField = resultFor('500123');
  assert.ok(windField.damage > baseline.damage);
  // 叠层口径改成「一次触发」后，这里不再等于上限 1500：有贡献且不超过上限即可。
  const windBundle = windField.ctx.bundles.find((b) => b.attributes['53'] !== undefined);
  assert.ok(windBundle && windBundle.attributes['53'] > 0 && windBundle.attributes['53'] <= 1500);
  const pureMark = resultFor('500126');
  assert.equal(pureMark.damage, baseline.damage);
  assert.equal(pureMark.ctx.marks.风, baseline.ctx.marks.风 + 1);
  // 叠层默认只吃第一层：2.5% × 1，而不是 ×6。
  assert.equal(parseBuffText('全队造成的伤害提高2.5%，可叠加6层。').attributes['21'], 250);
  assert.deepEqual(parseMarks('获得1枚木印记与1枚风印记。').produces, { 木: 1, 风: 1 });
  const misa = collectTeamContext(data, [member(hero.id), member('107002')], petMap, heroSkills, 0);
  assert.ok(!misa.bundles.some((b) => b.name.endsWith('被动技能2')));
  // 育树之风：原文「提高4%…上限不超过8%…至多可叠加4层」。旧口径取「上限×4层」=32%，
  // 新口径按一次触发：4% → 400 基点。
  assert.ok(misa.bundles.some((b) => b.name.endsWith('育树之风') && b.attributes['53'] === 400 && b.attributes['55'] === 400));

  const solve = async (pets, component = heavy) => solveTeam({
    data, petMap: pets, heroSkills, hero, mainIndex: 0, target,
    component, requiredMarks: component.requiredMarks, onlyMatched: false, level: 100, grade: 0, beamWidth: 8,
  });
  const out = await solve(petMap);
  assert.equal(new Set(out.team.map((m) => m.heroId)).size, 3);
  assert.ok(out.team.every((m) => m.pet !== dragon));
  const onlyDragon = await solve({ [dragon]: petMap[dragon] });
  assert.ok(onlyDragon.team.every((m) => m.pet === null));

  /* 定弦：没预设的角色必须是 0 档，不能拿主控档位兜底 */
  const graded = await solveTeam({
    data, petMap, heroSkills, hero, mainIndex: 0, target,
    component: heavy, requiredMarks: heavy.requiredMarks, onlyMatched: false,
    level: 100, grade: 5, heroGrades: { '107001': 5 }, beamWidth: 4, passes: 1,
  });
  assert.equal(graded.team[0].grade, 5, '主控按预设 5 档');
  assert.ok(graded.team.every((m, i) => i === 0 || m.grade === 0), '没有预设的队友必须是 0 定弦');
  const sameBuff = collectTeamContext(data, [member(hero.id, '500123'), member('108002', '500123')], petMap, heroSkills, 0);
  assert.equal(sameBuff.bundles.filter((b) => b.name.includes('飞绒风苞')).length, 1);
  const sameMark = collectTeamContext(data, [member(hero.id, '500126'), member('108002', '500126')], petMap, heroSkills, 0);
  assert.equal(sameMark.marks.风, baseline.ctx.marks.风 + 2);
  // 单独约束三名角色，防止另一个有更多产印记技能的队友替代测试中的奇波。
  const limitedData = { ...data, heroes: data.heroes.filter((h) => ['107001', '108002', '111001'].includes(h.id)) };
  const requiredMarks = { 风: 4 }; // 西芙莉雅 1 + 法兰塔 2；还差 1 枚。
  const markNeed = await solveTeam({
    data: limitedData, petMap: { '500126': petMap['500126'] }, heroSkills, hero, mainIndex: 0, target,
    component: { ...heavy, requiredMarks }, requiredMarks, onlyMatched: false, level: 100, grade: 0, beamWidth: 4,
  });
  assert.equal(markNeed.coverage, 1);
  assert.ok(markNeed.team.some((m) => m.pet === '500126'));

  /* 奇波培养：基础与盖因子分开、上限按源脉后的基础计算、因子建议可复核 */
  const buildData = json('pet-builds');
  const soulData = json('soulessence');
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
  const windLow = t_petTeamBuffs('500123', '风', { ...empty, potentials: { '229': 3 } });
  const windHigh = t_petTeamBuffs('500123', '风', { ...empty, potentials: { '229': 9 } });
  assert.ok(windHigh.find((b) => b.title === '飞绒风苞').attributes['53'] > windLow.find((b) => b.title === '飞绒风苞').attributes['53']);

  const flower = buildData.pets['500258'];
  const flowerCrit = t_petTeamBuffs('500258', '木').find((b) => b.title === '芽之息');
  assert.ok(flowerCrit?.structured);
  const flowerBase = pb.computePetPanel(buildData, flower, pb.defaultPetBuild(flower), []).base['7'];
  assert.equal(flowerBase, 2699 + 1820 + 3375, '暴击模板、潜能、源脉按基点相加');
  assert.ok(Math.abs(flowerCrit.attributes['7'] - Math.min(900, 90 + flowerBase / 1000 * 120)) < 1e-6);

  const dragonAlt = t_petTeamBuffs('500766', '风');
  assert.equal(dragonAlt.length, 0);
  const dragonFire = t_petTeamBuffs('500766', '火');
  assert.deepEqual({ ...dragonFire.find((b) => b.title === '龙炎降世').attributes }, { '7': 1600, '8': 3000 });

  const suggestion = rec.recommendPetBuild(buildData, profile, petMap['500123'], heavy, { elements: ['风'], isPartner: true }, empty);
  const picked = pb.selectedFactors(buildData, profile, suggestion);
  assert.ok(picked.length <= 8);
  assert.equal(new Set(picked.map(f => f.name)).size, picked.length, '同名同品质不能出现两次');
  assert.ok(picked.every((f) => f.rarity >= 3), '不应推荐负面因子');
  assert.ok(picked.some((f) => /风|超限|攻击|暴击/.test(f.description)), suggestion);
  const { buildOutputActions } = await vite.ssrLoadModule('/src/logic/outputObjective.ts');
  const { petTechniqueDamage, petOutputPanel } = await vite.ssrLoadModule('/src/logic/petOutput.ts');
  const actions = buildOutputActions([parseSkill(skill, level.description, level.level)]);
  assert.ok(Math.abs(actions.reduce((sum, action) => sum + action.weight, 0) - 1) < 1e-9);
  const alternatives = actions.flatMap(a => a.parts).find(parts => parts.length === 2);
  assert.deepEqual(alternatives.map(d => d.element), ['风', '木']);
  const butterflyHits=petTechniqueDamage(petMap['500185']);
  assert.deepEqual(butterflyHits.map(d => [d.ratio, d.hits, d.element]), [[465.4, 8, '风']]);
  assert.equal(butterflyHits[0].ratio*butterflyHits[0].hits,3723.2);
  assert.equal(petTechniqueDamage(petMap['500751']).length, 0);
  assert.ok(petOutputPanel(buildData, '500185').totals['1'] > 0);

  const markDetails = collectTeamContext(data, [member(hero.id, '500185')], petMap, heroSkills, 0, buildData).markSources;
  const butterflyMark = markDetails.find(s => s.label.endsWith('森彩灵蝶 · 幻惑之风'));
  assert.equal(butterflyMark?.produces['风'], 1);
  assert.match(butterflyMark?.detail ?? '', /为队伍添加1枚风印记/);
  const maxEcho = markDetails.find(s => s.label.endsWith('西芙莉雅 · 余音之痕'));
  assert.match(maxEcho?.detail ?? '', /31\.5%攻击力的风属性伤害/);
  assert.equal(maxEcho?.skillLevel, 12);
  const lowCtx = collectTeamContext(data, [member(hero.id), member('102001')], petMap, heroSkills, 0, buildData, undefined, {
    [hero.id]: { '10700121': 1 }, '102001': { '10200112': 1 },
  });
  const lowEcho = lowCtx.markSources.find(s => s.label.endsWith('西芙莉雅 · 余音之痕'));
  assert.equal(lowEcho?.skillLevel, 1);
  assert.match(lowEcho?.detail ?? '', /15%攻击力的风属性伤害/);
  assert.deepEqual(lowEcho?.produces, { 木: 1 });
  const lowLily = lowCtx.markSources.find(s => s.label.endsWith('莉莉 · 不屈之心'));
  assert.equal(lowLily?.skillLevel, 1);
  assert.match(lowLily?.detail ?? '', /200%攻击力的风属性伤害/);
  assert.equal(lowCtx.bundles.find(b => b.name.endsWith('莉莉 · 不屈之心'))?.attributes['53'], 2000);

  /* 灵子：面板、自身技能、团队技能 */
  const souls = await vite.ssrLoadModule('/src/logic/soulessence.ts');
  const fate = soulData.items['10021']; // 修行中：暴伤副属性
  const fateAttrs = souls.soulSelfAttributes(fate, { id: '10021', level: 100, star: 5 });
  assert.equal(fateAttrs['1'], 650, '灵子 100 级基础攻击');
  assert.equal(fateAttrs['8'], 5000, '灵子 100 级暴击伤害副属性');
  const dance = soulData.items['10122']; // 花之舞：自身超限强度 +40%、超限会心 +13%×3
  const danceAttrs = souls.soulSelfAttributes(dance, { id: '10122', level: 100, star: 5 });
  assert.equal(danceAttrs['1229'], 4000);
  assert.equal(danceAttrs['231'], 3900);
  const call = soulData.items['10032']; // 唤灵：全队攻击 +26%
  assert.equal(souls.soulTeamContribution(call, { id: '10032', level: 100, star: 5 }, {}).attributes['1001'], 2600);
  const heat = soulData.items['10196']; // 热火朝天：每种印记 +6.4%
  assert.deepEqual(souls.soulTeamContribution(heat, { id: '10196', level: 100, star: 5 }, {}).attributes, {}, '没有获得印记不触发热火朝天');
  assert.equal(souls.soulTeamContribution(heat, { id: '10196', level: 100, star: 5 }, { 风: 1 }).attributes['1001'], 640);
  assert.deepEqual(souls.soulDynamicTeam(heat, { 风: 2, 木: 1 }), { '1001': 640 }, '热火朝天：基础 6.4% + 第二种印记再 6.4%');

  // 职业不符：自身技能与团队效果都不生效，只剩基础 + 副属性
  const danceMismatched = souls.soulSelfAttributes(dance, { id: '10122', level: 100, star: 5 }, false);
  assert.equal(danceMismatched['1229'], undefined, '职业不符：自身技能不生效');
  assert.equal(danceMismatched['231'], undefined, '职业不符：自身技能不生效');
  assert.ok(danceMismatched['5'] > 0, '职业不符：基础生命仍生效');
  assert.equal(souls.soulTeamContribution(call, { id: '10032', level: 100, star: 5 }, {}, false).attributes['1001'], undefined);

  // 唤灵是赋予，只对赋予角色生效（108002 璐璐卡）
  const soulCtx = collectTeamContext(data, [{ ...member('108002'), soul: { id: '10032', level: 100, star: 5 } }], petMap, heroSkills, 0, buildData, soulData);
  const soulBuff = soulCtx.bundles.find((b) => b.name.includes('灵子 唤灵'));
  assert.equal(soulBuff?.attributes['1001'], 2600);
  const soulWrong = collectTeamContext(data, [{ ...member(hero.id), soul: { id: '10032', level: 100, star: 5 } }], petMap, heroSkills, 0, buildData, soulData);
  assert.ok(!soulWrong.bundles.some((b) => b.name.includes('灵子 唤灵')), '职业不符的灵子不提供团队效果');

  /* 条件触发可行性：一梦千约要求携带者造成暗属性伤害，莉莉（只有风）触发不了，兰香子（冰、暗）可以 */
  const mood = (heroId) => collectTeamContext(data, [{ ...member(heroId), soul: { id: '10083', level: 100, star: 5 } }], petMap, heroSkills, 0, buildData, soulData);
  assert.ok(!mood('102001').bundles.some((b) => b.name.includes('灵子 一梦千约')), '莉莉打不出暗属性伤害，一梦千约不该计入');
  const shannonMood = mood('101014').bundles.find((b) => b.name.includes('灵子 一梦千约'));
  assert.ok(shannonMood && shannonMood.attributes['1001'] > 0, '兰香子能触发暗属性，一梦千约应该计入');
  const withSoul = computeStats(data, hero, { ...member(hero.id), favorability: 1, soul: { id: '10021', level: 100, star: 5 } }, [], soulData);
  const noSoul = computeStats(data, hero, { ...member(hero.id), favorability: 1 }, [], soulData);
  assert.ok(withSoul.totals['1'] > noSoul.totals['1'], '灵子基础攻击进入面板');

  /* 套装 4 件的「自身」描述也要进面板/乘区（此前只读结构化 2 件属性） */
  const longkong = data.equipment.filter((e) => e.slot >= 2 && e.set?.name === '长空协奏');
  const lcEquip = [null, null, null, null, null];
  for (const e of longkong) lcEquip[e.slot - 1] = { id: e.id, level: e.maxLevel, star: e.maxStar, quality: e.quality.length };
  const lcStats = computeStats(data, hero, { level: 100, favorability: 1, grade: 0, equipment: lcEquip }, [], soulData);
  // 4 件写「8%，可叠 3 层」：叠层默认只吃第一层，所以是 +8 而不是 +24。
  assert.equal(lcStats.selfMods.overloadDamage, 8, '长空协奏 4 件：超限伤害 +8%（一层）');
  assert.ok(lcStats.bundles.some((b) => b.name.includes('长空协奏 2件') && b.attributes['2229'] === 120));

  const profileScope = { elements: ['风', '木'], isPartner: true };
  const samplePets = Object.fromEntries(['500185', '500751', '500537', '500260', '500125'].map(id => [id, petMap[id]]));
  const suggestions = (isPartner) => Object.fromEntries(Object.entries(samplePets).map(([id, pet]) => [id,
    rec.recommendPetBuild(buildData, buildData.pets[id], pet, heavy, { ...profileScope, isPartner }, undefined, false, actions),
  ]));
  const partner = suggestions(true), teammate = suggestions(false);
  const combinedInput = {
    data: limitedData, petMap: samplePets, petBuildData: buildData, petSuggestions: [partner, teammate, teammate],
    heroSkills, hero, mainIndex: 0, target, component: heavy, output: { actions, enemyElements: ['风'] },
    onlyMatched: false, level: 100, grade: 0, beamWidth: 5,
  };
  const beforeRefine = await solveTeam({ ...combinedInput, refinePets: 0 });
  const afterRefine = await solveTeam({ ...combinedInput, refinePets: 3 });
  assert.ok(afterRefine.score >= beforeRefine.score, '联合复搜不应让结果变差');
  assert.ok(afterRefine.evaluated > beforeRefine.evaluated);
  assert.equal(afterRefine.score, afterRefine.heroScore + afterRefine.petScore);
  const butterfly = await solveTeam({ ...combinedInput, petMap: { '500185': petMap['500185'] }, refinePets: 0 });
  assert.ok(butterfly.petScore > 0, '森彩灵蝶的特技直伤参与综合评分');
  const single = await solveTeam({ ...combinedInput, petMap: { '500185': petMap['500185'] }, output: undefined, refinePets: 0 });
  assert.equal(single.petScore, 0, '单段对照不混入奇波自己的输出');
  const openingAxis = await solveTeam({ ...combinedInput,
    output: undefined, axis: [{ component: heavy, consume: {}, produce: {} }], axisEnemyElements: ['风'],
    petMap: { '500185': petMap['500185'] }, refinePets: 0,
  });
  assert.equal(openingAxis.team[0].pet, '500185', '有直伤的奇波可以凭轴首特技参与排名');
  assert.ok(openingAxis.petScore > 0, '输出轴模式必须计入奇波特技');
  assert.equal(openingAxis.score, openingAxis.heroScore + openingAxis.petScore);
  const soulTeamOut = await solveTeam({ ...combinedInput, soulData, refinePets: 0 });
  assert.ok(soulTeamOut.team[0].soul?.id, '主控会带一件灵子');
  for (const m of soulTeamOut.team) {
    const weapon = m.equipment[0] && data.equipment.find((e) => e.id === m.equipment[0].id);
    if (!weapon) continue;
    const heroData = data.heroes.find((h) => h.id === m.heroId);
    if (!heroData || !["3", "5"].includes(heroData.profession)) continue; // 辅助优先能量/攻击，不强求元素
    const elemMain = weapon.main.find((x) => /属性伤害增幅/.test(x.name));
    if (!elemMain) continue;
    const el = /^([火风地木冰水雷光暗])/.exec(elemMain.name)?.[1];
    const own = heroSkills[m.heroId]?.tags ?? [];
    assert.ok(!el || own.includes(el), `${heroSkills[m.heroId]?.name} 的武器元素应与自身一致`);
  }
  assert.ok(afterRefine.team.every(m => m.pet && m.petBuild && m.equipment.every(Boolean)));
  console.log(`组队回归通过 · 单段 ${out.score} · 综合 ${afterRefine.score.toFixed(2)}（主控 ${afterRefine.heroScore.toFixed(2)} + 奇波 ${afterRefine.petScore.toFixed(2)}）`);
} finally {
  await vite.close();
}
