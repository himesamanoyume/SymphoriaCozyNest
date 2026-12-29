import { buildSegments, mergeSegments, type HeroSegmentBundle } from '../logic/heroSegments';
import { compileSummons } from './formulas/summons';
import { nativeAttack } from './formulas/segmentGroups';
import { compileHealing } from './formulas/healing';
import { compilePickups } from './rules/seeds';
import { bindAutomaticActions } from './rules/automatic';
import { compileMaple } from './rules/maple';
import { compileCoffin } from './rules/coffin';
import { compileBalance } from './rules/balance';
import { compileCourage } from './rules/courage';
import { compileElectric } from './rules/electric';
import { gradedSpecialHeavy } from './rules/marks';
import { bindDirectCost } from './rules/paymentWindow';
import { selectedSkillLevel, type HeroSkillData } from '../logic/loadout';
import { parseSkill, type DamageComponent, type ParsedSkill } from '../logic/skills';
import { cappedUltimate, directMarks } from '../logic/team';
import { actionOf, carryPhase, castSequence } from './engine/casts';
import type { AxisSegmentState } from '../logic/axis';

// 无伤害的离场本体与反击是不同操作，不能拿第一条反击代替离场。
const leaveCasts: Record<string, string> = {
  '10200122': '赋予守护', '10700222': '治疗全队4次', '10800222': '召唤活力之灵',
  '11200222': '提高主控攻击力', '19900122': '复制印记',
};

export function compileSkills(heroId: string, hero: HeroSkillData | undefined,
  levels: Readonly<Record<string, number>> | undefined, bundle: HeroSegmentBundle | null, grade: number): ParsedSkill[] {
  if (!hero) return [];
  const compiled = hero.skills.flatMap(skill => {
    const rec = selectedSkillLevel(skill, levels);
    if (!rec) return [];
    const parsed = parseSkill(skill, rec.description, rec.level);
    parsed.heal = compileHealing(parsed, bundle?.formulas);
    if (skill.id === '10101001' && grade >= 6) {
      const wind = parsed.damage.find(d => d.key === '10101001:mark:风');
      if (wind?.mark) {
        wind.mark = gradedSpecialHeavy(wind.mark, grade);
        wind.requiredMarks = { ...wind.mark.options };
        wind.ratio = 40 * wind.mark.options.风;
        wind.label = `${skill.title} · 特殊重击风印记超限（至多2枚）`;
        wind.sourceText += ' · 六定弦：消耗2枚风印记时获得1枚。';
      }
    }
    if (bundle) {
      const segments = buildSegments(heroId, skill.id, rec.level, parsed, bundle, hero.name, grade);
      const damage = mergeSegments(parsed, segments, bundle, grade);
      if(skill.id==='10700112')for(const d of damage) {
        if(d.reference || d.nativeElementId!==107001138 || d.nativeSkillId!=='48005603' || d.hits!==5)continue;
        const variant=nativeAttack(parsed,bundle,grade,d,'48005603',107001159,1,d.key,'露米 · 风共鸣');
        if(variant) {
          d.heldVariant={...d,...variant};
          d.sourceText+=` · 首击按基础倍率，后四击按命中时持有至少3枚风印记时每击 ${variant.ratio}% 估算，不消耗风印记。`;
        }
      }
      if (heroId === '101008' && bundle.formulas) compileBalance(parsed, damage);
      if (skill.id === '10900201' && bundle.formulas) compileCourage(parsed, damage, bundle.formulas, grade);
      // 旧版允许直接添加并列的引爆分支、未定档的蓄力散段。保留原键和公式，但不再作为额外攻击推荐。
      const legacy = damage.filter(d => !d.block && d.native && (
        d.nativeElementId === 107003424 || d.nativeElementId === 111001334 || d.nativeSkillId === '11100105'
        || (d.nativeSkillId === '10100712' && [101007139, 101007141, 101007144, 101007220].includes(d.nativeElementId ?? 0))
        || d.nativeElementId === 199003152 || d.nativeElementId === 199003424 || (d.tag !== '突刺' && (d.nativeElementId === 199001075 || d.nativeElementId === 199002006))
        || (heroId === '101008' && d.nativeLabel?.includes('引爆'))
        || [108001257, 108001258, 108001265, 108001266, 108001263].includes(d.nativeElementId ?? 0)
        || d.nativeElementId === 109002349 || d.nativeElementId === 109002351
        || (d.nativeSkillId === '10101042' && d.category === '重击' && !d.finalElement)
        || (d.nativeSkillId === '10900241' && d.nativeElementId !== 109002096)
        || d.nativeSkillId === '10700310' || d.nativeSkillId === '11200141' || d.nativeSkillId === '11200110'));
      // 并列轨道即使排在本体前，也不能占掉本体的施放起点、星决开销或下一次强化。
      for (const d of legacy) d.inactiveVariant = true;
      if (legacy.length) parsed.legacyDamage = [...(parsed.legacyDamage ?? []), ...legacy];
      parsed.damage = legacy.length ? damage.filter(d => !legacy.includes(d)) : damage;
    } else {
      const summons = compileSummons(parsed, undefined, grade, new Map());
      parsed.damage = parsed.damage.flatMap(d => summons.get(d.key)?.text ?? d);
    }
    if (!bundle?.formulas && skill.id === '10700301' && grade >= 4) {
      for (const d of parsed.damage) if (!d.native && d.castGroup === '10700301:3') {
        d.ratio = Math.round(d.ratio * 110) / 100;
        d.label = `${d.name} · ${d.ratio}%`;
        d.sourceText += ' · 四定弦：重击伤害倍率提高10%，第三型按正文分段估算。';
      }
    }
    if (heroId === '107002') compilePickups(parsed);
    if (heroId === '108003') compileElectric(parsed);
    if (heroId === '101014') compileCoffin(parsed, bundle, grade);
    if (skill.id === '10300201' && parsed.description.includes('【重击】补充1发弹药')) {
      const index = parsed.damage.findIndex(d => d.category === '闪击');
      parsed.damage.splice(index < 0 ? parsed.damage.length : index, 0, { key: '10300201:reload', name: '重击补充（仅施放）',
        label: '重击 · 补充1发并获得红温', castOnly: true, ratio: 0, hits: 0, category: '重击', type: 'normal', canCrit: false,
        basis: 'ATK', element: '无', sourceText: parsed.description.split('【重击】')[1].split('【闪击】')[0].trim() });
    }
    if (heroId === '199001') for (const d of parsed.damage) {
      if (d.key !== '19900101:3' && d.key !== '19900112:1') continue;
      const origin = d.key.startsWith('19900112') ? '星鸣' : '派生重击';
      if (!d.sourceText.includes('可派生突刺')) throw Error(`星临者突刺正文变化 ${d.key} Lv${rec.level}`);
      d.tag = '突刺';
      d.name = `${origin}后突刺`;
      d.label = `${d.name} · ${d.ratio}%`;
    }
    const phase = skill.kind === '星携技' ? carryPhase(parsed.description) : undefined;
    const leave = leaveCasts[skill.id];
    if (leave && phase === 'leave') {
      parsed.damage.unshift({ key: `${skill.id}:cast`, name: '离场星携（仅施放）', label: `星携 · ${leave}`, castOnly: true,
        ratio: 0, hits: 0, category: '星携技', type: 'normal', canCrit: false, basis: 'ATK', element: '无',
        sourceText: parsed.description.split('【极限反击】')[0].trim() });
    }
    if (phase) for (const d of parsed.damage) {
      if (!d.reference && !d.mark && !d.markParent && !d.secondary && actionOf(d) === '星携技') d.carryPhase = phase;
    }
    // 旧版 Lv2–5 未分配离场本体序号，导致同个 seg 键在换级后甚至会从反击变成格挡。
    // 新选项按子动作和原生元素标识；旧轴只在原技能等级下解码一次。
    if (parsed.id === '10101422') for (const d of parsed.damage) {
      if (!d.nativeElementId || !d.nativeSkillId || !d.key.startsWith('10101422:seg:')) continue;
      d.legacyKey = d.key;
      d.key = `${parsed.id}:native:${d.nativeSkillId}:${d.nativeElementId}`;
    }
    bindDirectCost(parsed);
    return parsed.damage.length || parsed.heal.length ? [parsed] : [];
  });
  bindAutomaticActions(heroId, compiled);
  // 12 月热更明确入场后派生的是星鸣追击，沿用旧轴入场键，倍率随星鸣等级。
  if (heroId === '109001') {
    const carry = compiled.find(s => s.id === '10900121');
    const chase = compiled.find(s => s.id === '10900112')?.damage.find(d => d.nativeElementId === 109001302);
    if (carry && chase && carry.description.includes('可派生星鸣技追击')) {
      for (const d of carry.damage) {
        if (d.key === '10900121:2' || d.key === '10900121:1') d.key = `10900121:${Number(d.key.slice(-1)) + 1}`;
        if (d.block === '10900121:2' || d.block === '10900121:1') d.block = `10900121:${Number(d.block.slice(-1)) + 1}`;
      }
      const at = carry.damage.findIndex(d => d.key === '10900121:2');
      carry.damage.splice(at < 0 ? carry.damage.length : at, 0, { ...chase, key: '10900121:1', block: undefined,
        name: '入场派生追击', tag: '追击', label: `入场派生追击 · ${chase.ratio}% ×${chase.hits}` });
    }
  }
  // 四定弦从第二型直接起步。保留低定弦存档键与明确拒绝原因，但不再提供无法施放的第一型。
  if (heroId === '101014' && grade >= 4) {
    const echo = compiled.find(s => s.id === '10101412');
    if (echo) {
      const initial = echo.damage.filter(d => (d.block ?? d.key) === '10101412:1' || d.key === '10101412:1:total');
      echo.legacyDamage = [...(echo.legacyDamage ?? []), ...initial];
      echo.damage = echo.damage.filter(d => !initial.includes(d));
    }
  }
  if (heroId === '199008') compileMaple(compiled, grade, bundle?.formulas);
  if (heroId === '199003') {
    const basic = compiled.find(s => s.id === '19900301');
    const last = basic?.damage.find(d => d.nativeElementId === 199003213);
    const mark = basic?.damage.find(d => d.key === '19900301:mark:地');
    if (last && mark && basic?.description.includes('三段时命中敌方，消耗1枚地印记')) last.mandatoryMark = mark;
  }
  // 精准防御反击也能叠绽放。跨技能引用普攻所选等级的木伤本体，不能拿星携等级代替。
  if (heroId === '107001') {
    const bloom = compiled.find(s => s.id === '10700101')?.damage.find(d => d.nativeElementId === 107001285);
    if (bloom) for (const skill of compiled) for (const d of skill.damage) {
      if (d.nativeElementId === 107001000 || d.nativeElementId === 107001081) d.bloom = bloom;
    }
  }
  for(const skill of compiled){
    let previous:DamageComponent|undefined;
    for(const d of skill.damage){
      if(d.reference)continue;
      if(previous?.hitFrames&&d.hitFrames&&previous.nativeSkillId===d.nativeSkillId&&previous.block===d.block&&
        previous.hitFrames[0]>d.hitFrames[0])previous.earlierContactKey=d.key;
      previous=d;
    }
  }
  return compiled;
}

/** 仅在编辑器新增时建议产出，不修写手填数据。子动作不能借用同页其他招式的印记。 */
export function suggestedProduction(skill: ParsedSkill, component: DamageComponent, previous: DamageComponent[]) {
  if (component.reference || component.inactiveVariant) return {};
  if (component.petGain) return { ...component.petGain };
  if (component.mark || component.markParent || component.secondary) return {};
  const capped = cappedUltimate(skill.id, skill.description);
  if (capped) {
    const body = skill.damage.filter(d => d.block === `${skill.id}:0`);
    if (!body.length) return component.key === `${skill.id}:0` ? { [capped.element]: capped.count } : {};
    const full = [...previous, component].slice(-body.length);
    return body.every((d, i) => full[i]?.key === d.key) ? { [capped.element]: capped.count } : {};
  }
  if (skill.id === '19900812') return actionOf(component) === '星鸣技' ? { 光: 1 } : {};
  // 星鸣末击先付费，随后产地，由角色规则处理，不能在第一组预付。
  if (skill.id === '10800512') return {};
  if (skill.id === '10800213') return component.key === '10800213:1' ? { 冰: 1 } : {};
  if (component.summon && !component.summonCast) return {};
  if (skill.kind === '普攻') {
    // 二段产印取决于是否接入速蓄，保存时尚未决定前置，执行时再补。
    if (component.nativeElementId === 108002253) return { 水: 1 };
    return {};
  }
  if (actionOf(component) !== skill.kind || !castSequence([...previous, component])[previous.length].start) return {};
  return directMarks(skill.id, skill.description);
}

/** 仅在用户主动换级或新存预设时固定存在跨级冲突的旧键。单纯打开、导出不改写旧行。 */
export function pinLevelKeys(axis: AxisSegmentState[], skills: readonly ParsedSkill[]) {
  const carry = skills.find(s => s.id === '10101422');
  if (!carry || !axis.some(s => s.componentKey.startsWith('10101422:seg:'))) return axis;
  const keys = new Map(carry.damage.flatMap(d => d.legacyKey ? [[d.legacyKey, d.key] as const] : []));
  return axis.map(row => {
    const key = keys.get(row.componentKey);
    return key ? { ...row, componentKey: key } : row;
  });
}

/** 未识别的旧轴键必须保留且阻止部分求解，不能从剩余段生成貌似完整的排名。 */
export function resolveAxis(axis: readonly AxisSegmentState[], skills: readonly ParsedSkill[]) {
  const byKey = new Map(skills.flatMap(skill => [...skill.damage, ...(skill.legacyDamage ?? [])].map(component =>
    [component.key, { component, skillTitle: skill.title }] as const)));
  for (const entry of [...byKey.values()]) {
    const alias = entry.component.legacyKey;
    if (alias && !byKey.has(alias)) byKey.set(alias, entry);
  }
  const unresolvedAxis: AxisSegmentState[] = [];
  const resolvedAxis = axis.flatMap(segment => {
    const found = byKey.get(segment.componentKey);
    if (found) return [{ ...segment, ...found }];
    unresolvedAxis.push(segment);
    return [];
  });
  const axisEntries = unresolvedAxis.length ? [] : resolvedAxis.map(({ component, hits, consume, produce, delayMs, beforeAction, restoreBefore, breakAfterHit }) =>
    ({ component, hits: hits ?? 1, consume, produce, ...(beforeAction && { beforeAction }), ...(restoreBefore && { restoreBefore }), ...(breakAfterHit && { breakAfterHit }), ...(delayMs === undefined ? {} : { delayMs }) }));
  return { resolvedAxis, unresolvedAxis, axisEntries };
}
