import type { Equipment } from './loadout';
import type { BuildSelection } from './stats';
import { maxChoice } from '../combat/optimizer/candidates';
import { compareObjective, type Objective } from '../combat/optimizer/pairs';

type Outfit = BuildSelection['equipment'];
type EvaluateOutfits = (outfits: Outfit[], complete: boolean) => Promise<readonly Objective[]>;

/** 逐部位扩展候选，评分由调用方在实际队伍和资源分支中完成。不保留整份面板或假定满印记。
 * 每次只建立一个批次的试穿数组；稳定排序保证同分时不因批次边界而改变入选顺序。 */
export async function searchOutfits(perSlot: readonly Equipment[][], width: number, evaluate: EvaluateOutfits, batchSize = 96) {
  const last = perSlot.reduce((index, items, i) => items.length ? i : index, -1);
  let beam: Outfit[] = [Array(perSlot.length).fill(null)];
  for (const [slot, items] of perSlot.entries()) {
    if (!items.length) continue;
    const next: (Objective & { equipment: Outfit })[] = [];
    const batch: Outfit[] = [];
    const flush = async () => {
      const scores = await evaluate(batch, slot === last);
      if (scores.length !== batch.length) throw Error(`第${slot + 1}部位试穿数量与评分不符`);
      scores.forEach(({ score, coverage, blockedRows }, i) => next.push({ equipment: batch[i], score, coverage, blockedRows }));
      batch.length = 0;
    };
    for (const partial of beam) for (const item of items) {
      const equipment = [...partial];
      equipment[slot] = maxChoice(item);
      batch.push(equipment);
      if (batch.length === batchSize) await flush();
    }
    if (batch.length) await flush();
    next.sort((a, b) => compareObjective(b, a));
    beam = next.slice(0, Math.max(1, width)).map(candidate => candidate.equipment);
  }
  return beam[0];
}
