import { solveTeam, type TeamSolveInput, type TeamSolveOutput } from "./teamSolve";

interface SolveRequest {
  input: Omit<TeamSolveInput, "onProgress">;
}

interface ProgressMessage {
  type: "progress";
  message: string;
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
  postMessage(message: ProgressMessage | ResultMessage | ErrorMessage): void;
  onmessage: ((event: MessageEvent<SolveRequest>) => void) | null;
};

scope.onmessage = (event) => {
  const { input } = event.data;
  try {
    const result = solveTeam({
      ...input,
      onProgress: (message) => scope.postMessage({ type: "progress", message }),
    });
    scope.postMessage({ type: "result", result });
  } catch (error) {
    scope.postMessage({ type: "error", message: error instanceof Error ? error.message : String(error) });
  }
};
