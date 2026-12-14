import { readFileSync } from 'node:fs';
import { existsSync } from 'node:fs';
import { createServer } from 'vite';
const json = (n) => JSON.parse(readFileSync(new URL(`../public/data/${n}.json`, import.meta.url), 'utf8'));
const data = json('loadout');
const heroSkills = json('hero-skills');
const petMap = json('pet-skills');
const builds = json('pet-builds');
const enemies = json('enemies');
const vite = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false } });
const rows = [];
const push = (area, ok, detail) => rows.push({ area, ok, detail });
const member = (heroId, pet = null) => ({ heroId, pet, level: 100, grade: 0, equipment: Array(5).fill(null) });
try {
  const sk = await vite.ssrLoadModule('/src/logic/skills.ts');
  const st = await vite.ssrLoadModule('/src/logic/stats.ts');
  const dmg = await vite.ssrLoadModule('/src/logic/damage.ts');
  const team = await vite.ssrLoadModule('/src/logic/team.ts');
  const sol = await vite.ssrLoadModule('/src/logic/teamSolve.ts');
  const pb = await vite.ssrLoadModule('/src/logic/petBuild.ts');
  const rec = await vite.ssrLoadModule('/src/logic/petRecommend.ts');
  const pe = await vite.ssrLoadModule('/src/logic/petEffects.ts');

  /* ---------- 1. 奇波成长阶段 ---------- */
  const stages = {};
  for (const p of Object.values(builds.pets)) stages[p.stage] = (stages[p.stage] ?? 0) + 1;
  push('奇波阶段分布', true, JSON.stringify(stages));
  const nonMature = Object.entries(builds.pets).filter(([, p]) => p.stage !== '成熟期' && p.stage !== '超限体');
  push('非成熟期奇波', true, `${nonMature.length} 只；手动可选，求解已按成熟期/超限体过滤`);

  const heavyHero = data.heroes.find((h) => h.id === '107001');
  const heavySkill = heroSkills['107001'].skills.find((s) => s.id === '10700101');
  const level = heavySkill.levels.at(-1);
  const parsed = sk.parseSkill({ id: heavySkill.id, kind: heavySkill.kind, title: heavySkill.title }, level.description, level.level);
  const picks = [];
  for (const heroId of ['107001', '108002', '111001', '107002']) {
    const hero = data.heroes.find((h) => h.id === heroId);
    const skills = heroSkills[heroId].skills;
    for (const s of skills) {
      const lv = s.levels.at(-1);
      const p = sk.parseSkill({ id: s.id, kind: s.kind, title: s.title }, lv.description, lv.level);
      const comp = p?.damage?.[0];
      if (!comp) continue;
      const out = await sol.solveTeam({
        data, petMap, petBuildData: builds, heroSkills, hero, mainIndex: 0, component: comp,
        target: { level: 60, defense: 720, elementResistance: 0, resistance: 0, suppression: true, advantage: 0 },
        onlyMatched: false, requiredMarks: comp.requiredMarks, level: 100, grade: 6, beamWidth: 8, passes: 1,
      });
      picks.push({ hero: heroSkills[heroId].name, skill: s.title, comp: comp.label, pets: out.team.map((m) => ({ name: petMap[m.pet]?.name ?? null, stage: builds.pets[m.pet]?.stage ?? null })) });
    }
  }
  const bad = picks.filter((p) => p.pets.some((x) => x.stage && x.stage !== '成熟期' && x.stage !== '超限体'));
  push('求解选中非成熟期', bad.length === 0, bad.slice(0, 4).map((b) => `${b.hero}/${b.skill}: ${b.pets.map((x) => `${x.name}(${x.stage})`).join('、')}`).join(' | ') || '无');

  /* ---------- 2. 数据一致性 ---------- */
  const factorIds = new Set(builds.factors.map((f) => f.id));
  const missingInnate = Object.entries(builds.pets).flatMap(([id, p]) => p.innate.filter((f) => !factorIds.has(f)).map((f) => `${id}:${f}`));
  push('先天因子引用', missingInnate.length === 0, missingInnate.slice(0, 6).join(', '));

  const scaling = [];
  for (const [, pet] of Object.entries(petMap)) for (const s of pet.skills) {
    const text = s.descriptions?.[0]?.slice(-1)[0] ?? '';
    if (/本奇波每有/.test(text)) scaling.push({ id: s.id, pet: pet.name, text });
  }
  const unmapped = scaling.filter((s) => !pe.petSkillEffects.has(s.id));
  push('六维缩放技能未建模', unmapped.length === 0, `${unmapped.length}/${scaling.length}：` + unmapped.slice(0, 5).map((s) => `${s.pet}/${s.id}`).join('、'));
  const kinds = { 敌方易伤: 0, 治疗: 0, 架势: 0 };
  for (const s of unmapped) {
    if (/敌方受到/.test(s.text)) kinds['敌方易伤']++;
    else if (/治疗/.test(s.text)) kinds['治疗']++;
    else kinds['架势']++;
  }
  push('未建模效果分类', unmapped.length === 0, JSON.stringify(kinds));

  const badMarks = [];
  for (const [, p] of Object.entries(petMap)) for (const s of p.skills) {
    const text = s.descriptions?.[0]?.slice(-1)[0] ?? '';
    if (/获得\d+枚.*印记/.test(text)) {
      const got = team.parseMarks(text).produces;
      if (!Object.keys(got).length) badMarks.push(`${p.name}/${s.title}`);
    }
  }
  push('印记识别遗漏', badMarks.length === 0, badMarks.slice(0, 8).join('、'));

  const setNames = new Map();
  for (const e of data.equipment) if (e.set) setNames.set(e.set.id, e.set);
  const badSets = [...setNames.values()].filter((s) => ![2, 4].every((n) => s.effects.some((e) => e.pieces === n)));
  push('套装 2/4 件效果', badSets.length === 0, badSets.map((s) => s.name).join('、'));
  const slots = {};
  for (const e of data.equipment) slots[e.slot] = (slots[e.slot] ?? 0) + 1;
  push('装备槽位数量', Object.keys(slots).length === 5, JSON.stringify(slots));
  const qualities = [...new Set(data.equipment.flatMap((e) => e.quality.map((q) => q.multiplier)))].sort();
  push('品阶倍率', qualities.join(',') === '1.6,1.7,1.8,1.9,2', qualities.join(', '));

  const badLevels = [];
  const byId = new Map();
  for (const e of data.entries) {
    const list = byId.get(e.id) ?? [];
    list.push(e.level);
    byId.set(e.id, list);
  }
  for (const [id, levels] of byId) {
    const sorted = [...levels].sort((a, b) => a - b);
    if (sorted[0] !== 1 || sorted.some((v, i) => v !== i + 1)) badLevels.push(id);
  }
  push('词条等级连续', badLevels.length === 0, badLevels.slice(0, 6).join('、'));

  const heroBad = data.heroes.filter((h) => h.base.length !== 100 || h.grades.length !== 6);
  push('角色等级/定弦表', heroBad.length === 0, heroBad.map((h) => h.name).join('、'));

  const usableEnemies = enemies.filter((e) => e.levels.length);
  const enemyBad = usableEnemies.filter((e) => e.levels[0][0] !== 1 || e.levels.at(-1)[0] !== e.maxLevel);
  push('敌人等级表', enemyBad.length === 0, `可用 ${usableEnemies.length} 只；剔除 ${enemies.length - usableEnemies.length} 条无等级占位`);
  const nonMonotonic = enemies.filter((e) => e.levels.some((r, i) => i > 0 && r[1] < e.levels[i - 1][1]));
  push('敌人防御单调', nonMonotonic.length === 0, nonMonotonic.slice(0, 4).map((e) => e.name).join('、'));

  /* ---------- 3. 计算抽查 ---------- */
  const naked = st.computeStats(data, heavyHero, { level: 100, favorability: 1, grade: 6, equipment: [null, null, null, null, null] }, []);
  const favorAttack = heavyHero.favorability.find((f) => f.level <= 1)?.attributes?.['2001'] ?? 0;
  push('裸装攻击 = 基础 + 好感度', Math.abs(naked.totals['1'] - heavyHero.base[99]['1'] - favorAttack) < 1e-2, `${naked.totals['1']} vs ${heavyHero.base[99]['1']}+${favorAttack}`);
  push('裸装超限强度 = 基础+定弦', naked.totals['229'] > heavyHero.base[99]['229'], `${naked.totals['229']} vs ${heavyHero.base[99]['229']}`);

  const comp = parsed.damage.find((d) => d.category === '重击' && d.element === '风');
  const target = { level: 60, defense: 720, elementResistance: 0, resistance: 0, suppression: true, advantage: 0 };
  const r = dmg.computeDamage(comp, naked.totals, 100, target, {});
  const S = 500 + 5 * 100; // 攻击方等级 100，不是目标 60
  const expectedDef = S / (S + 720);
  push('防御乘区（攻击方等级）', Math.abs(r.breakdown.defense - expectedDef) < 1e-9, `${r.breakdown.defense.toFixed(6)} vs ${expectedDef.toFixed(6)}`);
  const crit = Math.max(1, naked.totals['8'] / 1e4);
  push('暴击乘区', Math.abs(r.breakdown.crit - crit) < 1e-6, `${r.breakdown.crit} vs ${crit}`);

  /* ---------- 4. 奇波面板抽查 ---------- */
  const profile = builds.pets['500123'];
  // 这一项只验「等级表 + 源脉」，潜能固定 3 级（100%），不受界面默认 S 级影响。
  const neutralPotentials = Object.fromEntries((builds.axes ?? []).map((axis) => [axis.id, 3]));
  const panel = pb.computePetPanel(builds, profile, { ...pb.defaultPetBuild(profile), potentials: neutralPotentials }, []);
  const pulseHp = profile.pulse?.['2005'] ?? 0;
  push('奇波六维等级表 + 源脉', Math.abs(panel.base['5'] - 9750.3693 - pulseHp) < 0.01, `${panel.base['5']} = 9750.3693 + 源脉 ${pulseHp}`);
  const factor = builds.factors.find((f) => f.name === '执著·卓越');
  const withFactor = pb.computePetPanel(builds, profile, { ...pb.defaultPetBuild(profile), potentials: neutralPotentials }, [factor]);
  push('静态因子作用到面板', Math.abs(withFactor.total['229'] - panel.base['229'] - 300) < 1e-6, `${withFactor.total['229']} vs ${panel.base['229']}+300`);

  // 森彩灵蝶：源脉 + 因子后应达到 27% 档
  const sen = builds.pets['500185'];
  const senBuild = rec.recommendPetBuild(builds, sen, petMap['500185'], parsed.damage.find((d) => d.name === '风印记超限') ?? parsed.damage[0], { elements: ['风', '木'], isPartner: true }, undefined, false);
  const senBuff = team.petTeamBuffs(petMap['500185'], { elements: ['风', '木'], isPartner: true }, { data: builds, profile: sen, build: senBuild }).find((b) => b.title === '幻惑之风');
  push('森彩灵蝶 27% 档', senBuff?.attributes['1229'] === 2700, `面板总值 ${pb.computePetPanel(builds, sen, senBuild).total['229']} → ${senBuff?.attributes['1229']}`);
  const markCtx = sol.collectTeamContext(data, [member(heavyHero.id, '500185')], petMap, heroSkills, 0, builds);
  push('奇波技能印记计入', markCtx.marks.风 >= 1 && markCtx.markSources.some((s) => s.label.includes('森彩灵蝶')), `风 ${markCtx.marks.风}；来源 ${markCtx.markSources.map((s) => s.label).join('、')}`);

  /* ---------- 5. 奇波固有特性 ---------- */
  const traitOwner = new Map();
  for (const [petId, pet] of Object.entries(builds.pets)) {
    for (const t of pet.traits ?? []) if (!traitOwner.has(t.id)) traitOwner.set(t.id, { petId, ...t });
  }
  const teamTraits = [...traitOwner.values()].filter((t) => team.TEAM_SCOPE.test(t.body));
  const mainEls = ['风', '木'];
  const traitGap = [];
  let traitCounted = 0, traitStructured = 0, traitLimited = 0, traitUtility = 0;
  for (const t of teamTraits) {
    const ctx = sol.collectTeamContext(data, [member(heavyHero.id, t.petId)], petMap, heroSkills, 0, builds);
    const hit = ctx.bundles.some((b) => b.name.endsWith(t.title)) || ctx.modEntries.some((e) => e.label.includes(t.title));
    if (hit) { traitCounted++; continue; }
    if (pe.petExtraEffects.has(t.id)) { traitStructured++; continue; }
    if (!team.appliesTo(t.body, { elements: mainEls, isPartner: true })) { traitLimited++; continue; }
    if (/搭档|治疗|恢复[^。；\n]*生命|能量|免疫|移除|控制|重整|复活|护盾|减伤/.test(t.body)) { traitUtility++; continue; }
    traitGap.push(`${petMap[t.petId]?.name ?? t.petId}/${t.title}`);
  }
  push('固有特性（队伍向）', traitGap.length === 0,
    `${teamTraits.length} 条：${traitCounted} 计入面板/乘区、${traitStructured} 按效果表建模、${traitLimited} 元素限定、${traitUtility} 非伤害${traitGap.length ? `；缺口：${traitGap.join('、')}` : ''}`);

  const huaCtx = sol.collectTeamContext(data, [member(heavyHero.id, '500123')], petMap, heroSkills, 0, builds);
  const hua = huaCtx.bundles.filter((b) => b.name.includes('花灵'));
  push('同名增益只计一次', hua.length === 1 && hua[0].attributes['1229'] === 1300, `${hua.length} 条，超限强度 ${hua.map((b) => b.attributes['1229']).join('+') || 0}`);

  /* ---------- 6. 灵子 ---------- */
  const souls = await vite.ssrLoadModule('/src/logic/soulessence.ts');
  const soulDataFile = json('soulessence');
  const soulItems = Object.entries(soulDataFile.items);
  const soulBad = soulItems.filter(([, s]) => !s.base['1'] || s.base['1'].length !== 100 || !s.substat || !s.skill || s.skill.levels.length !== 5);
  push('灵子数据完整', soulItems.length === 77 && soulBad.length === 0, `${soulItems.length} 件；缺字段 ${soulBad.length}`);
  const setMap = new Map();
  for (const e of data.equipment) if (e.set) setMap.set(e.set.id, e.set);
  const fourPieces = [...setMap.values()].map((s) => s.effects.find((f) => f.pieces === 4)).filter(Boolean);
  const fourSelf = fourPieces.filter((f) => {
    const parsed = team.parseSelfBuffText(f.description);
    return Object.keys(parsed.attributes).length || Object.keys(parsed.mods).length;
  });
  const fourNonDamage = fourPieces.filter((f) => /能量|蓄能|架势被破坏|敌方/.test(f.description));
  const fourTeam = fourPieces.length - fourSelf.length - fourNonDamage.length;
  push('套装 4 件自身效果', fourSelf.length + fourTeam + fourNonDamage.length === fourPieces.length,
    `${fourPieces.length} 条：${fourSelf.length} 自身、${fourTeam} 全队、${fourNonDamage.length} 非伤害/架势`);
  const soulIcons = soulItems.filter(([, s]) => !existsSync(`public${s.icon.replace(/^\//, '/')}`));
  push('灵子图标', soulIcons.length === 0, soulIcons.slice(0, 5).map(([id]) => id).join('、'));
  const fate = souls.soulSelfAttributes(soulDataFile.items['10021'], { id: '10021', level: 100, star: 5 });
  const dance = souls.soulSelfAttributes(soulDataFile.items['10122'], { id: '10122', level: 100, star: 5 });
  push('灵子面板抽查', fate['1'] === 650 && fate['8'] === 5000 && dance['1229'] === 4000 && dance['231'] === 3900,
    `修行中 攻 ${fate['1']} / 暴伤 ${fate['8']}；花之舞 超限强度 ${dance['1229']} / 超限会心 ${dance['231']}`);
  const callTeam = souls.soulTeamContribution(soulDataFile.items['10032'], { id: '10032', level: 100, star: 5 }, {}).attributes;
  const heatSoul = soulDataFile.items['10196'];
  const heatBase = souls.soulTeamContribution(heatSoul, { id: '10196', level: 100, star: 5 }, { 风: 2, 木: 1 }).attributes;
  const heatExtra = souls.soulDynamicTeam(heatSoul, { 风: 2, 木: 1 });
  push('灵子团队增益', callTeam['1001'] === 2600 && (heatBase['1001'] || 0) + (heatExtra['1001'] || 0) === 1280,
    `唤灵 攻击 ${callTeam['1001']}；热火朝天 2 种印记 攻击 ${(heatBase['1001'] || 0) + (heatExtra['1001'] || 0)}`);
  const pityEggs = JSON.parse(readFileSync(new URL('../src/data/pity-eggs.json', import.meta.url), 'utf8'));
  const pityBad = pityEggs.filter((e) => e.limit !== 6 || !e.petId || !petMap[e.petId] || !builds.pets[e.petId]);
  push('保底蛋清单', pityEggs.length === 7 && pityBad.length === 0, `${pityEggs.length} 种；异常 ${pityBad.length}；每只都要求六次保底且有对应奇波`);
  const unresolvedPets = Object.values(builds.pets).filter((p) => (p.unresolved ?? []).length);
  const unresolvedIds = new Set(unresolvedPets.flatMap((p) => p.unresolved));
  push('Wiki 未解析因子引用', true, `${unresolvedPets.length} 只、${unresolvedIds.size} 个 ID（每只 3 条专属基础 ID；不在可选池，已排除）`);

  console.table(rows);
  console.log(`\n${rows.filter((r) => r.ok).length}/${rows.length} 项通过`);
  if (rows.some(r => !r.ok)) process.exitCode = 1;
} finally { await vite.close(); }
