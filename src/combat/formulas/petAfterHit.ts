import type { PetPart } from '../rules/petSecondary';
import { hitExpectation, roundExpectation } from '../../logic/damage';

// 吸血的伤害来源开关由逐档原始元素核对。铁蹄的独立性和刷新仍是估算。
export const afterHitTraits = {
  '5101210': { el: 510121001, percent: 7 },
  '5101218': { el: 510121802, percent: 30 },
};

// 当前六种野性撕咬只有影蝠的九次低倍率攻击显式禁用吸血。裂伤与实付风超限均回读属性31。
export const leechDisabled=500575000;
function leech(part:PetPart) {
  const d=part.component;
  return d.category==='奇波特技'&&!d.secondary&&d.type==='normal'&&d.nativeElementId!==leechDisabled
    ||part.periodic?.layerId===14003||d.key==='50012002:paid:风';
}

/** 命中次数与伤害组数不同；同次施放共享概率分支，
 * 先分支内逐击计算至少一次暴击，再对施放分支加权，不能把每击平均暴击率重新连乘。 */
export function petAfterHit(id: string, parts: readonly PetPart[], breakable?: boolean) {
  if (id !== '5101210' && id !== '5101218') return;
  const direct = parts.filter(p => p.component.category === '奇波特技' && !p.component.secondary && p.component.type === 'normal');
  if (!direct.length) return;
  const { percent } = afterHitTraits[id];
  if (id === '5101210') {
    const rate=Math.fround(percent/100);
    const unit=(n:number)=>n>0?Math.trunc(Math.max(1,Math.fround(Math.fround(n)*rate))):0;
    let damage=0,expected=0;
    for(const part of parts)if(leech(part)){
      damage+=part.damage;
      for(const {probability,result} of part.outcomes){
        const hits=result.component.hits;
        if(hits>0)expected+=probability*hits*hitExpectation(unit(result.normal/hits),unit(result.critical/hits),result.critRate);
      }
    }
    const amount=roundExpectation(expected);
    return { kind: 'drain' as const, damage, amount,
      text: `按允许吸血的轴首伤害期望 ${damage} 估算，本奇波理论吸血 ${amount}。每击分别按普通与暴击伤害保底一点、截尾，再求期望。未扣敌方护盾和自身溢出。` };
  }
  if (breakable === false) return;
  const chance = direct[0].outcomes.reduce((sum, branch, i) => {
    const miss = direct.reduce((p, part) => p * (1 - part.outcomes[i].result.critRate) ** part.component.hits, 1);
    return sum + branch.probability * (1 - miss);
  }, 0);
  return { kind: 'stagger' as const, chance, percent, seconds: 5,
    text: `按已记录直击独立暴击估算，至少一次暴击的概率为 ${Number((chance * 100).toFixed(2))}%。只提高本奇波后续架势破坏效率，不等于目标已破架势。` };
}
