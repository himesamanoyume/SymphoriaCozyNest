// 批量伤害评估：同一套公式 × 大量面板，CPU 批量 / WebGPU / WebGL2 三种实现。
//
// 为什么只加速这一层：求解的搜索是控制流（beam / 贪心 / 穷举），没法搬到 GPU；
// 但每次候选评估最终都会落到「一组面板 totals + 一个技能段 → 期望伤害」，
// 这是纯算术、天然可批量。控制流仍在 JS，只是把一批 computeDamage 换成一次批量求值。
//
// 一致性：CPU 批量直接复用 damage.ts 的 damageScalars（与 computeDamage 同一份代码）；
// GPU 只算「取整前的单段伤害」，取整/暴击/期望仍在 JS 侧按同样顺序收尾，
// 并对每批抽样与 CPU 对拍，超差就整批回退 CPU 并记下原因。

import { boundedAttribute, defenseReference, levelPressure, overloadCritical } from '../data/combatRules';
import {
  ATTR_IDS,
  CATEGORY_ATTR,
  ELEMENT_ATTR,
  advantageMultiplier,
  basisValue,
  critInfo,
  damageScalars,
  strengthEstimate,
  reducedDefense,
  effectiveResistance,
  effectiveMitigation,
  primaryElement,
  roundHalfUp,
  type TargetProfile,
  type TeamMods,
} from "./damage";
import type { DamageComponent } from "./skills";
import {
  BACKEND_LABEL,
  defaultProbe,
  takeGpuAdapter,
  waitForGpu,
  noteBackendFallback,
  type BackendFallback,
  type ComputeBackend,
} from "./computeBackend";

export interface DamageRequest {
  component: DamageComponent;
  /** computeStats().totals */
  panel: Record<string, number>;
  heroLevel: number;
  target: TargetProfile;
  mods: TeamMods;
}

export interface BatchCalibration {
  panels: number;
  gpuMs: number;
  cpuMs: number;
  accepted: boolean;
}

export interface DamageBatchReport {
  backend: ComputeBackend;
  /** 本批走 GPU / CPU 的面板数 */
  gpuBatches: number;
  gpuPanels: number;
  gpuMs: number;
  cpuBatches: number;
  cpuPanels: number;
  /** 低于这个批量一律走 CPU 批量（GPU 的固定开销摊不回来） */
  minGpuPanels: number;
  /** 本局见到的最大单批面板数（判断 GPU 到底有没有机会被用上） */
  maxBatch: number;
  /** 最近完成的档位及各档位实测。探测成功不代表最终采用了 GPU。 */
  calibration: BatchCalibration | null;
  calibrations: BatchCalibration[];
  fallbacks: BackendFallback[];
}

export { critInfo };

/** 把「取整前的单段伤害」收尾成 computeDamage().expected。 */
export function expectedFromDmg(component: DamageComponent, panel: Record<string, number>, dmg: number): number {
  if (component.castOnly) return 0;
  const hits = Math.max(1, component.hits);
  let critChance = 0, critMul = 1;
  if (component.type !== 'true' && component.canCrit) {
    if (component.type === 'overload') {
      critChance = Math.min(1, Math.max(0, (panel[ATTR_IDS.overloadCritRate] || 0) / 1e4));
      critMul = overloadCritical;
    } else {
      critChance = Math.min(1, Math.max(0, (panel[ATTR_IDS.critRate] || 0) / 1e4));
      critMul = Math.max(1, (panel[ATTR_IDS.critDmg] || 0) / 1e4);
    }
  }
  const normal = roundHalfUp(component.type==='true'?dmg:Math.max(1,dmg)) * hits;
  const critical = roundHalfUp(component.type==='true'?dmg:Math.max(1,dmg * critMul)) * hits;
  return Math.round(normal * (1 - critChance) + critical * critChance);
}

/**
 * f32 与 f64 在取整边界上会分道扬镳：着色器算出的单段伤害若离 x.5 太近，
 * 就把它标出来、交回 CPU 用 f64 重算，保证取整后的整数与 computeDamage 完全一致。
 * 余量按相对量取（f32 误差随数值放大），实际被标记的面板占少数。
 */
function roundingMargin(v: number): number {
  return Math.max(1e-3, Math.abs(v) * 4e-6);
}

export function nearRoundingBoundary(v: number): boolean {
  return Math.abs(v - Math.floor(v) - 0.5) < roundingMargin(v);
}

/* ---------------- 面板打包（CPU→GPU 的同一份参数） ---------------- */

export const PANEL_FLOATS = 16;

/** 着色器里的面板参数：4 个 vec4 */
export interface PackedPanel {
  base: number;
  ratio: number;
  penPct: number;
  penFlat: number;
  elemAttr: number;
  genericAttr: number;
  overload: number;
  S: number;
  targetDefense: number;
  elementOffset: number;
  genericOffset: number;
  levelSupp: number;
  advMul: number;
  mode: number;
  /** 暴击倍率（着色器用它判断暴击段的取整边界） */
  critMul: number;
}

/**
 * 只算着色器需要的量。与 damageScalars 的公式逐项对应（每项独立从面板取值，
 * 所以不会因为 CPU 侧临时量变化而漂移）。
 */
export function packPanel(req: DamageRequest): PackedPanel {
  const { component, panel, heroLevel, target, mods } = req;
  const base = basisValue(panel, component.basis);
  const elementName = primaryElement(component.element);
  const elemAttrId = ELEMENT_ATTR[elementName] || ELEMENT_ATTR['无'];
  const catId = CATEGORY_ATTR[component.category];
  const catAttr = catId ? boundedAttribute(catId,panel[catId] || 0) : 0;
  return {
    base,
    ratio: component.ratio,
    penPct: component.penetrationBp ?? panel[ATTR_IDS.penPct] ?? 0,
    penFlat: panel[ATTR_IDS.penFlat] || 0,
    elemAttr: boundedAttribute(elemAttrId,panel[elemAttrId] || 0),
    genericAttr: boundedAttribute('21',panel[ATTR_IDS.damageBonus] || 0) + catAttr,
    overload: boundedAttribute('229',panel[ATTR_IDS.overload] || 0),
    S: defenseReference(heroLevel),
    targetDefense: reducedDefense(target, mods),
    elementOffset: (mods.allElement || 0) / 100 - effectiveResistance(target,mods,elementName) / 1e4,
    genericOffset:
      (mods.damage || 0) / 100 +
      (component.type === "overload" ? (mods.overloadDamage || 0) / 100 : 0) +
      (component.type === "overload" ? (mods.overloadElement?.[elementName] || 0) / 100 : 0) -
      effectiveMitigation(target,mods) / 1e4,
    levelSupp: target.suppression ? levelPressure(target.level - heroLevel) : 1,
    // 目标易伤折进 advMul：两者都是「目标侧乘区」，且 true 伤害两条路径都不乘，
    // 这样 CPU 批量与 GPU 着色器不用改布局就能保持一致。
    advMul: advantageMultiplier(target.advantage, target.advantageBonus)
      * Math.max(0, 1 + ((mods.vulnerability || 0) + (mods.vulnerabilityElement?.[elementName] || 0)) / 100),
    mode: component.type === "overload" ? 1 : component.type === "true" ? 2 : 0,
    critMul: critInfo(component, panel).mul,
  };
}

function writePacked(p: PackedPanel, out: Float32Array, at: number): void {
  out[at] = p.base;
  out[at + 1] = p.ratio;
  out[at + 2] = p.penPct;
  out[at + 3] = p.penFlat;
  out[at + 4] = p.elemAttr;
  out[at + 5] = p.genericAttr;
  out[at + 6] = p.overload;
  out[at + 7] = p.S;
  out[at + 8] = p.targetDefense;
  out[at + 9] = p.elementOffset;
  out[at + 10] = p.genericOffset;
  out[at + 11] = p.levelSupp;
  out[at + 12] = p.advMul;
  out[at + 13] = p.mode;
  out[at + 14] = p.critMul;
  out[at + 15] = 0;
}

const ELEMENT_ORDER = ['无', '火', '风', '地', '木', '冰', '水', '雷', '光', '暗'] as const;
const ELEMENT_IDS = ELEMENT_ORDER.map(name => ELEMENT_ATTR[name]);
const CATEGORY_ORDER = ['普攻', '重击', '星鸣技', '跃击', '星决技'] as const;
const CATEGORY_IDS = CATEGORY_ORDER.map(name => CATEGORY_ATTR[name]);
const ELEMENT_INDEX: Record<string, number> = Object.fromEntries(ELEMENT_ORDER.map((name, i) => [name, i]));
const CATEGORY_INDEX: Record<string, number> = Object.fromEntries(CATEGORY_ORDER.map((name, i) => [name, i]));

interface PackedComponentInfo {
  basis: number;
  ratio: number;
  element: number;
  elementName: string;
  category: number;
  mode: number;
  canCrit: boolean;
}

interface PackedPanelInfo {
  bases: number[];
  elems: number[];
  cats: number[];
  penPct: number;
  penFlat: number;
  damageBonus: number;
  overload: number;
  critDmg: number;
  critRate: number;
  overloadCritRate: number;
}

/** 一批请求连续写入；组件与面板常在同一批内重复出现，按对象身份缓存只读字段。 */
export function packRequestsInto(requests: DamageRequest[], out: Float32Array): void {
  const components = new WeakMap<DamageComponent, PackedComponentInfo>();
  const panels = new WeakMap<Record<string, number>, PackedPanelInfo>();
  for (let i = 0; i < requests.length; i++) {
    const req = requests[i];
    const { component, panel, heroLevel, target, mods } = req;
    let ci = components.get(component);
    if (!ci) {
      const elementName = primaryElement(component.element);
      const category = CATEGORY_INDEX[component.category] ?? -1;
      ci = {
        basis: component.basis === 'DEF' ? 1 : component.basis === 'MAXHP' ? 2 : 0,
        ratio: component.ratio,
        element: ELEMENT_INDEX[elementName] ?? 0,
        elementName,
        category,
        mode: component.type === 'overload' ? 1 : component.type === 'true' ? 2 : 0,
        canCrit: component.canCrit === true,
      };
      components.set(component, ci);
    }
    let pi = panels.get(panel);
    if (!pi) {
      const bases = [0, 0, 0];
      bases[0] = Math.max(0, panel[ATTR_IDS.atk] || 0);
      bases[1] = Math.max(0, panel[ATTR_IDS.def] || 0);
      bases[2] = Math.max(0, panel[ATTR_IDS.hp] || 0);
      const elems = new Array<number>(ELEMENT_IDS.length);
      for (let k = 0; k < ELEMENT_IDS.length; k++) elems[k] = boundedAttribute(ELEMENT_IDS[k],panel[ELEMENT_IDS[k]] || 0);
      const cats = new Array<number>(CATEGORY_IDS.length);
      for (let k = 0; k < CATEGORY_IDS.length; k++) cats[k] = boundedAttribute(CATEGORY_IDS[k],panel[CATEGORY_IDS[k]] || 0);
      pi = {
        bases, elems, cats,
        penPct: panel[ATTR_IDS.penPct] || 0,
        penFlat: panel[ATTR_IDS.penFlat] || 0,
        damageBonus: boundedAttribute('21',panel[ATTR_IDS.damageBonus] || 0),
        overload: boundedAttribute('229',panel[ATTR_IDS.overload] || 0),
        critDmg: panel[ATTR_IDS.critDmg] || 0,
        critRate: panel[ATTR_IDS.critRate] || 0,
        overloadCritRate: panel[ATTR_IDS.overloadCritRate] || 0,
      };
      panels.set(panel, pi);
    }
    const mode = ci.mode;
    let overloadElement = 0, vulnElement = 0;
    if (mode === 1 && mods.overloadElement) overloadElement = mods.overloadElement[ci.elementName] || 0;
    if (mode !== 2 && mods.vulnerabilityElement) vulnElement = mods.vulnerabilityElement[ci.elementName] || 0;
    let critMul = 1;
    if (mode !== 2 && ci.canCrit) critMul = mode === 1 ? overloadCritical : Math.max(1, pi.critDmg / 1e4);
    let levelSupp = 1;
    if (target.suppression) {
      const delta = target.level - heroLevel;
      if (delta > 0) levelSupp = levelPressure(delta);
    }
    const at = i * PANEL_FLOATS;
    out[at] = pi.bases[ci.basis];
    out[at + 1] = ci.ratio;
    out[at + 2] = component.penetrationBp ?? pi.penPct;
    out[at + 3] = pi.penFlat;
    out[at + 4] = pi.elems[ci.element];
    out[at + 5] = pi.damageBonus + (ci.category >= 0 ? pi.cats[ci.category] : 0);
    out[at + 6] = pi.overload;
    out[at + 7] = defenseReference(heroLevel);
    out[at + 8] = reducedDefense(target, mods);
    out[at + 9] = (mods.allElement || 0) / 100 - effectiveResistance(target,mods,ci.elementName) / 1e4;
    out[at + 10] =
      (mods.damage || 0) / 100 +
      (mode === 1 ? (mods.overloadDamage || 0) / 100 + overloadElement / 100 : 0) -
      effectiveMitigation(target,mods) / 1e4;
    out[at + 11] = levelSupp;
    out[at + 12] = advantageMultiplier(target.advantage, target.advantageBonus)
      * Math.max(0, 1 + ((mods.vulnerability || 0) + vulnElement) / 100);
    out[at + 13] = mode;
    out[at + 14] = critMul;
    out[at + 15] = 0;
  }
}

/* ---------------- CPU 批量 ---------------- */

/** 与 computeDamage 逐位一致的批量期望伤害。 */
export function expectedDamageCpu(requests: DamageRequest[]): number[] {
  const out = new Array<number>(requests.length);
  for (let i = 0; i < requests.length; i++) {
    const r = requests[i];
    out[i] = Math.round(damageScalars(r.component, r.panel, r.heroLevel, r.target, r.mods).expected);
  }
  return out;
}

/* ---------------- WebGPU ---------------- */

const WORKGROUP = 64;
/** 单次 dispatch 的面板上限（超过就分块，避免缓冲区过大） */
const GPU_CHUNK = 65536;

const PARAMS_BYTES = 16;
const PANEL_BYTES = PANEL_FLOATS * 4;

const WGSL = /* wgsl */ `
struct Params { count: u32, pad0: u32, pad1: u32, pad2: u32 };
@group(0) @binding(0) var<storage, read> panels: array<vec4<f32>>;
@group(0) @binding(1) var<storage, read_write> outv: array<vec2<f32>>;
@group(0) @binding(2) var<uniform> params: Params;

// 与 JS 的 roundingMargin 对齐：f32 误差随数值放大，取整边界上的面板交回 CPU 重算。
fn margin(v: f32) -> f32 { return max(1e-3, abs(v) * 4e-6); }
fn nearTie(v: f32) -> bool {
  return abs(v - floor(v) - 0.5) < margin(v);
}

@compute @workgroup_size(${WORKGROUP})
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= params.count) { return; }
  let a = panels[i * 4u + 0u];   // base, ratio, penPct, penFlat
  let b = panels[i * 4u + 1u];   // elemAttr, genericAttr, overload, S
  let c = panels[i * 4u + 2u];   // targetDefense, elementOffset, genericOffset, levelSupp
  let d = panels[i * 4u + 3u];   // advMul, mode, critMul
  var v = a.x * a.y / 100.0;
  if (v > 0.0) { v = max(1.0, v); }
  if (d.y > 1.5) {
    // true 伤害：不吃防御/属性/通用增伤，只吃常规强度
    v = max(0.0, v * (1.0 + b.z / ${strengthEstimate.normal}.0));
  } else {
    let penPct = clamp(a.z / 10000.0, 0.0, 1.0);
    let effDef = max(0.0, c.x - a.w) * (1.0 - penPct);
    let defenseMul = b.w / (b.w + effDef);
    let elementMul = max(0.0, 1.0 + b.x / 10000.0 + c.y);
    let genericMul = max(0.0, 1.0 + b.y / 10000.0 + c.z);
    v = v * defenseMul;
    v = v * elementMul;
    v = v * genericMul;
    if (d.y > 0.5) {
      v = v * max(1.0, 1.0 + b.z / ${strengthEstimate.overload}.0);
    } else {
      v = v * (1.0 + b.z / ${strengthEstimate.normal}.0);
    }
    v = v * c.w;
    v = v * d.x;
  }
  var flag = 0.0;
  if (nearTie(v) || nearTie(v * d.z)) { flag = 1.0; }
  outv[i] = vec2<f32>(v, flag);
}
`;

const GPU_BUFFER_USAGE = {
  MAP_READ: 0x0001,
  COPY_DST: 0x0008,
  STORAGE: 0x0080,
  UNIFORM: 0x0040,
  COPY_SRC: 0x0004,
} as const;
const GPU_MAP_MODE_READ = 0x0001;

interface GpuBufferLike {
  destroy(): void;
  mapAsync(mode: number, offset?: number, size?: number): Promise<void>;
  getMappedRange(offset?: number, size?: number): ArrayBuffer;
  unmap(): void;
}

interface GpuDeviceLike {
  queue: { writeBuffer(buffer: GpuBufferLike, offset: number, data: ArrayBufferView): void; submit(list: unknown[]): void };
  createBuffer(desc: Record<string, unknown>): GpuBufferLike;
  createShaderModule(desc: { code: string }): unknown;
  createComputePipeline(desc: unknown): {
    getBindGroupLayout(index: number): unknown;
  };
  createBindGroup(desc: unknown): unknown;
  createCommandEncoder(): {
    beginComputePass(): {
      setPipeline(p: unknown): void;
      setBindGroup(index: number, bg: unknown): void;
      dispatchWorkgroups(x: number): void;
      end(): void;
    };
    copyBufferToBuffer(src: GpuBufferLike, srcOffset: number, dst: GpuBufferLike, dstOffset: number, size: number): void;
    finish(): unknown;
  };
  destroy?(): void;
}

/** WebGPU 批处理：只负责「一批面板 → 一批取整前单段伤害」。 */
export class WebGpuBatchRunner {
  private device: GpuDeviceLike | null = null;
  private pipeline: { getBindGroupLayout(index: number): unknown } | null = null;
  private panelBuf: GpuBufferLike | null = null;
  private packed = new Float32Array(0);
  private readonly params = new Uint32Array(4);
  private bindings: unknown;
  private dmgBuf: GpuBufferLike | null = null;
  private staging: GpuBufferLike | null = null;
  private paramsBuf: GpuBufferLike | null = null;

  constructor(private readonly signal?: AbortSignal) {}

  async init(): Promise<void> {
    if (this.device) return;
    this.signal?.throwIfAborted();
    let adapter = takeGpuAdapter();
    if (!adapter) {
      const gpu = defaultProbe().gpu;
      if (gpu) adapter = await waitForGpu(gpu.requestAdapter({ powerPreference: 'high-performance' }), this.signal);
    }
    if (!adapter?.requestDevice) throw new Error("没有可用的 WebGPU adapter");
    const device = await waitForGpu(adapter.requestDevice() as Promise<GpuDeviceLike>, this.signal, late => late.destroy?.());
    this.device = device;
    const module = device.createShaderModule({ code: WGSL });
    const pipeline = device.createComputePipeline({
      layout: "auto",
      compute: { module, entryPoint: "main" },
    });
    this.pipeline = pipeline;
    this.paramsBuf = device.createBuffer({
      size: PARAMS_BYTES,
      usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
    });
  }

  private ensure(count: number): void {
    const device = this.device!;
    if (this.bindings && this.packed.length >= count * PANEL_FLOATS) return;
    // 同一任务只扩容，避免相邻批大小波动导致重新绑定、重新分配或上传整块空余容量。
    const capacity = 2 ** Math.ceil(Math.log2(Math.max(1024, count)));
    this.packed = new Float32Array(capacity * PANEL_FLOATS);
    this.panelBuf?.destroy();
    this.dmgBuf?.destroy();
    this.staging?.destroy();
    this.panelBuf = device.createBuffer({ size: capacity * PANEL_BYTES, usage: GPU_BUFFER_USAGE.STORAGE | GPU_BUFFER_USAGE.COPY_DST });
    this.dmgBuf = device.createBuffer({ size: capacity * 8, usage: GPU_BUFFER_USAGE.STORAGE | GPU_BUFFER_USAGE.COPY_SRC });
    this.staging = device.createBuffer({ size: capacity * 8, usage: GPU_BUFFER_USAGE.MAP_READ | GPU_BUFFER_USAGE.COPY_DST });
    this.bindings = device.createBindGroup({
      layout: this.pipeline!.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.panelBuf } },
        { binding: 1, resource: { buffer: this.dmgBuf } },
        { binding: 2, resource: { buffer: this.paramsBuf } },
      ],
    });
  }

  /** 映射只在同步消费期间有效。直接读取映射内存，不先复制整批再释放。 */
  async run<T>(requests: DamageRequest[], consume: (raw: Float32Array) => T): Promise<T> {
    if (!this.device) await this.init();
    const device = this.device!, count = requests.length;
    this.ensure(count);
    const staging = this.staging!;
    packRequestsInto(requests, this.packed);
    this.params[0] = count;
    device.queue.writeBuffer(this.panelBuf!, 0, this.packed.subarray(0, count * PANEL_FLOATS));
    device.queue.writeBuffer(this.paramsBuf!, 0, this.params);
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(this.pipeline!);
    pass.setBindGroup(0, this.bindings);
    pass.dispatchWorkgroups(Math.ceil(count / WORKGROUP));
    pass.end();
    encoder.copyBufferToBuffer(this.dmgBuf!, 0, this.staging!, 0, count * 8);
    device.queue.submit([encoder.finish()]);

    await waitForGpu(staging.mapAsync(GPU_MAP_MODE_READ, 0, count * 8), this.signal);
    try {
      return consume(new Float32Array(staging.getMappedRange(0, count * 8)));
    } finally {
      staging.unmap();
    }
  }

  dispose(): void {
    this.panelBuf?.destroy();
    this.dmgBuf?.destroy();
    this.staging?.destroy();
    this.paramsBuf?.destroy();
    this.device?.destroy?.();
    this.device = null;
    this.pipeline = null;
    this.panelBuf = null;
    this.dmgBuf = null;
    this.staging = null;
    this.paramsBuf = null;
    this.packed = new Float32Array(0);
    this.bindings = undefined;
  }

  /** 显存/设备信息，写进报告用。 */
  get ready(): boolean {
    return !!this.device;
  }
}

/* ---------------- WebGL2 ---------------- */

const GL_RGBA32F = 0x8814;
const GL_RGBA = 0x1908;
const GL_FLOAT = 0x1406;
const GL_TEXTURE_2D = 0x0de1;
const GL_TEXTURE_MIN_FILTER = 0x2801;
const GL_TEXTURE_MAG_FILTER = 0x2800;
const GL_TEXTURE_WRAP_S = 0x2802;
const GL_TEXTURE_WRAP_T = 0x2803;
const GL_NEAREST = 0x2600;
const GL_CLAMP_TO_EDGE = 0x812f;
const GL_FRAMEBUFFER = 0x8d40;
const GL_COLOR_ATTACHMENT0 = 0x8ce0;
const GL_FRAMEBUFFER_COMPLETE = 0x8cd5;
const GL_VERTEX_SHADER = 0x8b31;
const GL_FRAGMENT_SHADER = 0x8b30;
const GL_COMPILE_STATUS = 0x8b81;
const GL_LINK_STATUS = 0x8b82;
const GL_TRIANGLES = 0x0004;

const GL_VERTEX_SRC = /* glsl */ `#version 300 es
void main() {
  vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  gl_Position = vec4(p, 0.0, 1.0);
}
`;

/** 与 WGSL 完全同构的 GLSL 版本 */
const GL_FRAGMENT_SRC = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D planeA;
uniform sampler2D planeB;
uniform sampler2D planeC;
uniform sampler2D planeD;
uniform int texW;
uniform int count;
out vec4 outColor;

// 与 WGSL / JS 的 roundingMargin 对齐
float margin(float v) { return max(1e-3, abs(v) * 4e-6); }
bool nearTie(float v) { return abs(v - floor(v) - 0.5) < margin(v); }

void main() {
  ivec2 p = ivec2(int(gl_FragCoord.x), int(gl_FragCoord.y));
  int idx = p.y * texW + p.x;
  if (idx >= count) { outColor = vec4(0.0); return; }
  vec4 a = texelFetch(planeA, p, 0);   // base, ratio, penPct, penFlat
  vec4 b = texelFetch(planeB, p, 0);   // elemAttr, genericAttr, overload, S
  vec4 c = texelFetch(planeC, p, 0);   // targetDefense, elementOffset, genericOffset, levelSupp
  vec4 d = texelFetch(planeD, p, 0);   // advMul, mode, critMul
  float v = a.x * a.y / 100.0;
  if (v > 0.0) { v = max(1.0, v); }
  if (d.y > 1.5) {
    v = max(0.0, v * (1.0 + b.z / ${strengthEstimate.normal}.0));
  } else {
    float penPct = clamp(a.z / 10000.0, 0.0, 1.0);
    float effDef = max(0.0, c.x - a.w) * (1.0 - penPct);
    float defenseMul = b.w / (b.w + effDef);
    float elementMul = max(0.0, 1.0 + b.x / 10000.0 + c.y);
    float genericMul = max(0.0, 1.0 + b.y / 10000.0 + c.z);
    v = v * defenseMul;
    v = v * elementMul;
    v = v * genericMul;
    if (d.y > 0.5) {
      v = v * max(1.0, 1.0 + b.z / ${strengthEstimate.overload}.0);
    } else {
      v = v * (1.0 + b.z / ${strengthEstimate.normal}.0);
    }
    v = v * c.w;
    v = v * d.x;
  }
  float flag = 0.0;
  if (nearTie(v) || nearTie(v * d.z)) { flag = 1.0; }
  outColor = vec4(v, flag, 0.0, 0.0);
}
`;

interface GlProgramInfo {
  program: WebGLProgram;
  uniforms: Record<string, WebGLUniformLocation | null>;
}

/** WebGL2 批处理：4 张 RGBA32F 参数纹理 → 一张 RGBA32F 结果纹理 → readPixels。 */
export class WebGl2BatchRunner {
  private gl: WebGL2RenderingContext | null = null;
  private info: GlProgramInfo | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private planes: WebGLTexture[] = [];
  private uploads: Float32Array[] = [];
  private readback = new Float32Array(0);
  private target: WebGLTexture | null = null;
  private fbo: WebGLFramebuffer | null = null;
  private texW = 0;
  private texH = 0;

  init(): void {
    if (this.gl) return;
    const scope = globalThis as unknown as {
      OffscreenCanvas?: new (w: number, h: number) => { getContext(id: string, opts?: unknown): unknown };
      document?: { createElement(tag: string): { getContext(id: string, opts?: unknown): unknown } };
    };
    const canvas = scope.OffscreenCanvas
      ? new scope.OffscreenCanvas(1, 1)
      : scope.document?.createElement("canvas");
    const gl = canvas?.getContext("webgl2", { antialias: false, depth: false, alpha: false, preserveDrawingBuffer: true }) as
      | WebGL2RenderingContext
      | null
      | undefined;
    if (!gl) throw new Error("无法创建 WebGL2 上下文");
    this.gl = gl;
    if (!gl.getExtension("EXT_color_buffer_float")) throw new Error("WebGL2 缺少 EXT_color_buffer_float");

    const program = this.compile(gl, GL_VERTEX_SRC, GL_FRAGMENT_SRC);
    const uniforms: Record<string, WebGLUniformLocation | null> = {};
    for (const name of ["planeA", "planeB", "planeC", "planeD", "texW", "count"]) {
      uniforms[name] = gl.getUniformLocation(program, name);
    }
    this.info = { program, uniforms };
    this.vao = gl.createVertexArray();
  }

  private compile(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): WebGLProgram {
    const make = (type: number, src: string) => {
      const sh = gl.createShader(type);
      if (!sh) throw new Error("createShader 失败");
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, GL_COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(sh);
        gl.deleteShader(sh);
        throw new Error(`着色器编译失败：${log ?? ""}`);
      }
      return sh;
    };
    const vs = make(GL_VERTEX_SHADER, vsSrc);
    const fs = make(GL_FRAGMENT_SHADER, fsSrc);
    const program = gl.createProgram();
    if (!program) throw new Error("createProgram 失败");
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, GL_LINK_STATUS)) {
      const log = gl.getProgramInfoLog(program);
      gl.deleteProgram(program);
      throw new Error(`着色器链接失败：${log ?? ""}`);
    }
    return program;
  }

  private makeTexture(w: number, h: number, data: Float32Array | null): WebGLTexture {
    const gl = this.gl!;
    const tex = gl.createTexture();
    if (!tex) throw new Error("createTexture 失败");
    gl.bindTexture(GL_TEXTURE_2D, tex);
    gl.texImage2D(GL_TEXTURE_2D, 0, GL_RGBA32F, w, h, 0, GL_RGBA, GL_FLOAT, data);
    gl.texParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_NEAREST);
    gl.texParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_NEAREST);
    gl.texParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
    gl.texParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
    return tex;
  }

  private resize(count: number): void {
    const gl = this.gl!;
    if (count <= this.texW * this.texH && this.planes.length === 4) return;
    const w = Math.min(1024, 2 ** Math.ceil(Math.log2(Math.max(1, count))));
    const h = 2 ** Math.ceil(Math.log2(Math.max(1, count / w)));
    this.uploads = Array.from({ length: 4 }, () => new Float32Array(w * h * 4));
    this.readback = new Float32Array(w * h * 4);
    for (const t of this.planes) gl.deleteTexture(t);
    if (this.target) gl.deleteTexture(this.target);
    if (this.fbo) gl.deleteFramebuffer(this.fbo);
    this.planes = [0, 1, 2, 3].map(() => this.makeTexture(w, h, null));
    this.target = this.makeTexture(w, h, null);
    const fbo = gl.createFramebuffer();
    if (!fbo) throw new Error("createFramebuffer 失败");
    gl.bindFramebuffer(GL_FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, this.target, 0);
    if (gl.checkFramebufferStatus(GL_FRAMEBUFFER) !== GL_FRAMEBUFFER_COMPLETE) {
      throw new Error("WebGL2 浮点帧缓冲不可用");
    }
    this.fbo = fbo;
    this.texW = w;
    this.texH = h;
  }

  /** 返回交错存储的 [dmg, flag] × count（f32）。 */
  run(requests: DamageRequest[]): Float32Array {
    this.init();
    const gl = this.gl!;
    const info = this.info!;
    const count = requests.length;
    this.resize(count);
    const w = this.texW, h = Math.ceil(count / w);
    const planes = this.uploads;
    const packed = new Float32Array(PANEL_FLOATS);
    for (let i = 0; i < count; i++) {
      writePacked(packPanel(requests[i]), packed, 0);
      const texel = i * 4;
      for (let plane = 0; plane < 4; plane++) {
        const dst = planes[plane];
        dst[texel] = packed[plane * 4];
        dst[texel + 1] = packed[plane * 4 + 1];
        dst[texel + 2] = packed[plane * 4 + 2];
        dst[texel + 3] = packed[plane * 4 + 3];
      }
    }
    for (let plane = 0; plane < 4; plane++) {
      gl.bindTexture(GL_TEXTURE_2D, this.planes[plane]);
      gl.texSubImage2D(GL_TEXTURE_2D, 0, 0, 0, w, h, GL_RGBA, GL_FLOAT, planes[plane]);
    }

    gl.bindFramebuffer(GL_FRAMEBUFFER, this.fbo);
    gl.viewport(0, 0, w, h);
    gl.useProgram(info.program);
    for (let plane = 0; plane < 4; plane++) {
      gl.activeTexture(0x84c0 + plane); // GL_TEXTURE0 + plane
      gl.bindTexture(GL_TEXTURE_2D, this.planes[plane]);
      gl.uniform1i(info.uniforms[["planeA", "planeB", "planeC", "planeD"][plane]], plane);
    }
    gl.uniform1i(info.uniforms.texW, w);
    gl.uniform1i(info.uniforms.count, count);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(GL_TRIANGLES, 0, 3);

    const raw = this.readback;
    gl.readPixels(0, 0, w, h, GL_RGBA, GL_FLOAT, raw);
    const out = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      out[i * 2] = raw[i * 4];
      out[i * 2 + 1] = raw[i * 4 + 1];
    }
    return out;
  }

  dispose(): void {
    const gl = this.gl;
    if (!gl) return;
    for (const t of this.planes) gl.deleteTexture(t);
    if (this.target) gl.deleteTexture(this.target);
    if (this.fbo) gl.deleteFramebuffer(this.fbo);
    if (this.info) gl.deleteProgram(this.info.program);
    if (this.vao) gl.deleteVertexArray(this.vao);
    this.planes = [];
    this.uploads = [];
    this.readback = new Float32Array(0);
    this.target = null;
    this.fbo = null;
    this.info = null;
    this.vao = null;
    gl.getExtension('WEBGL_lose_context')?.loseContext?.();
    this.gl = null;
    this.texW = 0;
    this.texH = 0;
  }
}

/* ---------------- 统一入口 ---------------- */

export interface DamageBatcherOptions {
  /** 强制后端（对拍/基准用）；默认按探测结果 */
  backend?: ComputeBackend | "auto";
  /** 低于这个批量一律走 CPU 批量 */
  minGpuPanels?: number;
  /** 每批抽样与 CPU 对拍（默认开） */
  verify?: boolean;
  signal?: AbortSignal;
  /** 分档校准，默认启用。关闭只用于强制后端对拍。 */
  calibrate?: boolean;
}

/** 明显太小的批次直接交给 CPU，其他按实际批量档位校准。 */
export const DEFAULT_MIN_GPU_PANELS = 1024;
/** 校准档位：GPU 固定读回约 3ms，只有足够大的批才能摊平并胜出。 */
const BUCKET_LIMITS = [4096, 16384, 32768] as const;
const batchBucket = (count: number) => {
  for (let i = 0; i < BUCKET_LIMITS.length; i++) if (count < BUCKET_LIMITS[i]) return i;
  return BUCKET_LIMITS.length;
};

export class DamageBatcher {
  backend: ComputeBackend;
  private gpu: WebGpuBatchRunner | null = null;
  private gl2: WebGl2BatchRunner | null = null;
  private readonly minGpuPanels: number;
  private readonly verify: boolean;
  private readonly calibrate: boolean;
  private readonly signal?: AbortSignal;
  private readonly calibrations = new Map<number, BatchCalibration>();
  private calibration: BatchCalibration | null = null;
  private maxBatch = 0;
  private gpuBatches = 0;
  private gpuPanels = 0;
  private gpuMs = 0;
  private cpuBatches = 0;
  private cpuPanels = 0;

  private readonly fallbacks: BackendFallback[] = [];

  /** 后端一旦失效，本次求解不再重试，立即释放尚未完成初始化或已分配的资源。 */
  private fallback(stage: string, reason: string) {
    noteBackendFallback(stage, reason, this.fallbacks);
    noteBackendFallback(stage, reason);
    this.dispose();
  }

  private constructor(backend: ComputeBackend, opts: DamageBatcherOptions) {
    this.backend = backend;
    this.minGpuPanels = opts.minGpuPanels ?? DEFAULT_MIN_GPU_PANELS;
    this.verify = opts.verify ?? true;
    this.calibrate = opts.calibrate ?? true;
    this.signal = opts.signal;
  }

  /**
   * 建一个批量求值器。GPU 初始化失败不会抛出：降级到 CPU 并记录原因。
   * `detected` 是探测结论（探测本身在调用方做，便于把结论先公布出去）。
   */
  static async create(
    detected: ComputeBackend,
    opts: DamageBatcherOptions = {},
  ): Promise<DamageBatcher> {
    const forced = opts.backend && opts.backend !== "auto" ? opts.backend : detected;
    const batcher = new DamageBatcher(forced, opts);
    try {
      if (forced === 'webgpu') {
        batcher.gpu = new WebGpuBatchRunner(opts.signal);
        await batcher.gpu.init();
      } else if (forced === 'webgl2') {
        batcher.gl2 = new WebGl2BatchRunner();
        batcher.gl2.init();
      }
    } catch (error) {
      batcher.fallback(`${forced}.init`, error instanceof Error ? error.message : String(error));
    }
    return batcher;
  }

  get usesGpu(): boolean {
    return this.backend !== "cpu";
  }

  /** 已校准的 WebGPU 批允许在等待读回时准备下一批，但同一组缓冲始终只有一次在途提交。 */
  canOverlap(count: number) {
    return !!this.gpu && count >= this.minGpuPanels && count <= GPU_CHUNK
      && (!this.calibrate || this.calibrations.get(batchBucket(count))?.accepted === true);
  }

  private cpuBatch(requests: DamageRequest[], values?: number[]) {
    this.cpuBatches++;
    this.cpuPanels += requests.length;
    return values ?? expectedDamageCpu(requests);
  }

  private async gpuBatch(requests: DamageRequest[]) {
    const consume = (raw: Float32Array) => this.assemble(requests, raw);
    return this.gpu ? this.gpu.run(requests, consume) : consume(this.gl2!.run(requests));
  }

  /** 在同一批数据上预热两端，再比较三轮中位数。计入打包、回读、边界重算和收尾，
   * 但不把着色器首次编译当作每批成本。小批不划算不影响大批，数值不符则全局停用。 */
  private async measure(requests: DamageRequest[], bucket: number): Promise<number[]> {
    let cpu = expectedDamageCpu(requests);
    const gpuTimes: number[] = [], cpuTimes: number[] = [];
    const median = (times: number[]) => times.sort((a, b) => a - b)[1];
    let values = await this.gpuBatch(requests);
    for (let round = 0; ; round++) {
      if (values.some((value, i) => value !== cpu[i])) {
        this.fallback(`${this.backend}.calibrate`, '校准批 GPU/CPU 结果不一致');
        return this.cpuBatch(requests, cpu);
      }
      if (round === 3) break;
      this.signal?.throwIfAborted();
      const begin = performance.now();
      values = await this.gpuBatch(requests);
      const middle = performance.now();
      cpu = expectedDamageCpu(requests);
      const end = performance.now();
      gpuTimes.push(middle - begin);
      cpuTimes.push(end - middle);
    }
    this.signal?.throwIfAborted();
    const gpuMs = median(gpuTimes), cpuMs = median(cpuTimes);
    const accepted = cpuMs > 0 && gpuMs <= cpuMs * 0.85;
    this.calibration = { panels: requests.length, gpuMs, cpuMs, accepted };
    this.calibrations.set(bucket, this.calibration);
    if (!accepted) {
      // 所有可达档位都已拒绝时立即释放显存，不等求解结束。
      if (this.calibrations.size === BUCKET_LIMITS.length + 1 - batchBucket(this.minGpuPanels)
        && ![...this.calibrations.values()].some(c => c.accepted)) this.dispose();
      return this.cpuBatch(requests, cpu);
    }
    this.gpuBatches++;
    this.gpuPanels += requests.length;
    this.gpuMs += gpuMs;
    return values;
  }

  private async evaluateChunk(requests: DamageRequest[]): Promise<number[]> {
    this.signal?.throwIfAborted();
    const count = requests.length;
    this.maxBatch = Math.max(this.maxBatch, count);
    const bucket = batchBucket(count);
    const measured = this.calibrations.get(bucket);
    if (!this.usesGpu || count < this.minGpuPanels || measured?.accepted === false) return this.cpuBatch(requests);
    // Break 增伤没有着色器通道，包含此类请求时仍整批交给 CPU。
    if (requests.some(r => r.target.broken && (r.target.baseBreakDamage || r.mods.breakDamage || r.mods.breakNonOverload || r.panel['221'] || r.panel['234']))) {
      return this.cpuBatch(requests);
    }
    try {
      if (this.calibrate && !measured) return await this.measure(requests, bucket);
      const start = performance.now();
      const out = await this.gpuBatch(requests);
      this.signal?.throwIfAborted();
      if (this.verify) {
        for (const i of new Set([0, count >> 1, count - 1, 7919 % count, 15838 % count])) {
          const r = requests[i];
          if (out[i] !== Math.round(damageScalars(r.component, r.panel, r.heroLevel, r.target, r.mods).expected)) {
            this.fallback(`${this.backend}.verify`, `抽样 #${i} 与 CPU 不一致`);
            return this.cpuBatch(requests);
          }
        }
      }
      this.gpuBatches++;
      this.gpuPanels += count;
      this.gpuMs += performance.now() - start;
      return out;
    } catch (error) {
      this.signal?.throwIfAborted();
      this.fallback(`${this.backend}.run`, error instanceof Error ? error.message : String(error));
      return this.cpuBatch(requests);
    }
  }

  /** [dmg, flag] → 期望伤害；近取整边界的面板用 f64 重算，保证整数一致。 */
  private assemble(requests: DamageRequest[], raw: Float32Array): number[] {
    if (raw.length !== requests.length * 2) throw Error('伤害读回长度不符');
    const out = new Array<number>(requests.length);
    const comps = new WeakMap<DamageComponent, { castOnly: boolean; hits: number; mode: number; canCrit: boolean }>();
    const crits = new WeakMap<Record<string, number>, { chance: number; mul: number; overloadChance: number }>();
    for (let i = 0; i < requests.length; i++) {
      const r = requests[i];
      const dmg = raw[i * 2];
      const flag = raw[i * 2 + 1];
      if (!Number.isFinite(dmg) || dmg < 0 || (flag !== 0 && flag !== 1)) {
        throw Error(`伤害读回异常 #${i}`);
      }
      // 双保险：着色器已标记近边界，JS 侧再判一次（阈值不同实现也能兜住）。
      if (flag > 0.5 || nearRoundingBoundary(dmg)) {
        out[i] = Math.round(damageScalars(r.component, r.panel, r.heroLevel, r.target, r.mods).expected);
        continue;
      }
      const { component, panel } = r;
      let ci = comps.get(component);
      if (!ci) {
        ci = {
          castOnly: component.castOnly === true,
          hits: Math.max(1, component.hits),
          mode: component.type === 'overload' ? 1 : component.type === 'true' ? 2 : 0,
          canCrit: component.canCrit === true,
        };
        comps.set(component, ci);
      }
      if (ci.castOnly) { out[i] = 0; continue; }
      let critChance = 0, critMul = 1;
      if (ci.mode !== 2 && ci.canCrit) {
        let pi = crits.get(panel);
        if (!pi) {
          pi = {
            chance: Math.min(1, Math.max(0, (panel[ATTR_IDS.critRate] || 0) / 1e4)),
            mul: Math.max(1, (panel[ATTR_IDS.critDmg] || 0) / 1e4),
            overloadChance: Math.min(1, Math.max(0, (panel[ATTR_IDS.overloadCritRate] || 0) / 1e4)),
          };
          crits.set(panel, pi);
        }
        if (ci.mode === 1) { critChance = pi.overloadChance; critMul = overloadCritical; }
        else { critChance = pi.chance; critMul = pi.mul; }
      }
      const normal = roundHalfUp(ci.mode===2?dmg:Math.max(1,dmg)) * ci.hits;
      const critical = roundHalfUp(ci.mode===2?dmg:Math.max(1,dmg * critMul)) * ci.hits;
      out[i] = Math.round(normal * (1 - critChance) + critical * critChance);
    }
    return out;
  }

  /** 批量期望伤害：与逐条 computeDamage(...).expected 一致。 */
  async evaluate(requests: DamageRequest[]): Promise<number[]> {
    if (!requests.length) return [];
    if (requests.length <= GPU_CHUNK) return this.evaluateChunk(requests);
    const out: number[] = [];
    for (let i = 0; i < requests.length; i += GPU_CHUNK) {
      const chunk = requests.slice(i, i + GPU_CHUNK);
      const values = await this.evaluateChunk(chunk);
      for (const v of values) out.push(v);
    }
    return out;
  }

  report(): DamageBatchReport {
    return {
      backend: this.gpuPanels ? this.backend : 'cpu',
      gpuBatches: this.gpuBatches,
      gpuPanels: this.gpuPanels,
      gpuMs: Math.round(this.gpuMs * 100) / 100,
      cpuBatches: this.cpuBatches,
      cpuPanels: this.cpuPanels,
      minGpuPanels: this.minGpuPanels,
      maxBatch: this.maxBatch,
      calibration: this.calibration,
      calibrations: [...this.calibrations.values()],
      fallbacks: this.fallbacks.map(entry => ({ ...entry })),
    };
  }

  /** 求解摘要里的一行。 */
  summary(): string {
    const report = this.report();
    const label = BACKEND_LABEL[report.backend];
    const gpu = report.gpuPanels
      ? ` · GPU ${report.gpuBatches} 批 / ${report.gpuPanels.toLocaleString()} 组面板 / ${report.gpuMs} ms`
      : "";
    const cpu = ` · CPU ${report.cpuPanels.toLocaleString()} 组面板`;
    const min = this.usesGpu ? ` · 低于 ${report.minGpuPanels} 组走 CPU` : '';
    const idle = this.usesGpu && !report.gpuPanels && !report.calibration ? ` · 本次最大批量 ${report.maxBatch.toLocaleString()}（未触发 GPU）` : '';
    const cal = report.calibrations.map(c => ` · 校准 ${c.panels} 组：GPU ${c.gpuMs.toFixed(1)}ms / CPU ${c.cpuMs.toFixed(1)}ms${c.accepted ? '' : '（未采纳）'}`).join('');
    const fallbacks = report.fallbacks.length ? ` · 回退 ${report.fallbacks.map((f) => `${f.stage}:${f.reason}`).join("；")}` : "";
    return `算力后端：${label}${gpu}${cpu}${min}${idle}${cal}${fallbacks}`;
  }

  dispose(): void {
    this.gpu?.dispose();
    this.gl2?.dispose();
    this.gpu = null;
    this.gl2 = null;
    this.backend = 'cpu';
  }
}
