import { afterEach, expect, it, vi } from 'vitest';
import { SolverCancelledError, solveTeamInWorker } from '../../src/logic/solveWorker';
import type { TeamSolveInput } from '../../src/logic/teamSolve';

afterEach(() => vi.unstubAllGlobals());

it.each(['cancel', 'clone', 'decode', 'error'])('Worker 在 %s 路径只终止一次，断开旧回调', async mode => {
  const terminate = vi.fn();
  let instance: Worker;
  vi.stubGlobal('Worker', class {
    constructor() { instance = this as unknown as Worker; }
    terminate = terminate;
    postMessage() {
      if (mode === 'clone') throw new Error('clone failed');
    }
  });
  const run = solveTeamInWorker({} as TeamSolveInput);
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
