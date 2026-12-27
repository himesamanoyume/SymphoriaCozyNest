/** node node_modules/vite-node/vite-node.mjs scripts/audit-combat.ts [--details]
 * 统计计算路径，而不是统计关键词命中。未迁移不等于无效，部分覆盖不等于实测通过。
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { ruleEvidence } from './client/rule-evidence';
import { referenceGap } from '../src/combat/engine/actionEvidence';
import { probePets, probeLoadout } from './client/execution-coverage';
import { probeGrades } from './client/grade-execution';
import { probeActions } from './client/action-execution';
import { probeRotation, type Catalog } from './client/rotation-execution';
import { probeAssembly } from './client/loadout-coverage';
import { probeAbyss } from './client/abyss-execution';
import { coverageReport } from './client/coverage-report';
import { checkSupportMarks } from './client/check-support-marks';
import { preparedSkillIds } from '../src/combat/rules/preparedSkills';
import { checkPreparedSkills } from './client/prepared-evidence';
import { checkSupportGrades } from './client/support-grade-evidence';
import type { ParsedSkill } from '../src/logic/skills';
import manifest from '../src/data/combat-manifest.json';
import { propertyProfiles } from '../src/data/combatRules';
import { argv } from 'node:process';
import process from 'node:process';
import { normalizeHeroRoster, normalizeHeroSkills } from '../src/logic/loadout';
import { buildSegments, mergeSegments, type HeroSegmentBundle } from '../src/logic/heroSegments';
import { parseSkill } from '../src/logic/skills';
import { compileHealing } from '../src/combat/formulas/healing';
import { passiveHealIds, recoveryBoostIds } from '../src/combat/formulas/petRecovery';
import { AXIS_AFFIXES, AXIS_SETS, AXIS_SOULS, compileAxisEffects } from '../src/combat/rules/axisEffects';
import { petExtraEffects, petSkillEffects } from '../src/logic/petEffects';
import { techniqueFactorIds } from '../src/combat/rules/petFactors';
import { criticalRules, permanentTeamSoul, staticSouls } from '../src/combat/rules/gear';
import { supportGearIds } from '../src/combat/rules/supportGear';
import { targetSet } from '../src/combat/rules/equipment';
import { petOpeningIds } from '../src/combat/rules/petOpening';
import { techniqueParts } from '../src/combat/rules/petHits';
import { petProgram, petPrograms } from '../src/combat/rules/petProgram';
import { petConditionIds } from '../src/combat/rules/petConditions';
import { conditionalRecovery, petRecovery } from '../src/combat/formulas/petRecovery';
import { petStates } from '../src/combat/rules/petStates';
import { petAttackDown } from '../src/combat/formulas/petAttackDown';
import { afterHitTraits } from '../src/combat/formulas/petAfterHit';
import { petAilmentIds, petProcIds } from '../src/combat/rules/petSecondary';
import { mainSkillProgram } from '../src/combat/rules/mainSkills';
import { permanentPenaltyIds, type PetBuildData } from '../src/logic/petBuild';
import { petTechniqueCasts, type PetSkillsMap } from '../src/logic/team';
import { petPayment } from '../src/combat/rules/petPayment';
import type { SoulessenceData } from '../src/logic/soulessence';

const read = (name: string) => JSON.parse(readFileSync(`public/data/${name}.json`, 'utf8'));
const loadout = normalizeHeroRoster(read('loadout'));
const heroes = normalizeHeroSkills(read('hero-skills'));
const pets: PetSkillsMap = read('pet-skills');
const builds: PetBuildData = read('pet-builds');
const souls: SoulessenceData = read('soulessence');
const bundle: HeroSegmentBundle = {
  local: read('hero-damage-local'), attrs: read('hero-element-attrs'), tree: read('hero-skill-tree'),
  names: read('hero-element-names'), formulas: read('hero-formulas'),
};
const compiled = new Map<string, Pick<ParsedSkill, 'damage' | 'heal'>>();
const problems: string[] = [];
const review: string[] = [];
const byAction = new Map<string, number[]>();
function track(kind: string, key: string, tag: string, level: number) {
  const label = `${kind} ${key} ${tag}`;
  const levels = byAction.get(label) ?? [];
  levels.push(level);
  byAction.set(label, levels);
}
let levels = 0, references = 0, marks = 0, fallback = 0, heals = 0, linkedHeals = 0;
const hitEvidence = { windows: 0, contacts: 0, label: 0, ratio: 0, description: 0 };
for (const [id, hero] of Object.entries(heroes)) for (const skill of hero.skills) for (const row of skill.levels) {
  levels++;
  const text = parseSkill(skill, row.description, row.level);
  const segments = buildSegments(id, skill.id, row.level, text, bundle, hero.name);
  const damage = mergeSegments(text, segments, bundle);
  const key = `${hero.name}/${skill.id}@${row.level}`;
  if (skill.id === '10700301') {
    for (const el of [107003042, 107003154, 107003125, 107003423]) {
      if (bundle.formulas?.overrides[`10700310:${row.level}:${el}`]?.params[19] !== 1000) problems.push(`${key} 阿比第三型四定弦参数变化 ${el}`);
    }
  }
  if (skill.id === '10700201') {
    const reduction = Number(/「荆棘」效果，使敌方防御力降低([\d.]+)%/.exec(row.description)?.[1]);
    for (const owner of ['10700204', '10700210']) for (const el of [107002294, 107002297]) {
      const amount = bundle.formulas?.overrides[`${owner}:${row.level}:${el}`]?.params[1];
      if (amount !== -100 * reduction) problems.push(`${key} 荆棘减防与客户端不符 ${owner}/${el}`);
    }
  }
  const healing = compileHealing(text, bundle.formulas);
  compiled.set(`skill:${skill.id}:${row.level}`, { damage, heal: healing });
  for (const heal of healing) {
    heals++;
    if (heal.evidence) linkedHeals++;
    if (!(heal.ratio > 0) || !heal.ticks || !Number.isInteger(heal.ticks)) problems.push(`${key} 治疗参数无效 ${heal.key}`);
  }
  if (new Set(damage.map(d => d.key)).size !== damage.length) problems.push(`${key} 重复组件键`);
  for (const d of damage) {
    if (d.native && (!d.formula || d.ratio <= 0 || !d.nativeElementId)) problems.push(`${key} ${d.key} 原生攻击缺少有效公式`);
    if (d.hitEvidence) hitEvidence[d.hitEvidence]++;
    if (d.legacyKey && damage.some(other => other.key === d.legacyKey)) problems.push(`${key} 兼容键冲突 ${d.legacyKey}`);
    if (d.block && d.tag === '星结合击' && d.nativeAction !== '星结合击') problems.push(`${key} 合击混入其他动作 ${d.key}`);
    if (d.native && d.hits > 1 && !d.hitEvidence) problems.push(`${key} ${d.key} 多击没有次数依据`);
    if (d.reference) {
      references++;
      const sum = referenceGap(d, damage);
      if (sum !== undefined) {
        review.push(`${key} ${d.key} ${d.name} 正文 ${d.ratio} 子段 ${sum.toFixed(2)}`);
        track('合计差异', d.key, d.tag ?? d.category, row.level);
      }
    } else if (!d.native && !d.nativeHits && !d.mark && !d.markParent) {
      fallback++;
      track('正文回退', d.key, d.tag ?? d.category, row.level);
      if (argv.includes('--details')) console.log(`正文回退 ${key} ${d.key} ${d.name}`);
    }
  }
  for (const d of text.damage.filter(d => d.key.includes(':mark:'))) {
    marks++;
    if (!damage.includes(d)) problems.push(`${key} ${d.key} 印记段被替换`);
  }
}
const transfers = checkPreparedSkills(heroes);
problems.push(...transfers.problems);
console.log(`支援交接按来源 ID 核对 ${preparedSkillIds.size} 招、${transfers.rows} 档，差异 ${transfers.problems.length}；不含单独核算的派生、定弦与装备`);
const grades = checkSupportGrades(loadout.heroes, heroes);
problems.push(...grades.problems);
console.log(`支援独立定弦交接 ${grades.rows} 条，差异 ${grades.problems.length}；不含替换技能数值、个人增益和其他专属机制`);
const support = checkSupportMarks(heroes, bundle);
problems.push(...support.problems);
console.log(`支援与主控单次产印 ${support.skills} 招、${support.rows} 个等级与定弦组合，额外充能 ${support.charges} 次，星携交接 ${support.carries} 次，差异 ${support.problems.length}`);
const mainSources = new Set<string>();
for (const hero of loadout.heroes) {
  const skills = heroes[hero.id].skills;
  for (const skill of skills) for (const row of skill.levels) {
    const program = mainSkillProgram(hero, 100, 6, [skill], { [skill.id]: row.level });
    // 定弦独立来源（如 11100132）不是额外一项主控技能。
    if (program.triggers.length) mainSources.add(skill.id);
  }
}
console.log('主控技能含事件条款（不含西芙莉雅专用路径，非完整技能数）', mainSources.size);
const equipmentIds = new Set(loadout.equipment.flatMap(e => e.entries.map(t => t.id)));
const affixes = loadout.entries.filter(e => equipmentIds.has(e.id));
const sets = new Map(loadout.equipment.flatMap(eq => (eq.set?.effects ?? []).map(e => [e.id, e])));
const knownIds = new Set([...equipmentIds, ...sets.keys()]);
const compiledValues = JSON.parse(readFileSync('src/data/effect-values.json','utf8')).levels;
for (const item of Object.values(souls.items)) {
  if (!item.skill) continue;
  const id = item.skill.id;
  knownIds.add(id);
  for (const lv of item.skill.levels) {
    const values = [...lv.description.matchAll(/([\d.]+)(%|点)/g)].map(([,v,u]) => u === '%' ? Math.round(Number(v)*100) : Number(v));
    if (JSON.stringify(compiledValues[`${id}:${lv.level}`]) !== JSON.stringify(values)) problems.push(`灵子与参数表不一致 ${id}:${lv.level}`);
    if (AXIS_SOULS.has(id)) compileAxisEffects([{ id, label: item.name, text: lv.description, level: lv.level }]);
  }
}
for (const e of affixes) if (e.conditional && AXIS_AFFIXES.has(e.id)) {
  compileAxisEffects([{ id: e.id, label: e.name, level: e.level, text: e.description }]);
}
for (const e of sets.values()) if (AXIS_SETS.has(e.id)) {
  compileAxisEffects([{ id: e.id, label: e.name, level: e.pieces, text: e.description }]);
}
const traits = new Set(Object.values(builds.pets).flatMap(p => p.traits.map(t => t.id)));
const techniques = new Set(Object.values(pets).flatMap(p => p.skills.filter(s => s.category === '特技').map(s => s.id)));
const structured = (id: string) => petSkillEffects.has(id) || petExtraEffects.has(id);
const report = (label: string, ids: Set<string>, predicate: (id: string) => boolean) => {
  const rest = [...ids].filter(id => !predicate(id));
  console.log(`${label} ${ids.size - rest.length}/${ids.size}`);
  if (argv.includes('--details')) console.log('其他路径或待核：', rest.join(' '));
};
console.log('数据版本', manifest.cn, bundle.formulas?.source, souls.version);
const placeholders=bundle.formulas?.issues??[];
const properties=placeholders.filter(issue=>propertyProfiles[issue.el]);
console.log({ levels, references, mismatch: review.length, marks, fallback, propertyElements:properties.length,
  unresolvedElements:placeholders.length-properties.length, review:manifest.review });
console.log(`治疗条款 ${heals} 条，客户端同级公式与正文次数交叉核对 ${linkedHeals} 条，其他倍率按正文估算，非实际受疗次数`);
console.log('命中次数依据（按等级和段计，contacts 与 ratio 属估算）', hitEvidence);
report('条件词条结算路径（事件、暴击分支或固定分类增伤）', new Set(affixes.filter(e => e.conditional).map(e => e.id)),
  id => AXIS_AFFIXES.has(id) || !!criticalRules[id] || id === '1014' || id === '1015');
report('四件套结算路径（事件、暴击分支或目标架势）', new Set([...sets.values()].filter(e => e.pieces === 4).map(e => e.id)),
  id => AXIS_SETS.has(id) || !!criticalRules[id] || id === targetSet);
const soulIds = new Set(Object.values(souls.items).flatMap(item => item.skill ? [item.skill.id] : []));
report('主控灵子动态规则', soulIds, id => AXIS_SOULS.has(id));
console.log('静态灵子', [...soulIds].filter(id => staticSouls[id]).length);
console.log('暴击概率分支（套装、词条、灵子）', Object.keys(criticalRules));
const paths: Record<string, string> = { '1900770': '毕业搭配奇波轴首及排轴奇波特技、合击', '1901150': '含治疗技能施放时回能，计时轴按6秒冷却，无时间戳只计首次', '1901020': '按实际到账事件列入蓄能账',
  '1901100': '计时轴每秒叠一层，最多五层；无时间戳不预付，未推定脱战', '1900880': '击杀后自疗事件，未模拟生命值' };
for (const item of Object.values(souls.items)) if (item.skill) {
  const id = item.skill.id;
  if (paths[id]) console.log(item.name, paths[id]);
  else if (!AXIS_SOULS.has(id) && !staticSouls[id] && !criticalRules[id] && !permanentTeamSoul(item.skill, 1)) problems.push(`未分类灵子 ${item.name} ${id}`);
}
const partyGear = new Set([...sets.values()].filter(e => e.pieces === 4 && /全队|受治疗角色/.test(e.description)).map(e => e.id));
for (const item of Object.values(souls.items)) if (item.skill && item.skill.levels.some(l => /全队|受治疗角色/.test(l.description))) partyGear.add(item.skill.id);
report('队友全队套装与灵子已接入准备事件（非触发率）', partyGear, id => supportGearIds.has(id));
for (const id of partyGear) if (!supportGearIds.has(id)) problems.push(`队友效果缺少准备规则 ${id}`);
for (const id of supportGearIds) if (!partyGear.has(id)) problems.push(`支援规则缺少全队或受治疗者依据 ${id}`);
for (const id of AXIS_SOULS) if (!soulIds.has(id)) problems.push(`动态规则缺少灵子来源 ${id}`);
for (const id of AXIS_SETS) if (!sets.has(id)) problems.push(`动态规则缺少套装来源 ${id}`);
for (const id of AXIS_AFFIXES) if (!equipmentIds.has(id)) problems.push(`动态规则缺少词条来源 ${id}`);
for (const e of sets.values()) if (e.pieces === 4 && e.id !== targetSet && !AXIS_SETS.has(e.id) && !criticalRules[e.id]) problems.push(`未分类四件套 ${e.id}`);
for (const e of affixes) if (e.conditional && !AXIS_AFFIXES.has(e.id) && !criticalRules[e.id] && !['1014', '1015'].includes(e.id)) {
  problems.push(`未分类条件词条 ${e.id}:${e.level}`);
}
report('奇波特技有面板增益或目标修正规则（不含纯直伤和纯恢复）', techniques, structured);
report('奇波特技预编译施放记录（不代表全部附带条款已实现）', techniques, id => !!petPrograms[id]);
let stateRows = 0, stateMatches = 0;
for (const [skillId, state] of Object.entries(petStates)) {
  const skill = Object.values(pets).flatMap(p => p.skills).find(s => s.id === skillId && s.category === '特技');
  if (!skill) { problems.push(`奇波状态失去特技来源 ${skillId}`); continue; }
  for (const [index, text] of skill.descriptions[0].entries()) {
    const prefix = state.target === 'enemy' ? `${state.element ? state.element + '属性' : ''}架势被破坏效率`
      : state.attribute === 'efficiency' ? '架势破坏效率' : '超限强度';
    if (!text.includes(`${prefix}提高${state.percent}%，持续${state.seconds}秒`) || text.includes('自身生命值高于80%') !== (state.trigger === 'highHp')) {
      problems.push(`奇波效果条件或数值发生变化 ${skillId}@${index + 1}`);
    }
    if (state.elementId) {
      const value = bundle.local.skills[skillId]?.[index + 1]?.find(([id]) => id === state.elementId)?.[1];
      if (value !== state.percent) problems.push(`架势效率等级数值不符 ${skillId}@${index + 1}/${state.elementId}`);
      else stateMatches++;
    }
    stateRows++;
  }
}
const stagger = builds.factors.find(f => f.id === '536027');
if (!stagger?.description.includes('每造成1次伤害，额外提高3%架势破坏效率，至多可叠加5层，持续10秒')
  || !bundle.local.skills['536027']?.[1]?.some(([id, value]) => id === 536027002 && value === 3)) problems.push('无坚不摧触发或数值发生变化');
console.log(`奇波架势与后置超限增幅 ${stateRows} 档正文，其中 ${stateMatches} 档数值与客户端等级覆盖一致，不推定破架势时点。`);
for (const [id, { el, percent }] of Object.entries(afterHitTraits)) {
  const sources = Object.values(builds.pets).flatMap(p => p.traits.filter(t => t.id === id));
  const description = id === '5101210' ? `自身获得${percent}%吸血` : `自身造成暴击伤害时，架势破坏效率提高${percent}%，持续5秒`;
  if (!sources.length || sources.some(t => !t.body.includes(description))
    || !bundle.local.skills[id]?.[1]?.some(([key, value]) => key === el && percent === value)) problems.push(`奇波命中后特性变化 ${id}/${el}`);
}
report('固有特性有规则（含状态、资源、附伤及理论恢复）', traits, id => structured(id) || petOpeningIds.has(id) || petProcIds.has(id) || petConditionIds.has(id) || passiveHealIds.has(id) || id in afterHitTraits);
console.log(`奇波独立治疗 ${passiveHealIds.size} 条，治疗增幅 ${recoveryBoostIds.size} 档，未将条件治疗计入轴首。`);
for (const id of petProcIds) if (!traits.has(id)) problems.push(`未找到附伤特性 ${id}`);
for (const id of petAilmentIds) if (!techniques.has(id)) problems.push(`未找到持续伤害特技 ${id}`);
const techniquesWithDamage = new Set<string>();
let receipts = 0, consumed = 0, control = 0;
for (const [petId, pet] of Object.entries(pets)) for (const skill of pet.skills.filter(s => s.category === '特技')) {
  const parts = techniqueParts(skill);
  if (!petProgram(skill) || (!parts.length && !structured(skill.id) && !petRecovery(skill.id,{},[]).length
    && !conditionalRecovery(skill.id,{},[]).length)) problems.push(`特技缺少可执行路径 ${petId}/${skill.id}`);
  const text = skill.descriptions[0].at(-1) ?? '';
  const down = petAttackDown(skill, { 1: 500 });
  if (/攻击力下降|攻击力降低/.test(text) || down) {
    const expected = text.includes('「蓝结晶」') ? '攻击力降低1.5%，赋予者每有100点基础攻击力，额外降低0.5%，上限不超过15%，持续16秒' : '敌方的攻击力下降2.5%，持续16秒';
    const spike = text.includes('「蓝结晶」');
    // 2091 五档 A=-5192，正文「每100点降低0.5%」只保留一位小数。
    if (!text.includes(expected) || !down || down.spike !== spike || down.seconds !== 16 || down.percent !== (spike ? 4.096 : 2.5)
      || petAttackDown(skill, { 1: 3000 })?.percent !== (spike ? 15 : 2.5)) problems.push(`奇波目标降攻来源或参数变化 ${skill.id}`);
  }
  const profile = builds.pets[petId];
  const mark = profile.marks.find(m => m.skillId === skill.id && m.levels.includes(skill.descriptions[0].length));
  if (mark?.action === '获得' || mark?.action === '添加') {
    receipts++;
    if (petTechniqueCasts(pet, profile)[0].produces[mark.element] !== mark.count) problems.push(`特技产印不一致 ${petId}/${skill.id}`);
  } else if (mark) {
    const payment = petPayment(skill, profile, { [mark.element]: mark.count });
    if (petPayment(skill, profile, {})) problems.push(`空库存错误支付 ${petId}/${skill.id}`);
    if (payment) {
      consumed++;
      if (payment.count !== mark.count || payment.element !== mark.element || !parts.length) problems.push(`特技印记费用或命中缺失 ${petId}/${skill.id}`);
    } else if (/「束缚」|「触电」/.test(mark.sentence)) control++;
    else problems.push(`未分类特技费用 ${petId}/${skill.id}`);
  }
  if (parts.length) techniquesWithDamage.add(skill.id);
  if (parts.some(p => !Number.isInteger(p.hits) || p.hits < 1 || !(p.ratio > 0))) problems.push(`奇波特技伤害无效 ${petId}/${skill.id}`);
  if (parts.some(p => p.sourceText.includes('替换为'))) problems.push(`奇波轴首混入替换形态 ${petId}/${skill.id}`);
}
const markLevels = Object.values(builds.pets).flatMap(profile => profile.marks).reduce((sum, m) => sum + m.levels.length, 0);
console.log(`奇波印记按物种与等级核对 ${markLevels} 行，最高档产印 ${receipts}、可选计分消费 ${consumed}、仅控制 ${control}`);
console.log(`奇波特技解析出轴首直伤（与增益覆盖分开统计） ${techniquesWithDamage.size}/${techniques.size}`);
for (const id of petOpeningIds) if (!traits.has(id) && !builds.factors.some(f => f.id === id)) problems.push(`未找到轴首规则对应特性或因子 ${id}`);
console.log('未关联词条', [...new Set(loadout.entries.filter(e => !knownIds.has(e.id)).map(e => e.id))]);
console.log('待核因子', builds.factors.filter(f => f.unresolved).map(f => f.id));
for (const id of techniqueFactorIds) if (!builds.factors.some(f => f.id === id && !f.unresolved && f.talentDnaType === 1)
  || !Object.values(builds.pets).some(pet => pet.innate.includes(id))) problems.push(`轴首先天因子无对应物种 ${id}`);
const factorCovered = (id:string) => structured(id) || petOpeningIds.has(id) || techniqueFactorIds.has(id) || petConditionIds.has(id)
  || permanentPenaltyIds.has(id) || passiveHealIds.has(id) || id === '536027' || recoveryBoostIds.has(id) || builds.factors.some(f => f.id === id && f.static);
report('因子至少有一项静态或结构化规则（含未解冲突，不代表完整生效）', new Set(builds.factors.map(f => f.id)), factorCovered);
console.log('静态差异与正文回退（按动作键和类型分组）', byAction.size);
if (argv.includes('--grouped')) for (const [key, levels] of byAction) console.log(`${key} Lv${levels.join(',')}`);
if (argv.includes('--details')) console.log(review.join('\n'));
const gearProbe = probeLoadout(loadout, heroes, bundle, souls);
const petProbe = probePets(builds, pets);
const gradeProbe = probeGrades(loadout, heroes, bundle);
const actions = probeActions(heroes, bundle);
problems.push(...actions.problems);
console.log(`可选动作：逐档反查编辑键并以满库存构造合法前置，${actions.results.length} 项，未通过 ${actions.problems.length} 项；不代表实际队伍可供给。`);
const execution = [...gearProbe.results, ...petProbe.results, ...gradeProbe.results];
const missing = [...gearProbe.problems, ...petProbe.problems, ...gradeProbe.problems];
problems.push(...missing);
const noSlot = new Set(petProbe.results.filter(r => r.paths.includes('无合法槽位')).map(r=>r.source.slice('factor:'.length)));
const excluded = noSlot.size;
const selectable = builds.factors.filter(f=>!noSlot.has(f.id));
const unmodeled = selectable.filter(f=>!factorCovered(f.id));
console.log(`当前有合法槽位且至少有一项规则的因子 ${selectable.length-unmodeled.length}/${selectable.length}，无合法槽位且无规则 ${[...noSlot].filter(id=>!factorCovered(id)).length} 项`);
for(const f of unmodeled) problems.push(`因子 ${f.id} ${f.name} 已有合法槽位，缺少结算规则`);
console.log(`执行探针：角色和装备 ${gearProbe.results.length} 条，定弦 ${gradeProbe.results.length} 档，奇波 ${petProbe.results.length} 条（其中 ${excluded} 个因子无合法槽位），`
  + `未观察到产物 ${missing.length} 条；单一情景有产物不等于所有条款已完成。`);
const evidence = ruleEvidence(compiled, mainSources);
const catalog:Catalog={loadout,heroes,pets,builds,souls,bundle,data:read('rotation')};
const assembly=probeAssembly(catalog,execution);
const abyss=probeAbyss(catalog.data);
console.log(`排轴实装 ${assembly.samples.length} 条，装备槽位无法达到 ${assembly.unreachable.length} 档，深渊 ${abyss.results.length} 项`);
const rotation=await probeRotation(catalog);
const active=rotation.heroRuns.reduce((n,h)=>n+h.available.length,0);
const gated=rotation.heroRuns.reduce((n,h)=>n+h.conditional.length,0);
console.log(`排轴角色 ${rotation.heroRuns.length} 组，直接施放 ${active}、实队前置 ${gated}，奇波特技及合击 ${rotation.petRuns.length} 组，实队付印与保留 ${rotation.payments.length} 组，候选回放 ${rotation.search.reduce((n,s)=>n+s.solutions.length,0)} 条`);
problems.push(...assembly.problems,...abyss.problems,...rotation.problems);
const counts: Record<string, number> = {};
for (const row of evidence.clauses) {
  counts[row.status] = (counts[row.status] ?? 0) + 1;
  if (row.status === '未覆盖') problems.push(`缺少条款证据 ${row.key} 第${row.clause}句：${row.text}`);
  if (row.status === '待确认') problems.push(`缺少静态取值口径 ${row.key} 第${row.clause}句：${row.reason}`);
  if (['配置冲突', '正文回退'].includes(row.status) && !row.links?.length) problems.push(`缺少采用的来源 ${row.key} 第${row.clause}句`);
}
if (new Set(evidence.clauses.map(r => r.key)).size !== evidence.sourceCount || evidence.elements.reduce((sum, r) => sum + r.rows.length, 0) !== manifest.client.rows) problems.push('证据索引遗漏来源');
console.log(`证据索引 ${evidence.sourceCount} 档，${evidence.clauses.length} 句，${evidence.elements.length} 条等级公式`, counts);
const reportData=coverageReport(catalog,evidence.clauses,execution,rotation,assembly,abyss,problems,hitEvidence);
problems.push(...reportData.problems.slice(problems.length));
const {initial,added,closed,remaining}=reportData.ledger;
console.log(`历史台账（仅限已登记项）：初查 ${initial} 项，新增 ${added} 项，修复 ${closed} 项，剩余 ${remaining} 项；未核机制、静态疑点和独立反查另列`,reportData.counts);
if (argv.includes('--evidence')) {
  mkdirSync('tmp', { recursive: true });
  const path = `tmp/combat-evidence-${manifest.batch.slice(0, 16)}.json`;
  writeFileSync(path, JSON.stringify({ batch: manifest.batch, client: manifest.client, cn: manifest.cn, counts, execution, ...evidence }, null, 2), 'utf8');
  const witnesses = `tmp/combat-actions-${manifest.batch.slice(0, 16)}.json`;
  writeFileSync(witnesses, JSON.stringify({ batch: manifest.batch, ...actions }), 'utf8');
  console.log(`动作前置样本 ${witnesses}`);
  console.log(`证据明细 ${path}`);
  const coverage=`tmp/combat-coverage-${manifest.batch.slice(0,16)}.json`;
  writeFileSync(coverage,JSON.stringify(reportData,null,2),'utf8');
  console.log(`双页覆盖、执行样本及缺口台账 ${coverage}`);
}
console.log(`确定性错误 ${problems.length}，正文与原生倍率合计差异 ${review.length}；按原生子段计算，不以正文补差。`);
if (problems.length) { console.error(problems.slice(0, 30)); process.exitCode = 1; }
