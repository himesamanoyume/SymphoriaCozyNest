import { solveTeam, type TeamSolveInput, type TeamSolveOutput } from "./teamSolve";
import { publishComputeBackend, type ComputeBackendStatus } from "./computeBackend";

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
  | { type: "backend"; status: ComputeBackendStatus }
  | { type: "result"; result: TeamSolveOutput }
  | { type: "error"; message: string };

/**
 * 在 Web Worker 里跑求解，主线程只接收进度和结果。
 * 浏览器不支持 Worker 时退回同步求解，行为一致但不具备取消能力。
 * 算力后端（WebGPU / WebGL2 / CPU）由 Worker 内的探测决定，
 * 探测结论会写进 window.__computeBackend，便于在控制台或 e2e 里确认。
 */
export function solveTeamInWorker(
  input: Omit<TeamSolveInput, "onProgress">,
  onProgress?: (message: string) => void,
): SolverRun {
  // 无 Worker 环境：直接主线程跑（探测/回退逻辑完全一样，只是没有 Worker）。
  if (typeof Worker === "undefined") {
    return {
      promise: solveTeam({ ...input, onProgress }),
      cancel: () => undefined,
    };
  }

  const worker = new Worker(new URL("./solver.worker.ts", import.meta.url), { type: "module" });
  let settled = false;
  let rejectRun: ((error: Error) => void) | null = null;

  const finish = () => {
    settled = true;
    worker.onmessage = null;
    worker.onerror = null;
    worker.onmessageerror = null;
    worker.terminate();
  };

  const promise = new Promise<TeamSolveOutput>((resolve, reject) => {
    rejectRun = reject;
    worker.onmessage = (event: MessageEvent<WorkerMessage>) => {
      const message = event.data;
      if (message.type === "progress") {
        onProgress?.(message.message);
      } else if (message.type === "backend") {
        publishComputeBackend(message.status);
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
    worker.onmessageerror = () => {
      finish();
      reject(new Error('无法读取求解线程返回的数据'));
    };
    try {
      worker.postMessage({ input });
    } catch (error) {
      finish();
      reject(error);
    }
  });

  return {
    promise,
    cancel: () => {
      if (settled) return;
      finish();
      rejectRun?.(new SolverCancelledError());
    },
  };
}
