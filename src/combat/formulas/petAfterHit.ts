import type { PetPart } from '../rules/petSecondary';

// hero-damage-local 的同级数值只佐证比例。适用伤害、逐击取整、暴击独立性和刷新仍是估算。
export const afterHitTraits = {
  '5101210': { el: 510121001, percent: 7 },
  '5101218': { el: 510121802, percent: 30 },
};

/** 只读已计分的主控奇波轴首直伤。命中次数与伤害组数不同；同次施放共享概率分支，
 * 先分支内逐击计算至少一次暴击，再对施放分支加权，不能把每击平均暴击率重新连乘。 */
export function petAfterHit(id: string, parts: readonly PetPart[], breakable?: boolean) {
  if (id !== '5101210' && id !== '5101218') return;
  const direct = parts.filter(p => p.component.category === '奇波特技' && !p.component.secondary && p.component.type === 'normal');
  if (!direct.length) return;
  const { percent } = afterHitTraits[id];
  if (id === '5101210') {
    const damage = direct.reduce((sum, part) => sum + part.damage, 0);
    const amount = Math.round(damage * percent / 100);
    return { kind: 'drain' as const, damage, amount,
      text: `按轴首直伤期望 ${damage} 估算，本奇波理论吸血 ${amount}。未计附伤、超限、受疗加成和溢出。` };
  }
  if (breakable === false) return;
  const chance = direct[0].outcomes.reduce((sum, branch, i) => {
    const miss = direct.reduce((p, part) => p * (1 - part.outcomes[i].result.critRate) ** part.component.hits, 1);
    return sum + branch.probability * (1 - miss);
  }, 0);
  return { kind: 'stagger' as const, chance, percent, seconds: 5,
    text: `按已记录直击独立暴击估算，至少一次暴击的概率为 ${Number((chance * 100).toFixed(2))}%。只提高本奇波后续架势破坏效率，不等于目标已破架势。` };
}
