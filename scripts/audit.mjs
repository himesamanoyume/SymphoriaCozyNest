import { readFileSync } from 'node:fs';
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
  const opts = { elements: ['风'], isPartner: true };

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
      const out = sol.solveTeam({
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
  for (const [id, pet] of Object.entries(petMap)) for (const s of pet.skills) {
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
  push('未建模效果分类', false, JSON.stringify(kinds));

  const badMarks = [];
  for (const [id, p] of Object.entries(petMap)) for (const s of p.skills) {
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
  const S = 500 + 5 * target.level;
  const expectedDef = S / (S + 720);
  push('防御乘区', Math.abs(r.breakdown.defense - expectedDef) < 1e-9, `${r.breakdown.defense.toFixed(6)} vs ${expectedDef.toFixed(6)}`);
  const crit = Math.max(1, naked.totals['8'] / 1e4);
  push('暴击乘区', Math.abs(r.breakdown.crit - crit) < 1e-6, `${r.breakdown.crit} vs ${crit}`);

  /* ---------- 4. 奇波面板抽查 ---------- */
  const profile = builds.pets['500123'];
  const panel = pb.computePetPanel(builds, profile, pb.defaultPetBuild(profile), []);
  const pulseHp = profile.pulse?.['2005'] ?? 0;
  push('奇波六维等级表 + 源脉', Math.abs(panel.base['5'] - 9750.3693 - pulseHp) < 0.01, `${panel.base['5']} = 9750.3693 + 源脉 ${pulseHp}`);
  const factor = builds.factors.find((f) => f.name === '执著·卓越');
  const withFactor = pb.computePetPanel(builds, profile, pb.defaultPetBuild(profile), [factor]);
  push('静态因子作用到面板', Math.abs(withFactor.total['229'] - panel.base['229'] - 300) < 1e-6, `${withFactor.total['229']} vs ${panel.base['229']}+300`);

  // 森彩灵蝶：源脉 + 因子后应达到 27% 档
  const sen = builds.pets['500185'];
  const senBuild = rec.recommendPetBuild(builds, sen, petMap['500185'], parsed.damage.find((d) => d.name === '重击'), { elements: ['风', '木'], isPartner: true }, undefined, false);
  const senBuff = team.petTeamBuffs(petMap['500185'], { elements: ['风', '木'], isPartner: true }, { data: builds, profile: sen, build: senBuild }).find((b) => b.title === '幻惑之风');
  push('森彩灵蝶 27% 档', senBuff?.attributes['1229'] === 2700, `面板总值 ${pb.computePetPanel(builds, sen, senBuild).total['229']} → ${senBuff?.attributes['1229']}`);
  const markCtx = sol.collectTeamContext(data, [member(heavyHero.id, '500185')], petMap, heroSkills, 0, builds);
  push('奇波技能印记计入', markCtx.marks.风 >= 1 && markCtx.markSources.some((s) => s.label.includes('森彩灵蝶')), `风 ${markCtx.marks.风}；来源 ${markCtx.markSources.map((s) => s.label).join('、')}`);

  console.table(rows);
  console.log(`\n${rows.filter((r) => r.ok).length}/${rows.length} 项通过`);
} finally { await vite.close(); }
