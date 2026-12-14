// 算力后端探测：WebGPU → WebGL2 → CPU。
// 求解全部在客户端完成，这里只决定「批量伤害评估」跑在哪。
// 探测结论要可观测：window.__computeBackend / 求解摘要 / 控制台。

export type ComputeBackend = "webgpu" | "webgl2" | "cpu";

export interface BackendFallback {
  stage: string;
  reason: string;
  count: number;
}

export interface ComputeBackendStatus {
  backend: ComputeBackend;
  /** 一句话说明为什么选了它 */
  reason: string;
  /** WebGPU 探测细节 */
  webgpu: string;
  /** WebGL2 探测细节 */
  webgl2: string;
  /** 运行期回退记录：GPU 初始化/执行失败会落到这里，求解继续走 CPU */
  fallbacks: BackendFallback[];
}

export const BACKEND_LABEL: Record<ComputeBackend, string> = {
  webgpu: "WebGPU",
  webgl2: "WebGL2",
  cpu: "CPU",
};

export interface GpuAdapterLike {
  requestDevice?: () => Promise<unknown>;
}

export interface GpuLike {
  requestAdapter(options?: { powerPreference?: "low-power" | "high-performance" }): Promise<GpuAdapterLike | null>;
}

export interface Gl2Probe {
  ok: boolean;
  reason: string;
}

/** 探测用的环境；测试里注入假实现，运行时从全局读取。 */
export interface BackendProbe {
  gpu: GpuLike | null;
  /** 试着建一个 webgl2 上下文（含浮点渲染目标检查） */
  gl2: () => Gl2Probe;
}

const status: ComputeBackendStatus = {
  backend: "cpu",
  reason: "尚未探测",
  webgpu: "尚未探测",
  webgl2: "尚未探测",
  fallbacks: [],
};

/** 探测到的 adapter：设备只在这里建一次，避免重复 requestAdapter。 */
let cachedAdapter: GpuAdapterLike | null = null;

export function backendStatus(): ComputeBackendStatus {
  return status;
}

export function backendLabel(): string {
  return BACKEND_LABEL[status.backend];
}

/** 记录一次运行期回退（同 stage + reason 会合并计数）。 */
export function noteBackendFallback(stage: string, reason: string, records = status.fallbacks): void {
  const hit = records.find((f) => f.stage === stage && f.reason === reason);
  if (hit) hit.count += 1;
  else records.push({ stage, reason, count: 1 });
}

function globalScope(): Record<string, unknown> {
  return globalThis as unknown as Record<string, unknown>;
}

export function defaultProbe(): BackendProbe {
  const scope = globalScope();
  const nav = scope.navigator as { gpu?: GpuLike } | undefined;
  return {
    gpu: nav?.gpu ?? null,
    gl2: () => {
      const anyScope = scope as {
        OffscreenCanvas?: new (w: number, h: number) => { getContext(id: string): unknown };
        document?: { createElement(tag: string): { getContext(id: string): unknown } };
      };
      let canvas: { getContext(id: string): unknown } | null;
      try {
        canvas = anyScope.OffscreenCanvas
          ? new anyScope.OffscreenCanvas(1, 1)
          : anyScope.document?.createElement("canvas") ?? null;
      } catch {
        canvas = null;
      }
      if (!canvas) return { ok: false, reason: "当前环境没有 canvas（无法建 WebGL2 上下文）" };
      type GlLike = { getExtension(name: string): unknown };
      let gl: GlLike | null;
      try {
        gl = canvas.getContext("webgl2") as GlLike | null;
      } catch {
        gl = null;
      }
      if (!gl) return { ok: false, reason: "getContext('webgl2') 返回 null" };
      // 批量路径要往 RGBA32F 渲染目标写结果，没有浮点色缓冲就用不了。
      const ext = gl.getExtension("EXT_color_buffer_float");
      (gl.getExtension("WEBGL_lose_context") as { loseContext?(): void } | null)?.loseContext?.();
      if (!ext) return { ok: false, reason: "WebGL2 缺少 EXT_color_buffer_float" };
      return { ok: true, reason: "可建 WebGL2 上下文且支持 EXT_color_buffer_float" };
    },
  };
}

/**
 * 探测顺序：WebGPU（requestAdapter 成功）→ WebGL2 → CPU。
 * 传 probe 时不改全局状态（供单测使用）。
 */
export async function detectComputeBackend(probe?: BackendProbe): Promise<ComputeBackendStatus> {
  const p = probe ?? defaultProbe();
  const write = !probe;
  const out: ComputeBackendStatus = {
    backend: "cpu",
    reason: "",
    webgpu: "",
    webgl2: "",
    fallbacks: [],
  };

  let adapter: GpuAdapterLike | null = null;
  if (!p.gpu) {
    out.webgpu = "当前环境没有 navigator.gpu";
  } else {
    try {
      adapter = await p.gpu.requestAdapter({ powerPreference: "high-performance" });
      out.webgpu = adapter ? "requestAdapter 成功" : "requestAdapter 返回 null（无可用适配器）";
    } catch (error) {
      out.webgpu = `requestAdapter 抛错：${error instanceof Error ? error.message : String(error)}`;
      adapter = null;
    }
  }

  const gl = adapter ? { ok: false, reason: "未尝试（WebGPU 已可用）" } : p.gl2();
  out.webgl2 = gl.reason;

  if (adapter) {
    out.backend = "webgpu";
    out.reason = "navigator.gpu.requestAdapter() 成功";
  } else if (gl.ok) {
    out.backend = "webgl2";
    out.reason = "WebGPU 不可用，WebGL2 可用";
  } else {
    out.backend = "cpu";
    out.reason = `WebGPU 不可用（${out.webgpu}），WebGL2 不可用（${gl.reason}）`;
  }

  if (write) {
    cachedAdapter = adapter;
    status.fallbacks = out.fallbacks;
    status.backend = out.backend;
    status.reason = out.reason;
    status.webgpu = out.webgpu;
    status.webgl2 = out.webgl2;
  }
  return out;
}

/** 供 WebGPU 批处理复用探测阶段的 adapter（设备只建一次）。 */
export function detectedGpuAdapter(): GpuAdapterLike | null {
  return cachedAdapter;
}

/**
 * 把结论暴露出去：
 * - `window.__computeBackend` / worker 里的 `self.__computeBackend`，方便在控制台或 e2e 里确认
 * - 控制台一行摘要
 */
export function publishComputeBackend(result: ComputeBackendStatus = status): void {
  const scope = globalScope();
  const label = BACKEND_LABEL[result.backend];
  try {
    scope.__computeBackend = result.backend;
    scope.__computeBackendStatus = result;
    const win = scope.window as Record<string, unknown> | undefined;
    if (win) {
      win.__computeBackend = result.backend;
      win.__computeBackendStatus = result;
    }
  } catch {
    // 只读作用域（极少见）时放弃挂载，不影响求解
  }
  console.info(`[算力后端] ${label} · ${result.reason}`);
}

/** 仅测试用：清掉模块内缓存的探测状态。 */
export function resetComputeBackendForTest(): void {
  status.backend = "cpu";
  status.reason = "尚未探测";
  status.webgpu = "尚未探测";
  status.webgl2 = "尚未探测";
  status.fallbacks = [];
  cachedAdapter = null;
}
