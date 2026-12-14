/** 槽位携带不同奇波，且行动顺序可能不同，两个排列分别评估。 */
export function orderedPairs<T extends { id: string }>(roster: readonly T[], main: string): [T, T][] {
  const support = roster.filter(item => item.id !== main);
  return support.flatMap(first => support.filter(second => second.id !== first.id)
    .map(second => [first, second] as [T, T]));
}

/** 交换完整队友而不是只换角色 ID；定弦、职业装备、灵子、奇波和因子一起移动。
 * 仅构造候选，不能复用换位前的资源分支和分数。 */
export function reverseSupports<T>(team: readonly T[], mainIndex: number): T[] {
  const [a, b] = [0, 1, 2].filter(i => i !== mainIndex);
  const trial = [...team];
  [trial[a], trial[b]] = [team[b], team[a]];
  return trial;
}

export interface Objective { coverage: number; score: number; blockedRows?: readonly unknown[] }
export function compareObjective(a: Objective, b: Objective): number {
  // 消费不足不再重复罚分。相同印记满足率时，缺少前置、不能执行整条轴的候选不能靠高面板获胜。
  return a.coverage - b.coverage || (b.blockedRows?.length ?? 0) - (a.blockedRows?.length ?? 0) || a.score - b.score;
}
