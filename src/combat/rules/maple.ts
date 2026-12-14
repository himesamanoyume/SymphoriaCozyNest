import type { AxisEntry } from '../../logic/axis';
import type { DamageComponent, ParsedSkill } from '../../logic/skills';
import type { HeroAction } from '../engine/heroActions';
import { actionOf, castSequence } from '../engine/timeline';
import { resolveHeroFormula, type HeroFormulas } from '../formulas/hero';
import { observedHits } from '../formulas/hits';

const first = '19900812:cast', explicit = '19900801:2';
const burstId = 199008412;

/** 首段无伤害，第二段才有七击。连击真伤来自普攻正文；二定弦爆炸为独立的 4 个接触窗。 */
export function compileMaple(skills: ParsedSkill[], grade: number, formulas?: HeroFormulas) {
  const basic = skills.find(s => s.id === '19900801');
  const echo = skills.find(s => s.id === '19900812');
  if (echo) {
    const text = echo.description.split('在「喵喵连击」')[0];
    if (!text.includes('全队攻击力提高5%') || !text.includes('获得1枚光印记')) throw Error(`枫糖星鸣首段变化 Lv${echo.level}`);
    for (const d of echo.damage) if (d.nativeElementId === 199008030 || d.key === '19900812:0') {
      d.castGroup = '19900812:follow';
      d.name = '星鸣第二段';
      d.label = `${d.name} · ${d.ratio}% ×${d.hits}`;
    }
    echo.damage.unshift({ key: first, name: '星鸣第一段（仅施放）', label: '星鸣第一段 · 全队攻击力提高5%',
      basis: 'ATK', ratio: 0, hits: 0, element: '无', category: '星鸣技', type: 'normal', canCrit: false,
      sourceText: text.trim(), castOnly: true, castGroup: first });
  }
  const base = basic?.damage.find(d => d.key === explicit);
  if (!basic || !base || base.type !== 'true') return;
  const hit: DamageComponent = { ...base, name: '喵喵连击', secondary: true, category: '附加伤害', element: '无',
    ratio: base.ratio * (grade >= 1 ? 1.5 : 1), canCrit: false };
  hit.label = `${hit.name} · ${hit.ratio}%`;
  let burst: DamageComponent | undefined;
  if (grade >= 2 && formulas) {
    const owner = '19900842', level = basic.level;
    const result = resolveHeroFormula(formulas, { skillId: owner, level, elementId: burstId }, grade);
    const hits = observedHits(owner, burstId, level);
    if (!hits || result?.kind !== 'damage' || result.ratio * hits !== 250 || formulas.elements[burstId].type !== 6) {
      throw Error(`枫糖二定弦爆炸轨道不符 Lv${level}`);
    }
    burst = { ...hit, key: '19900801:combo:burst', native: true, nativeSkillId: owner, nativeElementId: burstId,
      recovery: formulas.elements[burstId].recovery,
      name: '喵喵连击 · 二定弦爆炸', label: '二定弦爆炸 · 62.5% ×4', ratio: result.ratio, hits, hitEvidence: 'contacts',
      sourceText: '二定弦真伤按4个接触窗全中估算。无时间戳仅计首次，不预付10秒冷却后的触发。',
      formula: { id: result.evidence.formula, rows: result.evidence.rows, ratio: result.ratio, baseRatio: result.baseRatio, gradeBonusBp: result.gradeBonusBp } };
  }
  for (const skill of skills) {
    const legacy = skill.damage.filter(d => d.key === explicit || d.nativeElementId === burstId);
    if (legacy.length) {
      skill.legacyDamage = [...(skill.legacyDamage ?? []), ...legacy.map(d => d.key === explicit ? hit : { ...d, secondary: true })];
      skill.damage = skill.damage.filter(d => !legacy.includes(d));
    }
    for (const d of skill.damage) if (!d.castOnly && !d.mark && !d.markParent && d.type === 'normal') d.combo = { hit, burst };
  }
}

/** 连击只响应已执行的本体命中，不让真伤再触发自身。旧轴相邻手填行消耗对应派生，不重复生成。 */
export function mapleActions(entries: AxisEntry[]): HeroAction[] {
  const result: HeroAction[] = [];
  const sequence = castSequence(entries.map(r => r.component));
  let combo = false, second = false, burstUsed = false, field = false;
  for (let parent = 0; parent < entries.length; parent++) {
    const row = entries[parent], d = row.component, kind = actionOf(d), { start } = sequence[parent];
    const action: HeroAction = { parent, row };
    result.push(action);
    if (d.key === explicit || d.nativeElementId === burstId) {
      action.blocked = '没有对应的连击命中，或二定弦未解锁、冷却未确认';
      continue;
    }
    if (d.key === first) {
      second = combo;
      if (combo) action.signal = { kind: 'comboCast', afterHit: 0 };
      action.note = `全队攻击力提高5%，本段没有伤害。${combo ? '可在10秒内施放第二段。' : '施放时没有喵喵连击，不能派生第二段。'}`;
      continue;
    }
    if (d.castGroup === '19900812:follow') {
      if (!second) { action.blocked = '需要在喵喵连击期间先施放星鸣第一段'; continue; }
      second = false;
      action.signal = { kind: 'comboFollow', afterHit: 0 };
      action.note = '按第一段后10秒内施放估算，消耗一次第二段机会。';
    }
    if (d.nativeElementId === 199008038 || d.key === '19900813:1') {
      if (!field) { action.blocked = '需要先施放星决，每个法阵只结算一次完整十跳'; continue; }
      field = false;
    } else if (start && kind === '星决技') {
      action.signal = { kind: combo ? 'comboCast' : 'combo', afterHit: 0 };
      action.note = '星决按首击前获得喵喵连击估算；施放前已有连击才叠加天赋。';
      field = combo = true;
    } else if (start && ['重击', '极限反击', '完美招架'].includes(kind)) {
      action.signal = { kind: 'combo', afterHit: 0 };
      combo = true;
    }
    if (!combo || !d.combo || !d.hits) continue;
    const append = (component: DamageComponent, derived: HeroAction['derived'], manual: boolean) => {
      const targets = row.hits ?? 1;
      if (manual) {
        const source = entries[++parent];
        result.push({ parent, row: { ...source, component, hits: Math.min(targets, source.hits ?? 1), consume: {}, produce: {} } });
      } else result.push({ parent: action.parent, derived, row: { component, hits: targets, consume: {}, produce: {} } });
    };
    append({ ...d.combo.hit, hits: d.hits }, '喵喵连击', entries[parent + 1]?.component.key === explicit);
    if (!burstUsed && d.combo.burst) {
      burstUsed = true;
      append(d.combo.burst, '连击爆炸', entries[parent + 1]?.component.nativeElementId === burstId);
    }
  }
  return result;
}
