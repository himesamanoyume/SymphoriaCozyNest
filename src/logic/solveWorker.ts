import { solveTeam, type TeamSolveInput, type TeamSolveOutput } from "./teamSolve";

export class SolverCancelledError extends Error {
  constructor() {
    super("已取消计算");
    this.name = "SolverCancelledError";
  }
}

export interface SolverRun {
  promise: Promise<TeamSolveOutput>;
  cancel: () => void;
}

type WorkerMessage =
  | { type: "progress"; message: string }
  | { type: "result"; result: TeamSolveOutput }
  | { type: "error"; message: string };

/**
 * 在 Web Worker 里跑求解，主线程只接收进度和结果。
 * 浏览器不支持 Worker 时退回同步求解，行为一致但不具备取消能力。
 */
export function solveTeamInWorker(
  input: Omit<TeamSolveInput, "onProgress">,
  onProgress?: (message: string) => void,
): SolverRun {
  if (typeof Worker === "undefined") {
    return {
      promise: Promise.resolve(solveTeam({ ...input, onProgress })),
      cancel: () => undefined,
    };
  }

  const worker = new Worker(new URL("./solver.worker.ts", import.meta.url), { type: "module" });
  let settled = false;
  let rejectRun: ((error: Error) => void) | null = null;

  const finish = () => {
    settled = true;
    worker.terminate();
  };

  const promise = new Promise<TeamSolveOutput>((resolve, reject) => {
    rejectRun = reject;
    worker.onmessage = (event: MessageEvent<WorkerMessage>) => {
      const message = event.data;
      if (message.type === "progress") {
        onProgress?.(message.message);
      } else if (message.type === "result") {
        finish();
        resolve(message.result);
      } else {
        finish();
        reject(new Error(message.message));
      }
    };
    worker.onerror = (event) => {
      finish();
      reject(new Error(event.message || "求解线程失败"));
    };
    worker.postMessage({ input });
  });

  return {
    promise,
    cancel: () => {
      if (settled) return;
      settled = true;
      worker.terminate();
      rejectRun?.(new SolverCancelledError());
    },
  };
}
