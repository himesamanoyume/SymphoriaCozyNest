import { ROTATION_TIME_LIMIT_MS, createRotationRunner, remainingEnemyHp, simulateRotation, type RotationRunner } from './engine';
import type {
  RotationSegment, RotationSolution, RotationSolveInput, RotationSolveOutput, RotationSimulation,
} from './types';

const yieldTick = () => new Promise<void>(resolve => setTimeout(resolve, 0));

function isMissingMarks(result: RotationSimulation): boolean {
  const reason = result.invalidReason ?? '';
  return reason.includes('印记不足') || (reason.includes('缺少') && reason.includes('印记'));
}

function isMissingEnergy(result: RotationSimulation): boolean {
  return (result.invalidReason ?? '').includes('能量不足');
}

function isStructuralFailure(result: RotationSimulation): boolean {
  const reason = result.invalidReason ?? '';
  return reason.startsWith('角色') || reason.startsWith('没有') || reason.startsWith('输出轴为空');
}

function candidateUsable(result: RotationSimulation): boolean {
  return !isMissingMarks(result) && !isMissingEnergy(result) && !isStructuralFailure(result);
}

function scoreOf(result: RotationSimulation): number {
  const remaining = remainingEnemyHp(result.finalEnemies);
  if (result.killed) return 1e12 - result.killTimeMs;
  return result.totalDamage - remaining * 0.25 - result.killTimeMs * 0.001;
}

function scoreOfRunner(runner: RotationRunner): number {
  if (runner.killed) return 1e12 - runner.killTimeMs;
  return runner.totalDamage - runner.remainingHp() * 0.25 - runner.timeMs * 0.001;
}

function sortSolutions(a: RotationSolution, b: RotationSolution): number {
  if (a.killed !== b.killed) return a.killed ? -1 : 1;
  if (a.killed && b.killed) return a.killTimeMs - b.killTimeMs || a.totalDamage - b.totalDamage;
  return b.totalDamage - a.totalDamage || a.remainingHp - b.remainingHp || a.killTimeMs - b.killTimeMs;
}

function orderKey(pool: readonly RotationSegment[], order: string[]): string {
  const byId = new Map(pool.map(segment => [segment.id, segment]));
  return order.map(id => {
    const segment = byId.get(id);
    return `${segment?.actor ?? ''}:${segment?.componentKey ?? ''}:${segment?.targets ?? ''}`;
  }).join('|');
}

function simulateOrder(input: RotationSolveInput, pool: readonly RotationSegment[], order: string[], full: boolean): RotationSimulation {
  const byId = new Map(pool.map(segment => [segment.id, segment]));
  const segments: RotationSegment[] = [];
  for (const id of order) {
    const segment = byId.get(id);
    if (segment) segments.push(segment);
  }
  const maxMs = input.maxMs ?? ROTATION_TIME_LIMIT_MS;
  return simulateRotation({
    segments, actors: input.actors, waves: input.waves, effects: input.effects, data: input.data,
    maxMs: full ? maxMs : Math.min(maxMs, 45_000),
    collectRows: false, strict: true, signal: input.signal,
  });
}

function makeSolution(order: string[], segments: RotationSegment[], result: RotationSimulation): RotationSolution {
  // 应用候选时输出轴需要逐段展示第一击、后续段与派生段，所以展平施放内的 parts。
  const flat = segments.flatMap(segment => segment.parts?.length ? segment.parts : [segment]);
  return {
    rank: 0, order, killTimeMs: result.killTimeMs, totalDamage: result.totalDamage,
    killed: result.killed, totalMs: result.killTimeMs,
    remainingHp: remainingEnemyHp(result.finalEnemies), segments: flat,
  };
}

/** 自动模式：从 t=0 连续生成动作段（可重复施放同一动作，受冷却/能量约束），直到击杀或达到搜索上限。 */
async function solveAutoRotation(input: RotationSolveInput): Promise<RotationSolveOutput> {
  const actions = input.actions ?? [];
  if (!actions.length) return { solutions: [], evaluated: 0, reason: '当前队伍没有可供搜索的伤害动作。' };
  const byId = new Map(actions.map(action => [action.id, action]));
  const beamWidth = Math.max(4, Math.min(64, input.beamWidth ?? 24));
  const maxResults = Math.max(1, input.maxResults ?? 50);
  let evaluated = 0;
  let lastReason = '';
  let bestKill = Infinity;
  type BeamItem = { order: string[]; runner: RotationRunner; score: number; key: string };
  const found = new Map<string, { order: string[]; score: number; killTimeMs: number }>();
  const runnerInput = {
    ...input, segments: [] as RotationSegment[], collectRows: false, strict: true,
    maxMs: input.maxMs ?? ROTATION_TIME_LIMIT_MS,
  };
  let beam: BeamItem[] = [{
    order: [], runner: createRotationRunner(runnerInput), score: 0, key: '',
  }];

  // 不限制连续施放次数：一直生成到击杀或 10 分钟时限；只有所有动作都无法再推进时间时才结束。
  for (let depth = 1; ; depth++) {
    input.signal?.throwIfAborted();
    const expanded: BeamItem[] = [];
    const seen = new Set<string>();
    let progressed = false;
    for (const item of beam) {
      if (bestKill !== Infinity && item.runner.timeMs >= bestKill) continue;
      for (const action of actions) {
        input.signal?.throwIfAborted();
        if (action.kind === '星结合击' && !item.runner.canJointStrike(action.actor)) continue;
        if (action.requirePayment && !item.runner.canPayMark(action)) continue;
        const beforeTime = item.runner.timeMs;
        const runner = item.runner.clone();
        const outcome = runner.step(action);
        evaluated++;
        if (outcome.ok) {
          if (runner.timeMs > beforeTime) progressed = true;
          const order = [...item.order, action.id];
          const key = `${item.key}|${action.id}`;
          if (runner.killed) {
            const score = scoreOfRunner(runner);
            const previous = found.get(key);
            if (!previous || score > previous.score) {
              found.set(key, { order, score, killTimeMs: runner.killTimeMs });
            }
            if (runner.killTimeMs < bestKill) bestKill = runner.killTimeMs;
          } else if (!runner.done && !seen.has(key)) {
            seen.add(key);
            expanded.push({ order, runner, score: scoreOfRunner(runner), key });
          }
        } else if (runner.invalidReason) {
          lastReason = runner.invalidReason;
        }
        if (evaluated % 24 === 0) {
          input.onProgress?.(`正在连续生成最短击杀轴 · 已评估 ${evaluated.toLocaleString('zh-CN')} 个动作序列`);
          await yieldTick();
          input.signal?.throwIfAborted();
        }
      }
    }
    expanded.sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));
    await yieldTick();
    if (!expanded.length || !progressed) {
      // 所有动作都无法继续（例如到达 10 分钟时限或资源不足）时：若没有击杀轴，保留上一层合法候选作为未击杀结果，不能清空成零结果。
      if (found.size > 0) beam = [];
      input.onProgress?.(`已连续生成 ${depth - 1} 次施放 · 没有可继续的合法动作 · 保留 ${beam.length} 个未击杀候选`);
      break;
    }
    // 连续生成越往后越收紧束宽，保证能一直算到击杀或时限而不会指数爆炸。
    const keep = depth <= 32 ? beamWidth : depth <= 80 ? Math.max(4, Math.ceil(beamWidth / 2)) : Math.max(2, Math.ceil(beamWidth / 4));
    beam = expanded.slice(0, keep);
    input.onProgress?.(`已连续生成 ${depth} 次施放 · 保留 ${beam.length} 个候选 · 找到 ${found.size} 个击杀轴`);
    await yieldTick();
    if (bestKill !== Infinity && beam.every(item => item.runner.timeMs >= bestKill)) break;
  }

  const killedCandidates = [...found.values()].sort((a, b) =>
    a.killTimeMs - b.killTimeMs || b.score - a.score);
  const unfinished = beam
    .map(item => ({ order: item.order, score: item.score }))
    .sort((a, b) => b.score - a.score);
  const picked = [...killedCandidates, ...unfinished]
    .slice(0, Math.max(maxResults * 2, beamWidth));
  const solutions: RotationSolution[] = [];
  const seenSolutions = new Set<string>();
  for (const item of picked) {
    input.signal?.throwIfAborted();
    const ordered = item.order.map(id => byId.get(id)).filter((segment): segment is RotationSegment => !!segment);
    if (ordered.length !== item.order.length) continue;
    const result = simulateOrder(input, actions, item.order, true);
    evaluated++;
    if (!candidateUsable(result)) { lastReason = result.invalidReason ?? ''; continue; }
    const key = item.order.join('|');
    if (seenSolutions.has(key)) continue;
    seenSolutions.add(key);
    solutions.push(makeSolution(item.order, ordered, result));
    if (evaluated % 8 === 0) {
      input.onProgress?.(`正在复算击杀时间 · 已评估 ${evaluated.toLocaleString('zh-CN')} 个`);
      await yieldTick();
      input.signal?.throwIfAborted();
    }
  }
  solutions.sort(sortSolutions);
  const limited = solutions.slice(0, maxResults).map((solution, index) => ({ ...solution, rank: index + 1 }));
  const limitMs = input.maxMs ?? ROTATION_TIME_LIMIT_MS;
  const limitText = limitMs % 60_000 === 0 ? `${limitMs / 60_000} 分钟` : `${Math.max(1, Math.round(limitMs / 1000))} 秒`;
  return {
    solutions: limited,
    evaluated,
    reason: limited.length
      ? limited.some(solution => solution.killed)
        ? `从 ${actions.length} 个可用动作连续生成了 ${evaluated.toLocaleString('zh-CN')} 个动作序列，前 ${limited.length} 个按击杀时间排序。`
        : `在 ${limitText}时限内未能击杀全部敌人，返回 ${limited.length} 个已生成的最长候选（未击杀），可按剩余生命与总伤害比较。`
      : `没有找到可用的击杀轴${lastReason ? `：${lastReason}` : ''}`,
  };
}

/** 在已有输出轴的段集合上搜索顺序排列；自动模式则从当前队伍动作池连续生成完整输出轴。 */
export async function solveRotation(input: RotationSolveInput): Promise<RotationSolveOutput> {
  if (input.auto) return solveAutoRotation(input);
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
        const prefix = simulateOrder(input, segments, order, false);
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
      return { solutions: [], evaluated, reason: `没有满足印记、能量与时间约束的排轴方案${lastReason ? `：${lastReason}` : ''}` };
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
    const result = simulateOrder(input, segments, item.order, true);
    evaluated++;
    if (!candidateUsable(result)) { lastReason = result.invalidReason ?? ''; continue; }
    const ordered = item.order.map(id => segments.find(segment => segment.id === id)!);
    solutions.push(makeSolution(item.order, ordered, result));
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
