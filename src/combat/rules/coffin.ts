import type { AxisEntry } from '../../logic/axis';
import type { DamageComponent, ParsedSkill } from '../../logic/skills';
import type { HeroSegmentBundle } from '../../logic/heroSegments';
import { actionOf, castSequence } from '../engine/casts';
import type { HeroAction } from '../engine/heroActions';
import { resolveHeroFormula } from '../formulas/hero';

/** 二定弦冲击有独立的客户端等级行。Wiki 仍列旧元素 480141014，不用它替代 031。 */
export function compileCoffin(skill: ParsedSkill, data: HeroSegmentBundle | null, grade: number) {
  if (grade < 2 || !data?.formulas || !['10101412', '10101413'].includes(skill.id)) return;
  const echo = skill.id === '10101412';
  const skillId = echo ? '48014107' : '48014108', elementId = echo ? 480141031 : 480141037, level = skill.level;
  const rule = resolveHeroFormula(data.formulas, { skillId, elementId, level }, grade);
  const config = data.formulas.elements[elementId];
  if (data.tree.skills[skillId]?.[1] !== skill.id || rule?.kind !== 'damage' || rule.basis !== 'ATK'
    || config.type !== 2 || config.element !== 5 || !data.names.elements[elementId]?.[0].includes('定弦2 冲击波 hit1~2')
    || rule.ratio * 2 !== 150 + (level - 1) * 15) throw Error(`木棺二定弦冲击来源变化 ${skillId}@${level}`);
  const name = '木棺 · 二定弦冲击';
  const wave: DamageComponent = { key: `${skill.id}:coffin:wave`, name, label: `${name} · ${rule.ratio}% ×2`,
    ratio: rule.ratio, hits: 2, basis: 'ATK', element: '冰', category: skill.kind, type: 'normal', canCrit: true,
    summon: true, secondary: true, native: true, nativeSkillId: skillId, nativeElementId: elementId, hitEvidence: 'label',
    formula: { id: rule.evidence.formula, rows: rule.evidence.rows, ratio: rule.ratio, baseRatio: rule.baseRatio, gradeBonusBp: rule.gradeBonusBp },
    sourceText: '按召唤木棺时施放一次冲击估算。采用客户端二定弦独立元素与对应技能等级，按角色面板计算。' };
  for (const d of skill.damage) if (!d.reference && (echo ? d.summonCast : !d.summon && actionOf(d) === '星决技')) d.coffinWave = wave;
}

/** 计时轴按召唤时刻启动六轮，升级只改下一轮形态。一个召唤窗口内已手填合法周期段时，整窗按手填。
 * 旧轴没有时间，不从行数推断经过了多少轮。 */
export function coffinActions(entries: AxisEntry[], grade: number, clock?: readonly number[]) {
  let expires = Infinity;
  const casts = castSequence(entries.map(e => e.component));
  const result: HeroAction[] = [];
  let stage = 0, waves = 0, summonedBy = -1;
  const seen = new Set<string>();
  const written = new Map<number, number>();
  for (const [i, e] of entries.entries()) if (!e.component.reference && e.component.summonCast) {
    const { cast } = casts[i];
    written.set(cast, (written.get(cast) ?? 0) + (e.produce['冰'] ?? 0));
  }
  const wave = (action: HeroAction) => {
    waves++;
    if (waves % 2 !== 0 || action.row.produce['冰']) return;
    action.row = { ...action.row, produce: { ...action.row.produce, 冰: 1 } };
  };
  let scheduled: { origin: number; at: number; cycle: number; groups: DamageComponent[][] } | undefined;
  const manualStage = (d: DamageComponent) => {
    if (d.reference || d.inactiveVariant || !d.summon || d.summonCast) return;
    const key = d.block ?? d.key;
    if (key.startsWith('10101412:')) return key === '10101412:1' ? 1 : key === '10101412:2' ? 2 : 3;
  };
  function upgrade(d: DamageComponent) {
    const kind = actionOf(d);
    if (kind === '星决技') return 2;
    return kind === '星鸣技' || kind === '星携技' || d.nativeSkillId === '10101404' ? 1 : 0;
  }
  // 只允许当时形态正确的手填组接管周期。错误形态仍保留原行解释，不吞掉本轮合法的自动攻击。
  function hasManual(origin: number) {
    if (!clock) return false;
    let projected = stage;
    for (let i = origin + 1; i < entries.length && clock[i] <= expires; i++) {
      const d = entries[i].component;
      if (manualStage(d) === projected) return true;
      if (clock[i] === expires) break;
      if (casts[i].start) projected = Math.min(3, projected + upgrade(d));
    }
    return false;
  }
  function flush(until: number) {
    if (!scheduled) return;
    while (scheduled.cycle <= 6) {
      const time = (Math.round(scheduled.at * 1000) + scheduled.cycle * 3000) / 1000;
      if (time > until) break;
      for (const component of scheduled.groups[stage - 1]) {
        const parent = scheduled.origin;
        const pulse: HeroAction = { parent, time, derived: '木棺周期',
          row: { component, hits: entries[parent].hits, produce: {}, consume: {} },
          note: `木棺第${scheduled.cycle}轮，按第${stage}型结算，沿用召唤行目标数。` };
        if (component.key === '10101412:4') wave(pulse);
        result.push(pulse);
      }
      scheduled.cycle++;
    }
  }
  for (const [parent, row] of entries.entries()) {
    const now = clock?.[parent] ?? 0;
    flush(now);
    const d = row.component, { cast, start } = casts[parent];
    const lastManual = now === expires && manualStage(d) === stage;
    if (now >= expires && !lastManual) { stage = waves = 0; summonedBy = -1; expires = Infinity; scheduled = undefined; seen.clear(); }
    const action: HeroAction = { row, parent };
    result.push(action);
    if (d.reference) continue;
    const key = d.block ?? d.key;
    if (key === '10101413:1') {
      if (summonedBy !== cast || seen.has(d.key)) action.blocked = '仅首次星决召唤木棺时可用；已有木棺则只升级';
      else seen.add(d.key);
      continue;
    }
    if (d.summon && !d.summonCast) {
      const required = manualStage(d) ?? 3;
      if (stage !== required) action.blocked = `需要木棺第${required}型，${stage ? `当前第${stage}型` : '尚未召唤'}`;
      else if (key === '10101412:4') wave(action);
      continue;
    }
    if (!start) continue;
    const kind = actionOf(d), echo = kind === '星鸣技', ultimate = kind === '星决技';
    const levels = upgrade(d);
    if (!levels) continue;
    if (echo && grade >= 4 && (written.get(cast) ?? 0) < 2) {
      action.row = { ...row, produce: { ...row.produce, 冰: (row.produce['冰'] ?? 0) + 1 } };
    }
    if (!stage && (echo || ultimate)) {
      stage = ultimate || grade >= 4 ? 2 : 1;
      expires = (Math.round(now * 1000) + 18000) / 1000;
      if (ultimate) summonedBy = cast;
      action.signal = { kind: 'coffinSummon', afterHit: 0 };
      if (clock && d.coffinCycles && !hasManual(parent)) scheduled = { at: now, origin: parent, cycle: 1, groups: d.coffinCycles };
      action.note = `按首次召唤木棺第${stage}型估算，${scheduled ? '每3秒一轮，共6轮，升级从下一轮生效' : '该窗口仅结算手填的周期攻击'}。`;
      if (grade >= 2 && d.coffinWave) {
        const extra: HeroAction = { parent, derived: '木棺冲击', row: { component: d.coffinWave, hits: row.hits, consume: {}, produce: {} } };
        wave(extra);
        result.push(extra);
      }
    } else if (stage && stage < 3) {
      stage = Math.min(3, stage + levels);
      action.signal = { kind: 'coffinUpgrade', afterHit: 0 };
      action.note = `木棺升级至第${stage}型，只计一次升级，不重复召唤。`;
    }
  }
  // 末行不是战斗结束；已经召唤的木棺按完整周期结算，后续到账不能倒借给原轴。
  flush(Infinity);
  return result;
}
