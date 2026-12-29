import type { FactorDef } from '../../logic/petBuild';
import type { TargetProfile } from '../../logic/damage';

// 先天因子每只只能装备一个。数值为基点，不放进永久六维，更不能用于放大其他技能的基础属性缩放。
type Panel = Record<string, number>;
interface FactorRule {
  opening?: Panel;
  startSeconds?: number;
  prior?: 'mark' | '雷' | 'ailment';
  perContact?: number;
  tenth?: number;
  brokenOverload?: number;
}
const rules: Record<string, FactorRule> = {
  '536005': { opening: { 7: 380 } },
  '536016': { prior: '雷', opening: { 1001: 1350 } },
  '536017': { opening: { 53: 2000 } },
  '536019': { prior: 'ailment', opening: { 21: 2000 } },
};
for (let i = 0; i < 3; i++) {
  rules[532038 + i] = { opening: { 7: [1000, 1500, 2000][i] } };
  rules[532041 + i] = { perContact: [40, 60, 80][i] };
  rules[532044 + i] = { brokenOverload: [50, 75, 100][i] };
  rules[532047 + i] = { opening: { 7: [500, 800, 1000][i], 8: [1130, 1700, 2270][i] } };
  rules[532050 + i] = { opening: { 1001: [1000, 1500, 2000][i] } };
  rules[532053 + i] = { prior: 'mark', opening: { 1229: [1560, 2340, 3120][i] } };
  const amount = [500, 750, 1000][i];
  rules[532056 + i] = { startSeconds: 15, opening: { 1001: amount, 1003: amount } };
  rules[532059 + i] = { tenth: [870, 1310, 1750][i] };
}
export const techniqueFactorIds = new Set(Object.keys(rules));
export interface PriorSupply { mark: boolean; thunder: boolean; ailment: boolean }

/** 只读 selectedFactors 已确认合法的因子。前置情报来自队友奇波，不能从角色轴末库存倒推。 */
export function techniqueFactor(factors: readonly FactorDef[], supply?: PriorSupply, facts?: import('./petProgram').PetCastFacts) {
  const factor = factors.find(f => techniqueFactorIds.has(f.id));
  if (!factor) return;
  const rule = rules[factor.id];
  if (rule.startSeconds && (facts?.elapsed ?? 0) >= rule.startSeconds) return;
  if (rule.prior && !supply?.[rule.prior === '雷' ? 'thunder' : rule.prior]) return;
  return {
    name: factor.name,
    startSeconds: rule.startSeconds,
    opening: rule.opening,
    after: factor.id==='536005'?{seconds:30,limit:5}:/^53205[012]$/.test(factor.id)?{seconds:8,limit:1}:undefined,
    limit: rule.perContact ? 20 : rule.tenth ? 10 : 0,
    attack(contacts: number) {
      if (rule.perContact) return Math.min(20, contacts) * rule.perContact;
      return contacts >= 10 ? rule.tenth ?? 0 : 0;
    },
    overload(target: TargetProfile) {
      return target.broken && target.canBreak !== false ? rule.brokenOverload ?? 0 : 0;
    },
  };
}
