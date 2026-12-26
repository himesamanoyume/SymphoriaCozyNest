import type { DamageComponent, ParsedSkill } from '../../logic/skills';
import type { HeroSegmentBundle } from '../../logic/heroSegments';
import { resolveHeroFormula } from '../formulas/hero';
import type { FormRule } from '../engine/heroActions';
import { actionOf } from '../engine/casts';

// 35102511 没有逐帧命中表。按技能总倍率和同级单击倍率估算全中分组，逐档核对合计。
// 鬼手有条件互斥的两套倍率，不能像一般子段一样全部加入下拉。每次按键只选一套。
export function compileChiyo(skill: ParsedSkill, bundle: HeroSegmentBundle, grade: number): DamageComponent[] {
  const result: DamageComponent[] = [];
  const { level, id } = skill;
  const formulas = bundle.formulas!;
  function attack(owner: number, suffix: number, hits: number, name: string, category: string, key: string): DamageComponent {
    const skillId = String(10400100 + owner), elementId = 104001000 + suffix;
    const f = resolveHeroFormula(formulas, { skillId, elementId, level }, grade);
    const config = formulas.elements[elementId];
    if (f?.kind !== 'damage' || config.element !== 9 || config.type !== 1 || f.basis !== 'ATK'
      || (skillId !== id && bundle.tree.skills[skillId]?.[1] !== id)) throw Error(`源千代技能归属变化 ${skillId}/${elementId}`);
    return { key: `${id}:${key}`, name, label: `${name} · ${f.ratio}% ×${hits}`, category, tag: category, nativeAction: category,
      nativeSkillId: skillId, nativeElementId: elementId, native: true, canCrit: true, type: 'normal', element: '暗',
      hits, hitEvidence: 'ratio', ratio: f.ratio, basis: f.basis, sourceText: name, recovery: config.recovery,
      formula: { id: f.evidence.formula, rows: f.evidence.rows, ratio: f.ratio, baseRatio: f.baseRatio, gradeBonusBp: f.gradeBonusBp } };
  }
  function add(index: number, name: string, category: string, owner: number, parts: [number, number][], stage?: number) {
    for (const [i, [suffix, hits]] of parts.entries()) {
      const d = attack(owner, suffix, hits, parts.length > 1 ? `${name} · 第${i + 1}组` : name, category, `${index}:hit:${suffix}`);
      d.block = `${id}:${index}`;
      d.castGroup = stage ? `${id}:basic:${stage}` : d.block;
      d.basicStage = stage;
      d.chiyoThird = category === '完美招架' || (category === '星鸣技' && grade >= 1)
        || (category === '重击' && index === 3 && grade >= 2) || (category === '星决技' && grade >= 6);
      result.push(d);
    }
  }
  function hand(where: NonNullable<DamageComponent['ghostHand']>, owner: number, base: number, enhanced: number, hits: number, label: string) {
    const name = `鬼手 · ${label}`, action = where === 'jump' ? '跃击' : '普攻';
    const normal = attack(owner, base, hits, name, action, `hand:${where}`);
    const strong = attack(owner, enhanced, hits, `${name}（强化）`, action, `hand:${where}`);
    if (Math.abs(normal.ratio * 1.5 - strong.ratio) > 0.001) throw Error(`鬼手强化倍率变化 Lv${level}`);
    result.push({ ...normal, secondary: true, ghostHand: where, chargedVariant: { ...strong, secondary: true, ghostHand: where } });
  }
  if (id === '10400101') {
    add(0, '普攻第一段', '普攻', 1, [[101, 3]], 1);
    add(0, '普攻第二段', '普攻', 2, [[330, 2], [331, 2], [102, 1]], 2);
    add(0, '普攻第三段', '普攻', 3, [[106, 1], [584, 1], [585, 1], [98, 1], [308, 1], [105, 1], [319, 1], [325, 1], [111, 1], [290, 1], [374, 1]], 3);
    hand('third', 3, 608, 586, 1, '普攻第三段（每次连按）');
    add(0, '普攻第四段', '普攻', 4, [[71, 8]], 4);
    hand('fourth', 4, 612, 591, 3, '普攻第四段');
    add(0, '普攻第五段', '普攻', 5, [[470, 2], [123, 1], [3, 2]], 5);
    hand('fifth', 5, 592, 614, 3, '普攻第五段');
    add(2, '一段蓄力重击', '重击', 10, [[115, 2]]);
    add(3, '满蓄力重击', '重击', 10, [[115, 1], [317, 2], [113, 3], [116, 3]]);
    add(4, '闪击', '闪击', 15, [[174, 1]]);
    add(5, '跃击', '跃击', 11, [[141, 1]]);
    hand('jump', 11, 576, 624, 6, '跃击');
  } else if (id === '10400112') {
    add(0, '星鸣技', '星鸣技', 12, [[168, 1], [117, 6]]);
    add(1, '星结合击', '星结合击', 26, [[172, 1]]);
  } else if (id === '10400113') {
    add(0, '星决技', '星决技', 13, [[95, 4], [572, 1], [11, 1], [14, 1]]);
  } else if (id === '10400121') {
    add(0, '星携技', '星携技', 21, [[446, 4], [452, 2]]);
    add(1, '极限反击', '极限反击', 25, [[75, 2]]);
    add(2, '完美招架', '完美招架', 49, [[351, 3]]);
  }
  for (const text of skill.damage) {
    const parts = result.filter(d => d.block === text.key);
    if (!parts.length) continue;
    const total = parts.reduce((n, d) => n + d.formula!.baseRatio * d.hits, 0);
    if (Math.abs(total - text.ratio) > 0.501) throw Error(`源千代 ${text.key} Lv${level} 合计不符 ${total}/${text.ratio}`);
  }
  return result;
}

/** 业火是主控个人资源，和全队共享的暗印记分别记账。协同为可选操作，未录入不代按。 */
export function chiyoForm(grade: number, casts: { start: boolean; cast: number }[],memory?:{fire?:number}): FormRule {
  let fire = memory?.fire??0, remaining = 0;
  let window: DamageComponent['ghostHand'];
  return { before(action, inventory) {
    const d = action.row.component, kind = actionOf(d), hand = d.ghostHand;
    const step = casts[action.parent];
    const before = fire;
    let spend = 0, gain = 0;
    if (hand) {
      if (hand !== window || !remaining) { action.blocked = '鬼手需紧接对应普攻或跃击，且不能超过连按次数'; return; }
      if (!fire) { action.blocked = '业火不足，鬼手未触发'; return; }
      remaining--;
      spend = 1;
      if ((inventory.暗 ?? 0) >= 2 && d.chargedVariant) action.row = { ...action.row, component: d.chargedVariant };
      if (hand === 'fifth' && grade >= 2) gain = 2;
    } else {
      if (!step.start) return;
      window = kind === '跃击' ? 'jump' : d.basicStage === 3 ? 'third' : d.basicStage === 4 ? 'fourth' : d.basicStage === 5 ? 'fifth' : undefined;
      remaining = window === 'third' ? 4 : window ? 1 : 0;
      if (kind === '星携技') gain = grade >= 1 ? 3 : 2;
      if (kind === '完美招架') gain = 2;
      if (kind === '星鸣技') gain = 3;
      if (kind === '星决技') {
        // 星决正文只写命中获得 4 层，六定弦另写消耗全部后回满；不为低定弦虚构消费。
        if (grade >= 6) spend = fire;
        gain = grade >= 6 ? 6 : 4;
      }
      if (d.block === '10400101:3') {
        gain = grade >= 2 ? 4 : 3;
        if (grade >= 2 && !action.row.produce.暗) action.row = { ...action.row, produce: { ...action.row.produce, 暗: 1 } };
      }
    }
    if (!spend && !gain) return;
    fire = Math.min(6, fire - spend + gain);
    if (memory) memory.fire=fire;
    action.signal = { kind: 'hellfire', spent: spend, gained: fire - before + spend };
    action.note = `业火 ${before} → ${fire} 层。${hand && (inventory.暗 ?? 0) >= 2 ? '持有至少两枚暗印记，鬼手伤害提高50%，不消耗暗印记。' : ''}`;
  } };
}
