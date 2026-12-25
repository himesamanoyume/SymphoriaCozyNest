import { remainingEnemyHp, simulateRotation } from './engine';
import type {
  RotationSegment, RotationSolution, RotationSolveInput, RotationSolveOutput, RotationSimulation,
} from './types';

const yieldTick = () => new Promise<void>(resolve => setTimeout(resolve, 0));

function isMissingMarks(result: RotationSimulation): boolean {
  return (result.invalidReason ?? '').startsWith('缺少');
}

function isStructuralFailure(result: RotationSimulation): boolean {
  const reason = result.invalidReason ?? '';
  return reason.startsWith('角色') || reason.startsWith('没有') || reason.startsWith('输出轴为空');
}

function candidateUsable(result: RotationSimulation): boolean {
  return !isMissingMarks(result) && !isStructuralFailure(result);
}

function scoreOf(result: RotationSimulation): number {
  const remaining = remainingEnemyHp(result.finalEnemies);
  if (result.killed) return 1e12 - result.killTimeMs;
  // 没击杀时先看总伤害，再看剩余生命与耗时，避免把低伤害循环排到前面。
  return result.totalDamage - remaining * 0.25 - result.killTimeMs * 0.001;
}

function sortSolutions(a: RotationSolution, b: RotationSolution): number {
  if (a.killed !== b.killed) return a.killed ? -1 : 1;
  if (a.killed && b.killed) return a.killTimeMs - b.killTimeMs || a.totalDamage - b.totalDamage;
  return b.totalDamage - a.totalDamage || a.remainingHp - b.remainingHp || a.killTimeMs - b.killTimeMs;
}

function orderKey(segments: RotationSegment[], order: string[]): string {
  const byId = new Map(segments.map(segment => [segment.id, segment]));
  return order.map(id => {
    const segment = byId.get(id);
    return `${segment?.actor ?? ''}:${segment?.componentKey ?? ''}:${segment?.targets ?? ''}`;
  }).join('|');
}

function simulateOrder(input: RotationSolveInput, order: string[], full: boolean): RotationSimulation {
  const byId = new Map(input.segments.map(segment => [segment.id, segment]));
  const segments = order.map(id => byId.get(id)).filter((segment): segment is RotationSegment => !!segment);
  return simulateRotation({
    segments, actors: input.actors, waves: input.waves, effects: input.effects, data: input.data,
    maxMs: full ? (input.maxMs ?? 120_000) : Math.min(input.maxMs ?? 120_000, 45_000),
    maxCycles: full ? (input.maxCycles ?? 80) : Math.min(input.maxCycles ?? 80, 12),
    collectRows: false, strict: true, signal: input.signal,
  });
}

/** 在已有输出轴的段集合上搜索顺序排列；每个排列循环重复直到全灭或到达上限。 */
export async function solveRotation(input: RotationSolveInput): Promise<RotationSolveOutput> {
  const segments = input.segments;
  if (!segments.length) return { solutions: [], evaluated: 0, reason: '输出轴为空，无法搜索排轴。' };
  if (segments.length > 18) {
    return { solutions: [], evaluated: 0, reason: `输出轴包含 ${segments.length} 段，超过排轴搜索上限 18 段。` };
  }
  const beamWidth = Math.max(8, Math.min(160, input.beamWidth ?? 64));
  const maxResults = Math.max(1, input.maxResults ?? 50);
  const total = segments.length;
  let evaluated = 0;
  type BeamItem = { order: string[]; mask: number; score: number };
  let beam: BeamItem[] = [{ order: [], mask: 0, score: 0 }];
  let lastReason = '';
  for (let depth = 0; depth < total; depth++) {
    input.signal?.throwIfAborted();
    const expanded: BeamItem[] = [];
    for (const item of beam) {
      for (let i = 0; i < total; i++) {
        if (item.mask & (1 << i)) continue;
        const order = [...item.order, segments[i].id];
        const prefix = simulateOrder(input, order, false);
        evaluated++;
        if (!candidateUsable(prefix)) { lastReason = prefix.invalidReason ?? ''; continue; }
        expanded.push({ order, mask: item.mask | (1 << i), score: scoreOf(prefix) });
        if (evaluated % 24 === 0) {
          input.onProgress?.(`正在搜索排轴候选 · 已评估 ${evaluated.toLocaleString('zh-CN')} 个`);
          await yieldTick();
          input.signal?.throwIfAborted();
        }
      }
    }
    if (!expanded.length) {
      return { solutions: [], evaluated, reason: `没有满足印记与时间约束的排轴方案${lastReason ? `：${lastReason}` : ''}` };
    }
    expanded.sort((a, b) => b.score - a.score || a.order.join(':').localeCompare(b.order.join(':')));
    const seenKeys = new Set<string>();
    beam = [];
    for (const item of expanded) {
      const key = item.order.map(id => {
        const seg = segments.find(s => s.id === id)!;
        return `${seg.actor}:${seg.componentKey}:${seg.targets}`;
      }).join('|');
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      beam.push(item);
      if (beam.length >= beamWidth) break;
    }
    input.onProgress?.(`已排 ${depth + 1}/${total} 段，保留 ${beam.length} 个候选`);
    await yieldTick();
  }
  const solutions: RotationSolution[] = [];
  const seenOrders = new Set<string>();
  for (const item of beam) {
    if (item.order.length !== total) continue;
    const key = orderKey(segments, item.order);
    if (seenOrders.has(key)) continue;
    seenOrders.add(key);
    const result = simulateOrder(input, item.order, true);
    evaluated++;
    if (!candidateUsable(result)) { lastReason = result.invalidReason ?? ''; continue; }
    const ordered = item.order.map(id => segments.find(segment => segment.id === id)!);
    solutions.push({
      rank: 0, order: item.order, killTimeMs: result.killTimeMs, totalDamage: result.totalDamage,
      cycles: result.cycles, killed: result.killed, totalMs: result.killTimeMs,
      remainingHp: remainingEnemyHp(result.finalEnemies), segments: ordered,
    });
    if (evaluated % 8 === 0) {
      input.onProgress?.(`正在复算击杀时间 · 已评估 ${evaluated.toLocaleString('zh-CN')} 个`);
      await yieldTick();
      input.signal?.throwIfAborted();
    }
  }
  solutions.sort(sortSolutions);
  const limited = solutions.slice(0, maxResults).map((solution, index) => ({ ...solution, rank: index + 1 }));
  return {
    solutions: limited,
    evaluated,
    reason: limited.length
      ? `按当前输出轴的段集合搜索了 ${evaluated.toLocaleString('zh-CN')} 个排列，前 ${limited.length} 个按击杀时间排序。`
      : `没有可用的排轴结果${lastReason ? `：${lastReason}` : ''}`,
  };
}
