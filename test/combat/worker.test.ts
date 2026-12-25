import { afterEach, expect, it, vi } from 'vitest';
import { SolverCancelledError, solveTeamInWorker } from '../../src/logic/solveWorker';
import { solveTeam, type TeamSolveInput } from '../../src/logic/teamSolve';
import { DamageBatcher } from '../../src/logic/damageBatch';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { data, entries, heroes } from './fixtures/data';
import { corrected } from './fixtures/symphoria';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const axis = entries(corrected).slice(2, 4);
const input: TeamSolveInput = { hero: data.heroes.find(h => h.id === corrected.heroId)!, mainIndex: 0,
  data: { ...data, heroes: data.heroes.filter(h => ['107001', '102001', '107002'].includes(h.id)), equipment: [] },
  onlyMatched: false, heroSkills: heroes, axis, component: axis[0].component, level: 100, grade: 0, target: DEFAULT_TARGET,
  petMap: {}, passes: 1, beamWidth: 1, backend: 'cpu' };

it.each(['missing', 'forbidden'])('主线程回退 %s 可从浏览器任务队列取消，后续不再评估也不汇总', async mode => {
  vi.stubGlobal('Worker', mode === 'missing' ? undefined : class { constructor() { throw Error('Worker disabled'); } });
  const dispose = vi.spyOn(DamageBatcher.prototype, 'dispose');
  const evaluate = vi.spyOn(DamageBatcher.prototype, 'evaluate');
  const progress: string[] = [];
  const run = solveTeamInWorker(input, message => {
    progress.push(message);
    setTimeout(run.cancel, 0);
  });
  await expect(run.promise).rejects.toThrow(SolverCancelledError);
  run.cancel();
  expect(dispose).toHaveBeenCalledTimes(1);
  expect(progress).toHaveLength(1);
  expect(evaluate).not.toHaveBeenCalled();
});

it('求解进度持续显示已评估的配装组合数量', async () => {
  const progress: string[] = [];
  const out = await solveTeam({ ...input, onProgress: message => progress.push(message) });
  const counts = progress.flatMap(message => {
    const match = /已评估 ([\d,]+) 个配装组合/.exec(message);
    return match ? [Number(match[1].replace(/,/g, ''))] : [];
  });
  expect(out.evaluated).toBeGreaterThan(0);
  expect(counts.length).toBeGreaterThan(0);
  expect(Math.max(...counts)).toBeGreaterThan(0);
  expect(progress.some(message => /第 1 轮/.test(message))).toBe(true);
});

it('批量求值期间取消，不接受已返回的旧批次，也不继续下一批', async () => {
  vi.stubGlobal('Worker', undefined);
  const dispose = vi.spyOn(DamageBatcher.prototype, 'dispose');
  const evaluate = vi.spyOn(DamageBatcher.prototype, 'evaluate').mockImplementationOnce(async () => {
    run.cancel();
    return [];
  });
  const run = solveTeamInWorker(input);
  await expect(run.promise).rejects.toThrow(SolverCancelledError);
  expect(evaluate).toHaveBeenCalledTimes(1);
  expect(dispose).toHaveBeenCalledTimes(1);
});

it('初始化前取消不创建后端，后端异常与正常返回均仅释放一次', async () => {
  vi.stubGlobal('Worker', undefined);
  const dispose = vi.spyOn(DamageBatcher.prototype, 'dispose');
  const early = solveTeamInWorker(input);
  early.cancel();
  await expect(early.promise).rejects.toThrow(SolverCancelledError);
  expect(dispose).not.toHaveBeenCalled();
  vi.spyOn(DamageBatcher.prototype, 'evaluate').mockRejectedValueOnce(Error('batch failed'));
  await expect(solveTeam(input)).rejects.toThrow('batch failed');
  expect(dispose).toHaveBeenCalledTimes(1);
  const fallback = await solveTeamInWorker(input).promise;
  expect(dispose).toHaveBeenCalledTimes(2);
  const direct = await solveTeam(input);
  expect(fallback.compute.reused).toBeGreaterThan(0);
  expect(fallback.solutions).toEqual(direct.solutions);
  expect(fallback.evaluated).toBe(direct.evaluated);
  expect(dispose).toHaveBeenCalledTimes(3);
});

it.each(['cancel', 'clone', 'decode', 'error', 'callback'])('Worker 在 %s 路径只终止一次，断开旧回调', async mode => {
  const terminate = vi.fn();
  let instance: Worker;
  vi.stubGlobal('Worker', class {
    constructor() { instance = this as unknown as Worker; }
    terminate = terminate;
    postMessage() {
      if (mode === 'clone') throw new Error('clone failed');
    }
  });
  const run = solveTeamInWorker({} as TeamSolveInput, () => { throw Error('worker failed'); });
  if (mode === 'callback') instance!.onmessage!(new MessageEvent('message', { data: { type: 'progress', message: 'test' } }));
  if (mode === 'cancel') run.cancel();
  if (mode === 'decode') instance!.onmessageerror!(new MessageEvent('messageerror'));
  if (mode === 'error') instance!.onerror!({ message: 'worker failed' } as ErrorEvent);
  await expect(run.promise).rejects.toThrow(mode === 'cancel' ? SolverCancelledError
    : mode === 'decode' ? /无法读取/ : mode === 'clone' ? /clone failed/ : /worker failed/);
  run.cancel();
  expect(terminate).toHaveBeenCalledTimes(1);
  expect(instance!.onmessage).toBeNull();
  expect(instance!.onerror).toBeNull();
  expect(instance!.onmessageerror).toBeNull();
});
