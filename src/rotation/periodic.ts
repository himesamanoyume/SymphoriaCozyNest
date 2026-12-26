import type { PetOutcome } from '../combat/rules/petSecondary';

/** 每次施加单独保留来源面板。按新层替代最早层估算，未触发的概率仍让旧层继续跳。 */
export interface PeriodicStacks {
  limit: number;
  outcomes: PetOutcome[];
  /** 更晚施加的同名效果占用后，当前来源还能保留 0..limit 层的概率。 */
  available: number[];
}

export function periodicStacks(limit:number, ticks:number, outcomes:PetOutcome[]): PeriodicStacks {
  const available=Array<number>(limit+1).fill(0);
  available[limit]=1;
  return {limit,available,outcomes:outcomes.map(o=>({...o,result:{...o.result,
    component:{...o.result.component,hits:o.result.component.hits/ticks},normal:o.result.normal/ticks,
    critical:o.result.critical/ticks,expected:o.result.expected/ticks}}))};
}

export function reserveNewStacks(prior:PeriodicStacks, newer:PeriodicStacks): PeriodicStacks {
  const occupied=Array<number>(newer.limit+1).fill(0);
  for (const o of newer.outcomes) occupied[o.result.component.hits]+=o.probability;
  occupied[0]=Math.max(0,1-occupied.reduce((sum,p)=>sum+p,0));
  const available=Array<number>(prior.limit+1).fill(0);
  for(const [space,weight] of prior.available.entries()) if(weight) {
    for(const [count,chance] of occupied.entries()) if(chance) available[Math.max(0,space-count)]+=weight*chance;
  }
  return {...prior,available};
}

export function remainingOutcomes(stacks:PeriodicStacks) {
  const result:PetOutcome[]=[];
  for (const o of stacks.outcomes) {
    const full=o.result.component.hits;
    const weights=Array<number>(full+1).fill(0);
    for(const [space,chance] of stacks.available.entries()) weights[Math.min(full,space)]+=chance;
    for(let hits=1;hits<=full;hits++) {
      const probability=weights[hits]*o.probability;
      if (!probability) continue;
      const scale=hits/full;
      result.push({probability,labels:hits===full?o.labels:[...o.labels,`刷新后保留${hits}层`],result:{...o.result,
        component:{...o.result.component,hits},normal:o.result.normal*scale,critical:o.result.critical*scale,expected:o.result.expected*scale}});
    }
  }
  return result;
}
