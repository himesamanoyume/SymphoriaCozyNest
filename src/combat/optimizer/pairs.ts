/** 槽位携带不同奇波，且行动顺序可能不同，两个排列分别评估。 */
export function orderedPairs<T extends { id: string }>(roster: readonly T[], main: string): [T, T][] {
  const support = roster.filter(item => item.id !== main);
  return support.flatMap(first => support.filter(second => second.id !== first.id)
    .map(second => [first, second] as [T, T]));
}

export interface Objective { coverage: number; score: number }
export function compareObjective(a: Objective, b: Objective): number {
  return a.coverage - b.coverage || a.score - b.score;
}
