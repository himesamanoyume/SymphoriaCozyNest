import type { HeroSegmentBundle } from '../../logic/heroSegments';
import type { DamageComponent, ParsedSkill } from '../../logic/skills';
import { resolveHeroFormula } from './hero';

/** 一条正文可以对应多组。可选追加与互斥变体不得加入本体的合计。 */
export interface SegmentGroup {
  text: DamageComponent;
  parts: DamageComponent[];
  /** 同一正文给出多种独立按键的单次伤害，按键之间不能累加。 */
  alternatives?: boolean;
}

export function baseTotal(rows: readonly DamageComponent[]) {
  return rows.reduce((n, d) => n + (d.baseTotal ?? (d.formula?.baseRatio ?? d.ratio) * d.hits), 0);
}

export function matchesTotal(total: number, ratio: number) {
  return Number.isFinite(total) && Math.abs(total - ratio) <= 0.501;
}

/** 显式指定子动作的分支和召唤物也必须在同级等级表、父键和公式三处一致。 */
export function nativeAttack(skill: ParsedSkill, data: HeroSegmentBundle, grade: number, text: DamageComponent,
  owner: string, elementId: number, hits: number, key: string, name: string, source = skill.id) {
  if (!data.formulas || (owner !== source && data.tree.skills[owner]?.[1] !== source)) return;
  const f = resolveHeroFormula(data.formulas, { skillId: owner, elementId, level: skill.level }, grade);
  const local = data.local.skills[owner]?.[skill.level]?.find(([id]) => id === elementId);
  const config = data.formulas.elements[elementId];
  if (!local || f?.kind !== 'damage' || local[1] !== f.baseRatio || text.basis !== f.basis ||
    '无火风地木冰水雷光暗'[config.element] !== text.element || ![1, 2].includes(config.type)) return;
  return {
    key, name, label: `${name} · ${f.ratio}%${hits > 1 ? ` ×${hits}` : ''}`, hits, ratio: f.ratio,
    native: true, nativeSkillId: owner, nativeElementId: elementId, recovery: config.recovery,
    formula: { id: f.evidence.formula, rows: f.evidence.rows, baseRatio: f.baseRatio, ratio: f.ratio, gradeBonusBp: f.gradeBonusBp },
  };
}

/** 键、动作归属和付款留在同一编辑行，末击只替换实际命中的原生元素。 */
export function finalHit(d: DamageComponent): DamageComponent {
  const last = d.finalElement;
  return last ? { ...d, hits: 1, finalElement: undefined, nativeElementId: last.id, recovery: last.recovery, formula: last.formula } : d;
}

/** 露米星鸣的第一击直连基础元素，只有后四击走持有量判断。重击弹道直接引用另一基础元素。 */
export function lumiHit(d:DamageComponent,index:number,wind:number) {
  if(index>0 && wind>=3 && d.nativeElementId===107001138 && d.heldVariant?.nativeElementId===107001159)return d.heldVariant;
  return d;
}

/** 一次性生成所有参考行。旧动作可能已占用正文键，展示行此时使用独立键。
 * 保留交错连段和可选协同原来的顺序，不依赖相邻位置来计算合计。 */
export function withReferences(rows: DamageComponent[], groups: Iterable<SegmentGroup>, strict: boolean) {
  const first = new Map<DamageComponent, DamageComponent>();
  for (const { text, parts, alternatives } of groups) {
    if (!parts.length || text.mark || text.markParent || text.castOnly || text.type === 'overload') continue;
    const branches = alternatives ? parts.map(part => [part]) : [parts];
    for (const branch of branches) {
      const head = branch[0];
      const total = baseTotal(branch);
      if (strict && !matchesTotal(total, text.ratio)) throw Error(`基础倍率合计不符 ${text.key}: ${total}/${text.ratio}`);
      if (branch.length === 1 && head.hits === 1) continue;
      const key = alternatives || branch.some(d => d.key === text.key) ? `${head.key}:total` : text.key;
      const name = alternatives ? head.name : text.name;
      first.set(head, { ...text, name, key, label: `${name} · ${text.ratio}%`, reference: true, castGroup: undefined });
      // 旧轴中的动作归属由 block 决定；可选协同、单行多击不更改施放边界。
      for (const part of branch) if (part.block !== key) part.referenceKey = key;
    }
  }
  return rows.flatMap(d => first.has(d) ? [first.get(d)!, d] : [d]);
}
