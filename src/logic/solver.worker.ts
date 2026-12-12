import { solveTeam, type TeamSolveInput, type TeamSolveOutput } from "./teamSolve";
import type { ComputeBackendStatus } from "./computeBackend";

interface SolveRequest {
  input: Omit<TeamSolveInput, "onProgress">;
}

interface ProgressMessage {
  type: "progress";
  message: string;
}

/** 探测结论先单独发一条，主线程据此设 window.__computeBackend，不用等求解结束。 */
interface BackendMessage {
  type: "backend";
  status: ComputeBackendStatus;
}

interface ResultMessage {
  type: "result";
  result: TeamSolveOutput;
}

interface ErrorMessage {
  type: "error";
  message: string;
}

const scope = self as unknown as {
  postMessage(message: ProgressMessage | BackendMessage | ResultMessage | ErrorMessage): void;
  onmessage: ((event: MessageEvent<SolveRequest>) => void) | null;
};

scope.onmessage = async (event) => {
  const { input } = event.data;
  try {
    const result = await solveTeam({
      ...input,
      onBackend: (status) => scope.postMessage({ type: "backend", status }),
      onProgress: (message) => scope.postMessage({ type: "progress", message }),
    });
    scope.postMessage({ type: "result", result });
  } catch (error) {
    scope.postMessage({ type: "error", message: error instanceof Error ? error.message : String(error) });
  }
};
