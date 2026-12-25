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
 * 无法创建 Worker 时在主线程分批让出执行权，沿用同一个求解器并支持取消。
 * 算力后端（WebGPU / WebGL2 / CPU）由 Worker 内的探测决定，
 * 探测结论会写进 window.__computeBackend，便于在控制台或 e2e 里确认。
 */
export function solveTeamInWorker(
  input: Omit<TeamSolveInput, "onProgress">,
  onProgress?: (message: string) => void,
  onBackend?: (status: ComputeBackendStatus) => void,
): SolverRun {
  let worker: Worker;
  try {
    // 即使有 Worker 构造器，浏览器策略也可能禁止创建模块线程。
    worker = new Worker(new URL("./solver.worker.ts", import.meta.url), { type: "module" });
  } catch {
    const controller = new AbortController();
    return {
      promise: solveTeam({ ...input, onProgress, onBackend }, controller.signal),
      cancel: () => controller.abort(new SolverCancelledError()),
    };
  }
  let settled = false;
  let rejectRun: ((error: Error) => void) | null = null;

  const finish = () => {
    if (settled) return;
    settled = true;
    rejectRun = null;
    worker.onmessage = null;
    worker.onerror = null;
    worker.onmessageerror = null;
    worker.terminate();
  };

  const promise = new Promise<TeamSolveOutput>((resolve, reject) => {
    rejectRun = reject;
    worker.onmessage = (event: MessageEvent<WorkerMessage>) => {
      const message = event.data;
      if (settled) return;
      if (message.type === "progress") {
        try {
          onProgress?.(message.message);
        } catch (error) {
          finish();
          reject(error);
        }
      } else if (message.type === "backend") {
        publishComputeBackend(message.status);
        try {
          onBackend?.(message.status);
        } catch (error) {
          finish();
          reject(error);
        }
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
      const reject = rejectRun;
      finish();
      reject?.(new SolverCancelledError());
    },
  };
}
