// 计算层只解释结构化效果；描述和出处属于数据，不用于推断效果。
export type Recipient = {
  scope: 'self' | 'partner' | 'party' | 'main' | 'enemy';
  kind?: 'hero' | 'pet';
  elements?: readonly string[];
};

export type EffectAmount = number | {
  base: number;
  scale: { basis: 'sourceBase' | 'sourceTotal'; attribute: string; per: number; gain: number };
  cap?: number;
};

export type CombatEffect = {
  target: Recipient;
  duration?: number;
  condition?: string;
  maxStacks?: number;
  stackGroup?: string;
} & (
  | { kind: 'attribute'; attribute: string; amount: EffectAmount }
  | { kind: 'damage' | 'heal' | 'shield'; basis: string; ratio: number; element?: string; hits?: number }
  | { kind: 'mark'; action: 'gain' | 'consume'; element: string; count: number }
);

export interface EffectSource {
  id: string;
  label: string;
  text: string;
  reference: string;
  effects: readonly CombatEffect[];
}

export interface EffectContext {
  targetKind: 'hero' | 'pet' | 'enemy';
  targetElements: readonly string[];
  isSelf?: boolean;
  isPartner?: boolean;
  isMain?: boolean;
  sourceBase: Record<string, number>;
  sourceTotal: Record<string, number>;
}

export function resolvedAttributes(source: EffectSource, ctx: EffectContext): Record<string, number> {
  const result: Record<string, number> = {};
  for (const e of source.effects) {
    if (e.kind !== 'attribute') continue;
    const { scope, kind, elements } = e.target;
    if ((scope === 'enemy') !== (ctx.targetKind === 'enemy')) continue;
    if (scope === 'self' && !ctx.isSelf || scope === 'partner' && !ctx.isPartner || scope === 'main' && !ctx.isMain) continue;
    if (kind && kind !== ctx.targetKind) continue;
    if (elements && !elements.some(el => ctx.targetElements.includes(el))) continue;
    let value = e.amount;
    if (typeof value !== 'number') {
      const { base, cap, scale } = value;
      const stat = ctx[scale.basis][scale.attribute];
      if (!Number.isFinite(stat)) continue;
      value = Math.min(cap ?? Infinity, base + stat / scale.per * scale.gain);
    }
    result[e.attribute] = (result[e.attribute] ?? 0) + value * (e.maxStacks ?? 1);
  }
  return result;
}
