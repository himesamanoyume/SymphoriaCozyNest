import { describe, expect, it, vi } from "vitest";
import {
  detectComputeBackend,
  resetComputeBackendForTest,
  type BackendProbe,
  type GpuLike,
} from "../src/logic/computeBackend";
import {
  DamageBatcher,
  WebGl2BatchRunner,
  expectedDamageCpu,
  expectedFromDmg,
  packPanel,
  type DamageRequest,
} from "../src/logic/damageBatch";
import { computeDamage, damageScalars, DEFAULT_TARGET, type TargetProfile, type TeamMods } from "../src/logic/damage";
import type { DamageComponent } from "../src/logic/skills";

const probe = (gpu: GpuLike | null, gl2Ok: boolean): BackendProbe => ({
  gpu,
  gl2: () => (gl2Ok ? { ok: true, reason: "假 WebGL2 可用" } : { ok: false, reason: "假 WebGL2 不可用" }),
});

describe("算力后端探测", () => {
  it("没有 navigator.gpu 且没有 WebGL2 → cpu", async () => {
    const status = await detectComputeBackend(probe(null, false));
    expect(status.backend).toBe("cpu");
    expect(status.webgpu).toContain("navigator.gpu");
    expect(status.webgl2).toContain("不可用");
  });

  it("requestAdapter 返回 null → 不用 WebGPU", async () => {
    const status = await detectComputeBackend(probe({ requestAdapter: async () => null }, false));
    expect(status.backend).toBe("cpu");
    expect(status.webgpu).toContain("null");
  });

  it("requestAdapter 抛错 → 回退（并保留原因）", async () => {
    const status = await detectComputeBackend(
      probe({ requestAdapter: async () => { throw new Error("无适配器"); } }, true),
    );
    expect(status.backend).toBe("webgl2");
    expect(status.webgpu).toContain("无适配器");
  });

  it("requestAdapter 成功 → webgpu", async () => {
    const status = await detectComputeBackend(probe({ requestAdapter: async () => ({}) }, false));
    expect(status.backend).toBe("webgpu");
    expect(status.reason).toContain("requestAdapter");
  });

  it("没有 WebGPU 但有 WebGL2 → webgl2", async () => {
    const status = await detectComputeBackend(probe(null, true));
    expect(status.backend).toBe("webgl2");
  });

  it("本机探测不抛错，结论落在三种后端之一", async () => {
    resetComputeBackendForTest();
    const status = await detectComputeBackend();
    expect(["webgpu", "webgl2", "cpu"]).toContain(status.backend);
  });
});

/** 构造一批覆盖面广的请求：三种基础值、三种伤害类型、暴击与否、克制/压制、全队乘区 */
function sampleRequests(): DamageRequest[] {
  const components: DamageComponent[] = [
    { key: "a", label: "重击", element: "风", category: "重击", basis: "ATK", ratio: 3723.2, hits: 1, type: "normal", canCrit: true, sourceText: "" },
    { key: "b", label: "超限", element: "木", category: "星鸣技", basis: "ATK", ratio: 1200, hits: 3, type: "overload", canCrit: false, sourceText: "" },
    { key: "c", label: "真伤", element: "无", category: "普攻", basis: "MAXHP", ratio: 80, hits: 1, type: "true", canCrit: true, sourceText: "" },
    { key: "d", label: "不暴击", element: "冰", category: "星决技", basis: "DEF", ratio: 640, hits: 2, type: "normal", canCrit: false, sourceText: "" },
  ];
  const targets: TargetProfile[] = [
    DEFAULT_TARGET,
    { ...DEFAULT_TARGET, level: 90, defense: 1400, resistance: 800, elementResistance: 500, advantage: 2 },
    { ...DEFAULT_TARGET, level: 1, defense: 120, suppression: false, advantage: -1 },
  ];
  const modsList: TeamMods[] = [
    {},
    { damage: 12.5, allElement: 8, overloadDamage: 24, overloadElement: { 木: 6, 风: 3 } },
    // 目标易伤（独立乘区；真实伤害不吃，批量与单条必须一致）
    { vulnerability: 32 },
    { damage: 10, vulnerability: 17.5, overloadDamage: 8 },
  ];
  const requests: DamageRequest[] = [];
  let seed = 12345;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };
  for (let i = 0; i < 400; i++) {
    const panel: Record<string, number> = {
      "1": 1500 + rand() * 3000,
      "3": 200 + rand() * 400,
      "5": 12000 + rand() * 20000,
      "7": 5 + rand() * 80,
      "8": 50 + rand() * 150,
      "21": rand() * 6000,
      "29": rand() * 4000,
      "107": rand() * 200,
      "229": rand() * 24000,
      "231": rand() * 6000,
      "52": rand() * 5000,
      "53": rand() * 5000,
      "55": rand() * 5000,
      "56": rand() * 5000,
      "125": rand() * 2000,
      "127": rand() * 2000,
      "129": rand() * 2000,
      "133": rand() * 2000,
    };
    requests.push({
      component: components[i % components.length],
      panel,
      heroLevel: 60 + (i % 40),
      target: targets[i % targets.length],
      mods: modsList[i % modsList.length],
    });
  }
  return requests;
}

describe("批量伤害与 computeDamage 对拍", () => {
  const requests = sampleRequests();

  it('7.4% 暴击率的半整数期望在逐段与批量路径都进位', () => {
    const component = { ...requests[0].component, hits: 1, ratio: 100 };
    const panel = { 1: 1750, 7: 740, 8: 20000 };
    const target = { ...DEFAULT_TARGET, defense: 0 };
    expect(computeDamage(component, panel, 100, target).expected).toBe(1880);
    expect(expectedDamageCpu([{ component, panel, heroLevel: 100, target, mods: {} }])).toEqual([1880]);
    expect(expectedFromDmg(component, panel, 1750)).toBe(1880);
  });

  it("CPU 批量与逐条 computeDamage 完全一致", () => {
    const batch = expectedDamageCpu(requests);
    for (let i = 0; i < requests.length; i++) {
      const r = requests[i];
      const single = computeDamage(r.component, r.panel, r.heroLevel, r.target, r.mods);
      expect(batch[i]).toBe(single.expected);
    }
  });

  it("packPanel + expectedFromDmg（GPU 的收尾步骤）与 computeDamage 一致", () => {
    // GPU 只把 packPanel 的参数算成 f32 单段伤害；这里用 f64 的同一批参数验证收尾逻辑。
    for (const r of requests) {
      const packed = packPanel(r);
      const dmg = damageScalars(r.component, r.panel, r.heroLevel, r.target, r.mods).dmg;
      expect(expectedFromDmg(r.component, r.panel, dmg)).toBe(
        computeDamage(r.component, r.panel, r.heroLevel, r.target, r.mods).expected,
      );
      // 打包参数必须覆盖同一套乘区（防御/属性/通用/强度/压制/克制）
      expect(Number.isFinite(packed.base * packed.ratio)).toBe(true);
      expect(packed.mode).toBe(r.component.type === "overload" ? 1 : r.component.type === "true" ? 2 : 0);
    }
  });

  it("批量求值器在无 GPU 的环境中直接走 CPU，结果不变", async () => {
    resetComputeBackendForTest();
    const batcher = await DamageBatcher.create("cpu");
    const values = await batcher.evaluate(requests);
    expect(values).toEqual(expectedDamageCpu(requests));
    expect(batcher.report().gpuPanels).toBe(0);
    expect(batcher.report().cpuPanels).toBe(requests.length);
    batcher.dispose();
  });

  it("强制 WebGL2 但没有画布时自动降级 CPU 并记录原因", async () => {
    resetComputeBackendForTest();
    const batcher = await DamageBatcher.create("webgl2");
    expect(batcher.backend).toBe("cpu");
    const values = await batcher.evaluate(requests);
    expect(values).toEqual(expectedDamageCpu(requests));
    expect(batcher.report().fallbacks.length).toBeGreaterThan(0);
    batcher.dispose();
  });

  it('WebGPU 创建设备后编译失败也会销毁设备，回退原因不污染下一次求解', async () => {
    const destroy = vi.fn();
    const device = { destroy, createShaderModule() { throw Error('shader failed'); } };
    vi.stubGlobal('navigator', { gpu: { requestAdapter: async () => ({ requestDevice: async () => device }) } });
    try {
      const detected = await detectComputeBackend();
      const first = await DamageBatcher.create(detected.backend);
      expect(destroy).toHaveBeenCalledTimes(1);
      expect(first.report().fallbacks).toEqual([{ stage: 'webgpu.init', reason: 'shader failed', count: 1 }]);
      first.dispose();
      expect(destroy).toHaveBeenCalledTimes(1);
      const second = await DamageBatcher.create('cpu');
      expect(second.report().fallbacks).toEqual([]);
      second.dispose();
    } finally {
      vi.unstubAllGlobals();
      resetComputeBackendForTest();
    }
  });

  it('WebGL2 缺少浮点支持时释放探测与实际初始化各自的上下文', async () => {
    const loseContext = vi.fn();
    vi.stubGlobal('OffscreenCanvas', class {
      getContext() { return { getExtension: (id: string) => id === 'WEBGL_lose_context' ? { loseContext } : null }; }
    });
    vi.stubGlobal('navigator', {});
    try {
      expect((await detectComputeBackend()).backend).toBe('cpu');
      const batch = await DamageBatcher.create('webgl2');
      expect(batch.backend).toBe('cpu');
      expect(loseContext).toHaveBeenCalledTimes(2);
      batch.dispose();
      expect(loseContext).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
      resetComputeBackendForTest();
    }
  });

  it.each([[NaN, 0], [0, 0], [100, NaN], [1, 0], [100]])('异常读回 %s 时整批重算，后续批次不再使用异常后端', async (...raw) => {
    resetComputeBackendForTest();
    const init = vi.spyOn(WebGl2BatchRunner.prototype, 'init').mockImplementation(() => {});
    const run = vi.spyOn(WebGl2BatchRunner.prototype, 'run').mockReturnValue(new Float32Array(raw));
    const batch = await DamageBatcher.create('webgl2', { calibrate: false, minGpuPanels: 1 });
    try {
      const sample = requests.slice(0, 1);
      expect(await batch.evaluate(sample)).toEqual(expectedDamageCpu(sample));
      expect(await batch.evaluate(sample)).toEqual(expectedDamageCpu(sample));
      expect(run).toHaveBeenCalledTimes(1);
      expect(batch.report()).toMatchObject({ backend: 'cpu', gpuPanels: 0, cpuPanels: 2 });
      expect(batch.report().fallbacks).toHaveLength(1);
    } finally {
      batch.dispose();
      run.mockRestore();
      init.mockRestore();
    }
  });

  // 需要真实 GPU 的对拍：Node 里没有 OffscreenCanvas，直接跳过（不引入 CI 失败）。
  const hasGpu = typeof (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas !== "undefined";
  it.skipIf(!hasGpu)("GPU 批量与 CPU 批量对拍（相对误差 ≤ 1e-6）", async () => {
    resetComputeBackendForTest();
    const detected = await detectComputeBackend();
    expect(detected.backend).not.toBe("cpu");
    const batcher = await DamageBatcher.create(detected.backend, { minGpuPanels: 1 });
    const values = await batcher.evaluate(requests);
    const cpu = expectedDamageCpu(requests);
    for (let i = 0; i < cpu.length; i++) {
      const rel = Math.abs(values[i] - cpu[i]) / Math.max(1, Math.abs(cpu[i]));
      expect(rel, `#${i} GPU ${values[i]} vs CPU ${cpu[i]}`).toBeLessThanOrEqual(1e-6);
    }
    expect(batcher.report().gpuPanels).toBeGreaterThan(0);
    batcher.dispose();
  });
});
