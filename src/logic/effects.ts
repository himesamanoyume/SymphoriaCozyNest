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
  | { kind: 'vulnerability'; amount: EffectAmount; element?: string }
  | { kind: 'resistanceReduction'; amount: EffectAmount; element: string }
  | { kind: 'mitigationReduction'; amount: EffectAmount }
  | { kind: 'defenseReduction'; amount: number }
  | { kind: 'attackReduction'; amount: EffectAmount; trigger: 'iceSpike' | 'hit' }
  | { kind: 'overloadElement'; amount: number; element: string }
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
  /** 这条来源本循环实际生效的层数（由调用方按可数触发算好）。 */
  layers?: number;
}

/** 把 EffectAmount 落成具体数值；缩放属性缺数据时返回 null。 */
export function resolveAmount(amount: EffectAmount, ctx: Pick<EffectContext, 'sourceBase' | 'sourceTotal'>): number | null {
  if (typeof amount === 'number') return amount;
  const { base, cap, scale } = amount;
  const stat = ctx[scale.basis][scale.attribute];
  if (!Number.isFinite(stat)) return null;
  return Math.min(cap ?? Infinity, base + stat / scale.per * scale.gain);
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
    const value = resolveAmount(e.amount, ctx);
    if (value === null) continue;
    result[e.attribute] = (result[e.attribute] ?? 0) + value * Math.min(e.maxStacks ?? 1, ctx.layers ?? 1);
  }
  return result;
}

/** 同类减防取最高，同一条效果按已发生的命中层数累计，单位为百分数。 */
export function resolvedReduction(source: EffectSource, layers: number): number {
  let reduction = 0;
  for (const e of source.effects) if (e.kind === 'defenseReduction' && e.target.scope === 'enemy') {
    reduction = Math.max(reduction, Math.round(e.amount * 100 * Math.min(layers, e.maxStacks ?? 1)) / 100);
  }
  return reduction;
}

/** 三类目标属性分开交接；只有缺少原生归属的正文估算仍用独立易伤。 */
export interface TargetDebuffs {
  all:number;
  elements:Record<string,number>;
  resistanceReduction?:Record<string,number>;
  mitigationReduction?:number;
}
export function resolvedVulnerability(source: EffectSource, ctx: EffectContext): TargetDebuffs {
  const out:TargetDebuffs = { all: 0, elements: {} };
  for (const e of source.effects) {
    if (e.kind !== 'vulnerability' && e.kind!=='resistanceReduction' && e.kind!=='mitigationReduction') continue;
    if (e.target.scope !== 'enemy') continue;
    const value = resolveAmount(e.amount, ctx);
    if (value === null) continue;
    const total = value * Math.min(e.maxStacks ?? 1, ctx.layers ?? 1);
    if(e.kind==='resistanceReduction') {
      const map=out.resistanceReduction??={};
      map[e.element]=(map[e.element]??0)+total;
    } else if(e.kind==='mitigationReduction') out.mitigationReduction=(out.mitigationReduction??0)+total;
    else if (e.element) out.elements[e.element] = (out.elements[e.element] ?? 0) + total;
    else out.all += total;
  }
  return out;
}

export function targetMods(buff:TargetDebuffs,prior?:TargetDebuffs) {
  const delta=(map:Record<string,number>,old?:Record<string,number>)=>Object.fromEntries(Object.entries(map)
    .map(([el,n])=>[el,Math.max(0,n-(old?.[el]??0))]).filter(([,value])=>value));
  return { vulnerability:Math.max(0,buff.all-(prior?.all??0)), vulnerabilityElement:delta(buff.elements,prior?.elements),
    mitigationReduction:Math.max(0,(buff.mitigationReduction??0)-(prior?.mitigationReduction??0)),
    resistanceReduction:buff.resistanceReduction && delta(buff.resistanceReduction,prior?.resistanceReduction) };
}
