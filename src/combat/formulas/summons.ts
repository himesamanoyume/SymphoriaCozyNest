import type { DamageComponent, ParsedSkill } from '../../logic/skills';
import type { HeroSegmentBundle } from '../../logic/heroSegments';
import { resolveHeroFormula } from './hero';

export function isSummonHit(d: DamageComponent): boolean {
  return d.summon ?? (!!d.nativeSkillId?.startsWith('48') || d.nativeAction === '露米' || d.name === '露米');
}

interface Attack {
  name: string;
  owner: string;
  parts: [number, number][];
  cast?: boolean;
  evidence?: 'description' | 'label';
}

// 每一条都对应一次实际攻击。木棺的形态互斥，不把18秒内所有可能的技能一并加到星鸣上。
const attacks: Record<string, Attack> = {
  '10101412:0': { name: '木棺 · 砸地', owner: '48014101', parts: [[480141008, 1], [480141009, 3]], cast: true },
  '10101412:1': { name: '木棺初始型 · 魄影', owner: '48014103', parts: [[480141023, 3]], evidence: 'description' },
  '10101412:2': { name: '木棺第二型 · 魄影', owner: '48014104', parts: [[480141010, 6]], evidence: 'description' },
  '10101412:3': { name: '木棺第三型 · 魂影', owner: '48014105', parts: [[480141015, 3], [480141016, 9]], evidence: 'description' },
  '10101412:4': { name: '木棺第三型 · 冲击', owner: '48014105', parts: [[480141014, 2]] },
  '10101413:1': { name: '木棺 · 星决召唤', owner: '48014102', parts: [[480141018, 1], [480141019, 3]] },
  '10800213:1': { name: '勇气之灵 · 降临', owner: '31096304', parts: [[310963005, 1]] },
  '10800213:2': { name: '勇气之灵 · 啃咬', owner: '31096301', parts: [[310963001, 4]] },
  '10800213:3': { name: '勇气之灵 · 撕裂', owner: '31096302', parts: [[310963003, 1]] },
  '10800213:4': { name: '勇气之灵 · 冰锥', owner: '31096303', parts: [[310963013, 5]] },
};

/** 保留旧轴的原生元素键。跨页的星决召唤仍按星决所选等级编译，而不是沿用星鸣等级。 */
export function compileSummons(skill: ParsedSkill, data: HeroSegmentBundle | undefined, grade: number, legacy: Map<number, string>) {
  const rows = new Map<string, DamageComponent[]>();
  for (const text of skill.damage) {
    const rule = attacks[text.key];
    if (!rule) continue;
    const { owner, parts, name } = rule;
    const fallback = { ...text, name, summon: true, summonCast: !!rule.cast,
      sourceText: `${text.sourceText} · 按角色面板估算。${owner.startsWith('480141') ? '计时轴未手填木棺周期时按每3秒自动攻击。' : '勇气之灵按录入攻击结算。'}` };
    rows.set(text.key, [fallback]);
    const parent = owner === '48014102' ? '10101412' : skill.id;
    if (data?.tree.skills[owner]?.[1] !== parent || !data.formulas) continue;
    const children: DamageComponent[] = [];
    let sum = 0;
    for (const [elementId, hits] of parts) {
      const ref = { skillId: owner, level: skill.level, elementId };
      const formula = resolveHeroFormula(data.formulas, ref, grade);
      const local = data.local.skills[owner]?.[skill.level]?.find(([id]) => id === elementId);
      const config = data.formulas.elements[elementId];
      const element = ['无','火','风','地','木','冰','水','雷','光','暗'][config?.element];
      if (!local || formula?.kind !== 'damage' || formula.baseRatio !== local[1] || element !== text.element
        || formula.basis !== text.basis || ![1, 2].includes(config.type)) break;
      const partName = parts.length > 1 ? `${name} · 第${children.length + 1}组` : name;
      const oldKey = legacy.get(elementId);
      const moved = owner === '48014102' ? `10101412:seg:${elementId === 480141018 ? 2 : 3}` : undefined;
      const key = parts.length === 1 ? text.key : oldKey ?? `${skill.id}:summon:${elementId}`;
      sum += formula.baseRatio * hits;
      children.push({ ...fallback, key, name: partName, hits, native: true, nativeAction: name,
        label: `${partName} · ${formula.ratio}%${hits > 1 ? ` ×${hits}` : ''}`,
        legacyKey: moved ?? (oldKey && key !== oldKey ? oldKey : undefined), block: parts.length > 1 ? text.key : undefined,
        nativeSkillId: owner, nativeElementId: elementId, recovery: config.recovery, nativeLabel: data.names.elements[elementId]?.[0],
        hitEvidence: rule.evidence ?? 'label', ratio: formula.ratio, formula: { id: formula.evidence.formula,
          rows: formula.evidence.rows, ratio: formula.ratio, baseRatio: formula.baseRatio, gradeBonusBp: formula.gradeBonusBp } });
    }
    if (children.length !== parts.length || Math.abs(sum - text.ratio) > 0.501) continue;
    rows.set(text.key, parts.length > 1 ? [{ ...fallback, reference: true }, ...children] : children);
  }
  return rows;
}
